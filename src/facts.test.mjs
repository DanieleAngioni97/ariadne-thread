import { test } from 'node:test'
import assert from 'node:assert/strict'

import { render, touched, turnsAfter } from './facts.mjs'

let n = 0
const id = () => `u${++n}`
const prompt = (text, cwd = '/work/a') => ({ type: 'user', uuid: id(), cwd, timestamp: '2026-12-03T10:00:00Z', message: { role: 'user', content: text } })
const said = text => ({ type: 'assistant', uuid: id(), message: { content: [{ type: 'text', text }] } })
const tool = (name, input, cwd = '/work/a', useId = id()) => ({ type: 'assistant', uuid: id(), cwd, message: { content: [{ type: 'tool_use', id: useId, name, input }] } })
const result = (useId, content) => ({ type: 'user', uuid: id(), message: { content: [{ type: 'tool_result', tool_use_id: useId, content }] } })
const summary = text => ({ type: 'user', uuid: id(), isCompactSummary: true, message: { content: text } })

test('the turns after the cursor: prompt, what the assistant said, commands, files written', () => {
  const old = prompt('vecchio')
  const entries = [old, said('fatto'), prompt('aggiungi il test'), said('Aggiungo il test.'),
    tool('Bash', { command: 'node --test' }), tool('Write', { file_path: '/work/a/src/x.test.mjs', content: 'x' })]
  const { turns, cursor } = turnsAfter(entries, entries[1].uuid)
  assert.equal(turns.length, 1)
  assert.equal(turns[0].prompt, 'aggiungi il test')
  assert.deepEqual(turns[0].said, ['Aggiungo il test.'])
  assert.deepEqual(turns[0].commands.map(c => c.command), ['node --test'])
  assert.deepEqual(turns[0].written, ['/work/a/src/x.test.mjs'])
  assert.equal(cursor, entries.at(-1).uuid)
})

test('without a cursor, or with one no longer in the transcript, every turn counts', () => {
  const entries = [prompt('uno'), said('a'), prompt('due')]
  assert.equal(turnsAfter(entries, null).turns.length, 2)
  assert.equal(turnsAfter(entries, 'gone').turns.length, 2)
})

test('a compaction summary is no prompt; tool results and meta text are not either', () => {
  const entries = [summary('This session is being continued…'), prompt('ok'), tool('Bash', { command: 'ls' }, '/work/a', 't1'), result('t1', 'a b')]
  const { turns } = turnsAfter(entries, null)
  assert.deepEqual(turns.map(t => t.prompt), ['ok'])
})

test('the answer to a question and the output of a commit are kept, trimmed; other outputs are not', () => {
  const entries = [prompt('vai'),
    tool('AskUserQuestion', { questions: [{ question: 'Quale?' }] }, '/work/a', 'q1'), result('q1', 'User answered: "Quale?"="B"'),
    tool('Bash', { command: 'git commit -m "feat: x"' }, '/work/a', 'c1'), result('c1', '[main abc1234] feat: x\n' + 'y'.repeat(2000)),
    tool('Bash', { command: 'ls' }, '/work/a', 'l1'), result('l1', 'tanti file')]
  const [turn] = turnsAfter(entries, null).turns
  assert.deepEqual(turn.asked, [{ question: 'Quale?', answer: 'User answered: "Quale?"="B"' }])
  assert.match(turn.commands[0].out, /^\[main abc1234\] feat: x/)
  assert.ok(turn.commands[0].out.length <= 400)
  assert.equal(turn.commands[1].out, undefined)
})

test('the repositories a turn touched: files written, cd, git -C and the working folder', () => {
  const entries = [prompt('release', '/home/me/.claude'),
    tool('Edit', { file_path: '/home/me/dev/ariadne/README.md' }, '/home/me/.claude'),
    tool('Bash', { command: 'cd ~/dev/lettore && npm test' }, '/home/me/.claude'),
    tool('Bash', { command: 'git -C /home/me/dev/other log' }, '/home/me/.claude')]
  const { turns } = turnsAfter(entries, null)
  const roots = { '/home/me/dev/ariadne': true, '/home/me/dev/lettore': true }
  const rootOf = dir => Object.keys(roots).find(r => dir === r || dir.startsWith(r + '/')) ?? null
  assert.deepEqual(touched(turns, { home: '/home/me', rootOf }).sort(), ['/home/me/dev/ariadne', '/home/me/dev/lettore'])
})

test('render puts the turns, the git facts and the thread in one text, the newest turns kept when it is too long', () => {
  const entries = [prompt('primo'), said('x'.repeat(500)), prompt('secondo'), said('fine')]
  const { turns } = turnsAfter(entries, null)
  const text = render({ turns, git: 'abc1234 feat: x', thread: 'Sei in: m1', limit: 300 })
  assert.match(text, /secondo/)
  assert.match(text, /abc1234 feat: x/)
  assert.match(text, /Sei in: m1/)
  assert.doesNotMatch(text, /primo/)
})
