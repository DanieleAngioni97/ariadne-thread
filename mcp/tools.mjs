// The tools the MCP server offers: the thread seen as work (steps, decisions, plans), not as a graph file.
// Every write is an operation sent through `ariadne apply`, the same path as the command line, so the
// rules, the log and the answer texts are the CLI's; `where`, `show` and `check` only read.

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { isWork, makeGraph, parse, position } from '../src/graph.mjs'
import { systemLang, words } from '../src/i18n.mjs'

const CLI = fileURLToPath(new URL('../bin/ariadne.mjs', import.meta.url))

const say = words({
  en: {
    notSetUp: dir => `the thread is not set up in ${dir}: run "ariadne init" there first`,
    need: (tool, key, hint) => `${tool}: ${key} is required${hint ? ` (${hint})` : ''}`,
    unknownTool: name => `unknown tool: ${name}`,
    unchanged: 'nothing changed',
    position: 'Position', in: 'in', none: 'none', noStep: 'no step started', closed: id => `${id} is closed`,
    lost: id => `${id} (not found in the graph)`,
    open: 'Open', nothingOpen: 'Open: nothing', waiting: 'waiting',
    kind: { milestone: 'milestone', step: 'step', list: 'list', point: 'point', detour: 'detour', decision: 'decision', risk: 'risk' },
  },
  it: {
    notSetUp: dir => `il filo non è attivo in ${dir}: lancia prima "ariadne init" lì`,
    need: (tool, key, hint) => `${tool}: ${key} è obbligatorio${hint ? ` (${hint})` : ''}`,
    unknownTool: name => `strumento sconosciuto: ${name}`,
    unchanged: 'nessuna modifica',
    position: 'Posizione', in: 'in', none: 'nessuna', noStep: 'nessun passo avviato', closed: id => `${id} è chiuso`,
    lost: id => `${id} (nodo non trovato nel grafo)`,
    open: 'Aperti', nothingOpen: 'Aperti: niente', waiting: 'in attesa',
    kind: { milestone: 'milestone', step: 'passo', list: 'lista', point: 'punto', detour: 'deviazione', decision: 'decisione', risk: 'rischio' },
  },
})

/** A missing or malformed argument: reported to the model as a tool error, never thrown past `callTool`. */
class Usage extends Error {}
const need = (tool, args, key, hint) => {
  const value = args[key]
  if (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) throw new Usage(say('need', tool, key, hint))
  return value
}

const today = () => (process.env.ARIADNE_NOW || new Date().toISOString()).slice(0, 10)
/** What the user said, as the message proof the graph keeps. */
const chat = text => ({ type: 'message', ref: `chat ${today()}: ${text}` })

const ID = { type: 'string', description: 'Node id, e.g. m3.2.' }
const KINDS = ['step', 'decision', 'risk', 'detour', 'list', 'point', 'milestone']

