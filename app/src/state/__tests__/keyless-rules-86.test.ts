/* Task 86: a rule the owner states in plain talk, keyless, becomes the rule
   its documented form makes, never a to-do. The reference scenario's six
   sentences (a to f) and their variants, through the real store. Each row
   asserts the record equals the one the documented form writes (the owner's
   own words aside, which the record keeps as `stated`), the receipt says
   what was kept and how to take it back, the memory console lists it, and
   "undo that" takes back exactly it. e is the documented weekly form, a
   series of blocks. g: a sentence that reads as a standing rule and fits no
   kind is kept in the owner's words, with "make it a to-do" one tap away.
   h: the fallback line names what Settings offers. Neutral fixtures. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, PrefPayload } from '../../domain/types'
import type { Insights } from '../../domain/insights'
import { consoleSummary, memoryConsole } from '../../domain/console'
import { prefValueText } from '../../domain/planPrefs'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { activePrefsFrom, prefLinesFrom, useMew } from '../store'

const pristine = useMew.getState()
const TUE = (h: number, m = 0) => new Date(2026, 5, 9, h, m) // Tuesday, June 9
const FRIDAY = '2026-06-12'
const TOMORROW = '2026-06-10'

const boot = async () => {
  vi.setSystemTime(TUE(9))
  await freshStore(useMew, { at: TUE(9), memory: [], blocks: [], pristine })
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await flush()
}
const chat = () => useMew.getState().chat
const mewSaid = () => chat().filter((m) => m.role === 'mew')
const receipt = () => mewSaid().at(-1)!.body
const captures = () => useMew.getState().captures.map((c) => c.title)
const rulebook = () => activePrefsFrom(useMew.getState().memory, null)
/** the rules a row taught, the seeded one aside */
const taught = () => rulebook().filter((p) => p.match !== SEED_MATCH)
const byKind = (a: PrefPayload, b: PrefPayload) => a.kind.localeCompare(b.kind)
const blockRows = (blocks: readonly Block[]) =>
  blocks
    .map((b) =>
      [b.title, b.dayKey, b.startMin, b.endMin, b.tag, b.protected, JSON.stringify(b.rrule)].join(
        ' '
      )
    )
    .sort()

const NO_INSIGHTS: Insights = {
  weekdayLoad: [],
  heaviestDow: null,
  bands: [],
  bestBand: null,
  worstBand: null,
  chronicRollers: [],
  latenessMin: null,
  estimateFactor: null,
  driftBand: null,
  lines: [],
}
/** the memory console as the Settings card and "what do you know about me?" say it */
const consoleLines = () => {
  const s = useMew.getState()
  return consoleSummary(
    memoryConsole({ events: s.memory, prefs: rulebook(), insights: NO_INSIGHTS })
  )
}
const toldMe = (p: PrefPayload) => `• you told me: ${p.match} → ${prefValueText(p)}`

/* a rule already standing, so "undo that" is seen to take back exactly the new one */
const SEED = 'remember that dinner is always at 18:45'
const SEED_MATCH = 'dinner'

/** what a documented form writes on a fresh store: its rules and its receipt */
async function documented(...lines: string[]) {
  await boot()
  for (const line of lines) await say(line)
  return { rules: rulebook().sort(byKind), receipt: receipt() }
}

/** one row: the plain sentence writes the documented form's records, with
    the owner's words as `stated`; its receipt is the documented one with the
    way back; the console lists each record; "undo that" takes back exactly them */
