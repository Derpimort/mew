/* Task 242, through the REAL store: two notes taught in plain talk whose
   words are alike for their first 64 characters keep two brain pages.

   Before this change a brain MEW has not moved into (the switch off: the
   older pages, as rc1 wrote them) took a rule's page at pref/<kind>-<its
   words' slug>, and the slug keeps 64 characters. Two notes alike that far
   shared one page: the second overwrote the first, and a forget of either
   let the other go too. The local rulebook kept both.

   The rows, each on that brain:
   - two notes alike for 64+ characters make two pages, each holding its own;
   - a forget lets its own page go, and the other note's page stays;
   - a page an older MEW wrote under the cut slug is found and kept: a second
     note takes a page of its own, and the first one, restated and then let
     go, lands on its old page (no second copy, none left behind);
   - a read of that old page that goes wrong (it does not answer, or answers
     with neither a page nor page_not_found) sends nothing, so no second
     copy starts, and the forget after it lands on the old page (review M1);
   - an earlier version's shared page keeps the note written last, and the
     launch sends the other to its own page (review m1);
   - at the launch's resend, a long note whose old page does not answer
     waits alone: the let-go after it still lands, and once reads answer, a
     later resend sends the note to its old page (review round 2);
   - the move reads a long note's let-go page at that note's own slug.
   GUARD: a brain MEW has moved into keeps the two as two records, as before.

   The harness is brain-switch-off.test.ts's: the shared in-memory storage,
   the Map-backed ledger, and a brain that keeps pages as the pinned gbrain
   does, takes the older writes (ingest) and counts every write. */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainPage, BrainRecordPage } from '../../adapters/brain/types'
import {
  META_SLUG,
  RECORD_V,
  parseRecord,
  prefFromBody,
  type MemRecord,
} from '../../adapters/brain/records'
import { renderRecord, slugOfRef, stateKey } from '../../adapters/brain/recordRender'
import { forgottenPrefPage, prefPage } from '../../adapters/brain/senses'
import type { BaseRow, DirtyRow } from '../../adapters/brain/syncStore'
import { RECONCILE_EVERY_MS } from '../../domain/memorySync'
import type { MemoryEvent, PrefPayload } from '../../domain/types'
import {
  aiAdapterMock,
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
  /* every write the brain was asked for, an identical one too */
  writes: [] as string[],
  /* the brain is not answering: writes are lost, reads come back empty */
  down: false,
  /* pages whose read answers neither a page nor page_not_found (a '{}'),
     which the real port reads as an answer it cannot use (task 108, 4548) */
  garbled: new Set<string>(),
  /* pages whose read does not answer (a 5xx, a dropped session) while
     writes land (review M1) */
  readsFail: new Set<string>(),
}))

vi.mock('../../adapters/storage', () => storageMock())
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
vi.mock('../../adapters/brain/gbrainHttp', async () => {
  const { prefFromBody } = await import('../../adapters/brain/records')
  const { BrainToolError } = await import('../../adapters/brain/types')
  /* the server's clock: never twice the same instant */
  const now = () => (h.stamp = Math.max(Date.now(), h.stamp + 1))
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
        /* the port's own: a failed write is logged, never thrown */
        if (!cfg.enabled() || !page.body || h.down) return
        h.writes.push(`ingest ${page.slug}`)
        write(page.slug, page.body, page.tags ?? [])
      },
      async putRecord(page: BrainRecordPage) {
        if (!cfg.enabled() || h.down) throw new Error('brain is not answering')
        h.writes.push(`put ${page.slug}`)
        write(page.slug, page.body, page.tags)
      },
      async getPage(slug: string): Promise<BrainPage | null> {
        if (!cfg.enabled() || h.down) throw new Error('brain is not answering')
        if (h.readsFail.has(slug)) throw new Error('the brain did not answer this read')
        if (h.garbled.has(slug))
          throw new BrainToolError('invalid_response', 'get_page returned no page body')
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
      /* the older rulebook read: the newest 30 pages tagged preference, let-go
         pages among them, each parsed as the port parses it */
      async listPrefs(): Promise<PrefPayload[]> {
        if (!cfg.enabled() || h.down) return []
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
    /* what another MEW does to the brain directly */
    brainSide: {
      put(slug: string, body: string, tags: string[], at = now()) {
        const was = h.pages.get(slug)
        h.pages.set(slug, {
          body,
          tags: [...new Set([...(was?.tags ?? []), ...tags])],
          updatedAt: at,
          deletedAt: null,
        })
      },
      meta(brainId: string) {
        const page = renderRecord({ rec: 'meta', format: RECORD_V, brainId, migratedAt: now() })
        h.pages.set(META_SLUG, {
          body: page.body,
          tags: page.tags,
          updatedAt: now(),
          deletedAt: null,
        })
      },
    },
  }
})
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { activePrefsFrom, useMew } from '../store'
import { setBrainRecords } from '../brainSync'
import * as gbrain from '../../adapters/brain/gbrainHttp'

