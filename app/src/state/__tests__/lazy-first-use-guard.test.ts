/* PERF 1, the guard: the modules that load on first use stay out of the first
   load. Each must be unreachable from the entry (src/main.tsx) through static
   imports that carry a value; import() is the only way in, and `import type`
   is free. (With verbatimModuleSyntax, an `import { type X }` still loads the
   module, so only `import type` / `export type` count as free.) The last test
   adds each eager import back and checks that its guard trips. */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const SRC = path.resolve(__dirname, '../..')
const ENTRY = path.join(SRC, 'main.tsx')

/** Each lazy module, with the file that loads it through import(). */
const LAZY: { module: string; loader: string }[] = [
  { module: 'state/calendarChunk.ts', loader: 'state/store.ts' },
  { module: 'state/calendarActions.ts', loader: 'state/store.ts' },
  { module: 'adapters/calendar/live.ts', loader: 'state/store.ts' },
  { module: 'adapters/calendar/google.ts', loader: 'state/store.ts' },
  { module: 'adapters/calendar/googleEvent.ts', loader: 'state/store.ts' },
  { module: 'adapters/calendar/sync.ts', loader: 'state/store.ts' },
  { module: 'adapters/calendar/ics.ts', loader: 'state/store.ts' },
  { module: 'adapters/calendar/allDay.ts', loader: 'state/store.ts' },
  { module: 'state/seed.ts', loader: 'state/store.ts' },
  /* task 233: the sample week's plans and marks, for the seed and the push */
  { module: 'domain/sampleWeek.ts', loader: 'state/store.ts' },
  { module: 'adapters/model/tools.ts', loader: 'state/store.ts' },
  { module: 'domain/mover.ts', loader: 'state/store.ts' },
  { module: 'state/backupCare.ts', loader: 'state/store.ts' },
  /* task 185: the sample pass, loaded at a start whose memory may hold one */
  { module: 'domain/sampleHistory.ts', loader: 'state/store.ts' },
  { module: 'adapters/desktopShell.ts', loader: 'adapters/desktop.ts' },
  { module: 'ui/components/CommandPalette.tsx', loader: 'ui/components/CommandPaletteHost.tsx' },
  { module: 'ui/components/GlobalSearch.tsx', loader: 'ui/components/CommandPaletteHost.tsx' },
  { module: 'ui/components/QuickCapture.tsx', loader: 'ui/components/CommandPaletteHost.tsx' },
  { module: 'ui/components/WeeklyReview.tsx', loader: 'ui/pages/MainPage.tsx' },
  /* PERF 2: the brain stack, loaded on first brain use (state/lazyBrain.ts) */
  { module: 'adapters/brain/brainStack.ts', loader: 'state/store.ts' },
  { module: 'adapters/brain/gbrainHttp.ts', loader: 'state/store.ts' },
  { module: 'adapters/brain/senses.ts', loader: 'state/store.ts' },
  { module: 'adapters/brain/records.ts', loader: 'state/store.ts' },
  /* PERF 15: the Week's columns and what only they pull in */
  { module: 'ui/components/WeekColumns.tsx', loader: 'ui/pages/MainPage.tsx' },
  { module: 'ui/components/weekKeys.ts', loader: 'ui/pages/MainPage.tsx' },
  { module: 'ui/components/useGridDrag.ts', loader: 'ui/pages/MainPage.tsx' },
  { module: 'ui/components/allDayLane.ts', loader: 'ui/pages/MainPage.tsx' },
  { module: 'ui/components/lanes.ts', loader: 'ui/pages/MainPage.tsx' },
  { module: 'ui/components/hoverPreview.ts', loader: 'ui/pages/MainPage.tsx' },
  /* VIEW 5: the drawing of an option's picture, loaded on the first hover or
     focus on an option (ui/focus/ghostLoad.ts) */
  { module: 'ui/focus/ghostDrawing.ts', loader: 'ui/focus/ghostLoad.ts' },
  { module: 'ui/focus/ghostLayers.tsx', loader: 'ui/focus/ghostLoad.ts' },
  { module: 'ui/focus/ghostModel.ts', loader: 'ui/focus/ghostLoad.ts' },
  /* PERF 17: the key probe, which only the key screens (Onboarding, opened from
     MainPage; Settings) import. The build's `app` group takes every module on
     the entry's static chain, so this guard is what keeps it in their chunk. */
  { module: 'adapters/model/validate.ts', loader: 'ui/pages/MainPage.tsx' },
  /* PERF 28 (task 216): the model contract and the search refusals, which only
     lazy chunks import (the AI adapter, web research, the plan route, the key
     probe, Settings). They are on scripts/lib/mainModules.mjs's MAIN_DENY too,
     which the bundle job reads in the build. */
  { module: 'adapters/model/contract.ts', loader: 'ui/pages/MainPage.tsx' },
  { module: 'adapters/model/searchRefusals.ts', loader: 'ui/pages/MainPage.tsx' },
  /* PERF 8 (task 119): the keyless floor, loaded at the start: the grammar,
     the rules floor and its line reads (task 144), and the chip resolver */
  { module: 'adapters/model/keylessFloor.ts', loader: 'adapters/model/keylessChunk.ts' },
  { module: 'domain/parse.ts', loader: 'adapters/model/keylessChunk.ts' },
  { module: 'adapters/model/rules.ts', loader: 'adapters/model/keylessChunk.ts' },
  { module: 'adapters/model/lineReads.ts', loader: 'adapters/model/keylessChunk.ts' },
  { module: 'domain/chipEffect.ts', loader: 'adapters/model/keylessChunk.ts' },
  /* task 86: the plain-talk rule readers, which only the grammar reads */
  { module: 'domain/plainRules.ts', loader: 'adapters/model/keylessChunk.ts' },
  /* PERF 5 (task 63): Motion's animation features, loaded after the first paint */
  { module: 'ui/motion/motionFeatures.ts', loader: 'ui/motion/lazyFeatures.ts' },
  /* PERF 25 (task 204): the tool executors, loaded at idle once the week is on
     screen, and the modules only they import */
  { module: 'state/executors.ts', loader: 'state/executorsChunk.ts' },
  { module: 'domain/batch.ts', loader: 'state/executorsChunk.ts' },
  { module: 'domain/dayShape.ts', loader: 'state/executorsChunk.ts' },
  { module: 'domain/fit.ts', loader: 'state/executorsChunk.ts' },
  { module: 'domain/listing.ts', loader: 'state/executorsChunk.ts' },
  { module: 'domain/planAcross.ts', loader: 'state/executorsChunk.ts' },
  { module: 'domain/planningContext.ts', loader: 'state/executorsChunk.ts' },
  { module: 'domain/split.ts', loader: 'state/executorsChunk.ts' },
  { module: 'domain/timeRange.ts', loader: 'state/executorsChunk.ts' },
]

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return name === '__tests__' ? [] : sourceFiles(full)
    return /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !name.endsWith('.d.ts')
      ? [full]
      : []
  })
}

