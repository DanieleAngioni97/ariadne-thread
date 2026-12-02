import { test } from 'node:test'
import assert from 'node:assert/strict'

import { beforeClear, clearReport, onlyInChat } from './chat.mjs'

const n = fields => ({ id: 'a', title: 'A', what: 'A result.', proof: [], ...fields })

test('a bare chat reference or a what that points to the chat lives only in the chat', () => {
  assert.deepEqual(onlyInChat(n({ proof: [{ type: 'message', ref: 'chat 2026-11-16' }] })), ['chat 2026-11-16'])
  assert.deepEqual(onlyInChat(n({ what: 'Steps of the check as agreed in chat.' })), ['what'])
  assert.deepEqual(onlyInChat(n({ detail: 'vedi la chat per i passi' })), ['detail'])
})

test('a chat reference that says what was said, or a file, is enough', () => {
  assert.deepEqual(onlyInChat(n({ proof: [{ type: 'message', ref: 'chat 2026-11-16: use GitHub' }] })), [])
  assert.deepEqual(onlyInChat(n({ what: 'The chat widget opens on click.' })), [])
  assert.deepEqual(onlyInChat(n({ what: 'Elenca cosa vive solo in chat prima del clear.' })), [])
  assert.deepEqual(onlyInChat(n({ proof: [{ type: 'file', ref: 'docs/a.md' }] })), [])
})

const AT = '2026-11-17'
const node = (id, fields) => ({ id, kind: 'step', title: `T ${id}`, status: 'done', what: `${id}.`, by: 'agent', at: AT, proof: [{ type: 'commit', ref: 'abc' }], ...fields })
const NODES = [
  node('m1', { kind: 'milestone', status: 'done' }),
  node('old', { parent: 'm1', proof: [{ type: 'message', ref: 'chat 2026-10-01' }] }),
  node('m2', { kind: 'milestone', status: 'active' }),
  node('a', { parent: 'm2', proof: [{ type: 'message', ref: 'chat 2026-11-17' }] }),
  node('b', { parent: 'm2', status: 'active', proof: [{ type: 'file', ref: '~/notes/b.md' }] }),
  node('c', { parent: 'm2', status: 'todo', what: 'As agreed in chat.', proof: [{ type: 'message', ref: 'chat 2026-11-17: plan ok' }] }),
  node('d', { parent: 'm2', status: 'todo', what: 'A full description.', proof: [{ type: 'message', ref: 'chat 2026-11-17' }] }),
]

test('before /clear: what is not committed, what lives only in the chat, what lives outside the repo', () => {
  const found = beforeClear({ nodes: NODES, thread: { current: 'b' }, status: ' M src/a.mjs\n?? notes.md\n' })
  assert.deepEqual(found, {
    uncommitted: ['src/a.mjs', 'notes.md'],
    chat: [{ id: 'a', where: ['chat 2026-11-17'] }, { id: 'c', where: ['what'] }],
    outside: [{ id: 'b', ref: '~/notes/b.md' }],
    position: {},
  })
})

test('the report says /clear is safe when nothing is left, else what to do first', () => {
  process.env.ARIADNE_LANG = 'it'
  assert.match(clearReport({ uncommitted: [], chat: [], outside: [] }), /puoi fare \/clear/)
  const text = clearReport(beforeClear({ nodes: NODES, thread: { current: 'b' }, status: ' M src/a.mjs\n' }))
  for (const bit of ['Non committato: src/a.mjs', 'Solo in chat: a (chat 2026-11-17), c (what)', 'Fuori dal repo: b ~/notes/b.md', 'Prima di /clear']) {
    assert.ok(text.includes(bit), `${bit}\n---\n${text}`)
  }
})

// LaMarzocco, 02/12: check --clear said "you can /clear" while the position sat on a finished milestone
// and the session had worked only on the next one.
const SWITCH = [
  { id: 'a', kind: 'milestone', title: 'A', status: 'active', what: 'A.' },
  { id: 'a.1', kind: 'step', parent: 'a', title: 'A1', status: 'done', what: 'A1 done.', proof: [{ type: 'commit', ref: 'abc1234' }] },
  { id: 'b', kind: 'milestone', title: 'B', status: 'todo', what: 'B.' },
  { id: 'b.1', kind: 'step', parent: 'b', title: 'B1', status: 'todo', what: 'B1.', proof: [{ type: 'message', ref: 'chat 2026-12-02: B1 planned' }] },
  { id: 'b.2', kind: 'step', parent: 'b', title: 'B2', status: 'todo', what: 'B2.', after: ['b.1'], proof: [{ type: 'message', ref: 'chat 2026-12-02: B2 planned' }] },
]
const FILLED_B2 = [{ at: '2026-12-02T10:00Z', id: 'b.2', op: 'fill', text: 'proof for b.2' }]

test('before /clear, a position on a closed node is reported with the node worked on last', () => {
  const report = clearReport(beforeClear({ nodes: SWITCH, thread: { closed: 'a' }, log: FILLED_B2 }))
  assert.match(report, /^Posizione: a è chiuso: ariadne start b\.2$/)
  assert.doesNotMatch(report, /puoi fare \/clear/)
  assert.match(clearReport(beforeClear({ nodes: SWITCH, thread: { closed: 'a' } })), /a è chiuso: ariadne start b\.1/, 'no work recorded: the first ready step')
})

test('before /clear, work recorded outside the open position is reported', () => {
  const nodes = SWITCH.map(x => (x.id === 'a.1' ? { ...x, status: 'active' } : x))
  assert.match(clearReport(beforeClear({ nodes, thread: { current: 'a.1' }, log: FILLED_B2 })), /b\.2, fuori dalla posizione \(a\.1\): ariadne start b\.2/)
  const inside = [{ at: '2026-12-02T10:00Z', id: 'a.1', op: 'fill', text: 'proof for a.1' }]
  assert.match(clearReport(beforeClear({ nodes, thread: { current: 'a.1' }, log: inside })), /puoi fare \/clear/)
})
