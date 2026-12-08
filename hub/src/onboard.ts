// Onboarding by a provisioning service (POST /api/accounts with `space` and/or `agent`, hub/src/accountinit.ts): after
// the account is created or found and validated, the hub gives it ONE space it owns (admin and lead, its quota counted)
// and, when asked, a one-use agent invitation for that space (the 24 h link of Settings › Invite an agent).
// Both go through the router's own frames (`space.save` creation, `agent.invite`) acting as that account, so the rules
// of the app hold (quota, ownership of an agent name, first steps). Idempotent: the space made for the service is
// remembered per account; a later call reuses it (a new link, the previous pending one revoked). A space gone,
// archived or left gets a new one.
import { randomBytes } from 'node:crypto';
import { AGENT_RE, validName, type HubFrame, type Principal } from '../../protocol/frames.ts';
import { isAllName } from '../../protocol/everyone.ts';
import { handle, type Deps } from './router.ts';

/** Partition of the remembered spaces: an id SPACE_ID_RE refuses, so it never meets a real space. */
const PART = '_onboard';
const KIND = 'ACCOUNT';
export const DEFAULT_SPACE_NAME = 'Mon espace';
const NAME_MAX = 60;

interface Remembered { id: string; version: number; space: string; at: number }

export type OnboardInput = { space?: { name?: string }; agent?: string; /** body `name` */ myName?: string };
export type OnboardResult = { space: string; agent?: { result: 'link' | 'added' | 'already'; code?: string } } | { error: string };

/** Body fields of an onboarding call: null = malformed; {} = account only (no space asked). `name` alone is ignored:
 *  it lives in the space made for the account, and none is made without `space` or `agent`. */
export function onboardIn(raw: Record<string, unknown>): OnboardInput | null {
  const out: OnboardInput = {};
  if (raw.space !== undefined) {
    if (!raw.space || typeof raw.space !== 'object' || Array.isArray(raw.space)) return null;
    const n = (raw.space as Record<string, unknown>).name;
    if (n !== undefined && (typeof n !== 'string' || !n.trim() || n.trim().length > NAME_MAX)) return null;
    out.space = n === undefined ? {} : { name: (n as string).trim() };
  }
  // the person's display name in the space made for them (space.save myName: at creation, while the hub knows none for
  // the account), else members show as the start of their id
  if (raw.name !== undefined) {
    const n = validName(raw.name);
    if (!n || isAllName(n)) return null; // « all » is @all: space.save would refuse it after the account is made
    out.myName = n;
  }
  if (raw.agent !== undefined) {
    const a = typeof raw.agent === 'string' ? raw.agent.trim().toLowerCase() : '';
    if (!AGENT_RE.test(a)) return null;
    out.agent = a;
    out.space ??= {}; // an agent needs a space to join
  }
  return out;
}

/** Runs one router frame as `who` and returns its answer (the reply carrying the frame's client_id, or its error). */
async function asAccount(deps: Deps, who: Principal, frame: Record<string, unknown>): Promise<any> {
  const cid = `onboard-${randomBytes(4).toString('hex')}`;
  let answer: any = null;
  const sender = { ...deps.sender, async send(conn: string, f: HubFrame) {
    if (conn === cid) { const x = f as any; if (x.client_id === cid || x.ref === cid) answer = x; return true }
    return deps.sender.send(conn, f);
  } };
  await handle({ ...deps, sender }, cid, who, JSON.stringify({ v: 2, client_id: cid, ...frame }));
  return answer;
}

/** The space the service made for this account, while it still owns it; else a new one. */
async function spaceOf(deps: Deps, account: string, input: OnboardInput, who: Principal): Promise<string | { error: string }> {
  const mem = await deps.store.getItem<Remembered>(PART, KIND, account);
  if (mem) {
    const s = await deps.store.getSpace(mem.space);
    if (s && !s.archived && s.members.includes(account) && s.owner === account) return s.id;
  }
  const id = `w${randomBytes(5).toString('hex')}`;
  const r = await asAccount(deps, who, { type: 'space.save', space: id, version: null, name: input.space?.name ?? DEFAULT_SPACE_NAME, about: '',
    members: [account], trusted: [account], agents: [], ...(input.myName ? { myName: input.myName } : {}) });
  if (r?.type !== 'space.saved') return { error: r?.code ?? 'space_failed' };
  for (let i = 0; i < 3; i++) {
    const cur = await deps.store.getItem<Remembered>(PART, KIND, account);
    const next: Remembered = { id: account, version: (cur?.version ?? 0) + 1, space: id, at: deps.now() };
    if (await deps.store.putItem(PART, KIND, next, cur ? cur.version : null)) break;
  }
  return id;
}

export async function onboard(deps: Deps, account: string, input: OnboardInput): Promise<OnboardResult> {
  const who: Principal = { kind: 'human', id: account };
  const space = await spaceOf(deps, account, input, who);
  if (typeof space !== 'string') return space;
  if (!input.agent) return { space };
  const r = await asAccount(deps, who, { type: 'agent.invite', space, agent: input.agent });
  if (r?.type !== 'agent.invited') return { error: r?.code ?? 'agent_failed' };
  return { space, agent: { result: r.result, ...(r.code ? { code: r.code } : {}) } };
}
