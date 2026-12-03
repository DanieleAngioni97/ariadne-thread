// The keeper's side that needs no model: its rules (the body of agents/keeper.md), the operations it may
// reply with, and the check that drops a malformed one before `apply` sees it. Pure.

import { TITLE_LIMIT } from './validate.mjs'

/** The operations the keeper may use; move, undo, confirm and reject stay the person's. */
export const KEEPER_OPS = ['plan', 'start', 'close', 'fill', 'add', 'defer', 'replace', 'wait', 'pause']
const KINDS = ['milestone', 'step', 'detour', 'decision', 'risk', 'list', 'point']

/** The rules for the model: the agent file without its frontmatter. */
export function rules(doc) {
  return doc.replace(/^---\n[\s\S]*?\n---\n/, '').trim()
}

/** The operations in a reply: the first JSON object that holds `ops`; none when there is no such object. */
export function parseReply(text) {
  for (let start = text.indexOf('{'); start !== -1; start = text.indexOf('{', start + 1)) {
    for (let end = text.lastIndexOf('}'); end > start; end = text.lastIndexOf('}', end - 1)) {
      try {
        const json = JSON.parse(text.slice(start, end + 1))
        if (Array.isArray(json?.ops)) return json.ops
      } catch {}
    }
  }
  return []
}

const text = v => typeof v === 'string' && v.trim() !== ''
const titled = t => text(t) && t.length <= TITLE_LIMIT
const proofs = p => Array.isArray(p) && p.length > 0 && p.every(x => ['commit', 'file', 'message'].includes(x?.type) && text(x.ref))

/** Why `op` cannot go to apply, or null when it can. */
function wrong(op) {
  const need = field => `${op.op}: ${field} is missing or malformed`
  if (!KEEPER_OPS.includes(op?.op)) return `${op?.op ?? '?'}: not an operation the keeper may use`
  if (op.doubt !== undefined && !text(op.doubt)) return need('doubt')
  switch (op.op) {
    case 'plan':
      if (!Array.isArray(op.titles) || op.titles.length === 0) return need('titles')
      if (!op.titles.every(t => titled(typeof t === 'string' ? t : t?.title))) return need(`titles (a few words, at most ${TITLE_LIMIT} characters)`)
      return text(op.ref) ? null : need('ref')
    case 'start': case 'pause': return text(op.id) ? null : need('id')
    case 'close':
      if (!text(op.id)) return need('id')
      if (!text(op.what)) return need('what')
      return proofs(op.proof) ? null : need('proof')
    case 'fill':
      if (!text(op.id)) return need('id')
      if (op.title !== undefined && !titled(op.title)) return need('title')
      if (op.proof !== undefined && !proofs(op.proof)) return need('proof')
      return ['what', 'why', 'detail', 'title'].some(k => text(op[k])) || op.proof ? null : need('what, why, detail or proof')
    case 'add': {
      const n = op.node ?? {}
      if (!KINDS.includes(n.kind)) return need('node.kind')
      if (!titled(n.title)) return need('node.title')
      if (!text(n.what)) return need('node.what')
      return n.proof === undefined || proofs(n.proof) ? null : need('node.proof')
    }
    case 'defer': return text(op.id) && text(op.to) ? null : need('id or to')
    case 'replace': return text(op.id) && text(op.by) ? null : need('id or by')
    case 'wait': return text(op.id) && text(op.on) ? null : need('id or on')
  }
  return null
}

/** The operations that can go to apply, and one reason for each one dropped. */
export function checkOps(list) {
  const ops = []
  const errors = []
  for (const op of list) {
    const why = wrong(op)
    if (why) errors.push(why)
    else ops.push(op)
  }
  return { ops, errors }
}
