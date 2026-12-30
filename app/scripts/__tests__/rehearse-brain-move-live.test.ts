/* The rehearsal command, run for real: a throwaway pinned gbrain in Docker,
   the synthetic backup (src/state/__tests__/rehearsalFixture.ts), and the engine.
   Env-gated, so CI never needs Docker:

     MEW_REHEARSAL_LIVE=1 [MEW_REHEARSAL_IMAGE=<gbrain image>] \
       npx vitest run rehearse-brain-move-live

   It proves what the command promises about the data it is given:
   - privacy: nothing it prints or writes holds the fixture's marker text;
   - read-only: the backup's hash is the same before and after;
   - it leaves nothing: the brain's container and the throwaway profile are
     gone at the end, also when a check fails;
   - a lost record fails the run, named: the stand-in fault loses one local
     row after the move, and the command exits 1 naming the check. */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MARKER, rehearsalBackup } from '../../src/state/__tests__/rehearsalFixture'

const LIVE = process.env.MEW_REHEARSAL_LIVE === '1'
const SCRIPT = fileURLToPath(new URL('../rehearse-brain-move.mjs', import.meta.url))

describe.skipIf(!LIVE)('the rehearsal command, on a throwaway brain', () => {
  /* made when the suite runs, never while a skipped suite is collected */
  let dir = ''
  let backup = ''
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'mew-rehearsal-live-'))
    backup = join(dir, 'backup.json')
    writeFileSync(backup, JSON.stringify(rehearsalBackup(), null, 2))
  })
  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true })
  })
  const hash = () => createHash('sha256').update(readFileSync(backup)).digest('hex')

  const rehearse = (runId: string, ...extra: string[]) => {
    const report = join(dir, `report-${runId}.json`)
    const image = process.env.MEW_REHEARSAL_IMAGE
    const r = spawnSync(
      process.execPath,
      [
        SCRIPT,
        '--backup',
        backup,
        '--report',
        report,
        '--run-id',
        runId,
        ...(image ? ['--image', image] : []),
        ...extra,
      ],
      { encoding: 'utf8', timeout: 50 * 60_000 }
    )
    const text = readFileSync(report, 'utf8')
    return { status: r.status, out: `${r.stdout}\n${r.stderr}`, text, report: JSON.parse(text) }
  }
  /* what the run left: its container, and its temp folder */
  const leftovers = (runId: string) => {
    const ps = spawnSync(
      'docker',
      ['ps', '-a', '-q', '--filter', `name=^/mew-rehearsal-${runId}$`],
      {
        encoding: 'utf8',
        timeout: 60_000,
      }
    )
    return {
      listed: ps.status === 0,
      containers: (ps.stdout ?? '').trim(),
      temps: readdirSync(tmpdir()).filter((f) => f.startsWith(`mew-rehearsal-${runId}-`)),
    }
  }

  it(
    'every check passes; it shows and writes no record text, reads the backup only, and leaves nothing',
    () => {
      const before = hash()
      const run = rehearse('livepass')
      console.log(run.out)
      expect(run.report.verdict).toBe('PASS')
      expect(run.status).toBe(0)
      expect(run.report.checks.map((c: { verdict: string }) => c.verdict)).toEqual(
        Array(6).fill('PASS')
      )
      /* privacy: no marker in what it printed or wrote */
      expect(run.out).not.toContain(MARKER)
      expect(run.text).not.toContain(MARKER)
      /* read-only, and nothing left */
      expect(hash()).toBe(before)
      expect(run.report.readOnly).toEqual({ backupUnchanged: true })
      expect(leftovers('livepass')).toEqual({ listed: true, containers: '', temps: [] })
    },
    55 * 60_000
  )

  it(
    'a record lost after the move fails the run, names the check, and still leaves nothing',
    () => {
      const before = hash()
      const run = rehearse('livefault', '--stand-in-fault', 'lose-one-record')
      console.log(run.out)
      expect(run.status).toBe(1)
      expect(run.report.verdict).toBe('FAIL')
      expect(run.report.fault).toBe('lose-one-record')
      expect(run.report.failed).toContain('local-copy-kept')
      expect(run.out).toContain('check 1 local-copy-kept FAIL')
      expect(run.out).toContain('failed: local-copy-kept')
      expect(run.out).not.toContain(MARKER)
      expect(run.text).not.toContain(MARKER)
      expect(hash()).toBe(before)
      expect(leftovers('livefault')).toEqual({ listed: true, containers: '', temps: [] })
    },
    55 * 60_000
  )
})
