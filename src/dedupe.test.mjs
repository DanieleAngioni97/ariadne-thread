import { test } from 'node:test'
import assert from 'node:assert/strict'

import { apply } from './apply.mjs'
import { dedupeOps, findDuplicates } from './dedupe.mjs'
import { parse } from './graph.mjs'

const OK = { at: '2026-11-11', ref: 'chat' }
const n = (id, fields) => ({ id, kind: 'step', title: `Title ${id}`, status: 'todo', what: `${id} result.`, proof: [{ type: 'message', ref: 'chat 2026-11-11' }], by: 'agent', at: '2026-11-11', ...fields })
const milestone = (id, fields) => n(id, { kind: 'milestone', status: 'todo', confirmed: OK, ...fields })

test('titles match once case, accents, punctuation and spacing are set aside, within one kind', () => {
  const nodes = [
    n('a', { kind: 'decision', title: 'Tag giocatori?' }),
    n('b', { kind: 'decision', title: 'tag  GIOCATORI' }),
    n('c', { kind: 'risk', parent: 'a', title: 'Tag giocatori' }),
    n('d', { kind: 'decision', title: 'Perché è così' }),
    n('e', { kind: 'decision', title: 'perche e cosi!' }),
  ]
  const { groups } = findDuplicates({ nodes })
  assert.deepEqual(groups.map(g => [g.kind, g.keep, g.replace]), [['decision', 'a', ['b']], ['decision', 'd', ['e']]])
})

test('the survivor is the one furthest along, then the oldest', () => {
  const nodes = [
    n('a', { title: 'Same', status: 'todo', at: '2026-01-01' }),
    n('b', { title: 'Same', status: 'active', at: '2026-03-01' }),
    n('c', { title: 'Same', status: 'done', at: '2026-05-01' }),
    n('d', { title: 'Same', status: 'done', at: '2026-04-01' }),
    n('e', { title: 'Other', status: 'waiting', waiting_on: 'x', at: '2026-03-01' }),
    n('f', { title: 'Other', status: 'active', at: '2026-02-01' }),
    n('g', { title: 'Third', status: 'todo', at: '2026-02-01' }),
    n('h', { title: 'Third', status: 'todo', at: '2026-01-01' }),
  ]
  const { groups } = findDuplicates({ nodes })
  assert.deepEqual(groups.map(g => [g.keep, g.replace]), [['d', ['a', 'b', 'c']], ['f', ['e']], ['h', ['g']]])
})

test('replaced nodes are left alone and a deferred node is not merged with its own continuation', () => {
  const nodes = [
    milestone('m1', { status: 'active' }),
    milestone('m2'),
    n('a', { title: 'Same', parent: 'm1', status: 'deferred', deferred_to: 'b', confirmed: OK }),
    n('b', { title: 'Same', parent: 'm2', continues: 'a' }),
    n('c', { title: 'Same', parent: 'm2', status: 'replaced', replaced_by: 'b', confirmed: OK }),
    n('d', { title: 'One' }),
  ]
  assert.deepEqual(findDuplicates({ nodes }).groups, [])
})

test('milestones group the same way and come first, numbered with the rest', () => {
  const nodes = [
    n('a', { title: 'Same' }),
    n('b', { title: 'Same' }),
    milestone('m1', { title: 'Ship it' }),
    milestone('m2', { title: 'ship it!' }),
  ]
  const { groups } = findDuplicates({ nodes })
  assert.deepEqual(groups.map(g => [g.kind, g.keep, g.replace]), [['milestone', 'm1', ['m2']], ['step', 'a', ['b']]])
})

test('a top-level node is placed only under the one milestone open when it was added', () => {
  const nodes = [
    milestone('m1', { status: 'active' }),
    milestone('m2', { status: 'active' }),
    n('a'), n('b'), n('c'), n('d', { parent: 'm1' }), n('e'),
  ]
  const log = [
    { id: 'm1', op: 'start' },
    { id: 'a', op: 'add' },
    { id: 'm2', op: 'start' },
    { id: 'b', op: 'add' },
    { id: 'm1', op: 'close' },
    { id: 'c', op: 'add' },
  ]
  const { placed, unplaced } = findDuplicates({ nodes, log })
  // a: only m1 open; b: both open; c: only m2 open; e: never added in the log.
  assert.deepEqual(placed, [{ id: 'a', milestone: 'm1' }, { id: 'c', milestone: 'm2' }])
  assert.equal(unplaced, 2)
})