const brainSide = (
  gbrain as unknown as {
    brainSide: {
      put(slug: string, body: string, tags: string[], at?: number): void
      meta(brainId: string): void
    }
  }
).brainSide

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)
const BRAIN = 'http://brain.example.test:3131'
const DAY = '2026-06-10'
/* a profile with a week in it (an empty one is seeded fresh) */
const REVIEW = {
  id: 'b1',
  title: 'Weekly review',
  dayKey: DAY,
  startMin: 14 * 60,
  endMin: 15 * 60,
  tag: 'work',
  status: 'open',
  kind: 'block',
}

/* two notes, alike for their first 64 characters as a slug reads them */
const A = 'I always review the week on friday afternoons with a cup of tea and my blue notebook'
const B = 'I always review the week on friday afternoons with a cup of tea and my green notebook'
/** the page rc1 named either one by: its words' slug, cut at 64 */
const OLD = 'pref/fact-i-always-review-the-week-on-friday-afternoons-with-a-cup-of-tea'
/* two more alike that far, for the rows of an earlier version's shared
   page (each row's notes are its own: the launch's resend is claimed once
   per note for the whole run) */
const C =
  'I always plan the next week on sunday evenings after dinner with the whole family and the big wall calendar'
const D =
  'I always plan the next week on sunday evenings after dinner with the whole family and the small desk calendar'
const OLD_CD = 'pref/fact-i-always-plan-the-next-week-on-sunday-evenings-after-dinner-with'
/* the resend row's own notes: a long one, and two short ones */
const G =
  'I always water the plants on the balcony early on saturday mornings before the market opens'
const K = 'I keep a spare umbrella in the car'
const E = 'I like the window seat on long trips'
/** a note as MEW keeps it: in the owner's words */
const noteOf = (said: string): PrefPayload => ({
  kind: 'fact',
  match: said,
  value: said,
  stated: said,
})
/** a note an earlier session taught */
const taught = (said: string, id: string): MemoryEvent => ({
  id,
  ts: WED.getTime() - 86_400_000,
  kind: 'preference',
  dayKey: '2026-06-09',
  pref: noteOf(said),
})
const OLDER_TAGS = ['mew', 'preference', 'fact']
/** a note an earlier session let go, after it was taught */
const letGo = (said: string, id: string): MemoryEvent => ({
  id,
  ts: WED.getTime() - 43_200_000,
  kind: 'forgotten_pref',
  dayKey: '2026-06-09',
  pref: { kind: 'fact', match: said, value: '', stated: '' },
})

