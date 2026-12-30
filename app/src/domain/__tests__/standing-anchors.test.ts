/* Task 100: a standing time the owner taught is on every day it applies.
   The scenario walk (board 4128) taught fitness as three keyless records ("is
   always at 5:45", "takes 60 min", "stays put") and ranked it first, and no
   day proposal placed it. The proposal reads the three records as one anchor
   (asPlannerPrefs); a model-written anchor spec reads the same. Fixtures use
   the neutral scenario: fitness, paperwork, personal time, team sync. */

import { describe, expect, it } from 'vitest'
import type { Block, PrefPayload, PrefSpec } from '../types'
import { DEFAULT_SUSTENANCE_MEALS } from '../types'
import { proposeDay, type DayCtx } from '../dayProposal'
import { fitCheck } from '../fit'
import { asPlannerPrefs, standingChange, standingTimes } from '../standing'
import { inferTag, workThing } from '../parse'
import { priorityPref } from '../planPrefs'
import { addDaysKey } from '../time'

const MON = '2027-01-04' // the walk's week: Mon 4 – Sun 10 January 2027
const THU = '2027-01-07'
const DEFAULT_HOURS = { startMin: 8 * 60, endMin: 22 * 60 + 30 }
const ctx = (over: Partial<DayCtx> = {}): DayCtx => ({
  todayKey: '2027-01-03', // taught on the Sunday before
  nowMin: 20 * 60,
  hours: DEFAULT_HOURS,
  meals: DEFAULT_SUSTENANCE_MEALS,
  ...over,
})
const said = (kind: PrefPayload['kind'], match: string, value: string): PrefPayload => ({
  kind,
  match,
  value,
  stated: `${match} ${value}`,
})
const spec = (kind: PrefPayload['kind'], match: string, s: PrefSpec): PrefPayload => ({
  kind,
  match,
  value: match,
  stated: match,
  spec: s,
})
/* the walk's three keyless records for fitness, and its rank */
const FITNESS = [
  said('time-default', 'fitness', 'starts 05:45'),
  said('duration-default', 'fitness', '60m'),
  said('flexibility', 'fitness', 'stays where it is'),
]
const FIRST = priorityPref(
  'fitness',
  1,
  'my priorities are fitness, paperwork, work, personal time'
)
const ANCHOR = spec('anchor', 'fitness', {
  t: 'anchor',
  atMin: 5 * 60 + 45,
  durationMin: 60,
  toleranceMin: 0,
})
function block(over: Partial<Block>): Block {
  return {
    id: over.id ?? 'x',
    title: 'Team sync',
    tag: 'work',
    dayKey: MON,
    startMin: 9 * 60,
    endMin: 12 * 60,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    external: { calId: 'work', eventId: over.id ?? 'x' },
    ...over,
  }
}
/* the walk's calendar: team sync 09:00-12:00 Mon-Fri, Wed 12:00-13:30, Thu 16:30-17:30 */
const CALENDAR: Block[] = [
  ...[0, 1, 2, 3, 4].map((d) => block({ id: `sync-${d}`, dayKey: addDaysKey(MON, d) })),
  block({ id: 'wed-noon', dayKey: addDaysKey(MON, 2), startMin: 12 * 60, endMin: 13 * 60 + 30 }),
  block({ id: 'thu-late', dayKey: THU, startMin: 16 * 60 + 30, endMin: 17 * 60 + 30 }),
]
const at = (pieces: { title: string; startMin: number; endMin: number }[], title: string) =>
  pieces.filter((x) => x.title.toLowerCase() === title).map((x) => [x.startMin, x.endMin])

