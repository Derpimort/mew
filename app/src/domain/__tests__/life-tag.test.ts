/* Task 103: what the owner keeps apart from work is not counted as work.
   A block's tag is its root tag unless something of the owner's says
   otherwise: the rule's own tag (a priority's area) or the owner's hand
   (round-299 R1). The life words are in the root, so a rule that names
   gaming finds it private, and a rule that names team review leaves it work.
   A float takes its use's tag, else private. Fixtures: the planner walk's
   export (walkExportFixture.ts) and the neutral scenario as PrefSpec. */

import { describe, expect, it } from 'vitest'
import type { Block, MemoryEvent, PrefPayload, PrefSpec, Tag } from '../types'
import { DEFAULT_SUSTENANCE_MEALS } from '../types'
import { inferTag } from '../parse'
import { lifeTag, livedEvents, placeTag, relabelLife } from '../lifeTag'
import { proposeDay } from '../dayProposal'
import { dayLoadAssessment, dayThroughputMin } from '../insights'
import { aggregates } from '../memory'
import { energyProfile } from '../energy'
import { loadBySegment, plannedDeepMin } from '../week'
import { WALK_BLOCKS, WALK_PREFS } from './walkExportFixture'

const rule = (kind: PrefPayload['kind'], match: string, spec: PrefSpec): PrefPayload => ({
  kind,
  match,
  value: match,
  stated: match,
  spec,
})
const TUE = '2026-06-09'
const block = (over: Partial<Block>): Block => ({
  id: over.id ?? over.title ?? 'x',
  title: 'Paperwork',
  tag: 'work',
  dayKey: TUE,
  startMin: 9 * 60,
  endMin: 10 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...over,
})

/** the neutral scenario's rules, as the planner keeps them */
const SCENARIO: PrefPayload[] = [
  rule('priority', 'fitness', { t: 'priority', rank: 1 }),
  rule('priority', 'paperwork', { t: 'priority', rank: 2 }),
  rule('priority', 'work', { t: 'priority', rank: 3 }),
  rule('priority', 'personal time', { t: 'priority', rank: 4 }),
  rule('budget', 'paperwork', { t: 'budget', unit: 'min', floor: 210 }),
  rule('budget', 'partner time', { t: 'budget', unit: 'min', floor: 420 }),
  rule('budget', 'gaming', { t: 'budget', unit: 'count', floor: 3, cap: 4 }),
  rule('flex', 'gaming', {
    t: 'flex',
    minMin: 45,
    maxMin: 45,
    earliestStartMin: 16 * 60 + 45,
    latestStartMin: 18 * 60,
  }),
  rule('float', 'evening float', {
    t: 'float',
    startMin: 20 * 60 + 30,
    endMin: 21 * 60 + 15,
    uses: ['reading', 'deep work'],
    useByDay: { fri: 'gaming' },
  }),
]

/** the scenario's day as the walk saved it: every block tagged work */
const DAY: Block[] = [
  block({ title: 'team sync', startMin: 9 * 60, endMin: 12 * 60 }),
  block({ title: 'paperwork', startMin: 13 * 60, endMin: 14 * 60 }),
  block({ title: 'Gaming', startMin: 17 * 60, endMin: 17 * 60 + 45 }),
  block({ title: 'partner time', startMin: 19 * 60, endMin: 20 * 60 }),
  block({ title: 'Evening float', startMin: 20 * 60 + 30, endMin: 21 * 60 + 15 }),
]

describe('the root: fitness is health, whether or not a rule names it (ruling 4309)', () => {
  it.each<[string, Tag]>([
    ['fitness', 'health'],
    ['Workout', 'health'],
    ['exercise', 'health'],
    ['gym', 'health'],
    ['Run', 'health'],
    ['swim', 'health'],
    ['yoga', 'health'],
    ['partner time', 'private'],
    ['personal time', 'private'],
    ['lunch', 'private'],
    ['nap', 'rest'],
    ['dentist', 'health'],
    ['team sync', 'work'],
    ['paperwork', 'private'],
  ])('%s is %s', (title, tag) => {
    expect(inferTag(title)).toBe(tag)
  })
})

