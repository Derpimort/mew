import { CLAUDE_MCP_FIX, claudeNote } from './claudeProbe'
import type { ConverseChunk } from './types'

type JsonObject = Record<string, unknown>

export interface ClaudeStreamOptions {
  reasoning?: boolean
}

function object(value: unknown): JsonObject | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : null
}

function hasMewServer(event: JsonObject): boolean {
  const servers = event.mcp_servers ?? event.mcpServers
  if (Array.isArray(servers)) {
    return servers.some((server) => {
      if (server === 'mew') return true
      const item = object(server)
      return item?.name === 'mew' && item.status !== 'failed' && item.status !== 'disconnected'
    })
  }
  const byName = object(servers)
  return !!byName && Object.hasOwn(byName, 'mew')
}

function resultFailure(event: JsonObject): Error {
  const detail = JSON.stringify(event).toLowerCase()
  if (
    detail.includes('rate_limit') ||
    detail.includes('usage limit') ||
    detail.includes('usage_limit')
  ) {
    return claudeNote(
      'Your Claude plan has reached its usage limit. Check your plan in Claude Code, then come back when it resets.'
    )
  }
  return claudeNote('Claude Code could not finish this turn. Restart MEW and try again.')
}

export async function* readClaudeStream(
  lines: AsyncIterable<string>,
  options: ClaudeStreamOptions = {}
): AsyncGenerator<ConverseChunk> {
  let reasoning = ''
  let reasoningSent = false
  let thinking = false
  let sawText = false
  let finished = false

  const flushReasoning = function* (): Generator<ConverseChunk> {
    if (!options.reasoning || reasoningSent) return
    reasoningSent = true
    const text = reasoning.replace(/\s+/g, ' ').trim()
    if (text) yield { reasoning: text.length > 4000 ? `${text.slice(0, 3999)}…` : text }
  }
  const openThinking = function* (): Generator<ConverseChunk> {
    if (thinking) return
    thinking = true
    yield { activity: 'thinking it through…' }
  }

  try {
    for await (const line of lines) {
      if (!line.trim()) continue
      let parsed: unknown
      try {
        parsed = JSON.parse(line)
      } catch {
        throw claudeNote('Claude Code sent an unreadable response. Restart MEW and try again.')
      }
      const event = object(parsed)
      if (!event) continue

      if (event.type === 'system' && event.subtype === 'init') {
        if (!hasMewServer(event)) throw claudeNote(CLAUDE_MCP_FIX)
        continue
      }
      if (
        event.type === 'api_retry' ||
        (event.type === 'system' && event.subtype === 'api_retry')
      ) {
        yield { activity: 'reconnecting to Claude…' }
        continue
      }

      if (event.type === 'stream_event') {
        const streamEvent = object(event.event)
        if (!streamEvent) continue
        if (streamEvent.type === 'content_block_start') {
          const block = object(streamEvent.content_block)
          if (block?.type === 'thinking') yield* openThinking()
          if (block?.type === 'tool_use') {
            thinking = false
            yield* flushReasoning()
          }
          continue
        }
        if (streamEvent.type === 'content_block_delta') {
          const delta = object(streamEvent.delta)
          if (delta?.type === 'thinking_delta') {
            yield* openThinking()
            if (typeof delta.thinking === 'string') reasoning += delta.thinking
            continue
          }
          if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
            thinking = false
            yield* flushReasoning()
            sawText = true
            if (delta.text) yield delta.text
          }
          continue
        }
        if (streamEvent.type === 'content_block_stop') {
          thinking = false
          yield* flushReasoning()
        }
        continue
      }

      if (event.type === 'result') {
        finished = true
        thinking = false
        yield* flushReasoning()
        if (event.is_error === true) throw resultFailure(event)
        if (!sawText && typeof event.result === 'string' && event.result) yield event.result
        return
      }
    }
  } catch (error) {
    if (
      (object(error) && typeof object(error)?.mewNote === 'string') ||
      (error instanceof DOMException && error.name === 'AbortError')
    ) {
      throw error
    }
    throw claudeNote('Claude Code stopped before finishing this turn. Choose My plan to try again.')
  }

  if (!finished) {
    throw claudeNote('Claude Code stopped before finishing this turn. Choose My plan to try again.')
  }
}
