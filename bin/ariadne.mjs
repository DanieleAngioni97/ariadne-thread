#!/usr/bin/env node
// ariadne: the command line over the .ariadne/ thread (graph, thread, log) of the project it runs in, found
// from the current folder up to the git root. Commands: the `usage` text.
// `card`, `summary`, `sync`, `check` and `band` never exit non-zero on a failure: a hook must never block the
// prompt or a tool call.

import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { apply } from '../src/apply.mjs'
import { band } from '../src/band.mjs'
import { card, view } from '../src/card.mjs'
import { behind } from '../src/check.mjs'
import { dedupeOps, findDuplicates } from '../src/dedupe.mjs'
import { folders } from '../src/folders.mjs'
import { findConflicts, report } from '../src/doctor.mjs'
import { isWork, makeGraph, parse, position } from '../src/graph.mjs'
import { reconcile } from '../src/reconcile.mjs'
import { systemLang, words } from '../src/i18n.mjs'
import { show, why } from '../src/inspect.mjs'
import { elsewhere, preview, propose, readLog, readState } from '../src/migrate.mjs'
import { exportLog, exportState, isGenerated } from '../src/export.mjs'
import { beforeClear, clearReport, onlyInChat } from '../src/chat.mjs'
import { appCommand, browserCommand, openViewer } from '../src/open.mjs'
import { leave, listProjects, openSessions, register } from '../src/projects.mjs'
import { keepOut, mergeByUnion, savePort, viewerPort } from '../src/port.mjs'
import { brokenRefs } from '../src/refs.mjs'
import { summarize } from '../src/summary.mjs'
import { PACKAGE, serve, serveAll } from '../src/serve.mjs'
import { opsFromCommits, threadLines, untracked } from '../src/trailers.mjs'
import { validate } from '../src/validate.mjs'
import { availableVersion, updateNote } from '../src/version.mjs'

const GRAPH = '.ariadne/graph.jsonl'
const THREAD = '.ariadne/thread.json'
const LOG = '.ariadne/log.jsonl'
const ARCHIVE = '.ariadne/archive'
const MIGRATION = '.ariadne/archive/migration.json'
const VIEW = '.ariadne/STATE.md'
// Where each Claude session stands, by session id: local to this clone, out of git.
const SESSIONS = '.ariadne/sessions.json'
const HISTORY = 2000
const RECENT_COMMITS = 20
// The language: ARIADNE_LANG, else `lang` in .ariadne/config.json, else the system's, else English (src/i18n.mjs).
if (!process.env.ARIADNE_LANG) {
  let configured
  try { configured = JSON.parse(readFileSync('.ariadne/config.json', 'utf8')).lang } catch {}
  process.env.ARIADNE_LANG = configured || systemLang(process.env)
}

