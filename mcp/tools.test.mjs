import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { parse } from '../src/graph.mjs'
import { TOOLS, callTool } from './tools.mjs'

// The answers are checked in English; the registry of projects and the clock stay out of the real ones.
process.env.ARIADNE_LANG = 'en'
process.env.ARIADNE_HOME = mkdtempSync(join(tmpdir(), 'ariadne-home-'))
process.env.ARIADNE_NOW = '2026-12-10T10:00Z'
delete process.env.CLAUDE_CODE_SESSION_ID

const CLI = fileURLToPath(new URL('../bin/ariadne.mjs', import.meta.url))

/** A fresh ariadne project (`ariadne init` in a temp dir) with a result file to point proofs at. */
function project() {
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-mcp-'))
  const init = spawnSync(process.execPath, [CLI, 'init'], { cwd: dir, encoding: 'utf8' })
  assert.equal(init.status, 0, init.stderr)
  writeFileSync(join(dir, 'result.md'), '# Result\n')
  return dir
}
const nodes = dir => parse(readFileSync(join(dir, '.ariadne', 'graph.jsonl'), 'utf8'))
const node = (dir, id) => nodes(dir).find(n => n.id === id)
const call = (dir, name, args) => callTool(name, args, { dir })
const ok = (dir, name, args) => {
  const r = call(dir, name, args)
  assert.equal(r.isError, undefined, r.text)
  return r.text
}
/** A project with two milestones, a plan of two steps in the first and a decision open in the second. */
function seeded() {
  const dir = project()
  ok(dir, 'add', { kind: 'milestone', title: 'Build', what: 'Build it.' })
  ok(dir, 'add', { kind: 'milestone', title: 'Ship', what: 'Ship it.' })
  ok(dir, 'plan', { under: 'm1', steps: [{ title: 'Write code', what: 'Write the code.' }, { title: 'Test code' }], approved: 'chat 2026-12-10: "go"' })
  ok(dir, 'add', { kind: 'decision', title: 'Pick a registry', what: 'Which registry to publish to.', under: 'm2' })
  return dir
}

test('the tool list names the ten tools, each with a description and a flat input schema', () => {
  assert.deepEqual(TOOLS.map(t => t.name), ['where', 'plan', 'start', 'done', 'add', 'change', 'correct', 'answer', 'show', 'check'])
  for (const t of TOOLS) {
    assert.ok(t.description.length > 20, t.name)
    assert.equal(t.inputSchema.type, 'object', t.name)
  }
  // Every kind of node the graph knows can be added, the investigator's list included.
  assert.deepEqual([...TOOLS.find(t => t.name === 'add').inputSchema.properties.kind.enum].sort(), ['decision', 'detour', 'list', 'milestone', 'point', 'risk', 'step'])
})

test('add writes a node and answers with the one line apply logs', () => {
  const dir = project()
  assert.equal(ok(dir, 'add', { kind: 'milestone', title: 'Build', what: 'Build it.' }), 'added milestone m1 Build')
  assert.equal(node(dir, 'm1').what, 'Build it.')
  assert.equal(ok(dir, 'add', { kind: 'risk', title: 'Slow CI', what: 'CI may be slow.', under: 'm1' }), 'added risk m1.1 Slow CI under m1')
  assert.equal(node(dir, 'm1.1').parent, 'm1')
  assert.equal(ok(dir, 'add', { kind: 'list', title: 'Why slow?', what: 'The investigation.', under: 'm1' }), 'added list m1.2 Why slow? under m1')
})

test('plan records the steps with the approval, and the first one starts when planned under the position', () => {
  const dir = project()
  ok(dir, 'add', { kind: 'milestone', title: 'Build', what: 'Build it.', start: true })
  const text = ok(dir, 'plan', { under: 'm1', steps: [{ title: 'Write code', what: 'Write the code.' }, { title: 'Test code' }], approved: 'chat 2026-12-10: "ok"' })
  assert.equal(text, 'plan for Build: Write code → Test code; started m1.1 Write code')
  assert.deepEqual(node(dir, 'm1.1').proof, [{ type: 'message', ref: 'chat 2026-12-10: "ok"' }])
  assert.equal(node(dir, 'm1.1').what, 'Write the code.')
  assert.deepEqual(node(dir, 'm1.2').after, ['m1.1'])
})

test('plan without the approval is refused', () => {
  const dir = project()
  ok(dir, 'add', { kind: 'milestone', title: 'Build', what: 'Build it.' })
  const r = call(dir, 'plan', { under: 'm1', steps: [{ title: 'A' }] })
  assert.equal(r.isError, true)
  assert.match(r.text, /approved/)
})

