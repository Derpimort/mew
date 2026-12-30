/* MEMORY S6 fix (task 72), through the REAL store: the brain switch turned
   off and on again with a brain MEW has moved into.

   With the switch off, a connected brain still hears of every rule change
   (the older mirror, #15). Before this fix it heard in the older format:
   remember, forget and the launch replay wrote rc1 pages over the rules'
   record pages, and the replay took the brain's newest 30 preference pages
   for its whole list, so each launch rewrote the rules past them. Switched on
   again, the reconcile held every such page for good, and later changes to
   those rules never left the device.

   The ruling has three parts, and this file tests each through the store:
   - the source: a brain that holds mew/meta takes each rule's record, as
     the outbox writes it; a brain never moved takes the older page, as rc1
     wrote it;
   - the heal: a page an older MEW wrote over a record reads as an older copy
     of the rule, weighed by what MEW knows of the order and then by date,
     and is never held;
   - the cap: the replay asks for a rule the list leaves out by its own page
     before writing it, so a launch with nothing changed writes nothing.

   The seams are brain-reconcile's: the shared in-memory storage, and the
   Map-backed ledger over the same memory map. The brain keeps pages as the
   pinned gbrain does (an identical put moves no updated_at, tags only add, a
   delete is soft), takes the older writes (ingest), and answers the older
   rulebook read (listPrefs) as the port does: the newest 30 pages tagged
   preference, let-go pages among them. Every rulebook write is counted. */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainPage, BrainRecordPage } from '../../adapters/brain/types'
import { META_SLUG, RECORD_V, parseRecord, type MemRecord } from '../../adapters/brain/records'
import { renderRecord, slugOfRef, stateKey } from '../../adapters/brain/recordRender'
import {
  forgottenPrefPage,
  forgottenRulePage,
  learnedRulePage,
  prefPage,
} from '../../adapters/brain/senses'
import type { BaseRow, DirtyRow } from '../../adapters/brain/syncStore'
import { RECONCILE_EVERY_MS } from '../../domain/memorySync'
import type { LearnedRule } from '../../domain/prefs'
import type { ChatMessage, MemoryEvent, PrefPayload } from '../../domain/types'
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
  /* every write the brain was asked for, an identical one too */
  writes: [] as string[],
  /* the brain is not answering: writes are lost, reads come back empty */
  down: false,
  /* pages whose read answers neither a page nor page_not_found (a '{}'),
     which the real port reads as an answer it cannot use (task 108, 4548) */
  garbled: new Set<string>(),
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
import { brainRecordsStatus, setBrainRecords } from '../brainSync'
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

