import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concernsMe, focusNext, focusPick, focusQueue, idTime, nowFirst, nowGroups, nowKind, nowTree, turnSince, parseFilter, rowClass, recentsTree, recentsFlat, recentsTags, recentsUnread, tagHue, TAG_HUES, tagTerms, toggleTag, type RecentsOpts, type RecentRow } from '../src/recents.ts';
import type { PublicThread } from '../../protocol/frames.ts';

const T = 1_790_000_000_000;
const th = (id: string, at: number, extra: Partial<PublicThread> = {}): PublicThread =>
  ({ id, space: 's', title: id, owner: 'milan', kind: 'thread', state: 'calm', updatedAt: T + at, version: 1, ...extra });
const topic = (id: string, at: number, extra: Partial<PublicThread> = {}) => th(id, at, { kind: 'topic', ...extra });
const ALL: RecentsOpts = { filter: 'all', q: '', unread: () => false, active: () => false };
const shape = (rows: RecentRow[]) => rows.map(r => `${'  '.repeat(r.depth)}${r.f.id}${r.ctx ? '?' : ''}`);

// The refacto topic of Blair's mock-up: four threads, then « Exchanges » and settingsView opened from it.
const world = () => [
  topic('refacto', 10, { spawned: ['iface', 'mem', 'ex'] }),
  th('iface', 20, { from: 'refacto', state: 'done' }),
  th('mem', 30, { from: 'refacto', state: 'done' }),
  th('ex', 40, { from: 'refacto', state: 'you', spawned: ['settings'] }),
  th('settings', 90, { from: 'ex', state: 'run' }),
  topic('radar', 50, { spawned: ['open'] }),
  th('open', 60, { from: 'radar', state: 'done' }),
  topic('fresh', 80),
  topic('general-s', 999, { general: true }),
  topic('old', 1, { archived: { by: 'u1', at: T } }),
  topic('elsewhere', 999, { space: 'other' }),
];

test('topics on the rail by the last activity of their whole branch, threads in creation order under their parent', () => {
  const rows = recentsTree(world(), 's', ALL, 'activity');
  // refacto (10) wins through settings (90); fresh (80) before radar (60); General, archived and other spaces left out.
  assert.deepEqual(shape(rows), ['refacto', '  iface', '  mem', '  ex', '    settings', 'fresh', 'radar', '  open']);
  assert.equal(rows[0].at, T + 90, 'a rail row carries its branch activity');
  assert.equal(rows[1].at, T + 20, 'a branch row its own');
  assert.equal(rows[0].kids, 4);
});

test('lines: the rail runs from the first topic to the last, a branch line runs while a sibling follows', () => {
  const rows = recentsTree(world(), 's', ALL, 'activity'), by = new Map(rows.map(r => [r.f.id, r]));
  assert.deepEqual(by.get('iface')!.rails, [0], 'column 0: the rail (mem follows, then fresh)');
  assert.deepEqual(by.get('ex')!.rails, [0], 'last child of refacto: the rail goes on to fresh');
  assert.equal(by.get('ex')!.down, true, 'settings hangs under it');
  assert.deepEqual(by.get('settings')!.rails, [0], 'column 1 ends: ex has no later sibling');
  assert.equal(by.get('settings')!.down, false);
  assert.deepEqual(by.get('open')!.rails, [], 'last row: nothing goes on');
  assert.equal(by.get('refacto')!.down, true);
  assert.equal(by.get('open')!.down, false);
});

test('a deeper row keeps the line of an ancestor whose sibling comes later', () => {
  const xs = [topic('t', 1, { spawned: ['a', 'b'] }), th('a', 2, { spawned: ['a1'] }), th('a1', 3), th('b', 4)];
  const rows = recentsTree(xs, 's', ALL);
  assert.deepEqual(shape(rows), ['t', '  a', '    a1', '  b']);
  assert.deepEqual(rows[2].rails, [0], 'a1: column 0 goes on to b (a sibling of a)');
  assert.deepEqual(rows[3].rails, [], 'b: last of the list');
});

test('« Unread »: the unread rows, their ancestors kept as faded context', () => {
  const un = new Set(['settings', 'fresh']);
  const rows = recentsTree(world(), 's', { ...ALL, filter: 'unread', unread: f => un.has(f.id) });
  assert.deepEqual(shape(rows), ['refacto?', '  ex?', '    settings', 'fresh']);
  assert.equal(recentsUnread(world(), 's', f => un.has(f.id)), 2);
});

