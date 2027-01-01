/* PLANNER slice 6, the bundle budget: the day planner (domain/dayProposal.ts)
   runs once a morning and on propose_day, so it loads in its own chunk, the
   way the chip reply reader does. Hydrate starts the load and resolves once it
   is in (the one wait every boot shares); the morning pass waits for it and
   burns its once-a-day key only once it has run; an ask that arrives first is
   answered once it loads. Each store test takes a cold store module
   (vi.resetModules), so the planner starts unloaded whatever ran before.
   Fixtures use the neutral scenario. */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  notifyMock,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { addDaysKey, dayKey } from '../../domain/time'
import { CHAT_BOOT_PAGE } from '../../adapters/storage-port'
import type { Settings } from '../../domain/types'

const TUE = (h: number, m = 0) => new Date(2026, 5, 9, h, m) // Tuesday, June 9; the brief is 08:30
/** positive-voice.test.ts's regex (design section 1.9): a failed-load line
    is a tool result, so it says what to do in positive words */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i
const TODAY = '2026-06-09'

/** a fresh store module whose planner chunk has never loaded, at `at`, over
    an empty week with the default settings (meals on) */
async function coldStore(at: Date, hydrated: boolean, windowed = false) {
  vi.resetModules()
  if (windowed)
    vi.doMock('../../adapters/storage', () => {
      const real = storageMock()
      return {
        createDexieStorage: () => {
          const port = real.createDexieStorage()
          return {
            ...port,
            load: async () => ({
              ...(await port.load()),
              chat: fakeDb.chatAsc().slice(-CHAT_BOOT_PAGE),
              chatHasEarlier: fakeDb.chat.size > CHAT_BOOT_PAGE,
            }),
            loadChatOlderThan: async (ts: number) => fakeDb.chatAsc().filter((m) => m.ts < ts),
          }
        },
      }
    })
  const { useMew } = await import('../store')
  const pristine = useMew.getState()
  vi.setSystemTime(at)
  fakeDb.reset()
  fakeDb.settings = { ...pristine.settings }
  useMew.setState(
    {
      ...pristine,
      hydrated,
      lastTickDay: dayKey(at),
      nowMs: at.getTime(),
      lastActivityMs: at.getTime(),
    },
    true
  )
  const proposals = () =>
    useMew.getState().chat.filter((m) => m.choices?.some((c) => c.id === 'day-use'))
  return { useMew, proposals }
}

function closedNight(settings: Settings) {
  const yesterday = addDaysKey(TODAY, -1)
  fakeDb.blocks.set('letters', {
    id: 'letters',
    title: 'Letters',
    tag: 'work' as const,
    dayKey: yesterday,
    startMin: 21 * 60,
    endMin: 22 * 60,
    protected: false,
    status: 'open' as const,
    calendarRefs: [],
    estimateSource: 'user' as const,
  })
  fakeDb.settings = {
    ...settings,
    sustenance: 'off',
    nudgeLastFired: {
      'morning-brief': { ts: TUE(0).getTime() - 4 * 60_000, key: yesterday },
    },
  }
}

