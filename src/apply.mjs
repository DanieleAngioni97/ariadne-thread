// The only way to change the graph: typed operations, applied all or nothing.
// Pure: text in, text out.
// Untouched nodes keep their line byte for byte and new nodes go at the end, so diffs stay small.

import { isWork, makeGraph, parse, position } from './graph.mjs'
import { words } from './i18n.mjs'
import { ID, TITLE_LIMIT, validate } from './validate.mjs'

const isStructural = n => n.kind === 'milestone' || n.kind === 'detour' || n.status === 'deferred' || n.status === 'replaced'
const say = words({
  en: {
    kind: { milestone: 'milestone', step: 'step', list: 'list', point: 'point', detour: 'detour', decision: 'decision', risk: 'risk' },
    notWork: (id, kind) => `start ${id}: a ${kind} is not work to start (a decision is closed with the user's choice, a risk when it is over)`,
    decisionWord: id => `close ${id}: a decision is closed with the user's word, a message (--message "chat <date>: …")`,
    invalid: line => `invalid graph at line ${line}: fix it before changing it`,
    unknown: id => `node ${id} not found`,
    taken: id => `id ${id} already used`,
    badId: id => `invalid id "${id}": letters, digits, _, . and -, starting with a letter, digit or _`,
    noRef: 'plan: the reference to the approved plan is missing (ref)',
    noProof: id => `close ${id}: R3, a proof is needed (commit, file or message)`,
    milestoneWhat: id => `fill ${id}: a milestone's what is yours to change`,
    longTitle: k => `title too long (${k} characters, max ${TITLE_LIMIT}): a few words, the details go in --what`,
    noRelink: from => `relink: no proof points to ${from}`,
    noUnlink: path => `unlink: no proof points to ${path}`,
    nothingToUndo: 'No correction to undo.',
    staleUndo: id => `I can't undo it: ${id} changed afterwards. Tell me where to move it.`,
    rejectWhich: id => `reject ${id}: tell me which node replaces it`,
    unknownOp: op => `unknown operation: ${op}`,
    lineError: (line, id, rule, message) => `line ${line} ${id} [${rule}] ${message}`,
    started: (reopened, id, title) => `${reopened ? 'reopened' : 'started'} ${id} ${title}`,
    notStarted: (id, status) => `pause ${id}: the step is not started (it is ${status})`,
    paused: (id, title) => `back among the todo steps ${id} ${title}`,
    waited: (id, title, on) => `waiting ${id} ${title}: ${on}`,
    noWaitOn: id => `wait ${id}: say what the step waits on (ariadne wait ${id} "<what, who>")`,
    planned: (title, steps) => `plan for ${title ?? 'the project'}: ${steps}`,
    proofFor: (id, parts) => `proof for ${id}: ${parts}`,
    closed: (id, title, what) => `closed ${id} ${title}: ${what}`,
    filled: (id, parts) => `filled ${id}: ${parts}`,
    relinked: (from, to, ids) => `relinked ${from} → ${to} in ${ids.length} ${ids.length === 1 ? 'node' : 'nodes'} (${ids.join(', ')})`,
    unlinked: (path, ids) => `dropped the proofs to ${path} in ${ids.length} ${ids.length === 1 ? 'node' : 'nodes'} (${ids.join(', ')})`,
    detour: (id, title, reentry) => `detour ${id} ${title}, returns to ${reentry}`,
    added: (label, id, title, parent, after) => `added ${label} ${id} ${title}${parent ? ` under ${parent}` : ''}${after?.length ? `, from ${after.join(', ')}` : ''}`,
    deferred: (id, title, target, resume) => `deferred ${id} ${title} to ${target} (${resume})`,
    replaced: (id, title, successor) => `replaced ${id} ${title} with ${successor}`,
    moved: (id, parent) => `moved ${id} under ${parent} (your correction)`,
    undone: (id, parent) => `undone: ${id} goes back under ${parent ?? 'the root'}`,
    confirmedAll: n => `confirmed ${n} changes`,
    confirmed: (id, title) => `confirmed ${id} ${title}`,
    rejected: (id, title) => `rejected ${id} ${title}: kept on record, outside the plan`,
    commented: (id, text) => `comment on ${id}: ${text}`,
    openChildren: (id, list) => `close ${id}: sub-steps still open: ${list}; close, defer or replace them first`,
    closedByChildren: (id, title, k) => `closed ${id} ${title}: all ${k} sub-steps done`,
    answered: (id, text) => `answer on ${id}: ${text}`,
    noComment: id => `answer ${id}: no open comment on this node`,
  },
  it: {
    kind: { milestone: 'milestone', step: 'passo', list: 'lista', point: 'punto', detour: 'deviazione', decision: 'decisione', risk: 'rischio' },
    notWork: (id, kind) => `start ${id}: ${kind === 'risk' ? 'un rischio' : 'una decisione'} non è lavoro da avviare (una decisione si chiude con la scelta dell'utente, un rischio quando è passato)`,
    decisionWord: id => `close ${id}: una decisione si chiude con la parola dell'utente, un messaggio (--message "chat <data>: …")`,
    invalid: line => `grafo non valido alla riga ${line}: correggilo prima di cambiarlo`,
    unknown: id => `nodo ${id} non trovato`,
    taken: id => `id ${id} già usato`,
    badId: id => `id non valido "${id}": lettere, cifre, _, . e -, a partire da una lettera, una cifra o _`,
    noRef: 'plan: serve il riferimento al piano approvato (ref)',
    noProof: id => `close ${id}: R3, serve una prova (commit, file o messaggio)`,
    milestoneWhat: id => `fill ${id}: il cosa di una milestone lo cambi tu`,
    longTitle: k => `titolo troppo lungo (${k} caratteri, massimo ${TITLE_LIMIT}): poche parole, i dettagli vanno in --what`,
    noRelink: from => `relink: nessuna prova punta a ${from}`,
    noUnlink: path => `unlink: nessuna prova punta a ${path}`,
    nothingToUndo: 'Nessuna correzione da annullare.',
    staleUndo: id => `Non posso annullarla: ${id} è cambiato dopo. Dimmi dove spostarlo.`,
    rejectWhich: id => `reject ${id}: dimmi quale nodo lo sostituisce`,
    unknownOp: op => `operazione sconosciuta: ${op}`,
    lineError: (line, id, rule, message) => `riga ${line} ${id} [${rule}] ${message}`,
    started: (reopened, id, title) => `${reopened ? 'riaperto' : 'iniziato'} ${id} ${title}`,
    notStarted: (id, status) => `pause ${id}: il passo non è avviato (è ${status})`,
    paused: (id, title) => `rimesso tra i da fare ${id} ${title}`,
    waited: (id, title, on) => `in attesa ${id} ${title}: ${on}`,
    noWaitOn: id => `wait ${id}: scrivi su cosa aspetta il passo (ariadne wait ${id} "<cosa, chi>")`,
    planned: (title, steps) => `piano per ${title ?? 'il progetto'}: ${steps}`,
    proofFor: (id, parts) => `prova per ${id}: ${parts}`,
    closed: (id, title, what) => `chiuso ${id} ${title}: ${what}`,
    filled: (id, parts) => `completato ${id}: ${parts}`,
    relinked: (from, to, ids) => `ricollegato ${from} → ${to} in ${ids.length} ${ids.length === 1 ? 'nodo' : 'nodi'} (${ids.join(', ')})`,
    unlinked: (path, ids) => `tolte le prove verso ${path} in ${ids.length} ${ids.length === 1 ? 'nodo' : 'nodi'} (${ids.join(', ')})`,
    detour: (id, title, reentry) => `deviazione ${id} ${title}, rientra in ${reentry}`,
    added: (label, id, title, parent, after) => `aggiunto ${label} ${id} ${title}${parent ? ` sotto ${parent}` : ''}${after?.length ? `, da ${after.join(', ')}` : ''}`,
    deferred: (id, title, target, resume) => `rinviato ${id} ${title} a ${target} (${resume})`,
    replaced: (id, title, successor) => `sostituito ${id} ${title} con ${successor}`,
    moved: (id, parent) => `spostato ${id} sotto ${parent} (correzione tua)`,
    undone: (id, parent) => `annullato: ${id} torna sotto ${parent ?? 'la radice'}`,
    confirmedAll: n => `confermate ${n} modifiche`,
    confirmed: (id, title) => `confermato ${id} ${title}`,
    rejected: (id, title) => `rifiutato ${id} ${title}: resta tracciato fuori dal piano`,
    commented: (id, text) => `commento su ${id}: ${text}`,
    openChildren: (id, list) => `close ${id}: restano aperti i sotto-passi ${list}; prima chiudili, rinviali (defer) o sostituiscili (replace)`,
    closedByChildren: (id, title, k) => `chiuso ${id} ${title}: tutti i ${k} sotto-passi fatti`,
    answered: (id, text) => `risposta su ${id}: ${text}`,
    noComment: id => `answer ${id}: nessun commento aperto su questo nodo`,
  },
})
const DESCRIPTIVE = ['what', 'why', 'detail', 'title']
const OPEN = ['todo', 'active', 'waiting']
const NOT_WORK = new Set(['risk', 'decision'])
// Titles compared as a person reads them: case, accents, punctuation and spacing aside.
export const norm = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const same = (a, b) => norm(a) === norm(b)