const say = words({
  en: {
    usage: `usage: ariadne <command>
  init · card [--hook] · summary [--hook] · show <id> · why <id> · log [n] · validate [file] · doctor · projects
  migrate [--as n=decision|risk|pointer|drop,…] [--apply] · migrate --undo · export [--always | --off]
  dedupe [--apply [1,3,…]]: proposes (and with --apply, merges) the nodes that repeat the same title
  plan <parent> "<step>"… [--what "<detail>"]… --ref "<approval>"
  start <id> · pause <id> · wait <id> "<on what>" · close <id> "<outcome>" (--commit sha | --file path | --message text)
  add <kind> "<title>" --what "…" [--under id] [--after a,b] [--why …] [--detail …] [--reentry id] [--id x] [--start | --done]
  fill <id> [--what|--why|--detail|--title …] [--commit|--file|--message …]
  defer <id> <milestone> · replace <id> <successor> · relink <old path> <new> · unlink <path>
  move <id> <parent> [--after a,b|""] · undo · confirm <id>|--all · reject <id> [successor]
  comment <id> "<text>" (yours) · answer <id> "<text>" (the agent's reply)
  apply <ops.json> · sync [--hook | --here | --take] · recover <rev>… · view [--port n] [--all] · open [id] [--port n] [--browser] · band [--review i] · check --clear
  --by user: the action comes from you (move, undo, confirm and reject always do)`,
    dedupeGroup: (i, kind, count, title, keep) => `${i}. ${kind} ×${count} «${title}» → keeps ${keep}`,
    dedupeTotal: (groups, nodes, before, after) => `${groups} groups · ${nodes} nodes to replace${before === after ? '' : ` · milestones ${before} → ${after}`}`,
    dedupeNone: 'ariadne dedupe: no duplicates',
    dedupeTop: (total, placed) => `without a milestone: ${total} top-level nodes, ${placed} with a suggestion`,
    dedupeSuggest: (id, title, count, ids) => `  → ${id} «${title}»: ${count} (${ids})`,
    dedupeHow: 'to merge: ariadne dedupe --apply [1,3,…] (no numbers: every group; nothing is deleted, the others are replaced)',
    dedupeApplied: (replaced, moved) => `ariadne dedupe: replaced ${replaced} nodes, moved ${moved} under their survivor`,
    dedupeBadPick: k => `ariadne dedupe: --apply takes group numbers 1-${k}, separated by commas`,
    migrated: 'ariadne migrate: done · every new node waits for your confirmation (ariadne open) · to go back: ariadne migrate --undo',
    exported: always => `ariadne export: STATE.md and LOG.md written from the thread${always ? ', and kept in step with every change (export --off to stop)' : ''}`,
    exportOff: 'ariadne export: STATE.md and LOG.md are no longer updated; delete them when nobody reads them',
    handWritten: name => `ariadne export: ${name} is written by hand: move it into the thread first (ariadne migrate)`,
    undone: 'ariadne migrate: undone · STATE.md and LOG.md are back where they were, the graph is as before',
    noMigration: 'ariadne migrate --undo: no migration to undo',
    staleMigration: 'ariadne migrate --undo: the graph changed after the migration: undo those changes first, then try again',
    noOld: 'ariadne migrate: no STATE.md or LOG.md in the project root, nothing to migrate',
    badAs: value => `ariadne migrate: --as ${value}: write n=decision, risk, pointer or drop, n being the number in the preview`,
    chatOnly: (id, what) => `ariadne: ⚠ ${id} points to the chat (${what}): after /clear it is gone; write what was said (--message "chat <date>: …") or put it in a file`,
    chatOnlyTool: (id, what) => `ariadne: ⚠ ${id} points to the chat (${what}): after /clear it is gone; write what was said (change ${id} note) or put it in a file`,
    noFile: id => `ariadne: ⚠ ${id} closes with no file or commit: where does the result live? ariadne fill ${id} --file <path>[#section]`,
    noFileTool: id => `ariadne: ⚠ ${id} closes with no file or commit: where does the result live? change ${id} file <path>[#section]`,
    ready: 'ariadne: project ready in .ariadne/ · ask the agent to keep the thread: the graph starts with the first plan',
    oldState: files => `ariadne: found ${files.join(' and ')}: two sources of state are one too many. ariadne migrate shows how they move into the thread (Next → steps, open decisions and risks → nodes, commands and paths → CLAUDE.md or docs/); --apply moves the files into .ariadne/archive/, --undo goes back. Then ariadne doctor lists the hooks and skills that still use STATE.md or LOG.md.`,
    autoUpdate: 'ariadne: to get new versions by themselves, turn on auto-update for the ariadne-thread marketplace (/plugin → Marketplaces), or set "autoUpdate": true on it under extraKnownMarketplaces in ~/.claude/settings.json; README, Install.',
    bandOff: 'ariadne: the band above the prompt needs hooks modules, in early access: add "env": { "CLAUDE_CODE_ENABLE_FUNCTION_HOOKS": "1" } to ~/.claude/settings.json and restart Claude Code. Everything else works without it.',
    noGraph: 'ariadne: no graph in .ariadne/ yet · the agent starts it with the first plan',
    invalid: (line, id, rule, message, more) => `⚠ invalid graph: line ${line}${id ? ` ${id}` : ''} [${rule}] ${message}${more}`,
    untracked: k => `⚠ ${k} commits without Thread: since the graph last changed`,
    notRecorded: (id, error) => `⚠ Thread: ${id} not recorded: ${error}`,
    saveGraph: id => `save the graph now, in a commit of its own: git add .ariadne && git commit -m "chore(ariadne): <what changed>" with the trailer Thread: ${id}`,
    unknown: id => `ariadne: node ${id} not found`,
    noSummary: error => `ariadne: summary unavailable (${error})`,
    noCard: error => `ariadne: card unavailable (${error})`,
    noProjects: 'ariadne: no project registered yet (init or a Claude Code session registers it)',
    missing: 'not found',
    noBand: error => `⚠ ariadne: band unavailable (${error})`,
    noSync: error => `ariadne: sync failed (${error})`,
    otherSession: (session, id) => `The position belongs to session ${session}, still open, which stays on ${id}: working on something else? ariadne start <id>`,
    elsewhere: (id, here) => `ariadne: ${id} is outside the position (${here ?? 'none'}): working on it? ariadne start ${id}`,
    elsewhereTool: (id, here) => `ariadne: ${id} is outside the position (${here ?? 'none'}): working on it? start ${id}`,
    noHooks: 'ariadne: ⚠ no ariadne hook reached this session: the plugin may not be loaded (claude plugin list; restart Claude Code). The thread is not kept by itself until it is.',
    adopted: 'ariadne: this copy of .ariadne/ is now the thread; the live copy shared by the branches took it as it is',
    noThreadAt: rev => `ariadne recover: no .ariadne/ at ${rev}`,
    nothingToRecover: 'ariadne recover: nothing this copy did not have already',
    held: k => `the live copy of the thread has ${k} nodes this copy does not: nothing taken back. To keep this copy as it is (a rebuilt graph): ariadne sync --here; to take them back: ariadne sync --take`,
    carried: (nodes, lines, renamed) => `the thread took back ${nodes} nodes and ${lines} log lines that this checkout did not have${renamed.length ? `; same id, different node: ${renamed.map(r => `${r.from} → ${r.to} ${r.title}`).join('; ')}` : ''}`,
    viewing: port => `ariadne: viewer at http://127.0.0.1:${port}/ (Ctrl+C to stop)`,
    taken: port => `port ${port} is taken, try --port`,
    notStarted: why => `ariadne: viewer not started (${why})`,
    opened: url => `ariadne: viewer at ${url}`,
    openByHand: url => `ariadne: viewer at ${url}: no browser could be opened, open it by hand`,
  },
  it: {
    usage: `uso: ariadne <comando>
  init · card [--hook] · summary [--hook] · show <id> · why <id> · log [n] · validate [file] · doctor · projects
  migrate [--as n=decision|risk|pointer|drop,…] [--apply] · migrate --undo · export [--always | --off]
  dedupe [--apply [1,3,…]]: propone (e con --apply unisce) i nodi che ripetono lo stesso titolo
  plan <parent> "<passo>"… [--what "<dettaglio>"]… --ref "<approvazione>"
  start <id> · pause <id> · wait <id> "<su cosa>" · close <id> "<esito>" (--commit sha | --file path | --message testo)
  add <kind> "<titolo>" --what "…" [--under id] [--after a,b] [--why …] [--detail …] [--reentry id] [--id x] [--start | --done]
  fill <id> [--what|--why|--detail|--title …] [--commit|--file|--message …]
  defer <id> <milestone> · replace <id> <successore> · relink <vecchio percorso> <nuovo> · unlink <percorso>
  move <id> <parent> [--after a,b|""] · undo · confirm <id>|--all · reject <id> [successore]
  comment <id> "<testo>" (tuo) · answer <id> "<testo>" (la risposta dell'agente)
  apply <ops.json> · sync [--hook | --here | --take] · recover <rev>… · view [--port n] [--all] · open [id] [--port n] [--browser] · band [--review i] · check --clear
  --by user: l'azione viene da te (move, undo, confirm e reject lo sono sempre)`,
    dedupeGroup: (i, kind, count, title, keep) => `${i}. ${kind} ×${count} «${title}» → tiene ${keep}`,
    dedupeTotal: (groups, nodes, before, after) => `${groups} gruppi · ${nodes} nodi da sostituire${before === after ? '' : ` · milestone ${before} → ${after}`}`,
    dedupeNone: 'ariadne dedupe: nessun duplicato',
    dedupeTop: (total, placed) => `senza milestone: ${total} nodi in cima, ${placed} con un suggerimento`,
    dedupeSuggest: (id, title, count, ids) => `  → ${id} «${title}»: ${count} (${ids})`,
    dedupeHow: 'per unire: ariadne dedupe --apply [1,3,…] (senza numeri: ogni gruppo; non si cancella niente, gli altri vengono sostituiti)',
    dedupeApplied: (replaced, moved) => `ariadne dedupe: sostituiti ${replaced} nodi, spostati ${moved} sotto il superstite`,
    dedupeBadPick: k => `ariadne dedupe: --apply vuole i numeri dei gruppi 1-${k}, separati da virgole`,
    noFile: id => `ariadne: ⚠ ${id} si chiude senza file né commit: dove sta il risultato? ariadne fill ${id} --file <percorso>[#sezione]`,
    noFileTool: id => `ariadne: ⚠ ${id} si chiude senza file né commit: dove sta il risultato? change ${id} file <percorso>[#sezione]`,
    migrated: 'ariadne migrate: fatto · ogni nodo nuovo aspetta la tua conferma (ariadne open) · per tornare indietro: ariadne migrate --undo',
    exported: always => `ariadne export: STATE.md e LOG.md scritti dal filo${always ? ', e aggiornati a ogni modifica (export --off per smettere)' : ''}`,
    exportOff: 'ariadne export: STATE.md e LOG.md non vengono più aggiornati; cancellali quando nessuno li legge',
    handWritten: name => `ariadne export: ${name} è scritto a mano: prima portalo nel filo (ariadne migrate)`,
    undone: 'ariadne migrate: annullata · STATE.md e LOG.md sono tornati dov\'erano, il grafo è com\'era prima',
    noMigration: 'ariadne migrate --undo: nessuna migrazione da annullare',
    staleMigration: 'ariadne migrate --undo: il grafo è cambiato dopo la migrazione: annulla prima quei cambiamenti, poi riprova',
    chatOnly: (id, what) => `ariadne: ⚠ ${id} rimanda alla chat (${what}): dopo /clear non c'è più; scrivi cosa è stato detto (--message "chat <data>: …") o mettilo in un file`,
    chatOnlyTool: (id, what) => `ariadne: ⚠ ${id} rimanda alla chat (${what}): dopo /clear non c'è più; scrivi cosa è stato detto (change ${id} note) o mettilo in un file`,
    noOld: 'ariadne migrate: nessun STATE.md né LOG.md nella root del progetto, niente da migrare',
    badAs: value => `ariadne migrate: --as ${value}: scrivi n=decision, risk, pointer o drop, con n il numero nell'anteprima`,
    ready: "ariadne: progetto pronto in .ariadne/ · chiedi all'agente di tracciare il lavoro: il grafo nasce con il primo piano",
    oldState: files => `ariadne: ${files.length > 1 ? 'trovati' : 'trovato'} ${files.join(' e ')}: due fonti dello stato sono una di troppo. ariadne migrate mostra come portarli nel filo (Next → passi, decisioni aperte e rischi → nodi, comandi e percorsi → CLAUDE.md o docs/); --apply sposta i file in .ariadne/archive/, --undo torna indietro. Poi ariadne doctor elenca hook e skill che usano ancora STATE.md o LOG.md.`,
    autoUpdate: 'ariadne: per ricevere le nuove versioni da sole, attiva l\'aggiornamento automatico del marketplace ariadne-thread (/plugin → Marketplaces), oppure metti "autoUpdate": true sul marketplace in extraKnownMarketplaces di ~/.claude/settings.json; README, Install.',
    bandOff: 'ariadne: la banda sopra il prompt richiede gli hooks modules, in early access: aggiungi "env": { "CLAUDE_CODE_ENABLE_FUNCTION_HOOKS": "1" } a ~/.claude/settings.json e riavvia Claude Code. Tutto il resto funziona anche senza.',
    noGraph: "ariadne: nessun grafo in .ariadne/ · l'agente lo crea con il primo piano",
    invalid: (line, id, rule, message, more) => `⚠ grafo non valido: riga ${line}${id ? ` ${id}` : ''} [${rule}] ${message}${more}`,
    untracked: k => `⚠ ${k} commit senza Thread: dall'ultimo aggiornamento del grafo`,
    notRecorded: (id, error) => `⚠ Thread: ${id} non registrato: ${error}`,
    saveGraph: id => `salva subito il grafo, in un commit a parte: git add .ariadne && git commit -m "chore(ariadne): <cosa è cambiato>" con il trailer Thread: ${id}`,
    unknown: id => `ariadne: nodo ${id} non trovato`,
    noSummary: error => `ariadne: riassunto non disponibile (${error})`,
    noCard: error => `ariadne: scheda non disponibile (${error})`,
    noProjects: "ariadne: nessun progetto registrato (lo registrano init o una sessione di Claude Code)",
    missing: 'non trovato',
    noBand: error => `⚠ ariadne: banda non disponibile (${error})`,
    noSync: error => `ariadne: sync non riuscito (${error})`,
    otherSession: (session, id) => `La posizione è della sessione ancora aperta ${session}, che resta su ${id}: se lavori su altro, ariadne start <id>`,
    elsewhere: (id, here) => `ariadne: ${id} è fuori dalla posizione (${here ?? 'nessuna'}): se ci lavori, ariadne start ${id}`,
    elsewhereTool: (id, here) => `ariadne: ${id} è fuori dalla posizione (${here ?? 'nessuna'}): se ci lavori, start ${id}`,
    noHooks: 'ariadne: ⚠ nessun hook di ariadne ha raggiunto questa sessione: il plugin potrebbe non essere caricato (claude plugin list; riavvia Claude Code). Finché non lo è, il filo non si aggiorna da solo.',
    adopted: 'ariadne: questa copia di .ariadne/ ora è il filo; la copia viva condivisa dai branch l\'ha presa così com\'è',
    noThreadAt: rev => `ariadne recover: nessun .ariadne/ in ${rev}`,
    nothingToRecover: 'ariadne recover: niente che questa copia non avesse già',
    held: k => `la copia viva del filo ha ${k} nodi che questa copia non ha: non ho ripreso niente. Per tenere questa copia com'è (un grafo ricostruito): ariadne sync --here; per riprenderli: ariadne sync --take`,
    carried: (nodes, lines, renamed) => `il filo ha ripreso ${nodes} nodi e ${lines} righe di log che questa copia non aveva${renamed.length ? `; stesso id, nodo diverso: ${renamed.map(r => `${r.from} → ${r.to} ${r.title}`).join('; ')}` : ''}`,
    viewing: port => `ariadne: viewer su http://127.0.0.1:${port}/ (Ctrl+C per chiudere)`,
    taken: port => `porta ${port} occupata, prova --port`,
    notStarted: why => `ariadne: viewer non avviato (${why})`,
    opened: url => `ariadne: viewer su ${url}`,
    openByHand: url => `ariadne: viewer su ${url}: non si è aperto nessun browser, aprilo a mano`,
  },
})

