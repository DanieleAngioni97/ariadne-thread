import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createDrafts, draftRows, isSendKey } from './drafts.js'

const memory = (init = {}) => {
  const m = new Map(Object.entries(init))
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), m }
}

test('a draft is kept in storage and found again by a new store, as when the panel opens again', () => {
  const storage = memory()
  createDrafts(storage, 'p').set('m1.2', 'why is this open?')
  const again = createDrafts(storage, 'p')
  assert.equal(again.get('m1.2'), 'why is this open?')
  assert.equal(again.get('m9'), '')
  assert.equal(again.count(), 1)
})

test('drafts of two projects never mix', () => {
  const storage = memory()
  createDrafts(storage, '/work/a').set('m1', 'for a')
  assert.equal(createDrafts(storage, '/work/b').get('m1'), '')
})

test('clearing a draft, or emptying its text, removes it', () => {
  const storage = memory()
  const drafts = createDrafts(storage, 'p')
  drafts.set('a', 'one')
  drafts.set('b', 'two')
  drafts.clear('a')
  drafts.set('b', '  \n ')
  assert.equal(drafts.count(), 0)
  assert.equal(createDrafts(storage, 'p').count(), 0)
})

test('what you typed is kept as typed, spaces included', () => {
  const drafts = createDrafts(memory(), 'p')
  drafts.set('a', 'first line\n second ')
  assert.equal(drafts.get('a'), 'first line\n second ')
})

test('listeners hear every change, until they unsubscribe', () => {
  const drafts = createDrafts(memory(), 'p')
  let heard = 0
  const stop = drafts.subscribe(() => { heard += 1 })
  drafts.set('a', 'x')
  drafts.clear('a')
  stop()
  drafts.set('a', 'y')
  assert.equal(heard, 2)
})

test('the snapshot changes only when a draft does, so a view can tell when to draw again', () => {
  const drafts = createDrafts(memory(), 'p')
  drafts.set('a', 'x')
  const before = drafts.all()
  drafts.set('a', 'x')
  assert.equal(drafts.all(), before)
  drafts.set('a', 'xy')
  assert.notEqual(drafts.all(), before)
})

test('storage that is missing, full or holds garbage never stops you from writing', () => {
  const none = createDrafts(null, 'p')
  none.set('a', 'x')
  assert.equal(none.get('a'), 'x', 'kept in memory for the page')
  const broken = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('full') } }
  const drafts = createDrafts(broken, 'p')
  drafts.set('a', 'x')
  assert.equal(drafts.get('a'), 'x')
  assert.equal(createDrafts(memory({ 'ariadne.drafts:p': 'not json' }), 'p').count(), 0)
  assert.equal(createDrafts(memory({ 'ariadne.drafts:p': '{"a":5,"b":"ok"}' }), 'p').count(), 1, 'only text counts')
})

test('the list of drafts follows the graph order and leaves out nodes that are gone', () => {
  const data = { nodes: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }, { id: 'c', title: 'C' }] }
  const rows = draftRows(data, { c: 'third', gone: 'lost', a: 'first' })
  assert.deepEqual(rows.map(r => [r.node.id, r.text]), [['a', 'first'], ['c', 'third']])
})

test('Cmd+Enter and Ctrl+Enter send the comment; Enter alone writes a new line', () => {
  assert.equal(isSendKey({ key: 'Enter', metaKey: true }), true)
  assert.equal(isSendKey({ key: 'Enter', ctrlKey: true }), true)
  assert.equal(isSendKey({ key: 'Enter' }), false)
  assert.equal(isSendKey({ key: 'Enter', shiftKey: true }), false)
  assert.equal(isSendKey({ key: 'a', metaKey: true }), false)
})

test('a key pressed while an input method is composing a word never sends', () => {
  assert.equal(isSendKey({ key: 'Enter', metaKey: true, isComposing: true }), false)
})
