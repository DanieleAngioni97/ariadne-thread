import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  anomalies, continuationOf, defaultExpanded, deferredCount, emptyNote, filesWithin, fromGraph, labelOf, limitOf, origin, panelRows, progressOf,
  pageTitle, projectName, sharedProject, threadSet, visibleEdges, visibleNodes,
} from './model.js'

// root ─ a ─ b(current inside: b1 → b2*) ; a opens branch x ; detour d off a
const data = {
  current: 'b2',
  nodes: [
    { id: 'a', title: 'A', status: 'done' },
    { id: 'x', title: 'X', status: 'todo', after: ['a'] },
    { id: 'd', title: 'D', status: 'done', kind: 'detour', after: ['a'] },
    { id: 'b', title: 'B', status: 'active', after: ['a'] },
    { id: 'b1', title: 'B1', status: 'done', parent: 'b' },
    { id: 'b2', title: 'B2', status: 'active', parent: 'b', after: ['b1'] },
    { id: 'c', title: 'C', status: 'todo', after: ['b'] },
  ],
}

test('the thread is the current node, its containers and everything before them', () => {
  assert.deepEqual([...threadSet(data)].sort(), ['a', 'b', 'b1', 'b2'])
})

test('by default only the containers of the current node are open', () => {
  assert.deepEqual([...defaultExpanded(data)], ['b'])
})

test('a closed container hides its children', () => {
  const ids = visibleNodes(data, new Set()).map(n => n.id)
  assert.deepEqual(ids, ['a', 'x', 'd', 'b', 'c'])
})

test('an open container lists its children right after it', () => {
  const ids = visibleNodes(data, new Set(['b'])).map(n => n.id)
  assert.deepEqual(ids, ['a', 'x', 'd', 'b', 'b1', 'b2', 'c'])
})

test('focus keeps only a node and what it contains', () => {
  const ids = visibleNodes(data, new Set(['b']), 'b').map(n => n.id)
  assert.deepEqual(ids, ['b', 'b1', 'b2'])
})

test('edges into a closed container end on the container, and carry thread and detour flags', () => {
  const closed = visibleEdges(data, new Set())
  assert.deepEqual(
    closed.map(e => [e.source, e.target, e.isThread, e.isDetour]),
    [
      ['a', 'x', false, false],
      ['a', 'd', false, true],
      ['a', 'b', true, false],
      ['b', 'c', false, false],
    ],
  )
  const open = visibleEdges(data, new Set(['b']))
  assert.deepEqual(
    open.find(e => e.source === 'b1'),
    { id: 'b1->b2', source: 'b1', target: 'b2', isThread: true, isDetour: false },
  )
})

test('inside a container on the thread, finished steps join it; detours and open steps do not', () => {
  const nested = {
    current: 'n',
    nodes: [
      { id: 'm', status: 'done' },
      { id: 'm1', parent: 'm', status: 'done' },
      { id: 'm2', parent: 'm', status: 'done', after: ['m1'] },
      { id: 'side', parent: 'm', status: 'done', kind: 'detour', after: ['m1'] },
      { id: 'open', parent: 'm', status: 'todo', after: ['m2'] },
      { id: 'n', status: 'active', after: ['m'] },
    ],
  }
  assert.deepEqual([...threadSet(nested)].sort(), ['m', 'm1', 'm2', 'n'])
})

// m0 is closed: its open steps must be deferred to a task in a later milestone.
const plan = {
  current: 'n1',
  nodes: [
    { id: 'm', status: 'done' },
    { id: 'm1', parent: 'm', status: 'done' },
    { id: 'ok', parent: 'm', status: 'deferred', deferred: { to: 'p1', why: 'later' } },
    { id: 'lost', parent: 'm', status: 'todo' },
    { id: 'blank', parent: 'm', status: 'deferred' },
    { id: 'ghost', parent: 'm', status: 'deferred', deferred: { to: 'nope', why: 'x' } },
    { id: 'back', parent: 'm', status: 'deferred', deferred: { to: 'm1', why: 'x' } },
    { id: 'n', status: 'active', after: ['m'] },
    { id: 'n1', parent: 'n', status: 'active' },
    { id: 'p', status: 'todo', after: ['n'] },
    { id: 'p1', parent: 'p', status: 'todo', continues: 'ok' },
  ],
}

