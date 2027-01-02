/* Task 309: a research turn reads what its searches return, and the sources row
   names only the pages the reply drew on.

   A keyed research turn answered that its lookups came back unreadable and had
   used up the turn's three searches, and the sources row under that reply listed
   five pages. These rows drive the shipping adapter through the REAL AI SDK
   against a stubbed fetch, in the block shapes of the providers' current pages:

   - Anthropic, "Web search tool": each web_search_tool_result carries its pages
     with encrypted_content, and a later request sends them back exactly as they
     came; a failed search is a web_search_tool_result_error with its error_code;
     "Searches from earlier requests in that turn count against the limit"; from
     web_search_20260209 on, the search runs from code execution by default
     (dynamic filtering), and "If Claude calls web search from code execution more
     times than allowed, the code execution run ends with an error."
     "Server tools": "The _20260209 versions of the web tools default to the code
     execution caller only; earlier versions default to ["direct"]."
   - OpenAI, "Web search": the pages a reply cites are its url_citation
     annotations; the sources field lists every page the search consulted.
   - The Claude plan: Claude Code's WebSearch answers (claudeLines.ts), and the
     pages the reply links. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAiAdapter, type AiAdapterSpec } from '../aiAdapter'
import { readClaudeStream } from '../claudeStream'
import { evidenceCited } from '../research'
import { missLine } from '../researchLine'
import { SEARCHES_PER_TURN, SEARCH_TOOL, resetSearchRefusals } from '../webResearch'
import type { ConverseChunk, ToolExecutor, WeekContext } from '../types'
import type { SourceRef } from '../../../domain/types'
import { anthropicSse, citedText, finish, start, toolUse, type Ev } from './anthropicSse'
import { INIT, answered, delta, search } from './claudeLines'

const ctx: WeekContext = {
  todayKey: '2026-06-18',
  todayLabel: 'Thursday, June 18',
  nowLabel: '9:40',
  weekSummary: ['today (2026-06-18): 9:00 paperwork [work]'],
  realisticBestH: 5.5,
  mewsToday: 2,
  recallLines: [],
  brainOn: false,
  prefLines: [],
  insightLines: [],
}
const exec = { listBlocks: () => 'today: 9:00 paperwork' } as unknown as ToolExecutor

/* a research question the evidence table covers (Leroy, 2009 among its papers) */
const ASK = 'do some research on this: is a 90-minute focus block better?'

interface Captured {
  headers: Headers
  body: Record<string, unknown>
}

function captureFetch(respond: (n: number) => Response) {
  const captured: Captured[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      captured.push({
        headers: new Headers(init?.headers as HeadersInit),
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      })
      return respond(captured.length)
    })
  )
  return captured
}

async function run(spec: AiAdapterSpec): Promise<{ chunks: ConverseChunk[]; err: unknown }> {
  const chunks: ConverseChunk[] = []
  let err: unknown = null
  try {
    for await (const c of createAiAdapter(spec).converse([{ role: 'user', text: ASK }], ctx, exec))
      chunks.push(c)
  } catch (e) {
    err = e
  }
  return { chunks, err }
}

const sourcesOf = (chunks: ConverseChunk[]) =>
  chunks.find((c): c is { sources: SourceRef[] } => typeof c === 'object' && 'sources' in c)
const activities = (chunks: ConverseChunk[]) =>
  chunks.flatMap((c) => (typeof c === 'object' && 'activity' in c ? [c.activity] : []))

type Block = Record<string, unknown> & { type: string }
type Message = { role: string; content: Block[] | string }
type WireTool = { type?: string; name: string; max_uses?: number; allowed_callers?: unknown }
const searchOf = (c: Captured) =>
  ((c.body.tools ?? []) as WireTool[]).find((t) => t.name === SEARCH_TOOL)
const messagesOf = (c: Captured) => c.body.messages as Message[]
const blocks = (m: Message) => (Array.isArray(m.content) ? m.content : [])

