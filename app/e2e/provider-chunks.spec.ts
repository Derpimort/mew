/* PERF 4 (#356): a keyed session's first turn loads its own provider's chunk
   and no other, in the built app, and the reply lands in chat.

   The build puts each provider's package in its own lazy chunk (vite.config.ts:
   ai-anthropic, ai-openai, and ai-ollama for a local model), and the adapter's
   chunk imports one when its first turn starts. The unit rows run the sources
   in Node (provider-per-session.test.ts); these run the shipped chunks in a
   browser. Each case sets one provider through the settings hook, with a
   stand-in key, and routes that provider's host to a stand-in that answers
   with a short streamed reply in the provider's own wire shape (the same
   shapes the unit rows use). Every other host is refused and listed.

   The last case aborts the provider's chunk: the turn lands on the keyless
   floor, which answers with its line saying the model was out of reach, and
   the line the person typed stays in chat.

   Each provider case also logs when the adapter's chunk and the provider's
   chunk arrived. The provider's chunk is asked for only once the adapter's
   has run, so the gap is what a first turn waits for it (served locally
   here). */

import { expect, test, type BrowserContext, type Page, type Request } from '@playwright/test'
import { boot } from './helpers'

/** the in-page hooks this spec drives (store.ts); typed here, so global.d.ts stays as is */
interface Hooks {
  __mewHydrated?: () => boolean
  __mewConfigure?: (patch: Record<string, unknown>) => void
}

const ASK = 'how does my afternoon look?'
const ADAPTER_CHUNK = /\/assets\/aiAdapter-[^/]+\.js$/
const PROVIDER_CHUNK = /\/assets\/ai-(anthropic|openai|ollama)-[^/]+\.js$/

const sse = (events: string[]) => events.join('')

/* Anthropic's Messages stream: one text block, then end_turn */
const anthropicReply = (text: string) =>
  sse(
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
  sse([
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
  sse([
    ...[
      { index: 0, delta: { role: 'assistant', content: text }, finish_reason: null },
      { index: 0, delta: {}, finish_reason: 'stop' },
    ].map(
      (choice) =>
        `data: ${JSON.stringify({ id: '1', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [choice] })}\n\n`
    ),
    'data: [DONE]\n\n',
  ])

interface Provider {
  name: 'anthropic' | 'openai' | 'ollama'
  /** the provider's chunk, by its group's name */
  chunk: RegExp
  /** where its requests go, and the path a turn streams from */
  origin: string
  path: string
  /** the settings that choose it (a stand-in key; nothing leaves the machine) */
  settings: Record<string, unknown>
  reply: (text: string) => string
}

const PROVIDERS: Provider[] = [
  {
    name: 'anthropic',
    chunk: /\/assets\/ai-anthropic-[^/]+\.js$/,
    origin: 'https://api.anthropic.com',
    path: '/v1/messages',
    settings: {
      modelLocation: 'remote',
      modelAccess: 'key',
      remoteProvider: 'anthropic',
      anthropicKey: 'sk-ant-stand-in',
    },
    reply: anthropicReply,
  },
  {
    name: 'openai',
    chunk: /\/assets\/ai-openai-[^/]+\.js$/,
    origin: 'https://api.openai.com',
    path: '/v1/responses',
    settings: {
      modelLocation: 'remote',
      modelAccess: 'key',
      remoteProvider: 'openai',
      openaiKey: 'sk-stand-in',
    },
    reply: openaiReply,
  },
  {
    name: 'ollama',
    chunk: /\/assets\/ai-ollama-[^/]+\.js$/,
    origin: 'http://localhost:11434',
    path: '/v1/chat/completions',
    settings: { modelLocation: 'local', ollamaUrl: 'http://localhost:11434' },
    reply: localReply,
  },
]

const replyOf = (p: Provider) => `The ${p.name} stand-in says the afternoon is clear.`

/** Route the provider's host to its stand-in and refuse every other non-local
    host; `abortChunk` makes the provider's chunk fail to load instead. */
async function stage(context: BrowserContext, p: Provider, opts: { abortChunk?: boolean } = {}) {
  const seen = { provider: [] as string[], refused: [] as string[] }
  await context.route('**/*', (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin === p.origin) {
      seen.provider.push(`${req.method()} ${url.pathname}`)
      const cors = {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': req.headers()['access-control-request-headers'] ?? '*',
      }
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
      if (req.method() === 'POST' && url.pathname === p.path)
        return route.fulfill({
          status: 200,
          headers: { ...cors, 'content-type': 'text/event-stream' },
          body: p.reply(replyOf(p)),
        })
      return route.fulfill({
        status: 404,
        headers: { ...cors, 'content-type': 'application/json' },
        body: '{}',
      })
    }
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]') {
      if (opts.abortChunk && p.chunk.test(url.pathname)) return route.abort('failed')
      return route.continue()
    }
    seen.refused.push(req.url())
    return route.abort('blockedbyclient')
  })
  return seen
}

