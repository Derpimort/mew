/* PERF 9 (task 122): the outbox's day loop groups memory, marks and pages by
   day once per pass. The guard: the loop as it was (each day read all
   memory, all marks and all pages, and the store's merge read all memory
   twice and made a Set of every other id) and the loop as it is, run on one
   synthetic year, RAW and FOLDED, give the same merges in the same order, the
   same pages marked to send, and the same memory after. Fixtures are
   synthetic: a fixed seed, neutral titles, two made-up devices. */

import { describe, expect, it } from 'vitest'
import { mergedEvents, type EventMark, type MemRecord } from '../../adapters/brain/records'
import { slugOfRef } from '../../adapters/brain/recordRender'
import { consolidate, isDayEvent } from '../../domain/memory'
import type { PageRef } from '../../domain/memorySync'
import { isSeedRow, SEED_ROW } from '../../domain/seedRow'
import type { MemoryEvent, MemoryKind } from '../../domain/types'
import { indexDays, mergeDays, type DayPass } from '../brainOutbox'
import { mergedSlice, type DaySlice } from '../brainSync'

const ME = 'device-a'
const OTHER = 'device-b'
const TODAY = new Date(2026, 11, 29, 12, 0)

/* ── the loop as it was (33e72d7), word for word but for its inputs ── */

async function daysAsTheyWere(pass: DayPass): Promise<boolean> {
  const { remote, readable, marks, device, queued } = pass
  const deps = { memory: pass.memory, mergeEvents: pass.merge }
  let changed = false
  const days = new Set<string>([
    ...remote.flatMap((record) => (record.rec === 'events' ? [record.period] : [])),
    ...deps
      .memory()
      .filter(isDayEvent)
      .map((event) => event.dayKey),
    ...marks.map((mark) => mark.day),
  ])
  for (const day of days) {
    const local: MemRecord = {
      rec: 'events',
      period: day,
      by: device,
      events: deps.memory().filter((event) => isDayEvent(event) && event.dayKey === day),
      marks: marks.filter((mark) => mark.day === day),
    }
    const events = mergedEvents([
      ...readable.filter((record) => record.rec === 'events' && record.period === day),
      local,
    ])
    changed = (await deps.mergeEvents?.(day, events)) === true || changed
    const own = remote.find(
      (record) => record.rec === 'events' && record.period === day && record.by === device
    )
    const ownIds = new Set(own?.rec === 'events' ? own.events.map((event) => event.id) : [])
    const ref: PageRef = { rec: 'events', day }
    const slug = slugOfRef(ref, device)
    if (
      !queued.has(slug) &&
      events.some((event) => event.by === device && !ownIds.has(event.id) && !isSeedRow(event))
    )
      await pass.mark(slug, ref)
  }
  return changed
}

/* ── the store's side: as it was, and as it is (mergedSlice) ── */

interface Run {
  memory: MemoryEvent[]
  /** every merge, write, delete and mark, in order */
  log: string[]
  /** merges that read the outbox's slice rather than all memory */
  sliced: number
  merges: number
}
const ids = (events: readonly MemoryEvent[]) => events.map((event) => event.id).join(',')
const storage = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function mergeAsItWas(run: Run) {
  return async (day: string, merged: MemoryEvent[]) => {
    run.merges++
    const inDay = (event: MemoryEvent) => isDayEvent(event) && event.dayKey === day
    const current = run.memory
    const elsewhere = new Set(current.filter((event) => !inDay(event)).map((event) => event.id))
    const events = merged.filter((event) => inDay(event) && !elsewhere.has(event.id))
    const before = current.filter(inDay)
    if (
      before.length === events.length &&
      before.every((event, i) => JSON.stringify(event) === JSON.stringify(events[i]))
    )
      return false
    run.memory = [...current.filter((event) => !inDay(event)), ...events]
    run.log.push(`put ${day}: ${JSON.stringify(events)}`)
    await storage()
    const kept = new Set(events.map((event) => event.id))
    const removed = before.filter((event) => !kept.has(event.id)).map((event) => event.id)
    if (removed.length) {
      run.log.push(`delete ${removed.join(',')}`)
      await storage()
    }
    return true
  }
}

