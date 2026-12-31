/* MEMORY S4, through the REAL store: reconcile. gbrain is where memory is
   kept, so what the owner (or another agent) changes in the brain reaches
   placement here, and what is let go here reaches the brain.

   The seams: storage is the shared in-memory fake, and the outbox's ledger is
   the Map-backed OutboxLedger over the SAME memory map, so what hydrate loads
   is what the outbox wrote. The brain fake keeps pages the way the pinned
   gbrain does (each proven live; see the PR): an identical put is skipped and
   moves no updated_at; a delete is soft, moves no updated_at, and hides the
   page from reads and from the feed unless deleted pages are asked for; a put
   into a deleted page stores the bytes and leaves it deleted; a restore
   brings it back and moves updated_at. The feed looks a minute behind its
   cursor, as the port does.

   "The next sync" is the five-minute tick, and a delete is found by the
   sweep each launch makes, so a relaunch is the store emptied and hydrated
   again with every timer gone. */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainPage, BrainRecordPage } from '../../adapters/brain/types'
import {
  META_SLUG,
  MORE_FIELDS,
  RECORD_V,
  eventsOf,
  parseRecord,
  type EventMark,
  type MemRecord,
} from '../../adapters/brain/records'
import {
  dayLogSlug,
  renderRecord,
  slugOfRef,
  stateKey,
  stateRecord,
} from '../../adapters/brain/recordRender'
import type { DirtyRow } from '../../adapters/brain/syncStore'
import { RESTORE_PENDING_KEY } from '../../adapters/storage-port'
import { RECONCILE_EVERY_MS } from '../../domain/memorySync'
import { PREF_CAP, localPrefState, mergeActivePrefs } from '../../domain/prefMerge'
import type { LearnedRule } from '../../domain/prefs'
import type { ChatMessage, MemoryEvent, PrefPayload } from '../../domain/types'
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
  /* the brain: slug → page, with the server's own times (ms) */
  pages: new Map<string, { body: string; updatedAt: number; deletedAt: number | null }>(),
  stamp: 0,
  /* every call that changed the brain, in order */
  calls: [] as string[],
  /* the ledger cannot write memory: the store saves the plain way */
  ledgerFails: false,
  /* the ledger's restore step fails once; the next load fails once (the
     window closes during a restore's hydrate) */
  restoredFails: false,
  loadFails: false,
}))

/* a backup holds the week and memory (the shape exportJson writes); a
   restore replaces memory with it, and, as the Dexie import does in its own
   transaction (storage.restore.test proves it on a real IndexedDB), forgets
   what landed on the brain and leaves the restore pending */
vi.mock('../../adapters/storage', () => {
  const real = storageMock()
  return {
    ...real,
    createDexieStorage: () => {
      const base = real.createDexieStorage()
      return {
        ...base,
        async load() {
          if (h.loadFails) {
            h.loadFails = false
            throw new Error('the window closed')
          }
          return base.load()
        },
        exportJson: async () =>
          JSON.stringify({
            blocks: [...fakeDb.blocks.values()],
            memory: [...fakeDb.memory.values()],
          }),
        importJson: async (json: string, opts?: { restore?: boolean }) => {
          fakeDb.memory.clear()
          for (const e of (JSON.parse(json) as { memory: MemoryEvent[] }).memory)
            fakeDb.memory.set(e.id, e)
          if (opts?.restore) {
            h.base.clear()
            h.dirty.clear()
            h.kv.set(RESTORE_PENDING_KEY, Date.now())
          }
        },
      }
    },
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
      const closed = () => new Error('the ledger is closed')
      return {
        ...ledger,
        async restored(...a: Parameters<typeof ledger.restored>) {
          if (h.restoredFails) {
            h.restoredFails = false
            throw closed()
          }
          return ledger.restored(...a)
        },
        async putMemory(...a: Parameters<typeof ledger.putMemory>) {
          if (h.ledgerFails) throw closed()
          return ledger.putMemory(...a)
        },
        async deleteMemory(...a: Parameters<typeof ledger.deleteMemory>) {
          if (h.ledgerFails) throw closed()
          return ledger.deleteMemory(...a)
        },
      }
    },
  }
})
vi.mock('../../adapters/desktop', () => desktopMock())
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
        const p = h.pages.get(slug)
        if (!p || p.deletedAt !== null) return null
        return { slug, body: p.body, updatedAt: iso(p.updatedAt) }
      },
      async listChanged(after?: string, opts?: { includeDeleted?: boolean }) {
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
    /* what a person or another agent does to the brain directly */
    brainSide: {
      edit(slug: string, change: (body: string) => string) {
        const p = h.pages.get(slug)!
        Object.assign(p, { body: change(p.body), updatedAt: now() })
      },
      softDelete(slug: string) {
        h.pages.get(slug)!.deletedAt = now()
      },
      /* another device's MEW writes the page */
      put(slug: string, body: string) {
        const was = h.pages.get(slug)
        h.pages.set(slug, { body, updatedAt: now(), deletedAt: was?.deletedAt ?? null })
      },
      meta(brainId: string, format = RECORD_V) {
        const page = renderRecord({ rec: 'meta', format, brainId, migratedAt: Date.now() })
        h.pages.set(META_SLUG, { body: page.body, updatedAt: now(), deletedAt: null })
      },
    },
  }
})
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { activePrefsFrom, prefLinesFrom, useMew } from '../store'
import { setBrainRecords } from '../brainSync'
import { keptRules, ownDismissals } from '../../ui/components/memoryRecords'
import { dismissedMatchesFrom } from '../../domain/learn'
import * as gbrain from '../../adapters/brain/gbrainHttp'

const brainSide = (
  gbrain as unknown as {
    brainSide: {
      edit(slug: string, change: (body: string) => string): void
      softDelete(slug: string): void
      put(slug: string, body: string): void
      meta(brainId: string, format?: number): void
    }
  }
).brainSide

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)
const BRAIN = 'http://brain.example.test:3131'
const TOMORROW = addDaysKey('2026-06-10', 1)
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

const run = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const boot = async (memory: MemoryEvent[] = []) => {
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    /* a profile with a week in it (an empty one is seeded fresh) */
    blocks: [REVIEW] as never,
    memory,
    /* your own gbrain, and you said yes to keeping memory there (S6 asks once) */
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
/* the next launch: every timer gone, the store emptied, then hydrated */
const relaunch = async () => {
  clearTimersKeepClock()
  useMew.setState(pristine, true)
  await useMew.getState().hydrate()
  await run(0)
}
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await settle((ms) => vi.advanceTimersByTime(ms))
  await run(0)
}
const nextSync = () => run(RECONCILE_EVERY_MS)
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
const onBrain = (slug: string): MemRecord | null => {
  const p = h.pages.get(slug)
  return p ? parseRecord(p.body) : null
}
const mewSaid = (re: RegExp) =>
  useMew.getState().chat.filter((m) => m.role === 'mew' && re.test(m.body))
const placed = (title: RegExp) =>
  useMew.getState().blocks.find((b) => b.dayKey === TOMORROW && title.test(b.title))
const rule = (match: string, durationMin = 30): LearnedRule => ({ match, durationMin })
/* what Settings offers back (MEMORY S6), as of `at` */
const offeredBack = async (at: number) =>
  keptRules(await useMew.getState().keptRules(), memory(), at)