/** every chunk of the model path the page asked for, and the ones that arrived */
function chunks(page: Page) {
  const asked: string[] = []
  const arrived: Request[] = []
  page.on('request', (r) => {
    const { pathname } = new URL(r.url())
    if (ADAPTER_CHUNK.test(pathname) || PROVIDER_CHUNK.test(pathname)) asked.push(pathname)
  })
  page.on('requestfinished', (r) => {
    const { pathname } = new URL(r.url())
    if (ADAPTER_CHUNK.test(pathname) || PROVIDER_CHUNK.test(pathname)) arrived.push(r)
  })
  return { asked, arrived }
}

/** the app past onboarding, hydrated, with `settings` applied */
async function keyed(page: Page, settings: Record<string, unknown>) {
  await boot(page)
  await page.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
  await page.evaluate(
    (patch) => (window as unknown as Hooks).__mewConfigure?.(patch),
    settings as Record<string, unknown>
  )
}

async function say(page: Page, text: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
}

const youSaid = (page: Page) => page.locator('[data-msg]:has(.p-you)', { hasText: ASK })
const mewLines = (page: Page) => page.locator('[data-msg]:has(.p-mew)')

test.describe("PERF 4: a keyed session's first turn loads its own provider's chunk (#356)", () => {
  for (const p of PROVIDERS) {
    test(`${p.name}: the turn loads ai-${p.name} alone, and the stand-in's reply lands`, async ({
      page,
      context,
    }) => {
      const seen = await stage(context, p)
      const pageErrors: string[] = []
      page.on('pageerror', (e) => pageErrors.push(e.message))
      const loads = chunks(page)
      await keyed(page, p.settings)

      await say(page, ASK)
      await expect(mewLines(page).filter({ hasText: replyOf(p) })).toHaveCount(1, {
        timeout: 15_000,
      })
      await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
      await expect(youSaid(page)).toHaveCount(1)

      /* a modulepreload link and the import share one file: count files, not requests */
      const providerChunks = [...new Set(loads.asked.filter((path) => PROVIDER_CHUNK.test(path)))]
      expect(providerChunks, `the turn asked for ai-${p.name} and for no other provider`).toEqual([
        expect.stringMatching(p.chunk),
      ])
      expect(new Set(loads.asked.filter((path) => ADAPTER_CHUNK.test(path))).size).toBe(1)
      expect(
        seen.provider.filter((call) => call.startsWith('POST ')),
        `the stand-in was asked once (all calls to ${p.origin}: ${seen.provider.join(', ')})`
      ).toEqual([`POST ${p.path}`])
      expect(seen.refused).toEqual([])
      expect(pageErrors).toEqual([])

      /* how long the first turn waited for the provider's chunk past the adapter's */
      const end = (r: Request | undefined) =>
        r ? r.timing().startTime + r.timing().responseEnd : NaN
      const adapter = loads.arrived.find((r) => ADAPTER_CHUNK.test(new URL(r.url()).pathname))
      const provider = loads.arrived.find((r) => p.chunk.test(new URL(r.url()).pathname))
      const gap = Math.round(end(provider) - end(adapter))
      const asked =
        provider && adapter ? Math.round(provider.timing().startTime - end(adapter)) : NaN
      const note = `ai-${p.name}: asked ${asked} ms after the adapter's chunk arrived, arrived ${gap} ms after it`
      test.info().annotations.push({ type: 'provider chunk after the adapter', description: note })
      console.log(`[PERF 4] ${note}`)
    })
  }

  test('a provider chunk that does not load: the floor answers, and the typed line stays', async ({
    page,
    context,
  }) => {
    const p = PROVIDERS[0]
    const seen = await stage(context, p, { abortChunk: true })
    const pageErrors: string[] = []
    page.on('pageerror', (e) => pageErrors.push(e.message))
    const loads = chunks(page)
    await keyed(page, p.settings)

    await say(page, ASK)
    await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
    await expect(
      mewLines(page).filter({ hasText: /handled (this|this one|it) myself/ })
    ).toHaveCount(1, { timeout: 15_000 })
    await expect(youSaid(page), 'the typed line stays in chat, once').toHaveCount(1)

    expect([...new Set(loads.asked.filter((path) => PROVIDER_CHUNK.test(path)))]).toEqual([
      expect.stringMatching(p.chunk),
    ])
    expect(seen.provider.filter((call) => call.startsWith('POST '))).toEqual([])
    expect(seen.refused).toEqual([])
    expect(pageErrors).toEqual([])
  })
})
