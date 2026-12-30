/* MEMORY S6b, through the REAL store: a restore keeps a way back. Before a
   restore imports a backup, MEW keeps a snapshot; one tap afterwards puts
   back the local data AND, with brain records on, the brain's pages.

   The seams are brain-reconcile's: storage is the shared in-memory fake
   (export and import carry the week, captures, chat and memory, as the real
   ones do, and an import keeps this device's settings), the ledger is the
   Map-backed OutboxLedger over the same memory map, and the brain fake keeps
   pages the way the pinned gbrain does. The desktop keeps the snapshot as a
   file here unless a test runs as the web build. Any step of a put-back can
   be made to fail once, to cut it off there. */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainPage, BrainRecordPage } from '../../adapters/brain/types'
import { META_SLUG, RECORD_V, parseRecord } from '../../adapters/brain/records'
import { renderRecord, slugOfRef, stateKey } from '../../adapters/brain/recordRender'
import type { DirtyRow } from '../../adapters/brain/syncStore'
import { RECONCILE_EVERY_MS } from '../../domain/memorySync'
import type { ChatMessage, MemoryEvent, PrefPayload } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

type Step = 'plan' | 'import' | 'imported' | 'apply'

const h = vi.hoisted(() => ({
  dirty: new Map<string, DirtyRow>(),
  base: new Map<string, { brainKey: string; slug: string; hash: string }>(),
  kv: new Map<string, unknown>(),
  /* the brain: slug → page, with the server's own times (ms) */
  pages: new Map<string, { body: string; updatedAt: number; deletedAt: number | null }>(),
  stamp: 0,
  /* every call that changed the brain, and the snapshot and imports, in order */
  calls: [] as string[],
  tauri: true,
  /* the snapshot file on the desktop, and the one a put-back keeps */
  file: null as string | null,
  asideFile: null as string | null,
  /* the step a put-back is cut off at, once */
  failAt: null as Step | null,
  /* imports of a put-back's snapshot (the restore's own import is the first) */
  imports: 0,
  /* the desktop write of the copy a put-back keeps fails */
  asideWriteFails: false,
}))
const cut = (step: Step) => {
  if (h.failAt !== step) return
  h.failAt = null
  throw new Error(`cut off at ${step}`)
}

/* the backup shape: the week, captures, chat and memory; an import replaces
   them and keeps this device's settings */
