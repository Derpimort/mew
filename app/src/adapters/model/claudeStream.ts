import type { SourceRef } from '../../domain/types'
import { CLAUDE_MCP_FIX, claudeNote } from './claudeProbe'
import { MAX_SOURCES } from './research'
import { researchLine, searchCode } from './researchLine'
import type { ConverseChunk } from './types'

type JsonObject = Record<string, unknown>

export interface ClaudeStreamOptions {
  reasoning?: boolean
  /** Claude Code's own WebSearch answered that web search is off or unavailable for
      this sign-in; `switchedOff` when it said an organization setting turned it off. */
  onSearchRefused?: (switchedOff: boolean) => void
  /** The sources row when the turn's searches returned no pages (MEW's evidence table
      papers the reply quotes). */
  fallbackSources?: (reply: string) => SourceRef[]
}

/** Claude Code's built-in search tool, as its tool_use blocks name it. */
export const CLAUDE_SEARCH_TOOL = 'WebSearch'

/* What Claude Code's WebSearch answers when search is turned away for this sign-in: an
   organization that has it switched off, or a deployment or policy that offers none. */
const SEARCH_SWITCHED_OFF = /\bnot enabled for (this|your) organi[sz]ation\b/i
const SEARCH_REFUSED =
  /\bnot enabled for (this|your) organi[sz]ation\b|\bweb search is not available\b|\bweb search, web fetch, and browser tools are unavailable\b/i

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

/** The text of a tool_result's content: a string, or text blocks. */
function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) => {
      const block = object(part)
      return block?.type === 'text' && typeof block.text === 'string' ? block.text : ''
    })
    .join('\n')
}

/** The pages one WebSearch result returned. Claude Code puts its structured output on the
    user message as `tool_use_result` ({ query, results: [{ content: [{ title, url }] }] });
    the tool_result the model reads lists the same pages as `Links: [...]` lines, or as
    search_result blocks. All three are read, one entry per URL. */
function searchPages(event: JsonObject, block: JsonObject): SourceRef[] {
  const pages: SourceRef[] = []
  const add = (url: unknown, title: unknown) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return
    pages.push({ url, ...(typeof title === 'string' && title ? { title } : {}) })
  }
  const output = object(event.tool_use_result)
  if (Array.isArray(output?.results)) {
    for (const result of output.results) {
      const hits = object(result)?.content
      if (Array.isArray(hits)) for (const hit of hits) add(object(hit)?.url, object(hit)?.title)
    }
  }
  for (const match of resultText(block.content).matchAll(/^Links: (\[.*\])\s*$/gm)) {
    try {
      const links: unknown = JSON.parse(match[1])
      if (Array.isArray(links))
        for (const link of links) add(object(link)?.url, object(link)?.title)
    } catch {
      /* a line that only looks like the list adds nothing */
    }
  }
  if (Array.isArray(block.content)) {
    for (const part of block.content) {
      const hit = object(part)
      if (hit?.type === 'search_result') add(hit.source, hit.title)
    }
  }
  return pages
}

const isSearchUse = (block: JsonObject | null) =>
  block?.type === 'tool_use' && block.name === CLAUDE_SEARCH_TOOL

/** Whether one line of Claude Code's stream starts a WebSearch call: the partial event
    that opens its tool_use block, or the whole assistant message that holds it. The
    plan route marks its turn searched on this line as it arrives (SEC 3, task 115),
    ahead of any MEW tool the turn calls after it. */
export function isSearchLine(line: string): boolean {
  if (!line.includes(CLAUDE_SEARCH_TOOL)) return false
  let event: JsonObject | null
  try {
    event = object(JSON.parse(line))
  } catch {
    return false
  }
  if (event?.type === 'stream_event') {
    const streamEvent = object(event.event)
    return (
      streamEvent?.type === 'content_block_start' && isSearchUse(object(streamEvent.content_block))
    )
  }
  if (event?.type === 'assistant') {
    const content = object(event.message)?.content
    return Array.isArray(content) && content.some((part) => isSearchUse(object(part)))
  }
  return false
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
  return claudeNote(CLAUDE_TURN_FAILED)
}

/* The lines a turn that failed partway ends with, the same rule as CLAUDE_STOPPED:
   the floor may already have acted on this message, so each says what is true of the
   next one and asks for no resend (task 95). */
export const CLAUDE_TURN_FAILED =
  'Claude Code ended this turn with an error. Restart MEW, and your next message starts it fresh.'
export const CLAUDE_UNREADABLE =
  'Claude Code sent an unreadable response. Restart MEW, and your next message starts it fresh.'

/** A turn that ends before Claude Code's result: the child is stopped, and the next
    message starts a fresh one. The line says that and no more (task 95): the rules
    floor may already have acted on this message, and sending it again would act on
    it twice (a relative move lands twice, a capture doubles). */
export const CLAUDE_STOPPED =
  'Claude Code stopped before finishing this turn. Your next message starts it fresh.'

