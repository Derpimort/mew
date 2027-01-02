/* PERF 10 (task 123): a start reads its tables in one round. The load says
   whether older chat waits from its own read (one row past the boot
   window), so the start counts no chat after it; a load that does not say
   (the desktop's core store) is counted as before, which scenarios.test.ts
   pins. The real store over the real Dexie on fake-indexeddb.

   Claims: a start asks no count, with more chat than the window and with
   exactly the window. The last test logs a start on a long chat as it is
   and as before (the load's word taken away, so the start counts), in
   turn, on this runner; nothing asserts a time. Neutral fixtures. */

import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatMessage } from '../../domain/types'
import { DEFAULT_SETTINGS } from '../../domain/types'
import { dayKey } from '../../domain/time'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fenceLost,
  fencePerTest,
  notifyMock,
  suiteClockPerTest,
} from './storeHarness'

vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

/* the start's counts of chat, as it asks for them; and, for the timing's
   "as before", a load whose word on older chat is taken away */
const counted = vi.hoisted(() => ({ n: 0, unsaid: false }))
vi.mock('../../adapters/storage', async (orig) => {
  const real = await orig<typeof import('../../adapters/storage')>()
  return {
    ...real,
    createDexieStorage: () => {
      const store = real.createDexieStorage()
      const count = store.countChat.bind(store)
      store.countChat = () => {
        counted.n++
        return count()
      }
      const load = store.load.bind(store)
      store.load = async () => {
        const loaded = await load()
        if (counted.unsaid) delete (loaded as { chatHasEarlier?: boolean }).chatHasEarlier
        return loaded
      }
      return fenceLost(store)
    },
  }
})

/* the profile's own rows (MEW's own lines carry other ids, some of them
   starting with m), and the ids the boot window should hold */
const ownIds = (chat: readonly ChatMessage[]) =>
  chat.flatMap((m) => (/^m\d{5}$/.test(m.id) ? [m.id] : []))
const ids = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, k) => `m${String(from + k).padStart(5, '0')}`)

const msg = (i: number): ChatMessage => ({
  id: `m${String(i).padStart(5, '0')}`,
  role: 'user',
  body: `line ${i}`,
  ts: Date.now() - 86_400_000 + i,
})

async function profile(rows: number) {
  const { MewDb } = await import('../../adapters/storage')
  const db = new MewDb()
  await db.kv.put({ key: 'settings', value: { ...DEFAULT_SETTINGS, mewName: 'Pixie' } })
  await db.blocks.put({
    id: 'b1',
    title: 'Draft notes',
    tag: 'work',
    dayKey: dayKey(new Date()),
    startMin: 600,
    endMin: 660,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
  })
  await db.chat.bulkPut(Array.from({ length: rows }, (_, i) => msg(i)))
  db.close()
}

/** A start; `ms` is how long its hydrate took. */
async function start() {
  vi.resetModules()
  counted.n = 0
  const { useMew } = await import('../store')
  const { CHAT_BOOT_PAGE } = await import('../../adapters/storage')
  const at = Date.now()
  useMew.setState({ lastTickDay: dayKey(new Date(at)), nowMs: at, lastActivityMs: at })
  const t = performance.now()
  await useMew.getState().hydrate()
  const ms = performance.now() - t
  return { s: useMew.getState(), page: CHAT_BOOT_PAGE, ms }
}

fencePerTest()
/* task 134: real timers and the real database, Date from the suite clock */
suiteClockPerTest()
beforeEach(async () => {
  counted.unsaid = false
  await new Promise<void>((done) => {
    const req = indexedDB.deleteDatabase('mew')
    req.onsuccess = req.onerror = req.onblocked = () => done()
  })
})

describe('PERF 10: a start knows whether older chat waits without counting it', () => {
  it('a profile with more chat than the window: the flag is up, and no count is asked', async () => {
    await profile(205)
    const { s, page } = await start()
    expect(page).toBe(200)
    expect(ownIds(s.chat), 'the premise: the newest 200 rows').toEqual(ids(5, 205))
    expect(s.chatHasEarlier).toBe(true)
    expect(counted.n).toBe(0)
  })

  it('a profile whose chat fits the window: the flag is down, and no count is asked', async () => {
    await profile(200)
    const { s } = await start()
    expect(ownIds(s.chat), 'the premise: all 200 rows').toEqual(ids(0, 200))
    expect(s.chatHasEarlier).toBe(false)
    expect(counted.n).toBe(0)
  })

  it('logs a start on a long chat as it is and as before (no time asserted)', async () => {
    await profile(3000)
    const median = (ms: number[]) => [...ms].sort((a, b) => a - b)[ms.length >> 1].toFixed(2)
    const runs = { is: [] as number[], before: [] as number[], counts: [] as number[] }
    for (let i = 0; i < 9; i++) {
      for (const before of [true, false]) {
        counted.unsaid = before
        const { s, ms } = await start()
        expect(s.chatHasEarlier).toBe(true)
        if (i < 2) continue
        ;(before ? runs.before : runs.is).push(ms)
        if (before) runs.counts.push(counted.n)
      }
    }
    console.log(
      `PERF10 start (3,000 chat rows, the window 200): a start ${median(runs.is)} ms as it is, ${median(runs.before)} ms as before (the load's word taken away, ${Math.max(...runs.counts)} count each) (median of 7, in turn, this CI runner)`
    )
    expect(runs.is).toHaveLength(7)
  }, 120_000)
})