const ANTHROPIC = (model = 'claude-sonnet-5') =>
  ({
    provider: 'anthropic',
    apiKey: 'stand-in-anthropic-key',
    model,
    webResearch: true,
  }) as AiAdapterSpec
const OPENAI = () =>
  ({
    provider: 'openai',
    apiKey: 'stand-in-openai-key',
    model: 'gpt-5.4-mini',
    webResearch: true,
  }) as AiAdapterSpec

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  resetSearchRefusals()
})

/* ── Anthropic's block shapes ─────────────────────────────────────────── */

type Page = { url: string; title: string; enc: string; age: string | null }
const page = (n: number): Page => ({
  url: `https://studies.example/focus-${n}`,
  title: `Focus study ${n}`,
  enc: `EqgfCioIARgBIiQ3YTAw-stand-in-${n}`,
  age: 'April 30, 2025',
})
const P = [1, 2, 3, 4, 5].map(page)

/** One search as the Messages stream sends it: the server_tool_use block opens
    with an empty input and its query streams in; the web_search_tool_result
    arrives whole in one content_block_start, holding the pages or the error.
    `caller` is the field a search run from code carries on both blocks. */
function searchAt(
  i: number,
  id: string,
  query: string,
  result: Page[] | { error_code: string },
  caller?: Ev
): Ev[] {
  return [
    {
      type: 'content_block_start',
      index: i,
      content_block: {
        type: 'server_tool_use',
        id,
        name: 'web_search',
        input: {},
        ...(caller ? { caller } : {}),
      },
    },
    {
      type: 'content_block_delta',
      index: i,
      delta: { type: 'input_json_delta', partial_json: JSON.stringify({ query }) },
    },
    { type: 'content_block_stop', index: i },
    {
      type: 'content_block_start',
      index: i + 1,
      content_block: {
        type: 'web_search_tool_result',
        tool_use_id: id,
        content: Array.isArray(result)
          ? result.map((p) => ({
              type: 'web_search_result',
              url: p.url,
              title: p.title,
              encrypted_content: p.enc,
              page_age: p.age,
            }))
          : { type: 'web_search_tool_result_error', error_code: result.error_code },
        ...(caller ? { caller } : {}),
      },
    },
    { type: 'content_block_stop', index: i + 1 },
  ]
}

/* the reply the owner got, word for word in substance; it cites no page */
const OWNER_REPLY =
  "I tried to look this up, but the lookups came back unreadable and used up this turn's three searches, so I have no new sources to add."

/** The shape a web_search_20260209 turn takes by default: Claude's code runs the
    searches (each search block carries `caller`, naming the code run), and the
    code run ends with an error once it searches past max_uses; the code's result
    is what Claude reads. */
function codeRunPastTheCap(): Ev[] {
  const code = 'srvtoolu_code'
  const caller = { type: 'code_execution_20260120', tool_id: code }
  return [
    start(),
    {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'server_tool_use', id: code, name: 'code_execution', input: {} },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: {
        type: 'input_json_delta',
        partial_json: JSON.stringify({
          code: 'for q in queries:\n    hits = await web_search({"query": q})\n    print(filter_hits(hits))',
        }),
      },
    },
    { type: 'content_block_stop', index: 0 },
    ...searchAt(1, 'srvtoolu_s1', 'focus block length study', [P[0], P[1]], caller),
    ...searchAt(3, 'srvtoolu_s2', 'ultradian rhythm work blocks', [P[2], P[3]], caller),
    ...searchAt(5, 'srvtoolu_s3', 'deep work session length', [P[4]], caller),
    {
      type: 'content_block_start',
      index: 7,
      content_block: {
        type: 'code_execution_tool_result',
        tool_use_id: code,
        content: {
          type: 'code_execution_result',
          stdout: '',
          stderr: 'web_search: the maximum number of uses for this tool was exceeded',
          return_code: 1,
          content: [],
        },
      },
    },
    { type: 'content_block_stop', index: 7 },
    ...citedText(8, OWNER_REPLY, []),
    ...finish('end_turn'),
  ]
}

