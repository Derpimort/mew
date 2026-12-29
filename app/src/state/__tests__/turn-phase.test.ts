/* PLANNER slice 0 (review finding 1): the turn-phase seam beside makeExecutor.
   A caller outside a chat turn (the ACCESS lane's MCP bridge) reads
   turnInFlightNow() or awaits whenTurnSettles() before a change, the same gate
   pickChoice and pickScenario keep, so a change never lands under a live
   stream. A scripted local model holds its turn open until the test lets go.
   Neutral fixture: paperwork. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block } from '../../domain/types'
import { brainMock, desktopMock, freshStore, notifyMock, storageMock } from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())

/* a local model whose turn stays open until `release` is called */
const gate = { release: () => {} }
vi.mock('../../adapters/model/aiAdapter', () => ({
  createAiAdapter: (spec: { provider: string }) => ({
    id: spec.provider,
    async *converse() {
      yield 'one moment'
      await new Promise<void>((resolve) => {
        gate.release = resolve
      })
      yield ' — done.'
    },
  }),
}))

import { turnInFlightNow, useMew, whenTurnSettles } from '../store'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)
const PAPER: Block = {
  id: 'paper',
  title: 'Paperwork',
  tag: 'private',
  dayKey: '2026-06-10',
  startMin: 14 * 60,
  endMin: 15 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}

const boot = async () => {
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    blocks: [PAPER],
    settings: { sustenance: 'off', modelLocation: 'local' },
    pristine,
  })
}
/** let pending promise work (and a zero-delay timer) run */
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

beforeEach(() => {
  gate.release = () => {}
})
afterEach(() => {
  gate.release()
})

describe('PLANNER slice 0 — the turn-phase seam beside makeExecutor', () => {
  it('outside a turn: the gate reads open and whenTurnSettles resolves at once', async () => {
    await boot()
    expect(turnInFlightNow()).toBe(false)
    let settled = false
    void whenTurnSettles().then(() => (settled = true))
    await flush()
    expect(settled).toBe(true)
  })

  it('during a turn: the gate reads closed, and whenTurnSettles waits for the turn to settle', async () => {
    await boot()
    const turn = useMew.getState().speak('how does my afternoon look?')
    await flush()
    expect(turnInFlightNow()).toBe(true)

    let settled = false
    void whenTurnSettles().then(() => (settled = true))
    await flush()
    expect(settled).toBe(false) // the stream is still live

    gate.release()
    await turn
    await flush()
    expect(turnInFlightNow()).toBe(false)
    expect(settled).toBe(true)
  })

  it('a message queued behind the turn (#280): whenTurnSettles waits through it too', async () => {
    await boot()
    const first = useMew.getState().speak('how does my afternoon look?')
    await flush()
    const releaseFirst = gate.release
    /* sent mid-turn from the composer: it waits as the queued message */
    useMew.getState().send('and my evening?')
    expect(useMew.getState().queuedSpeak).toBe('and my evening?')

    let settled = false
    void whenTurnSettles().then(() => (settled = true))
    releaseFirst()
    await first
    await flush()
    /* the queued message went out as its own turn, still live */
    expect(useMew.getState().queuedSpeak).toBeNull()
    expect(turnInFlightNow()).toBe(true)
    expect(settled).toBe(false)

    gate.release()
    await flush()
    expect(turnInFlightNow()).toBe(false)
    expect(settled).toBe(true)
  })
})
