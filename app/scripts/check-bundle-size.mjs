/* Bundle-size budget gate. Reads dist/.vite/manifest.json (emitted because
   vite.config.ts sets build.manifest=true), stats every JS chunk it lists,
   sorts each into a budget category, and fails the build when a chunk — or the
   total — crosses its ceiling. Catches the "Some chunks are larger than 500 kB"
   class of regression at PR time instead of in a release.

   Budgets are the single source of truth here and mirror CONTRIBUTING.md. They
   live just above today's measured sizes so an untouched tree is green while a
   real regression (e.g. re-bundling react/three/the AI SDK into the eager app,
   or +50KB of new app code) trips the gate with a clear message. `main` is one
   SUM, the eager app: the entry chunk plus every chunk it statically imports
   outside the named families (#80); every other budget rates each chunk alone.

   Usage: node scripts/check-bundle-size.mjs [distDir] [--app-group]   (default: ./dist)
   Exit 0 = within budget; 1 = over budget, too many entry preloads, or the
   app group moved a module; 2 = no manifest (build first) or an app-group
   build failed.

   It also holds the scripts MEW loads before it runs, the entry and its
   static imports from the manifest: it fails past ENTRY_PRELOADS_MAX beside
   the entry, when one of them has no modulepreload link in dist/index.html,
   or when a link there reaches past them. The printed line counts those
   links.

   It also holds the AI providers apart (PERF 4): each provider's package
   rides its own lazy chunk, no chunk loads two of them through its static
   imports, and the model adapter's chunk loads none until one is chosen
   (checkProviderChunks).

   In CI (CI=true), or with --app-group, it also runs the app group's
   standing check (PERF 17, scripts/lib/appGroup.mjs): the app built with
   vite.config.ts's `app` group and without it must load the same src modules
   first. That is two more builds, so a local run asks for it.

   The pure pieces (BUDGETS, categorize, evaluate, eagerFiles, formatReport,
   checkProviderChunks) are exported so scripts/__tests__/check-bundle-size.test.ts
   and provider-chunks.test.ts can exercise the policy without a real build. */