describe('round-299 R1: a run or a swim is health when the title is the activity itself', () => {
  /* the near misses first: a work thing that holds the word keeps its root tag */
  it.each<[string, Tag]>([
    ['Release dry run', 'work'],
    ['Run payroll', 'work'],
    ['Test run', 'work'],
    ['run the numbers', 'work'],
    ['Dry run of the demo', 'work'],
    ['Swim lane review', 'work'],
    ['run', 'health'],
    ['Running', 'health'],
    ['Morning run', 'health'],
    ['run 5k', 'health'],
    ['5k run', 'health'],
    ['Evening swim', 'health'],
    ['swim 20 laps', 'health'],
    ['Long run with Sam', 'health'],
  ])('%s is %s', (title, tag) => {
    expect(inferTag(title)).toBe(tag)
  })
})

describe('round-299 R1, both doors: a taught rule of the same word leaves the near misses as the root reads them', () => {
  /* reviewer-gate on c836970: a rule named "run" or "swim" (a standing time,
     a budget) took every title holding the word to health. A name whose tag
     comes from the root speaks only where the title's own root agrees. */
  const TAUGHT: PrefPayload[] = [
    rule('anchor', 'run', { t: 'anchor', atMin: 7 * 60, durationMin: 45, toleranceMin: 30 }),
    rule('budget', 'swim', { t: 'budget', unit: 'min', floor: 60 }),
  ]
  const NEAR = [
    'Release dry run',
    'Run payroll',
    'Test run',
    'run the numbers',
    'Dry run of the demo',
    'Swim lane review',
  ]
  const ACTIVE = ['run', 'Morning run', 'run 5k', 'Evening swim', 'swim 20 laps']

  it.each(NEAR)('%s stays work with a rule of the same word taught', (title) => {
    expect(inferTag(title)).toBe('work')
    expect(lifeTag(title, TAUGHT)).toBeNull()
    expect(placeTag(title, 'work', TAUGHT)).toBe('work')
  })

  it.each(ACTIVE)('%s is health through the rule as through the root', (title) => {
    expect(inferTag(title)).toBe('health')
    expect(placeTag(title, 'work', TAUGHT)).toBe('health')
  })

  it('stored near misses are left as they are and their history counts as work; the activity moves', () => {
    const blocks = [...NEAR, 'Morning run'].map((title) => block({ id: title, title }))
    const out = relabelLife(blocks, TAUGHT)
    expect(out.changed.map((b) => [b.title, b.tag])).toEqual([['Morning run', 'health']])
    expect(out.names).toEqual(['run'])
    const events: MemoryEvent[] = NEAR.map((title, i) => ({
      id: `n${i}`,
      ts: i,
      kind: 'completed',
      dayKey: TUE,
      title,
      tag: 'work',
      deep: true,
      plannedMin: 60,
      startMin: 9 * 60,
      endMin: 10 * 60,
    }))
    expect(livedEvents(events, TAUGHT, [])).toBe(events)
  })

  it("the owner's word still moves one: a priority that gives run the health area takes Run payroll too", () => {
    const own = [...TAUGHT, rule('priority', 'run', { t: 'priority', rank: 1, tag: 'health' })]
    expect(placeTag('Run payroll', 'work', own)).toBe('health')
  })
})

