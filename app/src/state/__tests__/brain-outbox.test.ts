/* MEMORY S3, through the REAL store: the brain outbox.

   With brainRecords on, every memory write lands on the device with its
   dirty mark in one step, and the drain sends the page once the brain
   answers. These are the design's named cases (design-gbrain-flip, S3), plus
   the two the slice was asked to break it with: quitting mid-drain, and
   undoing the only rule.

   The seams: storage is the shared in-memory fake, and the outbox's ledger
   is the Map-backed OutboxLedger over the SAME memory map, so what hydrate
   loads is what the outbox wrote. The outbox loads lazily, as it does in the
   app. The desktop shell is "on" (isTauri) so the
   sidecar handshake runs through the store's own listener. The brain fake
   keeps what each endpoint holds, by url and slug, and can refuse or hold a
   send in flight.

   A restart is the store emptied and hydrated again with every timer gone:
   the outbox keeps nothing it needs in memory, and the boot below is the one
   a real launch runs (the store's subscription sees `hydrated` turn true). */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { BrainRejected, type BrainPage } from '../../adapters/brain/types'
import { parseRecord, type MemRecord } from '../../adapters/brain/records'
import {
  dayLogSlug,
  isoWeekKey,
  renderRecord,
  slugOfRef,
  stateKey,
  weekLogSlug,
} from '../../adapters/brain/recordRender'
import type { DirtyRow } from '../../adapters/brain/syncStore'
import { setSidecarBrain } from '../../adapters/brain/sidecar'
import type { LearnedRule } from '../../domain/prefs'
import type { Block, MemoryEvent, Tag } from '../../domain/types'
import { isSeedRow } from '../../domain/seedRow'
import { addDaysKey } from '../../domain/time'
import {
  aiAdapterMock,
  brainMock,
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
  base: new Map<string, { brainKey: string; slug: string; hash: string }>(),
  kv: new Map<string, unknown>(),
  /* what each brain holds: url → slug → page */
  brains: new Map<string, Map<string, { body: string }>>(),
  /* every send that reached a brain, in order */
  sends: [] as { url: string; slug: string }[],
  refusing: false,
  backups: 0,
  /* a page the brain refuses outright (BrainRejected: retrying cannot fix it) */
  rejectSlug: null as string | null,
  /* hold the next send of this slug in flight until release() */
  holdSlug: null as string | null,
  release: null as null | (() => void),
  onEndpoint: null as null | ((e: { url: string; token: string } | null) => void),
  closing: [] as { isDirty: () => boolean; flush: () => Promise<void> }[],
  /* a brain MEW has not moved into yet: mew/meta is what MEW writes there */
  freshBrain: false,
  /* the ledger's next N folds are cut off before they commit (task 125) */
  ledgerFoldFails: 0,
  /* a restore's import waits here until the test lets it land (task 125) */
  importGate: null as Promise<void> | null,
  /* the ledger's fold waits here, and fails if it rejects (#344 m2);
     `cutGate` ends it when a row ends (the store's module outlives the row) */
  ledgerFoldGate: null as Promise<void> | null,
  cutGate: null as null | ((err: Error) => void),
  /* the fold and a restore's import, in the order they landed (#344 m2) */
  order: [] as string[],
}))

/* a backup holds memory, never the outbox's ledger or the device id (the
   shape exportJson writes); a restore replaces memory with it */
vi.mock('../../adapters/storage', () => {
  const real = storageMock()
  return {
    ...real,
    createDexieStorage: () => ({
      ...real.createDexieStorage(),
      exportJson: async () =>
        JSON.stringify({
          blocks: [...fakeDb.blocks.values()],
          memory: [...fakeDb.memory.values()],
        }),
      importJson: async (json: string) => {
        await h.importGate
        h.order.push('import')
        fakeDb.memory.clear()
        for (const e of (JSON.parse(json) as { memory: MemoryEvent[] }).memory)
          fakeDb.memory.set(e.id, e)
      },
    }),
  }
})
/* the ledger keeps its rows in Maps, over the SAME memory map storage loads */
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
        foldMemory: async (...a: Parameters<typeof ledger.foldMemory>) => {
          await h.ledgerFoldGate
          if (!h.ledgerFoldFails) {
            await ledger.foldMemory(...a)
            h.order.push('fold')
            return
          }
          h.ledgerFoldFails--
          throw new Error('cut off before the fold committed')
        },
      }
    },
  }
})
vi.mock('../../adapters/desktop', () => ({
  ...desktopMock(),
  isTauri: () => true,
  writeBackup: async () => {
    h.backups++
  },
  /* a fresh install's seeded boot finds no backup to offer (task 147) */
  hasBackup: async () => false,
  setCaptureHotkey: async () => true,
  onBrainEndpoint: (cb: (e: { url: string; token: string } | null) => void) => {
    h.onEndpoint = cb
  },
  registerCloseFlush: (isDirty: () => boolean, flush: () => Promise<void>) => {
    h.closing.push({ isDirty, flush })
  },
}))
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', async () => {
  /* a brain MEW has moved into (S6 writes mew/meta), so the move does not
     run; the feed lists the day and week logs put here (S5b reads them
     back) and no rule page, so the reconcile (S4) takes nothing and these
     cases are the outbox alone */
  const { renderRecord } = await import('../../adapters/brain/recordRender')
  const { META_SLUG, RECORD_V } = await import('../../adapters/brain/records')
  const meta = renderRecord({ rec: 'meta', format: RECORD_V, brainId: 'moved-in', migratedAt: 0 })
  return {
    createGbrainHttp: (cfg: { url: () => string; enabled: () => boolean }) => ({
      ...brainMock().createGbrainHttp(),
      restorePage: async () => {},
      async putRecord(page: BrainPage) {
        if (!cfg.enabled()) throw new Error('brain is not enabled')
        /* addressed now, like a request on the wire */
        const url = cfg.url()
        if (h.refusing) throw new Error('put_page: connection refused')
        if (page.slug === h.rejectSlug)
          throw new BrainRejected('invalid_params', 'put_page refused')
        h.sends.push({ url, slug: page.slug })
        if (page.slug === h.holdSlug) {
          h.holdSlug = null
          await new Promise<void>((r) => (h.release = r))
        }
        if (!h.brains.has(url)) h.brains.set(url, new Map())
        h.brains.get(url)!.set(page.slug, { body: page.body ?? '' })
      },
      async getPage(slug: string) {
        if (slug === META_SLUG && !h.freshBrain)
          return { slug, body: meta.body, updatedAt: '2026-06-01T00:00:00.000Z' }
        return h.brains.get(cfg.url())?.get(slug) ?? null
      },
      async listChanged() {
        const pages = [...(h.brains.get(cfg.url())?.keys() ?? [])]
          .filter((slug) => slug.startsWith('mew/log/'))
          .sort()
        return {
          pages: pages.map((slug) => ({
            slug,
            updatedAt: '2026-06-10T00:00:00.000Z',
            deletedAt: null,
          })),
          cursor: pages.length ? '2026-06-10T00:00:00.000Z' : null,
        }
      },
    }),
  }
})
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'
import { setBrainRecords } from '../brainSync'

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
const SIDECAR = { url: 'http://127.0.0.1:4101', token: 'sidecar-token' }
const OWN_BRAIN = 'http://brain.example.test:3131'

