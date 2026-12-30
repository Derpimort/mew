/* The rehearsal's engine (src/state/__tests__/brainRehearsal.ts) on CI: the
   real store, restore and move, on the synthetic backup, against the
   in-memory brain (the pinned gbrain's behaviour as brain-migrate.test.ts
   fakes it). No Docker: the same engine runs live through
   scripts/rehearse-brain-move.mjs.

   It pins what the command depends on: the six checks pass on a sound
   move, a lost record fails the run by name, and every string the engine
   writes is in the command's vocabulary, so a real run's report is never
   withheld for a word the engine added. */

import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MemoryEvent } from '../../src/domain/types'
import { aiAdapterMock, desktopMock, notifyMock } from '../../src/state/__tests__/storeHarness'
import {
  desktopFakes,
  launchPort,
  memoryBrain,
  newWorld,
  rehearse,
  type Timing,
} from '../../src/state/__tests__/brainRehearsal'
import { MARKER, rehearsalBackup } from '../../src/state/__tests__/rehearsalFixture'
import { seed } from '../../src/domain/__tests__/seed2026_9'
import { parseRecord } from '../../src/adapters/brain/records'
import { renderReport, vetReport } from '../lib/rehearsalReport.mjs'

const h = vi.hoisted(() => ({
  world: null as ReturnType<typeof newWorld> | null,
  brain: null as ReturnType<typeof memoryBrain> | null,
}))
function world() {
  return (h.world ??= newWorld('http://rehearsal.invalid', 'rehearsal-token'))
}
function brain() {
  return (h.brain ??= memoryBrain())
}

vi.mock('../../src/adapters/desktop', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/adapters/desktop')>()),
  ...desktopMock(),
  ...desktopFakes(world),
}))
/* DIAGNOSTIC (task 185, removed once read): every page mark the outbox's
   ledger takes, and every page the brain is sent, for a day in probe.days,
   with the frames that asked for it */
const probe = vi.hoisted(() => {
  const days = new Set<string>()
  const log: string[] = []
  const frames = () =>
    (new Error().stack ?? '')
      .split('\n')
      .filter((l) => l.includes('/src/') && !l.includes('rehearse-brain-move-engine'))
      .slice(0, 8)
      .map((l) =>
        l
          .trim()
          .replace(/\(.*\/src\//, '(')
          .replace(/^at /, '')
      )
      .join(' < ')
  const hit = (how: string, where: string) => {
    for (const d of days) if (where.includes(d)) return log.push(`${how} ${where} :: ${frames()}`)
  }
  /* any array of marks among a call's arguments, or a `marks` field */
  const marks = (how: string, args: unknown[]) => {
    for (const a of args) {
      const rows = Array.isArray(a) ? a : (a as { marks?: unknown } | null)?.marks
      for (const r of Array.isArray(rows) ? rows : []) {
        const day = (r as { ref?: { day?: string } } | null)?.ref?.day
        if (day) hit(how, day)
      }
    }
  }
  return { days, log, hit, marks }
})
vi.mock('../../src/adapters/brain/syncStore', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/adapters/brain/syncStore')>()
  return {
    ...real,
    createDexieOutboxLedger: () =>
      new Proxy(real.createDexieOutboxLedger(), {
        get(target, key, receiver) {
          const v = Reflect.get(target, key, receiver)
          if (typeof v !== 'function') return v
          return (...args: unknown[]) => {
            const k = String(key)
            probe.marks(k, args)
            const at = k === 'putMemory' || k === 'deleteMemory' ? 1 : k === 'foldMemory' ? 2 : -1
            const fn = at < 0 ? undefined : (args[at] as (t: unknown) => unknown)
            if (typeof fn === 'function')
              args[at] = (t: unknown) => {
                const out = fn(t)
                probe.marks(`${k}.marksFor`, [out])
                return out
              }
            return v.apply(target, args)
          }
        },
      }),
  }
})
vi.mock('../../src/adapters/notify', () => notifyMock())
vi.mock('../../src/adapters/model/aiAdapter', () => aiAdapterMock())
vi.mock('../../src/adapters/brain/gbrainHttp', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/adapters/brain/gbrainHttp')>()),
  createGbrainHttp: (cfg: { enabled: () => boolean }) => {
    const port = launchPort(world(), (enabled) => brain().port(enabled), cfg.enabled)
    /* DIAGNOSTIC (task 185): a page sent for a day in probe.days */
    return new Proxy(port, {
      get(target, key, receiver) {
        const v = Reflect.get(target, key, receiver)
        if ((key !== 'putRecord' && key !== 'ingest') || typeof v !== 'function') return v
        return (page: { slug: string }) => {
          probe.hit(String(key), page.slug)
          return v.call(target, page)
        }
      },
    })
  },
}))

