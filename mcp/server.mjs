#!/usr/bin/env node
// The MCP server of the plugin: stdio, newline-delimited JSON-RPC 2.0, written by hand so the plugin
// stays free of dependencies. Claude Code starts it through .mcp.json; it reads requests on stdin,
// answers on stdout (nothing else may go there) and ends when stdin closes.

import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

import { TOOLS, callTool } from './tools.mjs'

const MANIFEST = new URL('../.claude-plugin/plugin.json', import.meta.url)
const LATEST = '2025-06-18'

const PARSE_ERROR = -32700
const INVALID_REQUEST = -32600
const NOT_FOUND = -32601
const INVALID_PARAMS = -32602

const reply = (id, result) => ({ jsonrpc: '2.0', id, result })
const fail = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } })

/** The answer to one request, or null when it needs none (a notification). */
function handle(message) {
  if (message === null || typeof message !== 'object' || Array.isArray(message)) return fail(null, INVALID_REQUEST, 'Invalid request')
  const { id, method, params } = message
  const notification = id === undefined
  // A response from the client (no method) is not for us to answer.
  if (typeof method !== 'string') return notification ? fail(null, INVALID_REQUEST, 'Invalid request') : null
  if (notification) return null

  switch (method) {
    case 'initialize': {
      const version = JSON.parse(readFileSync(MANIFEST, 'utf8')).version
      // The client's version is echoed: the tools used here are the same in every revision of the protocol.
      return reply(id, { protocolVersion: params?.protocolVersion ?? LATEST, capabilities: { tools: {} }, serverInfo: { name: 'ariadne', version } })
    }
    case 'ping': return reply(id, {})
    case 'tools/list': return reply(id, { tools: TOOLS })
    case 'tools/call': {
      const name = params?.name
      if (!TOOLS.some(t => t.name === name)) return fail(id, INVALID_PARAMS, `Unknown tool: ${name}`)
      try {
        const { text, isError } = callTool(name, params.arguments ?? {})
        return reply(id, { content: [{ type: 'text', text }], isError: Boolean(isError) })
      } catch (error) {
        return reply(id, { content: [{ type: 'text', text: error.message }], isError: true })
      }
    }
    default: return fail(id, NOT_FOUND, `Method not found: ${method}`)
  }
}

const send = message => process.stdout.write(JSON.stringify(message) + '\n')

createInterface({ input: process.stdin }).on('line', line => {
  if (line.trim() === '') return
  let message
  try {
    message = JSON.parse(line)
  } catch {
    return send(fail(null, PARSE_ERROR, 'Parse error'))
  }
  const answer = handle(message)
  if (answer) send(answer)
})
