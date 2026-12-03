import { test } from 'node:test'
import assert from 'node:assert/strict'

import { batches, beforeOps, parseJudgement, score } from './keeper.mjs'

const turn = (prompt, fields) => ({ prompt, said: [], commands: [], written: [], asked: [], ...fields })

test('the replay runs the keeper where the hook would: after work, after five questions, and at the end', () => {
  const work = turn('fai X', { commands: [{ command: 'ls' }] })
  const ask = turn('come va?')
  assert.deepEqual(batches([work, ask, ask, work, ask]), [[0, 0], [1, 3], [4, 4]])
  assert.deepEqual(batches([ask, ask, ask, ask, ask, ask]), [[0, 4], [5, 5]])
})

test('before: what the diary recorded in the session window, as operations', () => {
  const log = [
    { at: '2026-12-03T09:00Z', id: 'a', op: 'start', text: 'prima' },
    { at: '2026-12-03T10:30Z', id: 'b', op: 'close', text: 'chiuso b: fatto' },
    { at: '2026-12-03T10:31Z', id: '', op: 'confirm', text: 'confermate 1 modifiche' },
    { at: '2026-12-03T14:00Z', id: 'c', op: 'start', text: 'dopo' },
  ]
  assert.deepEqual(beforeOps(log, { from: '2026-12-03T09:58Z', to: '2026-12-03T13:12Z' }), [{ op: 'close', id: 'b', text: 'chiuso b: fatto' }])
})

test('the judgement comes out of the reply; a reply without it is an error', () => {
  const reply = 'Ecco:\n{"matches":[{"gold":"g1","op":0}],"extra":[{"op":1,"verdict":"invented"}]}'
  assert.deepEqual(parseJudgement(reply), { matches: [{ gold: 'g1', op: 0 }], extra: [{ op: 1, verdict: 'invented' }] })
  assert.equal(parseJudgement('non so'), null)
})

test('the score counts what was found, missed and invented; an invention with a doubt is counted apart', () => {
  const gold = [{ id: 'g1' }, { id: 'g2' }, { id: 'g3' }]
  const ops = [{ op: 'close' }, { op: 'fill' }, { op: 'add', doubt: 'forse' }, { op: 'fill' }]
  const judged = { matches: [{ gold: 'g1', op: 0 }, { gold: 'g3', op: 3 }], extra: [{ op: 1, verdict: 'invented' }, { op: 2, verdict: 'invented' }] }
  assert.deepEqual(score(gold, ops, judged), { gold: 3, found: 2, missed: ['g2'], ops: 4, invented: 1, inventedWithDoubt: 1, supportedExtra: 0, recall: 2 / 3 })
})
