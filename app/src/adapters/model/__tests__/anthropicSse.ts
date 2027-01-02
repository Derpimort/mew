/* Anthropic Messages SSE fixtures: the wire the key route reads, for driving the REAL
   AI SDK through a stubbed fetch (web-research.test.ts, the SEC 3 web-offers tests). */

export type Ev = Record<string, unknown>

export function anthropicSse(events: Ev[]): Response {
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

export const start = (): Ev => ({
  type: 'message_start',
  message: {
    id: 'msg_1',
    model: 'claude-sonnet-5',
    role: 'assistant',
    content: [],
    usage: { input_tokens: 10 },
  },
})

export const finish = (reason: string): Ev[] => [
  { type: 'message_delta', delta: { stop_reason: reason }, usage: { output_tokens: 5 } },
  { type: 'message_stop' },
]

/** one hosted search: the call, then its results, at block indexes i and i+1 */
export function searchBlocks(i: number, id: string, hits: { url: string; title: string }[]): Ev[] {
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

/** a text block at index i whose words cite the given pages */
export function citedText(i: number, text: string, cites: { url: string; title: string }[]): Ev[] {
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

export function textTurn(text: string): Ev[] {
  return [start(), ...citedText(0, text, []), ...finish('end_turn')]
}

/** one of MEW's own tools, called at block index i with its whole input */
export function toolUse(i: number, id: string, name: string, input: unknown): Ev[] {
  return [
    {
      type: 'content_block_start',
      index: i,
      content_block: { type: 'tool_use', id, name, input: {} },
    },
    {
      type: 'content_block_delta',
      index: i,
      delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) },
    },
    { type: 'content_block_stop', index: i },
  ]
}

/** one hosted search as the Messages stream sends it: the call opens with an empty
    input, its query streams as input_json_delta, then the result block carries the
    pages (an empty list when it found none) or web_search_tool_result_error */
export function streamedSearch(
  i: number,
  id: string,
  query: string,
  result: { url: string; title: string }[] | { error_code: string }
): Ev[] {
  return [
    {
      type: 'content_block_start',
      index: i,
      content_block: { type: 'server_tool_use', id, name: 'web_search', input: {} },
    },
    {
      type: 'content_block_delta',
      index: i,
      delta: { type: 'input_json_delta', partial_json: JSON.stringify({ query }) },
    },
    { type: 'content_block_stop', index: i },
    {
      type: 'content_block_start',
      index: i + 1,
      content_block: {
        type: 'web_search_tool_result',
        tool_use_id: id,
        content: Array.isArray(result)
          ? result.map((h) => ({
              type: 'web_search_result',
              url: h.url,
              title: h.title,
              encrypted_content: 'enc',
              page_age: null,
            }))
          : { type: 'web_search_tool_result_error', error_code: result.error_code },
      },
    },
    { type: 'content_block_stop', index: i + 1 },
  ]
}

/** a thinking block at index i (extended or adaptive thinking) */
export function thinkingBlock(i: number, text: string): Ev[] {
  return [
    {
      type: 'content_block_start',
      index: i,
      content_block: { type: 'thinking', thinking: '', signature: '' },
    },
    { type: 'content_block_delta', index: i, delta: { type: 'thinking_delta', thinking: text } },
    { type: 'content_block_delta', index: i, delta: { type: 'signature_delta', signature: 'sig' } },
    { type: 'content_block_stop', index: i },
  ]
}
