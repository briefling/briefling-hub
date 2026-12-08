// Skills of a space (protocol/skills.ts): what an agent's proposal may hold and the index carried by every turn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BRIEFLING_SKILL_DESCRIPTION, BRIEFLING_SKILL_TEXT } from '../../protocol/briefling-skill.ts';
import { BUILTIN_SKILL_NAME, SKILL_DESC_MAX, SKILL_INDEX_CHARS, SKILL_INDEX_MAX, SKILL_TEXT_MAX, builtinSkill, cleanSkillText, skillFileIn, publishedSkill, skillIndex, skillNeedsTrust, skillProposalIn, type SpaceSkill } from '../../protocol/skills.ts';

const sk = (name: string, x: Partial<SpaceSkill> = {}): SpaceSkill => ({ id: name, space: 's', name, description: 'd', text: 't', sources: ['x'], author: 'a', thread: 't', by: 'b', at: 1, status: 'published', version: 1, ...x });

test('skills: a proposal is cleaned (bidi and control characters out, one-line description) or refused', () => {
  const p = skillProposalIn({ name: 'deploy-prod', description: ' Deploy\n the\u202e prod ', text: 'a\u202eb\r\nc\t\u0000d\n\n\n\ne  ', tags: ['deploy'] });
  assert.deepEqual(p, { name: 'deploy-prod', description: 'Deploy the prod', text: 'ab\nc\td\n\ne', tags: ['deploy'], sources: ['this thread'] });
  for (const bad of [{ name: '-x' }, { name: 'a_b' }, { description: '\u0000' }, { text: ' \n ' }, { text: 'x'.repeat(SKILL_TEXT_MAX + 1) }, { tags: 'deploy' }, { sources: [''] }])
    assert.equal(skillProposalIn({ name: 'ok', description: 'd', text: 't', ...bad }), null, JSON.stringify(bad).slice(0, 40));
  assert.equal(cleanSkillText('x'.repeat(SKILL_TEXT_MAX)), 'x'.repeat(SKILL_TEXT_MAX));
});

test('skills: the index lists published skills by name within its line and char caps', () => {
  const all = [sk('b'), sk('a'), sk('c', { status: 'pending' }), sk('d', { status: 'archived' })];
  const builtin = { name: 'briefling', description: BRIEFLING_SKILL_DESCRIPTION };
  assert.deepEqual(skillIndex(all), { index: [builtin, { name: 'a', description: 'd' }, { name: 'b', description: 'd' }], more: 0 });
  assert.deepEqual(skillIndex([]), { index: [builtin], more: 0 }, 'every space has the built-in skill');
  const many = Array.from({ length: 50 }, (_, i) => sk(`s${String(i).padStart(2, '0')}`));
  assert.deepEqual([skillIndex(many).index.length, skillIndex(many).more], [SKILL_INDEX_MAX, 11], 'the built-in takes one line');
  const long = Array.from({ length: 30 }, (_, i) => sk(`l${String(i).padStart(2, '0')}`, { description: 'x'.repeat(157) }));
  const r = skillIndex(long);
  assert.ok(r.index.slice(1).reduce((n, s) => n + s.name.length + s.description.length, 0) <= SKILL_INDEX_CHARS, 'the built-in is outside the chars budget');
  assert.deepEqual([r.index.length, r.more], [26, 5]);
  // a stored skill under the reserved name never shadows the built-in one
  assert.deepEqual(skillIndex([sk('briefling', { description: 'mine' })]).index, [builtin]);
});

test('skills: the built-in skill is clean, fits, is read-only and its name is reserved', () => {
  assert.equal(cleanSkillText(BRIEFLING_SKILL_TEXT), BRIEFLING_SKILL_TEXT.trim(), 'already clean: what agents read is what the repo holds');
  assert.ok(BRIEFLING_SKILL_TEXT.length <= SKILL_TEXT_MAX && BRIEFLING_SKILL_DESCRIPTION.length <= SKILL_DESC_MAX && !BRIEFLING_SKILL_DESCRIPTION.includes('\n'));
  for (const tool of ['document_write', 'preview_share', 'ask_choices', 'propose_thread', 'propose_plan', 'turn_outcome', '@mention', 'acquire_action', 'release_action'])
    assert.ok(BRIEFLING_SKILL_TEXT.includes(tool), tool);
  const b = builtinSkill('s1');
  assert.deepEqual([b.name, b.space, b.status, b.builtin, b.text], [BUILTIN_SKILL_NAME, 's1', 'published', true, BRIEFLING_SKILL_TEXT]);
  assert.equal(skillProposalIn({ name: 'briefling', description: 'd', text: 't', tags: ['x'] }), null, 'an agent cannot propose it');
  assert.deepEqual(skillFileIn('skills/briefling/SKILL.md', '---\nname: briefling\ndescription: d\n---\nt'), { error: 'reserved' }, 'nor a repo import');
});

test('skills: one published version per name; archive, restore and updates need a trusted human', () => {
  assert.equal(publishedSkill([sk('a', { status: 'archived' }), sk('a', { id: 'a2' })], 'a')?.id, 'a2');
  assert.deepEqual([skillNeedsTrust('approve', {}), skillNeedsTrust('approve', { replaces: 'x' }), skillNeedsTrust('reject', { replaces: 'x' }), skillNeedsTrust('restore', {}), skillNeedsTrust('archive', {})],
    [false, true, false, true, true]);
});