const run = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const boot = async (memory: MemoryEvent[] = []) => {
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    blocks: [REVIEW] as never,
    memory,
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
/* Settings → Where memory is kept: the one switch */
const switchTo = async (on: boolean) => {
  useMew.getState().updateSettings({ brainRecords: on })
  await run(0)
  await run(2_000)
}
const device = () => h.kv.get('deviceId') as string
const memory = () => useMew.getState().memory
const newest = (kind: MemoryEvent['kind']) =>
  memory()
    .filter((e) => e.kind === kind)
    .at(-1)!
const slugOf = (ev: MemoryEvent) =>
  slugOfRef(
    { rec: ev.kind === 'learned_rule' ? 'learned_rule' : 'preference', key: stateKey(ev)! },
    device()
  )
const onBrain = (slug: string): MemRecord | null => {
  const p = h.pages.get(slug)
  return p ? parseRecord(p.body) : null
}
const mewSaid = (re: RegExp) =>
  useMew.getState().chat.filter((m) => m.role === 'mew' && re.test(m.body))
const held = () => [...h.base.values()].filter((b) => b.held !== undefined).map((b) => b.slug)
const rulebookWrites = () => h.writes.filter((w) => / (pref|rule)\//.test(w))
const tags = (kind: string) => ['mew', 'preference', kind, 'mew-record']
/* the rulebook the planners read with the switch off: this device's rules,
   then the brain's list */
const rulebook = () =>
  activePrefsFrom(memory(), useMew.getState().brainPrefs).map((p) => `${p.match} ${p.value}`)

/* the learn chip's "yes, always", on the offer as MEW posts it */
async function learnYes(rule: LearnedRule) {
  const offer: ChatMessage = {
    id: `offer-${rule.match}`,
    role: 'nudge',
    ts: Date.now(),
    nudgeType: 'learn-offer',
    body: 'want me to always do that?',
    actions: [
      { id: 'confirm', label: 'yes, always', kind: 'primary' },
      { id: 'dismiss', label: 'not a rule', kind: 'secondary' },
    ],
    payload: { match: rule.match, rule: JSON.stringify(rule) },
  }
  useMew.setState((s) => ({ chat: [...s.chat, offer] }))
  useMew.getState().nudgeAction(offer.id, 'confirm')
  await run(0)
}
/* the learned rules this device plans with */
const learned = () =>
  memory()
    .filter((e) => e.kind === 'learned_rule')
    .map((e) => e.rule!.match)
const STANDUP: LearnedRule = { match: 'standup', durationMin: 15 }

/* task 86: the "make it a to-do" tap, on the receipt that offers it */
async function todoTap() {
  const TODO = 'make it a to-do'
  const line = useMew.getState().chat.findLast((m) => m.choices?.some((c) => c.label === TODO))!
  await useMew.getState().pickChoice(line.id, line.choices!.find((c) => c.label === TODO)!.id)
  await settle((ms) => vi.advanceTimersByTime(ms))
  await run(0)
}
const paperwork = () => rulebook().filter((r) => r.startsWith('paperwork'))
const EARLIER = 'remember that paperwork comes after partner time'
const MISREAD = 'paperwork after taxes'

/* a standing rule told in chat, landed on the brain as its record */
async function gymAtSeven() {
  await boot()
  await say('remember that gym is always at 7am')
  const pref = newest('preference')
  expect(pref.pref).toMatchObject({ kind: 'time-default', match: 'gym', value: 'starts 07:00' })
  await run(2_000)
  const slug = slugOf(pref)
  expect(onBrain(slug)).toMatchObject({ rec: 'preference', status: 'active' })
  return { pref, slug }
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
  setBrainRecords(true)
  /* a brain MEW has moved into */
  brainSide.meta('brain-one')
})
afterEach(() => {
  setBrainRecords(false)
  vi.useRealTimers()
})

describe('MEMORY S6 fix (task 72): the switch off and on again', () => {
  it("moved, switch off, remember 'gym 06:00', switch on: nothing is held, and later changes still reach the page", async () => {
    const { slug } = await gymAtSeven()

    await switchTo(false)
    await say('remember that gym is always at 6am')
    expect(newest('preference').pref).toMatchObject({ match: 'gym', value: 'starts 06:00' })
    /* the brain takes the rule as its record, at its record page */
    expect(onBrain(slug)).toMatchObject({
      rec: 'preference',
      status: 'active',
      event: { pref: { value: 'starts 06:00' } },
    })

    await switchTo(true)
    await nextSync()
    expect(held()).toEqual([])
    expect(mewSaid(/leaving your brain's page/)).toEqual([])
    expect(mewSaid(/^From your brain/)).toEqual([])
    expect(onBrain(slug)).toMatchObject({ event: { pref: { value: 'starts 06:00' } } })

    /* a change made here afterwards reaches the page */
    await say('remember that gym is always at 8am')
    await run(2_000)
    expect(onBrain(slug)).toMatchObject({
      rec: 'preference',
      status: 'active',
      event: { pref: { value: 'starts 08:00' } },
    })
    expect(brainRecordsStatus()?.waiting).toBe(0)
  })

  it('forget while off, switch on: the rule stays let go on the brain, as its let-go record', async () => {
    const { slug } = await gymAtSeven()

    await switchTo(false)
    useMew.getState().forgetStandingPref(newest('preference').pref!)
    await run(0)
    expect(activePrefsFrom(memory(), null)).toEqual([])
    expect(onBrain(slug)).toMatchObject({ rec: 'preference', status: 'retired' })

    await switchTo(true)
    await nextSync()
    expect(held()).toEqual([])
    expect(mewSaid(/leaving your brain's page/)).toEqual([])
    expect(activePrefsFrom(memory(), null)).toEqual([])
    expect(onBrain(slug)).toMatchObject({ rec: 'preference', status: 'retired' })
  })

  it('a rule learned while off reaches the brain as its record', async () => {
    await gymAtSeven()
    await switchTo(false)
    useMew.getState().confirmTaskRule({ match: 'standup', durationMin: 15 })
    await run(0)
    const slug = slugOf(newest('learned_rule'))
    expect(onBrain(slug)).toMatchObject({
      rec: 'learned_rule',
      status: 'active',
      event: { rule: { match: 'standup', durationMin: 15 } },
    })

    await switchTo(true)
    await nextSync()
    expect(held()).toEqual([])
    expect(mewSaid(/leaving your brain's page/)).toEqual([])
  })

  it('M11: undo of a remember while off leaves the rule out of the rulebook, and its page let go', async () => {
    await gymAtSeven()
    await switchTo(false)
    await say('remember that rowing is always at 6am')
    const pref = newest('preference')
    expect(pref.pref).toMatchObject({ match: 'rowing', value: 'starts 06:00' })
    const slug = slugOf(pref)
    expect(onBrain(slug)).toMatchObject({ rec: 'preference', status: 'active' })
    expect(rulebook()).toContain('rowing starts 06:00')

    await say('undo that')
    expect(mewSaid(/took back the rule about rowing/)).toHaveLength(1)
    await run(2_000)
    expect(rulebook().filter((r) => r.startsWith('rowing'))).toEqual([])
    expect(onBrain(slug)).toMatchObject({ rec: 'preference', status: 'retired' })

    await switchTo(true)
    await nextSync()
    expect(held()).toEqual([])
    expect(activePrefsFrom(memory(), null).map((p) => p.match)).toEqual(['gym'])
    expect(onBrain(slug)).toMatchObject({ rec: 'preference', status: 'retired' })
  })

  for (const [how, confirm] of [
    ['the learn chip', () => learnYes(STANDUP)],
    [
      'a confirm in the memory console',
      async () => {
        useMew.getState().confirmTaskRule(STANDUP)
        await run(0)
      },
    ],
  ] as const)
    it(`M11: moved, switch off, ${how} yes, undo, switch on: the rule stays out, no receipt, the page reads let go`, async () => {
      await gymAtSeven()
      await switchTo(false)
      await confirm()
      const slug = slugOf(newest('learned_rule'))
      expect(onBrain(slug)).toMatchObject({ rec: 'learned_rule', status: 'active' })

      await say('undo that')
      await run(2_000)
      expect(learned()).toEqual([])
      expect(onBrain(slug)).toMatchObject({ rec: 'learned_rule', status: 'retired' })
      /* the brain's own learned rules are not read while off: no tombstone */
      expect(memory().filter((e) => e.kind === 'dismissed_rule')).toEqual([])

      await switchTo(true)
      await nextSync()
      expect(held()).toEqual([])
      expect(learned()).toEqual([])
      expect(mewSaid(/From your brain/)).toEqual([])
      expect(onBrain(slug)).toMatchObject({ rec: 'learned_rule', status: 'retired' })
    })

  it('M11: a learned rule whose undo the brain does not take stays out at the switch-on', async () => {
    await gymAtSeven()
    await switchTo(false)
    await learnYes(STANDUP)
    const slug = slugOf(newest('learned_rule'))

    h.down = true
    await say('undo that')
    await run(2_000)
    expect(learned()).toEqual([])
    /* the step's copy is still on the brain; a dismissal here is newer */
    expect(onBrain(slug)).toMatchObject({ rec: 'learned_rule', status: 'active' })
    expect(newest('dismissed_rule').rule).toEqual({ match: 'standup' })

    h.down = false
    await switchTo(true)
    await nextSync()
    expect(held()).toEqual([])
    expect(learned()).toEqual([])
    expect(mewSaid(/From your brain/)).toEqual([])
    expect(onBrain(slug)).not.toMatchObject({ status: 'active' })
  })

  it('M11: a preference whose undo the brain does not take stays as it was at the switch-on', async () => {
    const { slug } = await gymAtSeven()
    await switchTo(false)
    /* the step changes the rule, and its mirror writes the change */
    await say('remember that gym is always at 8am')
    await run(2_000)
    expect(onBrain(slug)).toMatchObject({ event: { pref: { value: 'starts 08:00' } } })

    h.down = true
    await say('undo that')
    await run(2_000)
    const gym = () => rulebook().filter((r) => r.startsWith('gym'))
    expect(gym()).toEqual(['gym starts 07:00'])

    h.down = false
    await switchTo(true)
    await nextSync()
    expect(held()).toEqual([])
    expect(gym()).toEqual(['gym starts 07:00'])
    expect(mewSaid(/From your brain/)).toEqual([])
    expect(onBrain(slug)).toMatchObject({ event: { pref: { value: 'starts 07:00' } } })
  })

  it('M11: a learned rule a confirm changed, whose undo the brain does not take, stays as it was at the switch-on', async () => {
    await boot()
    useMew.getState().confirmTaskRule(STANDUP)
    await run(2_000)
    const slug = slugOf(newest('learned_rule'))
    expect(onBrain(slug)).toMatchObject({ rec: 'learned_rule', status: 'active' })
    await switchTo(false)
    /* a confirm changes the rule, and its mirror writes the change */
    useMew.getState().confirmTaskRule({ ...STANDUP, durationMin: 30 })
    await run(2_000)
    expect(onBrain(slug)).toMatchObject({ event: { rule: { durationMin: 30 } } })

    h.down = true
    await say('undo that')
    await run(2_000)
    const standup = () =>
      memory()
        .filter((e) => e.kind === 'learned_rule' && e.rule?.match === 'standup')
        .at(-1)?.rule
    expect(standup()).toEqual(STANDUP)

    h.down = false
    await switchTo(true)
    await nextSync()
    expect(held()).toEqual([])
    expect(standup()).toEqual(STANDUP)
    expect(memory().filter((e) => e.kind === 'dismissed_rule')).toEqual([])
    expect(mewSaid(/From your brain/)).toEqual([])
    expect(onBrain(slug)).toMatchObject({ status: 'active', event: { rule: STANDUP } })
  })

  it("M11: moved, undo of a remember that changed a rule only the brain held puts the brain's copy back as its record", async () => {
    await gymAtSeven()
    await switchTo(false)
    /* another device's rule, on the brain only */
    const earlier: PrefPayload = {
      kind: 'time-default',
      match: 'cycling',
      value: 'starts 07:00',
      stated: '',
    }
    const theirs = renderRecord({
      rec: 'preference',
      status: 'active',
      key: 'time-default:cycling',
      ts: WED.getTime() - 60_000,
      by: 'other-device',
      event: {
        id: 'p-cycling',
        ts: WED.getTime() - 60_000,
        kind: 'preference',
        dayKey: DAY,
        by: 'other-device',
        pref: earlier,
      },
    })
    brainSide.put(theirs.slug, theirs.body, theirs.tags)
    await relaunch()
    await run(2_000)
    expect(rulebook()).toContain('cycling starts 07:00')

    await say('remember that cycling is always at 6am')
    await run(2_000)
    const slug = slugOf(newest('preference'))
    expect(slug).toBe(theirs.slug)
    expect(rulebook()).toContain('cycling starts 06:00')

    h.writes.length = 0
    await say('undo that')
    await run(2_000)
    expect(rulebook().filter((r) => r.startsWith('cycling'))).toEqual(['cycling starts 07:00'])
    /* one format on a moved brain: the record, as this device writes it */
    expect(h.writes.filter((w) => w.startsWith('ingest'))).toEqual([])
    expect(onBrain(slug)).toMatchObject({
      rec: 'preference',
      status: 'active',
      by: device(),
      event: { pref: { value: 'starts 07:00' } },
    })
  })

  it('moved, switch off, the to-do tap puts back an order only the brain held, as its record', async () => {
    await gymAtSeven()
    await switchTo(false)
    const earlier: PrefPayload = {
      kind: 'ordering',
      match: 'paperwork',
      value: 'after partner time',
      stated: '',
    }
    const theirs = renderRecord({
      rec: 'preference',
      status: 'active',
      key: 'ordering:paperwork',
      ts: WED.getTime() - 60_000,
      by: 'other-device',
      event: {
        id: 'p-paperwork-earlier',
        ts: WED.getTime() - 60_000,
        kind: 'preference',
        dayKey: DAY,
        by: 'other-device',
        pref: earlier,
      },
    })
    brainSide.put(theirs.slug, theirs.body, theirs.tags)
    await relaunch()
    await run(2_000)
    expect(paperwork()).toEqual(['paperwork after partner time'])

    await say(MISREAD)
    await run(2_000)
    expect(paperwork()).toEqual(['paperwork after taxes'])
    expect(slugOf(newest('preference'))).toBe(theirs.slug)

    await todoTap()
    await run(2_000)
    expect(paperwork()).toEqual(['paperwork after partner time'])
    expect(onBrain(theirs.slug)).toMatchObject({
      rec: 'preference',
      status: 'active',
      event: { pref: { value: 'after partner time' } },
    })
  })

  /* task 86 (round 2, m2): the to-do tap takes back exactly the row its line
     wrote, and the brain's record follows, as after "undo that" */
  it('moved, switch off, the to-do tap on an order said bare: the order kept before stands again, as its record', async () => {
    await boot()
    await switchTo(false)
    await say(EARLIER)
    const slug = slugOf(newest('preference'))
    await say(MISREAD)
    await run(2_000)
    expect(paperwork()).toEqual(['paperwork after taxes'])
    expect(onBrain(slug)).toMatchObject({
      status: 'active',
      event: { pref: { value: 'after taxes' } },
    })

    await todoTap()
    await run(2_000)
    expect(paperwork()).toEqual(['paperwork after partner time'])
    expect(onBrain(slug)).toMatchObject({
      rec: 'preference',
      status: 'active',
      event: { pref: { value: 'after partner time' } },
    })

    await switchTo(true)
    await nextSync()
    expect(held()).toEqual([])
    expect(paperwork()).toEqual(['paperwork after partner time'])
  })

  it('a launch replay that reads the switch off (a restore, then a reload: #263 check E) sends a rule let go here as its let-go record, never an older page', async () => {
    await boot()
    await say('remember that piano is always at 7am')
    const pref = newest('preference')
    await run(2_000)
    const slug = slugOf(pref)
    expect(onBrain(slug)).toMatchObject({ rec: 'preference', status: 'active' })
    await switchTo(false)

    /* what the reload finds: piano let go here, and the brain not yet told */
    fakeDb.memory.delete(pref.id)
    const letGo: MemoryEvent = {
      id: 'piano-let-go',
      ts: Date.now(),
      kind: 'forgotten_pref',
      dayKey: DAY,
      pref: { ...pref.pref!, value: '', stated: '' },
    }
    fakeDb.memory.set(letGo.id, letGo)
    h.writes.length = 0
    await relaunch()
    await run(2_000)
    expect(rulebookWrites()).toEqual([`put ${slug}`])
    expect(onBrain(slug)).toMatchObject({ rec: 'preference', status: 'retired' })
    expect(h.pages.get(slug)!.tags).not.toContain('forgotten-preference')

    await switchTo(true)
    await nextSync()
    expect(held()).toEqual([])
    expect(activePrefsFrom(memory(), null)).toEqual([])
    expect(onBrain(slug)).toMatchObject({ rec: 'preference', status: 'retired' })
  })

  it('31 preference pages and more (let-go pages among them), switch off, three launches, switch on: nothing is rewritten and nothing held', async () => {
    const rules: MemoryEvent[] = []
    for (let i = 0; i < 36; i++) {
      const pref = {
        kind: 'duration-default' as const,
        match: `errand ${i}`,
        value: `${15 + (i % 4) * 15} min`,
        stated: `errand ${i} takes a while`,
      }
      rules.push({
        id: `p-${i}`,
        ts: WED.getTime() - 86_400_000 + i,
        kind: 'preference',
        dayKey: DAY,
        pref,
      })
      if (i % 4 === 3)
        rules.push({
          id: `p-${i}-let-go`,
          ts: WED.getTime() - 3_600_000 + i,
          kind: 'forgotten_pref',
          dayKey: DAY,
          pref: { ...pref, value: '', stated: '' },
        })
    }
    await boot(rules)
    await nextSync()
    await run(2_000)
    const prefPages = [...h.pages.entries()].filter(([, p]) => p.tags.includes('preference'))
    expect(prefPages.length).toBeGreaterThan(30)
    expect(brainRecordsStatus()?.waiting).toBe(0)

    /* the switch itself replays, as every launch after it does */
    h.writes.length = 0
    await switchTo(false)
    for (let launch = 0; launch < 3; launch++) await relaunch()
    expect(rulebookWrites()).toEqual([])

    await switchTo(true)
    await nextSync()
    expect(held()).toEqual([])
    expect(mewSaid(/leaving your brain's page/)).toEqual([])
    expect(brainRecordsStatus()?.waiting).toBe(0)
  })

  it('a page held by an earlier build is read again at the next launch, and healed', async () => {
    const { pref, slug } = await gymAtSeven()
    /* an older MEW wrote the rule over its record, and the reconcile of the
       build before this fix held the page */
    brainSide.put(slug, prefPage(pref.pref!).body!, tags('time-default'))
    const at = h.pages.get(slug)!.updatedAt
    const [key, landed] = [...h.base.entries()].find(([, b]) => b.slug === slug)!
    h.base.set(key, { ...landed, held: new Date(at).toISOString() })
    /* and later syncs moved the change feed's cursor past it, to a page the
       brain changed since (here mew/meta, written again), so a sweep from the
       cursor reads the gym page again only because it is held */
    vi.setSystemTime(at + 10 * 60_000)
    brainSide.meta('brain-one')
    const states = h.kv.get('brainSyncState') as Record<string, { cursor: string | null }>
    for (const state of Object.values(states))
      state.cursor = new Date(h.pages.get(META_SLUG)!.updatedAt).toISOString()

    await relaunch()
    await run(2_000)
    expect(held()).toEqual([])
    expect(onBrain(slug)).toMatchObject({
      rec: 'preference',
      status: 'active',
      event: { pref: { value: 'starts 07:00' } },
    })
  })
})

describe('task 108 (4548): a read that answers neither a page nor page_not_found', () => {
  /* MEW reads a rule's page before it writes it, so a page already there is
     not sent twice. A read that answers neither a page nor page_not_found
     never counts as the page being there: the rule's page goes, once */
  it('moved, switch off: a launch replay whose read of the record answers neither sends the record, once', async () => {
    await boot()
    await say('remember that rowing is always at 6am')
    const pref = newest('preference')
    await run(2_000)
    const slug = slugOf(pref)
    expect(onBrain(slug)).toMatchObject({ rec: 'preference', status: 'active' })
    await switchTo(false)
    /* the brain lost the page, and reads of it answer '{}' */
    h.pages.delete(slug)
    h.garbled.add(slug)
    h.writes.length = 0
    await relaunch()
    await run(2_000)
    expect(rulebookWrites()).toEqual([`put ${slug}`])
    expect(onBrain(slug)).toMatchObject({ rec: 'preference', status: 'active' })
    await relaunch()
    await run(2_000)
    expect(rulebookWrites()).toEqual([`put ${slug}`])
  })

  it('never moved, switch off: a launch replay whose read of the page answers neither sends the page, once', async () => {
    h.pages.delete(META_SLUG)
    setBrainRecords(false)
    const pref: PrefPayload = {
      kind: 'duration-default',
      match: 'pottery',
      value: '90 min',
      stated: 'pottery takes an hour and a half',
    }
    const rule: MemoryEvent = {
      id: 'p-pottery',
      ts: WED.getTime() - 60_000,
      kind: 'preference',
      dayKey: DAY,
      pref,
    }
    const slug = 'pref/duration-default-pottery'
    h.garbled.add(slug)
    await freshStore(useMew, {
      at: WED,
      blocks: [REVIEW] as never,
      memory: [rule],
      settings: {
        sustenance: 'off',
        brainEnabled: true,
        brainUrl: BRAIN,
        brainRecords: false,
      } as never,
      pristine,
    })
    await run(2_000)
    expect(rulebookWrites()).toEqual([`ingest ${slug}`])
    expect(h.pages.get(slug)?.body).toBe(prefPage(pref).body)
    await relaunch()
    await run(2_000)
    expect(rulebookWrites()).toEqual([`ingest ${slug}`])
  })
})

describe('MEMORY S6 fix (task 72): a page an older MEW wrote over a record', () => {
  /* a real rc1 device writes to a brain MEW has moved into: its page lands
     on the record's slug in the older format, and gbrain keeps the record's
     tags (they only add) */
  const gym = (value: string): PrefPayload => ({
    kind: 'time-default',
    match: 'gym',
    value,
    stated: `gym is always at ${value.slice(7)}`,
  })
  const told = (id: string, ts: number, value: string): MemoryEvent => ({
    id,
    ts,
    kind: 'preference',
    dayKey: DAY,
    pref: gym(value),
  })
  const SLUG = 'pref/time-default-gym'

  it('older than the rule this device holds, the rule here wins and is written', async () => {
    brainSide.put(
      SLUG,
      prefPage(gym('starts 08:00')).body!,
      tags('time-default'),
      WED.getTime() - 60_000
    )
    await boot([told('p-gym', WED.getTime() - 1_000, 'starts 09:00')])
    await nextSync()
    await run(2_000)

    expect(held()).toEqual([])
    expect(mewSaid(/leaving your brain's page/)).toEqual([])
    expect(activePrefsFrom(memory(), null)).toEqual([gym('starts 09:00')])
    expect(onBrain(SLUG)).toMatchObject({
      rec: 'preference',
      status: 'active',
      event: { pref: { value: 'starts 09:00' } },
    })
  })

  it("newer than the rule this device holds, the page's value is taken, with its receipt", async () => {
    brainSide.put(
      SLUG,
      prefPage(gym('starts 08:00')).body!,
      tags('time-default'),
      WED.getTime() - 1_000
    )
    await boot([told('p-gym', WED.getTime() - 60_000, 'starts 07:00')])
    await nextSync()
    await run(2_000)

    expect(held()).toEqual([])
    expect(mewSaid(/leaving your brain's page/)).toEqual([])
    expect(activePrefsFrom(memory(), null)).toEqual([gym('starts 08:00')])
    expect(mewSaid(/^From your brain/).map((m) => m.body)).toEqual([
      'From your brain: gym → starts 08:00. I plan with that from now on; say "undo that" to keep what I had.',
    ])
    /* and the page is rewritten in this build's format */
    expect(onBrain(SLUG)).toMatchObject({
      rec: 'preference',
      status: 'active',
      event: { pref: { value: 'starts 08:00' } },
    })
  })

  it('a "let go" page an older MEW wrote over what this device landed lets the rule go here', async () => {
    const { slug } = await gymAtSeven()
    brainSide.put(slug, forgottenPrefPage({ kind: 'time-default', match: 'gym' }).body!, [
      'mew',
      'forgotten-preference',
      'time-default',
    ])
    await nextSync()
    await run(2_000)

    expect(held()).toEqual([])
    expect(activePrefsFrom(memory(), null)).toEqual([])
    expect(onBrain(slug)).toMatchObject({ rec: 'preference', status: 'retired' })
  })
})

describe('MEMORY S6 fix (task 72): a brain MEW has not moved into, switch off', () => {
  beforeEach(() => {
    h.pages.delete(META_SLUG)
    setBrainRecords(false)
  })
  const bootOff = (memory: MemoryEvent[] = []) =>
    freshStore(useMew, {
      at: WED,
      blocks: [REVIEW] as never,
      memory,
      settings: {
        sustenance: 'off',
        brainEnabled: true,
        brainUrl: BRAIN,
        brainRecords: false,
      } as never,
      pristine,
    }).then(() => run(0))

  it('a rule told here reaches the brain as rc1 wrote it', async () => {
    await bootOff()
    await say('remember that gym is always at 6am')
    await run(0)
    const pref = newest('preference')
    expect(h.pages.get('pref/time-default-gym')?.body).toBe(prefPage(pref.pref!).body)
    expect(h.writes).toContain('ingest pref/time-default-gym')
  })

  it('M11: undo of a remember with the legacy mirror leaves the rule out of the rulebook', async () => {
    await bootOff()
    await say('remember that squash is always at 6am')
    await run(2_000)
    const pref = newest('preference')
    expect(pref.pref).toMatchObject({ match: 'squash', value: 'starts 06:00' })
    expect(h.pages.get('pref/time-default-squash')?.body).toBe(prefPage(pref.pref!).body)
    expect(rulebook()).toContain('squash starts 06:00')

    await say('undo that')
    expect(mewSaid(/took back the rule about squash/)).toHaveLength(1)
    await run(2_000)
    expect(rulebook().filter((r) => r.startsWith('squash'))).toEqual([])
    expect(h.pages.get('pref/time-default-squash')?.body).toBe(forgottenPrefPage(pref.pref!).body)
    await relaunch()
    await run(2_000)
    expect(rulebook().filter((r) => r.startsWith('squash'))).toEqual([])
  })

  /* task 86 (round 2, m2): the to-do tap with the legacy mirror */
  it('the to-do tap on an order said bare: the order kept before stands again, here and on its page', async () => {
    await bootOff()
    await say(EARLIER)
    await run(2_000)
    const earlier = newest('preference')
    await say(MISREAD)
    await run(2_000)
    expect(paperwork()).toEqual(['paperwork after taxes'])

    await todoTap()
    await run(2_000)
    expect(paperwork()).toEqual(['paperwork after partner time'])
    expect(h.pages.get('pref/ordering-paperwork')?.body).toBe(prefPage(earlier.pref!).body)
    await relaunch()
    await run(2_000)
    expect(paperwork()).toEqual(['paperwork after partner time'])
  })

  it('the to-do tap with no order kept before: the order goes, here and on its page, and stays gone at the next launch', async () => {
    await bootOff()
    await say(MISREAD)
    await run(2_000)
    const misread = newest('preference')
    expect(h.pages.get('pref/ordering-paperwork')?.body).toBe(prefPage(misread.pref!).body)

    await todoTap()
    await run(2_000)
    expect(paperwork()).toEqual([])
    expect(h.pages.get('pref/ordering-paperwork')?.body).toBe(forgottenPrefPage(misread.pref!).body)
    await relaunch()
    await run(2_000)
    expect(paperwork()).toEqual([])
  })

  it("M11: an undo the brain does not take stays, and the next launch lets the brain's copy go", async () => {
    await bootOff()
    await say('remember that rugby is always at 6am')
    await run(2_000)
    const pref = newest('preference')
    expect(h.pages.get('pref/time-default-rugby')?.body).toBe(prefPage(pref.pref!).body)

    h.down = true
    await say('undo that')
    await run(2_000)
    expect(rulebook().filter((r) => r.startsWith('rugby'))).toEqual([])
    expect(h.pages.get('pref/time-default-rugby')?.body).toBe(prefPage(pref.pref!).body)

    h.down = false
    await relaunch()
    await run(2_000)
    expect(rulebook().filter((r) => r.startsWith('rugby'))).toEqual([])
    expect(h.pages.get('pref/time-default-rugby')?.body).toBe(forgottenPrefPage(pref.pref!).body)
  })

  it("M11: undo of a remember that changed a rule only the brain held puts the brain's copy back", async () => {
    const earlier: PrefPayload = {
      kind: 'time-default',
      match: 'cycling',
      value: 'starts 07:00',
      stated: '',
    }
    /* another device told the brain */
    brainSide.put('pref/time-default-cycling', prefPage(earlier).body!, [
      'mew',
      'preference',
      'time-default',
    ])
    await bootOff()
    await run(2_000)
    expect(rulebook()).toContain('cycling starts 07:00')
    await say('remember that cycling is always at 6am')
    await run(2_000)
    expect(rulebook()).toContain('cycling starts 06:00')

    await say('undo that')
    await run(2_000)
    expect(rulebook().filter((r) => r.startsWith('cycling'))).toEqual(['cycling starts 07:00'])
    expect(h.pages.get('pref/time-default-cycling')?.body).toBe(prefPage(earlier).body)
  })

  it("the to-do tap puts back an order only the brain held, with the legacy mirror's page", async () => {
    const earlier: PrefPayload = {
      kind: 'ordering',
      match: 'paperwork',
      value: 'after partner time',
      stated: '',
    }
    brainSide.put('pref/ordering-paperwork', prefPage(earlier).body!, [
      'mew',
      'preference',
      'ordering',
    ])
    await bootOff()
    await run(2_000)
    expect(paperwork()).toEqual(['paperwork after partner time'])

    await say(MISREAD)
    await run(2_000)
    expect(paperwork()).toEqual(['paperwork after taxes'])

    await todoTap()
    await run(2_000)
    expect(paperwork()).toEqual(['paperwork after partner time'])
    expect(h.pages.get('pref/ordering-paperwork')?.body).toBe(prefPage(earlier).body)
  })

  it('M11: undo of a remember that changed a rule held here puts the brain back to it', async () => {
    await bootOff()
    await say('remember that climbing is always at 7am')
    const was = newest('preference').pref!
    await say('remember that climbing is always at 6am')
    await run(2_000)
    await say('undo that')
    await run(2_000)
    expect(rulebook().filter((r) => r.startsWith('climbing'))).toEqual(['climbing starts 07:00'])
    expect(h.pages.get('pref/time-default-climbing')?.body).toBe(prefPage(was).body)
  })

  it('M11: learn chip yes, undo, switch on: the rule stays out, no receipt, the page reads let go', async () => {
    await bootOff()
    await learnYes(STANDUP)
    expect(h.pages.get('rule/standup')?.body).toBe(learnedRulePage(STANDUP).body)

    await say('undo that')
    await run(2_000)
    expect(learned()).toEqual([])
    expect(h.pages.get('rule/standup')?.body).toBe(forgottenRulePage('standup').body)

    /* the first switch-on moves MEW in */
    await switchTo(true)
    await nextSync()
    expect(held()).toEqual([])
    expect(learned()).toEqual([])
    expect(mewSaid(/From your brain/)).toEqual([])
    expect(h.pages.get('rule/standup')?.body).not.toBe(learnedRulePage(STANDUP).body)
  })

  it('with more than 30 preference pages, a launch with nothing changed writes nothing', async () => {
    const rules: MemoryEvent[] = []
    for (let i = 0; i < 36; i++) {
      /* not the matches above: the replay's ledger lasts the session */
      const pref: PrefPayload = {
        kind: 'duration-default',
        match: `chore ${i}`,
        value: '30 min',
        stated: '',
      }
      rules.push({
        id: `p-${i}`,
        ts: WED.getTime() - 86_400_000 + i,
        kind: 'preference',
        dayKey: DAY,
        pref,
      })
      /* an earlier session sent every rule */
      brainSide.put(`pref/duration-default-chore-${i}`, prefPage(pref).body!, [
        'mew',
        'preference',
        'duration-default',
      ])
    }
    await bootOff(rules)
    await run(2_000)
    for (let launch = 0; launch < 2; launch++) await relaunch()
    expect(rulebookWrites()).toEqual([])
  })
})