const FLAGS = {
  ref: { type: 'string' }, what: { type: 'string', multiple: true }, why: { type: 'string' }, detail: { type: 'string' },
  title: { type: 'string' }, under: { type: 'string' }, after: { type: 'string' }, reentry: { type: 'string' },
  id: { type: 'string' }, start: { type: 'boolean' }, done: { type: 'boolean' }, all: { type: 'boolean' }, browser: { type: 'boolean' }, hook: { type: 'boolean' }, port: { type: 'string' }, review: { type: 'string' },
  by: { type: 'string' }, commit: { type: 'string', multiple: true }, file: { type: 'string', multiple: true },
  message: { type: 'string', multiple: true }, as: { type: 'string', multiple: true }, apply: { type: 'boolean' }, undo: { type: 'boolean' }, always: { type: 'boolean' }, off: { type: 'boolean' }, clear: { type: 'boolean' }, here: { type: 'boolean' }, take: { type: 'boolean' },
}
const USER_OPS = ['move', 'undo', 'confirm', 'reject', 'comment']

// The shared viewer's port: fixed, so the index of every project is always at one address.
const SHARED_PORT = 8790
// ARIADNE_NOW fixes the clock, so the evaluation generator writes the same bytes on every run.
const now = () => process.env.ARIADNE_NOW || new Date().toISOString().slice(0, 16) + 'Z'

/**
 * The thread, with this session's own current node when it has one: parallel sessions do not share it.
 * A position on a closed node is none: it comes back as `closed`, never as `current` (position() in src/graph.mjs).
 */
function readThread(nodes) {
  const { current, ...base } = existsSync(THREAD) ? JSON.parse(readFileSync(THREAD, 'utf8')) : { current: nodes.find(n => n.status === 'active' && n.kind !== 'milestone')?.id }
  const session = thisSession()
  const own = session && readSessions().sessions?.[session]?.current
  return { ...base, ...position(nodes, own && nodes.some(n => n.id === own) ? own : current) }
}

const readSessions = () => { try { return JSON.parse(readFileSync(SESSIONS, 'utf8')) } catch { return {} } }

/** Remembers where this session stands, and that it was the last to move the shared thread. */
function rememberSession(current, at) {
  const session = thisSession()
  if (!session || !existsSync('.ariadne')) return
  const all = readSessions()
  const sessions = Object.entries({ ...all.sessions, [session]: { current, at } }).sort((a, b) => (b[1].at ?? '').localeCompare(a[1].at ?? '')).slice(0, 20)
  writeFileSync(SESSIONS, JSON.stringify({ last: session, sessions: Object.fromEntries(sessions) }, null, 2) + '\n')
  keepOut(process.cwd(), 'sessions.json')
}

/**
 * Exit 2 for a person; 0 for a hook. A session keeps the hooks it started with, so after an update
 * they may call a command or option this version lacks, and exit 2 from a Stop hook blocks every turn.
 */
function usage() {
  if (process.argv.includes('--hook')) process.exit(0)
  console.error(say('usage'))
  process.exit(2)
}

/** The latest commits, newest first, with their `Thread:` values and changed files; null outside git. */
function commits() {
  const format = '--format=%x1d%h%x1f%p%x1f%cI%x1f%B%x1f'
  const r = spawnSync('git', ['log', `-n${RECENT_COMMITS}`, '--name-only', format], { encoding: 'utf8' })
  if (r.status !== 0) return null
  return r.stdout.split('\x1d').filter(Boolean).map(entry => {
    const [sha, parents = '', at = '', message = '', names = ''] = entry.split('\x1f')
    return {
      sha, at, merge: parents.trim().split(' ').length > 1,
      thread: threadLines(message), files: names.split('\n').filter(Boolean),
    }
  })
}

/** The commits without `Thread:` since the thread began, minus merges and those recorded as proof. */
function pending(recent, nodes) {
  const recorded = new Set(nodes.flatMap(n => (n.proof ?? []).filter(p => p.type === 'commit').map(p => p.ref)))
  let since
  try { since = JSON.parse(readFileSync(LOG, 'utf8').split('\n', 1)[0]).at } catch {}
  return recent ? untracked(recent, { recorded, since }) : 0
}

/** The files each commit touched, looked up by any prefix of its sha; empty outside git. */
function commitFiles() {
  const r = spawnSync('git', ['log', `-n${HISTORY}`, '--name-only', '--format=%x1d%H'], { encoding: 'utf8' })
  const all = r.status === 0 ? r.stdout.split('\x1d').filter(Boolean).map(e => e.trim().split('\n')) : []
  return { get: ref => all.find(([sha]) => sha.startsWith(ref))?.slice(1).filter(Boolean) }
}

/** Rewrites .ariadne/STATE.md, the view for Read and grep (a .gitignore keeps it out of git), and the root STATE.md and LOG.md when `export` is on. */
function writeView(nodes, thread) {
  writeFileSync(VIEW, view(nodes, thread, commitFiles()) + '\n')
  keepOut(process.cwd(), 'STATE.md')
  if (readConfig().export) writeExport(nodes, thread)
}

const CONFIG = '.ariadne/config.json'
function readConfig() {
  try { return JSON.parse(readFileSync(CONFIG, 'utf8')) } catch { return {} }
}

