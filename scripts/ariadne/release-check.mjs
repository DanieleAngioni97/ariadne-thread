#!/usr/bin/env node
// Whether main gets new plugin code without a new version. Claude Code copies a plugin again only
// when its version changes: code pushed under the same version never reaches anyone who installed it.
//   node scripts/ariadne/release-check.mjs <base> [<head>]
// Exits 1 when files an install runs changed between base and head and plugin.json kept its version.

import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const MANIFEST = '.claude-plugin/plugin.json'
const SHIPPED = ['bin/', 'src/', 'hooks/', 'mcp/', 'skills/', 'commands/', 'viewer/', 'types/', '.claude-plugin/', '.mcp.json']

/** Whether an install copies and runs `file`: tests, docs, the evaluation and the thread stay out. */
export const shipped = file => SHIPPED.some(p => file === p || file.startsWith(p)) && !/\.test\.[mc]?[jt]sx?$/.test(file)

/** Whether shipped files changed while the version stayed the same. */
export const missingBump = (files, before, after) => before === after && files.some(shipped)

const git = (...args) => {
  const r = spawnSync('git', args, { encoding: 'utf8' })
  return r.status === 0 ? r.stdout : null
}
const versionAt = rev => { try { return JSON.parse(git('show', `${rev}:${MANIFEST}`)).version } catch { return null } }

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [base, head = 'HEAD'] = process.argv.slice(2)
  // No base (a new branch) or one this clone lacks: nothing to compare.
  if (!base || /^0+$/.test(base) || git('cat-file', '-e', `${base}^{commit}`) === null) process.exit(0)
  const files = git('diff', '--name-only', base, head)?.split('\n').filter(Boolean) ?? []
  const [before, after] = [versionAt(base), versionAt(head)]
  if (missingBump(files, before, after)) {
    console.error(`ariadne: plugin code changed but the version is still ${after}: installs keep the old copy.\nRelease with scripts/release.sh <x.y.z> instead of merging to main by hand.`)
    process.exit(1)
  }
}