// Each tool: its description for the model and either `ops(args)`, the operations it sends to apply,
// or `read(args)`, the read-only CLI command whose output it returns; `where` reads the graph itself.
const DEFINITIONS = [
  {
    name: 'where',
    description: 'Where the work stands: the current position and every open milestone, decision, risk, detour, waiting step and the todo steps of the current milestone. Call it before adding a node, so nothing open gets duplicated.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'plan',
    description: 'Record a plan the user approved: the steps to do under a milestone or step, in order. `approved` is the user\'s approval, e.g. chat 2026-12-10: "go ahead with the three steps".',
    inputSchema: {
      type: 'object',
      properties: {
        under: { type: 'string', description: 'Milestone or step the steps go under.' },
        steps: {
          type: 'array',
          description: 'The steps, in order.',
          items: { type: 'object', properties: { title: { type: 'string', description: 'A few words.' }, what: { type: 'string', description: 'The detail: what the step does.' } }, required: ['title'] },
        },
        approved: { type: 'string', description: 'Where the user approved the plan: chat <date>: "<their words>".' },
      },
      required: ['under', 'steps', 'approved'],
    },
    ops: args => [{
      op: 'plan',
      parent: need('plan', args, 'under', 'the milestone or step the plan goes under'),
      titles: need('plan', args, 'steps', 'at least one step').map(s => (s.what ? { title: s.title, what: s.what } : s.title)),
      ref: need('plan', args, 'approved', 'the user\'s approval, e.g. chat <date>: "<their words>"'),
    }],
  },
  {
    name: 'start',
    description: 'Start working on a step: it becomes the current position.',
    inputSchema: { type: 'object', properties: { id: ID }, required: ['id'] },
    ops: args => [{ op: 'start', id: need('start', args, 'id') }],
  },
  {
    name: 'done',
    description: 'Close a step, decision or detour with its outcome and a proof: `file` where the result lives, or `said` what the user said (a decision needs `said`). The next step starts by itself.',
    inputSchema: {
      type: 'object',
      properties: {
        id: ID,
        outcome: { type: 'string', description: 'One sentence: what came out of it.' },
        file: { type: 'string', description: 'Path of the file holding the result, optionally path#section.' },
        said: { type: 'string', description: 'What the user said that settles it (the proof of a decision).' },
      },
      required: ['id', 'outcome'],
    },
    ops: args => [{
      op: 'close',
      id: need('done', args, 'id'),
      what: need('done', args, 'outcome', 'what came out of it'),
      proof: [...(args.file ? [{ type: 'file', ref: args.file }] : []), ...(args.said ? [chat(args.said)] : [])],
    }],
  },
  {
    name: 'add',
    description: 'Add a node the plan does not have yet: a step, a decision waiting for the user, a risk, a detour (side work that returns to the current step), a list of clues, a point or a milestone. Check `where` first.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: KINDS },
        title: { type: 'string', description: 'A few words.' },
        what: { type: 'string', description: 'The detail.' },
        under: { type: 'string', description: 'Parent id; by default the current position (a milestone has none).' },
        start: { type: 'boolean', description: 'Start it right away.' },
      },
      required: ['kind', 'title', 'what'],
    },
    ops: args => {
      const node = { kind: need('add', args, 'kind'), title: need('add', args, 'title'), what: need('add', args, 'what', 'the detail, one sentence') }
      if (args.under) node.parent = args.under
      if (args.start) node.start = true
      return [{ op: 'add', node }]
    },
  },
  {
    name: 'change',
    description: 'Change a node: pause a started step, wait (on something or someone, say what in `text`), defer to a milestone (`to`), replace with another node (`to`), note a direction the user gave (`text`), or attach a file as proof (`text` is the path).',
    inputSchema: {
      type: 'object',
      properties: {
        id: ID,
        action: { type: 'string', enum: ['pause', 'wait', 'defer', 'replace', 'note', 'file'] },
        to: { type: 'string', description: 'defer: the milestone id; replace: the successor node id.' },
        text: { type: 'string', description: 'wait: what it waits on; note: what the user said; file: the path.' },
      },
      required: ['id', 'action'],
    },
    ops: args => {
      const id = need('change', args, 'id')
      const action = need('change', args, 'action')
      const first = key => need(`change ${action}`, args, key, { text: action === 'wait' ? 'what it waits on, and who' : action === 'file' ? 'the path' : 'what the user said', to: action === 'defer' ? 'the milestone to defer to' : 'the node that replaces it' }[key])
      switch (action) {
        case 'pause': return [{ op: 'pause', id }]
        case 'wait': return [{ op: 'wait', id, on: first('text') }]
        case 'defer': return [{ op: 'defer', id, to: first('to') }]
        case 'replace': return [{ op: 'replace', id, by: first('to') }]
        case 'note': return [{ op: 'fill', id, proof: [chat(first('text'))] }]
        case 'file': return [{ op: 'fill', id, proof: [{ type: 'file', ref: first('text') }] }]
        default: throw new Usage(`change: action must be one of pause, wait, defer, replace, note, file`)
      }
    },
  },
  {
    name: 'correct',
    description: 'Record a correction the user made themselves, as theirs: move a node under another (`to`), undo the last move, confirm a node or all of them, or reject a node (`to` is the node that replaces it). Never use it on your own initiative.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['move', 'undo', 'confirm', 'reject'] },
        id: { type: 'string', description: 'The node (not for undo, nor for confirm with `all`).' },
        to: { type: 'string', description: 'move: the new parent; reject: the node that replaces it.' },
        all: { type: 'boolean', description: 'confirm: every node waiting for confirmation.' },
      },
      required: ['action'],
    },
    by: 'user',
    ops: args => {
      const action = need('correct', args, 'action')
      const tool = `correct ${action}`
      switch (action) {
        case 'move': return [{ op: 'move', id: need(tool, args, 'id'), parent: need(tool, args, 'to', 'the new parent') }]
        case 'undo': return [{ op: 'undo' }]
        case 'confirm': return [args.all ? { op: 'confirm', all: true } : { op: 'confirm', id: need(tool, args, 'id', 'or all') }]
        case 'reject': return [{ op: 'reject', id: need(tool, args, 'id'), by: args.to || undefined }]
        default: throw new Usage('correct: action must be one of move, undo, confirm, reject')
      }
    },
  },
  {
    name: 'answer',
    description: 'Answer the open comments the user left on a node (in the viewer): every unanswered comment on it gets `text` as its answer.',
    inputSchema: { type: 'object', properties: { id: ID, text: { type: 'string', description: 'The answer.' } }, required: ['id', 'text'] },
    ops: args => [{ op: 'answer', id: need('answer', args, 'id'), text: need('answer', args, 'text', 'the answer') }],
  },
  {
    name: 'show',
    description: 'Show a node in full: its detail, proofs, comments and history; with `why`, the chain of nodes that led to it.',
    inputSchema: { type: 'object', properties: { id: ID, why: { type: 'boolean', description: 'The chain that led to the node instead.' } }, required: ['id'] },
    read: args => [args.why ? 'why' : 'show', need('show', args, 'id')],
  },
  {
    name: 'check',
    description: 'Before /clear: what the thread would lose, such as results held only by the chat and work not yet recorded.',
    inputSchema: { type: 'object', properties: {} },
    read: () => ['check', '--clear'],
  },
]

