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

/* the brain, as a spy: each page it is sent, with its timeline lines */
const spy = vi.hoisted(() => ({ pages: [] as { slug: string; tags: string[]; text: string }[] }))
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
      spy.pages.push({ slug: page.slug, tags: page.tags ?? [], text })
      return true
    },
    recall: async () => [],
    health: async () => true,
    getPage: async () => null,
    listPrefs: async () => [],
    links: async () => [],
  }),
}))

import { useMew } from '../store'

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
    const timeline = spy.pages
      .filter((p) => p.text.includes(`week/${TODAY}:`))
      .map((p) => p.text.split('\n').find((l) => l.startsWith(`week/${TODAY}:`)))
    expect(timeline).toEqual([
      `week/${TODAY}: 9:40 completed — Spec review (60m, deep)`,
      `week/${TODAY}: 9:40 reopened — Spec review (60m, deep)`,
    ])
    const last = spy.pages.at(-1)!
    expect(last.tags).toContain('reopened')
    expect(last.text).toMatch(/^# Spec review\n\nlast: reopened on 2026-06-10/)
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
