import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { derivedPort } from '../src/port.mjs'

// These tests read what ariadne writes in Italian; English has its own tests.
process.env.ARIADNE_LANG = 'it'
// Run inside Claude Code, the tests would all share its session: each test says which session it is.
delete process.env.CLAUDE_CODE_SESSION_ID

const CLI = fileURLToPath(new URL('./ariadne.mjs', import.meta.url))
const AT = '2026-11-11'
const n = (id, fields) => ({ id, kind: 'step', title: `Title ${id}`, status: 'done', what: `${id} result.`, proof: [{ type: 'file', ref: 'x.md' }], by: 'agent', at: AT, ...fields })
const GOOD = [n('a'), n('b', { status: 'active', after: ['a'] })]

function project({ graph, thread } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-'))
  if (graph !== undefined || thread !== undefined) mkdirSync(join(dir, '.ariadne'))
  if (graph !== undefined) writeFileSync(join(dir, '.ariadne', 'graph.jsonl'), typeof graph === 'string' ? graph : graph.map(x => JSON.stringify(x)).join('\n') + '\n')
  if (thread !== undefined) writeFileSync(join(dir, '.ariadne', 'thread.json'), JSON.stringify(thread))
  return dir
}
const run = (dir, ...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8' })

test('summary prints the R7 summary of the current node', () => {
  const r = run(project({ graph: GOOD, thread: { current: 'b' } }), 'summary')
  assert.equal(r.status, 0)
  assert.match(r.stdout, /^Sei in: Title b \(active\)\nDa dove viene \(solo le dipendenze\):\n- a Title a: a result\.\n/)
})

test('a hook that calls a command or option this version lacks exits 0, so an older install never blocks the turn', () => {
  // A session keeps the hooks it started with; after an update they may call a removed command.
  for (const args of [['keep', '--hook'], ['card', '--hook', '--gone']]) {
    const r = run(project({ graph: GOOD, thread: { current: 'b' } }), ...args)
    assert.equal(r.status, 0, args.join(' '))
    assert.equal(r.stdout, '')
  }
  assert.equal(run(project(), 'keep').status, 2)
})

test('summary without a graph explains it and exits 0, so a hook never blocks the prompt', () => {
  const r = run(project(), 'summary')
  assert.equal(r.status, 0)
  assert.equal(r.stdout, "ariadne: nessun grafo in .ariadne/ · l'agente lo crea con il primo piano\n")
})

test('outside an ariadne project the hooks and the band say nothing, so the plugin is quiet everywhere else', () => {
  const dir = project()
  const hook = (...args) => spawnSync(process.execPath, [CLI, ...args, '--hook'], { cwd: dir, encoding: 'utf8', input: '{}' })
  assert.equal(hook('card').stdout, '')
  assert.equal(hook('summary').stdout, '')
  assert.equal(hook('sync').stdout, '')
  assert.equal(hook('check').stdout, '')
  assert.deepEqual(JSON.parse(run(dir, 'band').stdout).rows, [])
  assert.equal(existsSync(join(dir, '.ariadne')), false)
})

test('the card at the start of a session says when a newer ariadne waits in the marketplace', () => {
  const dir = project({ graph: GOOD, thread: { current: 'b' } })
  const config = mkdtempSync(join(tmpdir(), 'ariadne-config-'))
  const clone = join(config, 'plugins', 'marketplaces', 'ariadne-thread', '.claude-plugin')
  mkdirSync(clone, { recursive: true })
  writeFileSync(join(clone, 'marketplace.json'), JSON.stringify({ plugins: [{ name: 'ariadne' }] }))
  writeFileSync(join(clone, 'plugin.json'), JSON.stringify({ name: 'ariadne', version: '99.0.0' }))
  const card = () => spawnSync(process.execPath, [CLI, 'card', '--hook'], { cwd: dir, encoding: 'utf8', input: '{}', env: { ...process.env, CLAUDE_CONFIG_DIR: config } }).stdout
  assert.match(card(), /è disponibile la 99\.0\.0/)
  writeFileSync(join(clone, 'plugin.json'), JSON.stringify({ name: 'ariadne', version: '0.0.1' }))
  assert.doesNotMatch(card(), /disponibile/)
})

test('init says how to keep ariadne up to date, and writes no settings', () => {
  const dir = project()
  const r = run(dir, 'init')
  assert.match(r.stdout, /autoUpdate/)
  assert.equal(existsSync(join(dir, '.claude')), false)
})

test('init makes the project an ariadne project, says what comes next, and can run again', () => {
  const dir = project()
  const first = run(dir, 'init')
  assert.equal(first.status, 0, first.stderr)
  assert.match(first.stdout, /ariadne/)
  assert.equal(readFileSync(join(dir, '.ariadne', '.gitignore'), 'utf8'), 'STATE.md\nlocal.json\n')
  assert.equal(run(dir, 'init').status, 0)
  assert.equal(readFileSync(join(dir, '.ariadne', '.gitignore'), 'utf8'), 'STATE.md\nlocal.json\n')
  assert.match(run(dir, 'card', '--hook').stdout, /nessun grafo/)
})

test('init finds STATE.md and LOG.md and proposes moving them into the thread, without touching them', () => {
  const dir = project()
  writeFileSync(join(dir, 'STATE.md'), '# State\n')
  writeFileSync(join(dir, 'LOG.md'), '# Log\n')
  const r = run(dir, 'init')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /trovati STATE\.md e LOG\.md/)
  assert.match(r.stdout, /ariadne migrate.*--apply.*--undo.*ariadne doctor/s)
  assert.equal(readFileSync(join(dir, 'STATE.md'), 'utf8'), '# State\n')
  const only = project()
  writeFileSync(join(only, 'LOG.md'), '# Log\n')
  assert.match(run(only, 'init').stdout, /trovato LOG\.md/)
  assert.doesNotMatch(run(project(), 'init').stdout, /STATE\.md|LOG\.md/)
})

test('migrate previews the move of STATE.md and LOG.md and writes nothing; --as corrects an item', () => {
  const dir = project()
  run(dir, 'init')
  writeFileSync(join(dir, 'STATE.md'), '## Milestone\nShip it.\n\n## Next\n1. Write docs\n\n## Open decisions and risks\n- Decide the host?\n- Keys expire.\n')
  writeFileSync(join(dir, 'LOG.md'), '- 2026-10-01 · Started · abc1234\n')
  const r = run(dir, 'migrate')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /anteprima, niente è stato scritto/)
  assert.match(r.stdout, /^1 \[decisione\] Decide the host\?$/m)
  assert.match(r.stdout, /^2 \[rischio\] Keys expire\.$/m)
  assert.equal(existsSync(join(dir, '.ariadne', 'graph.jsonl')), false)
  assert.equal(existsSync(join(dir, 'STATE.md')), true)
  assert.match(run(dir, 'migrate', '--as', '1=risk,2=drop').stdout, /^1 \[rischio\] .*\n2 \[scartata\] /m)
  assert.equal(run(dir, 'migrate', '--as', '1=maybe').status, 2)
  const none = project()
  run(none, 'init')
  assert.match(run(none, 'migrate').stderr, /nessun STATE\.md né LOG\.md/)
})

test('init says how to turn the band on when Claude Code does not load hooks modules yet', () => {
  const init = flag => spawnSync(process.execPath, [CLI, 'init'], { cwd: project(), encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_ENABLE_FUNCTION_HOOKS: flag } })
  assert.match(init('').stdout, /banda.*"env": \{ "CLAUDE_CODE_ENABLE_FUNCTION_HOOKS": "1" \}.*settings\.json/s)
  assert.doesNotMatch(init('1').stdout, /CLAUDE_CODE_ENABLE_FUNCTION_HOOKS/)
})

test('init and every session start register the project; ariadne projects lists them and marks the gone ones', () => {
  const home = mkdtempSync(join(tmpdir(), 'ariadne-home-'))
  const env = { ...process.env, ARIADNE_HOME: home, ARIADNE_NOW: '2026-12-02T10:00Z' }
  const as = (dir, ...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env })
  const first = project()
  as(first, 'init')
  const second = project({ graph: GOOD, thread: { current: 'b' } })
  as(second, 'card', '--hook')
  const listed = as(first, 'projects').stdout
  for (const dir of [first, second]) assert.ok(listed.includes(dir), `${dir} missing: ${listed}`)
  rmSync(second, { recursive: true })
  assert.match(as(first, 'projects').stdout, /non trovato/)
})

