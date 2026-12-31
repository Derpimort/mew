/* Task 107: the readers behind "what are my rules" and "why is X there?".
   The keyless parse of both asks and their guards; the rules by kind, each
   worded as the memory console words it; the line that says what placed a
   block, for each thing that can have placed it; which block a "why" is
   about; a move's way back; the reason a new block gets the day it came;
   and a reason never reads as an edit of the owner's (a way back, a
   restore's ghosts). Neutral fixtures: Wednesday 10 June 2026. */

import { describe, expect, it } from 'vitest'
import { stampNew, withWhy } from '../blockWhy'
import { wayBack } from '../mover'
import { parseCommand } from '../parse'
import { ghostOf, previewOf, restoreGhosts } from '../preview'
import { rulesLines } from '../rulesSummary'
import type { Block, BlockWhy, ChatMessage, PrefPayload } from '../types'
import { wayBackFor, whyLine, whyMissing, whyTarget } from '../whyAnswer'

const NOW = new Date(2026, 5, 10, 9, 40)
const TODAY = '2026-06-10'
const TOMORROW = '2026-06-11'
const MONDAY = '2026-06-08'
const h = (hh: number, mm = 0) => hh * 60 + mm

const block = (over: Partial<Block> & Pick<Block, 'id' | 'title' | 'startMin' | 'endMin'>) =>
  ({
    tag: 'work',
    dayKey: TODAY,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }) as Block
const why = (b: Pick<Block, 'dayKey' | 'startMin'>, over: Omit<BlockWhy, 'day' | 'start'>) => ({
  ...over,
  day: b.dayKey,
  start: b.startMin,
})
const rule = (p: Omit<PrefPayload, 'stated'>): PrefPayload => ({ stated: p.match, ...p })

const PAPERWORK_AT = rule({ kind: 'time-default', match: 'paperwork', value: 'starts 20:30' })
const LUNCH_FLEX = rule({
  kind: 'flex',
  match: 'lunch',
  value: '45–60 min, starting between 11:00 and 13:30',
  spec: { t: 'flex', minMin: 45, maxMin: 60, earliestStartMin: h(11), latestStartMin: h(13, 30) },
})
const GAMING_FLEX = rule({
  kind: 'flex',
  match: 'gaming',
  value: '45 min, starting between 16:45 and 18:00',
  spec: { t: 'flex', minMin: 45, maxMin: 45, earliestStartMin: h(16, 45), latestStartMin: h(18) },
})

describe('task 107: the keyless parse of the two asks', () => {
  const read = (t: string) => parseCommand(t, NOW)

  it('"what are my rules", "show my rules" and "what do you know about my week" ask for the rules', () => {
    for (const t of [
      'what are my rules',
      'what are my rules?',
      'show my rules',
      'show me my standing rules',
      'what do you know about my week?',
    ])
      expect(read(t), t).toEqual({ kind: 'rules' })
  })

  it('"why is X there?" names the block, and the place it names', () => {
    expect(read('why is paperwork there?')).toEqual({ kind: 'why', why: { query: 'paperwork' } })
    expect(read('why is budget review at 21:15 on friday?')).toEqual({
      kind: 'why',
      why: { query: 'budget review', weekday: 5, startMin: h(21, 15) },
    })
    expect(read('why is my lunch block at 3:30pm tomorrow')).toEqual({
      kind: 'why',
      why: { query: 'lunch', dayOffset: 1, startMin: h(15, 30) },
    })
    expect(read('why is it here?')).toEqual({ kind: 'why', why: { query: 'it' } })
  })

  it('"why did you move X?" and its passive ask about a move', () => {
    expect(read('why did you move gaming?')).toEqual({
      kind: 'why',
      why: { query: 'gaming', moved: true },
    })
    expect(read('why was lunch moved to 15:30 tomorrow')).toEqual({
      kind: 'why',
      why: { query: 'lunch', moved: true, dayOffset: 1, startMin: h(15, 30) },
    })
    expect(read('why did the report move?')).toEqual({
      kind: 'why',
      why: { query: 'report', moved: true },
    })
    expect(read('why did you put paperwork at 20:30?')).toEqual({
      kind: 'why',
      why: { query: 'paperwork', startMin: h(20, 30) },
    })
  })

  it('questions about anything but a block of the week read as they do today (guard)', () => {
    for (const t of [
      'why is the sky blue?',
      'why did you say that?',
      'why is everything there?',
      'why is today so full?',
      'why?',
    ])
      expect(read(t).kind, t).not.toBe('why')
    for (const t of ['what are the rules of chess?', 'rules of the road'])
      expect(read(t).kind, t).not.toBe('rules')
  })
})

