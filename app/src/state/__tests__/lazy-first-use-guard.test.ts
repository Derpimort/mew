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
  { module: 'adapters/calendar/live.ts', loader: 'state/store.ts' },
  { module: 'adapters/calendar/google.ts', loader: 'state/store.ts' },
  { module: 'adapters/calendar/googleEvent.ts', loader: 'state/store.ts' },
  { module: 'adapters/calendar/sync.ts', loader: 'state/store.ts' },
  { module: 'adapters/calendar/ics.ts', loader: 'state/store.ts' },
  { module: 'adapters/calendar/allDay.ts', loader: 'state/store.ts' },
  { module: 'state/seed.ts', loader: 'state/store.ts' },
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
})
