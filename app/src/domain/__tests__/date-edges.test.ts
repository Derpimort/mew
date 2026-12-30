/* Date and time edges (the dates audit, task 82), the pure rows. Each row runs
   in America/New_York and in a second zone: the zone is set on the process for
   its describe and put back after, so a local Date below is that zone's wall
   clock. The store rows (a clock set back, the coming week's offer, a block
   past midnight) live in state/__tests__/date-edges.test.ts. */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { backupDownloadName } from '../../adapters/download'
import { mapGoogleEvent, type GEvent } from '../../adapters/calendar/googleEvent'
import { icsToRemoteEvents } from '../../adapters/calendar/ics'
import { comingWeekKey, dayKey, minOfDay, spentFor, weekKey } from '../time'
import { liveNow } from '../liveNow'
import { placementLabel } from '../placement'
import { dayLine, spokenDay } from '../../ui/components/dialDay'
import { cellLabel, monthLabel } from '../../ui/components/dayPickerKeys'
import type { Block } from '../types'

/** run a describe's rows on `tz`'s wall clock, the process zone put back after */
function zone(tz: string) {
  let was: string | undefined
  beforeAll(() => {
    was = process.env.TZ
    process.env.TZ = tz
  })
  afterAll(() => {
    if (was === undefined) delete process.env.TZ
    else process.env.TZ = was
  })
}

describe.each([
  ['America/New_York', [2026, 11, 31, 23, 30], '2026-12-31', '23:30'],
  /* east of UTC the morning is still yesterday in UTC */
  ['Pacific/Auckland', [2027, 0, 1, 9, 30], '2027-01-01', '09:30'],
] as const)(
  'the downloaded copy is named by the owner’s own day (%s)',
  (tz, [y, mo, d, h, mi], day, clock) => {
    zone(tz)
    it(`the export file name is the local day at ${clock}`, () => {
      const at = new Date(y, mo, d, h, mi)
      expect(dayKey(at)).toBe(day)
      expect(at.toISOString().slice(0, 10)).not.toBe(day) // the UTC date is another day
      expect(backupDownloadName(at)).toBe(`mew-backup-${day}.json`)
    })
  }
)

describe.each(['America/New_York', 'America/Los_Angeles'])(
  '"the coming week" is the week of the next calendar Monday (%s)',
  (tz) => {
    zone(tz)
    it('the coming week from Sun 2027-03-07 23:30 is 2027-03-08 (the clocks spring forward on the 14th)', () => {
      const sunday = new Date(2027, 2, 7, 23, 30)
      expect(comingWeekKey(sunday)).toBe('2027-03-08')
      /* 168 hours on lands a day late: the week after next */
      expect(weekKey(new Date(sunday.getTime() + 7 * 24 * 60 * 60 * 1000))).toBe('2027-03-15')
    })
    it('the coming week from Mon 2027-11-01 00:30 is 2027-11-08 (the clocks fall back on the 7th)', () => {
      const monday = new Date(2027, 10, 1, 0, 30)
      expect(comingWeekKey(monday)).toBe('2027-11-08')
      /* 168 hours on lands an hour short: this same week */
      expect(weekKey(new Date(monday.getTime() + 7 * 24 * 60 * 60 * 1000))).toBe('2027-11-01')
    })
    it('a plain week reads the same either way', () => {
      expect(comingWeekKey(new Date(2027, 0, 6, 12, 0))).toBe('2027-01-11')
    })
  }
)

