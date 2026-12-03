// The keeper's evaluation: it replays a real session turn by turn as the end-of-turn hook would, lets the
// keeper record on an in-memory copy of each project's thread as it was when the session began, and asks a
// judge which expected events (a hand-checked list) the operations cover and which operations nothing
// supports. "Before" is what the diary really recorded in the session's window. Sessions are private: input
// and output stay in eval/out, out of git.
//
//   node eval/keeper.mjs run --transcript <jsonl> --repo <dir>=<rev>… --out eval/out/keeper/after
//   node eval/keeper.mjs before --repo <dir>=<rev>… --from <iso> --to <iso> --out eval/out/keeper/before
//   node eval/keeper.mjs grade --gold eval/out/keeper/gold.json --out eval/out/keeper/after

import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { apply } from '../src/apply.mjs'
import { card } from '../src/card.mjs'
import { render, touched, turnsAfter } from '../src/facts.mjs'
import { parse, position } from '../src/graph.mjs'
import { claudeArgs, keeperInput, readResult, worthRunning } from '../src/keep.mjs'
import { checkOps, parseReply, rules } from '../src/keeper.mjs'

/** The [first, last] turn indices of each keeper run, as the hook would run it; what is left runs at the end. */
export function batches(turns) {
  const out = []
  let start = 0
  for (let i = 0; i < turns.length; i++) {
    if (worthRunning(turns.slice(start, i + 1))) {
      out.push([start, i])
      start = i + 1
    }
  }
  if (start < turns.length) out.push([start, turns.length - 1])
  return out
}

/** The diary entries in [from, to] as operations, without the person's confirmations. */
export function beforeOps(log, { from, to }) {
  return log.filter(e => e.at >= from && e.at <= to && !['confirm', 'reject', 'move', 'undo'].includes(e.op))
    .map(e => ({ op: e.op, id: e.id, text: e.text }))
}

/** The judge's reply: `{ matches: [{ gold, op }], extra: [{ op, verdict }] }`, or null. */
export function parseJudgement(text) {
  for (let start = text.indexOf('{'); start !== -1; start = text.indexOf('{', start + 1)) {
    try {
      const json = JSON.parse(text.slice(start, text.lastIndexOf('}') + 1))
      if (Array.isArray(json.matches) && Array.isArray(json.extra)) return json
    } catch {}
  }
  return null
}

/** Found, missed and invented, from the gold list, the operations and the judgement. */
export function score(gold, ops, judged) {
  const found = new Set(judged.matches.map(m => m.gold).filter(id => gold.some(g => g.id === id)))
  const invented = judged.extra.filter(x => x.verdict === 'invented')
  const withDoubt = invented.filter(x => ops[x.op]?.doubt)
  return {
    gold: gold.length, found: found.size, missed: gold.filter(g => !found.has(g.id)).map(g => g.id),
    ops: ops.length, invented: invented.length - withDoubt.length, inventedWithDoubt: withDoubt.length,
    supportedExtra: judged.extra.filter(x => x.verdict === 'supported').length, recall: found.size / gold.length,
  }
}

const JUDGE = `You grade a bookkeeping agent. It read a work session and recorded operations on a project's
progress thread. You get the expected events (gold) for this project, the operations it recorded, and the
person's prompts of the session.

1. For each gold event, find the operation that records it: same fact, even in other words or on a node with
   another id. One operation may cover several gold events. A gold event with no such operation is missed.
2. Each operation that covers no gold event: "supported" if the session's prompts or the gold make it true
   (a real fact the list left out), "invented" if nothing in them supports it (wrong fact, wrong node state,
   a plan nobody approved, a step closed that was not finished).

Reply with JSON only: {"matches":[{"gold":"<gold id>","op":<operation index>}],"extra":[{"op":<index>,"verdict":"supported"|"invented","why":"<short>"}]}`

const FLAGS = {
  transcript: { type: 'string' }, repo: { type: 'string', multiple: true }, out: { type: 'string' },
  gold: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' },
  model: { type: 'string', default: 'haiku' }, judge: { type: 'string', default: 'sonnet' },
  bin: { type: 'string', default: process.env.ARIADNE_CLAUDE || 'claude' },
}

const readJsonl = file => readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap(l => { try { return [JSON.parse(l)] } catch { return [] } })
const git = (dir, ...args) => spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).stdout ?? ''
const minute = iso => `${iso.slice(0, 16)}Z`

function ask(bin, model, input) {
  const r = spawnSync(bin, claudeArgs({ model }), { input, encoding: 'utf8', timeout: 300_000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ARIADNE_KEEPER: '1' } })
  return r.error ? { error: r.error.message } : readResult(r.stdout ?? '')
}

/** `<dir>=<rev>`: a project and the commit its thread starts from. */
const repos = list => list.map(s => { const [dir, rev] = s.split('='); return { dir: dir.replace(/^~(?=\/)/, homedir()), rev } })

