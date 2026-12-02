import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { leave, listProjects, openSessions, overview, register } from './projects.mjs'

const place = () => mkdtempSync(join(tmpdir(), 'ariadne-projects-'))
const project = (parent, name) => {
  const root = join(parent, name)
  mkdirSync(join(root, '.ariadne'), { recursive: true })
  return root
}

test('a project registers once, by its folder, and keeps its id when seen again', () => {
  const home = place()
  const root = project(place(), 'atlas')
  const first = register(root, { home, at: '2026-12-02T10:00Z' })
  const again = register(root, { home, at: '2026-12-03T09:00Z' })
  assert.equal(first.id, 'atlas')
  assert.equal(again.id, 'atlas')
  const all = listProjects({ home })
  assert.equal(all.length, 1)
  assert.deepEqual(all[0], { id: 'atlas', root, name: 'atlas', seen: '2026-12-03T09:00Z', missing: false, live: false })
})

test('two projects with the same folder name get different ids', () => {
  const home = place()
  const a = register(project(place(), 'app'), { home, at: '2026-12-02' })
  const b = register(project(place(), 'app'), { home, at: '2026-12-02' })
  assert.deepEqual([a.id, b.id], ['app', 'app-2'])
})

test('an id is usable in a URL and as an ariadne id', () => {
  const home = place()
  assert.equal(register(project(place(), 'My Project (old)'), { home, at: '2026-12-02' }).id, 'my-project-old')
})

test('a project whose folder is gone stays listed, marked missing', () => {
  const home = place()
  const root = project(place(), 'gone')
  register(root, { home, at: '2026-12-02' })
  rmSync(root, { recursive: true })
  assert.equal(listProjects({ home })[0].missing, true)
})

test('the real registry never fills with temporary folders; a chosen one takes them', () => {
  const root = project(place(), 'scratch')
  assert.equal(register(root, { at: '2026-12-02' }), null)
  const home = place()
  assert.equal(register(root, { home, at: '2026-12-02' }).id, 'scratch')
  assert.match(readFileSync(join(home, 'projects.json'), 'utf8'), /"scratch"/)
})

test('no registry yet means no projects', () => {
  assert.deepEqual(listProjects({ home: place() }), [])
})

test('a project with an open Claude Code session is live until the session leaves', () => {
  const home = place()
  const root = project(place(), 'atlas')
  register(root, { home, at: '2026-12-02T10:00Z', session: 's1' })
  register(root, { home, at: '2026-12-02T10:05Z', session: 's2' })
  assert.equal(listProjects({ home, now: '2026-12-02T11:00Z' })[0].live, true)
  leave(root, 's1', { home })
  assert.equal(listProjects({ home, now: '2026-12-02T11:00Z' })[0].live, true, 'one session still open')
  leave(root, 's2', { home })
  assert.equal(listProjects({ home, now: '2026-12-02T11:00Z' })[0].live, false)
})

test('a session silent for 8 hours no longer makes its project live, and is dropped at the next visit', () => {
  const home = place()
  const root = project(place(), 'atlas')
  register(root, { home, at: '2026-12-02T08:00Z', session: 'crashed' })
  assert.equal(listProjects({ home, now: '2026-12-02T15:59Z' })[0].live, true)
  assert.equal(listProjects({ home, now: '2026-12-02T16:01Z' })[0].live, false)
  register(root, { home, at: '2026-12-02T16:30Z' })
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'projects.json'), 'utf8')).projects[0].sessions ?? {}, {})
})

test('leaving a project that is not registered changes nothing', () => {
  const home = place()
  leave(project(place(), 'ghost'), 's1', { home })
  assert.deepEqual(listProjects({ home }), [])
})

test('the open sessions of a project: none known when it is not registered, the fresh ones once it is', () => {
  const home = place()
  const root = project(place(), 'atlas')
  assert.equal(openSessions(root, { home, now: '2026-12-02T10:00Z' }), null)
  register(root, { home, at: '2026-12-02T10:00Z', session: 's1' })
  register(root, { home, at: '2026-12-02T10:05Z', session: 's2' })
  assert.deepEqual(openSessions(root, { home, now: '2026-12-02T10:10Z' }), ['s1', 's2'])
  leave(root, 's1', { home })
  assert.deepEqual(openSessions(root, { home, now: '2026-12-02T10:10Z' }), ['s2'])
  assert.deepEqual(openSessions(root, { home, now: '2026-12-02T20:00Z' }), [], 'silent for 8 hours')
})

test('the index card of a project left on a finished milestone shows no current step', () => {
  const root = project(place(), 'lamarzocco')
  const line = x => JSON.stringify({ by: 'agent', at: '2026-12-02', what: x.title, ...x })
  writeFileSync(join(root, '.ariadne', 'graph.jsonl'), [
    { id: 'a', kind: 'milestone', title: 'A', status: 'active' },
    { id: 'a.1', kind: 'step', title: 'A1', status: 'done', parent: 'a' },
  ].map(line).join('\n') + '\n')
  writeFileSync(join(root, '.ariadne', 'thread.json'), JSON.stringify({ current: 'a' }))
  assert.equal(overview(root).current, null)
})
