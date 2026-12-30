/* SEC 3 rider (task 115): zod probes `new Function("")` for its compiled fast path when
   an object schema is built, and the page's CSP reports every probe as a policy event.
   zodJitless.ts sets zod's global config (globalThis.__zod_globalConfig, which zod reads
   as its module loads) from main.tsx's FIRST import, so it is set before any chunk that
   carries zod runs. In the build the SDK's chunk loads ahead of aiAdapter's own code, so
   a config() call from aiAdapter ran too late there (the browser check's CSP event);
   the first test pins the entry order, the second runs the REAL SDK on a stubbed local
   wire with the rider loaded first, in a file of its own. */

import { readFileSync } from 'node:fs'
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
  it("is the entry's first import, and imports nothing itself", () => {
    const main = readFileSync(new URL('../../../main.tsx', import.meta.url), 'utf8')
    expect(main.match(/^import .*$/m)?.[0]).toBe("import './adapters/model/zodJitless'")
    const rider = readFileSync(new URL('../zodJitless.ts', import.meta.url), 'utf8')
    expect(rider).not.toMatch(/^\s*import\b/m)
  })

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
    await import('../zodJitless') // as main.tsx does, first
    const { config } = await import('zod')
    expect(config().jitless).toBe(true)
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
