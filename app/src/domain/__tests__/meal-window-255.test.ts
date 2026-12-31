/* Task 255: one reader gives a meal's taught window from each stored shape,
   and every meal placer reads it. The three shapes, newest first as the
   rulebook comes:
   - a time ("lunch is always at 11:00", a time-default): today's window,
     recentred on that time;
   - a window ("lunch between 11:00 and 11:45 for 45 min", a flex rule): its
     starts, from the first to the last, with the meal at its shortest after
     the last, so no length it takes starts past it;
   - an anchor with a length (the model writes one, and Settings' meal row
     writes it again): its time with its room either side, and its length.
   The placers: the scorer's meal seam (the typed ask, scenarios, the
   morning pass), the morning pass's own said time, drift's own starts, and
   the move's window note. A meal no rule names keeps today's window. The
   real store's rows are in state/__tests__/meal-window-255.test.ts. Neutral
   fixtures: lunch and dinner, an empty Tuesday. */

import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PLANNABLE_HOURS,
  DEFAULT_SUSTENANCE_MEALS,
  type Block,
  type PrefPayload,
  type PrefSpec,
} from '../types'
import { isReal } from '../askOrder'
import { fitCheck } from '../fit'
import { ruleMisfits } from '../ruleFit'
import { mealRoomNotes, type MealSizes } from '../mealRoom'
import { taughtMeal, taughtMealNext, taughtMealText } from '../mealRule'
import { ownStarts } from '../mover'
import { parseFlex, specValueText } from '../planPrefs'
import { scoreSlots } from '../scheduler'
import { MEAL_WINDOWS, mealWindowFor, mealWindowNote, scaffoldDay } from '../sustenance'

const TODAY = '2026-06-09' // a Tuesday
const h = (hh: number, mm = 0) => hh * 60 + mm

/* a time, as the keyless floor writes "lunch is always at 11am" */
const TIME: PrefPayload = {
  kind: 'time-default',
  match: 'lunch',
  value: 'starts 11:00',
  stated: 'lunch is always at 11am',
}
/* a window, as the keyless floor writes it (the board's row) */
const WINDOW = parseFlex('lunch between 11:00 and 11:45 for 45 min')!
/* a window with a length range: 45 to 60 minutes, starting 11:00 to 13:30 */
const RANGE = parseFlex('lunch between 11:00 and 13:30 for 45-60 min')!
const anchor = (atMin: number, toleranceMin: number): PrefPayload => {
  const spec: PrefSpec = { t: 'anchor', atMin, durationMin: 45, toleranceMin }
  return { kind: 'anchor', match: 'lunch', value: specValueText(spec), stated: 'lunch', spec }
}
/* an anchor with a length, as the model writes one: 11:00, 15 minutes either side */
const ANCHOR = anchor(h(11), 15)

const block = (title: string, startMin: number, endMin: number): Block => ({
  id: title,
  title,
  tag: 'private',
  dayKey: TODAY,
  startMin,
  endMin,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})

const lunchOf = (prefs: PrefPayload[], blocks: Block[] = []) =>
  scaffoldDay(blocks, TODAY, {
    prefs,
    meals: DEFAULT_SUSTENANCE_MEALS,
    nowMin: h(8),
  }).find((p) => p.title === 'Lunch')

describe('task 255: the board’s two rows', () => {
  it('a typed lunch reads a taught window: "lunch between 11:00 and 11:45 for 45 min" starts by 11:45', () => {
    const [best] = scoreSlots([], { title: 'lunch', tag: 'private', durationMin: 45 }, TODAY, 480, [
      WINDOW,
    ])
    expect(best.startMin).toBeLessThanOrEqual(h(11, 45))
    expect(best.startMin).toBeGreaterThanOrEqual(h(11))
  })

  it('the Settings meal row’s reader reads a taught time: "lunch is always at 11am" is lunch’s rule', () => {
    expect(taughtMeal([TIME], 'lunch')).toEqual(TIME)
  })
})

