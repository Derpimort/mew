/* Task 114, through the REAL store: with the memory switch off and a brain
   connected, a put-back takes back from the brain what the restore sent
   there.

   With the switch off, the brain mirrors this device's rules: a restore's
   start reads the brain's list, and its replay sends each rule of the
   backup the brain lacks (prefReplayPlan's `remember`). A put-back's replay
   only lets go of rules its copy has let go. So a rule the backup brought
   that the copy from before never had stayed on the brain, and it went on
   shaping the week as the brain's own: after "Put back: your data is as it
   was before the restore", the backup's rule was still in force.

   The rows, each on a brain MEW reads with the switch off:
   - a brain never moved (the older pages): the backup's rule this device
     lacks is let go there, a rule the brain held before stays as it was,
     and one the restore changed there goes back to the brain's own copy;
   - a brain MEW has moved into (its records): the backup's rule is retired;
   - a brain that does not answer at the put-back: the rule stays out here,
     and the brain lets it go once it answers.

   The harness is brain-switch-off.test.ts's: the shared in-memory storage
   (with brain-putback.test.ts's export and import over it), the Map-backed
   ledger, and a brain that keeps pages as the pinned gbrain
   does, takes the older writes (ingest), answers the older rulebook read
   (listPrefs) and its health honestly, and logs every write and list read.
   The web build is used, so a restore's way back lives in the tab. Each row
   has a brain of its own (the replay claims a rule once per brain for the
   whole run). */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainPage, BrainRecordPage } from '../../adapters/brain/types'
import {
  META_SLUG,
  RECORD_V,
  hash64,
  parseRecord,
  prefFromBody,
  prefSlug,
} from '../../adapters/brain/records'
import { renderRecord, slugOfRef, stateKey } from '../../adapters/brain/recordRender'
import { forgottenPrefPage, prefPage } from '../../adapters/brain/senses'
import type { BaseRow, DirtyRow } from '../../adapters/brain/syncStore'
import { choicesActive } from '../../domain/choices'
import type { MemoryEvent, PrefPayload, Settings } from '../../domain/types'
import { setLoggerSink } from '../../adapters/logger'
import {
  aiAdapterMock,
  clearTimersKeepClock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

const h = vi.hoisted(() => ({
  dirty: new Map<string, DirtyRow>(),
  base: new Map<string, BaseRow>(),
  kv: new Map<string, unknown>(),
  /* the brain: slug → page, with the server's own times (ms) */
  pages: new Map<
    string,
    { body: string; tags: string[]; updatedAt: number; deletedAt: number | null }
  >(),
  stamp: 0,
  /* every write the brain was asked for, and every read of its rulebook */
  writes: [] as string[],
  lists: 0,
  /* the brain is not answering: writes are lost, reads come back empty */
  down: false,
  /* review M1: the brain holds the next write of this page until `until` */
  hold: null as { slug: string; until: Promise<void>; reached: boolean } | null,
  /* review m1: the brain goes quiet right after it takes this older page */
  quietAfter: null as string | null,
  /* task 279 (b): the brain takes this page, and its answer is lost (an
     ingest answers false, a putRecord throws), once */
  lostAnswer: null as string | null,
  /* the desktop: a restore's way back is a file (the web keeps it in the tab) */
  tauri: false,
  /* the way back's file, and the one temp file its writes share */
  file: null as string | null,
  temp: null as string | null,
  /* the other copies (the earlier way back, a put-back's set-aside copy) */
  others: {} as Record<string, string>,
  /* the next write of the way back's file waits before its rename */
  copyHold: null as { until: Promise<void>; reached: boolean } | null,
  /* task 279 (review m2): the way back's file is there and does not open
     (task 141: a cloud-only file while offline) */
  unreadable: false,
  /* task 279 (review m3): each read of the way back's file waits here until
     the row lets it go */
  reads: null as (() => void)[] | null,
  /* task 290: the next put-back's import commits, with its mark, and the
     window closes before it lands on screen */
  cutAfterImport: false,
}))

/* the backup shape, as brain-putback.test.ts has it: an export and an
   import of the week, captures, chat and memory (the harness's own storage
   imports nothing), with the settings an import brings (SEC 2) and the
   put-back's mark, committed with the tables (task 110) */
vi.mock('../../adapters/storage', async () => {
  const { PUT_BACK_LANDED_KEY, restoredSettings } = await import('../../adapters/storage-port')
  const real = storageMock()
  const tables = ['blocks', 'captures', 'chat', 'memory'] as const
  return {
    ...real,
    createDexieStorage: () => {
      const base = real.createDexieStorage()
      return {
        ...base,
        exportJson: async () =>
          JSON.stringify({
            blocks: [...fakeDb.blocks.values()],
            captures: [...fakeDb.captures.values()],
            chat: fakeDb.chatAsc(),
            memory: [...fakeDb.memory.values()],
            settings: fakeDb.settings,
          }),
        importJson: async (json: string, opts: { putBack?: string } = {}) => {
          const state = JSON.parse(json) as Record<(typeof tables)[number], { id: string }[]> & {
            settings?: Settings
          }
          for (const t of tables) {
            fakeDb[t].clear()
            for (const row of state[t] ?? []) fakeDb[t].set(row.id, row)
          }
          if (state.settings)
            fakeDb.settings = restoredSettings(state.settings, fakeDb.settings, {
              putBack: !!opts.putBack,
            }).settings
          if (opts.putBack) h.kv.set(PUT_BACK_LANDED_KEY, opts.putBack)
          else h.kv.delete(PUT_BACK_LANDED_KEY)
          if (opts.putBack && h.cutAfterImport) {
            h.cutAfterImport = false
            throw new Error('the window closed')
          }
        },
        putBackLanded: async () => (h.kv.get(PUT_BACK_LANDED_KEY) as string | undefined) ?? null,
        putBackSaid: async (id: string) => {
          if (h.kv.get(PUT_BACK_LANDED_KEY) === id) h.kv.delete(PUT_BACK_LANDED_KEY)
        },
      }
    },
  }
})
vi.mock('../../adapters/brain/syncStore', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../adapters/brain/syncStore')>()
  return {
    ...real,
    createDexieOutboxLedger: () =>
      real.createMemoryOutboxLedger({
        memory: fakeDb.memory as Map<string, MemoryEvent>,
        dirty: h.dirty,
        base: h.base,
        kv: h.kv,
      }),
  }
})
vi.mock('../../adapters/desktop', () => ({
  ...desktopMock(),
  isTauri: () => h.tauri,
  /* where each way back's copy sits, as the desktop names it (task 305's
     line says it) */
  restoreSnapshotPath: (which = 'restore') =>
    `Documents/MEW/mew-backup-before-${which === 'earlier' ? 'earlier-restore' : which}.json`,
  /* the way back's copy as the shell writes a file whole: its own temp
     file first, then a rename over the file, with one temp name per file
     (desktopShell's writeWhole). A rename whose temp file is gone fails,
     and the write answers false */
  writeRestoreSnapshot: async (json: string, which = 'restore') => {
    if (!h.tauri) return null
    if (which !== 'restore') {
      h.others[which] = json
      return true
    }
    h.temp = json
    const hold = h.copyHold
    if (hold && !hold.reached) {
      hold.reached = true
      await hold.until
    }
    if (h.temp === null) return false
    h.file = h.temp
    h.temp = null
    return true
  },
  readRestoreSnapshot: async (which = 'restore') => {
    if (!h.tauri) return null
    if (which !== 'restore') return h.others[which] ?? null
    if (h.unreadable) throw new Error('the copy does not open')
    const reads = h.reads
    if (reads) await new Promise<void>((go) => reads.push(go))
    return h.file
  },
}))
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', async () => {
  const { prefFromBody } = await import('../../adapters/brain/records')
  /* the server's clock: never twice the same instant */
  const now = () => (h.stamp = Math.max(Date.now(), h.stamp + 1))
  /* a write of the held page waits until the row lets it go */
  const held = async (slug: string) => {
    const hold = h.hold
    if (!hold || hold.slug !== slug || hold.reached) return
    hold.reached = true
    await hold.until
  }
  const iso = (ms: number) => new Date(ms).toISOString()
  const write = (slug: string, body: string, tags: string[]) => {
    const was = h.pages.get(slug)
    if (was?.body === body) return
    h.pages.set(slug, {
      body,
      tags: [...new Set([...(was?.tags ?? []), ...tags])],
      updatedAt: now(),
      deletedAt: was?.deletedAt ?? null,
    })
  }
  return {
    createGbrainHttp: (cfg: { enabled: () => boolean }) => ({
      async ingest(page: BrainPage) {
        /* the port's own: a write that did not land answers false */
        if (!cfg.enabled() || !page.body || h.down) return false
        await held(page.slug)
        h.writes.push(`ingest ${page.slug}`)
        write(page.slug, page.body, page.tags ?? [])
        if (h.quietAfter === page.slug) h.down = true
        if (h.lostAnswer === page.slug) {
          h.lostAnswer = null
          return false
        }
        return true
      },
      async putRecord(page: BrainRecordPage) {
        if (!cfg.enabled() || h.down) throw new Error('brain is not answering')
        await held(page.slug)
        h.writes.push(`put ${page.slug}`)
        write(page.slug, page.body, page.tags)
        if (h.lostAnswer === page.slug) {
          h.lostAnswer = null
          throw new Error('the answer was lost')
        }
      },
      async getPage(slug: string): Promise<BrainPage | null> {
        if (!cfg.enabled() || h.down) throw new Error('brain is not answering')
        const p = h.pages.get(slug)
        if (!p || p.deletedAt !== null) return null
        return { slug, body: p.body, updatedAt: iso(p.updatedAt) }
      },
      async listChanged(after?: string, opts?: { includeDeleted?: boolean; tag?: string }) {
        if (!cfg.enabled()) throw new Error('brain is not enabled')
        const since = after ? Date.parse(after) - 60_000 : Number.NEGATIVE_INFINITY
        const tag = opts?.tag ?? 'mew-record'
        const pages = [...h.pages.entries()]
          .filter(
            ([, p]) =>
              p.tags.includes(tag) &&
              p.updatedAt > since &&
              (opts?.includeDeleted || p.deletedAt === null)
          )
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
        const p = h.pages.get(slug)
        if (p && p.deletedAt !== null) Object.assign(p, { deletedAt: null, updatedAt: now() })
      },
      async recall() {
        return cfg.enabled() ? [] : null
      },
      async health() {
        return cfg.enabled() && !h.down
      },
      /* the older rulebook read: the newest 30 pages tagged preference, each
         parsed as the port parses it */
      async listPrefs(): Promise<PrefPayload[]> {
        if (!cfg.enabled() || h.down) return []
        h.lists++
        return [...h.pages.entries()]
          .filter(([slug, p]) => slug.startsWith('pref/') && p.tags.includes('preference'))
          .filter(([, p]) => p.deletedAt === null)
          .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
          .slice(0, 30)
          .map(([, p]) => prefFromBody(p.body))
          .filter((p): p is PrefPayload => p !== null)
      },
      async links() {
        return []
      },
    }),
  }
})
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { activePrefsFrom, refreshBrainPrefs, useMew } from '../store'
import { setBrainRecords } from '../brainSync'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)
const DAY = 86_400_000
/* a profile with a week in it (an empty one is seeded fresh) */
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

