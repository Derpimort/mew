/* Task 256 (7): a weekly series made in plain talk ("team sync tuesdays
   10:00") is blocks, not a rule, and both answers about the owner's rules
   name it in one line, as blocks that repeat: "what are my rules" and the
   spoken memory console ("what do you know about me?"). Through the real
   store, keyless. Neutral fixtures. Rows red first; the guards hold on the
   head. */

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

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'

const pristine = useMew.getState()
const TUE = (h: number, m = 0) => new Date(2026, 5, 9, h, m) // Tuesday, June 9

const boot = async () => {
  vi.setSystemTime(TUE(9))
  await freshStore(useMew, { at: TUE(9), memory: [], blocks: [], pristine })
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await flush()
}
const receipt = () =>
  useMew
    .getState()
    .chat.filter((m) => m.role === 'mew')
    .at(-1)!.body
const series = () =>
  new Set(useMew.getState().blocks.flatMap((b) => (b.recurringBlockId ? [b.recurringBlockId] : [])))

const RULES_LINE = 'Repeating blocks: team sync each Tuesday at 10:00'
const CONSOLE_LINE = '• repeating blocks: team sync each Tuesday at 10:00'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 256 (7): a series made in plain talk is named among the owner’s rules', () => {
  for (const plain of ['team sync tuesdays 10:00', 'add team sync every tuesday at 10:00'])
    it(`after "${plain}", "what are my rules" names it in one line`, async () => {
      await boot()
      await say(plain)
      expect(series().size, 'SPEC: the line made one series').toBe(1)
      await say('what are my rules')
      expect(receipt()).toBe(`Your rules, by kind:\n${RULES_LINE}`)
    })

  it('"what do you know about me?" names it in one line', async () => {
    await boot()
    await say('team sync tuesdays 10:00')
    await say('what do you know about me?')
    expect(receipt().split('\n')).toContain(CONSOLE_LINE)
  })

  it('beside a rule, the rule keeps its group and the series follows', async () => {
    await boot()
    await say('remember that paperwork is always at 20:30')
    await say('team sync tuesdays 10:00')
    await say('what are my rules')
    expect(receipt().split('\n')).toEqual([
      'Your rules, by kind:',
      'Fixed times: paperwork → starts 20:30',
      RULES_LINE,
    ])
  })

  it('(guard) a one-off block is no series, and neither answer names it', async () => {
    await boot()
    await say('add team sync tuesday at 10:00')
    expect(series().size, 'SPEC: no series').toBe(0)
    await say('what are my rules')
    expect(receipt()).not.toMatch(/team sync/i)
    await say('what do you know about me?')
    expect(receipt()).not.toMatch(/team sync/i)
  })

  it('(guard) a rulebook with no series answers as before', async () => {
    await boot()
    await say('remember that paperwork is always at 20:30')
    await say('what are my rules')
    expect(receipt()).toBe('Your rules, by kind:\nFixed times: paperwork → starts 20:30')
  })
})
