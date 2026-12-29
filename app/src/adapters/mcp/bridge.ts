import type { PlanMode } from '../../domain/types'
import { mcpRespond, onMcpRequest, setMcpServerEnabled } from '../desktop'
import type { ToolExecutor } from '../model/types'
import { handleMcp, type Caller } from './server'

const turnExecutors = new Map<string, ToolExecutor>()
const callerKey = (caller: Caller) => `${caller.kind}:${caller.id}`

export function registerMcpExecutor(caller: Caller, exec: ToolExecutor): () => void {
  const key = callerKey(caller)
  turnExecutors.set(key, exec)
  return () => {
    if (turnExecutors.get(key) === exec) turnExecutors.delete(key)
  }
}

export interface McpBridgeOptions {
  isEnabled: () => boolean
  onEnabledChange: (cb: (enabled: boolean) => void) => () => void
  planMode: () => PlanMode
  execFor?: (caller: Caller) => ToolExecutor | null
}

export function startMcpBridge(options: McpBridgeOptions): () => Promise<void> {
  let active = true
  let lifecycle = Promise.resolve()
  const execFor =
    options.execFor ?? ((caller: Caller) => turnExecutors.get(callerKey(caller)) ?? null)

  const sync = (enabled: boolean) => {
    lifecycle = lifecycle.then(async () => {
      if (active) await setMcpServerEnabled(enabled)
    })
  }
  const unsubscribe = options.onEnabledChange(sync)
  const unlisten = onMcpRequest((req) => {
    void handleMcp(req, execFor, options.planMode)
      .then((reply) => mcpRespond(req.id, reply))
      .catch(() => {})
  })
  sync(options.isEnabled())

  return async () => {
    active = false
    unsubscribe()
    unlisten()
    await lifecycle
    await setMcpServerEnabled(false)
  }
}