/** STATE.md and LOG.md in the project root, generated from the thread; false over a hand-written one. */
function writeExport(nodes, thread) {
  const mine = ['STATE.md', 'LOG.md'].find(name => existsSync(name) && !isGenerated(readFileSync(name, 'utf8')))
  if (mine) return mine
  const log = existsSync(LOG) ? readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []
  writeFileSync('STATE.md', exportState(nodes, thread, { project: basename(process.cwd()), at: now() }))
  writeFileSync('LOG.md', exportLog(log))
  return null
}

/** `export`: once, or `--always` on every change, or `--off`; never over a hand-written file. */
function exportCommand(values) {
  const remember = on => writeFileSync(CONFIG, JSON.stringify({ ...readConfig(), export: on }, null, 2) + '\n')
  if (values.off) { remember(false); return console.log(say('exportOff')) }
  const text = existsSync(GRAPH) ? readFileSync(GRAPH, 'utf8') : ''
  const nodes = parse(text)
  const mine = writeExport(nodes, readThread(nodes))
  if (mine) { console.error(say('handWritten', mine)); process.exit(1) }
  if (values.always) remember(true)
  console.log(say('exported', values.always))
}

const toldFile = session => join(tmpdir(), 'ariadne-sessions', createHash('sha1').update(`${process.cwd()}\0${session}`).digest('hex'))

/** What a hook already told this session, by session id; kept outside the repository. */
function told(session) {
  mkdirSync(join(tmpdir(), 'ariadne-sessions'), { recursive: true })
  const file = toldFile(session)
  const hash = text => createHash('sha1').update(text).digest('hex')
  return {
    same: text => existsSync(file) && readFileSync(file, 'utf8') === hash(text),
    remember: text => writeFileSync(file, hash(text)),
  }
}

// What the person did by hand (from the band, the viewer or the shell) since this session's last prompt: the
// log lines past the cursor the session keeps. The first prompt only sets the cursor, so old acts never come back.
const BAND_OPS = new Set(['move', 'undo', 'confirm', 'reject'])
function bandActs(session) {
  const cursor = `${toldFile(session)}.log`
  const entries = existsSync(LOG) ? readFileSync(LOG, 'utf8').split('\n').filter(Boolean) : []
  const seen = existsSync(cursor) ? Number(readFileSync(cursor, 'utf8')) : null
  mkdirSync(dirname(cursor), { recursive: true })
  writeFileSync(cursor, String(entries.length))
  if (seen === null || seen >= entries.length) return []
  return entries.slice(seen).flatMap(l => { try { return [JSON.parse(l)] } catch { return [] } })
    .filter(e => e.by === 'user' && BAND_OPS.has(e.op)).map(e => e.text)
}

// A hook's input arrives once on stdin: read it once, for every part of the command that needs it.
let hookCache
const hookInput = () => {
  if (hookCache === undefined) { try { hookCache = JSON.parse(readFileSync(0, 'utf8')) } catch { hookCache = null } }
  return hookCache
}
const sessionOf = () => hookInput()?.session_id ?? null
// The Claude session this command runs in: the hook's input says it, Claude's Bash has it in the environment.
const thisSession = () => (values.hook ? sessionOf() : null) ?? process.env.CLAUDE_CODE_SESSION_ID ?? null

/** `--as 1=risk,3=drop` as `{ 1: 'risk', 3: 'drop' }`; exits 2 on a malformed item. */
function corrections(values) {
  const as = {}
  for (const item of (values ?? []).flatMap(list)) {
    const m = item.match(/^(\d+)=(decision|risk|pointer|drop)$/)
    if (!m) { console.error(say('badAs', item)); process.exit(2) }
    as[m[1]] = m[2]
  }
  return as
}

/** The move of a hand-written STATE.md and LOG.md into the thread: the preview, checked by apply. */
function migrate(values) {
  if (values.undo) return undoMigration()
  // A file ariadne generated (export) is the thread itself, not a state to migrate.
  const read = name => (existsSync(name) && !isGenerated(readFileSync(name, 'utf8')) ? readFileSync(name, 'utf8') : null)
  const [stateText, logText] = [read('STATE.md'), read('LOG.md')]
  if (stateText === null && logText === null) { console.error(say('noOld')); process.exit(1) }
  const text = existsSync(GRAPH) ? readFileSync(GRAPH, 'utf8') : ''
  const nodes = parse(text)
  const at = now()
  const plan = propose({ state: stateText && readState(stateText), log: logText && readLog(logText), nodes, thread: readThread(nodes), at, as: corrections(values.as) })
  const r = apply({ text, thread: readThread(nodes), ops: plan.ops, at })
  if (!r.ok) {
    for (const e of r.errors) console.error(`ariadne: ${e}`)
    process.exit(1)
  }
  if (!values.apply) return console.log(preview(plan))

  // What --undo needs to put everything back: the graph and thread of before, the diary's length.
  const before = { at, graph: text, thread: existsSync(THREAD) ? readFileSync(THREAD, 'utf8') : null, log: existsSync(LOG) ? statSync(LOG).size : 0 }
  mkdirSync(ARCHIVE, { recursive: true })
  for (const { from, to } of plan.archive) move(from, to)
  const done = commit(plan.ops, 'agent', at)
  if (!done.ok) {
    for (const { from, to } of plan.archive) move(to, from)
    for (const e of done.errors) console.error(`ariadne: ${e}`)
    process.exit(1)
  }
  writeFileSync(MIGRATION, JSON.stringify({ ...before, after: done.text, archive: plan.archive }, null, 2) + '\n')
  for (const l of done.log) console.log(`↺ ${l.text}`)
  for (const { from, to } of plan.archive) console.log(`↺ ${from} → ${to}`)
  for (const line of elsewhere(plan)) console.log(line)
  console.log(say('migrated'))
}

/** The groups of nodes that repeat one title, proposed and, with --apply, merged: all of them or the numbered ones. */
function dedupe(values, picks) {
  const text = existsSync(GRAPH) ? readFileSync(GRAPH, 'utf8') : ''
  const nodes = parse(text)
  const log = existsSync(LOG) ? readFileSync(LOG, 'utf8').split('\n').filter(Boolean).flatMap(l => { try { return [JSON.parse(l)] } catch { return [] } }) : []
  const { groups, placed, unplaced } = findDuplicates({ nodes, log })
  const asked = picks === undefined ? null : picks.split(',').map(s => s.trim())
  if (values.apply && groups.length) {
    const numbers = asked ?? groups.map((_, i) => String(i + 1))
    if (numbers.some(s => !/^\d+$/.test(s) || s < 1 || s > groups.length)) { console.error(say('dedupeBadPick', groups.length)); process.exit(2) }
    const chosen = [...new Set(numbers.map(Number))].map(i => groups[i - 1])
    const ops = dedupeOps({ nodes, groups: chosen })
    const done = commit(ops, 'user')
    if (!done.ok) {
      for (const e of done.errors) console.error(`ariadne: ${e}`)
      process.exit(1)
    }
    return console.log(say('dedupeApplied', ops.filter(o => o.op === 'replace').length, ops.filter(o => o.op === 'move').length))
  }

  const short = title => (title.length > 40 ? `${title.slice(0, 39)}…` : title)
  groups.forEach((g, i) => console.log(say('dedupeGroup', i + 1, g.kind, g.replace.length + 1, short(g.title), g.keep)))
  if (!groups.length) console.log(say('dedupeNone'))
  else {
    const milestones = nodes.filter(n => n.kind === 'milestone' && n.status !== 'replaced').length
    const merged = groups.filter(g => g.kind === 'milestone').reduce((sum, g) => sum + g.replace.length, 0)
    console.log(say('dedupeTotal', groups.length, groups.reduce((sum, g) => sum + g.replace.length, 0), milestones, milestones - merged))
  }
  if (placed.length + unplaced) {
    console.log(say('dedupeTop', placed.length + unplaced, placed.length))
    const under = Map.groupBy(placed, p => p.milestone)
    for (const [id, list] of under) {
      const ids = list.slice(0, 5).map(p => p.id).join(', ') + (list.length > 5 ? ', …' : '')
      console.log(say('dedupeSuggest', id, short(nodes.find(n => n.id === id)?.title ?? ''), list.length, ids))
    }
  }
  if (groups.length) console.log(say('dedupeHow'))
}

