// Whether a newer ariadne waits in the marketplace clone: Claude Code keeps the marketplace in
// <config>/plugins/marketplaces/<name>/ and the plugin it installed in its cache, so the two can differ.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { words } from './i18n.mjs'

const say = words({
  en: { update: (installed, available) => `ariadne ${installed} is installed, ${available} is available: /plugin → Installed → ariadne → Update, then restart Claude Code (auto-update: see the README, Install)` },
  it: { update: (installed, available) => `ariadne ${installed} è installato, è disponibile la ${available}: /plugin → Installed → ariadne → Update, poi riavvia Claude Code (aggiornamento automatico: README, Install)` },
})

const parts = v => String(v).split(/[.-]/).slice(0, 3).map(Number)

/** Whether version `a` comes after `b`; false when either is missing. */
export function newer(a, b) {
  if (!a || !b) return false
  const [x, y] = [parts(a), parts(b)]
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0)
  return false
}

const readJson = file => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null } }

/** The version of ariadne in the marketplace clone under `config` (Claude Code's config folder); null if none. */
export function availableVersion(config) {
  const root = join(config, 'plugins', 'marketplaces')
  let names = []
  try { names = readdirSync(root) } catch { return null }
  for (const name of names) {
    const meta = join(root, name, '.claude-plugin')
    if (!readJson(join(meta, 'marketplace.json'))?.plugins?.some(p => p.name === 'ariadne')) continue
    const version = readJson(join(meta, 'plugin.json'))?.version
    if (version) return version
  }
  return null
}

/** The line for the card when the installed version is older than the available one, else null. */
export function updateNote(installed, available) {
  return newer(available, installed) ? say('update', installed, available) : null
}