describe('task 255: the one reader, each shape', () => {
  it('(premise) the fixtures are the shapes the floor and the model write', () => {
    expect(WINDOW.spec).toEqual({
      t: 'flex',
      minMin: 45,
      maxMin: 45,
      earliestStartMin: h(11),
      latestStartMin: h(11, 45),
    })
    expect(RANGE.spec).toMatchObject({ minMin: 45, maxMin: 60, latestStartMin: h(13, 30) })
  })

  it('a window: its starts, with the meal at its shortest after the last', () => {
    expect(mealWindowFor('lunch', [WINDOW])).toEqual([{ startMin: h(11), endMin: h(12, 30) }])
    /* 45 to 60 minutes: a 45-minute lunch still starts by 13:30, a longer one earlier */
    expect(mealWindowFor('lunch', [RANGE])).toEqual([{ startMin: h(11), endMin: h(14, 15) }])
  })

  it('an anchor with a length: its room either side, and its length', () => {
    expect(mealWindowFor('lunch', [ANCHOR])).toEqual([{ startMin: h(10, 45), endMin: h(12) }])
    /* one that stays put: its time, and its length */
    expect(mealWindowFor('lunch', [anchor(h(11), 0)])).toEqual([
      { startMin: h(11), endMin: h(11, 45) },
    ])
  })

  it('the newest rule holds, whichever its shape', () => {
    expect(mealWindowFor('lunch', [WINDOW, TIME])).toEqual([{ startMin: h(11), endMin: h(12, 30) }])
    expect(mealWindowFor('lunch', [ANCHOR, TIME])).toEqual([{ startMin: h(10, 45), endMin: h(12) }])
  })

  it('a taught window outranks the Settings window it is handed (the morning pass)', () => {
    const settings = [{ startMin: h(12), endMin: h(14) }]
    expect(mealWindowFor('lunch', [WINDOW], settings)).toEqual([
      { startMin: h(11), endMin: h(12, 30) },
    ])
  })

  it('(guard) a time: today’s window, recentred on it', () => {
    expect(mealWindowFor('lunch', [TIME])).toEqual([{ startMin: h(10), endMin: h(12) }])
  })

  it('(guard) a meal no rule names keeps today’s window, the default or the one handed in', () => {
    expect(mealWindowFor('lunch', [])).toEqual(MEAL_WINDOWS.lunch)
    expect(mealWindowFor('dinner', [WINDOW, ANCHOR, TIME])).toEqual(MEAL_WINDOWS.dinner)
    const settings = [{ startMin: h(12, 30), endMin: h(14, 30) }]
    expect(mealWindowFor('lunch', [], settings)).toEqual(settings)
    /* a rule on another title that starts with no meal word */
    expect(mealWindowFor('lunch', [{ ...WINDOW, match: 'order lunch' }])).toEqual(
      MEAL_WINDOWS.lunch
    )
  })
})

describe('task 255: the morning pass places lunch by the taught rule', () => {
  it('a window: lunch starts in it', () => {
    const lunch = lunchOf([WINDOW])
    expect(lunch?.startMin).toBeGreaterThanOrEqual(h(11))
    expect(lunch?.startMin).toBeLessThanOrEqual(h(11, 45))
  })

  it('an anchor with a length: lunch at its time', () => {
    expect(lunchOf([ANCHOR])?.startMin).toBe(h(11))
  })

  it('(guard) a time: lunch at it', () => {
    expect(lunchOf([TIME])?.startMin).toBe(h(11))
  })

  it('(guard) no rule: lunch in the Settings window', () => {
    const lunch = lunchOf([])
    expect(lunch?.startMin).toBeGreaterThanOrEqual(h(12))
    expect(lunch!.startMin + lunch!.durationMin).toBeLessThanOrEqual(h(14))
  })
})

describe('task 255: drift moves a lunch inside its taught window', () => {
  const lunch = block('Lunch', h(11), h(11, 45))

  it('a window: its own starts are the window’s starts', () => {
    expect(ownStarts(lunch, [WINDOW])).toEqual([{ from: h(11), to: h(11, 45) }])
  })

  it('(guard) a time: today’s recentred window', () => {
    expect(ownStarts(lunch, [TIME])).toEqual([{ from: h(10), to: h(11, 15) }])
  })

  it('(guard) an anchor holds it where it sits', () => {
    expect(ownStarts(lunch, [ANCHOR])).toBe('held')
  })

  it('(guard) no rule: today’s window', () => {
    expect(ownStarts(lunch, [])).toEqual([{ from: h(12), to: h(13, 15) }])
  })
})

