import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainPage } from '../../adapters/brain/types'
import type { ChatDigest } from '../../adapters/brain/syncStore'
import { stripSecrets } from '../../adapters/storage-port'
import { setLoggerSink } from '../../adapters/logger'
import { DEFAULT_SETTINGS, type Block, type ChatMessage } from '../../domain/types'
import { addDaysKey } from '../../domain/time'
import {
  aiAdapterMock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  storageMock,
} from './storeHarness'

const digests = new Map<string, ChatDigest>()
const syncValues = new Map<string, unknown>()
const order: string[] = []
const brainFake = {
  pages: new Map<string, BrainPage>(),
  legacyPages: new Map<string, BrainPage>(),
  legacyChanges: [] as { slug: string; updatedAt: string; deletedAt: null }[],
  listCalls: 0,
  getCalls: 0,
  acknowledged: true,
  reset() {
    this.pages.clear()
    this.legacyPages.clear()
    this.legacyChanges = []
    this.listCalls = 0
    this.getCalls = 0
    this.acknowledged = true
  },
}
function localStorageMock() {
  const storageBase = storageMock().createDexieStorage()
  return {
    createDexieStorage: () => ({
      ...storageBase,
      loadChatOlderThan: async (ts: number) => fakeDb.chatAsc().filter((m) => m.ts < ts),
      putChatDigest: async (digest: ChatDigest) => {
        order.push('local')
        digests.set(digest.dayKey, digest)
      },
      loadChatDigest: async (dayKey: string) => digests.get(dayKey) ?? null,
      loadChatDigests: async () =>
        [...digests.values()].sort((a, b) => a.dayKey.localeCompare(b.dayKey)),
      getSyncValue: async (key: string) => syncValues.get(key),
      putSyncValue: async (key: string, value: unknown) => {
        syncValues.set(key, value)
      },
      deleteChat: async (ids: string[]) => {
        order.push('prune')
        ids.forEach((id) => fakeDb.chat.delete(id))
      },
      exportJson: async () =>
        JSON.stringify({
          blocks: [...fakeDb.blocks.values()],
          captures: [...fakeDb.captures.values()],
          chat: fakeDb.chatAsc(),
          memory: [...fakeDb.memory.values()],
          chatDigests: [...digests.values()],
          settings: stripSecrets(fakeDb.settings),
        }),
      importJson: async (json: string) => {
        const state = JSON.parse(json)
        fakeDb.reset()
        digests.clear()
        for (const b of state.blocks ?? []) fakeDb.blocks.set(b.id, b)
        for (const c of state.captures ?? []) fakeDb.captures.set(c.id, c)
        for (const m of state.chat ?? []) fakeDb.chat.set(m.id, m)
        for (const e of state.memory ?? []) fakeDb.memory.set(e.id, e)
        for (const d of state.chatDigests ?? []) digests.set(d.dayKey, d)
        fakeDb.settings = state.settings ?? null
      },
    }),
  }
}
vi.mock('../../adapters/storage', () => localStorageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => ({
  createGbrainHttp: () => ({
    ingest: async (page: BrainPage) => {
      if (!page.slug.endsWith('-chat')) return
      order.push('brain-write')
      brainFake.pages.set(page.slug, page)
    },
    recall: async () => [],
    health: async () => true,
    listChanged: async (_after?: string, opts?: { tag?: string }) => {
      expect(opts?.tag).toBe('chat-digest')
      brainFake.listCalls++
      return { pages: brainFake.legacyChanges, cursor: null }
    },
    getPage: async (slug: string) => {
      brainFake.getCalls++
      return brainFake.legacyPages.get(slug) ?? null
    },
    listPrefs: async () => [],
    links: async (slug: string) => {
      if (!slug.endsWith('-chat')) return []
      order.push('brain-read')
      return brainFake.acknowledged ? (brainFake.pages.get(slug)?.links ?? []) : []
    },
  }),
}))
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'

const pristine = useMew.getState()
const TODAY = '2026-06-09'
const OLD_DAY = addDaysKey(TODAY, -15)
const at = (h: number, m = 0) => new Date(2026, 5, 9, h, m)
const todayBlock: Block = {
  id: 'today-block',
  title: 'Daily review',
  tag: 'work',
  dayKey: TODAY,
  startMin: 600,
  endMin: 660,
  protected: true,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}

function plantOldDay(): ChatMessage[] {
  const ts = new Date(2026, 5, 9 - 15, 10).getTime()
  const messages: ChatMessage[] = [
    { id: 'old-user', role: 'user', body: 'plan the monthly review', ts },
    { id: 'old-mew', role: 'mew', body: 'Done — the monthly review is held.', ts: ts + 1 },
    { id: 'old-nudge', role: 'nudge', body: 'take a breath', ts: ts + 2 },
  ]
  for (const message of messages) fakeDb.chat.set(message.id, message)
  return messages
}

