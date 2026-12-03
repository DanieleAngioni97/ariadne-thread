// When the keeper runs and how it is called: the end-of-turn hook hands the raw facts to a small model
// in the background, so the main session never spends a command or a line of chat on the thread. Pure.

// A question alone changes nothing on the thread; work, a request or an answer may.
const QUESTION = /\?\s*$/
export const EVERY = 5

/** Whether the turns since the last run are worth a run now: any of them did work or asked for it, five
 * piled up, or the session is ending (`flush`). */
export function worthRunning(turns, { flush = false, every = EVERY } = {}) {
  if (turns.length === 0) return false
  if (flush || turns.length >= every) return true
  return turns.some(t => t.commands.length || t.written.length || t.asked.length || !QUESTION.test(t.prompt))
}

/** What the model reads: the rules first (the same for every run, so they stay cached), then the project and its facts. */
export function keeperInput({ rules, root, facts }) {
  return `${rules}\n\n# The project\n\n${root}\n\nThe turns may cover work on other repositories too: record only what concerns this project.\n\n${facts}`
}

/** The arguments of `claude` for one run: headless, no tools, no hooks (so it cannot call itself), nothing saved. */
export function claudeArgs({ model }) {
  return ['-p', '--model', model, '--tools', '', '--settings', JSON.stringify({ disableAllHooks: true }),
    '--strict-mcp-config', '--no-session-persistence', '--output-format', 'json']
}

/** The reply's text, cost ($) and time (ms) from `claude -p --output-format json`, or `{ error }`. */
export function readResult(stdout) {
  let json
  try { json = JSON.parse(stdout) } catch { return { error: stdout.trim().slice(0, 200) || 'no output' } }
  if (json.is_error || typeof json.result !== 'string') return { error: String(json.result ?? 'no result').slice(0, 200) }
  return { text: json.result, cost: json.total_cost_usd, ms: json.duration_ms }
}
