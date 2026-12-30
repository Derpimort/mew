/* PLANNER 4: cited web research, pinned against the real wire.

   Like contract.test.ts, these drive the shipping unified adapter through the
   REAL AI SDK against a stubbed fetch and read the outgoing request, so a
   renamed factory, a dropped cap or a tool that leaks onto the wrong provider
   fails here before a user pays for it. The Anthropic stream fixtures are hand
   built in the Messages SSE shape the installed @ai-sdk/anthropic parses. */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PROVIDER_CONTRACT, anthropicWebSearch, webResearchNote } from '../contract'
import { createAiAdapter, type AiAdapterSpec } from '../aiAdapter'
import {
  MAX_SOURCES,
  RESEARCH_GUIDANCE,
  SEARCHES_PER_TURN,
  SEARCH_TOOL,
  noteSearchRefused,
  resetSearchRefusals,
  searchRefusalNotice,
  searchStepPlanner,
  searchToolFor,
  sourceCollector,
} from '../webResearch'
import { searchRefusalsVersion, subscribeSearchRefusals } from '../searchRefusals'
import { DEFAULT_SETTINGS } from '../../../domain/types'
import type { ConverseChunk, ToolExecutor, WeekContext } from '../types'
import type { SourceRef } from '../../../domain/types'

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

interface Captured {
  url: string
  headers: Headers
  body: Record<string, unknown>
}

function captureFetch(respond: (n: number) => Response) {
  const captured: Captured[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      captured.push({
        url: String(url),
        headers: new Headers(init?.headers as HeadersInit),
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      })
      return respond(captured.length)
    })
  )
  return captured
}

const reject400 = () =>
  new Response(JSON.stringify({ error: { message: 'nope' } }), { status: 400 })

async function run(
  spec: AiAdapterSpec,
  text = 'is a 90-minute focus block better?'
): Promise<{ chunks: ConverseChunk[]; err: unknown }> {
  const chunks: ConverseChunk[] = []
  let err: unknown = null
  try {
    for await (const c of createAiAdapter(spec).converse([{ role: 'user', text }], ctx, exec))
      chunks.push(c)
  } catch (e) {
    err = e
  }
  return { chunks, err }
}

type WireTool = { type?: string; name: string; max_uses?: number }
const toolsOf = (c: Captured) => (c.body.tools ?? []) as WireTool[]
const searchOf = (c: Captured) =>
  toolsOf(c).find((t) => t.name === SEARCH_TOOL || t.type === 'web_search')

const ANTHROPIC = (model = 'claude-sonnet-5', extra: Partial<AiAdapterSpec> = {}) =>
  ({ provider: 'anthropic', apiKey: 'sk-ant-x', model, ...extra }) as AiAdapterSpec
const OPENAI = (extra: Partial<AiAdapterSpec> = {}) =>
  ({ provider: 'openai', apiKey: 'sk-x', model: 'gpt-5.4-mini', ...extra }) as AiAdapterSpec

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  resetSearchRefusals()
})

describe('the outgoing request carries the search tool when on', () => {
  it('Anthropic 5-family: web_search_20260209, capped at three, with the guidance', async () => {
    const captured = captureFetch(reject400)
    await run(ANTHROPIC('claude-sonnet-5', { webResearch: true }))
    const tool = searchOf(captured[0])
    expect(tool).toMatchObject({
      type: 'web_search_20260209',
      name: 'web_search',
      max_uses: SEARCHES_PER_TURN,
    })
    // MEW's own tools still ride beside it
    expect(toolsOf(captured[0]).map((t) => t.name)).toContain('plan_blocks')
    expect(JSON.stringify(captured[0].body.system)).toContain('Web research is on')
  })

  it('Anthropic pre-4.6: web_search_20250305', async () => {
    const captured = captureFetch(reject400)
    await run(ANTHROPIC('claude-haiku-4-5', { webResearch: true }))
    expect(searchOf(captured[0])).toMatchObject({
      type: 'web_search_20250305',
      max_uses: SEARCHES_PER_TURN,
    })
  })

  it('OpenAI: the Responses web_search tool, with max_tool_calls at three', async () => {
    const captured = captureFetch(reject400)
    await run(OPENAI({ webResearch: true }))
    expect(toolsOf(captured[0]).some((t) => t.type === 'web_search')).toBe(true)
    expect(captured[0].body.max_tool_calls).toBe(SEARCHES_PER_TURN)
    expect(JSON.stringify(captured[0].body)).toContain('Web research is on')
  })
})

