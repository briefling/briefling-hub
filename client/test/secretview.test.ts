import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Message, Person } from '../../protocol/frames.ts';
import { secretRecipients } from '../src/secretview.ts';

const people: Person[] = [
  { id: 'oscar', name: 'Oscar', kind: 'agent' }, { id: 'marcel', name: 'Marcel', kind: 'agent' }, { id: 'felix', name: 'Felix', kind: 'agent' },
  { id: 'hugo', name: 'Hugo', kind: 'agent' }, { id: 'old', name: 'Old', kind: 'agent', gone: true }, { id: 'u1', name: 'Nadia', kind: 'human' },
];
const msg = (id: string, author: Message['author'], text: string, extra: Partial<Message> = {}): Message => ({ id, thread: 't', author, type: 'text', text, at: 1, ...extra });

test('secretRecipients: in charge first, then mentioned, then who worked here; gone, unknown and humans left out', () => {
  const msgs = [
    msg('1', { kind: 'human', id: 'u1' }, 'Ask @Marcel and @old and @Nadia, maybe @nobody'),
    msg('2', { kind: 'agent', id: 'felix' }, 'done'),
    msg('3', { kind: 'agent', id: 'oscar' }, 'ok @Marcel'),
    msg('4', { kind: 'human', id: 'u1' }, '@Hugo', { deleted: { at: 2, by: 'u1' } }),
    msg('5', { kind: 'agent', id: 'stranger' }, 'hi'),
  ];
  const r = secretRecipients({ owner: 'oscar', working: ['hugo'] }, msgs, people, [{ id: 'oscar', state: 'active' }, { id: 'felix', state: 'active' }]);
  assert.deepEqual(r, [
    { id: 'oscar', group: 'owner', online: true },
    { id: 'marcel', group: 'mentioned', online: false },
    { id: 'felix', group: 'worked', online: true },
    { id: 'hugo', group: 'worked', online: false },
  ]);
});

test('secretRecipients: presence not known yet = online (the hub says no if not); the owner alone in an empty conversation', () => {
  assert.deepEqual(secretRecipients({ owner: 'oscar' }, [], people, undefined), [{ id: 'oscar', group: 'owner', online: true }]);
});
