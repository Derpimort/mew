/* PERF 22 (c): the life pass (task 103) at a tick. While no name a rule
   gives leaves work, no block can move, so the tick reads no further: it
   makes no print of the names. A file of its own: the pass waits while
   "undo that" could still act, and that state lives with the store's
   module, so another file's tests could leave it set. Fixtures are
   neutral. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, MemoryEvent, PrefPayload, PrefSpec } from '../../domain/types'
import { lifeNames } from '../../domain/lifeTag'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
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
const rule = (kind: PrefPayload['kind'], match: string, spec: PrefSpec): MemoryEvent => ({
  id: `pref-${n}`,
  ts: TUE(7).getTime() - 86_400_000 + n++,
  kind: 'preference',
  dayKey: '2026-06-08',
  pref: { kind, match, value: match, stated: match, spec, source: 'stated' },
})
const block = (title: string, startMin: number): Block => ({
  id: `b-${title.replace(/\s+/g, '-').toLowerCase()}`,
  title,
  tag: 'work',
  dayKey: '2026-06-09',
  startMin,
  endMin: startMin + 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})

/** the names' prints the ticks from 9:02 to 9:06 make: arrays of
    { key, tag, root } handed to JSON.stringify */
async function printsAtTicks(rules: MemoryEvent[], blocks: Block[]) {
  vi.setSystemTime(TUE(9))
  await freshStore(useMew, { at: TUE(9), memory: rules, blocks, pristine })
  vi.setSystemTime(TUE(9, 1))
  useMew.getState().tick()
  const stringify = vi.spyOn(JSON, 'stringify')
  for (let m = 2; m <= 6; m++) {
    vi.setSystemTime(TUE(9, m))
    useMew.getState().tick()
  }
  const prints = stringify.mock.calls.filter(
    ([v]) =>
      Array.isArray(v) &&
      v.length > 0 &&
      v.every((x) => !!x && typeof x === 'object' && 'key' in x && 'root' in x)
  )
  stringify.mockRestore()
  return prints
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PERF 22 (c): the life pass at a tick', () => {
  it('while no name a rule gives leaves work, the tick makes no print of the names', async () => {
    const rules = [rule('priority', 'Feature work', { t: 'priority', rank: 1 })]
    expect(lifeNames(rules.map((r) => r.pref!)).some((x) => x.tag)).toBe(false)
    expect(await printsAtTicks(rules, [block('Feature work', 10 * 60)])).toEqual([])
  })

  it('while one does, each tick reads the names, as before (the control)', async () => {
    const rules = [rule('budget', 'gaming', { t: 'budget', unit: 'count', floor: 3, cap: 4 })]
    expect(lifeNames(rules.map((r) => r.pref!)).some((x) => x.tag)).toBe(true)
    expect(await printsAtTicks(rules, [block('Feature work', 10 * 60)])).toHaveLength(5)
  })
})
