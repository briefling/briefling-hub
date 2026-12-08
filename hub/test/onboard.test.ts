// Onboarding by a provisioning service (hub/src/onboard.ts through POST /api/accounts, hub/src/accountinit.ts): the
// account's space and its agent link, made by the router's real frames on a memStore.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleAccountInit, type AccountInitDeps } from '../src/accountinit.ts';
import { onboard, onboardIn } from '../src/onboard.ts';
import { setValidated } from '../src/accounts.ts';
import { codeHash } from '../src/agents.ts';
import type { Deps } from '../src/router.ts';
import { memStore } from './memstore.ts';

const TOKEN = 'b'.repeat(43);
const NOW = 1_764_000_000_000;

function world() {
  const ms = memStore();
  const accounts = new Map<string, string>(); const mailed: string[] = []; let n = 0;
  const users = {
    async findByEmail(e: string) { const id = accounts.get(e); return id ? [id] : [] },
    async invite(e: string) { const id = `sub-${++n}`; accounts.set(e, id); mailed.push(e); return { id, created: true } },
    async pending() { return new Map() }, async resend() { return false },
  };
  let ids = 0;
  const deps = { store: ms.store, users, sender: { async send() { return true } }, now: () => NOW, newId: () => `id${String(++ids).padStart(6, '0')}` } as unknown as Deps;
  const svc: AccountInitDeps = {
    async token() { return TOKEN },
    async bump() { return true },
    users,
    validate: a => setValidated(deps, a, true),
    onboard: (a, i) => onboard(deps, a, i),
  };
  const call = (body: unknown) => handleAccountInit({ method: 'POST', body: JSON.stringify(body), token: TOKEN, now: NOW }, svc);
  return { ms, deps, svc, call, accounts, mailed };
}

test('onboard: body fields, agent implies a space, the rest refused', () => {
  assert.deepEqual(onboardIn({}), {});
  assert.deepEqual(onboardIn({ space: {} }), { space: {} });
  assert.deepEqual(onboardIn({ space: { name: '  Acme ' } }), { space: { name: 'Acme' } });
  assert.deepEqual(onboardIn({ agent: ' Hermes ' }), { agent: 'hermes', space: {} });
  assert.deepEqual(onboardIn({ name: '  Nadia   Durand ', agent: 'hermes' }), { myName: 'Nadia Durand', agent: 'hermes', space: {} });
  for (const bad of [{ name: '' }, { name: 'a@b.c' }, { name: 'all' }, { name: ' ALL ' }, { name: 'x'.repeat(41) }, { name: 3 }, { space: 'x' }, { space: [] }, { space: { name: '' } }, { space: { name: 'x'.repeat(61) } }, { agent: 'Bad Name' }, { agent: 3 }])
    assert.equal(onboardIn(bad as any), null, JSON.stringify(bad));
});

test('onboard: {email} alone stays account only, no space', async () => {
  const w = world();
  assert.deepEqual(await w.call({ email: 'ada@example.com' }), { status: 200, body: { ok: true } });
  assert.equal((await w.deps.store.listSpaces()).length, 0);
});

test('onboard: new address -> owned space (admin, lead) + a 24 h agent link that the hub knows', async () => {
  const w = world();
  const r = await w.call({ email: 'Ada@Example.com', space: { name: 'Acme' }, agent: 'hermes' });
  assert.equal(r.status, 200, JSON.stringify(r));
  const b = r.body as any;
  assert.match(b.space, /^w[0-9a-f]{10}$/);
  assert.equal(b.agent.result, 'link'); assert.match(b.agent.code, /^[A-Za-z0-9_-]{32}$/);
  const acc = w.accounts.get('ada@example.com')!;
  const s = (await w.deps.store.getSpace(b.space))!;
  assert.deepEqual([s.name, s.owner, s.members, s.trusted, s.admins], ['Acme', acc, [acc], [acc], [acc]]);
  const inv = (await w.deps.store.listAgentInvites()).find(i => i.hash === codeHash(b.agent.code))!;
  assert.deepEqual([inv.space, inv.agent, inv.state, inv.by], [b.space, 'hermes', 'pending', acc]);
  assert.deepEqual(w.mailed, ['ada@example.com']);
  assert.equal((await w.deps.store.getProfile(acc))!.owned, 1, 'counted in its quota');
});