test('« Active »: what moves as shown, and its ancestors', () => {
  const rows = recentsTree(world(), 's', { ...ALL, filter: 'active', active: f => f.state === 'run' || f.state === 'you' });
  assert.deepEqual(shape(rows), ['refacto?', '  ex', '    settings']);
});

test('text: folded words on the title; a matching topic brings its branch, a matching thread its ancestors', () => {
  const xs = world().map(f => f.id === 'settings' ? { ...f, title: 'Sortir settingsView de main.ts' } : f);
  assert.deepEqual(shape(recentsTree(xs, 's', { ...ALL, q: 'SETTINGSVIEW main' })), ['refacto?', '  ex?', '    settings']);
  assert.deepEqual(shape(recentsTree(xs, 's', { ...ALL, q: 'radar' })), ['radar', '  open']);
  const named = [topic('h', 1, { title: 'raw', heading: { text: 'Récents en arbre', by: { kind: 'agent', id: 'milan' }, at: 0 } })];
  assert.deepEqual(shape(recentsTree(named, 's', { ...ALL, q: 'recents' })), ['h'], 'a topic matches by its heading, accents folded');
  assert.deepEqual(recentsTree(xs, 's', { ...ALL, q: 'nothing' }), []);
});

test('threads outside every loaded topic go on the rail, with their own children; archived ones stay off it', () => {
  const xs = [
    th('loose', 5, { spawned: ['kid'] }), th('kid', 7, { from: 'loose' }),
    th('orphan', 9, { from: 'not-loaded-topic' }),        // its topic is on a page not loaded yet
    th('gone', 99, { archived: { by: 'u1', at: T } }),
  ];
  assert.deepEqual(shape(recentsTree(xs, 's', ALL)), ['orphan', 'loose', '  kid']);
});

test('a cycle in spawned never loops nor shows a thread twice', () => {
  const xs = [topic('t', 1, { spawned: ['a'] }), th('a', 2, { spawned: ['b'] }), th('b', 3, { spawned: ['a'] })];
  assert.deepEqual(shape(recentsTree(xs, 's', ALL)), ['t', '  a', '    b']);
});

test('⌘K with nothing typed: the same conversations, flat, each by its own activity, the topic of a thread joined', () => {
  const flat = recentsFlat(world(), 's');
  assert.deepEqual(flat.map(x => x.f.id), ['settings', 'fresh', 'open', 'radar', 'ex', 'mem', 'iface', 'refacto']);
  assert.equal(flat[0].root?.id, 'refacto');
  assert.equal(flat[1].root, undefined);
  assert.deepEqual(recentsFlat(world(), undefined).map(x => x.f.id).slice(0, 2), ['elsewhere', 'settings'], 'from Now: every space');
  assert.equal(recentsFlat(world(), 's', 3).length, 3);
});


// ---------------------------------------------------------------- tags (protocol/tags.ts): pills and `#tag` filters
const tg = (list: string[]) => ({ tags: { list, by: { kind: 'agent' as const, id: 'milan' }, at: T } });

test('#tag filters on the row\'s own tags (prefix while typed), parents kept as context, with the free words and the state filter', () => {
  const w = world();
  w[0] = { ...w[0], ...tg(['refactor', 'hub']) }; w[2] = { ...w[2], ...tg(['memory']) }; w[4] = { ...w[4], ...tg(['ui']) };
  w[7] = { ...w[7], ...tg(['ui', 'css']) };
  assert.deepEqual(shape(recentsTree(w, 's', { ...ALL, q: '#ui' }, 'activity')), ['refacto?', '  ex?', '    settings', 'fresh']);
  assert.deepEqual(shape(recentsTree(w, 's', { ...ALL, q: '#UI #css' }, 'activity')), ['fresh']);
  assert.deepEqual(shape(recentsTree(w, 's', { ...ALL, q: '#mem' }, 'activity')), ['refacto?', '  mem']);
  assert.deepEqual(shape(recentsTree(w, 's', { ...ALL, q: 'settings #ui' }, 'activity')), ['refacto?', '  ex?', '    settings']);
  assert.deepEqual(shape(recentsTree(w, 's', { ...ALL, q: '#nope' }, 'activity')), []);
  assert.equal(recentsTree(w, 's', { ...ALL, q: '#' }, 'activity').length, recentsTree(w, 's', ALL, 'activity').length, 'a lone # filters nothing');
  assert.deepEqual(recentsTags(w, 's'), ['ui', 'css', 'hub', 'memory', 'refactor']);
  assert.deepEqual(tagTerms('Fix #UI  #'), ['ui']);
});

