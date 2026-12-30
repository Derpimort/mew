import type { PlanMode } from '../../domain/types'
import {
  claudeProbe,
  claudeSend,
  claudeStart,
  claudeStop,
  isTauri,
  onClaudeExit,
  onClaudeLine,
  type ClaudeExit,
} from '../desktop'
import { registerMcpExecutor } from '../mcp/bridge'
import type { Caller } from '../mcp/server'
import { claudeNote, claudeProbeFix } from './claudeProbe'
import { readClaudeStream } from './claudeStream'
import {
  contextBlock,
  MEW_VOICE,
  type ChatTurn,
  type ConverseChunk,
  type ModelPort,
  type ToolExecutor,
  type WeekContext,
} from './types'

export interface ClaudeAdapterOptions {
  model: string
  reasoning?: boolean
  planMode?: PlanMode
}

interface LiveSession {
  caller: Caller
  key: string
}

type QueueEvent = { line: string } | { exit: ClaudeExit }

let live: LiveSession | null = null
let starting: Promise<{ session: LiveSession; fresh: boolean }> | null = null
let listening = false
const queues = new Map<string, QueueEvent[]>()
const waiters = new Map<string, ((event: QueueEvent) => void)[]>()

function enqueue(id: string, event: QueueEvent) {
  const waiter = waiters.get(id)?.shift()
  if (waiter) {
    waiter(event)
    return
  }
  const queue = queues.get(id) ?? []
  queue.push(event)
  queues.set(id, queue)
}

function listen(): void {
  if (listening) return
  listening = true
  onClaudeLine(({ id, line }) => enqueue(id, { line }))
  onClaudeExit((event) => {
    if (live?.caller.id === event.id) live = null
    enqueue(event.id, { exit: event })
  })
}

function nextEvent(id: string): Promise<QueueEvent> {
  const queued = queues.get(id)?.shift()
  if (queued) return Promise.resolve(queued)
  return new Promise((resolve) => {
    const pending = waiters.get(id) ?? []
    pending.push(resolve)
    waiters.set(id, pending)
  })
}

async function stopSession(id: string): Promise<void> {
  if (live?.caller.id === id) live = null
  await claudeStop(id).catch(() => {})
}

async function ensureSession(model: string, planMode?: PlanMode) {
  const fix = claudeProbeFix(isTauri(), await claudeProbe())
  if (fix) throw claudeNote(fix)
  const key = `${model}:${planMode ?? 'auto'}`
  if (live?.key === key) return { session: live, fresh: false }
  if (starting) await starting.catch(() => {})
  if (live?.key === key) return { session: live, fresh: false }

  starting = (async () => {
    listen()
    if (live) await stopSession(live.caller.id)
    try {
      const { caller } = await claudeStart(model, MEW_VOICE)
      const session = { caller, key }
      live = session
      return { session, fresh: true }
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      throw claudeNote(
        message.includes('Local tool server')
          ? 'Turn on Local tool server in Settings, then try again.'
          : 'Claude Code could not start. Restart MEW, then choose My plan again.'
      )
    }
  })()
  try {
    return await starting
  } finally {
    starting = null
  }
}

function eventLines(id: string, signal?: AbortSignal): AsyncIterable<string> {
  return {
    async *[Symbol.asyncIterator]() {
      while (true) {
        const event = await new Promise<QueueEvent>((resolve, reject) => {
          if (signal?.aborted) {
            reject(new DOMException('the user stopped this turn', 'AbortError'))
            return
          }
          const abort = () => reject(new DOMException('the user stopped this turn', 'AbortError'))
          signal?.addEventListener('abort', abort, { once: true })
          void nextEvent(id)
            .then(resolve, reject)
            .finally(() => signal?.removeEventListener('abort', abort))
        })
        if ('line' in event) yield event.line
        else throw new Error('Claude Code exited before its result')
      }
    },
  }
}

function turnText(thread: ChatTurn[], ctx: WeekContext, fresh: boolean): string {
  const latest = thread.findLastIndex((turn) => turn.role === 'user')
  if (latest < 0) throw claudeNote('Write a message to start a Claude Code turn.')
  const history = fresh ? thread.slice(Math.max(0, latest - 16), latest) : []
  const preface = history.length
    ? `<recent-conversation>\n${history
        .map((turn) => `${turn.role}: ${turn.text}`)
        .join('\n')}\n</recent-conversation>\n\n`
    : ''
  return `${preface}${contextBlock(ctx)}\n\n${thread[latest].text}`
}

export function createClaudeCodeAdapter(options: ClaudeAdapterOptions): ModelPort {
  return {
    id: 'anthropic',
    async *converse(
      thread: ChatTurn[],
      ctx: WeekContext,
      exec: ToolExecutor,
      signal?: AbortSignal
    ): AsyncGenerator<ConverseChunk> {
      const { session, fresh } = await ensureSession(options.model, options.planMode)
      const id = session.caller.id
      const unregister = registerMcpExecutor(session.caller, exec)
      const stop = () => void stopSession(id)
      signal?.addEventListener('abort', stop, { once: true })
      try {
        const content = turnText(thread, ctx, fresh)
        await claudeSend(
          id,
          JSON.stringify({
            type: 'user',
            message: { role: 'user', content },
            parent_tool_use_id: null,
          })
        )
        yield* readClaudeStream(eventLines(id, signal), { reasoning: options.reasoning })
        if (signal?.aborted) throw new DOMException('the user stopped this turn', 'AbortError')
      } catch (error) {
        await stopSession(id)
        if (signal?.aborted) throw new DOMException('the user stopped this turn', 'AbortError')
        throw error
      } finally {
        signal?.removeEventListener('abort', stop)
        unregister()
      }
    },
  }
}