vi.mock('../../adapters/storage', () => {
  const real = storageMock()
  const tables = ['blocks', 'captures', 'chat', 'memory'] as const
  return {
    ...real,
    createDexieStorage: () => ({
      ...real.createDexieStorage(),
      exportJson: async () =>
        JSON.stringify({
          blocks: [...fakeDb.blocks.values()],
          captures: [...fakeDb.captures.values()],
          chat: fakeDb.chatAsc(),
          memory: [...fakeDb.memory.values()],
        }),
      importJson: async (json: string) => {
        h.imports++
        if (h.imports > 1) cut('import')
        h.calls.push('import')
        const state = JSON.parse(json) as Record<(typeof tables)[number], { id: string }[]>
        for (const t of tables) {
          fakeDb[t].clear()
          for (const row of state[t] ?? []) fakeDb[t].set(row.id, row)
        }
      },
    }),
  }
})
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
        async setPutBack(...a: Parameters<typeof ledger.setPutBack>) {
          cut(a[0]?.stage === 'imported' ? 'imported' : 'plan')
          return ledger.setPutBack(...a)
        },
        async applyPutBack(...a: Parameters<typeof ledger.applyPutBack>) {
          cut('apply')
          return ledger.applyPutBack(...a)
        },
      }
    },
  }
})
vi.mock('../../adapters/desktop', () => ({
  ...desktopMock(),
  isTauri: () => h.tauri,
  setCaptureHotkey: async () => true,
  restoreSnapshotPath: (which = 'restore') => `Documents/MEW/mew-backup-before-${which}.json`,
  /* one file of each kind, replaced by the next; no disk on the web */
  writeRestoreSnapshot: async (json: string, which = 'restore') => {
    if (!h.tauri) return null
    if (which === 'restore') {
      h.calls.push('snapshot')
      h.file = json
    } else {
      if (h.asideWriteFails) return false
      h.calls.push('aside')
      h.asideFile = json
    }
    return true
  },
  readRestoreSnapshot: async (which = 'restore') =>
    h.tauri ? (which === 'restore' ? h.file : h.asideFile) : null,
}))
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => {
  /* the server's clock: never twice the same instant */
  const now = () => (h.stamp = Math.max(Date.now(), h.stamp + 1))
  const iso = (ms: number) => new Date(ms).toISOString()
  return {
    createGbrainHttp: (cfg: { enabled: () => boolean }) => ({
      ...brainMock().createGbrainHttp(),
      async putRecord(page: BrainRecordPage) {
        if (!cfg.enabled()) throw new Error('brain is not enabled')
        h.calls.push(`put ${page.slug}`)
        const was = h.pages.get(page.slug)
        if (was?.body === page.body) return
        h.pages.set(page.slug, {
          body: page.body,
          updatedAt: now(),
          deletedAt: was?.deletedAt ?? null,
        })
      },
      async getPage(slug: string): Promise<BrainPage | null> {
        if (!cfg.enabled()) throw new Error('brain is not enabled')
        const p = h.pages.get(slug)
        if (!p || p.deletedAt !== null) return null
        return { slug, body: p.body, updatedAt: iso(p.updatedAt) }
      },
      async listChanged(after?: string, opts?: { includeDeleted?: boolean }) {
        if (!cfg.enabled()) throw new Error('brain is not enabled')
        const since = after ? Date.parse(after) - 60_000 : Number.NEGATIVE_INFINITY
        const pages = [...h.pages.entries()]
          .filter(([, p]) => p.updatedAt > since && (opts?.includeDeleted || p.deletedAt === null))
          .sort(([, a], [, b]) => a.updatedAt - b.updatedAt)
          .map(([slug, p]) => ({
            slug,
            updatedAt: iso(p.updatedAt),
            deletedAt: p.deletedAt === null ? null : iso(p.deletedAt),
          }))
        const last = pages.at(-1)?.updatedAt
        const cursor = !after ? (last ?? null) : !last || last < after ? after : last
        return { pages, cursor }
      },
      async restorePage(slug: string) {
        h.calls.push(`restore ${slug}`)
        const p = h.pages.get(slug)
        if (p && p.deletedAt !== null) Object.assign(p, { deletedAt: null, updatedAt: now() })
      },
    }),
  }
})
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { activePrefsFrom, useMew } from '../store'
import { setBrainRecords } from '../brainSync'
import { createGbrainHttp } from '../../adapters/brain/gbrainHttp'
import { NO_SYNC_STATE, createMemoryOutboxLedger } from '../../adapters/brain/syncStore'
import { isDayEvent } from '../../domain/memory'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)
const DAY = 86_400_000
const BRAIN = 'http://brain.example.test:3131'
const REVIEW = {
  id: 'b1',
  title: 'Weekly review',
  dayKey: '2026-06-10',
  startMin: 14 * 60,
  endMin: 15 * 60,
  tag: 'work',
  status: 'open',
  kind: 'block',
}

const pref = (match: string, value: string): PrefPayload => ({
  kind: 'time-default',
  match,
  value,
  stated: `${match} ${value}`,
})
const row = (id: string, ts: number, p: PrefPayload): MemoryEvent => ({
  id,
  ts,
  kind: 'preference',
  dayKey: '2026-06-01',
  pref: p,
})
const done = (id: string, ts: number, title: string, day: string): MemoryEvent =>
  ({ id, ts, kind: 'completed', dayKey: day, title }) as MemoryEvent

/* this device before the restore: gym at 7, swim at 6, and yesterday's work */
const T0 = WED.getTime() - 5 * DAY
const MINE: MemoryEvent[] = [
  row('p-gym', T0, pref('gym', 'starts 07:00')),
  row('p-swim', T0, pref('swim', 'starts 06:00')),
  done('e-today', WED.getTime() - DAY, 'Standup', '2026-06-09'),
]
/* the backup: an older copy with gym at 8, piano, and work from a day the
   device no longer holds */
const BACKUP = JSON.stringify({
  blocks: [{ ...REVIEW, id: 'b-old', title: 'Old review' }],
  captures: [],
  chat: [],
  memory: [
    row('p-gym-old', T0 - DAY, pref('gym', 'starts 08:00')),
    row('p-piano', T0 - DAY, pref('piano', 'starts 18:00')),
    done('e-old', T0 - 2 * DAY, 'Piano', '2026-06-03'),
  ],
})

