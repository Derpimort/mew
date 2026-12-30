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
  isHydrated: () => boolean
  onEnabledChange: (cb: (enabled: boolean) => void) => () => void
  onHydrated: (cb: () => void) => () => void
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
  const syncWhenReady = () => {
    if (options.isHydrated()) sync(options.isEnabled())
  }
  const unsubscribe = options.onEnabledChange((enabled) => {
    if (options.isHydrated()) sync(enabled)
  })
  const ready = options.onHydrated(syncWhenReady)
  const unlisten = onMcpRequest((req) => {
    void handleMcp(req, execFor, options.planMode)
      .then((reply) => mcpRespond(req.id, reply))
      .catch(() => {})
  })
  syncWhenReady()

  return async () => {
    active = false
    unsubscribe()
    ready()
    unlisten()
    await lifecycle
    await setMcpServerEnabled(false)
  }
}
