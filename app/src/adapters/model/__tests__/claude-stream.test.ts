import { describe, expect, it, vi } from 'vitest'
import {
  CLAUDE_STOPPED,
  CLAUDE_TURN_FAILED,
  readClaudeStream,
  type ClaudeStreamOptions,
} from '../claudeStream'
import type { ConverseChunk } from '../types'

const INIT = JSON.stringify({
  type: 'system',
  subtype: 'init',
  mcp_servers: [{ name: 'mew', status: 'connected' }],
})

function delta(type: string, text: string): string {
  return JSON.stringify({
    type: 'stream_event',
    event: {
      type: 'content_block_delta',
      delta: type === 'text_delta' ? { type, text } : { type, thinking: text },
    },
  })
}

async function collect(
  lines: string[],
  reasoning = false,
  options: ClaudeStreamOptions = {}
): Promise<ConverseChunk[]> {
  const chunks: ConverseChunk[] = []
  for await (const chunk of readClaudeStream(
    (async function* () {
      yield* lines
    })(),
    { reasoning, ...options }
  )) {
    chunks.push(chunk)
  }
  return chunks
}

describe('Claude Code NDJSON stream', () => {
  it('turns text deltas into text chunks', async () => {
    const chunks = await collect([
      INIT,
      delta('text_delta', 'done — '),
      delta('text_delta', 'your block is held.'),
      JSON.stringify({ type: 'result', subtype: 'success', is_error: false }),
    ])
    expect(chunks).toEqual(['done — ', 'your block is held.'])
  })

  it('shows thinking as activity and captures reasoning only when enabled', async () => {
    const lines = [
      INIT,
      delta('thinking_delta', 'Place the deck'),
      delta('thinking_delta', ' before lunch.'),
      delta('text_delta', 'done.'),
      JSON.stringify({ type: 'result', subtype: 'success', is_error: false }),
    ]
    expect(await collect(lines)).toEqual([{ activity: 'thinking it through…' }, 'done.'])
    expect(await collect(lines, true)).toEqual([
      { activity: 'thinking it through…' },
      { reasoning: 'Place the deck before lunch.' },
      'done.',
    ])
  })

  it('surfaces an API retry without inventing reply text', async () => {
    const chunks = await collect([
      INIT,
      JSON.stringify({ type: 'system', subtype: 'api_retry', attempt: 1 }),
      delta('text_delta', 'back on track.'),
      JSON.stringify({ type: 'result', subtype: 'success', is_error: false }),
    ])
    expect(chunks).toEqual([{ activity: 'reconnecting to Claude…' }, 'back on track.'])
  })

  it('throws a ready note for an error result even when subtype says success', async () => {
    await expect(
      collect([INIT, JSON.stringify({ type: 'result', subtype: 'success', is_error: true })])
    ).rejects.toMatchObject({
      mewNote:
        'Claude Code ended this turn with an error. Restart MEW, and your next message starts it fresh.',
    })
  })

  it('names the plan usage limit', async () => {
    await expect(
      collect([INIT, JSON.stringify({ type: 'result', subtype: 'rate_limit', is_error: true })])
    ).rejects.toMatchObject({ mewNote: expect.stringContaining('usage limit') })
  })

  it('turns an early child exit into a fixing note', async () => {
    const lines = (async function* () {
      yield INIT
      throw new Error('child exited')
    })()
    await expect(async () => {
      for await (const _ of readClaudeStream(lines)) void _
    }).rejects.toMatchObject({ mewNote: CLAUDE_STOPPED })
    /* My plan is already chosen when this shows: the line says what is true, and no
       resend, since the rules floor may already have acted on the message (task 95) */
    expect(CLAUDE_STOPPED).toBe(
      'Claude Code stopped before finishing this turn. Your next message starts it fresh.'
    )
  })

  it('rejects an init that does not connect MEW tools', async () => {
    await expect(
      collect([JSON.stringify({ type: 'system', subtype: 'init', mcp_servers: [] })])
    ).rejects.toMatchObject({ mewNote: expect.stringContaining('Local tool server') })
  })
})

/* Web research on the Claude plan. The shapes are Claude Code 2.1.336's own, read from
   the installed program (no model turn): its WebSearch tool_use, the tool_result the model
   reads ("Web search results for query: …" then one "Links: [{title,url}]" line per
   search), and the structured output it puts on that user message as tool_use_result
   ({ query, results: [{ tool_use_id, content: [{ title, url }] }], durationSeconds }). */
