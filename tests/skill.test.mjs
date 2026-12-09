import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const md = readFileSync(new URL('../skills/trade-guard-fx/SKILL.md', import.meta.url), 'utf8');

test('SKILL.md frontmatter has a valid name and a description within the limit', () => {
  const fm = md.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(fm, 'SKILL.md starts with a frontmatter block');
  const field = (k) => (fm[1].match(new RegExp(`^${k}: (.+)$`, 'm')) || [])[1];
  assert.equal(field('name'), 'trade-guard-fx');
  const desc = field('description');
  assert.ok(desc && desc.length <= 1024, `description is ${desc?.length} characters; the limit is 1024`);
  // It is a plain YAML value: ": " or " #" inside it would break strict YAML parsers.
  assert.ok(!/: | #/.test(desc), 'description contains ": " or " #"');
});

test('SKILL.md has no dollar sign followed by a digit', () => {
  // Claude Code replaces $0, $1, $2... in a skill with the words passed to it,
  // so "risk $2.12" reached Claude as "risk with.12". Write "2.12 USD" instead.
  const hits = md.split('\n').flatMap((line, i) => (/\$\d|\$ARGUMENTS/.test(line) ? [`line ${i + 1}: ${line.trim()}`] : []));
  assert.deepEqual(hits, []);
});
