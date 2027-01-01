/* PERF 28 (task 216): which src modules main holds, as the bundle job reads it.

   Two CI runs of one pull request's head can measure different trees: a run
   builds the head merged into its base as the base is then, so a release
   that merges between the runs changes what is built. #355 read main 488.4 KB
   and then 483.8 KB that way: #364 had taken contract.ts out of main between
   its runs. One tree built 38 times on CI gave the same main every time.

   So the bundle job says which tree it built (check-bundle-size.mjs's
   `built:` line) and which src modules main holds, with a hash two runs can
   compare. It reads them from the app group's check build, which is built as
   dist is and writes each chunk's modules (appGroup.mjs); the job first checks
   that build's first-load files are dist's, file for file.

   MAIN_DENY names modules main never holds. The bundle job fails when main
   holds one. src/state/__tests__/lazy-first-use-guard.test.ts keeps each off
   the entry's static chain in the unit run (main-modules.test.ts checks that
   the two lists agree). */

import { createHash } from 'node:crypto'

/** Modules main never holds: only lazy chunks reach them (the AI adapter, web
    research, the plan route, the key probe, Settings). The tool executors
    join once #371 is in. */
export const MAIN_DENY = ['src/adapters/model/contract.ts', 'src/adapters/model/searchRefusals.ts']

/** The src modules main holds: those of every chunk a first visit loads
    (`eager`, check-bundle-size.mjs's eagerFiles), sorted. */
export function mainModules(chunks, eager) {
  return [...new Set([...eager].flatMap((f) => chunks[f] ?? []))].sort()
}

/** A short hash of a module list: two builds with the same main print the same. */
export function moduleHash(modules) {
  return createHash('sha256').update(modules.join('\n')).digest('hex').slice(0, 12)
}

/** The modules on `deny` that `modules` holds. */
export function deniedIn(modules, deny = MAIN_DENY) {
  const held = new Set(modules)
  return deny.filter((m) => held.has(m))
}

/** The chunk files each module on `deny` rides in. */
export function ridesIn(chunks, deny = MAIN_DENY) {
  return Object.fromEntries(
    deny.map((m) => [m, Object.keys(chunks).filter((f) => chunks[f].includes(m))])
  )
}

/** The files in one first load and not the other, both ways: empty when the
    check build's first load is dist's, file for file. */
export function firstLoadDiff(dist, check) {
  return [
    ...[...dist].filter((f) => !check.has(f)).map((f) => `only in dist: ${f}`),
    ...[...check].filter((f) => !dist.has(f)).map((f) => `only in the check build: ${f}`),
  ]
}
