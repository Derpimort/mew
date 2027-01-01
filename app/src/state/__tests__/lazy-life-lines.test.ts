/* PERF 23: the life receipt and its put-back lines load once a rule names a
   part of life. Relabel, lived history, placement and synchronous undo stay
   eager. The cold rows go through the real store and its storage harness. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, MemoryEvent } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { NOT_LOADED } from '../firstUse'

const AT = new Date(2026, 5, 9, 9, 40)
const RULE: MemoryEvent = {
  id: 'pref-gaming',
  ts: new Date(2026, 5, 8, 9).getTime(),
  kind: 'preference',
  dayKey: '2026-06-08',
  pref: {
    kind: 'budget',
    match: 'gaming',
    value: '3',
    stated: 'at least 3h of gaming a week',
    spec: { t: 'budget', unit: 'count', floor: 3, cap: 4 },
    source: 'stated',
  },
}
const BLOCK: Block = {
  id: 'gaming',
  title: 'Gaming',
  tag: 'work',
  dayKey: '2026-06-09',
  startMin: 17 * 60,
  endMin: 17 * 60 + 45,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}
const LIFE_LINE = 'I count gaming apart from work now: Gaming.'
const chunk = { loads: 0, fail: false }

type Store = typeof import('../store')
let useMew: Store['useMew']
let pristine: ReturnType<Store['useMew']['getState']>

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.resetModules()
  chunk.loads = 0
  chunk.fail = false
  vi.doMock('../lifeLines', async (importOriginal) => {
    chunk.loads++
    if (chunk.fail) throw new TypeError('Failed to fetch dynamically imported module')
    return importOriginal()
  })
  fakeDb.reset()
  ;({ useMew } = await import('../store'))
  pristine = useMew.getState()
  vi.setSystemTime(AT)
})

afterEach(() => {
  vi.doUnmock('../lifeLines')
  vi.useRealTimers()
})

describe('the life lines, cold', () => {
  it("a fresh profile's first sentence needs no life-line chunk", async () => {
    await freshStore(useMew, { at: AT, pristine })
    expect(chunk.loads).toBe(0)
    expect(useMew.getState().chat.length).toBeGreaterThan(0)
  })

  it('hydrate waits for the lines, then retags and posts their receipt', async () => {
    await freshStore(useMew, { at: AT, memory: [RULE], blocks: [BLOCK], pristine })
    expect(chunk.loads).toBe(1)
    expect(useMew.getState().blocks[0].tag).toBe('private')
    const line = useMew.getState().chat.find((m) => m.body === LIFE_LINE)
    expect(line?.choices?.map((c) => c.label)).toEqual(['put them back'])
  })

  it('a failed put-back load changes nothing; the next tap retries', async () => {
    chunk.fail = true
    await freshStore(useMew, { at: AT, memory: [RULE], blocks: [BLOCK], pristine })
    /* the exact eager receipt keeps the cold retag visible and undoable */
    const line = useMew.getState().chat.find((m) => m.body === LIFE_LINE)!
    expect(useMew.getState().blocks[0].tag).toBe('private')

    await useMew.getState().nudgeAction(line.id, 'life-back')
    expect(useMew.getState().blocks[0].tag).toBe('private')
    expect(useMew.getState().chat.map((m) => m.body)).toContain(NOT_LOADED.life)

    chunk.fail = false
    await useMew.getState().nudgeAction(line.id, 'life-back')
    expect(useMew.getState().blocks[0]).toMatchObject({ tag: 'work', tagBy: 'owner' })
    expect(useMew.getState().chat.at(-1)?.body).toBe(
      'Put back: Gaming counts as work again, and keeps that tag as yours.'
    )
  })
})