describe("task 145: the root's activity words stay the owner's unless the title reads as work", () => {
  /* since #298 the root read "training", "exercise", "workout", "fitness",
     "gaming" and "games" wherever they stood. They still do, unless the
     title reads as work: a work object right after the word, a work
     audience, the word as a verb, or a work area right before it. Paperwork,
     housework and chores name the owner's own errands wherever they stand
     (#298), so "paperwork review" stays private. */
  const NEAR = [
    'Training plan for new hires',
    'Exercise the release checklist',
    'training budget review',
    'Security training',
    'Fitness tracker data review',
    'Games analytics review',
    'Compliance training',
    'Onboarding training',
    'Sales training',
    'Training the new hires',
    'New hire training',
    'Training materials',
    'Safety training',
    'Fitness data review',
    'Leadership training',
    'Product training session',
    'training plan review',
    'Training a new hire',
    'Exercise the Q3 release checklist',
    'Training our model',
    'Training the model',
  ]
  /* what owners type (reviewer-gate's run on #331, and more): each reads as
     it did on #299's head, or as the activity it is */
  const HEALTH = [
    'training at 6',
    'morning exercise',
    'exercise 30 min',
    'leg training',
    'Fitness',
    'Workout',
    'strength workout 45 min',
    'Workout — legs',
    'Workout - legs',
    'Workout: legs',
    'Workout (legs)',
    'Leg day workout',
    'Workout at home',
    'Workout 6pm',
    'Workout at 6pm',
    'Morning workout + stretch',
    'Workout and stretch',
    'Fitness class',
    'Exercise routine',
    'Exercise bike',
    'Training session',
    'Football training',
    'Soccer training',
    'Marathon training',
    'Half marathon training',
    'Swim training',
    'Training run',
    'Climbing training',
    'BJJ training',
    'Evening exercise',
    'Pilates workout',
    'Crossfit training',
    'Workout w/ Sam',
    'Workout with Sam and Alex',
    'Gym workout',
    'HIIT workout',
    'Training for a 10k',
    'Exercises for back pain',
    'Stretching exercises',
    'Workout plan',
    'Training plan',
    'Fitness tracker',
    'Marathon training plan',
    'Exercise plan for the week',
    /* the verb reading needs a work word after the article (reviewer-gate's
       round 2 on #331): an article alone is the owner's own activity */
    'Exercise the dog',
    'Exercise our dog',
    'Training the dog',
    'Training the new puppy',
    'Exercise a bit',
    'Exercise an hour',
    'Training a 10k',
    'Training an hour',
    'Exercise for an hour',
    'Training for a marathon',
    'Training with the team',
    'Exercise class with the kids',
    'Training ride',
    'Training the dog to sit',
    'Exercise the dog before dinner',
    'Training a new puppy',
  ]
  const PRIVATE = [
    'Gaming',
    'Gaming after work',
    'board games',
    'games night with Sam',
    'Gaming - Elden Ring',
    'Gaming with friends',
    'Video games',
    'Weekend gaming',
    'Gaming night',
  ]

  it.each(NEAR)('%s is work at the root', (title) => {
    expect(inferTag(title)).toBe('work')
  })
  it.each(HEALTH)('%s is health at the root', (title) => {
    expect(inferTag(title)).toBe('health')
  })
  it.each(PRIVATE)('%s is private at the root', (title) => {
    expect(inferTag(title)).toBe('private')
  })
  it.each(['paperwork review', 'Housework list', 'chores after work'])(
    '%s stays private, as #298 ruled',
    (title) => {
      expect(inferTag(title)).toBe('private')
    }
  )

  /* the second door: a rule of the same word, taught */
  const TAUGHT: PrefPayload[] = [
    rule('budget', 'training', { t: 'budget', unit: 'min', floor: 120 }),
    rule('anchor', 'exercise', { t: 'anchor', atMin: 7 * 60, durationMin: 30, toleranceMin: 30 }),
    rule('budget', 'fitness', { t: 'budget', unit: 'min', floor: 90 }),
    rule('budget', 'games', { t: 'budget', unit: 'count', floor: 2 }),
  ]
  const ACTIVE: [string, Tag][] = [
    ['training at 6', 'health'],
    ['morning exercise', 'health'],
    ['exercise 30 min', 'health'],
    ['leg training', 'health'],
    ['Fitness', 'health'],
    ['board games', 'private'],
  ]

  it.each(NEAR)('%s stays work with a rule of the same word taught (placeTag)', (title) => {
    expect(lifeTag(title, TAUGHT)).toBeNull()
    expect(placeTag(title, 'work', TAUGHT)).toBe('work')
  })

  it.each(ACTIVE)('%s is %s through the rule as through the root (placeTag)', (title, tag) => {
    expect(placeTag(title, 'work', TAUGHT)).toBe(tag)
  })

  it('stored: the near misses stay work and the activities move (relabelLife)', () => {
    const blocks = [...NEAR, ...ACTIVE.map(([t]) => t)].map((title) => block({ id: title, title }))
    const out = relabelLife(blocks, TAUGHT)
    expect(out.changed.map((b) => [b.title, b.tag])).toEqual(ACTIVE)
    expect(out.names.sort()).toEqual(['exercise', 'fitness', 'games', 'training'])
  })

  it('history: the near misses count as work, the activities with their tag (livedEvents)', () => {
    const lived = (title: string, i: number): MemoryEvent => ({
      id: `e${i}`,
      ts: i,
      kind: 'completed',
      dayKey: TUE,
      title,
      tag: 'work',
      deep: true,
      plannedMin: 60,
      startMin: 9 * 60,
      endMin: 10 * 60,
    })
    const near = NEAR.map(lived)
    expect(livedEvents(near, TAUGHT, [])).toBe(near)
    const active = ACTIVE.map(([t], i) => lived(t, i))
    expect(livedEvents(active, TAUGHT, []).map((e) => [e.title, e.tag, e.deep])).toEqual(
      ACTIVE.map(([t, tag]) => [t, tag, false])
    )
  })

  it("the owner's word applies as given: a priority that gives training the health area takes the plan too", () => {
    const own = [...TAUGHT, rule('priority', 'training', { t: 'priority', rank: 1, tag: 'health' })]
    expect(placeTag('Training plan for new hires', 'work', own)).toBe('health')
  })
})

