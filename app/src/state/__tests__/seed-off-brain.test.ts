/* Task 108, through the REAL store: the sample week never reaches the brain.
   A fresh install seeds a demo week, with demo history in memory (seed- rows).
   With a brain on, none of it is sent: not by the connect backfill, the chat
   batcher, a task page or link, or a recall query. That holds while the
   profile is the untouched seed, with a seeded boot's backup offer open,
   declined, or with no backup at all. Once the owner makes the week theirs,
   what they do goes as before, and seed rows still never do; a restored
   backup's own history goes, without the seed rows it may carry.

   The brain is a stand-in that records every call. The desktop is faked at
   its seam (one backup file). Neutral fixtures; nothing touches the network. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainPage } from '../../adapters/brain/types'
import type { ChatMessage, MemoryEvent } from '../../domain/types'
import { isSeedRow } from '../../domain/seedRow'
import { dayKey } from '../../domain/time'
import {
  aiAdapterMock,
  clearTimersKeepClock,
  desktopMock,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

const h = vi.hoisted(() => ({
  /* every call the brain took, with what it carried */
  calls: [] as { m: string; arg: unknown }[],
  /* mew-backup.json on the desktop's disk */
  backup: null as string | null,
  /* every backup written over it (task 87) */
  written: [] as string[],
}))

vi.mock('../../adapters/storage', () => {
  const real = storageMock()
  return {
    ...real,
    createDexieStorage: () => {
      const db = real.createDexieStorage()
      return {
        ...db,
        /* a backup's tables come in whole, as the real import brings them */
        importJson: async (json: string) => {
          const { fakeDb } = await import('./storeHarness')
          const state = JSON.parse(json) as Record<string, { id: string }[]>
          for (const t of ['blocks', 'captures', 'chat', 'memory'] as const) {
            fakeDb[t].clear()
            for (const row of state[t] ?? []) fakeDb[t].set(row.id, row)
          }
          return { setAside: 0 }
        },
        exportJson: async () => '{"blocks":[],"memory":[]}',
      }
    },
  }
})
vi.mock('../../adapters/desktop', () => ({
  ...desktopMock(),
  isTauri: () => true,
  readBackup: async () => h.backup,
  hasBackup: async () => h.backup !== null,
  keepBackup: async () => 'Documents/MEW/mew-backup-kept-2026-06-10.json',
  backupPath: (file = 'mew-backup.json') => `Documents/MEW/${file}`,
  writeBackup: async (json: string) => void h.written.push(json),
}))
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => ({
  createGbrainHttp: () => {
    const rec =
      (m: string, out: unknown) =>
      async (arg?: unknown): Promise<never> => {
        h.calls.push({ m, arg })
        return out as never
      }
    return {
      ingest: rec('ingest', undefined),
      recall: rec('recall', []),
      links: rec('links', []),
      health: rec('health', true),
      listPrefs: rec('listPrefs', []),
      putRecord: rec('putRecord', undefined),
      listChanged: rec('listChanged', { pages: [], cursor: null }),
      getPage: rec('getPage', null),
      restorePage: rec('restorePage', undefined),
    }
  },
}))
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'
import { untouchedSeed } from '../seedPrint'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)
const run = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const chat = () => useMew.getState().chat
const offers = () => chat().filter((m: ChatMessage) => m.nudgeType === 'restore')

/* the calls that carry content: a page (with its timeline and links), a
   link read, a recall query */
const carried = () => h.calls.filter((c) => ['ingest', 'links', 'recall'].includes(c.m))
const pages = () =>
  h.calls.filter((c) => c.m === 'ingest').map((c) => JSON.stringify(c.arg as BrainPage))

/* the owner's backup: their own block, and history of their own plus a
   seed row their earlier install's demo week left in it */
