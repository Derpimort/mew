/* Task 87 (the owner's decision), the sample's history: no nudge, brief or
   Settings line states a history as the owner's when it comes from the
   sample. The memory list holds the sample's rows until they go, so this pin
   reads the source, the way #182's pin does, in two halves:

   - every history reader in the store, the executors and the views is fed
     the owner's history: `ownHistory`, or `livedMemory`, which reads through
     it. Never the raw list, neither as `x.memory` nor as a name bound to it
     (`const memory = s.memory`, `useMew((s) => s.memory)`). The gate lets the
     sample's rows through only while the sample week is shown and untouched,
     and post() marks what MEW says then;
   - every view that reads history knows when the sample week is shown
     (`sampleShown`), the one time those rows reach it, so it can show the
     mark and say whose history it is.

   The readers and the views are asserted found first, by name, so a rename
   cannot turn the pin green while it watches nothing. */

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const SRC = fileURLToPath(new URL('../../', import.meta.url))
const STATE = ['state/store.ts', 'state/executors.ts']
function views(dir = 'ui'): string[] {
  const out: string[] = []
  for (const name of readdirSync(join(SRC, dir))) {
    const rel = `${dir}/${name}`
    if (name === '__tests__') continue
    if (statSync(join(SRC, rel)).isDirectory()) out.push(...views(rel))
    else if (name.endsWith('.tsx')) out.push(rel)
  }
  return out
}

/** what turns memory into something MEW says or shows about a past, with
    where the history goes in: an argument's index, or a property's name */
const READERS: Record<string, number | string> = {
  livedEvents: 0,
  detectTaskRules: 0,
  detectPlanPrefs: 0,
  weeklyReview: 1,
  interruptionsLastHour: 0,
  taskDurations: 0,
  estimateFactorByTag: 0,
  usualStart: 0,
  aggregates: 0,
  computeInsights: 0,
  energyProfile: 0,
  weekScaffold: 0,
  fitOffers: 2,
  memoryConsole: 'events',
}

/** the views that read history today, each to be found */
const HISTORY_VIEWS = [
  'PatternsCard',
  'NoticedFromStore',
  'MemoryConsoleFromStore',
  'WeekColumns',
  'WeeklyReviewFromStore',
]

const isFnLike = (n: ts.Node): boolean =>
  ts.isArrowFunction(n) ||
  ts.isFunctionExpression(n) ||
  ts.isFunctionDeclaration(n) ||
  ts.isMethodDeclaration(n)

const nameOf = (fn: ts.Node): string => {
  if ((ts.isMethodDeclaration(fn) || ts.isFunctionDeclaration(fn)) && fn.name)
    return fn.name.getText()
  const p = fn.parent
  if (p && ts.isPropertyAssignment(p)) return p.name.getText()
  if (p && ts.isVariableDeclaration(p)) return p.name.getText()
  if (p && ts.isCallExpression(p) && ts.isVariableDeclaration(p.parent))
    return p.parent.name.getText() // memo(function X …), forwardRef(…)
  return '(anonymous)'
}

const RAW_READ = /(^|[^\w.])(\w+|get\(\))\.memory\b/
const RAW_SUBSCRIPTION = /^useMew\(\(\w+\) => \w+\.memory\)$/

const calleeName = (call: ts.CallExpression): string => {
  const e = call.expression
  return ts.isPropertyAccessExpression(e) ? e.name.text : e.getText()
}