function run(v) {
  const entries = readJsonl(v.transcript)
  const { turns } = turnsAfter(entries, null)
  const doc = rules(readFileSync(fileURLToPath(new URL('../agents/keeper.md', import.meta.url)), 'utf8'))
  const projects = repos(v.repo).map(({ dir, rev }) => ({
    dir, text: git(dir, 'show', `${rev}:.ariadne/graph.jsonl`), thread: JSON.parse(git(dir, 'show', `${rev}:.ariadne/thread.json`) || '{}'), seen: 0,
  }))
  const rootOf = d => projects.find(p => d === p.dir || d.startsWith(p.dir + '/'))?.dir ?? null
  mkdirSync(v.out, { recursive: true })
  const ops = []
  const runs = []
  for (const [first, last] of batches(turns)) {
    const end = turns[last + 1]?.at ?? new Date(Date.parse(turns[last].at) + 3_600_000).toISOString()
    for (const root of touched(turns.slice(first, last + 1), { home: homedir(), rootOf })) {
      const p = projects.find(x => x.dir === root)
      const seen = turns.slice(p.seen, last + 1)
      const log = git(root, 'log', `--since=${seen[0].at}`, `--until=${end}`, '--format=%h %ad %s%n%(trailers:key=Thread)', '--date=short').trim()
      const nodes = parse(p.text)
      const facts = render({ turns: seen, git: log, thread: card(nodes, { ...p.thread, ...position(nodes, p.thread.current) }, { get: () => [] }) })
      const input = keeperInput({ rules: doc, root, facts })
      const result = ask(v.bin, v.model, input)
      const record = { turns: [p.seen, last], root: basename(root), ms: result.ms, cost: result.cost }
      // The exact input and reply of every run, to read why an event was missed.
      const stem = join(v.out, `run-${runs.length}-${basename(root)}`)
      writeFileSync(`${stem}.in.md`, input)
      writeFileSync(`${stem}.out.txt`, result.text ?? result.error ?? '')
      if (result.error) { runs.push({ ...record, error: result.error }); continue }
      const { ops: good, errors } = checkOps(parseReply(result.text))
      for (const op of good) {
        const r = apply({ text: p.text, thread: p.thread, ops: [op], at: minute(turns[last].at), by: 'agent' })
        if (r.ok) { p.text = r.text; p.thread = r.thread; ops.push({ repo: basename(root), turn: last, ...op }) }
        else errors.push(`${op.op}: ${r.errors[0]}`)
      }
      runs.push({ ...record, applied: good.length - errors.length, dropped: errors })
      p.seen = last + 1
      console.error(`turns ${record.turns.join('–')} ${record.root}: ${good.length} ops, $${result.cost?.toFixed(4)}, ${result.ms} ms`)
    }
  }
  writeFileSync(join(v.out, 'ops.json'), JSON.stringify(ops, null, 1))
  writeFileSync(join(v.out, 'runs.json'), JSON.stringify(runs, null, 1))
  for (const p of projects) writeFileSync(join(v.out, `${basename(p.dir)}.graph.jsonl`), p.text)
}

function before(v) {
  const ops = repos(v.repo).flatMap(({ dir }) => beforeOps(readJsonl(join(dir, '.ariadne', 'log.jsonl')), { from: v.from, to: v.to }).map(op => ({ repo: basename(dir), ...op })))
  mkdirSync(v.out, { recursive: true })
  writeFileSync(join(v.out, 'ops.json'), JSON.stringify(ops, null, 1))
}

function grade(v) {
  const gold = JSON.parse(readFileSync(v.gold, 'utf8'))
  const ops = JSON.parse(readFileSync(join(v.out, 'ops.json'), 'utf8'))
  const prompts = existsSync(join(dirname(v.gold), 'session-turns.md'))
    ? readFileSync(join(dirname(v.gold), 'session-turns.md'), 'utf8').split('\n').filter(l => !l.startsWith('- ') && !l.startsWith('  →')).join('\n').slice(0, 60000) : ''
  const report = {}
  for (const repo of [...new Set(gold.map(g => g.repo))]) {
    const mine = gold.filter(g => g.repo === repo)
    const theirs = ops.filter(o => o.repo === repo)
    const input = `${JUDGE}\n\n## Gold (${repo})\n\n${JSON.stringify(mine, null, 1)}\n\n## Operations\n\n${theirs.map((o, i) => `${i}: ${JSON.stringify(o)}`).join('\n')}\n\n## The person's prompts\n\n${prompts}`
    const result = ask(v.bin, v.judge, input)
    const judged = result.error ? null : parseJudgement(result.text)
    report[repo] = judged ? { ...score(mine, theirs, judged), judged, cost: result.cost } : { error: result.error ?? 'no judgement' }
  }
  writeFileSync(join(v.out, 'grade.json'), JSON.stringify(report, null, 1))
  for (const [repo, r] of Object.entries(report)) console.log(repo, r.error ?? `found ${r.found}/${r.gold}, invented ${r.invented} (+${r.inventedWithDoubt} with doubt), extra supported ${r.supportedExtra}, ops ${r.ops}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { positionals: [command], values } = parseArgs({ options: FLAGS, allowPositionals: true })
  if (command === 'run') run(values)
  else if (command === 'before') before(values)
  else if (command === 'grade') grade(values)
  else console.error('usage: node eval/keeper.mjs run|before|grade …')
}
