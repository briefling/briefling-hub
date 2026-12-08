import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sortItems, type OpenItem } from '../src/openbar.ts';
import { FOLDABLE, clickFolds } from '../src/sumfold.ts';

const it = (key: string, at: number): OpenItem => ({ key, kind: 'doc', at, label: key, detail: '', on: false });

test('open bar: the latest first across documents and previews; undated ones keep their order, after the dated', () => {
  const docs = [it('doc:b', 30), it('doc:a', 10)], pvs = [it('pv:y', 20), it('pv:old2', 0), it('pv:old1', 0)];
  assert.deepEqual(sortItems([...docs, ...pvs]).map(x => x.key), ['doc:b', 'pv:y', 'doc:a', 'pv:old2', 'pv:old1']);
  assert.deepEqual(docs.map(x => x.key), ['doc:b', 'doc:a'], 'the input is not sorted in place');
});

test('open bar: a click in the bar keeps it open and folds the Summary, and the other way round', () => {
  const el = (...sels: string[]) => sels.map(s => ({ matches: (q: string) => q.split(', ').includes(s) }));
  const keeps = Object.fromEntries(FOLDABLE);
  const inBar = el('button', '.ob-body', '.obar'), inSum = el('summary', '.sumcard');
  assert.deepEqual([clickFolds(inBar, '', keeps['.obar']), clickFolds(inBar, '', keeps['.sumcard'])], [false, true]);
  assert.deepEqual([clickFolds(inSum, '', keeps['.obar']), clickFolds(inSum, '', keeps['.sumcard'])], [true, false]);
  assert.equal(clickFolds(el('p', '.msgs'), '', keeps['.obar']), true, 'a click in the messages folds it');
});
