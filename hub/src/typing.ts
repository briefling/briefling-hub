// « Blair is typing… »: a member typing in a composer sends `typing.set` at most every 3 s (client),
// relayed at once as `typing.updated` to the tabs of the space's OTHER members. Never stored, never sent to an agent
// (no wake, no LLM cost), never acknowledged nor refused (a lost one only shortens the line). A module without on/off, plugged in
// through hub/src/modules.ts.
import { isGeneralId, type HubFrame, type Principal } from '../../protocol/frames.ts';
import { canSee, id, memberSpace, modOn, need, Refused, sendOne, type Deps } from './router.ts';
import { visibleTo } from './access.ts';
import type { HubModule } from './modules.ts';

async function relay(deps: Deps, who: Principal, f: any) {
  need(f.type === 'typing.set', 'unknown_type');
  need(id(f.thread) && (f.off === undefined || f.off === true));
  const th = await deps.store.getThread(f.thread);
  // The Bar (`general-<space>`) is created by its first post (fromHuman): before it, its space is read from its id.
  const spaceId = th ? th.space : isGeneralId(f.thread) ? f.thread.slice('general-'.length) : null;
  need(!!spaceId && id(spaceId), 'forbidden');
  const space = await memberSpace(deps, who, spaceId!); // a non-member learns nothing, not even that the thread exists
  if (!th) need(modOn(space, 'general'), 'module_off');
  const ev: HubFrame = { v: 2, type: 'event', event: 'typing.updated', data: { space: space.id, thread: f.thread, who: who.id, ...(f.off ? { off: true as const } : {}) } };
  for (const sub of await deps.store.listSubs(space.id)) {
    if (sub.kind !== 'human' || sub.principal === who.id || !canSee(space, sub.principal) || (th && !visibleTo(th, sub.principal))) continue;
    if ((await sendOne(deps, sub.connId, ev)) === false) await deps.store.deleteSub(space.id, sub.connId);
  }
}

// Never answered, refusals included: the client sends it without a ref, so an error would show as a banner on
// unrelated typing (a Bar not created yet did: « Action refusée »), and a non-member learns nothing either way.
async function human(deps: Deps, who: Principal, f: any) {
  try { await relay(deps, who, f) } catch (e) { if (!(e instanceof Refused)) throw e }
}

export const typing: HubModule = { prefix: 'typing', human };