async function sameRuleAs(
  plain: string,
  forms: string[],
  stated: string,
  undoTail = ' "undo that" takes it back.'
) {
  const doc = await documented(...forms)
  expect(doc.rules.length, `the documented form "${forms.join('" + "')}" writes a rule`).toBe(
    forms.length === 1 && forms[0].startsWith('priorities') ? 3 : forms.length
  )
  await boot()
  await say(SEED)
  await say(plain)
  expect(captures(), 'nothing goes to the inbox').toEqual([])
  const rules = taught().sort(byKind)
  expect(rules, 'the same records, in the owner’s words').toEqual(
    doc.rules.map((p) => ({ ...p, stated }))
  )
  expect(receipt()).toBe(`${doc.receipt}${undoTail}`)
  const lines = consoleLines()
  for (const p of rules) expect(lines).toContain(toldMe(p))
  await say('undo that')
  expect(rulebook().map((p) => p.match)).toEqual([SEED_MATCH])
  expect(captures()).toEqual([])
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 86 (a): a ranked list said as a fact', () => {
  it('"fitness is my top priority, then paperwork, then work" sets 1 fitness, 2 paperwork, 3 work', async () => {
    await sameRuleAs(
      'fitness is my top priority, then paperwork, then work',
      ['priorities: fitness, paperwork, work'],
      'fitness is my top priority, then paperwork, then work',
      ' "Undo that" puts them back as they were.'
    )
  })
})

describe('task 86 (b): a length and a window, said as a fact', () => {
  it('"lunch is 45 minutes, any time between 11:00 and 13:30" is the flexible lunch rule', async () => {
    await sameRuleAs(
      'lunch is 45 minutes, any time between 11:00 and 13:30',
      ['remember lunch between 11:00 and 13:30 for 45 min'],
      'lunch is 45 minutes, any time between 11:00 and 13:30'
    )
  })

  /* lunch is a meal, so a single placement reads the meal window ahead of a
     flex window (scheduler.ts); the planner's fit check reads the flex rule.
     Today's first-run week already holds "Lunch, away from screen", and the
     fit check leaves a rule out on a day that holds its block, so the check
     reads tomorrow, which holds none */
  it('weighed in: "will tomorrow fit?" reads lunch as the documented rule has it', async () => {
    await documented('remember lunch between 11:00 and 13:30 for 45 min')
    await say('will tomorrow fit?')
    const asDocumented = receipt()
    expect(asDocumented, 'the fit check weighs a rule in').not.toMatch(
      /Tell me the shape of your day/
    )
    await boot()
    await say('lunch is 45 minutes, any time between 11:00 and 13:30')
    await say('will tomorrow fit?')
    expect(receipt()).toBe(asDocumented)
  })
})

describe('task 86 (c): the work stop, said four ways', () => {
  for (const [plain, stated] of [
    ['I stop work at 16:45', 'I stop work at 16:45'],
    ['no work after 16:45', 'no work after 16:45'],
    ['work ends at 16:45', 'work ends at 16:45'],
    ['remember that I stop work at 16:45', 'I stop work at 16:45'],
  ] as const)
    it(`"${plain}" is the work stop the planner reads`, async () => {
      await sameRuleAs(plain, ['remember that work stop is always at 16:45'], stated)
    })

  it('"remember that I stop work at 16:45" says the rule once', async () => {
    await boot()
    await say('remember that I stop work at 16:45')
    expect(receipt().match(/16:45/g)).toHaveLength(1)
  })

  it('placed: a work block at 17:00 on Friday says it lands after the 16:45 stop', async () => {
    await boot()
    await say('I stop work at 16:45')
    await say('block report at 17:00 friday')
    const placed = mewSaid().find((m) => /report/.test(m.body))
    expect(placed?.body).toContain('after your 16:45 stop')
    expect(
      useMew.getState().blocks.filter((b) => b.dayKey === FRIDAY && /report/.test(b.title))
    ).toHaveLength(1)
  })
})

