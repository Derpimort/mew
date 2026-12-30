/* PERF 17 (task 140): the `app` codeSplitting group's standing check. It runs
   in check-bundle-size.mjs, the CI bundle step (reviewer-gate on #315,
   manager 5025).

   vite.config.ts's `app` group puts every src/ module rolldown tags
   `$initial` into one eager chunk. The tag reads the import graph BEFORE
   tree-shaking. Say an eager barrel re-exports a module the entry never uses,
   and a lazy screen uses it through that barrel. The module is tagged, and the
   group ships it in the first load. Rolldown's own placement leaves it in
   that screen's lazy chunk. This happened to the key probe, validate.ts, in
   #315's first build. A vite or rolldown bump can change what the tag reads
   while every other check stays green.

   Without the group, rolldown places each module by what the entry uses after
   tree-shaking. A module it leaves in a lazy chunk is one the entry reaches
   only through import(). So the check builds the app twice, with the group
   and without it (MEW_APP_GROUP=off), and compares the src modules each first
   load carries: the entry chunk and every chunk it statically imports
   (check-bundle-size.mjs's eagerFiles). The group may merge eager chunks. A
   module in the first load of one build and in a lazy chunk of the other
   fails the check. It is printed with its edge: the first-load modules that
   import or re-export it, the rest of its importers, and where it rides
   without the group.

   chunkModulesPlugin is the build's side. With MEW_CHUNK_MODULES=1,
   vite.config.ts adds it, and it writes each chunk's own modules and every
   module's importers to .vite/chunk-modules.json. Only the check's builds
   set that, so a shipped dist carries no such file. */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

export const CHUNK_MODULES = '.vite/chunk-modules.json'

/** Vite plugin: each chunk's own modules, and each module's static and
    dynamic importers, as root-relative paths (`src/…`), in CHUNK_MODULES. */
export function chunkModulesPlugin() {
  let root = process.cwd()
  return {
    name: 'mew-chunk-modules',
    apply: 'build',
    configResolved(config) {
      root = config.root
    },
    generateBundle(_options, bundle) {
      const own = (id) => {
        if (id.startsWith('\0') || id.includes('node_modules')) return null
        const file = id.split('?')[0]
        if (!path.isAbsolute(file)) return null
        const rel = path.relative(root, file).split(path.sep).join('/')
        return rel.startsWith('..') ? null : rel
      }
      const ownOf = (ids) => [...new Set(ids.map(own).filter(Boolean))].sort()
      const chunks = {}
      for (const out of Object.values(bundle)) {
        if (out.type === 'chunk') chunks[out.fileName] = ownOf(out.moduleIds)
      }
      const importers = {}
      for (const id of this.getModuleIds()) {
        const rel = own(id)
        const info = rel && this.getModuleInfo(id)
        if (!info) continue
        importers[rel] = {
          static: ownOf(info.importers),
          dynamic: ownOf(info.dynamicImporters),
        }
      }
      this.emitFile({
        type: 'asset',
        fileName: CHUNK_MODULES,
        source: JSON.stringify({ chunks, importers }),
      })
    },
  }
}

/** One build as the check reads it: each chunk's modules, each module's
    importers, and the set its first load carries. `eagerFiles` is
    check-bundle-size.mjs's (the entries and what they statically import). */
export function readBuild(distDir, eagerFiles) {
  const at = path.join(distDir, CHUNK_MODULES)
  if (!existsSync(at)) throw new Error(`${at} is missing: build with MEW_CHUNK_MODULES=1`)
  const manifest = JSON.parse(readFileSync(path.join(distDir, '.vite', 'manifest.json'), 'utf8'))
  const { chunks, importers } = JSON.parse(readFileSync(at, 'utf8'))
  const eager = new Set()
  for (const file of eagerFiles(manifest)) for (const m of chunks[file] ?? []) eager.add(m)
  return { chunks, importers, eager }
}

/** The modules the group moved between the first load and a lazy chunk,
    each with its edge. `grouped` and `plain` are readBuild results, with the
    group and without it. */
export function appGroupMoves(grouped, plain) {
  const ridesIn = (build, m) =>
    Object.keys(build.chunks)
      .filter((f) => build.chunks[f].includes(m))
      .sort()
  const moves = []
  const note = (m, into) => {
    const lazy = (i) => !grouped.eager.has(i)
    const { static: imp = [], dynamic = [] } = grouped.importers[m] ?? {}
    const eagerImporters = imp.filter((i) => grouped.eager.has(i))
    moves.push({
      module: m,
      into,
      eagerImporters,
      lazyImporters: imp.filter(lazy),
      /* who may reach it through those (a lazy screen importing the barrel) */
      lazyThroughEager: [
        ...new Set(
          eagerImporters.flatMap((e) => (grouped.importers[e]?.static ?? []).filter(lazy))
        ),
      ].sort(),
      dynamicImporters: dynamic,
      grouped: ridesIn(grouped, m),
      plain: ridesIn(plain, m),
    })
  }
  for (const m of [...grouped.eager].sort()) if (!plain.eager.has(m)) note(m, 'first load')
  for (const m of [...plain.eager].sort()) if (!grouped.eager.has(m)) note(m, 'lazy')
  return moves
}

/** The report lines for appGroupMoves' result. */
export function formatMoves(moves) {
  const list = (xs) => (xs.length ? xs.join(', ') : '(none)')
  return moves.flatMap((mv) => [
    mv.into === 'first load'
      ? `${mv.module}: the app group puts it in the first load (${list(mv.grouped)}); without the group it rides ${list(mv.plain)}, lazy`
      : `${mv.module}: the app group puts it in a lazy chunk (${list(mv.grouped)}); without the group it rides ${list(mv.plain)}, in the first load`,
    `    imported or re-exported from the first load by: ${list(mv.eagerImporters)}`,
    `    lazy modules importing those: ${list(mv.lazyThroughEager)}`,
    `    imported by lazy modules: ${list(mv.lazyImporters)}`,
    `    import()ed by: ${list(mv.dynamicImporters)}`,
  ])
}

/** Build the app at `appDir` twice into `outRoot` (grouped/, plain/). */
export function buildTwice(appDir, outRoot) {
  const vite = path.join(appDir, 'node_modules', 'vite', 'bin', 'vite.js')
  const dirs = { grouped: path.join(outRoot, 'grouped'), plain: path.join(outRoot, 'plain') }
  for (const [name, outDir] of Object.entries(dirs)) {
    execFileSync(
      process.execPath,
      [vite, 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'warn'],
      {
        cwd: appDir,
        stdio: ['ignore', 'ignore', 'inherit'],
        env: {
          ...process.env,
          MEW_CHUNK_MODULES: '1',
          MEW_APP_GROUP: name === 'grouped' ? 'on' : 'off',
        },
      }
    )
  }
  return dirs
}
