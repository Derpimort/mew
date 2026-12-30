/* PERF 4: a keyed session downloads its own provider's package and no other.

   Each provider's package rides its own lazy chunk in the build (vite.config.ts:
   @ai-sdk/anthropic, @ai-sdk/openai, and @ai-sdk/openai-compatible for a local
   model), and the adapter imports one when it is the provider chosen. These
   rows run a whole turn through the shipping adapter against a stubbed fetch
   and record which provider packages the turn asked for: a package the turn
   imports here is a chunk the browser requests there. The bundle job holds the
   build to the same shape (check-bundle-size.mjs: no chunk loads two provider
   chunks, and the adapter's chunk loads none of them). */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiAdapterSpec } from '../aiAdapter'
import type { ConverseChunk, ToolExecutor, WeekContext } from '../types'

const PROVIDERS = ['@ai-sdk/anthropic', '@ai-sdk/openai', '@ai-sdk/openai-compatible'] as const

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

/* the provider packages this test's module graph imported, in order */
let requested: string[] = []
/* the provider packages a row's turn finds missing (their chunk did not arrive) */
let refused = new Set<string>()

beforeEach(() => {
  /* a fresh graph per row, so each package's first import is this row's */
  vi.resetModules()
  requested = []
  refused = new Set()
  /* One mock per package, which a row steers through `refused`. Vitest resolves
     a row's queued mocks side by side and registers each as its path resolves,
     so a row's own doMock of a package could land before this one and lose. */
  for (const name of PROVIDERS)
    vi.doMock(name, async (importOriginal) => {
      if (refused.has(name)) throw new Error('the provider chunk did not load')
      requested.push(name)
      return importOriginal()
    })
})

afterEach(() => {
  for (const name of PROVIDERS) vi.doUnmock(name)
  vi.unstubAllGlobals()
})

function stream(lines: string[]): Response {
  const enc = new TextEncoder()
  return new Response(
    new ReadableStream({
      start(c) {
        for (const l of lines) c.enqueue(enc.encode(l))
        c.close()
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } }
  )
}

/* Anthropic's Messages stream: one text block, then end_turn */
const anthropicReply = (text: string) =>
  stream(
    [
      {
        type: 'message_start',
        message: {
          id: 'msg_1',
          model: 'claude-sonnet-5',
          role: 'assistant',
          content: [],
          usage: { input_tokens: 10 },
        },
      },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } },
      { type: 'message_stop' },
    ].map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
  )

/* OpenAI's Responses stream: one message, then completed */
const openaiReply = (text: string) =>
  stream([
    ...[
      {
        type: 'response.created',
        response: { id: 'resp_1', created_at: 1, model: 'gpt-5.4-mini' },
      },
      {
        type: 'response.output_item.added',
        output_index: 0,
        item: { type: 'message', id: 'msg_1' },
      },
      { type: 'response.output_text.delta', item_id: 'msg_1', output_index: 0, delta: text },
      {
        type: 'response.completed',
        response: { usage: { input_tokens: 10, output_tokens: 5 } },
      },
    ].map((e) => `data: ${JSON.stringify(e)}\n\n`),
    'data: [DONE]\n\n',
  ])

/* a local model's chat-completions stream (Ollama's OpenAI-compatible /v1) */
const localReply = (text: string) =>
  stream([
    ...[
      { index: 0, delta: { role: 'assistant', content: text }, finish_reason: null },
      { index: 0, delta: {}, finish_reason: 'stop' },
    ].map(
      (choice) =>
        `data: ${JSON.stringify({ id: '1', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [choice] })}\n\n`
    ),
    'data: [DONE]\n\n',
  ])

/** One whole turn through the shipping adapter; the reply's words. */
async function turn(spec: AiAdapterSpec, reply: () => Response): Promise<string> {
  const fetchSpy = vi.fn(async () => reply())
  vi.stubGlobal('fetch', fetchSpy)
  const { createAiAdapter } = await import('../aiAdapter')
  const out: ConverseChunk[] = []
  for await (const c of createAiAdapter({ ...spec, fetch: fetchSpy } as AiAdapterSpec).converse(
    [{ role: 'user', text: 'what is on today?' }],
    ctx,
    exec
  ))
    out.push(c)
  expect(fetchSpy).toHaveBeenCalledTimes(1)
  return out.filter((c): c is string => typeof c === 'string').join('')
}

describe('a keyed session downloads its own provider and no other (PERF 4)', () => {
  it('an Anthropic turn never requests the OpenAI provider chunk', async () => {
    const text = await turn(
      { provider: 'anthropic', apiKey: 'sk-ant-test', model: 'claude-sonnet-5', webResearch: true },
      () => anthropicReply('Paperwork is at 9:00.')
    )
    expect(text).toBe('Paperwork is at 9:00.')
    expect(requested).toEqual(['@ai-sdk/anthropic'])
  })

  it('an OpenAI turn never requests the Anthropic provider chunk', async () => {
    const text = await turn(
      { provider: 'openai', apiKey: 'sk-test', model: 'gpt-5.4-mini', webResearch: true },
      () => openaiReply('Paperwork is at 9:00.')
    )
    expect(text).toBe('Paperwork is at 9:00.')
    expect(requested).toEqual(['@ai-sdk/openai'])
  })

  it("a local model's turn requests the OpenAI-compatible chunk alone", async () => {
    const text = await turn(
      { provider: 'ollama', baseUrl: 'http://localhost:11434', model: 'llama3.2' },
      () => localReply('Paperwork is at 9:00.')
    )
    expect(text).toBe('Paperwork is at 9:00.')
    expect(requested).toEqual(['@ai-sdk/openai-compatible'])
  })

  it('a second turn on the same session requests nothing new', async () => {
    const spec: AiAdapterSpec = {
      provider: 'anthropic',
      apiKey: 'sk-ant-test',
      model: 'claude-sonnet-5',
      webResearch: true,
    }
    await turn(spec, () => anthropicReply('Paperwork is at 9:00.'))
    await turn(spec, () => anthropicReply('Then the review at 11:00.'))
    expect(requested).toEqual(['@ai-sdk/anthropic'])
  })

  /* A provider's chunk that does not arrive (offline, or a chunk gone after
     an update) fails the turn at its first step: no hang, no half a reply,
     no request to the provider. The store's chain then hands the turn to the
     next adapter, as it does when the adapter's own chunk fails. */
  it("a provider package that fails to load fails the turn's first step, with nothing said or sent", async () => {
    refused.add('@ai-sdk/anthropic')
    const fetchSpy = vi.fn(async () => anthropicReply('Paperwork is at 9:00.'))
    vi.stubGlobal('fetch', fetchSpy)
    const { createAiAdapter } = await import('../aiAdapter')
    const adapter = createAiAdapter({
      provider: 'anthropic',
      apiKey: 'sk-ant-test',
      model: 'claude-sonnet-5',
      webResearch: true,
    })
    const turnOf = adapter.converse([{ role: 'user', text: 'what is on today?' }], ctx, exec)
    const steps = turnOf[Symbol.asyncIterator]()
    /* a reply would resolve the first step, and a hang would time the row out */
    const failure = await steps.next().then(
      (step) => ({ step }),
      (error: unknown) => ({ error })
    )
    expect(failure).toHaveProperty('error')
    const error = (failure as { error: unknown }).error
    expect(error).toBeInstanceOf(Error)
    /* vitest may wrap a mock factory's throw; the provider's own error is its cause then */
    const said = `${(error as Error).message} ${String((error as Error).cause ?? '')}`
    expect(said).toContain('the provider chunk did not load')
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(requested).toEqual([])
  })
})
