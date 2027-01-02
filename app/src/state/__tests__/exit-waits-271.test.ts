/* Task 271: every way out waits for the brain outbox's memory write, up to
   3 s. Each door is exercised twice: the save lands before the door goes on,
   then a save past the bound lets the door go on with one warning in the log.
   The close also says it in chat, and the shell's exit still starts its backup
   by the 1.5 s write share. The outbox chunk and ledger read are held apart. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainPage, BrainRecordPage } from '../../adapters/brain/types'
import { META_SLUG, RECORD_V } from '../../adapters/brain/records'
import { renderRecord } from '../../adapters/brain/recordRender'
import type { DirtyRow } from '../../adapters/brain/syncStore'
import type { MemoryEvent } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  fakeDb,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

const h = vi.hoisted(() => ({
  dirty: new Map<string, DirtyRow>(),
  base: new Map<string, { brainKey: string; slug: string; hash: string }>(),
  kv: new Map<string, unknown>(),
  pages: new Map<string, { body: string; updatedAt: number; deletedAt: number | null }>(),
  stamp: 0,
  chunk: null as Promise<void> | null,
  chunkWaiting: false,
  chunkLoading: false,
  chunkIn: false,
  holdRead: null as Promise<void> | null,
  waiting: 0,
  reloads: 0,
  updates: 0,
  backupWrites: null as string[] | null,
  close: [] as { dirty: () => boolean; flush: (within?: number) => Promise<void> }[],
}))

vi.mock('../brainOutbox', async (importOriginal) => {
  h.chunkLoading = true
  if (h.chunk) {
    h.chunkWaiting = true
    await h.chunk
    h.chunkWaiting = false
  }
  const mod = await importOriginal()
  Object.assign(h, { chunkLoading: false, chunkIn: true })
  return mod
})
vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/brain/syncStore', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../adapters/brain/syncStore')>()
  return {
    ...real,
    createDexieOutboxLedger: () => {
      const ledger = real.createMemoryOutboxLedger({
        memory: fakeDb.memory as Map<string, MemoryEvent>,
        dirty: h.dirty,
        base: h.base,
        kv: h.kv,
      })
      return {
        ...ledger,
        async eventMarks() {
          const gate = h.holdRead
          h.holdRead = null
          if (gate) {
            h.waiting++
            await gate
            h.waiting--
          }
          return ledger.eventMarks()
        },
      }
    },
  }
})
vi.mock('../../adapters/desktop', async () => {
  const { desktopMock } = await import('./storeHarness')
  return {
    ...desktopMock(),
    isTauri: () => h.backupWrites !== null,
    writeBackup: async (json: string) => {
      h.backupWrites?.push(json)
      return true
    },
    applyUpdate: async () => {
      h.updates++
    },
    registerCloseFlush: (dirty: () => boolean, flush: (within?: number) => Promise<void>) => {
      h.close.push({ dirty, flush })
    },
  }
})
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => ({
  createGbrainHttp: (cfg: { enabled: () => boolean }) => ({
    ...brainMock().createGbrainHttp(),
    async putRecord(page: BrainRecordPage) {
      if (!cfg.enabled()) throw new Error('brain is not enabled')
      const was = h.pages.get(page.slug)
      if (was?.body === page.body) return
      h.pages.set(page.slug, {
        body: page.body,
        updatedAt: (h.stamp = Math.max(Date.now(), h.stamp + 1)),
        deletedAt: was?.deletedAt ?? null,
      })
    },
    async getPage(slug: string): Promise<BrainPage | null> {
      if (!cfg.enabled()) throw new Error('brain is not enabled')
      const p = h.pages.get(slug)
      if (!p || p.deletedAt !== null) return null
      return { slug, body: p.body, updatedAt: new Date(p.updatedAt).toISOString() }
    },
  }),
}))
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'
import { setBrainRecords } from '../brainSync'
import { outboxCopyReplaced, outboxWritesSettled, writesSettled } from '../pendingWrites'
import { reloadMew, reloadOffer } from '../reloadMew'
import { answerAside } from '../closeReplay'
import type { Block, ChatMessage, Settings } from '../../domain/types'
import { SCHEMA_VERSION } from '../../adapters/storage-port'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)
const TODAY = '2026-06-10'
const BRAIN = 'http://brain.example.test:3131'
const block = (id: string): Block => ({
  id,
  title: 'Weekly review',
  tag: 'work',
  dayKey: TODAY,
  startMin: 14 * 60,
  endMin: 15 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})
const realTimeout = setTimeout
const opens: (() => void)[] = []
const run = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const until = async (ready: () => boolean) => {
  for (let i = 0; i < 1_000 && !ready(); i++) {
    await run(0)
    await new Promise((r) => realTimeout(r, 5))
  }
}
const gate = () => {
  let open!: () => void
  const at = new Promise<void>((r) => (open = r))
  opens.push(open)
  return { at, open }
}
const settled = <T>(p: Promise<T>) => {
  const out: { done: boolean; value?: T } = { done: false }
  void p.then((value) => Object.assign(out, { done: true, value }))
  return out
}
const onDisk = () => [...fakeDb.memory.keys()].sort()
const warnCalls: unknown[][] = []
const local = new Map<string, string>()
const warning = () => JSON.stringify(warnCalls)
const CLOSE_LATE_LINE =
  'A change you made just before closing was still being saved after 3 seconds, so it may be lost.'
const boot = async () => {
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    blocks: [block('b1')],
    settings: { sustenance: 'off', brainEnabled: true, brainUrl: BRAIN, brainRecords: true },
    pristine,
  })
  await run(5_000)
}
const tick = (id: string) => {
  useMew.getState().toggleComplete(id)
  const row = useMew.getState().memory.findLast((e) => e.kind === 'completed' && e.dayKey === TODAY)
  if (!row) throw new Error(`no completion for ${id}`)
  return row
}
const heldSave = async () => {
  const held = gate()
  h.holdRead = held.at
  const row = tick('b1')
  await until(() => h.waiting > 0)
  expect(onDisk(), 'SPEC: the save has not landed').not.toContain(row.id)
  return { row, open: held.open }
}
const land = async () => {
  await run(5_000)
  await settle((ms) => vi.advanceTimersByTime(ms))
  await run(5_000)
}
const st = () => useMew.getState()
const offerInChat = (msg: ChatMessage) => {
  useMew.setState((s) => ({ chat: [...s.chat, msg] }))
  return msg
}
const reloadOfferDoor = () => {
  const msg = offerInChat(reloadOffer('offer', 'a part stayed out', Date.now()))
  return st().nudgeAction(msg.id, 'reload')
}
const storageReloadDoor = () => {
  const msg = offerInChat({
    id: 'storage-reload',
    role: 'nudge',
    body: 'reload MEW',
    ts: Date.now(),
    nudgeType: 'storage',
    nudgeLabel: 'saving',
    actions: [{ id: 'reload', label: 'reload MEW', kind: 'primary' }],
  })
  return st().nudgeAction(msg.id, 'reload')
}
const updateDoor = () => {
  const msg = offerInChat({
    id: 'update-restart',
    role: 'nudge',
    body: 'update MEW',
    ts: Date.now(),
    nudgeType: 'update',
    nudgeLabel: 'update ready',
    actions: [{ id: 'restart', label: 'restart to update', kind: 'primary' }],
  })
  return st().nudgeAction(msg.id, 'restart')
}
const wayOut = (within?: number) => {
  const due = h.close.filter((hook) => hook.dirty())
  expect(due.length, 'the outbox makes the close dirty').toBeGreaterThan(0)
  return Promise.allSettled(due.map((hook) => hook.flush(within)))
}
const closeAsideDoor = () => {
  const old = block('old')
  localStorage.setItem(
    'mew-close-journal-aside',
    JSON.stringify([
      {
        at: 1,
        text: JSON.stringify({ v: SCHEMA_VERSION, rows: { blocks: { old } } }),
        base: { 'blocks:old': '' },
      },
    ])
  )
  return answerAside(
    'close-aside-in-1',
    { blocks: [], captures: [], chat: [], memory: [], settings: fakeDb.settings as Settings },
    () => {},
    writesSettled,
    () => {
      h.reloads++
    }
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(WED)
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => warnCalls.push(args))
  vi.stubGlobal('location', { reload: () => h.reloads++ })
  local.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => local.get(key) ?? null,
    setItem: (key: string, value: string) => void local.set(key, value),
    removeItem: (key: string) => void local.delete(key),
  })
  h.dirty.clear()
  h.base.clear()
  for (const k of [...h.kv.keys()]) if (k !== 'deviceId') h.kv.delete(k)
  h.pages.clear()
  h.stamp = 0
  h.chunk = null
  h.chunkWaiting = false
  h.holdRead = null
  h.waiting = 0
  h.reloads = 0
  h.updates = 0
  h.backupWrites = null
  warnCalls.length = 0
  outboxCopyReplaced()
  setBrainRecords(true)
  const meta = renderRecord({ rec: 'meta', format: RECORD_V, brainId: 'brain-one', migratedAt: 0 })
  h.pages.set(META_SLUG, { body: meta.body, updatedAt: 1, deletedAt: null })
})
afterEach(async () => {
  for (const open of opens.splice(0)) open()
  h.chunk = null
  h.holdRead = null
  await until(() => !h.chunkLoading && h.waiting === 0)
  await run(10_000)
  setBrainRecords(false)
  vi.clearAllTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
}, 20_000)

async function exercise(
  late: boolean,
  start: () => void | Promise<unknown>,
  finished?: () => boolean,
  ownerLine?: string
) {
  const held = await heldSave()
  const result = settled(Promise.resolve(start()))
  const done = () => finished?.() ?? result.done
  await run(late ? 2_900 : 0)
  expect(done(), late ? 'the door still waits at 2.9 s' : 'the door waits for the save').toBe(false)
  if (late) {
    await run(100)
    expect(done(), 'the bound lets the door go on').toBe(true)
    expect(warning(), 'the log says the change may be lost').toContain('memory change may be lost')
    if (ownerLine)
      expect(
        st().chat.some((m) => m.body === ownerLine),
        'the owner can read the late-save line in chat'
      ).toBe(true)
  }
  held.open()
  await land()
  expect(done(), 'the door finished').toBe(true)
  if (!late)
    expect(onDisk(), 'the memory row landed before the door went on').toContain(held.row.id)
}

describe('task 271: each way out waits for the outbox, then says what a wait past 3 s may lose', () => {
  for (const late of [true, false]) {
    const suffix = late ? 'past the bound, with a warning' : 'with the save landed first'
    it(`the reload chip: ${suffix}`, async () => {
      const chunk = late ? gate() : null
      if (chunk) h.chunk = chunk.at
      await boot()
      if (chunk) {
        const row = tick('b1')
        await until(() => h.chunkWaiting)
        expect(onDisk(), 'SPEC: the save has not landed').not.toContain(row.id)
        const result = settled(reloadMew(writesSettled))
        await run(2_900)
        expect(result.done, 'the door still waits at 2.9 s').toBe(false)
        await run(100)
        expect(result.done, 'a chunk that never answers holds the door only until 3 s').toBe(true)
        expect(warning(), 'the log says the change may be lost').toContain(
          'memory change may be lost'
        )
        chunk.open()
        await until(() => h.chunkIn)
        await land()
        expect(result.done, 'the door finished').toBe(true)
      } else await exercise(late, () => reloadMew(writesSettled))
      expect(h.reloads, 'the reload went through').toBe(1)
    })
    it(`the reload offer: ${suffix}`, async () => {
      await boot()
      await exercise(late, reloadOfferDoor, () => h.reloads === 1)
      expect(h.reloads, 'the offer reloaded').toBe(1)
    })
    it(`storage:reload: ${suffix}`, async () => {
      await boot()
      await exercise(late, storageReloadDoor, () => h.reloads === 1)
      expect(h.reloads, 'the storage door reloaded').toBe(1)
    })
    it(`the window's close: ${suffix}`, async () => {
      await boot()
      await exercise(late, () => wayOut(), undefined, CLOSE_LATE_LINE)
    })
    it(`the shell's exit: ${suffix}`, async () => {
      await boot()
      if (!late) return exercise(false, () => wayOut(1_500))
      h.backupWrites = []
      const held = await heldSave()
      const exit = settled(wayOut(1_500))
      await run(1_400)
      expect(exit.done, 'the exit still waits inside its write share').toBe(false)
      expect(h.backupWrites, 'the backup waits for the outbox inside the share').toEqual([])
      await run(100)
      expect(h.backupWrites, "the backup's write starts by 1.5 s with the save held").toHaveLength(
        1
      )
      expect(exit.done, 'the exit goes on at its own bound').toBe(true)
      expect(warning(), 'the log says the change may be lost').toContain(
        'memory change may be lost'
      )
      held.open()
      await land()
    })
    it(`the update restart: ${suffix}`, async () => {
      await boot()
      await exercise(late, updateDoor, () => h.updates === 1)
      expect(h.updates, 'the update went through').toBe(1)
    })
    it(`the close journal's set-aside answer: ${suffix}`, async () => {
      await boot()
      await exercise(late, closeAsideDoor)
      expect(h.reloads, 'the set-aside answer reloaded').toBe(1)
    })
  }

  it('an idle outbox adds no wait and no warning', async () => {
    await boot()
    const lines = st().chat.length
    const outbox = settled(outboxWritesSettled())
    await run(0)
    expect(outbox.done).toBe(true)
    const reload = settled(reloadMew(writesSettled))
    await land()
    expect(reload.done).toBe(true)
    expect(h.reloads).toBe(1)
    expect(warning()).not.toContain('memory change may be lost')
    expect(st().chat, 'no owner line when nothing is pending').toHaveLength(lines)
  })
})