/* store.ts mergeInto, with the memory held here */
function mergeAsItIs(run: Run) {
  return async (day: string, merged: MemoryEvent[], slice?: DaySlice) => {
    run.merges++
    if (slice?.of === run.memory) run.sliced++
    const inDay = (event: MemoryEvent) => isDayEvent(event) && event.dayKey === day
    const current = run.memory
    const next = mergedSlice(current, inDay, merged, slice)
    if (!next) return false
    run.memory = [...current.filter((event) => !inDay(event)), ...next.events]
    run.log.push(`put ${day}: ${JSON.stringify(next.events)}`)
    await storage()
    const kept = new Set(next.events.map((event) => event.id))
    const removed = next.before.filter((event) => !kept.has(event.id)).map((event) => event.id)
    if (removed.length) {
      run.log.push(`delete ${removed.join(',')}`)
      await storage()
    }
    return run.memory
  }
}

function mergeBeforeIndex(run: Run) {
  const merge = mergeAsItIs(run)
  return async (day: string, merged: MemoryEvent[], slice?: DaySlice) =>
    (await merge(day, merged, slice)) !== false
}

/* ── one synthetic year ── */

function seeded(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const keyOf = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/* about 55 a day, as the read's year: nudge outcomes most, then completions */
const KINDS: [MemoryKind, number][] = [
  ['nudge_outcome', 36],
  ['completed', 11],
  ['drift', 3],
  ['interruption', 2],
  ['rolled', 2],
  ['rest_kept', 1],
]

interface Year {
  memory: MemoryEvent[]
  remote: MemRecord[]
  marks: EventMark[]
  queued: Set<string>
}

function year(shape: 'raw' | 'folded'): Year {
  const rand = seeded(122)
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]
  let memory: MemoryEvent[] = []
  const days: string[] = []
  for (let i = 364; i >= 0; i--) {
    const at = new Date(TODAY)
    at.setDate(at.getDate() - i)
    days.push(keyOf(at))
  }
  let n = 0
  for (const day of days) {
    const [y, m, d] = day.split('-').map(Number)
    const midnight = new Date(y, m - 1, d).getTime()
    const today: MemoryEvent[] = []
    for (const [kind, count] of KINDS)
      for (let k = 0; k < count; k++) {
        const startMin = 420 + Math.floor(rand() * 840)
        today.push({
          id: `ev-${(n++).toString(36)}`,
          ts: midnight + startMin * 60_000,
          kind,
          dayKey: day,
          by: rand() < 0.9 ? ME : OTHER,
          title: pick(['Draft notes', 'Review a deck', 'Walk', 'Reading', 'Inbox pass']),
          startMin,
          endMin: startMin + 30,
          ...(kind === 'nudge_outcome'
            ? { outcome: pick(['accepted', 'declined', 'ignored'] as const) }
            : {}),
        })
      }
    /* logged as the day went, so the day reads as the merge orders it */
    memory.push(...today.sort((p, q) => p.ts - q.ts || p.id.localeCompare(q.id)))
  }
  /* the rulebook: rows of no day; one reuses a day event's id */
  for (let k = 0; k < 40; k++)
    memory.push({
      id: k === 0 ? 'ev-5' : `rule-${k}`,
      ts: TODAY.getTime() - k,
      kind: k % 4 ? 'preference' : 'learned_rule',
      dayKey: days[k],
      by: ME,
    })
  /* one id on two days (an old import), and the demo week's rows */
  memory.push({ ...memory[100], dayKey: days[200], ts: memory[100].ts + 1 })
  for (let k = 0; k < 6; k++)
    memory.push({
      id: `${SEED_ROW}${k}`,
      ts: TODAY.getTime() - 3_600_000 * k,
      kind: 'completed',
      dayKey: days[364 - (k % 3)],
      by: ME,
    })

  let marks: EventMark[] = []
  if (shape === 'folded') {
    const folded = consolidate(memory, TODAY, () => `sum-${(n++).toString(36)}`, ME)
    const gone = new Set(folded.removedIds)
    marks = memory
      .filter((event) => gone.has(event.id) && isDayEvent(event))
      .map((event) => ({ id: event.id, day: event.dayKey, by: ME, revision: 1, state: 'removed' }))
    memory = [...folded.kept, ...folded.summaries]
  }

  /* what the brain holds: this device's page of each day as it last sent it,
     and the other device's pages */
  const remote: MemRecord[] = []
  const queued = new Set<string>()
  days.forEach((day, i) => {
    const mine = memory.filter((e) => isDayEvent(e) && e.dayKey === day && e.by === ME)
    const theirs = memory.filter((e) => isDayEvent(e) && e.dayKey === day && e.by === OTHER)
    const dayMarks = marks.filter((mark) => mark.day === day)
    /* most days landed whole; some lack a row (sent again), a few were never sent */
    if (i % 41 !== 7)
      remote.push({
        rec: 'events',
        period: day,
        by: ME,
        events: i % 17 === 3 ? mine.slice(1) : mine,
        marks: dayMarks,
      })
    const extra: MemoryEvent[] = []
    /* the other device: a row this one never had, an edit of one it has,
       and on some days a mark that removes or restores a row */
    if (i % 9 === 0)
      extra.push({
        id: `new-${i}`,
        ts: Date.parse(`${day}T10:00:00`),
        kind: 'completed',
        dayKey: day,
        by: OTHER,
        title: 'Reading',
      })
    const edited = i % 13 === 0 && theirs[0] ? [{ ...theirs[0], title: 'Inbox pass, edited' }] : []
    const otherMarks: EventMark[] = []
    if (i % 23 === 0 && mine[1])
      otherMarks.push({ id: mine[1].id, day, by: OTHER, revision: 2, state: 'removed' })
    if (i % 29 === 0)
      otherMarks.push({
        id: `back-${i}`,
        day,
        by: OTHER,
        revision: 1,
        state: 'restored',
        event: {
          id: `back-${i}`,
          ts: Date.parse(`${day}T11:00:00`),
          kind: 'drift',
          dayKey: day,
          by: OTHER,
        },
      })
    if (theirs.length || extra.length || otherMarks.length)
      remote.push({
        rec: 'events',
        period: day,
        by: OTHER,
        events: [...edited, ...theirs.slice(edited.length), ...extra],
        marks: otherMarks,
      })
    if (i % 31 === 5) queued.add(slugOfRef({ rec: 'events', day }, ME))
  })
  /* a page of a day this device holds nothing of */
  remote.push({
    rec: 'events',
    period: '2025-06-01',
    by: OTHER,
    events: [
      { id: 'far-1', ts: Date.parse('2025-06-01T09:00:00'), kind: 'drift', dayKey: '2025-06-01' },
    ],
  })
  return { memory, remote, marks, queued }
}

