/* Task 88: done is reversible. The owner's-eye walk of the RC (finding 6):
   "undo that" after a Done tapped in the Week dock took back nothing, "not
   done with spec review" went into the inbox as a to-do, a done block's card
   offered no way back, and a completion taken back stayed on disk, so a
   reload brought the mew back. Each row below runs through the real store,
   keyless, on Wednesday 2026-06-10 at 9:40; the brain is a spy that records
   each page it is sent. Neutral fixtures. (The nudge's Done, ruling A, is
   pinned in notify-actions.test.ts.) */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block } from '../../domain/types'
import {
  aiAdapterMock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

/* the brain, as a spy: each page it is sent, with its timeline lines; a row
   that waits for pages is told as each one arrives */
const spy = vi.hoisted(() => ({
  pages: [] as { slug: string; tags: string[]; text: string }[],
  waiting: [] as (() => void)[],
  /* how many of the next pages do not land (the brain answers false), and those pages */
  drop: 0,
  dropped: [] as string[],
}))
vi.mock('../../adapters/brain/gbrainHttp', () => ({
  createGbrainHttp: () => ({
    ingest: async (page: {
      slug: string
      tags?: string[]
      body?: string
      timeline?: { slug: string; summary: string }[]
    }) => {
      const text = [
        page.body ?? '',
        ...(page.timeline ?? []).map((t) => `${t.slug}: ${t.summary}`),
      ].join('\n')
      const lands = spy.drop === 0
      if (lands) spy.pages.push({ slug: page.slug, tags: page.tags ?? [], text })
      else {
        spy.drop -= 1
        spy.dropped.push(text)
      }
      for (const told of spy.waiting.splice(0)) told()
      return lands
    },
    recall: async () => [],
    health: async () => true,
    getPage: async () => null,
    listPrefs: async () => [],
    links: async () => [],
  }),
}))

/* the brain's records (MEMORY S3), as a spy for the B1 row that turns them
   on: the ids a removal sends; while it is on, nothing else leaves */
const rec = vi.hoisted(() => ({ on: false, removed: [] as string[] }))
vi.mock('../brainSync', async (importOriginal) => {
  const real = await importOriginal<typeof import('../brainSync')>()
  return {
    ...real,
    createBrainSync: (...a: Parameters<typeof real.createBrainSync>) => {
      const sync = real.createBrainSync(...a)
      const { remove, save, observe } = sync
      return Object.assign(sync, {
        remove: async (ids: string[]) => (rec.on ? void rec.removed.push(...ids) : remove(ids)),
        save: async (evs: Parameters<typeof save>[0]) => (rec.on ? undefined : save(evs)),
        observe: () => (rec.on ? undefined : observe()),
      })
    },
  }
})

import { useMew } from '../store'
import { parseCommand } from '../../domain/parse'

const pristine = useMew.getState()
/* the positive-voice ratchet's reading of a negation */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i
const WED = new Date(2026, 5, 10, 9, 40)
const TODAY = '2026-06-10'
const block = (over: Partial<Block>): Block => ({
  id: 'spec',
  title: 'Spec review',
  tag: 'work',
  dayKey: TODAY,
  startMin: 9 * 60,
  endMin: 10 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...over,
})
/* the live block at 9:40, and one of Monday's already behind */
const spec = block({})
const monday = block({
  id: 'notes',
  title: 'Notes tidy',
  dayKey: '2026-06-08',
  startMin: 15 * 60,
  endMin: 15 * 60 + 30,
})

const boot = async (brain = false, extra: Block[] = []) => {
  vi.setSystemTime(WED)
  spy.pages = []
  spy.waiting.length = 0
  spy.drop = 0
  spy.dropped = []
  await freshStore(useMew, {
    at: WED,
    blocks: [spec, monday, ...extra],
    settings: {
      sustenance: 'off',
      ...(brain ? { brainEnabled: true, brainUrl: 'http://127.0.0.1:4242' } : {}),
    },
    pristine,
  })
}
const tick = () => settle((ms) => vi.advanceTimersByTime(ms))
/* task 77 (F3), met on the forward onto the RC: a block event's page goes once
   its claim's own write has landed under this tab's seat, some turns after
   the act, so a row waits for the pages it reads, not for a number of turns */
const heard = (lines: () => readonly unknown[], n: number) =>
  new Promise<void>((done) => {
    const check = () => (lines().length >= n ? done() : void spy.waiting.push(check))
    check()
  })
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await tick()
}
const st = () => useMew.getState()
const of = (id: string) => st().blocks.find((b) => b.id === id)!
const lastMew = () =>
  st()
    .chat.filter((m) => m.role === 'mew')
    .at(-1)!.body
