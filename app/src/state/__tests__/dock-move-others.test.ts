/* Task 92 (G): the Week's block card has a Move. It moves the block to the
   next free time at once, as before, and its receipt now offers two other
   free times as chips, each with the day it would make (a move ghost from
   where the block now stands). A tap moves the block there through the
   preview, as one step. A later Move takes the earlier receipt's times away:
   they were for the week as it stood, and the chat never holds two live
   "today at 11:00" chips.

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
/** a Wednesday, 9:45: the next free time starts at 10:00 */
const WED = new Date(2026, 5, 10, 9, 45)
const TODAY = '2026-06-10'
const TOMORROW = '2026-06-11'
const block = (id: string, title: string, startMin: number, endMin: number): Block => ({
  id,
  title,
  tag: 'work',
  dayKey: TODAY,
  startMin,
  endMin,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})
const PAPER = block('paper', 'Paperwork — forms', 15 * 60, 16 * 60)
const MEMO = block('memo', 'Memo', 17 * 60, 17 * 60 + 30)

const byId = (id: string) => useMew.getState().blocks.find((b) => b.id === id)!
const receipts = () => useMew.getState().chat.filter((m) => m.id.startsWith('dock-move-'))
const tick = () => settle((ms) => vi.advanceTimersByTime(ms))

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    blocks: [PAPER, MEMO],
    settings: { sustenance: 'off' },
    pristine,
  })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 92: the dock’s Move offers two other times', () => {
  it('moves at once; the receipt offers later today and tomorrow, each with its day', async () => {
    useMew.getState().moveToNextFree('paper')
    const moved = byId('paper')
    expect([moved.dayKey, moved.startMin, moved.endMin], 'moved at once').toEqual([
      TODAY,
      10 * 60,
      11 * 60,
    ])

    const [receipt] = receipts() as [ChatMessage]
    expect(receipt.body).toBe(
      'Moved — Paperwork now lives today at 10:00. Two other free times are one tap away on screen.'
    )
    const chips = receipt.choices ?? []
    expect(chips.map((c) => c.label)).toEqual(['today at 11:00', 'tomorrow at 9:00'])
    expect(chips.every((c) => c.appliesPreview)).toBe(true)
    expect(chips.map((c) => c.preview?.ghosts)).toEqual([
      [
        {
          kind: 'move',
          blockId: 'paper',
          title: 'Paperwork — forms',
          tag: 'work',
          dayKey: TODAY,
          startMin: 11 * 60,
          endMin: 12 * 60,
          from: { dayKey: TODAY, startMin: 10 * 60, endMin: 11 * 60 },
        },
      ],
      [
        {
          kind: 'move',
          blockId: 'paper',
          title: 'Paperwork — forms',
          tag: 'work',
          dayKey: TOMORROW,
          startMin: 9 * 60,
          endMin: 10 * 60,
          from: { dayKey: TODAY, startMin: 10 * 60, endMin: 11 * 60 },
        },
      ],
    ])
    expect(chips[1].reply).toBe('move the Paperwork at 10:00 to tomorrow at 9:00')
  })

  it('a tap on one moves the block there', async () => {
    useMew.getState().moveToNextFree('paper')
    const [receipt] = receipts() as [ChatMessage]
    await useMew.getState().pickChoice(receipt.id, 'dock-move-1')
    await tick()
    const there = byId('paper')
    expect([there.dayKey, there.startMin, there.endMin]).toEqual([TOMORROW, 9 * 60, 10 * 60])
    expect(byId('memo').startMin, 'nothing else moves').toBe(17 * 60)
  })

  it('a later Move takes the earlier receipt’s times away; its words stay', async () => {
    useMew.getState().moveToNextFree('paper')
    useMew.getState().moveToNextFree('memo')
    const [first, second] = receipts() as [ChatMessage, ChatMessage]
    expect(first.body).toMatch(/^Moved — Paperwork now lives today at 10:00\./)
    expect(first.choices, 'the earlier times are gone').toBeUndefined()
    expect(second.body).toMatch(/^Moved — Memo now lives today at 11:00\./)
    expect(second.choices?.map((c) => c.label)).toEqual(['today at 11:30', 'tomorrow at 9:00'])
  })

  it('an alternative never offers the slot the block just left', async () => {
    const at = new Date(2026, 5, 10, 15, 0)
    vi.setSystemTime(at)
    await freshStore(useMew, {
      at,
      blocks: [block('late', 'Late work', 16 * 60, 17 * 60)],
      settings: { sustenance: 'off' },
      pristine,
    })
    useMew.getState().moveToNextFree('late')
    expect(byId('late').startMin).toBe(15 * 60 + 15)
    const [receipt] = receipts() as [ChatMessage]
    expect(receipt.choices?.map((c) => c.label)).toEqual(['today at 17:00', 'tomorrow at 9:00'])
  })
})
