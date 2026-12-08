// Secret offered by an agent to a human (tool `secret_offer`, scheme in protocol/secret.ts), the way back of the
// « Secret » button. The hub stores nothing of the value, sealed or not: only the line « agent offers NAME to X »
// (`Message.secret` with `to` and the `key` of the instance that holds it). The value stays in that plugin's memory.
// - `secretoffer.offer` (agent, during its turn): `to` = a trusted human of the space (id, or a name the hub resolves),
//   `key` = the plugin's current public key, checked against its instance record. Answered `secretoffer.offered`.
// - `secretoffer.reveal` (human): only `to`, still trusted, while the line is « offered ». The tab's ephemeral key is
//   relayed to the live connections of the instance holding `key` (`secretoffer.request`, with this tab's connection);
//   none: `not_connected` if the instance still has that key (offline for a moment), else the gateway restarted and the
//   value is gone (`secret_gone`, line « expired »).
// - `secretoffer.sealed` (agent): relayed to that tab only, if it is still `to`'s; the line turns « revealed » (or
//   « expired » when the plugin no longer held it, or the tab left: the plugin forgot the value once it sealed it).
import type { HubFrame, Message, Principal } from '../../protocol/frames.ts';
import { visibleAgents } from '../../protocol/memory.ts';
import { isSecretOfferKind, SECRET_CT_MAX, SECRET_CT_RE, SECRET_FILE_CT_MAX, SECRET_FILE_RE, SECRET_IV_RE, SECRET_KEY_RE, SECRET_NAME_RE, type SecretStatus } from '../../protocol/secret.ts';
import type { HubModule } from './modules.ts';
import { broadcast, cap, id, inTurn, memberSpace, need, Refused, secretTargets, sendOne, str, type Deps, type Instance, type Space, type StoredThread } from './router.ts';

type Reply = (f: HubFrame) => Promise<boolean>;

/** The trusted human `to` names: their id, or a name (whole, or its first word) that only one of them has. */
export function offerRecipient(space: Space, to: unknown): string | null {
  if (typeof to !== 'string' || !to.trim() || to.length > 128) return null;
  const trusted = space.trusted.filter(m => space.members.includes(m));
  if (trusted.includes(to)) return to;
  const want = to.trim().toLowerCase();
  const named = (m: string) => (space.names?.[m] ?? '').trim().toLowerCase();
  const whole = trusted.filter(m => named(m) === want);
  if (whole.length) return whole.length === 1 ? whole[0] : null;
  const first = trusted.filter(m => named(m).split(/\s+/)[0] === want);
  return first.length === 1 ? first[0] : null;
}

async function offer(deps: Deps, cur: StoredThread, as: string, f: any, reply: Reply, inst: Instance) {
  need(str(f.client_id, 64) && typeof f.name === 'string' && SECRET_NAME_RE.test(f.name) && isSecretOfferKind(f.kind)
    && (f.kind === 'file' ? typeof f.file === 'string' && SECRET_FILE_RE.test(f.file) : f.file === undefined)
    && typeof f.key === 'string' && SECRET_KEY_RE.test(f.key));
  need(inTurn(cur, as), 'no_turn');
  need(inst.plugin?.secretKey === f.key, 'stale_key'); // the key its instance reported: the one a reveal will look for
  const space = (await deps.store.getSpace(cur.space))!;
  const to = offerRecipient(space, f.to);
  if (!to) throw new Refused('bad_to', `to: a trusted member of the space (${space.trusted.filter(m => space.members.includes(m)).map(m => space.names?.[m] ?? m).join(', ')})`);
  const line: Message = { id: deps.newId(), thread: cur.id, author: { kind: 'system', id: 'briefling' }, type: 'text', at: deps.now(),
    text: `${cap(as)} offers ${f.name} to ${space.names?.[to] ?? 'a member'}.`,
    secret: { name: f.name, kind: f.kind, agent: as, by: as, status: 'offered', to, key: f.key, ...(f.kind === 'file' ? { file: f.file as string } : {}) } };
  await deps.store.upsertMessage(line);
  await broadcast(deps, cur.space, { v: 2, type: 'event', event: 'message.created', data: line });
  await reply({ v: 2, type: 'secretoffer.offered', client_id: f.client_id, msg_id: line.id, to, to_name: space.names?.[to] ?? '' });
}