test('bin/ariadne runs the CLI by name, as the plugin puts it on the PATH of Claude\'s Bash', () => {
  const dir = project()
  const r = spawnSync('ariadne', ['init'], { cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: `${join(CLI, '..')}:${process.env.PATH}` } })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /progetto pronto/)
})

test('after init the first milestone and its plan start the graph', () => {
  const dir = project()
  run(dir, 'init')
  const first = run(dir, 'add', 'milestone', 'Login', '--what', 'Users sign in.', '--start')
  assert.equal(first.status, 0, first.stderr)
  const plan = run(dir, 'plan', 'm1', 'Pick the library', '--ref', 'chat: approved')
  assert.equal(plan.status, 0, plan.stderr)
  assert.match(run(dir, 'summary').stdout, /^Sei in: Login/)
})

test('summary on an invalid graph summarizes what it can read and warns, exit 0', () => {
  const graph = GOOD.map(x => JSON.stringify(x)).join('\n') + '\nnot json\n' + JSON.stringify(n('c', { what: '' })) + '\n'
  const r = run(project({ graph, thread: { current: 'b' } }), 'summary')
  assert.equal(r.status, 0)
  assert.match(r.stdout, /^Sei in: Title b/)
  assert.match(r.stdout, /\n⚠ grafo non valido: riga 3 \[json\] not a JSON object with a string id \(\+1\)\n$/)
})

test('summary without thread.json starts from the active node', () => {
  const r = run(project({ graph: GOOD }), 'summary')
  assert.match(r.stdout, /^Sei in: Title b \(active\)/)
})

test('summary survives an unreadable thread.json and says so, exit 0', () => {
  const dir = project({ graph: GOOD })
  writeFileSync(join(dir, '.ariadne', 'thread.json'), '{broken')
  const r = run(dir, 'summary')
  assert.equal(r.status, 0)
  assert.match(r.stdout, /^ariadne: riassunto non disponibile \(.+\)\n$/)
})

test('show and why print a node; an unknown node fails', () => {
  const dir = project({ graph: GOOD, thread: { current: 'b' } })
  assert.match(run(dir, 'show', 'a').stdout, /^a — Title a\nCosa: a result\./)
  assert.match(run(dir, 'why', 'b').stdout, /^b Title b: b result\.\nViene da:\n- a Title a/)
  const r = run(dir, 'show', 'ghost')
  assert.equal(r.status, 1)
  assert.equal(r.stderr, 'ariadne: nodo ghost non trovato\n')
})

test('validate reports ok or the broken rules', () => {
  const ok = project({ graph: GOOD })
  writeFileSync(join(ok, 'x.md'), '# X\n')
  assert.equal(run(ok, 'validate').stdout, '.ariadne/graph.jsonl: ok\n')
  const r = run(project({ graph: [n('a', { what: '' })] }), 'validate')
  assert.equal(r.status, 1)
  assert.match(r.stderr, /^\.ariadne\/graph\.jsonl:1 a \[what\] /)
})

test('validate reports a file proof whose file is gone or whose section is not in it', () => {
  const dir = project({ graph: [n('a'), n('b', { proof: [{ type: 'file', ref: 'x.md#Piano' }] }), n('c', { proof: [{ type: 'file', ref: 'gone.md' }] })] })
  writeFileSync(join(dir, 'x.md'), '# Piano di lavoro\n')
  assert.equal(run(dir, 'validate').status, 1)
  assert.equal(run(dir, 'validate').stderr, '.ariadne/graph.jsonl:3 c [file-ref] gone.md: file not found (spostato? ariadne relink <vecchio> <nuovo>)\n')
  writeFileSync(join(dir, 'x.md'), '# Altro\n')
  assert.match(run(dir, 'validate').stderr, /:2 b \[file-ref\] x\.md#Piano: section not found\n/)
})

test('unlink drops the proofs to a file gone for good, so validate passes again', () => {
  const dir = project({ graph: [n('a'), n('c', { proof: [{ type: 'file', ref: 'gone.md' }, { type: 'commit', ref: 'abc' }] })] })
  writeFileSync(join(dir, 'x.md'), '# Result\n')
  assert.equal(run(dir, 'validate').status, 1)
  assert.match(run(dir, 'unlink', 'gone.md').stdout, /tolte le prove verso gone\.md in 1 nodo \(c\)/)
  assert.equal(run(dir, 'validate').status, 0)
})

test('an unknown command or a missing id prints the usage', () => {
  const dir = project({ graph: GOOD })
  for (const args of [['nope'], ['show'], []]) {
    const r = run(dir, ...args)
    assert.equal(r.status, 2, args.join(' '))
    assert.match(r.stderr, /^uso: ariadne /)
  }
})

const read = (dir, file) => readFileSync(join(dir, '.ariadne', file), 'utf8')
const nodesOf = dir => read(dir, 'graph.jsonl').trimEnd().split('\n').map(l => JSON.parse(l))
const git = (dir, ...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' })
const PLAN = [n('m', { kind: 'milestone', status: 'active', confirmed: { at: AT, ref: 'chat' } }), n('a', { parent: 'm', status: 'active' }), n('b', { parent: 'm', status: 'todo', after: ['a'] })]

test('close writes the graph, moves the thread on and appends a readable log line', () => {
  const dir = project({ graph: PLAN, thread: { project: 'p', current: 'a', profile: 'standard' } })
  const r = run(dir, 'close', 'a', 'A is done.', '--file', 'src/a.mjs')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, '↺ chiuso a Title a: A is done.\n↺ iniziato b Title b\n')
  assert.equal(nodesOf(dir).find(x => x.id === 'a').status, 'done')
  assert.equal(JSON.parse(read(dir, 'thread.json')).current, 'b')
  const log = read(dir, 'log.jsonl').trimEnd().split('\n').map(l => JSON.parse(l))
  assert.deepEqual(log.map(l => l.text), ['chiuso a Title a: A is done.', 'iniziato b Title b'])
  assert.equal(run(dir, 'log').stdout.split('\n').filter(Boolean).length, 2)
})

test('pause puts a started step back among the todo ones from the command line', () => {
  const dir = project({ graph: PLAN, thread: { project: 'p', current: 'a', profile: 'standard' } })
  const r = run(dir, 'pause', 'a')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, '↺ rimesso tra i da fare a Title a\n')
  assert.equal(nodesOf(dir).find(x => x.id === 'a').status, 'todo')
  assert.equal(JSON.parse(read(dir, 'thread.json')).current, 'm')
})

test('ARIADNE_NOW fixes the time written to the graph and the log, so a generated fixture is byte-identical', () => {
  const dir = project({ graph: PLAN, thread: { project: 'p', current: 'a', profile: 'standard' } })
  const at = '2030-01-02T03:04Z'
  const runAt = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, ARIADNE_NOW: at } })
  assert.equal(runAt('close', 'a', 'A is done.', '--file', 'src/a.mjs').status, 0)
  const r = runAt('add', 'detour', 'D', '--what', 'A detour.', '--id', 'd')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(nodesOf(dir).find(x => x.id === 'd').at, at)
  assert.ok(read(dir, 'log.jsonl').trimEnd().split('\n').every(l => JSON.parse(l).at === at))
})

test('a refused operation exits 1 and leaves every file as it was', () => {
  const dir = project({ graph: PLAN, thread: { current: 'a' } })
  const before = read(dir, 'graph.jsonl')
  const r = run(dir, 'close', 'a', 'No proof.')
  assert.equal(r.status, 1)
  assert.match(r.stderr, /R3/)
  assert.equal(read(dir, 'graph.jsonl'), before)
})

test('add takes its fields from flags; a deduction lists its premises', () => {
  const dir = project({ graph: PLAN, thread: { current: 'a' } })
  run(dir, 'add', 'point', 'Clue', '--what', 'The cache is cold.', '--id', 'k1')
  const r = run(dir, 'add', 'point', 'Deduction', '--what', 'The cache causes it.', '--after', 'k1', '--why', 'same time')
  assert.equal(r.status, 0, r.stderr)
  const d = nodesOf(dir).at(-1)
  assert.deepEqual([d.parent, d.after, d.why], ['a', ['k1'], 'same time'])
})

test('sync turns Thread lines into operations once, and the summary warns about commits without them', () => {
  const dir = project({ graph: PLAN, thread: { current: 'a' } })
  git(dir, 'init', '-q')
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'feat: a\n\nThread: a done: A shipped.')
  const r1 = run(dir, 'sync')
  assert.match(r1.stdout, /↺ chiuso a Title a: A shipped\./)
  assert.equal(nodesOf(dir).find(x => x.id === 'a').proof.at(-1).type, 'commit')
  assert.equal(run(dir, 'sync').stdout, '')
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'chore: untracked')
  assert.match(run(dir, 'summary').stdout, /\n⚠ 1 commit senza Thread: dall'ultimo aggiornamento del grafo\n/)
})

