// The viewer's local server: the page from viewer/ and the logic from src/, both in this package,
// the data from the project's .ariadne/.
// Bound to 127.0.0.1; nothing else in the repo is reachable. It reads files and, through POST /act, runs
// your confirm, reject and comment with the CLI, as the chat would (m6.19).

import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { listProjects, overview } from './projects.mjs'
import { ID } from './validate.mjs'

const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.jsonl': 'text/plain',
}
const FOLDERS = ['src', '.ariadne']
const FILE = /^[\w.-]+$/
export const PACKAGE = fileURLToPath(new URL('..', import.meta.url))
const CLI = join(PACKAGE, 'bin', 'ariadne.mjs')

// What the page may do: your own acts on the graph, never the agent's (start, close, plan…),
// on ids by the same rule as add --id.
const TEXT_MAX = 2000
const ACTS = {
  confirm: b => ID.test(b.id ?? '') && ['confirm', b.id],
  confirmAll: () => ['confirm', '--all'],
  reject: b => ID.test(b.id ?? '') && ['reject', b.id],
  comment: b => ID.test(b.id ?? '') && typeof b.text === 'string' && b.text.trim() && b.text.length <= TEXT_MAX && ['comment', b.id, b.text.trim()],
}

/** Runs one act from the page through the CLI, as you: 200 with its output, 409 with its refusal. */
function act(root, req, res) {
  let body = ''
  req.on('data', chunk => { body += chunk; if (body.length > TEXT_MAX * 2) req.destroy() })
  req.on('end', () => {
    let args = null
    try {
      const b = JSON.parse(body)
      args = Object.hasOwn(ACTS, b.op) ? ACTS[b.op](b) : null
    } catch {}
    if (!args) {
      res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
      return res.end('unknown act')
    }
    execFile(process.execPath, [CLI, ...args, '--by', 'user'], { cwd: root }, (error, stdout, stderr) => {
      res.writeHead(error ? 409 : 200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      res.end(error ? stderr || error.message : stdout)
    })
  })
}

/** The repo-relative file for a URL path, or null when it falls outside what the viewer may read. */
export function resolvePath(url) {
  let path
  try {
    path = decodeURIComponent(url.split('?')[0])
  } catch {
    return null
  }
  if (path === '/') return 'viewer/index.html'
  const parts = path.split('/').slice(1)
  const ok = name => FILE.test(name) && !name.startsWith('.')
  if (parts.length === 1 && ok(parts[0])) return `viewer/${parts[0]}`
  if (parts.length === 2 && FOLDERS.includes(parts[0]) && ok(parts[1])) return `${parts[0]}/${parts[1]}`
  return null
}

const fail = (res, status, text) => {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' })
  res.end(text)
}

/** A file of the package or of the project in `root`; the viewer page carries the server's token. */
async function send(res, file, root, token) {
  try {
    if (!file || (file.startsWith('.ariadne/') && !root)) throw new Error('outside')
    let body = await readFile(join(file.startsWith('.ariadne/') ? root : PACKAGE, file))
    if (file === 'viewer/index.html') body = String(body).replace('</head>', `  <meta name="ariadne-token" content="${token}" />\n  </head>`)
    res.writeHead(200, { 'content-type': `${TYPES[extname(file)] ?? 'text/plain'}; charset=utf-8`, 'cache-control': 'no-store' })
    res.end(body)
  } catch {
    fail(res, 404, 'not found')
  }
}

/**
 * One project's viewer at `url`: its path at /root, for links to files; POST /act runs your acts.
 * The guard of /act: the token, which only a page this server served can read (a page from another site
 * cannot, nor guess it), and the host, since a name rebound to 127.0.0.1 would make that page same-origin.
 */
function project(root, token, req, res, url) {
  if (url === '/root') return res.end(root)
  if (url === '/act' && req.method === 'POST') {
    const local = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '')
    if (req.headers['x-ariadne-act'] !== token || !local) return fail(res, 403, 'forbidden')
    return act(root, req, res)
  }
  return send(res, resolvePath(url), root, token)
}

/**
 * /package says which installed copy runs a server, so `ariadne open` can replace one left from an older
 * version; POST /quit closes it, only with the x-ariadne-quit header, which a page from another site cannot add.
 */
function control(server, req, res) {
  if (req.url === '/package') return res.end(PACKAGE), true
  if (req.url === '/quit' && req.method === 'POST' && req.headers['x-ariadne-quit'] === '1') {
    res.end('closing')
    server.close()
    server.closeAllConnections()
    return true
  }
  return false
}

/** Serves the viewer for the repo in `root`; `no-store` so a reload always reads the graph as it is now. */
export function serve(root, port) {
  const token = randomUUID()
  const server = createServer((req, res) => control(server, req, res) || project(root, token, req, res, req.url))
  return server.listen(port, '127.0.0.1')
}

/**
 * The shared viewer (m7.4): the index of the registered projects at /, their cards at /projects, each
 * project under /p/<id>/ as `serve` would show it alone. `home` is the registry folder (src/projects.mjs).
 */
export function serveAll(port, { home } = {}) {
  const token = randomUUID()
  const server = createServer((req, res) => {
    if (control(server, req, res)) return
    const path = req.url.split('?')[0]
    if (path === '/') return send(res, 'viewer/projects.html', null, token)
    if (path === '/projects') {
      const cards = listProjects({ home }).map(p => ({ ...p, ...overview(p.root) }))
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      return res.end(JSON.stringify(cards))
    }
    const m = path.match(/^\/p\/([^/]+)(\/.*)?$/)
    if (!m) return send(res, resolvePath(req.url), null, token)
    if (!m[2]) {
      res.writeHead(301, { location: `/p/${m[1]}/` })
      return res.end()
    }
    const found = listProjects({ home }).find(p => p.id === m[1] && !p.missing)
    if (!found) return fail(res, 404, 'unknown project')
    return project(found.root, token, req, res, req.url.slice(`/p/${m[1]}`.length))
  })
  return server.listen(port, '127.0.0.1')
}
