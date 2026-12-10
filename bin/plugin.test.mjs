// What the plugin ships besides the command and its hooks: the skill, and no agent that records in the background.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('the plugin ships no keeper agent: the session records the thread itself', () => {
  assert.equal(existsSync(new URL('../agents/keeper.md', import.meta.url)), false)
  for (const doc of ['skills/ariadne/SKILL.md', 'README.md', 'docs/guide.md', 'docs/architecture.md']) {
    assert.doesNotMatch(read(doc), /keeper/i, doc)
  }
})

test('the plugin registers its MCP server, and the skill records through its tools', () => {
  const { mcpServers } = JSON.parse(read('.mcp.json'))
  assert.deepEqual(mcpServers.ariadne.args, ['${CLAUDE_PLUGIN_ROOT}/mcp/server.mjs'])
  const skill = read('skills/ariadne/SKILL.md')
  for (const tool of ['where', 'plan', 'start', 'done', 'add', 'change', 'correct']) assert.match(skill, new RegExp(`\`${tool}\``), tool)
})