test('start makes a step the position', () => {
  const dir = seeded()
  assert.equal(ok(dir, 'start', { id: 'm1.1' }), 'started m1.1 Write code')
  assert.equal(node(dir, 'm1.1').status, 'active')
})

test('done closes a step with a file proof and starts the next one', () => {
  const dir = seeded()
  ok(dir, 'start', { id: 'm1.1' })
  const text = ok(dir, 'done', { id: 'm1.1', outcome: 'Code written.', file: 'result.md' })
  assert.equal(text, 'closed m1.1 Write code: Code written.; started m1.2 Test code')
  assert.equal(node(dir, 'm1.1').status, 'done')
  assert.deepEqual(node(dir, 'm1.1').proof.at(-1), { type: 'file', ref: 'result.md' })
})

test('done on a decision needs the user\'s word, recorded as a chat message', () => {
  const dir = seeded()
  const refused = call(dir, 'done', { id: 'm2.1', outcome: 'npm', file: 'result.md' })
  assert.equal(refused.isError, true)
  assert.match(refused.text, /m2\.1/)
  assert.equal(node(dir, 'm2.1').status, 'todo')
  ok(dir, 'done', { id: 'm2.1', outcome: 'Publish to npm.', said: 'npm it is' })
  assert.equal(node(dir, 'm2.1').status, 'done')
  assert.deepEqual(node(dir, 'm2.1').proof.at(-1), { type: 'message', ref: 'chat 2026-12-10: npm it is' })
})

test('done with only a message answers in one line and warns on a second that the result lives in the chat', () => {
  const dir = seeded()
  ok(dir, 'start', { id: 'm1.1' })
  const text = ok(dir, 'done', { id: 'm1.1', outcome: 'Code written.', said: 'looks fine' })
  const [line, warning, ...rest] = text.split('\n')
  assert.match(line, /^closed m1\.1 Write code/)
  assert.match(warning, /^m1\.1 closes with no file or commit/)
  assert.doesNotMatch(warning, /ariadne:|⚠/)
  // The hint names the tool to use, never a command for the shell.
  assert.match(warning, /change m1\.1 file/)
  assert.doesNotMatch(warning, /ariadne fill|--file|plugin list/)
  assert.deepEqual(rest, [])
})

test('change pauses, waits, defers, replaces, notes and attaches a file', () => {
  const dir = seeded()
  ok(dir, 'start', { id: 'm1.1' })
  assert.equal(ok(dir, 'change', { id: 'm1.1', action: 'pause' }), 'back among the todo steps m1.1 Write code')
  assert.equal(node(dir, 'm1.1').status, 'todo')
  assert.equal(ok(dir, 'change', { id: 'm1.2', action: 'wait', text: 'review from Ann' }), 'waiting m1.2 Test code: review from Ann')
  assert.equal(node(dir, 'm1.2').waiting_on, 'review from Ann')
  assert.equal(ok(dir, 'change', { id: 'm1.2', action: 'defer', to: 'm2' }), 'deferred m1.2 Test code to Ship (m2.2)')
  assert.equal(node(dir, 'm1.2').status, 'deferred')
  assert.equal(ok(dir, 'change', { id: 'm1.1', action: 'replace', to: 'm2.2' }), 'replaced m1.1 Write code with m2.2')
  assert.equal(node(dir, 'm1.1').replaced_by, 'm2.2')
  assert.match(ok(dir, 'change', { id: 'm2.2', action: 'note', text: 'keep it small' }), /^proof for m2\.2: message chat 2026-12-10: keep it small(\n|$)/)
  assert.deepEqual(node(dir, 'm2.2').proof.at(-1), { type: 'message', ref: 'chat 2026-12-10: keep it small' })
  assert.match(ok(dir, 'change', { id: 'm2.2', action: 'file', text: 'result.md' }), /^proof for m2\.2: file result\.md(\n|$)/)
})

test('change says what is missing for an action', () => {
  const dir = seeded()
  for (const [action, word] of [['wait', 'text'], ['defer', 'to'], ['replace', 'to'], ['note', 'text'], ['file', 'text']]) {
    const r = call(dir, 'change', { id: 'm1.2', action })
    assert.equal(r.isError, true, action)
    assert.match(r.text, new RegExp(`${action}.*${word}`), action)
  }
})

test('correct records the user\'s own moves, undo, confirmation and rejection', () => {
  const dir = seeded()
  assert.equal(ok(dir, 'correct', { action: 'move', id: 'm1.2', to: 'm2' }), 'moved m1.2 under m2 (your correction)')
  assert.equal(node(dir, 'm1.2').parent, 'm2')
  assert.equal(ok(dir, 'correct', { action: 'undo' }), 'undone: m1.2 goes back under m1')
  assert.equal(node(dir, 'm1.2').parent, 'm1')
  assert.match(ok(dir, 'correct', { action: 'confirm', all: true }), /^confirmed \d+ changes$/)
  assert.equal(node(dir, 'm1').review, undefined)
  assert.equal(ok(dir, 'correct', { action: 'reject', id: 'm1.2', to: 'm1.1' }), 'rejected m1.2 Test code: kept on record, outside the plan')
  assert.equal(node(dir, 'm1.2').replaced_by, 'm1.1')
})

