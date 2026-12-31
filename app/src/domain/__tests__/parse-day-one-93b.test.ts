/* Task 93, groups 4-7 (the day-one sentences, reviewer's table 1/2, part 2):
   titles and lengths, the day asks, the moves, and the rest, read by the
   keyless grammar into kinds that exist. From NOW, Tuesday, June 9, 9:40:
   tomorrow is 1, monday (next) 6. */

import { describe, expect, it } from 'vitest'
import { RITUAL_ASK } from '../chipEffect'
import { parseCommand } from '../parse'
import { replyPreview } from '../replyPreview'

const NOW = new Date(2026, 5, 9, 9, 40)
const read = (text: string) => parseCommand(text, NOW)

/* written first: lines these reads leave as they were */
describe('task 93 part 2 guards: what the day-one reads leave alone', () => {
  it.each<[string, object]>([
    /* a blocked part of the day is the whole part (parse.test.ts:9-21) */
    [
      'block thursday morning for the deck',
      { kind: 'plan', places: [{ title: 'deck', startMin: 540, durationMin: 180 }] },
    ],
    /* a length on the referent is an edit, never a move */
    ['make it 45', { kind: 'edit', query: '@referent', edit: { durationMin: 45 } }],
    /* the time handle and a relative move read as before */
    ['move the 15:00 to 4pm', { kind: 'move', query: '@at:900', toStartMin: 960 }],
    ['push it back an hour', { kind: 'move', query: '@referent', relStartMin: 60 }],
    /* the readout and the week ritual read as before */
    ['what do I have today?', { kind: 'list', list: { day: 0 } }],
    ['push everything after 3pm back an hour', { kind: 'batch', batch: { op: 'shift' } }],
  ])('"%s" reads as before', (text, want) => {
    expect(read(text)).toMatchObject(want)
  })

  /* the day-one moves need a day or a clock time after them, and "I'll do"
     needs "instead": these read as they did */
  it.each(["I'll do fitness tomorrow", 'I meant the dentist', 'push the deck to the client'])(
    '"%s" is no move',
    (text) => {
      expect(read(text).kind).not.toBe('move')
    }
  )

  it('"plan my week" is still the week ritual', () => {
    expect(RITUAL_ASK.test('plan my week')).toBe(true)
  })
})

describe('task 93 group 4: the title and the length are what was said', () => {
  it.each<[string, object]>([
    ['add paperwork this afternoon', { kind: 'plan', places: [{ title: 'paperwork' }] }],
    [
      'block 30 min for fitness this afternoon',
      { kind: 'plan', places: [{ title: 'fitness', durationMin: 30 }] },
    ],
    [
      'schedule team sync this afternoon at 3',
      { kind: 'plan', places: [{ title: 'team sync', startMin: 900 }] },
    ],
    [
      'add 30 minutes of fitness',
      { kind: 'plan', places: [{ title: 'fitness', durationMin: 30 }] },
    ],
    [
      'add paperwork for an hour',
      { kind: 'plan', places: [{ title: 'paperwork', durationMin: 60 }] },
    ],
    [
      'block half an hour for email',
      { kind: 'plan', places: [{ title: 'email', durationMin: 30 }] },
    ],
  ])('"%s"', (text, want) => {
    expect(read(text)).toMatchObject(want)
  })

  it('"add paperwork this afternoon" is inside the afternoon at its usual length', () => {
    const p = read('add paperwork this afternoon').places![0]
    /* the afternoon is the window it lands in, never a time or a length said */
    expect(p.window).toBe('afternoon')
    expect([p.startMin, p.endMin, p.durationMin]).toEqual([undefined, undefined, undefined])
  })

  it('"schedule the deck tomorrow morning" is the deck inside tomorrow morning', () => {
    const p = read('schedule the deck tomorrow morning').places![0]
    expect([p.title, p.dayOffset, p.window]).toEqual(['deck', 1, 'morning'])
    expect([p.startMin, p.endMin, p.durationMin]).toEqual([undefined, undefined, undefined])
  })

  it('its chip draws the afternoon: a range from 13:00 to 17:00 at its usual length', () => {
    const p = replyPreview([], 'add paperwork tomorrow afternoon', NOW, { lengthOf: () => 45 })
    expect(p.ghosts).toEqual([
      expect.objectContaining({
        kind: 'add',
        dayKey: '2026-06-10',
        range: { earliestStartMin: 13 * 60, latestStartMin: 17 * 60 - 45, minMin: 45, maxMin: 45 },
      }),
    ])
  })

  it('"block 1h for email this afternoon" is titled email', () => {
    expect(read('block 1h for email this afternoon').places![0].title).toBe('email')
  })
})

describe('task 93 group 5: an ask about the day proposes the day', () => {
  it.each<[string, object]>([
    /* a question is offered the day; "help me plan my day" lays it out */
    ['what should I do today?', { kind: 'proposeDay', proposeDay: { dayOffset: 0, apply: false } }],
    ['help me plan my day', { kind: 'proposeDay', proposeDay: { dayOffset: 0, apply: true } }],
  ])('"%s"', (text, want) => {
    expect(read(text)).toMatchObject(want)
  })

  it('"plan this week" is the week ritual', () => {
    expect(RITUAL_ASK.test('plan this week')).toBe(true)
  })
})

