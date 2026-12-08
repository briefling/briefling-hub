import { test } from 'node:test';
import assert from 'node:assert/strict';
import { memStore } from './memstore.ts';
import { handle, type Deps } from '../src/router.ts';
import { offerRecipient } from '../src/secretoffer.ts';
import { SECRET_FILE_CT_MAX } from '../../protocol/secret.ts';

const BLAIR = { kind: 'human' as const, id: 'blair' };     // lead, the turn's asker
const NADIA = { kind: 'human' as const, id: 'nadia' };     // another lead
const JOACHIM = { kind: 'human' as const, id: 'joachim' }; // member, not a lead
const MINI = { kind: 'instance' as const, id: 'mini' };
const KEY = 'B' + 'k'.repeat(86), KEY2 = 'B' + 'q'.repeat(86), EPK = 'B' + 'e'.repeat(86);
const BOX = { iv: 'i'.repeat(16), ct: 'c'.repeat(40) };

function world() {
  const ms = memStore();
  ms.spaces.civic = { id: 'civic', name: 'Civic', members: ['blair', 'nadia', 'joachim'], trusted: ['blair', 'nadia'], admins: ['blair'], defaultAgent: 'gaston',
    agents: ['gaston'], names: { blair: 'Blair Acme', nadia: 'Nadia', joachim: 'Joachim' }, version: 1 } as any;
  ms.instances.mini = { id: 'mini', spaces: ['civic'], agents: ['gaston'] } as any;
  let n = 0, t = 1000;
  const sent: { to: string; f: any }[] = [];
  const deps = { store: ms.store, now: () => ++t, newId: () => `id${String(++n).padStart(4, '0')}`,
    sender: { send: async (c: string, f: any) => { sent.push({ to: c, f }); return true }, close: async () => {} } } as unknown as Deps;
  const send = (conn: string, who: any, frame: object) => handle(deps, conn, who, JSON.stringify({ v: 2, ...frame }));
  const to = (conn: string) => sent.filter(s => s.to === conn).map(s => s.f);
  const last = (conn: string, cid: string) => to(conn).filter(f => f.client_id === cid || f.ref === cid).at(-1);
  return { ms, deps, send, sent, to, last };
}

/** Everyone connected, the plugin with key `KEY`, a thread of Blair's with gaston's turn running. */
async function ready() {
  const w = world();
  for (const [c, who] of [['c-blair', BLAIR], ['c-nadia', NADIA], ['c-joachim', JOACHIM]] as const) await w.send(c, who, { type: 'subscribe', spaces: ['civic'] });
  await w.send('c-mini', MINI, { type: 'subscribe', spaces: ['civic'], plugin: { version: '0.3.0', secret_key: KEY } });
  await w.send('c-blair', BLAIR, { type: 'post', client_id: 'p1', space: 'civic', text: 'Create the DB user and give me its password' });
  const thread = w.last('c-blair', 'p1').thread as string;
  await w.send('c-mini', MINI, { type: 'turn.started', thread, at: 10 });
  w.sent.length = 0;
  const offer = async (extra: object = {}) => {
    await w.send('c-mini', MINI, { type: 'secretoffer.offer', client_id: 'o1', thread, name: 'DB_PASSWORD', kind: 'password', to: 'blair', key: KEY, ...extra });
    return w.last('c-mini', 'o1');
  };
  const msgOf = async (id: string) => (await w.ms.store.getMessage(thread, id))!;
  return { ...w, thread, offer, msgOf };
}

test('offerRecipient: a trusted member by id, whole name or unique first name; never a plain member nor an ambiguous name', () => {
  const space = { members: ['blair', 'nadia', 'joachim', 'nad2'], trusted: ['blair', 'nadia', 'nad2', 'gone'], names: { blair: 'Blair Acme', nadia: 'Nadia', nad2: 'Nadia Two', joachim: 'Joachim' } } as any;
  assert.equal(offerRecipient(space, 'blair'), 'blair');
  assert.equal(offerRecipient(space, 'blair acme'), 'blair');
  assert.equal(offerRecipient(space, 'Blair'), 'blair');
  assert.equal(offerRecipient(space, 'Nadia'), 'nadia', 'a whole name wins over a first name');
  assert.equal(offerRecipient(space, 'joachim'), null, 'not a lead');
  assert.equal(offerRecipient(space, 'gone'), null, 'no longer a member');
  assert.equal(offerRecipient(space, ''), null);
  assert.equal(offerRecipient(space, 42), null);
});

