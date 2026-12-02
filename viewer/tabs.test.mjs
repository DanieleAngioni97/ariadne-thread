import { test } from 'node:test'
import assert from 'node:assert/strict'

import { afterClose, pin, readPinned, tabsOf, unpin } from './tabs.js'

const memory = (init = {}) => {
  const m = new Map(Object.entries(init))
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }
}

const projects = [
  { id: 'atlas', name: 'atlas', live: true, toConfirm: 2, missing: false },
  { id: 'brick', name: 'brick', live: false, toConfirm: 0, missing: false },
  { id: 'comet', name: 'comet', live: false, toConfirm: 0, missing: false },
  { id: 'dune', name: 'dune', live: true, toConfirm: 0, missing: true },
]

test('tabs: the live projects, those opened by hand and the one on screen, in the registry order', () => {
  const tabs = tabsOf(projects, ['comet'], 'brick')
  assert.deepEqual(tabs.map(t => t.id), ['atlas', 'brick', 'comet'], 'a project whose folder is gone gets no tab')
  assert.deepEqual(tabs[0], { id: 'atlas', name: 'atlas', live: true, toConfirm: 2, current: false, closable: false })
  assert.equal(tabs[1].current, true)
  assert.equal(tabs[2].closable, true, 'a tab opened by hand closes with its x')
})

test('a live tab has no x: it follows its Claude Code session', () => {
  assert.equal(tabsOf(projects, ['atlas'], null)[0].closable, false)
})

test('tabs opened by hand are kept in the browser, once each; closing one forgets it', () => {
  const s = memory()
  assert.deepEqual(readPinned(s), [])
  pin(s, 'brick')
  pin(s, 'comet')
  pin(s, 'brick')
  assert.deepEqual(readPinned(s), ['brick', 'comet'])
  unpin(s, 'brick')
  assert.deepEqual(readPinned(s), ['comet'])
  assert.deepEqual(readPinned(memory({ 'ariadne.tabs': 'not json' })), [])
  assert.deepEqual(readPinned(null), [], 'no storage, as under node')
})

test('closing the tab on screen moves to its right neighbour, else its left one, else the index', () => {
  const tabs = tabsOf(projects, ['brick', 'comet'], 'brick')
  assert.equal(afterClose(tabs, 'brick'), '/p/comet/')
  assert.equal(afterClose(tabs, 'comet'), '/p/brick/')
  assert.equal(afterClose([{ id: 'solo' }], 'solo'), '/')
})
