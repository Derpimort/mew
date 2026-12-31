/* A standing rule edited in the memory console is remembered by its new words:
   the spec the planner reads follows them, or is absent when they no longer give
   one. Through the real store. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { activePrefsFrom } from '../../domain/memorySync'
import { priorityOrder } from '../../domain/planPrefs'
import { orderFor, workStopMin } from '../../domain/plannerTerms'
import type { PrefPayload } from '../../domain/types'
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
const WED = new Date(2026, 5, 10, 9, 45)
const save = (pref: PrefPayload) => useMew.getState().saveStandingPref(pref)
const rules = () => activePrefsFrom(useMew.getState().memory, null)

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    blocks: [],
    settings: { sustenance: 'off' },
    pristine,
  })
})
afterEach(() => {
  vi.useRealTimers()
})

const workStop = (atMin: number): PrefPayload => ({
  kind: 'anchor',
  match: 'work stop',
  value: `at ${Math.floor(atMin / 60)}:${String(atMin % 60).padStart(2, '0')}`,
  stated: 'work stop',
  spec: { t: 'anchor', atMin, toleranceMin: 0 },
  source: 'stated',
})
const priority = (match: string, rank: number): PrefPayload => ({
  kind: 'priority',
  match,
  value: `priority ${rank}`,
  stated: `${match} priority ${rank}`,
  spec: { t: 'priority', rank },
  source: 'stated',
})
const budget = (target: number): PrefPayload => ({
  kind: 'budget',
  match: 'fitness',
  value: `about ${target} sessions a week`,
  stated: `fitness about ${target} sessions a week`,
  spec: { t: 'budget', unit: 'count', target },
  source: 'stated',
})
const flex = (earliestStartMin: number, latestStartMin: number): PrefPayload => ({
  kind: 'flex',
  match: 'lunch',
  value: `45 min, starting between ${Math.floor(earliestStartMin / 60)}:${String(earliestStartMin % 60).padStart(2, '0')} and ${Math.floor(latestStartMin / 60)}:${String(latestStartMin % 60).padStart(2, '0')}`,
  stated: 'lunch',
  spec: { t: 'flex', minMin: 45, maxMin: 45, earliestStartMin, latestStartMin },
  source: 'stated',
})

describe('a standing rule edited in the console', () => {
  it('moves the work-stop anchor to the new time', async () => {
    const original = workStop(16 * 60 + 45)
    await save(original)
    await save({ ...original, value: 'at 17:30', stated: 'work stop at 17:30' })
    expect(workStopMin(rules())).toBe(17 * 60 + 30)
  })

  it('keeps the whole anchor when only its words change shape', async () => {
    const original: PrefPayload = {
      ...workStop(16 * 60 + 45),
      spec: {
        t: 'anchor',
        atMin: 16 * 60 + 45,
        durationMin: 60,
        toleranceMin: 30,
        weekendToleranceMin: 60,
      },
    }
    await save(original)
    await save({ ...original, value: 'starts 16:45', stated: 'work stop starts 16:45' })
    expect(rules()[0]?.spec).toEqual(original.spec)
  })

  it('moves the other priority up when the first is edited to second', async () => {
    const a = priority('a', 1)
    const b = priority('b', 2)
    await save(a)
    await save(b)
    await save({ ...a, value: 'priority 2', stated: 'a priority 2' })
    expect(priorityOrder(rules())[0]).toBe('b')
  })

  it('reads the budget from the edited count', async () => {
    const original = budget(3)
    await save(original)
    await save({
      ...original,
      value: 'about 4 sessions a week',
      stated: 'fitness about 4 sessions a week',
    })
    expect(rules()[0]?.spec).toMatchObject({ t: 'budget', unit: 'count', target: 4 })
  })

  it('reads the flex window from the edited times', async () => {
    const original = flex(11 * 60, 11 * 60 + 45)
    await save(original)
    await save({
      ...original,
      value: '45 min, starting between 12:00 and 12:45',
      stated: 'lunch',
    })
    expect(rules()[0]?.spec).toMatchObject({
      t: 'flex',
      earliestStartMin: 12 * 60,
      latestStartMin: 12 * 60 + 45,
    })
  })

  it('moves a learned ordering to the block named by the edit', async () => {
    const original: PrefPayload = {
      kind: 'ordering',
      match: 'paperwork',
      value: 'after walk',
      stated: 'paperwork after walk',
      spec: { t: 'if-then', when: 'walk is done', then: 'paperwork' },
      source: 'observed',
    }
    await save(original)
    await save({ ...original, value: 'after gym', stated: 'paperwork after gym' })
    expect(rules()[0]?.spec).toEqual({ t: 'if-then', when: 'gym is done', then: 'paperwork' })
    expect(orderFor('paperwork', rules())).toEqual({ match: 'paperwork', after: 'gym' })
  })

  it('undo restores the earlier words and spec together', async () => {
    const original = budget(3)
    await save(original)
    await save({
      ...original,
      value: 'about 4 sessions a week',
      stated: 'fitness about 4 sessions a week',
    })
    await useMew.getState().speak('undo that')
    const restored = rules().find((p) => p.match === 'fitness')
    expect(restored?.value).toBe(original.value)
    expect(restored?.spec).toEqual(original.spec)
  })
})