/* this device before the restore: gym at 7 */
const T0 = WED.getTime() - 5 * DAY
const MINE: MemoryEvent[] = [row('p-gym', T0, pref('gym', 'starts 07:00'))]
/* the backup: an older copy with gym at 8, piano (a rule this device never
   had), swim as the brain holds it, and yoga an hour later than the brain */
const BACKUP = JSON.stringify({
  blocks: [{ ...REVIEW, id: 'b-old', title: 'Old review' }],
  captures: [],
  chat: [],
  memory: [
    row('p-gym-old', T0 - DAY, pref('gym', 'starts 08:00')),
    row('p-piano', T0 - DAY, pref('piano', 'starts 18:00')),
    row('p-swim', T0 - DAY, pref('swim', 'starts 06:00')),
    row('p-yoga', T0 - DAY, pref('yoga', 'starts 20:00')),
  ],
})

const run = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const boot = async (brainUrl: string) => {
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    blocks: [REVIEW] as never,
    memory: MINE,
    /* your own gbrain, with memory kept on this device (the switch off) */
    settings: {
      sustenance: 'off',
      brainEnabled: true,
      brainUrl,
      brainRecords: false,
    } as never,
    pristine,
  })
  await run(5_000)
}
/* the next launch (a reload on the web): every timer gone, the store
   emptied, then hydrated */
const relaunch = async () => {
  clearTimersKeepClock()
  useMew.setState(pristine, true)
  await useMew.getState().hydrate()
  await run(5_000)
}
const restore = async () => {
  await useMew.getState().importData(BACKUP)
  await run(5_000)
}
const chat = () => useMew.getState().chat
const mewSaid = (re: RegExp) => chat().filter((m) => m.role === 'mew' && re.test(m.body))
const chip = () => {
  const msg = chat().findLast((m) => m.choices?.some((c) => c.id.startsWith('put-back-')))
  return msg ? { msg, choice: msg.choices!.find((c) => c.id.startsWith('put-back-'))! } : null
}
const tap = async (msgId: string, choiceId: string) => {
  await useMew.getState().pickChoice(msgId, choiceId)
  await settle((ms) => vi.advanceTimersByTime(ms))
  await run(5_000)
}
/* the restore's chip; a set-aside ask it posts first is answered (what the
   brain's own lines add since the restore is no claim here) */
const putBack = async () => {
  const c = chip()
  if (!c) throw new Error('no put-back chip')
  await tap(c.msg.id, c.choice.id)
  const ask = chat().at(-1)
  const aside = ask?.choices?.find((x) => x.id.startsWith('set-aside-'))
  if (ask && aside) await tap(ask.id, aside.id)
}
/* the rules the planners read with the switch off: this device's, then
   the brain's list */
const rulebook = () =>
  activePrefsFrom(useMew.getState().memory, useMew.getState().brainPrefs)
    .map((p) => `${p.match} ${p.value}`)
    .sort()
/* this device's own rules */
const ownRules = () =>
  activePrefsFrom(useMew.getState().memory, null)
    .map((p) => `${p.match} ${p.value}`)
    .sort()
/** what a brain never moved says of a rule at its older page: its value,
    'let go', or null for no page */
const olderPage = (match: string): string | null => {
  const p = h.pages.get(prefSlug({ kind: 'time-default', match }))
  if (!p || p.deletedAt !== null) return null
  if (p.body === forgottenPrefPage({ kind: 'time-default', match }).body) return 'let go'
  return prefFromBody(p.body)?.value ?? p.body
}
/** what a brain MEW moved into says of a rule at its record */
const recordOf = (match: string) => {
  const slug = slugOfRef(
    {
      rec: 'preference',
      key: stateKey({ kind: 'preference', pref: pref(match, '') } as MemoryEvent)!,
    },
    h.kv.get('deviceId') as string
  )
  const p = h.pages.get(slug)
  const rec = (p && p.deletedAt === null ? parseRecord(p.body) : null) as {
    rec?: string
    status?: string
    event?: { pref?: { value?: string } }
  } | null
  return rec?.rec === 'preference'
    ? { status: rec.status, value: rec.event?.pref?.value ?? null }
    : null
}
/** an older page another MEW wrote for a rule only the brain holds */
const brainHolds = (p: PrefPayload) => {
  const page = prefPage(p)
  const was = h.pages.get(page.slug)
  h.pages.set(page.slug, {
    body: page.body!,
    tags: [...new Set([...(was?.tags ?? []), ...(page.tags ?? [])])],
    updatedAt: (h.stamp = Math.max(Date.now(), h.stamp + 1)),
    deletedAt: null,
  })
}
/** what a promise came to, read without awaiting it (a held one would
    stall the fake clock) */
const settled = <T>(p: Promise<T>) => {
  const out: { done: boolean; value?: T } = { done: false }
  void p.then((value) => Object.assign(out, { done: true, value }))
  return out
}
/** the restore a way back's file belongs to */
const fileId = () =>
  h.file
    ? ((JSON.parse(h.file) as { restoreSnapshot?: { id?: string } }).restoreSnapshot?.id ?? null)
    : null
/** the rules the way back's file notes its restore's replay sent */
const fileNotes = () =>
  h.file
    ? (
        (JSON.parse(h.file) as { restoreSnapshot?: { brainSent?: { match: string }[] } })
          .restoreSnapshot?.brainSent ?? []
      )
        .map((s) => s.match)
        .sort()
    : null
/** the brain's list a way back's copy keeps (task 290), as the rulebook
    prints it, less this device's own gym (a boot's replay sends the brain a
    copy of it, and a put-back takes gym from its copy either way); null
    where the copy keeps none, 'none' where it says nothing */
const hadIn = (json: string | null | undefined) => {
  const had = json
    ? (JSON.parse(json) as { restoreSnapshot?: { had?: PrefPayload[] | null } }).restoreSnapshot
        ?.had
    : undefined
  return had
    ? had
        .map((p) => `${p.match} ${p.value}`)
        .filter((r) => r !== 'gym starts 07:00')
        .sort()
    : (had ?? 'none')
}
/** the brain's own two rules, as it held them before any restore */
const BRAIN_OWN = ['swim starts 06:00', 'yoga starts 19:00']
/** the restore a copy belongs to */
const idIn = (json: string | null | undefined) =>
  json
    ? ((JSON.parse(json) as { restoreSnapshot?: { id?: string } }).restoreSnapshot?.id ?? null)
    : null