/** Back to before `migrate --apply`: files in place, graph, thread and diary as they were. */
function undoMigration() {
  if (!existsSync(MIGRATION)) { console.error(say('noMigration')); process.exit(1) }
  const saved = JSON.parse(readFileSync(MIGRATION, 'utf8'))
  const current = existsSync(GRAPH) ? readFileSync(GRAPH, 'utf8') : ''
  if (current !== saved.after) { console.error(say('staleMigration')); process.exit(1) }
  const restore = (file, content) => (content ? writeFileSync(file, content) : rmSync(file, { force: true }))
  restore(GRAPH, saved.graph)
  restore(THREAD, saved.thread)
  if (saved.log > 0) truncateSync(LOG, saved.log)
  else rmSync(LOG, { force: true })
  for (const { from, to } of saved.archive) move(to, from)
  const tracked = spawnSync('git', ['ls-files', '--error-unmatch', MIGRATION], { stdio: 'ignore' }).status === 0
  if (tracked) spawnSync('git', ['rm', '-q', '-f', MIGRATION])
  else rmSync(MIGRATION)
  if (saved.graph) writeView(parse(saved.graph), saved.thread ? JSON.parse(saved.thread) : readThread(parse(saved.graph)))
  else rmSync(VIEW, { force: true })
  console.log(say('undone'))
}

/** git mv for a tracked file, so history follows it; a plain rename otherwise. */
function move(from, to) {
  const tracked = spawnSync('git', ['ls-files', '--error-unmatch', from], { stdio: 'ignore' }).status === 0
  if (tracked) {
    const r = spawnSync('git', ['mv', from, to], { encoding: 'utf8' })
    if (r.status !== 0) throw new Error(r.stderr.trim())
  } else renameSync(from, to)
}

// The live copy: the latest thread of the repository, in the git folder its worktrees share, out of every
// branch. A checkout puts back the branch's copy of .ariadne/; sync brings the rest back from here.
const gitOut = (...args) => {
  const r = spawnSync('git', args, { encoding: 'utf8' })
  return r.status === 0 ? r.stdout : null
}
// The live copy belongs to the repository whose root holds this .ariadne/: a project copied into a folder of
// another repository (a test, a scratch copy) has none, so it can never write over that repository's thread.
const atRoot = () => { const top = gitOut('rev-parse', '--show-toplevel')?.trim(); return Boolean(top) && realpathSync(top) === realpathSync(process.cwd()) }
const liveDir = () => { const d = atRoot() && gitOut('rev-parse', '--git-common-dir'); return d ? join(resolve(d.trim()), 'ariadne') : null }
const headFile = () => { const d = atRoot() && gitOut('rev-parse', '--git-dir'); return d ? join(resolve(d.trim()), 'ariadne-head') : null }
const readOr = file => (existsSync(file) ? readFileSync(file, 'utf8') : '')
const threadOf = text => { try { return JSON.parse(text) } catch { return {} } }

/** The thread files of this checkout, as text (graph, log) and as an object (thread). */
function workingState() {
  return { graph: readOr(GRAPH), log: readOr(LOG), thread: threadOf(readOr(THREAD)) }
}

/** The thread as committed at `rev`; null where .ariadne/ does not exist. */
function stateAt(rev) {
  const graph = gitOut('show', `${rev}:${GRAPH}`)
  if (graph === null) return null
  return { graph, log: gitOut('show', `${rev}:${LOG}`) ?? '', thread: threadOf(gitOut('show', `${rev}:${THREAD}`) ?? '') }
}

/** Writes `state` (as `workingState` returns it) into the live copy shared by the worktrees. */
function saveLive(state) {
  const dir = liveDir()
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'graph.jsonl'), state.graph)
  writeFileSync(join(dir, 'log.jsonl'), state.log)
  writeFileSync(join(dir, 'thread.json'), JSON.stringify(state.thread, null, 2) + '\n')
}

const HOLD_BACK = 20

/**
 * Makes .ariadne/ the union of what this checkout has, the live copy and the two sides of every merge HEAD
 * brought in since the last sync (a merge on GitHub joins the files line by line and can drop a node).
 * `extra`: more versions to join, as `ariadne recover <rev>…` asks. Returns what came back, or null.
 */
function carry(extra = [], { guard = false } = {}) {
  const live = liveDir()
  if (!live || !existsSync(GRAPH)) return null
  mergeByUnion(process.cwd())
  const head = gitOut('rev-parse', '-q', '--verify', 'HEAD')?.trim() ?? ''
  const seen = readOr(headFile()).trim()
  const merges = head && seen && seen !== head ? (gitOut('rev-list', '--merges', '-n', '20', head, `^${seen}`) ?? '').split('\n').filter(Boolean) : []
  const working = workingState()
  // Right after a merge, as long as nothing changed since, its two parents are the truth: the union driver
  // left both versions of a changed line in the file, and the file alone cannot tell which one is newer.
  const committed = merges[0] === head ? stateAt('HEAD') : null
  const fresh = committed && committed.graph === working.graph && committed.log === working.log
  const states = fresh ? [stateAt(`${head}^1`), stateAt(`${head}^2`)] : [working]
  // No live copy yet: it starts from this checkout. Never from every branch: an old one can hold what a
  // history rewrite took out on purpose. Older copies come back only when asked: ariadne recover <rev>.
  if (existsSync(join(live, 'graph.jsonl'))) {
    states.push({ graph: readOr(join(live, 'graph.jsonl')), log: readOr(join(live, 'log.jsonl')), thread: threadOf(readOr(join(live, 'thread.json'))) })
  }
  for (const m of merges) states.push(stateAt(`${m}^1`), stateAt(`${m}^2`))
  // A merge stopped on a conflict: the file holds markers, the two sides are whole in their commits.
  if (gitOut('rev-parse', '-q', '--verify', 'MERGE_HEAD')) states.push(stateAt('HEAD'), stateAt('MERGE_HEAD'))
  states.push(...extra)
  const r = reconcile(states.filter(Boolean))
  const before = working
  r.changed = r.graph !== working.graph || r.log !== working.log || r.thread.current !== working.thread.current
  const had = new Set(parse(before.graph).map(n => `${n.id} ${n.title}`))
  const back = parse(r.graph).filter(n => !had.has(`${n.id} ${n.title}`)).length
  // Far more than this copy holds, as after a graph rebuilt on purpose: the person chooses, nothing comes back by itself.
  if (guard && back > Math.max(HOLD_BACK, had.size)) return { held: back }
  if (r.changed) {
    writeFileSync(GRAPH, r.graph)
    writeFileSync(LOG, r.log)
    writeFileSync(THREAD, JSON.stringify(r.thread, null, 2) + '\n')
    writeView(parse(r.graph), r.thread)
  }
  saveLive(r)
  if (head) writeFileSync(headFile(), head + '\n')
  if (!r.changed) return null
  const count = text => text.split('\n').filter(l => l.trim()).length
  return { nodes: back, lines: Math.max(0, count(r.log) - count(before.log)), renamed: r.renamed }
}

/** Applies `ops` and writes graph, thread and log; returns the log entries or the refusal errors. */
function commit(ops, by, at = now()) {
  // Before the first node there is no graph yet: it starts empty.
  const text = existsSync(GRAPH) ? readFileSync(GRAPH, 'utf8') : ''
  // `closed` only tells the readers what closed: thread.json keeps the position alone.
  const { closed, ...thread } = readThread(parse(text))
  const r = apply({ text, thread, ops, at, by })
  if (!r.ok) return r
  if (r.text !== text) writeFileSync(GRAPH, r.text)
  if (JSON.stringify(r.thread) !== JSON.stringify(thread)) writeFileSync(THREAD, JSON.stringify(r.thread, null, 2) + '\n')
  if (r.log.length) appendFileSync(LOG, r.log.map(l => JSON.stringify(l)).join('\n') + '\n')
  if (r.text !== text || JSON.stringify(r.thread) !== JSON.stringify(thread)) writeView(parse(r.text), r.thread)
  if (r.text !== text || r.log.length || JSON.stringify(r.thread) !== JSON.stringify(thread)) saveLive(workingState())
  if (r.log.length) rememberSession(r.thread.current, at)
  return r
}