test('toggleTag: a pill or a filter adds `#tag` to the filter, a second tap takes it out, other words kept', () => {
  assert.equal(toggleTag('', 'ui'), '#ui');
  assert.equal(toggleTag('header', 'ui'), 'header #ui');
  assert.equal(toggleTag('header #UI  #css', 'ui'), 'header #css');
  assert.equal(toggleTag('#ui', 'ui'), '');
});

// Now (Nov 13): the same tree over every space, Active only, the branches holding one of my turns first.
const nowWorld = () => [
  topic('chat', 50, { space: 'a', spawned: ['build'] }),
  th('build', 95, { space: 'a', from: 'chat', state: 'run' }),
  topic('quiet', 99, { space: 'a' }),
  th('loose', 10, { space: 'b', state: 'you' }),
  topic('plan', 30, { space: 'b', spawned: ['doc', 'ask'] }),
  th('doc', 31, { space: 'b', from: 'plan', state: 'done' }),
  th('ask', 32, { space: 'b', from: 'plan', state: 'you' }),
  th('theirs', 90, { space: 'c', state: 'you' }),
];
const NOW = { unread: () => false, active: (f: PublicThread) => f.state === 'run' || f.state === 'you' };
const mineOf = (ids: string[]) => (f: PublicThread) => ids.includes(f.id);

test('now: every space, Active rows only, my branches first in activity order, the rest after', () => {
  // theirs (90) is Your turn of someone else: active, not mine, so after my branches; quiet and doc are left out.
  const rows = nowTree(nowWorld(), NOW, mineOf(['loose', 'ask']));
  assert.deepEqual(shape(rows), ['plan?', '  ask', 'loose', 'chat?', '  build', 'theirs']);
  assert.deepEqual([...new Set(rows.map(r => r.f.space))], ['b', 'a', 'c'], 'spaces mixed on one rail');
});

test('now: a turn of mine shows even when its state is not Active as shown', () => {
  const rows = nowTree(nowWorld(), { ...NOW, active: () => false }, mineOf(['doc']));
  assert.deepEqual(shape(rows), ['plan?', '  doc']);
});

test('now: the lines follow the new order (the rail ends on the last row, a moved branch keeps its elbow)', () => {
  const rows = nowTree(nowWorld(), NOW, mineOf(['ask'])), by = new Map(rows.map(r => [r.f.id, r]));
  assert.equal(shape(rows)[0], 'plan?');
  assert.deepEqual(by.get('ask')!.rails, [0], 'rail goes on to the next branch');
  assert.equal(by.get('plan')!.down, true);
  assert.equal(rows.at(-1)!.down, false, 'nothing after the last row');
  assert.deepEqual(nowTree([], NOW, () => true), [], 'nothing moving: no row');
});

test('now: a muted space only brings my turns (and the topic they hang from)', () => {
  const all = nowTree(nowWorld(), NOW, mineOf(['loose', 'ask']));
  for (const sp of new Set(all.map(r => r.f.space))) {
    const rows = nowTree(nowWorld(), NOW, mineOf(['loose', 'ask']), new Set([sp]));
    const kept = rows.filter(r => r.f.space === sp && !r.ctx).map(r => r.f.id);
    assert.ok(kept.every(id => ['loose', 'ask'].includes(id)), `${sp}: ${kept}`);
    assert.deepEqual(rows.filter(r => r.f.space !== sp).map(r => r.f.id), all.filter(r => r.f.space !== sp).map(r => r.f.id), 'other spaces untouched');
  }
  assert.deepEqual(shape(nowTree(nowWorld(), NOW, mineOf(['loose', 'ask']), new Set(['a', 'b']))), ['plan?', '  ask', 'loose', 'theirs'], 'a\'s thread left Now, my turns of b stay');
});

