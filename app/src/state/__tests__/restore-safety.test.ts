/* Restore safety through the REAL store.
   SEC 2: a restored backup brings the owner's data and leaves this device's
   connections alone. A backup that names another brain address and carries
   a model key restores its week and memory; the brain pages the restore
   publishes go to THIS device's brain, with its token, and the restore line
   names the address it set aside.
   M3: a row MEW cannot read costs only that row, and never a rule in the
   brain. M4: a file that holds no MEW backup changes nothing.

   The seams are brain-reconcile's: storage is the shared in-memory fake,
   which follows the Dexie vehicle's rules with the same functions
   (backupOf, usableRow, restoredSettings; storage.restore.test proves the
   vehicle itself on a real IndexedDB), the ledger is the Map-backed
   OutboxLedger over the same memory, and the brain fake records the address
   and token each write was sent to. */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainPage, BrainRecordPage } from '../../adapters/brain/types'
import { META_SLUG, RECORD_V, parseRecord } from '../../adapters/brain/records'
import { renderRecord } from '../../adapters/brain/recordRender'
import type { DirtyRow } from '../../adapters/brain/syncStore'
import {
  RESTORE_PENDING_KEY,
  ROW_TABLES,
  backupOf,
  restoredSettings,
  stripSecrets,
  usableRow,
} from '../../adapters/storage-port'
import type { ConnectedCalendar, MemoryEvent, PrefPayload, Settings } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  clearTimersKeepClock,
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
  pages: new Map<string, { body: string; updatedAt: number }>(),
  stamp: 0,
  /* where every brain write went: the address and the token it carried */
  sent: [] as { slug: string; url: string; token: string }[],
}))