/** review M1: the brain holds the next write of `slug` until `open()` */
const holdAt = (slug: string) => {
  let open = () => {}
  const hold = { slug, until: new Promise<void>((done) => (open = done)), reached: false }
  h.hold = hold
  return { hold, open: () => open() }
}
/** a rule's record on a brain MEW moved into */
const recordSlug = (match: string) =>
  slugOfRef(
    {
      rec: 'preference',
      key: stateKey({ kind: 'preference', pref: pref(match, '') } as MemoryEvent)!,
    },
    h.kv.get('deviceId') as string
  )
/** the restore's chip, tapped while the brain holds a page; a set-aside
    ask it posts first is answered while the page is still held, and then
    the page is let go */
const putBackWhileHeld = async (open: () => void) => {
  const c = chip()
  if (!c) throw new Error('no put-back chip')
  const first = useMew.getState().pickChoice(c.msg.id, c.choice.id)
  await run(1_000)
  const ask = chat().at(-1)
  const aside = ask?.choices?.find((x) => x.id.startsWith('set-aside-'))
  const confirmed = ask && aside ? useMew.getState().pickChoice(ask.id, aside.id) : first
  await run(1_000)
  open()
  await Promise.all([first, confirmed])
  await settle((ms) => vi.advanceTimersByTime(ms))
  await run(5_000)
}

/* the outbox loads on first use; a module load is real time, which fake
   timers cannot advance, so it loads once here, as a running app has it */
