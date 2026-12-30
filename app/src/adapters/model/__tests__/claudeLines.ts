/* Claude Code's stream-json lines, as the installed program writes them (2.1.336, read
   from the program, no model turn): the init line, a text delta, and a WebSearch call
   with its answer. Shared by claude-stream.test.ts and the SEC 3 web-offers tests. */

export const INIT = JSON.stringify({
  type: 'system',
  subtype: 'init',
  mcp_servers: [{ name: 'mew', status: 'connected' }],
})

export function delta(type: string, text: string): string {
  return JSON.stringify({
    type: 'stream_event',
    event: {
      type: 'content_block_delta',
      delta: type === 'text_delta' ? { type, text } : { type, thinking: text },
    },
  })
}

/** One WebSearch call: the partial event that opens its tool_use block, then the whole
    assistant message holding it. */
export function search(id: string, query = 'does scheduling leisure reduce enjoyment'): string[] {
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

/** The tool_result the model reads for that call (its Links line, then what the search
    found, as text), and the structured output Claude Code puts on the same user message. */
export function answered(
  id: string,
  pages: { title: string; url: string }[],
  structured = true,
  query = 'does scheduling leisure reduce enjoyment',
  found = ''
): string {
  return JSON.stringify({
    type: 'user',
    message: {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: id,
          content: `Web search results for query: "${query}"\n\nLinks: ${JSON.stringify(pages)}\n\n${found ? `${found}\n\n` : ''}REMINDER: You MUST include the sources above in your response to the user using markdown hyperlinks.`,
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
