/* The working line of a research turn: what MEW is doing while a turn searches,
   in the chat's status line beside the dots. It names the search in the
   model's own query words, then that MEW is reading what came back (with the
   count of pages when the search gave it), then that it is writing. A search
   that comes back empty or out of reach says so instead of going quiet. A
   plain turn keeps its calm "thinking it through…".

   Both search routes share it: the keyed route (aiAdapter.ts, where the
   provider runs the search) and the Claude plan route (claudeStream.ts, where
   the installed Claude Code runs it). No SDK import, so the plan route carries
   it without the keyed route's provider packages. The line is an `activity`
   chunk: the store shows it while the turn runs and clears it after; it is
   never a chat message, so no backup carries it. */

import type { ConverseChunk } from './types'

/** The most characters of the model's query the line shows. */
export const QUERY_MAX = 60

export const THINKING = 'thinking it through…'
export const SEARCH_STARTS = 'searching the web…'
export const WEIGHING = 'weighing what came back…'
export const WRITING = 'writing the answer…'
export const READING_PAGE = 'reading a page…'

/** The model's query as the line shows it (stub: rows first). */
export function queryWords(_raw: unknown): string | null {
  return null
}

export const searchingFor = (query: string) => `searching: ${query}…`

const pagesWord = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`

/** The results line: the count when the search gave it, and the query when it
    arrives with the results (OpenAI's search reports it only then). */
export function readingLine(pages: number | null, query?: string | null): string {
  const count = pages ? ` · ${pagesWord(pages)}` : ''
  return query ? `reading what came back for ${query}${count}…` : `reading what came back${count}…`
}

/** A search that came back empty: what the answer is written from. */
export const emptyLine = (haveSome: boolean) =>
  `the search came back empty; writing from what ${haveSome ? 'came back before' : 'MEW knows'}…`

/** A search the provider could not run (stub: rows first). */
export function missLine(_code: string | null, haveSome: boolean): string {
  return `that search did not come back; writing from ${haveSome ? 'what came back' : 'what MEW knows'}…`
}

/** The error code in a failed search's answer (stub: rows first). */
export function searchCode(_text: string): string | null {
  return null
}

export interface ResearchLine {
  /** a search starts (its query not known yet) */
  start(): ConverseChunk[]
  /** the search's query, in the model's words */
  query(raw: unknown): ConverseChunk[]
  /** the search's results: how many pages, and its query when it comes with them */
  results(pages: number | null, rawQuery?: unknown): ConverseChunk[]
  /** the model opens one page its search found (the address stays off the line) */
  page(): ConverseChunk[]
  /** the search could not run */
  failed(code?: unknown): ConverseChunk[]
  /** the reply's text: after a search, the line says MEW is writing, once */
  text(): ConverseChunk[]
  /** a thinking window opens: after pages came back, MEW is weighing them */
  thinking(): ConverseChunk
  /** whether this turn has searched */
  readonly searched: boolean
}

/** One turn's research line. Each call returns the chunks to yield (none when
    the line would not change), each marked `research`, so the store shows it
    even after a reply line streamed. */
export function researchLine(): ResearchLine {
  /* stub: rows first */
  return {
    start: () => [],
    query: () => [],
    results: () => [],
    page: () => [],
    failed: () => [],
    text: () => [],
    thinking: () => ({ activity: THINKING }),
    searched: false,
  }
}

/** The part of the SDK's stream the keyed route reads, as loosely as it needs. */
export interface SearchPart {
  type: string
  toolName?: string
  providerExecuted?: boolean
  input?: unknown
  output?: unknown
  error?: unknown
}

/** The keyed route's line for one stream part of the provider's own search
    (ai 7 parts, as the installed providers emit them):
    - Anthropic: tool-input-start, then tool-call with { query }, then
      tool-result with the list of pages (an empty list when it found none),
      or tool-error with { errorCode } (max_uses_exceeded, too_many_requests…);
    - OpenAI (a key, or the ChatGPT plan): tool-input-start and an empty
      tool-call at the start, then tool-result with { action: { type: 'search',
      query }, sources }, or an action that opens a page (its address stays off
      the line); a result with no action is a search that did not run. */
export function searchPartLine(
  _line: ResearchLine,
  _part: SearchPart,
  _searchTool: string
): ConverseChunk[] {
  /* stub: rows first */
  return []
}