const historyArg = (call: ts.CallExpression, at: number | string): ts.Node | undefined => {
  if (typeof at === 'number') return call.arguments[at]
  const obj = call.arguments[0]
  if (!obj || !ts.isObjectLiteralExpression(obj)) return undefined
  const prop = obj.properties.find(
    (p): p is ts.PropertyAssignment | ts.ShorthandPropertyAssignment =>
      (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && p.name.getText() === at
  )
  if (!prop) return undefined
  return ts.isPropertyAssignment(prop) ? prop.initializer : prop.name
}

interface Read {
  file: string
  line: number
  reader: string
  owner: string
  arg: string
  raw: boolean
}

/** every reader call, with whether its history is the raw list */
function reads(files: string[]): Read[] {
  const out: Read[] = []
  for (const file of files) {
    const sf = ts.createSourceFile(
      file,
      readFileSync(join(SRC, file), 'utf8'),
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    )
    /* names bound to the raw list, per function */
    const bound = new Map<ts.Node, Set<string>>()
    const enclosing = (n: ts.Node): ts.Node[] => {
      const fns: ts.Node[] = []
      for (let up = n.parent; up; up = up.parent) if (isFnLike(up)) fns.push(up)
      return fns
    }
    const bind = (n: ts.Node): void => {
      if (ts.isVariableDeclaration(n) && n.initializer && ts.isIdentifier(n.name)) {
        const init = n.initializer.getText()
        if (/^(\w+|get\(\))\.memory$/.test(init) || RAW_SUBSCRIPTION.test(init)) {
          const [fn] = enclosing(n)
          if (fn) {
            if (!bound.has(fn)) bound.set(fn, new Set())
            bound.get(fn)!.add(n.name.text)
          }
        }
      }
      n.forEachChild(bind)
    }
    bind(sf)
    const walk = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && Object.prototype.hasOwnProperty.call(READERS, calleeName(n))) {
        const reader = calleeName(n)
        const arg = historyArg(n, READERS[reader])
        if (arg) {
          const text = arg.getText()
          const fns = enclosing(n)
          const names = fns.flatMap((f) => [...(bound.get(f) ?? [])])
          const raw =
            RAW_READ.test(text) || names.some((name) => new RegExp(`\\b${name}\\b`).test(text))
          out.push({
            file,
            line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1,
            reader,
            owner: fns[0] ? nameOf(fns[0]) : '(top level)',
            arg: text,
            raw,
          })
        }
      }
      n.forEachChild(walk)
    }
    walk(sf)
  }
  return out
}

/** every view function that subscribes to the history, and whether it
    reads sampleShown */
function historyViews(): { name: string; file: string; knowsSample: boolean }[] {
  const out: { name: string; file: string; knowsSample: boolean }[] = []
  for (const file of views()) {
    const sf = ts.createSourceFile(
      file,
      readFileSync(join(SRC, file), 'utf8'),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX
    )
    const walk = (n: ts.Node): void => {
      if (ts.isFunctionDeclaration(n) || (isFnLike(n) && nameOf(n) !== '(anonymous)')) {
        const text = n.getText()
        const own = /useMew\((livedMemory|ownHistory)\)/.test(text)
        const top = !(() => {
          for (let up = n.parent; up; up = up.parent) if (isFnLike(up)) return true
          return false
        })()
        if (own && top)
          out.push({ name: nameOf(n), file, knowsSample: /\bsampleShown\b/.test(text) })
      }
      n.forEachChild(walk)
    }
    walk(sf)
  }
  return out
}

describe('task 87: the sample’s history reaches no line as the owner’s', () => {
  it('the readers and the views are found, by name', () => {
    const found = new Set(reads([...STATE, ...views()]).map((r) => r.reader))
    for (const reader of Object.keys(READERS)) expect(found, reader).toContain(reader)
    const named = historyViews().map((v) => v.name)
    for (const view of HISTORY_VIEWS) expect(named, view).toContain(view)
  })

  it('every history reader is fed the owner’s history, never the raw memory list', () => {
    const raw = reads([...STATE, ...views()])
      .filter((r) => r.raw)
      .map((r) => `${r.owner} feeds ${r.reader} "${r.arg}" at ${r.file}:${r.line}`)
    expect(raw).toEqual([])
  })

  it('every view that reads history knows when the sample week is shown, to mark it', () => {
    const blind = historyViews()
      .filter((v) => !v.knowsSample)
      .map((v) => `${v.name} (${v.file}) reads history without sampleShown`)
    expect(blind).toEqual([])
  })
})

/* Review B2: two of MEW's stories are told from the week's blocks, not its
   memory: the week's review (what to celebrate and what to carry) and the
   day's debrief, which a brain keeps on the day page. Once the owner acts,
   the sample's blocks stay on the week, marked, until "clear the sample";
   neither story tells them as the owner's. So each is fed the owner's week
   (`ownWeek`, or the engine's `ownBlocks`, which the store fills from it),
   positively, by name; and every engine input the store builds carries it.
   Review M1: so are the counts of the week's planned and done time, which
   the time answer and the budget ledger say as the owner's. */

