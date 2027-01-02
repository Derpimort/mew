/* Task 101: the order of choices for an over-full day's ask, pure (askOrder):
   an offered slot is real — still ahead, clear of the owner's anchors, and
   clear of what the same reply placed or offered. */

import { describe, expect, it } from 'vitest'
import * as askOrder from '../askOrder'
import { bendNotes, foldGiven, isReal, orderAsk, yieldBackOffer, type Trim } from '../askOrder'
import type { PlanCtx } from '../placement'
import { previewOf, type GhostBlock } from '../preview'
import type { Block, ChatChoice, ChatMessage, PrefPayload } from '../types'
import { at, block, HOURS, rule } from './referenceDay'

const TUE = '2026-06-09'
const WED = '2026-06-10'
const THU = '2026-06-11'
const said = (kind: PrefPayload['kind'], match: string, value: string): PrefPayload => ({
  kind,
  match,
  value,
  stated: `${match} ${value}`,
})
/* fitness at 5:45 for an hour, taught the keyless way: an anchor to the planner */
const PREFS: PrefPayload[] = [
  rule('priority', 'fitness', { t: 'priority', rank: 1 }),
  said('time-default', 'fitness', 'starts 05:45'),
  said('duration-default', 'fitness', '60m'),
]
const ctx = (nowMin = at(9)): PlanCtx => ({ todayKey: TUE, nowMin, hours: HOURS, prefs: PREFS })
/* today held to the end of the hours; tomorrow free only before 8:30 */
const WEEK = [
  block('Workshop', at(9), at(22), { dayKey: TUE }),
  block('Workshop', at(8, 30), at(22), { dayKey: WED }),
]
const ask = { title: 'partner time', tag: 'private' as const, durationMin: 180 }
const overFitness = (p: { dayKey: string; startMin: number; endMin: number } | null) =>
  !!p && p.startMin < at(6, 45) && p.endMin > at(5, 45)

describe('task 101 — an offered slot is real', () => {
  it("tomorrow's only free 3 h sits on fitness's anchor: neither the act nor the offer takes it", () => {
    const o = orderAsk(WEEK, ask, { dayKey: TUE }, ctx())
    expect(o.best).toMatchObject({ dayKey: THU, tier: 'other-day' })
    expect(overFitness(o.best)).toBe(false)
    expect(o.alternative).not.toBeNull()
    expect(o.alternative!.dayKey === WED && overFitness(o.alternative)).toBe(false)
  })

  it('an offer the same reply already made is never offered twice', () => {
    const first = orderAsk(WEEK, ask, { dayKey: TUE }, ctx())
    const next = orderAsk(WEEK, ask, { dayKey: TUE }, ctx(), [first.alternative!])
    expect(next.alternative).not.toMatchObject({
      dayKey: first.alternative!.dayKey,
      startMin: first.alternative!.startMin,
    })
  })

  it('a slot already gone, over an anchor, or over what the reply took is not real', () => {
    /* today before the clock (9:00) has gone by */
    expect(isReal({ dayKey: TUE, startMin: at(7), endMin: at(8, 30) }, ask, ctx())).toBe(false)
    expect(isReal({ dayKey: TUE, startMin: at(7), endMin: at(8, 30) }, ask, ctx(at(6)))).toBe(true)
    expect(isReal({ dayKey: WED, startMin: at(5, 30), endMin: at(8, 30) }, ask, ctx())).toBe(false)
    expect(isReal({ dayKey: WED, startMin: at(6, 45), endMin: at(8, 30) }, ask, ctx())).toBe(true)
    expect(
      isReal({ dayKey: WED, startMin: at(6, 45), endMin: at(8, 30) }, ask, ctx(), [
        { dayKey: WED, startMin: at(8), endMin: at(9) },
      ])
    ).toBe(false)
    /* fitness itself may sit on its own anchor */
    expect(
      isReal({ dayKey: WED, startMin: at(5, 45), endMin: at(6, 45) }, { title: 'fitness' }, ctx())
    ).toBe(true)
  })
})

