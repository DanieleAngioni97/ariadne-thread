import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { checkOps, parseReply, rules, KEEPER_OPS } from './keeper.mjs'

const doc = readFileSync(new URL('../agents/keeper.md', import.meta.url), 'utf8')

test('the rules are the body of agents/keeper.md, without its frontmatter', () => {
  const text = rules(doc)
  assert.doesNotMatch(text, /^---/)
  assert.match(text, /ops/)
})

test('the table of the rules names every operation the keeper may use, and only those', () => {
  const named = [...rules(doc).matchAll(/^\|[^|]+\|\s*`(\w+)`/gm)].map(m => m[1]).filter(name => name !== 'op')
  assert.deepEqual([...new Set(named)].sort(), [...KEEPER_OPS].sort())
})

test('every example in the rules is a reply the keeper can give', () => {
  const examples = [...rules(doc).matchAll(/```json\n([\s\S]*?)```/g)].map(m => m[1])
  assert.ok(examples.length >= 6, `only ${examples.length} examples`)
  for (const e of examples) {
    const ops = parseReply(e)
    assert.ok(ops.length > 0 || /"ops":\s*\[\]/.test(e), e)
    assert.deepEqual(checkOps(ops).errors, [], e)
  }
})

test('parseReply takes the JSON out of a reply with text around it; nonsense gives no operations', () => {
  assert.deepEqual(parseReply('Ecco:\n{"ops":[{"op":"start","id":"m1"}]}\nfine'), [{ op: 'start', id: 'm1' }])
  assert.deepEqual(parseReply('niente da fare'), [])
})

test('checkOps keeps the well-formed operations and says why it drops the others', () => {
  const { ops, errors } = checkOps([
    { op: 'close', id: 'm1.2', what: 'fatto' },
    { op: 'close', id: 'm1.2', what: 'fatto', proof: [{ type: 'commit', ref: 'abc1234' }] },
    { op: 'move', id: 'm1', parent: 'm2' },
    { op: 'add', node: { kind: 'detour', title: 'Fix' } },
  ])
  assert.deepEqual(ops.map(o => o.op), ['close'])
  assert.equal(errors.length, 3)
  assert.match(errors[0], /close.*proof/)
  assert.match(errors[1], /move/)
  assert.match(errors[2], /what/)
})