const OWN_DAY = '2026-06-09'
const OWN: MemoryEvent = {
  id: 'e-own',
  ts: new Date(2026, 5, 9, 11).getTime(),
  kind: 'completed',
  dayKey: OWN_DAY,
  title: 'Planning from the disk',
  tag: 'work',
  startMin: 10 * 60,
  endMin: 11 * 60,
} as MemoryEvent
const OLD_DEMO: MemoryEvent = {
  ...OWN,
  id: 'seed-earlier-install',
  title: 'Demo pottery class',
} as MemoryEvent
const BACKUP = JSON.stringify({
  blocks: [
    {
      id: 'b-own',
      title: 'Planning from the disk',
      tag: 'work',
      dayKey: dayKey(WED),
      startMin: 14 * 60,
      endMin: 15 * 60,
      status: 'open',
    },
  ],
  captures: [],
  chat: [],
  memory: [OWN, OLD_DEMO],
})

/* a new install on the desktop with the brain on: the seed fills it */
async function seededBoot() {
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    settings: {
      sustenance: 'off',
      brainEnabled: true,
      brainUrl: 'http://brain.example.test:3131',
    } as never,
    pristine,
  })
  await useMew.getState().brainReady()
}
const quietMinutes = () => run(120_000) // the chat batcher's quiet minute, twice over

/* the demo week's history: the titles of the seed rows the boot wrote */
const demoTitles = () => [
  ...new Set(
    useMew
      .getState()
      .memory.filter(isSeedRow)
      .map((e) => e.title)
      .filter((t): t is string => !!t)
  ),
]

/* task 87: the tour and the two steps' "later", then the plan step's
   "later — an empty week" */
function laterEmptyWeek() {
  for (let i = 0; i < 3; i++) useMew.getState().advanceOnboarding()
  expect(useMew.getState().onboardingStep, 'the plan step').toBe('plan')
  useMew.getState().endOnboardingEmpty()
}
/* the week reads as the untouched seed */
const untouched = () => {
  const s = useMew.getState()
  return untouchedSeed(s.settings.seedPrint, s)
}