describe.each(['America/New_York', 'America/Los_Angeles'])(
  'an overnight event holds the next morning until it ends (%s)',
  (tz) => {
    zone(tz)
    const iso = (d: number, h: number, m = 0) => new Date(2027, 0, d, h, m).toISOString()
    const gev = (over: Partial<GEvent>): GEvent => ({ id: 'red-eye', summary: 'Flight', ...over })

    it('Google: a 22:00–10:30 flight holds its evening to midnight and the next morning to 10:30', () => {
      const pieces = mapGoogleEvent(
        gev({ start: { dateTime: iso(8, 22) }, end: { dateTime: iso(9, 10, 30) } }),
        'work'
      )
      expect(pieces).toEqual([
        {
          eventId: 'red-eye',
          calId: 'work',
          title: 'Flight',
          dayKey: '2027-01-08',
          startMin: 22 * 60,
          endMin: 24 * 60,
        },
        {
          eventId: 'red-eye~morning',
          calId: 'work',
          title: 'Flight',
          dayKey: '2027-01-09',
          startMin: 0,
          endMin: 10 * 60 + 30,
        },
      ])
    })

    it('Google: an event that ends at midnight holds its own day alone; MEW’s own event stays one', () => {
      expect(
        mapGoogleEvent(
          gev({ start: { dateTime: iso(8, 22) }, end: { dateTime: iso(9, 0) } }),
          'work'
        )
      ).toEqual([
        {
          eventId: 'red-eye',
          calId: 'work',
          title: 'Flight',
          dayKey: '2027-01-08',
          startMin: 22 * 60,
          endMin: 24 * 60,
        },
      ])
      /* MEW's own block comes back as itself: the week already holds it */
      const ours = mapGoogleEvent(
        gev({
          start: { dateTime: iso(8, 23, 30) },
          end: { dateTime: iso(9, 0, 30) },
          extendedProperties: { private: { mewBlockId: 'b1' } },
        }),
        'work'
      )
      expect(ours.map((e) => [e.eventId, e.mewBlockId])).toEqual([['red-eye', 'b1']])
    })

    it('ICS: the same flight holds the next morning too', () => {
      const utc = (d: number, h: number, m = 0) => {
        const x = new Date(2027, 0, d, h, m)
        const p = (n: number) => String(n).padStart(2, '0')
        return `${x.getUTCFullYear()}${p(x.getUTCMonth() + 1)}${p(x.getUTCDate())}T${p(x.getUTCHours())}${p(x.getUTCMinutes())}00Z`
      }
      const text = [
        'BEGIN:VCALENDAR',
        'BEGIN:VEVENT',
        'UID:red-eye',
        `DTSTART:${utc(8, 22)}`,
        `DTEND:${utc(9, 10, 30)}`,
        'SUMMARY:Flight',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n')
      const out = icsToRemoteEvents(text, 'trips', new Date(2027, 0, 4), new Date(2027, 0, 18))
      expect(out.events.map((e) => [e.eventId, e.dayKey, e.startMin, e.endMin])).toEqual([
        ['red-eye', '2027-01-08', 22 * 60, 24 * 60],
        ['red-eye~morning', '2027-01-09', 0, 10 * 60 + 30],
      ])
    })
  }
)

describe('a once-a-period key is spent forwards, within a bound', () => {
  it('today’s and tomorrow’s keys are spent today; a key further ahead (a ?d= preview’s) and an earlier one are unspent', () => {
    expect(spentFor('2027-01-13', '2027-01-13')).toBe(true)
    expect(spentFor('2027-01-14', '2027-01-13')).toBe(true) // a clock set back a day
    expect(spentFor('2027-01-18', '2027-01-13')).toBe(false) // a preview five days ahead
    expect(spentFor('2027-01-12', '2027-01-13')).toBe(false)
    expect(spentFor(undefined, '2027-01-13')).toBe(false)
    /* across a month's end */
    expect(spentFor('2027-02-01', '2027-01-31')).toBe(true)
  })
  it('a week key: this week’s and the next are spent; two weeks ahead is unspent', () => {
    expect(spentFor('2027-01-11', '2027-01-11', 7)).toBe(true)
    expect(spentFor('2027-01-18', '2027-01-11', 7)).toBe(true)
    expect(spentFor('2027-01-25', '2027-01-11', 7)).toBe(false)
  })
})

describe.each(['America/New_York', 'America/Los_Angeles'])(
  'a countdown across the DST hour reads the wall clock, by design (%s)',
  (tz) => {
    zone(tz)
    const block = (dayKey: string): Block => ({
      id: 'night',
      title: 'Night shift',
      tag: 'work',
      dayKey,
      startMin: 60,
      endMin: 3 * 60,
      protected: false,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'user',
    })
    const left = (at: Date) => liveNow([block(dayKey(at))], dayKey(at), minOfDay(at)).minutesLeft

    it('2027-03-14 01:30, the night the clocks spring forward: 1h 30m on the clock, 30 min real', () => {
      const at = new Date(2027, 2, 14, 1, 30)
      const end = new Date(2027, 2, 14, 3, 0)
      expect(left(at)).toBe(90)
      expect((end.getTime() - at.getTime()) / 60_000).toBe(30)
    })

    it('2027-11-07 01:30, the night the clocks fall back: 1h 30m on the clock both times 01:30 comes', () => {
      const first = new Date(2027, 10, 7, 1, 30) // the first 01:30, before the clocks go back
      const second = new Date(first.getTime() + 60 * 60_000) // the same wall time, an hour on
      expect(minOfDay(second)).toBe(90)
      expect(left(first)).toBe(90)
      expect(left(second)).toBe(90)
    })
  }
)

describe('the dial and the day picker use one locale', () => {
  it('weekday and date are both MEW’s words, whatever the device’s locale', () => {
    const german = vi
      .spyOn(Date.prototype, 'toLocaleDateString')
      .mockImplementation(() => '16. Sept.')
    try {
      expect(dayLine('2026-09-16')).toBe('Wed · Sep 16')
      expect(spokenDay('2026-09-18')).toBe('Friday, September 18')
    } finally {
      german.mockRestore()
    }
  })

  it('the picker’s heading and its cells read in MEW’s words under its English weekday heads', () => {
    const german = vi
      .spyOn(Date.prototype, 'toLocaleDateString')
      .mockImplementation(() => 'Mittwoch, 16. Dezember 2026')
    try {
      expect(monthLabel('2026-12-16')).toBe('December 2026')
      expect(cellLabel('2026-12-16')).toBe('Wednesday, December 16, 2026')
      expect(cellLabel('2027-01-01')).toBe('Friday, January 1, 2027')
    } finally {
      german.mockRestore()
    }
  })
})

describe('a block past midnight reads its own end', () => {
  it('"today 23:30–0:30" for an hour from 23:30, and "midnight" for an end at 24:00', () => {
    expect(
      placementLabel(
        { dayKey: '2026-12-30', startMin: 23 * 60 + 30, endMin: 24 * 60 + 30 },
        '2026-12-30'
      )
    ).toBe('today 23:30–0:30')
    expect(
      placementLabel({ dayKey: '2026-12-31', startMin: 23 * 60, endMin: 24 * 60 }, '2026-12-30')
    ).toBe('tomorrow 23:00–midnight')
  })
})