import { readFileSync, statSync, existsSync, appendFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { appGroupMoves, buildTwice, formatMoves, readBuild } from './lib/appGroup.mjs'

const KB = 1024

// Per-category ceilings, uncompressed bytes. `main` is the entry chunk the
// browser must download before anything renders — kept tightest. The named
// families (vendor/ai) carry the heavy deps that are code-split out, so they get
// their own (larger) ceilings, and `three` keeps one as a backstop though no
// build emits that chunk today; every other lazy chunk falls under the strict
// `lazy` default. See vite.config.ts codeSplitting.groups.
export const BUDGETS = {
  // main = the EAGER APP: the entry chunk plus every chunk it statically imports
  // outside the named families (vendor/three/ai), counted as ONE sum (#80).
  // Rolldown hoists shared eager code out of the entry into sibling chunks
  // (Button/rules/rolldown-runtime today), so the entry file alone reads ~99 KB
  // while the eager app is ~399 KB. The gate used to rate those siblings as lazy
  // (300 KB each) and cap only the entry file, so this line never bounded what it
  // claimed. Re-set 340→440 for v2026.09: v0.6's 309 KB eager app grew to 381 KB
  // on the RC (the all-day lane and dial badges, plannable hours, the prefs merge)
  // and ~401 KB with the queue behind it, all unmeasured. 440 keeps v0.6's ~10%
  // headroom over 401, so +40 KB of new eager app code trips it.
  // Re-set 440→520 for v2026.12-rc2 (2026-12-29): the RC adds the planner, memory
  // flip, plan access and Focus view; it started at 399.4 KB, and the four lanes do
  // not fit in the 40 KB left. The next RC splits the planner into a chunk loaded
  // after first paint and lowers the gate again.
  // History: 370→340 for v0.6 (#340), when onboarding, the plan-mode picker and
  // the Settings route went lazy (first-load 764→712 KB).
  main: 520 * KB,
  // always-loaded vendor split: react, react-dom, zustand, dexie
  vendor: 460 * KB,
  // backstop only: three.js / @react-three were removed (the ambient WebGL anims
  // are gone). No build emits a three chunk today; this ceiling stays so a stray
  // re-introduction is caught with a budget rather than going unnoticed.
  three: 950 * KB,
  // lazy, only when a model call runs: ai and the SDK's shared packages (off the
  // first-load path); each provider's package is its own lazy chunk (PERF 4).
  // 560→580 for v0.5: the streaming + tool-loop paths grew it ~1 KB past the
  // old line; headroom restored, still lazy so first-load is unaffected.
  // 580→620 for v2026.09 (#54): the ai-sdk security group (ai 7.0.92, @ai-sdk/openai
  // 4.0.58, anthropic 4.0.49, openai-compatible 3.0.43 + provider-utils/gateway)
  // grew the chunk 550→600 KB, spread across the providers — still lazy, first load
  // unchanged (~772 KB). Per-provider lazy loading is its own follow-up, not a
  // security bump's job.
  // 620→640 for v2026.12 (2026-12-28): the zod security fix (4.4.3→4.6.6 for
  // GHSA-mrhx-c7xc-m3w5; no release below 4.6.6 carries it) grew the chunk
  // 599.7→621.9 KB. That is zod's own code, bundled here because the AI SDK is its
  // only importer. Still lazy: main, vendor and first load are unchanged (399 / 403 /
  // 802 KB). 640 leaves ~18 KB of headroom, about what the last raise left.
  // 640→305 for PERF 4 (2026-12-30): the SDK's gateway is a stub (gatewayStub.ts)
  // and each provider's package rides its own lazy chunk (ai-anthropic 104.6,
  // ai-openai 147.4, ai-ollama 23.8 KB, each under the `lazy` line), so the
  // shared chunk went 621.9→286.8 KB. 305 keeps the ~18 KB of headroom.
  ai: 305 * KB,
  // any other lazy chunk (dynamic import())
  lazy: 300 * KB,
  // what a first visit actually downloads: the entry chunk + everything it
  // statically imports (the eager app + vendor). The ai chunk is lazy and
  // excluded. This is the budget that maps to "total build < 1.2 MB".
  firstLoad: 1200 * KB,
  // grand total of every JS chunk shipped (uncompressed) — a backstop so no
  // lazy chunk grows unbounded even though it's off the first-load path.
  total: 2300 * KB,
}

/** A chunk whose name is three.js / @react-three (its code). three was removed
 *  from the app, so no build emits such a chunk today — this matcher exists only
 *  so a re-introduced three chunk would be sorted into the `three` backstop budget
 *  rather than silently failing the strict `lazy` default. Anchored at the start /
 *  on a `react-three`|`fiber` token. */
const isThreeChunk = (name) => /^three(\.|-|$)|react-three|fiber/i.test(name)

/** Sort one chunk into a budget category by its manifest role + name.
 *  entry → 'main'; a named group chunk → that group; a chunk the entry statically
 *  imports (`eager`, from eagerFiles) → 'main' too, since it is eager app code the
 *  entry just didn't keep in its own file (#80); everything else → 'lazy'. */
export function categorize(chunk, eager = null) {
  if (chunk.isEntry) return 'main'
  if (chunk.name === 'vendor') return 'vendor'
  if (isThreeChunk(chunk.name)) return 'three'
  if (chunk.name === 'ai') return 'ai'
  if (eager?.has(chunk.file)) return 'main'
  return 'lazy'
}

/** Pure policy: given the JS chunks ({ file, name, isEntry, bytes }) and a
 *  budget map, return the rated chunks plus main + total + first-load verdicts
 *  and a list of human-readable failures. `eagerFiles` is the set of chunk
 *  `file`s a first visit downloads (entry + its static imports); when omitted
 *  it's derived from chunk roles (main + vendor), so main is the entry alone and
 *  the function stays pure + testable. No filesystem, no process. */
export function evaluate(chunks, budgets = BUDGETS, eagerFiles = null) {
  const rated = chunks.map((c) => {
    const category = categorize(c, eagerFiles)
    return { ...c, category, budget: budgets[category] }
  })
  /* main is one sum over the eager app's files (#80), so its chunks share the
     verdict; every other category rates each chunk against its own ceiling */
  const mainChunks = rated.filter((c) => c.category === 'main')
  const mainBytes = mainChunks.reduce((sum, c) => sum + c.bytes, 0)
  const mainOver = mainBytes > budgets.main
  for (const c of rated) c.over = c.category === 'main' ? mainOver : c.bytes > c.budget
  const totalBytes = rated.reduce((sum, c) => sum + c.bytes, 0)
  const totalOver = totalBytes > budgets.total

  const isEager = (c) =>
    eagerFiles ? eagerFiles.has(c.file) : c.category === 'main' || c.category === 'vendor'
  const firstLoadBytes = rated.filter(isEager).reduce((sum, c) => sum + c.bytes, 0)
  const firstLoadOver = firstLoadBytes > budgets.firstLoad

  const failures = []
  if (mainOver) {
    const parts = [...mainChunks]
      .sort((a, b) => b.bytes - a.bytes)
      .map((c) => `${c.file} ${kb(c.bytes)}`)
      .join(' + ')
    failures.push(
      `main (the eager app: ${parts}) is ${kb(mainBytes)} — over the ${kb(budgets.main)} main budget by ${kb(mainBytes - budgets.main)}.`
    )
  }
  for (const c of rated) {
    if (c.over && c.category !== 'main') {
      failures.push(
        `${c.file} (${c.category}) is ${kb(c.bytes)} — over the ${kb(c.budget)} ${c.category} budget by ${kb(c.bytes - c.budget)}.`
      )
    }
  }
  if (firstLoadOver) {
    failures.push(
      `first-load JS is ${kb(firstLoadBytes)} — over the ${kb(budgets.firstLoad)} first-load budget by ${kb(firstLoadBytes - budgets.firstLoad)}.`
    )
  }
  if (totalOver) {
    failures.push(
      `total bundle is ${kb(totalBytes)} — over the ${kb(budgets.total)} budget by ${kb(totalBytes - budgets.total)}.`
    )
  }

  return {
    chunks: rated,
    mainBytes,
    mainBudget: budgets.main,
    mainOver,
    totalBytes,
    totalBudget: budgets.total,
    firstLoadBytes,
    firstLoadBudget: budgets.firstLoad,
    firstLoadOver,
    totalOver,
    ok: failures.length === 0,
    failures,
  }
}

function kb(bytes) {
  return `${(bytes / KB).toFixed(1)} KB`
}

/** Markdown report (chunk breakdown + total) for the PR / step summary. */
export function formatReport(result) {
  const rows = [...result.chunks]
    .sort((a, b) => b.bytes - a.bytes)
    .map((c) => {
      const mark = c.over ? '🔴' : '✅'
      const budget = c.category === 'main' ? 'in main' : kb(c.budget)
      return `| ${mark} | \`${c.file}\` | ${c.category} | ${kb(c.bytes)} | ${budget} |`
    })
  const mainMark = result.mainOver ? '🔴' : '✅'
  const firstLoadMark = result.firstLoadOver ? '🔴' : '✅'
  const totalMark = result.totalOver ? '🔴' : '✅'
  return [
    '### Bundle size budget',
    '',
    '| | chunk | category | size | budget |',
    '| --- | --- | --- | ---: | ---: |',
    ...rows,
    `| ${mainMark} | **main** (entry + its static non-vendor chunks) | | **${kb(result.mainBytes)}** | **${kb(result.mainBudget)}** |`,
    `| ${firstLoadMark} | **first load** (eager) | | **${kb(result.firstLoadBytes)}** | **${kb(result.firstLoadBudget)}** |`,
    `| ${totalMark} | **total** | | **${kb(result.totalBytes)}** | **${kb(result.totalBudget)}** |`,
    '',
    result.ok
      ? '_Within budget._'
      : '**Over budget** — split the chunk, lazy-load it, or (with a decision in the PR) raise the budget in the `BUDGETS` map in `scripts/check-bundle-size.mjs` and `CONTRIBUTING.md`.',
  ].join('\n')
}

/** Read a Vite manifest and stat each JS chunk it references.
 *  Returns { chunks, manifest } — manifest is the raw object so eagerFiles()
 *  can walk the static-import graph. */
export function readChunks(distDir) {
  const manifestPath = path.join(distDir, '.vite', 'manifest.json')
  if (!existsSync(manifestPath)) {
    throw new Error(
      `no manifest at ${manifestPath} — run \`pnpm build\` first (vite.config.ts sets build.manifest=true).`
    )
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  // De-dupe by output file: a chunk can appear under several manifest keys
  // (e.g. an entry referenced by its src key and by index.html).
  const seen = new Map()
  for (const entry of Object.values(manifest)) {
    if (!entry.file || !entry.file.endsWith('.js')) continue
    if (seen.has(entry.file)) {
      // keep the richest record (prefer one that flags isEntry)
      if (entry.isEntry) seen.get(entry.file).isEntry = true
      continue
    }
    seen.set(entry.file, {
      file: entry.file,
      name: entry.name ?? entry.file,
      isEntry: Boolean(entry.isEntry),
      bytes: statSync(path.join(distDir, entry.file)).size,
    })
  }
  return { chunks: [...seen.values()], manifest }
}

/** The set of output chunk `file`s a first visit downloads: every entry chunk
 *  plus everything reachable through its *static* `imports` (dynamicImports are
 *  lazy and excluded). Walked over the raw Vite manifest. */
export function eagerFiles(manifest) {
  const files = new Set()
  const visited = new Set()
  const visit = (key) => {
    if (visited.has(key)) return
    visited.add(key)
    const node = manifest[key]
    if (!node) return
    if (node.file && node.file.endsWith('.js')) files.add(node.file)
    for (const imp of node.imports ?? []) visit(imp)
  }
  for (const [key, node] of Object.entries(manifest)) {
    if (node.isEntry) visit(key)
  }
  return files
}

/* The entry's static scripts (from #312's first paint): what MEW loads
   before it runs, the entry and every chunk it imports statically. On a
   slow link each batch of about six requests pays a round trip before the
   first paint: #312 alone took that to 22 scripts and first paint +1.0 s at
   4x CPU on Fast 3G. The `app` group (PERF 17) leaves three beside the entry
   (the rolldown runtime, vendor and app); the gate fails past that, whatever
   the bytes.

   It counts the scripts from the manifest, not the hints: a build that stops
   writing modulepreload links still loads them, one import level at a time,
   so each one past the entry needs its link too. And each link is one of
   them: a link to a lazy chunk (or a second link to one script) has the
   first load fetch more than MEW runs on, so it fails, named. That keeps
   what the link count caught: more links than the app group leaves fail,
   whatever they link. The printed line keeps the link count, the number a
   reader checks in index.html. */
export const ENTRY_PRELOADS_MAX = 3

/** The modulepreload links in a built index.html, by href, in order. */
export function entryPreloads(html) {
  return [...html.matchAll(/<link\b[^>]*>/gi)]
    .map((m) => m[0])
    .filter((tag) => /\brel=["']?modulepreload\b/i.test(tag))
    .map((tag) => /\bhref=["']?([^"'\s>]+)/i.exec(tag)?.[1] ?? '(no href)')
}

/** The preload gate: ok while the entry's static scripts past the entry
 *  (eagerFiles over the manifest) number at most `max`, each has its
 *  modulepreload link, and each link is one of them, once (`stray` names
 *  the rest). `problems` says what failed, by file. */
export function checkPreloads(html, manifest, max = ENTRY_PRELOADS_MAX) {
  const files = entryPreloads(html)
  const linked = new Set(files.map((href) => href.replace(/^\.?\//, '')))
  const entries = new Set(
    Object.values(manifest)
      .filter((node) => node.isEntry)
      .map((node) => node.file)
  )
  const eager = [...eagerFiles(manifest)].filter((file) => !entries.has(file))
  const unlinked = eager.filter((file) => !linked.has(file))
  const eagerSet = new Set(eager)
  const seen = new Set()
  const stray = []
  for (const href of files) {
    const file = href.replace(/^\.?\//, '')
    if (!eagerSet.has(file)) stray.push(file)
    else if (seen.has(file)) stray.push(`${file} (again)`)
    seen.add(file)
  }
  const problems = []
  if (eager.length > max)
    problems.push(
      `${eager.length} scripts load before MEW runs beside the entry, where the app group leaves ${max}: ${eager.join(', ')}`
    )
  if (unlinked.length)
    problems.push(
      `${unlinked.length} of the ${eager.length} scripts MEW loads before it runs lack a modulepreload link, so each waits for the chunk that imports it: ${unlinked.join(', ')}`
    )
  if (stray.length)
    problems.push(
      `${stray.length} of the ${files.length} modulepreload links ${stray.length === 1 ? 'reaches' : 'reach'} past the scripts MEW loads before it runs, so the first load fetches ${stray.length === 1 ? 'it' : 'them'} too: ${stray.join(', ')}`
    )
  const line = `entry preloads: ${files.length} of ${max}`
  return { ok: !problems.length, count: files.length, eager, unlinked, stray, line, problems }
}

/* PERF 4: the AI providers' chunks, named by vite.config.ts (aiProviders).
   The model adapter (MODEL_ADAPTER) imports the chosen provider's package on
   use, so a session on one provider downloads that chunk alone. */
export const PROVIDER_CHUNKS = ['ai-anthropic', 'ai-openai', 'ai-ollama']
export const MODEL_ADAPTER = 'src/adapters/model/aiAdapter.ts'

/** "a", "a or b", "a, b or c" (`last` joins the final two). */
function listOf(names, last) {
  return names.length < 2
    ? names.join('')
    : `${names.slice(0, -1).join(', ')} ${last} ${names[names.length - 1]}`
}

/** The chunk names a manifest key loads with it: its own chunk's and every
 *  chunk's its static `imports` reach (dynamicImports wait for their call). */
function staticNames(manifest, key) {
  const names = new Set()
  const seen = new Set()
  const visit = (k) => {
    if (seen.has(k)) return
    seen.add(k)
    const node = manifest[k]
    if (!node) return
    if (node.name) names.add(node.name)
    for (const imp of node.imports ?? []) visit(imp)
  }
  visit(key)
  return names
}

/** The provider gate: ok when every provider chunk is in the build, no
 *  manifest key loads two of them, and the model adapter's key loads none.
 *  `problems` says what failed, by file. */
export function checkProviderChunks(
  manifest,
  providers = PROVIDER_CHUNKS,
  adapter = MODEL_ADAPTER
) {
  const problems = []
  const built = new Set(Object.values(manifest).map((node) => node.name))
  const missing = providers.filter((name) => !built.has(name))
  if (missing.length)
    problems.push(
      `no ${listOf(missing, 'or')} chunk in the build: each provider's package rides its own (vite.config.ts)`
    )
  if (!manifest[adapter])
    problems.push(
      `no ${adapter} in the manifest: the gate reads what the model adapter loads from its entry there`
    )
  const reported = new Set()
  for (const key of Object.keys(manifest)) {
    const loads = providers.filter((name) => staticNames(manifest, key).has(name))
    const file = manifest[key].file
    if (key === adapter && loads.length)
      problems.push(
        `the model adapter's chunk (${file}) loads ${listOf(loads, 'and')} before a provider is chosen`
      )
    else if (loads.length > 1 && !reported.has(file)) {
      reported.add(file)
      problems.push(`${file} loads ${listOf(loads, 'and')} together`)
    }
  }
  const line = `provider chunks: ${listOf(providers, 'and')} each load alone; the model adapter loads none until one is chosen`
  return { ok: !problems.length, problems, line }
}

// ---- CLI ----------------------------------------------------------------
// Run only when invoked directly (`node scripts/check-bundle-size.mjs`), so
// importing the pure helpers in a test doesn't trigger a build read / exit.
const invokedDirectly =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)

/** The app group's standing check (scripts/lib/appGroup.mjs): the app built
    with the `app` group and without it; ok when the same src modules load
    first in both. Two builds, so CI runs it (CI=true) and `--app-group` runs
    it here. */
function checkAppGroup() {
  const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const out = mkdtempSync(path.join(tmpdir(), 'mew-app-group-'))
  try {
    const dirs = buildTwice(appDir, out)
    const grouped = readBuild(dirs.grouped, eagerFiles)
    const plain = readBuild(dirs.plain, eagerFiles)
    const moves = appGroupMoves(grouped, plain)
    const summary = moves.length
      ? `app group: it moved ${moves.length} module(s) between the first load and a lazy chunk`
      : `app group: the first load carries the same ${grouped.eager.size} src modules with the group and without it`
    return { ok: !moves.length, summary, lines: formatMoves(moves) }
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}

if (invokedDirectly) {
  const args = process.argv.slice(2)
  const distDir = path.resolve(args.find((a) => !a.startsWith('--')) ?? 'dist')
  let chunks, manifest
  try {
    ;({ chunks, manifest } = readChunks(distDir))
  } catch (err) {
    console.error(`check-bundle-size: ${err.message}`)
    process.exit(2)
  }

  const result = evaluate(chunks, BUDGETS, eagerFiles(manifest))
  const report = formatReport(result)
  console.log(report)

  // Surface the breakdown in the GitHub Actions job summary when running in CI.
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + '\n')
  }

  /* the scripts index.html asks for before MEW runs */
  const htmlFile = path.join(distDir, 'index.html')
  const preloads = existsSync(htmlFile)
    ? checkPreloads(readFileSync(htmlFile, 'utf8'), manifest)
    : null
  if (preloads) {
    console.log(`\n${preloads.line}`)
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${preloads.line}\n`)
    }
  }

  /* each AI provider in its own chunk, loaded when chosen (PERF 4) */
  const providers = checkProviderChunks(manifest)
  console.log(`\n${providers.ok ? providers.line : 'provider chunks: FAIL'}`)
  if (process.env.GITHUB_STEP_SUMMARY && providers.ok) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${providers.line}\n`)
  }

  let group = null
  if (args.includes('--app-group') || process.env.CI === 'true') {
    try {
      group = checkAppGroup()
    } catch (err) {
      console.error(`check-bundle-size: the app-group builds failed: ${err.message}`)
      process.exit(2)
    }
    console.log(`\n${group.summary}`)
    for (const line of group.lines) console.log(line)
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n${group.summary}\n`)
    }
  } else {
    console.log('\napp group: checked in CI; --app-group checks it here (two builds)')
  }

  if (!result.ok || (group && !group.ok) || (preloads && !preloads.ok) || !providers.ok) {
    console.error('\ncheck-bundle-size: FAIL')
    for (const line of result.failures) console.error(`  - ${line}`)
    if (!providers.ok) {
      console.error('  - provider chunks (PROVIDER_CHUNKS, vite.config.ts aiProviders):')
      for (const line of providers.problems) console.error(`    ${line}`)
    }
    if (preloads && !preloads.ok) {
      console.error(`  - ${preloads.line} (ENTRY_PRELOADS_MAX):`)
      for (const line of preloads.problems) console.error(`    ${line}`)
    }
    if (group && !group.ok) {
      console.error(`  - ${group.summary} (scripts/lib/appGroup.mjs, vite.config.ts):`)
      for (const line of group.lines) console.error(`    ${line}`)
      console.error(
        '    A lazy module an eager barrel re-exports: import it from its own file where the lazy side uses it.'
      )
    }
    process.exit(1)
  }
  console.log('\ncheck-bundle-size: OK')
}