/** Applies the operations of a command and prints their log lines; exits 1 on refusal, warns about closes whose result lives only in the chat. */
function run(ops, by) {
  // Called by the MCP tools: hints name the tool to use, not a command, and the server is proof the plugin loaded.
  const viaTool = process.env.ARIADNE_VIA === 'mcp'
  const hint = key => (viaTool ? `${key}Tool` : key)
  // No hook ever reached this session: the plugin did not load, so nothing tracks the work.
  const session = process.env.CLAUDE_CODE_SESSION_ID
  if (session && !viaTool && !existsSync(toldFile(session))) console.error(say('noHooks'))
  const r = commit(ops, by)
  if (!r.ok) {
    for (const e of r.errors) console.error(`ariadne: ${e}`)
    process.exit(1)
  }
  for (const l of r.log) console.log(`↺ ${l.text}`)
  // The memory lives in files: a result held by the chat alone is lost at the next /clear.
  const closed = r.log.filter(l => l.op === 'close').map(l => parse(r.text).find(n => n.id === l.id))
  const warned = new Set()
  for (const n of closed) {
    if (!(n.proof ?? []).some(p => p.type === 'file' || p.type === 'commit')) {
      console.error(say(hint('noFile'), n.id))
      warned.add(n.id)
    }
  }
  // Work recorded on an open step away from the position: the thread would go on saying you are elsewhere.
  const g = makeGraph(parse(r.text))
  const milestoneOf = id => [id, ...g.containers(id)].find(c => g.get(c)?.kind === 'milestone')
  const here = r.thread.current
  for (const op of ops.filter(o => o.op === 'fill')) {
    const n = g.get(op.id)
    const open = isWork(n) && n.kind !== 'milestone' && ['todo', 'active'].includes(n.status)
    if (open && op.id !== here && (!here || milestoneOf(op.id) !== milestoneOf(here))) console.error(say(hint('elsewhere'), op.id, here))
  }
  // Only what this command writes: older proofs were warned about when they were written.
  for (const op of ops.filter(o => (o.op === 'fill' || o.op === 'close') && !warned.has(o.id))) {
    const left = onlyInChat({ what: op.what, detail: op.detail, why: op.why, proof: op.proof })
    if (left.length) console.error(say(hint('chatOnly'), op.id, left.join(', ')))
  }
}

/** The band's rows as JSON for the mod; `review` is the queue item shown one at a time. */
function bandJson(review) {
  const text = existsSync(GRAPH) ? readFileSync(GRAPH, 'utf8') : null
  const thread = text == null ? null : readThread(parse(text))
  const log = existsSync(LOG) ? readFileSync(LOG, 'utf8').trimEnd().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []
  const index = review === undefined ? null : Number(review)
  console.log(JSON.stringify({ viewer: viewerPort(process.cwd()), rows: band({ text, thread, log, review: Number.isInteger(index) ? index : null }) }))
}

/** Puts this project in the registry of the shared viewer; a registry it cannot write never stops the caller. */
function track() {
  try {
    register(process.cwd(), { at: now(), session: thisSession() ?? undefined })
  } catch {}
}

/** The registered projects, one per line: id, folder, last seen; the gone ones marked. */
function projectsOut() {
  const all = listProjects()
  if (!all.length) return console.log(say('noProjects'))
  for (const p of all) console.log([p.id, p.root, p.seen, p.missing && say('missing')].filter(Boolean).join('  '))
}

/** Makes the current directory an ariadne project; running it again changes nothing. */
function init() {
  mkdirSync('.ariadne', { recursive: true })
  track()
  for (const name of ['STATE.md', 'local.json']) keepOut(process.cwd(), name)
  mergeByUnion(process.cwd())
  console.log(say('ready'))
  // A hand-written state next to the thread splits the truth: propose the move, touch nothing.
  const old = ['STATE.md', 'LOG.md'].filter(name => existsSync(name) && !isGenerated(readFileSync(name, 'utf8')))
  if (old.length) console.log(say('oldState', old))
  // Claude Code loads the band only with this flag in its environment, which its Bash inherits.
  if (process.env.CLAUDE_CODE_ENABLE_FUNCTION_HOOKS !== '1') console.log(say('bandOff'))
  console.log(say('autoUpdate'))
}

/** The card at the start of a session; with `hook`, the session remembers the summary it stands for. */
function cardOut(hook) {
  if (hook) track()
  if (!existsSync(GRAPH)) return console.log(say('noGraph'))
  const nodes = parse(readFileSync(GRAPH, 'utf8'))
  const thread = readThread(nodes)
  writeView(nodes, thread)
  const lines = card(nodes, thread, commitFiles()).split('\n')
  const all = readSessions()
  const mine = thisSession()
  // A position another session holds, while that session is still open (unknown when the project is not registered).
  const open = openSessions(process.cwd())
  const theirs = all.last && all.last !== mine && (open === null || open.includes(all.last))
  if (mine && thread.current && !all.sessions?.[mine] && theirs) lines.splice(2, 0, say('otherSession', all.last.slice(0, 8), thread.current))
  // A newer ariadne in the marketplace clone than the one running: say how to update.
  const note = hook && updateNote(installedVersion(), availableVersion(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')))
  if (note) lines.splice(1, 0, note)
  console.log(lines.join('\n'))
  const session = hook && sessionOf()
  if (session) told(session).remember(summaryText())
}

const PLUGIN_ROOT = fileURLToPath(new URL('..', import.meta.url))
const installedVersion = () => { try { return JSON.parse(readFileSync(join(PLUGIN_ROOT, '.claude-plugin', 'plugin.json'), 'utf8')).version } catch { return null } }

/** On every prompt; with `hook`, only when it changed since this session last heard it. */
function summary(hook) {
  if (hook) track()
  if (!existsSync(GRAPH)) return console.log(say('noGraph'))
  const session = hook && sessionOf()
  const text = summaryText(session ? bandActs(session) : [])
  if (session) {
    const memory = told(session)
    if (memory.same(text)) return
    memory.remember(text)
  }
  console.log(text)
}

/** The summary line, plus a warning for an invalid graph and for commits without `Thread:`. */
function summaryText(acts = []) {
  const text = readFileSync(GRAPH, 'utf8')
  const nodes = parse(text)
  const out = [summarize(nodes, readThread(nodes), acts)]
  const errors = validate(text)
  if (errors.length > 0) {
    const [e] = errors
    const more = errors.length > 1 ? ` (+${errors.length - 1})` : ''
    out.push(say('invalid', e.line, e.id, e.rule, e.message, more))
  }
  const k = pending(commits(), nodes)
  if (k > 0) out.push(say('untracked', k))
  return out.join('\n')
}

/** This copy is the thread: the live copy takes it as it is, as after a history rewrite cleaned .ariadne/. */
function adoptHere() {
  if (!existsSync(GRAPH) || !liveDir()) return
  saveLive(workingState())
  const head = gitOut('rev-parse', '-q', '--verify', 'HEAD')?.trim()
  if (head) writeFileSync(headFile(), head + '\n')
  console.log(say('adopted'))
}

/** Joins the thread as committed at each `rev` (a branch, a commit) into this copy: an old rewind undone. */
function recover(revs) {
  const states = revs.map(rev => stateAt(rev) ?? (console.error(say('noThreadAt', rev)), process.exit(1)))
  const carried = carry(states)
  console.log(carried ? `↺ ${say('carried', carried.nodes, carried.lines, carried.renamed)}` : say('nothingToRecover'))
}

/**
 * A commit on a step is work on it: the step becomes current first, so its `done:` moves the thread to what
 * follows it (Enfinity, 20/11: steps closed by commit while the card stayed on another one). Decisions, risks,
 * milestones and finished steps leave the thread where it is.
 */
function followWork(op) {
  const nodes = parse(readFileSync(GRAPH, 'utf8'))
  const n = nodes.find(x => x.id === op.id)
  const open = n && isWork(n) && n.kind !== 'milestone' && (n.status === 'todo' || n.status === 'active')
  return open && readThread(nodes).current !== n.id ? [{ op: 'start', id: n.id }, op] : [op]
}

// The git commands after which .ariadne/ may hold another copy of the thread, or new Thread lines.
const MOVES = /\bgit\b[^|;&]*\b(commit|checkout|switch|merge|pull|rebase|reset|stash|cherry-pick|revert|am)\b/

/**
 * Brings back what a checkout or a merge left out (carry), then records the `Thread:` lines of recent commits;
 * one operation at a time, so one bad line blocks nothing.
 */
function sync(hook) {
  if (!existsSync(GRAPH)) return
  const recent = commits()
  if (!recent) return
  const lines = []
  const carried = carry([], { guard: !values.take })
  if (carried?.held) lines.push(say('held', carried.held))
  else if (carried) lines.push(`↺ ${say('carried', carried.nodes, carried.lines, carried.renamed)}`)
  const recorded = new Set(parse(readFileSync(GRAPH, 'utf8')).flatMap(n => (n.proof ?? []).filter(p => p.type === 'commit').map(p => p.ref)))
  for (const op of opsFromCommits(recent, recorded)) {
    const r = commit(followWork(op), 'agent')
    if (r.ok) lines.push(...r.log.map(l => `↺ ${l.text}`))
    else lines.push(say('notRecorded', op.id, r.errors[0]))
  }
  if (lines.length === 0) return
  if (!hook) return console.log(lines.join('\n'))
  // The proof is written after the commit, so .ariadne/ is left changed: the agent commits it at once.
  const current = readThread(parse(readFileSync(GRAPH, 'utf8'))).current
  if (current) lines.push(say('saveGraph', current))
  return lines
}

/**
 * After a git command, from the PostToolUse hook: syncs every project the command worked in (its folder,
 * `cd`, `git -C`), so a session opened on another folder still records the commits of this one.
 */
function syncHook() {
  const input = hookInput()
  const command = input?.tool_input?.command ?? ''
  if (!input || !MOVES.test(command)) return
  const cwd = input.cwd ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd()
  const roots = [...new Set(folders(command, cwd, homedir()).map(projectRoot).filter(root => root && !inWorktree(root)))]
  const home = process.cwd()
  const lines = []
  for (const root of roots) {
    process.chdir(root)
    try {
      const out = sync(true)
      if (out?.length) lines.push(...(roots.length > 1 ? [`${root}:`] : []), ...out)
    } finally {
      process.chdir(home)
    }
  }
  if (lines.length) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: `ariadne:\n${lines.join('\n')}` } }))
}