beforeAll(async () => {
  await import('../brainOutbox')
  /* the backup chunk too: a second restore keeps the first one's way back */
  await import('../backupCare')
})
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(WED)
  h.dirty.clear()
  h.base.clear()
  /* the ledger starts empty; the device keeps its id, as the outbox does */
  for (const k of [...h.kv.keys()]) if (k !== 'deviceId') h.kv.delete(k)
  h.pages.clear()
  h.writes.length = 0
  h.lists = 0
  h.stamp = 0
  h.down = false
  h.hold = null
  h.quietAfter = null
  h.lostAnswer = null
  h.tauri = false
  h.file = null
  h.temp = null
  h.others = {}
  h.copyHold = null
  h.unreadable = false
  h.reads = null
  h.cutAfterImport = false
  setBrainRecords(false)
})
afterEach(() => {
  setBrainRecords(false)
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('task 114: with the switch off, a put-back takes back from the brain what the restore sent', () => {
  it("a brain never moved: the backup's rule this device lacks is let go there, a rule the brain held stays, and one the restore changed there goes back", async () => {
    /* the brain holds two rules only it has: swim at 6 and yoga at 7pm */
    brainHolds(pref('swim', 'starts 06:00'))
    brainHolds(pref('yoga', 'starts 19:00'))
    await boot('http://brain-older.example.test:3131')
    expect(rulebook(), 'SPEC: this device plans gym, and the brain adds its two').toEqual([
      'gym starts 07:00',
      'swim starts 06:00',
      'yoga starts 19:00',
    ])

    await restore()
    expect(olderPage('piano'), "SPEC: the restore's replay sent the backup's piano").toBe(
      'starts 18:00'
    )
    expect(olderPage('yoga'), "SPEC: and the backup's yoga over the brain's").toBe('starts 20:00')
    expect(rulebook(), 'SPEC: the backup plans piano').toContain('piano starts 18:00')

    await putBack()
    expect(
      mewSaid(/^Put back: your data is as it was before the restore\./),
      'SPEC: the put-back is said'
    ).toHaveLength(1)
    expect(ownRules(), "SPEC: this device's own rules are as before").toEqual(['gym starts 07:00'])
    expect.soft(olderPage('piano'), "the backup's piano is let go on the brain").toBe('let go')
    expect.soft(olderPage('yoga'), "yoga goes back to the brain's own copy").toBe('starts 19:00')
    expect.soft(olderPage('swim'), 'swim, which the brain held, stays').toBe('starts 06:00')
    expect.soft(olderPage('gym'), "gym is this device's again").toBe('starts 07:00')
    expect(rulebook(), 'the week plans as before the restore: no piano').toEqual([
      'gym starts 07:00',
      'swim starts 06:00',
      'yoga starts 19:00',
    ])
  })

  it("a brain MEW moved into: the backup's rule this device lacks is retired there", async () => {
    const meta = renderRecord({
      rec: 'meta',
      format: RECORD_V,
      brainId: 'brain-two',
      migratedAt: 0,
    })
    h.pages.set(META_SLUG, { body: meta.body, tags: meta.tags, updatedAt: 1, deletedAt: null })
    await boot('http://brain-moved.example.test:3131')
    expect(recordOf('gym'), 'SPEC: the launch sent gym as its record').toEqual({
      status: 'active',
      value: 'starts 07:00',
    })

    await restore()
    expect(recordOf('piano'), "SPEC: the restore's replay sent the backup's piano").toEqual({
      status: 'active',
      value: 'starts 18:00',
    })

    await putBack()
    expect(ownRules(), "SPEC: this device's own rules are as before").toEqual(['gym starts 07:00'])
    expect.soft(recordOf('gym'), "gym is this device's again").toEqual({
      status: 'active',
      value: 'starts 07:00',
    })
    expect
      .soft(rulebook(), 'the week plans as before the restore: no piano')
      .not.toContain('piano starts 18:00')
    expect(recordOf('piano')?.status, "the backup's piano is retired on the brain").toBe('retired')
  })

  it('the brain does not answer at the put-back: the rule stays out here, and the brain lets it go once it answers', async () => {
    await boot('http://brain-away.example.test:3131')
    await restore()
    expect(olderPage('piano'), "SPEC: the restore's replay sent the backup's piano").toBe(
      'starts 18:00'
    )

    h.down = true
    await putBack()
    expect(ownRules(), "SPEC: this device's own rules are as before").toEqual(['gym starts 07:00'])
    expect(olderPage('piano'), 'SPEC: the brain heard nothing while away').toBe('starts 18:00')

    /* the brain answers again, and the next start reads its list */
    h.down = false
    const lists = h.lists
    await relaunch()
    expect(h.lists, "SPEC: the start read the brain's list").toBeGreaterThan(lists)
    expect.soft(olderPage('piano'), "the backup's piano is let go on the brain").toBe('let go')
    expect(rulebook(), 'the week plans as before the restore: no piano').not.toContain(
      'piano starts 18:00'
    )
  })
})

describe("task 114 (review M1): a put-back while the restore's replay is still sending", () => {
  /* row 1's brain: never moved, holding swim at 6 and yoga at 7pm. The
     restore's replay sends the backup's yoga first, then piano, then gym
     (newest first; swim already matches) */
  it.each([
    ['its first page', 'yoga', 'http://brain-held-first.example.test:3131'],
    ['a later page', 'gym', 'http://brain-held-later.example.test:3131'],
  ])(
    'a brain never moved, the replay held at %s (%s): after the put-back, what it sent is taken back too',
    async (_at, match, url) => {
      brainHolds(pref('swim', 'starts 06:00'))
      brainHolds(pref('yoga', 'starts 19:00'))
      await boot(url)
      const { hold, open } = holdAt(prefSlug({ kind: 'time-default', match }))
      await restore()
      expect(hold.reached, "SPEC: the brain holds the replay's page").toBe(true)

      await putBackWhileHeld(open)
      expect(
        mewSaid(/^Put back: your data is as it was before the restore\./),
        'SPEC: the put-back is said'
      ).toHaveLength(1)
      expect(ownRules(), "SPEC: this device's own rules are as before").toEqual([
        'gym starts 07:00',
      ])
      expect
        .soft([null, 'let go'], "the backup's piano is on the brain in no form that applies")
        .toContain(olderPage('piano'))
      expect.soft(olderPage('yoga'), "yoga is the brain's own copy").toBe('starts 19:00')
      expect.soft(olderPage('swim'), 'swim, which the brain held, stays').toBe('starts 06:00')
      expect.soft(olderPage('gym'), "gym is this device's").toBe('starts 07:00')
      expect(rulebook(), 'the week plans as before the restore').toEqual([
        'gym starts 07:00',
        'swim starts 06:00',
        'yoga starts 19:00',
      ])
    }
  )

  /* offWrite's own loop: the records go yoga, swim, piano, gym */
  it("a brain MEW moved into, the replay held at piano's record: after the put-back, piano is retired there", async () => {
    const meta = renderRecord({
      rec: 'meta',
      format: RECORD_V,
      brainId: 'brain-three',
      migratedAt: 0,
    })
    h.pages.set(META_SLUG, { body: meta.body, tags: meta.tags, updatedAt: 1, deletedAt: null })
    await boot('http://brain-moved-held.example.test:3131')
    expect(recordOf('gym'), 'SPEC: the launch sent gym as its record').toEqual({
      status: 'active',
      value: 'starts 07:00',
    })
    const { hold, open } = holdAt(recordSlug('piano'))
    await restore()
    expect(hold.reached, "SPEC: the brain holds piano's record").toBe(true)

    await putBackWhileHeld(open)
    expect(
      mewSaid(/^Put back: your data is as it was before the restore\./),
      'SPEC: the put-back is said'
    ).toHaveLength(1)
    expect(ownRules(), "SPEC: this device's own rules are as before").toEqual(['gym starts 07:00'])
    expect.soft(recordOf('gym'), "gym is this device's").toEqual({
      status: 'active',
      value: 'starts 07:00',
    })
    expect
      .soft(rulebook(), 'the week plans as before the restore: no piano')
      .not.toContain('piano starts 18:00')
    expect(recordOf('piano')?.status, "the backup's piano is retired on the brain").toBe('retired')
  })

  /* review m1: the older pages' loop asks the brain after each page whether
     it is still there. Row 1's brain goes quiet right after it takes the
     replay's piano page (yoga's went first; gym's waits) */
  it("a brain never moved that goes quiet right after the replay's piano page: once it answers, the put-back lets piano go there", async () => {
    brainHolds(pref('swim', 'starts 06:00'))
    brainHolds(pref('yoga', 'starts 19:00'))
    await boot('http://brain-quiet-after.example.test:3131')
    h.quietAfter = prefSlug({ kind: 'time-default', match: 'piano' })
    await restore()
    expect(olderPage('piano'), "SPEC: the replay's piano page went").toBe('starts 18:00')
    expect(h.down, 'SPEC: and the brain went quiet right after it').toBe(true)
    expect(olderPage('gym'), "SPEC: gym's page waited").toBe('starts 07:00')

    /* the brain answers again */
    h.down = false
    await putBack()
    expect(
      mewSaid(/^Put back: your data is as it was before the restore\./),
      'SPEC: the put-back is said'
    ).toHaveLength(1)
    expect(ownRules(), "SPEC: this device's own rules are as before").toEqual(['gym starts 07:00'])
    expect.soft(olderPage('piano'), "the backup's piano is let go on the brain").toBe('let go')
    expect.soft(olderPage('yoga'), "yoga is the brain's own copy").toBe('starts 19:00')
    expect.soft(olderPage('swim'), 'swim, which the brain held, stays').toBe('starts 06:00')
    expect.soft(olderPage('gym'), "gym is this device's").toBe('starts 07:00')
    expect(rulebook(), 'the week plans as before the restore: no piano').toEqual([
      'gym starts 07:00',
      'swim starts 06:00',
      'yoga starts 19:00',
    ])
  })
})

describe("review (#470 m3): a restore's first copy goes in the line its notes are written in", () => {
  /* the desktop, where the way back is a file. A first restore's replay is
     held at its first page (yoga's), and a second restore begins. Its first
     copy is written while that page goes and is noted, and a noted send
     writes the copy again */
  it("a send of the first restore noted while the second's first copy is written: the file ends as the second restore's copy, and that restore lands", async () => {
    h.tauri = true
    brainHolds(pref('swim', 'starts 06:00'))
    brainHolds(pref('yoga', 'starts 19:00'))
    await boot('http://brain-two-restores.example.test:3131')
    const { hold, open } = holdAt(prefSlug({ kind: 'time-default', match: 'yoga' }))
    await restore()
    const first = fileId()
    expect(first, "SPEC: the first restore's copy is on disk").toBe(
      useMew.getState().restoreSnapshot?.id
    )
    expect(hold.reached, "SPEC: its replay waits at yoga's page").toBe(true)

    let letGo = () => {}
    h.copyHold = { until: new Promise<void>((r) => (letGo = r)), reached: false }
    const second = settled(useMew.getState().importData(BACKUP))
    await run(1_000)
    expect(h.copyHold.reached, "SPEC: the second restore's first copy is being written").toBe(true)

    /* yoga's page goes, and its send is noted */
    open()
    await run(1_000)
    expect(olderPage('yoga'), "SPEC: the first restore's yoga page went").toBe('starts 20:00')
    letGo()
    await run(5_000)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)

    expect(second, 'the second restore lands').toEqual({ done: true, value: 'restored' })
    const now = useMew.getState().restoreSnapshot?.id
    expect(now, 'SPEC: a second way back is held').not.toBe(first)
    expect(fileId(), "the file holds the second restore's copy").toBe(now)
  })
})

describe('task 279: a put-back takes back what the restore sent the brain on the paths #465 left', () => {
  /* the rulebook here before each row's restore: this device's gym, and
     the two rules only the brain holds */
  const BEFORE = ['gym starts 07:00', 'swim starts 06:00', 'yoga starts 19:00']

  /* (a) the desktop, where the way back is a file a start reads. The brain
     is away at the restore, so its replay sends nothing then; MEW restarts,
     and the brain answers at that start, whose replay is the first to send
     the backup's rules */
  it("(a) a replay that first runs after a restart: after the put-back and one start, the backup's piano is let go on the brain, and the rulebook is as before", async () => {
    h.tauri = true
    brainHolds(pref('swim', 'starts 06:00'))
    brainHolds(pref('yoga', 'starts 19:00'))
    await boot('http://brain-after-restart.example.test:3131')
    expect(rulebook(), 'SPEC: the rulebook before the restore').toEqual(BEFORE)

    h.down = true
    await restore()
    const id = useMew.getState().restoreSnapshot?.id
    expect(fileId(), "SPEC: the restore's way back is on disk").toBe(id)
    expect(olderPage('piano'), 'SPEC: the brain heard nothing at the restore').toBeNull()

    h.down = false
    await relaunch()
    expect(
      useMew.getState().restoreSnapshot,
      'SPEC: after a start the copy on disk alone'
    ).toBeNull()
    expect(olderPage('piano'), "SPEC: the start's replay sent the backup's piano").toBe(
      'starts 18:00'
    )
    expect(olderPage('yoga'), "SPEC: and the backup's yoga over the brain's").toBe('starts 20:00')

    await putBack()
    expect(
      mewSaid(/^Put back: your data is as it was before the restore\./),
      'SPEC: the put-back is said'
    ).toHaveLength(1)
    expect(ownRules(), "SPEC: this device's own rules are as before").toEqual(['gym starts 07:00'])
    await relaunch()
    expect.soft(olderPage('piano'), "the backup's piano is let go on the brain").toBe('let go')
    expect.soft(olderPage('yoga'), "yoga goes back to the brain's own copy").toBe('starts 19:00')
    expect.soft(olderPage('swim'), 'swim, which the brain held, stays').toBe('starts 06:00')
    expect(rulebook(), 'the week plans as before the restore: no piano').toEqual(BEFORE)
  })

  /* review m1: a start's replay writes what it notes into the copy on disk,
     which is all a later start has. (The harness's relaunch keeps the
     store's module, so the notes in memory outlive it here: the claim is
     the copy itself, and the put-back after a further start stands beside
     it.) */
  it("(a) and a further start before the put-back: the copy on disk holds what the start's replay sent, and after the put-back and one start piano is let go", async () => {
    h.tauri = true
    brainHolds(pref('swim', 'starts 06:00'))
    brainHolds(pref('yoga', 'starts 19:00'))
    await boot('http://brain-further-start.example.test:3131')
    expect(rulebook(), 'SPEC: the rulebook before the restore').toEqual(BEFORE)

    h.down = true
    await restore()
    expect(fileNotes(), 'SPEC: the copy on disk notes nothing sent at the restore').toEqual([])

    h.down = false
    await relaunch()
    expect(
      useMew.getState().restoreSnapshot,
      'SPEC: after a start the copy on disk alone'
    ).toBeNull()
    expect(olderPage('piano'), "SPEC: the start's replay sent the backup's piano").toBe(
      'starts 18:00'
    )
    expect(fileNotes(), "the copy on disk notes what the start's replay sent").toEqual([
      'gym',
      'piano',
      'yoga',
    ])

    const wrote = h.writes.length
    await relaunch()
    expect(
      h.writes.slice(wrote).filter((w) => w.includes('pref/')),
      "SPEC: the further start's replay sends no rule"
    ).toEqual([])

    await putBack()
    expect(
      mewSaid(/^Put back: your data is as it was before the restore\./),
      'SPEC: the put-back is said'
    ).toHaveLength(1)
    expect(ownRules(), "SPEC: this device's own rules are as before").toEqual(['gym starts 07:00'])
    await relaunch()
    expect.soft(olderPage('piano'), "the backup's piano is let go on the brain").toBe('let go')
    expect.soft(olderPage('yoga'), "yoga goes back to the brain's own copy").toBe('starts 19:00')
    expect(rulebook(), 'the week plans as before the restore: no piano').toEqual(BEFORE)
  })

  /* review m2: the copy is there at a start and does not open (task 141);
     that start's replay sends nothing of the backup's, and the next start,
     where it opens, sends and notes */
  it("(a) a start where the copy on disk does not open: its replay sends no rule of the backup's; the next start's does, and after the put-back and one start piano is let go", async () => {
    h.tauri = true
    brainHolds(pref('swim', 'starts 06:00'))
    brainHolds(pref('yoga', 'starts 19:00'))
    await boot('http://brain-copy-unread.example.test:3131')
    expect(rulebook(), 'SPEC: the rulebook before the restore').toEqual(BEFORE)

    h.down = true
    await restore()
    expect(olderPage('piano'), 'SPEC: the brain heard nothing at the restore').toBeNull()

    h.down = false
    h.unreadable = true
    await relaunch()
    expect(chip(), 'SPEC: the way back is still offered').not.toBeNull()
    expect(
      olderPage('piano'),
      "while the copy does not open, the start's replay sends no rule of the backup's"
    ).toBeNull()

    h.unreadable = false
    await relaunch()
    expect(olderPage('piano'), "SPEC: the brain holds the backup's piano").toBe('starts 18:00')

    await putBack()
    expect(
      mewSaid(/^Put back: your data is as it was before the restore\./),
      'SPEC: the put-back is said'
    ).toHaveLength(1)
    expect(ownRules(), "SPEC: this device's own rules are as before").toEqual(['gym starts 07:00'])
    await relaunch()
    expect.soft(olderPage('piano'), "the backup's piano is let go on the brain").toBe('let go')
    expect.soft(olderPage('yoga'), "yoga goes back to the brain's own copy").toBe('starts 19:00')
    expect(rulebook(), 'the week plans as before the restore: no piano').toEqual(BEFORE)
  })

  /* review m3: two replays at a start, the second asked while the first
     reads the copy on disk; the second's own read comes after the first has
     sent and noted */
  it('(a) two replays at a start: what the first one notes stays noted, in the copy on disk, and after the put-back and one start piano is let go', async () => {
    h.tauri = true
    brainHolds(pref('swim', 'starts 06:00'))
    brainHolds(pref('yoga', 'starts 19:00'))
    await boot('http://brain-two-replays.example.test:3131')
    expect(rulebook(), 'SPEC: the rulebook before the restore').toEqual(BEFORE)

    h.down = true
    await restore()
    await relaunch()
    expect(olderPage('piano'), 'SPEC: the brain heard nothing yet').toBeNull()

    h.down = false
    const reads: (() => void)[] = []
    h.reads = reads
    refreshBrainPrefs()
    await run(1_000)
    expect(reads, 'SPEC: the first replay waits at its read of the copy').toHaveLength(1)
    refreshBrainPrefs()
    await run(1_000)
    expect(reads, 'SPEC: the second waits behind it').toHaveLength(1)
    reads.shift()!()
    await run(1_000)
    expect(olderPage('piano'), "SPEC: the first replay sent the backup's piano").toBe(
      'starts 18:00'
    )
    h.reads = null
    while (reads.length) reads.shift()!()
    await run(5_000)
    expect(fileNotes(), 'the copy on disk holds what the first replay sent').toEqual([
      'gym',
      'piano',
      'yoga',
    ])

    await putBack()
    expect(
      mewSaid(/^Put back: your data is as it was before the restore\./),
      'SPEC: the put-back is said'
    ).toHaveLength(1)
    expect(ownRules(), "SPEC: this device's own rules are as before").toEqual(['gym starts 07:00'])
    await relaunch()
    expect.soft(olderPage('piano'), "the backup's piano is let go on the brain").toBe('let go')
    expect.soft(olderPage('yoga'), "yoga goes back to the brain's own copy").toBe('starts 19:00')
    expect(rulebook(), 'the week plans as before the restore: no piano').toEqual(BEFORE)
  })

  /* (b) the brain takes the replay's piano page, and its answer is lost */
  it("(b) a brain never moved whose answer to the replay's piano page is lost (the ingest answers false): after the put-back and one start, piano is let go there, and the rulebook is as before", async () => {
    brainHolds(pref('swim', 'starts 06:00'))
    brainHolds(pref('yoga', 'starts 19:00'))
    await boot('http://brain-lost-ingest.example.test:3131')
    expect(rulebook(), 'SPEC: the rulebook before the restore').toEqual(BEFORE)

    h.lostAnswer = prefSlug({ kind: 'time-default', match: 'piano' })
    await restore()
    expect(h.lostAnswer, "SPEC: the replay's piano page went, and its answer was lost").toBeNull()
    expect(olderPage('piano'), 'SPEC: the brain holds it').toBe('starts 18:00')

    await putBack()
    expect(
      mewSaid(/^Put back: your data is as it was before the restore\./),
      'SPEC: the put-back is said'
    ).toHaveLength(1)
    expect(ownRules(), "SPEC: this device's own rules are as before").toEqual(['gym starts 07:00'])
    await relaunch()
    expect.soft(olderPage('piano'), "the backup's piano is let go on the brain").toBe('let go')
    expect.soft(olderPage('yoga'), "yoga goes back to the brain's own copy").toBe('starts 19:00')
    expect(rulebook(), 'the week plans as before the restore: no piano').toEqual(BEFORE)
  })

  it("(b) a brain MEW moved into whose answer to piano's record is lost (the putRecord throws after the write): after the put-back and one start, piano is retired there", async () => {
    const meta = renderRecord({
      rec: 'meta',
      format: RECORD_V,
      brainId: 'brain-lost-record',
      migratedAt: 0,
    })
    h.pages.set(META_SLUG, { body: meta.body, tags: meta.tags, updatedAt: 1, deletedAt: null })
    await boot('http://brain-lost-record.example.test:3131')
    expect(recordOf('gym'), 'SPEC: the launch sent gym as its record').toEqual({
      status: 'active',
      value: 'starts 07:00',
    })

    h.lostAnswer = recordSlug('piano')
    await restore()
    expect(h.lostAnswer, "SPEC: piano's record went, and its answer was lost").toBeNull()
    expect(recordOf('piano'), 'SPEC: the brain holds it').toEqual({
      status: 'active',
      value: 'starts 18:00',
    })

    await putBack()
    expect(
      mewSaid(/^Put back: your data is as it was before the restore\./),
      'SPEC: the put-back is said'
    ).toHaveLength(1)
    expect(ownRules(), "SPEC: this device's own rules are as before").toEqual(['gym starts 07:00'])
    await relaunch()
    expect
      .soft(rulebook(), 'the week plans as before the restore: no piano')
      .toEqual(['gym starts 07:00'])
    expect(recordOf('piano')?.status, "the backup's piano is retired on the brain").toBe('retired')
  })

  /* (c) the switch turned on between the restore and its put-back, on a
     brain MEW moved into: the restore's replay sent the backup's piano as
     this device's record, and the start the switch makes keeps it there */
  it('(c) the switch turned on between the restore and the put-back: piano is retired on the brain after the put-back and one start, and the rulebook is as before', async () => {
    const meta = renderRecord({
      rec: 'meta',
      format: RECORD_V,
      brainId: 'brain-switched-on',
      migratedAt: 0,
    })
    h.pages.set(META_SLUG, { body: meta.body, tags: meta.tags, updatedAt: 1, deletedAt: null })
    await boot('http://brain-switched-on.example.test:3131')
    expect(recordOf('gym'), 'SPEC: the launch sent gym as its record').toEqual({
      status: 'active',
      value: 'starts 07:00',
    })

    await restore()
    expect(recordOf('piano'), "SPEC: the restore's replay sent the backup's piano").toEqual({
      status: 'active',
      value: 'starts 18:00',
    })

    useMew.getState().updateSettings({ brainRecords: true })
    await run(5_000)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(recordOf('piano')?.status, 'SPEC: with the switch on, piano is still there').toBe(
      'active'
    )

    await putBack()
    expect(
      mewSaid(/^Put back: your data is as it was before the restore\./),
      'SPEC: the put-back is said'
    ).toHaveLength(1)
    expect(ownRules(), "SPEC: this device's own rules are as before").toEqual(['gym starts 07:00'])
    expect
      .soft(recordOf('piano')?.status, 'right after the put-back, piano is retired on the brain')
      .toBe('retired')
    await relaunch()
    expect(rulebook(), 'the week plans as before the restore: no piano').toEqual([
      'gym starts 07:00',
    ])
    expect(recordOf('piano')?.status, "the backup's piano is retired on the brain").toBe('retired')
  })
})

describe("task 290: a put-back with the switch turned on since the restore keeps the brain's own rules", () => {
  /* the rulebook here before each row's restore: this device's gym, and
     the two rules only the brain holds */
  const BEFORE = ['gym starts 07:00', 'swim starts 06:00', 'yoga starts 19:00']

  /* a brain never moved, the switch turned on between the restore and the
     put-back: the move writes every rule this device holds then as its
     record, the backup's and the ones the brain held as older pages; the
     put-back's import brings the copy from before, which holds none of the
     brain's (#500's review, M1) */
  it("a brain never moved, the switch turned on between the restore and the put-back: after the put-back and one start piano is retired there, the brain's own swim and yoga stay as they were, and the rulebook is as before", async () => {
    brainHolds(pref('swim', 'starts 06:00'))
    brainHolds(pref('yoga', 'starts 19:00'))
    await boot('http://brain-switched-on-older.example.test:3131')
    expect(rulebook(), 'SPEC: the rulebook before the restore').toEqual(BEFORE)
    expect(h.pages.has(META_SLUG), 'SPEC: a brain MEW never moved into').toBe(false)

    await restore()
    expect(olderPage('piano'), "SPEC: the restore's replay sent the backup's piano").toBe(
      'starts 18:00'
    )

    useMew.getState().updateSettings({ brainRecords: true })
    await run(5_000)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(h.pages.has(META_SLUG), 'SPEC: the switch moved MEW in').toBe(true)
    expect(recordOf('piano'), "SPEC: the move wrote piano as this device's record").toEqual({
      status: 'active',
      value: 'starts 18:00',
    })

    await putBack()
    expect(
      mewSaid(/^Put back: your data is as it was before the restore\./),
      'SPEC: the put-back is said'
    ).toHaveLength(1)
    await relaunch()
    expect
      .soft(recordOf('piano')?.status, "the backup's piano is retired on the brain")
      .toBe('retired')
    expect.soft(recordOf('swim'), 'swim, which the brain held, stays').toEqual({
      status: 'active',
      value: 'starts 06:00',
    })
    expect.soft(recordOf('yoga'), "yoga goes back to the brain's own copy").toEqual({
      status: 'active',
      value: 'starts 19:00',
    })
    expect(rulebook(), 'the week plans as before the restore').toEqual(BEFORE)
  })

  /* task 290: the brain's list rides the restore's copy on disk (its last
     copy), so a put-back after a start reads it there */
  it("the restore's copy on disk keeps the brain's list as it stood before the restore sent anything", async () => {
    h.tauri = true
    brainHolds(pref('swim', 'starts 06:00'))
    brainHolds(pref('yoga', 'starts 19:00'))
    await boot('http://brain-list-on-disk.example.test:3131')
    expect(rulebook(), 'SPEC: the rulebook before the restore').toEqual(BEFORE)

    await restore()
    expect(fileId(), "SPEC: the restore's way back is on disk").toBe(
      useMew.getState().restoreSnapshot?.id
    )
    expect(olderPage('piano'), "SPEC: the restore's replay sent the backup's piano").toBe(
      'starts 18:00'
    )
    expect(
      hadIn(h.file),
      "the copy on disk keeps the brain's list from before the restore"
    ).toEqual(BRAIN_OWN)
  })

  /* task 290: a start between the restore and the switch; the put-back
     reads the brain's list from the copy on disk. (The harness's relaunch
     keeps the store's module, so the row before claims the copy itself.)
     The put-back's own copy, the data it sets aside, is no restore's way
     back and keeps no list */
  it("a start between the restore and the switch turned on: after the put-back and one start the brain's own swim and yoga stay, and the rulebook is as before", async () => {
    h.tauri = true
    brainHolds(pref('swim', 'starts 06:00'))
    brainHolds(pref('yoga', 'starts 19:00'))
    await boot('http://brain-start-then-switch.example.test:3131')
    expect(rulebook(), 'SPEC: the rulebook before the restore').toEqual(BEFORE)

    await restore()
    await relaunch()
    expect(
      useMew.getState().restoreSnapshot,
      'SPEC: after a start the copy on disk alone'
    ).toBeNull()

    useMew.getState().updateSettings({ brainRecords: true })
    await run(5_000)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(h.pages.has(META_SLUG), 'SPEC: the switch moved MEW in').toBe(true)

    await putBack()
    expect(
      mewSaid(/^Put back: your data is as it was before the restore\./),
      'SPEC: the put-back is said'
    ).toHaveLength(1)
    expect.soft(hadIn(h.others['put-back']), "the put-back's own copy keeps no list").toBe('none')
    await relaunch()
    expect
      .soft(recordOf('piano')?.status, "the backup's piano is retired on the brain")
      .toBe('retired')
    expect.soft(recordOf('swim'), 'swim, which the brain held, stays').toEqual({
      status: 'active',
      value: 'starts 06:00',
    })
    expect.soft(recordOf('yoga'), "yoga goes back to the brain's own copy").toEqual({
      status: 'active',
      value: 'starts 19:00',
    })
    expect(rulebook(), 'the week plans as before the restore').toEqual(BEFORE)
  })

  /* task 290: the brain away since launch, so its list is not known at the
     restore; the first replay that sends takes it, and writes it into the
     copy on disk */
  it("the brain away since launch and at the restore: the first replay that sends writes the brain's list into the copy on disk", async () => {
    h.tauri = true
    brainHolds(pref('swim', 'starts 06:00'))
    brainHolds(pref('yoga', 'starts 19:00'))
    h.down = true
    await boot('http://brain-away-at-launch.example.test:3131')
    expect(olderPage('gym'), 'SPEC: the brain has heard nothing of this device').toBeNull()

    await restore()
    h.down = false
    await relaunch()
    expect(olderPage('piano'), "SPEC: the start's replay sent the backup's piano").toBe(
      'starts 18:00'
    )
    expect(hadIn(h.file), "the copy on disk keeps the brain's list that replay sent over").toEqual(
      BRAIN_OWN
    )
  })

  /* task 290: a second restore keeps the first one's way back whole (the
     earlier copy), its brain list with it */
  it("a second restore keeps the first one's way back with the brain's list it held", async () => {
    h.tauri = true
    brainHolds(pref('swim', 'starts 06:00'))
    brainHolds(pref('yoga', 'starts 19:00'))
    await boot('http://brain-two-lists.example.test:3131')
    await restore()
    const first = fileId()
    await restore()
    expect(fileId(), 'SPEC: the second way back is on disk').not.toBe(first)
    expect(idIn(h.others.earlier), "SPEC: the first one's is kept as the earlier copy").toBe(first)
    expect(
      hadIn(h.others.earlier),
      "the earlier copy keeps the first restore's brain list"
    ).toEqual(BRAIN_OWN)
  })

  /* task 290, a neighbour from #465's Limits: a put-back cut after its
     import committed is finished at the next start; one where the copy does
     not open waits for a start where it does, so it still takes back what
     the restore sent */
  it('a put-back finished at a start where the copy does not open waits for one where it does: piano is let go then, and the rulebook is as before', async () => {
    h.tauri = true
    brainHolds(pref('swim', 'starts 06:00'))
    brainHolds(pref('yoga', 'starts 19:00'))
    await boot('http://brain-finish-unread.example.test:3131')
    await restore()
    const id = useMew.getState().restoreSnapshot?.id
    expect(olderPage('piano'), "SPEC: the restore's replay sent the backup's piano").toBe(
      'starts 18:00'
    )

    h.cutAfterImport = true
    await putBack()
    expect(h.cutAfterImport, "SPEC: the put-back's import committed and was cut").toBe(false)
    expect(h.kv.get('putBackLanded'), 'SPEC: its mark says it landed').toBe(id)
    expect(olderPage('piano'), 'SPEC: nothing was taken back yet').toBe('starts 18:00')

    h.unreadable = true
    await relaunch()
    expect
      .soft(h.kv.get('putBackLanded'), 'while the copy does not open, the put-back waits')
      .toBe(id)
    expect
      .soft(
        mewSaid(/^Put back: your data is as it was before the restore\./),
        'and its line waits with it'
      )
      .toHaveLength(0)

    h.unreadable = false
    await relaunch()
    expect(
      mewSaid(/^Put back: your data is as it was before the restore\./),
      'SPEC: the put-back is said'
    ).toHaveLength(1)
    await relaunch()
    expect.soft(olderPage('piano'), "the backup's piano is let go on the brain").toBe('let go')
    expect.soft(olderPage('yoga'), "yoga goes back to the brain's own copy").toBe('starts 19:00')
    expect(rulebook(), 'the week plans as before the restore').toEqual(BEFORE)
  })

  /* task 290: with the switch on since the restore, a put-back cut after
     its import committed is finished at the next start, which reads the
     brain's list from the copy as the tap does */
  it("the switch turned on since the restore, a put-back cut after its import: the start that finishes it keeps the brain's own swim and yoga, and the rulebook is as before", async () => {
    h.tauri = true
    brainHolds(pref('swim', 'starts 06:00'))
    brainHolds(pref('yoga', 'starts 19:00'))
    await boot('http://brain-switch-on-finish.example.test:3131')
    await restore()
    const id = useMew.getState().restoreSnapshot?.id
    expect(olderPage('piano'), "SPEC: the restore's replay sent the backup's piano").toBe(
      'starts 18:00'
    )

    useMew.getState().updateSettings({ brainRecords: true })
    await run(5_000)
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(5_000)
    expect(h.pages.has(META_SLUG), 'SPEC: the switch moved MEW in').toBe(true)

    h.cutAfterImport = true
    await putBack()
    expect(h.cutAfterImport, "SPEC: the put-back's import committed and was cut").toBe(false)
    expect(h.kv.get('putBackLanded'), 'SPEC: its mark says it landed').toBe(id)

    await relaunch()
    expect(
      mewSaid(/^Put back: your data is as it was before the restore\./),
      'SPEC: the start finished the put-back'
    ).toHaveLength(1)
    await relaunch()
    expect
      .soft(recordOf('piano')?.status, "the backup's piano is retired on the brain")
      .toBe('retired')
    expect.soft(recordOf('swim'), 'swim, which the brain held, stays').toEqual({
      status: 'active',
      value: 'starts 06:00',
    })
    expect.soft(recordOf('yoga'), "yoga goes back to the brain's own copy").toEqual({
      status: 'active',
      value: 'starts 19:00',
    })
    expect(rulebook(), 'the week plans as before the restore').toEqual(BEFORE)
  })
})

/* Task 305: a way back's copy on disk that reads as something other than
   whole JSON (cut off by a write in place, #291 J2) reads the same at every
   start. Before, its chip stayed offered and every start's replay stopped at
   it (sendsFromDisk), so this device's rules reached the brain at no start
   for as long as the chip stayed. Now the first start or tap that finds it
   ends its chip with one line that names where the file stays, untouched,
   and the replay sends. A copy that does not open is read again, as before
   (task 141), and one that reads is offered as before. */
describe("task 305: a way back's copy that does not parse ends its chip with one line, and the rules go to the brain again", () => {
  const LAST =
    'The way back from your last restore has ended: the copy I kept from before it reads as something other than a MEW copy. It stays untouched in Documents/MEW/mew-backup-before-restore.json, and your rules go to your brain again.'
  const EARLIER =
    'The way back from your earlier restore has ended: the copy I kept from before it reads as something other than a MEW copy. It stays untouched in Documents/MEW/mew-backup-before-earlier-restore.json.'
  const ended = () => mewSaid(/^The way back from your (last|earlier) restore has ended/)
  /** a copy cut off partway, as a write in place leaves one */
  const torn = (json: string) => json.slice(0, Math.floor(json.length / 2))
  /** the way backs offered on screen, by their chips' words */
  const offered = () =>
    chat()
      .filter((m) => choicesActive(chat(), m))
      .flatMap((m) => m.choices!.filter((c) => c.id.startsWith('put-back-')).map((c) => c.label))
  /** a put-back's ask still standing, by its chip */
  const asks = () =>
    chat()
      .filter((m) => choicesActive(chat(), m))
      .flatMap((m) => m.choices!.filter((c) => c.id.startsWith('set-aside-')))
  /** the brain away at the restore, so its replay sends nothing then */
  const restoredAway = async (url: string) => {
    h.tauri = true
    brainHolds(pref('swim', 'starts 06:00'))
    brainHolds(pref('yoga', 'starts 19:00'))
    await boot(url)
    h.down = true
    await restore()
    expect(offered(), 'SPEC: the restore offers its way back').toEqual(['put it back'])
    expect(olderPage('piano'), 'SPEC: the brain heard nothing at the restore').toBeNull()
  }

  it("(1) a start finds the copy cut off: one line, the chip ends, that start's replay sends the backup's piano, the file stays as it is, and a later start says nothing more", async () => {
    await restoredAway('http://brain-torn-at-start.example.test:3131')
    const dead = torn(h.file!)
    h.file = dead
    h.down = false
    await relaunch()
    expect(
      ended().map((m) => m.body),
      'one line says the way back has ended, where the copy stays, and that the rules go to the brain'
    ).toEqual([LAST])
    expect(offered(), 'its chip ends').toEqual([])
    expect(olderPage('piano'), "that start's replay sends the backup's piano").toBe('starts 18:00')
    expect(h.file, 'the file stays exactly as it is').toBe(dead)

    await relaunch()
    expect(ended(), 'a later start says it again at no point').toHaveLength(1)
    expect(offered(), 'and offers no way back').toEqual([])
    expect(h.file, 'the file still stays as it is').toBe(dead)
  })

  it('(2) a tap finds the copy cut off since the start: the one line in place of "out of reach just now", the chip ends, the file stays, and the next start\'s replay sends piano with nothing more said', async () => {
    await restoredAway('http://brain-torn-at-tap.example.test:3131')
    await relaunch()
    expect(olderPage('piano'), 'SPEC: the brain, still away, heard nothing').toBeNull()
    const c = chip()
    expect(c, 'SPEC: the way back is offered after the start').not.toBeNull()
    const dead = torn(h.file!)
    h.file = dead
    await tap(c!.msg.id, c!.choice.id)
    expect(
      mewSaid(/out of reach just now/),
      'the tap says the way back has ended, not that the copy waits for another try'
    ).toEqual([])
    expect(
      ended().map((m) => m.body),
      'one line'
    ).toEqual([LAST])
    expect(offered(), 'the chip ends').toEqual([])
    expect(mewSaid(/^Put back:/), 'the week stays as the restore left it').toEqual([])
    expect(h.file, 'the file stays exactly as it is').toBe(dead)

    h.down = false
    await relaunch()
    expect(olderPage('piano'), "the next start's replay sends the backup's piano").toBe(
      'starts 18:00'
    )
    expect(ended(), 'and says nothing more').toHaveLength(1)
    expect(offered()).toEqual([])
  })

  it('(3) CONTROL: a copy that does not open is read again: no such line, the chip stays, and piano waits for the start where it opens', async () => {
    await restoredAway('http://brain-unopened-305.example.test:3131')
    h.down = false
    h.unreadable = true
    await relaunch()
    await relaunch()
    expect(ended(), 'SPEC: no such line for a copy that does not open').toEqual([])
    expect(offered(), 'SPEC: its chip stays').toEqual(['put it back'])
    expect(olderPage('piano'), 'SPEC: the replay waits for it').toBeNull()

    h.unreadable = false
    await relaunch()
    expect(ended(), 'SPEC: and none once it opens').toEqual([])
    expect(offered(), 'SPEC: the chip stays').toEqual(['put it back'])
    expect(olderPage('piano'), "SPEC: that start's replay sends piano").toBe('starts 18:00')
    expect(fileNotes(), 'SPEC: and notes it in the copy').toEqual(['gym', 'piano', 'yoga'])
  })

  it('(4) CONTROL: a copy that reads is offered as before: no such line, the replay notes what it sends in it, and the chip puts it back', async () => {
    await restoredAway('http://brain-readable-305.example.test:3131')
    h.down = false
    await relaunch()
    expect(ended(), 'SPEC: no such line').toEqual([])
    expect(offered(), 'SPEC: the chip stays').toEqual(['put it back'])
    expect(olderPage('piano'), "SPEC: that start's replay sends piano").toBe('starts 18:00')
    expect(fileNotes(), 'SPEC: and notes it in the copy').toEqual(['gym', 'piano', 'yoga'])
    await putBack()
    expect(
      mewSaid(/^Put back: your data is as it was before the restore\./),
      'SPEC: the put-back is said'
    ).toHaveLength(1)
    expect(ended(), 'SPEC: still no such line').toEqual([])
  })

  /* two way backs, one whose copy reads and one whose copy does not: only
     the dead one's chip ends, the other stays offered, and the replay reads
     the live copy's notes first, as it does for one */
  it("(5) two restores, the earlier one's copy cut off: its chip ends with one line, the last one's chip stays, and the replay notes what it sends in the last copy", async () => {
    await restoredAway('http://brain-two-one-torn.example.test:3131')
    await restore()
    expect(offered(), 'SPEC: both way backs are offered').toEqual([
      'put it back',
      'put back the earlier copy',
    ])
    const last = h.file
    const dead = torn(h.others.earlier!)
    h.others.earlier = dead
    h.down = false
    await relaunch()
    expect(
      ended().map((m) => m.body),
      "one line, for the earlier restore's copy"
    ).toEqual([EARLIER])
    expect(offered(), "only the earlier restore's chip ends").toEqual(['put it back'])
    expect(olderPage('piano'), "the start's replay sends piano").toBe('starts 18:00')
    expect(fileNotes(), 'and notes it in the last copy, for its put-back').toEqual([
      'gym',
      'piano',
      'yoga',
    ])
    expect(h.others.earlier, 'the earlier file stays exactly as it is').toBe(dead)
    expect(idIn(h.file), 'the last copy stays its own').toBe(idIn(last))

    await relaunch()
    expect(ended(), 'a later start says nothing more').toHaveLength(1)
    expect(offered(), "and the last restore's chip still stays").toEqual(['put it back'])
  })

  it("(5b) two restores, the last one's copy cut off: its chip ends with one line, the earlier one's chip stays, and the replay sends piano", async () => {
    await restoredAway('http://brain-two-last-torn.example.test:3131')
    await restore()
    const earlier = h.others.earlier
    const dead = torn(h.file!)
    h.file = dead
    h.down = false
    await relaunch()
    expect(
      ended().map((m) => m.body),
      "one line, for the last restore's copy"
    ).toEqual([LAST])
    expect(offered(), "only the last restore's chip ends").toEqual(['put back the earlier copy'])
    expect(olderPage('piano'), "the start's replay sends piano").toBe('starts 18:00')
    expect(h.file, 'the file stays exactly as it is').toBe(dead)
    expect(h.others.earlier, 'the earlier copy stays as it was').toBe(earlier)
  })

  /* review m1: the second file cut off at a later start, in either order.
     A cut-off file cannot say which restore it holds, so a chip that reads
     cut off in both names both; the file whose line was said since that
     chip's restore line is said again at no start */
  it("(5c) two restores, the earlier copy cut off at one start and the last one at the next: each file's line is said once", async () => {
    await restoredAway('http://brain-two-earlier-then-last.example.test:3131')
    await restore()
    h.others.earlier = torn(h.others.earlier!)
    h.down = false
    await relaunch()
    expect(
      ended().map((m) => m.body),
      "SPEC: the earlier file's line"
    ).toEqual([EARLIER])
    expect(offered(), "SPEC: the last restore's chip stays").toEqual(['put it back'])

    h.file = torn(h.file!)
    await relaunch()
    expect(
      ended().map((m) => m.body),
      "the last file's line, and the earlier one's said once"
    ).toEqual([EARLIER, LAST])
    expect(offered(), 'no way back is offered').toEqual([])
    await relaunch()
    expect(ended(), 'a later start says nothing more').toHaveLength(2)
  })

  it("(5d) two restores, the last copy cut off at one start and the earlier one at the next: each file's line is said once", async () => {
    await restoredAway('http://brain-two-last-then-earlier.example.test:3131')
    await restore()
    h.file = torn(h.file!)
    h.down = false
    await relaunch()
    expect(
      ended().map((m) => m.body),
      "SPEC: the last file's line"
    ).toEqual([LAST])
    expect(offered(), "SPEC: the earlier restore's chip stays").toEqual([
      'put back the earlier copy',
    ])

    h.others.earlier = torn(h.others.earlier!)
    await relaunch()
    expect(
      ended().map((m) => m.body),
      "the earlier file's line, and the last one's said once"
    ).toEqual([LAST, EARLIER])
    expect(offered(), 'no way back is offered').toEqual([])
    await relaunch()
    expect(ended(), 'a later start says nothing more').toHaveLength(2)
  })

  /* review m1b: the ask a tap posts carries the way back's chip too, and
     it comes after the first file's line; the file whose line was said is
     said again at no start, whichever message holds the chip */
  it("(5e) two restores, the last copy cut off at one start, then the earlier way back's ask left standing, then the earlier copy cut off: each file's line is said once", async () => {
    await restoredAway('http://brain-two-ask-between.example.test:3131')
    await restore()
    h.file = torn(h.file!)
    h.down = false
    await relaunch()
    expect(
      ended().map((m) => m.body),
      "SPEC: the last file's line"
    ).toEqual([LAST])

    useMew.getState().capture('Call the dentist')
    await run(5_000)
    const c = chip()
    expect(c?.choice.label, 'SPEC: the earlier way back is offered').toBe(
      'put back the earlier copy'
    )
    await tap(c!.msg.id, c!.choice.id)
    expect(asks(), "SPEC: its ask stands, after the last file's line").toHaveLength(1)

    h.others.earlier = torn(h.others.earlier!)
    await relaunch()
    expect(
      ended().map((m) => m.body),
      "the earlier file's line, and the last one's said once"
    ).toEqual([LAST, EARLIER])
    expect(offered(), 'no way back is offered').toEqual([])
    expect(asks(), 'and the ask ends with it').toEqual([])
  })

  /* review n2: the line is one of MEW's own lines about the put-back, so it
     is no change since the restore (chatAfter) */
  it('(5f) two restores, the earlier copy cut off: with nothing else changed since, "put it back" acts at once, with no ask', async () => {
    h.tauri = true
    brainHolds(pref('swim', 'starts 06:00'))
    brainHolds(pref('yoga', 'starts 19:00'))
    await boot('http://brain-two-then-tap.example.test:3131')
    await restore()
    await restore()
    await relaunch()
    h.others.earlier = torn(h.others.earlier!)
    await relaunch()
    expect(
      ended().map((m) => m.body),
      "SPEC: the earlier file's line"
    ).toEqual([EARLIER])
    const c = chip()
    expect(c?.choice.label, "SPEC: the last restore's way back stays").toBe('put it back')
    await tap(c!.msg.id, c!.choice.id)
    expect(asks(), 'the tap asks nothing').toEqual([])
    expect(
      mewSaid(/^Put back: your data is as it was before the restore\./),
      'it puts back at once'
    ).toHaveLength(1)
  })

  /** the backup's text, as the export writes it */
  const backupText = () =>
    JSON.stringify({
      blocks: [...fakeDb.blocks.values()],
      captures: [...fakeDb.captures.values()],
      chat: fakeDb.chatAsc(),
      memory: [...fakeDb.memory.values()],
      settings: fakeDb.settings,
    })

  /* review round 3, M1: the line is keyed on a tag MEW makes as it writes
     the copy, never on what the copy holds. A print of the file (the
     cyrb53 mixing MEW has) is in no chat id and in no backup */
  it('(6) the line and every backup after it hold no print of the cut-off copy', async () => {
    await restoredAway('http://brain-no-print.example.test:3131')
    await restore()
    const last = torn(h.file!)
    const earlier = torn(h.others.earlier!)
    h.file = last
    h.others.earlier = earlier
    h.down = false
    await relaunch()
    expect(
      ended().map((m) => m.body),
      'SPEC: both lines'
    ).toEqual([LAST, EARLIER])
    for (const print of [hash64(last), hash64(earlier)]) {
      expect(
        chat()
          .filter((m) => m.id.includes(print))
          .map((m) => m.id),
        'no chat id holds a print of a copy'
      ).toEqual([])
      expect(backupText().includes(print), 'and the backup text holds none').toBe(false)
    }
  })

  /* a restore writes its own copy at that path, with a tag of its own: a
     copy it writes that is cut off gets its line, even with the chat
     holding an earlier copy's line (the backup it restored carried it) */
  it("(7) a restore of a backup that holds the last copy's line: its own copy, cut off, gets its own line", async () => {
    await restoredAway('http://brain-line-in-backup.example.test:3131')
    h.file = torn(h.file!)
    h.down = false
    await relaunch()
    expect(
      ended().map((m) => m.body),
      "SPEC: the first copy's line"
    ).toEqual([LAST])
    const text = backupText()

    await useMew.getState().importData(text)
    await run(5_000)
    expect(ended(), "SPEC: the restored chat holds the first copy's line").toHaveLength(1)
    expect(offered(), 'SPEC: the restore offers its own way back').toEqual(['put it back'])
    h.file = torn(h.file!)
    await relaunch()
    expect(
      ended().map((m) => m.body),
      "its own copy's line"
    ).toEqual([LAST, LAST])
    expect(offered(), 'and its chip ends').toEqual([])
  })

  /* review round 4, n1: a last copy written before tags came, kept as the
     earlier copy by a later restore, takes its own restore's id as its tag */
  it("(8) a last copy with no tag, kept as the earlier copy: its tag is its own restore's id", async () => {
    await restoredAway('http://brain-untagged-earlier.example.test:3131')
    const first = fileId()
    /* as a copy written before tags came */
    const { wayBackTags: _tags, ...untagged } = useMew.getState().settings
    useMew.setState({ settings: untagged })
    fakeDb.settings = untagged
    await restore()
    expect(idIn(h.others.earlier), 'SPEC: the first copy is kept as the earlier one').toBe(first)
    expect(useMew.getState().settings.wayBackTags, "each file takes its restore's id").toEqual({
      restore: fileId(),
      earlier: first,
    })
  })

  /* review round 4 (outside the first diff): the replay's notes meet a copy
     that reads as other than JSON. A parse's error quotes the text it read,
     so the copy is checked before it is parsed there, and no log line holds
     any of it */
  it("(9) the replay's notes meet a copy that is no JSON since the start: the file stays, and no log line holds its text", async () => {
    const logged: string[] = []
    const keep = (...args: unknown[]) => void logged.push(JSON.stringify(args))
    setLoggerSink({ error: keep, warn: keep, info: keep, debug: keep })
    try {
      h.tauri = true
      brainHolds(pref('swim', 'starts 06:00'))
      /* the brain holds the backup's yoga already, so the start's replay sends none */
      brainHolds(pref('yoga', 'starts 20:00'))
      await boot('http://brain-notes-meet-text.example.test:3131')
      h.down = true
      await restore()
      h.down = false
      await relaunch()
      expect(fileNotes(), "SPEC: the start's replay notes what it sent in the copy").toEqual([
        'gym',
        'piano',
      ])
      const other = 'MARKER-PRIVATE, a file of another kind'
      h.file = other
      /* another MEW sets yoga back, so the next replay sends the backup's */
      brainHolds(pref('yoga', 'starts 19:00'))
      refreshBrainPrefs()
      await run(5_000)
      expect(olderPage('yoga'), "SPEC: the replay sent the backup's yoga").toBe('starts 20:00')
      expect(h.file, 'the file stays exactly as it is').toBe(other)
      expect(
        logged.filter((l) => l.includes('MARKER')),
        'no log line holds any of its text'
      ).toEqual([])
    } finally {
      setLoggerSink(null)
    }
  })
})
