// The projects ariadne follows on this machine, for the shared viewer: one registry outside
// every repo, ~/.ariadne/projects.json, or $ARIADNE_HOME/projects.json when set.
// Each entry: { id, root, name, seen, sessions }. The id is stable once given, usable in a URL and as an ariadne id.
// `sessions` maps each open Claude Code session to its last sign of life, so the viewer knows which projects are live.

import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import { makeGraph, parse, position } from './graph.mjs'

const defaultHome = () => process.env.ARIADNE_HOME || join(homedir(), '.ariadne')
const fileOf = home => join(home, 'projects.json')

const real = path => {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}
// Throwaway folders (tests, quick tries) stay out of the real registry; a registry you choose takes them.
const TEMPORARY = [real(tmpdir()) + '/', '/tmp/', '/private/tmp/']
const isTemporary = root => TEMPORARY.some(t => (real(root) + '/').startsWith(t))

function read(home) {
  try {
    const data = JSON.parse(readFileSync(fileOf(home), 'utf8'))
    return Array.isArray(data.projects) ? data.projects : []
  } catch {
    return []
  }
}

function write(home, projects) {
  mkdirSync(home, { recursive: true })
  const file = fileOf(home)
  writeFileSync(`${file}.tmp`, JSON.stringify({ projects }, null, 2) + '\n')
  renameSync(`${file}.tmp`, file)
}

// A session that ended without saying so (a crash, a closed terminal) stops counting after this long.
const STALE_MS = 8 * 60 * 60 * 1000
const fresh = (sessions, now) => Object.fromEntries(Object.entries(sessions ?? {}).filter(([, at]) => Date.parse(now) - Date.parse(at) <= STALE_MS))

const slug = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'project'

const dirOf = (root, home) => {
  const chosen = home ?? process.env.ARIADNE_HOME
  return !chosen && isTemporary(root) ? null : chosen || defaultHome()
}

/**
 * Records the project in `root` as seen `at`, and `session` as open in it when given; returns its entry,
 * or null when a temporary folder would go in the real registry. `home` is the registry folder,
 * ARIADNE_HOME or ~/.ariadne by default.
 */
export function register(root, { home, at, session }) {
  const dir = dirOf(root, home)
  if (!dir) return null
  const projects = read(dir)
  let entry = projects.find(p => p.root === root)
  if (entry) entry.seen = at
  else {
    const base = slug(basename(root))
    const taken = new Set(projects.map(p => p.id))
    let id = base
    for (let k = 2; taken.has(id); k++) id = `${base}-${k}`
    entry = { id, root, name: basename(root), seen: at }
    projects.push(entry)
  }
  const sessions = fresh({ ...entry.sessions, ...(session ? { [session]: at } : {}) }, at)
  if (Object.keys(sessions).length) entry.sessions = sessions
  else delete entry.sessions
  write(dir, projects)
  return entry
}

/** The Claude Code `session` in `root` has ended: the project stays registered, no longer live through it. */
export function leave(root, session, { home } = {}) {
  const dir = dirOf(root, home)
  if (!dir) return
  const projects = read(dir)
  const entry = projects.find(p => p.root === root)
  if (!entry?.sessions?.[session]) return
  delete entry.sessions[session]
  if (!Object.keys(entry.sessions).length) delete entry.sessions
  write(dir, projects)
}

/**
 * The ids of the Claude Code sessions open in `root`, or null when the project is not registered, so
 * nothing is known of them (`now` is the time to judge by, the clock by default).
 */
export function openSessions(root, { home, now = new Date().toISOString() } = {}) {
  const dir = dirOf(root, home)
  const entry = dir && read(dir).find(p => p.root === root)
  return entry ? Object.keys(fresh(entry.sessions, now)) : null
}

/**
 * Every registered project, `missing` when its folder or its .ariadne/ is gone, `live` while a Claude Code
 * session is open in it (`now` is the time to judge by, the clock by default).
 */
export function listProjects({ home, now = new Date().toISOString() } = {}) {
  return read(home ?? defaultHome()).map(({ sessions, ...p }) => ({
    ...p, missing: !existsSync(join(p.root, '.ariadne')), live: Object.keys(fresh(sessions, now)).length > 0,
  }))
}

/**
 * Where a project stands, for its card in the index of the shared viewer: its milestone and
 * current step, how many nodes wait for your confirmation, the time of the last change in its log.
 */
export function overview(root) {
  const read = name => {
    try {
      return readFileSync(join(root, '.ariadne', name), 'utf8')
    } catch {
      return ''
    }
  }
  const nodes = parse(read('graph.jsonl'))
  const g = makeGraph(nodes)
  let at = null
  try {
    at = JSON.parse(read('thread.json')).current ?? null
  } catch {}
  // A position on a closed node is none, as in the card.
  const here = g.get(position(nodes, at).current) ?? null
  const outward = here ? [here.id, ...g.containers(here.id)] : []
  const milestone = outward.map(g.get).find(n => n.kind === 'milestone') ?? (outward.length ? g.get(outward.at(-1)) : null)
  let last = null
  try {
    last = JSON.parse(read('log.jsonl').trimEnd().split('\n').at(-1)).at ?? null
  } catch {}
  const brief = n => (n ? { id: n.id, title: n.title } : null)
  return { milestone: brief(milestone), current: brief(here), toConfirm: nodes.filter(n => n.review).length, last }
}