test('a commit on a step that is not the current one makes it current: the thread goes where the work is', () => {
  // Enfinity, 20/11: m4.19.13 and m4.19.14 were worked on and closed by commit while the card stayed on m4.19.12.
  const nodes = [...PLAN, n('c', { parent: 'm', status: 'todo', after: ['b'] }), n('d', { parent: 'm', status: 'todo', after: ['c'] })]
  const dir = project({ graph: nodes, thread: { current: 'a' } })
  git(dir, 'init', '-q')
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'feat: c\n\nThread: c')
  run(dir, 'sync')
  assert.equal(JSON.parse(read(dir, 'thread.json')).current, 'c')
  assert.equal(nodesOf(dir).find(x => x.id === 'c').status, 'active')
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'feat: d\n\nThread: c done: C shipped.')
  run(dir, 'sync')
  assert.equal(nodesOf(dir).find(x => x.id === 'c').status, 'done')
  assert.equal(JSON.parse(read(dir, 'thread.json')).current, 'd', 'closed by commit, the thread moves to what follows it')
})

test('a commit on a decision or on a finished step leaves the current node where it is', () => {
  const nodes = [...PLAN, n('q', { kind: 'decision', parent: 'm', status: 'todo' })]
  const dir = project({ graph: nodes, thread: { current: 'a' } })
  git(dir, 'init', '-q')
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'docs: q\n\nThread: q\nThread: m')
  run(dir, 'sync')
  assert.equal(JSON.parse(read(dir, 'thread.json')).current, 'a')
})

test('the commit hook reports to the agent only after a git commit', () => {
  const dir = project({ graph: PLAN, thread: { current: 'a' } })
  git(dir, 'init', '-q')
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'feat: a\n\nThread: a')
  const hook = command => spawnSync(process.execPath, [CLI, 'sync', '--hook'], { cwd: dir, encoding: 'utf8', input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }) })
  assert.equal(hook('ls').stdout, '')
  const out = JSON.parse(hook('git commit -m x').stdout)
  assert.equal(out.hookSpecificOutput.hookEventName, 'PostToolUse')
  assert.match(out.hookSpecificOutput.additionalContext, /prova per a: commit/)
  // The graph changed after the commit: the agent saves it at once, so .ariadne/ in git is never behind.
  assert.match(out.hookSpecificOutput.additionalContext, /git add \.ariadne && git commit -m "chore\(ariadne\): .*Thread: a/s)
})

test('the end-of-turn hook hands the agent back what the thread missed, once per turn', () => {
  const dir = project({ graph: PLAN, thread: { current: 'a' } })
  git(dir, 'init', '-q')
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'feat: a\n\nThread: a')
  const transcript = join(dir, 'transcript.jsonl')
  const turn = entries => writeFileSync(transcript, entries.map(e => JSON.stringify(e)).join('\n') + '\n')
  const hook = (input = {}) => spawnSync(process.execPath, [CLI, 'check', '--hook'], { cwd: dir, encoding: 'utf8', env: { ...process.env, TMPDIR: '/scratch-elsewhere' }, input: JSON.stringify({ transcript_path: transcript, ...input }) })
  const write = path => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Write', input: { file_path: path } }] } })

  turn([{ type: 'user', message: { content: 'Procedi pure' } }])
  const out = JSON.parse(hook().stdout)
  assert.equal(out.decision, 'block')
  assert.match(out.reason, /^ariadne: .*plan \(/s)
  assert.equal(hook({ stop_hook_active: true }).stdout, '')

  // Outside the project and outside every temporary folder, which the check leaves out on purpose.
  const outside = '/srv/ariadne-out/report.html'
  turn([{ type: 'user', message: { content: 'scrivi il rapporto' } }, write(outside), write(join(dir, 'in.md'))])
  assert.match(JSON.parse(hook().stdout).reason, new RegExp(`${outside}.*change <id> file`))
  run(dir, 'fill', 'a', '--file', outside)
  assert.equal(hook().stdout, '')

  turn([{ type: 'user', message: { content: 'spiegami' } }])
  assert.equal(hook().stdout, '')
  assert.equal(hook({ transcript_path: join(dir, 'missing.jsonl') }).status, 0)
})

test('the commit hook records in the repository the command worked in, not only in the session folder', () => {
  const dir = project({ graph: PLAN, thread: { current: 'a' } })
  git(dir, 'init', '-q')
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'feat: a\n\nThread: a')
  const elsewhere = project()
  const hook = (command, cwd = elsewhere) => spawnSync(process.execPath, [CLI, 'sync', '--hook'], { cwd: elsewhere, encoding: 'utf8', input: JSON.stringify({ cwd, tool_name: 'Bash', tool_input: { command } }) })
  assert.equal(hook('git commit -m x').stdout, '')
  const out = JSON.parse(hook(`cd ${dir} && git commit -m x`).stdout)
  assert.match(out.hookSpecificOutput.additionalContext, /prova per a: commit/)
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'feat: b\n\nThread: b')
  assert.match(JSON.parse(hook(`git -C ${dir} commit -m y`).stdout).hookSpecificOutput.additionalContext, /prova per b: commit/)
})

// A repository with the PLAN graph committed on main.
function repo() {
  const dir = project({ graph: PLAN, thread: { current: 'a' } })
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'chore: start')
  return dir
}
const ids = dir => nodesOf(dir).map(x => x.id)
const saveGraph = (dir, message) => { git(dir, 'add', '.ariadne'); git(dir, 'commit', '-q', '-m', message) }

test('a checkout does not rewind the thread: sync brings back what the other branch knew', () => {
  const dir = repo()
  run(dir, 'sync')
  git(dir, 'switch', '-q', '-c', 'feat')
  run(dir, 'add', 'step', 'On feat', '--what', 'Born on feat.', '--under', 'm', '--id', 'c', '--start')
  saveGraph(dir, 'chore: graph on feat')
  git(dir, 'switch', '-q', 'main')
  assert.deepEqual(ids(dir), ['m', 'a', 'b'], 'git put back the main copy')
  const r = run(dir, 'sync')
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(ids(dir), ['m', 'a', 'b', 'c'])
  assert.equal(JSON.parse(read(dir, 'thread.json')).current, 'c')
  assert.match(r.stdout, /ripres/)
  assert.equal(run(dir, 'sync').stdout, '', 'once carried, nothing more to say')
})

test('the hook carries the thread after a checkout, not only after a commit', () => {
  const dir = repo()
  run(dir, 'sync')
  git(dir, 'switch', '-q', '-c', 'feat')
  run(dir, 'add', 'step', 'On feat', '--what', 'Born on feat.', '--under', 'm', '--id', 'c')
  saveGraph(dir, 'chore: graph on feat')
  git(dir, 'switch', '-q', 'main')
  const hook = command => spawnSync(process.execPath, [CLI, 'sync', '--hook'], { cwd: dir, encoding: 'utf8', input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }) })
  const out = JSON.parse(hook('git switch main').stdout)
  assert.match(out.hookSpecificOutput.additionalContext, /ripres/)
  assert.match(out.hookSpecificOutput.additionalContext, /git add \.ariadne/)
  assert.ok(ids(dir).includes('c'))
})

test('a merge that dropped a node, as a text merge on GitHub can, gets it back from the merged parents', () => {
  const dir = repo()
  run(dir, 'sync')
  // Both branches write their graph with git alone, so the live copy knows neither.
  const node = (id, title, at) => JSON.stringify(n(id, { parent: 'm', status: 'todo', title, at })) + '\n'
  git(dir, 'switch', '-q', '-c', 'feat')
  appendFileSync(join(dir, '.ariadne', 'graph.jsonl'), node('c', 'Born on feat', '2026-11-12T10:00Z'))
  saveGraph(dir, 'chore: feat graph')
  git(dir, 'switch', '-q', 'main')
  appendFileSync(join(dir, '.ariadne', 'graph.jsonl'), node('c', 'Born on main', '2026-11-12T09:00Z'))
  saveGraph(dir, 'chore: main graph')
  git(dir, 'merge', '-q', '-s', 'ours', 'feat', '-m', 'Merge feat')
  assert.equal(nodesOf(dir).filter(x => x.id === 'c').length, 1)
  run(dir, 'sync')
  const titles = nodesOf(dir).map(x => `${x.id} ${x.title}`)
  assert.ok(titles.includes('c Born on main'))
  assert.ok(titles.includes('m.1 Born on feat'), titles.join(', '))
})