/** One pass of a loop over a copy of the year. `owner` writes in the middle
    of the pass when it is given (a log of the owner's while a merge waits on
    storage), at the merge it names. */
async function pass(
  loop: (pass: DayPass) => Promise<boolean>,
  merge: (run: Run) => DayPass['merge'],
  y: Year,
  owner?: { at: number; write: (memory: MemoryEvent[]) => MemoryEvent[] },
  batch = false
) {
  const run: Run = { memory: [...y.memory], log: [], sliced: 0, merges: 0 }
  const merging = merge(run)!
  const changed = await loop({
    memory: () => run.memory,
    remote: y.remote,
    readable: y.remote,
    marks: y.marks,
    device: ME,
    queued: y.queued,
    merge: async (day, events, slice) => {
      const out = await merging(day, events, slice)
      if (owner && run.merges === owner.at) run.memory = owner.write(run.memory)
      return out
    },
    mark: async (slug) => {
      run.log.push(`mark ${slug}`)
      await storage()
    },
    flush: batch ? async () => {} : undefined,
    live: () => true,
  })
  return { changed, ...run }
}

describe('PERF 9: the day loop reads memory, marks and pages by day once per pass', () => {
  for (const shape of ['raw', 'folded'] as const)
    it(`gives the same merges, marks and memory as reading all of them per day (${shape} year)`, async () => {
      const y = year(shape)
      const was = await pass(daysAsTheyWere, mergeAsItWas, y)
      const is = await pass(mergeDays, mergeAsItIs, y)
      /* the year exercises every branch: merges that change a day and
         delete from it, pages marked to send, and days that stay */
      expect(was.log.filter((line) => line.startsWith('put')).length).toBeGreaterThan(20)
      expect(was.log.filter((line) => line.startsWith('delete')).length).toBeGreaterThan(1)
      expect(was.log.filter((line) => line.startsWith('mark')).length).toBeGreaterThan(1)
      expect(was.merges).toBeGreaterThan(360)
      expect(is.changed).toBe(was.changed)
      expect(is.merges).toBe(was.merges)
      expect(is.log).toEqual(was.log)
      expect(ids(is.memory)).toBe(ids(was.memory))
      expect(JSON.stringify(is.memory) === JSON.stringify(was.memory)).toBe(true)
      /* and the store read each day from the slice, never all memory */
      expect(is.sliced).toBe(is.merges)
    }, 60_000)

  it('a write of the owner during the pass is read as it was: the index is made again', async () => {
    const y = year('folded')
    const lastDay = y.memory.filter(isDayEvent).at(-1)!.dayKey
    const owner = {
      at: 50,
      /* a completion logged on the last day while a merge waited on storage */
      write: (memory: MemoryEvent[]) => [
        ...memory,
        {
          id: 'owner-late',
          ts: Date.parse(`${lastDay}T16:00:00`),
          kind: 'completed' as const,
          dayKey: lastDay,
          by: ME,
          title: 'Walk',
        },
      ],
    }
    const was = await pass(daysAsTheyWere, mergeAsItWas, y, owner)
    const is = await pass(mergeDays, mergeAsItIs, y, owner)
    expect(was.memory.some((event) => event.id === 'owner-late')).toBe(true)
    expect(is.log).toEqual(was.log)
    expect(JSON.stringify(is.memory) === JSON.stringify(was.memory)).toBe(true)
  }, 60_000)

  it('a pass over a year is no one long task: the page gets a turn between days', async () => {
    const y = year('raw')
    /* nothing to merge and nothing to mark: only the loop's own work */
    const quiet = (loop: (pass: DayPass) => Promise<boolean>) => {
      let turned = false
      setTimeout(() => (turned = true), 0)
      return loop({
        memory: () => y.memory,
        remote: y.remote,
        readable: y.remote,
        marks: y.marks,
        device: ME,
        queued: new Set(),
        merge: async () => false,
        mark: async () => {},
        live: () => true,
      }).then(() => turned)
    }
    expect(await quiet(daysAsTheyWere)).toBe(false)
    expect(await quiet(mergeDays)).toBe(true)
  }, 60_000)

  it('a merged array patches its day in the index instead of rebuilding the whole memory', async () => {
    const days = ['2026-12-27', '2026-12-28', '2026-12-29']
    let reads = 0
    const initial = new Proxy(
      days.map((dayKey, i) => ({
        id: `ev-${i}`,
        ts: i,
        kind: 'completed' as const,
        dayKey,
        by: ME,
      })),
      {
        get(target, property, receiver) {
          if (property === Symbol.iterator) reads++
          return Reflect.get(target, property, receiver)
        },
      }
    )
    let current: readonly MemoryEvent[] = initial
    const changed = await mergeDays({
      memory: () => current,
      remote: [],
      readable: [],
      marks: [],
      device: ME,
      queued: new Set(),
      merge: async (day, events) => {
        current = [
          ...current.filter((event) => !isDayEvent(event) || event.dayKey !== day),
          ...events,
        ]
        return current
      },
      flush: async () => {},
      mark: async () => {},
      live: () => true,
    } as DayPass & { flush?: () => Promise<void> })
    expect(changed).toBe(true)
    expect(reads, 'one index for the pass, then day patches').toBe(1)
  })

  it('a turn of 32 changed days commits one store update and one write before its marks', async () => {
    const days = Array.from({ length: 32 }, (_, i) => keyOf(new Date(2026, 10, i + 1)))
    let current: MemoryEvent[] = days.map((dayKey, i) => ({
      id: `turn-${i}`,
      ts: i,
      kind: 'completed',
      dayKey,
      by: ME,
    }))
    let updates = 0
    let writes = 0
    const log: string[] = []
    await mergeDays({
      memory: () => current,
      remote: [],
      readable: [],
      marks: [],
      device: ME,
      queued: new Set(),
      merge: async (day, events) => {
        current = [
          ...current.filter((event) => !isDayEvent(event) || event.dayKey !== day),
          ...events,
        ]
        return current
      },
      flush: async () => {
        updates++
        writes++
        log.push('commit')
      },
      mark: async (slug) => {
        log.push(`mark ${slug}`)
      },
      live: () => true,
    } as DayPass & { flush?: () => Promise<void> })
    expect(updates).toBe(1)
    expect(writes).toBe(1)
    expect(log[0], 'the turn commits before its marks').toBe('commit')
    expect(log.filter((line) => line.startsWith('mark '))).toHaveLength(32)
  })

  it('bench: before and after patching the day index on a 20,000-event year', async () => {
    const y = year('raw')
    const before = performance.now()
    await pass(mergeDays, mergeBeforeIndex, y)
    const beforeMs = performance.now() - before
    const after = performance.now()
    await pass(mergeDays, mergeAsItIs, y, undefined, true)
    const afterMs = performance.now() - after
    console.table([
      { pass: 'before: rebuild per changed day', milliseconds: Math.round(beforeMs) },
      { pass: 'after: patch the changed day', milliseconds: Math.round(afterMs) },
    ])
    expect(y.memory.length).toBeGreaterThan(20_000)
  }, 60_000)

  it('a slice is read only while the store holds the memory it was made from', () => {
    const memory: MemoryEvent[] = [
      { id: 'a', ts: 1, kind: 'completed', dayKey: '2026-12-28', by: ME },
      { id: 'b', ts: 2, kind: 'completed', dayKey: '2026-12-29', by: ME },
    ]
    const slice = indexDays(memory).slice('2026-12-29')
    const inDay = (event: MemoryEvent) => isDayEvent(event) && event.dayKey === '2026-12-29'
    const merged = [memory[1], { ...memory[0], dayKey: '2026-12-29' }]
    /* 'a' is held on another day: the day does not take it */
    expect(mergedSlice(memory, inDay, merged, slice)).toBeUndefined()
    /* a store that moved on since: its own memory is read, not the slice */
    const moved = [...memory, { id: 'c', ts: 3, kind: 'completed' as const, dayKey: '2026-12-29' }]
    expect(mergedSlice(moved, inDay, [memory[1]], slice)).toEqual({
      events: [memory[1]],
      before: [memory[1], moved[2]],
    })
  })

  /* review nit: where an id is held is marked outside the string domain, so
     no day key passes for "a row of another kind" or "more than one place"
     (the reader admits only dated slugs today; the index does not rely on it) */
  it('no day key passes for a mark of where an id is held', () => {
    const memory: MemoryEvent[] = [
      { id: 'rule', ts: 1, kind: 'preference', dayKey: '2026-12-01' },
      { id: 'twice', ts: 2, kind: 'completed', dayKey: '2026-12-28', by: ME },
      { id: 'twice', ts: 3, kind: 'completed', dayKey: '2026-12-29', by: ME },
    ]
    const index = indexDays(memory)
    for (const day of ['\u0000', '\u0001', '', 'null', '2026-12-28', '2026-12-29'])
      for (const id of ['rule', 'twice'])
        expect(index.slice(day).elsewhere(id), `${JSON.stringify(day)} ${id}`).toBe(true)
    expect(index.slice('2026-12-29').elsewhere('never')).toBe(false)
  })
})