describe('Anthropic: each search answers in its own block', () => {
  it.each([
    'claude-sonnet-5',
    'claude-opus-5-5',
    'claude-fable-5-2',
    'claude-opus-4-6',
    'claude-haiku-4-5',
  ])(
    '%s takes web_search_20250305, whose searches Claude calls directly, capped at three',
    async (model) => {
      const captured = captureFetch(() =>
        anthropicSse([start(), ...citedText(0, 'Done.', []), ...finish('end_turn')])
      )
      const { err } = await run(ANTHROPIC(model))
      expect(err).toBeNull()
      const tool = searchOf(captured[0])
      expect(tool).toMatchObject({
        type: 'web_search_20250305',
        name: 'web_search',
        max_uses: SEARCHES_PER_TURN,
      })
      /* the version's own default caller is direct; nothing asks for code */
      expect(tool?.allowed_callers).toBeUndefined()
      expect(captured[0].headers.get('anthropic-beta') ?? '').not.toContain('code-execution')
    }
  )

  it("each search's pages reach the next round exactly as they came, and the cap stays the turn's", async () => {
    const captured = captureFetch((n) =>
      n === 1
        ? anthropicSse([
            start(),
            ...searchAt(0, 'srvtoolu_s1', 'focus block length study', [P[0], P[1]]),
            ...toolUse(2, 'toolu_l1', 'list_blocks', {}),
            ...finish('tool_use'),
          ])
        : anthropicSse([
            start(),
            ...citedText(0, 'Keep focus in one stretch sized to the work.', [P[0]]),
            ...finish('end_turn'),
          ])
    )
    const { chunks, err } = await run(ANTHROPIC())
    expect(err).toBeNull()
    expect(captured).toHaveLength(2)
    const sent = messagesOf(captured[1])
    const assistant = sent.at(-2)!
    const user = sent.at(-1)!
    expect(assistant.role).toBe('assistant')
    const [use, result] = blocks(assistant).filter((b) => b.type !== 'text')
    expect(use).toMatchObject({
      type: 'server_tool_use',
      id: 'srvtoolu_s1',
      name: 'web_search',
      input: { query: 'focus block length study' },
    })
    expect(result).toMatchObject({ type: 'web_search_tool_result', tool_use_id: 'srvtoolu_s1' })
    expect(result.content).toEqual(
      [P[0], P[1]].map((p) => ({
        type: 'web_search_result',
        url: p.url,
        title: p.title,
        encrypted_content: p.enc,
        page_age: p.age,
      }))
    )
    /* the round that carries MEW's answer carries only tool results */
    expect(user.role).toBe('user')
    expect(blocks(user).map((b) => b.type)).toEqual(['tool_result'])
    /* Anthropic counts the turn's earlier searches against max_uses itself, so the
       next round asks for the same three: one spent leaves two, not one */
    expect(searchOf(captured[1])?.max_uses).toBe(SEARCHES_PER_TURN)
    expect(sourcesOf(chunks)).toEqual({
      sources: [
        {
          url: P[0].url,
          title: P[0].title,
          preview: 'Keep focus in one stretch sized to the work.',
        },
      ],
    })
  })

  it('a search the provider marks as an error is said as one, goes back as one, and leaves the rest of the cap', async () => {
    const captured = captureFetch((n) =>
      n === 1
        ? anthropicSse([
            start(),
            ...searchAt(0, 'srvtoolu_s1', 'focus block length study', {
              error_code: 'too_many_requests',
            }),
            ...toolUse(2, 'toolu_l1', 'list_blocks', {}),
            ...finish('tool_use'),
          ])
        : anthropicSse([
            start(),
            ...citedText(0, 'The search was busy, so this comes from what MEW knows.', []),
            ...finish('end_turn'),
          ])
    )
    const { chunks, err } = await run(ANTHROPIC())
    expect(err).toBeNull()
    expect(activities(chunks)).toContain(missLine('too_many_requests', false))
    const result = blocks(messagesOf(captured[1]).at(-2)!).find(
      (b) => b.type === 'web_search_tool_result'
    )
    expect(result?.content).toEqual({
      type: 'web_search_tool_result_error',
      error_code: 'too_many_requests',
    })
    expect(searchOf(captured[1])?.max_uses).toBe(SEARCHES_PER_TURN)
    expect(sourcesOf(chunks)).toBeUndefined()
  })
})