test('a merge stopped on a conflict in the graph is resolved by sync with both sides', () => {
  const dir = repo()
  run(dir, 'sync')
  const node = (id, at) => JSON.stringify(n(id, { parent: 'm', status: 'todo', at })) + '\n'
  git(dir, 'switch', '-q', '-c', 'feat')
  appendFileSync(join(dir, '.ariadne', 'graph.jsonl'), node('x', '2026-11-12T10:00Z'))
  saveGraph(dir, 'chore: feat graph')
  git(dir, 'switch', '-q', 'main')
  appendFileSync(join(dir, '.ariadne', 'graph.jsonl'), node('y', '2026-11-12T09:00Z'))
  saveGraph(dir, 'chore: main graph')
  assert.notEqual(git(dir, 'merge', '-q', 'feat', '-m', 'Merge feat').status, 0, 'the text merge conflicts')
  run(dir, 'sync')
  assert.doesNotMatch(read(dir, 'graph.jsonl'), /<<<<<<<|>>>>>>>/)
  assert.deepEqual(ids(dir).sort(), ['a', 'b', 'm', 'x', 'y'])
})

test('a local merge never stops on the graph, and sync turns the joined lines into one clean thread', () => {
  const dir = repo()
  run(dir, 'sync')
  assert.match(read(dir, '.gitattributes'), /graph\.jsonl merge=union/)
  saveGraph(dir, 'chore: attributes')
  git(dir, 'switch', '-q', '-c', 'feat')
  run(dir, 'add', 'step', 'Born on feat', '--what', 'Feat.', '--under', 'm', '--id', 'c')
  run(dir, 'close', 'a', 'A done on feat.', '--file', 'x.md')
  saveGraph(dir, 'chore: feat graph')
  git(dir, 'switch', '-q', 'main')
  // Written with git alone on main, so the live copy cannot help: only the merge's parents can.
  const nodes = nodesOf(dir).map(x => (x.id === 'b' ? { ...x, proof: [...x.proof, { type: 'file', ref: 'y.md' }] } : x))
  nodes.push(n('c', { parent: 'm', status: 'todo', title: 'Born on main', at: '2026-11-10T08:00Z' }))
  writeFileSync(join(dir, '.ariadne', 'graph.jsonl'), nodes.map(x => JSON.stringify(x)).join('\n') + '\n')
  appendFileSync(join(dir, '.ariadne', 'log.jsonl'), JSON.stringify({ at: '2026-11-10T08:00Z', id: 'c', op: 'add', text: 'added step c Born on main' }) + '\n')
  saveGraph(dir, 'chore: main graph')
  rmSync(join(dir, '.git', 'ariadne'), { recursive: true })
  run(dir, 'sync', '--here')
  assert.equal(git(dir, 'merge', '-q', '--no-edit', 'feat').status, 0, 'no conflict on .ariadne/')
  run(dir, 'sync')
  for (const f of ['x.md', 'y.md']) writeFileSync(join(dir, f), '')
  assert.equal(run(dir, 'validate').status, 0, run(dir, 'validate').stdout)
  const all = nodesOf(dir)
  assert.equal(new Set(all.map(x => x.id)).size, all.length, 'no id twice')
  assert.equal(all.find(x => x.id === 'a').status, 'done')
  assert.ok(all.find(x => x.id === 'b').proof.some(p => p.ref === 'y.md'))
  assert.deepEqual(all.filter(x => x.title.startsWith('Born on')).map(x => x.title).sort(), ['Born on feat', 'Born on main'])
  assert.doesNotThrow(() => JSON.parse(read(dir, 'thread.json')))
})

test('the live copy starts from this checkout, never from other branches; recover brings one back when asked', () => {
  const dir = repo()
  git(dir, 'switch', '-q', '-c', 'old')
  appendFileSync(join(dir, '.ariadne', 'graph.jsonl'), JSON.stringify(n('secret', { parent: 'm', status: 'todo', at: '2026-11-12T10:00Z' })) + '\n')
  saveGraph(dir, 'chore: a copy a history rewrite would clean')
  git(dir, 'switch', '-q', 'main')
  run(dir, 'sync')
  assert.ok(!ids(dir).includes('secret'), 'an old branch never comes back by itself')
  const r = run(dir, 'recover', 'old')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /ripres/)
  assert.ok(ids(dir).includes('secret'))
})

test('sync --here makes this copy the thread, as after a history rewrite', () => {
  const dir = repo()
  run(dir, 'add', 'step', 'Private', '--what', 'To be cleaned.', '--under', 'm', '--id', 'p')
  saveGraph(dir, 'chore: graph')
  run(dir, 'sync')
  // A rewrite cleans the copy in git without ariadne: the live copy still has the node.
  git(dir, 'checkout', '-q', 'HEAD~1', '--', '.ariadne')
  assert.equal(run(dir, 'sync', '--here').status, 0)
  assert.ok(!ids(dir).includes('p'))
  run(dir, 'sync')
  assert.ok(!ids(dir).includes('p'), 'the live copy took the clean one')
})

test('sync outside a git repository does nothing and exits 0', () => {
  const r = run(project({ graph: PLAN, thread: { current: 'a' } }), 'sync')
  assert.equal(r.status, 0)
  assert.equal(r.stdout, '')
})

test('add --done records an established fact, such as a clue', () => {
  const dir = project({ graph: PLAN, thread: { current: 'a' } })
  const r = run(dir, 'add', 'point', 'Clue', '--what', 'The cache is cold.', '--done', '--file', 'log.txt')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(nodesOf(dir).at(-1).status, 'done')
})

test('saving the graph after a commit leaves the tree clean', () => {
  const dir = project({ graph: PLAN, thread: { current: 'a' } })
  git(dir, 'init', '-q')
  writeFileSync(join(dir, 'a.txt'), 'a')
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'feat: a\n\nThread: a')
  run(dir, 'sync')
  git(dir, 'add', '.ariadne')
  git(dir, 'commit', '-q', '-m', 'chore: save the graph\n\nThread: a')
  assert.equal(run(dir, 'sync').stdout, '')
  assert.equal(git(dir, 'status', '--porcelain').stdout, '')
  assert.doesNotMatch(run(dir, 'summary').stdout, /commit senza Thread/)
})

test('band prints the band rows as JSON, with the viewer port, and exits 0 even before the first plan', () => {
  const dir = project({ graph: [...GOOD, n('c', { status: 'todo', after: ['b'], review: 'confirm' })], thread: { current: 'b' } })
  const r = run(dir, 'band', '--review', '0')
  assert.equal(r.status, 0)
  const out = JSON.parse(r.stdout)
  assert.equal(out.viewer, derivedPort(realpathSync(dir)))
  assert.deepEqual(out.rows.map(row => row.kind), ['where', 'queue'])
  assert.match(out.rows[1].text, /^⏎ Da confermare 1\/1: c Title c$/)
  const bare = project()
  mkdirSync(join(bare, '.ariadne'))
  const empty = run(bare, 'band')
  assert.equal(empty.status, 0)
  assert.equal(JSON.parse(empty.stdout).rows[0].kind, 'empty')
})

test('open on a port fixed by hand and held by another server says so, exits 1 and opens nothing', async () => {
  const other = createServer((_, res) => res.end('not found')).listen(0, '127.0.0.1')
  await new Promise(resolve => other.on('listening', resolve))
  const child = spawn(process.execPath, [CLI, 'open', '--port', String(other.address().port)], { cwd: project({ graph: GOOD }) })
  let stderr = ''
  child.stderr.on('data', chunk => { stderr += chunk })
  const status = await new Promise(resolve => child.on('close', resolve))
  other.close()
  assert.equal(status, 1)
  assert.match(stderr, /occupata da un altro server/)
})

test('open with no browser to launch leaves the viewer up, exits 0 and says to open the address by hand', async () => {
  const free = createServer().listen(0, '127.0.0.1')
  await new Promise(resolve => free.on('listening', resolve))
  const port = String(free.address().port)
  free.close()
  const dir = project({ graph: GOOD })
  const viewer = spawn(process.execPath, [CLI, 'view', '--port', port], { cwd: dir })
  await new Promise(resolve => viewer.stdout.once('data', resolve))
  const r = spawnSync(process.execPath, [CLI, 'open', '--port', port], { cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: '/nonexistent' } })
  viewer.kill()
  assert.equal(r.status, 0)
  assert.match(r.stdout, new RegExp(`127\\.0\\.0\\.1:${port}/.*aprilo a mano`))
})