describe('task 255: a moved lunch’s window note reads the taught rule', () => {
  it('a lunch moved inside its taught window gets no note', () => {
    expect(mealWindowNote('Lunch', h(11), h(11, 45), [WINDOW])).toBeNull()
    expect(mealWindowNote('Lunch', h(11), h(11, 45), [ANCHOR])).toBeNull()
  })

  it('a lunch moved outside it names the taught window', () => {
    expect(mealWindowNote('Lunch', h(13), h(13, 45), [WINDOW])).toEqual({
      kind: 'window',
      text: "sits outside lunch's usual window, 11:00–12:30",
    })
  })

  it('(guard) no rule: today’s window and note', () => {
    expect(mealWindowNote('Lunch', h(12), h(12, 45), [])).toBeNull()
    expect(mealWindowNote('Lunch', h(11), h(11, 45), [])).toEqual({
      kind: 'window',
      text: "sits outside lunch's usual window, 12:00–14:00",
    })
  })
})

describe('task 255: Settings’ meal row reads a taught time', () => {
  /* a time holds no length: the row's own length knob stays, and a tap on
     the time writes the same kind and name, in the keyless floor's words */
  it('the row says the time, and keeps its own length', () => {
    expect(taughtMealText(taughtMeal([TIME], 'lunch')!)).toEqual({
      starts: 'at 11:00',
      length: null,
    })
  })

  it('a tap on the time writes the next time, its kind and name kept', () => {
    expect(taughtMealNext(taughtMeal([TIME], 'lunch')!, 'lunch', 'starts')).toEqual({
      kind: 'time-default',
      match: 'lunch',
      value: 'starts 11:30',
      stated: 'lunch starts 11:30',
      source: 'stated',
    })
  })
})

describe('task 255: the meal-room note names a taught time', () => {
  const room = (prefs: PrefPayload[], startMin: number, endMin: number) => {
    const placed = block('report', startMin, endMin)
    return mealRoomNotes(placed, [placed], prefs, h(8)).map((n) => n.text)
  }

  it('an anchor with a length: a block near its time says so, and where lunch still fits', () => {
    expect(room([ANCHOR], h(10, 45), h(11, 15))).toEqual([
      'it sits near your usual 11:00 for lunch, and lunch still fits at 11:15–12:00',
    ])
  })

  it('a time: the same, lunch at the length the morning pass gives it', () => {
    expect(room([TIME], h(10, 45), h(11, 15))).toEqual([
      'it sits near your usual 11:00 for lunch, and lunch still fits at 11:15–12:00',
    ])
  })

  it('no room near the time: the note says so', () => {
    expect(room([ANCHOR], h(10, 30), h(12))).toEqual([
      'it sits near your usual 11:00 for lunch, and there is no room near it that day',
    ])
  })

  it('(guard) a window: today’s words', () => {
    expect(room([WINDOW], h(11), h(11, 30))).toEqual([
      'it sits in your 11:00–11:45 window for lunch, and lunch still fits there at 11:30–12:15',
    ])
  })

  it('(guard) no rule, a block away from the time, or a day that holds lunch: no note', () => {
    expect(room([], h(10, 45), h(11, 15))).toEqual([])
    expect(room([ANCHOR], h(14), h(15))).toEqual([])
    const placed = block('report', h(10, 45), h(11, 15))
    const lunch = block('Lunch', h(12), h(12, 45))
    expect(mealRoomNotes(placed, [placed, lunch], [TIME], h(8))).toEqual([])
  })
})