describe('round-299 R1: teaching a rule never changes a tag by itself', () => {
  const anchor = (match: string, atMin: number) =>
    rule('anchor', match, { t: 'anchor', atMin, durationMin: 60, toleranceMin: 30 })
  /* rules an owner plausibly teaches for work (reviewer-gate's run of 558901f) */
  const WORK_RULES: PrefPayload[] = [
    anchor('team review', 14 * 60),
    anchor('weekly planning', 9 * 60),
    anchor('sprint planning', 10 * 60),
    rule('budget', 'deck', { t: 'budget', unit: 'min', floor: 120 }),
    rule('budget', 'review', { t: 'budget', unit: 'min', floor: 180 }),
    rule('budget', 'writing', { t: 'budget', unit: 'min', floor: 240 }),
    rule('flex', 'admin', {
      t: 'flex',
      minMin: 30,
      maxMin: 60,
      earliestStartMin: 15 * 60,
      latestStartMin: 17 * 60,
    }),
    rule('priority', 'hiring', { t: 'priority', rank: 1 }),
    rule('priority', 'launch', { t: 'priority', rank: 2 }),
    rule('priority', 'roadmap', { t: 'priority', rank: 3 }),
  ]
  const TITLES = [
    'Team review',
    'Weekly planning',
    'Sprint planning',
    'Deck prep',
    'Admin',
    'Hiring interviews',
    'Launch prep',
    'Writing the RFC',
    'Code review',
    'Design review',
    'Roadmap',
  ]

  it.each(TITLES)('%s stays work with its rule taught', (title) => {
    expect(lifeTag(title, WORK_RULES)).toBeNull()
    expect(placeTag(title, 'work', WORK_RULES)).toBe('work')
  })

  it('the stored blocks those rules name are left as they are, and their history counts as work', () => {
    const blocks = TITLES.map((title) => block({ id: title, title }))
    const out = relabelLife(blocks, WORK_RULES)
    expect(out.changed).toEqual([])
    expect(out.blocks).toBe(blocks)
    const events: MemoryEvent[] = TITLES.map((title, i) => ({
      id: `w${i}`,
      ts: i,
      kind: 'completed',
      dayKey: TUE,
      title,
      tag: 'work',
      deep: true,
      plannedMin: 60,
      startMin: 9 * 60,
      endMin: 10 * 60,
    }))
    expect(livedEvents(events, WORK_RULES, [])).toBe(events)
  })

  it("the owner's word is what moves one: a priority that gives writing the private area", () => {
    const own = [
      ...WORK_RULES,
      rule('priority', 'writing', { t: 'priority', rank: 4, tag: 'private' }),
    ]
    expect(lifeTag('Writing the RFC', own)).toBe('private')
    expect(lifeTag('Team review', own)).toBeNull()
  })
})

describe("round-299 R1: a float takes its use's tag, else private", () => {
  const free = rule('float', 'free slot', {
    t: 'float',
    startMin: 20 * 60,
    endMin: 21 * 60,
    uses: ['reading', 'side project'],
    useByDay: { fri: 'gaming' },
  })
  it.each<[string, Tag | null]>([
    /* the float's own name, which the root reads as work */
    ['Free slot', 'private'],
    ['Reading', 'private'],
    ['Gaming', 'private'],
    /* a use the root reads as work stays work */
    ['Side project', null],
  ])('%s → %s', (title, tag) => {
    expect(lifeTag(title, [free])).toBe(tag)
  })
})