describe('PLANNER slice 6 — the day planner loads after first paint', () => {
  it('hydrate resolves with the planner in: a boot after the brief has its one proposal when hydrate returns', async () => {
    const { useMew, proposals } = await coldStore(TUE(8, 40), false)
    /* the chip reply reader warm, the planner cold: the race the suites
       booting their own store met, where hydrate's wait for the reader alone
       returned before the planner was in */
    await import('../../domain/replyPreview')
    await useMew.getState().hydrate()
    expect(useMew.getState().chat.some((m) => m.nudgeType === 'morning-brief')).toBe(true)
    expect(proposals()).toHaveLength(1)
    expect(useMew.getState().engine.lastFired['day-proposal']?.key).toBe(TODAY)
  })

  it('the morning pass waits for the planner, then posts the one proposal and burns the key', async () => {
    /* a hydrated session whose planner chunk has yet to arrive: the tick
       below is the first to ask for it */
    const { useMew, proposals } = await coldStore(TUE(8, 40), true)
    useMew.getState().tick()
    /* the brief is out; the planner is still loading, so the key waits too */
    expect(useMew.getState().chat.some((m) => m.nudgeType === 'morning-brief')).toBe(true)
    expect(proposals()).toHaveLength(0)
    expect(useMew.getState().engine.lastFired['day-proposal']).toBeUndefined()

    await vi.dynamicImportSettled()
    expect(proposals()).toHaveLength(1)
    expect(proposals()[0].body).toMatch(
      /^Today has room: .* free around your blocks\. A shape for today: lunch /
    )
    expect(useMew.getState().engine.lastFired['day-proposal']?.key).toBe(TODAY)

    /* and once a day still holds: the next tick adds none */
    useMew.getState().tick()
    await vi.dynamicImportSettled()
    expect(proposals()).toHaveLength(1)
  })

  it('an ask that arrives before the planner has loaded is answered once it loads', async () => {
    /* 08:00, before the brief: only the ask asks for the planner */
    const { useMew } = await coldStore(TUE(8, 0), true)
    const mewSaid = () =>
      useMew
        .getState()
        .chat.filter((m) => m.role === 'mew')
        .map((m) => m.body)
    const asked = useMew.getState().speak('plan my day')
    /* the ask is in; its answer waits for the planner */
    expect(mewSaid().some((b) => / is set: /.test(b))).toBe(false)
    await asked
    const set = mewSaid().filter((b) => /^Today is set: lunch /.test(b))
    expect(set).toHaveLength(1)
    expect(mewSaid().some((b) => /still loading/.test(b))).toBe(false)
    expect(useMew.getState().blocks.map((b) => b.title)).toContain('Lunch')
  })

  it('a planner chunk that fails to load leaves the day as it is, and the next ask loads it and sets the day', async () => {
    let failures = 1
    vi.doMock('../../domain/dayProposal', async (importOriginal) => {
      if (failures-- > 0) throw new Error('chunk load failed')
      return importOriginal()
    })
    try {
      const { useMew } = await coldStore(TUE(8, 0), true)
      const mewSaid = () =>
        useMew
          .getState()
          .chat.filter((m) => m.role === 'mew')
          .map((m) => m.body)
      await useMew.getState().speak('plan my day')
      /* lazy-load rule 7: what happened, that a reload brings it, and its
         one chip (task 84); the line written for a model stays off screen */
      const reload = useMew.getState().chat.at(-1)!
      expect([reload.nudgeType, reload.body, reload.actions?.map((a) => a.label)]).toEqual([
        'reload',
        'The day planner is one reload away: reloading MEW brings it, and today stays as it is.',
        ['reload MEW'],
      ])
      expect(reload.body).not.toMatch(NEGATION)
      expect(mewSaid().join('\n')).not.toContain('clickable chips')
      expect(useMew.getState().blocks).toEqual([])
      /* the loader: the failed load is forgotten, so this ask loads it afresh */
      await useMew.getState().speak('plan my day')
      expect(mewSaid().filter((b) => /^Today is set: lunch /.test(b))).toHaveLength(1)
      expect(useMew.getState().blocks.map((b) => b.title)).toContain('Lunch')
    } finally {
      vi.doUnmock('../../domain/dayProposal')
    }
  })

  it(
    'a closed-start carry-over posts when the failed planner load succeeds on retry, once',
    { repeats: 50 },
    async () => {
      let failures = 1
      let landed: Promise<unknown> | undefined
      vi.doMock('../../domain/dayProposal', async (importOriginal) => {
        if (failures-- > 0) throw new Error('chunk load failed')
        landed = importOriginal()
        return landed
      })
      try {
        const { useMew } = await coldStore(TUE(8, 31), false)
        closedNight(useMew.getState().settings)
        await useMew.getState().hydrate()
        expect(useMew.getState().queuedNudges.filter((m) => m.nudgeType === 'close-loop')).toEqual(
          []
        )

        useMew.getState().tick()
        await vi.waitFor(() => expect(landed).toBeDefined())
        await landed
        await vi.dynamicImportSettled()
        const offers = () => useMew.getState().chat.filter((m) => m.nudgeType === 'close-loop')
        const store = await import('../store')
        expect(
          offers().map((m) => m.payload),
          `the planner binding is ${store.dayPlanner ? 'set' : 'null'}`
        ).toEqual([{ blockId: 'letters', toDayKey: TODAY, toStartMin: 9 * 60 }])

        await useMew.getState().hydrate()
        expect(offers()).toHaveLength(1)
      } finally {
        vi.doUnmock('../../domain/dayProposal')
      }
    }
  )

  it('a carry-over card older than the start’s chat window still stops a duplicate', async () => {
    try {
      const { useMew } = await coldStore(TUE(8, 31), false, true)
      closedNight(useMew.getState().settings)
      fakeDb.chat.set('old-carry', {
        id: 'old-carry',
        role: 'nudge',
        body: "Letters isn't done — shall it live today at 9:00?",
        ts: TUE(0).getTime() - 4 * 60_000,
        nudgeType: 'close-loop',
        payload: { blockId: 'letters' },
        resolved: 'left open',
      })
      for (let i = 0; i < CHAT_BOOT_PAGE + 1; i++)
        fakeDb.chat.set(`line-${i}`, {
          id: `line-${i}`,
          role: 'mew',
          body: `A line ${i}`,
          ts: TUE(8, 0).getTime() + i,
        })
      await useMew.getState().hydrate()
      expect(useMew.getState().chatHasEarlier).toBe(true)
      expect(useMew.getState().chat.some((m) => m.id === 'old-carry')).toBe(false)
      expect(useMew.getState().queuedNudges.filter((m) => m.nudgeType === 'close-loop')).toEqual([])
      expect(useMew.getState().chat.filter((m) => m.nudgeType === 'close-loop')).toEqual([])
    } finally {
      vi.doUnmock('../../adapters/storage')
    }
  })

  it('a carry-over card tied with the oldest boot chat row still stops a duplicate', async () => {
    try {
      const { useMew } = await coldStore(TUE(8, 31), false, true)
      closedNight(useMew.getState().settings)
      const base = TUE(8, 0).getTime()
      const tied = base + 1
      fakeDb.chat.set('aaa-old-carry', {
        id: 'aaa-old-carry',
        role: 'nudge',
        body: "Letters isn't done — shall it live today at 9:00?",
        ts: tied,
        nudgeType: 'close-loop',
        payload: { blockId: 'letters' },
        resolved: 'left open',
      })
      for (let i = 0; i <= CHAT_BOOT_PAGE; i++)
        fakeDb.chat.set(`line-${i}`, {
          id: `line-${i}`,
          role: 'mew',
          body: `A line ${i}`,
          ts: base + i,
        })
      await useMew.getState().hydrate()
      expect(useMew.getState().chatHasEarlier).toBe(true)
      expect(useMew.getState().chat[0].ts).toBe(tied)
      expect(useMew.getState().chat.some((m) => m.id === 'aaa-old-carry')).toBe(false)
      expect(useMew.getState().queuedNudges.filter((m) => m.nudgeType === 'close-loop')).toEqual([])
      expect(useMew.getState().chat.filter((m) => m.nudgeType === 'close-loop')).toEqual([])
    } finally {
      vi.doUnmock('../../adapters/storage')
    }
  })

  it('the mover rides the planner chunk: with it out, a placement moves nothing and names what shares its time', async () => {
    vi.doMock('../../domain/dayProposal', () => {
      throw new Error('chunk load failed')
    })
    try {
      const { useMew } = await coldStore(TUE(8, 31), true)
      const lunch = {
        id: 'lunch',
        title: 'Lunch',
        tag: 'private' as const,
        dayKey: TODAY,
        startMin: 12 * 60,
        endMin: 12 * 60 + 45,
        protected: false,
        status: 'open' as const,
        calendarRefs: [],
        estimateSource: 'user' as const,
      }
      useMew.setState({ blocks: [lunch] })
      await useMew.getState().speak('block 1h for report today at 12:00')
      const s = useMew.getState()
      /* task 105's cut: the lunch stays where it is, and the receipt says so */
      expect(s.blocks.find((b) => b.id === 'lunch')).toMatchObject({ startMin: 12 * 60 })
      expect(s.blocks.find((b) => b.title === 'report')).toMatchObject({ startMin: 12 * 60 })
      const receipt = s.chat.filter((m) => m.role === 'mew').find((m) => /report/.test(m.body))
      expect(receipt?.body).toContain('Lunch still shares that time')
      expect(s.chat.some((m) => m.choices?.some((c) => c.id === 'drift-back'))).toBe(false)
      /* task 105 round 1 (lazy-load rule 7): the line names the overlap and
         that a reload brings the planner, with the "reload MEW" chip; it
         gives no reason the mover never weighed */
      const line =
        'Lunch and report share 12:00–12:45 for now. The day planner is one reload away: reloading MEW brings it, and Lunch stays as it is.'
      const reload = s.chat.find((m) => m.nudgeType === 'reload')
      expect(reload?.body).toBe(line)
      expect(reload?.actions?.map((a) => a.label)).toEqual(['reload MEW'])
      expect(line).not.toMatch(NEGATION)
      expect(s.chat.map((m) => m.body).join('\n')).not.toMatch(
        /nearby slots|options for that overlap/
      )
      expect(s.chat.some((m) => m.choices?.some((c) => c.id === 'keep'))).toBe(false)
    } finally {
      vi.doUnmock('../../domain/dayProposal')
    }
  })

  /* task 161 round 2 (Y2): the receipt with the planner out names the block, in the singular for one */
  it('with the planner out, a series move from a day on names the block and counts it', async () => {
    vi.doMock('../../domain/dayProposal', () => {
      throw new Error('chunk load failed')
    })
    try {
      const { useMew } = await coldStore(TUE(8, 31), true)
      const gym = (id: string, dayKey: string) => ({
        id,
        title: 'Gym session',
        tag: 'health' as const,
        dayKey,
        startMin: 18 * 60,
        endMin: 19 * 60,
        protected: false,
        status: 'open' as const,
        calendarRefs: [],
        estimateSource: 'user' as const,
        recurringBlockId: 'gym-s',
        rrule: { freq: 'WEEKLY' as const, interval: 1, byday: ['TH' as const] },
      })
      useMew.setState({ blocks: [gym('g1', '2026-06-04'), gym('g2', '2026-06-11')] })
      await useMew.getState().speak('move gym on thursday to 20:00 from now on')
      const said = useMew
        .getState()
        .chat.filter((m) => m.role === 'mew')
        .at(-1)
      expect(said?.body).toBe('Moved — Gym session to 20:00: 1 block.')
    } finally {
      vi.doUnmock('../../domain/dayProposal')
    }
  })

  /* task 101 round 3 (reviewer-mem's M3): the bend's words live in main */
  it("with the planner out, a time past the day's end still says its bend", async () => {
    vi.doMock('../../domain/dayProposal', () => {
      throw new Error('chunk load failed')
    })
    try {
      const { useMew } = await coldStore(TUE(8, 31), true)
      const end = useMew.getState().settings.plannableHours?.endMin ?? 22 * 60
      const h = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`
      await useMew.getState().speak(`block 2h for paperwork today at ${h(end - 30)}`)
      const receipt = useMew
        .getState()
        .chat.filter((m) => m.role === 'mew')
        .find((m) => /paperwork/.test(m.body))
      expect(receipt?.body).toContain(`runs 1h 30m past your usual ${h(end)}`)
    } finally {
      vi.doUnmock('../../domain/dayProposal')
    }
  })

  it('with the planner out, a plain work stop the owner taught still says its bend (task 101)', async () => {
    vi.doMock('../../domain/dayProposal', () => {
      throw new Error('chunk load failed')
    })
    try {
      const { useMew } = await coldStore(TUE(8, 31), true)
      useMew.setState({
        memory: [
          {
            id: 'stop',
            ts: TUE(8).getTime(),
            kind: 'preference',
            dayKey: TODAY,
            pref: {
              kind: 'time-default',
              match: 'work stop',
              value: 'starts 16:45',
              stated: 'work stop starts 16:45',
            },
          },
        ],
      })
      await useMew.getState().speak('block report at 17:00 friday')
      const receipt = useMew
        .getState()
        .chat.filter((m) => m.role === 'mew')
        .find((m) => /report/.test(m.body))
      expect(receipt?.body).toContain('after your 16:45 stop')
    } finally {
      vi.doUnmock('../../domain/dayProposal')
    }
  })

  it("a drag's one message rides the planner chunk: with it out, the drag still says its move and offers the way back", async () => {
    vi.doMock('../../domain/dayProposal', () => {
      throw new Error('chunk load failed')
    })
    try {
      const { useMew } = await coldStore(TUE(14), true)
      const at = (h: number, m = 0) => h * 60 + m
      const base = {
        dayKey: TODAY,
        status: 'open' as const,
        calendarRefs: [],
        estimateSource: 'user' as const,
      }
      useMew.setState({
        blocks: [
          {
            ...base,
            id: 'walk',
            title: 'Walk',
            tag: 'health',
            startMin: at(16),
            endMin: at(17),
            protected: false,
          },
          {
            ...base,
            id: 'call',
            title: 'Client call',
            tag: 'work',
            startMin: at(17),
            endMin: at(18),
            protected: true,
          },
        ],
      })
      const from = useMew.getState().chat.length
      expect(useMew.getState().dragMove('walk', TODAY, at(17, 5))).toBe('moved')
      await vi.dynamicImportSettled()
      const said = useMew
        .getState()
        .chat.slice(from)
        .filter((m) => m.role === 'mew')
      /* the one message is the chunk's (domain/mover.ts); with it out, the
         drag's receipt and its way back post as two lines, the way a typed
         move's do, and the tap still puts it back */
      expect(said).toHaveLength(2)
      expect(said[0].body).toMatch(/^Moved — Walk now lives today at 17:05/)
      expect(said[0].body).toContain('Putting it back at 16:00 is one tap away on screen.')
      expect(said[1].choices?.map((c) => c.label)).toEqual(['put it back', 'keep it here'])
      expect(useMew.getState().blocks.find((b) => b.id === 'walk')).toMatchObject({
        startMin: at(17, 5),
      })
      await useMew.getState().pickChoice(said[1].id, 'back')
      expect(useMew.getState().blocks.find((b) => b.id === 'walk')).toMatchObject({
        startMin: at(16),
      })
    } finally {
      vi.doUnmock('../../domain/dayProposal')
    }
  })

  /* task 96 (D-m2): the braindump's tasks go in before the reload line */
  it('a braindump while the planner chunk fails still lands each task or keeps it in the inbox', async () => {
    let failures = 1
    /* the load the mock lets through, read in full */
    let landed: Promise<unknown> | undefined
    vi.doMock('../../domain/dayProposal', async (importOriginal) => {
      if (failures-- > 0) throw new Error('chunk load failed')
      landed = importOriginal()
      return landed
    })
    try {
      const { useMew } = await coldStore(TUE(8, 0), true)
      await useMew.getState().speak('plan my day: paperwork 1h, call the bank')
      /* the planner's next load (the mock lets it through) lands inside this
         test, so the next one starts with nothing of it in flight: the real
         module it reads in can still be on its way once the import settles,
         so this waits for that too */
      await vi.dynamicImportSettled()
      await vi.waitFor(() =>
        expect(landed, 'the braindump asks for the planner again').toBeDefined()
      )
      await landed
      await vi.dynamicImportSettled()
      const said = useMew
        .getState()
        .chat.filter((m) => m.role === 'mew')
        .map((m) => m.body)
      /* task 84: the planner's line carries the "reload MEW" chip; the
         tasks' own line follows it */
      const reload = useMew.getState().chat.findLast((m) => m.nudgeType === 'reload')
      expect(reload, 'the planner line carries the reload chip').toBeDefined()
      expect(reload!.body).toBe(
        'The day planner is one reload away: reloading MEW brings it; meanwhile each task you named goes in on its own.'
      )
      expect(reload!.actions?.map((a) => a.label)).toEqual(['reload MEW'])
      expect(reload!.body).not.toMatch(NEGATION)
      expect(said.at(-1)).toMatch(/"undo that" takes all of it back in one step\.$/)
      expect(said.at(-1)).not.toMatch(NEGATION)
      const titles = [
        ...useMew.getState().blocks.map((b) => b.title.toLowerCase()),
        ...useMew.getState().captures.map((c) => c.title.toLowerCase()),
      ]
      expect(titles).toEqual(expect.arrayContaining(['paperwork', 'call the bank']))
    } finally {
      vi.doUnmock('../../domain/dayProposal')
    }
  })

  it('a stale day chip tapped after a boot whose planner failed to load says so, and the week stays as it is', async () => {
    /* this morning's proposal, posted by a session whose planner loaded */
    const first = await coldStore(TUE(8, 40), true)
    first.useMew.getState().tick()
    await vi.dynamicImportSettled()
    const [proposal] = first.proposals()
    expect(proposal).toBeDefined()
    vi.doMock('../../domain/dayProposal', () => {
      throw new Error('chunk load failed')
    })
    try {
      /* a reload: the chat comes back, report now sits on lunch, and
         this boot's planner chunk fails */
      const { useMew } = await coldStore(TUE(9, 0), true)
      const report = {
        id: 'pw',
        title: 'Paperwork',
        tag: 'work' as const,
        dayKey: TODAY,
        startMin: 12 * 60,
        endMin: 13 * 60,
        protected: false,
        status: 'open' as const,
        calendarRefs: [],
        estimateSource: 'user' as const,
      }
      useMew.setState({ chat: [proposal], blocks: [report] })
      await useMew.getState().pickChoice(proposal.id, 'day-use')
      /* task 84: the line carries the "reload MEW" chip */
      const reload = useMew.getState().chat.at(-1)!
      expect(reload.body).toBe(
        'Today changed since this shape was drawn. The day planner is one reload away: reloading MEW brings it, and today stays as it is.'
      )
      expect(reload.actions?.map((a) => a.label)).toEqual(['reload MEW'])
      expect(reload.body).not.toMatch(NEGATION)
      expect(useMew.getState().blocks).toEqual([report])
    } finally {
      vi.doUnmock('../../domain/dayProposal')
    }
  })

  it('a removal while the planner chunk is out says how many it removed (task 132)', async () => {
    vi.doMock('../../domain/dayProposal', () => {
      throw new Error('chunk load failed')
    })
    try {
      const { useMew } = await coldStore(TUE(9, 0), true)
      const paperwork = {
        id: 'pw',
        title: 'Paperwork',
        tag: 'work' as const,
        dayKey: TODAY,
        startMin: 14 * 60,
        endMin: 15 * 60,
        protected: false,
        status: 'open' as const,
        calendarRefs: [],
        estimateSource: 'user' as const,
      }
      useMew.setState({ blocks: [paperwork] })
      /* a scope word with a day that holds a one-off: it stays, said short */
      await useMew.getState().speak('remove paperwork today across the whole series')
      expect(
        useMew
          .getState()
          .chat.filter((m) => m.role === 'mew')
          .at(-1)!.body
      ).toBe('That one is a one-off, so everything stays as it is.')
      expect(useMew.getState().blocks).toEqual([paperwork])
      await useMew.getState().speak('remove paperwork')
      const said = useMew.getState().chat.filter((m) => m.role === 'mew')
      expect(said.at(-1)!.body).toBe('Removed — 1 block.')
      expect(useMew.getState().blocks).toEqual([])
    } finally {
      vi.doUnmock('../../domain/dayProposal')
    }
  })

  it('while the planner chunk is out, "does my week fit?" says the reload line, and an over-full ask still lands with its other option (task 101)', async () => {
    vi.doMock('../../domain/dayProposal', () => {
      throw new Error('chunk load failed')
    })
    try {
      const { useMew } = await coldStore(TUE(21, 50), true)
      const mewSaid = () => useMew.getState().chat.filter((m) => m.role === 'mew')
      await useMew.getState().speak('does my week fit?')
      const line = mewSaid().at(-1)!.body
      expect(line).toBe(
        'The day planner is one reload away: reloading MEW brings it, and your week stays as it is.'
      )
      expect(line).not.toMatch(NEGATION)
      /* the main-bundle order: the nearest day with room, tonight one tap away */
      await useMew.getState().speak('block 2h for writing today')
      const writing = useMew.getState().blocks.filter((b) => b.title === 'writing')
      expect(writing.map((b) => b.dayKey)).toEqual(['2026-06-10'])
      expect(mewSaid().some((m) => /is the other option/.test(m.body))).toBe(true)
    } finally {
      vi.doUnmock('../../domain/dayProposal')
    }
  })

  it('while the planner chunk is out: "this and following" says it short, and the which-block ask\'s "both" stays live until the chunk lands (task 138)', async () => {
    let fail = true
    vi.doMock('../../domain/dayProposal', async (importOriginal) => {
      if (fail) throw new Error('chunk load failed')
      return importOriginal()
    })
    try {
      const { useMew } = await coldStore(TUE(9, 0), true)
      const block = (id: string, title: string, dayKey: string, startMin: number) => ({
        id,
        title,
        tag: 'health' as const,
        dayKey,
        startMin,
        endMin: startMin + 60,
        protected: false,
        status: 'open' as const,
        calendarRefs: [],
        estimateSource: 'user' as const,
      })
      const lunches = [block('l1', 'Lunch', TODAY, 12 * 60), block('l2', 'Lunch', TODAY, 13 * 60)]
      const gym = ['2026-06-11', '2026-06-18', '2026-06-25'].map((k, i) => ({
        ...block(`gym-${i}`, 'Gym', k, 18 * 60),
        recurringBlockId: 'gym',
      }))
      useMew.setState({ blocks: [...lunches, ...gym] })
      /* task 84: the planner's reload line is a "reload MEW" nudge */
      const said = () =>
        useMew
          .getState()
          .chat.filter((m) => m.role === 'mew' || m.nudgeType === 'reload')
          .at(-1)!.body
      const reloadChip = () =>
        useMew
          .getState()
          .chat.at(-1)!
          .actions?.map((a) => a.label)
      const lunch = () => useMew.getState().blocks.filter((b) => b.title === 'Lunch')
      /* a series from Thursday on comes off, and the receipt says it short */
      await useMew.getState().speak('remove gym on thursday this and following')
      expect(said()).toBe('Removed — that one and the ones after it.')
      expect(said()).not.toMatch(NEGATION)
      expect(useMew.getState().blocks.filter((b) => b.title === 'Gym')).toEqual([])
      /* "both" reads which blocks through the chunk: its tap tries the load,
         and while it fails, the reload line, the week as it is, the chip live */
      await useMew.getState().speak('remove lunch')
      const ask = useMew.getState().chat.findLast((m) => m.choices?.length)!
      const both = ask.choices!.at(-1)!
      await useMew.getState().pickChoice(ask.id, both.id)
      expect(said()).toBe(
        'The day planner is one reload away: reloading MEW brings it, and the week stays as it is.'
      )
      expect(reloadChip()).toEqual(['reload MEW'])
      expect(said()).not.toMatch(NEGATION)
      expect(lunch()).toEqual(lunches)
      expect(
        useMew
          .getState()
          .chat.find((m) => m.id === ask.id)!
          .choices!.some((c) => c.picked)
      ).toBe(false)
      /* once the chunk can land, the same tap loads it and takes the two */
      fail = false
      await useMew.getState().pickChoice(ask.id, both.id)
      expect(said()).toBe('Removed — Lunch (today 12:00), Lunch (today 13:00).')
      expect(lunch()).toEqual([])
    } finally {
      vi.doUnmock('../../domain/dayProposal')
    }
  })

  it('while the planner chunk is out, a series clash chip kept across a restart stays live until the chunk lands (task 142)', async () => {
    let fail = true
    vi.doMock('../../domain/dayProposal', async (importOriginal) => {
      if (fail) throw new Error('chunk load failed')
      return importOriginal()
    })
    try {
      const { useMew } = await coldStore(TUE(9, 0), true)
      const mondays = ['2026-06-15', '2026-06-22', '2026-06-29']
      const series = (id: string, title: string) =>
        mondays.map((dayKey, i) => ({
          id: `${id}-${i}`,
          title,
          tag: 'health' as const,
          dayKey,
          startMin: 18 * 60,
          endMin: 19 * 60,
          protected: false,
          status: 'open' as const,
          calendarRefs: [],
          estimateSource: 'user' as const,
          recurringBlockId: id,
        }))
      const gym = series('gym', 'Gym')
      const call = series('call', 'Team call')
      /* the offer as the last session left it in chat */
      const offer = {
        id: 'clash-offer',
        role: 'mew' as const,
        body: 'Gym shares 18:00–19:00 with Team call on 3 days. Mondays at 19:00 is free on all of them.',
        ts: TUE(8, 50).getTime(),
        choices: [
          {
            id: 'series-clash-gym',
            label: 'Mondays at 19:00',
            reply: 'move gym to 19:00 on those days',
          },
          { id: 'keep', label: 'keep them', reply: 'ok, keep them as they are' },
        ],
      }
      useMew.setState({ blocks: [...gym, ...call], chat: [offer] })
      /* task 84: the planner's reload line is a "reload MEW" nudge */
      const said = () =>
        useMew
          .getState()
          .chat.filter((m) => m.role === 'mew' || m.nudgeType === 'reload')
          .at(-1)!.body
      const reloadChip = () =>
        useMew
          .getState()
          .chat.at(-1)!
          .actions?.map((a) => a.label)
      const gymAt = () =>
        useMew
          .getState()
          .blocks.filter((b) => b.recurringBlockId === 'gym')
          .map((b) => b.startMin)
      const chip = () =>
        useMew
          .getState()
          .chat.find((m) => m.id === offer.id)!
          .choices!.find((c) => c.id === 'series-clash-gym')!
      /* the tap tries the load; while it fails, the reload line, the week as
         it is, and the chip live */
      await useMew.getState().pickChoice(offer.id, 'series-clash-gym')
      expect(said()).toBe(
        'The day planner is one reload away: reloading MEW brings it, and the week stays as it is.'
      )
      expect(reloadChip()).toEqual(['reload MEW'])
      expect(gymAt()).toEqual([18 * 60, 18 * 60, 18 * 60])
      expect(chip().picked).toBeFalsy()
      /* once the chunk can land, the same tap loads it and moves the series */
      fail = false
      await useMew.getState().pickChoice(offer.id, 'series-clash-gym')
      expect(said()).toMatch(/^Moved — Gym to 19:00–20:00/)
      expect(gymAt()).toEqual([19 * 60, 19 * 60, 19 * 60])
      expect(chip().picked).toBe(true)
    } finally {
      vi.doUnmock('../../domain/dayProposal')
    }
  })

  it("while the planner chunk is out, a way back's tap waits for it, then puts back the slot and keeps the rename (task 170)", async () => {
    let fail = true
    vi.doMock('../../domain/dayProposal', async (importOriginal) => {
      if (fail) throw new Error('chunk load failed')
      return importOriginal()
    })
    try {
      const { useMew } = await coldStore(TUE(9, 0), true)
      const lunch = {
        id: 'lunch',
        title: 'Lunch',
        tag: 'private' as const,
        dayKey: TODAY,
        startMin: 12 * 60,
        endMin: 12 * 60 + 45,
        protected: false,
        status: 'open' as const,
        calendarRefs: [],
        estimateSource: 'user' as const,
      }
      /* the drift moved Lunch to 13:00 and the owner renamed it since; the
         offer as the last session left it in chat */
      const live = { ...lunch, title: 'Team lunch', startMin: 13 * 60, endMin: 13 * 60 + 45 }
      const offer = {
        id: 'drift-offer',
        role: 'mew' as const,
        body: 'Moved Lunch to 13:00 to make room for report.',
        ts: TUE(8, 50).getTime(),
        choices: [
          {
            id: 'drift-back',
            label: 'put Lunch back',
            reply: 'put the Lunch back',
            appliesPreview: true,
            preview: {
              v: 1 as const,
              todayKey: TODAY,
              notes: [],
              ghosts: [
                {
                  kind: 'move' as const,
                  blockId: 'lunch',
                  title: 'Lunch',
                  tag: 'private' as const,
                  dayKey: TODAY,
                  startMin: 12 * 60,
                  endMin: 12 * 60 + 45,
                  from: { dayKey: TODAY, startMin: 13 * 60, endMin: 13 * 60 + 45 },
                  restores: lunch,
                },
              ],
            },
          },
        ],
      }
      useMew.setState({ blocks: [live], chat: [offer] })
      /* task 84: the planner's reload line is a "reload MEW" nudge */
      const said = () =>
        useMew
          .getState()
          .chat.filter((m) => m.role === 'mew' || m.nudgeType === 'reload')
          .at(-1)!.body
      const reloadChip = () =>
        useMew
          .getState()
          .chat.at(-1)!
          .actions?.map((a) => a.label)
      const chip = () =>
        useMew
          .getState()
          .chat.find((m) => m.id === offer.id)!
          .choices!.find((c) => c.id === 'drift-back')!
      /* the tap tries the load; while it fails, the reload line, the week as
         it is, and the chip live */
      await useMew.getState().pickChoice(offer.id, 'drift-back')
      expect(said()).toBe(
        'The day planner is one reload away: reloading MEW brings it, and the week stays as it is.'
      )
      expect(reloadChip()).toEqual(['reload MEW'])
      expect(useMew.getState().blocks).toEqual([live])
      expect(chip().picked).toBeFalsy()
      /* once the chunk can land, the same tap loads it: the slot goes back
         and the new name stays */
      fail = false
      await useMew.getState().pickChoice(offer.id, 'drift-back')
      expect(useMew.getState().blocks).toEqual([
        { ...live, startMin: 12 * 60, endMin: 12 * 60 + 45 },
      ])
      expect(said()).toBe(
        'Back where it was — Team lunch 12:00–12:45. Your changes since stay: its new name.'
      )
      expect(said()).not.toMatch(NEGATION)
    } finally {
      vi.doUnmock('../../domain/dayProposal')
    }
  })

  it('a series made while the planner chunk fails says its clash once a later load lands (task 132)', async () => {
    let fail = true
    vi.doMock('../../domain/dayProposal', async (importOriginal) => {
      if (fail) throw new Error('chunk load failed')
      return importOriginal()
    })
    try {
      const { useMew } = await coldStore(TUE(9, 0), true)
      const gym = ['2026-06-15', '2026-06-22', '2026-06-29', '2026-07-06'].map((dayKey, i) => ({
        id: `gym-${i}`,
        title: 'Gym',
        tag: 'health' as const,
        dayKey,
        startMin: 18 * 60,
        endMin: 19 * 60,
        protected: false,
        status: 'open' as const,
        calendarRefs: [],
        estimateSource: 'user' as const,
        recurringBlockId: 'gym',
      }))
      useMew.setState({ blocks: gym })
      useMew.getState().confirmTaskRule({
        match: 'stretch',
        tag: 'health',
        rrule: { freq: 'DAILY', interval: 1 },
        stated: 'stretch every day',
      })
      const clash = () =>
        useMew.getState().chat.filter((m) => /shares 18:00–19:00 with Gym on 4 days/.test(m.body))
      await useMew.getState().speak('block stretch at 18:00 tomorrow')
      await vi.dynamicImportSettled()
      expect(useMew.getState().blocks.filter((b) => b.title === 'stretch').length).toBeGreaterThan(
        300
      )
      expect(clash()).toEqual([])
      /* the next planner ask loads the chunk, and the line it waited for follows */
      fail = false
      await useMew.getState().speak('propose tomorrow')
      await vi.dynamicImportSettled()
      expect(clash()).toHaveLength(1)
      expect(clash()[0].choices!.map((c) => c.label)).toEqual(['Mondays at 19:00', 'keep them'])
    } finally {
      vi.doUnmock('../../domain/dayProposal')
    }
  })

  it('no source file binds a value from the planner: the store reaches it through import() alone', () => {
    const SRC = path.resolve(__dirname, '../..')
    const PLANNER = path.join(SRC, 'domain/dayProposal')
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const full = path.join(dir, name)
        if (statSync(full).isDirectory()) return name === '__tests__' ? [] : files(full)
        return /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) ? [full] : []
      })
    const eager: string[] = []
    for (const file of files(SRC)) {
      const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
      for (const st of sf.statements) {
        if (!ts.isImportDeclaration(st) && !ts.isExportDeclaration(st)) continue
        const spec = st.moduleSpecifier
        if (!spec || !ts.isStringLiteral(spec) || !spec.text.startsWith('.')) continue
        if (path.resolve(path.dirname(file), spec.text).replace(/\.tsx?$/, '') !== PLANNER) continue
        const typeOnly = ts.isImportDeclaration(st)
          ? st.importClause?.isTypeOnly === true
          : st.isTypeOnly
        if (!typeOnly) eager.push(`${path.relative(SRC, file)}: ${st.getText(sf)}`)
      }
    }
    expect(eager).toEqual([])
    /* a source walk: under v8 coverage (the desktop workflow's coverage job) this row took
       2,215 ms in run 53035824599 and 4,117 ms in run 53039154253. The run varies about
       2.2x between runners, so 30 s is about 7.3x the slower one */
  }, 30_000)
})