test('view on a project port held by another server takes a free one and saves it for band and open', async () => {
  const dir = realpathSync(project({ graph: GOOD }))
  const other = createServer((_, res) => res.end('not found')).listen(derivedPort(dir), '127.0.0.1')
  await new Promise(resolve => other.on('listening', resolve))
  const child = spawn(process.execPath, [CLI, 'view'], { cwd: dir })
  const line = await new Promise(resolve => {
    child.stdout.on('data', chunk => resolve(String(chunk)))
    child.on('close', () => resolve(''))
  })
  child.kill()
  other.close()
  const { port } = JSON.parse(readFileSync(join(dir, '.ariadne', 'local.json'), 'utf8'))
  assert.notEqual(port, derivedPort(dir))
  assert.match(line, new RegExp(`127\\.0\\.0\\.1:${port}/`))
  assert.equal(JSON.parse(run(dir, 'band').stdout).viewer, port)
})

test('a file proof in the home folder is saved as ~/, so the graph in git does not carry the local user name', () => {
  const dir = project({ graph: PLAN, thread: { current: 'a' } })
  const home = mkdtempSync(join(tmpdir(), 'ariadne-home-'))
  mkdirSync(join(home, 'notes'))
  writeFileSync(join(home, 'notes', 'report.md'), '# Report\n')
  const r = spawnSync(process.execPath, [CLI, 'fill', 'a', '--file', join(home, 'notes', 'report.md')], { cwd: dir, encoding: 'utf8', env: { ...process.env, HOME: home } })
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(nodesOf(dir).find(x => x.id === 'a').proof.at(-1), { type: 'file', ref: '~/notes/report.md' })
  assert.doesNotMatch(read(dir, 'log.jsonl'), new RegExp(home))
})

