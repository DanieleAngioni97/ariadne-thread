import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { shipped, missingBump } from './release-check.mjs'

const CHECK = fileURLToPath(new URL('./release-check.mjs', import.meta.url))

test('shipped files are those an install copies and runs, not tests, docs or the thread', () => {
  for (const file of ['bin/ariadne.mjs', 'hooks/hooks.json', 'mcp/server.mjs', 'src/graph.mjs', 'skills/ariadne/SKILL.md', '.mcp.json', '.claude-plugin/plugin.json'])
    assert.ok(shipped(file), file)
  for (const file of ['bin/ariadne.test.mjs', 'docs/guide.md', 'README.md', '.ariadne/graph.jsonl', 'eval/e2.mjs', '.github/workflows/ci.yml'])
    assert.ok(!shipped(file), file)
})

test('a change to shipped files needs a new version; the thread or docs alone do not', () => {
  assert.equal(missingBump(['bin/ariadne.mjs'], '0.7.1', '0.7.1'), true)
  assert.equal(missingBump(['bin/ariadne.mjs'], '0.7.1', '0.8.0'), false)
  assert.equal(missingBump(['.ariadne/graph.jsonl', 'docs/guide.md'], '0.7.1', '0.7.1'), false)
})

const git = (dir, ...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' })
function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-release-'))
  git(dir, 'init', '-q')
  git(dir, 'config', 'user.email', 't@t')
  git(dir, 'config', 'user.name', 't')
  return dir
}
function commit(dir, files) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(dir, dirname(file)), { recursive: true })
    writeFileSync(join(dir, file), text)
  }
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'x')
  return git(dir, 'rev-parse', 'HEAD').stdout.trim()
}
const manifest = version => JSON.stringify({ name: 'ariadne', version })

test('the command fails when main gets new plugin code under the same version, and names the fix', () => {
  const dir = repo()
  const base = commit(dir, { '.claude-plugin/plugin.json': manifest('0.7.1'), 'bin/ariadne.mjs': 'a' })
  commit(dir, { 'bin/ariadne.mjs': 'b' })
  const r = spawnSync(process.execPath, [CHECK, base], { cwd: dir, encoding: 'utf8' })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /0\.7\.1.*scripts\/release\.sh/s)

  commit(dir, { '.claude-plugin/plugin.json': manifest('0.8.0') })
  assert.equal(spawnSync(process.execPath, [CHECK, base], { cwd: dir, encoding: 'utf8' }).status, 0)
})

test('the command passes without a base, as on the first push of a branch', () => {
  const dir = repo()
  commit(dir, { '.claude-plugin/plugin.json': manifest('0.7.1') })
  assert.equal(spawnSync(process.execPath, [CHECK, '0'.repeat(40)], { cwd: dir, encoding: 'utf8' }).status, 0)
})