test('tagHue: a stable tint class per tag, spread over the TAG_HUES classes', () => {
  // FNV-1a 32-bit, pinned so a tag keeps its colour across releases.
  assert.equal(tagHue('ui'), tagHue('ui'));
  assert.equal(tagHue(''), `tgh${2166136261 % TAG_HUES}`);
  assert.equal(tagHue('a'), `tgh${0xe40c292c % TAG_HUES}`);
  assert.match(tagHue('morphdom'), /^tgh[0-7]$/);
  const seen = new Set(['spaces', 'threads', 'agents', 'e2e', 'plugin', 'ui', 'audio', 'preview', 'cards', 'notify', 'sidebar', 'morphdom', 'flow', 'hub'].map(tagHue));
  assert.ok(seen.size >= 5, `only ${seen.size} tints for 14 tags`);
});

test('rowClass: grey title once read, except Your turn and in progress; archived and context keep their fade', () => {
  const r = (extra: Partial<PublicThread> = {}, depth = 1, ctx = false) => ({ f: th('a', 0, extra), depth, ctx });
  const look = { unread: false, mark: 'idle' as const, mine: false, sel: false };
  assert.equal(rowClass(r(), look), 'rc-row d1');
  assert.equal(rowClass(r(), { ...look, unread: true }), 'rc-row d1 unread');
  assert.equal(rowClass(r(), { ...look, mark: 'you' }), 'rc-row d1 you');
  assert.equal(rowClass(r(), { ...look, mark: 'run' }), 'rc-row d1 rc-run');
  for (const m of ['done', 'wait', 'later', 'idle'] as const) assert.doesNotMatch(rowClass(r(), { ...look, mark: m }), /\b(you|rc-run)\b/, m);
  assert.equal(rowClass(r(), { ...look, mark: 'archived' }), 'rc-row d1 rc-arch');
  assert.equal(rowClass(r({}, 0, true), { ...look, mark: 'run' }), 'rc-row d0 ctx rc-run');
  assert.equal(rowClass(r({ tags: { list: ['ui'], by: { kind: 'agent', id: 'x' }, at: 1 } }), { unread: true, mark: 'you', mine: true, sel: true }), 'rc-row d1 tagged unread you mine sel');
  assert.equal(rowClass(r({ tags: { list: ['ui'], by: { kind: 'agent', id: 'x' }, at: 1 } }, 0), look), 'rc-row d0', 'a rail row never gets « tagged »');
});

// Filters harmonised: « For me » in Recents, the Bar's Topics and Now; Now takes every filter.
test('concernsMe: my turn, my topic, I wrote in it or was mentioned; not an agent\'s topic nor someone else\'s', () => {
  const me = { id: 'u1', turn: (f: PublicThread) => f.id === 'turn' };
  assert.equal(concernsMe(th('turn', 0), me), true);
  assert.equal(concernsMe(topic('t', 0, { author: 'u1' }), me), true);
  assert.equal(concernsMe(topic('t', 0, { author: 'u1', authorAgent: true }), me), false, 'authorAgent: the id is an agent\'s');
  assert.equal(concernsMe(th('a', 0, { people: ['u2', 'u1'] }), me), true);
  assert.equal(concernsMe(th('a', 0, { mentioned: ['u1'] }), me), true);
  assert.equal(concernsMe(th('a', 0, { people: ['u2'], mentioned: ['u3'], author: 'u2' }), me), false);
  assert.equal(concernsMe(th('a', 0, { people: ['u1'] }), { id: null, turn: () => false }), false, 'signed out: nothing');
});

test('« For me » filters the tree like the others, its ancestors as context', () => {
  const rows = recentsTree(world(), 's', { ...ALL, filter: 'mine', mine: f => f.id === 'settings' || f.id === 'fresh' });
  assert.deepEqual(shape(rows), ['refacto?', '  ex?', '    settings', 'fresh']);
  assert.deepEqual(recentsTree(world(), 's', { ...ALL, filter: 'mine' }), [], 'no predicate: nothing passes');
});

test('parseFilter: a stored filter, anything else the default', () => {
  assert.equal(parseFilter('mine', 'all'), 'mine');
  assert.equal(parseFilter('bogus', 'active'), 'active');
  assert.equal(parseFilter(null, 'all'), 'all');
});

