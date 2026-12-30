/* Task 89 (G, the owner's-eye walk, wording 12): importing a calendar that is
   already in the week said "Imported walk — 0 events in this window landed in the
   week.", which reads as a failure. The line now says the events are already here
   and up to date. Through the REAL store, with a plain .ics text. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())
vi.mock('../../adapters/desktop', () => desktopMock())

import { useMew } from '../store'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)

const event = (uid: string, title: string, day: string, from: string, to: string) => [
  'BEGIN:VEVENT',
  `UID:${uid}`,
  `DTSTART:${day}T${from}00`,
  `DTEND:${day}T${to}00`,
  `SUMMARY:${title}`,
  'END:VEVENT',
]
const WALK = [
  'BEGIN:VCALENDAR',
  'X-WR-CALNAME:walk',
  ...event('walk-1@test', 'Walk', '20260611', '0800', '0830'),
  ...event('walk-2@test', 'Walk', '20260612', '0800', '0830'),
  'END:VCALENDAR',
].join('\r\n')

const lastLine = () => useMew.getState().chat.at(-1)?.body ?? ''
/* the import's own blocks (the seeded week has walks of its own) */
const walks = () => useMew.getState().blocks.filter((b) => b.calendarRefs?.includes('ics:walk'))

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(WED)
  await freshStore(useMew, { at: WED, blocks: [], settings: { sustenance: 'off' }, pristine })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('importing a calendar that is already in the week', () => {
  it('the first import says what landed', async () => {
    await useMew.getState().importIcs('walk.ics', WALK)
    expect(walks()).toHaveLength(2)
    expect(lastLine()).toMatch(/^Imported walk — 2 events in this window landed in the week\./)
  })

  it('a re-import says its events are already here and up to date', async () => {
    await useMew.getState().importIcs('walk.ics', WALK)
    await useMew.getState().importIcs('walk.ics', WALK)
    expect(walks()).toHaveLength(2)
    expect(lastLine()).toMatch(
      /^Imported walk — its 2 events in this window are already in the week, up to date\./
    )
    expect(lastLine()).not.toMatch(/\b0 events\b/)
  })

  it('a re-import after the owner took one event off says it stays off', async () => {
    await useMew.getState().importIcs('walk.ics', WALK)
    useMew.getState().removeBlock(walks()[0].id)
    expect(walks()).toHaveLength(1)
    await useMew.getState().importIcs('walk.ics', WALK)
    expect(walks()).toHaveLength(1)
    expect(lastLine()).toMatch(
      /^Imported walk — its 1 event in this window is already in the week, up to date; 1 stays off the week as you chose\./
    )
  })

  it('a re-import that changes an event still says what changed', async () => {
    await useMew.getState().importIcs('walk.ics', WALK)
    await useMew.getState().importIcs('walk.ics', WALK.replace('T083000', 'T090000'))
    expect(lastLine()).toMatch(
      /^Imported walk — 0 events in this window landed in the week, 1 updated\./
    )
  })
})
