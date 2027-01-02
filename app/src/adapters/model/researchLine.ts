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

import { KEY_PREFIXES, SIGN_IN_PREFIX } from '../logger'
import type { ConverseChunk } from './types'

/** The most characters of the model's query the line shows. */
export const QUERY_MAX = 60

export const THINKING = 'thinking it through…'
export const SEARCH_STARTS = 'searching the web…'
export const WEIGHING = 'weighing what came back…'
export const WRITING = 'writing the answer…'
export const READING_PAGE = 'reading a page…'

/* The prefixes that mark a key or token: every one the logger's redactor and
   the chat's hold read (KEY_PREFIXES, and Claude Code's sign-in token), and
   other common ones on top. Each is sought anywhere in a word, after its
   start or any character that is not a letter or digit, so a key in quotes,
   after "key=" or "token:", in brackets or inside an address is seen. */
const PREFIXES = [
  ...Object.values(KEY_PREFIXES).flat(),
  SIGN_IN_PREFIX,
  ...['sk_', 'pk_', 'rk_', 'ghp_', 'gho_', 'ghs_', 'github_pat_', 'glpat-'],
  ...['xoxa-', 'xoxb-', 'xoxp-', 'xoxr-', 'xoxs-', 'AIza', 'ya29.'],
]
const escaped = (prefix: string) => prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const KEY_PREFIX = new RegExp(`(?:^|[^A-Za-z0-9])(?:${PREFIXES.map(escaped).join('|')})`)
/* a long run of key characters, anywhere in a word */
const KEY_RUNS = /[A-Za-z0-9_-]{24,}|[A-Za-z0-9+/]{32,}={0,2}/g

/** One word of a query, or '' when it must stay off the screen: anything with
    an @ inside (a mail address, or an address with credentials in it), a
    key's prefix anywhere in it, or a long run of key characters in it with
    letters and digits both. */
function shown(word: string): string {
  if (/\S@\S/.test(word)) return ''
  if (KEY_PREFIX.test(word)) return ''
  for (const run of word.match(KEY_RUNS) ?? [])
    if (/\d/.test(run) && /[A-Za-z]/.test(run)) return ''
  return word
}

/** The model's query as the line shows it: its own words, whitespace folded,
    at most QUERY_MAX characters; null when nothing is left to show. */
export function queryWords(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const text = raw.split(/\s+/).map(shown).filter(Boolean).join(' ')
  if (!text) return null
  return text.length > QUERY_MAX ? `${text.slice(0, QUERY_MAX - 1).trimEnd()}…` : text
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

/* What each of the provider's search error codes says, in plain words
   (Anthropic's web_search_tool_result_error; the plan route's codes are read
   from Claude Code's error text by searchCode). */
const MISSES: Record<string, string> = {
  too_many_requests: 'the search is busy just now',
  max_uses_exceeded: "this turn's searches are all used",
  unavailable: 'the search is unavailable just now',
  query_too_long: 'that search was too long to send',
  invalid_input: 'the search could not read that query',
  invalid_tool_input: 'the search could not read that query',
  request_too_large: 'that search asked for too much at once',
  switched_off: 'web search is off for this sign-in',
}

/** A search the provider could not run, in the words of its error code where it
    gave one; a general line only when no code came back. */
export function missLine(code: string | null, haveSome: boolean): string {
  const from = haveSome ? 'what came back' : 'what MEW knows'
  const said =
    (code && Object.hasOwn(MISSES, code) && MISSES[code]) || 'that search did not come back'
  return `${said}; writing from ${from}…`
}

/** The error code in the text of a failed search's answer (the plan route,
    where Claude Code words the provider's error): the code itself, or its
    plain-words form; null when the text names none. (Search turned away for the
    sign-in is claudeStream's SEARCH_REFUSED, read first: 'switched_off'.) */
export function searchCode(text: string): string | null {
  const named =
    /\b(too_many_requests|max_uses_exceeded|unavailable|query_too_long|invalid_tool_input|invalid_input|request_too_large)\b/.exec(
      text
    )
  if (named) return named[1]
  if (/\brate.?limit|\btoo many requests\b/i.test(text)) return 'too_many_requests'
  if (/\bmax(?:imum)? uses\b/i.test(text)) return 'max_uses_exceeded'
  if (/\bquery (?:is )?too long\b/i.test(text)) return 'query_too_long'
  if (/\bunavailable\b/i.test(text)) return 'unavailable'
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
  let searched = false
  /* some pages came back this turn (a count the search gave, or none given) */
  let got = false
  let wrote = false
  let last = ''
  const say = (label: string): ConverseChunk[] => {
    if (label === last) return []
    last = label
    return [{ activity: label, research: true }]
  }
  return {
    start() {
      searched = true
      wrote = false
      return say(SEARCH_STARTS)
    },
    query(raw) {
      const q = queryWords(raw)
      return q ? say(searchingFor(q)) : []
    },
    results(found, rawQuery) {
      searched = true
      if (found === 0) return say(emptyLine(got))
      got = true
      return say(readingLine(found, queryWords(rawQuery)))
    },
    page() {
      searched = true
      return say(READING_PAGE)
    },
    failed(code) {
      searched = true
      return say(missLine(typeof code === 'string' ? code : null, got))
    },
    text() {
      if (!searched || wrote) return []
      wrote = true
      return say(WRITING)
    },
    thinking() {
      const label = got ? WEIGHING : THINKING
      last = label
      return got ? { activity: label, research: true } : { activity: label }
    },
    get searched() {
      return searched
    },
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

const record = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null

/** A tool call's input: the SDK parses it, and a string is read as JSON. */
function inputOf(input: unknown): Record<string, unknown> | null {
  if (typeof input !== 'string') return record(input)
  try {
    return record(JSON.parse(input))
  } catch {
    return null
  }
}

/** The keyed route's line for one stream part of the provider's own search
    (ai 7 parts, as the installed providers emit them):
    - Anthropic: tool-input-start, then tool-call with { query }, then
      tool-result with the list of pages (an empty list when it found none),
      or tool-error with { errorCode } (max_uses_exceeded, too_many_requests…);
    - an OpenAI key: tool-input-start and an empty
      tool-call at the start, then tool-result with { action: { type: 'search',
      query }, sources }, or an action that opens a page (its address stays off
      the line); a result with no action is a search that did not run. */
export function searchPartLine(
  line: ResearchLine,
  part: SearchPart,
  searchTool: string
): ConverseChunk[] {
  if (part.toolName !== searchTool || part.providerExecuted !== true) return []
  switch (part.type) {
    case 'tool-input-start':
      return line.start()
    case 'tool-call':
      return line.query(inputOf(part.input)?.query)
    case 'tool-error':
      return line.failed(record(part.error)?.errorCode)
    case 'tool-result': {
      if (Array.isArray(part.output)) return line.results(part.output.length)
      const action = record(record(part.output)?.action)
      if (!action) return line.failed()
      if (action.type !== 'search') return line.page()
      const found = record(part.output)?.sources
      return line.results(Array.isArray(found) ? found.length : null, action.query)
    }
    default:
      return []
  }
}