describe('and none when off, on Ollama, or on a transport without hosted search', () => {
  it.each([
    ['Anthropic, switch off', ANTHROPIC('claude-sonnet-5', { webResearch: false })],
    ['Anthropic, switch absent', ANTHROPIC('claude-sonnet-5')],
    ['OpenAI, switch off', OPENAI({ webResearch: false })],
    [
      'Anthropic, transport sets hostedSearch: false',
      ANTHROPIC('claude-sonnet-5', { webResearch: true, hostedSearch: false }),
    ],
  ])('%s', async (_label, spec) => {
    const captured = captureFetch(reject400)
    await run(spec)
    expect(searchOf(captured[0])).toBeUndefined()
    expect(captured[0].body).not.toHaveProperty('max_tool_calls')
    expect(JSON.stringify(captured[0].body)).not.toContain('Web research is on')
  })

  it('Ollama with the switch on: no search tool (no hosted search locally)', async () => {
    const captured = captureFetch(reject400)
    await run({
      provider: 'ollama',
      baseUrl: 'http://localhost:11434',
      model: 'llama3.2',
      webResearch: true,
    })
    expect(captured[0].url).toContain('localhost:11434/v1/chat/completions')
    const names = toolsOf(captured[0]).map(
      (t) => (t as { function?: { name?: string } }).function?.name ?? t.name
    )
    expect(names).toContain('plan_blocks')
    expect(names).not.toContain(SEARCH_TOOL)
    expect(PROVIDER_CONTRACT.ollama.hostedSearch).toBe(false)
  })

  it('every model gets the evidence table entry for a research question', async () => {
    const captured = captureFetch(reject400)
    await run(ANTHROPIC('claude-sonnet-5'))
    const system = JSON.stringify(captured[0].body.system)
    expect(system).toContain('<evidence>')
    expect(system).toContain('Leroy, 2009')
    // and a scheduling ask gets none
    const again = captureFetch(reject400)
    await run(ANTHROPIC('claude-sonnet-5'), 'block 90 minutes of deep work tomorrow')
    expect(JSON.stringify(again[0].body.system)).not.toContain('<evidence>')
  })
})

/* ── the per-turn cap ─────────────────────────────────────────────────── */