/** At the end of a turn, hands the agent back what the thread missed (src/check.mjs); once, never in a loop. */
function endOfTurn() {
  const input = hookInput()
  if (!input) return
  if (input.stop_hook_active || !input.transcript_path || !existsSync(GRAPH)) return
  const entries = readFileSync(input.transcript_path, 'utf8').split('\n').filter(Boolean).flatMap(l => {
    try { return [JSON.parse(l)] } catch { return [] }
  })
  // A file gone since the turn still resolves through its folder.
  const real = path => {
    try { return realpathSync(path) } catch {}
    try { return join(realpathSync(dirname(path)), basename(path)) } catch { return path }
  }
  const nodes = parse(readFileSync(GRAPH, 'utf8'))
  const cited = nodes.flatMap(n => (n.proof ?? []).filter(p => p.type === 'file').map(p => p.ref))
  const reasons = behind({
    entries, root: process.cwd(), home: homedir(), ignore: [real(tmpdir()) + '/', '/tmp/', '/private/tmp/'],
    cited, untracked: pending(commits(), nodes), real,
  })
  if (reasons.length === 0) return
  console.log(JSON.stringify({ decision: 'block', reason: `ariadne: ${reasons.join('\n')}` }))
}

/** Prints `show` or `why` for node `id`; exits 1 when the node does not exist. */
function inspect(fn, id) {
  const text = fn(parse(readFileSync(GRAPH, 'utf8')), id)
  if (text === null) {
    console.error(say('unknown', id))
    process.exit(1)
  }
  console.log(text)
}

/** A file proof's target on disk: its text, '' for a folder, null when missing (`~` is the home folder). */
function readRef(path) {
  const full = path.startsWith('~/') ? join(homedir(), path.slice(2)) : path
  try {
    return statSync(full).isDirectory() ? '' : readFileSync(full, 'utf8')
  } catch {
    return null
  }
}

/** `validate`: checks the graph file and the file proofs it points to; prints the errors and exits 1, or prints ok. */
function check(file = GRAPH) {
  const text = readFileSync(file, 'utf8')
  const errors = validate(text)
  const lines = text.split('\n')
  const idOf = l => { try { return JSON.parse(l).id } catch { return null } }
  const lineOf = id => lines.findIndex(l => idOf(l) === id) + 1
  const nodes = errors.length > 0 ? [] : parse(text)
  for (const b of brokenRefs(nodes, { read: readRef })) errors.push({ line: lineOf(b.id), id: b.id, rule: 'file-ref', message: `${b.ref}: ${b.reason}${b.reason === 'file not found' ? ' (spostato? ariadne relink <vecchio> <nuovo>)' : ''}` })
  for (const e of errors) console.error(`${file}:${e.line} ${e.id ?? ''} [${e.rule}] ${e.message}`)
  if (errors.length > 0) process.exit(1)
  console.log(`${file}: ok`)
}

/** `log`: prints the last `n` events of the diary, one line each. */
function showLog(n = 20) {
  if (!existsSync(LOG)) return
  const entries = readFileSync(LOG, 'utf8').trimEnd().split('\n').filter(Boolean).map(l => JSON.parse(l))
  for (const e of entries.slice(-n)) console.log(`${e.at} ${e.text}`)
}

// A file in the home folder is saved as ~/…: the graph lives in git and must not carry the local user name.
const homeRelative = ref => (ref.startsWith(homedir() + '/') ? '~' + ref.slice(homedir().length) : ref)
const list = value => value?.split(',').map(s => s.trim()).filter(Boolean)
const proofs = v => [
  ...(v.commit ?? []).map(ref => ({ type: 'commit', ref })),
  ...(v.file ?? []).map(ref => ({ type: 'file', ref: homeRelative(ref) })),
  ...(v.message ?? []).map(ref => ({ type: 'message', ref })),
]

/** One operation from the command line, or null for a malformed command. */
function operation(command, args, v) {
  const [a, b] = args
  switch (command) {
    // One --what per step, in order: the short title stays short and the detail goes in what.
    case 'plan': {
      const titles = args.slice(1)
      const whats = v.what ?? []
      if (!a || titles.length === 0 || whats.length > titles.length) return null
      return { op: 'plan', parent: a, titles: titles.map((title, i) => (whats[i] ? { title, what: whats[i] } : title)), ref: v.ref }
    }
    case 'start': return a ? { op: 'start', id: a } : null
    case 'pause': return a ? { op: 'pause', id: a } : null
    case 'wait': return a ? { op: 'wait', id: a, on: b } : null
    case 'close': return a ? { op: 'close', id: a, what: b, proof: proofs(v) } : null
    case 'fill': return a ? { op: 'fill', id: a, what: v.what?.at(-1), why: v.why, detail: v.detail, title: v.title, proof: proofs(v) } : null
    case 'add': {
      if (!a || !b) return null
      const node = { kind: a, title: b, what: v.what?.at(-1), why: v.why, detail: v.detail, after: list(v.after), reentry: v.reentry, id: v.id, start: v.start, status: v.done ? 'done' : undefined }
      if (v.under) node.parent = v.under
      const p = proofs(v)
      if (p.length) node.proof = p
      for (const k of Object.keys(node)) if (node[k] === undefined) delete node[k]
      return { op: 'add', node }
    }
    case 'defer': return a && b ? { op: 'defer', id: a, to: b } : null
    case 'relink': return a && b ? { op: 'relink', from: a, to: b } : null
    case 'unlink': return a ? { op: 'unlink', path: a } : null
    case 'replace': return a && b ? { op: 'replace', id: a, by: b } : null
    case 'move': return a && b ? { op: 'move', id: a, parent: b, after: list(v.after) } : null
    case 'undo': return { op: 'undo' }
    case 'confirm': return a || v.all ? { op: 'confirm', id: a, all: v.all } : null
    case 'reject': return a ? { op: 'reject', id: a, by: b } : null
    case 'comment': return a && b ? { op: 'comment', id: a, text: b } : null
    case 'answer': return a && b ? { op: 'answer', id: a, text: b } : null
    default: return null
  }
}