/** The tools as `tools/list` returns them. */
export const TOOLS = DEFINITIONS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))

/** The folder with .ariadne/, from `start` up to the root of its git repository; null if none. */
function projectRoot(start) {
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.ariadne'))) return dir
    if (existsSync(join(dir, '.git')) || dirname(dir) === dir) return null
  }
}

/** Runs `fn` speaking the project's language: ARIADNE_LANG, else `lang` in config.json, else the system's. */
function inLanguage(root, fn) {
  if (process.env.ARIADNE_LANG) return fn()
  let configured
  try { configured = JSON.parse(readFileSync(join(root, '.ariadne', 'config.json'), 'utf8')).lang } catch {}
  process.env.ARIADNE_LANG = configured || systemLang(process.env)
  try { return fn() } finally { delete process.env.ARIADNE_LANG }
}

/** The line of a CLI message for the chat: without its `ariadne:` prefix and its warning sign. */
const plain = line => line.replace(/^ariadne:\s*/, '').replace(/⚠\s*/g, '').trim()
const lines = text => (text ?? '').split('\n').map(plain).filter(Boolean)

/** Sends `ops` through `ariadne apply` in `root`: the log lines on one line, the warnings on a second. */
function send(root, ops, by) {
  const scratch = mkdtempSync(join(tmpdir(), 'ariadne-mcp-'))
  try {
    const file = join(scratch, 'ops.json')
    writeFileSync(file, JSON.stringify(ops))
    const r = spawnSync(process.execPath, [CLI, 'apply', file, ...(by === 'user' ? ['--by', 'user'] : [])], { cwd: root, encoding: 'utf8', env: { ...process.env, ARIADNE_VIA: 'mcp' } })
    if (r.error) return { text: r.error.message, isError: true }
    if (r.status !== 0) return { text: lines(r.stderr).join('; ') || `ariadne exited with ${r.status}`, isError: true }
    // The log lines come as `↺ <text>` on stdout; whatever else the CLI says on stderr is a warning.
    const done = r.stdout.split('\n').filter(l => l.startsWith('↺ ')).map(l => l.slice(2).trim())
    const warnings = lines(r.stderr)
    const answer = done.length ? done.join('; ') : inLanguage(root, () => say('unchanged'))
    return { text: warnings.length ? `${answer}\n${warnings.join('; ')}` : answer }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/** Runs the read-only CLI command `argv` in `root` and returns its output. */
function run(root, argv) {
  const r = spawnSync(process.execPath, [CLI, ...argv], { cwd: root, encoding: 'utf8' })
  if (r.error) return { text: r.error.message, isError: true }
  if (r.status !== 0) return { text: lines(r.stderr).join('; ') || `ariadne exited with ${r.status}`, isError: true }
  return { text: r.stdout.trim() || inLanguage(root, () => say('unchanged')) }
}

/** The current node as this session holds it (`thread.json`, then `sessions.json`), as `position()` gives it. */
function threadAt(root, nodes) {
  const read = name => { try { return JSON.parse(readFileSync(join(root, '.ariadne', name), 'utf8')) } catch { return undefined } }
  const base = read('thread.json')
  let current = base ? base.current : nodes.find(n => n.status === 'active' && n.kind !== 'milestone')?.id
  const session = process.env.CLAUDE_CODE_SESSION_ID
  const own = session && read('sessions.json')?.sessions?.[session]?.current
  if (own && nodes.some(n => n.id === own)) current = own
  return position(nodes, current)
}

/** The position, then one `id · kind · title` line per open node an agent could otherwise add twice. */
function where(root) {
  const graph = join(root, '.ariadne', 'graph.jsonl')
  const nodes = parse(existsSync(graph) ? readFileSync(graph, 'utf8') : '')
  const g = makeGraph(nodes)
  const thread = threadAt(root, nodes)
  const here = g.get(thread.current)
  const milestoneOf = id => (g.get(id)?.kind === 'milestone' ? id : g.containers(id).find(c => g.get(c).kind === 'milestone'))
  const anchor = thread.current ?? thread.closed ?? g.first()
  const inMilestone = anchor && g.get(anchor) ? milestoneOf(anchor) : undefined

  const kinds = say('kind')
  const label = n => (n.status === 'waiting' ? say('waiting') : kinds[n.kind] ?? n.kind)
  const line = n => `${n.id} · ${label(n)} · ${n.title}${n.status === 'waiting' && n.waiting_on ? `: ${n.waiting_on}` : ''}`
  const at = say('position')
  const head = here
    ? `${at}: ${line(here)}${inMilestone && inMilestone !== here.id ? ` (${say('in')} ${inMilestone} · ${g.get(inMilestone).title})` : ''}`
    : thread.current ? `${at}: ${say('lost', thread.current)}`
    : thread.closed ? `${at}: ${say('none')}, ${say('closed', thread.closed)}`
    : `${at}: ${say('none')} (${say('noStep')})`

  const todo = n => n.status === 'todo' || n.status === 'active'
  const open = [
    ...nodes.filter(n => n.kind === 'milestone' && todo({ status: g.state(n.id) })),
    ...nodes.filter(n => n.kind === 'decision' && n.status === 'todo'),
    ...nodes.filter(n => n.kind === 'risk' && n.status === 'todo'),
    ...nodes.filter(n => n.kind === 'detour' && todo(n)),
    ...nodes.filter(n => n.status === 'waiting'),
    ...nodes.filter(n => n.kind !== 'milestone' && n.kind !== 'detour' && isWork(n) && todo(n) && inMilestone && milestoneOf(n.id) === inMilestone),
  ]
  const seen = new Set(here ? [here.id] : [])
  const items = open.filter(n => !seen.has(n.id) && seen.add(n.id))
  return [head, items.length ? `${say('open')}:` : say('nothingOpen'), ...items.map(line)].join('\n')
}

/** Runs tool `name` with `args` on the project in `dir` (default: Claude Code's project folder, else the cwd); returns `{ text, isError }`. */
export function callTool(name, args = {}, { dir = process.env.CLAUDE_PROJECT_DIR || process.cwd() } = {}) {
  const tool = DEFINITIONS.find(t => t.name === name)
  const root = projectRoot(dir)
  return inLanguage(root ?? dir, () => {
    if (!tool) return { text: say('unknownTool', name), isError: true }
    if (!root) return { text: say('notSetUp', dir), isError: true }
    try {
      if (tool.ops) return send(root, tool.ops(args), tool.by)
      return tool.read ? run(root, tool.read(args)) : { text: where(root) }
    } catch (error) {
      if (error instanceof Usage) return { text: error.message, isError: true }
      throw error
    }
  })
}