test('onboard: a second call reuses the space, new link, the previous one revoked, one mail', async () => {
  const w = world();
  const a = (await w.call({ email: 'bob@example.com', agent: 'hermes' })).body as any;
  const b = (await w.call({ email: 'bob@example.com', agent: 'hermes' })).body as any;
  assert.equal(a.space, b.space);
  assert.notEqual(a.agent.code, b.agent.code);
  const inv = await w.deps.store.listAgentInvites();
  assert.equal(inv.find(i => i.hash === codeHash(a.agent.code))!.state, 'revoked');
  assert.equal(inv.find(i => i.hash === codeHash(b.agent.code))!.state, 'pending');
  assert.equal((await w.deps.store.listSpaces()).length, 1);
  assert.deepEqual(w.mailed, ['bob@example.com']);
});

test('onboard: an existing account gets a new space too, same answer shape (no enumeration)', async () => {
  const w = world();
  w.accounts.set('old@example.com', 'sub-old');
  const known = await w.call({ email: 'old@example.com', agent: 'hermes' });
  const fresh = await w.call({ email: 'new@example.com', agent: 'hermes' });
  assert.equal(known.status, fresh.status);
  assert.deepEqual(Object.keys(known.body).sort(), Object.keys(fresh.body).sort());
  assert.equal((known.body as any).agent.result, (fresh.body as any).agent.result);
  assert.equal((await w.deps.store.getSpace((known.body as any).space))!.owner, 'sub-old');
});

test('onboard: a space archived or no longer owned -> a fresh one', async () => {
  const w = world();
  const a = (await w.call({ email: 'cy@example.com', space: {} })).body as any;
  const s = (await w.deps.store.getSpace(a.space))!;
  assert.ok(await w.deps.store.updateSpace({ ...s, archived: { by: 'x', at: 1 }, version: s.version! + 1 }, s.version!));
  const b = (await w.call({ email: 'cy@example.com', space: {} })).body as any;
  assert.notEqual(a.space, b.space);
});

test('onboard: an agent name another account owns is refused, never linked', async () => {
  const w = world();
  w.ms.agentOwners.hermes = { owner: 'someone-else' } as any;
  assert.deepEqual(await w.call({ email: 'dee@example.com', agent: 'hermes' }), { status: 409, body: { error: 'forbidden' } });
  assert.equal((await w.deps.store.listAgentInvites()).length, 0);
});

test('onboard: malformed space/agent fields are a 400 before any account is touched', async () => {
  const w = world();
  assert.deepEqual(await w.call({ email: 'e@example.com', agent: 'Not OK' }), { status: 400, body: { error: 'bad_onboard' } });
  assert.deepEqual(await w.call({ email: 'e@example.com', name: 'All', agent: 'hermes' }), { status: 400, body: { error: 'bad_onboard' } }, '@all, refused by space.save');
  assert.deepEqual(w.mailed, []);
});

test('onboard: `name` is the new account\'s display name in its space (not the start of its id)', async () => {
  const w = world();
  const r = (await w.call({ email: 'ju@example.com', name: 'Nadia', space: { name: 'Acme' }, agent: 'hermes' })).body as any;
  const acc = w.accounts.get('ju@example.com')!;
  assert.equal((await w.deps.store.getSpace(r.space))!.names?.[acc], 'Nadia');
  const w2 = world();
  const r2 = (await w2.call({ email: 'ju@example.com', space: {} })).body as any;
  const acc2 = w2.accounts.get('ju@example.com')!;
  assert.equal((await w2.deps.store.getSpace(r2.space))!.names?.[acc2], acc2.slice(0, 6), 'none given: as before');
});
