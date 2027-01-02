import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../../domain/types'
import { chatGptAccessToken } from '../../desktop'
import { listChatGptModels } from '../../chatgpt'
import { createChatGptPlanAdapter } from '../chatgptPlan'
import { selectAdapters } from '../index'
import { getChatGptPlanIssue, setChatGptPlanIssue } from '../planState'
import type { ConverseChunk, ModelPort, ToolExecutor, WeekContext } from '../types'

vi.mock('../../desktop', () => ({
  chatGptAccessToken: vi.fn(),
}))

const ctx: WeekContext = {
  todayKey: '2026-06-18',
  todayLabel: 'Thursday, June 18',
  nowLabel: '9:40',
  weekSummary: ['today (2026-06-18): 9:00 deck [work]'],
  realisticBestH: 5,
  mewsToday: 0,
  recallLines: [],
  brainOn: false,
  prefLines: [],
  insightLines: [],
}

function sse(events: unknown[]): Response {
  const encoder = new TextEncoder()
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const event of events)
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
        controller.close()
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } }
  )
}

function completed() {
  return {
    type: 'response.completed',
    sequence_number: 1,
    response: { status: 'completed', incomplete_details: null },
  }
}

async function drain(adapter: ModelPort): Promise<string> {
  let text = ''
  for await (const chunk of adapter.converse([{ role: 'user', text: 'jot deck outline' }], ctx, {
    capture: vi.fn(() => 'Jotted deck outline.'),
  } as unknown as ToolExecutor) as AsyncIterable<ConverseChunk>) {
    if (typeof chunk === 'string') text += chunk
  }
  return text
}

/* signed in, unless a case signs out: every request reads the token (SEC 6) */
beforeEach(() => {
  vi.mocked(chatGptAccessToken).mockResolvedValue({ token: 'test-plan-access', expiresAt: 1 })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  setChatGptPlanIssue(null)
})