describe('lifeTag: a title a rule names apart from work', () => {
  it.each<[string, Tag | null]>([
    ['Gaming', 'private'],
    ['paperwork', 'private'],
    ['Paperwork', 'private'],
    ['partner time', 'private'],
    ['Personal time', 'private'],
    ['Evening float', 'private'],
    ['Lunch', 'private'],
    ['Fitness', 'health'],
    /* work itself, and what no rule names, keep the tag they have */
    ['team sync', null],
    ['Feature work — deep work', null],
    ['Deep work I', null],
    ['Code review', null],
    ['Sprint planning', null],
    ['Run', null],
  ])('the walk: %s → %s', (title, tag) => {
    expect(lifeTag(title, WALK_PREFS)).toBe(tag)
  })

  it("a rule's own tag comes first: a priority's area", () => {
    const prefs = [
      rule('priority', 'reading', { t: 'priority', rank: 1, tag: 'rest' }),
      rule('budget', 'reading', { t: 'budget', unit: 'min', floor: 120 }),
    ]
    expect(lifeTag('Reading', prefs)).toBe('rest')
    /* the owner ranks gaming as work: it is work */
    expect(
      lifeTag('Gaming', [rule('priority', 'gaming', { t: 'priority', rank: 2, tag: 'work' })])
    ).toBeNull()
  })

  it("then the root's life tag (nap rest, dentist health), else private", () => {
    const prefs = [
      rule('anchor', 'nap', { t: 'anchor', atMin: 14 * 60, durationMin: 20, toleranceMin: 15 }),
      rule('budget', 'dentist', { t: 'budget', unit: 'count', floor: 1 }),
      rule('budget', 'gym', { t: 'budget', unit: 'count', floor: 3 }),
      rule('budget', 'gaming', { t: 'budget', unit: 'count', floor: 3 }),
    ]
    expect(lifeTag('Nap', prefs)).toBe('rest')
    expect(lifeTag('Dentist', prefs)).toBe('health')
    expect(lifeTag('Gym', prefs)).toBe('health')
    expect(lifeTag('Gaming', prefs)).toBe('private')
  })

  it("a float's block takes the tag of the use it is given", () => {
    expect(lifeTag('Evening float', SCENARIO)).toBe('private')
    expect(lifeTag('Reading', SCENARIO)).toBe('private')
    expect(lifeTag('Gaming', SCENARIO)).toBe('private')
    /* a use that is work itself stays work */
    expect(lifeTag('Deep work', SCENARIO)).toBeNull()
  })

  it('a rule kept for a work thing keeps it work: the word work, or a plain work word', () => {
    const prefs = [
      rule('anchor', 'team sync', { t: 'anchor', atMin: 9 * 60, toleranceMin: 0 }),
      rule('flex', 'email', {
        t: 'flex',
        minMin: 15,
        maxMin: 30,
        earliestStartMin: 9 * 60,
        latestStartMin: 10 * 60,
      }),
      rule('budget', 'deep work', { t: 'budget', unit: 'min', floor: 600 }),
      rule('anchor', 'standup', { t: 'anchor', atMin: 9 * 60, toleranceMin: 0 }),
      rule('budget', 'housework', { t: 'budget', unit: 'min', floor: 120 }),
    ]
    expect(lifeTag('team sync', prefs)).toBeNull()
    expect(lifeTag('Email', prefs)).toBeNull()
    expect(lifeTag('Deep work', prefs)).toBeNull()
    expect(lifeTag('Standup', prefs)).toBeNull()
    /* housework is not the word work */
    expect(lifeTag('Housework', prefs)).toBe('private')
  })

  it('the most specific name speaks: "gaming after work" is gaming', () => {
    expect(lifeTag('Gaming after work', SCENARIO)).toBe('private')
  })

  it('only the planner kinds name a title: a time default alone does not', () => {
    expect(
      lifeTag('Dinner', [
        { kind: 'time-default', match: 'dinner', value: 'starts 18:45', stated: '' },
      ])
    ).toBeNull()
  })
})