describe('task 101 — work keeps to the stop at each step', () => {
  /* the owner's hours run to 22:00 and work stops at 16:45 */
  const STOP = [rule('anchor', 'work stop', { t: 'anchor', atMin: at(16, 45), toleranceMin: 0 })]
  const workCtx = (): PlanCtx => ({ todayKey: TUE, nowMin: at(9), hours: HOURS, prefs: STOP })
  const report = { title: 'Report draft', tag: 'work' as const, durationMin: 60 }
  const today = block('Workshop', at(9), at(16, 45), { dayKey: TUE })

  it('today free only past the stop: the act is the nearest day, before its stop', () => {
    const o = orderAsk([today], report, { dayKey: TUE }, workCtx())
    expect(o.best).toMatchObject({ dayKey: WED, tier: 'other-day' })
    expect(o.best!.endMin).toBeLessThanOrEqual(at(16, 45))
  })

  it('the nearest other day free only past the stop is passed over for one with room before it', () => {
    const wed = block('Workshop', at(5, 30), at(16, 45), { dayKey: WED })
    const o = orderAsk([today, wed], report, { dayKey: TUE }, workCtx())
    expect(o.best).toMatchObject({ dayKey: THU, tier: 'other-day' })
    expect(o.best!.endMin).toBeLessThanOrEqual(at(16, 45))
  })
})

describe('task 101 — each bend is said once', () => {
  it('a landing before the day starts says so, and a landing that says it already is not told again', () => {
    const early = { startMin: at(5), endMin: at(6) }
    const notes = bendNotes(early, HOURS, null, [])
    expect(notes).toEqual([
      { kind: 'past-hours', text: 'starts 30 min before your usual 5:30', minutes: 30 },
    ])
    expect(bendNotes(early, HOURS, null, notes)).toEqual([])
  })
})

/* round 2, B1: the store deletes a rested piece, so a piece already under way
   never rests whole; its lived part stays the owner's */
describe('task 101 — a piece already under way keeps what was lived', () => {
  const gaming = rule('flex', 'gaming', {
    t: 'flex',
    minMin: 60,
    maxMin: 120,
    earliestStartMin: at(19),
    latestStartMin: at(21),
    skippable: true,
  })
  /* today at 20:30: the day full to 20:00, then Gaming 20:00–22:00 */
  const day = [
    block('Workshop', at(5, 30), at(20), { dayKey: TUE }),
    block('Gaming', at(20), at(22), { dayKey: TUE, tag: 'private' }),
  ]
  const reading = { title: 'reading', tag: 'private' as const, durationMin: 60 }

  it('"reading 1h today" at 20:30 rests no started piece, and lands clear of it', () => {
    const o = orderAsk(
      day,
      reading,
      { dayKey: TUE },
      { ...ctx(at(20, 30)), prefs: [...PREFS, gaming] }
    )
    expect(o.yields.map((b) => b.title)).toEqual([])
    for (const p of [o.best, o.alternative])
      expect(!!p && p.dayKey === TUE && p.startMin < at(22) && p.endMin > at(20)).toBe(false)
  })

  /* task 173: it gives the ask an hour and keeps the other, its minimum
     (before, it rested whole) */
  it('the same piece not yet started still yields: an hour of it, and it keeps 21:00–22:00', () => {
    const o = orderAsk(
      day,
      reading,
      { dayKey: TUE },
      { ...ctx(at(19, 30)), prefs: [...PREFS, gaming] }
    )
    expect(o.best && [o.best.startMin, o.best.endMin]).toEqual([at(20), at(21)])
    const trims = (o as unknown as { trims?: { block: Block; keep: { startMin: number } }[] }).trims
    expect(trims?.map((t) => [t.block.title, t.keep.startMin])).toEqual([['Gaming', at(21)]])
    expect(o.yields.map((b) => b.title)).toEqual([])
  })
})