vi.mock('../../adapters/storage', () => {
  const real = storageMock()
  type Tables = Record<'blocks' | 'captures' | 'chat' | 'memory', Map<string, unknown>>
  const tables = () => fakeDb as unknown as Tables
  return {
    ...real,
    createDexieStorage: () => {
      const base = real.createDexieStorage()
      return {
        ...base,
        /* a row MEW cannot read is kept aside; its table loads */
        async load() {
          const state = await base.load()
          let aside = 0
          for (const t of ROW_TABLES) {
            const rows = state[t] as unknown[]
            const bad = rows.filter((row) => !usableRow(t, row))
            for (const row of bad) tables()[t].delete((row as { id: string }).id)
            ;(state as unknown as Record<string, unknown[]>)[t] = rows.filter((row) =>
              usableRow(t, row)
            )
            aside += bad.length
          }
          return aside ? { ...state, setAside: aside } : state
        },
        exportJson: async () =>
          JSON.stringify({
            blocks: [...fakeDb.blocks.values()],
            captures: [...fakeDb.captures.values()],
            chat: fakeDb.chatAsc(),
            memory: [...fakeDb.memory.values()],
            settings: stripSecrets(fakeDb.settings),
          }),
        importJson: async (json: string, opts?: { restore?: boolean }) => {
          const state = backupOf(json)
          if (!state) throw new Error('this file holds no MEW backup: blocks and memory arrays')
          let aside = 0
          for (const t of ROW_TABLES) {
            tables()[t].clear()
            for (const row of (state[t] ?? []) as { id: string }[]) {
              if (usableRow(t, row)) tables()[t].set(row.id, row)
              else aside++
            }
          }
          if (state.settings)
            fakeDb.settings = restoredSettings(state.settings, fakeDb.settings).settings
          if (opts?.restore) {
            h.base.clear()
            h.dirty.clear()
            h.kv.set(RESTORE_PENDING_KEY, Date.now())
          }
          return { setAside: aside }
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
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => {
  const now = () => (h.stamp = Math.max(Date.now(), h.stamp + 1))
  const iso = (ms: number) => new Date(ms).toISOString()
  return {
    createGbrainHttp: (cfg: {
      url: () => string
      token: () => string
      enabled: () => boolean
    }) => ({
      ...brainMock().createGbrainHttp(),
      async putRecord(page: BrainRecordPage) {
        if (!cfg.enabled()) throw new Error('brain is not enabled')
        h.sent.push({ slug: page.slug, url: cfg.url(), token: cfg.token() })
        h.pages.set(page.slug, { body: page.body, updatedAt: now() })
      },
      async getPage(slug: string): Promise<BrainPage | null> {
        const p = h.pages.get(slug)
        return p ? { slug, body: p.body, updatedAt: iso(p.updatedAt) } : null
      },
      async listChanged(after?: string) {
        const since = after ? Date.parse(after) - 60_000 : Number.NEGATIVE_INFINITY
        const pages = [...h.pages.entries()]
          .filter(([, p]) => p.updatedAt > since)
          .sort(([, a], [, b]) => a.updatedAt - b.updatedAt)
          .map(([slug, p]) => ({ slug, updatedAt: iso(p.updatedAt), deletedAt: null }))
        const last = pages.at(-1)?.updatedAt
        return { pages, cursor: !after ? (last ?? null) : !last || last < after ? after : last }
      },
      async restorePage() {},
    }),
  }
})
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'
import { setBrainRecords } from '../brainSync'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)
const BRAIN = 'http://brain.example.test:3131'
const run = (ms: number) => vi.advanceTimersByTimeAsync(ms)

/* a calendar this device holds */
const TEAM: ConnectedCalendar = {
  id: 'ics:Team',
  name: 'ICS · Team',
  who: 'imported · snapshot',
  provider: 'ics',
  kind: 'import',
  defaultTag: 'work',
  readOnly: true,
}
/* the next launch: every timer gone, the store emptied, then hydrated */
const relaunch = async () => {
  clearTimersKeepClock()
  useMew.setState(pristine, true)
  await useMew.getState().hydrate()
  await run(5_000)
}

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

/* a standing rule in the backup, so the restore has a page to publish */
const gym: MemoryEvent = {
  id: 'p-gym',
  ts: WED.getTime() - 86_400_000,
  kind: 'preference',
  dayKey: '2026-06-09',
  pref: { kind: 'time-default', match: 'gym', value: 'starts 07:00', stated: 'gym at 7' },
}
const backup = (settings: Partial<Settings>) =>
  JSON.stringify({
    blocks: [REVIEW],
    memory: [gym],
    settings: { ...pristine.settings, themeMode: 'white', brainRecords: true, ...settings },
  })

beforeAll(async () => {
  await import('../brainOutbox')
})
beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(WED)
  h.dirty.clear()
  h.base.clear()
  h.kv.clear()
  h.pages.clear()
  h.sent.length = 0
  h.stamp = 0
  setBrainRecords(true)
  /* this device's own gbrain, which MEW keeps memory in */
  const meta = renderRecord({ rec: 'meta', format: RECORD_V, brainId: 'brain-one', migratedAt: 0 })
  h.pages.set(META_SLUG, { body: meta.body, updatedAt: Date.now() })
  await freshStore(useMew, {
    at: WED,
    /* a profile with a week in it (an empty one is seeded fresh) */
    blocks: [REVIEW] as never,
    settings: {
      sustenance: 'off',
      brainEnabled: true,
      brainMode: 'endpoint',
      brainUrl: BRAIN,
      brainToken: 'device-token',
      brainRecords: true,
      anthropicKey: 'sk-device',
      calendars: [TEAM],
    },
    pristine,
  })
  await run(0)
})
afterEach(() => {
  setBrainRecords(false)
  vi.useRealTimers()
})

describe('SEC 2 — a restore leaves this device’s connections alone', () => {
  it("after such a restore, the publish goes to this device's brain", async () => {
    h.sent.length = 0
    await useMew.getState().importData(
      backup({
        brainEnabled: true,
        brainUrl: 'http://127.0.0.1:4444',
        brainToken: '',
        anthropicKey: 'sk-backup',
      })
    )
    await run(5_000)

    /* the restore published the backup's rule, to this device's brain alone */
    expect(h.sent.map((s) => s.slug)).toContain('pref/time-default-gym')
    for (const s of h.sent) expect(s).toMatchObject({ url: BRAIN, token: 'device-token' })

    /* the backup's data and choices are here */
    expect(useMew.getState().memory.map((e) => e.id)).toContain('p-gym')
    expect(useMew.getState().settings.themeMode).toBe('white')
    /* this device's connection and key stayed */
    expect(useMew.getState().settings).toMatchObject({
      brainEnabled: true,
      brainUrl: BRAIN,
      brainToken: 'device-token',
      anthropicKey: 'sk-device',
    })
    /* one line names what it kept here */
    const line = useMew
      .getState()
      .chat.filter((m) => m.role === 'mew' && m.body.startsWith('Restored'))
      .at(-1)!
    expect(line.body).toContain(
      "This device keeps its own brain connection and keys; the backup's brain address was 127.0.0.1:4444."
    )
  })

  it('a backup with this device’s own brain says nothing more', async () => {
    await expect(
      useMew.getState().importData(backup({ brainEnabled: true, brainUrl: BRAIN }))
    ).resolves.toBe('restored')
    await run(5_000)
    const line = useMew
      .getState()
      .chat.filter((m) => m.role === 'mew' && m.body.startsWith('Restored'))
      .at(-1)!
    expect(line.body).not.toContain('This device keeps its own')
    expect(line.body).not.toContain('Settings holds')
  })
})

/* the brain's page for a rule, as MEW reads it */
const page = (slug: string) => {
  const p = h.pages.get(slug)
  return p ? parseRecord(p.body) : null
}
const rule = (match: string, value: string): PrefPayload => ({
  kind: 'time-default',
  match,
  value,
  stated: `${match} ${value}`,
})
const ruleRow = (id: string, p: PrefPayload): MemoryEvent => ({
  id,
  ts: WED.getTime() - 2 * 86_400_000,
  kind: 'preference',
  dayKey: '2026-06-08',
  pref: p,
})
const rulesHere = () =>
  useMew
    .getState()
    .memory.filter((e) => e.kind === 'preference')
    .map((e) => `${e.pref!.match} ${e.pref!.value}`)
    .sort()
const lastLine = () =>
  useMew
    .getState()
    .chat.filter((m) => m.role === 'mew')
    .at(-1)!.body

describe('restore safety (M3) — a row MEW cannot read costs only itself, never a rule in the brain', () => {
  /* a rule made here since the backup, landed on the brain; a backup that
     holds another rule and one row with no kind */
  const setUp = async () => {
    useMew.getState().saveStandingPref(rule('gym', 'starts 07:00'))
    await run(5_000)
    expect(page('pref/time-default-gym')).toMatchObject({ status: 'active' })
    const week = JSON.parse(await useMew.getState().exportData()) as Record<string, unknown>
    return JSON.stringify({
      ...week,
      memory: [
        ruleRow('p-piano', rule('piano', 'starts 18:00')),
        { id: 'e-bad', ts: WED.getTime(), kind: '', dayKey: '2026-06-09' },
      ],
    })
  }
  const kept = () => {
    expect(rulesHere()).toEqual(['gym starts 07:00', 'piano starts 18:00'])
    expect(page('pref/time-default-gym')).toMatchObject({ status: 'active' })
    expect(page('pref/time-default-piano')).toMatchObject({ status: 'active' })
    expect(fakeDb.memory.has('e-bad')).toBe(false)
  }

  it('a bad row in a restored backup never retires a rule in the brain', async () => {
    const json = await setUp()
    await useMew.getState().importData(json)
    await run(5_000)
    expect(lastLine()).toContain(
      'I kept 1 row of the backup aside, since it misses a field MEW reads; it stays saved on this device.'
    )
    kept()
    await relaunch()
    kept()
  })

  it('also when the restore is made with the switch off and the switch comes back on', async () => {
    const json = await setUp()
    useMew.getState().updateSettings({ brainRecords: false })
    await run(2_000)
    await useMew.getState().importData(json)
    await run(2_000)
    useMew.getState().updateSettings({ brainRecords: true })
    await run(5_000)
    kept()
  })

  it('a bad row found at start is kept aside, said once, and the rest loads', async () => {
    useMew.getState().saveStandingPref(rule('gym', 'starts 07:00'))
    await run(5_000)
    fakeDb.memory.set('e-bad', { id: 'e-bad', ts: WED.getTime(), kind: '', dayKey: '2026-06-09' })
    await relaunch()
    expect(rulesHere()).toEqual(['gym starts 07:00'])
    expect(page('pref/time-default-gym')).toMatchObject({ status: 'active' })
    expect(lastLine()).toBe(
      'Your week and memory are here. I kept 1 saved row aside, since it misses a field MEW reads; it stays saved on this device.'
    )
    const said = useMew.getState().chat.length
    await relaunch()
    expect(useMew.getState().chat.filter((m) => /kept 1 saved row/.test(m.body))).toHaveLength(1)
    expect(useMew.getState().chat.length).toBeGreaterThanOrEqual(said)
  })
})

describe('restore safety (M4) — a file that holds no MEW backup changes nothing', () => {
  const NOT_A_BACKUP =
    'Your week stays just as it was. To restore, pick a MEW backup: the .json that "download" under Backup & restore saves, with your blocks and memory in it.'
  const FOREIGN: Record<string, string> = {
    'not JSON': 'title,start\nWeekly review,14:00',
    'JSON of another shape': JSON.stringify({ events: [{ title: 'Weekly review' }] }),
    'a list of another kind': JSON.stringify({ name: 'Groceries', items: ['milk', 'bread'] }),
    'an empty object': '{}',
    'a MEW backup with blocks but no memory array': JSON.stringify({
      blocks: [{ ...REVIEW, id: 'b-other', title: 'Other review' }],
      settings: { ...pristine.settings, calendars: [] },
    }),
  }

  it.each(Object.entries(FOREIGN))(
    'restoring a foreign json keeps the week, the keys and the calendars: %s',
    async (_, json) => {
      /* the start's own overnight pass (task 125) marks its day first */
      await run(1_000)
      expect(useMew.getState().settings.lastFoldDay).toBe('2026-06-10')
      const before = {
        blocks: useMew.getState().blocks,
        memory: useMew.getState().memory,
        settings: useMew.getState().settings,
        stored: { blocks: [...fakeDb.blocks.values()], settings: fakeDb.settings },
      }
      expect(before.settings.calendars).toEqual([TEAM])
      /* the caller is told, so a restore it started can take its own way */
      await expect(useMew.getState().importData(json)).resolves.toBe('not-a-backup')
      await run(5_000)
      expect(useMew.getState().blocks).toEqual(before.blocks)
      expect(useMew.getState().memory).toEqual(before.memory)
      expect(useMew.getState().settings).toEqual(before.settings)
      expect({ blocks: [...fakeDb.blocks.values()], settings: fakeDb.settings }).toEqual(
        before.stored
      )
      /* no way back was kept, since nothing changed */
      expect(useMew.getState().restoreSnapshot).toBeNull()
      expect(lastLine()).toBe(NOT_A_BACKUP)
    }
  )
})