const boot = async (memory: MemoryEvent[] = []) => {
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    blocks: [DECK] as never,
    memory,
    settings: { sustenance: 'off' } as never,
    pristine,
  })
  await run(0)
}
const run = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await settle((ms) => vi.advanceTimersByTime(ms))
}
const connect = async (e: { url: string; token: string } | null) => {
  h.onEndpoint!(e)
  /* PERF 2: the handshake is the brain's first use, so its stack loads now */
  await useMew.getState().brainReady()
  await run(0)
}
/* a crash: every timer gone, the store emptied, then a launch */
const restart = async () => {
  clearTimersKeepClock()
  useMew.setState(pristine, true)
  await useMew.getState().hydrate()
  await run(0)
}
const device = () => h.kv.get('deviceId') as string
const memory = () => useMew.getState().memory
const newest = (kind: MemoryEvent['kind']) =>
  memory()
    .filter((e) => e.kind === kind)
    .at(-1)!
const pageOf = (ev: MemoryEvent) =>
  slugOfRef(
    { rec: ev.kind === 'preference' ? 'preference' : 'learned_rule', key: stateKey(ev)! },
    device()
  )
const landed = (url: string, slug: string): MemRecord | null => {
  const p = h.brains.get(url)?.get(slug)
  return p ? parseRecord(p.body) : null
}
const sendsOf = (slug: string) => h.sends.filter((s) => s.slug === slug)
const marks = () => [...h.dirty.values()]
const rule = (match: string, durationMin = 30): LearnedRule => ({ match, durationMin })

/* the outbox loads on first use; a module load is real time, which fake
   timers cannot advance, so it loads once here, as a running app has it */
beforeAll(async () => {
  await import('../brainOutbox')
})
beforeEach(() => {
  vi.useFakeTimers()
  h.dirty.clear()
  h.base.clear()
  h.kv.delete('brainRemoteLogs')
  h.kv.delete('brainEventMarks')
  h.kv.delete('brainRetired')
  h.brains.clear()
  h.sends.length = 0
  h.refusing = false
  h.backups = 0
  h.rejectSlug = null
  h.holdSlug = null
  h.release = null
  h.freshBrain = false
  h.ledgerFoldFails = 0
  h.importGate = null
  h.ledgerFoldGate = null
  h.cutGate = null
  h.order = []
  setSidecarBrain(null)
  setBrainRecords(true)
})
afterEach(async () => {
  h.cutGate?.(new Error('the row ended'))
  await vi.advanceTimersByTimeAsync(0)
  setBrainRecords(false)
  vi.useRealTimers()
})

