import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { register } from './projects.mjs'
import { PACKAGE, resolvePath, serve, serveAll } from './serve.mjs'

// The token a page gets from the server, in a meta of the viewer: /act takes it, nothing else (m7.4).
const tokenOf = async url => (await fetch(url).then(r => r.text())).match(/<meta name="ariadne-token" content="([^"]+)"/)?.[1]

test('every import of the viewer scripts reaches a served file from a project page under /p/<id>/', () => {
  const page = readFileSync(join(PACKAGE, 'viewer/index.html'), 'utf8')
  const { imports } = JSON.parse(page.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1])
  const mapped = url => {
    const key = Object.keys(imports).find(k => k.startsWith('/') && url.startsWith(k))
    return key ? imports[key] + url.slice(key.length) : url
  }
  for (const file of ['app.js', 'model.js', 'nav.js', 'views.js', 'tabs.js', 'drafts.js', 'settings.js', 'i18n.js', 'icons.js']) {
    const text = readFileSync(join(PACKAGE, 'viewer', file), 'utf8')
    for (const [, spec] of text.matchAll(/from '((?:\.\.?\/|\/)[^']+)'/g)) {
      const url = mapped(new URL(spec, `http://localhost/p/demo/${file}`).pathname)
      const local = url.startsWith('/p/demo/') ? url.slice('/p/demo'.length) : url
      assert.ok(resolvePath(local), `${file}: ${spec} → ${url}`)
    }
  }
})

test('the page and its scripts come from viewer/, the logic from src/, the data from .ariadne/', () => {
  assert.equal(resolvePath('/'), 'viewer/index.html')
  assert.equal(resolvePath('/app.js?v=1'), 'viewer/app.js')
  assert.equal(resolvePath('/src/graph.mjs'), 'src/graph.mjs')
  assert.equal(resolvePath('/.ariadne/graph.jsonl'), '.ariadne/graph.jsonl')
})

test('nothing outside those folders is served', () => {
  assert.equal(resolvePath('/../CLAUDE.md'), null)
  assert.equal(resolvePath('/src/../bin/ariadne.mjs'), null)
  assert.equal(resolvePath('/%2e%2e/CLAUDE.md'), null)
  assert.equal(resolvePath('/.ariadne/../.git/config'), null)
  assert.equal(resolvePath('/.git/config'), null)
})

test('in any project the page and the logic come from the package, the data from the project', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-serve-'))
  mkdirSync(join(dir, '.ariadne'))
  writeFileSync(join(dir, '.ariadne', 'graph.jsonl'), '{"id":"x"}\n')
  const server = serve(dir, 0)
  await new Promise(resolve => server.on('listening', resolve))
  const get = path => fetch(`http://127.0.0.1:${server.address().port}${path}`).then(r => r.status === 200 ? r.text() : r.status)
  try {
    assert.match(await get('/'), /<html/i)
    assert.match(await get('/src/graph.mjs'), /export/)
    assert.equal(await get('/.ariadne/graph.jsonl'), '{"id":"x"}\n')
    assert.equal(await get('/root'), dir)
  } finally {
    server.close()
  }
})

test('the viewer says which package runs it, and closes on a quit that only ariadne sends', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-serve-'))
  const server = serve(dir, 0)
  await new Promise(resolve => server.on('listening', resolve))
  const at = `http://127.0.0.1:${server.address().port}`
  const closed = new Promise(resolve => server.on('close', resolve))
  assert.equal(await fetch(`${at}/package`).then(r => r.text()), PACKAGE)
  // A page from another site can send a plain POST, never this header without the server's consent.
  assert.equal((await fetch(`${at}/quit`, { method: 'POST' })).status, 404)
  assert.equal(server.listening, true)
  assert.equal((await fetch(`${at}/quit`, { method: 'POST', headers: { 'x-ariadne-quit': '1' } })).status, 200)
  await closed
  assert.equal(server.listening, false)
})

