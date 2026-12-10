// The folders a shell command works in, so a hook records in the repository the command touched. Pure.

import { isAbsolute, resolve } from 'node:path'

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
