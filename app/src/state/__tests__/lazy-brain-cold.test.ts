/* PERF 2, the brain stack's cold path (lazy-load-rule.md §5). The gbrain port
   and the page builders (adapters/brain/brainStack.ts) load on first brain
   use; with the brain on at start, hydrate starts them. Each test starts with
   a fresh module registry, so the chunk is cold while the store hydrates (the
   reply reader and the day planner, which hydrate awaits, load as usual).
   Every case awaits the action it drives, or the pages it sends; none waits
   a fixed time. The brain is a spy that records each call in order (a brain
   MEW never moved its records into); nothing touches the network. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aiAdapterMock, desktopMock, fakeDb, notifyMock, storageMock } from './storeHarness'
import type { PrefPayload } from '../../adapters/brain/types'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

/* the brain, as a spy: every call that reaches it, in order */
const spy = vi.hoisted(() => ({
  calls: [] as string[],
  pages: [] as { slug: string; text: string }[],
}))
vi.mock('../../adapters/brain/gbrainHttp', () => ({
  createGbrainHttp: () => ({
    ingest: async (page: { slug: string; body?: string; timeline?: { summary: string }[] }) => {
      spy.calls.push(`ingest ${page.slug}`)
      /* what the page says: its body and its timeline lines */
      const text = [page.body ?? '', ...(page.timeline ?? []).map((t) => t.summary)].join('\n')
      spy.pages.push({ slug: page.slug, text })
    },
    recall: async (q: string) => {
      spy.calls.push('recall')
      return [`· the deck review moved to Thursday (asked: ${q})`]
    },
    health: async () => true,
    /* no mew/meta page: a rule told with the record switch off goes as its
       older page (task 72) */
    getPage: async () => null,
    listPrefs: async () => {
      spy.calls.push('listPrefs')
      return []
    },
    links: async () => [],
  }),
}))

import type { Block, MemoryEvent } from '../../domain/types'
import { BRAIN_LANDED, NOT_LOADED } from '../firstUse'
import { RETRY_PAUSE_MS } from '../lazyBrain'

/* the positive-voice ratchet's negation pattern (positive-voice.test.ts) */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i

/* the chunk, counted, with a switch that makes its next load fail the way a
   browser fails to fetch a chunk while offline, and one that holds it on its
   way until the test lets it land. Registered per test (doMock, after
   resetModules), so each test's first import runs it afresh. */
const chunk = { loads: 0, failNext: false, held: null as Promise<void> | null }
const countedChunk = async (importOriginal: () => Promise<unknown>) => {
  chunk.loads++
  if (chunk.failNext) {
    chunk.failNext = false
    throw new TypeError('Failed to fetch dynamically imported module')
  }
  if (chunk.held) await chunk.held
  return importOriginal()
}

type Store = typeof import('../store')
let useMew: Store['useMew']
let mewBrainMissed: Store['mewBrainMissed']
const st = () => useMew.getState()

const AT = new Date(2026, 5, 9, 9, 40) // Tuesday, June 9
const TODAY = '2026-06-09'

const deck: Block = {
  id: 'deck',
  title: 'Deck review',
  tag: 'work',
  dayKey: TODAY,
  startMin: 600,
  endMin: 660,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}

const rule = (match: string, value: string): PrefPayload => ({
  kind: 'time-default',
  match,
  value,
  stated: `${match} ${value}`,
})

/* the owner's recent history: two finished blocks a brain's backfill offers */
const finished = (id: string, title: string, day: number, hour: number): MemoryEvent =>
  ({
    id,
    ts: new Date(2026, 5, day, hour).getTime(),
    kind: 'completed',
    dayKey: `2026-06-0${day}`,
    title,
    tag: 'work',
    startMin: (hour - 1) * 60,
    endMin: hour * 60,
  }) as MemoryEvent
const HISTORY = [
  finished('e-plan', 'Quarterly planning', 5, 11),
  finished('e-spec', 'Spec walkthrough', 8, 15),
]

/** A returning profile (one stored block, and `history`); `brain` turns a
    brain on in its saved settings, so hydrate meets it. */
async function returning(brain = false, history: MemoryEvent[] = []) {
  fakeDb.reset()
  fakeDb.blocks.set(deck.id, deck)
  for (const e of history) fakeDb.memory.set(e.id, e)
  if (brain)
    fakeDb.settings = {
      ...st().settings,
      brainEnabled: true,
      brainUrl: 'http://127.0.0.1:4242',
    }
  await st().hydrate()
}