test('now: « All » brings the past by creation of its topics, newest first; « Unread » and « For me » filter, my turns always stay', () => {
  const mine = mineOf(['ask']);
  // Ids of another shape: the creation falls back on the activity of the rail row (quiet 99 … loose 10), mine not first.
  assert.deepEqual(shape(nowTree(nowWorld(), { ...NOW, filter: 'all' }, mine)),
    ['quiet', 'theirs', 'chat', '  build', 'plan', '  doc', '  ask', 'loose'], 'quiet topic and done doc show');
  assert.deepEqual(shape(nowTree(nowWorld(), { ...NOW, filter: 'unread', unread: f => f.id === 'quiet' }, mine)), ['plan?', '  ask', 'quiet']);
  assert.deepEqual(shape(nowTree(nowWorld(), { ...NOW, filter: 'mine', mine: f => f.id === 'build' }, mine)), ['plan?', '  ask', 'chat?', '  build']);
  assert.deepEqual(shape(nowTree(nowWorld(), { ...NOW, filter: 'all', q: 'build' }, mine)), ['chat?', '  build'], 'typed words narrow my turns too');
});

test('now: « All » in a muted space still brings only my turns (mwg5kolrd49f446b33ad)', () => {
  const rows = nowTree(nowWorld(), { ...NOW, filter: 'all' }, mineOf(['ask']), new Set(['b']));
  assert.deepEqual(rows.filter(r => r.f.space === 'b').map(r => `${r.f.id}${r.ctx ? '?' : ''}`), ['plan?', 'ask']);
});

test('nowFirst: no space = create for whoever may create one, wait otherwise; a space or no answer yet = nothing', () => {
  assert.equal(nowFirst([], true), 'create');
  assert.equal(nowFirst([], false), 'wait');
  assert.equal(nowFirst([{ id: 'a' }], false), null);
  assert.equal(nowFirst(null, true), null);
});

// Now › Active by kind of decision (Dec 2026): groups in a fixed order, the oldest turn first, « En souffrance » past 7 days.
const D = 86_400_000, NOWT = T + 30 * D;
const nid = (at: number) => `${at.toString(36)}abcdef123456`;
const kinds = () => [
  th('appr-old', 1, { state: 'you', pendingAsk: nid(NOWT - 20 * D), pendingApproval: true }),
  th('appr', 2, { state: 'you', pendingAsk: nid(NOWT - 1 * D), pendingApproval: true }),
  th('ask', 3, { state: 'you', pendingAsk: nid(NOWT - 2 * D), unseen: NOWT - 2 * D }),
  th('card', 30 * D - 5 * D, { state: 'you' }),
  th('read-new', 4, { state: 'you', unseen: NOWT - 1 * D }),
  th('read-old', 5, { state: 'you', unseen: NOWT - 3 * D }),
  th('act', 6, { state: 'you', outcome: { kind: 'waiting', action: 'merge', at: NOWT - 4 * D }, unseen: NOWT - 1 * D }),
  th('stale', 7, { state: 'you', unseen: NOWT - 8 * D }),
  th('run', 30 * D - 60_000, { state: 'run' }),
  th('theirs', 30 * D - 120_000, { state: 'you' }),
  th('quiet', 30 * D, { state: 'calm' }),
];
const groupsOf = (gs: ReturnType<typeof nowGroups>) => gs.map(g => `${g.key}: ${g.items.map(x => x.f.id).join(' ')}`);
const notTheirs = (f: PublicThread) => f.state === 'you' && f.id !== 'theirs'; // myTurn: Your turn, mine

test('nowGroups: approve, card, read, action, others, then late; most recent first in each', () => {
  const gs = nowGroups(kinds(), NOW, notTheirs, NOWT);
  assert.deepEqual(groupsOf(gs), [
    'approve: appr appr-old',  // an approval never goes late, and stays on top
    'card: ask card',          // the question since its id (2 d) before the open card since its activity (5 d)
    'read: read-new read-old',
    'action: act',             // a waiting outcome wins over an unseen reply
    'other: run theirs',
    'late: stale',
  ]);
  const byId = new Map(gs.flatMap(g => g.items).map(x => [x.f.id, x]));
  assert.equal(byId.get('ask')!.since, NOWT - 2 * D, 'a question: since its id');
  assert.equal(byId.get('act')!.since, NOWT - 4 * D, 'an action: since the outcome');
  assert.equal(byId.get('read-old')!.since, NOWT - 3 * D, 'a reply: since the end of the turn');
  assert.equal(byId.get('card')!.since, T + 25 * D, 'an open card: its last activity');
  assert.equal(byId.get('appr-old')!.late, false);
  assert.equal(byId.get('stale')!.late, true);
  assert.equal(nowGroups([], NOW, () => true, NOWT).length, 0, 'nothing: no group, none empty');
});