test('a closed milestone may hold open steps only if they are deferred to a later milestone', () => {
  assert.deepEqual(anomalies(plan), [
    { id: 'lost', reason: 'left-behind' },
    { id: 'blank', reason: 'no-target' },
    { id: 'ghost', reason: 'unknown-target' },
    { id: 'back', reason: 'not-later' },
  ])
})

test('a milestone counts its deferred steps', () => {
  assert.equal(deferredCount(plan, 'm'), 4)
  assert.equal(deferredCount(plan, 'n'), 0)
})

test('the deferred step and its continuation point at each other', () => {
  assert.equal(continuationOf(plan, 'ok').id, 'p1')
  assert.equal(origin(plan, 'p1').id, 'ok')
  assert.equal(continuationOf(plan, 'lost'), null)
})

test('the real thread defers every open step of a closed milestone to a later task', async () => {
  const { readFileSync } = await import('node:fs')
  const { parse } = await import('../src/graph.mjs')
  const read = name => readFileSync(new URL(`../.ariadne/${name}`, import.meta.url), 'utf8')
  const sample = fromGraph(parse(read('graph.jsonl')), JSON.parse(read('thread.json')))
  assert.deepEqual(anomalies(sample), [])
  for (const n of sample.nodes.filter(n => n.continues)) assert.equal(continuationOf(sample, n.continues).id, n.id)
})

test('a container lists every file touched inside it, once per path, with the reason from each step', () => {
  const tree = {
    current: 'a',
    nodes: [
      { id: 'm', files: [{ path: 'x.md', change: 'created', why: 'start' }] },
      { id: 'a', parent: 'm', files: [{ path: 'x.md', change: 'edited', why: 'more' }, { path: 'y.md', change: 'edited', why: 'fix' }] },
      { id: 'a1', parent: 'a', files: [{ path: 'z.md', change: 'created', why: 'new' }] },
    ],
  }
  assert.deepEqual(filesWithin(tree, 'm'), [
    { path: 'x.md', change: 'created', reasons: [{ step: 'm', why: 'start' }, { step: 'a', why: 'more' }] },
    { path: 'y.md', change: 'edited', reasons: [{ step: 'a', why: 'fix' }] },
    { path: 'z.md', change: 'created', reasons: [{ step: 'a1', why: 'new' }] },
  ])
  assert.deepEqual(filesWithin(tree, 'a1').map(f => f.path), ['z.md'])
})

test('the graph files become the viewer shape: current from the thread, the outcome as summary', () => {
  const nodes = [
    { id: 'm1', kind: 'milestone', title: 'M1', status: 'done', what: 'done', proof: [{ type: 'file', ref: 'docs/a.md' }] },
    { id: 's1', kind: 'step', title: 'S1', status: 'deferred', parent: 'm1', what: 'later', why: 'no time' },
    { id: 'm2', kind: 'milestone', title: 'M2', status: 'active', after: ['m1'], what: 'now' },
    { id: 's2', kind: 'step', title: 'S2', status: 'active', parent: 'm2', what: 'picks up', continues: 's1' },
    { id: 'x', kind: 'step', title: 'X', status: 'replaced', parent: 'm2', what: 'gone', replaced_by: 's2' },
  ]
  const view = fromGraph(nodes, { project: 'p', current: 's2' })
  assert.equal(view.project, 'p')
  assert.equal(view.current, 's2')
  const byId = new Map(view.nodes.map(n => [n.id, n]))
  assert.equal(byId.get('m1').summary, 'done')
  assert.deepEqual(byId.get('m1').files, [{ path: 'docs/a.md', change: 'edited', why: 'done' }])
  assert.deepEqual(byId.get('s1').deferred, { to: 's2', why: 'no time' })
  assert.equal(byId.get('x').status, 'replaced')
  assert.equal(continuationOf(view, 's1').id, 's2')
})

test('without a thread file the current node is the active one', () => {
  const view = fromGraph([{ id: 'a', title: 'A', status: 'done' }, { id: 'b', title: 'B', status: 'active' }], null)
  assert.equal(view.current, 'b')
})