const run = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const boot = async (memory: MemoryEvent[] = [], records = true) => {
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    blocks: [REVIEW] as never,
    memory,
    /* your own gbrain, and memory kept there or not */
    settings: {
      sustenance: 'off',
      brainEnabled: true,
      brainUrl: BRAIN,
      brainRecords: records,
    } as never,
    pristine,
  })
  await run(0)
}
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await settle((ms) => vi.advanceTimersByTime(ms))
  await run(2_000)
}
const nextSync = () => run(RECONCILE_EVERY_MS)
/* Settings → Where memory is kept: the one switch */
const switchTo = async (on: boolean) => {
  useMew.getState().updateSettings({ brainRecords: on })
  await run(0)
  await run(2_000)
}
const device = () => h.kv.get('deviceId') as string
const memory = () => useMew.getState().memory
/* the notes the planners read */
const notes = () =>
  activePrefsFrom(memory(), useMew.getState().brainPrefs)
    .filter((p) => p.kind === 'fact')
    .map((p) => p.stated)
    .sort()
/** the note this device keeps for `said` */
const kept = (said: string) => {
  const ev = memory().findLast((e) => e.kind === 'preference' && e.pref?.stated === said)
  if (!ev?.pref) throw new Error(`no note kept for "${said}"`)
  return ev
}
/** the console's "forget" on that note */
const forget = async (said: string) => {
  useMew.getState().forgetStandingPref(kept(said).pref!)
  await run(2_000)
}
/** the brain's live pages that hold `said`'s note */
const holding = (said: string) =>
  [...h.pages.entries()]
    .filter(([, p]) => p.deletedAt === null && prefFromBody(p.body)?.stated === said)
    .map(([slug]) => slug)
/** the brain's pages that say `said`'s note was let go */
const lettingGo = (said: string) =>
  [...h.pages.entries()]
    .filter(([, p]) => p.body === forgottenPrefPage(noteOf(said)).body)
    .map(([slug]) => slug)
const rulebookWrites = () => h.writes.filter((w) => / (pref|rule)\//.test(w))
/** the slug a rule's record takes on a brain MEW has moved into */
const recordSlug = (said: string) =>
  slugOfRef({ rec: 'preference', key: stateKey(taught(said, 'x'))! }, device())
const onBrain = (slug: string): MemRecord | null => {
  const p = h.pages.get(slug)
  return p ? parseRecord(p.body) : null
}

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
  /* the ledger starts empty; the device keeps its id, as the outbox does */
  for (const k of [...h.kv.keys()]) if (k !== 'deviceId') h.kv.delete(k)
  h.pages.clear()
  h.writes.length = 0
  h.stamp = 0
  h.down = false
  h.garbled.clear()
  h.readsFail.clear()
})
afterEach(() => {
  setBrainRecords(false)
  vi.useRealTimers()
})

/** the two ways a read of a page goes wrong: it does not answer, or it
    answers with neither a page nor page_not_found */
const READS_GO_WRONG: [string, (slug: string) => void][] = [
  ['does not answer', (slug) => void h.readsFail.add(slug)],
  ['answers neither a page nor page_not_found', (slug) => void h.garbled.add(slug)],
]