describe('three searches a turn, across every step of the tool loop', () => {
  const step = (searches: number, other = 0) => ({
    toolCalls: [
      ...Array.from({ length: searches }, () => ({ toolName: SEARCH_TOOL })),
      ...Array.from({ length: other }, () => ({ toolName: 'list_blocks' })),
    ],
  })

  it('Anthropic: each step may spend what is left; a spent budget drops the tool', async () => {
    const spec = ANTHROPIC('claude-sonnet-5', { webResearch: true })
    const tool = (await searchToolFor(spec))!
    const plan = searchStepPlanner(spec, tool, ['plan_blocks', SEARCH_TOOL])
    const maxUses = () => (tool as unknown as { args: { maxUses: number } }).args.maxUses
    expect(plan({ steps: [] })).toBeUndefined()
    expect(maxUses()).toBe(3)
    plan({ steps: [step(2, 1)] })
    expect(maxUses()).toBe(1)
    expect(plan({ steps: [step(2, 1), step(1, 1)] })).toEqual({ activeTools: ['plan_blocks'] })
  })

  it('OpenAI: the step carries max_tool_calls for what is left', async () => {
    const spec = OPENAI({ webResearch: true })
    const plan = searchStepPlanner(spec, (await searchToolFor(spec))!, ['plan_blocks', SEARCH_TOOL])
    expect(plan({ steps: [step(1)] })).toEqual({ providerOptions: { openai: { maxToolCalls: 2 } } })
    expect(plan({ steps: [step(3)] })).toEqual({ activeTools: ['plan_blocks'] })
  })

  it('on the wire: two searches then one, and the third request carries no search tool', async () => {
    const captured = captureFetch((n) =>
      n === 1
        ? anthropicSse(searchTurn(2, 'srv_a'))
        : n === 2
          ? anthropicSse(searchTurn(1, 'srv_b'))
          : anthropicSse(textTurn('Keep focus whole.'))
    )
    const { err } = await run(ANTHROPIC('claude-sonnet-5', { webResearch: true }))
    expect(err).toBeNull()
    expect(captured).toHaveLength(3)
    expect(searchOf(captured[0])?.max_uses).toBe(3)
    expect(searchOf(captured[1])?.max_uses).toBe(1)
    expect(searchOf(captured[2])).toBeUndefined()
    // MEW's own tools stay available after the budget is spent
    expect(toolsOf(captured[2]).map((t) => t.name)).toContain('list_blocks')
  })
})

/* ── sources ──────────────────────────────────────────────────────────── */

describe('a source part yields { sources }', () => {
  it('cited pages first, one per URL, http(s) only', async () => {
    captureFetch(() =>
      anthropicSse([
        start(),
        ...searchBlocks(0, 'srv_1', [
          { url: 'https://example.org/hit', title: 'A search hit' },
          { url: 'https://example.org/cited', title: 'The cited page' },
        ]),
        ...citedText(2, 'Keep focus in one stretch.', [
          { url: 'https://example.org/cited', title: 'The cited page' },
          { url: 'https://example.org/cited', title: 'The cited page' },
        ]),
        ...finish('end_turn'),
      ])
    )
    const { chunks, err } = await run(ANTHROPIC('claude-sonnet-5', { webResearch: true }))
    expect(err).toBeNull()
    expect(chunks.filter((c) => typeof c === 'string').join('')).toBe('Keep focus in one stretch.')
    const sources = chunks.filter(
      (c): c is { sources: { url: string }[] } => typeof c === 'object' && 'sources' in c
    )
    expect(sources).toEqual([
      { sources: [{ url: 'https://example.org/cited', title: 'The cited page' }] },
    ])
  })

  it('a search with no citation shows the pages it returned; caps at MAX_SOURCES', () => {
    const c = sourceCollector()
    for (let i = 0; i < 8; i++)
      c.add({
        sourceType: 'url',
        url: `https://example.org/${i}`,
        providerMetadata: { anthropic: { pageAge: null } },
      })
    c.add({ sourceType: 'url', url: 'javascript:alert(1)' })
    c.add({ sourceType: 'document' })
    expect(c.take()).toHaveLength(MAX_SOURCES)
    expect(c.take()[0]).toEqual({ url: 'https://example.org/0' })
  })

  it('a turn with no sources yields no sources chunk', async () => {
    captureFetch(() => anthropicSse(textTurn('Done.')))
    const { chunks } = await run(ANTHROPIC('claude-sonnet-5', { webResearch: true }))
    expect(chunks.some((c) => typeof c === 'object' && 'sources' in c)).toBe(false)
  })

  it('a keyed reply that quotes the evidence table, with no pages of its own, pins the paper', async () => {
    const sourcesOf = (chunks: ConverseChunk[]) =>
      chunks.find((c): c is { sources: SourceRef[] } => typeof c === 'object' && 'sources' in c)
    /* search off: the answer comes from the <evidence> note and names the paper */
    captureFetch(() =>
      anthropicSse(
        textTurn(
          'Keep focus in one stretch sized to the work; two lab experiments agree (Leroy, 2009).'
        )
      )
    )
    const quoted = await run(ANTHROPIC('claude-sonnet-5', { webResearch: false }))
    expect(sourcesOf(quoted.chunks)).toEqual({
      sources: [{ url: 'https://doi.org/10.1016/j.obhdp.2009.04.002', title: 'Leroy, 2009' }],
    })
    /* a reply that names no paper pins none; another question pins none */
    captureFetch(() => anthropicSse(textTurn('Keep focus in one stretch sized to the work.')))
    expect(sourcesOf((await run(ANTHROPIC('claude-sonnet-5'))).chunks)).toBeUndefined()
    captureFetch(() => anthropicSse(textTurn('Leroy 2009 is a paper.')))
    expect(
      sourcesOf((await run(ANTHROPIC('claude-sonnet-5'), 'what is on today?')).chunks)
    ).toBeUndefined()
  })
})

