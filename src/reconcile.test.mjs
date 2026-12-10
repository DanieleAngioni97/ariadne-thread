import { test } from 'node:test'
import assert from 'node:assert/strict'

import { reconcile } from './reconcile.mjs'

const graph = nodes => nodes.map(n => JSON.stringify(n)).join('\n') + '\n'
const log = entries => entries.map(e => JSON.stringify(e)).join('\n') + '\n'
const lines = text => text.split('\n').filter(Boolean).map(l => JSON.parse(l))
const state = (nodes, entries, current) => ({ graph: graph(nodes), log: log(entries), thread: { current } })

const m1 = { id: 'm1', kind: 'milestone', title: 'One', status: 'active', at: '2026-11-01T10:00Z' }
const s1 = { id: 'm1.1', kind: 'step', title: 'First', status: 'done', parent: 'm1', at: '2026-11-01T10:00Z' }
const base = [m1, s1]
const baseLog = [{ at: '2026-11-01T10:00Z', id: 'm1.1', op: 'add', text: 'added m1.1' }]

test('the same graph twice is unchanged', () => {
  const a = state(base, baseLog, 'm1.1')
  const r = reconcile([a, a])
  assert.equal(r.changed, false)
  assert.equal(r.graph, a.graph)
  assert.equal(r.log, a.log)
})

test('an older branch copy brings back nothing it lacks: the newer graph survives a checkout', () => {
  const s2 = { id: 'm1.2', kind: 'step', title: 'Second', status: 'active', parent: 'm1', after: ['m1.1'], at: '2026-11-02T09:00Z' }
  const newer = state([...base, s2], [...baseLog, { at: '2026-11-02T09:00Z', id: 'm1.2', op: 'start', text: 'started m1.2' }], 'm1.2')
  const older = state(base, baseLog, 'm1.1')
  const r = reconcile([older, newer])
  assert.deepEqual(lines(r.graph).map(n => n.id), ['m1', 'm1.1', 'm1.2'])
  assert.equal(lines(r.log).length, 2)
  assert.equal(r.thread.current, 'm1.2', 'the current node comes from the most recent activity')
  assert.equal(r.changed, true)
})

test('two branches that added different nodes keep both, and the log is the union in time order', () => {
  const a = { id: 'm1.2', kind: 'step', title: 'On branch A', status: 'todo', parent: 'm1', at: '2026-11-02T09:00Z' }
  const b = { id: 'm1.3', kind: 'step', title: 'On branch B', status: 'todo', parent: 'm1', at: '2026-11-02T08:00Z' }
  const r = reconcile([
    state([...base, a], [...baseLog, { at: '2026-11-02T09:00Z', id: 'm1.2', op: 'add', text: 'added m1.2' }], 'm1.1'),
    state([...base, b], [...baseLog, { at: '2026-11-02T08:00Z', id: 'm1.3', op: 'add', text: 'added m1.3' }], 'm1.1'),
  ])
  assert.deepEqual(lines(r.graph).map(n => n.id), ['m1', 'm1.1', 'm1.2', 'm1.3'])
  assert.deepEqual(lines(r.log).map(e => e.id), ['m1.1', 'm1.3', 'm1.2'])
})

test('a node changed on both sides keeps the version with the latest activity, and the proofs of both', () => {
  const open = { ...s1, status: 'active' }
  const ours = state([m1, { ...open, proof: [{ type: 'commit', ref: 'aaa' }] }],
    [...baseLog, { at: '2026-11-02T09:00Z', id: 'm1.1', op: 'fill', text: 'proof aaa' }], 'm1.1')
  const theirs = state([m1, { ...open, status: 'done', what: 'Done there', proof: [{ type: 'commit', ref: 'bbb' }] }],
    [...baseLog, { at: '2026-11-02T10:00Z', id: 'm1.1', op: 'close', text: 'closed m1.1' }], 'm1')
  const [n] = lines(reconcile([ours, theirs]).graph).filter(x => x.id === 'm1.1')
  assert.equal(n.status, 'done')
  assert.equal(n.what, 'Done there')
  assert.deepEqual(n.proof.map(p => p.ref).sort(), ['aaa', 'bbb'])
})