/* round 2, yellow: an offer reads the standing times that stand on its day */
describe('task 101 — an offer reads the standing times of its own day', () => {
  const STANDUP: PrefPayload[] = [
    rule('priority', 'standup', { t: 'priority', rank: 2, tag: 'work' }),
    said('time-default', 'standup', 'starts 09:30'),
    said('duration-default', 'standup', '30m'),
  ]
  const sat = { dayKey: '2026-06-13', startMin: at(9), endMin: at(10) }

  it('a work standing time holds its slot on a weekday, and leaves Saturday free', () => {
    const c = { ...ctx(), prefs: STANDUP }
    expect(isReal({ ...sat, dayKey: THU }, { title: 'reading' }, c)).toBe(false)
    expect(isReal(sat, { title: 'reading' }, c)).toBe(true)
  })
})

/* Task 173: a flexible piece that yields gives only the time the ask needs and
   keeps the rest where it is, when what it keeps is at least its least length
   (its flex rule's minimum, or half an hour with no rule); otherwise it rests
   whole as #337 rules. The rows read `trims` loosely, so they run on the code
   before it too and fail there at their claims. */
describe('task 173 — a flexible piece that yields keeps what is left of it', () => {
  type TrimRead = {
    block: { id: string; title: string }
    keep: { startMin: number; endMin: number }
  }
  const trimsOf = (o: ReturnType<typeof orderAsk>) =>
    ((o as unknown as { trims?: TrimRead[] }).trims ?? []).map((t) => [
      t.block.title,
      t.keep.startMin,
      t.keep.endMin,
    ])
  const skippable = (minMin: number) =>
    rule('flex', 'reading', {
      t: 'flex',
      minMin,
      maxMin: 120,
      earliestStartMin: at(13),
      latestStartMin: at(16),
      skippable: true,
    })
  /* tomorrow held all day but for the piece: nothing there is free */
  const around = (title: string, s: number, e: number, over: Partial<Block> = {}) => [
    block('Workshop', HOURS.startMin, s, { dayKey: WED }),
    block(title, s, e, { dayKey: WED, tag: 'private', ...over }),
    block('Workshop', e, HOURS.endMin, { dayKey: WED }),
  ]
  const review = { title: 'budget review', tag: 'work' as const, durationMin: 60 }
  const order = (
    blocks: Block[],
    prefs: PrefPayload[],
    scope: { fromMin?: number; untilMin?: number } = {}
  ) =>
    orderAsk(
      blocks,
      review,
      { dayKey: WED, ...scope },
      { ...ctx(at(8)), prefs: [...PREFS, ...prefs] }
    )
  const spanOf = (p: { dayKey: string; startMin: number; endMin: number } | null) =>
    p && [p.dayKey, p.startMin, p.endMin]
  const yieldLine = (o: ReturnType<typeof orderAsk>) =>
    o.best?.notes.find((n) => n.kind === 'yields')?.text

  it('at its start: a 2h piece gives the 1h ask its first hour and keeps 15:00–16:00', () => {
    const o = order(around('reading', at(14), at(16)), [skippable(60)])
    expect(spanOf(o.best), '(premise) the ask lands over the piece').toEqual([WED, at(14), at(15)])
    expect(trimsOf(o), 'CLAIM: it keeps its second hour').toEqual([['reading', at(15), at(16)]])
    expect(
      o.yields.map((b) => b.title),
      'CLAIM: it does not rest'
    ).toEqual([])
    expect(yieldLine(o), 'CLAIM: the line says what it gave and what it keeps').toBe(
      'reading gives 1h (14:00–15:00) and keeps 1h at 15:00–16:00, as a skippable piece'
    )
  })

  it('at its end: an ask after 14:30 takes its last hour, and it keeps 14:00–15:00', () => {
    const o = order(around('reading', at(14), at(16)), [skippable(60)], { fromMin: at(14, 30) })
    /* 14:30 would leave half an hour on each side, under its hour, so it
       would give all two; 15:00 takes only one */
    expect(spanOf(o.best), 'CLAIM: the ask takes its end').toEqual([WED, at(15), at(16)])
    expect(trimsOf(o), 'CLAIM: it keeps its first hour').toEqual([['reading', at(14), at(15)]])
    expect(yieldLine(o)).toBe(
      'reading gives 1h (15:00–16:00) and keeps 1h at 14:00–15:00, as a skippable piece'
    )
  })

  it('in its middle, the longer part stays: 14:15–15:15 leaves 15 min before and 45 after, so it keeps 15:15–16:00', () => {
    const o = order(around('reading', at(14), at(16)), [skippable(30)], {
      fromMin: at(14, 15),
      untilMin: at(15, 15),
    })
    expect(spanOf(o.best), '(premise) the ask sits inside the piece').toEqual([
      WED,
      at(14, 15),
      at(15, 15),
    ])
    expect(trimsOf(o), 'CLAIM: the 45 min after stays').toEqual([['reading', at(15, 15), at(16)]])
    expect(yieldLine(o)).toBe(
      'reading gives 1h 15m (14:00–15:15) and keeps 45 min at 15:15–16:00, as a skippable piece'
    )
  })

  it('in its middle on a tie, the earlier part stays (the start the owner gave it): 14:30–15:30 keeps 14:00–14:30', () => {
    const o = order(around('reading', at(14), at(16)), [skippable(30)], {
      fromMin: at(14, 30),
      untilMin: at(15, 30),
    })
    expect(spanOf(o.best), '(premise) the ask sits in the middle').toEqual([
      WED,
      at(14, 30),
      at(15, 30),
    ])
    expect(trimsOf(o), 'CLAIM: the earlier half hour stays').toEqual([
      ['reading', at(14), at(14, 30)],
    ])
    expect(yieldLine(o)).toBe(
      'reading gives 1h 30m (14:30–16:00) and keeps 30 min at 14:00–14:30, as a skippable piece'
    )
  })

  it('a piece whose remainder would fall under its minimum rests whole, as #337 rules', () => {
    const o = order(around('reading', at(14), at(16)), [skippable(90)])
    expect(trimsOf(o)).toEqual([])
    expect(o.yields.map((b) => b.title)).toEqual(['reading'])
    expect(yieldLine(o)).toBe(
      'reading gives it 14:00–16:00 and waits in your inbox, as a skippable piece'
    )
  })

  it('with no flex rule, the least it keeps is half an hour: 90 min keeps 30, 75 min rests whole', () => {
    const ranks = [
      rule('priority', 'work', { t: 'priority', rank: 1 }),
      rule('priority', 'journaling', { t: 'priority', rank: 5 }),
    ]
    const long = order(around('journaling', at(14), at(15, 30)), ranks)
    expect(trimsOf(long), 'CLAIM: 30 min is enough to keep').toEqual([
      ['journaling', at(15), at(15, 30)],
    ])
    expect(yieldLine(long)).toBe(
      'journaling gives 1h (14:00–15:00) and keeps 30 min at 15:00–15:30, as lower in your priorities'
    )
    const short = order(around('journaling', at(14), at(15, 15)), ranks)
    expect(trimsOf(short), '15 min is not').toEqual([])
    expect(short.yields.map((b) => b.title)).toEqual(['journaling'])
  })

  it('the ask may start at the piece’s own start off the quarter hour, so it gives only the hour', () => {
    const o = order(around('reading', at(14, 5), at(16, 5)), [skippable(60)])
    expect(spanOf(o.best), 'CLAIM: the ask starts where the piece does').toEqual([
      WED,
      at(14, 5),
      at(15, 5),
    ])
    expect(trimsOf(o)).toEqual([['reading', at(15, 5), at(16, 5)]])
  })

  it('CONTROL: a protected piece and an unprotected one give and keep the same', () => {
    const read = (prot: boolean) => {
      const o = order(around('reading', at(14), at(16), { protected: prot }), [skippable(60)])
      return { best: spanOf(o.best), trims: trimsOf(o), line: yieldLine(o) }
    }
    expect(read(true), 'CLAIM: a protected piece trims').toEqual({
      best: [WED, at(14), at(15)],
      trims: [['reading', at(15), at(16)]],
      line: 'reading gives 1h (14:00–15:00) and keeps 1h at 15:00–16:00, as a skippable piece',
    })
    expect(read(false), 'CONTROL: an unprotected piece reads the same').toEqual(read(true))
  })

  it('a fixed-time piece and a protected rest never trim: they never yield', () => {
    const cal = { external: { calId: 'c', eventId: 'e' } }
    for (const [title, over] of [
      ['reading', cal],
      ['Breather', { tag: 'rest' as const, protected: true }],
    ] as const) {
      const o = order(around(title, at(14), at(16), over), [
        skippable(60),
        rule('flex', 'breather', {
          t: 'flex',
          minMin: 15,
          maxMin: 120,
          earliestStartMin: at(13),
          latestStartMin: at(16),
          skippable: true,
        }),
      ])
      expect(trimsOf(o), title).toEqual([])
      expect(o.yields, title).toEqual([])
      expect(
        !!o.best && o.best.dayKey === WED && o.best.startMin < at(16) && o.best.endMin > at(14),
        title
      ).toBe(false)
    }
  })
})

