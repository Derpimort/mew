/* PERF 28 (task 216): which src modules main holds, in every build.

   Rolldown decides where a module shared by lazy chunks goes, and a module
   main never imports could still land in it: adapters/model/contract.ts and
   searchRefusals.ts rode in main in one CI build and in lazy chunks in the
   next, with no import changed, and main's size moved by 4.6 KB with them.
   vite.config.ts pins the modules on MAIN_DENY to one named lazy chunk
   (PINNED_CHUNK); this file is how the bundle step and the unit guard see
   that it held.

   moduleMapPlugin writes each chunk's own src modules for every plain build,
   outside the output folder (MODULE_MAP, under node_modules/.vite), so a
   shipped dist carries no such file. check-bundle-size.mjs prints main's
   modules and their hash from it, and fails when a module on MAIN_DENY is in
   main; scripts/__tests__/main-modules.test.ts reads it after the unit job's
   build and fails the same way. The app group's check builds keep their own
   map inside their output (appGroup.mjs, MEW_CHUNK_MODULES=1). */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/** Modules main never holds: each is reached only through import(), and
    rolldown may place a module shared by lazy chunks in main. Add a module
    here with a pin for it in vite.config.ts (the tool executors, once #371
    is in). */
export const MAIN_DENY = ['src/adapters/model/contract.ts', 'src/adapters/model/searchRefusals.ts']

/** The named lazy chunk vite.config.ts pins MAIN_DENY to. */
export const PINNED_CHUNK = 'model-contract'

/** The codeSplitting group that pins MAIN_DENY (vite.config.ts). */
export const pinnedTest = (id) => {
  const file = id.split('?')[0].split(path.sep).join('/')
  return MAIN_DENY.some((m) => file.endsWith(`/${m}`))
}

/** Where a plain build leaves its module map, from the app's folder. */
export const MODULE_MAP = 'node_modules/.vite/mew-module-map.json'

/** A src module's root-relative path (`src/…`), or null for anything else. */
function ownPath(root, id) {
  if (id.startsWith('\0') || id.includes('node_modules')) return null
  const file = id.split('?')[0]
  if (!path.isAbsolute(file)) return null
  const rel = path.relative(root, file).split(path.sep).join('/')
  return rel.startsWith('..') ? null : rel
}

/** Vite plugin: every chunk's own src modules, with the build's output folder
    and its entry chunk, written to MODULE_MAP once the bundle is written. */
export function moduleMapPlugin() {
  let root = process.cwd()
  let outDir = 'dist'
  return {
    name: 'mew-module-map',
    apply: 'build',
    configResolved(config) {
      root = config.root
      outDir = path.resolve(config.root, config.build.outDir)
    },
    writeBundle(_options, bundle) {
      const chunks = {}
      let entry = null
      for (const out of Object.values(bundle)) {
        if (out.type !== 'chunk') continue
        if (out.isEntry) entry = out.fileName
        chunks[out.fileName] = [
          ...new Set(out.moduleIds.map((id) => ownPath(root, id)).filter(Boolean)),
        ].sort()
      }
      const at = path.join(root, MODULE_MAP)
      mkdirSync(path.dirname(at), { recursive: true })
      writeFileSync(at, JSON.stringify({ outDir, entry, chunks }))
    },
  }
}

/** The module map for `distDir`, read from the app at `appDir`. `fresh` is
    true when the map is that build's: the same output folder and the entry
    chunk its manifest names. */
export function readModuleMap(appDir, distDir) {
  const at = path.join(appDir, MODULE_MAP)
  const manifestAt = path.join(distDir, '.vite', 'manifest.json')
  if (!existsSync(at) || !existsSync(manifestAt)) return { fresh: false, at }
  const map = JSON.parse(readFileSync(at, 'utf8'))
  const manifest = JSON.parse(readFileSync(manifestAt, 'utf8'))
  const entry = Object.values(manifest).find((n) => n.isEntry)?.file ?? null
  const fresh = path.resolve(map.outDir) === path.resolve(distDir) && map.entry === entry
  return { fresh, at, manifest, chunks: map.chunks }
}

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