describe('task 93 group 6: a move said the day-one way', () => {
  it.each<[string, object]>([
    ['make it 4pm', { kind: 'move', query: '@referent', toStartMin: 960 }],
    ['actually make it 4pm', { kind: 'move', query: '@referent', toStartMin: 960 }],
    ['push paperwork to tomorrow', { kind: 'move', query: 'paperwork', toDayKey: '1' }],
    ['reschedule the dentist to next monday', { kind: 'move', query: 'dentist', toDayKey: '6' }],
    ['change it to 3pm', { kind: 'move', query: '@referent', toStartMin: 900 }],
    ['no, I meant tomorrow', { kind: 'move', query: '@referent', toDayKey: '1' }],
    ["I'll do fitness tomorrow instead", { kind: 'move', query: 'fitness', toDayKey: '1' }],
    ['move my 3pm to 4pm', { kind: 'move', query: '@at:900', toStartMin: 960 }],
  ])('"%s"', (text, want) => {
    expect(read(text)).toMatchObject(want)
  })
})

describe('task 93 group 7: the rest of the first week', () => {
  it.each<[string, object]>([
    ['skip fitness today', { kind: 'remove', query: 'fitness', remove: { dayOffset: 0 } }],
    ['what fits today?', { kind: 'fit', fit: { dayOffset: 0 } }],
    ['how much free time do I have today?', { kind: 'fit', fit: { dayOffset: 0 } }],
    ['do I have time for a 2 hour session today?', { kind: 'fit', fit: { dayOffset: 0 } }],
    /* running late moves what is still to come: the blocks from now (9:40) */
    [
      "I'm running late, push everything by 30 minutes",
      { kind: 'batch', batch: { op: 'shift', deltaMin: 30, afterMin: 9 * 60 + 40 } },
    ],
    ['push all my blocks back 30 min', { kind: 'batch', batch: { op: 'shift', deltaMin: 30 } }],
    [
      'free up tomorrow morning',
      { kind: 'plan', frees: [{ dayKey: '1', startMin: 540, endMin: 720 }] },
    ],
    [
      'fit in a 1h workout today',
      { kind: 'plan', places: [{ title: 'workout', dayOffset: 0, durationMin: 60 }] },
    ],
  ])('"%s"', (text, want) => {
    expect(read(text)).toMatchObject(want)
  })
})

/* review round 1 (M1): "free up" takes a part of the day; anything else reads
   as before */
describe('task 93 part 2 round 1: "free up" names a part of the day', () => {
  it.each(['free up 2 hours tomorrow', 'free up some time tomorrow', 'free up tomorrow'])(
    '"%s" stays a capture',
    (text) => {
      expect(read(text).kind).toBe('capture')
    }
  )
  it('"free up tomorrow morning" keeps the morning free, and names it', () => {
    expect(read('free up tomorrow morning')).toMatchObject({
      kind: 'plan',
      frees: [{ dayKey: '1', startMin: 540, endMin: 720, part: 'morning' }],
    })
  })
  it('"keep friday free" keeps the afternoon free, and names it', () => {
    expect(read('keep friday free')).toMatchObject({
      kind: 'plan',
      frees: [{ dayKey: '3', startMin: 780, endMin: 1020, part: 'afternoon' }],
    })
  })
})

/* review round 1 (m1): an evening said with a day is the evening window at
   the usual length, as a morning or an afternoon is */
describe('task 93 part 2 round 1: "add reading tomorrow evening"', () => {
  it('is reading in tomorrow evening, with no start or length said', () => {
    const intent = read('add reading tomorrow evening')
    expect(intent).toMatchObject({
      kind: 'plan',
      places: [{ title: 'reading', dayOffset: 1, window: 'evening' }],
    })
    expect([intent.places![0].startMin, intent.places![0].durationMin]).toEqual([
      undefined,
      undefined,
    ])
  })
})

/* review round 1 (m2): a shift with nothing named moves what is still to
   come today, whatever leads it (the task's check) */
describe('task 93 part 2 round 1: an empty selector shifts today from now on', () => {
  it.each([
    'push everything back 30 min',
    'push everything by 30 minutes',
    'push all my blocks back 30 min',
  ])('"%s" moves the blocks from 9:40', (text) => {
    expect(read(text)).toMatchObject({
      kind: 'batch',
      batch: { op: 'shift', deltaMin: 30, afterMin: 9 * 60 + 40 },
    })
  })
  it.each<[string, number | undefined]>([
    ['push everything back 30 min tomorrow', undefined],
    ['push all work back 30 min', undefined],
    ['push everything after 3pm back 30 min', 15 * 60],
  ])('"%s" reads as before', (text, afterMin) => {
    const intent = read(text)
    expect(intent.kind).toBe('batch')
    expect(intent.batch!.afterMin).toBe(afterMin)
  })
})

/* #426's round 1 on this stack: "next <weekday>" is a day here, so its chat
   row holds with it */
describe('task 93 part 2 round 1: talk with "next friday" is no block', () => {
  it('"see you next friday at 5" stays a capture', () => {
    expect(read('see you next friday at 5').kind).toBe('capture')
  })
})
