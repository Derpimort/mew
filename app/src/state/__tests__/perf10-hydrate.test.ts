/* PERF 10 (task 123): a start reads its tables in one round. The load says
   whether older chat waits from its own read (one row past the boot
   window), so the start counts no chat after it; a load that does not say
   (the desktop's core store) is counted as before, which scenarios.test.ts
   pins. The real store over the real Dexie on fake-indexeddb. Neutral
   fixtures. */

import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatMessage } from '../../domain/types'
import { DEFAULT_SETTINGS } from '../../domain/types'
import { dayKey } from '../../domain/time'
import { aiAdapterMock, brainMock, desktopMock, notifyMock } from './storeHarness'

vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

/* the start's counts of chat, as it asks for them */
const counted = vi.hoisted(() => ({ n: 0 }))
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
      return store
    },
  }
})

const msg = (i: number): ChatMessage => ({
  id: `m${String(i).padStart(4, '0')}`,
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

async function start() {
  vi.resetModules()
  counted.n = 0
  const { useMew } = await import('../store')
  const { CHAT_BOOT_PAGE } = await import('../../adapters/storage')
  const at = Date.now()
  useMew.setState({ lastTickDay: dayKey(new Date(at)), nowMs: at, lastActivityMs: at })
  await useMew.getState().hydrate()
  return { s: useMew.getState(), page: CHAT_BOOT_PAGE }
}

beforeEach(async () => {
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
    expect(s.chat.filter((m) => m.id.startsWith('m'))).toHaveLength(200)
    expect(s.chatHasEarlier).toBe(true)
    expect(counted.n).toBe(0)
  })

  it('a profile whose chat fits the window: the flag is down, and no count is asked', async () => {
    await profile(200)
    const { s } = await start()
    expect(s.chat.filter((m) => m.id.startsWith('m'))).toHaveLength(200)
    expect(s.chatHasEarlier).toBe(false)
    expect(counted.n).toBe(0)
  })
})