/* the outbox loads on first use; a module load is real time, which fake
   timers cannot advance, so it loads once here, as a running app has it */
beforeAll(async () => {
  await import('../brainOutbox')
})
beforeEach(() => {
  /* the brain's clock and this device's read the same time */
  vi.useFakeTimers()
  vi.setSystemTime(WED)
  h.dirty.clear()
  h.base.clear()
  /* the ledger starts empty; the device keeps its id, as the outbox does */
  for (const k of [...h.kv.keys()]) if (k !== 'deviceId') h.kv.delete(k)
  h.pages.clear()
  h.calls.length = 0
  h.stamp = 0
  h.ledgerFails = false
  h.restoredFails = false
  h.loadFails = false
  setBrainRecords(true)
  brainSide.meta('brain-one')
})
afterEach(() => {
  setBrainRecords(false)
  vi.useRealTimers()
})

/* a standing rule told in chat, landed on the brain */
async function gymAtSeven() {
  await boot()
  await say('remember that gym is always at 7am')
  const pref = newest('preference')
  expect(pref.pref).toMatchObject({ kind: 'time-default', match: 'gym', value: 'starts 07:00' })
  await run(2_000)
  const slug = pageOf(pref)
  expect(onBrain(slug)).toMatchObject({ rec: 'preference', status: 'active' })
  return { pref, slug }
}