beforeEach(() => {
  vi.useFakeTimers()
  h.calls.length = 0
  h.backup = null
  h.written.length = 0
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('task 108: the sample week never reaches the brain', () => {
  it.each(['no backup on disk', 'its backup offer open', 'its backup offer declined'])(
    'a fresh seeded start with the brain on sends nothing of the sample week: %s',
    async (how) => {
      if (how !== 'no backup on disk') h.backup = BACKUP
      await seededBoot()
      await quietMinutes()
      /* the seed holds demo history the backfill would replay, and MEW has
         its own lines about the sample week */
      expect(demoTitles().length).toBeGreaterThan(0)
      expect(chat().some((m) => m.role === 'mew')).toBe(true)
      if (how === 'its backup offer declined') {
        useMew.getState().nudgeAction(offers()[0].id, 'decline')
        await quietMinutes()
      }
      expect(carried()).toEqual([])
    }
  )

  it("accepted: the restored backup's own history goes, and none of the seed rows", async () => {
    h.backup = BACKUP
    await seededBoot()
    await quietMinutes()
    const demo = demoTitles()
    useMew.getState().nudgeAction(offers()[0].id, 'accept')
    await settle((ms) => vi.advanceTimersByTime(ms))
    await quietMinutes()
    expect(useMew.getState().blocks.map((b) => b.title)).toEqual(['Planning from the disk'])
    expect(pages().some((p) => p.includes('Planning from the disk'))).toBe(true)
    for (const t of [...demo, 'Demo pottery class'])
      expect(pages().filter((p) => p.includes(t))).toEqual([])
  })

  it('a meeting on the sample week asks the brain nothing about its people', async () => {
    await seededBoot()
    await quietMinutes()
    /* the sample week's 1:1, ten minutes ahead: with the owner's own week,
       MEW reads the brain on the person before it */
    const meeting = useMew.getState().blocks.find((b) => /Dana/.test(b.title))!
    vi.setSystemTime(new Date(2026, 5, 12, 0, meeting.startMin - 10))
    useMew.getState().tick()
    await run(60_000)
    expect(carried()).toEqual([])
  })

  it("MEW's lines about the sample week stay out of the batch the owner's first message sends", async () => {
    await seededBoot()
    const sample = chat().filter((m) => m.role === 'mew')
    expect(sample.length).toBeGreaterThan(0)
    /* within the batcher's quiet minute, the owner's first message */
    await useMew.getState().speak('block 1h for spec review today at 15')
    await settle((ms) => vi.advanceTimersByTime(ms))
    await quietMinutes()
    const sent = pages()
    expect(sent.some((p) => /spec review/i.test(p))).toBe(true)
    for (const m of sample) expect(sent.filter((p) => p.includes(m.body.slice(0, 40)))).toEqual([])
  })

  it('once the owner adds a block and completes it, that completion goes, and no seed row with it', async () => {
    await seededBoot()
    await quietMinutes()
    const demo = demoTitles()
    await useMew.getState().speak('block 1h for spec review today at 15')
    await settle((ms) => vi.advanceTimersByTime(ms))
    const mine = useMew.getState().blocks.find((b) => /spec review/i.test(b.title))!
    useMew.getState().toggleComplete(mine.id)
    await quietMinutes()
    expect(pages().some((p) => /spec review/i.test(p))).toBe(true)
    /* the next start replays the recent history, the owner's only */
    clearTimersKeepClock()
    useMew.setState(pristine, true)
    await useMew.getState().hydrate()
    await useMew.getState().brainReady()
    await quietMinutes()
    for (const t of demo) expect(pages().filter((p) => p.includes(t))).toEqual([])
  })
})

/* Task 87: "later — an empty week" lets the demo go and leaves the week
   empty, and DS-1's two gates read that empty week as the untouched seed
   still: no backup is written over the one on disk while its offer is open,
   and the brain hears nothing. The owner's first block makes the week theirs,
   and both gates open. */
describe('task 87: the emptied week keeps the gates shut until the owner adds a block', () => {
  it('the backup gate: with the offer open, nothing is written over mew-backup.json', async () => {
    h.backup = BACKUP
    await seededBoot()
    await quietMinutes()
    expect(
      offers().filter((m) => !m.resolved),
      'the restore offer is open'
    ).toHaveLength(1)
    laterEmptyWeek()
    await quietMinutes()
    expect(useMew.getState().blocks, 'the week is empty').toEqual([])
    expect(untouched(), 'and reads as untouched').toBe(true)
    expect(
      offers().filter((m) => !m.resolved),
      'the offer stays open'
    ).toHaveLength(1)
    expect(h.written, 'no backup over the one on disk').toEqual([])
    expect(h.backup, 'which is as it was').toBe(BACKUP)

    await useMew.getState().speak('block 1h for spec review today at 15')
    await settle((ms) => vi.advanceTimersByTime(ms))
    await quietMinutes()
    expect(untouched(), 'the week is the owner’s').toBe(false)
    expect(useMew.getState().settings.seedPrint, 'the print goes').toBeUndefined()
    expect(h.written.length, 'and the backup is written').toBeGreaterThan(0)
  })

  it('the brain gate: the brain hears nothing of the empty week', async () => {
    await seededBoot()
    await quietMinutes()
    laterEmptyWeek()
    await quietMinutes()
    expect(useMew.getState().blocks, 'the week is empty').toEqual([])
    expect(untouched(), 'and reads as untouched').toBe(true)
    expect(carried(), 'not a page, a link or a recall').toEqual([])

    await useMew.getState().speak('block 1h for spec review today at 15')
    await settle((ms) => vi.advanceTimersByTime(ms))
    await quietMinutes()
    expect(untouched(), 'the week is the owner’s').toBe(false)
    expect(
      pages().some((p) => /spec review/i.test(p)),
      'and what they do goes'
    ).toBe(true)
  })
})