describe('MEMORY S3 — the brain outbox', () => {
  it('a remember made while the sidecar is stopped arrives after reconnect', async () => {
    await boot()
    await say('remember that gym starts at 7')
    const pref = newest('preference')
    expect(pref.pref?.match).toContain('gym')
    const slug = pageOf(pref)

    /* no brain for ten minutes: the change waits on the device, marked */
    await run(10 * 60_000)
    expect(h.sends).toEqual([])
    expect(marks()).toMatchObject([{ brainKey: 'sidecar', slug }])
    expect(fakeDb.memory.get(pref.id)).toStrictEqual(pref)

    /* the shell hands over the sidecar: the page goes at once */
    await connect(SIDECAR)
    expect(landed(SIDECAR.url, slug)).toMatchObject({
      rec: 'preference',
      status: 'active',
      key: stateKey(pref),
      event: pref,
    })
    expect(marks()).toEqual([])

    /* the sidecar dies and is respawning: sends fail and back off … */
    h.refusing = true
    useMew.getState().confirmTaskRule(rule('standup', 15))
    const learned = newest('learned_rule')
    await run(60_000)
    expect(sendsOf(pageOf(learned))).toEqual([])
    expect(marks()).toMatchObject([{ slug: pageOf(learned) }])
    expect(marks()[0].attempts).toBeGreaterThan(0)

    /* … and the respawn's fresh endpoint sends it without waiting out the backoff */
    h.refusing = false
    const respawned = { url: 'http://127.0.0.1:4102', token: 'next-token' }
    await connect(respawned)
    expect(landed(respawned.url, pageOf(learned))).toMatchObject({
      rec: 'learned_rule',
      status: 'active',
      event: learned,
    })
    /* the same sidecar store, so the page that already landed is not sent again */
    expect(sendsOf(slug)).toHaveLength(1)
    expect(marks()).toEqual([])
  })

  it('a crash between save and send resends on next boot', async () => {
    await boot()
    await connect(SIDECAR)
    useMew.getState().confirmTaskRule(rule('deep work', 90))
    const learned = newest('learned_rule')
    const slug = pageOf(learned)

    /* saved, marked, inside the 2 s debounce: nothing sent yet */
    await run(1_000)
    expect(h.sends).toEqual([])
    expect(fakeDb.memory.get(learned.id)).toStrictEqual(learned)
    expect(marks()).toMatchObject([{ brainKey: 'sidecar', slug }])

    await restart()
    expect(memory()).toContainEqual(learned)
    expect(landed(SIDECAR.url, slug)).toMatchObject({ rec: 'learned_rule', event: learned })
    expect(sendsOf(slug)).toHaveLength(1)
    expect(marks()).toEqual([])
  })

  it('ten edits send one page', async () => {
    await boot()
    await connect(SIDECAR)
    for (let i = 0; i < 10; i++) {
      useMew.getState().confirmTaskRule(rule('gym', 30 + i))
      await run(150)
    }
    const last = newest('learned_rule')
    expect(last.rule?.durationMin).toBe(39)
    await run(2_000)

    expect(h.sends).toEqual([{ url: SIDECAR.url, slug: pageOf(last) }])
    expect(landed(SIDECAR.url, pageOf(last))).toMatchObject({ event: last })
    expect(marks()).toEqual([])
  })

  it('switching brain mid-drain resumes under the right key', async () => {
    await boot()
    await connect(SIDECAR)
    useMew.getState().confirmTaskRule(rule('alpha'))
    useMew.getState().confirmTaskRule(rule('beta'))
    useMew.getState().confirmTaskRule(rule('gamma'))
    const [a, b, c] = memory().filter((e) => e.kind === 'learned_rule')
    const sidecarPages = [a, b, c].map(pageOf)
    /* the first page is on the wire when the owner points MEW at their own brain */
    h.holdSlug = pageOf(a)
    await run(2_000)
    expect(h.sends).toEqual([{ url: SIDECAR.url, slug: pageOf(a) }])

    /* your own gbrain, and you said yes to keeping memory there */
    useMew
      .getState()
      .updateSettings({ brainEnabled: true, brainUrl: OWN_BRAIN, brainRecords: true })
    await run(0)
    h.release!()
    await run(0)

    /* the own brain was moved into elsewhere (it has mew/meta), so this
       device joins it: what it holds goes there, under the own brain's key
       (MEMORY S6) … */
    for (const ev of [a, b, c]) expect(landed(OWN_BRAIN, pageOf(ev))).toMatchObject({ event: ev })
    /* … and all three stay queued for the sidecar: the one in flight too,
       since a switch mid-send leaves where it landed unknown */
    expect(
      marks()
        .filter((m) => m.brainKey === 'sidecar')
        .map((m) => m.slug)
        .sort()
    ).toEqual([...sidecarPages].sort())

    /* a change made now is for the own brain, under its key */
    useMew.getState().confirmTaskRule(rule('delta'))
    const d = newest('learned_rule')
    await run(2_000)
    expect(landed(OWN_BRAIN, pageOf(d))).toMatchObject({ event: d })
    expect(marks().filter((m) => m.brainKey === `endpoint:${OWN_BRAIN}`)).toEqual([])

    /* back to the sidecar: its own queue drains to it, and only it */
    useMew.getState().updateSettings({ brainEnabled: false })
    await run(0)
    for (const [ev, slug] of [a, b, c].map((e, i) => [e, sidecarPages[i]] as const))
      expect(landed(SIDECAR.url, slug)).toMatchObject({ event: ev })
    expect(landed(SIDECAR.url, pageOf(d))).toBeNull()
    expect(marks()).toEqual([])
  })

  it('quitting mid-drain leaves a state the next boot finishes', async () => {
    await boot()
    await connect(SIDECAR)
    useMew.getState().confirmTaskRule(rule('alpha'))
    useMew.getState().confirmTaskRule(rule('beta'))
    useMew.getState().confirmTaskRule(rule('gamma'))
    const rows = memory().filter((e) => e.kind === 'learned_rule')
    const [first, second, third] = rows.map(pageOf)
    h.holdSlug = second
    await run(2_000)
    /* one landed, one on the wire, one not started: then the app quits */
    expect(h.sends.map((s) => s.slug)).toEqual([first, second])
    const stuck = h.release!

    await restart()
    /* the boot finishes the rest and does not resend what landed */
    for (const [i, slug] of [first, second, third].entries())
      expect(landed(SIDECAR.url, slug)).toMatchObject({ event: rows[i] })
    expect(sendsOf(first)).toHaveLength(1)
    expect(sendsOf(third)).toHaveLength(1)
    expect(marks()).toEqual([])

    /* the old session's send finally returns: it changes nothing */
    stuck()
    await run(10_000)
    expect(marks()).toEqual([])
    expect(h.sends.map((s) => s.slug).sort()).toEqual([first, second, second, third].sort())
  })

  it('an edit made while its page is on the wire is sent next', async () => {
    await boot()
    await connect(SIDECAR)
    useMew.getState().confirmTaskRule(rule('gym', 30))
    const slug = pageOf(newest('learned_rule'))
    h.holdSlug = slug
    await run(2_000)
    expect(sendsOf(slug)).toHaveLength(1)

    /* the owner changes the rule while the old one is in flight */
    useMew.getState().confirmTaskRule(rule('gym', 45))
    const edited = newest('learned_rule')
    h.release!()
    await run(0)
    /* the landing clears only the mark it rendered: the edit still waits */
    expect(marks()).toMatchObject([{ slug }])

    await run(2_000)
    expect(sendsOf(slug)).toHaveLength(2)
    expect(landed(SIDECAR.url, slug)).toMatchObject({ event: edited })
    expect(marks()).toEqual([])
  })

  it('a page the brain refuses outright waits its longest and holds up nothing', async () => {
    await boot()
    await connect(SIDECAR)
    useMew.getState().confirmTaskRule(rule('alpha'))
    useMew.getState().confirmTaskRule(rule('beta'))
    const [a, b] = memory()
      .filter((e) => e.kind === 'learned_rule')
      .map(pageOf)
    h.rejectSlug = a
    await run(2_000)
    /* the other page goes in the same pass, with no backoff behind it */
    expect(landed(SIDECAR.url, b)).not.toBeNull()
    expect(marks()).toMatchObject([{ slug: a, attempts: 1, dueAt: Date.now() + 300_000 }])

    /* the refused page is asked again only after the longest backoff */
    await run(299_000)
    expect(sendsOf(a)).toHaveLength(0)
    h.rejectSlug = null
    await run(1_000)
    expect(sendsOf(a)).toHaveLength(1)
    expect(marks()).toEqual([])
  })

  it('closing the window sends what waited, debounce or not', async () => {
    await boot()
    await connect(SIDECAR)
    useMew.getState().toggleComplete('b1')
    useMew.getState().confirmTaskRule(rule('deck polish', 60))
    const done = newest('completed')
    const slug = dayLogSlug(done.dayKey, device())
    /* the rule goes after its 2 s; the day page waits its minute */
    await run(5_000)
    expect(sendsOf(pageOf(newest('learned_rule')))).toHaveLength(1)
    expect(sendsOf(slug)).toEqual([])

    for (const c of h.closing) if (c.isDirty()) await c.flush()
    expect(landed(SIDECAR.url, slug)).toMatchObject({ rec: 'events', events: [done] })
    expect(marks()).toEqual([])
  })

  it('undoing the only preference renders a retired tombstone', async () => {
    await boot()
    await connect(SIDECAR)
    await say('remember that gym starts at 7')
    const pref = newest('preference')
    await run(2_000)
    expect(landed(SIDECAR.url, pageOf(pref))).toMatchObject({ status: 'active', event: pref })

    await say('undo that')
    expect(memory().filter((e) => e.kind === 'preference')).toEqual([])
    await run(2_000)
    expect(landed(SIDECAR.url, pageOf(pref))).toMatchObject({
      rec: 'preference',
      status: 'retired',
      key: stateKey(pref),
      event: null,
    })
  })

  it('undoing the only learned_rule renders a retired tombstone', async () => {
    await boot()
    await connect(SIDECAR)
    useMew.getState().confirmTaskRule(rule('deep work', 90))
    const learned = newest('learned_rule')
    await run(2_000)
    expect(landed(SIDECAR.url, pageOf(learned))).toMatchObject({ status: 'active' })

    await say('undo that')
    expect(memory().filter((e) => e.kind === 'learned_rule')).toEqual([])
    await run(2_000)
    expect(landed(SIDECAR.url, pageOf(learned))).toMatchObject({
      rec: 'learned_rule',
      status: 'retired',
      key: 'deep work',
      event: null,
    })
  })

  it("a new event carries this device's id; a day page holds only this device's own", async () => {
    /* a completion another device made, already adopted here */
    const theirs = {
      id: 'from-elsewhere',
      ts: WED.getTime() - 60_000,
      kind: 'completed',
      dayKey: '2026-06-10',
      title: 'Standup',
      by: 'd-elsewhere',
    } as MemoryEvent
    await boot([theirs])
    const originPage = renderRecord({
      rec: 'events',
      period: theirs.dayKey,
      by: 'd-elsewhere',
      events: [theirs],
    })
    h.brains.set(SIDECAR.url, new Map([[originPage.slug, { body: originPage.body }]]))
    await connect(SIDECAR)
    useMew.getState().toggleComplete('b1')
    useMew.getState().confirmTaskRule(rule('deck polish', 60))
    const done = newest('completed')
    const learned = newest('learned_rule')
    expect(done.by).toBe(device())
    expect(learned.by).toBe(device())
    await run(0)
    expect(fakeDb.memory.get(done.id)).toMatchObject({ by: device() })

    await run(60_000)
    expect(landed(SIDECAR.url, dayLogSlug('2026-06-10', device()))).toMatchObject({
      rec: 'events',
      events: [done],
    })
    expect(landed(SIDECAR.url, pageOf(learned))).toMatchObject({ event: { by: device() } })
  })

  it('with the switch off, a new event is exactly what it was', async () => {
    await boot()
    useMew.getState().updateSettings({ brainRecords: false })
    useMew.getState().confirmTaskRule(rule('deck polish', 60))
    const learned = newest('learned_rule')
    expect(Object.keys(learned).sort()).toEqual(['dayKey', 'id', 'kind', 'rule', 'ts'])
    expect(marks()).toEqual([])
  })

  it('forgetting a learned rule dates its page by the forget, however late it goes', async () => {
    await boot()
    await connect(SIDECAR)
    useMew.getState().confirmTaskRule(rule('deep work', 90))
    const learned = newest('learned_rule')
    await run(2_000)
    await run(10 * 60_000)

    h.refusing = true
    const forgotAt = Date.now()
    useMew.getState().forgetRule('deep work')
    await run(60 * 60_000)
    h.refusing = false
    await connect({ url: SIDECAR.url, token: 'later-token' })
    expect(landed(SIDECAR.url, pageOf(learned))).toMatchObject({
      rec: 'learned_rule',
      status: 'dismissed',
      ts: forgotAt,
    })
  })

  it('restoring an older backup re-seeds and retires nothing', async () => {
    await boot()
    await connect(SIDECAR)
    await say('remember that gym starts at 7')
    const gym = newest('preference')
    await run(3_000)
    expect(landed(SIDECAR.url, pageOf(gym))).toMatchObject({ status: 'active', event: gym })
    const backup = await useMew.getState().exportData()
    const id = device()

    /* after the backup: a rule that lands, and one still waiting to go */
    useMew.getState().confirmTaskRule(rule('deep work', 90))
    const deep = newest('learned_rule')
    await run(3_000)
    expect(landed(SIDECAR.url, pageOf(deep))).toMatchObject({ status: 'active', event: deep })
    useMew.getState().confirmTaskRule(rule('standup', 15))
    const standup = newest('learned_rule')
    await run(0)
    expect(marks()).toMatchObject([{ slug: pageOf(standup) }])

    h.sends.length = 0
    await useMew.getState().importData(backup)
    await run(10_000)
    expect(memory().map((e) => e.id)).toEqual([gym.id])
    /* the brain is treated as holding nothing: the backup's rule goes again,
       and it is the only page that goes. What the backup lacks is left as the
       brain has it, never retired: the rule that landed, and the one whose
       mark the restore made stale */
    expect(h.sends.map((x) => x.slug)).toEqual([pageOf(gym)])
    expect(landed(SIDECAR.url, pageOf(gym))).toMatchObject({ status: 'active', event: gym })
    expect(landed(SIDECAR.url, pageOf(deep))).toMatchObject({ status: 'active', event: deep })
    expect(landed(SIDECAR.url, pageOf(standup))).toBeNull()
    expect(marks()).toEqual([])
    /* the device id is per install: a restore keeps it (events keep their own `by`) */
    expect(device()).toBe(id)
  })

  it('undo of a completion leaves the day page', async () => {
    await boot()
    await connect(SIDECAR)
    useMew.getState().toggleComplete('b1')
    const done = newest('completed')
    const slug = dayLogSlug(done.dayKey, device())
    await run(60_000)
    expect(landed(SIDECAR.url, slug)).toMatchObject({ rec: 'events', events: [done] })

    useMew.getState().toggleComplete('b1')
    await run(60_000)

    expect(landed(SIDECAR.url, slug)).toMatchObject({ rec: 'events', events: [] })
    expect(marks()).toEqual([])
  })

  it('summary lands before day pages empty', async () => {
    await boot()
    await connect(SIDECAR)
    const oldDay = '2026-03-25'
    const oldBlock = {
      ...DECK,
      id: 'old-block',
      title: 'Quarterly review',
      dayKey: oldDay,
    }
    fakeDb.blocks.set(oldBlock.id, oldBlock)
    useMew.setState({ blocks: [...useMew.getState().blocks, oldBlock] as never })
    useMew.getState().toggleComplete(oldBlock.id)
    const done = newest('completed')
    const daySlug = dayLogSlug(oldDay, device())
    await run(60_000)
    expect(landed(SIDECAR.url, daySlug)).toMatchObject({ events: [done] })

    h.sends.length = 0
    vi.setSystemTime(new Date(2026, 5, 11, 0, 1))
    useMew.getState().tick()
    await run(0)
    const summary = newest('weekly_summary')
    const week = isoWeekKey(oldDay)
    const summarySlug = weekLogSlug(week, device())
    expect(summary.id).toBe(`ws:${week}:${device()}`)
    expect(summary.summary).toMatchObject({ completed: 1 })
    expect(memory().some((event) => event.id === done.id)).toBe(false)

    await run(60_000)

    expect(h.sends.map((send) => send.slug)).toEqual([summarySlug, daySlug])
    expect(landed(SIDECAR.url, summarySlug)).toMatchObject({ events: [summary] })
    expect(landed(SIDECAR.url, daySlug)).toMatchObject({ events: [] })
  })

  it("the store's merged read covers days and weeks, with one backup per reconcile that changed something", async () => {
    await boot()
    await connect(SIDECAR)
    const first = {
      id: 'remote-1',
      ts: 1,
      kind: 'completed',
      dayKey: '2026-03-25',
      by: 'd-origin',
    } as MemoryEvent
    const second = { ...first, id: 'remote-2', dayKey: '2026-03-26', ts: 2 }
    const summary = {
      id: 'ws:2026-w13:d-origin',
      ts: 3,
      kind: 'weekly_summary',
      dayKey: '2026-03-25',
      by: 'd-origin',
      foldedAt: 4,
      summary: { completed: 2, rolled: 0, deepMin: 60, restKept: 0, restSkipped: 0, drifts: 0 },
    } as MemoryEvent
    const remote = new Map<string, { body: string }>()
    for (const record of [
      { rec: 'events', period: first.dayKey, by: 'd-origin', events: [first] },
      { rec: 'events', period: second.dayKey, by: 'd-origin', events: [second] },
      { rec: 'weekly_summary', period: '2026-w13', by: 'd-origin', events: [summary] },
    ] satisfies MemRecord[]) {
      const page = renderRecord(record)
      remote.set(page.slug, { body: page.body })
    }
    h.brains.set(SIDECAR.url, remote)

    const before = h.backups
    await connect({ ...SIDECAR, token: 'read-remote' })

    expect(memory()).toEqual(expect.arrayContaining([first, second, summary]))
    /* PERF 11: the reconcile's backup goes through the one queue: queued,
       and written by the queue's flush (the window's close here, as this
       file's launches share one store) */
    expect(h.backups).toBe(before)
    const flushBackup = h.closing[0].flush // the backup queue's, the store's first
    await flushBackup()
    expect(h.backups).toBe(before + 1)
    await connect({ ...SIDECAR, token: 'read-unchanged' })
    await flushBackup()
    expect(h.backups).toBe(before + 1)
  })
})

