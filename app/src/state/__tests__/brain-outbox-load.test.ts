/* MEMORY S3, the outbox's first moments and its local failures, through the
   REAL store (review of #252).

   - The outbox loads on first use and learns the device id from its ledger.
     An event logged before then carries no `by` in the store; the outbox
     stores it with this device's id, and its page says so.
   - A load that failed (a chunk missing after a partial update) is tried
     again on the next write, and while the outbox cannot write, the store
     saves memory the plain way.
   - A pass that fails on the device's own side (the ledger) waits its
     backoff like a failed send, so it never spins.

   The outbox module is NOT preloaded here: the first test is the one that
   loads it, so its load can be made to fail. The ledger is the Map-backed
   one over the same memory map storage loads, with switches to fail it. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainPage } from '../../adapters/brain/types'
import { parseRecord, type MemRecord } from '../../adapters/brain/records'
import { dayLogSlug, slugOfRef, stateKey } from '../../adapters/brain/recordRender'
import type { DirtyRow } from '../../adapters/brain/syncStore'
import type { LearnedRule } from '../../domain/prefs'
import type { MemoryEvent } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  storageMock,
} from './storeHarness'

const h = vi.hoisted(() => ({
  dirty: new Map<string, DirtyRow>(),
  base: new Map<string, { brainKey: string; slug: string; hash: string }>(),
  kv: new Map<string, unknown>(),
  /* what the brain holds, by slug */
  pages: new Map<string, string>(),
  sends: [] as string[],
  /* the next N loads of the outbox chunk fail */
  failLoads: 0,
  /* the ledger's device id waits for this */
  deviceGate: Promise.resolve(),
  ledgerFails: false,
  settleFails: false,
}))

vi.mock('../brainOutbox', async (importOriginal) => {
  if (h.failLoads > 0) {
    h.failLoads--
    throw new Error('Failed to fetch dynamically imported module')
  }
  return importOriginal()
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
      const closed = () => new Error('the ledger is closed')
      return {
        ...ledger,
        async deviceId() {
          await h.deviceGate
          return ledger.deviceId()
        },
        async putMemory(...a: Parameters<typeof ledger.putMemory>) {
          if (h.ledgerFails) throw closed()
          return ledger.putMemory(...a)
        },
        async deleteMemory(...a: Parameters<typeof ledger.deleteMemory>) {
          if (h.ledgerFails) throw closed()
          return ledger.deleteMemory(...a)
        },
        async settle(...a: Parameters<typeof ledger.settle>) {
          if (h.settleFails) throw closed()
          return ledger.settle(...a)
        },
      }
    },
  }
})
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', async () => {
  /* a brain MEW has moved into (S6 writes mew/meta), so the move does not
     run and these cases are the outbox alone */
  const { renderRecord } = await import('../../adapters/brain/recordRender')
  const { META_SLUG, RECORD_V } = await import('../../adapters/brain/records')
  const meta = renderRecord({ rec: 'meta', format: RECORD_V, brainId: 'moved-in', migratedAt: 0 })
  const movedIn = async (slug: string) =>
    slug === META_SLUG ? { slug, body: meta.body, updatedAt: '2026-06-01T00:00:00.000Z' } : null
  return {
    createGbrainHttp: (cfg: { enabled: () => boolean }) => ({
      ...brainMock().createGbrainHttp(),
      getPage: movedIn,
      listChanged: async () => ({ pages: [], cursor: null }),
      restorePage: async () => {},
      async putRecord(page: BrainPage) {
        if (!cfg.enabled()) throw new Error('brain is not enabled')
        h.sends.push(page.slug)
        h.pages.set(page.slug, page.body ?? '')
      },
    }),
  }
})
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'
import { createBrainSync, setBrainRecords } from '../brainSync'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)
const DECK = {
  id: 'b1',
  title: 'Deck polish',
  dayKey: '2026-06-10',
  startMin: 14 * 60,
  endMin: 15 * 60,
  tag: 'work',
  status: 'open',
  kind: 'block',
}
const BRAIN = 'http://brain.example.test:3131'

const run = (ms: number) => vi.advanceTimersByTimeAsync(ms)
/* a module load is real time, which fake timers cannot advance */
const loaded = async () => {
  await vi.dynamicImportSettled()
  await run(0)
}
const boot = async () => {
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    blocks: [DECK] as never,
    /* your own gbrain, and you said yes to keeping memory there */
    settings: {
      sustenance: 'off',
      brainEnabled: true,
      brainUrl: BRAIN,
      brainRecords: true,
    } as never,
    pristine,
  })
  await run(0)
}
const device = () => h.kv.get('deviceId') as string
const newest = (kind: MemoryEvent['kind']) =>
  useMew
    .getState()
    .memory.filter((e) => e.kind === kind)
    .at(-1)!
