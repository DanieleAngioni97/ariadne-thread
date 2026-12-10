// Several versions of one thread made into one: the graph a checkout left behind, the one a merge brought,
// the live copy other worktrees write. Nothing done anywhere is lost.
// - the log is the union of the lines, in time order;
// - a node changed on several sides keeps the version with the latest activity in its log, plus every proof
//   and comment of the others;
// - two different nodes born with the same id (each branch took the next free number) both stay: the later
//   version's node gets a free id, and its references and log lines follow it;
// - one file holding an id twice (a merge by union keeps both versions of a changed line) is joined the same
//   way: the same node once, the copy further along with every proof; two different nodes both;
// - the current node comes from the version with the latest activity.

import { parse } from './graph.mjs'

const REFERENCES = ['parent', 'reentry', 'deferred_to', 'continues', 'replaced_by']

const entriesOf = text => (text ?? '').split('\n').filter(l => l.trim() !== '').flatMap(raw => {
  try {
    const e = JSON.parse(raw)
    return e && typeof e === 'object' ? [{ raw, e }] : []
  } catch { return [] }
})

const latest = entries => entries.reduce((max, { e }) => (e.at && e.at > max ? e.at : max), '')
const lastFor = (entries, id) => latest(entries.filter(({ e }) => e.id === id))

// Born at different moments: two nodes, not one. Without a birth time on either side there is no telling.
const sameNode = (a, b) => !a.at || !b.at || a.at === b.at

// `id` as a whole word: m1.2 but not m1.2.1 nor xm1.2.
const word = id => new RegExp(`(?<![\\w.])${id.replace(/\./g, '\\.')}(?![\\w]|\\.\\d)`, 'g')

function freeId(taken, parent) {
  const prefix = parent ? `${parent}.` : 'n.'
  for (let k = 1; ; k++) if (!taken.has(`${prefix}${k}`)) return `${prefix}${k}`
}

function rename(nodes, entries, map) {
  if (map.size === 0) return { nodes, entries }
  const id = x => map.get(x) ?? x
  const nodesOut = nodes.map(n => {
    const m = { ...n, id: id(n.id) }
    for (const k of REFERENCES) if (typeof m[k] === 'string') m[k] = id(m[k])
    if (Array.isArray(m.after)) m.after = m.after.map(id)
    return m
  })
  const entriesOut = entries.map(({ raw, e }) => {
    let text = e.text
    if (typeof text === 'string') for (const [from, to] of map) text = text.replace(word(from), to)
    const m = { ...e, id: typeof e.id === 'string' ? id(e.id) : e.id, ...(typeof text === 'string' ? { text } : {}) }
    return { raw: JSON.stringify(m), e: m }
  })
  return { nodes: nodesOut, entries: entriesOut }
}

const unionBy = (key, lists) => {
  const seen = new Map()
  for (const item of lists.flat()) if (!seen.has(key(item))) seen.set(key(item), item)
  return [...seen.values()]
}

// How far along a node is: of two copies of one node, the one further along is the later one.
const PROGRESS = { todo: 0, waiting: 1, active: 1, done: 2, replaced: 3, deferred: 3 }

/**
 * One version whose file holds an id twice, as a merge by union leaves a line changed on both sides: the
 * same node once, the copy further along with the proofs and comments of both; two different nodes both,
 * the later one under a free id. Returns the nodes and the renames.
 */
function collapse(list, taken, given) {
  const out = []
  const renamed = []
  for (const n of list) {
    const i = out.findIndex(x => x.id === n.id)
    if (i === -1) { out.push(n); continue }
    const mine = out[i]
    if (sameNode(mine, n)) {
      const keep = { ...((PROGRESS[mine.status] ?? 0) > (PROGRESS[n.status] ?? 0) ? mine : n) }
      const proof = unionBy(p => `${p.type}:${p.ref}`, [mine.proof ?? [], n.proof ?? []])
      const comments = unionBy(c => `${c.at}:${c.text}`, [mine.comments ?? [], n.comments ?? []])
      if (proof.length) keep.proof = proof
      if (comments.length) keep.comments = comments
      out[i] = keep
      continue
    }
    // The same pair can sit in several versions: the node gets one new id in all of them.
    const key = `${n.id}\0${n.at}\0${n.title}`
    const fresh = !given.has(key)
    if (fresh) { given.set(key, freeId(taken, n.parent)); taken.add(given.get(key)) }
    out.push({ ...n, id: given.get(key) })
    if (fresh) renamed.push({ from: n.id, to: given.get(key), title: n.title })
  }
  return { nodes: out, renamed }
}

