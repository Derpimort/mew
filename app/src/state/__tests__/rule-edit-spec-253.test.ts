/* A standing rule edited in the memory console is remembered by its new words:
   the spec the planner reads follows them, or is absent when they no longer give
   one. Through the real store. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { priorityOrder } from '../../domain/planPrefs'
import { orderFor, workStopMin } from '../../domain/plannerTerms'
import type { Block, PrefPayload } from '../../domain/types'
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

import { activePrefsFrom, useMew } from '../store'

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

  it('reads an edited anchor duration, tolerance and pm time', async () => {
    const original: PrefPayload = {
      ...workStop(16 * 60 + 45),
      value: 'at 16:45 for 1h, give or take 30 min',
      spec: {
        t: 'anchor',
        atMin: 16 * 60 + 45,
        durationMin: 60,
        toleranceMin: 30,
        weekendToleranceMin: 60,
      },
    }
    await save(original)
    await save({ ...original, value: 'at 5:30pm for 2h, give or take 10 min' })
    expect(rules()[0]?.spec).toEqual({
      t: 'anchor',
      atMin: 17 * 60 + 30,
      durationMin: 120,
      toleranceMin: 10,
      weekendToleranceMin: 60,
    })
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

  it('reads both ends of an edited budget range', async () => {
    const original: PrefPayload = {
      ...budget(3),
      value: '2–4 sessions a week',
      spec: { t: 'budget', unit: 'count', floor: 2, cap: 4 },
    }
    await save(original)
    await save({ ...original, value: '3–5 sessions a week' })
    expect(rules()[0]?.spec).toEqual({ t: 'budget', unit: 'count', floor: 3, cap: 5 })
  })

  it('reads a float window and keeps its day assignment while its uses stay unchanged', async () => {
    const original: PrefPayload = {
      kind: 'float',
      match: 'evening',
      value: 'reading or gaming, 20:30–21:15',
      stated: 'evening reading or gaming, 20:30–21:15',
      spec: {
        t: 'float',
        startMin: 20 * 60 + 30,
        endMin: 21 * 60 + 15,
        uses: ['reading', 'gaming'],
        useByDay: { tue: 'reading' },
      },
      source: 'stated',
    }
    await save(original)
    await save({ ...original, value: 'reading or gaming, 19:00–20:00' })
    expect(rules()[0]?.spec).toEqual({
      t: 'float',
      startMin: 19 * 60,
      endMin: 20 * 60,
      uses: ['reading', 'gaming'],
      useByDay: { tue: 'reading' },
    })
  })

  it('reads a window-only flex edit without losing its unspoken lengths', async () => {
    const original: PrefPayload = {
      kind: 'flex',
      match: 'reading',
      value: 'starts 19:00 to 21:00',
      stated: 'reading starts 19:00 to 21:00',
      spec: { t: 'flex', minMin: 30, maxMin: 60, earliestStartMin: 1140, latestStartMin: 1260 },
      source: 'stated',
    }
    await save(original)
    await save({ ...original, value: 'starts 20:00 to 22:00' })
    expect(rules()[0]?.spec).toEqual({
      t: 'flex',
      minMin: 30,
      maxMin: 60,
      earliestStartMin: 1200,
      latestStartMin: 1320,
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

  it('keeps the edited words and spec when undo takes back the Week change before them', async () => {
    const original = budget(3)
    await save(original)
    const paper: Block = {
      id: 'paper',
      title: 'Paperwork',
      tag: 'work',
      dayKey: '2026-06-10',
      startMin: 10 * 60,
      endMin: 11 * 60,
      protected: false,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'user',
    }
    useMew.setState({ blocks: [paper] })
    expect(useMew.getState().dragMove('paper', paper.dayKey, 15 * 60)).toBe('moved')
    await save({
      ...original,
      value: 'about 4 sessions a week',
      stated: 'fitness about 4 sessions a week',
    })
    await useMew.getState().speak('undo that')
    expect(useMew.getState().blocks[0]?.startMin).toBe(10 * 60)
    const kept = rules().find((p) => p.match === 'fitness')
    expect(kept?.value).toBe('about 4 sessions a week')
    expect(kept?.spec).toEqual({ t: 'budget', unit: 'count', target: 4 })
  })
})