describe('task 100: the three records read as one anchor', () => {
  it('a time called "always", a length and "stays put" are one anchor, kept exactly', () => {
    const read = asPlannerPrefs(FITNESS).find((p) => p.kind === 'time-default')!
    expect(read.spec).toEqual({ t: 'anchor', atMin: 345, durationMin: 60, toleranceMin: 0 })
  })

  it('without "stays put" the anchor keeps a short tolerance; without a length it stays a time', () => {
    expect(asPlannerPrefs([...FITNESS.slice(0, 2), FIRST])[0].spec).toEqual({
      t: 'anchor',
      atMin: 345,
      durationMin: 60,
      toleranceMin: 15,
    })
    expect(asPlannerPrefs(FITNESS.slice(0, 1))[0].spec).toBeUndefined()
  })

  it('"work stop" alone is the work-stop anchor', () => {
    expect(asPlannerPrefs([said('time-default', 'work stop', 'starts 16:45')])[0].spec).toEqual({
      t: 'anchor',
      atMin: 16 * 60 + 45,
      toleranceMin: 0,
    })
  })

  it('a model-written anchor for the same match wins, and the stored records stay as taught', () => {
    const records = [
      ...FITNESS,
      spec('anchor', 'fitness', { ...(ANCHOR.spec as object), atMin: 360 } as PrefSpec),
    ]
    const read = asPlannerPrefs(records)
    expect(read.filter((p) => p.spec?.t === 'anchor')).toHaveLength(1)
    expect(read.find((p) => p.spec?.t === 'anchor')!.spec).toMatchObject({ atMin: 360 })
    expect(FITNESS[0].spec).toBeUndefined()
  })

  it('the fit check counts the taught fitness', () => {
    const fit = fitCheck([], MON, [...FITNESS, FIRST], DEFAULT_HOURS, undefined, asPlannerPrefs)
    expect(fit.parts.map((x) => x.match)).toContain('fitness')
  })
})

describe('task 100 (1): the taught fitness is in every day proposal at 05:45-06:45', () => {
  it.each([
    ['the three keyless records', [...FITNESS, FIRST]],
    ['one anchor spec', [ANCHOR, FIRST]],
  ])("from %s, on all seven days of the walk's week", (_how, prefs) => {
    for (let d = 0; d < 7; d++) {
      const key = addDaysKey(MON, d)
      const p = proposeDay(CALENDAR, key, prefs, ctx())!
      expect(at(p.recommended.pieces, 'fitness')).toEqual([[345, 405]])
    }
  })

  it('today at 05:30 ("plan my day" before it begins) it is there; once begun it waits for tomorrow', () => {
    const early = proposeDay(
      CALENDAR,
      MON,
      [...FITNESS, FIRST],
      ctx({ todayKey: MON, nowMin: 330 })
    )!
    expect(at(early.recommended.pieces, 'fitness')).toEqual([[345, 405]])
    const late = proposeDay(CALENDAR, MON, [...FITNESS, FIRST], ctx({ todayKey: MON, nowMin: 600 }))
    expect(late && at(late.recommended.pieces, 'fitness')).toEqual([])
  })
})

describe('task 100 (2): an anchor before the plannable day is placed, said, and one tap moves the start', () => {
  it('with the default 08:00 day, fitness is placed and the line names the start', () => {
    const p = proposeDay([], MON, [...FITNESS, FIRST], ctx())!
    expect(at(p.recommended.pieces, 'fitness')).toEqual([[345, 405]])
    expect(p.recommended.preview.notes.map((n) => n.text)).toContain(
      'fitness 5:45–6:45 starts before your day begins at 8:00'
    )
    expect(p.dayStart).toBe(345)
  })

  it('a day that already starts by 05:45 says nothing of it', () => {
    const p = proposeDay(
      [],
      MON,
      [...FITNESS, FIRST],
      ctx({ hours: { startMin: 330, endMin: 1320 } })
    )!
    expect(p.recommended.preview.notes.map((n) => n.text).join(' ')).not.toMatch(/before your day/)
    expect(p.dayStart).toBeUndefined()
  })
})