const rulePage = (ev: MemoryEvent) =>
  slugOfRef({ rec: 'learned_rule', key: stateKey(ev)! }, device())
const landed = (slug: string): MemRecord | null => {
  const body = h.pages.get(slug)
  return body === undefined ? null : parseRecord(body)
}
const marks = () => [...h.dirty.values()]
const rule = (match: string, durationMin = 30): LearnedRule => ({ match, durationMin })

beforeEach(() => {
  vi.useFakeTimers()
  h.dirty.clear()
  h.base.clear()
  h.pages.clear()
  h.sends.length = 0
  h.failLoads = 0
  h.deviceGate = Promise.resolve()
  h.ledgerFails = false
  h.settleFails = false
  setBrainRecords(true)
})
afterEach(() => {
  setBrainRecords(false)
  vi.useRealTimers()
})

describe('MEMORY S3 — the outbox loading, and failing on the device', () => {
  /* first in the file: nothing has loaded the outbox chunk yet */
  it('an outbox that failed to load is loaded again on the next write', async () => {
    vi.useRealTimers()
    const { createMemoryOutboxLedger } = await import('../../adapters/brain/syncStore')
    const memory = new Map<string, MemoryEvent>()
    const sync = createBrainSync({
      openLedger: () => createMemoryOutboxLedger({ memory }),
      brain: {
        putRecord: async () => {},
        getPage: async () => null,
        listChanged: async () => ({ pages: [], cursor: null }),
        restorePage: async () => {},
      },
      brainKey: () => 'sidecar',
      brainOn: () => false,
      link: () => '',
      memory: () => [...memory.values()],
      ready: () => false,
      now: () => WED.getTime(),
    })
    const ev: MemoryEvent = { id: 'e1', ts: 1, kind: 'completed', dayKey: '2026-06-10' }

    h.failLoads = 1
    await expect(sync.save([ev])).rejects.toThrow()
    expect(memory.size).toBe(0)

    await sync.save([ev])
    expect(memory.get('e1')).toMatchObject({ id: 'e1', by: expect.stringMatching(/^d-/) })
  })

  it("an event logged before the outbox knows this device is stored and sent with this device's id", async () => {
    let release!: () => void
    h.deviceGate = new Promise<void>((r) => (release = r))
    await boot()
    await loaded()

    /* the window the review found: the store has no device id to stamp yet */
    useMew.getState().confirmTaskRule(rule('deck polish', 60))
    useMew.getState().toggleComplete('b1')
    const learned = newest('learned_rule')
    const done = newest('completed')
    expect(learned.by).toBeUndefined()
    expect(done.by).toBeUndefined()

    release()
    await run(0)
    expect(device()).toMatch(/^d-/)
    expect(fakeDb.memory.get(learned.id)).toStrictEqual({ ...learned, by: device() })
    expect(fakeDb.memory.get(done.id)).toStrictEqual({ ...done, by: device() })

    await run(60_000)
    expect(landed(rulePage(learned))).toMatchObject({
      rec: 'learned_rule',
      event: { id: learned.id, by: device() },
    })
    expect(landed(dayLogSlug('2026-06-10', device()))).toMatchObject({
      rec: 'events',
      events: [{ id: done.id, by: device() }],
    })
    expect(marks()).toEqual([])
  })

  it('while the outbox cannot write, memory is saved and removed the plain way', async () => {
    await boot()
    await loaded()
    h.ledgerFails = true

    useMew.getState().confirmTaskRule(rule('standup', 15))
    const learned = newest('learned_rule')
    await run(0)
    expect(fakeDb.memory.get(learned.id)).toStrictEqual(learned)
    expect(marks()).toEqual([])

    useMew.getState().forgetRule('standup')
    await run(0)
    expect(fakeDb.memory.has(learned.id)).toBe(false)
    expect(marks()).toEqual([])
  })

  it('a pass that fails on the device waits its backoff, and settles once the ledger answers', async () => {
    await boot()
    await loaded()
    h.settleFails = true

    useMew.getState().confirmTaskRule(rule('review', 45))
    const slug = rulePage(newest('learned_rule'))
    await run(2_000)
    expect(h.sends).toEqual([slug])

    /* the page landed but the ledger could not record it: 1 s, then 2 s */
    await run(999)
    expect(h.sends).toHaveLength(1)
    await run(1)
    expect(h.sends).toHaveLength(2)
    await run(1_999)
    expect(h.sends).toHaveLength(2)
    await run(1)
    expect(h.sends).toHaveLength(3)

    h.settleFails = false
    await run(4_000)
    expect(h.sends).toHaveLength(4)
    expect(marks()).toEqual([])
    await run(60 * 60_000)
    expect(h.sends).toHaveLength(4)
  })
})
