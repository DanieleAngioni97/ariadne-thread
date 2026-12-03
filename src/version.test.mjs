import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { availableVersion, newer, updateNote } from './version.mjs'

// These tests read what ariadne writes in Italian; English has its own tests.
process.env.ARIADNE_LANG = 'it'

test('newer compares versions part by part, as numbers', () => {
  assert.equal(newer('0.10.0', '0.9.3'), true)
  assert.equal(newer('0.6.0', '0.6.0'), false)
  assert.equal(newer('0.5.9', '0.6.0'), false)
  assert.equal(newer(null, '0.6.0'), false)
})

test('the version available is the one in the marketplace clone that lists the ariadne plugin', () => {
  const config = mkdtempSync(join(tmpdir(), 'ariadne-config-'))
  const clone = join(config, 'plugins', 'marketplaces', 'ariadne-thread', '.claude-plugin')
  mkdirSync(clone, { recursive: true })
  writeFileSync(join(clone, 'marketplace.json'), JSON.stringify({ plugins: [{ name: 'ariadne', source: './' }] }))
  writeFileSync(join(clone, 'plugin.json'), JSON.stringify({ name: 'ariadne', version: '0.7.0' }))
  const other = join(config, 'plugins', 'marketplaces', 'other', '.claude-plugin')
  mkdirSync(other, { recursive: true })
  writeFileSync(join(other, 'marketplace.json'), JSON.stringify({ plugins: [{ name: 'x' }] }))
  assert.equal(availableVersion(config), '0.7.0')
  assert.equal(availableVersion(mkdtempSync(join(tmpdir(), 'ariadne-empty-'))), null)
})

test('the card warns only when the version installed is older than the one available', () => {
  assert.match(updateNote('0.6.0', '0.7.0'), /0\.6\.0.*0\.7\.0.*\/plugin/)
  assert.equal(updateNote('0.7.0', '0.7.0'), null)
  assert.equal(updateNote('0.7.0', null), null)
})