describe('task 255 (review F1): a meal’s older rule steers nothing once a newer one is taught', () => {
  /* the window, then later a time: rules are kept per kind and name, so both
     stay in the rulebook, the time first (newest) */
  const LATE: PrefPayload = {
    kind: 'time-default',
    match: 'lunch',
    value: 'starts 13:30',
    stated: 'lunch is always at 1:30pm',
  }
  const lunch = block('Lunch', h(13, 30), h(14, 15))

  it('drift: a lunch’s own starts are the newer time’s, not cut by the older window', () => {
    expect(ownStarts(lunch, [LATE, WINDOW])).toEqual([{ from: h(12, 30), to: h(13, 45) }])
  })

  it('drift: an older anchor no longer holds the lunch where it sits', () => {
    expect(ownStarts(lunch, [LATE, ANCHOR])).toEqual([{ from: h(12, 30), to: h(13, 45) }])
  })

  /* the day proposal's pieces are picked from the fit check's parts */
  it('the fit check counts lunch once, by its taught rule: an anchor over an older window', () => {
    const parts = fitCheck([], TODAY, [ANCHOR, WINDOW], DEFAULT_PLANNABLE_HOURS).parts
    expect(parts.map((x) => [x.kind, x.match, x.minMin, x.startMin])).toEqual([
      ['anchor', 'lunch', 45, h(11)],
    ])
  })

  it('an ask keeps clear of lunch’s taught time, not of an older anchor', () => {
    const ctx = (prefs: PrefPayload[]) => ({
      todayKey: TODAY,
      nowMin: h(8),
      hours: DEFAULT_PLANNABLE_HOURS,
      prefs,
    })
    const report = { dayKey: TODAY, startMin: h(11), endMin: h(11, 30) }
    expect(isReal(report, { title: 'report' }, ctx([LATE, ANCHOR]))).toBe(true)
    /* (guard) the anchor alone is lunch's rule, and holds its time */
    expect(isReal(report, { title: 'report' }, ctx([ANCHOR]))).toBe(false)
  })

  /* "plan thursday" and Settings' meal row offer to fit the blocks outside
     a rule ("fit it to the rule"): the tap moves them */
  it('an offer to fit lunch reads its taught time, not an older window', () => {
    const at = { todayKey: TODAY, nowMin: h(8) }
    expect(ruleMisfits([lunch], [LATE, WINDOW], at)).toEqual([])
    /* (guard) the window alone is lunch's rule, and the lunch sits outside it */
    expect(ruleMisfits([lunch], [WINDOW], at).map((m) => m.match)).toEqual(['lunch'])
  })
})

describe('task 255 (review M1, M2): a said time’s room is the morning pass’s, nearest it', () => {
  const room = (
    prefs: PrefPayload[],
    blocks: Block[],
    placed: Block,
    fromMin = h(8),
    sizes: MealSizes = {}
  ) => mealRoomNotes(placed, blocks, prefs, fromMin, sizes).map((n) => n.text)

  it('M1: lunch at the owner’s Settings length, 60 minutes: no room near 11:00 around a report at 10:45', () => {
    const report = block('report', h(10, 45), h(11, 15))
    const meals = {
      ...DEFAULT_SUSTENANCE_MEALS,
      lunch: { ...DEFAULT_SUSTENANCE_MEALS.lunch, durationMin: 60 },
    }
    expect(room([TIME], [report], report, h(8), { meals })).toEqual([
      'it sits near your usual 11:00 for lunch, and there is no room near it that day',
    ])
  })

  it('M2: the room nearest the time may end as a block begins', () => {
    const call = block('call', h(9, 30), h(10, 20))
    const report = block('report', h(11, 30), h(12))
    expect(room([TIME], [report, call], report)).toEqual([
      'it sits near your usual 11:00 for lunch, and lunch still fits at 10:45–11:30',
    ])
  })

  it('(guard) the time has passed for today', () => {
    const report = block('report', h(11, 30), h(12))
    expect(room([TIME], [report], report, h(11, 30))).toEqual([
      'it sits near your usual 11:00 for lunch, and that time has passed for today',
    ])
  })

  it('(guard) the room near it is taken for the rest of today', () => {
    const report = block('report', h(11), h(11, 30))
    expect(room([TIME], [report], report, h(11))).toEqual([
      'it sits near your usual 11:00 for lunch, and the room near it is taken for the rest of today',
    ])
  })
})