const run = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const boot = async (records = true) => {
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    blocks: [REVIEW] as never,
    memory: MINE,
    settings: {
      sustenance: 'off',
      brainEnabled: true,
      brainUrl: BRAIN,
      brainRecords: records,
    } as never,
    pristine,
  })
  await run(5_000)
}
/* the next launch (a reload on the web): every timer gone, the store
   emptied, then hydrated */
const relaunch = async () => {
  vi.clearAllTimers()
  useMew.setState(pristine, true)
  await useMew.getState().hydrate()
  await run(5_000)
}
const device = () => h.kv.get('deviceId') as string
const memory = () => useMew.getState().memory
const chat = () => useMew.getState().chat
const mewSaid = (re: RegExp) => chat().filter((m) => m.role === 'mew' && re.test(m.body))
const prefSlug = (p: PrefPayload) =>
  slugOfRef(
    { rec: 'preference', key: stateKey({ kind: 'preference', pref: p } as MemoryEvent)! },
    device()
  )
const daySlug = (day: string) => slugOfRef({ rec: 'events', day }, device())
const onBrain = (slug: string) => {
  const p = h.pages.get(slug)
  return p && p.deletedAt === null ? parseRecord(p.body) : null
}
/* the brain's pages as MEW reads them, mew/meta aside */
const brainPages = () =>
  Object.fromEntries([...h.pages.keys()].filter((s) => s !== META_SLUG).map((s) => [s, onBrain(s)]))
/* the local data as a backup holds it, with MEW's own line after the
   put-back left out */
const exported = async () => {
  const all = JSON.parse(await useMew.getState().exportData()) as {
    chat: ChatMessage[]
    memory: MemoryEvent[]
  }
  return { ...all, chat: all.chat.filter((m) => !/^Put back:/.test(m.body)) }
}
const restore = async () => {
  await useMew.getState().importData(BACKUP)
  await run(5_000)
}
const chip = () => {
  const msg = chat().findLast((m) => m.choices?.some((c) => c.id.startsWith('put-back-')))
  return msg ? { msg, choice: msg.choices!.find((c) => c.id.startsWith('put-back-'))! } : null
}
const putBack = async () => {
  const c = chip()!
  await useMew.getState().pickChoice(c.msg.id, c.choice.id)
  await settle((ms) => vi.advanceTimersByTime(ms))
  await run(5_000)
}
const RESTORED =
  "Restored. Your brain's pages for these records now match this backup. The week, captures, chat, and memory are back; keys stay per-device, so check Settings if the brain needs one."
const PUT_BACK_LINE =
  "Put back: your data and your brain's pages are as they were before the restore."

/* the outbox loads on first use; a module load is real time, which fake
   timers cannot advance, so it loads once here, as a running app has it */
beforeAll(async () => {
  await import('../brainOutbox')
})
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(WED)
  h.dirty.clear()
  h.base.clear()
  for (const k of [...h.kv.keys()]) if (k !== 'deviceId') h.kv.delete(k)
  h.pages.clear()
  h.calls.length = 0
  h.stamp = 0
  h.tauri = true
  h.file = null
  h.asideFile = null
  h.failAt = null
  h.imports = 0
  h.asideWriteFails = false
  setBrainRecords(true)
  /* a brain MEW has moved into */
  const meta = renderRecord({ rec: 'meta', format: RECORD_V, brainId: 'brain-one', migratedAt: 0 })
  h.pages.set(META_SLUG, { body: meta.body, updatedAt: 1, deletedAt: null })
})
afterEach(() => {
  setBrainRecords(false)
  vi.clearAllTimers()
  vi.useRealTimers()
})

/* the profile on the brain, the restore landed, and what both held before */
async function restored() {
  await boot()
  expect(onBrain(prefSlug(pref('gym', '')))).toMatchObject({ status: 'active' })
  const before = { local: await exported(), brain: brainPages() }
  h.imports = 0
  await restore()
  /* the backup's records are on the brain */
  expect(onBrain(prefSlug(pref('gym', '')))).toMatchObject({
    event: { pref: { value: 'starts 08:00' } },
  })
  expect(onBrain(prefSlug(pref('piano', '')))).toMatchObject({ status: 'active' })
  expect(onBrain(daySlug('2026-06-03'))).toMatchObject({ events: [{ id: 'e-old' }] })
  return before
}