test('two different nodes born with the same id on two branches both survive: the second gets a free id', () => {
  // Enfinity, PR #18: each branch created its own m2.19.12 and the text merge kept one.
  const ours = { id: 'm1.2', kind: 'step', title: 'Link to the guide home', status: 'done', parent: 'm1', at: '2026-11-19T15:33Z' }
  const theirs = { id: 'm1.2', kind: 'step', title: 'Redirect videos without cookie', status: 'todo', parent: 'm1', at: '2026-11-19T15:17Z' }
  const child = { id: 'm1.2.1', kind: 'step', title: 'Inside the redirect', status: 'todo', parent: 'm1.2', after: [], at: '2026-11-19T15:18Z' }
  const next = { id: 'm1.4', kind: 'step', title: 'After the redirect', status: 'todo', parent: 'm1', after: ['m1.2'], at: '2026-11-19T15:19Z' }
  const r = reconcile([
    state([...base, ours], [...baseLog, { at: '2026-11-19T15:33Z', id: 'm1.2', op: 'close', text: 'closed m1.2 Link to the guide home' }], 'm1'),
    state([...base, theirs, child, next], [...baseLog,
      { at: '2026-11-19T15:17Z', id: 'm1.2', op: 'add', text: 'added step m1.2 Redirect videos without cookie' },
      { at: '2026-11-19T15:18Z', id: 'm1.2.1', op: 'add', text: 'added m1.2.1 under m1.2' },
    ], 'm1.2'),
  ])
  const nodes = lines(r.graph)
  const byTitle = t => nodes.find(n => n.title === t)
  assert.equal(byTitle('Link to the guide home').id, 'm1.2')
  const moved = byTitle('Redirect videos without cookie')
  assert.equal(moved.id, 'm1.3')
  assert.equal(byTitle('Inside the redirect').parent, 'm1.3')
  assert.deepEqual(byTitle('After the redirect').after, ['m1.3'])
  assert.deepEqual(r.renamed, [{ from: 'm1.2', to: 'm1.3', title: 'Redirect videos without cookie' }])
  const entries = lines(r.log)
  assert.ok(entries.some(e => e.id === 'm1.3' && e.text === 'added step m1.3 Redirect videos without cookie'))
  assert.ok(entries.some(e => e.id === 'm1.2.1' && e.text === 'added m1.2.1 under m1.3'), 'a child id is left as it is')
  assert.ok(entries.some(e => e.id === 'm1.2' && e.op === 'close'))
  assert.equal(r.thread.current, 'm1', 'the latest activity is ours, so is the current node')
  // The same version again, from a second source: no second copy under another id.
  const twice = reconcile([{ graph: r.graph, log: r.log, thread: r.thread }, state([...base, theirs, child, next], [], 'm1.2')])
  assert.equal(lines(twice.graph).filter(n => n.title === 'Redirect videos without cookie').length, 1)
  assert.deepEqual(twice.renamed, [])
})

test('the current node follows a rename when it comes from the renamed side', () => {
  const ours = { id: 'm1.2', kind: 'step', title: 'Ours', status: 'done', parent: 'm1', at: '2026-11-19T10:00Z' }
  const theirs = { id: 'm1.2', kind: 'step', title: 'Theirs', status: 'active', parent: 'm1', at: '2026-11-19T11:00Z' }
  const r = reconcile([
    state([...base, ours], [{ at: '2026-11-19T10:00Z', id: 'm1.2', op: 'add', text: 'added m1.2' }], 'm1'),
    state([...base, theirs], [{ at: '2026-11-19T11:00Z', id: 'm1.2', op: 'start', text: 'started m1.2' }], 'm1.2'),
  ])
  assert.equal(r.thread.current, 'm1.3')
})

test('a node without a birth time is the same node on both sides', () => {
  const old = { id: 'm1.2', kind: 'step', title: 'Old name', status: 'todo', parent: 'm1' }
  const renamed = { ...old, title: 'New name' }
  const r = reconcile([
    state([...base, old], baseLog, 'm1'),
    state([...base, renamed], [...baseLog, { at: '2026-11-03T10:00Z', id: 'm1.2', op: 'fill', text: 'filled m1.2: title' }], 'm1'),
  ])
  assert.deepEqual(lines(r.graph).filter(n => n.id.startsWith('m1.2')).map(n => n.title), ['New name'])
  assert.deepEqual(r.renamed, [])
})

test('unreadable lines in one version do not stop the others', () => {
  const r = reconcile([{ graph: '<<<<<<< ours\n', log: '', thread: {} }, state(base, baseLog, 'm1.1')])
  assert.deepEqual(lines(r.graph).map(n => n.id), ['m1', 'm1.1'])
  const marked = state(base, baseLog, 'm1.1')
  const alone = reconcile([{ ...marked, graph: marked.graph + '=======\n' }])
  assert.equal(alone.changed, true, 'conflict markers left in the file are a change')
  assert.doesNotMatch(alone.graph, /=======/)
})

test('one file holding the same node twice, as a merge by union leaves it, keeps it once with every proof', () => {
  const older = { ...s1, status: 'active', proof: [{ type: 'commit', ref: 'aaa' }] }
  const newer = { ...s1, status: 'done', proof: [{ type: 'commit', ref: 'aaa' }, { type: 'commit', ref: 'bbb' }] }
  for (const order of [[older, newer], [newer, older]]) {
    const r = reconcile([state([m1, ...order], baseLog, 'm1.1')])
    const kept = lines(r.graph).filter(n => n.id === 'm1.1')
    assert.equal(kept.length, 1)
    assert.equal(kept[0].status, 'done')
    assert.deepEqual(kept[0].proof.map(p => p.ref), ['aaa', 'bbb'])
  }
})

test('one file holding two different nodes under one id keeps both: the later one gets a free id', () => {
  const other = { ...s1, title: 'Another', at: '2026-11-02T10:00Z', status: 'todo' }
  const r = reconcile([state([m1, s1, other], baseLog, 'm1')])
  assert.deepEqual(lines(r.graph).map(n => `${n.id} ${n.title}`), ['m1 One', 'm1.1 First', 'm1.2 Another'])
  assert.deepEqual(r.renamed, [{ from: 'm1.1', to: 'm1.2', title: 'Another' }])
})

test('the same pair under one id in two versions gets one new id, not two', () => {
  const other = { ...s1, title: 'Another', at: '2026-11-02T10:00Z', status: 'todo' }
  const r = reconcile([state([m1, s1, other], baseLog, 'm1'), state([m1, s1, other], baseLog, 'm1')])
  assert.deepEqual(lines(r.graph).map(n => n.id), ['m1', 'm1.1', 'm1.2'])
})