/**
 * `states`: `[{ graph, log, thread }]`, texts as in .ariadne/; the first one wins ties.
 * Returns `{ graph, log, thread, renamed: [{ from, to, title }], changed }`.
 */
export function reconcile(states) {
  const [first, ...rest] = states
  const taken = new Set(states.flatMap(s => parse(s.graph ?? '').map(n => n.id)))
  const given = new Map()
  const own = collapse(parse(first.graph ?? ''), taken, given)
  let nodes = own.nodes
  let entries = entriesOf(first.log)
  const owner = new Map(nodes.map(n => [n.id, entries]))
  let thread = { ...(first.thread ?? {}) }
  let threadAt = latest(entries)
  const renamed = [...own.renamed]

  for (const s of rest) {
    const collapsed = collapse(parse(s.graph ?? ''), taken, given)
    renamed.push(...collapsed.renamed)
    const theirNodes = collapsed.nodes
    const known = new Set(entries.map(x => x.raw))
    const ids = new Set([...nodes.map(n => n.id), ...theirNodes.map(n => n.id)])
    const map = new Map()
    for (const n of theirNodes) {
      const mine = nodes.find(x => x.id === n.id)
      if (!mine || sameNode(mine, n)) continue
      // Renumbered already, as when the same version comes from two sources: the node keeps its new id.
      const known = nodes.find(x => x.id !== n.id && x.at && x.at === n.at && x.title === n.title)
      if (known) { map.set(n.id, known.id); continue }
      const to = freeId(ids, n.parent)
      ids.add(to)
      map.set(n.id, to)
      renamed.push({ from: n.id, to, title: n.title })
    }
    // Only the lines this side added belong to its renamed nodes; the shared ones are history from before.
    const theirs = entriesOf(s.log)
    const fresh = theirs.filter(x => !known.has(x.raw))
    const r = rename(theirNodes, fresh, map)
    const theirEntries = [...theirs.filter(x => known.has(x.raw)), ...r.entries]

    for (const n of r.nodes) {
      const i = nodes.findIndex(x => x.id === n.id)
      if (i === -1) { nodes.push(n); owner.set(n.id, theirEntries); continue }
      const mine = nodes[i]
      if (JSON.stringify(mine) === JSON.stringify(n)) continue
      const newer = lastFor(theirEntries, n.id) > lastFor(owner.get(n.id) ?? entries, n.id)
      const keep = newer ? { ...n } : { ...mine }
      const proof = unionBy(p => `${p.type}:${p.ref}`, [mine.proof ?? [], n.proof ?? []])
      const comments = unionBy(c => `${c.at}:${c.text}`, [mine.comments ?? [], n.comments ?? []])
      if (proof.length) keep.proof = proof
      if (comments.length) keep.comments = comments
      nodes[i] = keep
      if (newer) owner.set(n.id, theirEntries)
    }

    entries = [...entries, ...r.entries.filter(x => !known.has(x.raw))]
    const theirAt = latest(theirEntries)
    if (theirAt > threadAt) {
      const current = s.thread?.current
      thread = { ...thread, current: map.get(current) ?? current }
      threadAt = theirAt
    }
  }

  entries = entries.map((x, i) => ({ ...x, i })).sort((a, b) => (a.e.at ?? '').localeCompare(b.e.at ?? '') || a.i - b.i)
  const graph = nodes.map(n => JSON.stringify(n)).join('\n') + (nodes.length ? '\n' : '')
  const log = entries.map(x => x.raw).join('\n') + (entries.length ? '\n' : '')
  // Against the text as it is: lines a conflict left in the file (<<<<<<<) are a change to write too.
  const changed = graph !== (first.graph ?? '') || log !== (first.log ?? '') || thread.current !== first.thread?.current
  return { graph: changed ? graph : first.graph, log: changed ? log : first.log, thread, renamed, changed }
}