function resolve(from: string, spec: string): string | null {
  const base = path.resolve(path.dirname(from), spec)
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
  ])
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  return null
}

/** The files each file loads with a static import or re-export that carries
    a value (relative specifiers only: packages are not ours to split). */
function staticEdges(file: string, text: string): string[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const out: string[] = []
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) && !ts.isExportDeclaration(st)) continue
    const spec = st.moduleSpecifier
    if (!spec || !ts.isStringLiteral(spec) || !spec.text.startsWith('.')) continue
    const typeOnly = ts.isImportDeclaration(st)
      ? st.importClause?.isTypeOnly === true
      : st.isTypeOnly
    if (typeOnly) continue
    const target = resolve(file, spec.text)
    if (target) out.push(target)
  }
  return out
}

/** Every source file's static edges, parsed once. */
let parsed: Map<string, string[]> | null = null
function staticGraph(): Map<string, string[]> {
  parsed ??= new Map(sourceFiles(SRC).map((f) => [f, staticEdges(f, readFileSync(f, 'utf8'))]))
  return parsed
}

/** The chain of static imports from the entry to `target`, or null when only
    import() reaches it. `extra` adds one line to one file, for the self-check. */
function eagerChain(target: string, extra?: { file: string; line: string }): string[] | null {
  const edges = new Map(staticGraph())
  if (extra) {
    const file = path.join(SRC, extra.file)
    edges.set(file, [...staticEdges(file, extra.line), ...(edges.get(file) ?? [])])
  }
  const goal = path.join(SRC, target)
  const via = new Map<string, string>([[ENTRY, '']])
  const queue = [ENTRY]
  while (queue.length) {
    const file = queue.shift()!
    if (file === goal) {
      const chain = [file]
      for (let at = via.get(file)!; at; at = via.get(at)!) chain.unshift(at)
      return chain.map((f) => path.relative(SRC, f))
    }
    for (const next of edges.get(file) ?? [])
      if (!via.has(next)) {
        via.set(next, file)
        queue.push(next)
      }
  }
  return null
}

/** The specifier from `loader` to `module`, the way a careless edit would write it. */
function eagerImport(loader: string, module: string): string {
  let rel = path.relative(path.dirname(loader), module).replace(/\.tsx?$/, '')
  if (!rel.startsWith('.')) rel = `./${rel}`
  return `import * as eager from '${rel}'`
}

describe('PERF 1 — what loads on first use stays out of the first load', () => {
  it.each(LAZY)('$module is reached through import() alone', ({ module }) => {
    expect(eagerChain(module)).toBeNull()
  })

  it('each guard trips when its eager import comes back', () => {
    for (const { module, loader } of LAZY) {
      const chain = eagerChain(module, { file: loader, line: eagerImport(loader, module) })
      expect(chain, module).not.toBeNull()
      expect(chain!.at(-2), module).toBe(loader)
      expect(chain!.at(-1), module).toBe(module)
    }
  })
  /* a source walk: under v8 coverage (the desktop workflow's coverage job) its first row, which
     builds the import graph, took 2,476 ms in run 53035824599 and 4,530 ms in run 53039154253.
     The run varies about 2.2x between runners, so 30 s is about 6.6x the slower one */
}, 30_000)