/** what tells a story from the week's blocks, with where the week goes in */
const STORY_READERS: Record<string, number> = {
  weeklyReview: 0,
  dayDebrief: 0,
  /* review M1: what counts the week's planned and done time as the owner's:
     the time answer's rollup and the budget ledger's readers */
  rollup: 0,
  budgetLedger: 0,
  ledgerLine: 0,
  standingText: 0,
}
const ENGINE = 'domain/nudges/engine.ts'
/* review M1: the ledger's readers outside the store: the budgets reply and
   the model's context, the week's fit, and the planner's budget term */
const LEDGER_READS = ['domain/planningContext.ts', 'domain/weekFit.ts', 'domain/plannerTerms.ts']
const OWN_WEEK = /\bown(Week|Blocks)\b/

/* Review round 8, m1: a reader added in a file of its own is read too, so
   the pin reads every source file the app ships: everything under app/src
   that is not a test. */
function sourceFiles(dir = ''): string[] {
  const out: string[] = []
  for (const name of readdirSync(join(SRC, dir))) {
    const rel = dir ? `${dir}/${name}` : name
    if (name === '__tests__') continue
    if (statSync(join(SRC, rel)).isDirectory()) out.push(...sourceFiles(rel))
    else if (/\.tsx?$/.test(name) && !/\.(test|spec)\.tsx?$|\.d\.ts$/.test(name)) out.push(rel)
  }
  return out
}

/** the files the pin reads */
const storyFiles = (): string[] => [...STATE, ...views(), ENGINE, ...LEDGER_READS]

/** a reader's own declaration, whose calls pass on the week it was given
    (the ledger's lines through `ledgerLine`, its counts through `rollup`) */
const passesOn = (_fns: ts.Node[]): boolean => false

/** every story reader's call, with whether its week is the owner's: named
    as such, or a name bound to it in an enclosing function */
function storyReads(files: string[]): (Read & { own: boolean })[] {
  return files.flatMap((file) => storyReadsIn(file, readFileSync(join(SRC, file), 'utf8')))
}

/** one file's story reader calls, from its text (the m1 rows pass their own) */
function storyReadsIn(file: string, text: string): (Read & { own: boolean })[] {
  const out: (Read & { own: boolean })[] = []
  const sf = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )
  const enclosing = (n: ts.Node): ts.Node[] => {
    const fns: ts.Node[] = []
    for (let up = n.parent; up; up = up.parent) if (isFnLike(up)) fns.push(up)
    return fns
  }
  const ownNames = new Map<ts.Node, Set<string>>()
  const bind = (n: ts.Node): void => {
    if (ts.isVariableDeclaration(n) && n.initializer && ts.isIdentifier(n.name)) {
      if (OWN_WEEK.test(n.initializer.getText())) {
        const [fn] = enclosing(n)
        if (fn) {
          if (!ownNames.has(fn)) ownNames.set(fn, new Set())
          ownNames.get(fn)!.add(n.name.text)
        }
      }
    }
    n.forEachChild(bind)
  }
  bind(sf)
  const walk = (n: ts.Node): void => {
    if (
      ts.isCallExpression(n) &&
      Object.prototype.hasOwnProperty.call(STORY_READERS, calleeName(n))
    ) {
      const reader = calleeName(n)
      const arg = n.arguments[STORY_READERS[reader]]
      const fns = enclosing(n)
      if (arg && !passesOn(fns)) {
        const text = arg.getText()
        const names = fns.flatMap((f) => [...(ownNames.get(f) ?? [])])
        const own = OWN_WEEK.test(text) || names.some((name) => new RegExp(`^${name}$`).test(text))
        out.push({
          file,
          line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1,
          reader,
          owner: fns[0] ? nameOf(fns[0]) : '(top level)',
          arg: text,
          raw: !own,
          own,
        })
      }
    }
    n.forEachChild(walk)
  }
  walk(sf)
  return out
}

