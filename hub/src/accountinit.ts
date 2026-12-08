// Account initialisation by e-mail for a trusted provisioning service (POST <AppUrl>api/accounts -> handlers/accountinit.ts):
// the account is created (Cognito invitation mail) or found by its e-mail, then validated (hub/src/accounts.ts), like
// « Accept » on a pilot request (hub/src/pilotadmin.ts), without the request. With `space` and/or `agent` in the body,
// the account also gets one space it owns and a one-use agent invitation for it (hub/src/onboard.ts).
// Auth: one service token per stack (SSM SecureString, scripts/put-account-token.ts) sent in `x-briefling-token`;
// missing on the stack = the endpoint is off. The answer never says whether the account existed (no enumeration).
import { createHash, timingSafeEqual } from 'node:crypto';
import { normEmail } from '../../protocol/frames.ts';
import type { Users } from './router.ts';
import { onboardIn, type OnboardInput, type OnboardResult } from './onboard.ts';

export const MAX_BODY = 1024;
export const MAX_TOKEN = 256;
/** Accepted calls per hour on the whole stack (one service calls it): caps the invitation mails a leaked token could send. */
export const RATE_PER_HOUR = 60;
export const TOKEN_HEADER = 'x-briefling-token';

export interface AccountInitDeps {
  /** The stack's service token; null = none configured (endpoint off). */
  token(): Promise<string | null>;
  /** Adds 1 to the counter at `key` unless it already reached `max`: false when refused. */
  bump(key: { pk: string; sk: string }, max: number, ttl: number): Promise<boolean>;
  users: Pick<Users, 'findByEmail' | 'invite'>;
  /** Marks the account validated (hub/src/accounts.ts setValidated). */
  validate(account: string): Promise<void>;
  /** Space + agent link for the account (hub/src/onboard.ts); absent = only `{email}` is accepted. */
  onboard?(account: string, input: OnboardInput): Promise<OnboardResult>;
}

export type AccountInitRequest = { method: string; body: string; token?: string; now?: number };
export type AccountInitReply = { status: number; body: { ok: true; space?: string; agent?: { result: string; code?: string } } | { error: string } };

const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest();
/** Constant-time comparison (both sides hashed to the same length first). */
export const sameToken = (given: string, expected: string) => timingSafeEqual(digest(given), digest(expected));

export const rateKey = (now: number) => { const hour = Math.floor(now / 3_600_000); return { pk: 'ACCOUNTINIT_RATE', sk: `H#${hour}` }; };

export async function handleAccountInit(req: AccountInitRequest, deps: AccountInitDeps): Promise<AccountInitReply> {
  const now = req.now ?? Date.now();
  if (req.method !== 'POST') return { status: 405, body: { error: 'method' } };
  const expected = await deps.token();
  if (!expected) return { status: 503, body: { error: 'off' } };
  const given = req.token ?? '';
  if (!given || given.length > MAX_TOKEN || !sameToken(given, expected)) { console.log('account_init_unauthorized'); return { status: 401, body: { error: 'unauthorized' } }; }
  if (Buffer.byteLength(req.body, 'utf8') > MAX_BODY) return { status: 413, body: { error: 'too_large' } };
  let raw: unknown;
  try { raw = JSON.parse(req.body); } catch { return { status: 400, body: { error: 'bad_body' } }; }
  const email = raw && typeof raw === 'object' && !Array.isArray(raw) ? normEmail((raw as Record<string, unknown>).email) : null;
  if (!email) return { status: 400, body: { error: 'email' } };
  // Optional onboarding (space + agent link): checked before the cap, like the address.
  const r = raw as Record<string, unknown>;
  const asked = r.space !== undefined || r.agent !== undefined;
  const input = asked ? onboardIn(r) : {};
  if (!input) return { status: 400, body: { error: 'bad_onboard' } };
  if (asked && !deps.onboard) return { status: 400, body: { error: 'bad_onboard' } };
  if (!await deps.bump(rateKey(now), RATE_PER_HOUR, Math.floor(now / 1000) + 2 * 3600)) {
    console.log('account_init_rate_limited');
    return { status: 429, body: { error: 'rate_limited' } };
  }
  // Each step is idempotent: a second call finds the account (no second mail) and validates it again.
  const found = await deps.users.findByEmail(email);
  const { id: account, created } = found[0] ? { id: found[0], created: false } : await deps.users.invite(email);
  await deps.validate(account);
  console.log('account_init', JSON.stringify({ account, created })); // never the e-mail
  if (!asked) return { status: 200, body: { ok: true } };
  // Same answer whether the account existed or not: the space is the one this service made for it (new or reused).
  const o = await deps.onboard!(account, input);
  if ('error' in o) { console.log('account_onboard_refused', JSON.stringify({ account, code: o.error })); return { status: 409, body: { error: o.error } } }
  console.log('account_onboard', JSON.stringify({ account, space: o.space, agent: o.agent?.result }));
  return { status: 200, body: { ok: true, space: o.space, ...(o.agent ? { agent: o.agent } : {}) } };
}