/* the in-memory brain answers at once, so a launch settles fast */
const FAST: Timing = { quietMs: 300, moveCapMs: 60_000, launchCapMs: 30_000 }

beforeEach(async () => {
  /* a fresh machine for each run: no profile, no brain */
  h.world = null
  h.brain = null
  await new Promise<void>((done) => {
    const req = indexedDB.deleteDatabase('mew')
    req.onsuccess = req.onerror = req.onblocked = () => done()
  })
})

const run = (fault = '', prefs = 0, more: MemoryEvent[] = []) => {
  const backup = rehearsalBackup({ prefs })
  backup.memory.push(...more)
  return rehearse(
    JSON.stringify(backup),
    world(),
    brain().port(() => true),
    {
      timing: FAST,
      fault,
      losePage: (slug) => brain().drop(slug),
    }
  )
}

describe('the rehearsal engine, on the in-memory brain', () => {
  it('every check passes on a sound move, in the vocabulary, with no record text', async () => {
    const report = await run()
    const verdicts = Object.fromEntries(report.checks.map((c) => [c.name, c.verdict]))
    expect(report.stoppedAt).toBeUndefined()
    expect(verdicts).toEqual({
      'local-copy-kept': 'PASS',
      'brain-pages-match': 'PASS',
      'second-launch-quiet': 'PASS',
      'switch-off-and-on': 'PASS',
      'restore-merges': 'PASS',
      'move-receipts': 'PASS',
    })
    expect(report.verdict).toBe('PASS')
    expect(report.load.verdict).toBe('PASS')

    /* what it measured, in counts: every row kept, one page per rule */
    const [one, two, three] = report.checks
    expect(one.counts).toMatchObject({ missing: 0, changed: 0, added: 0, stampDevices: 1 })
    expect(one.counts.stamped).toBe(report.backup.rows)
    expect(two.counts).toMatchObject({ meta: 1, rulesDoubled: 0, weeksTotalsDiffer: 0 })
    /* five preferences (one let go), two learned rules, one dismissed */
    expect(two.counts.rules).toBe(8)
    expect(three.counts.writes).toBe(0)
    expect(report.move.safetyCopyFirst).toBe(1)
    expect(report.checks[5].receipts).toEqual({ 'moved-in': 1 })

    /* the command shows it as it is: every word allowed, no marker */
    expect(vetReport(report)).not.toBeNull()
    expect(JSON.stringify(report)).not.toContain(MARKER)
    expect(renderReport(report).join('\n')).not.toContain(MARKER)
  }, 120_000)

  it('a record lost after the move fails the run, naming the check', async () => {
    const report = await run('lose-one-record')
    expect(report.verdict).toBe('FAIL')
    expect(report.fault).toBe('lose-one-record')
    expect(report.failed).toContain('local-copy-kept')
    const one = report.checks.find((c) => c.name === 'local-copy-kept')!
    expect(one.counts.missing).toBe(1)
    /* the day it went missing is named by its date */
    expect(Object.values(one.days ?? {}).some((d) => d.missing === 1)).toBe(true)
    expect(vetReport(report)).not.toBeNull()
    expect(renderReport(report)).toContain('failed: ' + report.failed.join(', '))
  }, 120_000)

  it('a day page lost in the brain after the move fails the brain check, naming the day', async () => {
    const report = await run('lose-one-page')
    expect(report.verdict).toBe('FAIL')
    expect(report.fault).toBe('lose-one-page')
    expect(report.failed).toContain('brain-pages-match')
    const two = report.checks.find((c) => c.name === 'brain-pages-match')!
    expect(Object.values(two.days ?? {}).some((d) => (d.missing ?? 0) > 0)).toBe(true)
    /* the local copy still holds every row */
    expect(report.checks[0].verdict).toBe('PASS')
    expect(vetReport(report)).not.toBeNull()
  }, 120_000)

  /* Found by this case: an S6 fault (notes 3366, 3340), fixed by task 72.
     With more than 30 preference pages and the switch off, the older replay
     rewrote rule pages the listing left out in the rc1 format, and on again
     left them unreadable (before the fix: checks 4 and 5 failed, 8 pages
     each). Task 72 flipped it to all six checks PASS. */
  it('task 72: a profile with more than 30 preference pages passes every check', async () => {
    /* the brain lists at most 30 preference pages (let-go ones too); with the
       switch off the older replay reads that list */
    const report = await run('', 36)
    expect(report.backupKinds.preference).toBeGreaterThan(30)
    const failed = report.checks.filter((c) => c.verdict !== 'PASS')
    expect(failed.map((c) => ({ name: c.name, counts: c.counts }))).toEqual([])
    expect(report.verdict).toBe('PASS')
  }, 120_000)

  /* Task 185: the owner's copy run reads a profile 2026.9.0 made, which
     holds the sample history that build's seed wrote (plain ids, so DS-1's
     mark misses it). Every check passes with it held here: the backup's
     rows come back marked, the brain holds none of them, and the move says
     so in its own line. */
  it("task 185: a backup holding 2026.9.0's sample history passes every check, that history kept here", async () => {
    const sample = seed(new Date(2026, 8, 18, 14, 10)).memory
    for (const e of sample) probe.days.add(e.dayKey)
    const report = await run('', 0, sample)
    /* the brain holds no sample row on any page, and no page for a day the
       sample alone fills */
    const held = [...brain().pages.entries()].filter(([, p]) => p.deletedAt === null)
    expect(sample.filter((e) => held.some(([, p]) => p.body.includes(e.id))).length).toBe(0)
    const days = [...new Set(sample.map((e) => e.dayKey))]
    const onSampleDays = held.flatMap(([slug, p]) => {
      const day = days.find((d) => slug.includes(d))
      if (!day) return []
      const r = parseRecord(p.body)
      return [{ day, rows: r && 'events' in r ? r.events.length : -1 }]
    })
    /* DIAGNOSTIC: the first marks and sends for a sample-only day, and who
       asked */
    expect([...new Set(probe.log)].slice(0, 10)).toEqual([])
    expect(onSampleDays).toEqual([])
    const failed = report.checks.filter((c) => c.verdict !== 'PASS')
    expect(failed.map((c) => ({ name: c.name, counts: c.counts }))).toEqual([])
    expect(report.verdict).toBe('PASS')
    expect(report.load.verdict).toBe('PASS')
    const [one, two, , , five, six] = report.checks
    /* marked once, by the restore's own start pass or, when that had not
       ended as the load was read, by the move's start */
    expect(report.load.counts.sampleMarked + one.counts.sampleMarked).toBe(sample.length)
    expect(one.counts.changed).toBe(0)
    expect(two.counts.onDevice).toBe(sample.length)
    expect(five.counts.backupRowsChanged).toBe(0)
    expect(six.receipts).toEqual({ 'moved-in': 1, 'sample-kept': 1 })
    expect(vetReport(report)).not.toBeNull()
  }, 120_000)
})
