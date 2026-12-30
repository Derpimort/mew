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
vi.mock('../../src/adapters/notify', () => notifyMock())
vi.mock('../../src/adapters/model/aiAdapter', () => aiAdapterMock())
vi.mock('../../src/adapters/brain/gbrainHttp', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/adapters/brain/gbrainHttp')>()),
  createGbrainHttp: (cfg: { enabled: () => boolean }) =>
    launchPort(world(), (enabled) => brain().port(enabled), cfg.enabled),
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

const run = (fault = '', prefs = 0) =>
  rehearse(
    JSON.stringify(rehearsalBackup({ prefs })),
    world(),
    brain().port(() => true),
    {
      timing: FAST,
      fault,
      losePage: (slug) => brain().drop(slug),
    }
  )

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

  /* Found by this case: an S6 fault (notes 3366, 3340). With more than 30
     preference pages and the switch off, the older replay rewrites rule
     pages the listing leaves out in the rc1 format, and on again leaves them
     unreadable. Pinned as it fails today (ruling 3504): checks 4 and 5, 8
     pages each. Task 72 flips it to all six checks PASS. */
  it('task 72: a profile with more than 30 preference pages passes every check', async () => {
    /* the brain lists at most 30 preference pages (let-go ones too); with the
       switch off the older replay reads that list */
    const report = await run('', 36)
    expect(report.backupKinds.preference).toBeGreaterThan(30)
    expect(report.verdict).toBe('FAIL')
    const failed = report.checks.filter((c) => c.verdict !== 'PASS')
    expect(failed.map((c) => c.name)).toEqual(['switch-off-and-on', 'restore-merges'])
    expect(failed[0].counts.pagesChangedWhileOff).toBe(8)
    expect(failed[1].counts.brainUnread).toBe(8)
    expect(failed[1].counts.brainRulesMissing).toBe(8)
  }, 120_000)
})