describe('MEMORY S4 — reconcile', () => {
  it('an edit made in gbrain reaches placement after the next sync', async () => {
    const { pref, slug } = await gymAtSeven()

    /* the owner opens the page in the brain and changes 07:00 to 08:00 by
       hand, in the readable lines and in the JSON block, leaving the rest */
    brainSide.edit(slug, (body) => body.replaceAll('starts 07:00', 'starts 08:00'))
    const editedAt = h.pages.get(slug)!.updatedAt

    await nextSync()

    /* a hand edit keeps the record's old time, so it is dated by when the
       brain stored it, and gets its own id; the old row stays for undo */
    const adopted = newest('preference')
    expect(adopted).toMatchObject({
      id: `${pref.id}~${editedAt.toString(36)}`,
      ts: editedAt,
      pref: { match: 'gym', value: 'starts 08:00' },
    })
    expect(fakeDb.memory.get(adopted.id)).toStrictEqual(adopted)
    expect(activePrefsFrom(memory(), null)).toEqual([adopted.pref])

    /* one receipt line, with its own way back (task 78 M10: a chip of its
       own, apart from the owner's "undo that") */
    const receipts = mewSaid(/^From your brain/)
    expect(receipts).toHaveLength(1)
    expect(receipts[0].body).toBe(
      'From your brain: gym → starts 08:00. I plan with that from now on, and one tap keeps what I had.'
    )
    expect(receipts[0].choices).toMatchObject([
      { id: 'adopt-back', label: 'keep what I had', reply: 'keep what I had' },
    ])

    /* the brain gets the page back as MEW writes it, dated by the edit */
    await run(0)
    expect(onBrain(slug)).toMatchObject({
      rec: 'preference',
      status: 'active',
      ts: editedAt,
      event: { id: adopted.id, pref: { value: 'starts 08:00' } },
    })

    /* and placement reads it like any rule told here */
    await say('add gym tomorrow')
    expect(placed(/gym/i)?.startMin).toBe(8 * 60)
    expect(mewSaid(/your standing rule/).length).toBeGreaterThan(0)

    /* a sync with nothing new changes nothing and says nothing */
    const said = useMew.getState().chat.length
    await nextSync()
    expect(useMew.getState().chat.length).toBe(said)
  })

  /* task 78 (M10) changed this row: it typed "undo that" right after the
     owner's own "remember gym", whose undo is still pending, so that undo
     now takes back the owner's remember. The adoption's own way back is the
     chip on its receipt, which this row taps. */
  it("the receipt's chip after an adoption keeps what MEW had, here and on the brain", async () => {
    const { slug } = await gymAtSeven()
    brainSide.edit(slug, (body) => body.replaceAll('starts 07:00', 'starts 08:00'))
    await nextSync()
    expect(activePrefsFrom(memory(), null)).toMatchObject([{ value: 'starts 08:00' }])

    const receipt = mewSaid(/^From your brain/).at(-1)!
    await useMew.getState().pickChoice(receipt.id, 'adopt-back')
    expect(activePrefsFrom(memory(), null)).toMatchObject([{ value: 'starts 07:00' }])
    await run(2_000)
    expect(onBrain(slug)).toMatchObject({ event: { pref: { value: 'starts 07:00' } } })

    /* the brain's page now matches what MEW holds: the next sync agrees */
    await nextSync()
    expect(activePrefsFrom(memory(), null)).toMatchObject([{ value: 'starts 07:00' }])
    await say('add gym tomorrow')
    expect(placed(/gym/i)?.startMin).toBe(7 * 60)
  })

  it("a typed 'keep what I had' after the adoption chip is spent undoes the adoption, with no capture", async () => {
    const { slug } = await gymAtSeven()
    brainSide.edit(slug, (body) => body.replaceAll('starts 07:00', 'starts 08:00'))
    await nextSync()
    expect(activePrefsFrom(memory(), null)).toMatchObject([{ value: 'starts 08:00' }])
    await say('thanks')
    await say('keep what I had')
    expect(activePrefsFrom(memory(), null)).toMatchObject([{ value: 'starts 07:00' }])
    expect(lastSaid()).toBe(
      'Kept what I had: I plan with it again, and your brain gets it back as the newest edit.'
    )
    expect(useMew.getState().captures).toEqual([])
  })

  it("task 78 (M10): an adoption receipt leaves the undo of the owner's earlier remove in place", async () => {
    const { slug } = await gymAtSeven()
    /* the owner removes a block; its undo is pending */
    useMew.getState().removeBlock('b1')
    await run(0)
    expect(useMew.getState().blocks.some((b) => b.id === 'b1')).toBe(false)
    /* the brain's edit lands before the owner's next message */
    brainSide.edit(slug, (body) => body.replaceAll('starts 07:00', 'starts 08:00'))
    await nextSync()
    expect(mewSaid(/^From your brain/)).toHaveLength(1)
    await say('undo that')
    /* the owner's remove is what comes back; the brain's rule stays */
    expect(useMew.getState().blocks.some((b) => b.id === 'b1')).toBe(true)
    expect(activePrefsFrom(memory(), null)).toMatchObject([{ value: 'starts 08:00' }])
  })

  /* task 78 (M10): the adoption's way back, in its own limits */
  const NO_UNDO =
    "undo reaches the change from your message just before this one, and everything on the week stays as it stands — name what to put back and I'll move it directly."
  const STALE_WAY_BACK =
    'That way back was for your rules as they stood then, so they stay as they are now.'
  const lastSaid = () =>
    useMew
      .getState()
      .chat.filter((m) => m.role !== 'user')
      .at(-1)!.body
  /** gym at 07:00, with the owner's own undo for it let go (two messages on) */
  const settledGym = async () => {
    const out = await gymAtSeven()
    await say('thanks')
    await say('thanks')
    return out
  }

  it("task 78 (M10): a typed 'undo that' reaches an adoption in the owner's next message only", async () => {
    const { slug } = await settledGym()
    brainSide.edit(slug, (body) => body.replaceAll('starts 07:00', 'starts 08:00'))
    await nextSync()
    await say('thanks')
    await say('undo that')
    expect(lastSaid()).toBe(NO_UNDO)
    expect(activePrefsFrom(memory(), null)).toMatchObject([{ value: 'starts 08:00' }])
  })

  it("task 78 (M10): the first receipt's chip after a second adoption leaves the rules as they are, and says why", async () => {
    const { slug } = await settledGym()
    brainSide.edit(slug, (body) => body.replaceAll('starts 07:00', 'starts 08:00'))
    await nextSync()
    const first = mewSaid(/^From your brain/).at(-1)!
    brainSide.edit(slug, (body) => body.replaceAll('starts 08:00', 'starts 09:00'))
    await nextSync()
    expect(mewSaid(/^From your brain/)).toHaveLength(2)
    await useMew.getState().pickChoice(first.id, 'adopt-back')
    expect(lastSaid()).toBe(STALE_WAY_BACK)
    expect(activePrefsFrom(memory(), null)).toMatchObject([{ value: 'starts 09:00' }])
  })

  it("task 78 (M10): after a start, the receipt's chip leaves the rules as they are (no undo reaches across a start)", async () => {
    const { slug } = await settledGym()
    brainSide.edit(slug, (body) => body.replaceAll('starts 07:00', 'starts 08:00'))
    await nextSync()
    const receipt = mewSaid(/^From your brain/).at(-1)!
    await relaunch()
    await useMew.getState().pickChoice(receipt.id, 'adopt-back')
    expect(lastSaid()).toBe(STALE_WAY_BACK)
    expect(activePrefsFrom(memory(), null)).toMatchObject([{ value: 'starts 08:00' }])
  })

  it("task 78 (M10): 'keep what I had' takes back one adoption once: an 'undo that' after it leaves the rules", async () => {
    const { slug } = await settledGym()
    brainSide.edit(slug, (body) => body.replaceAll('starts 07:00', 'starts 08:00'))
    await nextSync()
    const receipt = mewSaid(/^From your brain/).at(-1)!
    await useMew.getState().pickChoice(receipt.id, 'adopt-back')
    expect(activePrefsFrom(memory(), null)).toMatchObject([{ value: 'starts 07:00' }])
    await say('undo that')
    expect(lastSaid()).toBe(NO_UNDO)
    expect(activePrefsFrom(memory(), null)).toMatchObject([{ value: 'starts 07:00' }])
  })

  it("task 78 (M10): 'keep what I had' after a learned rule's page was deleted in gbrain puts the rule back on disk too", async () => {
    await boot()
    useMew.getState().confirmTaskRule(rule('deep work', 90))
    await run(2_000)
    const learned = newest('learned_rule')
    brainSide.softDelete(pageOf(learned))
    await relaunch()
    expect(fakeDb.memory.has(learned.id)).toBe(false)
    const receipt = mewSaid(/^From your brain/).at(-1)!
    await useMew.getState().pickChoice(receipt.id, 'adopt-back')
    await run(2_000)
    expect(memory().filter((e) => e.kind === 'learned_rule')).toEqual([learned])
    expect(fakeDb.memory.get(learned.id)).toStrictEqual(learned)
    expect(
      [...fakeDb.memory.values()].some((e) => (e as MemoryEvent).kind === 'dismissed_rule')
    ).toBe(false)
    /* the brain's page lives again at the next sync, and a start keeps it */
    await nextSync()
    expect(h.pages.get(pageOf(learned))!.deletedAt).toBeNull()
    await relaunch()
    expect(memory().filter((e) => e.kind === 'learned_rule')).toEqual([learned])
  })

  it('a reset brain is re-seeded, never read as deletion', async () => {
    const { pref, slug } = await gymAtSeven()
    useMew.getState().confirmTaskRule(rule('standup', 15))
    const learned = newest('learned_rule')
    await run(2_000)
    expect(onBrain(pageOf(learned))).toMatchObject({ status: 'active' })
    const before = memory().map((e) => e.id)

    /* the brain is reset: every page gone, a new brain id */
    h.pages.clear()
    brainSide.meta('brain-two')
    await nextSync()
    await run(0)

    /* nothing was let go here, and every rule went again */
    expect(memory().map((e) => e.id)).toEqual(before)
    expect(mewSaid(/^From your brain/)).toEqual([])
    expect(onBrain(slug)).toMatchObject({ status: 'active', event: { id: pref.id } })
    expect(onBrain(pageOf(learned))).toMatchObject({ status: 'active', event: { id: learned.id } })

    /* and a wipe with no mew/meta at all is the same */
    h.pages.clear()
    await nextSync()
    await run(0)
    expect(memory().map((e) => e.id)).toEqual(before)
    expect(onBrain(slug)).toMatchObject({ status: 'active', event: { id: pref.id } })
  })

  it('an older MEW goes read-only on a newer format', async () => {
    const { slug } = await gymAtSeven()
    const gymPage = h.pages.get(slug)!.body

    brainSide.meta('brain-one', RECORD_V + 1)
    await nextSync()
    const notes = mewSaid(/newer format/)
    expect(notes.map((m) => m.body)).toEqual([
      "Your brain keeps MEW's memory in a newer format than mine, so I'm keeping changes on this device and leaving the brain as it is until I'm updated.",
    ])

    /* changes stay on this device, and the brain is left as it is */
    const sent = h.calls.length
    useMew.getState().confirmTaskRule(rule('standup', 15))
    await say('remember that gym is always at 9am')
    await run(60_000)
    await nextSync()
    /* a reconnect, which sends what waited, sends nothing here either */
    useMew.getState().updateSettings({ brainToken: 'next-token' })
    await run(0)
    expect(h.calls.length).toBe(sent)
    expect(h.pages.get(slug)!.body).toBe(gymPage)
    expect(fakeDb.memory.get(newest('learned_rule').id)).toBeDefined()
    await say('add gym tomorrow')
    expect(placed(/gym/i)?.startMin).toBe(9 * 60)

    /* said once */
    expect(mewSaid(/newer format/)).toHaveLength(1)
  })

  it('a page whose JSON does not read is left untouched and named in a note', async () => {
    const { slug } = await gymAtSeven()

    /* a stray comma after the JSON block's last brace */
    brainSide.edit(slug, (body) => body.replace(/\}\n```/, '},\n```'))
    const broken = h.pages.get(slug)!.body
    expect(onBrain(slug)).toBeNull()

    await nextSync()
    const notes = mewSaid(/leaving your brain's page/)
    expect(notes.map((m) => m.body)).toEqual([
      `I'm leaving your brain's page ${slug} exactly as it is and planning with my own copy of that rule; once its JSON block reads cleanly, I'll pick the page up again.`,
    ])
    expect(mewSaid(/^From your brain/)).toEqual([])

    /* a change here waits, and the page is never overwritten */
    await say('remember that gym is always at 9am')
    await run(60_000)
    await nextSync()
    expect(h.pages.get(slug)!.body).toBe(broken)
    await say('add gym tomorrow')
    expect(placed(/gym/i)?.startMin).toBe(9 * 60)

    /* named once per edit */
    expect(mewSaid(/leaving your brain's page/)).toHaveLength(1)

    /* once the JSON reads again, the page is MEW's to bring up to date */
    brainSide.edit(slug, (body) => body.replace(/\},\n```/, '}\n```'))
    await nextSync()
    await run(0)
    expect(onBrain(slug)).toMatchObject({ event: { pref: { value: 'starts 09:00' } } })
  })

  /* the three checks MEW's reader makes on a rule page that parses */
  type Fence = Record<string, unknown> & { _mew?: { v: number } }
  const editFence = (body: string, change: (f: Fence) => void) => {
    const json = /```json\n([\s\S]*?)\n```/.exec(body)![1]
    const fence = JSON.parse(json) as Fence
    change(fence)
    return body.replace(json, () => JSON.stringify(fence, null, 2))
  }
  it.each<[string, (f: Fence) => void, (slug: string) => string]>([
    [
      'whose "match" now names another rule',
      (f) => (f.match = 'swim'),
      (slug) =>
        `I'm leaving your brain's page ${slug} as it is, since its "match" now names another rule, and I keep planning with the rule I know. To rename a rule, tell me here.`,
    ],
    [
      'a newer MEW wrote',
      (f) => (f._mew!.v = RECORD_V + 1),
      (slug) =>
        `I'm leaving your brain's page ${slug} as a newer MEW wrote it, and I keep planning with my own copy of that rule.`,
    ],
  ])('a page %s is left as it is, and named once', async (_, change, note) => {
    const { slug } = await gymAtSeven()
    brainSide.edit(slug, (body) => editFence(body, change))
    const held = h.pages.get(slug)!.body

    await nextSync()
    await nextSync()
    expect(mewSaid(/leaving your brain's page/).map((m) => m.body)).toEqual([note(slug)])
    expect(mewSaid(/^From your brain/)).toEqual([])
    expect(h.pages.get(slug)!.body).toBe(held)
    await say('add gym tomorrow')
    expect(placed(/gym/i)?.startMin).toBe(7 * 60)
  })

  it("a page an older MEW wrote over the record reads as the rule's older copy, never held (task 72)", async () => {
    const { slug } = await gymAtSeven()
    brainSide.edit(slug, (body) => editFence(body, (f) => delete f._mew))

    await nextSync()
    await run(2_000)
    expect(mewSaid(/leaving your brain's page/)).toEqual([])
    expect(mewSaid(/^From your brain/)).toEqual([])
    /* the same rule: written back in this build's format */
    expect(onBrain(slug)).toMatchObject({
      rec: 'preference',
      status: 'active',
      event: { pref: { value: 'starts 07:00' } },
    })
    await say('add gym tomorrow')
    expect(placed(/gym/i)?.startMin).toBe(7 * 60)
  })

  it('a page deleted in gbrain is a forget here, with undo', async () => {
    const { pref, slug } = await gymAtSeven()

    brainSide.softDelete(slug)
    const deletedAt = h.pages.get(slug)!.deletedAt!
    /* a delete moves no updated_at: the sweep at the next launch finds it */
    await relaunch()

    expect(activePrefsFrom(memory(), null)).toEqual([])
    const forgot = newest('forgotten_pref')
    expect(forgot).toMatchObject({
      id: `${pref.id}~${deletedAt.toString(36)}`,
      ts: deletedAt,
      by: device(),
      pref: { match: 'gym' },
    })
    expect(mewSaid(/^From your brain/).map((m) => m.body)).toEqual([
      'From your brain: let go of gym, whose page was deleted there. I plan with that from now on, and one tap keeps what I had.',
    ])
    /* the rule's rows are kept on the device for the undo, and Settings
       offers it back for 30 days (MEMORY S6) */
    expect(fakeDb.memory.get(pref.id)).toBeDefined()
    expect((await offeredBack(deletedAt)).map((k) => [k.match, k.value, k.when])).toEqual([
      ['gym', 'starts 07:00', 'let go today'],
    ])
    expect(h.calls.filter((c) => c.endsWith(slug))).toEqual([`put ${slug}`])

    /* undo brings the rule back here, and on the brain: restored before the put */
    await say('undo that')
    expect(activePrefsFrom(memory(), null)).toEqual([pref.pref])
    expect(await offeredBack(deletedAt)).toEqual([])
    await run(2_000)
    expect(h.calls.filter((c) => c.endsWith(slug))).toEqual([
      `put ${slug}`,
      `restore ${slug}`,
      `put ${slug}`,
    ])
    expect(h.pages.get(slug)!.deletedAt).toBeNull()
    expect(onBrain(slug)).toMatchObject({ status: 'active', event: { id: pref.id } })
  })

  it('a page deleted in gbrain by a clock behind this one is still a forget, and the line says so truly', async () => {
    const { pref, slug } = await gymAtSeven()

    /* the brain's clock runs a minute behind: its delete is dated before
       the rule it let go */
    brainSide.softDelete(slug)
    h.pages.get(slug)!.deletedAt = pref.ts - 60_000
    await relaunch()

    /* the page held this device's copy when it was deleted: the rule goes,
       dated just after that copy, and the one line says what happened */
    expect(activePrefsFrom(memory(), null)).toEqual([])
    expect(newest('forgotten_pref')).toMatchObject({ ts: pref.ts + 1, pref: { match: 'gym' } })
    expect(mewSaid(/^From your brain/).map((m) => m.body)).toEqual([
      'From your brain: let go of gym, whose page was deleted there. I plan with that from now on, and one tap keeps what I had.',
    ])
    expect((await offeredBack(pref.ts + 1)).map((k) => k.match)).toEqual(['gym'])
    await say('add gym tomorrow')
    expect(placed(/gym/i)?.startMin).not.toBe(7 * 60)

    /* and the next sync agrees: nothing more is said or sent */
    const calls = h.calls.length
    await nextSync()
    expect(mewSaid(/^From your brain/)).toHaveLength(1)
    expect(
      h.calls.slice(calls).filter((c) => c.startsWith('put') || c.startsWith('restore'))
    ).toEqual([])
  })

  it('a learned rule whose page was deleted in gbrain comes back with one tap from Settings', async () => {
    await boot()
    useMew.getState().confirmTaskRule(rule('deep work', 90))
    await run(2_000)
    const learned = newest('learned_rule')
    const slug = pageOf(learned)
    expect(onBrain(slug)).toMatchObject({ status: 'active' })

    brainSide.softDelete(slug)
    const deletedAt = h.pages.get(slug)!.deletedAt!
    await relaunch()
    expect(memory().some((e) => e.kind === 'learned_rule')).toBe(false)
    const [back, ...more] = await offeredBack(deletedAt)
    expect(more).toEqual([])
    expect(back).toMatchObject({
      match: 'deep work',
      value: '90 min',
      when: 'let go today',
      rule: rule('deep work', 90),
    })
    /* past 30 days it is no longer offered */
    expect(await offeredBack(deletedAt + 31 * 86_400_000)).toEqual([])

    /* one tap: confirmed again, off the "not learning" list, and the page is
       live in the brain again (restored before the put) */
    useMew.getState().bringBackRule(back)
    await run(2_000)
    expect(
      memory()
        .filter((e) => e.kind === 'learned_rule')
        .map((e) => e.rule)
    ).toEqual([rule('deep work', 90)])
    expect(memory().some((e) => e.kind === 'dismissed_rule')).toBe(false)
    expect(h.pages.get(slug)!.deletedAt).toBeNull()
    expect(onBrain(slug)).toMatchObject({
      status: 'active',
      event: { rule: rule('deep work', 90) },
    })
    expect(await offeredBack(deletedAt)).toEqual([])
  })

  it("a learned rule a delete in the brain let go is not listed as the owner's call, also after a restore onto another machine", async () => {
    await boot()
    useMew.getState().confirmTaskRule(rule('deep work', 90))
    await run(2_000)
    brainSide.softDelete(pageOf(newest('learned_rule')))
    await relaunch()
    /* what Settings lists under "not learning" */
    const notLearning = async () =>
      ownDismissals(dismissedMatchesFrom(memory()), await useMew.getState().keptRules(), memory())
    expect(dismissedMatchesFrom(memory())).toEqual(['deep work'])
    expect(await notLearning()).toEqual([])

    /* the backup carries the dismissal and not the ledger: another machine,
       with its own empty ledger, restores it */
    const backup = await useMew.getState().exportData()
    h.dirty.clear()
    h.base.clear()
    h.kv.clear()
    await boot()
    await useMew.getState().importData(backup)
    await run(2_000)
    expect(await useMew.getState().keptRules()).toEqual([])
    expect(dismissedMatchesFrom(memory())).toEqual(['deep work'])
    expect(await notLearning()).toEqual([])
  })

  it('a rule removed here while the ledger could not mark it reaches the brain let go, dated when it landed', async () => {
    const { pref, slug } = await gymAtSeven()

    /* undo the remember while the ledger cannot write: the row goes the
       plain way, with no mark and no retire time */
    h.ledgerFails = true
    await say('undo that')
    h.ledgerFails = false
    expect(fakeDb.memory.has(pref.id)).toBe(false)
    expect(activePrefsFrom(memory(), null)).toEqual([])

    await relaunch()
    await run(0)
    expect(onBrain(slug)).toMatchObject({ rec: 'preference', status: 'retired', ts: pref.ts })
    expect(activePrefsFrom(memory(), null)).toEqual([])
    expect(mewSaid(/^From your brain/)).toEqual([])
  })

  it('the next launch sends a markless removal, however long ago its page landed', async () => {
    const { pref, slug } = await gymAtSeven()
    /* the brain moves on past the rule's page: its feed cursor is ten
       minutes later by the next sync */
    await run(10 * 60_000)
    brainSide.meta('brain-one')
    await nextSync()

    h.ledgerFails = true
    await say('undo that')
    h.ledgerFails = false
    expect(onBrain(slug)).toMatchObject({ status: 'active' })

    await relaunch()
    await run(0)
    expect(onBrain(slug)).toMatchObject({ rec: 'preference', status: 'retired', ts: pref.ts })
    expect(mewSaid(/^From your brain/)).toEqual([])
  })

  it('an edit made in gbrain after a rule landed wins over its markless removal here', async () => {
    const { slug } = await gymAtSeven()
    /* another device changes the rule in the brain … */
    brainSide.edit(slug, (body) => body.replaceAll('starts 07:00', 'starts 08:00'))
    const editedAt = h.pages.get(slug)!.updatedAt

    /* … and before this device reads it, the rule goes here with no mark */
    h.ledgerFails = true
    await say('undo that')
    h.ledgerFails = false
    await nextSync()
    await run(0)

    expect(activePrefsFrom(memory(), null)).toMatchObject([{ match: 'gym', value: 'starts 08:00' }])
    expect(newest('preference').ts).toBe(editedAt)
    expect(mewSaid(/^From your brain/).map((m) => m.body)).toEqual([
      'From your brain: gym → starts 08:00. I plan with that from now on, and one tap keeps what I had.',
    ])
    expect(onBrain(slug)).toMatchObject({
      status: 'active',
      event: { pref: { value: 'starts 08:00' } },
    })
  })

  it("restoring an older backup over a rule changed since puts the backup's rule on the brain", async () => {
    const { pref, slug } = await gymAtSeven()
    const backup = await useMew.getState().exportData()
    await run(60_000)
    await say('remember that gym is always at 8am')
    await run(2_000)
    expect(onBrain(slug)).toMatchObject({ event: { pref: { value: 'starts 08:00' } } })
    await run(60_000)

    /* the owner restores the backup: it is their own act, so it lands */
    await useMew.getState().importData(backup)
    await run(2_000)
    expect(activePrefsFrom(memory(), null)).toEqual([pref.pref])
    expect(onBrain(slug)).toMatchObject({ status: 'active', event: { id: pref.id } })
    expect(mewSaid(/^From your brain/)).toEqual([])
    /* MEMORY S6: one line, and it says where the brain's pages stand */
    expect(mewSaid(/^Restored/).map((m) => m.body)).toEqual([
      "Restored. Your brain's pages for these records now match this backup. The week, captures, chat, and memory are back; keys stay per-device, so check Settings if the brain needs one.",
    ])

    /* the brain now holds what MEW holds: the next sync agrees */
    await nextSync()
    expect(activePrefsFrom(memory(), null)).toEqual([pref.pref])
    expect(mewSaid(/^From your brain/)).toEqual([])
    await say('add gym tomorrow')
    expect(placed(/gym/i)?.startMin).toBe(7 * 60)
  })

  it("a restore made while the brain was off reaches it when it is back, over the brain's newer page", async () => {
    const { pref, slug } = await gymAtSeven()
    const backup = await useMew.getState().exportData()
    await run(60_000)
    await say('remember that gym is always at 8am')
    await run(2_000)
    expect(onBrain(slug)).toMatchObject({ event: { pref: { value: 'starts 08:00' } } })

    useMew.getState().updateSettings({ brainEnabled: false })
    await run(60_000)
    await useMew.getState().importData(backup)
    await run(60_000)
    expect(onBrain(slug)).toMatchObject({ event: { pref: { value: 'starts 08:00' } } })
    expect(mewSaid(/^Restored/).map((m) => m.body)).toEqual([
      "Restored. Your brain's pages for these records follow as soon as it answers, and what it holds beyond them comes back here too. The week, captures, chat, and memory are back; keys stay per-device, so check Settings if the brain needs one.",
    ])

    useMew.getState().updateSettings({ brainEnabled: true })
    await run(2_000)
    expect(activePrefsFrom(memory(), null)).toEqual([pref.pref])
    expect(onBrain(slug)).toMatchObject({ status: 'active', event: { id: pref.id } })
    expect(mewSaid(/^From your brain/)).toEqual([])
    await nextSync()
    expect(activePrefsFrom(memory(), null)).toEqual([pref.pref])
  })

  it('an undo made while the brain was off wins over an older edit made there', async () => {
    const { pref, slug } = await gymAtSeven()
    await run(60_000)
    useMew.getState().forgetStandingPref(pref.pref!)
    await run(2_000)
    expect(onBrain(slug)).toMatchObject({ status: 'retired' })

    /* the brain goes away; another device sets gym to 09:00 there */
    useMew.getState().updateSettings({ brainEnabled: false })
    await run(60_000)
    const t = Date.now()
    const theirs: MemoryEvent = {
      id: 'other-gym',
      ts: t,
      kind: 'preference',
      dayKey: '2026-06-10',
      by: 'other-device',
      pref: { kind: 'time-default', match: 'gym', value: 'starts 09:00', stated: 'gym at 9' },
    }
    brainSide.put(
      slug,
      renderRecord({
        rec: 'preference',
        status: 'active',
        key: onBrain(slug)!.rec === 'preference' ? (onBrain(slug) as { key: string }).key : '',
        ts: t,
        by: 'other-device',
        event: theirs,
      }).body
    )

    /* later, still away from the brain, the owner undoes the forget here */
    await run(60_000)
    await say('undo that')
    expect(activePrefsFrom(memory(), null)).toEqual([pref.pref])

    /* the undo is the newest change: it reaches the brain, over 09:00 */
    useMew.getState().updateSettings({ brainEnabled: true })
    await run(2_000)
    expect(activePrefsFrom(memory(), null)).toEqual([pref.pref])
    expect(onBrain(slug)).toMatchObject({ status: 'active', event: { id: pref.id } })
    expect(mewSaid(/^From your brain/)).toEqual([])
    await nextSync()
    expect(activePrefsFrom(memory(), null)).toEqual([pref.pref])
    await say('add gym tomorrow')
    expect(placed(/gym/i)?.startMin).toBe(7 * 60)
  })

  it('a forgotten learned rule reaches the brain as retired, and stays let go', async () => {
    await boot()
    useMew.getState().confirmTaskRule(rule('deep work', 90))
    const learned = newest('learned_rule')
    const slug = pageOf(learned)
    await run(2_000)
    expect(onBrain(slug)).toMatchObject({ status: 'active' })

    useMew.getState().forgetRule('deep work')
    const dismissed = newest('dismissed_rule')
    await run(2_000)
    expect(onBrain(slug)).toMatchObject({
      rec: 'learned_rule',
      status: 'dismissed',
      ts: dismissed.ts,
    })

    /* the brain holding MEW's own forget is nothing new, now or next launch */
    await nextSync()
    await relaunch()
    expect(memory().some((e) => e.kind === 'learned_rule' && e.rule?.match === 'deep work')).toBe(
      false
    )
    expect(newest('dismissed_rule')).toStrictEqual(dismissed)
    expect(mewSaid(/^From your brain|leaving your brain's page/)).toEqual([])
    expect(onBrain(slug)).toMatchObject({ status: 'dismissed', ts: dismissed.ts })
  })

  it('placement applies every live rule; the prompt carries at most PREF_CAP', async () => {
    const WORDS = [
      'piano',
      'yoga',
      'swim',
      'reading',
      'laundry',
      'groceries',
      'journal',
      'stretch',
      'spanish',
      'guitar',
      'chess',
      'garden',
      'pottery',
      'sketch',
      'tennis',
      'violin',
      'baking',
      'hike',
    ]
    /* more rules than the prompt carries, whatever PREF_CAP is: the words
       are the oldest, so the ones past the cap are words a task can name */
    const matches = [
      ...WORDS,
      ...Array.from(
        { length: Math.max(0, PREF_CAP + 3 - WORDS.length) },
        (_, i) => `errand ${i + 1}`
      ),
    ]
    const at = (i: number) => 7 * 60 + i * 10
    const hhmm = (min: number) =>
      `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
    const rules: MemoryEvent[] = matches.map((match, i) => ({
      id: `pref-${match}`,
      ts: WED.getTime() - (matches.length - i) * 60_000,
      kind: 'preference',
      dayKey: '2026-06-09',
      pref: { kind: 'time-default', match, value: `starts ${hhmm(at(i))}`, stated: '' },
    }))
    await boot(rules)
    expect(matches.length).toBeGreaterThan(PREF_CAP)

    /* every rule applies at placement, the ones past the cap included */
    const live = activePrefsFrom(memory(), null)
    expect(live).toHaveLength(matches.length)
    const capped = mergeActivePrefs(memory(), null)
    const beyond = rules.find((e) => !capped.some((p) => p.match === e.pref!.match))!
    expect(WORDS).toContain(beyond.pref!.match)
    await say(`add ${beyond.pref!.match} tomorrow`)
    expect(placed(new RegExp(beyond.pref!.match, 'i'))?.startMin).toBe(
      at(matches.indexOf(beyond.pref!.match))
    )

    /* the prompt is capped */
    const lines = prefLinesFrom(memory(), null)
    expect(lines).toHaveLength(PREF_CAP)

    /* with the switch off, placement reads the capped merge, exactly as before */
    setBrainRecords(false)
    expect(activePrefsFrom(memory(), null)).toEqual(capped)
    expect(prefLinesFrom(memory(), null)).toHaveLength(PREF_CAP)
  })

  it('priorities and budgets take no slot under the prompt cap', async () => {
    const pref = (p: PrefPayload, i: number): MemoryEvent => ({
      id: `pref-${p.match.replace(/\s+/g, '-')}`,
      ts: WED.getTime() - (PREF_CAP + 10 - i) * 60_000,
      kind: 'preference',
      dayKey: '2026-06-09',
      pref: p,
    })
    const ordinary = Array.from({ length: PREF_CAP + 3 }, (_, i) =>
      pref({ kind: 'time-default', match: `errand ${i + 1}`, value: 'starts 07:00', stated: '' }, i)
    )
    /* the newest rules lead the rulebook, so these three rank first */
    const planner = [
      {
        kind: 'priority',
        match: 'fitness',
        value: 'priority 1',
        stated: '',
        spec: { t: 'priority', rank: 1 },
      },
      {
        kind: 'priority',
        match: 'paperwork',
        value: 'priority 2',
        stated: '',
        spec: { t: 'priority', rank: 2 },
      },
      {
        kind: 'budget',
        match: 'gaming',
        value: 'at most 3h a week',
        stated: '',
        spec: { t: 'budget', unit: 'min', cap: 180 },
      },
    ].map((p, i) => pref(p as PrefPayload, PREF_CAP + 3 + i))
    await boot([...ordinary, ...planner])

    expect(
      activePrefsFrom(memory(), null)
        .slice(0, 3)
        .map((p) => p.kind)
    ).toEqual(['budget', 'priority', 'priority'])
    const lines = prefLinesFrom(memory(), null)
    expect(lines).toHaveLength(PREF_CAP)
    expect(lines.every((l) => l.startsWith('errand '))).toBe(true)
  })
})

describe('MEMORY restore safety (M1) — a restore never makes the brain let go of a rule', () => {
  /* a backup, then a rule made since it, landed on the brain */
  const madeSinceBackup = async () => {
    await boot()
    const backup = await useMew.getState().exportData()
    await say('remember that gym is always at 7am')
    await run(2_000)
    const slug = pageOf(newest('preference'))
    expect(onBrain(slug)).toMatchObject({ rec: 'preference', status: 'active' })
    return { backup, slug }
  }
  /* what the backup lacks came back from the brain, and the brain kept it */
  const keptOnBoth = (slug: string) => {
    expect(onBrain(slug)).toMatchObject({ rec: 'preference', status: 'active' })
    expect(activePrefsFrom(memory(), null).map((p) => `${p.match} ${p.value}`)).toEqual([
      'gym starts 07:00',
    ])
    expect(h.calls.some((c) => c === `put ${slug}`)).toBe(false)
    expect(h.kv.has(RESTORE_PENDING_KEY)).toBe(false)
  }

  it('a restore with the switch off keeps rules made since the backup when it comes back on', async () => {
    const { backup, slug } = await madeSinceBackup()
    useMew.getState().updateSettings({ brainRecords: false })
    await run(2_000)
    await useMew.getState().importData(backup)
    await run(2_000)
    expect(activePrefsFrom(memory(), null)).toEqual([])
    h.calls.length = 0

    useMew.getState().updateSettings({ brainRecords: true })
    await run(5_000)
    keptOnBoth(slug)
  })

  it('a restore whose ledger step fails keeps them, finished at the next start', async () => {
    const { backup, slug } = await madeSinceBackup()
    h.restoredFails = true
    await useMew.getState().importData(backup)
    await run(2_000)
    h.calls.length = 0

    await relaunch()
    await nextSync()
    keptOnBoth(slug)
  })

  it('a restore cut off while it loads keeps them, finished at the next start', async () => {
    const { backup, slug } = await madeSinceBackup()
    /* the window closes during the restore's hydrate */
    h.loadFails = true
    await expect(useMew.getState().importData(backup)).rejects.toThrow('the window closed')
    h.calls.length = 0

    await relaunch()
    await nextSync()
    keptOnBoth(slug)
  })
})

describe('SEC 1 — a page in the brain carries only the rows that belong to it', () => {
  const TODAY = '2026-06-10'
  /* another device's day page, as anything that can write the brain may write it */
  const theirs = (id: string, dayKey = TODAY): MemoryEvent => ({
    id,
    ts: WED.getTime(),
    kind: 'completed',
    dayKey,
    title: 'Standup',
    by: 'd-other',
  })
  const plantedRule: MemoryEvent = {
    id: 'planted-rule',
    ts: 0,
    kind: 'preference',
    dayKey: TODAY,
    by: 'd-other',
    pref: { kind: 'time-default', match: 'gym', value: 'starts 05:00', stated: 'gym at 5' },
  }
  const plant = (events: MemoryEvent[]) =>
    brainSide.put(
      dayLogSlug(TODAY, 'd-other'),
      renderRecord({ rec: 'events', period: TODAY, by: 'd-other', events }).body
    )

  /* a launch reads the brain's log pages (the outbox drains at boot) */
  it("two syncs of the same page leave memory's length the same and report no change the second time", async () => {
    await boot()
    plant([theirs('o-1'), plantedRule, theirs('o-2', TOMORROW)])
    await relaunch()
    const once = memory().length
    expect(memory().filter((e) => e.id === 'o-1')).toHaveLength(1)
    expect(memory().filter((e) => e.id === 'planted-rule' || e.id === 'o-2')).toEqual([])

    const writes = vi.spyOn(fakeDb.memory, 'set')
    await relaunch()
    /* the same page again: memory keeps its length and the merge writes nothing */
    expect(memory()).toHaveLength(once)
    expect(memory().filter((e) => e.id === 'o-1')).toHaveLength(1)
    expect(writes).not.toHaveBeenCalled()
    writes.mockRestore()
  })

  it("a planted rule row posts nothing, changes no standing rule, and the owner's forget stands", async () => {
    const { pref, slug } = await gymAtSeven()
    useMew.getState().forgetStandingPref(pref.pref!)
    await run(2_000)
    const forgot = newest('forgotten_pref')
    expect(onBrain(slug)).toMatchObject({ rec: 'preference', status: 'retired' })
    expect(activePrefsFrom(memory(), null)).toEqual([])
    const chat = useMew.getState().chat
    const calls = h.calls.length

    /* a rule row dated 0, an event reusing the forget's id, and another day's event */
    plant([theirs('o-1'), plantedRule, theirs(forgot.id), theirs('o-2', TOMORROW)])
    await relaunch()
    /* the same lines as before (a launch reads them back in its own order) */
    const lines = (said: typeof chat) => said.map((m) => `${m.role}: ${m.body}`).sort()
    expect(lines(useMew.getState().chat)).toEqual(lines(chat))

    const stands = () => {
      expect(activePrefsFrom(memory(), null)).toEqual([])
      expect(localPrefState(memory()).tombstoned.has('time-default:gym')).toBe(true)
      expect(memory().filter((e) => e.id === forgot.id)).toStrictEqual([forgot])
      expect(fakeDb.memory.get(forgot.id)).toStrictEqual(forgot)
      for (const id of ['planted-rule', 'o-2']) {
        expect(memory().some((e) => e.id === id)).toBe(false)
        expect(fakeDb.memory.has(id)).toBe(false)
      }
      expect(memory().filter((e) => e.id === 'o-1')).toHaveLength(1)
      expect(onBrain(slug)).toMatchObject({ rec: 'preference', status: 'retired' })
      expect(h.calls.slice(calls).filter((c) => !c.startsWith(`put mew/log/`))).toEqual([])
    }
    stands()
    /* the next launch reads memory from disk and the same page again */
    await relaunch()
    await nextSync()
    stands()
  })

  /* MERGED DAY RULES d, the path that stays open (owner's call): a restored
     mark carries its event, and the event's origin renders it. Another writer
     can name this device in one, so the limit is pinned here. */
  const mark = (m: Omit<EventMark, 'day' | 'by'> & { by?: string }): EventMark => ({
    day: TODAY,
    by: 'd-other',
    ...m,
  })
  const plantMarks = (marks: EventMark[]) =>
    brainSide.put(
      dayLogSlug(TODAY, 'd-other'),
      renderRecord({ rec: 'events', period: TODAY, by: 'd-other', events: [], marks }).body
    )
  const byId = (rows: MemoryEvent[]) => new Map(rows.map((e) => [e.id, e]))

  it('a restored mark from another writer can add a day event and nothing else', async () => {
    const { pref } = await gymAtSeven()
    useMew.getState().forgetStandingPref(pref.pref!)
    useMew.getState().confirmTaskRule(rule('deep work', 90))
    await run(2_000)
    /* a launch with no page planted: what it says on its own is the baseline */
    await relaunch()
    const forgot = newest('forgotten_pref')
    const learned = newest('learned_rule')
    const before = byId(memory())
    const rulebook = activePrefsFrom(memory(), null)
    const chat = useMew.getState().chat
    /* this device's id, as its rows carry it */
    const mine = learned.by!
    expect(mine).toMatch(/^d-/)
    const named = (event: Omit<MemoryEvent, 'ts' | 'by'>): MemoryEvent => ({
      ts: WED.getTime(),
      by: mine,
      ...event,
    })
    const added = named({ id: 'e-added', kind: 'completed', dayKey: TODAY, title: 'Standup' })

    plantMarks([
      /* the residual: a removal, then a higher restored mark naming this device */
      mark({ id: added.id, revision: 1, state: 'removed' }),
      mark({ id: added.id, revision: 2, state: 'restored', by: mine, event: added }),
      /* a rule or a pref carried in a restored mark */
      mark({
        id: 'p-planted',
        revision: 2,
        state: 'restored',
        by: mine,
        event: named({
          id: 'p-planted',
          kind: 'preference',
          dayKey: TODAY,
          pref: { kind: 'time-default', match: 'gym', value: 'starts 05:00', stated: 'gym at 5' },
        }),
      }),
      mark({
        id: 'r-planted',
        revision: 2,
        state: 'restored',
        by: mine,
        event: named({
          id: 'r-planted',
          kind: 'learned_rule',
          dayKey: TODAY,
          rule: rule('deep work', 5),
        }),
      }),
      /* a day event under the forget's id, directly and through another mark */
      mark({
        id: forgot.id,
        revision: 2,
        state: 'restored',
        by: mine,
        event: named({ id: forgot.id, kind: 'completed', dayKey: TODAY, title: 'Standup' }),
      }),
      mark({
        id: 'e-cover',
        revision: 2,
        state: 'restored',
        by: mine,
        event: named({ id: forgot.id, kind: 'completed', dayKey: TODAY, title: 'Standup' }),
      }),
      /* another day's event */
      mark({
        id: 'e-tomorrow',
        revision: 2,
        state: 'restored',
        by: mine,
        event: named({ id: 'e-tomorrow', kind: 'completed', dayKey: TOMORROW, title: 'Standup' }),
      }),
      /* removals naming the rule rows (the forget's id carries the restored mark above) */
      ...[pref.id, learned.id].map((id) => mark({ id, revision: 9, state: 'removed' })),
    ])
    await relaunch()
    /* it says nothing */
    const lines = (said: typeof chat) => said.map((m) => `${m.role}: ${m.body}`).sort()
    expect(lines(useMew.getState().chat)).toEqual(lines(chat))
    await nextSync()

    /* the one row it adds is that day's event */
    const after = byId(memory())
    expect([...after.keys()].filter((id) => !before.has(id))).toEqual([added.id])
    expect(after.get(added.id)).toStrictEqual(added)
    /* every row this device had stands as it was, here and on disk */
    for (const [id, row] of before) {
      expect(after.get(id)).toStrictEqual(row)
      expect(fakeDb.memory.get(id)).toStrictEqual(row)
    }
    expect(activePrefsFrom(memory(), null)).toEqual(rulebook)
    expect(localPrefState(memory()).tombstoned.has('time-default:gym')).toBe(true)
    expect(
      memory()
        .filter((e) => e.kind === 'learned_rule')
        .map((e) => e.rule)
    ).toEqual([rule('deep work', 90)])
  })

  it("a removal mark from another writer reaches that day's events alone", async () => {
    const { pref } = await gymAtSeven()
    const own: MemoryEvent = {
      id: 'e-own',
      ts: WED.getTime(),
      kind: 'completed',
      dayKey: TODAY,
      title: 'Standup',
      by: pref.by!,
    }
    expect(own.by).toMatch(/^d-/)
    fakeDb.memory.set(own.id, own)
    await relaunch()
    await run(2_000)
    expect(memory().some((e) => e.id === own.id)).toBe(true)
    const rulebook = activePrefsFrom(memory(), null)

    /* the mark rules a removal made on one device reaches the others by */
    plantMarks([
      mark({ id: own.id, revision: 5, state: 'removed' }),
      mark({ id: pref.id, revision: 5, state: 'removed' }),
    ])
    await relaunch()
    await nextSync()
    expect(memory().some((e) => e.id === own.id)).toBe(false)
    expect(memory().filter((e) => e.id === pref.id)).toStrictEqual([pref])
    expect(activePrefsFrom(memory(), null)).toEqual(rulebook)
  })
})

describe('a rule row keeps every field it is written with (MORE_FIELDS, RECORD_V)', () => {
  const RULE_KINDS = new Set<MemoryEvent['kind']>([
    'preference',
    'forgotten_pref',
    'learned_rule',
    'dismissed_rule',
  ])
  /* a rule row's own fields; anything past them travels in _mew.more */
  const ROW = ['id', 'ts', 'kind', 'dayKey', 'pref', 'rule']
  const NEEDS = 'a new rule-row field needs a MORE_FIELDS entry and RECORD_V + 1'

  it('every rule row MEW writes reads back whole from its page', async () => {
    const seen = new Map<string, MemoryEvent>()
    const pages = new Map<string, string>()
    const take = () => {
      for (const e of memory()) if (RULE_KINDS.has(e.kind)) seen.set(e.id, e)
      for (const [slug, p] of h.pages)
        if (slug.startsWith('pref/') || slug.startsWith('rule/')) pages.set(slug, p.body)
    }
    const chip = async (id: string, actionId: 'confirm' | 'dismiss', r: LearnedRule) => {
      const offer: ChatMessage = {
        id,
        role: 'nudge',
        ts: Date.now(),
        nudgeType: 'learn-offer',
        body: 'want me to always do that?',
        actions: [
          { id: 'confirm', label: 'yes, always', kind: 'primary' },
          { id: 'dismiss', label: 'not a rule', kind: 'secondary' },
        ],
        payload: { match: r.match, rule: JSON.stringify(r) },
      }
      useMew.setState((s) => ({ chat: [...s.chat, offer] }))
      useMew.getState().nudgeAction(id, actionId)
      await run(2_000)
      take()
    }

    /* every writer of a rule row: remember (chat and console), forget,
       priorities, the learn chip both ways, confirm, forget a rule, the
       brain's let-go, and bring back */
    const { pref } = await gymAtSeven()
    take()
    useMew.getState().saveStandingPref({
      kind: 'duration-default',
      match: 'standup',
      value: '15m',
      stated: 'standup takes 15 minutes',
    })
    await run(2_000)
    take()
    useMew.getState().forgetStandingPref(pref.pref!)
    await run(2_000)
    take()
    useMew.getState().reorderPriorities(['deep work', 'email'])
    await run(2_000)
    take()
    await chip('n-yes', 'confirm', rule('review', 45))
    await chip('n-no', 'dismiss', rule('lunch', 30))
    useMew.getState().confirmTaskRule(rule('deep work', 90))
    await run(2_000)
    take()
    useMew.getState().forgetRule('review')
    await run(2_000)
    take()
    brainSide.softDelete(pageOf(newest('learned_rule')))
    const deletedAt = h.pages.get(pageOf(newest('learned_rule')))!.deletedAt!
    await relaunch()
    take()
    const [back] = await offeredBack(deletedAt)
    useMew.getState().bringBackRule(back!)
    await run(2_000)
    take()

    const rows = [...seen.values()]
    expect(new Set(rows.map((e) => e.kind))).toEqual(RULE_KINDS)
    /* the priorities' rows, the chip's both ways, and the brain's let-go are among them */
    expect(rows.some((e) => e.pref?.kind === 'priority')).toBe(true)
    expect(rows.some((e) => e.rule?.match === 'review' && e.kind === 'learned_rule')).toBe(true)
    expect(rows.some((e) => e.rule?.match === 'lunch' && e.kind === 'dismissed_rule')).toBe(true)
    expect(rows.some((e) => e.letGo === true)).toBe(true)
    for (const row of rows) {
      const fields = Object.keys(row).filter((k) => !ROW.includes(k))
      expect(
        fields.filter((k) => !Object.hasOwn(MORE_FIELDS, k)),
        `${row.kind}: ${NEEDS}`
      ).toEqual([])
      /* the page this row renders to reads back as the same row */
      const warned: string[] = []
      const read = parseRecord(renderRecord(stateRecord(row, row.by!)!).body, (code, detail) =>
        warned.push(`${code}: ${detail}`)
      )
      expect(warned, `${row.kind}: ${NEEDS}`).toEqual([])
      expect(read && eventsOf(read), row.kind).toStrictEqual([row])
    }
    /* and so does every rule page the outbox sent */
    expect(pages.size).toBeGreaterThan(0)
    for (const [slug, body] of pages) {
      const warned: string[] = []
      parseRecord(body, (code) => warned.push(code))
      expect(warned, `${slug}: ${NEEDS}`).toEqual([])
    }
  })
})
