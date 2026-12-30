/* SCRATCH (task 216), not for merging: the same commit built several times
   per setting, to read where rolldown places the modules main sometimes holds.
   Each build writes its chunks' modules (MEW_CHUNK_MODULES=1); for each one
   this prints main's size, a hash of the first load's src modules, and the
   chunk each watched module rides in (MAIN when that chunk loads first). */

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os, { tmpdir } from 'node:os'
import path from 'node:path'
import { CHUNK_MODULES } from './appGroup.mjs'

const WATCH = ['src/adapters/model/contract.ts', 'src/adapters/model/searchRefusals.ts']

/* round 2: one job's builds agree (round 1); vary rolldown's worker threads,
   which differ between runners */
const VARIANTS = [1, 2, 4, 8, 16].flatMap((n) => [
  [`threads ${n}`, { RAYON_NUM_THREADS: String(n) }],
  [`threads ${n}, pinned group`, { RAYON_NUM_THREADS: String(n), MEW_DIAG_PIN: '1' }],
])

const bare = (file) => path.basename(file).replace(/-[A-Za-z0-9_-]{8}\.js$/, '')

/** `measure(dir)` → { mainBytes, eager: Set<file> } for one build's dist. */
export function placementDiag(appDir, measure, runs = 3) {
  const vite = path.join(appDir, 'node_modules', 'vite', 'bin', 'vite.js')
  const out = mkdtempSync(path.join(tmpdir(), 'mew-diag-'))
  const lines = [
    `runner: ${os.availableParallelism()} threads, ${os.cpus()[0]?.model ?? 'cpu unknown'}, RAYON_NUM_THREADS=${process.env.RAYON_NUM_THREADS ?? '(unset)'}`,
  ]
  try {
    for (const [label, env] of VARIANTS) {
      const seen = new Map()
      for (let i = 0; i < runs; i++) {
        const dir = path.join(out, `${label.replace(/\W+/g, '-')}-${i}`)
        execFileSync(
          process.execPath,
          [vite, 'build', '--outDir', dir, '--emptyOutDir', '--logLevel', 'warn'],
          {
            cwd: appDir,
            stdio: ['ignore', 'ignore', 'inherit'],
            env: { ...process.env, MEW_CHUNK_MODULES: '1', ...env },
          }
        )
        const { chunks } = JSON.parse(readFileSync(path.join(dir, CHUNK_MODULES), 'utf8'))
        const { mainBytes, eager } = measure(dir)
        const first = [...eager].flatMap((f) => chunks[f] ?? []).sort()
        const hash = createHash('sha256').update(first.join('\n')).digest('hex').slice(0, 12)
        const where = WATCH.map((m) => {
          const rides = Object.keys(chunks)
            .filter((f) => chunks[f].includes(m))
            .map((f) => (eager.has(f) ? `MAIN ${bare(f)}` : bare(f)))
          return `${path.basename(m)} in ${rides.join(', ') || '(none)'}`
        }).join('; ')
        const key = `main ${(mainBytes / 1024).toFixed(1)} KB, ${first.length} src modules (${hash}); ${where}`
        seen.set(key, (seen.get(key) ?? 0) + 1)
      }
      lines.push(`${label}: ${runs} builds`)
      for (const [key, n] of seen) lines.push(`  ${n}x ${key}`)
    }
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
  return lines
}
