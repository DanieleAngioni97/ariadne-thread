// The index of the shared viewer (m7.4): one card per registered project, from /projects; a click opens
// its graph under /p/<id>/. Plain DOM: the page has no graph to draw.

import { t } from './i18n.js'

const RELOAD_MS = 5000
const title = document.getElementById('title')
const list = document.getElementById('list')
title.textContent = t.projects.title
document.title = `ariadne · ${t.projects.title}`

const el = (tag, cls, text) => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text != null) e.textContent = text
  return e
}

/** One card: name, where it stands (milestone › current step), what waits on you, when it last changed. */
function card(p) {
  const li = el('li', `project${p.missing ? ' is-missing' : ''}`)
  const head = p.missing ? el('span', 'name', p.name) : Object.assign(el('a', 'name', p.name), { href: `/p/${encodeURIComponent(p.id)}/` })
  li.append(head, el('div', 'root', p.root))
  const where = p.current ? [p.milestone && p.milestone.id !== p.current.id && p.milestone.title, p.current.title].filter(Boolean).join(' › ') : t.projects.idle
  li.append(el('div', 'where', where))
  const meta = [p.missing && t.projects.missing, p.toConfirm && t.projects.toConfirm(p.toConfirm), p.last && t.projects.last(p.last.replace('T', ' ').replace('Z', ''))].filter(Boolean)
  li.append(el('div', 'meta', meta.join(' · ')))
  return li
}

async function load() {
  const projects = await fetch('/projects').then(r => r.json(), () => [])
  list.replaceChildren(...(projects.length ? projects.map(card) : [el('li', 'empty', t.projects.empty)]))
}

await load()
setInterval(load, RELOAD_MS)
