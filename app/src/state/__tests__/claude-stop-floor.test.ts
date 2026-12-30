/* Task 95 (reviewer-mem's delta audit, D-M1): with "Use your Claude plan" on, a turn
   Claude Code never finishes falls to the rules floor, and the floor acts. Its line
   then must not ask the owner to send the message again: a resend applies a relative
   change a second time (the deck moves +60 twice, a capture doubles). Through the REAL
   store, with a stand-in Claude Code child: one that exits before its result, one
   whose saved model is off the card's list, one that fails to start, and (reviewer-
   mem's M1) one that ends its turn with an error, one that sends a line MEW cannot
   read, one that starts without MEW's tool server, and one started while Local tool
   server is off. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

/* the stand-in desktop shell: Claude Code installed and signed in; what the child
   does with a message is up to each case */
const shell = vi.hoisted(() => {
  const exits = new Set<(event: { id: string; code: number | null; reason: string }) => void>()
  const lines = new Set<(event: { id: string; line: string }) => void>()
  let started = 0
  return {
    /* one count for the whole file, as each child Rust spawns has its own id: the
       adapter's queues outlive a case, and a stopped child's exit stays queued */
    nextId: () => `c${++started}`,
    start: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    send: vi.fn<(id: string, line?: string) => Promise<unknown>>(),
    exits,
    lines,
    exit(id: string) {
      for (const listener of exits) listener({ id, code: 1, reason: 'exited' })
    },
    /** the child writes one line of its stream-json output */
    say(id: string, line: string) {
      for (const listener of lines) listener({ id, line })
    },
  }
})

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())
vi.mock('../../adapters/desktop', () => {
  return {
    ...desktopMock(),
    isTauri: () => true,
    claudeProbe: async () => ({
      installed: true,
      path: '/test/claude',
      version: '2.1.336 (Claude Code)',
      supported: true,
      loggedIn: true,
      authMethod: 'claude.ai',
    }),
    claudeStart: (...args: unknown[]) => shell.start(...args),
    claudeSend: (id: string, line?: string) => shell.send(id, line),
    claudeStop: async (id: string) => shell.exit(id),
    onClaudeLine: (listener: (event: { id: string; line: string }) => void) => {
      shell.lines.add(listener)
      return () => shell.lines.delete(listener)
    },
    onClaudeExit: (
      listener: (event: { id: string; code: number | null; reason: string }) => void
    ) => {
      shell.exits.add(listener)
      return () => shell.exits.delete(listener)
    },
    onMcpRequest: () => () => {},
    mcpRespond: async () => {},
    setMcpServerEnabled: async () => {},
    setCaptureHotkey: async () => {},
  }
})

import { useMew } from '../store'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)

const PAPER = {
  id: 'paper',
  title: 'Paperwork',
  tag: 'private' as const,
  dayKey: '2026-06-10',
  startMin: 14 * 60,
  endMin: 15 * 60,
  protected: false,
  status: 'open' as const,
  calendarRefs: [],
  estimateSource: 'user' as const,
}

const boot = async (claudePlanModel = 'sonnet') => {
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    blocks: [PAPER],
    settings: {
      sustenance: 'off',
      modelLocation: 'remote',
      remoteProvider: 'anthropic',
      modelAccess: 'plan',
      anthropicKey: '',
      claudePlanModel,
    },
    pristine,
  })
}

/* a turn: the store's own speak, with every timer it waits on run out */
const turn = async (text: string) => {
  const spoken = useMew.getState().speak(text)
  for (let i = 0; i < 20; i++) await settle((ms) => vi.advanceTimersByTime(ms))
  await vi.advanceTimersByTimeAsync(3000)
  await spoken
}

const asides = () =>
  useMew
    .getState()
    .chat.filter((m) => m.role === 'mew' && /^\(.*\)$/.test(m.body))
    .map((m) => m.body)
const paper = () => useMew.getState().blocks.filter((b) => b.title === 'Paperwork')
const inbox = (title: RegExp) => useMew.getState().captures.filter((c) => title.test(c.title))

/* the child answers the message with one line */
const answers = (line: string) => () => {
  shell.send.mockImplementation(async (id: string) => queueMicrotask(() => shell.say(id, line)))
}

/* the ways a Claude plan turn ends before Claude Code acts */
const STOPS = {
  'Claude Code exits before its result': () => {
    shell.send.mockImplementation(async (id: string) => queueMicrotask(() => shell.exit(id)))
  },
  'the saved model is off the card’s list': () => {},
  'Claude Code fails to start': () => {
    shell.start.mockRejectedValue('The system cannot find the file specified. (os error 2)')
  },
  'Claude Code ends its turn with an error': answers(
    JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true })
  ),
  'Claude Code sends a line MEW cannot read': answers('{"type": "assistant", "mess'),
  'Claude Code starts without MEW’s tool server': answers(
    JSON.stringify({ type: 'system', subtype: 'init', mcp_servers: [] })
  ),
  'Local tool server is off': () => {
    /* Rust's own answer, passed through as written */
    shell.start.mockRejectedValue(
      'Turn on Local tool server in Settings, and your next message uses it.'
    )
  },
} as const
const modelFor = (stop: keyof typeof STOPS) =>
  stop === 'the saved model is off the card’s list' ? 'gpt-4o' : 'sonnet'

beforeEach(() => {
  vi.useFakeTimers()
  shell.start
    .mockReset()
    .mockImplementation(async () => ({ caller: { kind: 'child', id: shell.nextId() } }))
  shell.send.mockReset().mockResolvedValue(undefined)
})
afterEach(() => {
  vi.useRealTimers()
})

describe('a Claude Code stop the rules floor handled', () => {
  for (const stop of Object.keys(STOPS) as (keyof typeof STOPS)[]) {
    it(`never asks the owner to send the message again: ${stop}`, async () => {
      await boot(modelFor(stop))
      STOPS[stop]()
      await turn('push paperwork back an hour')
      const [line, ...more] = asides()
      expect(more).toEqual([])
      expect(line).toBeDefined()
      expect(line).not.toMatch(/\bagain\b/i)
      /* the line says the change is done, and names it */
      expect(line).toMatch(/it's done: Paperwork changed/)
    })
  }

  it('a relative change is applied once: the floor moves Paperwork +60, one time', async () => {
    await boot()
    STOPS['Claude Code exits before its result']()
    await turn('push paperwork back an hour')
    expect(paper().map((b) => [b.startMin, b.endMin])).toEqual([[15 * 60, 16 * 60]])
    expect(asides().join(' ')).not.toMatch(/\bagain\b/i)
  })

  it('a capture lands once, and the line names it as done', async () => {
    await boot()
    STOPS['Claude Code exits before its result']()
    await turn('jot down: call the plumber')
    expect(inbox(/plumber/i)).toHaveLength(1)
    const [line] = asides()
    expect(line).not.toMatch(/\bagain\b/i)
    expect(line).toMatch(/it's done: .*plumber.* went into your inbox/i)
  })

  it('when the floor changed nothing, the line says how to get the answer, without "again"', async () => {
    await boot()
    STOPS['Claude Code exits before its result']()
    await turn('why do octopuses have three hearts')
    const [line] = asides()
    expect(line).toBeDefined()
    expect(line).not.toMatch(/\bagain\b/i)
    expect(line).not.toMatch(/it's done/)
    expect(line).toMatch(/your next message starts it fresh/i)
    expect(paper().map((b) => [b.startMin, b.endMin])).toEqual([[14 * 60, 15 * 60]])
  })
})