/* ── a provider that turns the search tool away ────────────────────────── */

/* Anthropic's documented answer for an organization whose admin has web
   search switched off: a 400 invalid_request_error saying it is not enabled */
const anthropicRefusal = () =>
  new Response(
    JSON.stringify({
      type: 'error',
      error: {
        type: 'invalid_request_error',
        message: 'Web search is not enabled for this organization.',
      },
    }),
    { status: 400, headers: { 'content-type': 'application/json' } }
  )
const openaiRefusal = () =>
  new Response(
    JSON.stringify({
      error: {
        message: "Hosted tool 'web_search' is not available for this organization.",
        type: 'invalid_request_error',
        param: 'tools',
        code: null,
      },
    }),
    { status: 400, headers: { 'content-type': 'application/json' } }
  )

const textOf = (chunks: ConverseChunk[]) =>
  chunks.filter((c): c is string => typeof c === 'string').join('')

describe('a provider that turns the search tool away', () => {
  it('Anthropic: the turn reruns once with MEW tools only, says so once, and search stays off for the key', async () => {
    const captured = captureFetch((n) =>
      n === 1 ? anthropicRefusal() : anthropicSse(textTurn('Shorter blocks suit most people.'))
    )
    const spec = ANTHROPIC('claude-sonnet-5', { webResearch: true })
    const first = await run(spec)
    expect(first.err).toBeNull()
    expect(captured).toHaveLength(2)
    expect(searchOf(captured[0])).toBeDefined()
    /* the rerun: MEW's own tools, the search tool and its guidance gone */
    expect(searchOf(captured[1])).toBeUndefined()
    expect(toolsOf(captured[1]).map((t) => t.name)).toContain('plan_blocks')
    expect(JSON.stringify(captured[1].body.system)).not.toContain('Web research is on')
    const said = textOf(first.chunks)
    expect(said).toMatch(/^Shorter blocks suit most people\./)
    expect(said).toContain(
      'Anthropic turned web search away for this key, so I answered from what I know'
    )
    expect(said).toContain('Claude Console under Settings → Capabilities')
    /* the next turn on the same key asks once, without the tool, and quietly */
    const next = await run(spec)
    expect(captured).toHaveLength(3)
    expect(searchOf(captured[2])).toBeUndefined()
    expect(textOf(next.chunks)).toBe('Shorter blocks suit most people.')
    /* another key asks the provider again */
    await run(ANTHROPIC('claude-sonnet-5', { webResearch: true, apiKey: 'sk-ant-other-key' }))
    expect(searchOf(captured[3])).toBeDefined()
  })

  it('OpenAI: the same rerun without the hosted tool or its cap, and the same one-time line', async () => {
    const captured = captureFetch((n) =>
      n === 1 ? openaiRefusal() : openaiSse('Shorter blocks suit most people.')
    )
    const spec = OPENAI({ webResearch: true })
    const first = await run(spec)
    expect(first.err).toBeNull()
    expect(captured).toHaveLength(2)
    expect(toolsOf(captured[0]).some((t) => t.type === 'web_search')).toBe(true)
    expect(toolsOf(captured[1]).some((t) => t.type === 'web_search')).toBe(false)
    expect(captured[1].body.max_tool_calls).toBeUndefined()
    const said = textOf(first.chunks)
    expect(said).toMatch(/^Shorter blocks suit most people\./)
    expect(said).toContain('OpenAI turned web search away for this key')
    const next = await run(spec)
    expect(captured).toHaveLength(3)
    expect(toolsOf(captured[2]).some((t) => t.type === 'web_search')).toBe(false)
    expect(textOf(next.chunks)).toBe('Shorter blocks suit most people.')
  })

  it('the refused first request leaves no unhandled rejection behind, as a browser runs it', async () => {
    /* the SDK settles a turn with no output by rejecting its result promises;
       outside Node (process.release.name is not "node") its tracing hook
       leaves one derived promise unobserved unless telemetry is off */
    const release = process.release
    Object.defineProperty(process, 'release', {
      value: { ...release, name: 'browser' },
      configurable: true,
    })
    const unhandled: unknown[] = []
    const note = (r: unknown) => unhandled.push(r)
    process.on('unhandledRejection', note)
    try {
      captureFetch((n) =>
        n === 1 ? anthropicRefusal() : anthropicSse(textTurn('Shorter blocks suit most people.'))
      )
      const { err, chunks } = await run(ANTHROPIC('claude-sonnet-5', { webResearch: true }))
      expect(err).toBeNull()
      expect(textOf(chunks)).toMatch(/^Shorter blocks suit most people\./)
      for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 5))
    } finally {
      process.off('unhandledRejection', note)
      Object.defineProperty(process, 'release', { value: release, configurable: true })
    }
    expect(unhandled).toEqual([])
  })

  it('after a MEW tool ran, a search 400 ends the turn there: no rerun, one honest line', async () => {
    /* step 1 runs MEW's list_blocks; step 2's request comes back refused. A
       rerun could repeat what step 1 did, so the turn stops where it stands. */
    const captured = captureFetch((n) =>
      n === 1 ? anthropicSse(searchTurn(0, 'a')) : anthropicRefusal()
    )
    const spec = ANTHROPIC('claude-sonnet-5', { webResearch: true })
    const first = await run(spec)
    expect(first.err).toBeNull()
    expect(captured).toHaveLength(2)
    expect(searchOf(captured[1])).toBeDefined()
    const said = textOf(first.chunks)
    expect(said).toBe(
      "(Everything above went through. Anthropic turned web search away for this key partway through, so I stopped there. Ask again and I answer from what I know and MEW's evidence table. An admin can switch web search on in the Claude Console under Settings → Capabilities; MEW tries web search again the next time you open the app.)"
    )
    /* the next turn asks without the tool, quietly */
    captured.length = 0
    captureFetch(() => anthropicSse(textTurn('Shorter blocks suit most people.')))
    const next = await run(spec)
    expect(textOf(next.chunks)).toBe('Shorter blocks suit most people.')
  })

  it('a search 400 that says nothing of a switch: the rerun line leaves the admin out', async () => {
    const captured = captureFetch((n) =>
      n === 1
        ? new Response(
            JSON.stringify({
              type: 'error',
              error: {
                type: 'invalid_request_error',
                message: 'Invalid encrypted_content in web_search_tool_result block.',
              },
            }),
            { status: 400, headers: { 'content-type': 'application/json' } }
          )
        : anthropicSse(textTurn('Shorter blocks suit most people.'))
    )
    const said = textOf((await run(ANTHROPIC('claude-sonnet-5', { webResearch: true }))).chunks)
    expect(captured).toHaveLength(2)
    expect(said).toContain('Anthropic turned web search away for this key, so I answered')
    expect(said).toContain('MEW tries web search again the next time you open the app.)')
    expect(said).not.toContain('admin')
  })

  it('any other 400 keeps its usual path: one request, the error to the store, search kept', async () => {
    const captured = captureFetch(reject400)
    const spec = ANTHROPIC('claude-sonnet-5', { webResearch: true })
    const { err } = await run(spec)
    expect(err).toBeTruthy()
    expect(captured).toHaveLength(1)
    await run(spec)
    expect(searchOf(captured[1])).toBeDefined()
  })

  it('a refusal on a turn with search off is the usual error', async () => {
    const captured = captureFetch(anthropicRefusal)
    const { err } = await run(ANTHROPIC('claude-sonnet-5', { webResearch: false }))
    expect(err).toBeTruthy()
    expect(captured).toHaveLength(1)
  })
})