/** the engine inputs the store builds, with what each passes as ownBlocks */
function engineInputs(): { line: number; ownBlocks: string | null }[] {
  const file = 'state/store.ts'
  const sf = ts.createSourceFile(
    file,
    readFileSync(join(SRC, file), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  )
  const out: { line: number; ownBlocks: string | null }[] = []
  const walk = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && calleeName(n) === 'buildCtx') {
      const obj = n.arguments[0]
      const prop =
        obj && ts.isObjectLiteralExpression(obj)
          ? obj.properties.find(
              (p): p is ts.PropertyAssignment | ts.ShorthandPropertyAssignment =>
                (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) &&
                p.name.getText() === 'ownBlocks'
            )
          : undefined
      out.push({
        line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1,
        ownBlocks: !prop
          ? null
          : ts.isPropertyAssignment(prop)
            ? prop.initializer.getText()
            : prop.name.getText(),
      })
    }
    n.forEachChild(walk)
  }
  walk(sf)
  return out
}

describe('task 87: the sample’s blocks reach no story of the week as the owner’s', () => {
  const files = storyFiles()

  it('the story readers are found, by name: the review in the store and its view, the debrief in the engine, the time answer and the ledger’s readers', () => {
    const found = storyReads(files).map((r) => `${r.reader} in ${r.file}`)
    expect(found).toContain('weeklyReview in state/store.ts')
    expect(found).toContain('weeklyReview in ui/components/WeeklyReview.tsx')
    expect(found).toContain(`dayDebrief in ${ENGINE}`)
    /* review M1 */
    expect(found).toContain('rollup in state/executors.ts')
    expect(found).toContain('budgetLedger in domain/planningContext.ts')
    expect(found).toContain('ledgerLine in domain/planningContext.ts')
    expect(found).toContain('standingText in domain/planningContext.ts')
    expect(found).toContain('budgetLedger in domain/weekFit.ts')
    expect(found).toContain('ledgerLine in domain/plannerTerms.ts')
    expect(engineInputs().length, 'the store builds the engine’s inputs').toBeGreaterThan(0)
  })

  it('every story told from the week’s blocks reads the owner’s week, never the raw block list', () => {
    const raw = storyReads(files)
      .filter((r) => !r.own)
      .map((r) => `${r.owner} feeds ${r.reader} "${r.arg}" at ${r.file}:${r.line}`)
    expect(raw).toEqual([])
  })

  /* review round 8, m1 */
  it('the pin reads every source file under app/src, so a reader in a new file is read', () => {
    const all = sourceFiles()
    expect(all, 'the walk finds the source').toContain('state/store.ts')
    expect(all, 'the walk finds the source').toContain('domain/ledger.ts')
    expect(
      all.filter((f) => /__tests__|\.test\./.test(f)),
      'and no test'
    ).toEqual([])
    expect(all.filter((f) => !files.includes(f))).toEqual([])
  })

  it('a reader’s own body passes its week on; the same call anywhere else, in its file or a new one, is read', () => {
    /* a day plan's cap in a file of its own, fed the raw week */
    const fresh = storyReadsIn(
      'domain/dayCap.ts',
      'export function dayCap(s: S) {\n  return ledgerLine(s.blocks, m, spec, days, today)\n}\n'
    )
    expect(fresh.map((r) => `${r.owner}: ${r.reader}(${r.arg}) raw=${r.raw}`)).toEqual([
      'dayCap: ledgerLine(s.blocks) raw=true',
    ])
    /* the ledger's own line passes on its week; a cap beside it does not */
    const ledgerLike = storyReadsIn(
      'domain/ledger.ts',
      [
        'export function budgetLedger(blocks: B, prefs: P, days: D, today: T) {',
        '  return prefs.flatMap((p) => [ledgerLine(blocks, p.match, p.spec, days, today)])',
        '}',
        'export function dayCap(s: S) {',
        '  return ledgerLine(s.blocks, m, spec, days, today)',
        '}',
        '',
      ].join('\n')
    )
    expect(ledgerLike.map((r) => `${r.owner}: ${r.reader}(${r.arg}) raw=${r.raw}`)).toEqual([
      'dayCap: ledgerLine(s.blocks) raw=true',
    ])
  })

  it('every engine input the store builds carries the owner’s week, for the debrief', () => {
    const blind = engineInputs()
      .filter((i) => !(i.ownBlocks && OWN_WEEK.test(i.ownBlocks)))
      .map((i) => `buildCtx at state/store.ts:${i.line} passes ownBlocks ${i.ownBlocks}`)
    expect(blind).toEqual([])
  })
})
