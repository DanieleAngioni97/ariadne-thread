// The tab bar of the shared viewer: one tab per project you are working on, to switch with a click.
// A project gets a tab while a Claude Code session is open in it (live), when you opened it by hand
// (kept in the browser until you close it), or while it is on screen.

const KEY = 'ariadne.tabs'

/** The ids of the tabs opened by hand; `storage` is localStorage or null. */
export function readPinned(storage) {
  try {
    const ids = JSON.parse(storage?.getItem(KEY) ?? '[]')
    return Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []
  } catch {
    return []
  }
}

const save = (storage, ids) => {
  storage?.setItem(KEY, JSON.stringify(ids))
  return ids
}

/** Keeps a tab for `id` open; returns the ids. */
export const pin = (storage, id) => {
  const ids = readPinned(storage)
  return ids.includes(id) ? ids : save(storage, [...ids, id])
}

/** Forgets the tab of `id`; returns the ids. */
export const unpin = (storage, id) => save(storage, readPinned(storage).filter(x => x !== id))

/**
 * The tabs, in the registry's order: `projects` as /projects returns them, `pinned` the ids opened by
 * hand, `current` the id on screen. A live tab has no x: it goes when its session ends.
 */
export function tabsOf(projects, pinned, current) {
  return projects
    .filter(p => !p.missing && (p.live || pinned.includes(p.id) || p.id === current))
    .map(p => ({ id: p.id, name: p.name, live: Boolean(p.live), toConfirm: p.toConfirm ?? 0, current: p.id === current, closable: !p.live }))
}

/** Where to go when the tab of `id` closes while on screen: its right neighbour, else its left one, else the index. */
export function afterClose(tabs, id) {
  const i = tabs.findIndex(t => t.id === id)
  const next = tabs[i + 1] ?? tabs[i - 1]
  return next ? `/p/${encodeURIComponent(next.id)}/` : '/'
}

// How far from the bar a dragged tab must land to tear off, so a slip of the hand does not open a window.
const TEAR_PX = 40

/**
 * Whether a tab dropped at `drop` (a dragend event's client and screen points) tore off: beyond the
 * window (`win`: its screen position and outer size), or farther than TEAR_PX above or below the bar
 * (`bar`: its client top and bottom).
 */
export function tornOff({ clientY, screenX, screenY }, bar, win) {
  const outside = screenX < win.screenX || screenX > win.screenX + win.outerWidth || screenY < win.screenY || screenY > win.screenY + win.outerHeight
  return outside || clientY > bar.bottom + TEAR_PX || clientY < bar.top - TEAR_PX
}