// The label at the right of a node: what still waits on you comes first, then where it went, then who decided.
test('a node label says what waits on you, where a deferral went, how far a list is, who decided', () => {
  const view = fromGraph([
    { id: 'm', kind: 'milestone', title: 'M', status: 'active', by: 'user' },
    { id: 'q', kind: 'step', title: 'Q', status: 'todo', parent: 'm', review: 'confirm', by: 'user' },
    { id: 'd', kind: 'step', title: 'D', status: 'deferred', parent: 'm' },
    { id: 'n', kind: 'step', title: 'N', status: 'todo', continues: 'd' },
    { id: 'l', kind: 'list', title: 'L', status: 'active', parent: 'm' },
    { id: 'p1', kind: 'point', title: 'P1', status: 'done', parent: 'l' },
    { id: 'p2', kind: 'point', title: 'P2', status: 'todo', parent: 'l' },
    { id: 'a', kind: 'step', title: 'A', status: 'done', parent: 'm', by: 'agent' },
  ], { current: 'l' })
  assert.deepEqual(labelOf(view, 'q'), { type: 'confirm' })
  assert.deepEqual(labelOf(view, 'd'), { type: 'deferred', to: 'n' })
  assert.deepEqual(labelOf(view, 'l'), { type: 'list', done: 1, total: 2 })
  assert.deepEqual(labelOf(view, 'm'), { type: 'user' })
  assert.equal(labelOf(view, 'a'), null)
})

test('the panel lists only the rows that have a value, in the order of the spec', () => {
  const view = fromGraph([
    { id: 'm', kind: 'milestone', title: 'M', status: 'done', what: 'did it', why: 'needed',
      proof: [{ type: 'commit', ref: 'abc' }], by: 'user', at: '2026-11-11', confirmed: { at: '2026-11-11', ref: 'chat' } },
    { id: 'x', kind: 'step', title: 'X', status: 'replaced', parent: 'm', what: 'gone', replaced_by: 'y',
      uncertain: 'no proof', review: 'confirm', by: 'agent', at: '2026-11-10' },
    { id: 'y', kind: 'detour', title: 'Y', status: 'active', parent: 'm', what: 'side', reentry: 'm', continues: 'x' },
  ], { current: 'y' })
  assert.deepEqual(panelRows(view, 'm').map(r => r.key), ['what', 'why', 'status', 'proof', 'by', 'confirmed'])
  assert.deepEqual(panelRows(view, 'x').map(r => r.key), ['what', 'status', 'uncertain', 'by', 'review', 'replacedBy'])
  assert.deepEqual(panelRows(view, 'y').map(r => r.key), ['what', 'status', 'reentry', 'continues'])
  assert.deepEqual(panelRows(view, 'm').find(r => r.key === 'by').value, { by: 'user', at: '2026-11-11' })
  assert.equal(panelRows(view, 'x').find(r => r.key === 'status').value, 'replaced')
})

// A level of ten steps s0 → … → s9 inside m; the current node is s5.
const long = {
  current: 's5',
  nodes: [
    { id: 'm', title: 'M', status: 'active' },
    ...Array.from({ length: 10 }, (_, i) => ({
      id: `s${i}`, title: `S${i}`, parent: 'm', status: i < 5 ? 'done' : i === 5 ? 'active' : 'todo', ...(i ? { after: [`s${i - 1}`] } : {}),
    })),
    { id: 'r', title: 'R', parent: 'm', status: 'replaced', replaced_by: 's5' },
  ],
}
const open = new Set(['m'])

test('a profile limits how many children of a level show: 2, 3 or 5, standard by default', () => {
  assert.deepEqual(['essenziale', 'standard', 'esteso', undefined].map(limitOf), [2, 3, 5, 3])
})

test('a long level shows a window around the current node and says what hides above and below', () => {
  const nodes = visibleNodes(long, open, null, { limit: 3 })
  assert.deepEqual(nodes.map(n => n.id), ['m', 'more-above:m', 's4', 's5', 's6', 'more-below:m', 'more-replaced:m'])
  const more = Object.fromEntries(nodes.filter(n => n.more).map(n => [n.more, n.count]))
  assert.deepEqual(more, { above: 4, below: 3, replaced: 1 })
  assert.equal(nodes.find(n => n.id === 'more-above:m').parent, 'm')
})