describe("task 100 (3): a meal time said once is the meal's time", () => {
  const DINNER = said('time-default', 'dinner', 'starts 18:45')

  it('dinner taught at 18:45 is proposed at 18:45 on a free evening', () => {
    const p = proposeDay([], MON, [DINNER], ctx())!
    expect(at(p.recommended.pieces, 'dinner')).toEqual([[1125, 1185]])
  })

  it('when the evening holds something at 18:45, the line says where dinner went and why', () => {
    const p = proposeDay(
      [block({ id: 'call', title: 'Client call', startMin: 18 * 60 + 30, endMin: 19 * 60 + 30 })],
      MON,
      [DINNER],
      ctx()
    )!
    /* the nearest room on either side, inside the dinner window first: 19:30
       after the call, not 17:00 (round of #298, check 5); the line and the
       piece say the same */
    expect(at(p.recommended.pieces, 'dinner')).toEqual([[19 * 60 + 30, 20 * 60 + 30]])
    expect(p.recommended.preview.notes.map((n) => n.text)).toContain(
      'dinner sits at 19:30, the nearest room to your 18:45; Client call holds 18:30–19:30'
    )
  })

  it('with the whole dinner window held, dinner takes the nearest room outside it', () => {
    const p = proposeDay(
      [block({ id: 'sync', startMin: 18 * 60, endMin: 21 * 60 })],
      MON,
      [DINNER],
      ctx()
    )!
    expect(at(p.recommended.pieces, 'dinner')).toEqual([[17 * 60, 18 * 60]])
    expect(p.recommended.preview.notes.map((n) => n.text)).toContain(
      'dinner sits at 17:00, the nearest room to your 18:45; Team sync holds 18:00–21:00'
    )
  })

  /* round 2 of #298 (item 9, reviewer-gate on 05d8435): past a full window the
     room is looked for over the owner's own day on BOTH sides of the taught
     time, and each holder is named by its own span */
  it('with the window full on both sides, dinner takes the later room when it is nearer', () => {
    const p = proposeDay(
      [
        block({ id: 'a', title: 'Paperwork', startMin: 17 * 60 + 30, endMin: 18 * 60 + 45 }),
        block({ id: 'b', startMin: 19 * 60 + 30, endMin: 20 * 60 + 30 }),
      ],
      MON,
      [DINNER],
      ctx()
    )!
    /* 16:30 is 135 minutes off 18:45, 20:30 is 105 */
    expect(at(p.recommended.pieces, 'dinner')).toEqual([[20 * 60 + 30, 21 * 60 + 30]])
    expect(p.recommended.preview.notes.map((n) => n.text)).toContain(
      'dinner sits at 20:30, the nearest room to your 18:45; Team sync holds 19:30–20:30'
    )
  })

  it('with the window full on both sides, dinner takes the earlier room when it is nearer, and names each holder', () => {
    const p = proposeDay(
      [
        block({ id: 'a', title: 'Paperwork', startMin: 18 * 60 + 30, endMin: 19 * 60 + 30 }),
        block({ id: 'b', startMin: 19 * 60 + 30, endMin: 20 * 60 + 30 }),
      ],
      MON,
      [DINNER],
      ctx()
    )!
    /* 17:30 is 75 minutes off 18:45, 20:30 is 105 */
    expect(at(p.recommended.pieces, 'dinner')).toEqual([[17 * 60 + 30, 18 * 60 + 30]])
    expect(p.recommended.preview.notes.map((n) => n.text)).toContain(
      'dinner sits at 17:30, the nearest room to your 18:45; Paperwork holds 18:30–19:30 and Team sync holds 19:30–20:30'
    )
  })

  it("the later room stays inside the owner's day: with the room after it past the day's end, dinner goes earlier", () => {
    const p = proposeDay(
      [
        block({ id: 'a', title: 'Paperwork', startMin: 15 * 60, endMin: 18 * 60 + 45 }),
        block({ id: 'b', startMin: 18 * 60 + 45, endMin: 21 * 60 + 45 }),
      ],
      MON,
      [DINNER],
      ctx()
    )!
    /* 21:45-22:45 would be nearer (180 minutes off 18:45, against 285) but
       runs past the day's 22:30 end; 14:00 is the room */
    expect(at(p.recommended.pieces, 'dinner')).toEqual([[14 * 60, 15 * 60]])
  })
})