describe('placeTag: the tag a new block takes', () => {
  it('a block about to be work that a rule names apart from work takes the rule tag', () => {
    expect(placeTag('Gaming', 'work', SCENARIO)).toBe('private')
    expect(placeTag('partner time', 'work', SCENARIO)).toBe('private')
    expect(placeTag('Fitness', 'work', SCENARIO)).toBe('health')
    expect(placeTag('team sync', 'work', SCENARIO)).toBe('work')
  })

  it('a block already given a life tag keeps it', () => {
    expect(placeTag('Gaming', 'rest', SCENARIO)).toBe('rest')
  })
})

describe('the counts read work only, once the tags are right', () => {
  const fixed = relabelLife(DAY, SCENARIO).blocks
  it('the day counts 3 h of work: the load, the deep-work total and the usual line', () => {
    expect(loadBySegment(DAY, TUE).work).toBe(6.5 * 60)
    expect(loadBySegment(fixed, TUE).work).toBe(3 * 60)
    expect(plannedDeepMin(fixed, TUE)).toBe(3 * 60)
    expect(dayLoadAssessment(fixed, TUE, 120)!.line).toBe(
      "that's 3h of work against your usual 2 — want me to keep it kind?"
    )
  })

  it('a day proposal gives the tags: each shape the owner keeps apart from work', () => {
    const prefs = [
      ...SCENARIO,
      rule('flex', 'personal time', {
        t: 'flex',
        minMin: 60,
        maxMin: 90,
        earliestStartMin: 6 * 60 + 45,
        latestStartMin: 7 * 60 + 15,
      }),
    ]
    const ctx = {
      todayKey: TUE,
      nowMin: 6 * 60,
      hours: { startMin: 6 * 60, endMin: 23 * 60 },
      meals: DEFAULT_SUSTENANCE_MEALS,
    }
    const tags = (dayKey: string) =>
      Object.fromEntries(
        proposeDay([DAY[0]], dayKey, prefs, { ...ctx, todayKey: dayKey })!.recommended.pieces.map(
          (x) => [x.title, x.tag]
        )
      )
    expect(tags(TUE)).toMatchObject({
      Gaming: 'private',
      'Reading or deep work': 'private',
      'Personal time': 'private',
    })
    /* Friday's float is given to gaming */
    expect(tags('2026-06-12')).toMatchObject({ Gaming: 'private' })
  })
})

describe('relabelLife: stored blocks are corrected once the rule that names them exists', () => {
  it("the walk's export: every life block saved as work comes back apart from work", () => {
    const { blocks, changed } = relabelLife(WALK_BLOCKS, WALK_PREFS)
    const tagsOf = (bs: Block[]) => {
      const out: Record<string, Tag[]> = {}
      for (const b of bs) {
        const seen = (out[b.title] ??= [])
        if (!seen.includes(b.tag)) seen.push(b.tag)
      }
      return out
    }
    expect(tagsOf(blocks)).toEqual({
      'Sprint planning': ['work'],
      'Feature work — deep work': ['work'],
      'Code review': ['work'],
      'Deep work I': ['work'],
      'Deep work II': ['work'],
      'Deep work III': ['work'],
      'team sync': ['work'],
      Run: ['private'],
      Lunch: ['private'],
      Dinner: ['private'],
      Breather: ['rest'],
      'Personal time': ['private'],
      Gaming: ['private'],
      'Evening float': ['private'],
      'partner time': ['private'],
      paperwork: ['private'],
      Paperwork: ['private'],
    })
    expect(changed).toHaveLength(7 + 7 + 7 + 3 + 1)
    /* the walk's Tuesday held 6¼h of "work"; team sync's 3h is the work */
    const tue = '2027-01-05'
    expect(loadBySegment(WALK_BLOCKS, tue).work).toBe(6.25 * 60)
    expect(loadBySegment(blocks, tue).work).toBe(3 * 60)
    /* Saturday's "5h of deep work" was paperwork and partner time */
    expect(plannedDeepMin(WALK_BLOCKS, '2027-01-09')).toBe(5 * 60)
    expect(plannedDeepMin(blocks, '2027-01-09')).toBe(0)
    /* every other field stays as it was */
    const byId = new Map(WALK_BLOCKS.map((b) => [b.id, b]))
    for (const b of changed) expect({ ...b, tag: 'work' }).toEqual(byId.get(b.id))
  })

  it('once: a second pass finds nothing to change', () => {
    const once = relabelLife(WALK_BLOCKS, WALK_PREFS).blocks
    const again = relabelLife(once, WALK_PREFS)
    expect(again.changed).toEqual([])
    expect(again.blocks).toBe(once)
  })

  it('a block the owner tagged by hand keeps its tag, and a calendar event keeps its own', () => {
    const mine = block({ id: 'g', title: 'Gaming', tagBy: 'owner' })
    const cal = block({ id: 'c', title: 'Gaming', external: { calId: 'cal', eventId: 'e' } })
    const { blocks, changed } = relabelLife([mine, cal], SCENARIO)
    expect(changed).toEqual([])
    expect(blocks.map((b) => b.tag)).toEqual(['work', 'work'])
  })

  it('without the rule, nothing changes', () => {
    expect(relabelLife(DAY, []).changed).toEqual([])
  })
})