test('a level without the current node opens at its first open step', () => {
  const elsewhere = { ...long, current: 'm' }
  const ids = visibleNodes(elsewhere, open, null, { limit: 3 }).map(n => n.id)
  assert.deepEqual(ids.filter(id => id.startsWith('s')), ['s4', 's5', 's6'])
})

test('the window follows a detour back to where it started', () => {
  const detour = {
    current: 'd',
    nodes: [...long.nodes.map(n => (n.id === 's5' ? { ...n, status: 'todo' } : n)), { id: 'd', title: 'D', kind: 'detour', status: 'active', reentry: 's8' }],
  }
  const ids = visibleNodes(detour, open, null, { limit: 3 }).map(n => n.id)
  assert.deepEqual(ids.filter(id => /^s\d$/.test(id)), ['s7', 's8', 's9'])
})

test('a detour in the same level as its return point shows itself, not only where it returns', () => {
  const side = {
    current: 'd',
    nodes: [...long.nodes, { id: 'd', title: 'D', kind: 'detour', status: 'active', parent: 'm', reentry: 's5' }],
  }
  const ids = visibleNodes(side, open, null, { limit: 3 }).map(n => n.id)
  assert.ok(ids.includes('d'), `current detour hidden: ${ids}`)
})

test('show opens the level in full; replaced steps show only when asked', () => {
  const all = visibleNodes(long, open, null, { limit: 3, revealed: new Set(['m']) }).map(n => n.id)
  assert.equal(all.filter(id => /^s\d$/.test(id)).length, 10)
  assert.ok(all.includes('more-replaced:m') && !all.includes('r'))
  const withReplaced = visibleNodes(long, open, null, { limit: 3, revealed: new Set(['m', 'replaced:m']) }).map(n => n.id)
  assert.ok(withReplaced.includes('r') && !withReplaced.includes('more-replaced:m'))
})

test('edges from hidden steps end at the marker that stands for them', () => {
  const edges = visibleEdges(long, open, null, { limit: 3 }).map(e => `${e.source}->${e.target}`)
  assert.ok(edges.includes('more-above:m->s4'))
  assert.ok(edges.includes('s6->more-below:m'))
  assert.ok(!edges.some(e => e.startsWith('more-above:m->more-above')))
})

// s6 also comes after s1, far above the window; s9 also comes after s5, past s7 and s8 below it.
const branched = {
  ...long,
  nodes: long.nodes.map(n => (n.id === 's6' ? { ...n, after: ['s5', 's1'] } : n.id === 's9' ? { ...n, after: ['s8', 's5'] } : n)),
}

test('a hidden step a shown one is joined to, beyond its neighbour, stays in view, compact, and splits the hidden steps around it', () => {
  const nodes = visibleNodes(branched, open, null, { limit: 3 })
  assert.deepEqual(nodes.map(n => n.id), ['m', 'more-above:m', 's1', 'more-above:m:2', 's4', 's5', 's6', 'more-below:m', 's9', 'more-replaced:m'])
  assert.deepEqual(nodes.filter(n => n.compact).map(n => n.id), ['s1', 's9'])
  assert.deepEqual(nodes.filter(n => n.more).map(n => `${n.id}=${n.count}`), ['more-above:m=1', 'more-above:m:2=2', 'more-below:m=2', 'more-replaced:m=1'])
})

test('each edge starts at the step it really comes from, or at the marker of the hidden steps it is among', () => {
  const edges = visibleEdges(branched, open, null, { limit: 3 }).map(e => `${e.source}->${e.target}`)
  for (const e of ['s1->s6', 's5->s9', 'more-above:m->s1', 's1->more-above:m:2', 'more-above:m:2->s4', 'more-below:m->s9']) assert.ok(edges.includes(e), `${e} missing: ${edges}`)
  for (const e of ['more-above:m->s6', 's5->more-below:m', 'more-above:m:2->s6']) assert.ok(!edges.includes(e), `${e} suggests a link that is not there`)
})

test('a plain chain keeps its neighbours hidden: only links that skip a step need a compact node', () => {
  assert.ok(!visibleNodes(long, open, null, { limit: 3 }).some(n => n.compact))
})

test('replaced steps, once asked for, show at the end of the level even when the level is windowed', () => {
  const ids = visibleNodes(long, open, null, { limit: 3, revealed: new Set(['replaced:m']) }).map(n => n.id)
  assert.deepEqual(ids.slice(-2), ['more-below:m', 'r'])
})