describe('task 107: rulesLines, the rules by kind', () => {
  it('a heading, the priorities in rank, then each kind that holds a rule, by the clock where it has one', () => {
    const prefs: PrefPayload[] = [
      rule({
        kind: 'priority',
        match: 'fitness',
        value: 'priority 1',
        spec: { t: 'priority', rank: 1 },
      }),
      rule({
        kind: 'priority',
        match: 'paperwork',
        value: 'priority 2',
        spec: { t: 'priority', rank: 2 },
      }),
      PAPERWORK_AT,
      rule({ kind: 'time-default', match: 'fitness', value: 'starts 05:45' }),
      GAMING_FLEX,
      LUNCH_FLEX,
      rule({
        kind: 'budget',
        match: 'partner time',
        value: 'at least 7h a week',
        spec: { t: 'budget', unit: 'min', floor: 420 },
      }),
      rule({
        kind: 'float',
        match: 'evening float',
        value: 'reading or a walk, 20:30–21:15',
        spec: { t: 'float', uses: ['reading', 'a walk'], startMin: h(20, 30), endMin: h(21, 15) },
      }),
      rule({ kind: 'ordering', match: 'gaming', value: 'after work' }),
      rule({ kind: 'fact', match: 'I stop work at 16:45', value: 'I stop work at 16:45' }),
    ]
    expect(rulesLines(prefs)).toEqual([
      'Your rules, by kind:',
      'Priorities: 1 fitness · 2 paperwork',
      'Fixed times: fitness → starts 05:45 · paperwork → starts 20:30',
      'Flexible pieces: lunch → 45–60 min, starting between 11:00 and 13:30 · gaming → 45 min, starting between 16:45 and 18:00',
      'Budgets: partner time → at least 7h a week',
      'Floats: evening float → reading or a walk, 20:30–21:15',
      'Also: gaming → after work · I stop work at 16:45',
    ])
  })

  it('rules MEW learned and the owner confirmed come last, as the console words them; with only those, the rulebook holds them', () => {
    const learned = [{ title: 'Q3 deck', label: '90 min of deep work, mornings' }]
    expect(rulesLines([PAPERWORK_AT], learned)).toEqual([
      'Your rules, by kind:',
      'Fixed times: paperwork → starts 20:30',
      'Learned and confirmed: Q3 deck → 90 min of deep work, mornings',
    ])
    expect(rulesLines([], learned)).toEqual([
      'Your rules, by kind:',
      'Learned and confirmed: Q3 deck → 90 min of deep work, mornings',
    ])
  })

  it('an empty rulebook has no lines (the reply says so in its own words)', () => {
    expect(rulesLines([])).toEqual([])
    expect(rulesLines([], [])).toEqual([])
  })
})

