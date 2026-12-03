// The raw facts of the turns the keeper has not read yet: what the person asked, what the assistant said
// and did, which repositories it touched. Read from the session transcript, without any model. Pure.

import { dirname, isAbsolute, resolve } from 'node:path'

const WRITES = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])
// Outputs worth keeping: they carry a sha, a branch, a version or a merge result.
const TELLING = /\bgit\b[^|;&]*\b(commit|merge|push|tag|rebase|pull)\b|\bgh\s+(pr|release)\b/
const OUT = 400
const SAID = 8000
const PROMPT = 3000

const blocks = e => (Array.isArray(e.message?.content) ? e.message.content : [])
const textOf = content => typeof content === 'string' ? content : Array.isArray(content) ? content.filter(b => b.type === 'text').map(b => b.text).join('\n') : ''
const typed = e => e.type === 'user' && !e.isMeta && !e.isCompactSummary &&
  (typeof e.message?.content === 'string' || !blocks(e).some(b => b.type === 'tool_result'))
const trim = (text, k) => (text.length > k ? text.slice(0, k) + '…' : text)

/** The turns after the entry `cursor` (all of them when it is null or gone) and the new cursor, the last entry read. */
export function turnsAfter(entries, cursor) {
  const at = cursor ? entries.findIndex(e => e.uuid === cursor) : -1
  const fresh = entries.slice(at + 1)
  const turns = []
  const uses = new Map()
  for (const e of fresh) {
    if (typed(e)) {
      turns.push({ prompt: trim(textOf(e.message.content).trim(), PROMPT), at: e.timestamp, cwd: e.cwd, said: [], commands: [], written: [], asked: [] })
      continue
    }
    const turn = turns.at(-1)
    if (!turn) continue
    for (const b of blocks(e)) {
      if (e.type === 'assistant' && b.type === 'text' && b.text.trim()) turn.said.push(trim(b.text.trim(), SAID))
      if (b.type === 'tool_use') uses.set(b.id, { turn, use: b, cwd: e.cwd ?? turn.cwd })
      if (b.type === 'tool_use' && b.name === 'Bash') turn.commands.push({ command: b.input?.command ?? '', cwd: e.cwd ?? turn.cwd, id: b.id })
      if (b.type === 'tool_use' && WRITES.has(b.name)) {
        const path = b.input?.file_path ?? b.input?.notebook_path
        if (path && !turn.written.includes(path)) turn.written.push(path)
      }
      if (b.type === 'tool_use' && b.name === 'AskUserQuestion') turn.asked.push({ id: b.id, question: (b.input?.questions ?? []).map(q => q.question).join(' / '), answer: null })
      if (b.type === 'tool_result' && uses.has(b.tool_use_id)) {
        const { turn: owner, use } = uses.get(b.tool_use_id)
        const out = textOf(b.content)
        const command = owner.commands.find(c => c.id === use.id)
        if (command && TELLING.test(command.command)) command.out = trim(out.trim(), OUT - 1)
        const asked = owner.asked.find(q => q.id === use.id)
        if (asked) asked.answer = trim(out.trim(), 600)
      }
    }
  }
  for (const t of turns) {
    for (const c of t.commands) delete c.id
    for (const q of t.asked) delete q.id
  }
  return { turns, cursor: fresh.at(-1)?.uuid ?? cursor }
}

/** The folders a command works in: its own folder, the targets of `cd` and of `git -C`. */
export function folders(command, cwd, home) {
  const path = p => {
    const clean = p.replace(/^["']|["']$/g, '').replace(/^~(?=\/|$)/, home)
    return isAbsolute(clean) ? clean : resolve(cwd ?? '/', clean)
  }
  const out = cwd ? [cwd] : []
  for (const m of command.matchAll(/(?:^|[;&|]\s*|\(\s*)cd\s+("[^"]+"|'[^']+'|[^\s;&|)]+)/g)) out.push(path(m[1]))
  for (const m of command.matchAll(/\bgit\s+-C\s+("[^"]+"|'[^']+'|\S+)/g)) out.push(path(m[1]))
  return out
}

/** The project roots the `turns` touched: `rootOf(dir)` gives the folder with .ariadne/ that holds `dir`, or null. */
export function touched(turns, { home, rootOf }) {
  const dirs = turns.flatMap(t => [
    ...(t.cwd ? [t.cwd] : []),
    ...t.written.map(p => dirname(p)),
    ...t.commands.flatMap(c => folders(c.command, c.cwd, home)),
  ])
  return [...new Set(dirs.map(rootOf).filter(Boolean))]
}

function turnText(t) {
  const lines = [`### ${t.at ?? ''} — the person wrote`, t.prompt]
  if (t.said.length) lines.push('', 'The assistant said:', ...t.said.map(s => `- ${s.replace(/\n+/g, ' ')}`))
  if (t.asked.length) lines.push('', 'Questions asked:', ...t.asked.map(q => `- ${q.question} → ${q.answer ?? '(no answer)'}`))
  if (t.commands.length) lines.push('', 'Commands:', ...t.commands.map(c => `- ${c.command.split('\n')[0]}${c.out ? `\n  → ${c.out.replace(/\n+/g, ' | ')}` : ''}`))
  if (t.written.length) lines.push('', 'Files written:', ...t.written.map(p => `- ${p}`))
  return lines.join('\n')
}

/** The facts as one text for the keeper; past `limit` characters the oldest turns go first. */
export function render({ turns, git, thread, limit = 150000 }) {
  const head = `## The thread now\n\n${thread}\n\n## Git since the last record\n\n${git || '(nothing new)'}\n\n## The turns\n`
  const kept = []
  let size = head.length
  for (const t of [...turns].reverse()) {
    const text = turnText(t)
    if (size + text.length + 2 > limit && kept.length) break
    kept.unshift(text)
    size += text.length + 2
  }
  const dropped = turns.length - kept.length
  return head + (dropped ? `\n(${dropped} earlier turns left out)\n` : '') + '\n' + kept.join('\n\n')
}