async function setStatus(deps: Deps, space: string, m: Message, status: SecretStatus) {
  const r = await deps.store.upsertMessage({ ...m, secret: { ...m.secret!, status }, rev: (m.rev ?? 0) + 1 });
  if (r) await broadcast(deps, space, { v: 2, type: 'event', event: 'message.updated', data: r.message });
}

async function reveal(deps: Deps, who: Principal, f: any, connId: string) {
  need(str(f.client_id, 64) && id(f.thread) && id(f.msg) && typeof f.epk === 'string' && SECRET_KEY_RE.test(f.epk) && !!connId);
  const cur = await deps.store.getThread(f.thread); need(!!cur, 'forbidden');
  const space = await memberSpace(deps, who, cur!.space);
  const m = await deps.store.getMessage(cur!.id, f.msg);
  const s = m?.secret;
  need(!!s?.to && s.to === who.id && space.trusted.includes(who.id), 'forbidden');
  need(visibleAgents(space).includes(s!.agent), 'forbidden');
  need(s!.status === 'offered', 'secret_gone');
  const targets = (await secretTargets(deps, space.id, s!.agent)).filter(t => t.key === s!.key);
  if (!targets.length) {
    // Offline for a moment (same key on its instance record) or restarted: a new key, the value went with the old process.
    const held = (await deps.store.listInstances()).some(i => i.agents.includes(s!.agent) && i.plugin?.secretKey === s!.key);
    if (!held) await setStatus(deps, space.id, m!, 'expired');
    throw new Refused(held ? 'not_connected' : 'secret_gone');
  }
  let reached = 0;
  for (const t of targets) {
    const ok = await sendOne(deps, t.connId, { v: 2, type: 'secretoffer.request', id: m!.id, req: f.client_id, conn: connId, space: space.id,
      thread: cur!.id, agent: s!.agent, from: who.id, name: s!.name, kind: s!.kind, epk: f.epk });
    if (ok) reached++;
    else if (ok === false) await deps.store.deleteSub(space.id, t.connId);
  }
  need(reached > 0, 'not_connected');
  // No answer here: the tab waits for `secretoffer.sealed` (or the error below) under its client_id.
}

async function sealed(deps: Deps, cur: StoredThread, _as: string, f: any, _reply: Reply, inst: Instance) {
  need(id(f.id) && str(f.req, 64) && str(f.conn, 256) && typeof f.ok === 'boolean');
  const m = await deps.store.getMessage(cur.id, f.id);
  const s = m?.secret;
  need(!!s?.to && inst.agents.includes(s.agent), 'forbidden');
  if (s!.status !== 'offered') return; // another connection of the instance answered first, or a replay
  const tab = (await deps.store.listSubs(cur.space)).find(x => x.connId === f.conn && x.kind === 'human' && x.principal === s!.to);
  if (!f.ok) {
    if (f.code === 'gone') await setStatus(deps, cur.space, m!, 'expired');
    if (tab) await sendOne(deps, tab.connId, { v: 2, type: 'error', code: f.code === 'gone' ? 'secret_gone' : 'secret_failed', ref: f.req });
    return;
  }
  need(typeof f.key === 'string' && f.key === s!.key && typeof f.iv === 'string' && SECRET_IV_RE.test(f.iv)
    && typeof f.ct === 'string' && f.ct.length <= (s!.kind === 'file' ? SECRET_FILE_CT_MAX : SECRET_CT_MAX) && SECRET_CT_RE.test(f.ct));
  // The plugin forgot the value once sealed: a tab that left loses it (« expired »), it is never sent elsewhere.
  const sent = tab ? await sendOne(deps, tab.connId, { v: 2, type: 'secretoffer.sealed', client_id: f.req, msg: m!.id, key: f.key, iv: f.iv, ct: f.ct }) : false;
  await setStatus(deps, cur.space, m!, sent ? 'revealed' : 'expired');
}

export const secretOffer: HubModule = {
  prefix: 'secretoffer',
  async human(deps, who, f, _reply, connId) {
    if (f.type === 'secretoffer.reveal') return await reveal(deps, who, f, connId);
    throw new Refused('unknown_type');
  },
  agent: { 'secretoffer.offer': offer, 'secretoffer.sealed': sealed },
};