/* The round of #298 (round-298.md; ui-tester-view's checks 7 and 8): the time
   to spare is the shape's, and an anchor whose time is held says so with the
   nearest room. */
describe("round of #298: the spare time is the shape's; a held anchor has its nearest room", () => {
  const RANKED = [FITNESS[0], FITNESS[1], FIRST]
  /** minutes free inside [from, to) once `spans` land */
  const freeIn = (spans: { startMin: number; endMin: number }[], from: number, to: number) => {
    let taken = 0
    let atMin = from
    for (const x of [...spans].sort((a, b) => a.startMin - b.startMin)) {
      const s = Math.max(x.startMin, atMin)
      const e = Math.min(x.endMin, to)
      if (e > s) taken += e - s
      atMin = Math.max(atMin, e)
    }
    return to - from - taken
  }
  const hm = (n: number) => `${Math.floor(n / 60)}h${n % 60 ? ` ${n % 60}m` : ''}`

  it('on the 08:00 day the figure counts the meals and breathers the shape places, and the 5:45 before the day is outside it', () => {
    const p = proposeDay([], MON, RANKED, ctx())!
    const spare = freeIn(p.recommended.pieces, 8 * 60, 22 * 60 + 30)
    expect(p.fit.line).toBe(`fits at your maximums with ${hm(spare)} to spare`)
    expect(spare).toBeLessThan(14 * 60 + 30 - 60) // the meals are counted
  })

  it('an anchor the shape could not place is left out of the figure', () => {
    const hours = { startMin: 5 * 60 + 30, endMin: 22 * 60 }
    const paper = block({
      id: 'paper',
      title: 'Paperwork',
      startMin: 330,
      endMin: 390,
      external: undefined,
    })
    const p = proposeDay([paper], MON, RANKED, ctx({ hours }))!
    expect(at(p.recommended.pieces, 'fitness')).toEqual([])
    const spare = freeIn([paper, ...p.recommended.pieces], hours.startMin, hours.endMin)
    expect(p.fit.line).toBe(`fits at your maximums with ${hm(spare)} to spare`)
  })

  it('an anchor whose time the day holds is said with the holder and the nearest room, as one tap', () => {
    const hours = { startMin: 5 * 60 + 30, endMin: 22 * 60 }
    const paper = block({
      id: 'paper',
      title: 'Paperwork',
      startMin: 330,
      endMin: 390,
      external: undefined,
    })
    const p = proposeDay([paper], MON, RANKED, ctx({ hours }))!
    expect(p.waits).toEqual([
      'fitness needs 1h near 5:45, and Paperwork holds 5:30–6:30; 6:30–7:30 is the nearest room, one tap away',
    ])
    expect(p.rooms!.map((r) => [r.piece.title, r.piece.startMin, r.piece.endMin])).toEqual([
      ['Fitness', 390, 450],
    ])
    expect(p.rooms![0].preview.ghosts.map((g) => [g.kind, g.startMin, g.endMin])).toEqual([
      ['add', 390, 450],
    ])
  })
})

describe('task 100 (4): a calendar event past the work stop is named once', () => {
  it('the Thursday team sync to 17:30 past a 16:45 stop, with what waits for it', () => {
    const gaming = spec('flex', 'gaming', {
      t: 'flex',
      minMin: 45,
      maxMin: 45,
      earliestStartMin: 16 * 60 + 45,
      latestStartMin: 18 * 60,
      skippable: true,
    })
    const stop = said('time-default', 'work stop', 'starts 16:45')
    const p = proposeDay(CALENDAR, THU, [stop, gaming], ctx())!
    const lines = p.recommended.preview.notes.map((n) => n.text)
    expect(lines.filter((t) => /past your 16:45 stop/.test(t))).toEqual([
      'Team sync runs to 17:30, 45 min past your 16:45 stop; gaming starts 17:30 after it',
    ])
    /* a day whose events end by the stop says nothing of it */
    const mon = proposeDay(CALENDAR, MON, [stop, gaming], ctx())!
    expect(mon.recommended.preview.notes.map((n) => n.text).join(' ')).not.toMatch(/stop/)
  })
})

