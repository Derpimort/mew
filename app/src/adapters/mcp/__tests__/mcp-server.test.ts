import { describe, expect, it, vi } from 'vitest'
import type { PlanMode } from '../../../domain/types'
import { mewTools } from '../../model/tools'
import type { ToolExecutor } from '../../model/types'
import { toolAnnotations } from '../annotations'
import { handleMcp, type Caller, type McpHttpRequest } from '../server'

const caller: Caller = { kind: 'child', id: 'turn-1' }

function request(method: string, params?: unknown, id: string | number = 1): McpHttpRequest {
  return {
    id: 'bridge-request-1',
    caller,
    headers: {},
    body: JSON.stringify({
      jsonrpc: '2.0',
      id,
      method,
      ...(params === undefined ? {} : { params }),
    }),
  }
}

function rpcBody(response: { body: string }) {
  return JSON.parse(response.body) as {
    id: string | number | null
    result?: Record<string, unknown>
    error?: { code: number; message: string }
  }
}

describe('MCP protocol', () => {
  it.each<PlanMode>(['auto', 'always', 'off'])(
    'tools/list mirrors mewTools in %s plan mode',
    async (planMode) => {
      const reply = rpcBody(
        await handleMcp(
          request('tools/list'),
          () => null,
          () => planMode
        )
      )
      const tools = reply.result?.tools as Array<{
        name: string
        description: string
        inputSchema: Record<string, unknown>
        annotations: unknown
      }>
      expect(tools.map((tool) => tool.name)).toEqual(mewTools(planMode).map((tool) => tool.name))
      expect(tools.map((tool) => tool.description)).toEqual(
        mewTools(planMode).map((tool) => tool.description)
      )
      expect(tools.map((tool) => tool.inputSchema)).toEqual(
        mewTools(planMode).map((tool) => tool.parameters)
      )
      for (const tool of tools) {
        expect(tool.annotations).toEqual(toolAnnotations(tool.name))
      }
    }
  )

  it('marks exactly the eight read-only tools, defaulting unknown names to destructive', () => {
    const readOnly = [
      'find_slot',
      'suggest_slots',
      'analyze_day',
      'query_brain',
      'list_blocks',
      'get_planning_context',
      'offer_choices',
      'propose_scenarios',
    ]
    for (const name of readOnly) {
      expect(toolAnnotations(name)).toMatchObject({ readOnlyHint: true, destructiveHint: false })
    }
    /* propose_day sets the day when apply is true */
    for (const name of ['plan_blocks', 'propose_day']) {
      expect(toolAnnotations(name)).toMatchObject({ readOnlyHint: false, destructiveHint: true })
    }
    expect(toolAnnotations('a_future_tool')).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    })
  })

  it('tools/call reaches runTool with its arguments and returns the executor text', async () => {
    const capture = vi.fn(() => 'Jotted “deck outline”.')
    const exec = { capture } as unknown as ToolExecutor
    const execFor = vi.fn((received: Caller) => (received.id === caller.id ? exec : null))
    const reply = rpcBody(
      await handleMcp(
        request('tools/call', { name: 'capture_intention', arguments: { title: 'deck outline' } }),
        execFor
      )
    )
    expect(execFor).toHaveBeenCalledWith(caller)
    expect(capture).toHaveBeenCalledWith('deck outline')
    expect(reply.result).toEqual({
      content: [{ type: 'text', text: 'Jotted “deck outline”.' }],
    })
  })

  it('returns protocol errors for an unknown tool and malformed JSON', async () => {
    const unknown = rpcBody(
      await handleMcp(request('tools/call', { name: 'not_a_mew_tool', arguments: {} }), () => null)
    )
    expect(unknown.error?.code).toBe(-32602)
    expect(unknown.error?.message).toContain('Unknown tool')

    const malformed = rpcBody(
      await handleMcp({ ...request('tools/list'), body: '{not json' }, () => null)
    )
    expect(malformed.id).toBeNull()
    expect(malformed.error?.code).toBe(-32700)
  })

  it.each(['2025-06-18', '2025-11-25'])('answers initialize for protocol %s', async (protocol) => {
    const reply = rpcBody(
      await handleMcp(
        request('initialize', {
          protocolVersion: protocol,
          capabilities: {},
          clientInfo: { name: 'probe', version: '1' },
        }),
        () => null
      )
    )
    expect(reply.result).toMatchObject({
      protocolVersion: protocol,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'mew' },
    })
  })

  it('answers Claude Code server discovery and accepts its initialized notification', async () => {
    const discovery = rpcBody(await handleMcp(request('server/discover'), () => null))
    expect(discovery.result).toMatchObject({
      protocolVersion: '2026-07-28',
      serverInfo: { name: 'mew' },
    })
    const notification = await handleMcp(
      {
        id: 'bridge-request-2',
        caller,
        headers: {},
        body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      },
      () => null
    )
    expect(notification).toEqual({ status: 202, body: '' })
  })
})
