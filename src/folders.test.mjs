import { test } from 'node:test'
import assert from 'node:assert/strict'
import { folders } from './folders.mjs'

test('a command works in its own folder, the targets of cd and of git -C', () => {
  assert.deepEqual(folders('cd ~/dev/a && git -C "../b c" commit -m x', '/home/me/dev/x', '/home/me'), ['/home/me/dev/x', '/home/me/dev/a', '/home/me/dev/b c'])
})
