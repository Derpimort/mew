/* The rehearsal command's own rules, without Docker (CI runs these): the
   report's vocabulary, the console lines, the synthetic fixture, and the
   usage errors that stop the command before it touches anything. The run
   against a real throwaway brain is rehearse-brain-move-live.test.ts. */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  linkSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { PAGE_OF } from '../../src/domain/memorySync'
import { MARKER, rehearsalBackup } from '../../src/state/__tests__/rehearsalFixture'
import {
  CHECKS,
  KINDS,
  allowed,
  failedReport,
  renderReport,
  vetReport,
} from '../lib/rehearsalReport.mjs'
import { sameFile } from '../rehearse-brain-move.mjs'

const SCRIPT = fileURLToPath(new URL('../rehearse-brain-move.mjs', import.meta.url))

/** a report as the engine writes it, with every section filled */
function sample() {
  return {
    rehearsal: 1,
    verdict: 'FAIL',
    ranOn: '2026-12-29',
    backup: { rows: 60, days: 8, weeks: 7, rowsWithOrigin: 0, blocks: 3, chatDigests: 1 },
    backupKinds: { completed: 16, preference: 5, weekly_summary: 2 },
    load: { verdict: 'PASS', counts: { rows: 60, missing: 0, changed: 0, added: 0 } },
    move: { settled: 1, pagesWritten: 20, safetyCopies: 1, safetyCopyFirst: 1 },
    checks: [
      {
        check: 1,
        name: 'local-copy-kept',
        verdict: 'FAIL',
        counts: { rows: 60, missing: 1, changed: 0, added: 0, stamped: 59 },
        byKind: { completed: { before: 16, after: 15, missing: 1 } },
        days: { '2026-11-03': { before: 4, after: 3, missing: 1 } },
      },
      {
        check: 2,
        name: 'brain-pages-match',
        verdict: 'PASS',
        counts: { pages: 21, meta: 1, rulesDoubled: 0, weeksTotalsDiffer: 0 },
        weeks: { '2026-w45': { local: 2, brain: 2, totalsDiffer: 0 } },
      },
      {
        check: 6,
        name: 'move-receipts',
        verdict: 'PASS',
        counts: { receipts: 1 },
        receipts: { 'moved-in': 1 },
      },
    ],
    failed: ['local-copy-kept'],
    readOnly: { backupUnchanged: true },
    cleanup: { brainRemoved: true, profileRemoved: true },
  }
}

describe('the rehearsal report holds counts, kinds, dates and verdicts only', () => {
  it('a report in the vocabulary passes as it is', () => {
    expect(vetReport(sample())).toEqual(sample())
  })

  it('any other text anywhere withholds the whole report', () => {
    const marker = `${MARKER}01 gym`
    const withValue = sample()
    ;(withValue.checks[0] as { name: string }).name = marker
    const withKey = sample()
    ;(withKey.backupKinds as Record<string, number>)[marker] = 1
    const withSlug = sample()
    ;(withSlug.move as Record<string, unknown>).settled = 'pref/time-default-gym'
    const withDayKey = sample()
    ;(withDayKey.checks[0].days as Record<string, unknown>)['2026-11-03'] = { title: 'gym' }
    for (const bad of [withValue, withKey, withSlug, withDayKey]) expect(vetReport(bad)).toBeNull()
    expect(vetReport({ ...sample(), ranOn: Number.NaN })).toBeNull()
    expect(vetReport('PASS')).toBeNull()
  })

  it('dates, weeks, kinds and check names are words it allows', () => {
    for (const word of ['2026-12-29', '2026-w53', ...KINDS, ...CHECKS, 'PASS', 'FAIL'])
      expect(allowed(word), word).toBe(true)
    for (const word of ['gym', '2026-12-29 gym', 'mew/meta', 'rule/standup', 'w53'])
      expect(allowed(word), word).toBe(false)
  })

  it('the vocabulary names every memory kind the app has', () => {
    expect([...KINDS].sort()).toEqual(Object.keys(PAGE_OF).sort())
  })

  it('the console shows the verdict, each check, and what failed with its dates', () => {
    const lines = renderReport(sample())
    expect(lines[0]).toBe('MEW rehearsal of the move: FAIL (2026-12-29)')
    expect(lines).toContain(
      'check 1 local-copy-kept FAIL: rows 60, missing 1, changed 0, added 0, stamped 59'
    )
    expect(lines).toContain('  2026-11-03: before 4, after 3, missing 1')
    expect(lines).toContain('  receipts: moved-in 1')
    expect(lines).toContain('failed: local-copy-kept')
    expect(lines).toContain('read-only: backupUnchanged true')
    /* a passing check lists no detail lines */
    expect(lines.some((l) => l.includes('2026-w45'))).toBe(false)
  })

  it('a withheld or stopped run reads as a failure', () => {
    expect(renderReport(failedReport({ withheld: true }))).toEqual([
      'MEW rehearsal of the move: FAIL',
      'report withheld: it held something besides counts, kinds, dates and verdicts',
    ])
    expect(renderReport(failedReport({ stoppedAt: 'start-brain' }))[1]).toBe(
      'stopped at: start-brain'
    )
  })
})