describe('task 86 (d): a weekly count with its length', () => {
  it('"fitness 3 times a week, 40 min" is the budget and the length, one step, one line', async () => {
    const S = 'fitness 3 times a week, 40 min'
    const doc = await documented(
      'about 3 sessions of fitness a week',
      'remember that fitness takes 40 min'
    )
    expect(doc.rules.map((p) => p.kind)).toEqual(['budget', 'duration-default'])
    await boot()
    await say(SEED)
    await say(S)
    expect(captures()).toEqual([])
    const rules = taught().sort(byKind)
    expect(rules).toEqual(doc.rules.map((p) => ({ ...p, stated: S })))
    expect(receipt()).toBe(
      'Remembered — fitness about 3 sessions a week, 40 min a session. "undo that" takes both back.'
    )
    const lines = consoleLines()
    for (const p of rules) expect(lines).toContain(toldMe(p))
    /* one step: both records go together */
    await say('undo that')
    expect(rulebook().map((p) => p.match)).toEqual([SEED_MATCH])
  })

  it('placed: a fitness block with no length said takes the 40 min', async () => {
    await boot()
    await say('fitness 3 times a week, 40 min')
    await say('block fitness tomorrow at 07:30')
    const fitness = useMew
      .getState()
      .blocks.filter((b) => b.dayKey === TOMORROW && /fitness/i.test(b.title))
      .map((b) => [b.startMin, b.endMin])
    expect(fitness).toEqual([[450, 490]])
  })
})

describe('task 86 (e): a weekly time is the weekly series (blocks, the documented weekly form)', () => {
  for (const plain of ['team sync tuesdays 10:00', 'team sync every tuesday at 10:00'])
    it(`"${plain}" makes the series "add team sync every tuesday at 10:00" makes`, async () => {
      await boot()
      await say('add team sync every tuesday at 10:00')
      const asDocumented = blockRows(useMew.getState().blocks)
      expect(
        asDocumented.filter((r) => r.startsWith('team sync ')).length,
        'the documented form makes the series'
      ).toBeGreaterThan(1)
      await boot()
      /* the first-run week, as it stands before the line */
      const seeded = blockRows(useMew.getState().blocks)
      await say(plain)
      expect(captures(), 'it never goes to the inbox').toEqual([])
      expect(blockRows(useMew.getState().blocks)).toEqual(asDocumented)
      const said = mewSaid().find((m) => /team sync repeats/.test(m.body))!.body
      expect(said).toContain(
        'team sync repeats each Tuesday at 10:00 for 1h, the length a weekly block takes when none is said'
      )
      expect(said).toContain('"undo that" takes the series back.')
      await say('undo that')
      expect(blockRows(useMew.getState().blocks), 'the week as it was').toEqual(seeded)
      expect(captures()).toEqual([])
    })

  it('said again, the series standing on that day and time makes nothing new, and says so', async () => {
    await boot()
    await say('team sync tuesdays 10:00')
    const made = blockRows(useMew.getState().blocks)
    await say('team sync every tuesday at 10:00')
    expect(blockRows(useMew.getState().blocks)).toEqual(made)
    expect(receipt()).toBe(
      'team sync already repeats each Tuesday at 10:00, so the week stays as it is.'
    )
    expect(captures()).toEqual([])
  })
})

describe('task 86 (f): an order said bare', () => {
  it('"paperwork after partner time" is the ordering rule', async () => {
    await sameRuleAs(
      'paperwork after partner time',
      ['remember that paperwork comes after partner time'],
      'paperwork after partner time'
    )
  })

  /* review m2: a noun-first line may be a to-do ("taxes before april"), so
     the rule is kept and the to-do is one tap away, as for a note */
  it('its receipt offers "make it a to-do": the tap puts the words in the inbox and lets the rule go, one step', async () => {
    const F = 'paperwork after partner time'
    await boot()
    await say(SEED)
    await say(F)
    const line = mewSaid().at(-1)!
    expect(line.body).toBe('Remembered — paperwork after partner time. "undo that" takes it back.')
    expect(line.choices?.map((c) => c.label)).toEqual(['make it a to-do'])
    await useMew.getState().pickChoice(line.id, line.choices![0].id)
    await flush()
    expect(captures()).toEqual([F])
    expect(taught()).toEqual([])
    /* one step: the rule is back, and the inbox as it was before the tap */
    await say('undo that')
    expect(taught().map((p) => [p.kind, p.match, p.stated])).toEqual([['ordering', 'paperwork', F]])
    expect(captures()).toEqual([])
  })
})