describe("task 100: the reference scenario's fixed anchors on all seven days", () => {
  it("fitness 05:45-06:45 and dinner 18:45 on every day of a plain week with the walk's calendar", () => {
    const prefs = [...FITNESS, FIRST, said('time-default', 'dinner', 'starts 18:45')]
    const week = Array.from({ length: 7 }, (_, d) => {
      const p = proposeDay(CALENDAR, addDaysKey(MON, d), prefs, ctx())!
      return [at(p.recommended.pieces, 'fitness'), at(p.recommended.pieces, 'dinner')]
    })
    expect(week).toEqual(Array.from({ length: 7 }, () => [[[345, 405]], [[1125, 1185]]]))
  })
})

/* Ruling 4386 (manager 4304, reviewer-gate's yellow on 05c69f6): a taught
   time with a length stands on its days only when the owner gave the thing
   weight (a priority, "stays put", or a budget), and on the days that weight
   gives it: a budget's days and count, else Monday to Friday for a work
   thing and every day for a life thing. Each part is pinned on both sides. */
describe("ruling 4386: a standing time needs the owner's weight, on its days", () => {
  const WEEK = [0, 1, 2, 3, 4, 5, 6].map((d) => addDaysKey(MON, d))
  const SAT = addDaysKey(MON, 5)
  const REVIEW = [
    said('time-default', 'team review', 'starts 14:00'),
    said('duration-default', 'team review', '60m'),
    priorityPref('team review', 2, 'my priorities are fitness, team review'),
  ]
  const DENTIST = [
    said('time-default', 'dentist', 'starts 09:00'),
    said('duration-default', 'dentist', '30m'),
  ]
  const piano = (b: Extract<PrefSpec, { t: 'budget' }>) => [
    said('time-default', 'piano', 'starts 18:00'),
    said('duration-default', 'piano', '45m'),
    spec('budget', 'piano', b),
  ]
  /** The week as the owner takes it: each day's recommended shape lands
      before the next day is proposed. The days that hold `title`. */
  function daysWith(prefs: PrefPayload[], title: string): string[] {
    let blocks: Block[] = []
    const out: string[] = []
    for (const day of WEEK) {
      const pr = proposeDay(blocks, day, prefs, ctx())
      const pieces = pr?.recommended.pieces ?? []
      if (at(pieces, title).length) out.push(day)
      blocks = [
        ...blocks,
        ...pieces.map((x, i) =>
          block({
            id: `${day}-${i}`,
            title: x.title,
            tag: x.tag,
            dayKey: day,
            startMin: x.startMin,
            endMin: x.endMin,
            external: undefined,
          })
        ),
      ]
    }
    return out
  }
  const dows = (days: string[]) => days.map((d) => WEEK.indexOf(d))

  it('a ranked team review stands Monday to Friday; Saturday and Sunday stay free of it', () => {
    expect(dows(daysWith(REVIEW, 'team review'))).toEqual([0, 1, 2, 3, 4])
    const mon = proposeDay([], MON, REVIEW, ctx())!
    expect(at(mon.recommended.pieces, 'team review')).toEqual([[14 * 60, 15 * 60]])
    expect(at(proposeDay([], SAT, REVIEW, ctx())?.recommended.pieces ?? [], 'team review')).toEqual(
      []
    )
  })

  it('a thing ranked in the work area is a work thing too, whatever its name', () => {
    const focus = [
      said('time-default', 'deep focus', 'starts 10:00'),
      said('duration-default', 'deep focus', '90m'),
      priorityPref('deep focus', 1, 'deep focus is my top priority', 'work'),
    ]
    expect(dows(daysWith(focus, 'deep focus'))).toEqual([0, 1, 2, 3, 4])
  })

  it('dentist at 9 for 30 min, with no weight, stands on no day and stays a default', () => {
    expect(asPlannerPrefs(DENTIST)[0].spec).toBeUndefined()
    expect(daysWith(DENTIST, 'dentist')).toEqual([])
    expect(fitCheck([], MON, DENTIST, DEFAULT_HOURS, undefined, asPlannerPrefs).parts).toEqual([])
  })

  it('fitness ranked first stands on all seven days, within 15 minutes of 5:45', () => {
    const ranked = [FITNESS[0], FITNESS[1], FIRST]
    expect(dows(daysWith(ranked, 'fitness'))).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(asPlannerPrefs(ranked)[0].spec).toMatchObject({ atMin: 345, toleranceMin: 15 })
    expect(asPlannerPrefs([...ranked, FITNESS[2]])[0].spec).toMatchObject({ toleranceMin: 0 })
  })

  it('a usual time the model remembered stands only once the thing has weight', () => {
    const usual = [
      said('time-default', 'reading', 'starts 21:00'),
      said('duration-default', 'reading', '30m'),
    ]
    expect(daysWith(usual, 'reading')).toEqual([])
    const ranked = [...usual, priorityPref('reading', 3, 'reading matters to me')]
    expect(asPlannerPrefs(ranked)[0].spec).toMatchObject({ atMin: 21 * 60, toleranceMin: 15 })
    expect(daysWith(ranked, 'reading')).toHaveLength(7)
  })

  it('a budget of three sessions a week is three days, not seven', () => {
    const three = piano({ t: 'budget', unit: 'count', target: 3 })
    expect(dows(daysWith(three, 'piano'))).toEqual([0, 1, 2])
  })

  it('a budget that names its days stands on those days', () => {
    const named = piano({ t: 'budget', unit: 'count', target: 3, days: ['tue', 'thu', 'sat'] })
    expect(dows(daysWith(named, 'piano'))).toEqual([1, 3, 5])
  })

  it('a budget in minutes counts minutes: 90 min a week of a 45-minute piece is two days', () => {
    const minutes = piano({ t: 'budget', unit: 'min', target: 90 })
    expect(dows(daysWith(minutes, 'piano'))).toEqual([0, 1])
  })

  it('the fit check counts a standing time on its days only', () => {
    const parts = (day: string) =>
      fitCheck([], day, REVIEW, DEFAULT_HOURS, undefined, asPlannerPrefs).parts.map((x) => x.match)
    expect(parts(MON)).toContain('team review')
    expect(parts(SAT)).not.toContain('team review')
  })

  it('the proposal says why a standing time is held, with the reason that is true', () => {
    const why = (prefs: PrefPayload[], day = MON) => proposeDay([], day, prefs, ctx())!.standing
    expect(why([FITNESS[0], FITNESS[1], FIRST])).toEqual([
      'fitness is in your priorities, so I hold 5:45 for it each day',
    ])
    expect(why(REVIEW)).toEqual([
      'team review is in your priorities, so I hold 14:00 for it on your work days',
    ])
    expect(why(FITNESS)).toEqual(['you said fitness stays put, so I hold 5:45 for it each day'])
    expect(why(piano({ t: 'budget', unit: 'count', target: 3 }))).toEqual([
      'piano has a budget of 3 a week, so I hold 18:00 for it on your work days until the week holds 3',
    ])
    expect(
      why(
        piano({ t: 'budget', unit: 'count', target: 3, days: ['tue', 'thu', 'sat'] }),
        addDaysKey(MON, 1)
      )
    ).toEqual(['piano has a budget for tue, thu and sat, so I hold 18:00 for it on those days'])
    /* a model-written anchor is the owner's rule as written: no reason to give */
    expect(why([ANCHOR, FIRST])).toBeUndefined()
  })

  /* Round 2 of #298, item 10 (the manager's ruling on reviewer-gate's yellow;
     4441 and round-299 R1): one source says whether a thing is work. The
     owner's word first (a rule's own area, such as a priority's tag), else the
     root tag (inferTag): work unless the name is rest, health or private. So
     an unknown name is held on work days, and a life name every day. */
  describe("one source for a work thing: the owner's word, else the root tag", () => {
    const SUN = addDaysKey(MON, 6)
    const staysPut = (name: string, time: string) => [
      said('time-default', name, `starts ${time}`),
      said('duration-default', name, '60m'),
      said('flexibility', name, 'stays where it is'),
    ]
    const standsOnDay = (prefs: PrefPayload[], name: string, dayKey: string) =>
      asPlannerPrefs(prefs, { dayKey, blocks: [] }).some(
        (p) => p.match === name && p.spec?.t === 'anchor'
      )

    it.each([
      ['gaming', 'private'],
      ['games', 'private'],
      ['partner time', 'private'],
      ['personal time', 'private'],
      ['paperwork', 'private'],
      ['housework', 'private'],
      ['chores', 'private'],
      ['fitness', 'health'],
      ['workout', 'health'],
      ['exercise', 'health'],
      ['training', 'health'],
      ['run', 'private'],
      ['dinner', 'private'],
      ['team review', 'work'],
      ['sprint planning', 'work'],
      ['deck prep', 'work'],
      ['roadmap', 'work'],
      ['deep work', 'work'],
    ] as const)('the root tag of "%s" is %s', (name, tag) => {
      expect(inferTag(name)).toBe(tag)
    })

    it.each([
      ['fitness', '06:00', true],
      ['gaming', '21:00', true],
      ['partner time', '20:00', true],
      ['paperwork', '10:00', true],
      ['dinner', '18:45', true],
      ['team review', '14:00', false],
      ['sprint planning', '09:00', false],
      ['deck prep', '15:00', false],
      ['roadmap', '11:00', false],
    ] as const)('"%s" taught at %s and "stays put" stands every day: %s', (name, time, daily) => {
      const prefs = staysPut(name, time)
      expect(standsOnDay(prefs, name, MON)).toBe(true)
      expect(standsOnDay(prefs, name, SAT)).toBe(daily)
      expect(standsOnDay(prefs, name, SUN)).toBe(daily)
    })

    it('the week as taken: sprint planning (stays put) is on Monday to Friday, gaming (stays put) on all seven', () => {
      expect(dows(daysWith(staysPut('sprint planning', '09:00'), 'sprint planning'))).toEqual([
        0, 1, 2, 3, 4,
      ])
      expect(dows(daysWith(staysPut('gaming', '21:00'), 'gaming'))).toEqual([0, 1, 2, 3, 4, 5, 6])
    })

    it('deck prep with a budget of six sessions holds its work days and leaves the weekend', () => {
      const deck = [
        said('time-default', 'deck prep', 'starts 15:00'),
        said('duration-default', 'deck prep', '60m'),
        spec('budget', 'deck prep', { t: 'budget', unit: 'count', target: 6 }),
      ]
      expect(dows(daysWith(deck, 'deck prep'))).toEqual([0, 1, 2, 3, 4])
    })

    it("a ranked thing follows its priority's area over its name", () => {
      expect(
        workThing('gaming', [priorityPref('gaming', 2, 'gaming is work for me', 'work')])
      ).toBe(true)
      expect(
        workThing('team review', [priorityPref('team review', 2, 'team review', 'private')])
      ).toBe(false)
      expect(workThing('gaming')).toBe(false)
      expect(workThing('team review')).toBe(true)
      const ranked = [
        ...staysPut('gaming', '21:00'),
        priorityPref('gaming', 2, 'gaming is work for me', 'work'),
      ]
      expect(standsOnDay(ranked, 'gaming', SAT)).toBe(false)
    })

    it('the receipt names the days it holds', () => {
      const began = (prefs: PrefPayload[]) =>
        standingChange(standingTimes([]), standingTimes(prefs))
      expect(began(staysPut('sprint planning', '09:00'))).toBe(
        ' So I hold 9:00 for sprint planning on your work days.'
      )
      expect(began(staysPut('gaming', '21:00'))).toBe(' So I hold 21:00 for gaming each day.')
    })
  })
})
