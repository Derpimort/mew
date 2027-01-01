/* PERF 28 (task 216): the rules check-bundle-size.mjs reads main by, on a
   made-up build, and the deny list kept in step with the unit run's own guard:
   each module on MAIN_DENY is one src/state/__tests__/lazy-first-use-guard.test.ts
   keeps off the entry's static chain. */

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  deniedIn,
  firstLoadDiff,
  MAIN_DENY,
  mainModules,
  moduleHash,
  ridesIn,
} from '../lib/mainModules.mjs'

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

/* a first load (the entry and the app chunk it imports) and two lazy chunks */
const CHUNKS: Record<string, string[]> = {
  'assets/index-a.js': ['src/main.tsx'],
  'assets/app-b.js': ['src/App.tsx', 'src/state/store.ts'],
  'assets/aiAdapter-c.js': ['src/adapters/model/aiAdapter.ts', 'src/adapters/model/contract.ts'],
  'assets/searchRefusals-d.js': ['src/adapters/model/searchRefusals.ts'],
}
const EAGER = new Set(['assets/index-a.js', 'assets/app-b.js'])

describe('PERF 28: the rules main is read by', () => {
  it("main's modules are every first-load chunk's, once each, sorted", () => {
    expect(mainModules(CHUNKS, EAGER)).toEqual([
      'src/App.tsx',
      'src/main.tsx',
      'src/state/store.ts',
    ])
    expect(
      mainModules({ ...CHUNKS, 'assets/app-b.js': ['src/main.tsx', 'src/App.tsx'] }, EAGER)
    ).toEqual(['src/App.tsx', 'src/main.tsx'])
  })

  it('a deny-list module in a first-load chunk is named; in a lazy chunk it is not', () => {
    expect(deniedIn(mainModules(CHUNKS, EAGER))).toEqual([])
    const pulled = {
      ...CHUNKS,
      'assets/app-b.js': [...CHUNKS['assets/app-b.js'], 'src/adapters/model/contract.ts'],
    }
    expect(deniedIn(mainModules(pulled, EAGER))).toEqual(['src/adapters/model/contract.ts'])
    /* a lazy chunk the entry imports statically loads first: its modules are main's */
    const eagerToo = new Set([...EAGER, 'assets/searchRefusals-d.js'])
    expect(deniedIn(mainModules(CHUNKS, eagerToo))).toEqual([
      'src/adapters/model/searchRefusals.ts',
    ])
  })

  it('the hash names the module set: the same set hashes the same, one module more does not', () => {
    const main = mainModules(CHUNKS, EAGER)
    expect(moduleHash(main)).toMatch(/^[0-9a-f]{12}$/)
    expect(moduleHash([...main])).toBe(moduleHash(main))
    expect(moduleHash([...main, 'src/adapters/model/contract.ts'])).not.toBe(moduleHash(main))
  })

  it('each deny-list module is found in the chunks it rides in', () => {
    expect(ridesIn(CHUNKS)).toEqual({
      'src/adapters/model/contract.ts': ['assets/aiAdapter-c.js'],
      'src/adapters/model/searchRefusals.ts': ['assets/searchRefusals-d.js'],
    })
    expect(ridesIn({ 'assets/index-a.js': ['src/main.tsx'] })).toEqual({
      'src/adapters/model/contract.ts': [],
      'src/adapters/model/searchRefusals.ts': [],
    })
  })

  it("the check build's first load must be dist's, file for file", () => {
    expect(firstLoadDiff(EAGER, new Set(EAGER))).toEqual([])
    expect(firstLoadDiff(EAGER, new Set(['assets/index-a.js', 'assets/app-z.js']))).toEqual([
      'only in dist: assets/app-b.js',
      'only in the check build: assets/app-z.js',
    ])
  })
})

describe('PERF 28: the deny list and the unit guard agree', () => {
  it("each module on MAIN_DENY is on the lazy guard's list, which keeps it off the entry's static chain", () => {
    const guard = readFileSync(
      path.join(APP, 'src/state/__tests__/lazy-first-use-guard.test.ts'),
      'utf8'
    )
    for (const m of MAIN_DENY)
      expect(guard, m).toContain(`{ module: '${m.replace(/^src\//, '')}', loader:`)
  })
})