test('close with only a chat message as proof warns that no file holds the result', () => {
  const chatOnly = { proof: [{ type: 'message', ref: 'chat' }] }
  const graph = [PLAN[0], { ...PLAN[1], ...chatOnly }, { ...PLAN[2], ...chatOnly }]
  const dir = project({ graph, thread: { project: 'p', current: 'a', profile: 'standard' } })
  const r = run(dir, 'close', 'a', 'A is done.', '--message', 'chat')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stderr, /^ariadne: ⚠ a si chiude senza file né commit: dove sta il risultato\? ariadne fill a --file <percorso>\[#sezione\]\n$/)
  assert.equal(run(dir, 'close', 'b', 'B is done.', '--file', 'src/b.mjs').stderr, '')
})

test('card prints the state card with the files of each commit, and keeps the view in .ariadne/STATE.md out of git', () => {
  const dir = project({ graph: PLAN, thread: { current: 'a' } })
  git(dir, 'init', '-q')
  mkdirSync(join(dir, 'src'))
  writeFileSync(join(dir, 'src', 'a.js'), 'a')
  git(dir, 'add', 'src')
  git(dir, 'commit', '-q', '-m', 'feat: a\n\nThread: a')
  run(dir, 'sync')
  const r = run(dir, 'card')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /^# Stato del lavoro \(scheda generata da ariadne\)\nSei in: Title m › Title a \(active\)\n/)
  assert.match(r.stdout, /\n- a \[active\] Title a: a result\. · file: src\/a\.js, x\.md\n/)
  assert.match(read(dir, 'STATE.md'), /^# Stato del lavoro \(vista generata da ariadne/)
  assert.equal(read(dir, '.gitignore'), 'STATE.md\n')
  git(dir, 'add', '.')
  assert.doesNotMatch(git(dir, 'status', '--porcelain').stdout, /STATE\.md/)
})

test('every change to the graph rewrites the view', () => {
  const dir = project({ graph: PLAN, thread: { current: 'a' } })
  run(dir, 'close', 'a', 'A shipped.', '--file', 'a.md')
  assert.match(read(dir, 'STATE.md'), /\n- a \[done\] Title a: A shipped\. · file: a\.md, x\.md\n/)
})

test('card without a graph explains it and exits 0', () => {
  const r = run(project(), 'card')
  assert.equal(r.status, 0)
  assert.match(r.stdout, /nessun grafo/)
})

test('in a session the prompt hook speaks only when the summary changed since the card or its last word', () => {
  const dir = project({ graph: PLAN, thread: { current: 'a' } })
  const session = `test-${process.pid}-${Date.now()}`
  const hook = (...args) => spawnSync(process.execPath, [CLI, ...args, '--hook'], { cwd: dir, encoding: 'utf8', input: JSON.stringify({ session_id: session }) }).stdout
  assert.match(hook('card'), /^# Stato del lavoro/)
  assert.equal(hook('summary'), '')
  run(dir, 'close', 'a', 'A shipped.', '--file', 'a.md')
  assert.match(hook('summary'), /^Sei in: Title m › Title b \(active\)/)
  assert.equal(hook('summary'), '')
  assert.match(spawnSync(process.execPath, [CLI, 'summary', '--hook'], { cwd: dir, encoding: 'utf8', input: JSON.stringify({ session_id: `${session}-other` }) }).stdout, /^Sei in:/)
})

test('plan takes one --what per step, in order, for the details behind each short title', () => {
  const dir = project()
  assert.equal(run(dir, 'init').status, 0)
  assert.equal(run(dir, 'add', 'milestone', 'M1', '--what', 'Goal').status, 0)
  const plan = run(dir, 'plan', 'm1', 'Doctor', 'Ship', '--what', 'Lists the conflicting sources', '--what', 'Release it', '--ref', 'chat: approved')
  assert.equal(plan.status, 0, plan.stderr)
  const steps = readFileSync(join(dir, '.ariadne', 'graph.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(x => x.parent === 'm1')
  assert.deepEqual(steps.map(x => [x.title, x.what]), [['Doctor', 'Lists the conflicting sources'], ['Ship', 'Release it']])
  assert.notEqual(run(dir, 'plan', 'm1', 'One', '--what', 'a', '--what', 'b', '--ref', 'chat: ok').status, 0)
})

test('the summary counts neither the commits from before the thread began nor merges', () => {
  const dir = project({ graph: PLAN, thread: { current: 'a' } })
  git(dir, 'init', '-q')
  const before = { ...process.env, GIT_AUTHOR_DATE: '2026-01-01T10:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T10:00:00Z' }
  for (const m of ['one', 'two']) spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', `chore: ${m}`], { cwd: dir, env: before })
  writeFileSync(join(dir, '.ariadne', 'log.jsonl'), JSON.stringify({ at: '2026-06-01T10:00Z', id: 'a', op: 'start', text: 'started a' }) + '\n')
  assert.doesNotMatch(run(dir, 'summary').stdout, /senza Thread/)
  git(dir, 'checkout', '-q', '-b', 'side')
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'feat: side\n\nThread: a')
  git(dir, 'checkout', '-q', '-')
  git(dir, 'merge', '-q', '--no-ff', '--no-edit', 'side')
  assert.doesNotMatch(run(dir, 'summary').stdout, /senza Thread/)
})

test('from a subfolder ariadne works on the project root, and never climbs out of another git repository', () => {
  const dir = project({ graph: GOOD, thread: { current: 'b' } })
  const sub = join(dir, 'src', 'deep')
  mkdirSync(sub, { recursive: true })
  const show = run(sub, 'show', 'b')
  assert.equal(show.status, 0, show.stderr)
  assert.match(show.stdout, /Title b/)
  assert.match(run(sub, 'summary').stdout, /^Sei in: Title b \(active\)/)
  assert.equal(run(sub, 'init').status, 0)
  assert.equal(existsSync(join(sub, '.ariadne')), false)
  const inner = join(dir, 'vendor', 'lib')
  mkdirSync(inner, { recursive: true })
  git(inner, 'init', '-q')
  assert.equal(spawnSync(process.execPath, [CLI, 'summary', '--hook'], { cwd: inner, encoding: 'utf8', input: '{}' }).stdout, '')
})

test('doctor reads the Claude Code configuration of CLAUDE_CONFIG_DIR and ~/.claude, and exits 0', () => {
  const home = mkdtempSync(join(tmpdir(), 'ariadne-'))
  mkdirSync(join(home, 'profile', 'skills', 'handoff'), { recursive: true })
  writeFileSync(join(home, 'profile', 'skills', 'handoff', 'SKILL.md'), 'Rewrite STATE.md.\n')
  mkdirSync(join(home, '.claude'), { recursive: true })
  writeFileSync(join(home, '.claude', 'CLAUDE.md'), 'Next lives in STATE.md.\n')
  const dir = project({ graph: GOOD, thread: { current: 'b' } })
  const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'profile') }
  const r = spawnSync(process.execPath, [CLI, 'doctor'], { cwd: dir, encoding: 'utf8', env })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /^ariadne doctor: 2 righe in 2 file/)
  assert.match(r.stdout, /\n- ~\/profile\/skills\/handoff\/SKILL\.md:1 Rewrite STATE\.md\.\n/)
  assert.match(r.stdout, /\n- ~\/\.claude\/CLAUDE\.md:1 Next lives in STATE\.md\.\n/)
})

test('migrate --apply writes the nodes, moves the files into the archive with git mv and keeps what it needs to undo', () => {
  const dir = project()
  git(dir, 'init', '-q')
  run(dir, 'init')
  writeFileSync(join(dir, 'STATE.md'), '## Milestone\nShip it.\n\n## Next\n1. Write docs\n\n## Open decisions and risks\n- Decide the host?\n- Never run `rf migrate`.\n')
  writeFileSync(join(dir, 'LOG.md'), '- 2026-10-01 · Started · abc1234\n')
  git(dir, 'add', 'STATE.md', 'LOG.md')
  git(dir, 'commit', '-q', '-m', 'chore: state')
  const env = { ...process.env, ARIADNE_NOW: '2026-11-17T10:00Z' }
  const r = spawnSync(process.execPath, [CLI, 'migrate', '--apply'], { cwd: dir, encoding: 'utf8', env })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /STATE\.md → \.ariadne\/archive\/STATE-2026-11-17\.md/)
  assert.match(r.stdout, /migrate --undo/)
  assert.match(r.stdout, /CLAUDE\.md o docs\/.*\n- Open decisions and risks/s)
  assert.equal(existsSync(join(dir, 'STATE.md')), false)
  assert.equal(readFileSync(join(dir, '.ariadne', 'archive', 'LOG-2026-11-17.md'), 'utf8'), '- 2026-10-01 · Started · abc1234\n')
  assert.match(git(dir, 'status', '--short').stdout, /^R {2}STATE\.md -> \.ariadne\/archive\/STATE-2026-11-17\.md$/m)
  const nodes = readFileSync(join(dir, '.ariadne', 'graph.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
  assert.deepEqual(nodes.map(n => n.kind), ['milestone', 'step', 'step', 'decision'])
  const saved = JSON.parse(readFileSync(join(dir, '.ariadne', 'archive', 'migration.json'), 'utf8'))
  assert.deepEqual([saved.graph, saved.archive.length], ['', 2])
  assert.equal(run(dir, 'validate').status, 0, run(dir, 'validate').stderr)
  assert.equal(run(dir, 'migrate', '--apply').status, 1)
})

test('migrate --apply moves a file git does not track with a plain rename', () => {
  const dir = project()
  git(dir, 'init', '-q')
  run(dir, 'init')
  writeFileSync(join(dir, 'LOG.md'), '- 2026-10-01 · Started\n')
  assert.equal(run(dir, 'migrate', '--apply').status, 0)
  assert.equal(existsSync(join(dir, 'LOG.md')), false)
  assert.equal(readdirSync(join(dir, '.ariadne', 'archive')).filter(f => f.startsWith('LOG-')).length, 1)
})

test('migrate --undo puts the files and the graph back, once, and only while the graph is as the migration left it', () => {
  const setup = () => {
    const dir = project()
    git(dir, 'init', '-q')
    run(dir, 'init')
    writeFileSync(join(dir, 'STATE.md'), '## Next\n1. Write docs\n')
    writeFileSync(join(dir, 'LOG.md'), '- 2026-10-01 · Started\n')
    git(dir, 'add', 'STATE.md', 'LOG.md')
    git(dir, 'commit', '-q', '-m', 'chore: state')
    assert.equal(run(dir, 'migrate', '--apply').status, 0)
    return dir
  }
  const dir = setup()
  const r = run(dir, 'migrate', '--undo')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /annullata/)
  assert.equal(readFileSync(join(dir, 'STATE.md'), 'utf8'), '## Next\n1. Write docs\n')
  assert.equal(git(dir, 'status', '--short', 'STATE.md', 'LOG.md', '.ariadne/archive').stdout, '')
  assert.deepEqual(['graph.jsonl', 'thread.json', 'log.jsonl', 'archive/migration.json'].map(f => existsSync(join(dir, '.ariadne', f))), [false, false, false, false])
  assert.equal(run(dir, 'migrate', '--undo').status, 1)

  const changed = setup()
  run(changed, 'add', 'risk', 'Late', '--what', 'Added after.', '--under', 'm1')
  const refused = run(changed, 'migrate', '--undo')
  assert.equal(refused.status, 1)
  assert.match(refused.stderr, /cambiato dopo la migrazione/)
  assert.equal(existsSync(join(changed, 'STATE.md')), false)
})

test('export writes STATE.md and LOG.md from the thread, and never over a hand-written one', () => {
  const dir = project({ graph: [n('m1', { kind: 'milestone', title: 'Ship', status: 'active', confirmed: { at: AT, ref: 'chat' } }), n('a', { parent: 'm1', status: 'active' })], thread: { current: 'a' } })
  const r = run(dir, 'export')
  assert.equal(r.status, 0, r.stderr)
  assert.match(readFileSync(join(dir, 'STATE.md'), 'utf8'), /^<!-- generated by ariadne[^\n]*\n# State — .*\n[\s\S]*1\. a Title a/)
  assert.match(readFileSync(join(dir, 'LOG.md'), 'utf8'), /^<!-- generated by ariadne/)
  assert.equal(run(dir, 'export').status, 0)
  assert.doesNotMatch(run(dir, 'init').stdout, /STATE\.md/)
  assert.match(run(dir, 'migrate').stderr, /niente da migrare/)
  const mine = project({ graph: GOOD, thread: { current: 'b' } })
  writeFileSync(join(mine, 'STATE.md'), '# State — mine\n')
  const refused = run(mine, 'export')
  assert.equal(refused.status, 1)
  assert.match(refused.stderr, /STATE\.md.*a mano.*ariadne migrate/)
  assert.equal(readFileSync(join(mine, 'STATE.md'), 'utf8'), '# State — mine\n')
  assert.equal(run(mine, 'export', '--always').status, 1)
  assert.equal(existsSync(join(mine, '.ariadne', 'config.json')), false)
})

test('export --always keeps STATE.md in step with every change, until --off', () => {
  const dir = project({ graph: [n('m1', { kind: 'milestone', title: 'Ship', status: 'active', confirmed: { at: AT, ref: 'chat' } }), n('a', { parent: 'm1', status: 'active' })], thread: { current: 'a' } })
  assert.equal(run(dir, 'export', '--always').status, 0)
  run(dir, 'add', 'risk', 'Keys expire', '--what', 'Bedrock 403.', '--under', 'a')
  assert.match(readFileSync(join(dir, 'STATE.md'), 'utf8'), /Rischio a\.1 Keys expire/)
  assert.equal(run(dir, 'export', '--off').status, 0)
  run(dir, 'add', 'risk', 'Later', '--what', 'Not exported.', '--under', 'a')
  assert.doesNotMatch(readFileSync(join(dir, 'STATE.md'), 'utf8'), /Later/)
})

test('fill and close warn when what they record lives only in the chat', () => {
  const dir = project({ graph: GOOD, thread: { current: 'b' } })
  const bare = run(dir, 'fill', 'b', '--message', 'chat 2026-11-17')
  assert.equal(bare.status, 0, bare.stderr)
  assert.match(bare.stderr, /⚠ b rimanda alla chat \(chat 2026-11-17\)/)
  assert.match(run(dir, 'close', 'b', 'Steps as agreed in chat.', '--file', 'x.md').stderr, /⚠ b rimanda alla chat \(what\)/)
  assert.doesNotMatch(run(dir, 'fill', 'a', '--message', 'chat 2026-11-17: use GitHub').stderr, /rimanda alla chat/)
})

test('check --clear says what a /clear would lose, and that it is safe when nothing is', () => {
  const dir = project({ graph: GOOD, thread: { current: 'b' } })
  git(dir, 'init', '-q')
  git(dir, 'add', '.')
  git(dir, 'commit', '-q', '-m', 'chore: start')
  const safe = run(dir, 'check', '--clear')
  assert.equal(safe.status, 0, safe.stderr)
  assert.match(safe.stdout, /puoi fare \/clear/)
  writeFileSync(join(dir, 'notes.md'), 'x\n')
  run(dir, 'fill', 'b', '--what', 'Steps as agreed in chat.')
  const r = run(dir, 'check', '--clear')
  assert.match(r.stdout, /Non committato: .*notes\.md/)
  assert.match(r.stdout, /Solo in chat: b \(what\)/)
})

test('comment is yours and answer is the agent\'s; the card shows the comment until it is answered', () => {
  const dir = project({ graph: GOOD, thread: { current: 'b' } })
  assert.equal(run(dir, 'comment', 'b', 'Why now?').status, 0)
  const node = () => readFileSync(join(dir, '.ariadne', 'graph.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)).find(x => x.id === 'b')
  assert.equal(node().comments[0].text, 'Why now?')
  assert.match(JSON.parse(readFileSync(join(dir, '.ariadne', 'log.jsonl'), 'utf8').trim().split('\n').at(-1)).text, /commento su b/)
  assert.match(run(dir, 'card').stdout, /## Commenti da leggere\n- b Title b: «Why now\?»/)
  assert.equal(run(dir, 'answer', 'b', 'Because a is done.').status, 0)
  assert.doesNotMatch(run(dir, 'card').stdout, /Commenti da leggere/)
})

test('each session keeps its own current node; a new one is told the position belongs to a session still open', () => {
  // Enfinity, 18/11: a Power BI chat got the card of the video session running beside it.
  const dir = project({ graph: [...PLAN, n('c', { parent: 'm', status: 'todo', after: ['b'] })], thread: { current: 'a' } })
  const env = { ...process.env, ARIADNE_HOME: join(dir, 'home') }
  const as = (sid, ...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env: { ...env, CLAUDE_CODE_SESSION_ID: sid } })
  const hook = (sid, ...args) => spawnSync(process.execPath, [CLI, ...args, '--hook'], { cwd: dir, encoding: 'utf8', env, input: JSON.stringify({ session_id: sid }) })
  const sid = `${Date.now()}`
  hook(`A${sid}`, 'card')
  as(`A${sid}`, 'start', 'b')
  const fresh = hook(`B${sid}`, 'card')
  assert.match(fresh.stdout, /Sei in: .*Title b/)
  assert.match(fresh.stdout, /\nLa posizione è della sessione ancora aperta .*: se lavori su altro, ariadne start <id>\n/)
  as(`B${sid}`, 'start', 'c')
  assert.match(as(`A${sid}`, 'card').stdout, /Sei in: .*Title b \(active\)/)
  assert.match(as(`B${sid}`, 'card').stdout, /Sei in: .*Title c \(active\)/)
  assert.doesNotMatch(as(`B${sid}`, 'card').stdout, /sessione ancora aperta/)
  assert.match(read(dir, '.gitignore'), /sessions\.json/)
  // After /clear the old session has ended: the next one takes the position without the warning.
  hook(`B${sid}`, 'leave')
  hook(`A${sid}`, 'leave')
  assert.doesNotMatch(hook(`C${sid}`, 'card').stdout, /sessione ancora aperta/)
})

// LaMarzocco, 02/12: milestone A finished with the position on it, B next; after /clear the agent worked on
// B with fill, never ran start, and card, band and check --clear all kept saying A.
test('a position left on a finished milestone is none: card, fill, band and check --clear point to the work', () => {
  const graph = [
    n('a', { kind: 'milestone', title: 'A Clienti', status: 'active', confirmed: { at: AT, ref: 'chat' } }),
    n('a.1', { parent: 'a' }),
    n('b', { kind: 'milestone', title: 'B Terragrunt', status: 'todo', after: ['a'], confirmed: { at: AT, ref: 'chat' } }),
    n('b.1', { parent: 'b', status: 'todo' }),
    n('b.2', { parent: 'b', status: 'todo', after: ['b.1'] }),
  ]
  const dir = project({ graph, thread: { current: 'a' } })
  writeFileSync(join(dir, '.ariadne', 'sessions.json'), JSON.stringify({ last: 'old', sessions: { old: { current: 'a', at: AT } } }))
  const env = { ...process.env, ARIADNE_HOME: join(dir, 'home'), CLAUDE_CODE_SESSION_ID: 'new' }
  const as = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', env })
  const card = spawnSync(process.execPath, [CLI, 'card', '--hook'], { cwd: dir, encoding: 'utf8', env, input: JSON.stringify({ session_id: 'new' }) }).stdout
  assert.match(card, /\nSei in: nessun passo aperto \(chiuso: A Clienti\) · per continuare: start b\.1\n/)
  assert.doesNotMatch(card, /\(active\)|un'altra sessione|sessione ancora aperta/)
  const fill = as('fill', 'b.1', '--message', 'chat 2026-12-02: la migrazione parte dai moduli di rete')
  assert.equal(fill.status, 0, fill.stderr)
  assert.match(fill.stderr, /b\.1 è fuori dalla posizione \(nessuna\): se ci lavori, ariadne start b\.1/)
  assert.match(as('check', '--clear').stdout, /chiuso: start b\.1/)
  assert.match(JSON.parse(as('band').stdout).rows[0].current, /nessun passo aperto/)
  assert.equal(as('start', 'b.1').status, 0)
  assert.match(as('card').stdout, /Sei in: B Terragrunt › Title b\.1 \(active\)/)
  assert.doesNotMatch(as('fill', 'b.1', '--message', 'chat 2026-12-02: moduli di rete fatti').stderr, /fuori dalla posizione/)
})

test('a command from a session that no hook ever reached warns that the plugin may not be loaded', () => {
  const dir = project({ graph: PLAN, thread: { current: 'a' } })
  const sid = `lost-${Date.now()}`
  const env = { ...process.env, CLAUDE_CODE_SESSION_ID: sid }
  const r = spawnSync(process.execPath, [CLI, 'start', 'b'], { cwd: dir, encoding: 'utf8', env })
  assert.equal(r.status, 0)
  assert.match(r.stderr, /plugin/)
  spawnSync(process.execPath, [CLI, 'card', '--hook'], { cwd: dir, encoding: 'utf8', env, input: JSON.stringify({ session_id: sid }) })
  assert.doesNotMatch(spawnSync(process.execPath, [CLI, 'start', 'b'], { cwd: dir, encoding: 'utf8', env }).stderr, /plugin/)
})

test('move --after "" drops the order a node had under the same parent', () => {
  const dir = project({ graph: [n('m', { kind: 'milestone', title: 'M', status: 'active', confirmed: { at: AT, ref: 'chat' } }), n('a', { parent: 'm' }), n('b', { parent: 'm', status: 'todo', after: ['a'] })], thread: { current: 'm' } })
  const r = run(dir, 'move', 'b', 'm', '--after', '')
  assert.equal(r.status, 0, r.stderr)
  const b = readFileSync(join(dir, '.ariadne', 'graph.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).find(x => x.id === 'b')
  assert.equal(b.after, undefined)
})

test('hooks do nothing inside a subagent or under .claude/worktrees: only the orchestrating session keeps the thread', () => {
  const dir = project({ graph: GOOD, thread: { current: 'b' } })
  const worktree = join(dir, '.claude', 'worktrees', 'w')
  mkdirSync(join(worktree, '.ariadne'), { recursive: true })
  writeFileSync(join(worktree, '.ariadne', 'graph.jsonl'), GOOD.map(x => JSON.stringify(x)).join('\n') + '\n')
  writeFileSync(join(worktree, '.ariadne', 'thread.json'), JSON.stringify({ current: 'b' }))
  const hook = (cwd, input, command = 'summary') => spawnSync(process.execPath, [CLI, command, '--hook'], { cwd, encoding: 'utf8', input: JSON.stringify(input) })
  // control: the same hook speaks in the main session
  assert.match(hook(dir, { session_id: 's' }).stdout, /Sei in: Title b/)
  // a subagent is told apart by agent_id in the hook input
  for (const command of ['summary', 'card', 'check', 'keep']) {
    assert.equal(hook(dir, { session_id: `sub-${command}`, agent_id: 'sub1', agent_type: 'implementer' }, command).stdout, '', command)
  }
  // a session whose folder is under .claude/worktrees stays silent too
  assert.equal(hook(worktree, { session_id: 's2' }).stdout, '')
  assert.equal(hook(worktree, { session_id: 's3' }, 'card').stdout, '')
  // the folder may also come from the hook input rather than the process cwd
  assert.equal(hook(dir, { session_id: 's4', cwd: worktree }).stdout, '')
})

test('sync leaves the thread of an agent worktree alone, from the session start in it and from a git command aimed at it', () => {
  const dir = project({ graph: PLAN, thread: { current: 'a' } })
  const worktree = join(dir, '.claude', 'worktrees', 'w')
  mkdirSync(join(worktree, '.ariadne'), { recursive: true })
  writeFileSync(join(worktree, '.ariadne', 'graph.jsonl'), PLAN.map(x => JSON.stringify(x)).join('\n') + '\n')
  writeFileSync(join(worktree, '.ariadne', 'thread.json'), JSON.stringify({ current: 'a' }))
  git(worktree, 'init', '-q')
  git(worktree, 'commit', '-q', '--allow-empty', '-m', 'feat: a\n\nThread: a done: A shipped.')
  const before = read(worktree, 'graph.jsonl')
  // SessionStart and UserPromptSubmit run a plain `sync` in the session folder
  assert.equal(run(worktree, 'sync').stdout, '')
  // the orchestrator's PostToolUse hook, after `git -C <worktree> commit`
  const r = spawnSync(process.execPath, [CLI, 'sync', '--hook'], { cwd: dir, encoding: 'utf8', input: JSON.stringify({ cwd: dir, tool_name: 'Bash', tool_input: { command: `git -C ${worktree} commit -m x` } }) })
  assert.equal(r.stdout, '')
  assert.equal(read(worktree, 'graph.jsonl'), before)
})

test('the prompt summary tells the agent once what the person did from the band since the last prompt', () => {
  const dir = project({ graph: PLAN, thread: { current: 'a' } })
  const session = `band-${process.pid}-${Date.now()}`
  const say = () => spawnSync(process.execPath, [CLI, 'summary', '--hook'], { cwd: dir, encoding: 'utf8', input: JSON.stringify({ session_id: session }) }).stdout
  assert.doesNotMatch(say(), /Dalla banda/)
  run(dir, 'move', 'b', 'm')
  assert.match(say(), /Dalla banda, dopo il tuo ultimo messaggio: .*b/)
  assert.doesNotMatch(say(), /Dalla banda/)
})

test('after a rebuilt graph, the hook holds back a live copy much larger than this one and says how to choose', () => {
  const dir = repo()
  run(dir, 'sync')
  const ops = join(dir, 'ops.json')
  writeFileSync(ops, JSON.stringify(Array.from({ length: 25 }, (_, i) => ({ op: 'add', node: { kind: 'step', title: `Old ${i}`, what: 'From before the rebuild.', parent: 'm' } }))))
  assert.equal(run(dir, 'apply', ops).status, 0)
  rmSync(ops)
  saveGraph(dir, 'chore: big graph')
  run(dir, 'sync')
  // Rebuilt by hand and committed, without telling ariadne: the live copy still holds the old nodes.
  git(dir, 'checkout', '-q', 'HEAD~1', '--', '.ariadne')
  saveGraph(dir, 'chore: rebuilt graph')
  const hook = spawnSync(process.execPath, [CLI, 'sync', '--hook'], { cwd: dir, encoding: 'utf8', input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git commit -m x' } }) })
  assert.match(JSON.parse(hook.stdout).hookSpecificOutput.additionalContext, /25 nodi.*sync --here.*ariadne sync --take/s)
  // The prompt hooks run a plain sync: it holds back too.
  run(dir, 'sync')
  assert.deepEqual(ids(dir), ['m', 'a', 'b'], 'nothing came back by itself')
  run(dir, 'sync', '--take')
  assert.equal(ids(dir).length, 28, 'asked by hand, they come back')
})

const OKAY = { at: AT, ref: 'chat' }
const DUPES = [
  n('m1', { kind: 'milestone', title: 'Ship it', status: 'active', confirmed: OKAY }),
  n('m2', { kind: 'milestone', title: 'ship it!', status: 'todo', confirmed: OKAY }),
  n('m2.1', { parent: 'm2', status: 'todo', title: 'Write docs' }),
  n('n.1', { kind: 'decision', title: 'Which  HOST?', status: 'todo' }),
  n('n.2', { kind: 'decision', title: 'which host', status: 'todo', what: 'Reworded.' }),
  n('n.3', { kind: 'decision', title: 'Which host?', status: 'done' }),
  n('n.4', { kind: 'step', title: 'Loose step', status: 'todo' }),
  n('n.5', { kind: 'step', title: 'Another loose step', status: 'todo' }),
]
const DUPES_LOG = [
  { at: AT, id: 'm1', op: 'start', text: 'started m1' },
  { at: AT, id: 'n.4', op: 'add', text: 'added n.4' },
]
const dupes = () => {
  const dir = project({ graph: DUPES, thread: { current: 'm1' } })
  writeFileSync(join(dir, 'x.md'), '# X\n')
  writeFileSync(join(dir, '.ariadne', 'log.jsonl'), DUPES_LOG.map(l => JSON.stringify(l)).join('\n') + '\n')
  return dir
}

test('dedupe lists the numbered groups, the nodes without a milestone and how to apply, and writes nothing', () => {
  const dir = dupes()
  const graph = read(dir, 'graph.jsonl')
  const r = run(dir, 'dedupe')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /^1\. milestone ×2 «Ship it» → tiene m1\n2\. decision ×3 «Which host\?» → tiene n\.3\n/)
  assert.match(r.stdout, /2 gruppi · 3 nodi da sostituire · milestone 2 → 1/)
  assert.match(r.stdout, /senza milestone: 3 nodi.*\n.*m1.*1.*n\.4/)
  assert.match(r.stdout, /ariadne dedupe --apply/)
  assert.equal(read(dir, 'graph.jsonl'), graph)
  assert.equal(read(dir, 'log.jsonl').trimEnd().split('\n').length, DUPES_LOG.length)
})

test('dedupe --apply replaces the duplicates by their survivor as yours, moves the children, deletes nothing', () => {
  const dir = dupes()
  const r = run(dir, 'dedupe', '--apply')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /sostituiti 3 nodi.*spostati 1/)
  const nodes = nodesOf(dir)
  const by = id => nodes.find(x => x.id === id)
  assert.equal(nodes.length, DUPES.length)
  assert.deepEqual([by('m2').status, by('m2').replaced_by, by('m2.1').parent], ['replaced', 'm1', 'm1'])
  assert.deepEqual([by('n.1').replaced_by, by('n.2').replaced_by, by('n.3').status], ['n.3', 'n.3', 'done'])
  assert.equal(run(dir, 'validate').status, 0, run(dir, 'validate').stderr)
  const log = read(dir, 'log.jsonl').trimEnd().split('\n').map(l => JSON.parse(l))
  assert.ok(log.filter(l => l.op === 'replace').every(l => l.by === 'user'))
  assert.match(run(dir, 'dedupe').stdout, /nessun duplicato/)
})

test('dedupe --apply 2 applies only the numbered groups', () => {
  const dir = dupes()
  assert.equal(run(dir, 'dedupe', '--apply', '2').status, 0)
  const nodes = nodesOf(dir)
  assert.deepEqual(nodes.filter(x => x.status === 'replaced').map(x => x.id), ['n.1', 'n.2'])
})

test('dedupe --apply with a number that is not in the proposal changes nothing and exits 2', () => {
  const dir = dupes()
  const graph = read(dir, 'graph.jsonl')
  for (const pick of ['3', '1,x', '0']) {
    const r = run(dir, 'dedupe', '--apply', pick)
    assert.equal(r.status, 2, pick)
    assert.match(r.stderr, /gruppi 1-2/)
  }
  assert.equal(read(dir, 'graph.jsonl'), graph)
})

test('dedupe speaks English when the language is English, and the usage text lists it', () => {
  const dir = dupes()
  const r = spawnSync(process.execPath, [CLI, 'dedupe'], { cwd: dir, encoding: 'utf8', env: { ...process.env, ARIADNE_LANG: 'en' } })
  assert.match(r.stdout, /^1\. milestone ×2 «Ship it» → keeps m1\n/)
  assert.match(r.stdout, /2 groups · 3 nodes to replace · milestones 2 → 1/)
  assert.match(run(dir, 'nothing').stderr, /dedupe/)
})

test('a project copied inside another repository never writes that repository\'s live copy', () => {
  const dir = repo()
  run(dir, 'sync')
  const live = () => readFileSync(join(dir, '.git', 'ariadne', 'graph.jsonl'), 'utf8')
  const before = live()
  const nested = join(dir, 'tmp', 'copy')
  mkdirSync(join(nested, '.ariadne'), { recursive: true })
  writeFileSync(join(nested, '.ariadne', 'graph.jsonl'), JSON.stringify(n('z', { kind: 'milestone', title: 'Synthetic', status: 'todo' })) + '\n')
  run(nested, 'sync')
  run(nested, 'add', 'step', 'More', '--what', 'Synthetic.', '--under', 'z')
  assert.equal(live(), before)
})
