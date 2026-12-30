/* No two names in one directory may differ only in case. Linux CI is
   case-sensitive, so `NowPanel.tsx` beside `nowPanel.ts` built green there,
   while on Windows and macOS `./NowPanel` and `./nowPanel` open the same file
   and tsc stops with TS1149 / TS1261: every desktop installer failed until the
   model module was renamed. This reader makes that a lint failure on Linux.

   The rule, per directory of the tracked tree: two names collide when they are
   equal once case is ignored, or when their stems (a file's name without its
   last extension, a directory's whole name) are equal once case is ignored but
   differ in case. The stem half is what catches `NowPanel.tsx` / `nowPanel.ts`:
   an extensionless import tries each extension, so the two names meet there.
   `focus.css` beside `focus.ts` is fine; the stems match exactly.

   Dependency-free, like check-test-structure.mjs, and wired into `pnpm lint`,
   so it runs in the existing lint-full job and in every local chain.

   Usage: node scripts/check-case-collisions.mjs
   Reads `git ls-files` for the whole repository, wherever it is run from.
   Exit 0 = no collision, 1 = at least one pair.

   The pure piece (findCaseCollisions) is exported so
   scripts/__tests__/check-case-collisions.test.ts can exercise it without a tree. */

import { execFileSync } from 'node:child_process'

/** a file's name without its last extension; a directory's whole name */
function stemOf(name, isDir) {
  if (isDir) return name
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) : name
}

/** Every pair of names in one directory that collide by case, from a list of
    slash-separated paths. Directories are implied by the paths. Sorted. */
export function findCaseCollisions(paths) {
  /** directory -> child name -> is it a directory */
  const dirs = new Map()
  for (const path of paths) {
    const parts = path.split('/').filter(Boolean)
    let dir = ''
    for (let i = 0; i < parts.length; i++) {
      let kids = dirs.get(dir)
      if (!kids) dirs.set(dir, (kids = new Map()))
      const isDir = i < parts.length - 1
      kids.set(parts[i], kids.get(parts[i]) || isDir)
      dir = dir ? `${dir}/${parts[i]}` : parts[i]
    }
  }
  const out = []
  for (const [dir, kids] of dirs) {
    const byStem = new Map()
    for (const [name, isDir] of kids) {
      const stem = stemOf(name, isDir)
      const key = stem.toLowerCase()
      const group = byStem.get(key) ?? []
      group.push({ name, stem })
      byStem.set(key, group)
    }
    for (const group of byStem.values()) {
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          const a = group[i]
          const b = group[j]
          const sameIgnoringCase = a.name.toLowerCase() === b.name.toLowerCase()
          if (sameIgnoringCase || a.stem !== b.stem) {
            const pair = [a.name, b.name].sort()
            out.push({ dir, a: pair[0], b: pair[1] })
          }
        }
      }
    }
  }
  /* code-unit order, so the report reads the same on every machine and locale */
  const key = (h) => `${h.dir}/${h.a}/${h.b}`
  return out.sort((x, y) => (key(x) < key(y) ? -1 : key(x) > key(y) ? 1 : 0))
}

/* CLI only when run directly, the same main-guard check-test-structure.mjs
   uses, so importing the pure piece from a test cannot read the tree or exit */
const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href
if (isMain) {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
  const paths = execFileSync('git', ['ls-files', '-z'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\0')
    .filter(Boolean)
  const hits = findCaseCollisions(paths)
  if (hits.length) {
    console.error(
      `check-case-collisions: ${hits.length === 1 ? '1 pair of names differs' : `${hits.length} pairs of names differ`} only in case.\n` +
        `On Windows and macOS each pair is one file, so the desktop build breaks there while Linux stays green.\n`
    )
    for (const h of hits) console.error(`  ${h.dir || '.'}/: ${h.a}  vs  ${h.b}`)
    console.error(`\nRename one of each pair so the names differ by more than case.`)
    process.exit(1)
  }
  console.log(
    `✓ check-case-collisions: no two names in one directory differ only in case (${paths.length} tracked files)`
  )
}