describe('task 242: a brain MEW has not moved into, switch off (the older pages)', () => {
  beforeEach(() => setBrainRecords(false))
  const bootOff = (memory: MemoryEvent[] = []) => boot(memory, false)

  it('two notes alike for their first 64 characters make two pages, each holding its own', async () => {
    await bootOff()
    await say(A)
    await say(B)
    expect(notes(), 'SPEC: both lines are kept here as notes').toEqual([A, B])
    expect.soft(holding(A), "the first note's page").toHaveLength(1)
    expect.soft(holding(B), "the second note's page").toHaveLength(1)
    expect(new Set([...holding(A), ...holding(B)]).size, 'two pages').toBe(2)
  })

  it("a forget lets its own page go, and the other note's page stays", async () => {
    await bootOff()
    await say(A)
    await say(B)
    const [aAt, bAt] = [holding(A), holding(B)]
    expect.soft(aAt, "the first note's page, before either forget").toHaveLength(1)

    await forget(B)
    expect(notes(), 'SPEC: the second note is let go here').toEqual([A])
    expect.soft(lettingGo(B), "the second note's own page reads let go").toEqual(bAt)
    expect.soft(holding(A), "the first note's page still holds it").toEqual(aAt)
    expect(holding(A), 'one page holds the first note').toHaveLength(1)

    await forget(A)
    expect(notes(), 'SPEC: both are let go here').toEqual([])
    expect.soft(lettingGo(A), "the first note's own page reads let go").toEqual(aAt)
    expect(lettingGo(B), "the second note's page still reads its own let-go").toEqual(bAt)
  })

  it('a page an older MEW wrote under the cut slug is found and kept: no second copy, none left behind', async () => {
    /* an earlier session taught A, and its page went where rc1 named it */
    brainSide.put(OLD, prefPage(noteOf(A)).body!, OLDER_TAGS)
    await bootOff([taught(A, 'note-a')])
    expect(holding(A), 'SPEC: the page an older MEW wrote holds the first note').toEqual([OLD])
    expect(rulebookWrites(), 'SPEC: the launch writes no rule').toEqual([])

    /* a second note alike that far takes a page of its own */
    await say(B)
    expect(notes(), 'SPEC: both are kept here').toEqual([A, B])
    expect.soft(holding(A), 'the first note keeps its old page').toEqual([OLD])
    expect.soft(holding(B), 'the second note has one page').toHaveLength(1)
    expect(holding(B), 'and it is not the old one').not.toContain(OLD)

    /* the first one restated lands on its old page */
    h.writes.length = 0
    await say(A)
    expect
      .soft(rulebookWrites(), 'the restate writes the old page alone')
      .toEqual([`ingest ${OLD}`])
    expect.soft(holding(A), 'one page holds it: the old one').toEqual([OLD])

    /* and let go there; the second note's page stays */
    await forget(A)
    expect(notes(), 'SPEC: the first note is let go here').toEqual([B])
    expect.soft(lettingGo(A), 'its let-go lands on its old page').toEqual([OLD])
    expect(holding(B), "the second note's page still holds it").toHaveLength(1)
  })

  it.each(READS_GO_WRONG)(
    'a read of the old page that %s sends nothing: no second copy, and the forget lands on the old page (review M1)',
    async (_, failReads) => {
      /* an earlier version wrote the first note at the cut slug */
      brainSide.put(OLD, prefPage(noteOf(A)).body!, OLDER_TAGS)
      await bootOff([taught(A, 'note-a')])
      expect(holding(A), 'SPEC: the page an older MEW wrote holds the first note').toEqual([OLD])

      /* its reads go wrong while writes land; the note is taught again */
      failReads(OLD)
      h.writes.length = 0
      await say(A)
      expect(notes(), 'SPEC: the note is kept here').toEqual([A])
      expect.soft(rulebookWrites(), 'the write waits: nothing is sent').toEqual([])
      expect(holding(A), 'one page holds the note: the old one').toEqual([OLD])

      /* reads answer again, and the note is let go */
      h.readsFail.clear()
      h.garbled.clear()
      await forget(A)
      expect(notes(), 'SPEC: the note is let go here').toEqual([])
      expect.soft(lettingGo(A), 'its let-go lands on the old page').toEqual([OLD])
      expect(holding(A), 'no page holds it').toEqual([])
    }
  )

  it("an earlier version's shared page keeps the note written last; the launch sends the other to its own page (review m1)", async () => {
    /* rc1 wrote both at the cut slug: the page holds the second, written last */
    brainSide.put(OLD_CD, prefPage(noteOf(D)).body!, OLDER_TAGS)
    await bootOff([taught(C, 'note-c'), taught(D, 'note-d')])
    await run(2_000)
    expect(notes(), 'SPEC: both are kept here').toEqual([C, D])
    expect.soft(holding(D), 'the second keeps the shared page').toEqual([OLD_CD])
    expect(holding(C), 'the launch sent the first to its own page').toEqual([recordSlug(C)])

    /* letting the first go lets go of its own page alone */
    await forget(C)
    expect(notes(), 'SPEC: the first is let go here').toEqual([D])
    expect.soft(lettingGo(C), 'its let-go lands on its own page').toEqual([recordSlug(C)])
    expect(holding(D), 'the shared page still holds the second').toEqual([OLD_CD])
  })

  it('at the resend, a long note whose old page does not answer waits alone: the let-go after it lands (review round 2)', async () => {
    const own = prefPage(noteOf(G)).slug
    const oldG = own.replace(/--[0-9a-f]{6}$/, '')
    expect(oldG, "SPEC: the long note's slug is cut").not.toBe(own)
    /* an earlier version let the long note go at its cut slug; the brain
       still lists the short note E live */
    brainSide.put(oldG, forgottenPrefPage(noteOf(G)).body!, ['mew', 'forgotten-preference', 'fact'])
    const eAt = prefPage(noteOf(E)).slug
    brainSide.put(eAt, prefPage(noteOf(E)).body!, OLDER_TAGS)
    /* this device taught the long note again while the brain was away, and
       let E go; reads of the long note's old page go wrong */
    h.readsFail.add(oldG)
    await bootOff([
      taught(E, 'note-e'),
      letGo(E, 'gone-e'),
      taught(K, 'note-k'),
      taught(G, 'note-g'),
    ])
    await run(2_000)
    expect(notes(), 'SPEC: two notes are kept here, and E is let go').toEqual([G, K].sort())
    expect.soft(holding(G), 'nothing goes for the long note').toEqual([])
    expect(lettingGo(E), "E's let-go lands on its page at the launch").toEqual([eAt])

    /* reads answer again; a forget here reads the brain's list again, and
       its resend sends the long note to its old page */
    h.readsFail.clear()
    await forget(K)
    await run(2_000)
    expect(notes(), 'SPEC: the long note is kept here').toEqual([G])
    expect(holding(G), 'the long note went to its old page').toEqual([oldG])
  })

  it("the move reads a long note's let-go page at its own slug: that note goes, the other stays", async () => {
    /* this device holds both (an earlier session taught them), and its
       launch sends the brain the pages its list lacks */
    await bootOff([taught(A, 'note-a'), taught(B, 'note-b')])
    await run(2_000)
    expect(notes(), 'SPEC: both are kept here before the move').toEqual([A, B])
    expect(rulebookWrites().length, 'SPEC: the launch sent what the list lacked').toBeGreaterThan(0)
    /* since then, another device has let the first go on this brain, at the
       first note's own page */
    brainSide.put(recordSlug(A), forgottenPrefPage(noteOf(A)).body!, [
      'mew',
      'forgotten-preference',
      'fact',
    ])

    /* the first switch-on moves MEW in */
    await switchTo(true)
    await nextSync()
    expect(h.pages.has(META_SLUG), 'SPEC: the move ran').toBe(true)
    expect(notes(), 'the let-go page is read: the first note goes, the second stays').toEqual([B])
  })
})

describe('task 242: a brain MEW has moved into', () => {
  beforeEach(() => {
    setBrainRecords(true)
    brainSide.meta('brain-one')
  })

  it('GUARD: two notes alike for their first 64 characters are two records, as before', async () => {
    await boot()
    await say(A)
    await say(B)
    expect(notes(), 'SPEC: both lines are kept here as notes').toEqual([A, B])
    for (const said of [A, B])
      expect(onBrain(recordSlug(said)), said).toMatchObject({
        rec: 'preference',
        status: 'active',
        event: { pref: { stated: said } },
      })
    expect(recordSlug(A)).not.toBe(recordSlug(B))
  })
})