describe('task 107: whyLine, what placed the block', () => {
  const say = (b: Block, prefs: PrefPayload[] = [], back?: { live: boolean; with: string[] }) =>
    whyLine({ b, prefs, todayKey: TODAY, back })

  it('a calendar event is the calendar’s', () => {
    const sync = block({
      id: 's',
      title: 'Team sync',
      startMin: h(10),
      endMin: h(10, 30),
      external: { calId: 'work', eventId: 'e1' },
    })
    expect(say(sync)).toBe(
      'Team sync sits today 10:00–10:30 as your calendar has it; I plan around it.'
    )
  })

  it('a move of the owner’s says who moved it, and on which day when not today', () => {
    const at = { dayKey: TODAY, startMin: h(18) }
    const today = block({ id: 'g', title: 'Gaming', startMin: h(18), endMin: h(18, 45) })
    today.why = why(at, {
      by: 'owner',
      act: 'moved',
      on: TODAY,
      from: { day: TODAY, start: h(17) },
    })
    expect(say(today)).toBe('You moved Gaming to today 18:00–18:45.')
    const monday = { ...today, why: why(at, { by: 'owner', act: 'moved', on: MONDAY }) }
    expect(say(monday)).toBe('On Monday, you moved Gaming to today 18:00–18:45.')
  })

  it('a move of MEW’s names what it cleared, or the ask, and its way back', () => {
    const lunch = block({
      id: 'l',
      title: 'Lunch',
      tag: 'private',
      startMin: h(13),
      endMin: h(13, 45),
    })
    lunch.why = why(lunch, {
      by: 'mew',
      act: 'moved',
      on: TODAY,
      cleared: 'report',
      from: { day: TODAY, start: h(12) },
    })
    expect(say(lunch, [], { live: true, with: ['Breather'] })).toBe(
      'I moved Lunch to today 13:00–13:45 to clear report. Putting it back is one tap away on screen; the tap puts Breather back too.'
    )
    expect(say(lunch, [], { live: false, with: [] })).toBe(
      'I moved Lunch to today 13:00–13:45 to clear report. Putting it back is one tap away.'
    )
    expect(say(lunch)).toBe('I moved Lunch to today 13:00–13:45 to clear report.')
    const deep = block({
      id: 'd',
      title: 'Deep work',
      dayKey: TOMORROW,
      startMin: h(9),
      endMin: h(11),
    })
    deep.why = why(deep, {
      by: 'mew',
      act: 'moved',
      on: TODAY,
      ask: 'move deep work to tomorrow morning',
      notes: ['inside its window'],
    })
    expect(say(deep)).toBe(
      'I moved Deep work to tomorrow 9:00–11:00, as you asked ("move deep work to tomorrow morning") — inside its window.'
    )
  })

  it('a place of MEW’s names the ask and the rule it followed', () => {
    const paper = block({
      id: 'p',
      title: 'paperwork',
      dayKey: TOMORROW,
      startMin: h(20, 30),
      endMin: h(21, 30),
    })
    paper.why = why(paper, {
      by: 'mew',
      act: 'placed',
      on: TODAY,
      ask: 'block 1h for paperwork tomorrow',
      rule: 'paperwork',
    })
    expect(say(paper, [PAPERWORK_AT])).toBe(
      'Paperwork sits tomorrow 20:30–21:30 because you asked for it ("block 1h for paperwork tomorrow"), and your rule puts it there: paperwork starts 20:30.'
    )
    const ruled = {
      ...paper,
      why: why(paper, { by: 'mew', act: 'placed', on: TODAY, rule: 'paperwork' }),
    }
    expect(say(ruled, [PAPERWORK_AT])).toBe(
      'Paperwork sits tomorrow 20:30–21:30 because your rule puts it there: paperwork starts 20:30.'
    )
    const shaped = {
      ...paper,
      why: why(paper, { by: 'mew', act: 'placed', on: TODAY, shape: true }),
    }
    expect(say(shaped)).toBe('I placed Paperwork tomorrow 20:30–21:30, setting the day.')
  })

  it('with no reason kept: what laid it, the rule it sits by, or when it was placed', () => {
    const breather = block({
      id: 'b',
      title: 'Breather',
      tag: 'rest',
      startMin: h(12),
      endMin: h(12, 15),
      placedBy: 'pacing',
    })
    expect(say(breather)).toBe('I added Breather today 12:00–12:15 to break up a long run of work.')
    const paper = block({ id: 'p', title: 'paperwork', startMin: h(20, 30), endMin: h(21, 15) })
    expect(say(paper, [PAPERWORK_AT])).toBe(
      'Paperwork sits today 20:30–21:15, where your rule puts it: paperwork starts 20:30.'
    )
    const lunch = block({
      id: 'l',
      title: 'Lunch',
      tag: 'private',
      dayKey: TOMORROW,
      startMin: h(15, 30),
      endMin: h(16, 30),
    })
    expect(say(lunch, [LUNCH_FLEX])).toBe(
      'Lunch sits tomorrow 15:30–16:30, off your rule for it (lunch 45–60 min, starting between 11:00 and 13:30); it was placed before I kept reasons.'
    )
    const review = block({
      id: 'r',
      title: 'budget review',
      dayKey: TOMORROW,
      startMin: h(21, 15),
      endMin: h(23, 15),
    })
    expect(say(review)).toBe(
      'Budget review sits tomorrow 21:15–23:15; it was placed before I kept reasons.'
    )
  })

  it('a block from a step that keeps no reason yet says so, never that it came before reasons', () => {
    const lunch = block({
      id: 'l',
      title: 'Lunch',
      tag: 'private',
      dayKey: TOMORROW,
      startMin: h(15, 30),
      endMin: h(16, 30),
    })
    const stamped = { ...lunch, why: why(lunch, { act: 'placed', on: TODAY }) }
    expect(say(stamped, [LUNCH_FLEX])).toBe(
      'Lunch was placed tomorrow 15:30–16:30, off your rule for it (lunch 45–60 min, starting between 11:00 and 13:30); that step keeps no reason yet.'
    )
    const movedSince = { ...stamped, startMin: h(16), endMin: h(17) }
    expect(say(movedSince)).toBe(
      'Lunch moved to tomorrow 16:00–17:00; that step keeps no reason yet.'
    )
  })

  it('a name the week does not hold, and "it" with nothing to point at', () => {
    expect(whyMissing('gardening')).toBe('"gardening" is a name the week has yet to hold.')
    expect(whyMissing('it')).toBe('Name the block, and I’ll say what placed it.')
  })
})

