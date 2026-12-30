/* SEC 3 rider (task 115): zod's first parse probed `new Function("")` for its compiled
   fast path, and the webview's CSP reported every probe as a policy event. With zod
   set jitless ahead of the SDK (zodJitless.ts, aiAdapter's first import), the Ollama
   path's first reply parses with no Function built at all. The REAL SDK, on a stubbed
   local wire, in a file of its own, so this is the first parse zod sees. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ToolExecutor, WeekContext } from '../types'

const ctx: WeekContext = {
  todayKey: '2026-06-09',
  todayLabel: 'Tuesday, June 9',
  nowLabel: '9:40',
  weekSummary: [],
  realisticBestH: 5.5,
  mewsToday: 0,
  recallLines: [],
  brainOn: false,
  prefLines: [],
  insightLines: [],
}

/* what Ollama's OpenAI-compatible surface (`/v1/chat/completions`) streams */
function sseResponse(lines: string[]) {
  const enc = new TextEncoder()
  return new Response(
    new ReadableStream({
      start(c) {
        for (const l of lines) c.enqueue(enc.encode(`data: ${l}\n\n`))
        c.enqueue(enc.encode('data: [DONE]\n\n'))
        c.close()
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } }
  )
}
const chunk = (delta: unknown, finish: string | null = null) =>
  JSON.stringify({
    id: '1',
    object: 'chat.completion.chunk',
    created: 0,
    model: 'llama3.2',
    choices: [{ index: 0, delta, finish_reason: finish }],
  })

const RealFunction = globalThis.Function
afterEach(() => {
  globalThis.Function = RealFunction
  vi.unstubAllGlobals()
})

describe('zod runs jitless under the CSP', () => {
  it('the Ollama path parses its first reply with no Function built (no CSP probe)', async () => {
    /* every `new Function(...)` from here on, the module loads included */
    const built: unknown[][] = []
    globalThis.Function = new Proxy(RealFunction, {
      construct(target, args, newTarget) {
        built.push(args)
        return Reflect.construct(target, args, newTarget)
      },
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        sseResponse([
          chunk({ role: 'assistant', content: 'Your morning ' }),
          chunk({ content: 'is clear.' }),
          chunk({}, 'stop'),
        ])
      )
    )
    const { createAiAdapter } = await import('../aiAdapter')
    const adapter = createAiAdapter({
      provider: 'ollama',
      baseUrl: 'http://localhost:11434',
      model: 'llama3.2',
    })
    let reply = ''
    for await (const part of adapter.converse(
      [{ role: 'user', text: 'how does my morning look?' }],
      ctx,
      {} as ToolExecutor
    ))
      if (typeof part === 'string') reply += part
    expect(reply).toBe('Your morning is clear.')
    expect(built).toEqual([])
  })
})
