// Comments being written, kept in the browser until they are sent: closing a panel, switching view or
// reloading the page loses nothing. One store per project; the views read it and are told of every change.

const PREFIX = 'ariadne.drafts:'

/** The saved drafts (node id → text), keeping only text; storage that fails or holds garbage reads as none. */
function load(storage, key) {
  try {
    const saved = JSON.parse(storage?.getItem(key) ?? '{}')
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {}
    return Object.fromEntries(Object.entries(saved).filter(([, text]) => typeof text === 'string' && text.trim()))
  } catch {
    return {}
  }
}

/**
 * The drafts of one project (`project` tells projects apart in the same browser); `storage` is localStorage,
 * or null to keep them for the page only. What you type is kept as typed, so a box can start with a space or a
 * new line; a text with nothing but spaces is no draft to send and does not count. `all()` returns a new object
 * only when something changed, so it can be handed to a view that draws again on a new value.
 */
export function createDrafts(storage, project) {
  const key = PREFIX + project
  let drafts = load(storage, key)
  const listeners = new Set()
  const commit = next => {
    drafts = next
    try {
      storage?.setItem(key, JSON.stringify(next))
    } catch {
      // Storage full or denied: the drafts stay for this page.
    }
    listeners.forEach(fn => fn())
  }
  return {
    get: id => drafts[id] ?? '',
    all: () => drafts,
    count: () => Object.values(drafts).filter(text => text.trim()).length,
    set(id, text) {
      if (!text) return this.clear(id)
      if (drafts[id] !== text) commit({ ...drafts, [id]: text })
    },
    clear(id) {
      if (!(id in drafts)) return
      const { [id]: _gone, ...rest } = drafts
      commit(rest)
    },
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
}

/** The drafts to send, as `{ node, text }` in graph order; a draft whose node is gone is left out. */
export const draftRows = (data, drafts) =>
  data.nodes.filter(n => drafts[n.id]?.trim()).map(node => ({ node, text: drafts[node.id] }))

/** Cmd+Enter or Ctrl+Enter in the comment box sends it; not while an input method is still composing a word. */
export const isSendKey = e => e.key === 'Enter' && Boolean(e.metaKey || e.ctrlKey) && !e.isComposing