describe('task 107: whyTarget, the block a "why" asks about', () => {
  const ahead = block({ id: 'p2', title: 'paperwork', startMin: h(20, 30), endMin: h(21, 15) })
  const gone = block({
    id: 'p1',
    title: 'Paperwork',
    dayKey: MONDAY,
    startMin: h(5, 30),
    endMin: h(6, 30),
  })
  const later = block({
    id: 'p3',
    title: 'paperwork',
    dayKey: TOMORROW,
    startMin: h(9),
    endMin: h(11),
  })
  const target = (
    blocks: Block[],
    ask: Parameters<typeof whyTarget>[1],
    referent?: string,
    prefs: PrefPayload[] = []
  ) => whyTarget(blocks, ask, TODAY, h(9, 40), referent, prefs)?.id ?? null

  it('by name: the next one still ahead; by place: the one there; "it": the block last touched', () => {
    expect(target([gone, later, ahead], { query: 'paperwork' })).toBe('p2')
    expect(target([gone, later, ahead], { query: 'paperwork', dayOffset: 1 })).toBe('p3')
    expect(target([gone, later, ahead], { query: 'paperwork', weekday: 1 })).toBe('p1')
    expect(target([gone, later, ahead], { query: 'it' }, 'p3')).toBe('p3')
    expect(target([gone, later, ahead], { query: 'paperwork' }, 'p1')).toBe('p1')
    expect(target([gone, later, ahead], { query: 'gardening' })).toBeNull()
  })

  it('a move: the newest one MEW moved, then one the owner moved, then one off its rule', () => {
    const mine = {
      ...later,
      why: why(later, { by: 'mew' as const, act: 'moved' as const, on: TODAY }),
    }
    const theirs = {
      ...ahead,
      why: why(ahead, { by: 'owner' as const, act: 'moved' as const, on: TODAY }),
    }
    expect(target([gone, theirs, mine], { query: 'paperwork', moved: true })).toBe('p3')
    expect(target([gone, theirs, later], { query: 'paperwork', moved: true })).toBe('p2')
    const lunchOn = block({ id: 'l1', title: 'Lunch', startMin: h(12), endMin: h(13) })
    const lunchOff = block({
      id: 'l2',
      title: 'Lunch',
      dayKey: TOMORROW,
      startMin: h(15, 30),
      endMin: h(16, 30),
    })
    expect(
      target([lunchOn, lunchOff], { query: 'lunch', moved: true }, undefined, [LUNCH_FLEX])
    ).toBe('l2')
  })
})