describe('the sources row lists only what the reply drew on', () => {
  it("the owner's reply, searches called directly: five pages came back, the reply cites none, and no row shows", async () => {
    captureFetch(() =>
      anthropicSse([
        start(),
        ...searchAt(0, 'srvtoolu_s1', 'focus block length study', [P[0], P[1]]),
        ...searchAt(2, 'srvtoolu_s2', 'ultradian rhythm work blocks', [P[2], P[3]]),
        ...searchAt(4, 'srvtoolu_s3', 'deep work session length', [P[4]]),
        ...citedText(6, OWNER_REPLY, []),
        ...finish('end_turn'),
      ])
    )
    const { chunks, err } = await run(ANTHROPIC())
    expect(err).toBeNull()
    expect(sourcesOf(chunks)).toBeUndefined()
  })

  it("the owner's reply, in the shape web_search_20260209 gave: a code run past the cap, and no row shows", async () => {
    captureFetch(() => anthropicSse(codeRunPastTheCap()))
    const { chunks } = await run(ANTHROPIC())
    expect(chunks.filter((c): c is string => typeof c === 'string').join('')).toContain(
      'came back unreadable'
    )
    expect(sourcesOf(chunks)).toBeUndefined()
  })

  it('a reply that cites no page but names an evidence-table paper pins that paper alone', async () => {
    const reply = 'Keep focus in one stretch; two lab experiments agree (Leroy, 2009).'
    captureFetch(() =>
      anthropicSse([
        start(),
        ...searchAt(0, 'srvtoolu_s1', 'focus block length study', [P[0], P[1], P[2]]),
        ...citedText(2, reply, []),
        ...finish('end_turn'),
      ])
    )
    const { chunks, err } = await run(ANTHROPIC())
    expect(err).toBeNull()
    const paper = evidenceCited([{ role: 'user', text: ASK }], reply)
    expect(paper).toHaveLength(1)
    expect(sourcesOf(chunks)).toEqual({ sources: paper })
  })

  it('a cited page and an uncited one: the row holds the cited page only', async () => {
    captureFetch(() =>
      anthropicSse([
        start(),
        ...searchAt(0, 'srvtoolu_s1', 'focus block length study', [P[0], P[1]]),
        ...citedText(2, 'Longer blocks help deep work.', [P[1]]),
        ...finish('end_turn'),
      ])
    )
    const { chunks } = await run(ANTHROPIC())
    expect(sourcesOf(chunks)?.sources.map((s) => s.url)).toEqual([P[1].url])
  })
})

/* ── OpenAI's shapes: the Responses stream ─────────────────────────────── */