describe('task 86 (f): the to-do tap takes back exactly what its line wrote (round 2, m2)', () => {
  const EARLIER = 'paperwork comes after partner time'
  const MISREAD = 'paperwork after taxes'
  const orders = () =>
    rulebook()
      .filter((p) => p.kind === 'ordering')
      .map((p) => [p.match, p.value, p.stated])

  it('an order kept before under the same name stands again, and the words go to the inbox', async () => {
    await boot()
    await say(`remember that ${EARLIER}`)
    expect(orders()).toEqual([['paperwork', 'after partner time', EARLIER]])
    await say(MISREAD)
    /* the newer line decides while it stands */
    expect(orders()).toEqual([['paperwork', 'after taxes', MISREAD]])
    const line = mewSaid().at(-1)!
    expect(line.choices?.map((c) => c.label)).toEqual(['make it a to-do'])
    await useMew.getState().pickChoice(line.id, line.choices![0].id)
    await flush()
    expect(captures()).toEqual([MISREAD])
    expect(orders(), 'the earlier order stands again').toEqual([
      ['paperwork', 'after partner time', EARLIER],
    ])
    expect(consoleLines()).toContain('• you told me: paperwork → after partner time')
    /* one "undo that" takes the tap back: the line's order decides again,
       and the inbox is as it was */
    await say('undo that')
    expect(orders()).toEqual([['paperwork', 'after taxes', MISREAD]])
    expect(captures()).toEqual([])
  })
})

describe('task 86 (g): a standing rule that fits no kind is kept in the owner’s words', () => {
  for (const S of [
    'I always review the week on friday afternoons',
    'each week I like to keep one evening open for partner time',
  ])
    it(`"${S}": kept once, one positive line, "make it a to-do" one tap away`, async () => {
      await boot()
      await say(S)
      expect(captures(), 'the inbox is unchanged').toEqual([])
      expect(
        chat().some((m) => /When should it live/.test(m.body)),
        'no when-where nudge'
      ).toBe(false)
      const kept = useMew.getState().memory.filter((e) => e.pref?.stated === S)
      expect(kept, 'the memory holds the sentence once').toHaveLength(1)
      expect(kept[0].pref!.kind).toBe('fact')
      const line = mewSaid().at(-1)!
      expect(line.body).toBe(
        `Kept in your words as a standing note: "${S}". "undo that" takes it back.`
      )
      expect(line.choices?.map((c) => c.label)).toEqual(['make it a to-do'])
      /* round 2 m1: the console says the words once */
      expect(consoleLines()).toContain(`• you told me: ${S}`)
      /* the one tap makes the to-do, and the note goes */
      await useMew.getState().pickChoice(line.id, line.choices![0].id)
      await flush()
      expect(captures()).toEqual([S])
      expect(rulebook().filter((p) => p.stated === S)).toEqual([])
    })

  const NOTE = 'I always review the week on friday afternoons'
  const keptNotes = () =>
    rulebook()
      .filter((p) => p.kind === 'fact')
      .map((p) => p.stated)

  it('a note said again gets the held line, with no undo promise or to-do chip', async () => {
    await boot()
    await say(NOTE)
    await say(NOTE)
    const line = mewSaid().at(-1)!
    expect(line.body).toBe(`I already hold "${NOTE}". Nothing changed.`)
    expect(line.choices ?? []).toEqual([])
    expect(keptNotes()).toEqual([NOTE])
  })

  /* round 2 m1: the rule line the model reads says a note's words once too */
  it('the model reads a note as its words, once', async () => {
    await boot()
    await say(NOTE)
    const lines = prefLinesFrom(useMew.getState().memory, null)
    expect(lines).toContain(NOTE)
    expect(lines.filter((l) => l.includes(NOTE))).toEqual([NOTE])
  })

  /* review m1: "undo that" removes exactly what the line kept */
  it('"undo that" after a note takes the note back, and the inbox stays as it was', async () => {
    await boot()
    await say(NOTE)
    expect(keptNotes()).toEqual([NOTE])
    await say('undo that')
    expect(keptNotes()).toEqual([])
    expect(captures()).toEqual([])
  })

  /* review M1: the tap is one step, so "undo that" right after it brings the
     note back and takes the to-do out */
  it('"undo that" after the to-do tap brings the note back and takes the to-do out', async () => {
    await boot()
    await say(NOTE)
    const line = mewSaid().at(-1)!
    await useMew.getState().pickChoice(line.id, line.choices![0].id)
    await flush()
    expect(captures()).toEqual([NOTE])
    expect(keptNotes()).toEqual([])
    await say('undo that')
    expect(keptNotes(), 'the note is back').toEqual([NOTE])
    expect(
      consoleLines().some((l) => l.includes(NOTE)),
      'and in the console'
    ).toBe(true)
    expect(captures(), 'the inbox as it was before the tap').toEqual([])
  })

  /* review M2: two notes alike in their first words are two notes, and each
     chip lets its own go. The first one's chip ends when the second line is
     typed (a chip that is not lasting does), so the live one is the second's */
  it('two notes alike in their first 40 characters are both kept, and one’s tap leaves the other', async () => {
    const LONGER = `${NOTE} over coffee`
    await boot()
    await say(NOTE)
    expect(mewSaid().at(-1)!.body).toMatch(/^Kept in your words as a standing note/)
    await say(LONGER)
    const second = mewSaid().at(-1)!
    expect(second.body).toMatch(/^Kept in your words as a standing note/)
    expect(keptNotes().sort()).toEqual([NOTE, LONGER])
    const lines = consoleLines()
    for (const S of [NOTE, LONGER])
      expect(lines.filter((l) => l === `• you told me: ${S}`).length, S).toBe(1)
    await useMew.getState().pickChoice(second.id, second.choices![0].id)
    await flush()
    expect(captures()).toEqual([LONGER])
    expect(keptNotes()).toEqual([NOTE])
  })
})

