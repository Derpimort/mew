import { describe, expect, it } from 'vitest'
import { readClaudeStream } from '../claudeStream'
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

async function collect(lines: string[], reasoning = false): Promise<ConverseChunk[]> {
  const chunks: ConverseChunk[] = []
  for await (const chunk of readClaudeStream(
    (async function* () {
      yield* lines
    })(),
    { reasoning }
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
      mewNote: 'Claude Code could not finish this turn. Restart MEW and try again.',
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
    }).rejects.toMatchObject({
      mewNote: 'Claude Code stopped before finishing this turn. Choose My plan to try again.',
    })
  })

  it('rejects an init that does not connect MEW tools', async () => {
    await expect(
      collect([JSON.stringify({ type: 'system', subtype: 'init', mcp_servers: [] })])
    ).rejects.toMatchObject({ mewNote: expect.stringContaining('Local tool server') })
  })
})