function responsesSse(events: unknown[]): Response {
  const enc = new TextEncoder()
  return new Response(
    new ReadableStream({
      start(c) {
        for (const e of events) c.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`))
        c.close()
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } }
  )
}

/** A Responses turn with one web_search_call (its action lists every page it
    consulted) and a message whose text carries the given url_citation pages. */
function openaiSearchTurn(consulted: Page[], text: string, cites: Page[]): unknown[] {
  const response = {
    id: 'resp_stand_in',
    object: 'response',
    created_at: 1781091600,
    status: 'in_progress',
    model: 'gpt-5.4-mini',
    output: [],
  }
  return [
    { type: 'response.created', sequence_number: 0, response },
    {
      type: 'response.output_item.added',
      output_index: 0,
      item: { type: 'web_search_call', id: 'ws_stand_in', status: 'in_progress' },
    },
    {
      type: 'response.output_item.done',
      output_index: 0,
      item: {
        type: 'web_search_call',
        id: 'ws_stand_in',
        status: 'completed',
        action: {
          type: 'search',
          query: 'focus block length study',
          sources: consulted.map((p) => ({ type: 'url', url: p.url })),
        },
      },
    },
    {
      type: 'response.output_item.added',
      output_index: 1,
      item: { type: 'message', id: 'msg_stand_in' },
    },
    {
      type: 'response.output_text.delta',
      item_id: 'msg_stand_in',
      output_index: 1,
      delta: text,
    },
    ...cites.map((p) => ({
      type: 'response.output_text.annotation.added',
      item_id: 'msg_stand_in',
      output_index: 1,
      content_index: 0,
      annotation: {
        type: 'url_citation',
        start_index: 0,
        end_index: text.length,
        url: p.url,
        title: p.title,
      },
    })),
    {
      type: 'response.output_item.done',
      output_index: 1,
      item: { type: 'message', id: 'msg_stand_in' },
    },
    { type: 'response.completed', response: { ...response, status: 'completed' } },
  ]
}

describe('an OpenAI key: the row comes from the reply’s own citations', () => {
  it('three pages consulted, one cited: the row holds the cited page', async () => {
    captureFetch(() =>
      responsesSse(openaiSearchTurn([P[0], P[1], P[2]], 'Longer blocks help deep work.', [P[1]]))
    )
    const { chunks, err } = await run(OPENAI())
    expect(err).toBeNull()
    expect(sourcesOf(chunks)).toEqual({ sources: [{ url: P[1].url, title: P[1].title }] })
  })

  it('pages consulted and none cited: no row', async () => {
    captureFetch(() =>
      responsesSse(openaiSearchTurn([P[0], P[1], P[2]], 'Nothing new came back.', []))
    )
    const { chunks, err } = await run(OPENAI())
    expect(err).toBeNull()
    expect(sourcesOf(chunks)).toBeUndefined()
  })
})

/* ── the Claude plan: Claude Code's WebSearch ──────────────────────────── */

describe('the Claude plan: the row holds the pages the reply links', () => {
  const RESULT = JSON.stringify({ type: 'result', subtype: 'success', is_error: false })
  const A = { title: 'Leisure scheduling trial', url: 'https://a.example/trial' }
  const B = { title: 'Time use survey', url: 'https://b.example/survey' }
  const thread = [{ role: 'user' as const, text: ASK }]

  async function planTurn(reply: string): Promise<ConverseChunk[]> {
    const lines = [
      INIT,
      ...search('toolu_1'),
      answered('toolu_1', [A, B]),
      delta('text_delta', reply),
      RESULT,
    ]
    const chunks: ConverseChunk[] = []
    for await (const chunk of readClaudeStream(
      (async function* () {
        yield* lines
      })(),
      { fallbackSources: (text) => evidenceCited(thread, text) }
    ))
      chunks.push(chunk)
    return chunks
  }

  it('pages came back and the reply links none: no row', async () => {
    expect(sourcesOf(await planTurn(OWNER_REPLY))).toBeUndefined()
  })

  it('the reply links one page: that page alone', async () => {
    const chunks = await planTurn(
      `One trial found scheduled leisure felt like work ([trial](${A.url})).`
    )
    expect(sourcesOf(chunks)).toEqual({ sources: [A] })
  })

  it('the reply links none and names an evidence-table paper: that paper alone', async () => {
    const reply = 'Two lab experiments agree (Leroy, 2009).'
    expect(sourcesOf(await planTurn(reply))).toEqual({ sources: evidenceCited(thread, reply) })
  })
})