/* Task 147 (F1): the sample week's history is nobody's. Past the horizon the
   fold lets its rows go with no summary, so no weekly_summary page carries a
   demo week and the boot week counts the owner's rows alone. */
describe("task 147: the fold lets the sample week's history go", () => {
  it("60 days on, the brain holds a summary of the owner's week alone", async () => {
    /* a brain MEW moves into keeps the seed rows on this device (a brain
       already holding MEW memory lets them go at the join) */
    h.freshBrain = true
    vi.setSystemTime(WED)
    await freshStore(useMew, { at: WED, settings: { sustenance: 'off' } as never, pristine })
    await run(0)
    await connect(SIDECAR)
    const demo = memory().filter(isSeedRow)
    expect(new Set(demo.map((e) => isoWeekKey(e.dayKey))).size).toBeGreaterThan(1)
    /* the owner finishes a block of the boot week: the week is theirs */
    const deck = useMew.getState().blocks.find((b) => /^Q3 deck — deep work/.test(b.title))!
    useMew.getState().toggleComplete(deck.id)
    const done = newest('completed')
    await run(60_000)
    expect(landed(SIDECAR.url, dayLogSlug(done.dayKey, device()))).toMatchObject({
      events: [done],
    })

    vi.setSystemTime(new Date(2026, 7, 9, 0, 1)) // 60 days on
    useMew.getState().tick()
    await run(60_000)

    const bootWeek = isoWeekKey(done.dayKey)
    const summaries = memory().filter((e) => e.kind === 'weekly_summary')
    expect(summaries.map((e) => isoWeekKey(e.dayKey))).toEqual([bootWeek])
    expect(summaries[0].summary).toMatchObject({ completed: 1, rolled: 0, restKept: 0 })
    expect(memory().filter((e) => isSeedRow(e) && e.dayKey < '2026-06-14')).toEqual([])
    const weekPages = [...h.brains.get(SIDECAR.url)!.keys()].filter(
      (slug) => landed(SIDECAR.url, slug)?.rec === 'weekly_summary'
    )
    expect(weekPages).toEqual([weekLogSlug(bootWeek, device())])
    expect(landed(SIDECAR.url, weekPages[0])).toMatchObject({ events: [summaries[0]] })
    /* the owner's folded row leaves its mark; a demo row leaves none */
    const marks = (h.kv.get('brainEventMarks') ?? []) as { id: string; state: string }[]
    expect(marks.filter((m) => m.id === done.id).map((m) => m.state)).toEqual(['removed'])
    expect(marks.filter(isSeedRow)).toEqual([])
    /* nothing of the demo reached a day page either */
    for (const slug of h.brains.get(SIDECAR.url)!.keys()) {
      const page = landed(SIDECAR.url, slug)
      if (page?.rec === 'events') expect(page.events.filter(isSeedRow)).toEqual([])
    }
  })
})

