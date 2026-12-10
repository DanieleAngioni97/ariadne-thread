// Duplicates in a thread that something wrote many times (an old background recorder added the same decision
// again and again): groups of nodes of one kind whose titles read the same, and a survivor for each. Pure:
// nodes in, proposal out; the CLI shows it and, on request, turns the chosen groups into `replace` and `move` ops.

import { norm } from './apply.mjs'

// How far along a node is: the survivor of a group is the furthest one.
const RANK = { done: 2, replaced: 2, deferred: 2, active: 1, waiting: 1, todo: 0 }
// A milestone stops being open when one of these happens to it.
const CLOSES = new Set(['close', 'pause', 'wait', 'defer', 'replace', 'reject'])

/**
 * `nodes` and the `log` entries (in time order) in; out: `groups` of duplicates, `{ kind, title, keep, replace }`
 * with milestones first, then the rest in file order; `placed`, the top-level nodes that were added while exactly
 * one milestone was open, with that milestone; `unplaced`, how many other top-level nodes there are.
 * Nodes already replaced are history and stay out; a deferred node stays out of the group of its own continuation.
 */
export function findDuplicates({ nodes, log = [] }) {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const bundles = new Map()
  for (const n of nodes) {
    if (n.status === 'replaced' || typeof n.title !== 'string') continue
    const key = `${n.kind}\0${norm(n.title)}`
    bundles.set(key, [...(bundles.get(key) ?? []), n])
  }

  const groups = []
  for (const members of bundles.values()) {
    const live = members.filter(n => !(n.status === 'deferred' && members.some(m => m.id === n.deferred_to)))
    if (live.length < 2) continue
    const keep = live.reduce((best, n) => (RANK[n.status] > RANK[best.status] || (RANK[n.status] === RANK[best.status] && n.at < best.at) ? n : best))
    groups.push({ kind: keep.kind, title: keep.title, keep: keep.id, replace: live.filter(n => n !== keep).map(n => n.id) })
  }
  // A stable sort: milestones first, the file order kept inside each kind.
  groups.sort((a, b) => (b.kind === 'milestone') - (a.kind === 'milestone'))

  const successor = new Map(groups.flatMap(g => g.replace.map(id => [id, g.keep])))
  const survivorOf = id => {
    for (let seen = new Set(); !seen.has(id); ) {
      seen.add(id)
      const next = successor.get(id) ?? (byId.get(id)?.status === 'replaced' ? byId.get(id).replaced_by : undefined)
      if (!next) break
      id = next
    }
    return id
  }

  const milestoneOf = id => {
    for (let at = byId.get(id), seen = new Set(); at && !seen.has(at.id); at = byId.get(at.parent)) {
      if (at.kind === 'milestone') return at.id
      seen.add(at.id)
    }
    return undefined
  }
  // The milestones open at the time each node was added, as the log tells it.
  const open = new Set()
  const whenAdded = new Map()
  for (const entry of log) {
    const milestone = milestoneOf(entry.id)
    if (entry.op === 'start' && milestone) open.add(milestone)
    else if (CLOSES.has(entry.op) && byId.get(entry.id)?.kind === 'milestone') open.delete(entry.id)
    else if (entry.op === 'add' && !whenAdded.has(entry.id)) whenAdded.set(entry.id, open.size === 1 ? [...open][0] : null)
  }

  const placed = []
  let unplaced = 0
  for (const n of nodes) {
    if (n.parent || n.kind === 'milestone' || n.status === 'replaced' || successor.has(n.id)) continue
    const milestone = whenAdded.get(n.id)
    if (milestone) placed.push({ id: n.id, milestone: survivorOf(milestone) })
    else unplaced++
  }
  return { groups, placed, unplaced }
}

/**
 * The ops that apply `groups` (some or all of the proposal's): every duplicate replaced by its survivor, and the
 * children it had moved under that survivor, their order kept. Children that are replaced themselves stay where
 * they are, and so does whatever the survivor sits inside (moving it under the survivor would loop).
 */
export function dedupeOps({ nodes, groups }) {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const going = new Set(groups.flatMap(g => g.replace))
  const ops = groups.flatMap(g => g.replace.map(id => ({ op: 'replace', id, by: g.keep })))
  for (const g of groups) {
    const above = new Set()
    for (let at = byId.get(g.keep); at && !above.has(at.id); at = byId.get(at.parent)) above.add(at.id)
    for (const id of g.replace) {
      for (const child of nodes.filter(c => c.parent === id)) {
        if (above.has(child.id) || going.has(child.id) || child.status === 'replaced') continue
        ops.push({ op: 'move', id: child.id, parent: g.keep, ...(child.after?.length ? { after: child.after } : {}) })
      }
    }
  }
  return ops
}
