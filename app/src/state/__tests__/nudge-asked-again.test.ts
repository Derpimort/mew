/* Task 92 (A): a tick can ask the same again while an older card still waits;
   the right-size ask comes back after its cooldown, and the chat then held two
   cards with "right-size it / keep as is" for the same day, both live. The
   newest card is the live one. The log renders an older card's actions inert
   (domain/choices.ts, nudgesAskedAgain), and the store refuses a tap on one,
   as pickChoice refuses a passed chip, so a stale tap can never act.

   Through the real store. Neutral fixtures. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ChatMessage } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)
/* a block of the owner's, so the start is not a first start's (no sample week) */
const PAPER: Block = {
  id: 'paper',
  title: 'Paperwork',
  tag: 'work',
  dayKey: '2026-06-10',
  startMin: 15 * 60,
  endMin: 16 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}
const card = (id: string, ts: number): ChatMessage => ({
  id,
  role: 'nudge',
  body: 'You’ve planned 7 hours of deep work Thursday. Want me to right-size it?',
  ts,
  nudgeType: 'right-size',
  nudgeLabel: 'right-size',
  actions: [
    { id: 'rightsize', label: 'Right-size it', kind: 'primary' },
    { id: 'keep', label: 'Keep as is', kind: 'secondary' },
  ],
  payload: { dayKey: '2026-06-11' },
})
const row = (id: string) => useMew.getState().chat.find((m) => m.id === id)
const tick = () => settle((ms) => vi.advanceTimersByTime(ms))

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    blocks: [PAPER],
    settings: { sustenance: 'off' },
    pristine,
  })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 92: a nudge card a newer card asks again', () => {
  it('a tap on the older card does nothing; the newest card answers', async () => {
    const at = WED.getTime()
    useMew.setState((s) => ({
      chat: [...s.chat, card('n-old', at - 6 * 3600_000), card('n-new', at)],
    }))
    const memory = useMew.getState().memory.length

    await useMew.getState().nudgeAction('n-old', 'keep')
    await tick()
    expect(row('n-old')?.resolved, 'the older card is not answered').toBeUndefined()
    expect(row('n-new')?.resolved, 'nor is the newer one').toBeUndefined()
    expect(useMew.getState().memory.length, 'no outcome logged').toBe(memory)

    await useMew.getState().nudgeAction('n-new', 'keep')
    await tick()
    expect(row('n-new')?.resolved, 'the newest card answers').toBe('Keep as is')
  })

  it('a card alone answers as before', async () => {
    useMew.setState((s) => ({ chat: [...s.chat, card('n-only', WED.getTime())] }))
    await useMew.getState().nudgeAction('n-only', 'keep')
    await tick()
    expect(row('n-only')?.resolved).toBe('Keep as is')
  })
})