describe('task 107: wayBackFor, a move’s way back while it still applies', () => {
  const lunch = block({
    id: 'l',
    title: 'Lunch',
    tag: 'private',
    startMin: h(13),
    endMin: h(13, 45),
  })
  lunch.why = why(lunch, { by: 'mew', act: 'moved', on: TODAY, from: { day: TODAY, start: h(12) } })
  const breather = block({
    id: 'b',
    title: 'Breather',
    tag: 'rest',
    startMin: h(14),
    endMin: h(14, 15),
  })
  const offer = (
    id: string,
    ghosts = [ghostOf('move', lunch, { dayKey: TODAY, startMin: h(12), endMin: h(12, 45) })]
  ): ChatMessage => ({
    id,
    role: 'mew',
    body: 'Moved Lunch to 13:00 to make room for report.',
    ts: 1,
    choices: [
      {
        id: 'drift-back',
        label: 'put Lunch back',
        reply: 'put Lunch back',
        preview: previewOf(TODAY, ghosts),
        appliesPreview: true,
      },
    ],
  })
  const owner: ChatMessage = { id: 'u', role: 'user', body: 'why did you move lunch?', ts: 2 }

  it('the chip that puts it back, live under no newer line of the owner’s, with what else it puts back', () => {
    const both = offer('m1', [
      ghostOf('move', lunch, { dayKey: TODAY, startMin: h(12), endMin: h(12, 45) }),
      ghostOf('move', breather, { dayKey: TODAY, startMin: h(13), endMin: h(13, 15) }),
    ])
    expect(wayBackFor([both], [lunch, breather], lunch, TODAY)).toMatchObject({
      msgId: 'm1',
      live: true,
      with: ['Breather'],
    })
    expect(wayBackFor([offer('m1'), owner], [lunch], lunch, TODAY)).toMatchObject({
      msgId: 'm1',
      live: false,
      with: [],
    })
  })

  it('none once the block has moved since, or the chip was picked (guard)', () => {
    const since = { ...lunch, startMin: h(14), endMin: h(14, 45) }
    expect(wayBackFor([offer('m1')], [since], since, TODAY)).toBeNull()
    const picked = offer('m1')
    picked.choices![0].picked = true
    expect(wayBackFor([picked], [lunch], lunch, TODAY)).toBeNull()
  })
})

describe('task 107: a reason is kept, and never reads as an edit of the owner’s', () => {
  const old = block({ id: 'o', title: 'Report', startMin: h(9), endMin: h(10) })
  const fresh = block({ id: 'n', title: 'Review', startMin: h(11), endMin: h(12) })

  it('stampNew: a block new to the week gets the day it came; one already here, or a calendar’s, keeps what it has', () => {
    const event = block({
      id: 'e',
      title: 'Sync',
      startMin: h(13),
      endMin: h(14),
      external: { calId: 'c', eventId: 'e' },
    })
    const out = stampNew([old], [old, fresh, event], TODAY)
    expect(out.find((b) => b.id === 'n')!.why).toEqual({
      act: 'placed',
      on: TODAY,
      day: TODAY,
      start: h(11),
    })
    expect(out.find((b) => b.id === 'o')!.why).toBeUndefined()
    expect(out.find((b) => b.id === 'e')!.why).toBeUndefined()
  })

  it('withWhy: the reason on one block, for the place it stands at', () => {
    const out = withWhy([old, fresh], 'n', {
      by: 'mew',
      act: 'placed',
      on: TODAY,
      ask: 'block 1h for review',
    })
    expect(out.find((b) => b.id === 'n')!.why).toEqual({
      by: 'mew',
      act: 'placed',
      on: TODAY,
      ask: 'block 1h for review',
      day: TODAY,
      start: h(11),
    })
    expect(out.find((b) => b.id === 'o')).toBe(old)
  })

  it('a block whose only change is its reason has no way back of its own (restoreGhosts)', () => {
    const reasoned = { ...old, why: why(old, { by: 'mew', act: 'placed', on: TODAY }) }
    expect(restoreGhosts([old], [reasoned])).toEqual([])
  })

  it('a drift’s way back puts the reason back with the place, and names no edit of the owner’s (wayBack)', () => {
    const moved = {
      ...old,
      startMin: h(10),
      endMin: h(11),
      why: why(
        { dayKey: TODAY, startMin: h(10) },
        { by: 'mew', act: 'moved', on: TODAY, cleared: 'review' }
      ),
    }
    const ghost = { ...ghostOf('move', moved, old), restores: old }
    const out = wayBack([moved], [ghost])
    expect(out.since).toBe('')
    expect(out.back.get('o')).toEqual(old)
  })
})