describe('task 86: "what are my rules" reads them all back', () => {
  it('after the six sentences, the reply lists every rule they made, as the console words it', async () => {
    await boot()
    for (const s of [
      'fitness is my top priority, then paperwork, then work',
      'lunch is 45 minutes, any time between 11:00 and 13:30',
      'I stop work at 16:45',
      'fitness 3 times a week, 40 min',
      'team sync tuesdays 10:00',
      'paperwork after partner time',
    ])
      await say(s)
    const rules = rulebook()
    expect(rules.map((p) => p.kind).sort()).toEqual(
      [
        'priority',
        'priority',
        'priority',
        'flex',
        'time-default',
        'budget',
        'duration-default',
        'ordering',
      ].sort()
    )
    /* task 107 changed this row: the reply groups the rules by kind, each
       worded as the console words it (the priorities as one ranked line);
       "what do you know about me?" still reads the console's summary */
    await say('what are my rules')
    const lines = receipt().split('\n')
    expect(lines[0]).toBe('Your rules, by kind:')
    expect(lines).toContain('Priorities: 1 fitness · 2 paperwork · 3 work')
    for (const p of rules.filter((r) => r.kind !== 'priority'))
      expect(receipt()).toContain(`${p.match} → ${prefValueText(p)}`)
    await say('what do you know about me?')
    for (const p of rules) expect(receipt().split('\n')).toContain(toldMe(p))
  })
})

describe('task 86 (h): the fallback line names what Settings offers', () => {
  const TAIL =
    "(Connect a model in Settings, with your own key or, on the desktop, your Claude or ChatGPT plan, and I'll understand more.)"
  it('a line the floor leaves says it', async () => {
    await boot()
    await say('the quarterly offsite needs a venue with good light and a quiet room')
    expect(receipt().endsWith(TAIL)).toBe(true)
  })
  it('a question with a block in it says it too', async () => {
    await boot()
    await say('can you add gym at 6pm, then remind me to stretch')
    expect(receipt().endsWith(TAIL)).toBe(true)
  })
})
