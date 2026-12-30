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
import {
  CLAUDE_MODEL_FIX,
  claudeNote,
  claudeProbeFix,
  claudeStartNote,
  isClaudePlanModel,
} from './claudeProbe'
import { isSearchLine, readClaudeStream } from './claudeStream'
import { evidenceCited, evidenceNote, RESEARCH_GUIDANCE } from './research'
import { claudePlanSearchRefusal, recordClaudePlanSearchRefusal } from './searchRefusals'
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
  /** The owner's Web research switch (Settings.webResearch). */
  webResearch?: boolean
  /** Task 195: the owner chose to run on the plan here, with any key or token in MEW's
      environment set aside (Settings.claudeKeysAside). */
  keysAside?: boolean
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
/* SEC 3 (task 115): each running turn's executor, by child. A WebSearch call marks its
   turn searched as its line arrives, ahead of the MEW tool calls that follow it, so the
   bridge offers each change the turn would make after that */
const turnExecs = new Map<string, ToolExecutor>()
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
  onClaudeLine(({ id, line }) => {
    if (isSearchLine(line)) turnExecs.get(id)?.markSearched?.()
    enqueue(id, { line })
  })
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

/* Web search for this turn's child: the owner's switch is on, and Claude Code has kept
   search for this sign-in this session. With it, the child's only built-in tool is
   WebSearch and its prompt carries MEW's research rules; without it, the child has MEW's
   tools only. */
const searchFor = (options: ClaudeAdapterOptions) =>
  options.webResearch === true && !claudePlanSearchRefusal()

async function ensureSession(options: ClaudeAdapterOptions) {
  const { model, planMode } = options
  const search = searchFor(options)
  const keysAside = options.keysAside === true
  const key = `${model}:${planMode ?? 'auto'}:${search ? 'search' : 'tools'}:${keysAside ? 'aside' : 'as-is'}`
  if (live?.key === key) return { session: live, fresh: false }
  if (starting) await starting.catch(() => {})
  if (live?.key === key) return { session: live, fresh: false }
  /* Probe only when a child has to start: the probe runs Claude Code twice, and a warm
     child already passed it. claude_start probes again before it spawns. */
  const fix = claudeProbeFix(isTauri(), await claudeProbe(keysAside))
  if (fix) throw claudeNote(fix)
  /* The card's list is the one source: a value a restored backup holds outside it never
     reaches claude_start (Rust checks the same list again). The card shows its model
     choice once Claude Code is ready, so the lines above come first. */
  if (!isClaudePlanModel(model)) throw claudeNote(CLAUDE_MODEL_FIX)

  starting = (async () => {
    listen()
    if (live) await stopSession(live.caller.id)
    try {
      const voice = search ? `${MEW_VOICE}\n\n${RESEARCH_GUIDANCE}` : MEW_VOICE
      const { caller } = await claudeStart(model, voice, search, keysAside)
      const session = { caller, key }
      live = session
      return { session, fresh: true }
    } catch (error) {
      throw claudeStartNote(error)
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
  /* the evidence table's entry for a research question rides the turn, as on every
     other route */
  return `${preface}${contextBlock(ctx)}${evidenceNote(thread)}\n\n${thread[latest].text}`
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
      const { session, fresh } = await ensureSession(options)
      const id = session.caller.id
      const unregister = registerMcpExecutor(session.caller, exec)
      turnExecs.set(id, exec)
      const stop = () => void stopSession(id)
      signal?.addEventListener('abort', stop, { once: true })
      try {
        /* the turn's text; Rust wraps it as the user line Claude Code reads (SEC 4) */
        await claudeSend(id, turnText(thread, ctx, fresh))
        yield* readClaudeStream(eventLines(id, signal), {
          reasoning: options.reasoning,
          /* the next turn starts a child without WebSearch, and Settings says why */
          onSearchRefused: recordClaudePlanSearchRefusal,
          fallbackSources: (reply) => evidenceCited(thread, reply),
        })
        if (signal?.aborted) throw new DOMException('the user stopped this turn', 'AbortError')
      } catch (error) {
        await stopSession(id)
        if (signal?.aborted) throw new DOMException('the user stopped this turn', 'AbortError')
        throw error
      } finally {
        signal?.removeEventListener('abort', stop)
        if (turnExecs.get(id) === exec) turnExecs.delete(id)
        unregister()
        /* SEC 3: a child that read the web keeps the pages' text for the rest of its
           life, so it retires with its turn; the next turn starts a fresh child, which
           knows the conversation from turnText's recent-conversation (that turn's reply
           arrives there quoted) */
        if (exec.searched?.() && live?.caller.id === id) await stopSession(id)
      }
    },
  }
}