/* Task 125 (PERF 12): the overnight fold at the first start after a night
   MEW was closed, through records.fold, the one fold. fold-at-start.test.ts
   has the rows with the records off. */
describe('task 125: the overnight fold at the next start, with the records on', () => {
  const MARK = '2026-05-01'
  const TODAY = new Date(2026, 5, 10, 9, 40)
  const at = (day: string, hh = 12, mm = 0) => {
    const [y, mo, d] = day.split('-').map(Number)
    return new Date(y, mo - 1, d, hh, mm)
  }
  /* the owner's history, January to the day before the mark */
  const history = (): MemoryEvent[] => {
    const rows: MemoryEvent[] = []
    for (let i = 0, day = '2026-01-05'; day < MARK; i++, day = addDaysKey(day, 1)) {
      const ts = at(day).getTime()
      rows.push({
        id: `raw-${day}-c`,
        ts,
        kind: 'completed',
        dayKey: day,
        title: `Report ${i}`,
        tag: 'work',
        plannedMin: 60,
        ...(i % 2 ? {} : { deep: true }),
      } as MemoryEvent)
      if (i % 3 === 0)
        rows.push({ id: `raw-${day}-r`, ts: ts + 1, kind: 'rolled', dayKey: day } as MemoryEvent)
    }
    return rows
  }
  /* a start at `when` on this history, the fold's mark at the mark day, and
     the sidecar connected; the brain and the ledger start empty */
  const startAt = async (when: Date, more: { blocks?: Block[]; memory?: MemoryEvent[] } = {}) => {
    h.dirty.clear()
    h.base.clear()
    h.kv.delete('brainRemoteLogs')
    h.kv.delete('brainEventMarks')
    h.brains.clear()
    vi.setSystemTime(when)
    await freshStore(useMew, {
      at: when,
      blocks: [DECK, ...(more.blocks ?? [])] as never,
      memory: [...history(), ...(more.memory ?? [])],
      settings: { sustenance: 'off', lastFoldDay: MARK } as never,
      pristine,
    })
    await connect(SIDECAR)
  }
  /* what the fold decided, with each summary's own fold moment left out */
  const bare = (e: MemoryEvent) => {
    const { foldedAt: _at, ...rest } = e
    return rest
  }
  const outcome = () => ({
    memory: memory()
      .filter((e) => e.id.startsWith('raw-') || e.kind === 'weekly_summary')
      .map(bare)
      .sort((a, b) => a.id.localeCompare(b.id)),
    pages: [...h.brains.get(SIDECAR.url)!.keys()]
      .map((slug) => landed(SIDECAR.url, slug))
      .filter((page) => page?.rec === 'weekly_summary')
      .map((page) => (page as { events: MemoryEvent[] }).events.map(bare))
      .sort((a, b) => a[0].id.localeCompare(b[0].id)),
    removed: ((h.kv.get('brainEventMarks') ?? []) as { id: string; state: string }[])
      .filter((m) => m.state === 'removed')
      .map((m) => m.id)
      .sort(),
  })
  /* the owner who keeps MEW open: started on the mark day, ticked at every
     midnight through today */
  const openEveryMidnight = async () => {
    await startAt(at(MARK, 9, 40))
    for (let day = addDaysKey(MARK, 1); day <= '2026-06-10'; day = addDaysKey(day, 1)) {
      vi.setSystemTime(at(day, 0, 1))
      useMew.getState().tick()
      /* the night's fold rides the outbox's drain: it lands before morning */
      await run(30 * 60_000)
    }
    return outcome()
  }

  it('a start with a stale fold day folds as a profile open every midnight did: the same rows, weekly pages and marks', async () => {
    const open = await openEveryMidnight()
    expect(open.pages.length).toBeGreaterThan(10)
    await startAt(TODAY)
    expect(memory().filter((e) => e.kind === 'weekly_summary')).toEqual([])
    await run(30 * 60_000)
    expect(outcome()).toEqual(open)
    expect(fakeDb.settings?.lastFoldDay).toBe('2026-06-10')
  })

  it("a fold cut off in the ledger leaves the device's rows and the day as they were; the next start folds them, nothing counted twice", async () => {
    const open = await openEveryMidnight()
    await startAt(TODAY)
    h.ledgerFoldFails = 1
    await run(30 * 60_000)
    expect(h.ledgerFoldFails).toBe(0)
    expect(
      [...fakeDb.memory.values()].filter((e) => (e as MemoryEvent).kind === 'weekly_summary')
    ).toEqual([])
    expect(fakeDb.settings?.lastFoldDay).toBe(MARK)
    await restart()
    await run(30 * 60_000)
    expect(outcome()).toEqual(open)
    expect(fakeDb.settings?.lastFoldDay).toBe('2026-06-10')
  })

  it('a restore tapped while the pass drains goes first: the fold stands aside, then folds the restored rows', async () => {
    const open = await openEveryMidnight()
    await startAt(TODAY)
    const backup = JSON.stringify({ blocks: [], memory: history() })
    await run(1_000) // idle: the start's pass is draining the outbox
    let land!: () => void
    h.importGate = new Promise<void>((r) => (land = r))
    let answer: string | null = null
    void useMew
      .getState()
      .importData(backup)
      .then((r) => (answer = r))
    /* the drain ends while the restore is under way: the fold stands aside,
       and the day waits */
    await run(30 * 60_000)
    expect(memory().filter((e) => e.kind === 'weekly_summary')).toEqual([])
    expect(fakeDb.settings?.lastFoldDay).toBe(MARK)
    land()
    /* the restore sends the restored pages as new (MEMORY S3), its timers
       set as each send lands: ten-second steps let each one run */
    for (let i = 0; i < 30 && !answer; i++) await run(10_000)
    expect(answer).toBe('restored')
    /* the next tick asks again, and the fold runs over the restored rows */
    useMew.getState().tick()
    await run(30 * 60_000)
    expect(outcome().memory).toEqual(open.memory)
    expect(fakeDb.settings?.lastFoldDay).toBe('2026-06-10')
  })

  it("a verdict said before the outbox read the device id counts as this device's: the start says none twice (#344 question)", async () => {
    /* the mark day held a rest block, and an earlier start said its verdict
       before the outbox had read the device id, so the row names no device */
    const evening: Block = {
      id: 'rest-1',
      title: 'Evening off',
      dayKey: MARK,
      startMin: 19 * 60,
      endMin: 21 * 60,
      tag: 'rest',
      status: 'open',
      protected: false,
      calendarRefs: [],
      estimateSource: 'user',
    }
    const early = {
      id: 'verdict-early',
      ts: at(MARK, 23).getTime(),
      kind: 'rest_kept',
      dayKey: MARK,
    }
    await startAt(TODAY, { blocks: [evening], memory: [early as MemoryEvent] })
    await run(30 * 60_000)
    expect(
      memory()
        .filter((e) => e.kind === 'rest_kept' || e.kind === 'rest_skipped')
        .map((e) => [e.kind, e.dayKey])
    ).toEqual([['rest_kept', MARK]])
  })

  /* #344 m2, with the ledger's fold: a restore tapped while it is in flight
     (the desktop's backups export too, so the import is the restore's mark) */
  const backup = () => JSON.stringify({ blocks: [], memory: history() })
  const fromTheFold = () => h.order.filter((w) => w === 'fold' || w === 'import')
  const foldInFlight = async () => {
    await startAt(TODAY)
    let open!: () => void
    let cut!: (err: Error) => void
    h.ledgerFoldGate = new Promise<void>((resolve, reject) => {
      open = resolve
      cut = reject
    })
    h.ledgerFoldGate.catch(() => {})
    h.cutGate = cut
    /* the start's pass drains the outbox, then the ledger's fold waits */
    await run(30 * 60_000)
    expect(fromTheFold()).toEqual([])
    return { open, cut }
  }
  const restoreNow = async () => {
    let answer: string | null = null
    void useMew
      .getState()
      .importData(backup())
      .then((r) => (answer = r))
    return async () => {
      for (let i = 0; i < 30 && !answer; i++) await run(10_000)
      return answer
    }
  }

  it("a restore tapped while the ledger's fold is in flight waits for it: its snapshot and import come after the fold lands", async () => {
    const { open: land } = await foldInFlight()
    const answer = await restoreNow()
    await run(5_000)
    expect(fromTheFold()).toEqual([])
    land()
    expect(await answer()).toBe('restored')
    expect(fromTheFold()).toEqual(['fold', 'import'])
  })

  it('a ledger fold that fails while a restore waits on it: the restore still lands, and the day waits (#344 m1)', async () => {
    const { cut } = await foldInFlight()
    const answer = await restoreNow()
    await run(5_000)
    cut(new Error('cut off before the fold committed'))
    expect(await answer()).toBe('restored')
    expect(fromTheFold()).toEqual(['import'])
    expect(fakeDb.settings?.lastFoldDay).toBe(MARK)
  })
})