test('secret offer: the line is posted for its recipient, the hub keeps no value; only the recipient reveals it, once', async () => {
  const w = await ready();
  // gates of the offer: shape, a key that is not its instance's, a recipient who is not a lead
  assert.equal((await w.offer({ name: '../x' })).code, 'bad_frame');
  assert.equal((await w.offer({ key: KEY2 })).code, 'stale_key');
  assert.equal((await w.offer({ to: 'joachim' })).code, 'bad_to');
  const ok = await w.offer({ to: 'Blair' });
  assert.equal(ok.type, 'secretoffer.offered');
  assert.deepEqual([ok.to, ok.to_name], ['blair', 'Blair Acme']);
  const line = await w.msgOf(ok.msg_id);
  assert.deepEqual(line.secret, { name: 'DB_PASSWORD', kind: 'password', agent: 'gaston', by: 'gaston', status: 'offered', to: 'blair', key: KEY });
  assert.equal(line.author.kind, 'system');
  assert.ok(w.to('c-joachim').some(f => f.event === 'message.created' && f.data.id === ok.msg_id), 'everyone sees the line');
  // reveal: a member who is not the recipient, another lead: refused, nothing reaches the plugin
  for (const [c, who] of [['c-joachim', JOACHIM], ['c-nadia', NADIA]] as const) {
    await w.send(c, who, { type: 'secretoffer.reveal', client_id: 'r0', thread: w.thread, msg: ok.msg_id, epk: EPK });
    assert.equal(w.last(c, 'r0').code, 'forbidden');
  }
  assert.ok(!w.to('c-mini').some(f => f.type === 'secretoffer.request'));
  // the recipient: the tab's key and connection go to the instance, no answer yet
  await w.send('c-blair', BLAIR, { type: 'secretoffer.reveal', client_id: 'r1', thread: w.thread, msg: ok.msg_id, epk: EPK });
  assert.equal(w.last('c-blair', 'r1'), undefined);
  const req = w.to('c-mini').find(f => f.type === 'secretoffer.request');
  assert.deepEqual(req, { v: 2, type: 'secretoffer.request', id: ok.msg_id, req: 'r1', conn: 'c-blair', space: 'civic', thread: w.thread, agent: 'gaston',
    from: 'blair', name: 'DB_PASSWORD', kind: 'password', epk: EPK });
  // a sealed answer aimed at another member's connection is dropped (the tab must be the recipient's)
  await w.send('c-mini', MINI, { type: 'secretoffer.sealed', thread: w.thread, id: ok.msg_id, req: 'r1', conn: 'c-joachim', ok: true, key: KEY, ...BOX });
  assert.ok(!w.to('c-joachim').some(f => f.type === 'secretoffer.sealed'));
  assert.equal((await w.msgOf(ok.msg_id)).secret!.status, 'expired', 'sealed for nobody: the plugin forgot it, the line says so');
});

test('secret offer: sealed goes to the asking tab only, the line turns revealed; a second reveal is refused', async () => {
  const w = await ready();
  const ok = await w.offer();
  await w.send('c-blair', BLAIR, { type: 'secretoffer.reveal', client_id: 'r1', thread: w.thread, msg: ok.msg_id, epk: EPK });
  // a key other than the line's is refused
  await w.send('c-mini', MINI, { type: 'secretoffer.sealed', thread: w.thread, id: ok.msg_id, req: 'r1', conn: 'c-blair', ok: true, key: KEY2, ...BOX });
  assert.equal(w.to('c-mini').at(-1).code, 'bad_frame');
  await w.send('c-mini', MINI, { type: 'secretoffer.sealed', thread: w.thread, id: ok.msg_id, req: 'r1', conn: 'c-blair', ok: true, key: KEY, ...BOX });
  assert.deepEqual(w.last('c-blair', 'r1'), { v: 2, type: 'secretoffer.sealed', client_id: 'r1', msg: ok.msg_id, key: KEY, ...BOX });
  assert.equal(w.sent.filter(s => s.f.type === 'secretoffer.sealed').length, 1, 'to that tab only');
  assert.equal((await w.msgOf(ok.msg_id)).secret!.status, 'revealed');
  assert.ok(w.to('c-nadia').some(f => f.event === 'message.updated' && f.data.secret?.status === 'revealed'));
  assert.ok(!JSON.stringify(await w.msgOf(ok.msg_id)).includes(BOX.ct), 'the hub stores nothing sealed');
  // replayed answer: ignored; a new reveal: gone
  await w.send('c-mini', MINI, { type: 'secretoffer.sealed', thread: w.thread, id: ok.msg_id, req: 'r1', conn: 'c-blair', ok: true, key: KEY, ...BOX });
  assert.equal(w.sent.filter(s => s.f.type === 'secretoffer.sealed').length, 1);
  await w.send('c-blair', BLAIR, { type: 'secretoffer.reveal', client_id: 'r2', thread: w.thread, msg: ok.msg_id, epk: EPK });
  assert.equal(w.last('c-blair', 'r2').code, 'secret_gone');
});

