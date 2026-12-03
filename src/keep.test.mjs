import { test } from 'node:test'
import assert from 'node:assert/strict'

import { claudeArgs, keeperInput, readResult, worthRunning } from './keep.mjs'

const turn = fields => ({ prompt: 'fai X', said: [], commands: [], written: [], asked: [], ...fields })

test('a turn with work, a question asked or a request runs the keeper at once', () => {
  assert.equal(worthRunning([turn({ commands: [{ command: 'node --test' }] })]), true)
  assert.equal(worthRunning([turn({ written: ['/a/b.mjs'] })]), true)
  assert.equal(worthRunning([turn({ prompt: 'cosa fa X?', asked: [{ question: 'A o B?' }] })]), true)
  assert.equal(worthRunning([turn({ prompt: 'ok, procedi' })]), true)
})

test('questions alone wait for a batch of five, or for the end of the session', () => {
  const ask = turn({ prompt: 'come funziona il viewer?' })
  assert.equal(worthRunning([]), false)
  assert.equal(worthRunning([ask, ask]), false)
  assert.equal(worthRunning([ask, ask, ask, ask, ask]), true)
  assert.equal(worthRunning([ask], { flush: true }), true)
})

test('the keeper reads its rules, then the project, then the facts', () => {
  const text = keeperInput({ rules: 'RULES', root: '/work/p', facts: 'FACTS' })
  assert.ok(text.indexOf('RULES') < text.indexOf('/work/p'))
  assert.ok(text.indexOf('/work/p') < text.indexOf('FACTS'))
  assert.match(text, /only what concerns this project/)
})

test('the model runs headless, on Haiku, with no tools, no hooks and no saved session', () => {
  const args = claudeArgs({ model: 'haiku' })
  assert.deepEqual(args.slice(0, 3), ['-p', '--model', 'haiku'])
  for (const flag of ['--tools', '--strict-mcp-config', '--no-session-persistence']) assert.ok(args.includes(flag), flag)
  assert.equal(JSON.parse(args[args.indexOf('--settings') + 1]).disableAllHooks, true)
  assert.equal(args[args.indexOf('--output-format') + 1], 'json')
})

test('readResult takes the text, the cost and the time out of the json output; garbage is an error', () => {
  const out = JSON.stringify({ result: '{"ops":[]}', total_cost_usd: 0.004, duration_ms: 2100, is_error: false })
  assert.deepEqual(readResult(out), { text: '{"ops":[]}', cost: 0.004, ms: 2100 })
  assert.match(readResult('Not logged in').error, /Not logged in/)
  assert.match(readResult(JSON.stringify({ result: 'boom', is_error: true })).error, /boom/)
})
