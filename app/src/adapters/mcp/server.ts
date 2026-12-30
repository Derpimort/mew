import type { PlanMode } from '../../domain/types'
import { mewTools, runTool } from '../model/tools'
import type { ToolExecutor } from '../model/types'
import { toolAnnotations } from './annotations'

export interface Caller {
  kind: 'child' | 'install'
  id: string
}

export interface McpHttpRequest {
  id: string
  caller: Caller
  headers: Record<string, string>
  body: string
}

export interface McpHttpResponse {
  status: number
  body: string
}

type RpcId = string | number
type JsonObject = Record<string, unknown>

const LATEST_PROTOCOL = '2025-11-25'
const DISCOVERY_PROTOCOL = '2026-07-28'
const SUPPORTED_PROTOCOLS = new Set(['2025-06-18', LATEST_PROTOCOL])

function response(id: RpcId | null, result: unknown): McpHttpResponse {
  return { status: 200, body: JSON.stringify({ jsonrpc: '2.0', id, result }) }
}

function protocolError(id: RpcId | null, code: number, message: string): McpHttpResponse {
  return { status: 200, body: JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }) }
}

function isObject(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function serverDescription(protocolVersion: string) {
  return {
    protocolVersion,
    capabilities: { tools: { listChanged: false } },
    serverInfo: { name: 'mew', version: '1.0.0' },
  }
}

function requestId(value: unknown): RpcId | null {
  return typeof value === 'string' || typeof value === 'number' ? value : null
}

export async function handleMcp(
  req: McpHttpRequest,
  execFor: (caller: Caller) => ToolExecutor | null,
  planMode: () => PlanMode = () => 'auto'
): Promise<McpHttpResponse> {
  let parsed: unknown
  try {
    parsed = JSON.parse(req.body)
  } catch {
    return protocolError(null, -32700, 'Parse error: the request body is not valid JSON')
  }
  if (!isObject(parsed) || parsed.jsonrpc !== '2.0' || typeof parsed.method !== 'string') {
    return protocolError(null, -32600, 'Invalid Request: expected one JSON-RPC 2.0 request')
  }

  const hasId = Object.hasOwn(parsed, 'id')
  const id = requestId(parsed.id)
  if (hasId && parsed.id !== null && id === null) {
    return protocolError(null, -32600, 'Invalid Request: id must be a string or number')
  }
  const params = isObject(parsed.params) ? parsed.params : {}

  if (!hasId) {
    return { status: 202, body: '' }
  }

  switch (parsed.method) {
    case 'server/discover':
      return response(id, serverDescription(DISCOVERY_PROTOCOL))
    case 'initialize': {
      const requested = params.protocolVersion
      const protocolVersion =
        typeof requested === 'string' && SUPPORTED_PROTOCOLS.has(requested)
          ? requested
          : LATEST_PROTOCOL
      return response(id, serverDescription(protocolVersion))
    }
    case 'ping':
      return response(id, {})
    case 'tools/list':
      return response(id, {
        tools: mewTools(planMode()).map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.parameters,
          annotations: toolAnnotations(tool.name),
        })),
      })
    case 'tools/call': {
      if (typeof params.name !== 'string' || !params.name) {
        return protocolError(id, -32602, 'Invalid params: tools/call needs a tool name')
      }
      if (!mewTools(planMode()).some((tool) => tool.name === params.name)) {
        return protocolError(id, -32602, `Unknown tool: ${params.name}`)
      }
      if (params.arguments !== undefined && !isObject(params.arguments)) {
        return protocolError(id, -32602, 'Invalid params: tool arguments must be an object')
      }
      const exec = execFor(req.caller)
      if (!exec) {
        return protocolError(
          id,
          -32603,
          'Start a MEW plan turn before calling this tool; no executor is registered for this caller'
        )
      }
      try {
        const text = await runTool(params.name, params.arguments ?? {}, exec)
        return response(id, { content: [{ type: 'text', text }] })
      } catch (error) {
        return response(id, {
          content: [
            {
              type: 'text',
              text: error instanceof Error ? error.message : 'The tool could not complete',
            },
          ],
          isError: true,
        })
      }
    }
    default:
      return protocolError(id, -32601, `Method not found: ${parsed.method}`)
  }
}