describe('task 173 (round 3) — a reply’s takings fold per piece (foldGiven)', () => {
  const R = block('reading', at(14), at(16), { dayKey: WED, tag: 'private' })
  const W = block('walk', at(9), at(10), { dayKey: WED, tag: 'private' })
  const as = (b: Block, s: number, e: number): Block => ({ ...b, startMin: s, endMin: e })
  const keep = (s: number, e: number) => ({ startMin: s, endMin: e })
  const trim = (b: Block, s: number, e: number): Trim => ({ block: b, keep: keep(s, e) })
  /* each piece: its title, the span it stood at, then what it keeps or "rests" */
  const read = (f: { rested: Block[]; trims: Trim[] }) => [
    ...f.rested.map((b) => [b.title, b.startMin, b.endMin, 'rests']),
    ...f.trims.map((t) => [
      t.block.title,
      t.block.startMin,
      t.block.endMin,
      t.keep.startMin,
      t.keep.endMin,
    ]),
  ]
  const fold = (gave: { rested: Block[]; trims: Trim[] }[]) => {
    const f = foldGiven(gave)
    return { offers: f.offers.map(read), back: f.back.map(read) }
  }

  it('one ask per piece: the fold is the identity', () => {
    const gave = [
      { rested: [W], trims: [] },
      { rested: [], trims: [trim(R, at(15), at(16))] },
    ]
    const f = foldGiven(gave)
    expect(f.offers).toEqual(gave)
    expect(f.back).toEqual(gave)
  })

  it('trim, then trim: each offer grows the piece from its last keep to where its ask found it; one way back, whole, at the first ask', () => {
    expect(
      fold([
        { rested: [], trims: [trim(R, at(15), at(16))] },
        { rested: [], trims: [trim(as(R, at(15), at(16)), at(15, 30), at(16))] },
      ])
    ).toEqual({
      offers: [
        [['reading', at(14), at(16), at(15, 30), at(16)]],
        [['reading', at(15), at(16), at(15, 30), at(16)]],
      ],
      back: [[['reading', at(14), at(16), at(15, 30), at(16)]], []],
    })
  })

  it('trim, then rest: each offer puts the piece back from rest as its ask found it; the way back holds it whole', () => {
    expect(
      fold([
        { rested: [], trims: [trim(R, at(15), at(16))] },
        { rested: [as(R, at(15), at(16))], trims: [] },
      ])
    ).toEqual({
      offers: [[['reading', at(14), at(16), 'rests']], [['reading', at(15), at(16), 'rests']]],
      back: [[['reading', at(14), at(16), 'rests']], []],
    })
  })

  it('three asks (trim, trim, rest): three offers, one way back, the piece whole', () => {
    expect(
      fold([
        { rested: [], trims: [trim(R, at(15), at(16))] },
        { rested: [], trims: [trim(as(R, at(15), at(16)), at(15, 30), at(16))] },
        { rested: [as(R, at(15, 30), at(16))], trims: [] },
      ])
    ).toEqual({
      offers: [
        [['reading', at(14), at(16), 'rests']],
        [['reading', at(15), at(16), 'rests']],
        [['reading', at(15, 30), at(16), 'rests']],
      ],
      back: [[['reading', at(14), at(16), 'rests']], [], []],
    })
  })

  it('two pieces, the second first taken by ask 2: its way back rides ask 2, never ask 1', () => {
    expect(
      fold([
        { rested: [], trims: [trim(R, at(15), at(16))] },
        { rested: [W], trims: [trim(as(R, at(15), at(16)), at(15, 30), at(16))] },
      ])
    ).toEqual({
      offers: [
        [['reading', at(14), at(16), at(15, 30), at(16)]],
        [
          ['walk', at(9), at(10), 'rests'],
          ['reading', at(15), at(16), at(15, 30), at(16)],
        ],
      ],
      back: [[['reading', at(14), at(16), at(15, 30), at(16)]], [['walk', at(9), at(10), 'rests']]],
    })
  })
})

