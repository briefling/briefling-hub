import { test } from 'node:test';
import assert from 'node:assert/strict';
import { popoutOk, previewInWindow } from '../src/popout.ts';

test('open in a window: a desktop browser wide enough', () => {
  assert.equal(popoutOk(null, 1280, false), true);
  assert.equal(popoutOk(null, 701, false), true);
});

test('open in a window: never on a phone or tablet, in the iOS installed app, nor on a narrow window', () => {
  assert.equal(popoutOk('ios', 1280, false), false); // an iPad (Macintosh + touch) too
  assert.equal(popoutOk('android', 1280, false), false);
  assert.equal(popoutOk(null, 1280, true), false);
  assert.equal(popoutOk(null, 700, false), false);
});

test('open preview: straight to its window where « Open in a window » shows, the overlay elsewhere, voice never', () => {
  assert.equal(previewInWindow({}, popoutOk(null, 1280, false)), true);
  assert.equal(previewInWindow({}, popoutOk('ios', 1280, false)), false); // phone, tablet: the overlay as before
  assert.equal(previewInWindow({}, popoutOk(null, 600, false)), false);
  assert.equal(previewInWindow({}, popoutOk(null, 1280, true)), false); // iOS installed app
  assert.equal(previewInWindow({ voice: true }, true), false); // the voice panel docks in the composer
});
