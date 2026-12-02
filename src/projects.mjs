// The projects ariadne follows on this machine, for the shared viewer (m7.3): one registry outside
// every repo, ~/.ariadne/projects.json, or $ARIADNE_HOME/projects.json when set.
// Each entry: { id, root, name, seen }. The id is stable once given, usable in a URL and as an ariadne id.

import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'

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

const slug = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'project'

/**
 * Records the project in `root` as seen `at`; returns its entry, or null when a temporary folder would
 * go in the real registry. `home` is the registry folder, ARIADNE_HOME or ~/.ariadne by default.
 */
export function register(root, { home, at }) {
  const chosen = home ?? process.env.ARIADNE_HOME
  if (!chosen && isTemporary(root)) return null
  const dir = chosen || defaultHome()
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
  write(dir, projects)
  return entry
}

/** Every registered project, `missing` when its folder or its .ariadne/ is gone. */
export function listProjects({ home } = {}) {
  return read(home ?? defaultHome()).map(p => ({ ...p, missing: !existsSync(join(p.root, '.ariadne')) }))
}