test('starting a step counts as its milestone being open; a milestone being replaced points to its survivor', () => {
  const nodes = [
    milestone('m1', { title: 'Ship it' }),
    milestone('m2', { title: 'Ship it' }),
    n('m2.1', { parent: 'm2' }),
    n('a'),
  ]
  const log = [{ id: 'm2.1', op: 'start' }, { id: 'a', op: 'add' }]
  const { placed } = findDuplicates({ nodes, log })
  assert.deepEqual(placed, [{ id: 'a', milestone: 'm1' }])
})

test('a top-level node that a group replaces is not asked about', () => {
  const nodes = [n('a', { title: 'Same' }), n('b', { title: 'Same' }), n('c')]
  const r = findDuplicates({ nodes, log: [] })
  assert.deepEqual([r.placed, r.unplaced], [[], 2])
})

const applied = (nodes, ops) => {
  const text = nodes.map(x => JSON.stringify(x)).join('\n') + '\n'
  const r = apply({ text, thread: { project: 'p' }, ops, at: '2026-12-01T10:00Z', by: 'user' })
  assert.equal(r.ok, true, JSON.stringify(r.errors))
  return parse(r.text)
}

test('the ops replace each duplicate by its survivor and move its children under it, keeping their order', () => {
  const nodes = [
    milestone('m1', { title: 'Ship' }),
    milestone('m2', { title: 'Ship' }),
    n('m1.1', { parent: 'm1', status: 'done' }),
    n('m2.1', { parent: 'm2' }),
    n('m2.2', { parent: 'm2', after: ['m2.1'] }),
  ]
  const { groups } = findDuplicates({ nodes })
  const ops = dedupeOps({ nodes, groups })
  assert.deepEqual(ops.map(o => o.op), ['replace', 'move', 'move'])
  const after = applied(nodes, ops)
  const by = id => after.find(x => x.id === id)
  assert.deepEqual([by('m2').status, by('m2').replaced_by], ['replaced', 'm1'])
  assert.deepEqual([by('m2.1').parent, by('m2.2').parent, by('m2.2').after], ['m1', 'm1', ['m2.1']])
  assert.equal(after.length, nodes.length)
})

test('a child that is itself replaced stays where it is, and the survivor is never moved under itself', () => {
  const nodes = [
    n('a', { title: 'Same', status: 'done' }),
    n('b', { title: 'Same', status: 'todo' }),
    n('b.1', { parent: 'b', title: 'Inner' }),
    n('b.2', { parent: 'b', title: 'Inner' }),
    // The survivor sits inside a node that gets replaced: moving that node under it would loop.
    n('x', { title: 'Wrap' }),
    n('y', { parent: 'x', title: 'Wrap', status: 'done' }),
  ]
  const { groups } = findDuplicates({ nodes })
  const ops = dedupeOps({ nodes, groups })
  const after = applied(nodes, ops)
  const by = id => after.find(z => z.id === id)
  assert.deepEqual(ops.filter(o => o.op === 'move').map(o => [o.id, o.parent]), [['b.1', 'a']])
  assert.equal(by('b.2').parent, 'b')
  assert.equal(by('y').parent, 'x')
  assert.equal(by('x').replaced_by, 'y')
})

test('only the chosen groups make ops', () => {
  const nodes = [n('a', { title: 'One' }), n('b', { title: 'One' }), n('c', { title: 'Two' }), n('d', { title: 'Two' })]
  const { groups } = findDuplicates({ nodes })
  assert.deepEqual(dedupeOps({ nodes, groups: [groups[1]] }), [{ op: 'replace', id: 'd', by: 'c' }])
})