describe('PLANNER 8 with the records on (the desktop default since S6)', () => {
  it('an observed priority reaches the brain with its source and spec; forget and undo follow it', async () => {
    /* four weeks where work holds most of the finished time */
    const done = (d: number, title: string, tag: Tag, startMin: number, min: number) =>
      ({
        id: `w${d}-${title}`,
        ts: WED.getTime() - d * 86_400_000,
        kind: 'completed',
        dayKey: addDaysKey('2026-06-10', -d),
        title,
        tag,
        plannedMin: min,
        startMin,
        endMin: startMin + min,
      }) as MemoryEvent
    await boot([
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((d) => done(d, `report draft ${d}`, 'work', 9 * 60, 120)),
      ...[1, 2, 3, 4].map((d) => done(d, `walk with a friend ${d}`, 'private', 17 * 60, 60)),
    ])
    await connect(SIDECAR)
    /* the learn pass rides a regular tick */
    vi.setSystemTime(new Date(2026, 5, 10, 9, 41))
    useMew.getState().tick()
    await run(0)
    const offer = useMew
      .getState()
      .chat.find((m) => m.role === 'nudge' && m.nudgeType === 'learn-offer')!
    useMew.getState().nudgeAction(offer.id, 'confirm')
    await run(2_000)

    const kept = newest('preference')
    expect(kept.pref).toMatchObject({
      match: 'work',
      source: 'observed',
      spec: { t: 'priority', rank: 1, tag: 'work' },
    })
    /* read back from the brain's page: the row as kept, source and spec too */
    const slug = pageOf(kept)
    expect(landed(SIDECAR.url, slug)).toMatchObject({ rec: 'preference', status: 'active' })
    expect(landed(SIDECAR.url, slug)).toHaveProperty('event.pref', kept.pref)

    await say('forget that')
    await run(2_000)
    expect(landed(SIDECAR.url, slug)).toMatchObject({ status: 'retired' })

    await say('undo that')
    await run(2_000)
    expect(landed(SIDECAR.url, slug)).toMatchObject({ status: 'active' })
    expect(landed(SIDECAR.url, slug)).toHaveProperty('event.pref', kept.pref)
    expect(marks()).toEqual([])
  })
})
