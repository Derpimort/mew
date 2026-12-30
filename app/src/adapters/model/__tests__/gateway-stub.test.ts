/* PERF 4: the AI SDK's default provider is a stub in MEW's build.

   `ai` hands a bare model id string to its default provider, the Vercel AI
   Gateway. MEW builds every model with its provider's own factory, so
   vite.config.ts aliases `@ai-sdk/gateway` to gatewayStub.ts, and the tests
   run `ai` through the same alias (test.server.deps.inline there). A call
   that reaches the gateway fails with the stub's line, and nothing goes out
   on the network. */

import { generateText, streamText } from 'ai'
import { afterEach, describe, expect, it, vi } from 'vitest'

const LINE = 'MEW builds its own provider models; a bare model id string reached the AI SDK'

afterEach(() => {
  vi.unstubAllGlobals()
})

/** The failure a streamText call meets, whether it throws or streams it. */
async function streamFailure(model: string): Promise<unknown> {
  let seen: unknown = null
  try {
    const r = streamText({
      model,
      prompt: 'what is on today?',
      telemetry: { isEnabled: false },
      onError: ({ error }) => {
        seen ??= error
      },
    })
    await r.consumeStream()
  } catch (e) {
    seen ??= e
  }
  return seen
}

describe('a bare model id string meets the stub (PERF 4)', () => {
  it("a string model id fails with the stub's line", async () => {
    const fetchSpy = vi.fn(async () => new Response('{}', { status: 500 }))
    vi.stubGlobal('fetch', fetchSpy)

    await expect(
      generateText({
        model: 'claude-sonnet-5',
        prompt: 'what is on today?',
        telemetry: { isEnabled: false },
      })
    ).rejects.toThrow(LINE)
    expect(((await streamFailure('gpt-5.4-mini')) as Error | null)?.message).toBe(LINE)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('every kind of model the gateway would make refuses with the same line', async () => {
    const stub = await import('../gatewayStub')
    expect(stub.BARE_MODEL_ID).toBe(LINE)
    const makers = [
      () => stub.gateway('claude-sonnet-5'),
      () => stub.gateway.languageModel('claude-sonnet-5'),
      () => stub.gateway.embeddingModel('text-embedding-3-small'),
      () => stub.gateway.imageModel('gpt-image-1'),
      () => stub.createGateway()('claude-sonnet-5'),
    ]
    for (const make of makers) expect(make).toThrow(LINE)
  })

  it("no failure is the gateway's, so a provider's own failure passes through unchanged", async () => {
    const stub = await import('../gatewayStub')
    const failure = new Error('the provider answered 529')
    expect(stub.GatewayError.isInstance(failure)).toBe(false)
    expect(stub.GatewayAuthenticationError.isInstance(failure)).toBe(false)
    expect(stub.GatewayError.isInstance(undefined)).toBe(false)
  })
})
