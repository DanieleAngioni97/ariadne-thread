import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { listProjects, register } from './projects.mjs'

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
  assert.deepEqual(all[0], { id: 'atlas', root, name: 'atlas', seen: '2026-12-03T09:00Z', missing: false })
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
