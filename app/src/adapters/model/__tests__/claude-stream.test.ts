import { describe, expect, it, vi } from 'vitest'
import {
  CLAUDE_STOPPED,
  CLAUDE_TURN_FAILED,
  readClaudeStream,
  type ClaudeStreamOptions,
} from '../claudeStream'
import type { ConverseChunk } from '../types'
import { INIT, answered, delta, search } from './claudeLines'
import { BRAIN_PIECE, BRAIN_TOKEN, CRED, CRED_PIECE, KEY, KEY_PIECE, KEYS } from './keyShapes'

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
      /* the working line follows the search (researchLine.ts); SEC 3: from the
         search on, the pages a link in the reply may open */
      { activity: 'searching the web…', research: true },
      { linkable: [] },
      { activity: 'searching: does scheduling leisure reduce enjoyment…', research: true },
      { activity: 'reading what came back · 2 pages…', research: true },
      { linkable: [A.url, B.url] },
      { activity: 'writing the answer…', research: true },
      `One trial found scheduled leisure felt more like work ([trial](${A.url})).`,
      { sources: [A] },
    ])
  })

  it('shows no page when the reply links none; a page two searches returned shows once', async () => {
    const lines = (reply: string) => [
      INIT,
      ...search('toolu_1'),
      answered('toolu_1', [A, B]),
      ...search('toolu_2', 'leisure time use'),
      answered('toolu_2', [B], true, 'leisure time use'),
      delta('text_delta', reply),
      RESULT,
    ]
    const unlinked = await collect(lines('Several studies agree.'))
    expect(unlinked.some((c) => typeof c === 'object' && 'sources' in c)).toBe(false)
    const linked = await collect(lines(`Several studies agree ([survey](${B.url})).`))
    expect(linked.at(-1)).toEqual({ sources: [B] })
  })

  it('reads the Links line when the message carries no structured output', async () => {
    const chunks = await collect([
      INIT,
      ...search('toolu_1'),
      answered('toolu_1', [A], false),
      delta('text_delta', `One small study ([study](${A.url})).`),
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
      delta(
        'text_delta',
        `Here is what I found: ${[{ url: 'file:///etc/hosts' }, ...many, { url: 'https://week.example/' }].map((p) => p.url).join(' ')}`
      ),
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
      delta('text_delta', `Partway ([trial](${A.url})).`),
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
    expect(seen.filter((c) => typeof c === 'string' || !('activity' in c))).toEqual([
      { linkable: [] },
      { linkable: [A.url] },
      `Partway ([trial](${A.url})).`,
      { sources: [A] },
    ])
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

/* The working line on the Claude plan route: what MEW is doing while Claude Code
   searches, from the lines it writes (researchLine.ts shares the words with the
   key routes). */
describe('Claude Code WebSearch: the working line follows the search', () => {
  const RESULT = JSON.stringify({ type: 'result', subtype: 'success', is_error: false })
  const A = { title: 'Leisure scheduling trial', url: 'https://a.example/trial' }
  const lines = (chunks: ConverseChunk[]) =>
    chunks.flatMap((c) => (typeof c === 'object' && 'activity' in c ? [c.activity] : []))
  const event = (e: object) => JSON.stringify({ type: 'stream_event', event: e })
  /** the partial events of one WebSearch block: it opens with an empty input, its
      query streams in pieces, then it stops */
  const streamedSearch = (id: string, query: string) => {
    const json = JSON.stringify({ query })
    return [
      event({
        type: 'content_block_start',
        index: 1,
        content_block: { type: 'tool_use', id, name: 'WebSearch', input: {} },
      }),
      event({
        type: 'content_block_delta',
        index: 1,
        delta: { type: 'input_json_delta', partial_json: json.slice(0, 9) },
      }),
      event({
        type: 'content_block_delta',
        index: 1,
        delta: { type: 'input_json_delta', partial_json: json.slice(9) },
      }),
      event({ type: 'content_block_stop', index: 1 }),
    ]
  }
  const failed = (id: string, said: string) =>
    JSON.stringify({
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

  it('the query shows when its block stops, before the whole message; then results, then writing', async () => {
    const chunks = await collect([
      INIT,
      ...streamedSearch('toolu_1', 'leisure scheduling enjoyment'),
      ...search('toolu_1', 'leisure scheduling enjoyment').slice(1),
      answered('toolu_1', [A], true, 'leisure scheduling enjoyment'),
      delta('text_delta', 'One trial says so.'),
      RESULT,
    ])
    const said = chunks.filter((c) => typeof c === 'string' || 'activity' in c)
    expect(said).toEqual([
      { activity: 'searching the web…', research: true },
      { activity: 'searching: leisure scheduling enjoyment…', research: true },
      { activity: 'reading what came back · 1 page…', research: true },
      { activity: 'writing the answer…', research: true },
      'One trial says so.',
    ])
  })

  it('a thinking window after the pages came back is weighing them', async () => {
    const chunks = await collect([
      INIT,
      delta('thinking_delta', 'Look it up.'),
      ...search('toolu_1'),
      answered('toolu_1', [A]),
      delta('thinking_delta', 'One page, one claim.'),
      delta('text_delta', 'One trial says so.'),
      RESULT,
    ])
    expect(lines(chunks)).toEqual([
      'thinking it through…',
      'searching the web…',
      'searching: does scheduling leisure reduce enjoyment…',
      'reading what came back · 1 page…',
      'weighing what came back…',
      'writing the answer…',
    ])
  })

  it('a search that came back empty says so', async () => {
    const chunks = await collect([
      INIT,
      ...search('toolu_1'),
      answered('toolu_1', []),
      delta('text_delta', 'From what I know: shorter blocks.'),
      RESULT,
    ])
    expect(lines(chunks)).toContain('the search came back empty; writing from what MEW knows…')
  })

  it.each([
    ['too_many_requests', 'the search is busy just now'],
    ['Rate limit reached for web search', 'the search is busy just now'],
    ['max_uses_exceeded', "this turn's searches are all used"],
    ['Web search is not enabled for this organization', 'web search is off for this sign-in'],
    [
      'Web search is not available on this Foundry deployment.',
      'web search is off for this sign-in',
    ],
    ['The request timed out.', 'that search did not come back'],
  ])('a failed search (%s) says "%s"', async (error, words) => {
    const onSearchRefused = vi.fn()
    const chunks = await collect(
      [INIT, ...search('toolu_1'), failed('toolu_1', error), delta('text_delta', 'Ok.'), RESULT],
      false,
      { onSearchRefused }
    )
    expect(lines(chunks)).toEqual([
      'searching the web…',
      'searching: does scheduling leisure reduce enjoyment…',
      `${words}; writing from what MEW knows…`,
      'writing the answer…',
    ])
    /* the refusal keeps its Settings path */
    expect(onSearchRefused).toHaveBeenCalledTimes(/not (enabled|available)/.test(error) ? 1 : 0)
  })

  it('a key-shaped word or an address with credentials in the query never reaches the line', async () => {
    const query = `quota for ${KEY} at ${CRED}`
    const chunks = await collect([
      INIT,
      ...streamedSearch('toolu_1', query),
      ...search('toolu_1', query).slice(1),
      answered('toolu_1', [A], true, query),
      delta('text_delta', 'Ok.'),
      RESULT,
    ])
    expect(lines(chunks)).toContain('searching: quota for at…')
    const said = JSON.stringify(lines(chunks))
    expect(said).not.toContain(KEY_PIECE)
    expect(said).not.toContain(CRED_PIECE)
  })

  it('a key glued to punctuation or a brain token in the query never reaches the line', async () => {
    const query = `key=${KEY} quota token:${KEYS[4]} (${BRAIN_TOKEN})`
    const chunks = await collect([
      INIT,
      ...streamedSearch('toolu_1', query),
      ...search('toolu_1', query).slice(1),
      answered('toolu_1', [A], true, query),
      delta('text_delta', 'Ok.'),
      RESULT,
    ])
    expect(lines(chunks)).toContain('searching: quota…')
    const said = JSON.stringify(lines(chunks))
    for (const piece of [KEY_PIECE, BRAIN_PIECE]) expect(said).not.toContain(piece)
  })
})