beforeEach(async () => {
  vi.setSystemTime(AT)
  vi.resetModules()
  vi.doMock('../../adapters/brain/brainStack', countedChunk)
  chunk.loads = 0
  chunk.failNext = false
  chunk.held = null
  spy.calls = []
  spy.pages = []
  ;({ useMew, mewBrainMissed } = await import('../store'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PERF 2 — the brain stack, cold', () => {
  it('a brain-off profile never requests the brain chunk', async () => {
    await returning()
    st().toggleComplete(deck.id)
    await st().speak('add a 30m walk today at 15')
    st().saveStandingPref(rule('gym', 'starts 07:00'))
    await st().queryBrain('what happened with the deck')
    await st().brainReady()
    st().tick()

    expect(chunk.loads).toBe(0)
    expect(spy.calls).toEqual([])
  })

  it('a brain on at start: hydrate resolves with the stack in and the calls it made answered', async () => {
    await returning(true)
    expect(chunk.loads).toBe(1)
    /* the rules' read hydrate made waited for the stack and ran */
    expect(spy.calls).toContain('listPrefs')
    /* the stack is in: the next write reaches the brain with no second load
       (the replay's later copy is check 6, task 108's) */
    st().saveStandingPref(rule('gym', 'starts 07:00'))
    const pages = () => spy.calls.filter((c) => c.startsWith('ingest'))
    await vi.waitFor(() => expect(pages().length).toBeGreaterThanOrEqual(1))
    expect(pages()[0]).toMatch(/gym/)
    expect(chunk.loads).toBe(1)
  })

  it('brain writes issued before the chunk loads arrive in the order they were made', async () => {
    await returning()
    st().updateSettings({ brainEnabled: true, brainUrl: 'http://127.0.0.1:4242' })
    st().saveStandingPref(rule('gym', 'starts 07:00'))
    st().saveStandingPref(rule('swim', 'starts 08:00'))
    st().saveStandingPref(rule('piano', 'starts 18:00'))
    expect(spy.calls.filter((c) => c.startsWith('ingest'))).toEqual([]) // on their way

    await st().brainReady()
    const pages = () => spy.calls.filter((c) => c.startsWith('ingest'))
    await vi.waitFor(() => expect(pages().length).toBeGreaterThanOrEqual(3))
    expect(chunk.loads).toBe(1)
    /* the three, once each and in order, ahead of any other page. The rules'
       read queued at switch-on lists none of them, so the replay sends each
       again afterwards (check 6 on #293, older than this PR): task 108 ends
       that, with a page already sent this session left unsent. */
    expect(
      pages()
        .slice(0, 3)
        .map((p) => /gym|swim|piano/.exec(p)?.[0])
    ).toEqual(['gym', 'swim', 'piano'])
  })

  it('chat turns told while the stack loads join one batch when it lands, in order', async () => {
    vi.useFakeTimers({ now: AT })
    await returning()
    let land!: () => void
    chunk.held = new Promise<void>((resolve) => (land = resolve))
    st().updateSettings({ brainEnabled: true, brainUrl: 'http://127.0.0.1:4242' })
    /* the turn is told at once; its reply waits on the brain's recall, which
       waits in the queue with the turn (the turn's own race bounds it) */
    const first = st().speak('add a 30m walk today at 15')
    expect(st().chat.some((m) => m.body === 'add a 30m walk today at 15')).toBe(true)
    expect(spy.calls).toEqual([]) // the stack is on its way

    land()
    await first
    await st().speak('add a 20m stretch today at 16')
    await vi.advanceTimersByTimeAsync(60_000) // the batch's quiet minute
    const weeks = spy.pages.filter((p) => p.slug.startsWith('week/')).map((p) => p.text)
    expect(weeks).toHaveLength(1) // both turns and the replies, one write
    expect(weeks[0].indexOf('30m walk')).toBeGreaterThan(-1)
    expect(weeks[0].indexOf('30m walk')).toBeLessThan(weeks[0].indexOf('20m stretch'))
    expect(chunk.loads).toBe(1)
  })

  it('an ask that arrives before the load is answered after it', async () => {
    await returning()
    st().updateSettings({ brainEnabled: true, brainUrl: 'http://127.0.0.1:4242' })
    const answer = st().queryBrain('what happened with the deck')
    expect(spy.calls).not.toContain('recall') // the stack is on its way

    expect(await answer).toContain('the deck review moved to Thursday')
    expect(chunk.loads).toBe(1)
  })

  it('a failed load says a reload brings the brain back; the loader retries on the next ask after the pause', async () => {
    await returning()
    chunk.failNext = true
    st().updateSettings({ brainEnabled: true, brainUrl: 'http://127.0.0.1:4242' })

    const reply = await st().queryBrain('what happened with the deck')
    expect(reply).toContain("I'm running on what I know on-device.")
    expect(reply).not.toMatch(/asking again/)
    /* the line and its one chip go to the chat (lazy-load rule 7) */
    const offers = st().chat.filter((m) => m.nudgeType === 'reload')
    expect(offers.map((m) => m.body)).toEqual([NOT_LOADED.brain])
    expect(offers[0].actions?.map((a) => a.label)).toEqual(['reload MEW'])
    expect(NOT_LOADED.brain).not.toMatch(NEGATION)
    expect(NOT_LOADED.brainRow).not.toMatch(NEGATION)
    expect(mewBrainMissed()).toBe(true)
    expect(spy.calls).toEqual([])

    /* within the pause, an ask answers from the device and fetches nothing */
    const soon = await st().queryBrain('what happened with the deck')
    expect(soon).toContain("I'm running on what I know on-device.")
    expect(chunk.loads).toBe(1)

    /* the loader itself still retries: an ask after the pause loads the stack */
    vi.setSystemTime(AT.getTime() + RETRY_PAUSE_MS)
    const again = await st().queryBrain('what happened with the deck')
    expect(chunk.loads).toBe(2)
    expect(again).toContain('the deck review moved to Thursday')
    expect(mewBrainMissed()).toBe(false)
  })

  /* the pages the backfill sent, by the history they carry */
  const offered = () =>
    HISTORY.map((e) => spy.pages.filter((p) => p.text.includes(e.title!)).length)

  it('the brain on while its chunk is cut off claims none of the history; when the stack lands, it goes once', async () => {
    await returning(false, HISTORY)
    chunk.failNext = true
    st().updateSettings({ brainEnabled: true, brainUrl: 'http://127.0.0.1:4242' })
    await st().brainReady()
    expect(mewBrainMissed()).toBe(true)
    /* the miss claimed nothing: the mark stands where it was, saved too */
    expect(st().settings.brainBackfillAt ?? {}).toEqual({})
    expect(fakeDb.settings?.brainBackfillAt ?? {}).toEqual({})
    expect(spy.pages).toEqual([])

    /* after the pause, the next brain use brings the stack, and the history
       goes once */
    vi.setSystemTime(AT.getTime() + RETRY_PAUSE_MS)
    await st().brainReady()
    await vi.waitFor(() => expect(offered()).toEqual([1, 1]))
    expect(Object.values(st().settings.brainBackfillAt ?? {})).toEqual([HISTORY[1].ts])
    await st().brainReady()
    st().updateSettings({ brainUrl: 'http://127.0.0.1:4242' })
    await st().brainReady()
    expect(offered()).toEqual([1, 1])
    expect(chunk.loads).toBe(2)
  })

  it('after a miss, "reload MEW" brings the stack and the history goes once', async () => {
    await returning(false, HISTORY)
    chunk.failNext = true
    st().updateSettings({ brainEnabled: true, brainUrl: 'http://127.0.0.1:4242' })
    await st().brainReady()
    expect(mewBrainMissed()).toBe(true)
    expect(fakeDb.settings?.brainBackfillAt ?? {}).toEqual({})

    /* the reload: a fresh page over the same storage */
    vi.resetModules()
    vi.doMock('../../adapters/brain/brainStack', countedChunk)
    ;({ useMew, mewBrainMissed } = await import('../store'))
    await st().hydrate()
    await vi.waitFor(() => expect(offered()).toEqual([1, 1]))
    expect(mewBrainMissed()).toBe(false)
    expect(Object.values(fakeDb.settings?.brainBackfillAt ?? {})).toEqual([HISTORY[1].ts])
  })

  /* finding B, round 2: thirty finished blocks of the owner's history, each
     with its own title, and the deck done while the stack is out */
  const THIRTY = Array.from({ length: 30 }, (_, i) =>
    finished(
      `h-${i}`,
      `Review ${String(i + 1).padStart(2, '0')}`,
      1 + (i % 8),
      8 + Math.floor(i / 8)
    )
  )
  const EVERY = [...THIRTY.map((e) => e.title!), deck.title]
  /* how many times each reached the brain, by its page's heading */
  const sentEach = () =>
    EVERY.map((t) => spy.pages.filter((p) => p.text.startsWith(`# ${t}\n`)).length)
  const ONCE = EVERY.map(() => 1)
  const mark = () => Object.values(fakeDb.settings?.brainBackfillAt ?? {})
  const doneTs = () => st().memory.find((e) => e.kind === 'completed' && e.title === deck.title)!.ts
  /* a fresh page over the same storage */
  async function reload() {
    vi.resetModules()
    vi.doMock('../../adapters/brain/brainStack', countedChunk)
    ;({ useMew, mewBrainMissed } = await import('../store'))
    await st().hydrate()
  }

  /** the brain on, its chunk cut off, and the deck done in the pause that
      follows; then the next brain use after the pause brings the stack */
  async function doneDuringMiss() {
    await returning(false, THIRTY)
    chunk.failNext = true
    st().updateSettings({ brainEnabled: true, brainUrl: 'http://127.0.0.1:4242' })
    await st().brainReady()
    expect(mewBrainMissed()).toBe(true)
    st().toggleComplete(deck.id)
    await st().brainReady()
    /* nothing went, so nothing is claimed: the mark stands where it was */
    expect(spy.pages).toEqual([])
    expect(mark()).toEqual([])

    vi.setSystemTime(AT.getTime() + RETRY_PAUSE_MS)
    await st().brainReady()
    await vi.waitFor(() => expect(sentEach()).toEqual(ONCE))
  }

  it('a block completed during a miss: when the stack lands, the 30 history events and the completion each reach the brain once, and the mark ends at the completion', async () => {
    await doneDuringMiss()
    expect(mark()).toEqual([doneTs()])
    expect(chunk.loads).toBe(2)
  })

  it('a block completed during a miss, the stack lands, then a reload: nothing is sent twice', async () => {
    await doneDuringMiss()
    await reload()
    await st().brainReady()
    expect(sentEach()).toEqual(ONCE)
    expect(mark()).toEqual([doneTs()])
  })

  it('a block completed while the stack is loading (not missed): sent once, with the history', async () => {
    await returning(false, THIRTY)
    let land!: () => void
    chunk.held = new Promise<void>((resolve) => (land = resolve))
    st().updateSettings({ brainEnabled: true, brainUrl: 'http://127.0.0.1:4242' })
    st().toggleComplete(deck.id)
    expect(spy.pages).toEqual([]) // the stack is on its way

    land()
    await st().brainReady()
    await vi.waitFor(() => expect(sentEach()).toEqual(ONCE))
    expect(mark()).toEqual([doneTs()])
    expect(chunk.loads).toBe(1)
  })

  it('a block completed while the stack is loading, then a reload before it lands: the next start sends it and the history once', async () => {
    await returning(false, THIRTY)
    chunk.held = new Promise<void>(() => {}) // this page's load never lands
    st().updateSettings({ brainEnabled: true, brainUrl: 'http://127.0.0.1:4242' })
    st().toggleComplete(deck.id)
    /* the load has asked for the chunk, which waits on the hold for good */
    await vi.waitFor(() => expect(chunk.loads).toBe(1))
    /* nothing went, so nothing is claimed */
    expect(mark()).toEqual([])

    chunk.held = null
    await reload()
    await vi.waitFor(() => expect(sentEach()).toEqual(ONCE))
    expect(mark()).toEqual([doneTs()])
  })

  it('a reload chip reads as answered once the stack lands after the pause', async () => {
    await returning()
    chunk.failNext = true
    st().updateSettings({ brainEnabled: true, brainUrl: 'http://127.0.0.1:4242' })
    await st().queryBrain('what happened with the deck')
    const offer = () => st().chat.find((m) => m.nudgeType === 'reload')!
    expect(offer()).toMatchObject({ body: NOT_LOADED.brain })
    expect(offer().resolved).toBeUndefined()

    vi.setSystemTime(AT.getTime() + RETRY_PAUSE_MS)
    await st().brainReady()
    expect(offer().resolved).toBe(BRAIN_LANDED)
    expect(fakeDb.chat.get(offer().id)).toMatchObject({ resolved: BRAIN_LANDED })
    expect(BRAIN_LANDED).not.toMatch(NEGATION)
  })

  it('a reload chip left open by an earlier start reads as answered once this start brings the stack', async () => {
    await returning()
    chunk.failNext = true
    st().updateSettings({ brainEnabled: true, brainUrl: 'http://127.0.0.1:4242' })
    await st().queryBrain('what happened with the deck')
    const id = st().chat.find((m) => m.nudgeType === 'reload')!.id
    expect(fakeDb.chat.get(id)).not.toHaveProperty('resolved')

    /* the owner reloads before the pause is out: the new start brings it */
    vi.resetModules()
    vi.doMock('../../adapters/brain/brainStack', countedChunk)
    ;({ useMew, mewBrainMissed } = await import('../store'))
    await st().hydrate()
    expect(st().chat.find((m) => m.id === id)?.resolved).toBe(BRAIN_LANDED)
    expect(fakeDb.chat.get(id)).toMatchObject({ resolved: BRAIN_LANDED })
  })
})
