// What a node leaves in the chat alone: after /clear the chat is gone, so a step or a proof that
// only points to it loses its content. Pure.

import { makeGraph } from './graph.mjs'
import { words } from './i18n.mjs'

// "chat <date>" and nothing more: the message proof names the conversation, not what was said in it.
const BARE = /^chat(\s+\d{4}-\d{2}-\d{2}(T[\d:]+Z?)?)?\s*$/i
// A field that sends the reader to the chat ("as agreed in chat", "vedi la chat"), not one that talks about it.
const POINTS = /\b(see the chat|vedi (la )?chat|(agreed|discussed|decided|said) in( the)? chat|(detto|deciso|concordato|discusso) in chat)\b/i

/** The bare chat references and the fields that point to the chat, in that order; empty when none. */
export function onlyInChat(node) {
  const bare = (node.proof ?? []).filter(p => p.type === 'message' && BARE.test(p.ref)).map(p => p.ref)
  const fields = ['what', 'detail', 'why'].filter(k => typeof node[k] === 'string' && POINTS.test(node[k]))
  return [...bare, ...fields]
}


const say = words({
  en: {
    safe: 'ariadne check --clear: nothing lives only here: you can /clear',
    uncommitted: files => `Not committed: ${files}`,
    chat: list => `Only in the chat: ${list}`,
    outside: list => `Outside the repo: ${list} (kept on this disk, not in git)`,
    todo: 'Before /clear: commit, write what was said into the steps (ariadne fill <id> --message "chat <date>: …"), or move the files into the repo.',
    closed: (id, next) => `Position: ${id} is closed${next ? `: ariadne start ${next}` : ''}`,
    elsewhere: (id, here) => `Last work recorded on ${id}, outside the position (${here}): ariadne start ${id}`,
  },
  it: {
    safe: 'ariadne check --clear: niente vive solo qui: puoi fare /clear',
    uncommitted: files => `Non committato: ${files}`,
    chat: list => `Solo in chat: ${list}`,
    outside: list => `Fuori dal repo: ${list} (restano su questo disco, non in git)`,
    todo: 'Prima di /clear: committa, scrivi nei passi cosa è stato detto (ariadne fill <id> --message "chat <data>: …"), o porta i file nel repo.',
    closed: (id, next) => `Posizione: ${id} è chiuso${next ? `: ariadne start ${next}` : ''}`,
    elsewhere: (id, here) => `Ultimo lavoro registrato su ${id}, fuori dalla posizione (${here}): ariadne start ${id}`,
  },
})

/**
 * What a /clear could lose: files not committed (`status` is `git status --porcelain`), and, among
 * the nodes of the current milestone and the open ones, those whose content is only in the chat or
 * whose files are outside the repo. And a position the next session would start from by mistake:
 * `thread.closed` (see position() in graph.mjs), or the last entry of the diary `log` a fill on an open
 * step outside the milestone of the position.
 */
export function beforeClear({ nodes, thread, status = '', log = [] }) {
  const g = makeGraph(nodes)
  const milestoneOf = id => [id, ...g.containers(id)].find(c => g.get(c)?.kind === 'milestone')
  const last = log.at(-1)
  const worked = last?.op === 'fill' && g.get(last.id) && g.get(last.id).kind !== 'milestone' && ['todo', 'active'].includes(g.get(last.id).status) ? last.id : null
  const position = thread.closed ? { closed: thread.closed, next: worked ?? g.first() }
    : thread.current && worked && milestoneOf(worked) !== milestoneOf(thread.current) ? { elsewhere: worked, here: thread.current } : {}
  const here = thread.current && milestoneOf(thread.current)
  const watched = nodes.filter(n => n.kind !== 'milestone' && ((here && milestoneOf(n.id) === here) || n.status === 'todo' || n.status === 'active'))
  const uncommitted = status.split('\n').filter(l => l.trim()).map(l => l.slice(3).split(' -> ').at(-1))
  // A bare chat proof loses something only for a closed node with no file or commit: its result.
  const kept = n => n.status === 'done' && !(n.proof ?? []).some(p => p.type === 'file' || p.type === 'commit')
  const chat = watched.map(n => ({ id: n.id, where: onlyInChat(n).filter(w => kept(n) || !BARE.test(w)) })).filter(c => c.where.length)
  const outside = watched.flatMap(n => (n.proof ?? []).filter(p => p.type === 'file' && /^(~\/|\/)/.test(p.ref)).map(p => ({ id: n.id, ref: p.ref })))
  return { uncommitted, chat, outside, position }
}

/** The warning for the result of `beforeClear`, or the all-clear line when nothing would be lost and the position holds. */
export function clearReport({ uncommitted, chat, outside, position = {} }) {
  const lost = uncommitted.length || chat.length || outside.length
  if (!lost && !position.closed && !position.elsewhere) return say('safe')
  return [
    position.closed && say('closed', position.closed, position.next),
    position.elsewhere && say('elsewhere', position.elsewhere, position.here),
    uncommitted.length && say('uncommitted', uncommitted.join(', ')),
    chat.length && say('chat', chat.map(c => `${c.id} (${c.where.join(', ')})`).join(', ')),
    outside.length && say('outside', outside.map(o => `${o.id} ${o.ref}`).join(', ')),
    lost && say('todo'),
  ].filter(Boolean).join('\n')
}