class Refusal extends Error {}
const refuse = message => { throw new Refusal(message) }

/**
 * Applies `ops` to the graph `text` and the `thread`, at time `at`, on behalf of `by` (agent or user).
 * Returns `{ ok: true, text, thread, log }` or `{ ok: false, errors }`; on refusal nothing changes.
 */
export function apply({ text, thread, ops, at, by = 'agent' }) {
  const broken = validate(text).find(e => e.rule === 'json')
  if (broken) return { ok: false, errors: [say('invalid', broken.line)] }
  const lines = text.split('\n').filter(raw => raw.trim() !== '')
  const nodes = lines.map(raw => JSON.parse(raw))
  // Titles written before the limit existed stay as they are: only a new or changed title must be short.
  const titleBefore = new Map(nodes.map(n => [n.id, n.title]))
  const touched = new Set()
  const state = { thread: { ...thread }, log: [] }

  const g = () => makeGraph(nodes)
  const get = id => nodes.find(n => n.id === id) ?? refuse(say('unknown', id))
  const touch = n => { touched.add(n.id); if (state.thread.last_correction?.id === n.id && !state.moving) state.thread.last_correction.stale = true }
  // The person's own acts say so, for the agent that reads the log back (the summary's line on the band).
  const log = (id, op, text, proof, extra) => state.log.push({ at, id, op, text, ...(proof?.length ? { proof } : {}), ...(by === 'user' ? { by } : {}), ...extra })
  const sign = n => { if (by === 'user') { delete n.review; if (isStructural(n)) n.confirmed = { at, ref: 'chat' } } else if (isStructural(n) && !n.confirmed) n.review = 'confirm' }
  // The sub-steps and decisions still open inside a node; risks only warn.
  const openInside = id => nodes.filter(c => c.parent === id && c.kind !== 'risk' && OPEN.includes(c.status))
  const chatProof = () => [{ type: 'message', ref: `chat ${at.slice(0, 10)}` }]

  function freeId(parent, kind) {
    const prefix = parent ? `${parent}.` : kind === 'milestone' ? 'm' : 'n.'
    for (let k = 1; ; k++) if (!nodes.some(n => n.id === `${prefix}${k}`)) return `${prefix}${k}`
  }

  function addProof(n, proof = []) {
    const known = new Set((n.proof ?? []).map(p => `${p.type}:${p.ref}`))
    const fresh = proof.filter(p => !known.has(`${p.type}:${p.ref}`))
    if (fresh.length) n.proof = [...(n.proof ?? []), ...fresh]
    // A commit or a file is the evidence an uncertain node was missing; a chat message is not.
    if (n.uncertain && fresh.some(p => p.type !== 'message')) delete n.uncertain
    return fresh
  }

  function start(n) {
    const reopened = n.status === 'done'
    if (n.status !== 'active') { n.status = 'active'; delete n.waiting_on; touch(n) }
    state.thread.current = n.id
    log(n.id, 'start', say('started', reopened, n.id, n.title))
  }

  const shortTitle = title => {
    if (typeof title === 'string' && title.length > TITLE_LIMIT) refuse(say('longTitle', title.length))
  }

  // The end of the work chain of a level: the step no sibling comes after, the latest if several. A plan
  // or a step added later goes on from it, so the viewer draws one chain.
  function chainEnd(parent) {
    const steps = nodes.filter(c => c.parent === parent && isWork(c) && c.kind !== 'milestone' && c.status !== 'replaced' && c.status !== 'deferred')
    const before = new Set(steps.flatMap(c => c.after ?? []))
    return steps.filter(c => !before.has(c.id)).at(-1)?.id
  }

  function create(fields) {
    shortTitle(fields.title)
    if (fields.id !== undefined && !ID.test(fields.id)) refuse(say('badId', fields.id))
    const n = { ...fields, id: fields.id ?? freeId(fields.parent, fields.kind) }
    if (nodes.some(x => x.id === n.id && x !== n)) refuse(say('taken', n.id))
    for (const k of Object.keys(n)) if (n[k] === undefined) delete n[k]
    nodes.push(n)
    touch(n)
    return n
  }

  const handlers = {
    none() {},

    plan({ parent, titles = [], ref }) {
      if (parent) get(parent)
      if (!ref) refuse(say('noRef'))
      let previous = parent ? chainEnd(parent) : undefined
      const made = titles.map(item => {
        const { title, what, id } = typeof item === 'string' ? { title: item } : item
        const n = create({ id, kind: 'step', title, status: 'todo', parent, after: previous ? [previous] : undefined, what: what ?? title, proof: [{ type: 'message', ref }], by: 'user', at })
        previous = n.id
        return n
      })
      log(parent ?? '', 'plan', say('planned', parent ? get(parent).title : undefined, made.map(n => n.title).join(' → ')))
      // Planned under where you are, the work goes on with the plan's first step.
      if (made.length && parent === state.thread.current) start(made[0])
    },

    start({ id }) {
      const n = get(id)
      if (!isWork(n)) refuse(say('notWork', id, n.kind))
      start(n)
    },

    // A step started too early, as a plan's first step is: back to todo, and the thread on its container.
    pause({ id }) {
      const n = get(id)
      if (n.status !== 'active') refuse(say('notStarted', id, n.status))
      n.status = 'todo'
      touch(n)
      if (state.thread.current === id) state.thread.current = n.parent
      log(id, 'pause', say('paused', id, n.title))
    },

    // Waiting on someone else (a team, an answer, a scheduled run): never current, the work goes on.
    wait({ id, on }) {
      const n = get(id)
      if (!isWork(n) || n.kind === 'milestone') refuse(say('notWork', id, n.kind))
      if (!on) refuse(say('noWaitOn', id))
      n.status = 'waiting'
      n.waiting_on = on
      touch(n)
      log(id, 'wait', say('waited', id, n.title, on))
      if (state.thread.current !== id) return
      // The next step of the same level; which milestone comes next is the person's choice.
      const following = g().next(id)
      if (following && get(following).parent === n.parent) start(get(following))
      else state.thread.current = n.parent
    },

    close({ id, what, proof = [] }) {
      const n = get(id)
      if (proof.length === 0) refuse(say('noProof', id))
      if (n.kind === 'decision' && !proof.some(p => p.type === 'message')) refuse(say('decisionWord', id))
      if (n.status === 'done') {
        const fresh = addProof(n, proof)
        if (fresh.length) { touch(n); log(id, 'fill', say('proofFor', id, fresh.map(p => `${p.type} ${p.ref}`).join(', ')), fresh) }
        return
      }
      // A container is done when its sub-steps are: never before.
      const open = openInside(id)
      if (open.length) refuse(say('openChildren', id, open.map(c => c.id).join(', ')))
      n.status = 'done'
      if (what) n.what = what
      addProof(n, proof)
      touch(n)
      log(id, 'close', say('closed', id, n.title, n.what), proof)
      // ...and it closes by itself with the last of them, up to the milestone, whose state is derived.
      let top = n
      for (let up = nodes.find(x => x.id === top.parent); up && up.kind !== 'milestone' && OPEN.includes(up.status); up = nodes.find(x => x.id === up.parent)) {
        if (openInside(up.id).length) break
        // Answered decisions and past risks are not the container's work: they alone never close it.
        const done = nodes.filter(c => c.parent === up.id && !NOT_WORK.has(c.kind) && c.status === 'done')
        if (done.length === 0) break
        const evidence = done.flatMap(c => (c.proof ?? []).filter(p => p.type !== 'message'))
        const fresh = addProof(up, evidence.length ? evidence : [{ type: 'message', ref: `sotto-passi ${done.map(c => c.id).join(', ')}` }])
        up.status = 'done'
        touch(up)
        log(up.id, 'close', say('closedByChildren', up.id, up.title, done.length), fresh)
        top = up
      }
      if (state.thread.current !== id) return
      if (n.kind === 'detour' && n.reentry) {
        // Back where you were, as it was: a step not started yet waits for its plan, or for you.
        state.thread.current = get(n.reentry).id
        return
      }
      // The next step of the same level; a finished level goes back to its container, which you close. A
      // finished milestone closes by itself and is no position: which milestone comes next is the person's choice.
      const following = g().next(top.id)
      if (following && get(following).parent === top.parent) start(get(following))
      else if (top.parent && position(nodes, top.parent).current) state.thread.current = top.parent
      else if (top.parent) delete state.thread.current
      else if (following) start(get(following))
    },

    fill({ id, proof, ...fields }) {
      const n = get(id)
      shortTitle(fields.title)
      const changed = DESCRIPTIVE.filter(k => fields[k] !== undefined && fields[k] !== n[k])
      if (changed.includes('what') && n.kind === 'milestone' && by !== 'user') refuse(say('milestoneWhat', id))
      for (const k of changed) n[k] = fields[k]
      const fresh = addProof(n, proof)
      if (changed.length === 0 && fresh.length === 0) return
      touch(n)
      const parts = [...changed, ...fresh.map(p => `${p.type} ${p.ref}`)]
      log(id, 'fill', say(changed.length ? 'filled' : 'proofFor', id, parts.join(', ')), fresh)
    },

    // A file or folder moved: its file proofs follow it, sections kept, so refs say where memory is now.
    relink({ from, to }) {
      const moved = ref => ref === from || ref.startsWith(`${from}/`) || ref.startsWith(`${from}#`)
      const relinked = nodes.filter(n => (n.proof ?? []).some(p => p.type === 'file' && moved(p.ref)))
      if (relinked.length === 0) refuse(say('noRelink', from))
      for (const n of relinked) {
        n.proof = n.proof.map(p => (p.type === 'file' && moved(p.ref) ? { ...p, ref: to + p.ref.slice(from.length) } : p))
        touch(n)
      }
      log(null, 'relink', say('relinked', from, to, relinked.map(n => n.id)))
    },

    // A file or folder gone for good: its file proofs are dropped, so validate stops reporting them.
    unlink({ path }) {
      const gone = ref => ref === path || ref.startsWith(`${path}/`) || ref.startsWith(`${path}#`)
      const unlinked = nodes.filter(n => (n.proof ?? []).some(p => p.type === 'file' && gone(p.ref)))
      if (unlinked.length === 0) refuse(say('noUnlink', path))
      for (const n of unlinked) {
        n.proof = n.proof.filter(p => !(p.type === 'file' && gone(p.ref)))
        touch(n)
      }
      log(null, 'unlink', say('unlinked', path, unlinked.map(n => n.id)))
    },

    add({ node }) {
      const here = state.thread.current ? get(state.thread.current) : nodes.findLast(x => x.kind === 'milestone' && x.status === 'active')
      const { start: startNow, ...fields } = node
      // The same question, risk or step still open: the new words update it, so the thread never holds it twice.
      const twin = nodes.find(x => x.kind === fields.kind && OPEN.includes(x.status) && fields.title && same(x.title, fields.title))
      if (twin && !startNow) return handlers.fill({ id: twin.id, what: fields.what, why: fields.why, detail: fields.detail, proof: fields.proof })
      const detour = fields.kind === 'detour'
      const parent = 'parent' in fields ? fields.parent : fields.kind === 'milestone' ? undefined : detour ? here?.parent : here?.id
      const end = fields.kind === 'step' && fields.after === undefined && parent ? chainEnd(parent) : undefined
      if (end) fields.after = [end]
      const n = create({ status: startNow ? 'active' : 'todo', ...fields, parent, reentry: detour ? fields.reentry ?? here?.id : fields.reentry, proof: fields.proof ?? chatProof(), by, at })
      sign(n)
      const label = say('kind')[n.kind] ?? n.kind
      log(n.id, 'add', detour ? say('detour', n.id, n.title, n.reentry) : say('added', label, n.id, n.title, n.parent, n.after))
      if (startNow) state.thread.current = n.id
    },

    defer({ id, to }) {
      const n = get(id)
      const target = get(to)
      const resume = create({ kind: n.kind, title: n.title, status: 'todo', parent: to, what: n.what, continues: id, proof: chatProof(), by, at })
      n.status = 'deferred'
      n.deferred_to = resume.id
      touch(n)
      sign(n)
      log(id, 'defer', say('deferred', id, n.title, target.title, resume.id))
    },

    replace({ id, by: successor }) {
      const n = get(id)
      get(successor)
      n.status = 'replaced'
      n.replaced_by = successor
      touch(n)
      sign(n)
      log(id, 'replace', say('replaced', id, n.title, successor))
    },

    move({ id, parent, after }) {
      const n = get(id)
      if (parent) get(parent)
      state.thread.last_correction = { id, parent: n.parent ?? null, after: n.after ?? null }
      state.moving = true
      if (parent !== n.parent) delete n.after
      n.parent = parent
      // An empty `after` drops the order the node had: the way to undo a dependency under the same parent.
      if (after?.length) n.after = after
      else if (after) delete n.after
      touch(n)
      state.moving = false
      log(id, 'move', say('moved', id, parent))
    },

    undo() {
      const c = state.thread.last_correction
      if (!c) refuse(say('nothingToUndo'))
      if (c.stale) refuse(say('staleUndo', c.id))
      const n = get(c.id)
      if (c.parent === null) delete n.parent
      else n.parent = c.parent
      if (c.after === null) delete n.after
      else n.after = c.after
      delete state.thread.last_correction
      touched.add(n.id)
      log(c.id, 'undo', say('undone', c.id, c.parent))
    },

    confirm({ id, all }) {
      const queue = all ? nodes.filter(n => n.review === 'confirm') : [get(id)]
      for (const n of queue) {
        delete n.review
        // The person's word settles a doubt, unless the node has no proof at all.
        if (n.proof?.length) delete n.uncertain
        n.confirmed = { at, ref: 'chat' }
        touch(n)
      }
      log(all ? '' : id, 'confirm', all ? say('confirmedAll', queue.length) : say('confirmed', id, queue[0].title), undefined, all ? { ids: queue.map(n => n.id) } : {})
    },

    // Your note on a node, from the viewer or the chat; the agent reads it and answers.
    comment({ id, text }) {
      const n = get(id)
      n.comments = [...(n.comments ?? []), { at, text }]
      touch(n)
      log(id, 'comment', say('commented', id, text))
    },

    answer({ id, text }) {
      const n = get(id)
      const open = (n.comments ?? []).filter(c => !c.answer)
      if (open.length === 0) refuse(say('noComment', id))
      for (const c of open) c.answer = { at, text }
      touch(n)
      log(id, 'answer', say('answered', id, text))
    },

    reject({ id, by: successor }) {
      const n = get(id)
      delete n.review
      n.status = 'replaced'
      n.replaced_by = successor ?? n.parent ?? refuse(say('rejectWhich', id))
      n.confirmed = { at, ref: 'chat' }
      touch(n)
      log(id, 'reject', say('rejected', id, n.title))
    },
  }

  try {
    for (const { op, doubt, ...args } of ops) {
      const handler = Object.hasOwn(handlers, op) ? handlers[op] : refuse(say('unknownOp', op))
      const before = nodes.length
      handler(args)
      // What the agent was not sure of waits for the person, with the reason.
      if (doubt && by !== 'user') {
        for (const n of op === 'add' || op === 'plan' ? nodes.slice(before) : [get(args.id)]) {
          n.review = 'confirm'
          n.uncertain = doubt
          touch(n)
        }
      }
    }
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, errors: [error.message] }
    throw error
  }

  const out = nodes.map((n, i) => (i < lines.length && !touched.has(n.id) ? lines[i] : JSON.stringify(n)))
  const newText = out.join('\n') + '\n'
  const titles = new Map(parse(newText).map(n => [n.id, n.title]))
  const errors = validate(newText).filter(e => !(e.rule === 'title' && titleBefore.has(e.id) && titleBefore.get(e.id) === titles.get(e.id)))
  if (errors.length) return { ok: false, errors: errors.map(e => say('lineError', e.line, e.id ?? '', e.rule, e.message)) }
  return { ok: true, text: touched.size ? newText : text, thread: state.thread, log: state.log }
}