describe('livedEvents: the history the readers count from, read through the rules', () => {
  const NOW = new Date(2026, 5, 9, 9, 0)
  let n = 0
  /** a session `d` days before Tuesday the 9th, recorded as the walk recorded it */
  const done = (d: number, title: string, startMin: number, over: Partial<MemoryEvent> = {}) =>
    ({
      id: `e${n++}`,
      ts: NOW.getTime() - d * 86_400_000,
      kind: 'completed',
      dayKey: `2026-06-0${9 - d}`,
      title,
      tag: 'work',
      deep: true,
      plannedMin: 60,
      startMin,
      endMin: startMin + 60,
      ...over,
    }) satisfies MemoryEvent
  /** six days of two work hours and an hour of partner time, all recorded as work */
  const history = [1, 2, 3, 6, 7, 8].flatMap((d) => [
    done(d, 'Feature work', 9 * 60),
    done(d, 'Feature work', 14 * 60),
    done(d, 'partner time', 19 * 60),
  ])

  it('a past session the rules keep apart from work counts with their tag, not as deep work', () => {
    const lived = livedEvents(history, SCENARIO, [])
    const partner = lived.filter((e) => e.title === 'partner time')
    expect(partner.every((e) => e.tag === 'private' && !e.deep)).toBe(true)
    /* the events themselves stay as recorded */
    expect(history.filter((e) => e.title === 'partner time').every((e) => e.tag === 'work')).toBe(
      true
    )
    expect(lived.filter((e) => e.title === 'Feature work')).toEqual(
      history.filter((e) => e.title === 'Feature work')
    )
  })

  it('the usual, the realistic best and the energy bands read 2 h of work a day, not 3', () => {
    const asRecorded = aggregates(history, NOW)
    expect(asRecorded.realisticBestH).toBe(3)
    expect(dayThroughputMin(history, asRecorded, '2026-06-09')).toBe(180)
    const lived = livedEvents(history, SCENARIO, [])
    const agg = aggregates(lived, NOW)
    expect(agg.realisticBestH).toBe(2)
    expect(dayThroughputMin(lived, agg, '2026-06-09')).toBe(120)
    /* the evening band held partner time, recorded as deep work */
    const evening = (events: MemoryEvent[]) =>
      energyProfile(events, aggregates(events, NOW), NOW)!.cells.evening
    expect(evening(history).deep.attempted).toBe(6)
    expect(evening(lived).deep.attempted).toBe(0)
  })

  it('a session whose block is still in the week, tagged work by hand, stays work', () => {
    const mine = block({
      id: 'p',
      title: 'partner time',
      dayKey: '2026-06-08',
      startMin: 19 * 60,
      endMin: 20 * 60,
      status: 'done',
      tagBy: 'owner',
    })
    const lived = livedEvents(history, SCENARIO, [mine])
    const kept = lived.filter((e) => e.title === 'partner time' && e.tag === 'work')
    expect(kept.map((e) => e.dayKey)).toEqual(['2026-06-08'])
  })

  it('with no rule apart from work, the history is the same array', () => {
    expect(livedEvents(history, [], [])).toBe(history)
    const workOnly = [rule('priority', 'work', { t: 'priority', rank: 1 })]
    expect(livedEvents(history, workOnly, [])).toBe(history)
  })
})
