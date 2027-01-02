/* The working line of a research turn on the key routes, on the real wire: the
   shipping adapter through the REAL AI SDK against a stubbed fetch, with the
   Messages SSE and Responses SSE shapes the installed providers parse. The line
   changes at the search's start, at its query, at its results and at the first
   answer text; a failed or empty search says so; the query on the line is only
   ever the model's search words. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAiAdapter, type AiAdapterSpec } from '../aiAdapter'
import { resetSearchRefusals } from '../webResearch'
import { SEARCH_STARTS, THINKING, WEIGHING, WRITING } from '../researchLine'
import type { ConverseChunk, ToolExecutor, WeekContext } from '../types'
import {
  anthropicSse,
  citedText,
  finish,
  start,
  streamedSearch,
  textTurn,
  thinkingBlock,
  toolUse,
  type Ev,
} from './anthropicSse'
import { BRAIN_PIECE, BRAIN_TOKEN, CRED, CRED_PIECE, KEY, KEY_PIECE, KEYS } from './keyShapes'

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
const exec = {
  listBlocks: () => 'today: 9:00 paperwork',
  markSearched: () => {},
  searched: () => false,
} as unknown as ToolExecutor

const ANTHROPIC = (extra: Partial<AiAdapterSpec> = {}) =>
  ({
    provider: 'anthropic',
    apiKey: 'sk-ant-x',
    model: 'claude-sonnet-5',
    webResearch: true,
    ...extra,
  }) as AiAdapterSpec
const OPENAI = { provider: 'openai', apiKey: 'sk-x', model: 'gpt-5.4-mini', webResearch: true }

function wire(respond: () => Response) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => respond())
  )
}

/** one answer per step of the turn, in order */
function wireSteps(...steps: (() => Response)[]) {
  let step = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => steps[Math.min(step++, steps.length - 1)]())
  )
}

async function run(spec: AiAdapterSpec): Promise<ConverseChunk[]> {
  const chunks: ConverseChunk[] = []
  for await (const c of createAiAdapter(spec).converse(
    [{ role: 'user', text: 'how long should a focus block be?' }],
    ctx,
    exec
  ))
    chunks.push(c)
  return chunks
}

const lines = (chunks: ConverseChunk[]) =>
  chunks.flatMap((c) => (typeof c === 'object' && 'activity' in c ? [c.activity] : []))
/** the activity lines and the reply's first text, in the order they came */
const story = (chunks: ConverseChunk[]) => {
  const first = chunks.findIndex((c) => typeof c === 'string')
  return [...lines(chunks.slice(0, first)), '¶', ...lines(chunks.slice(first))]
}

const HITS = [
  { url: 'https://example.org/focus', title: 'Focus block study' },
  { url: 'https://example.org/breaks', title: 'Breaks and attention' },
]
const answer = (i: number) => citedText(i, 'Ninety minutes is a common ceiling.', [HITS[0]])

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  resetSearchRefusals()
})

describe('Anthropic, the reply path: the line follows the search', () => {
  it('search start, the query, the results, then writing at the first answer text', async () => {
    wire(() =>
      anthropicSse([
        start(),
        ...streamedSearch(0, 'srv_1', 'focus block length studies', HITS),
        ...answer(2),
        ...finish('end_turn'),
      ])
    )
    const chunks = await run(ANTHROPIC())
    expect(story(chunks)).toEqual([
      SEARCH_STARTS,
      'searching: focus block length studies…',
      'reading what came back · 2 pages…',
      WRITING,
      '¶',
    ])
    for (const c of chunks)
      if (typeof c === 'object' && 'activity' in c) expect(c).toMatchObject({ research: true })
  })

  it('a plain turn says nothing of research', async () => {
    wire(() => anthropicSse(textTurn('All set.')))
    const chunks = await run(ANTHROPIC())
    expect(lines(chunks)).toEqual([])
    expect(chunks.every((c) => typeof c === 'string')).toBe(true)
    expect(chunks.join('')).toBe('All set.')
  })
})