/* what the put-back leaves: the brain as before, and the pages only the
   restore brought read as let go */
function expectBrainAsBefore(before: Record<string, unknown>) {
  const now = brainPages()
  for (const [slug, page] of Object.entries(before)) expect(now[slug], slug).toEqual(page)
  expect(onBrain(prefSlug(pref('piano', '')))).toMatchObject({
    rec: 'preference',
    status: 'retired',
  })
  /* the day only the backup had: its event goes with a removal mark, so no
     device's merged read brings it back (MERGED DAY RULES c) */
  expect(onBrain(daySlug('2026-06-03'))).toMatchObject({
    rec: 'events',
    events: [],
    marks: [{ id: 'e-old', state: 'removed' }],
  })
  expect(Object.keys(now).sort()).toEqual(
    [...Object.keys(before), prefSlug(pref('piano', '')), daySlug('2026-06-03')].sort()
  )
}

describe('MEMORY S6b — a restore keeps a way back', () => {
  it('restore, then put it back', async () => {
    const before = await restored()
    const offered = chip()!
    expect(offered.msg.body).toBe(RESTORED)
    expect(offered.choice).toMatchObject({ label: 'put it back' })

    await putBack()
    expect(await exported()).toEqual(before.local)
    expectBrainAsBefore(before.brain)
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([PUT_BACK_LINE])
    /* the rule the backup changed plans as it did before */
    expect(
      activePrefsFrom(memory(), null)
        .map((p) => `${p.match} ${p.value}`)
        .sort()
    ).toEqual(['gym starts 07:00', 'swim starts 06:00'])
    expect(chip()).toBeNull()
  })

  it('the put-back survives a sync', async () => {
    const before = await restored()
    await putBack()
    const after = await exported()
    const writes = h.calls.length

    await run(RECONCILE_EVERY_MS)
    await relaunch()
    await run(RECONCILE_EVERY_MS)
    /* nothing the backup brought comes back: piano stays let go, the old
       day stays off the brain's page, and nothing is taken from the brain */
    expect(await exported()).toEqual(after)
    expect(mewSaid(/^From your brain/)).toEqual([])
    expectBrainAsBefore(before.brain)
    expect(h.calls.slice(writes).filter((c) => !c.startsWith('import'))).toEqual([])
  })

  it('put it back while the brain is off', async () => {
    const before = await restored()
    useMew.getState().updateSettings({ brainEnabled: false })
    await run(5_000)
    const writes = h.calls.length

    /* the local data returns at once */
    await putBack()
    expect(await exported()).toEqual({ ...before.local, chat: expect.any(Array) })
    expect((await exported()).memory).toEqual(before.local.memory)
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([
      "Put back: your data is as it was before the restore, and your brain's pages follow as soon as it answers.",
    ])
    expect(h.calls.slice(writes).filter((c) => c.startsWith('put'))).toEqual([])

    /* the retires and the pages it put back reach the brain when it is back */
    useMew.getState().updateSettings({ brainEnabled: true })
    await run(5_000)
    expectBrainAsBefore(before.brain)
    await run(RECONCILE_EVERY_MS)
    expectBrainAsBefore(before.brain)
    expect(mewSaid(/^From your brain/)).toEqual([])
  })

  it('the snapshot: written before the import, one file the next restore replaces; on the web it lasts until a reload', async () => {
    await boot()
    await restore()
    /* the second write adds what the restore left, so a put-back can say
       what changed since */
    expect(h.calls.filter((c) => c === 'snapshot' || c === 'import')).toEqual([
      'snapshot',
      'import',
      'snapshot',
    ])
    const first = JSON.parse(h.file!) as { memory: MemoryEvent[]; restoreSnapshot: { id: string } }
    expect(first.memory.map((e) => e.id).sort()).toEqual(MINE.map((e) => e.id).sort())
    expect(chip()!.choice.id).toBe(`put-back-${first.restoreSnapshot.id}`)

    /* a second restore replaces the file; the chip is its own */
    await restore()
    const second = JSON.parse(h.file!) as { restoreSnapshot: { id: string } }
    expect(second.restoreSnapshot.id).not.toBe(first.restoreSnapshot.id)
    expect(chip()!.choice.id).toBe(`put-back-${second.restoreSnapshot.id}`)

    /* on the desktop the chip outlasts a relaunch, while its file is there */
    await relaunch()
    expect(chip()).not.toBeNull()

    /* on the web the snapshot lives in memory: after a reload the chip is
       no longer offered, and the restore stands */
    h.tauri = false
    await restore()
    expect(chip()).not.toBeNull()
    await relaunch()
    expect(chip()).toBeNull()
    expect(memory().map((e) => e.id)).toContain('p-piano')
  })

  it('an interrupted put-back: the next tap or the next start finishes it, as if never cut off', async () => {
    for (const step of [null, 'plan', 'import', 'imported', 'apply'] as (Step | null)[]) {
      h.dirty.clear()
      h.base.clear()
      for (const k of [...h.kv.keys()]) if (k !== 'deviceId') h.kv.delete(k)
      for (const k of [...h.pages.keys()]) if (k !== META_SLUG) h.pages.delete(k)
      const before = await restored()
      h.failAt = step
      await putBack()
      expect(h.failAt, String(step)).toBeNull()
      /* the chip is still offered until the snapshot is in: tap again;
         after that, the next start finishes it */
      if (chip()) await putBack()
      else if (step) await relaunch()
      /* the end state is the uninterrupted one: the data and the brain as
         they were before the restore, one line, nothing left under way */
      expect({ step, local: await exported() }).toEqual({ step, local: before.local })
      expectBrainAsBefore(before.brain)
      expect(
        mewSaid(/^Put back:/).map((m) => m.body),
        String(step)
      ).toEqual([PUT_BACK_LINE])
      expect(h.kv.get('brainPutBack'), String(step)).toBeUndefined()
      expect(chip(), String(step)).toBeNull()
    }
  })

  it('on the web, a reload just after the snapshot is imported finishes the put-back; one before the import lets the restore stand', async () => {
    h.tauri = false
    const before = await restored()
    h.failAt = 'imported'
    await putBack()
    expect(h.failAt).toBeNull()
    /* the snapshot in memory goes with the reload; the local data is
       already the snapshot's, so the next start finishes the rest */
    await relaunch()
    expect(await exported()).toEqual(before.local)
    expectBrainAsBefore(before.brain)
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([PUT_BACK_LINE])
    expect(h.kv.get('brainPutBack')).toBeUndefined()

    /* cut off at the import itself, the reload leaves the restore as it was */
    for (const k of [...h.kv.keys()]) if (k !== 'deviceId') h.kv.delete(k)
    for (const k of [...h.pages.keys()]) if (k !== META_SLUG) h.pages.delete(k)
    h.dirty.clear()
    h.base.clear()
    await restored()
    const restoredCopy = await exported()
    h.failAt = 'import'
    await putBack()
    await relaunch()
    const now = await exported()
    expect({ ...now, chat: now.chat.length }).toEqual({
      ...restoredCopy,
      chat: restoredCopy.chat.length,
    })
    expect(memory().map((e) => e.id)).toContain('p-piano')
    expect(chip()).toBeNull()
    expect(h.kv.get('brainPutBack')).toBeUndefined()
  })

  it('a tap after changes names what it sets aside, and the confirming tap keeps a copy first that one tap brings back', async () => {
    const before = await restored()
    /* since the restore: the brain is away, a capture, and a block done (with
       MEW's line for it) */
    useMew.getState().updateSettings({ brainEnabled: false })
    await run(5_000)
    useMew.getState().capture('Call the dentist')
    useMew.getState().toggleComplete('b-old')
    await run(5_000)
    const imports = h.imports

    /* the tap names what it would set aside and waits for one more */
    await putBack()
    expect(h.imports).toBe(imports)
    expect(memory().some((e) => e.id === 'p-piano')).toBe(true)
    const ask = chat().at(-1)!
    expect(ask.body).toBe(
      'Putting it back sets aside what changed here since the restore: 1 block, 1 capture, 1 chat message and 1 memory change. I keep a copy of that first in Documents/MEW/mew-backup-before-put-back.json, and one tap brings it back.'
    )
    expect(ask.choices!.map((c) => [c.id.startsWith('set-aside-'), c.label])).toEqual([
      [true, 'put it back'],
    ])

    /* the confirming tap keeps that copy before anything is put back */
    h.calls.length = 0
    await useMew.getState().pickChoice(ask.id, ask.choices![0].id)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(h.calls.filter((c) => c === 'aside' || c === 'import')).toEqual(['aside', 'import'])
    const aside = JSON.parse(h.asideFile!) as { captures: { title: string }[] }
    expect(aside.captures.map((c) => c.title)).toEqual(['Call the dentist'])
    expect((await exported()).memory).toEqual(before.local.memory)
    expect(useMew.getState().captures).toEqual([])
    const line = chat().findLast((m) => /^Put back:/.test(m.body))!
    expect(line.body).toBe(
      "Put back: your data is as it was before the restore, and your brain's pages follow as soon as it answers. What changed since is kept in Documents/MEW/mew-backup-before-put-back.json, and one tap brings it back."
    )

    /* one tap brings it back, as a restore of that copy, with its own way back */
    const bring = line.choices!.find((c) => c.id.startsWith('bring-back-'))!
    expect(bring.label).toBe('bring it back')
    await useMew.getState().pickChoice(line.id, bring.id)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(useMew.getState().captures.map((c) => c.title)).toEqual(['Call the dentist'])
    expect(memory().some((e) => e.id === 'p-piano')).toBe(true)
    expect(chip()).not.toBeNull()
  })

  it('with nothing changed since the restore the tap acts at once; on the web the copy a put-back keeps lasts until a reload', async () => {
    h.tauri = false
    await restored()
    await putBack()
    expect(chat().some((m) => /^Putting it back/.test(m.body))).toBe(false)
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([PUT_BACK_LINE])

    /* a change, then a put-back: the copy it keeps is in memory here */
    for (const k of [...h.kv.keys()]) if (k !== 'deviceId') h.kv.delete(k)
    for (const k of [...h.pages.keys()]) if (k !== META_SLUG) h.pages.delete(k)
    h.dirty.clear()
    h.base.clear()
    await restored()
    useMew.getState().capture('Call the dentist')
    await putBack()
    const ask = chat().at(-1)!
    expect(ask.body).toBe(
      'Putting it back sets aside what changed here since the restore: 1 capture. I keep a copy of that first, for as long as this tab stays open, and one tap brings it back.'
    )
    await useMew.getState().pickChoice(ask.id, ask.choices![0].id)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(h.calls).not.toContain('aside')
    expect(mewSaid(/^Put back:/).at(-1)!.body).toBe(
      `${PUT_BACK_LINE} What changed since is kept while this tab stays open, and one tap brings it back.`
    )
    const bringing = () =>
      chat().some((m) => m.choices?.some((c) => c.id.startsWith('bring-back-')))
    expect(bringing()).toBe(true)
    await relaunch()
    expect(bringing()).toBe(false)
  })

  it('on the desktop, a copy whose file write fails is kept until MEW closes, and the line says so', async () => {
    await restored()
    useMew.getState().capture('Call the dentist')
    h.asideWriteFails = true
    await putBack()
    const ask = chat().at(-1)!
    await useMew.getState().pickChoice(ask.id, ask.choices![0].id)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(h.calls).not.toContain('aside')
    expect(mewSaid(/^Put back:/).at(-1)!.body).toBe(
      `${PUT_BACK_LINE} What changed since is kept until MEW closes, and one tap brings it back.`
    )
  })

  it('with brain records on, a rule changed since the restore is named, also once it reached the brain', async () => {
    await restored()
    /* the memory console's forget, outside chat, lands on the brain */
    useMew.getState().forgetStandingPref(pref('gym', 'starts 08:00'))
    await run(5_000)
    expect(h.dirty.size).toBe(0)
    const imports = h.imports
    await putBack()
    expect(h.imports).toBe(imports)
    expect(chat().at(-1)!.body).toBe(
      /* the forget's row, and the rule's row it replaces */
      'Putting it back sets aside what changed here since the restore: 2 memory changes. I keep a copy of that first in Documents/MEW/mew-backup-before-put-back.json, and one tap brings it back.'
    )
  })

  it('with brain records off, restore and put-back work on local data alone', async () => {
    await boot(false)
    const before = await exported()
    const writes = h.calls.filter((c) => !['snapshot', 'import', 'aside'].includes(c)).length
    await restore()
    expect(chip()!.msg.body).toBe(
      'Restored — the week, captures, chat, and memory are back. Keys stay per-device; check Settings if the brain needs one.'
    )
    await putBack()
    expect(await exported()).toEqual(before)
    expect(mewSaid(/^Put back:/).map((m) => m.body)).toEqual([
      'Put back: your data is as it was before the restore.',
    ])
    expect(h.calls.filter((c) => !['snapshot', 'import', 'aside'].includes(c))).toHaveLength(writes)
    expect(h.kv.get('brainPutBack')).toBeUndefined()
  })

  it("restoring another device's backup and putting it back leaves that device's history whole, on both", async () => {
    await boot()
    /* B, another machine on the same brain: two days of its own work, and
       a block of a machine long gone that B adopted (its origin has no
       page), land on B's pages after this device last read the brain */
    const B = 'd-b0000000'
    let onB: MemoryEvent[] = []
    const bLedger = createMemoryOutboxLedger({
      memory: new Map(),
      kv: new Map<string, unknown>([['deviceId', B]]),
    })
    await bLedger.setSyncState('b', { ...NO_SYNC_STATE, brainId: 'brain-one' })
    const b = (await import('../brainOutbox')).createBrainOutbox({
      openLedger: () => bLedger,
      brain: createGbrainHttp({ url: () => BRAIN, token: () => '', enabled: () => true }),
      brainKey: () => 'b',
      brainOn: () => true,
      link: () => BRAIN,
      memory: () => onB,
      mergeEvents: async (day, events) => {
        onB = [...onB.filter((e) => !isDayEvent(e) || e.dayKey !== day), ...events]
        return true
      },
      ready: () => true,
      now: () => Date.now(),
    })
    const mine = [
      { ...done('b-mon', T0, 'Gym', '2026-06-04'), by: B },
      { ...done('b-tue', T0, 'Piano', '2026-06-05'), by: B },
      { ...done('gone-tue', T0, 'Run', '2026-06-05'), by: 'd-gone0000' },
    ]
    const ofB = (list: MemoryEvent[]) => list.filter((e) => mine.some((m) => m.id === e.id))
    onB = [...mine]
    await b.save(mine)
    await b.drain(true)
    const dayOfB = (day: string) =>
      parseRecord(h.pages.get(slugOfRef({ rec: 'events', day }, B))?.body ?? '')
    expect(dayOfB('2026-06-04')).toMatchObject({ events: [{ id: 'b-mon' }] })

    /* this device restores B's backup: all of that, and one more block of
       the machine long gone, which no page here holds */
    const before = await exported()
    h.imports = 0
    await useMew.getState().importData(
      JSON.stringify({
        blocks: [],
        captures: [],
        chat: [],
        memory: [...mine, { ...done('gone-wed', T0, 'Swim', '2026-06-04'), by: 'd-gone0000' }],
      })
    )
    await run(5_000)
    await putBack()
    /* the data as before, with B's days as the brain holds them */
    const back = await exported()
    expect({ ...back, memory: back.memory.filter((e) => !ofB([e]).length) }).toEqual(before)
    expect(ofB(back.memory)).toEqual(mine)

    /* the block only this device put on the brain goes with a removal mark;
       none of B's carries one, on any page, its adopted one included */
    expect(onBrain(daySlug('2026-06-04'))).toMatchObject({
      events: [],
      marks: [{ id: 'gone-wed', state: 'removed' }],
    })
    const marked = [...h.pages.values()].flatMap((p) => {
      const r = parseRecord(p.body)
      return r?.rec === 'events' ? (r.marks ?? []).map((m) => m.id) : []
    })
    expect(marked).toEqual(['gone-wed'])

    /* B's history stays whole: on B after its next sync, and here once this
       device reads the brain again */
    await b.drain(true)
    expect(ofB(onB)).toEqual(mine)
    expect(onB.map((e) => e.id)).not.toContain('gone-wed')
    await run(RECONCILE_EVERY_MS)
    const days = memory()
      .filter(isDayEvent)
      .map((e) => e.id)
    expect(days).toEqual(expect.arrayContaining(['b-mon', 'b-tue', 'gone-tue']))
    expect(days).not.toContain('gone-wed')
  })
})
