import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FOLD_PX, clickFolds, moveTracker, sumSeen, wheelPx } from '../src/sumfold.ts';

test('sumfold: folds once a gesture travelled past the threshold, in small steps too', () => {
  const tr = moveTracker();
  assert.equal(tr.move(FOLD_PX - 1), false);
  assert.equal(tr.move(1), true);
  const tp = moveTracker();
  assert.deepEqual(Array.from({ length: 10 }, () => tp.move(4)), [false, false, false, false, false, false, false, false, false, true]);
});

test('sumfold: a scroll either way counts, a zero step changes nothing', () => {
  assert.equal(moveTracker().move(-FOLD_PX), true);
  const tr = moveTracker();
  tr.move(30); tr.move(0);
  assert.equal(tr.move(-10), true);
});

test('sumfold: reset starts a new gesture', () => {
  const tr = moveTracker();
  tr.move(30); tr.reset();
  assert.equal(tr.move(30), false);
});

test('sumfold: wheel deltas in lines and pages become pixels', () => {
  assert.equal(wheelPx(-3, 1), -48);
  assert.equal(wheelPx(-1, 2), -800);
  assert.equal(wheelPx(-120, 0), -120);
});

// A fake event path: the target's selector first, then its ancestors'; each `matches` one entry of a selector list.
const el = (...chain: string[]) => chain.map(c => ({ matches: (sel: string) => sel.split(',').map(s => s.trim()).includes(c) }));

test('sumfold: a click anywhere else folds, links and buttons included (the detail lies over the messages, nothing jumps)', () => {
  for (const at of [['p', '.m', '.conv.work .msgs'], ['a', '.conv.work .msgs'], ['button', '.state'], ['textarea', '.composer'], ['.side']])
    assert.equal(clickFolds(el(...at), ''), true, at.join(' < '));
  assert.equal(clickFolds([], ''), false);
});

test('sumfold: a click in the Summary, in its long-press sheet or ending a selection does not fold', () => {
  assert.equal(clickFolds(el('button', '.sc-body', '.sumcard'), ''), false);
  assert.equal(clickFolds(el('summary', '.sumcard'), ''), false);
  assert.equal(clickFolds(el('button', '.sheet', '.sheet-wrap'), ''), false);
  assert.equal(clickFolds(el('p', '.conv.work .msgs'), 'selected words'), false);
});

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }; };

test('sumseen: the first sight only records, a later summary is new until its detail is opened', () => {
  const st = mem(), s = sumSeen(st);
  assert.equal(s.isNew('t1', 100), false);
  assert.equal(s.isNew('t1', 100), false);
  assert.equal(s.isNew('t1', 200), true);
  s.seen('t1', 200);
  assert.equal(s.isNew('t1', 200), false);
  s.seen('t1', 150); // an older date never lowers what was seen
  assert.equal(s.isNew('t1', 200), false);
  assert.equal(sumSeen(st).isNew('t1', 200), false, 'kept across reloads');
  assert.equal(sumSeen(st).isNew('t1', 300), true);
});

test('sumseen: keeps the most recent threads only, survives a broken or missing store', () => {
  const st = mem(), s = sumSeen(st, 'k', 2);
  s.isNew('a', 1); s.isNew('b', 2); s.isNew('c', 3);
  assert.deepEqual(Object.keys(JSON.parse(st.m.get('k')!)).sort(), ['b', 'c']);
  const bad = mem(); bad.setItem('k', '{oops');
  assert.equal(sumSeen(bad, 'k').isNew('a', 1), false);
  const none = sumSeen(null);
  assert.equal(none.isNew('a', 1), false);
  assert.equal(none.isNew('a', 2), true);
});