describe('Claude Code WebSearch in the stream', () => {
  const RESULT = JSON.stringify({ type: 'result', subtype: 'success', is_error: false })
  const A = { title: 'Leisure scheduling trial', url: 'https://a.example/trial' }
  const B = { title: 'Time-use survey', url: 'https://b.example/survey' }

  function search(id: string, query = 'does scheduling leisure reduce enjoyment'): string[] {
    return [
      JSON.stringify({
        type: 'stream_event',
        event: {
          type: 'content_block_start',
          index: 1,
          content_block: { type: 'tool_use', id, name: 'WebSearch', input: {} },
        },
      }),
      JSON.stringify({
        type: 'assistant',
        message: {
          role: 'assistant',
          content: [{ type: 'tool_use', id, name: 'WebSearch', input: { query } }],
        },
      }),
    ]
  }

  function answered(
    id: string,
    pages: { title: string; url: string }[],
    structured = true,
    query = 'does scheduling leisure reduce enjoyment'
  ): string {
    return JSON.stringify({
      type: 'user',
      message: {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: id,
            content: `Web search results for query: "${query}"\n\nLinks: ${JSON.stringify(pages)}\n\nREMINDER: You MUST include the sources above in your response to the user using markdown hyperlinks.`,
          },
        ],
      },
      ...(structured
        ? {
            tool_use_result: {
              query,
              results: [{ tool_use_id: 'srvtoolu_1', content: pages }],
              durationSeconds: 1.4,
            },
          }
        : {}),
    })
  }

  function failed(id: string, said: string): string {
    return JSON.stringify({
      type: 'user',
      message: {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: id,
            is_error: true,
            content: `<tool_use_error>Error: ${said}</tool_use_error>`,
          },
        ],
      },
    })
  }

  it('pins the pages the reply links as its sources row, after the text', async () => {
    const chunks = await collect([
      INIT,
      ...search('toolu_1'),
      answered('toolu_1', [A, B]),
      delta(
        'text_delta',
        `One trial found scheduled leisure felt more like work ([trial](${A.url})).`
      ),
      RESULT,
    ])
    expect(chunks).toEqual([
      `One trial found scheduled leisure felt more like work ([trial](${A.url})).`,
      { sources: [A] },
    ])
  })

  it('shows every page a search returned when the reply links none, one per URL', async () => {
    const chunks = await collect([
      INIT,
      ...search('toolu_1'),
      answered('toolu_1', [A, B]),
      ...search('toolu_2', 'leisure time use'),
      answered('toolu_2', [B], true, 'leisure time use'),
      delta('text_delta', 'Several studies agree.'),
      RESULT,
    ])
    expect(chunks.at(-1)).toEqual({ sources: [A, B] })
  })

  it('reads the Links line when the message carries no structured output', async () => {
    const chunks = await collect([
      INIT,
      ...search('toolu_1'),
      answered('toolu_1', [A], false),
      delta('text_delta', 'One small study.'),
      RESULT,
    ])
    expect(chunks.at(-1)).toEqual({ sources: [A] })
  })

  it('keeps http(s) pages only, at most five, and reads only WebSearch results', async () => {
    const many = Array.from({ length: 7 }, (_, i) => ({
      title: `Page ${i}`,
      url: `https://p${i}.example/`,
    }))
    const chunks = await collect([
      INIT,
      ...search('toolu_1'),
      answered('toolu_1', [{ title: 'local', url: 'file:///etc/hosts' }, ...many]),
      /* a MEW tool's answer that happens to look like a search result adds nothing */
      answered('toolu_mcp', [{ title: 'week', url: 'https://week.example/' }]),
      delta('text_delta', 'Here is what I found.'),
      RESULT,
    ])
    expect(chunks.at(-1)).toEqual({ sources: many.slice(0, 5) })
  })

  it('falls back to the evidence-table papers the reply quotes when no page came back', async () => {
    const fallbackSources = vi.fn((reply: string) =>
      reply.includes('Leroy') ? [{ url: 'https://doi.example/leroy', title: 'Leroy, 2009' }] : []
    )
    const chunks = await collect(
      [INIT, delta('text_delta', 'Leroy (2009) found attention residue.'), RESULT],
      false,
      { fallbackSources }
    )
    expect(fallbackSources).toHaveBeenCalledWith('Leroy (2009) found attention residue.')
    expect(chunks.at(-1)).toEqual({
      sources: [{ url: 'https://doi.example/leroy', title: 'Leroy, 2009' }],
    })
    /* a plain reply gets no row */
    expect(await collect([INIT, delta('text_delta', 'Done.'), RESULT])).toEqual(['Done.'])
  })

  it('a reply that ended in an error result keeps the sources it streamed', async () => {
    const lines = [
      INIT,
      ...search('toolu_1'),
      answered('toolu_1', [A]),
      delta('text_delta', 'Partway.'),
      JSON.stringify({ type: 'result', subtype: 'success', is_error: true }),
    ]
    const seen: ConverseChunk[] = []
    await expect(async () => {
      for await (const chunk of readClaudeStream(
        (async function* () {
          yield* lines
        })()
      ))
        seen.push(chunk)
    }).rejects.toMatchObject({ mewNote: CLAUDE_TURN_FAILED })
    expect(seen).toEqual(['Partway.', { sources: [A] }])
  })

  it('tells the adapter when Claude Code turns web search away, and whether a setting did', async () => {
    const onSearchRefused = vi.fn()
    await collect(
      [
        INIT,
        ...search('toolu_1'),
        failed('toolu_1', 'Web search is not enabled for this organization'),
        delta('text_delta', 'From what I know: shorter blocks suit most people.'),
        RESULT,
      ],
      false,
      { onSearchRefused }
    )
    expect(onSearchRefused).toHaveBeenCalledExactlyOnceWith(true)

    onSearchRefused.mockClear()
    await collect(
      [
        INIT,
        ...search('toolu_1'),
        failed('toolu_1', 'Web search is not available on this Foundry deployment.'),
        RESULT,
      ],
      false,
      { onSearchRefused }
    )
    expect(onSearchRefused).toHaveBeenCalledExactlyOnceWith(false)

    /* any other failure (a timeout, a spent budget) is the turn's own business */
    onSearchRefused.mockClear()
    await collect(
      [INIT, ...search('toolu_1'), failed('toolu_1', 'The request timed out.'), RESULT],
      false,
      { onSearchRefused }
    )
    expect(onSearchRefused).not.toHaveBeenCalled()
  })
})
