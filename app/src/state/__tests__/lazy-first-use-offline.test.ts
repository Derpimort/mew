/* PERF 1: a chunk that does not arrive (offline on the web, or gone after an
   update) says so in one positive line, and the next try loads it. The
   calendar's .ics reader stands for every first-use chunk: they share the
   loader (state/firstUse.ts), which forgets a failed load. Its own file, so
   the chunk starts cold. Fixtures are neutral. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  notifyMock,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

/* the calendar chunk, with a switch that makes its next load fail the way a
   browser fails to fetch a chunk while offline */
const chunk = { failNext: false, loads: 0 }
vi.mock('../../adapters/calendar/live', async (importOriginal) => {
  chunk.loads++
  if (chunk.failNext) {
    chunk.failNext = false
    throw new TypeError('Failed to fetch dynamically imported module')
  }
  return importOriginal()
})

import { NOT_LOADED } from '../firstUse'
import { useMew } from '../store'
import type { Block } from '../../domain/types'

const pristine = useMew.getState()
const AT = new Date(2026, 5, 9, 9, 40) // Tuesday, June 9
const TODAY = '2026-06-09'
const st = () => useMew.getState()

const anchor: Block = {
  id: 'anchor',
  title: 'Deep work',
  tag: 'work',
  dayKey: TODAY,
  startMin: 540,
  endMin: 600,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}

/** A returning profile (one stored block), no calendar connected yet. */
async function returning() {
  fakeDb.reset()
  fakeDb.blocks.set(anchor.id, anchor)
  fakeDb.settings = { ...pristine.settings }
  useMew.setState({ ...pristine }, true)
  await st().hydrate()
}

beforeEach(() => {
  vi.setSystemTime(AT)
  chunk.failNext = false
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PERF 1 — a chunk that does not arrive', () => {
  it("a calendar file picked while the reader can't load says so once, and the next pick imports it", async () => {
    await returning()
    const ics = [
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'UID:planning@example',
      'DTSTART:20260609T140000',
      'DTEND:20260609T150000',
      'SUMMARY:Planning review',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')
    const offline = () => st().chat.filter((m) => m.body === NOT_LOADED.calendarFile)

    chunk.failNext = true
    await st().importIcs('team.ics', ics)
    expect(offline()).toHaveLength(1)
    expect(st().blocks.some((b) => b.title === 'Planning review')).toBe(false)

    /* a second pick while still offline: the same line is not repeated */
    chunk.failNext = true
    await st().importIcs('team.ics', ics)
    expect(offline()).toHaveLength(1)

    /* back online: the next pick loads the reader and imports the file */
    await st().importIcs('team.ics', ics)
    expect(chunk.loads).toBe(3)
    expect(st().blocks.find((b) => b.title === 'Planning review')).toMatchObject({
      dayKey: TODAY,
      startMin: 14 * 60,
      endMin: 15 * 60,
    })
    expect(st().chat.at(-1)!.body).toMatch(/^Imported team — 1 event in this window/)
  })
})