/* ── the words ────────────────────────────────────────────────────────── */

describe('the guidance and the Settings line', () => {
  const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/gi

  it('the guidance says what to do: zero negations, privacy and strength both covered', () => {
    expect(RESEARCH_GUIDANCE.match(NEGATION)).toBeNull()
    /* the refusal line, for each provider, in the same voice, said once */
    for (const spec of [ANTHROPIC(), OPENAI()]) {
      expect(searchRefusalNotice(spec)).toBe('') // a key the provider kept the tool for
      noteSearchRefused(spec)
      const line = searchRefusalNotice(spec)
      expect(line).toContain('turned web search away for this key')
      expect(line.match(NEGATION)).toBeNull()
      expect(searchRefusalNotice(spec)).toBe('')
    }
    resetSearchRefusals()
    noteSearchRefused(ANTHROPIC())
    expect(searchRefusalNotice(ANTHROPIC(), true).match(NEGATION)).toBeNull()
    expect(RESEARCH_GUIDANCE).toContain('Keep names, calendar details and private notes inside MEW')
    expect(RESEARCH_GUIDANCE).toContain('several trials agree')
  })

  it('the Settings line names the provider and the billing, or the evidence table', () => {
    const keyed = { ...DEFAULT_SETTINGS, anthropicKey: 'sk-ant-x' }
    expect(webResearchNote(keyed)).toBe(
      'When you ask what research says, or about something current, MEW can search the web, up to three searches a turn, and lists its sources under the reply. MEW asks for each search in general terms, and Anthropic runs it. Each search is billed to your Anthropic key, plus the tokens its results add.'
    )
    expect(webResearchNote({ ...keyed, remoteProvider: 'openai', openaiKey: 'sk-x' })).toContain(
      'MEW asks for each search in general terms, and OpenAI runs it. Each search is billed to your OpenAI key, plus the tokens its results add.'
    )
    for (const s of [
      keyed,
      { ...keyed, modelLocation: 'local' as const },
      { ...keyed, remoteProvider: 'openai' as const, modelAccess: 'plan' as const },
      DEFAULT_SETTINGS,
    ])
      expect(webResearchNote(s).match(NEGATION)).toBeNull()
    expect(webResearchNote({ ...keyed, modelLocation: 'local' })).toContain(
      "MEW's built-in evidence table"
    )
    expect(webResearchNote(DEFAULT_SETTINGS)).toContain('Add your Anthropic key')
    /* a ChatGPT plan's turns run MEW's tools only (#241): the line says so */
    expect(
      webResearchNote({ ...keyed, remoteProvider: 'openai', modelAccess: 'plan' as const })
    ).toBe(
      "With your ChatGPT plan, research questions get answers from MEW's built-in evidence table. Switch to your OpenAI key for live, cited web search."
    )
  })

  it('with the switch off, each line says what answers research questions now, and what the switch brings', () => {
    const off = { ...DEFAULT_SETTINGS, webResearch: 'off' as const }
    const keyed = { ...off, anthropicKey: 'sk-ant-x' }
    expect(webResearchNote(keyed)).toBe(
      "Research questions get answers from what the model knows and MEW's built-in evidence table. Switch this on and Anthropic runs live, cited web searches, billed to your Anthropic key."
    )
    expect(webResearchNote({ ...keyed, remoteProvider: 'openai', openaiKey: 'sk-x' })).toContain(
      'Switch this on and OpenAI runs live, cited web searches, billed to your OpenAI key.'
    )
    expect(webResearchNote(off)).toBe(
      "Research questions get answers from MEW's built-in evidence table. Add your Anthropic key and switch this on for live, cited web search."
    )
    expect(webResearchNote({ ...keyed, modelLocation: 'local' })).toContain(
      'Switch to an Anthropic or OpenAI key and turn this on for live, cited web search.'
    )
    expect(
      webResearchNote({ ...keyed, remoteProvider: 'openai', modelAccess: 'plan' as const })
    ).toContain('Switch to your OpenAI key and turn this on for live, cited web search.')
    /* every off line differs from its on line, and says it in positive terms */
    for (const s of [
      keyed,
      off,
      { ...keyed, modelLocation: 'local' as const },
      { ...keyed, remoteProvider: 'openai' as const, modelAccess: 'plan' as const },
    ]) {
      expect(webResearchNote(s)).not.toBe(webResearchNote({ ...s, webResearch: 'on' }))
      expect(webResearchNote(s).match(NEGATION)).toBeNull()
    }
  })

  it('after a refusal, the line says search is off for this key until the app next opens, and where to switch it on', async () => {
    const keyed = { ...DEFAULT_SETTINGS, anthropicKey: 'sk-ant-x' }
    const promise = webResearchNote(keyed)
    captureFetch((n) =>
      n === 1 ? anthropicRefusal() : anthropicSse(textTurn('Shorter blocks suit most people.'))
    )
    await run(ANTHROPIC('claude-sonnet-5', { webResearch: true }))
    expect(webResearchNote(keyed)).toBe(
      "Anthropic turned web search away for this key, so research questions get answers from what the model knows and MEW's built-in evidence table. MEW asks Anthropic again the next time you open the app. An admin can switch web search on in the Claude Console under Settings → Capabilities."
    )
    expect(webResearchNote(keyed).match(NEGATION)).toBeNull()
    /* switched off after the refusal, the line stays true: search waits for the app to reopen */
    expect(webResearchNote({ ...keyed, webResearch: 'off' as const })).toBe(
      "Anthropic turned web search away for this key, so research questions get answers from what the model knows and MEW's built-in evidence table. MEW asks Anthropic again the next time you open the app with this switch on. An admin can switch web search on in the Claude Console under Settings → Capabilities."
    )
    /* another key is asked again, and its line is the usual one */
    expect(webResearchNote({ ...keyed, anthropicKey: 'sk-ant-other-key' })).toBe(promise)
    /* a 400 that names no switch leaves the admin out */
    resetSearchRefusals()
    noteSearchRefused(ANTHROPIC())
    expect(webResearchNote(keyed)).not.toContain('admin')
    expect(webResearchNote(keyed)).toContain('turned web search away for this key')
  })

  it('a refusal tells subscribers once per key, and the Settings card subscribes', () => {
    /* the card reads the refusal store through useSyncExternalStore */
    const settings = readFileSync(
      path.resolve(__dirname, '../../../ui/pages/SettingsPage.tsx'),
      'utf8'
    )
    expect(settings).toContain(
      'useSyncExternalStore(subscribeSearchRefusals, searchRefusalsVersion, searchRefusalsVersion)'
    )
    const seen: number[] = []
    const stop = subscribeSearchRefusals(() => seen.push(searchRefusalsVersion()))
    noteSearchRefused(OPENAI())
    noteSearchRefused(OPENAI()) // the same key again: one record
    stop()
    expect(seen).toHaveLength(1)
  })

  it('web research ships on by default', () => {
    expect(DEFAULT_SETTINGS.webResearch).toBe('on')
  })

  it('the Anthropic variant follows the model generation', () => {
    expect(anthropicWebSearch('claude-sonnet-5')).toBe('webSearch_20260209')
    expect(anthropicWebSearch('claude-opus-4-6')).toBe('webSearch_20260209')
    expect(anthropicWebSearch('claude-haiku-4-5')).toBe('webSearch_20250305')
    expect(anthropicWebSearch('claude-3-5-sonnet-20241022')).toBe('webSearch_20250305')
  })
})