describe('the synthetic fixture', () => {
  it('holds every memory kind, and a marker in every free-text field', () => {
    const backup = rehearsalBackup()
    expect(new Set(backup.memory.map((e: { kind: string }) => e.kind))).toEqual(new Set(KINDS))
    const texts: string[] = []
    const walk = (v: unknown, key = ''): void => {
      if (typeof v === 'string' && v) {
        if (['title', 'match', 'stated', 'body', 'then'].includes(key) || key === 'lines')
          texts.push(v)
      } else if (Array.isArray(v)) v.forEach((x) => walk(x, key))
      else if (v && typeof v === 'object')
        for (const [k, x] of Object.entries(v)) if (k !== 'settings') walk(x, k)
    }
    walk({ ...backup, settings: undefined })
    expect(texts.length).toBeGreaterThan(30)
    for (const t of texts) expect(t, 'a free-text field without a marker').toContain(MARKER)
    /* no row carries an origin: a profile from before the move */
    expect(backup.memory.every((e: { by?: string }) => e.by === undefined)).toBe(true)
  })
})

describe('the command stops before it touches anything when it cannot run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mew-rehearsal-usage-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', timeout: 30_000 })
  const before = () => readdirSync(tmpdir()).filter((f) => f.startsWith('mew-rehearsal-'))

  it('with no backup or no report it shows how to run it', () => {
    for (const args of [[], ['--backup', join(dir, 'b.json')], ['--bogus', 'x']]) {
      const r = run(...args)
      expect(r.status).toBe(2)
      expect(r.stdout).toContain('--backup')
    }
  })

  it('the report never goes over the backup, and a file that is not a backup is refused', () => {
    const backup = join(dir, 'backup.json')
    writeFileSync(backup, JSON.stringify(rehearsalBackup()))
    const hash = createHash('sha256').update(readFileSync(backup)).digest('hex')
    const temps = before()
    const same = run('--backup', backup, '--report', backup)
    expect(same.status).toBe(2)
    expect(same.stdout).toContain('different file')

    const notes = join(dir, 'notes.json')
    writeFileSync(notes, JSON.stringify({ hello: 1 }))
    const wrong = run('--backup', notes, '--report', join(dir, 'r.json'))
    expect(wrong.status).toBe(2)
    expect(wrong.stdout).toContain('does not read as a MEW backup')

    /* nothing written, nothing copied */
    expect(createHash('sha256').update(readFileSync(backup)).digest('hex')).toBe(hash)
    expect(readdirSync(dir).sort()).toEqual(['backup.json', 'notes.json'])
    expect(before()).toEqual(temps)
  })

  it('a report path that leads to the backup, by a link or another spelling, is refused', () => {
    const own = mkdtempSync(join(tmpdir(), 'mew-rehearsal-links-'))
    try {
      const backup = join(own, 'backup.json')
      writeFileSync(backup, JSON.stringify(rehearsalBackup()))
      const hash = createHash('sha256').update(readFileSync(backup)).digest('hex')
      symlinkSync(backup, join(own, 'soft.json'))
      linkSync(backup, join(own, 'hard.json'))
      for (const report of [
        join(own, 'soft.json'),
        join(own, 'hard.json'),
        join(own, '.', 'x', '..', 'backup.json'),
      ]) {
        expect(sameFile(backup, report), report).toBe(true)
        const r = run('--backup', backup, '--report', report)
        expect(r.status, report).toBe(2)
        expect(r.stdout).toContain('different file')
      }
      expect(sameFile(backup, join(own, 'report.json'))).toBe(false)
      expect(createHash('sha256').update(readFileSync(backup)).digest('hex')).toBe(hash)
    } finally {
      rmSync(own, { recursive: true, force: true })
    }
  })
})
