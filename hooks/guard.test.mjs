import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { toolFor } from './guard.mjs'

const GUARD = fileURLToPath(new URL('./guard.mjs', import.meta.url))

test('an ariadne command a tool does is refused with the tool to use', () => {
  assert.equal(toolFor('ariadne plan m1 "A" --ref "chat"'), 'plan')
  assert.equal(toolFor('node bin/ariadne.mjs why m3.2'), 'show')
  assert.equal(toolFor('cd x && node /p/bin/ariadne.mjs check --clear'), 'check')
  assert.equal(toolFor('ariadne fill m1 --message "chat"'), 'change')
  assert.equal(toolFor('ariadne confirm --all'), 'correct')
})

test('tests, git, commands with no tool and a deduction with --after pass', () => {
  for (const command of [
    'node --test bin/ariadne.test.mjs',
    'git commit -m "ariadne plan the thing"',
    'ariadne init', 'node bin/ariadne.mjs migrate --apply', 'ariadne open m1', 'ariadne recover main',
    'ariadne add point "X" --under m1 --after m1.1,m1.2 --why "y"',
    'rg "ariadne start" README.md',
  ]) assert.equal(toolFor(command), null, command)
})

test('the hook denies through PreToolUse and stays silent otherwise', () => {
  const run = command => spawnSync(process.execPath, [GUARD], { encoding: 'utf8', input: JSON.stringify({ tool_input: { command } }) })
  const denied = JSON.parse(run('ariadne start m1.2').stdout).hookSpecificOutput
  assert.equal(denied.permissionDecision, 'deny')
  assert.match(denied.permissionDecisionReason, /start/)
  assert.equal(run('git status').stdout, '')
})