describe('task 173 (round 3) — a tap that gives a piece back short of its whole span offers the way back again', () => {
  type Again = (
    chat: readonly ChatMessage[],
    id: string,
    was: readonly Block[],
    blocks: readonly Block[],
    todayKey: string
  ) => Offer[] | Offer | null
  type Offer = { body: string; chip: ChatChoice }
  /* cast and optional call: on code without it the rows fail at their
     claims (none), not at a TypeError (round 3: ci 53226170826 died there);
     a lone offer or null reads as a list, so the rows read either shape */
  const backAgain = (...a: Parameters<Again>): Offer[] => {
    const out = (askOrder as unknown as { backAgain?: Again }).backAgain?.(...a)
    return Array.isArray(out) ? out : out ? [out] : []
  }
  const R = block('reading', at(14), at(16), { dayKey: WED, tag: 'private' })
  const review = block('budget review', at(14), at(15), { dayKey: WED })
  const report = block('report', at(15), at(15, 30), { dayKey: WED })
  const as = (b: Block, s: number, e: number): Block => ({ ...b, startMin: s, endMin: e })
  const left = [review, report, as(R, at(15, 30), at(16))]
  const chatOf = (rested: Block[], trims: Trim[], blocks: Block[]): ChatMessage[] => {
    const o = yieldBackOffer(rested, blocks, TUE, trims)!
    return [
      {
        id: 'm1',
        role: 'mew',
        body: o.body,
        ts: 0,
        choices: [
          {
            id: 'yield-back',
            label: o.label,
            reply: o.reply,
            preview: previewOf(TUE, o.ghosts),
            appliesPreview: true,
            lasting: true,
          },
        ],
      },
    ]
  }
  const grows = (g: GhostBlock) => [g.kind, g.title, g.from?.startMin, g.startMin, g.endMin]

  it('a trimmed piece grown only part way: the way back again, from where it stands to its whole span', () => {
    const chat = chatOf([], [{ block: R, keep: { startMin: at(15, 30), endMin: at(16) } }], left)
    const now = [review, as(R, at(15), at(16))] // report took its other option
    const [again] = backAgain(chat, 'yield-back', left, now, TUE)
    expect(again?.body).toBe(
      'Putting reading back returns it to tomorrow 14:00–16:00; it then shares 14:00–15:00 with budget review.'
    )
    expect(again?.chip.preview?.ghosts.map(grows)).toEqual([
      ['resize', 'reading', at(15), at(14), at(16)],
    ])
    expect([again?.chip.id, again?.chip.lasting, again?.chip.appliesPreview]).toEqual([
      'yield-back',
      true,
      true,
    ])
    /* CONTROL: the piece whole, or the way back untouched: nothing again */
    expect(backAgain(chat, 'yield-back', left, [review, report, R], TUE)).toEqual([])
    expect(backAgain(chat, 'yield-back', left, left, TUE)).toEqual([])
  })

  it('a rested piece put back at part of its span: the way back again grows it, with no inbox to leave', () => {
    const rested = [review, report, block('notes', at(15, 30), at(16), { dayKey: WED })]
    const chat = chatOf([R], [], rested)
    const now = [review, report, as(R, at(15, 30), at(16))] // notes took its other option
    const [again] = backAgain(chat, 'yield-back', rested, now, TUE)
    expect(again?.body).toBe(
      'Putting reading back returns it to tomorrow 14:00–16:00; it then shares 14:00–15:30 with budget review and report.'
    )
    expect(again?.chip.preview?.ghosts.map(grows)).toEqual([
      ['resize', 'reading', at(15, 30), at(14), at(16)],
    ])
  })

  /* round 4 (m1): the reply posts one way back per first-taking ask; ask 1
     first took reading and ask 2 sketch, and ask 3 cut both again. Ask 3's
     other option gives each back only what ask 3 took, so both stand short
     and both way backs go stale: each comes again, one message per chip, in
     the order the reply posted them */
  it('two pieces first taken by two asks, both cut by a third: its other option leaves both short, and both way backs come again', () => {
    const S = block('sketch', at(16), at(17), { dayKey: WED, tag: 'private' })
    const call = block('call', at(16, 30), at(17), { dayKey: WED })
    const over = block('report', at(15, 30), at(16, 15), { dayKey: WED })
    const cut = [review, as(R, at(15), at(15, 30)), over, as(S, at(16, 15), at(16, 30)), call]
    const chip = (m: string, t: Trim): ChatMessage => ({
      ...chatOf([], [t], cut)[0],
      id: m,
    })
    const chat = [
      chip('m1', { block: R, keep: { startMin: at(15), endMin: at(15, 30) } }),
      chip('m2', { block: S, keep: { startMin: at(16, 15), endMin: at(16, 30) } }),
    ]
    /* report took its other option: reading and sketch grow back part way */
    const now = [review, as(R, at(15), at(16)), as(S, at(16), at(16, 30)), call]
    const again = backAgain(chat, 'yield-back', cut, now, TUE)
    expect
      .soft(
        again.map((a) => a.chip.preview?.ghosts.map(grows)),
        'CLAIM: both way backs come again, each from where its piece stands'
      )
      .toEqual([
        [['resize', 'reading', at(15), at(14), at(16)]],
        [['resize', 'sketch', at(16), at(16), at(17)]],
      ])
    expect
      .soft(
        again.map((a) => a.body),
        'CLAIM: each says its own piece'
      )
      .toEqual([
        'Putting reading back returns it to tomorrow 14:00–16:00; it then shares 14:00–15:00 with budget review.',
        'Putting sketch back returns it to tomorrow 16:00–17:00; it then shares 16:30–17:00 with call.',
      ])
    /* CONTROL: reading grown whole, sketch still short: sketch's alone */
    const whole = [review, R, as(S, at(16), at(16, 30)), call]
    expect(
      backAgain(chat, 'yield-back', cut, whole, TUE).map((a) =>
        a.chip.preview?.ghosts.map((g) => g.title)
      ),
      'CONTROL: only the piece still short comes again'
    ).toEqual([['sketch']])
  })
})