test('a milestone without a plan and a list without points say why they are empty', () => {
  const view = fromGraph([
    { id: 'm', kind: 'milestone', title: 'M', status: 'todo' },
    { id: 'l', kind: 'list', title: 'L', status: 'active' },
    { id: 'n', kind: 'milestone', title: 'N', status: 'active' },
    { id: 's', kind: 'step', title: 'S', status: 'todo', parent: 'n' },
  ], null)
  assert.deepEqual(['m', 'l', 'n', 's'].map(id => emptyNote(view, id)), ['plan', 'list', null, null])
})

test('the window follows the plan, not the file: after a move the steps around the current one are its neighbours in the plan', () => {
  // Written s1…s6, then reordered by `after`: the plan is s1 → s6 → s5 → s2 → s3 → s4, current s5.
  const step = (id, after) => ({ id, title: id, status: 'todo', parent: 'm', ...(after ? { after: [after] } : {}) })
  const moved = {
    current: 's5',
    nodes: [
      { id: 'm', title: 'M', status: 'active', kind: 'milestone' },
      step('s1'), step('s2', 's5'), step('s3', 's2'), step('s4', 's3'),
      { ...step('s5', 's6'), status: 'active' }, step('s6', 's1'),
    ],
  }
  const ids = visibleNodes(moved, new Set(['m']), null, { limit: 3 }).map(n => n.id)
  assert.deepEqual(ids, ['m', 'more-above:m', 's6', 's5', 's2', 'more-below:m'])
  const edges = visibleEdges(moved, new Set(['m']), null, { limit: 3 }).map(e => `${e.source}->${e.target}`).sort()
  assert.deepEqual(edges, ['more-above:m->s6', 's2->more-below:m', 's5->s2', 's6->s5'])
})

test('progressOf counts the sub-steps that close a container and the ends of its branches', () => {
  const data = { nodes: [
    { id: 'p', status: 'active' },
    { id: 'a', parent: 'p', status: 'done' },
    { id: 'b', parent: 'p', status: 'todo', after: ['a'] },
    { id: 'c', parent: 'p', status: 'todo' },
    { id: 'd', parent: 'p', status: 'todo', kind: 'decision' },
    { id: 'r', parent: 'p', status: 'todo', kind: 'risk' },
    { id: 'x', status: 'todo' },
  ] }
  assert.deepEqual(progressOf(data, 'p'), { done: 1, total: 4, ends: ['b', 'c', 'd'] })
  assert.equal(progressOf(data, 'x'), null)
})

// Enfinity m4.19: steps planned one at a time, without `after`, drawn as loose cards.
const looseStep = (id, fields) => ({ id, title: id, kind: 'step', status: 'done', parent: 'm', ...fields })
const loose = {
  current: 's4',
  nodes: [
    { id: 'm', title: 'M', kind: 'milestone', status: 'active' },
    looseStep('s1'), looseStep('s2'), looseStep('s3', { after: ['s2'] }),
    looseStep('q', { kind: 'decision', status: 'todo' }),
    looseStep('s4', { status: 'active' }),
  ],
}

test('siblings with no after are joined to the one before them by an implied edge', () => {
  const edges = visibleEdges(loose, new Set(['m']))
  const implied = edges.filter(e => e.isImplied).map(e => `${e.source}->${e.target}`)
  assert.deepEqual(implied, ['s1->s2', 's3->s4'])
  assert.ok(edges.some(e => e.id === 's2->s3' && !e.isImplied))
  assert.ok(!edges.some(e => e.source === 'q' || e.target === 'q'), 'a decision is not a step of the chain')
})

test('the marker of hidden steps stays joined to its neighbours even when the steps have no after', () => {
  const nodes = [{ id: 'm', title: 'M', kind: 'milestone', status: 'active' }, ...Array.from({ length: 8 }, (_, i) => looseStep(`s${i + 1}`))]
  const edges = visibleEdges({ current: 's5', nodes: nodes.map(n => (n.id === 's5' ? { ...n, status: 'active' } : n)) }, new Set(['m']), null, { limit: 3 })
    .map(e => `${e.source}->${e.target}`)
  assert.ok(edges.includes('more-above:m->s4'), edges.join(' '))
  assert.ok(edges.includes('s6->more-below:m'), edges.join(' '))
})