const completions = () => st().memory.filter((e) => e.kind === 'completed')
const onDisk = () =>
  [...fakeDb.memory.values()].filter((e) => (e as { kind: string }).kind === 'completed')

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('(2) a Done tapped in the dock is a change "undo that" takes back', () => {
  it('undo after done, with a nudge posted in between, opens the block again', async () => {
    await boot()
    st().toggleComplete('spec') // the dock's "Done — a mew"
    await tick()
    expect(of('spec').status).toBe('done')
    /* MEW's own line came in between: the celebration */
    expect(st().chat.at(-1)!.body).toMatch(/^That's a mew — one today\./)
    await say('undo that')
    expect(of('spec').status).toBe('open')
    expect(completions()).toEqual([])
    expect(onDisk()).toEqual([])
  })
})

describe('(3) the floor opens a done block again by name', () => {
  it.each([
    'not done with spec review',
    'spec review is not done',
    "spec review isn't done yet",
    'reopen spec review',
    'undo done on spec review',
    'mark spec review as not done',
  ])('"%s": Spec review is open again, with a receipt and "undo that"', async (line) => {
    await boot()
    st().toggleComplete('spec')
    await tick()
    await say(line)
    expect(of('spec').status).toBe('open')
    expect(completions()).toEqual([])
    expect(st().captures).toEqual([])
    expect(lastMew()).toBe(
      `Spec review (today 9:00) is open again: zero mews today; say "undo that" and it's done again.`
    )
    expect(lastMew()).not.toMatch(NEGATION)
    /* the receipt's own promise holds */
    await say('undo that')
    expect(of('spec').status).toBe('done')
    expect(completions()).toHaveLength(1)
  })

  it('an open block named: it is open already, and the week stays as it is', async () => {
    await boot()
    await say('reopen spec review')
    expect(of('spec').status).toBe('open')
    expect(lastMew()).toBe('Spec review is open already, so everything stays as it is.')
  })
})

describe('(4) a done block opens again from its card', () => {
  it('"Open again" opens it, with a receipt, and "undo that" marks it done again', async () => {
    await boot()
    st().toggleComplete('spec')
    await tick()
    st().reopenBlock('spec')
    expect(of('spec').status).toBe('open')
    expect(lastMew()).toMatch(/^Spec review \(today 9:00\) is open again/)
    await say('undo that')
    expect(of('spec').status).toBe('done')
  })
})

describe('(T6) complete then open again leaves no completion behind', () => {
  it('on disk, and the day counts the net', async () => {
    await boot()
    st().toggleComplete('spec')
    await tick()
    expect(onDisk()).toHaveLength(1)
    st().toggleComplete('spec') // the checkbox again: open
    await tick()
    expect(onDisk()).toEqual([])
    expect(completions()).toEqual([])
    /* the day's count reads the net: done, opened again, then done once more
       is one mew today */
    st().toggleComplete('spec')
    await tick()
    expect(completions()).toHaveLength(1)
    expect(st().chat.at(-1)!.body).toMatch(/^That's a mew — one today\./)
  })

  it("on the brain's day page: 'reopened' follows 'completed', and the task page says reopened", async () => {
    await boot(true)
    st().toggleComplete('spec')
    await tick()
    st().reopenBlock('spec')
    await tick()
    const timeline = () =>
      spy.pages
        .filter((p) => p.text.includes(`week/${TODAY}:`))
        .map((p) => p.text.split('\n').find((l) => l.startsWith(`week/${TODAY}:`)))
    await heard(timeline, 2)
    expect(timeline()).toEqual([
      `week/${TODAY}: 9:40 completed — Spec review (60m, deep)`,
      `week/${TODAY}: 9:40 reopened — Spec review (60m, deep)`,
    ])
    const last = spy.pages.at(-1)!
    expect(last.tags).toContain('reopened')
    expect(last.text).toMatch(/^# Spec review\n\nlast: reopened on 2026-06-10/)
  })
})

/* review round 1 (comment 8225316478) */
describe('(B1) a done block renamed or moved since opens again on its own completion', () => {
  const report = block({ id: 'report', title: 'Report', startMin: 8 * 60, endMin: 9 * 60 })
  const titles = (rows: unknown[]) => rows.map((e) => (e as { title?: string }).title)
  const bothDone = async () => {
    await boot(false, [report])
    st().toggleComplete('spec')
    await tick()
    vi.advanceTimersByTime(60_000)
    st().toggleComplete('report')
    await tick()
  }

  it('a renamed done block, opened again, leaves the other same-length completion on disk', async () => {
    await bothDone()
    await say('rename spec review to design review')
    expect(of('spec').title).toMatch(/^design review$/i)
    st().reopenBlock('spec')
    expect(of('spec').status).toBe('open')
    expect(of('report').status).toBe('done')
    expect(titles(completions())).toEqual(['Report'])
    expect(titles(onDisk())).toEqual(['Report'])
  })

  it("with the brain's records on, the reopen sends the renamed block's own row, and Report's stays", async () => {
    await bothDone()
    const own = completions().find((e) => e.title === 'Spec review')!.id
    const reports = completions().find((e) => e.title === 'Report')!.id
    useMew.setState((s) => ({ settings: { ...s.settings, brainRecords: true } }))
    rec.on = true
    rec.removed = []
    try {
      await say('rename spec review to design review')
      st().reopenBlock('spec')
      await tick()
      expect(rec.removed).toEqual([own])
      expect(rec.removed).not.toContain(reports)
      expect(titles(completions())).toEqual(['Report'])
    } finally {
      rec.on = false
      rec.removed = []
    }
  })

  it('a done block dragged to 11:00, then removed from its card, takes its own completion', async () => {
    await bothDone()
    st().dragMove('spec', TODAY, 11 * 60)
    await tick()
    st().removeBlock('spec')
    await tick()
    expect(titles(completions())).toEqual(['Report'])
    expect(titles(onDisk())).toEqual(['Report'])
  })
})

describe("(T6) the brain's day page, round 1", () => {
  const dayLines = (day: string) =>
    spy.pages
      .filter((p) => p.text.includes(`week/${day}:`))
      .map((p) => p.text.split('\n').find((l) => l.startsWith(`week/${day}:`)))

  it('a reopen while the brain is away reaches the day page when it hears again', async () => {
    await boot(true)
    st().toggleComplete('spec')
    await tick()
    /* the brain's gate shuts: a restore offer opens on this profile */
    useMew.setState((s) => ({ settings: { ...s.settings, backupHold: 'offer' } }))
    await tick()
    st().reopenBlock('spec')
    await tick()
    expect(dayLines(TODAY)).toEqual([`week/${TODAY}: 9:40 completed — Spec review (60m, deep)`])
    useMew.setState((s) => ({ settings: { ...s.settings, backupHold: undefined } }))
    await tick()
    expect(dayLines(TODAY)).toEqual([
      `week/${TODAY}: 9:40 completed — Spec review (60m, deep)`,
      `week/${TODAY}: 9:40 reopened — Spec review (60m, deep)`,
    ])
    /* sent once: the next time the brain comes back, it stays sent */
    useMew.setState((s) => ({ settings: { ...s.settings, backupHold: 'offer' } }))
    await tick()
    useMew.setState((s) => ({ settings: { ...s.settings, backupHold: undefined } }))
    await tick()
    expect(dayLines(TODAY)).toHaveLength(2)
  })

  /* task 88, ruled on the forward's read: a reopen sent while the brain hears,
     whose page does not land, is owed like one sent while it is away, so the
     brain's timeline takes the completion back too */
  it('a reopen whose page does not land is owed, and the next time the brain hears it goes once', async () => {
    await boot(true)
    st().toggleComplete('spec')
    await tick()
    await heard(() => dayLines(TODAY), 1)
    spy.drop = 1
    st().reopenBlock('spec')
    await heard(() => spy.dropped, 1)
    await vi.waitFor(() =>
      expect((st().settings.brainEventsOwed ?? []).map((o) => o.kind)).toEqual(['reopened'])
    )
    expect(dayLines(TODAY)).toEqual([`week/${TODAY}: 9:40 completed — Spec review (60m, deep)`])
    /* the next time the brain hears: the gate shuts and opens again */
    useMew.setState((s) => ({ settings: { ...s.settings, backupHold: 'offer' } }))
    await tick()
    useMew.setState((s) => ({ settings: { ...s.settings, backupHold: undefined } }))
    await tick()
    await heard(() => dayLines(TODAY), 2)
    expect(dayLines(TODAY)).toEqual([
      `week/${TODAY}: 9:40 completed — Spec review (60m, deep)`,
      `week/${TODAY}: 9:40 reopened — Spec review (60m, deep)`,
    ])
    await vi.waitFor(() => expect(st().settings.brainEventsOwed ?? []).toEqual([]))
    /* sent once: the next time the brain comes back, it stays sent */
    useMew.setState((s) => ({ settings: { ...s.settings, backupHold: 'offer' } }))
    await tick()
    useMew.setState((s) => ({ settings: { ...s.settings, backupHold: undefined } }))
    await tick()
    expect(dayLines(TODAY)).toHaveLength(2)
  })

  it("'undo that' after Open again puts 'completed' back on the day page", async () => {
    await boot(true)
    st().toggleComplete('spec')
    await tick()
    st().reopenBlock('spec')
    await tick()
    await say('undo that')
    expect(of('spec').status).toBe('done')
    expect(dayLines(TODAY)).toEqual([
      `week/${TODAY}: 9:40 completed — Spec review (60m, deep)`,
      `week/${TODAY}: 9:40 reopened — Spec review (60m, deep)`,
      `week/${TODAY}: 9:40 completed — Spec review (60m, deep)`,
    ])
  })

  it("Monday's block, checked and opened again on Wednesday, names Wednesday on Monday's page", async () => {
    await boot(true)
    st().toggleComplete('notes')
    await tick()
    st().reopenBlock('notes')
    await tick()
    await heard(() => dayLines('2026-06-08'), 2)
    expect(dayLines('2026-06-08')).toEqual([
      'week/2026-06-08: 2026-06-10 9:40 completed — Notes tidy (30m)',
      'week/2026-06-08: 2026-06-10 9:40 reopened — Notes tidy (30m)',
    ])
  })
})

describe('(Y5) undo names a status change as one', () => {
  it('"undo that" after a checkbox says the block is open again', async () => {
    await boot()
    st().toggleComplete('spec')
    await tick()
    await say('undo that')
    expect(of('spec').status).toBe('open')
    expect(lastMew()).toBe('Undone — Spec review is open again, still at 9:00.')
  })

  it('"undo that" after Open again says the block is done again', async () => {
    await boot()
    st().toggleComplete('spec')
    await tick()
    st().reopenBlock('spec')
    await say('undo that')
    expect(of('spec').status).toBe('done')
    expect(lastMew()).toBe('Undone — Spec review is done again, still at 9:00.')
  })
})

describe('(1) a line that counts today counts today only', () => {
  it("a block of Monday's checked off from its card counts for Monday", async () => {
    await boot()
    st().toggleComplete('notes')
    await tick()
    expect(st().chat.at(-1)!.body).toBe("That's a mew for Monday.")
  })

  it("a typed done for a block of Friday's, finished early, counts for Friday", async () => {
    await boot(false, [
      block({
        id: 'sweep',
        title: 'Inbox sweep',
        dayKey: '2026-06-12',
        startMin: 600,
        endMin: 630,
      }),
    ])
    await say('done with inbox sweep')
    expect(of('sweep').status).toBe('done')
    expect(lastMew()).toBe("Marked Inbox sweep done — that's a mew for Friday.")
  })
})

/* the browser walk's finding A, as ruled: the offers a Done makes (the next
   block to pull in, a micro-break) settle once the block is open again, and
   a tap on one, the toast's included, says whose it was and changes nothing */
describe("(A) a Done's offers settle once its block is open again", () => {
  const standup = block({ id: 'standup', title: 'Team standup', startMin: 660, endMin: 690 })
  const offer = (type: string) =>
    st().chat.findLast((m) => m.role === 'nudge' && m.nudgeType === type)!
  const SAID =
    'That offer was for when Spec review was done; Spec review is open again, so everything stays as it is.'

  it('Open again settles the next-up offer, and its tap leaves Team standup where it is', async () => {
    await boot(false, [standup])
    st().toggleComplete('spec')
    await tick()
    const nu = offer('next-up')
    expect(nu.actions?.map((a) => a.id)).toEqual(['pull', 'leave'])
    expect(nu.resolved).toBeUndefined()

    st().reopenBlock('spec')
    await tick()
    expect(offer('next-up').resolved).toBe('for when Spec review was done')
    await st().nudgeAction(nu.id, 'pull') // the toast's route, after the chat settled it
    await tick()
    expect(lastMew()).toBe(SAID)
    expect(lastMew()).not.toMatch(NEGATION)
    expect(of('standup')).toMatchObject({ startMin: 660, endMin: 690, status: 'open' })
    expect(of('spec').status).toBe('open')
  })

  it('"undo that" after the Done settles it the same way', async () => {
    await boot(false, [standup])
    st().toggleComplete('spec')
    await tick()
    const nu = offer('next-up')
    await say('undo that')
    expect(of('spec').status).toBe('open')
    expect(offer('next-up').resolved).toBe('for when Spec review was done')
    await st().nudgeAction(nu.id, 'pull')
    await tick()
    expect(lastMew()).toBe(SAID)
    expect(of('standup')).toMatchObject({ startMin: 660, endMin: 690, status: 'open' })
  })

  it('a micro-break offered by the Done settles too, and its tap places no break', async () => {
    /* an early start makes the stretch long enough for a break (100 minutes) */
    const prep = block({ id: 'prep', title: 'Prep', startMin: 420, endMin: 450, status: 'done' })
    await boot(false, [prep])
    st().toggleComplete('spec')
    await tick()
    const mb = offer('micro-break')
    expect(mb.actions?.map((a) => a.id)).toEqual(['take', 'keep'])
    const count = st().blocks.length

    st().reopenBlock('spec')
    await tick()
    expect(offer('micro-break').resolved).toBe('for when Spec review was done')
    await st().nudgeAction(mb.id, 'take')
    await tick()
    expect(lastMew()).toBe(SAID)
    expect(st().blocks).toHaveLength(count)
  })

  it('while the block stays done, the offer acts as before', async () => {
    await boot(false, [standup])
    st().toggleComplete('spec')
    await tick()
    await st().nudgeAction(offer('next-up').id, 'pull')
    await tick()
    expect(lastMew()).toMatch(/^Started — /)
  })
})

/* the browser walk's finding B, as ruled: a typed reopen looks at this week's
   done blocks, past days included, the most recent first; two that match ask
   which, by day */
describe('(B) a typed reopen reaches a done block on a past day of this week', () => {
  const tuesday = block({
    id: 'notes-tue',
    title: 'Notes tidy',
    dayKey: '2026-06-09',
    startMin: 15 * 60,
    endMin: 15 * 60 + 30,
  })
  const chooser = () => st().chat.findLast((m) => m.role === 'mew' && m.choices?.length)!

  it.each([
    ['reopen notes tidy', { query: 'notes tidy' }],
    ['reopen notes tidy on monday', { query: 'notes tidy', fromDayOffset: -2 }],
    ["reopen monday's notes tidy", { query: 'notes tidy', fromDayOffset: -2 }],
    ['reopen notes tidy yesterday', { query: 'notes tidy', fromDayOffset: -1 }],
    [
      'not done with notes tidy on tuesday at 15:00',
      { query: 'notes tidy', at: '15:00', fromDayOffset: -1 },
    ],
    ['reopen notes tidy on sunday', { query: 'notes tidy', fromDayOffset: 4 }],
    ['reopen the friday demo', { query: 'friday demo' }],
    /* review r1 Y1: the pronoun is read after the day comes off */
    ['reopen it on monday', { query: '@referent' }],
    ['not done with that on tuesday', { query: '@referent' }],
    ['not done with it yesterday', { query: '@referent' }],
  ])('"%s" reads its day inside this week', (line, want) => {
    expect(parseCommand(line, WED)).toEqual({ kind: 'uncomplete', ...want })
  })

  it("a done block of Monday's opens again by name", async () => {
    await boot()
    st().toggleComplete('notes')
    await tick()
    await say('reopen notes tidy')
    expect(of('notes').status).toBe('open')
    expect(lastMew()).toBe(
      `Notes tidy (Monday 15:00) is open again, and its mew is off Monday's count; say "undo that" and it's done again.`
    )
  })

  it('done on Monday and on Tuesday: MEW asks which, by day, the most recent first', async () => {
    await boot(false, [tuesday])
    st().toggleComplete('notes')
    st().toggleComplete('notes-tue')
    await tick()
    await say('reopen notes tidy')
    const msg = chooser()
    expect(msg.body).toBe(
      'two "notes tidy" blocks are done this week — Tuesday 15:00 or Monday 15:00? Which one?'
    )
    expect(msg.choices!.map((c) => [c.label, c.reply])).toEqual([
      ['Tuesday 15:00', 'reopen notes tidy on Tuesday at 15:00'],
      ['Monday 15:00', 'reopen notes tidy on Monday at 15:00'],
    ])
    expect([of('notes').status, of('notes-tue').status]).toEqual(['done', 'done'])

    await st().pickChoice(msg.id, msg.choices![1].id)
    await tick()
    expect(of('notes').status).toBe('open')
    expect(of('notes-tue').status).toBe('done')
  })

  it('two done today ask by time, as before', async () => {
    await boot(false, [block({ id: 'spec-pm', startMin: 14 * 60, endMin: 15 * 60 })])
    st().toggleComplete('spec')
    st().toggleComplete('spec-pm')
    await tick()
    await say('reopen spec review')
    const msg = chooser()
    expect(msg.body).toBe('two "spec review" blocks — 9:00 or 14:00? Which one?')
    expect(msg.choices!.map((c) => [c.label, c.reply])).toEqual([
      ['the 9:00', 'reopen spec review at 9:00'],
      ['the 14:00', 'reopen spec review at 14:00'],
    ])
    await st().pickChoice(msg.id, msg.choices![1].id)
    await tick()
    expect([of('spec').status, of('spec-pm').status]).toEqual(['done', 'open'])
  })

  it('a day in the line picks that day: "on monday" and "tuesday\'s"', async () => {
    await boot(false, [tuesday])
    st().toggleComplete('notes')
    st().toggleComplete('notes-tue')
    await tick()
    await say('reopen notes tidy on monday')
    expect([of('notes').status, of('notes-tue').status]).toEqual(['open', 'done'])
    await say("reopen tuesday's notes tidy")
    expect(of('notes-tue').status).toBe('open')
  })

  /* review r1, push 4 (comment 8227230439): a pointer word is the pointer
     past everything the line strips, the time as well as the day; them,
     these and those point to more than one, so they ask which */
  it.each([
    ['reopen it at 9', { query: '@referent' }],
    ['reopen it on monday at 9', { query: '@referent' }],
    ['not done with that at 15:00', { query: '@referent' }],
    ['reopen them', { query: '@them' }],
    ['not done with these', { query: '@them' }],
    ['mark those as not done', { query: '@them' }],
    ['reopen them on monday at 15:00', { query: '@them' }],
  ])('"%s" reads the pointer word', (line, want) => {
    expect(parseCommand(line, WED)).toEqual({ kind: 'uncomplete', ...want })
  })

  it('"reopen it at 9" opens the block the last line named', async () => {
    await boot()
    await say('done with spec review')
    expect(of('spec').status).toBe('done')
    await say('reopen it at 9')
    expect(of('spec').status).toBe('open')
    expect(lastMew()).toBe(
      `Spec review (today 9:00) is open again: zero mews today; say "undo that" and it's done again.`
    )
  })

  it('"reopen them" asks which, and every block stays as it is', async () => {
    await boot()
    st().toggleComplete('spec')
    st().toggleComplete('notes')
    await tick()
    await say('reopen them')
    expect(lastMew()).toBe(
      "Which blocks do you mean? Tap one, or name it, and I'll take it from there."
    )
    expect(lastMew()).not.toMatch(NEGATION)
    expect([of('spec').status, of('notes').status]).toEqual(['done', 'done'])
  })

  /* review r1, push 5 (comment 8228139604): "the one", "the block" and "the
     thing" describe. A day or a time after them is the description, so the
     line picks among this week's done blocks by it, or asks; only it, that
     and this point. "the 9am one" is the same description */
  it.each([
    ['reopen the one at 9', { query: '@done', at: '9:00' }],
    ['reopen the block at 14:00', { query: '@done', at: '14:00' }],
    ['reopen that one at 9am', { query: '@done', at: '9:00' }],
    ['reopen the 9am one', { query: '@done', at: '9:00' }],
    ['reopen the one on monday', { query: '@done', fromDayOffset: -2 }],
    [
      'not done with the thing on monday at 15:00',
      { query: '@done', at: '15:00', fromDayOffset: -2 },
    ],
    ['reopen the one', { query: '@referent' }],
    ['reopen it at 9', { query: '@referent' }],
  ])('"%s" reads a description by its day and time', (line, want) => {
    expect(parseCommand(line, WED)).toEqual({ kind: 'uncomplete', ...want })
  })

  const standup = block({
    id: 'stand-mon',
    title: 'Standup',
    dayKey: '2026-06-08',
    startMin: 9 * 60,
    endMin: 9 * 60 + 15,
  })

  it('"reopen the one at 9" opens the done block at 9:00, while "it" points to Monday\'s', async () => {
    await boot()
    st().toggleComplete('spec')
    st().toggleComplete('notes')
    await tick()
    await say('reopen notes tidy')
    await say('done with it') // Notes tidy is done again, and "it" points to it
    expect(of('notes').status).toBe('done')
    await say('reopen the one at 9')
    expect([of('spec').status, of('notes').status]).toEqual(['open', 'done'])
    expect(lastMew()).toBe(
      `Spec review (today 9:00) is open again: zero mews today; say "undo that" and it's done again.`
    )
  })

  it('"reopen the block at 14:00" with nothing done at 14:00 asks, and every block stays as it is', async () => {
    await boot()
    await say('done with spec review') // "it" points to Spec review, at 9:00
    await say('reopen the block at 14:00')
    expect(lastMew()).toBe(
      "I'm looking for a done block at 14:00 this week — name it, and I'll open it again."
    )
    expect(lastMew()).not.toMatch(NEGATION)
    expect(of('spec').status).toBe('done')
  })

  it('two done at 9:00 on two days: MEW asks which, by name and day, and the chip opens that one', async () => {
    await boot(false, [standup])
    st().toggleComplete('spec')
    st().toggleComplete('stand-mon')
    await tick()
    await say('reopen the one at 9')
    const msg = chooser()
    expect(msg.body).toBe(
      'two done blocks at 9:00 this week — Spec review today or Standup Monday? Which one?'
    )
    expect(msg.choices!.map((c) => [c.label, c.reply])).toEqual([
      ['Spec review today', 'reopen Spec review today at 9:00'],
      ['Standup Monday', 'reopen Standup on Monday at 9:00'],
    ])
    expect([of('spec').status, of('stand-mon').status]).toEqual(['done', 'done'])
    await st().pickChoice(msg.id, msg.choices![1].id)
    await tick()
    expect([of('spec').status, of('stand-mon').status]).toEqual(['done', 'open'])
  })

  it('"reopen the one on monday" opens Monday\'s done block', async () => {
    await boot()
    st().toggleComplete('notes')
    await tick()
    await say('reopen the one on monday')
    expect(of('notes').status).toBe('open')
  })

  it('"reopen the one at 9" while the 9:00 block is open says so, and it stays as it is', async () => {
    await boot()
    await say('reopen the one at 9')
    expect(lastMew()).toBe('Spec review is open already, so everything stays as it is.')
    expect(of('spec').status).toBe('open')
  })

  it.each(['please', 'pls', 'thanks'])(
    'a trailing %s leaves a reopen description unchanged',
    (word) => {
      expect(parseCommand(`reopen the 9am one ${word}`, WED)).toEqual({
        kind: 'uncomplete',
        query: '@done',
        at: '9:00',
      })
      expect(parseCommand(`reopen it ${word}`, WED)).toEqual({
        kind: 'uncomplete',
        query: '@referent',
      })
      expect(parseCommand(`reopen them ${word}`, WED)).toEqual({
        kind: 'uncomplete',
        query: '@them',
      })
    }
  )

  it('a trailing please on the title opens the same done block', async () => {
    await boot()
    st().toggleComplete('spec')
    await tick()
    await say('reopen spec review please')
    expect(of('spec').status).toBe('open')
    expect(lastMew()).toBe(
      'Spec review (today 9:00) is open again: zero mews today; say "undo that" and it\'s done again.'
    )
  })

  it.each([
    ['reopen all of them', '@done-all'],
    ['reopen both', '@done-both'],
  ])('"%s" reads the whole completion just named', (line, query) => {
    expect(parseCommand(line, WED)).toEqual({ kind: 'uncomplete', query })
  })

  const completeThree = async () => {
    await boot(false, [
      block({ id: 'older', title: 'Older note', startMin: 11 * 60, endMin: 12 * 60 }),
    ])
    useMew.setState((s) => ({
      blocks: s.blocks.map((b) => (b.id === 'notes' ? { ...b, dayKey: TODAY } : b)),
    }))
    await say('done with older note')
    vi.advanceTimersByTime(1_000)
    await say('done with spec review')
    vi.advanceTimersByTime(5_000)
    await say('done with notes tidy')
  }

  it('"reopen both" reopens two blocks named on a moving clock, with day and time and one undo', async () => {
    await boot()
    useMew.setState((s) => ({
      blocks: s.blocks.map((b) => (b.id === 'notes' ? { ...b, dayKey: TODAY } : b)),
    }))
    await say('done with spec review')
    vi.advanceTimersByTime(5_000)
    await say('done with notes tidy')
    expect(st().lastDoneIds).toEqual(['notes', 'spec'])

    await say('reopen both')
    expect([of('spec').status, of('notes').status]).toEqual(['open', 'open'])
    expect(lastMew()).toBe(
      'Notes tidy (today 15:00) and Spec review (today 9:00) are open again; say "undo that" and they\'re done again.'
    )
    expect(st().captures).toEqual([])

    await say('undo that')
    expect([of('spec').status, of('notes').status]).toEqual(['done', 'done'])
    expect(completions()).toHaveLength(2)
  })

  it('"reopen all of them" reopens the whole consecutive completion run', async () => {
    await completeThree()
    await say('reopen all of them')
    expect([of('older').status, of('spec').status, of('notes').status]).toEqual([
      'open',
      'open',
      'open',
    ])
    expect(lastMew()).toContain('Older note (today 11:00)')
    await say('undo that')
    expect([of('older').status, of('spec').status, of('notes').status]).toEqual([
      'done',
      'done',
      'done',
    ])
  })

  it('"reopen both" after three completions asks and leaves all three done', async () => {
    await completeThree()
    await say('reopen both')
    expect([of('older').status, of('spec').status, of('notes').status]).toEqual([
      'done',
      'done',
      'done',
    ])
    expect(chooser().body).toContain('Which ones?')
  })

  it('the day turn clears a plural reopen referent', async () => {
    await boot()
    useMew.setState((s) => ({
      blocks: s.blocks.map((b) => (b.id === 'notes' ? { ...b, dayKey: TODAY } : b)),
    }))
    await say('done with spec review')
    vi.advanceTimersByTime(5_000)
    await say('done with notes tidy')
    expect([of('spec').status, of('notes').status]).toEqual(['done', 'done'])
    vi.setSystemTime(new Date(2026, 5, 11, 9, 40))
    st().tick()
    expect(st().lastDoneIds).toEqual([])
    await say('reopen both')
    expect([of('spec').status, of('notes').status]).toEqual(['done', 'done'])
    expect(chooser().body).toContain('Which ones?')
  })

  it('a completion after a chooser starts a fresh plural referent', async () => {
    await boot(false, [tuesday])
    st().toggleComplete('notes')
    vi.advanceTimersByTime(5_000)
    st().toggleComplete('notes-tue')
    await tick()
    await say('reopen notes tidy')
    expect(chooser().choices).toHaveLength(2)
    await say('done with spec review')
    expect(st().lastDoneIds).toEqual(['spec'])

    await say('reopen both')
    expect([of('spec').status, of('notes').status, of('notes-tue').status]).toEqual([
      'done',
      'done',
      'done',
    ])
    expect(chooser().body).toContain('Which ones?')
  })

  it('an unrelated command clears a plural reopen referent', async () => {
    await boot(false, [block({ id: 'gym', title: 'Gym', startMin: 12 * 60, endMin: 13 * 60 })])
    useMew.setState((s) => ({
      blocks: s.blocks.map((b) => (b.id === 'notes' ? { ...b, dayKey: TODAY } : b)),
    }))
    await say('done with spec review')
    vi.advanceTimersByTime(5_000)
    await say('done with notes tidy')
    expect([of('spec').status, of('notes').status]).toEqual(['done', 'done'])
    await say('move gym to 5')
    expect(of('gym').startMin).toBe(17 * 60)
    expect(st().lastDoneIds).toEqual([])

    await say('reopen both')
    expect([of('spec').status, of('notes').status]).toEqual(['done', 'done'])
    expect(chooser().body).toContain('Which ones?')
  })

  it('"reopen both" takes the two options MEW just named, through the real chooser', async () => {
    await boot(false, [tuesday])
    st().toggleComplete('notes')
    vi.advanceTimersByTime(5_000)
    st().toggleComplete('notes-tue')
    await tick()
    await say('reopen notes tidy')
    expect(chooser().choices).toHaveLength(2)

    await say('reopen both')
    expect([of('notes').status, of('notes-tue').status]).toEqual(['open', 'open'])
    expect(lastMew()).toBe(
      'Notes tidy (Tuesday 15:00) and Notes tidy (Monday 15:00) are open again; say "undo that" and they\'re done again.'
    )

    await say('undo that')
    expect([of('notes').status, of('notes-tue').status]).toEqual(['done', 'done'])
  })

  it.each([0, 1])('a plural fallback chip opens the block it names (chip %i)', async (index) => {
    await boot()
    useMew.setState((s) => ({ blocks: s.blocks.map((b) => ({ ...b, status: 'done' as const })) }))
    await say('reopen both')
    const msg = chooser()
    expect(msg.body).toBe(
      'two done blocks this week — Spec review today 9:00 or Notes tidy Monday 15:00? Which ones? "reopen all of them" takes every one.'
    )
    expect(msg.choices!.map((c) => [c.label, c.reply])).toEqual([
      ['Spec review today 9:00', 'reopen Spec review today at 9:00'],
      ['Notes tidy Monday 15:00', 'reopen Notes tidy on Monday at 15:00'],
    ])

    await st().pickChoice(msg.id, msg.choices![index].id)
    await tick()
    expect([of('spec').status, of('notes').status]).toEqual(
      index === 0 ? ['open', 'done'] : ['done', 'open']
    )
    expect(st().captures).toEqual([])
  })

  it('the plural fallback uses singular for one done block', async () => {
    await boot()
    useMew.setState((s) => ({
      blocks: s.blocks.map((b) => (b.id === 'spec' ? { ...b, status: 'done' as const } : b)),
    }))
    await say('reopen both')
    expect(chooser().body).toBe('one done block this week — Spec review today 9:00? Which one?')
    expect(of('spec').status).toBe('done')
  })

  it('the plural fallback names five blocks and says how many more', async () => {
    await boot(false, [
      block({ id: 'extra-1', title: 'Extra 1', startMin: 12 * 60, endMin: 13 * 60 }),
      block({ id: 'extra-2', title: 'Extra 2', startMin: 13 * 60, endMin: 14 * 60 }),
      block({ id: 'extra-3', title: 'Extra 3', startMin: 14 * 60, endMin: 15 * 60 }),
      block({ id: 'extra-4', title: 'Extra 4', startMin: 16 * 60, endMin: 17 * 60 }),
    ])
    useMew.setState((s) => ({ blocks: s.blocks.map((b) => ({ ...b, status: 'done' as const })) }))
    await say('reopen both')
    const msg = chooser()
    expect(msg.body).toBe(
      'six done blocks this week — Spec review today 9:00, Extra 1 today 12:00, Extra 2 today 13:00, Extra 3 today 14:00, Extra 4 today 16:00, and one more? Which ones? "reopen all of them" takes every one.'
    )
    expect(msg.choices).toHaveLength(5)

    await say('reopen all of them')
    expect(
      ['spec', 'notes', 'extra-1', 'extra-2', 'extra-3', 'extra-4'].map((id) => of(id).status)
    ).toEqual(['open', 'open', 'open', 'open', 'open', 'open'])
  })

  it('"done with it thanks" keeps the old completion reading', async () => {
    await boot()
    await say('done with it thanks')
    expect(of('spec').status).toBe('open')
    expect(completions()).toEqual([])
  })

  it.each(['remove it please', 'skip the next one please', 'cancel the 3pm thanks'])(
    'the destructive verb keeps its old reading: %s',
    async (line) => {
      await boot(false, [
        block({ id: 'three', title: 'Three check', startMin: 15 * 60, endMin: 16 * 60 }),
      ])
      await say('move spec review to today at 10')
      await say(line)
      expect(of('spec').status).toBe('open')
      expect(of('three').status).toBe('open')
    }
  )

  it('a reopen tries the whole title before trimming courtesy', async () => {
    await boot(false, [
      block({ id: 'send-thanks', title: 'Send thanks', status: 'done' }),
      block({ id: 'send-invoice', title: 'Send invoice', status: 'done' }),
    ])
    await say('reopen send thanks')
    expect(of('send-thanks').status).toBe('open')
    expect(of('send-invoice').status).toBe('done')
  })

  it('a quoted plural title stays a title', async () => {
    await boot(false, [block({ id: 'both', title: 'Both', status: 'done' })])
    await say('reopen "Both"')
    expect(of('both').status).toBe('open')
  })

  it('a plural reopen with a day pin is never a capture', () => {
    expect(parseCommand('reopen all of them on Monday', WED)).toEqual({
      kind: 'uncomplete',
      query: '@done-all',
      fromDayOffset: -2,
    })
  })

  it('other verbs and the to-do door keep their old plural readings', () => {
    expect(parseCommand('remove all of them', WED)).toEqual({
      kind: 'capture',
      title: 'remove',
    })
    expect(parseCommand('done with both', WED)).toEqual({ kind: 'complete', query: 'both' })
    const moved = parseCommand('move both to friday', WED)
    expect(moved).toMatchObject({ kind: 'move', query: 'both' })
    expect((moved as { toDayKey?: string }).toDayKey).toBe('2')
    expect(parseCommand('make it a to-do: reopen all of them', WED)).toEqual({
      kind: 'capture',
      title: 'reopen',
    })
  })

  it.each([
    ['un-complete spec review', { kind: 'uncomplete', query: 'spec review' }],
    ['mark spec review as not done', { kind: 'uncomplete', query: 'spec review' }],
    ['undo done on spec review', { kind: 'uncomplete', query: 'spec review' }],
  ])('the established reopen spelling "%s" is unchanged', (line, want) => {
    expect(parseCommand(line, WED)).toEqual(want)
  })
})
