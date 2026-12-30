/* PERF 28 (task 216): main never holds a module on MAIN_DENY. The rules run on a
   made-up module map; the guard reads the build this run made (the unit job runs
   `pnpm build` before `pnpm test`, and vite.config.ts's moduleMapPlugin writes
   the map outside dist). In CI the guard needs that map; a local run without a
   build skips it and says so. */

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { eagerFiles } from '../check-bundle-size.mjs'
import {
  deniedIn,
  MAIN_DENY,
  mainModules,
  moduleHash,
  PINNED_CHUNK,
  pinnedTest,
  readModuleMap,
  ridesIn,
} from '../lib/mainModules.mjs'

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const DIST = path.join(APP, 'dist')
const CI = process.env.CI === 'true'
const build = readModuleMap(APP, DIST)

/* a first load (the entry and the app chunk it imports) and two lazy chunks */
const CHUNKS: Record<string, string[]> = {
  'assets/index-a.js': ['src/main.tsx'],
  'assets/app-b.js': ['src/App.tsx', 'src/state/store.ts'],
  'assets/aiAdapter-c.js': ['src/adapters/model/aiAdapter.ts'],
  'assets/model-contract-d.js': [
    'src/adapters/model/contract.ts',
    'src/adapters/model/searchRefusals.ts',
  ],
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
    /* the pinned chunk itself loaded first (a static import of it) counts as main */
    const eagerPin = new Set([...EAGER, 'assets/model-contract-d.js'])
    expect(deniedIn(mainModules(CHUNKS, eagerPin))).toEqual(MAIN_DENY)
  })

  it('the hash names the module set: the same set hashes the same, one module more does not', () => {
    const main = mainModules(CHUNKS, EAGER)
    expect(moduleHash(main)).toMatch(/^[0-9a-f]{12}$/)
    expect(moduleHash([...main])).toBe(moduleHash(main))
    expect(moduleHash([...main, 'src/adapters/model/contract.ts'])).not.toBe(moduleHash(main))
  })

  it("the pin takes the deny list's modules by their path, with a query or not, and nothing else", () => {
    for (const m of MAIN_DENY) {
      expect(pinnedTest(path.join(APP, m))).toBe(true)
      expect(pinnedTest(`${path.join(APP, m)}?v=1`)).toBe(true)
    }
    expect(pinnedTest(path.join(APP, 'src/adapters/model/aiAdapter.ts'))).toBe(false)
    expect(pinnedTest(path.join(APP, 'src/adapters/model/contract.test.ts'))).toBe(false)
    expect(ridesIn(CHUNKS)).toEqual({
      'src/adapters/model/contract.ts': ['assets/model-contract-d.js'],
      'src/adapters/model/searchRefusals.ts': ['assets/model-contract-d.js'],
    })
  })
})

/* in CI the map must be there; a local run without a build skips these rows */
describe.skipIf(!CI && !build.fresh)('PERF 28: the build this run made', () => {
  it('main holds no module on MAIN_DENY, and each rides in the pinned chunk', () => {
    expect(
      build.fresh,
      `a module map for dist (vite.config.ts's moduleMapPlugin) at ${build.at}`
    ).toBe(true)
    const main = mainModules(build.chunks!, eagerFiles(build.manifest))
    expect(
      deniedIn(main),
      'a static import on the entry chain reaches it: import() it where a lazy screen uses it'
    ).toEqual([])
    for (const [m, files] of Object.entries(ridesIn(build.chunks!)))
      expect(
        files.map((f) => path.basename(f).replace(/-[A-Za-z0-9_-]{8}\.js$/, '')),
        `${m}'s chunk`
      ).toEqual([PINNED_CHUNK])
  })
})