// m ─ s1 → s2 ; detour d1 leaves s1 (no after) ; d2 leaves d1 ; d3 leaves s9 inside the closed container k
const detoured = {
  current: 's1',
  nodes: [
    { id: 'm', title: 'M', kind: 'milestone', status: 'active' },
    looseStep('s1'), looseStep('s2', { after: ['s1'] }),
    { id: 'd1', title: 'D1', kind: 'detour', status: 'done', parent: 'm', reentry: 's1' },
    { id: 'd2', title: 'D2', kind: 'detour', status: 'todo', parent: 'm', reentry: 'd1' },
    { id: 'k', title: 'K', kind: 'milestone', status: 'todo' },
    { id: 's9', title: 'S9', kind: 'step', status: 'todo', parent: 'k' },
    { id: 'd3', title: 'D3', kind: 'detour', status: 'todo', reentry: 's9' },
  ],
}

test('a detour is joined to the step it left from by an edge of its own, at every level of nesting', () => {
  const edges = visibleEdges(detoured, new Set(['m']))
  const reentry = edges.filter(e => e.isReentry)
  assert.deepEqual(reentry.map(e => `${e.source}->${e.target}`).sort(), ['d1->d2', 'k->d3', 's1->d1'])
  assert.ok(reentry.every(e => e.isDetour), 'drawn as part of the detour')
})

test('a detour whose step is inside a closed container hangs from that container', () => {
  const edges = visibleEdges(detoured, new Set(['m']))
  assert.ok(edges.some(e => e.id === 'k->d3' && e.isReentry))
  const open = visibleEdges(detoured, new Set(['m', 'k']))
  assert.ok(open.some(e => e.id === 's9->d3' && e.isReentry), 'open: from the step itself')
})

test('a reentry edge and an after edge between the same nodes are one edge', () => {
  const both = { ...detoured, nodes: detoured.nodes.map(n => (n.id === 'd1' ? { ...n, after: ['s1'] } : n)) }
  const edges = visibleEdges(both, new Set(['m'])).filter(e => e.id === 's1->d1')
  assert.equal(edges.length, 1)
  assert.equal(edges[0].isReentry, true)
})

test('no reentry edge for a detour that sits inside the container it left from, or one that names nothing', () => {
  const inside = {
    current: 'm',
    nodes: [
      { id: 'm', title: 'M', kind: 'milestone', status: 'active' },
      { id: 'din', title: 'In', kind: 'detour', status: 'todo', parent: 'm', reentry: 'm' },
      { id: 'dno', title: 'No', kind: 'detour', status: 'todo', reentry: 'gone' },
    ],
  }
  assert.deepEqual(visibleEdges(inside, new Set(['m'])).filter(e => e.isReentry), [])
  assert.deepEqual(visibleEdges(inside, new Set()).filter(e => e.isReentry), [])
})

test('the project shows by the name of its folder, on any system', () => {
  assert.equal(projectName('/home/me/work/atlas'), 'atlas')
  assert.equal(projectName('/home/me/work/atlas/'), 'atlas')
  assert.equal(projectName('C:\\work\\atlas'), 'atlas')
  assert.equal(projectName(null), '')
})

test('on the shared server the page knows its project from its address; alone it has none', () => {
  assert.equal(sharedProject('/p/atlas/'), 'atlas')
  assert.equal(sharedProject('/p/my-app-2/index.html'), 'my-app-2')
  assert.equal(sharedProject('/'), null)
  assert.equal(sharedProject('/projects.html'), null)
})

test('the tab says which project it shows before anything else', () => {
  assert.equal(pageTitle('atlas'), 'atlas · ariadne')
  assert.equal(pageTitle(''), 'ariadne')
})

test('a milestone shows the state its steps give it, not the one stored on it', () => {
  const nodes = [
    { id: 'm4', kind: 'milestone', title: 'M4', status: 'todo' },
    { id: 'm4.1', kind: 'step', title: 'A', status: 'done', parent: 'm4' },
    { id: 'm4.2', kind: 'step', title: 'B', status: 'done', parent: 'm4', after: ['m4.1'] },
  ]
  assert.equal(fromGraph(nodes, {}).nodes.find(n => n.id === 'm4').status, 'done')
})
