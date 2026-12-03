// What the plugin ships besides the command and its hooks: the skill and the keeper agent.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const frontmatter = text => Object.fromEntries(
  text.split('\n---')[0].split('\n').slice(1)
    .map(line => line.match(/^([\w-]+):\s*(.*)$/)).filter(Boolean)
    .map(([, key, value]) => [key, value]),
)

test('the keeper agent records on the thread with the ariadne command only, on a small model', () => {
  const text = read('agents/keeper.md')
  const fields = frontmatter(text)
  assert.equal(fields.name, 'keeper')
  assert.equal(fields.tools, 'Bash, Read')
  assert.equal(fields.model, 'haiku')
  assert.match(text, /skills:\n {2}- ariadne:ariadne\n/)
  assert.match(text, /ariadne validate/)
})

test('the skill says when to hand a batch of records to the keeper', () => {
  assert.match(read('skills/ariadne/SKILL.md'), /`ariadne:keeper`/)
})

test('the README lists the keeper with what it is for', () => {
  assert.match(read('README.md'), /`ariadne:keeper`/)
})