describe('Anthropic with reasoning on: thinking, the search, weighing, writing', () => {
  it('a plain think first, then the search, then weighing what came back', async () => {
    wire(() =>
      anthropicSse([
        start(),
        ...thinkingBlock(0, 'I should look this up.'),
        ...streamedSearch(1, 'srv_1', 'focus block length studies', HITS),
        ...thinkingBlock(3, 'Two pages agree on ninety minutes.'),
        ...answer(4),
        ...finish('end_turn'),
      ])
    )
    const chunks = await run(ANTHROPIC({ reasoning: true }))
    expect(story(chunks)).toEqual([
      THINKING,
      SEARCH_STARTS,
      'searching: focus block length studies…',
      'reading what came back · 2 pages…',
      WEIGHING,
      WRITING,
      '¶',
    ])
    expect(chunks.find((c) => typeof c === 'object' && 'activity' in c)).toEqual({
      activity: THINKING,
    })
  })
})

describe('Anthropic: a search that comes back empty or with its error code says so', () => {
  it('an empty result', async () => {
    wire(() =>
      anthropicSse([
        start(),
        ...streamedSearch(0, 'srv_1', 'focus block length studies', []),
        ...answer(2),
        ...finish('end_turn'),
      ])
    )
    expect(story(await run(ANTHROPIC()))).toEqual([
      SEARCH_STARTS,
      'searching: focus block length studies…',
      'the search came back empty',
      WRITING,
      '¶',
    ])
  })

  it.each([
    ['max_uses_exceeded', "this turn's searches are all used"],
    ['too_many_requests', 'the search is busy just now'],
    ['unavailable', 'the search is unavailable just now'],
    ['query_too_long', 'that search was too long to send'],
  ])('%s: "%s"', async (code, words) => {
    wire(() =>
      anthropicSse([
        start(),
        ...streamedSearch(0, 'srv_1', 'focus block length studies', { error_code: code }),
        ...answer(2),
        ...finish('end_turn'),
      ])
    )
    expect(story(await run(ANTHROPIC()))).toEqual([
      SEARCH_STARTS,
      'searching: focus block length studies…',
      words,
      WRITING,
      '¶',
    ])
  })

  it('an error after a search that found pages says the error alone', async () => {
    wire(() =>
      anthropicSse([
        start(),
        ...streamedSearch(0, 'srv_1', 'focus block length studies', HITS),
        ...streamedSearch(2, 'srv_2', 'focus block breaks', { error_code: 'max_uses_exceeded' }),
        ...answer(4),
        ...finish('end_turn'),
      ])
    )
    expect(lines(await run(ANTHROPIC()))).toContain("this turn's searches are all used")
  })
})

/* The case a browser check walked: the first search came back busy, the turn
   then listed the week's blocks and searched again, and found pages. The line
   had said 'writing from what MEW knows…' at the busy search, an ending that
   did not come. */
describe('the walked case: a busy search, a tool, then a search that finds pages', () => {
  it('no line says what did not happen: the busy line says that alone, and writing comes with the answer', async () => {
    wireSteps(
      () =>
        anthropicSse([
          start(),
          ...streamedSearch(0, 'srv_1', 'focus block length studies', {
            error_code: 'too_many_requests',
          }),
          ...toolUse(2, 'toolu_1', 'list_blocks', {}),
          ...finish('tool_use'),
        ]),
      () =>
        anthropicSse([
          start(),
          ...streamedSearch(0, 'srv_2', 'focus block length studies', HITS),
          ...answer(2),
          ...finish('end_turn'),
        ])
    )
    const said = story(await run(ANTHROPIC()))
    expect(said).toEqual([
      SEARCH_STARTS,
      'searching: focus block length studies…',
      'the search is busy just now',
      SEARCH_STARTS,
      'searching: focus block length studies…',
      'reading what came back · 2 pages…',
      WRITING,
      '¶',
    ])
    /* before the answer's first words, no line says MEW is writing it */
    for (const line of said.slice(0, said.indexOf(WRITING))) expect(line).not.toMatch(/writ/)
  })
})