/* ── Anthropic Messages SSE fixtures ──────────────────────────────────── */

type Ev = Record<string, unknown>

function anthropicSse(events: Ev[]): Response {
  const enc = new TextEncoder()
  return new Response(
    new ReadableStream({
      start(c) {
        for (const e of events)
          c.enqueue(enc.encode(`event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`))
        c.close()
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } }
  )
}

const start = (): Ev => ({
  type: 'message_start',
  message: {
    id: 'msg_1',
    model: 'claude-sonnet-5',
    role: 'assistant',
    content: [],
    usage: { input_tokens: 10 },
  },
})

const finish = (reason: string): Ev[] => [
  { type: 'message_delta', delta: { stop_reason: reason }, usage: { output_tokens: 5 } },
  { type: 'message_stop' },
]

/** one hosted search: the call, then its results, at block indexes i and i+1 */
function searchBlocks(i: number, id: string, hits: { url: string; title: string }[]): Ev[] {
  return [
    {
      type: 'content_block_start',
      index: i,
      content_block: {
        type: 'server_tool_use',
        id,
        name: 'web_search',
        input: { query: 'focus length' },
      },
    },
    { type: 'content_block_stop', index: i },
    {
      type: 'content_block_start',
      index: i + 1,
      content_block: {
        type: 'web_search_tool_result',
        tool_use_id: id,
        content: hits.map((h) => ({
          type: 'web_search_result',
          url: h.url,
          title: h.title,
          encrypted_content: 'enc',
          page_age: null,
        })),
      },
    },
    { type: 'content_block_stop', index: i + 1 },
  ]
}

/** a step that runs `n` hosted searches, then calls MEW's list_blocks */
function searchTurn(n: number, id: string): Ev[] {
  const blocks: Ev[] = []
  for (let k = 0; k < n; k++)
    blocks.push(
      ...searchBlocks(k * 2, `${id}${k}`, [{ url: `https://example.org/${id}${k}`, title: 'hit' }])
    )
  const t = n * 2
  return [
    start(),
    ...blocks,
    {
      type: 'content_block_start',
      index: t,
      content_block: { type: 'tool_use', id: `toolu_${id}`, name: 'list_blocks', input: {} },
    },
    {
      type: 'content_block_delta',
      index: t,
      delta: { type: 'input_json_delta', partial_json: '{"day":0}' },
    },
    { type: 'content_block_stop', index: t },
    ...finish('tool_use'),
  ]
}

/** a text block at index i whose words cite the given pages */
function citedText(i: number, text: string, cites: { url: string; title: string }[]): Ev[] {
  return [
    { type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: i, delta: { type: 'text_delta', text } },
    ...cites.map((c) => ({
      type: 'content_block_delta',
      index: i,
      delta: {
        type: 'citations_delta',
        citation: {
          type: 'web_search_result_location',
          cited_text: text,
          url: c.url,
          title: c.title,
          encrypted_index: 'idx',
        },
      },
    })),
    { type: 'content_block_stop', index: i },
  ]
}

function textTurn(text: string): Ev[] {
  return [start(), ...citedText(0, text, []), ...finish('end_turn')]
}

/* ── an OpenAI Responses SSE fixture: one message, then completed ─────── */

function openaiSse(text: string): Response {
  const enc = new TextEncoder()
  const events: Ev[] = [
    {
      type: 'response.created',
      response: { id: 'resp_1', created_at: 1, model: 'gpt-5.4-mini' },
    },
    { type: 'response.output_item.added', output_index: 0, item: { type: 'message', id: 'msg_1' } },
    { type: 'response.output_text.delta', item_id: 'msg_1', output_index: 0, delta: text },
    {
      type: 'response.completed',
      response: { usage: { input_tokens: 10, output_tokens: 5 } },
    },
  ]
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