test('nowKind / turnSince: someone else\'s turn, a bad id falls back on updatedAt', () => {
  assert.equal(nowKind(th('x', 1, { state: 'you', pendingApproval: true, pendingAsk: 'a' }), false), 'other');
  assert.equal(nowKind(th('x', 1, { state: 'you' }), true), 'card', 'Your turn with no fact sent: an open card or a label');
  const f = th('x', 9, { state: 'you', pendingAsk: 'not-an-id' });
  assert.equal(turnSince(f, 'card', NOWT), T + 9);
  assert.equal(idTime(nid(NOWT), NOWT), NOWT);
  assert.equal(idTime(nid(NOWT + 5 * D), NOWT), null, 'from the future: not a date');
  assert.equal(idTime('ab', NOWT), null);
});

test('nowGroups: a thread under a topic gets it as its root (subtitle); the muted and filtered rows follow nowTree', () => {
  const w = [topic('plan', 1, { spawned: ['ask'] }), th('ask', 2, { from: 'plan', state: 'you', unseen: NOWT - D })];
  const [g] = nowGroups(w, NOW, f => f.id === 'ask', NOWT);
  assert.deepEqual(groupsOf([g]), ['read: ask'], 'the inactive topic is context, not a row');
  assert.equal(g.items[0].root?.id, 'plan');
  assert.deepEqual(nowGroups(w, NOW, () => false, NOWT, new Set(['s'])), [], 'muted space: only my turns');
  assert.deepEqual(nowGroups(w, { ...NOW, q: 'nomatch' }, f => f.id === 'ask', NOWT), []);
});

test('focus mode: my decisions only, the oldest first in each group whatever the list order, late last; Next skips what no longer waits; the end is null', () => {
  const q = focusQueue(nowGroups(kinds(), NOW, notTheirs, NOWT)).map(x => x.f.id);
  assert.deepEqual(q, ['appr-old', 'appr', 'card', 'ask', 'read-old', 'read-new', 'act', 'stale']);
  const waiting = new Set(q.filter(id => id !== 'card'));
  assert.equal(focusPick(q, 'card', waiting), 'ask', 'the one on screen was handled: the next one');
  assert.equal(focusPick(q, 'appr', waiting), 'appr');
  assert.equal(focusNext(q, 'appr', waiting), 'ask');
  assert.equal(focusNext(q, 'stale', waiting), null);
  assert.equal(focusPick(q, 'stale', new Set()), null);
});

test('« All » by the creation of the topic (its id), the newest first, whatever the activity; a rail row dated by it', () => {
  const old = topic(nid(NOWT - 9 * D), 99, { spawned: [nid(NOWT - 8 * D)] }), kid = th(nid(NOWT - 8 * D), 100, { from: old.id });
  const young = topic(nid(NOWT - 1 * D), 1);
  const rows = recentsTree([old, kid, young], 's', ALL);
  assert.deepEqual(rows.map(r => r.f.id), [young.id, old.id, kid.id], 'busy old topic after the young quiet one');
  assert.equal(rows[0].at, NOWT - 1 * D, 'the rail row: its creation');
  assert.deepEqual(recentsTree([old, kid, young], 's', ALL, 'activity').map(r => r.f.id), [old.id, kid.id, young.id]);
});

test('nowGroups « For me »: my turns in their groups, someone else\'s turn in a topic of mine, then « the rest » by latest activity', () => {
  const w = [...kinds(), th('mytopic', 40 * D, { state: 'calm' }), th('mention', 41 * D, { state: 'done' }), th('busy', 42 * D, { state: 'run' })];
  const forMe = (f: PublicThread) => notTheirs(f) || ['mytopic', 'mention', 'busy'].includes(f.id);
  const gs = nowGroups(w, { ...NOW, filter: 'mine', mine: forMe }, notTheirs, NOWT);
  assert.deepEqual(groupsOf(gs), [
    'approve: appr appr-old', 'card: ask card', 'read: read-new read-old', 'action: act',
    'other: busy',             // mine (my topic) and active, not my turn
    'late: stale',
    'rest: mention mytopic',   // mine, not active: the latest first, never late
  ]);
  assert.equal(gs.at(-1)!.items[0].since, T + 41 * D, 'the rest: its last activity');
  assert.deepEqual(focusQueue(gs).map(x => x.f.id).includes('mention'), false, 'the focus mode leaves the rest out');
  assert.deepEqual(groupsOf(nowGroups(w, NOW, notTheirs, NOWT)).some(g => g.startsWith('rest')), false, 'Active: no rest');
});