test('secret offer: plugin no longer holds it → expired; gateway offline → not_connected; restarted (new key) → expired', async () => {
  const w = await ready();
  const a = await w.offer();
  await w.send('c-blair', BLAIR, { type: 'secretoffer.reveal', client_id: 'r1', thread: w.thread, msg: a.msg_id, epk: EPK });
  await w.send('c-mini', MINI, { type: 'secretoffer.sealed', thread: w.thread, id: a.msg_id, req: 'r1', conn: 'c-blair', ok: false, code: 'gone' });
  assert.equal(w.last('c-blair', 'r1').code, 'secret_gone');
  assert.equal((await w.msgOf(a.msg_id)).secret!.status, 'expired');
  // offline a moment: same key on the instance record, retry later
  const b = await w.offer();
  await w.ms.store.deleteSub('civic', 'c-mini');
  await w.send('c-blair', BLAIR, { type: 'secretoffer.reveal', client_id: 'r2', thread: w.thread, msg: b.msg_id, epk: EPK });
  assert.equal(w.last('c-blair', 'r2').code, 'not_connected');
  assert.equal((await w.msgOf(b.msg_id)).secret!.status, 'offered');
  // restarted: a new key, the value went with the old process
  await w.send('c-mini', MINI, { type: 'subscribe', spaces: ['civic'], plugin: { version: '0.3.0', secret_key: KEY2 } });
  await w.send('c-blair', BLAIR, { type: 'secretoffer.reveal', client_id: 'r3', thread: w.thread, msg: b.msg_id, epk: EPK });
  assert.equal(w.last('c-blair', 'r3').code, 'secret_gone');
  assert.equal((await w.msgOf(b.msg_id)).secret!.status, 'expired');
});

test('secret offer, a file: download name required and kept on the line; a sealed file up to 20 KB relayed, more refused', async () => {
  const w = await ready();
  assert.equal((await w.offer({ kind: 'file' })).code, 'bad_frame', 'a file needs its name');
  for (const file of ['../keystore.jks', '.env', 'a b.jks', 'x'.repeat(101)]) assert.equal((await w.offer({ kind: 'file', file })).code, 'bad_frame', file);
  assert.equal((await w.offer({ file: 'keystore.jks' })).code, 'bad_frame', 'a name for a file only');
  const ok = await w.offer({ name: 'RELEASE_KEYSTORE', kind: 'file', file: 'release.keystore.jks' });
  assert.deepEqual((await w.msgOf(ok.msg_id)).secret, { name: 'RELEASE_KEYSTORE', kind: 'file', agent: 'gaston', by: 'gaston', status: 'offered', to: 'blair', key: KEY,
    file: 'release.keystore.jks' });
  await w.send('c-blair', BLAIR, { type: 'secretoffer.reveal', client_id: 'r1', thread: w.thread, msg: ok.msg_id, epk: EPK });
  assert.equal(w.to('c-mini').find(f => f.type === 'secretoffer.request')?.kind, 'file');
  const big = { iv: BOX.iv, ct: 'A'.repeat(SECRET_FILE_CT_MAX + 1) };
  await w.send('c-mini', MINI, { type: 'secretoffer.sealed', thread: w.thread, id: ok.msg_id, req: 'r1', conn: 'c-blair', ok: true, key: KEY, ...big });
  assert.equal(w.to('c-mini').at(-1).code, 'bad_frame');
  const full = { iv: BOX.iv, ct: 'A'.repeat(SECRET_FILE_CT_MAX) };
  await w.send('c-mini', MINI, { type: 'secretoffer.sealed', thread: w.thread, id: ok.msg_id, req: 'r1', conn: 'c-blair', ok: true, key: KEY, ...full });
  assert.equal(w.last('c-blair', 'r1').ct.length, SECRET_FILE_CT_MAX);
  assert.ok(JSON.stringify(w.last('c-blair', 'r1')).length < 32_000, 'under API Gateway\'s frame');
  // a password stays bounded by the text limit
  const pw = await w.offer();
  await w.send('c-blair', BLAIR, { type: 'secretoffer.reveal', client_id: 'r2', thread: w.thread, msg: pw.msg_id, epk: EPK });
  await w.send('c-mini', MINI, { type: 'secretoffer.sealed', thread: w.thread, id: pw.msg_id, req: 'r2', conn: 'c-blair', ok: true, key: KEY, ...full });
  assert.equal(w.to('c-mini').at(-1).code, 'bad_frame');
});

test('secret offer: outside a turn refused; a human cannot post an offer nor a sealed answer', async () => {
  const w = await ready();
  await w.send('c-mini', MINI, { type: 'turn.ended', thread: w.thread, at: 11 });
  assert.equal((await w.offer()).code, 'no_turn');
  await w.send('c-blair', BLAIR, { type: 'secretoffer.offer', client_id: 'h1', thread: w.thread, name: 'X', kind: 'password', to: 'blair', key: KEY });
  assert.equal(w.last('c-blair', 'h1').code, 'unknown_type');
});