test('where gives the position and every open node, including a decision in another milestone', () => {
  const dir = seeded()
  ok(dir, 'start', { id: 'm1.1' })
  ok(dir, 'add', { kind: 'detour', title: 'Fix the build', what: 'The build broke.' })
  ok(dir, 'change', { id: 'm1.2', action: 'wait', text: 'review from Ann' })
  const lines = ok(dir, 'where', {}).split('\n')
  assert.match(lines[0], /^Position: m1\.1 · step · Write code/)
  for (const expected of ['m1 · milestone · Build', 'm2 · milestone · Ship', 'm2.1 · decision · Pick a registry', 'm1.3 · detour · Fix the build', 'm1.2 · waiting · Test code']) {
    assert.ok(lines.some(l => l.startsWith(expected)), `${expected}\n${lines.join('\n')}`)
  }
  assert.ok(lines.some(l => l.includes('review from Ann')))
})

test('where lists the todo steps of the current milestone and never truncates a title', () => {
  const dir = seeded()
  ok(dir, 'start', { id: 'm1.1' })
  const long = 'A title long enough for a careless summary to cut it, that must come whole'
  ok(dir, 'add', { kind: 'step', title: long, what: 'Long.', under: 'm1' })
  const text = ok(dir, 'where', {})
  assert.match(text, /^m1\.2 · step · Test code$/m)
  assert.ok(text.includes(`m1.3 · step · ${long}`))
})

test('where speaks the project language', () => {
  const dir = seeded()
  ok(dir, 'start', { id: 'm1.1' })
  writeFileSync(join(dir, '.ariadne', 'config.json'), JSON.stringify({ lang: 'it' }))
  delete process.env.ARIADNE_LANG
  try {
    assert.match(ok(dir, 'where', {}), /^Posizione: m1\.1 · passo · Write code/)
    assert.match(ok(dir, 'add', { kind: 'step', title: 'Altro', what: 'Altro.', under: 'm1' }), /^aggiunto passo m1\.3 Altro sotto m1/)
  } finally {
    process.env.ARIADNE_LANG = 'en'
  }
})

test('outside an ariadne project every tool says the thread is not set up', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-mcp-none-'))
  mkdirSync(join(dir, '.git'))
  for (const [name, args] of [['where', {}], ['start', { id: 'a' }]]) {
    const r = call(dir, name, args)
    assert.equal(r.isError, true, name)
    assert.match(r.text, /ariadne init/, name)
  }
})

test('a refusal of apply comes back as an error with the CLI message, and the graph is untouched', () => {
  const dir = seeded()
  const before = readFileSync(join(dir, '.ariadne', 'graph.jsonl'), 'utf8')
  const r = call(dir, 'start', { id: 'nope' })
  assert.deepEqual(r, { text: 'node nope not found', isError: true })
  assert.equal(readFileSync(join(dir, '.ariadne', 'graph.jsonl'), 'utf8'), before)
})

test('an unknown tool or a missing argument is an error, not a crash', () => {
  const dir = seeded()
  assert.equal(call(dir, 'nope', {}).isError, true)
  const r = call(dir, 'start', {})
  assert.equal(r.isError, true)
  assert.match(r.text, /id/)
})

test('answer replies to the open comments on a node', () => {
  const dir = seeded()
  const file = join(dir, 'ops.json')
  writeFileSync(file, JSON.stringify([{ op: 'comment', id: 'm1.1', text: 'Why this way?' }]))
  assert.equal(spawnSync(process.execPath, [CLI, 'apply', file, '--by', 'user'], { cwd: dir, encoding: 'utf8' }).status, 0)
  ok(dir, 'answer', { id: 'm1.1', text: 'Because it is simpler.' })
  assert.equal(node(dir, 'm1.1').comments[0].answer.text, 'Because it is simpler.')
  assert.equal(call(dir, 'answer', { id: 'm1.1' }).isError, true)
})

test('show prints a node and, with why, the chain that led to it', () => {
  const dir = seeded()
  assert.match(ok(dir, 'show', { id: 'm1.1' }), /Write code/)
  assert.match(ok(dir, 'show', { id: 'm1.1', why: true }), /m1/)
  assert.equal(call(dir, 'show', {}).isError, true)
})

test('check reports what would be lost at /clear', () => {
  const dir = seeded()
  assert.ok(ok(dir, 'check', {}).length > 0)
})