export async function* readClaudeStream(
  lines: AsyncIterable<string>,
  options: ClaudeStreamOptions = {}
): AsyncGenerator<ConverseChunk> {
  let reasoning = ''
  let reasoningSent = false
  let thinking = false
  let sawText = false
  let finished = false
  let replyText = ''
  /* the turn's WebSearch calls, and the pages they returned, in order */
  const searches = new Set<string>()
  const pages = new Map<string, SourceRef>()
  /* the working line: the search in the model's words, what came back, and the
     writing (researchLine.ts); a plain turn keeps its thinking line */
  const research = researchLine()
  /* the searches whose query the line has shown (the partial start, then the
     whole assistant message, both name the same call) */
  const queried = new Set<string>()
  /* a WebSearch block's input as it streams, by the block's index: its query
     is read when the block stops */
  const streaming = new Map<number, { id: string; json: string }>()
  const queryOf = function* (id: string, input: unknown): Generator<ConverseChunk> {
    const query = object(input)?.query
    if (queried.has(id) || typeof query !== 'string') return
    queried.add(id)
    yield* research.query(query)
  }

  const noteSearch = function* (block: JsonObject | null): Generator<ConverseChunk> {
    if (!isSearchUse(block) || typeof block?.id !== 'string') return
    if (!searches.has(block.id)) {
      searches.add(block.id)
      yield* research.start()
    }
    yield* queryOf(block.id, block.input)
  }
  /* SEC 3: from the turn's first search, the pages it returned, each time that list
     grows: a link in the reply opens only to these */
  let linkableSent = -1
  const linkableNow = function* (): Generator<ConverseChunk> {
    if (!searches.size || pages.size === linkableSent) return
    linkableSent = pages.size
    yield { linkable: [...pages.keys()] }
  }
  /* the sources row: pages the reply links come first; a reply that links none shows the
     pages its searches returned; a turn with no pages falls back to the evidence table */
  const sourcesChunk = function* (): Generator<ConverseChunk> {
    const found = [...pages.values()]
    const cited = found.filter((page) => replyText.includes(page.url))
    const picked = (cited.length ? cited : found).slice(0, MAX_SOURCES)
    const sources = picked.length ? picked : (options.fallbackSources?.(replyText) ?? [])
    if (sources.length) yield { sources }
  }

  const flushReasoning = function* (): Generator<ConverseChunk> {
    if (!options.reasoning || reasoningSent) return
    reasoningSent = true
    const text = reasoning.replace(/\s+/g, ' ').trim()
    if (text) yield { reasoning: text.length > 4000 ? `${text.slice(0, 3999)}…` : text }
  }
  const openThinking = function* (): Generator<ConverseChunk> {
    if (thinking) return
    thinking = true
    yield research.thinking()
  }

  try {
    for await (const line of lines) {
      if (!line.trim()) continue
      let parsed: unknown
      try {
        parsed = JSON.parse(line)
      } catch {
        throw claudeNote(CLAUDE_UNREADABLE)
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
          yield* noteSearch(block)
          if (
            isSearchUse(block) &&
            typeof block?.id === 'string' &&
            typeof streamEvent.index === 'number'
          )
            streaming.set(streamEvent.index, { id: block.id, json: '' })
          yield* linkableNow()
          if (block?.type === 'tool_use') {
            thinking = false
            yield* flushReasoning()
          }
          continue
        }
        if (streamEvent.type === 'content_block_delta') {
          const delta = object(streamEvent.delta)
          if (delta?.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
            const input = streaming.get(Number(streamEvent.index))
            if (input) input.json += delta.partial_json
            continue
          }
          if (delta?.type === 'thinking_delta') {
            yield* openThinking()
            if (typeof delta.thinking === 'string') reasoning += delta.thinking
            continue
          }
          if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
            thinking = false
            yield* flushReasoning()
            sawText = true
            replyText += delta.text
            if (delta.text) {
              yield* research.text()
              yield delta.text
            }
          }
          continue
        }
        if (streamEvent.type === 'content_block_stop') {
          thinking = false
          yield* flushReasoning()
          const input = streaming.get(Number(streamEvent.index))
          if (input) {
            streaming.delete(Number(streamEvent.index))
            try {
              yield* queryOf(input.id, JSON.parse(input.json))
            } catch {
              /* a partial input that does not parse: the assistant message names it */
            }
          }
        }
        continue
      }

      /* the whole assistant message, after its partial events: its tool_use blocks name
         the turn's searches even where the partial events were missed */
      if (event.type === 'assistant') {
        const content = object(event.message)?.content
        if (Array.isArray(content)) for (const part of content) yield* noteSearch(object(part))
        yield* linkableNow()
        continue
      }

      /* a tool's answer: for a WebSearch call, its pages, or the line that search is
         turned away for this sign-in */
      if (event.type === 'user') {
        const content = object(event.message)?.content
        if (!Array.isArray(content)) continue
        for (const part of content) {
          const block = object(part)
          if (block?.type !== 'tool_result' || !searches.has(String(block.tool_use_id))) continue
          if (block.is_error === true) {
            const said = resultText(block.content)
            const refused = SEARCH_REFUSED.test(said)
            if (refused) options.onSearchRefused?.(SEARCH_SWITCHED_OFF.test(said))
            yield* research.failed(refused ? 'switched_off' : searchCode(said))
            continue
          }
          const found = searchPages(event, block)
          for (const page of found) if (!pages.has(page.url)) pages.set(page.url, page)
          /* searchPages reads the same page from each place it is listed */
          yield* research.results(new Set(found.map((page) => page.url)).size)
        }
        yield* linkableNow()
        continue
      }

      if (event.type === 'result') {
        finished = true
        thinking = false
        yield* flushReasoning()
        if (
          event.is_error !== true &&
          !sawText &&
          typeof event.result === 'string' &&
          event.result
        ) {
          replyText = event.result
          yield event.result
        }
        /* a reply that streamed keeps its sources, whatever happens next */
        yield* sourcesChunk()
        if (event.is_error === true) throw resultFailure(event)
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
    throw claudeNote(CLAUDE_STOPPED)
  }

  if (!finished) throw claudeNote(CLAUDE_STOPPED)
}