let parsed
try {
  parsed = parseArgs({ args: process.argv.slice(2), options: FLAGS, allowPositionals: true })
} catch (error) {
  console.error(`ariadne: ${error.message}`)
  usage()
}
const { positionals: [command, ...args], values } = parsed

/** Only the orchestrating session keeps the thread: a hook fired in a subagent (its input carries `agent_id`) or in a
 *  session whose folder is an agent worktree (`.claude/worktrees/`) leaves the thread alone. */
const inWorktree = dir => typeof dir === 'string' && /[\\/]\.claude[\\/]worktrees[\\/]/.test(`${dir}/`)
if (values.hook) {
  const input = hookInput()
  if (input?.agent_id || [process.cwd(), input?.cwd].some(inWorktree)) process.exit(0)
} else if (command === 'sync' && !values.here && inWorktree(process.cwd())) process.exit(0)

/** The folder with .ariadne/, from `start` up to the root of its git repository; null if none. */
function projectRoot(start) {
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.ariadne'))) return dir
    if (existsSync(join(dir, '.git')) || dirname(dir) === dir) return null
  }
}
// Run from a subfolder, every path (.ariadne/…, the viewer's root) is the project's.
const root = projectRoot(process.cwd())
if (root) process.chdir(root)

// Installed once for every project, the hooks and the band speak only where `ariadne init` ran.
const quiet = !existsSync('.ariadne') && (values.hook || command === 'band')

if (command === 'sync' && values.hook) {
  try { syncHook() } catch {}
}
else if (quiet && command === 'band') console.log(JSON.stringify({ viewer: viewerPort(process.cwd()), rows: [] }))
else if (quiet) {}
else if (command === 'init') init()
else if (command === 'projects') projectsOut()
// The session's end, from the SessionEnd hook: its project is no longer live through it. Silent, never fails.
else if (command === 'leave') {
  try {
    const session = thisSession()
    if (session) leave(process.cwd(), session)
  } catch {}
}
else if (command === 'summary') {
  try {
    summary(values.hook)
  } catch (error) {
    console.log(say('noSummary', error.message))
  }
}
else if (command === 'card') {
  try {
    cardOut(values.hook)
  } catch (error) {
    console.log(say('noCard', error.message))
  }
}
else if (command === 'band') {
  try {
    bandJson(values.review)
  } catch (error) {
    console.log(JSON.stringify({ viewer: viewerPort(process.cwd()), rows: [{ kind: 'error', text: say('noBand', error.message), actions: [] }] }))
  }
}
else if (command === 'sync' && values.here) adoptHere()
else if (command === 'recover' && args.length) recover(args)
else if (command === 'sync') {
  try {
    sync(values.hook)
  } catch (error) {
    if (!values.hook) console.error(say('noSync', error.message))
  }
}
else if (command === 'check' && values.clear) {
  const text = existsSync(GRAPH) ? readFileSync(GRAPH, 'utf8') : ''
  const nodes = parse(text)
  const status = spawnSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).stdout ?? ''
  const log = existsSync(LOG) ? readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []
  console.log(clearReport(beforeClear({ nodes, thread: readThread(nodes), status, log })))
}
else if (command === 'check') {
  try {
    endOfTurn()
  } catch {}
}
else if (command === 'show' && args[0]) inspect(show, args[0])
else if (command === 'why' && args[0]) inspect(why, args[0])
else if (command === 'validate') check(args[0])
else if (command === 'doctor') {
  // Claude Code reads its configuration from CLAUDE_CONFIG_DIR when set; ~/.claude is read too.
  const configDirs = [process.env.CLAUDE_CONFIG_DIR, join(homedir(), '.claude')].filter(Boolean)
  console.log(report(findConflicts({ project: process.cwd(), configDirs, home: homedir() })))
}
else if (command === 'migrate') migrate(values)
else if (command === 'export') exportCommand(values)
else if (command === 'dedupe') dedupe(values, args[0])
else if (command === 'log') showLog(Number(args[0]) || undefined)
else if (command === 'view' && values.all) {
  // The shared viewer: every registered project, on a fixed port so the index has one address.
  const port = Number(values.port) || SHARED_PORT
  serveAll(port)
    .on('listening', () => console.log(say('viewing', port)))
    .on('error', error => {
      console.error(say('notStarted', error.code === 'EADDRINUSE' ? say('taken', port) : error.message))
      process.exitCode = 1
    })
}
else if (command === 'view') {
  const root = process.cwd()
  const fixed = Boolean(values.port)
  const listen = port => serve(root, port)
    .on('listening', function () {
      const actual = this.address().port
      if (actual !== port) savePort(root, actual)
      console.log(say('viewing', actual))
    })
    .on('error', error => {
      // The project's port held by another server: the system picks a free one, saved for band and open.
      if (error.code === 'EADDRINUSE' && !fixed && port !== 0) return listen(0)
      console.error(say('notStarted', error.code === 'EADDRINUSE' ? say('taken', port) : error.message))
      process.exitCode = 1
    })
  listen(Number(values.port) || viewerPort(root))
}
else if (command === 'open') {
  const root = process.cwd()
  const fixed = Boolean(values.port)
  const self = fileURLToPath(import.meta.url)
  let launched = true
  const runs = ([cmd, cmdArgs]) => {
    const r = spawnSync(cmd, cmdArgs, { stdio: 'ignore' })
    return !r.error && r.status === 0
  }
  const onPath = name => (process.env.PATH ?? '').split(delimiter).some(dir => dir && existsSync(join(dir, name)))
  // A window of its own when Chrome, Chromium or Edge is there; --browser keeps the default browser.
  const launch = url => {
    const app = values.browser ? null : appCommand(process.platform, url, process.platform === 'darwin' ? existsSync : onPath)
    launched = Boolean(app && runs(app)) || runs(browserCommand(process.platform, url))
  }
  // A viewer left from another installed copy (before `claude plugin update`) is closed, then replaced.
  const packageOf = p => fetch(`http://127.0.0.1:${p}/package`).then(r => (r.ok ? r.text() : null), () => null)
  const quit = p => fetch(`http://127.0.0.1:${p}/quit`, { method: 'POST', headers: { 'x-ariadne-quit': '1' } }).then(() => {}, () => {})
  // The viewers outlive this command: detached, like an `ariadne view` started by hand.
  const detached = viewArgs => () => spawn(process.execPath, [self, 'view', ...viewArgs], { detached: true, stdio: 'ignore' }).unref()
  const alone = () => openViewer({
    root, port: () => Number(values.port) || viewerPort(root), id: args[0], launch, fixed, own: PACKAGE, packageOf, quit,
    probe: p => fetch(`http://127.0.0.1:${p}/root`).then(r => r.text(), () => null),
    start: detached(fixed ? ['--port', values.port] : []),
  })
  // The shared server first, with this project registered; its own viewer when the project cannot
  // be registered (a temporary folder), a --port is asked for, or another server holds the shared port.
  let entry = null
  if (!fixed) {
    try {
      entry = register(root, { at: now() })
    } catch {}
  }
  const shared = () => openViewer({
    root: 'shared', port: () => SHARED_PORT, path: `p/${encodeURIComponent(entry.id)}/`, id: args[0], launch, fixed: true, own: PACKAGE, packageOf, quit,
    probe: p => fetch(`http://127.0.0.1:${p}/projects`).then(r => (r.ok ? 'shared' : 'other'), () => null),
    start: detached(['--all']),
  })
  ;(entry ? shared().catch(alone) : alone())
    .then(url => console.log(say(launched ? 'opened' : 'openByHand', url)))
    .catch(error => {
      console.error(`ariadne: ${error.message}`)
      process.exitCode = 1
    })
}
else if (command === 'apply' && args[0]) run(JSON.parse(readFileSync(args[0], 'utf8')), values.by === 'user' ? 'user' : 'agent')
else {
  const op = operation(command, args, values)
  if (!op) usage()
  run([op], USER_OPS.includes(command) || values.by === 'user' ? 'user' : 'agent')
}