/* PERF 16 (task 135): DS-1's answers to the restore offer live in
   state/backupCare.ts, and their lines in state/backupLines.ts, which rides
   the same chunk (#291 J7). A copy of a line, or of the answer, in any module
   the first load reaches puts its weight back in main. */
const ANSWERS = {
  modules: ['state/backupCare.ts', 'state/backupLines.ts'],
  names: ['answerOffer'],
  lines: [
    'is gone now, so this week stays as it is',
    'opened as something other than a MEW backup',
    'Starting fresh. Your earlier backup',
    'is still out of reach, so it stays as it is',
  ],
}

/** Every file the entry reaches through static imports that carry a value. */
function eagerFiles(): Set<string> {
  const edges = staticGraph()
  const seen = new Set([ENTRY])
  const queue = [ENTRY]
  while (queue.length)
    for (const next of edges.get(queue.shift()!) ?? [])
      if (!seen.has(next)) {
        seen.add(next)
        queue.push(next)
      }
  return seen
}

/** The names a file declares itself (functions, classes, variables). */
function declaredNames(file: string): Set<string> {
  const names = new Set<string>()
  const visit = (node: ts.Node) => {
    if (
      (ts.isFunctionDeclaration(node) ||
        ts.isClassDeclaration(node) ||
        ts.isVariableDeclaration(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isPropertyAssignment(node)) &&
      node.name &&
      ts.isIdentifier(node.name)
    )
      names.add(node.name.text)
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true))
  return names
}

describe('PERF 16 — the answers to the restore offer stay in their chunk', () => {
  it('no file the first load reaches declares the answer or carries its lines', () => {
    const eager = eagerFiles()
    expect(eager.has(path.join(SRC, 'state/store.ts'))).toBe(true)
    for (const module of ANSWERS.modules)
      expect(eager.has(path.join(SRC, module)), module).toBe(false)
    for (const file of eager) {
      const text = readFileSync(file, 'utf8')
      const names = declaredNames(file)
      for (const name of ANSWERS.names)
        expect(names.has(name), path.relative(SRC, file)).toBe(false)
      for (const line of ANSWERS.lines)
        expect(text.includes(line), `${path.relative(SRC, file)}: ${line}`).toBe(false)
    }
  })

  it('the chunk holds each of them, so the guard looks for what is there', () => {
    const files = ANSWERS.modules.map((module) => path.join(SRC, module))
    const text = files.map((file) => readFileSync(file, 'utf8')).join('\n')
    const names = new Set(files.flatMap((file) => [...declaredNames(file)]))
    for (const name of ANSWERS.names) expect(names.has(name), name).toBe(true)
    for (const line of ANSWERS.lines) expect(text.includes(line), line).toBe(true)
  })
  /* a source walk: under v8 coverage (the desktop workflow's coverage job) its first row took
     1,482 ms in run 53035824599 and 3,112 ms in run 53039154253. The run varies about
     2.2x between runners, so 30 s is about 9.6x the slower one */
}, 30_000)

/* Task 86: the readers for a rule said in plain talk ("I stop work at 16:45")
   are the keyless floor's grammar's alone. A module the first load reaches
   that declares one (planPrefs.ts is one: the console and the store read it)
   puts its regexes back in main, +2.9 KB the first time. */
const PLAIN_READERS = {
  module: 'domain/plainRules.ts',
  names: ['plainRule', 'parseFlexSaid', 'parseWorkStop', 'parseWeeklyCount', 'parseOrderSaid'],
}

describe('task 86 — the plain-talk readers stay in the keyless floor’s chunk', () => {
  it('no file the first load reaches declares one', () => {
    const eager = eagerFiles()
    expect(eager.has(path.join(SRC, 'domain/planPrefs.ts'))).toBe(true)
    expect(eager.has(path.join(SRC, PLAIN_READERS.module))).toBe(false)
    const found = [...eager].flatMap((file) =>
      PLAIN_READERS.names
        .filter((name) => declaredNames(file).has(name))
        .map((name) => `${path.relative(SRC, file)} declares ${name}`)
    )
    expect(found).toEqual([])
  })

  it('their module declares each, so the guard looks for what is there', () => {
    const names = declaredNames(path.join(SRC, PLAIN_READERS.module))
    for (const name of PLAIN_READERS.names) expect(names.has(name), name).toBe(true)
  })
  /* a source walk: under v8 coverage (the desktop workflow's coverage job) its first row took
     6,546 ms in run 53035824599 and 14,266 ms in run 53039154253. The run varies about
     2.2x between runners, so 60 s is about 4.2x the slower one */
}, 60_000)
