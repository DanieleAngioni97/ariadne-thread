// PreToolUse hook on Bash: refuses an `ariadne` command that an MCP tool does, and names the tool,
// so the agent records through the tools and the chat gets one line instead of a command's output.
// Commands with no tool (init, migrate, open, recover, sync…), tests and git pass untouched.

import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const TOOL = {
  plan: 'plan', start: 'start', close: 'done', add: 'add', answer: 'answer', show: 'show', why: 'show',
  fill: 'change', wait: 'change', pause: 'change', defer: 'change', replace: 'change',
  move: 'correct', undo: 'correct', confirm: 'correct', reject: 'correct',
}

/** The MCP tool that does what `command` runs through ariadne, or null when it may run. */
export function toolFor(command) {
  for (const part of command.split(/&&|\|\||;|\|/)) {
    const words = part.trim().split(/\s+/)
    const at = words[0] === 'ariadne' ? 1 : words[0] === 'node' && /(^|\/)bin\/ariadne\.mjs$/.test(words[1] ?? '') ? 2 : -1
    if (at < 0) continue
    const sub = words[at]
    if (sub === 'check' && words.includes('--clear')) return 'check'
    if (sub === 'add' && words.includes('--after')) continue
    if (TOOL[sub]) return TOOL[sub]
  }
  return null
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  let command = ''
  try { command = JSON.parse(readFileSync(0, 'utf8')).tool_input?.command ?? '' } catch {}
  const tool = toolFor(command)
  if (tool) {
    console.log(JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: `ariadne: use the MCP tool \`${tool}\` instead of ariadne in Bash. Tools missing? Ask the user to run /reload-plugins.`,
      },
    }))
  }
}