async function runDebrief() {
  vi.setSystemTime(at(11, 30))
  useMew.getState().toggleComplete(todayBlock.id)
  for (const date of [at(18, 15), at(18, 16)]) {
    vi.setSystemTime(date)
    useMew.setState({ lastActivityMs: date.getTime() })
    useMew.getState().tick()
  }
  for (let i = 0; i < 60; i++) await Promise.resolve()
}

async function reconnectBrain() {
  useMew.getState().updateSettings({ brainEnabled: false })
  useMew.getState().updateSettings({ brainEnabled: true })
  for (let i = 0; i < 100; i++) await Promise.resolve()
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(at(9, 40))
  digests.clear()
  syncValues.clear()
  order.length = 0
  brainFake.reset()
  await freshStore(useMew, {
    at: at(9, 40),
    blocks: [todayBlock],
    settings: { brainEnabled: true },
    pristine,
  })
  for (let i = 0; i < 30; i++) await Promise.resolve()
})

afterEach(() => {
  setLoggerSink(null)
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('local chat digests', () => {
  it('a day prunes only after its digest is stored locally and acknowledged', async () => {
    const old = plantOldDay()

    await runDebrief()

    expect(digests.get(OLD_DAY)?.lines).toEqual([
      'you: plan the monthly review',
      'mew: Done — the monthly review is held.',
    ])
    expect(order).toEqual(['local', 'brain-write', 'brain-read', 'prune'])
    for (const message of old) expect(fakeDb.chat.has(message.id)).toBe(false)
  })

  it('the brain stopping between the write and read-back leaves the raw rows in place', async () => {
    const old = plantOldDay()
    brainFake.acknowledged = false

    await runDebrief()

    expect(digests.has(OLD_DAY)).toBe(true)
    expect(order).toEqual(['local', 'brain-write', 'brain-read'])
    for (const message of old) expect(fakeDb.chat.has(message.id)).toBe(true)
  })

  it('three legacy brain digests come home, then only the listing repeats', async () => {
    for (const day of ['2026-05-01', '2026-05-02', '2026-05-03']) {
      const slug = `week/${day}-chat`
      brainFake.legacyChanges.push({ slug, updatedAt: `${day}T12:00:00.000Z`, deletedAt: null })
      brainFake.legacyPages.set(slug, {
        slug,
        updatedAt: `${day}T12:00:00.000Z`,
        body: `# chat — ${day}\n\n- you: review ${day}\n- mew: Done — review held.\n`,
      })
    }

    await reconnectBrain()

    expect(brainFake.listCalls).toBe(2) // boot, then this reconnect
    expect(brainFake.getCalls).toBe(3)
    expect([...digests.keys()].sort()).toEqual(['2026-05-01', '2026-05-02', '2026-05-03'])
    expect(digests.get('2026-05-01')?.lines).toEqual([
      'you: review 2026-05-01',
      'mew: Done — review held.',
    ])

    await reconnectBrain()

    expect(brainFake.listCalls).toBe(3)
    expect(brainFake.getCalls).toBe(3)
  })

  it('a malformed legacy page stays for a later retry and is counted in the note', async () => {
    const slug = 'week/2026-05-04-chat'
    const body = '# a page without digest lines\n'
    brainFake.legacyChanges = [{ slug, updatedAt: '2026-05-04T12:00:00.000Z', deletedAt: null }]
    brainFake.legacyPages.set(slug, { slug, body })
    const notes: unknown[][] = []
    setLoggerSink({
      error: () => {},
      warn: (...args: unknown[]) => notes.push(args),
      info: () => {},
      debug: () => {},
    })

    await reconnectBrain()

    expect(digests.has('2026-05-04')).toBe(false)
    expect(brainFake.legacyPages.get(slug)?.body).toBe(body)
    expect(notes.some((args) => JSON.stringify(args).includes('1 legacy digest page'))).toBe(true)

    await reconnectBrain()
    expect(brainFake.getCalls).toBe(2)
  })

  it('a restore into a profile with no brain keeps the digests readable', async () => {
    const restored: ChatDigest = {
      dayKey: OLD_DAY,
      lines: ['you: plan the monthly review'],
      ts: 1,
    }
    const backup = JSON.stringify({
      blocks: [todayBlock],
      captures: [],
      chat: [],
      memory: [],
      chatDigests: [restored],
      settings: { ...DEFAULT_SETTINGS, brainEnabled: false },
    })

    await useMew.getState().importData(backup)

    expect(useMew.getState().settings.brainEnabled).toBe(false)
    expect(await useMew.getState().loadChatDigests()).toEqual([restored])
  })
})
