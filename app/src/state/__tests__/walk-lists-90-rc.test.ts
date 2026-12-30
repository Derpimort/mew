/* Scratch, not for merge: task 90 review round 1's negative rows on the RC tip
   alone, to read what each line does without the PR's list reads. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MemoryEvent, Tag } from '../../domain/types'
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

let n = 0
const done = (d: number, title: string, tag: Tag, startMin: number, min: number): MemoryEvent => ({
  id: `e${n++}`,
  ts: new Date(2026, 5, 9 - d, 0, startMin + min).getTime(),
  kind: 'completed',
  dayKey: `2026-06-${String(9 - d).padStart(2, '0')}`,
  title,
  tag,
  plannedMin: min,
  startMin,
  endMin: startMin + min,
})
const HISTORY = [
  ...[2, 4, 6].map((d) => done(d, 'paperwork', 'work', 9 * 60, 45)),
  ...[3, 5, 7].map((d) => done(d, 'fitness', 'health', 7 * 60, 40)),
]

let booted = new Set<string>()
const boot = async (at: Date, memory: MemoryEvent[]) => {
  vi.setSystemTime(at)
  await freshStore(useMew, { at, memory, pristine })
  booted = new Set(useMew.getState().blocks.map((b) => b.id))
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await flush()
}
const mewSaid = () => useMew.getState().chat.filter((m) => m.role === 'mew')
const added = () => useMew.getState().blocks.filter((b) => !booted.has(b.id))

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

/* review round 1: a list read never takes chat. A question or a sign-off reads
   as it does without these reads; each list read sits after the check that
   keeps a question as chat */
describe('task 90 item 1: a question or a sign-off is never a list', () => {
  const daySet = () => mewSaid().filter((m) => /\bis set\b/.test(m.body))

  it.each([
    /* M1: a question led by a day */
    ['tomorrow: what do I have?'],
    ['today — anything left?'],
    ['tomorrow: does it all fit?'],
    /* a day-led list in a rule's words is the rule's, as for the bare list */
    ['monday: paperwork 1h every week'],
    /* the sweep: a sign-off led by a day, and a list ending in a sign-off */
    ['tomorrow: sounds good, thanks!'],
    ['I need to do paperwork, thanks!'],
    /* a bare list that asks */
    ['paperwork 1h, fitness 40 min, does that fit?'],
  ])('"%s" adds no block and sets no day', async (line) => {
    await boot(TUE(9), HISTORY)
    await say(line)
    expect(added()).toEqual([])
    expect(daySet()).toEqual([])
  })

  /* M2: sign-offs stay one inbox capture each, as on the RC */
  it.each([["I've got to run, thanks!"], ['I have to go, bye'], ['I must say, nice work']])(
    '"%s" stays one inbox capture: no block, no day set',
    async (line) => {
      await boot(TUE(9), HISTORY)
      await say(line)
      expect(added()).toEqual([])
      expect(daySet()).toEqual([])
      expect(useMew.getState().captures).toHaveLength(1)
    }
  )
})
