import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SERVER = fileURLToPath(new URL('./server.mjs', import.meta.url))
const CLI = fileURLToPath(new URL('../bin/ariadne.mjs', import.meta.url))
const MANIFEST = fileURLToPath(new URL('../.claude-plugin/plugin.json', import.meta.url))

const home = mkdtempSync(join(tmpdir(), 'ariadne-home-'))
const env = { ...process.env, ARIADNE_LANG: 'en', ARIADNE_HOME: home, ARIADNE_NOW: '2026-12-10T10:00Z' }
delete env.CLAUDE_CODE_SESSION_ID

function project() {
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-mcp-'))
  const init = spawnSync(process.execPath, [CLI, 'init'], { cwd: dir, encoding: 'utf8', env })
  assert.equal(init.status, 0, init.stderr)
  return dir
}

/** Sends `lines` (objects, or raw strings) to a server in `dir`, closes its stdin and returns the lines it answered. */
async function talk(lines, dir = project()) {
  const child = spawn(process.execPath, [SERVER], { cwd: tmpdir(), env: { ...env, CLAUDE_PROJECT_DIR: dir } })
  let out = ''
  let err = ''
  child.stdout.on('data', d => { out += d })
  child.stderr.on('data', d => { err += d })
  child.stdin.end(lines.map(l => (typeof l === 'string' ? l : JSON.stringify(l)) + '\n').join(''))
  const code = await new Promise(resolve => child.on('close', resolve))
  assert.equal(code, 0, err)
  assert.equal(err, '')
  assert.ok(out === '' || out.endsWith('\n'))
  return out.split('\n').filter(Boolean).map(l => JSON.parse(l))
}
const request = (id, method, params) => ({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) })
const INIT = request(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
const INITIALIZED = { jsonrpc: '2.0', method: 'notifications/initialized' }

test('.mcp.json registers this server through the plugin root', () => {
  const config = JSON.parse(readFileSync(fileURLToPath(new URL('../.mcp.json', import.meta.url)), 'utf8'))
  assert.deepEqual(config, { mcpServers: { ariadne: { command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/mcp/server.mjs'] } } })
})

test('initialize echoes the client protocol version and offers tools; the initialized notification gets no reply', async () => {
  const answers = await talk([INIT, INITIALIZED, request(2, 'ping')])
  assert.equal(answers.length, 2)
  const version = JSON.parse(readFileSync(MANIFEST, 'utf8')).version
  assert.deepEqual(answers[0], {
    jsonrpc: '2.0',
    id: 1,
    result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'ariadne', version } },
  })
  assert.deepEqual(answers[1], { jsonrpc: '2.0', id: 2, result: {} })
})

test('initialize with another protocol version echoes that one', async () => {
  const [answer] = await talk([request(7, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'old', version: '0' } })])
  assert.equal(answer.id, 7)
  assert.equal(answer.result.protocolVersion, '2024-11-05')
})

test('tools/list returns the ten tools with their input schemas', async () => {
  const [answer] = await talk([request(3, 'tools/list')])
  assert.deepEqual(answer.result.tools.map(t => t.name), ['where', 'plan', 'start', 'done', 'add', 'change', 'correct', 'answer', 'show', 'check'])
  for (const t of answer.result.tools) assert.equal(t.inputSchema.type, 'object')
})

test('tools/call runs a tool on the project in CLAUDE_PROJECT_DIR and answers with one text line', async () => {
  const answers = await talk([
    INIT,
    INITIALIZED,
    request(2, 'tools/call', { name: 'add', arguments: { kind: 'milestone', title: 'Build', what: 'Build it.' } }),
    request(3, 'tools/call', { name: 'where', arguments: {} }),
  ])
  assert.deepEqual(answers[1].result, { content: [{ type: 'text', text: 'added milestone m1 Build' }], isError: false })
  assert.match(answers[2].result.content[0].text, /^Position: none/)
  assert.match(answers[2].result.content[0].text, /m1 · milestone · Build/)
})

test('a tool that fails answers with isError and the CLI message, not a protocol error', async () => {
  const [answer] = await talk([request(2, 'tools/call', { name: 'start', arguments: { id: 'nope' } })])
  assert.deepEqual(answer.result, { content: [{ type: 'text', text: 'node nope not found' }], isError: true })
})

test('a project without a thread is a tool error that says to run ariadne init', async () => {
  const bare = mkdtempSync(join(tmpdir(), 'ariadne-mcp-bare-'))
  spawnSync('git', ['init', '-q'], { cwd: bare })
  const [answer] = await talk([request(2, 'tools/call', { name: 'where', arguments: {} })], bare)
  assert.equal(answer.result.isError, true)
  assert.match(answer.result.content[0].text, /ariadne init/)
})

test('an unknown method is -32601, an unknown tool -32602, bad JSON -32700; notifications stay silent', async () => {
  const answers = await talk([
    request(1, 'resources/list'),
    request(2, 'tools/call', { name: 'nope', arguments: {} }),
    '{not json',
    { jsonrpc: '2.0', method: 'notifications/unknown' },
    request(3, 'ping'),
  ])
  assert.deepEqual(answers.map(a => a.error?.code ?? a.result), [-32601, -32602, -32700, {}])
  assert.equal(answers[0].id, 1)
  assert.equal(answers[1].id, 2)
  assert.equal(answers[2].id, null)
  assert.equal(answers[3].id, 3)
})