test('POST /act confirms, rejects and comments as you, only with its header and on known operations', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-serve-'))
  mkdirSync(join(dir, '.ariadne'))
  const node = (id, fields) => JSON.stringify({ id, kind: 'step', title: id, status: 'todo', what: `${id}.`, proof: [{ type: 'message', ref: 'chat' }], by: 'agent', at: '2026-11-17', ...fields })
  writeFileSync(join(dir, '.ariadne', 'graph.jsonl'), [node('m1', { kind: 'milestone', status: 'active', review: 'confirm' }), node('a', { parent: 'm1' })].join('\n') + '\n')
  const server = serve(dir, 0)
  await new Promise(resolve => server.on('listening', resolve))
  const token = await tokenOf(`http://127.0.0.1:${server.address().port}/`)
  const act = (body, headers = { 'x-ariadne-act': token }) => fetch(`http://127.0.0.1:${server.address().port}/act`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  const graph = () => readFileSync(join(dir, '.ariadne', 'graph.jsonl'), 'utf8')
  try {
    assert.equal((await act({ op: 'confirm', id: 'm1' }, {})).status, 403)
    // The old fixed value a page from another site could guess no longer opens the door.
    assert.equal((await act({ op: 'confirm', id: 'm1' }, { 'x-ariadne-act': '1' })).status, 403)
    assert.equal((await act({ op: 'start', id: 'a' })).status, 400)
    assert.equal((await act({ op: 'confirm', id: '../x' })).status, 400)
    const r = await act({ op: 'comment', id: 'a', text: 'Why?' })
    assert.equal(r.status, 200, await r.clone().text())
    assert.match(graph(), /"comments":\[\{"at":"[^"]+","text":"Why\?"\}\]/)
    assert.equal((await act({ op: 'confirm', id: 'm1' })).status, 200)
    assert.doesNotMatch(graph(), /"review"/)
    assert.match(graph(), /"confirmed"/)
    const missing = await act({ op: 'reject', id: 'ghost' })
    assert.equal(missing.status, 409)
    assert.match(await missing.text(), /ghost/)
  } finally {
    server.close()
  }
})

test('POST /act takes any id the CLI takes, with a dash too, and still refuses ids that are not ids', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-serve-'))
  mkdirSync(join(dir, '.ariadne'))
  writeFileSync(join(dir, '.ariadne', 'graph.jsonl'), JSON.stringify({ id: 'pd-1001', kind: 'milestone', title: 'Prova', status: 'todo', what: 'x', proof: [{ type: 'message', ref: 'chat' }], by: 'agent', at: '2026-12-02', review: 'confirm' }) + '\n')
  const server = serve(dir, 0)
  await new Promise(resolve => server.on('listening', resolve))
  const token = await tokenOf(`http://127.0.0.1:${server.address().port}/`)
  const act = body => fetch(`http://127.0.0.1:${server.address().port}/act`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ariadne-act': token }, body: JSON.stringify(body) })
  try {
    const r = await act({ op: 'comment', id: 'pd-1001', text: 'Why?' })
    assert.equal(r.status, 200, await r.clone().text())
    assert.match(readFileSync(join(dir, '.ariadne', 'graph.jsonl'), 'utf8'), /"comments":\[\{"at":"[^"]+","text":"Why\?"\}\]/)
    for (const id of ['a b', '../x', '--all', '-x', '']) assert.equal((await act({ op: 'comment', id, text: 'Why?' })).status, 400, id)
  } finally {
    server.close()
  }
})

test('POST /act answers only to a page served from 127.0.0.1 or localhost, not to a rebound name', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-serve-'))
  mkdirSync(join(dir, '.ariadne'))
  const server = serve(dir, 0)
  await new Promise(resolve => server.on('listening', resolve))
  const token = await tokenOf(`http://127.0.0.1:${server.address().port}/`)
  const post = host => new Promise(resolve => {
    const req = request({ host: '127.0.0.1', port: server.address().port, path: '/act', method: 'POST', headers: { host, 'x-ariadne-act': token } }, res => resolve(res.statusCode))
    req.end(JSON.stringify({ op: 'confirmAll' }))
  })
  try {
    assert.equal(await post('evil.example:80'), 403)
    assert.notEqual(await post(`localhost:${server.address().port}`), 403)
  } finally {
    server.close()
  }
})

// Two registered projects for the shared server: a, on its step a1, with a milestone to confirm; b, empty.
function registry() {
  const home = mkdtempSync(join(tmpdir(), 'ariadne-home-'))
  const place = mkdtempSync(join(tmpdir(), 'ariadne-all-'))
  const node = (id, fields) => JSON.stringify({ id, kind: 'step', title: `T ${id}`, status: 'todo', what: 'x', proof: [{ type: 'message', ref: 'chat' }], by: 'agent', at: '2026-12-02', ...fields })
  const a = join(place, 'alpha')
  mkdirSync(join(a, '.ariadne'), { recursive: true })
  writeFileSync(join(a, '.ariadne', 'graph.jsonl'), [node('m1', { kind: 'milestone', status: 'active', review: 'confirm' }), node('a1', { parent: 'm1', status: 'active' })].join('\n') + '\n')
  writeFileSync(join(a, '.ariadne', 'thread.json'), JSON.stringify({ current: 'a1' }))
  writeFileSync(join(a, '.ariadne', 'log.jsonl'), JSON.stringify({ at: '2026-12-02T09:30Z', id: 'a1', op: 'start', text: 'started' }) + '\n')
  const b = join(place, 'beta')
  mkdirSync(join(b, '.ariadne'), { recursive: true })
  register(a, { home, at: '2026-12-02T09:00Z' })
  register(b, { home, at: '2026-12-01T09:00Z' })
  return { home, a, b }
}

test('the shared server lists every registered project with where it stands', async () => {
  const { home, a } = registry()
  const server = serveAll(0, { home })
  await new Promise(resolve => server.on('listening', resolve))
  const at = `http://127.0.0.1:${server.address().port}`
  try {
    assert.match(await fetch(`${at}/`).then(r => r.text()), /<html/i)
    const list = await fetch(`${at}/projects`).then(r => r.json())
    assert.deepEqual(list.map(p => p.id), ['alpha', 'beta'])
    assert.deepEqual(list[0], { id: 'alpha', name: 'alpha', root: a, seen: '2026-12-02T09:00Z', missing: false, live: false, milestone: { id: 'm1', title: 'T m1' }, current: { id: 'a1', title: 'T a1' }, toConfirm: 1, last: '2026-12-02T09:30Z' })
    assert.equal(list[1].current, null)
  } finally {
    server.close()
  }
})

test('each project lives under /p/<id>/: its page, its data, its acts; the logic comes from the package', async () => {
  const { home, a } = registry()
  const server = serveAll(0, { home })
  await new Promise(resolve => server.on('listening', resolve))
  const at = `http://127.0.0.1:${server.address().port}`
  try {
    const bare = await fetch(`${at}/p/alpha`, { redirect: 'manual' })
    assert.equal(bare.status, 301)
    assert.equal(bare.headers.get('location'), '/p/alpha/')
    assert.match(await fetch(`${at}/p/alpha/.ariadne/graph.jsonl`).then(r => r.text()), /"id":"a1"/)
    assert.equal(await fetch(`${at}/p/alpha/root`).then(r => r.text()), a)
    assert.match(await fetch(`${at}/src/graph.mjs`).then(r => r.text()), /export/)
    assert.equal((await fetch(`${at}/p/nobody/root`)).status, 404)
    const token = await tokenOf(`${at}/p/alpha/`)
    const act = (headers, project = 'alpha') => fetch(`${at}/p/${project}/act`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ op: 'comment', id: 'a1', text: 'Why?' }) })
    assert.equal((await act({ 'x-ariadne-act': '1' })).status, 403)
    const r = await act({ 'x-ariadne-act': token })
    assert.equal(r.status, 200, await r.clone().text())
    assert.match(readFileSync(join(a, '.ariadne', 'graph.jsonl'), 'utf8'), /"text":"Why\?"/)
  } finally {
    server.close()
  }
})