describe('the query on the line is only ever the search words', () => {
  it('a key-shaped word or an address with credentials never leaves the adapter', async () => {
    wire(() =>
      anthropicSse([
        start(),
        ...streamedSearch(0, 'srv_1', `rate limits ${KEY} for ${CRED} billing`, HITS),
        ...answer(2),
        ...finish('end_turn'),
      ])
    )
    const chunks = await run(ANTHROPIC())
    expect(lines(chunks)).toContain('searching: rate limits for billing…')
    const said = JSON.stringify(lines(chunks))
    expect(said).not.toContain(KEY_PIECE)
    expect(said).not.toContain(CRED_PIECE)
    expect(said).not.toContain('@')
  })

  it('a key glued to punctuation, inside an address, or a brain token never leaves the adapter', async () => {
    const query = `why "${KEY}" fails (${BRAIN_TOKEN}) callback https://example.com/cb?token=${KEYS[4]}`
    wire(() =>
      anthropicSse([
        start(),
        ...streamedSearch(0, 'srv_1', query, HITS),
        ...answer(2),
        ...finish('end_turn'),
      ])
    )
    const chunks = await run(ANTHROPIC())
    expect(lines(chunks)).toContain('searching: why fails callback…')
    const said = JSON.stringify(lines(chunks))
    for (const piece of [KEY_PIECE, BRAIN_PIECE]) expect(said).not.toContain(piece)
  })
})

/* OpenAI's Responses stream: the web_search_call item opens with no query, and
   its done item brings the query and the pages together */
describe('OpenAI, the key route: the search and its pages, then writing', () => {
  const sse = (events: Ev[]) => {
    const enc = new TextEncoder()
    return new Response(
      new ReadableStream({
        start(c) {
          for (const e of events) c.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`))
          c.enqueue(enc.encode('data: [DONE]\n\n'))
          c.close()
        },
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream' } }
    )
  }
  const searchCall = (action: Ev | null) => [
    {
      type: 'response.output_item.added',
      output_index: 0,
      item: { type: 'web_search_call', id: 'ws_1', status: 'in_progress' },
    },
    {
      type: 'response.output_item.done',
      output_index: 0,
      item: {
        type: 'web_search_call',
        id: 'ws_1',
        status: 'completed',
        ...(action ? { action } : {}),
      },
    },
  ]
  const reply = [
    {
      type: 'response.output_item.added',
      output_index: 1,
      item: { type: 'message', id: 'msg_1', status: 'in_progress', role: 'assistant', content: [] },
    },
    {
      type: 'response.output_text.delta',
      item_id: 'msg_1',
      output_index: 1,
      content_index: 0,
      delta: 'Ninety minutes is a common ceiling.',
    },
    {
      type: 'response.output_item.done',
      output_index: 1,
      item: { type: 'message', id: 'msg_1', status: 'completed' },
    },
    {
      type: 'response.completed',
      sequence_number: 9,
      response: { status: 'completed', incomplete_details: null },
    },
  ]

  it('the query and the count arrive with the results, on one line', async () => {
    wire(() =>
      sse([
        ...searchCall({
          type: 'search',
          query: 'focus block length studies',
          sources: HITS.map((h) => ({ type: 'url', url: h.url })),
        }),
        ...reply,
      ])
    )
    expect(story(await run(OPENAI as AiAdapterSpec))).toEqual([
      SEARCH_STARTS,
      'reading what came back for focus block length studies · 2 pages…',
      WRITING,
      '¶',
    ])
  })

  it('the model opening a page reads as reading a page, its address kept off the line', async () => {
    wire(() => sse([...searchCall({ type: 'open_page', url: HITS[0].url }), ...reply]))
    const said = lines(await run(OPENAI as AiAdapterSpec))
    expect(said).toEqual([SEARCH_STARTS, 'reading a page…', WRITING])
    expect(JSON.stringify(said)).not.toContain('example.org')
  })
})