describe('ChatGPT plan Responses transport', () => {
  it('sends the preview wire contract and loops a streamed namespaced tool result back', async () => {
    vi.mocked(chatGptAccessToken).mockResolvedValue({ token: 'test-plan-access', expiresAt: 1 })
    const requests: { url: string; headers: Headers; body: Record<string, unknown> }[] = []
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({
        url: String(input),
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body)),
      })
      if (requests.length === 1) {
        return sse([
          {
            type: 'response.output_item.done',
            output_index: 0,
            item: {
              type: 'function_call',
              status: 'completed',
              id: 'fc_test',
              call_id: 'call_test',
              name: 'capture_intention',
              arguments: '{"title":"deck outline"}',
              namespace: 'mew',
            },
          },
          completed(),
        ])
      }
      return sse([
        {
          type: 'response.output_item.added',
          output_index: 0,
          item: {
            type: 'message',
            id: 'msg_test',
            status: 'in_progress',
            role: 'assistant',
            content: [],
          },
        },
        {
          type: 'response.output_text.delta',
          item_id: 'msg_test',
          output_index: 0,
          content_index: 0,
          delta: 'Jotted deck outline.',
        },
        {
          type: 'response.output_item.done',
          output_index: 0,
          item: { type: 'message', id: 'msg_test', status: 'completed' },
        },
        completed(),
      ])
    })
    vi.stubGlobal('fetch', fetchSpy)
    const adapter = await createChatGptPlanAdapter('gpt-test-plan')
    expect(await drain(adapter)).toContain('Jotted deck outline.')
    expect(requests).toHaveLength(2)
    const first = requests[0]
    expect(first.url).toBe('https://api.openai.com/v1/responses')
    expect(first.headers.get('authorization')).toBe('Bearer test-plan-access')
    expect(first.body.store).toBe(false)
    expect(first.body.stream).toBe(true)
    expect(first.body).not.toHaveProperty('max_output_tokens')
    expect(first.body).not.toHaveProperty('previous_response_id')
    expect(first.body).not.toHaveProperty('temperature')
    expect(first.body.instructions).toContain('You are MEW')
    expect(first.body.instructions).toContain('<today>')
    expect(JSON.stringify(first.body.input)).not.toContain('"role":"system"')
    expect(first.body.tools).toHaveLength(1)
    const namespace = (first.body.tools as Record<string, unknown>[])[0]
    expect(namespace).toMatchObject({ type: 'namespace', name: 'mew' })
    const tools = namespace.tools as Record<string, unknown>[]
    expect(tools.some((tool) => tool.name === 'capture_intention')).toBe(true)
    expect(JSON.stringify(first.body)).not.toMatch(
      /web_search|file_search|code_interpreter|tool_search/
    )
    expect(JSON.stringify(requests[1].body.input)).toContain('function_call_output')
    expect(JSON.stringify(requests[1].body.input)).toContain('Jotted deck outline.')
  })

  it('reads the access token for each request (SEC 6): the next step carries the current one', async () => {
    const tokens = ['first-plan-access', 'refreshed-plan-access']
    vi.mocked(chatGptAccessToken).mockImplementation(async () => ({
      token: tokens[0],
      expiresAt: 1,
    }))
    const sent: (string | null)[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        sent.push(new Headers(init?.headers).get('authorization'))
        /* Rust refreshed the token while the first step ran */
        tokens.shift()
        return sent.length === 1
          ? sse([
              {
                type: 'response.output_item.done',
                output_index: 0,
                item: {
                  type: 'function_call',
                  status: 'completed',
                  id: 'fc_test',
                  call_id: 'call_test',
                  name: 'capture_intention',
                  arguments: '{"title":"deck outline"}',
                  namespace: 'mew',
                },
              },
              completed(),
            ])
          : sse([completed()])
      })
    )
    await drain(await createChatGptPlanAdapter('gpt-test-plan'))
    expect(sent).toEqual(['Bearer first-plan-access', 'Bearer refreshed-plan-access'])
  })

  it('a signed-out session sends no request and says the sign-in line (SEC 6)', async () => {
    vi.mocked(chatGptAccessToken)
      .mockResolvedValueOnce({ token: 'test-plan-access', expiresAt: 1 })
      .mockResolvedValue(null)
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const adapter = await createChatGptPlanAdapter('gpt-test-plan')
    await expect(drain(adapter)).rejects.toMatchObject({
      mewNote:
        'Your ChatGPT plan is signed out. Choose Continue with ChatGPT in Settings to sign in again',
    })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(getChatGptPlanIssue()).toBe('signed-out')
  })

  it('lifts a legacy system item into instructions and rejects a different endpoint', async () => {
    const fetchSpy = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{}', { status: 400 })
    )
    vi.stubGlobal('fetch', fetchSpy)
    const { chatGptPlanFetch } = await import('../chatgptPlan')
    await chatGptPlanFetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      body: JSON.stringify({
        input: [{ type: 'message', role: 'system', content: 'Use the week context.' }],
        instructions: 'You are MEW',
        max_output_tokens: 100,
        store: true,
        stream: false,
      }),
    })
    const body = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body)) as Record<string, unknown>
    expect(body.instructions).toBe('You are MEW\n\nUse the week context.')
    expect(body.input).toEqual([])
    expect(body.store).toBe(false)
    expect(body.stream).toBe(true)
    expect(body).not.toHaveProperty('max_output_tokens')
    expect(new Headers(fetchSpy.mock.calls[0][1]?.headers).get('authorization')).toBe(
      'Bearer test-plan-access'
    )
    await expect(
      chatGptPlanFetch('https://example.test/v1/responses', { method: 'POST', body: '{}' })
    ).rejects.toThrow('Responses API')
  })

  it.each([
    ['subscription_sharing_user_not_eligible', 'not-eligible'],
    ['subscription_sharing_usage_limit_exceeded', 'usage-limit'],
  ] as const)('maps %s to its Settings recovery', async (code, expected) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: { code } }), { status: 403 }))
    )
    const { chatGptPlanFetch } = await import('../chatgptPlan')
    await chatGptPlanFetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      body: '{}',
    })
    expect(getChatGptPlanIssue()).toBe(expected)
  })

  it('returns a terminal refresh failure to the sign-in action', async () => {
    vi.mocked(chatGptAccessToken).mockRejectedValue(new Error('the saved session expired'))
    await expect(listChatGptModels()).rejects.toThrow('saved session expired')
    expect(getChatGptPlanIssue()).toBe('signed-out')
  })

  it('the keyless floor answers when no plan transport is available', async () => {
    vi.mocked(chatGptAccessToken).mockResolvedValue(null)
    const chain = selectAdapters(
      {
        ...DEFAULT_SETTINGS,
        modelLocation: 'remote',
        remoteProvider: 'openai',
        modelAccess: 'plan',
        openaiKey: '',
      },
      () => new Date(2026, 5, 18, 9, 40)
    )
    expect(chain.map((adapter) => adapter.id)).toEqual(['openai', 'rules'])
    await expect(drain(chain[0])).rejects.toThrow('Continue with ChatGPT')
    await expect(drain(chain[1])).resolves.not.toBe('')
  })

  it('feeds the picker only visible account models, preserving server order', async () => {
    vi.mocked(chatGptAccessToken).mockResolvedValue({ token: 'test-plan-access', expiresAt: 1 })
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              models: [
                { slug: 'gpt-b', display_name: 'Model B', visibility: 'list' },
                { slug: 'gpt-hidden', display_name: 'Hidden', visibility: 'internal' },
                { slug: 'gpt-a', display_name: 'Model A', visibility: 'list' },
              ],
            })
          )
      )
    )
    await expect(listChatGptModels()).resolves.toEqual([
      { slug: 'gpt-b', label: 'Model B' },
      { slug: 'gpt-a', label: 'Model A' },
    ])
  })
})
