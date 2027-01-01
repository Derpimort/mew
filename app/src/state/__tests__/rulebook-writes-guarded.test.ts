/* #182 — a fifth rulebook tap cannot arrive unguarded.

   The fix for #182 was four call sites given a snapshot by hand, and four sites
   fixed by hand is a convention, not a guarantee. #165 is the same argument one
   floor down: the arity pin exists because "remember the third place" failed.
   This is that pin for the rulebook.

   THE RULE, and it is about KINDS rather than names so a rename cannot escape
   it: `learned_rule`, `dismissed_rule` and `preference` are the three memory
   kinds the OWNER creates and removes — the rulebook, the thing the memory
   console edits. Every write of one must sit inside a snapshot and a mark, so
   "undo that" reaches it instead of walking past it into unrelated work. MEW's
   own bookkeeping (`completed`, `drift`, `rest_kept`, `nudge_outcome`,
   `interruption`) is out of scope BY KIND: the owner did not write it, and
   #130's guard deliberately ignores it.

   THE SCOPE THAT COUNTS IS THE TIGHT ONE, and getting this wrong is how the
   check would pass while being useless. Asking "does the enclosing function
   mention snapshotForUndo" lets a new `case` in a big switch through, because a
   SIBLING case's snapshot satisfies it — measured: under that looser rule all
   ten sites read guarded, including ones that are not. So the search stops at
   the first `case`/`default` clause or function boundary, and a new case must
   carry its own.

   THREE EXEMPTIONS, NAMED WITH THEIR REASONS, and the list is checked for stale
   entries the way check-shoot-reachable checks KNOWN_BROKEN — an exemption that
   stops matching anything is a lie that reads like caution. */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const STORE = fileURLToPath(new URL('../store.ts', import.meta.url))
/* PERF 25 (task 204): the executors and the helpers only they use moved, as
   they were, to their own chunk; the store reaches them as `ex().execX(…)`.
   The pin reads both files, and a call through `ex()` counts as the call. */
const EXECUTORS = fileURLToPath(new URL('../executors.ts', import.meta.url))
const SOURCES = [STORE, EXECUTORS]

/** the name a call reaches: `name(…)`, or `ex().name(…)` into the executors */
const calleeOf = (call: ts.CallExpression): string => {
  const e = call.expression
  return ts.isPropertyAccessExpression(e) &&
    ts.isCallExpression(e.expression) &&
    e.expression.getText() === 'ex()'
    ? e.name.text
    : e.getText()
}

/** the memory kinds the owner authors and can take back */
const RULEBOOK = new Set(['learned_rule', 'dismissed_rule', 'preference'])

/** Guarded one level up instead of in place, and why that is right:
    - `execRemember` is reached through `runChange` from the executor wrapper,
      which snapshots before it and marks after — the tool path's own shape.
    - `execUndo` IS the undo: it drops memory while restoring a snapshot, so a
      snapshot of its own would be a loop.
    - `keepUndoneHere` is part of that undo (task 72, M11): with the switch
      off, when the brain does not take the undo, it keeps the undo here newer
      than the step's copy (a dismissal for a learned rule it let go, a fresh
      row for a rule or preference it put back). A snapshot of its own would
      make the next "undo that" take back the undo's bookkeeping.
    - `undoAdoption` is a brain adoption's own undo (task 78, M10), as
      `execUndo` is the owner's: the adoption keeps the rows it replaced, and
      this puts them back. A snapshot of its own would take the owner's
      pending undo, which is the bug M10 fixed.
    - `reopenDone` (task 88) deletes a `completed` event, MEW's own
      bookkeeping by kind, when a done block opens again. Its callers guard
      it one level up: the checkbox and the card take a snapshot and a mark
      around it, and the floor's uncomplete runs through runChange.
    - `openFirstWeek` (task 87) lets the demo week go when onboarding ends on
      a profile that holds nothing of the owner's own. It runs only while no
      rule is theirs (`nothingOwn`), so what it deletes is the demo's history
      and MEW's own bookkeeping about it, never a rule; and "undo that" must
      not bring the demo back.
    - `takeBackRestoreSends` (task 290) is part of a put-back, a restore's
      own way back. With the switch turned on since the restore, it keeps the
      brain's own rules as rows here, since the copy from before holds none
      of them. The put-back's landing lets any undo go (no undo reaches
      across it), and a snapshot of its own would make the next "undo that"
      retire the brain's own rules: the loss these rows prevent. An owner step
      made between the landing and these rows keeps them through its undo too:
      that undo takes back only the rows logged before its mark (task 78, M2). */
const EXEMPT = [
  'execRemember',
  'execUndo',
  'keepUndoneHere',
  'undoAdoption',
  'reopenDone',
  'openFirstWeek',
  'takeBackRestoreSends',
]

/** PLANNER slice 2: the shared cores behind forget and reorder. A core writes
    unguarded on purpose (its callers take the one snapshot for the whole
    change), and is exempt ONLY while every call to it passes the same tight
    rule a write does: a snapshot and a mark in its own scope, or inside another
    core, or inside a tool-path function. `reorderCore` is the reorder and its
    reply, shared by reorder_priorities and a ranked remember (review #255).
    `keepObserved` (slice 8) keeps a rule the owner confirmed from an offer;
    the offer's tap takes the one snapshot around it. `dropPrefRows` (task 86)
    takes back exactly the rows one line wrote, for its "make it a to-do" tap. */
const CORES = [
  'forgetPrefCore',
  'keepPrefs',
  'applyPriorityOrder',
  'reorderCore',
  'keepObserved',
  'dropPrefRows',
]
/** reached only through runChange from the executor wrapper (execRemember's
    reason above); the pin checks that every call to the pinned ones sits
    inside runChange. (execRemember itself is also called by the console's
    saveStandingPref and a nudge action, older paths this slice leaves as
    they are.) */
const TOOL_PATH = ['execRemember', 'execForget', 'execReorderPriorities', 'execRuleToTodo']
/* task 86: execRuleToTodo ("make it a to-do") takes back its line's row
   through the core and captures the words, under the one snapshot its
   wrapper takes */
const PINNED_TOOL_PATH = ['execForget', 'execReorderPriorities', 'execRuleToTodo']

interface Site {
  file: string
  line: number
  kind: string
  owner: string
  guarded: boolean
}

/** every call to `names`, with the function it sits in and whether its tight
    scope holds a snapshot and a mark (or runChange) */
function callSites(
  names: string[]
): { callee: string; owner: string; scope: string; viaRunChange: boolean }[] {
  const out: { callee: string; owner: string; scope: string; viaRunChange: boolean }[] = []
  const walk = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && names.includes(calleeOf(n))) {
      const scope: string[] = []
      let owner = '(top level)'
      let up: ts.Node | undefined = n.parent
      let bounded = false
      /* `runChange('x', args, () => execX(args))`: the arrow is the call's
         own scope, and runChange is the call around that arrow */
      const fn = (() => {
        let f: ts.Node | undefined = n.parent
        while (f && !isFnLike(f)) f = f.parent
        return f
      })()
      const viaRunChange =
        !!fn &&
        ts.isArrowFunction(fn) &&
        ts.isCallExpression(fn.parent) &&
        fn.parent.expression.getText() === 'runChange'
      while (up) {
        if (!bounded) scope.push(up.getText())
        if (!bounded && (ts.isCaseClause(up) || ts.isDefaultClause(up) || isFnLike(up)))
          bounded = true
        if (isFnLike(up) && owner === '(top level)') owner = nameOf(up)
        if (owner !== '(top level)' && bounded) break
        up = up.parent
      }
      out.push({ callee: calleeOf(n), owner, scope: scope.join('\n'), viaRunChange })
    }
    n.forEachChild(walk)
  }
  for (const file of SOURCES)
    walk(ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true))
  return out
}

const isFnLike = (n: ts.Node): boolean =>
  ts.isArrowFunction(n) ||
  ts.isFunctionExpression(n) ||
  ts.isFunctionDeclaration(n) ||
  ts.isMethodDeclaration(n)

const nameOf = (fn: ts.Node): string => {
  if (ts.isMethodDeclaration(fn) && fn.name) return fn.name.getText()
  if (ts.isFunctionDeclaration(fn) && fn.name) return fn.name.getText()
  const p = fn.parent
  if (p && ts.isPropertyAssignment(p)) return p.name.getText()
  if (p && ts.isVariableDeclaration(p)) return p.name.getText()
  return '(anonymous)'
}

function rulebookSites(): Site[] {
  const sites: Site[] = []
  let sf: ts.SourceFile

  /* ancestors of the write, up to and INCLUDING the first case clause or
     function body — never past it, so sibling cases cannot vouch for it */
  const guardScope = (call: ts.Node): ts.Node[] => {
    const out: ts.Node[] = []
    let up: ts.Node | undefined = call.parent
    while (up) {
      out.push(up)
      if (ts.isCaseClause(up) || ts.isDefaultClause(up) || isFnLike(up)) break
      up = up.parent
    }
    return out
  }

  const walk = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      const callee = n.expression.getText()
      let kind: string | null = null
      if (
        callee === 'logMemory' &&
        n.arguments[0] &&
        ts.isObjectLiteralExpression(n.arguments[0])
      ) {
        for (const p of n.arguments[0].properties)
          if (
            ts.isPropertyAssignment(p) &&
            p.name.getText() === 'kind' &&
            ts.isStringLiteral(p.initializer)
          )
            kind = p.initializer.text
        if (kind && !RULEBOOK.has(kind)) kind = null
      } else if (callee === 'persistDeleteMemory') {
        /* a delete names no kind at the call, so every one counts and an
           exemption is how a non-rulebook delete is accounted for */
        kind = 'delete'
      }
      if (kind) {
        const text = guardScope(n)
          .map((x) => x.getText())
          .join('\n')
        let owner = '(top level)'
        let up: ts.Node | undefined = n.parent
        while (up) {
          if (isFnLike(up)) {
            owner = nameOf(up)
            break
          }
          up = up.parent
        }
        sites.push({
          file: sf.fileName.endsWith('executors.ts') ? 'executors.ts' : 'store.ts',
          line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1,
          kind,
          owner,
          guarded:
            text.includes('snapshotForUndo()') &&
            (text.includes('markUndoLeft()') || text.includes('runChange(')),
        })
      }
    }
    n.forEachChild(walk)
  }
  for (const file of SOURCES) {
    sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
    walk(sf)
  }
  return sites
}

describe('#182 — every rulebook write is inside a snapshot and a mark', () => {
  it('the reader finds the writes, and the exemption list is not stale', () => {
    /* ASSERTED BEFORE ANYTHING IS ASSERTED ABOUT THEM. A reader that silently
       stops matching turns this file green while watching nothing — the shape of
       the two vacuous guards this cycle has already had to fix. */
    const sites = rulebookSites()
    expect(sites.length).toBeGreaterThan(0)

    /* the console's own taps must be among what was found, by name: the set
       shrinking quietly is the failure mode a bare count cannot see */
    const owners = new Set(sites.map((s) => s.owner))
    /* a tap that writes through a core is found as that core's caller */
    for (const c of callSites(CORES)) owners.add(c.owner)
    for (const tap of [
      'confirmTaskRule',
      'forgetRule',
      'reEnableRule',
      'forgetStandingPref',
      'reorderPriorities',
    ])
      expect(owners).toContain(tap)
    /* every core and tool-path name still matches a real function with calls */
    for (const name of [...CORES, ...PINNED_TOOL_PATH])
      expect(callSites([name]).length, name).toBeGreaterThan(0)

    /* and every exemption still names a real site — an exemption that matches
       nothing reads like caution and is a lie (the KNOWN_BROKEN discipline) */
    const stale = EXEMPT.filter((name) => !sites.some((s) => s.owner === name))
    expect(stale).toEqual([])
  })

  it('no rulebook write is left unguarded', () => {
    const unguarded = rulebookSites()
      .filter((s) => !s.guarded && !EXEMPT.includes(s.owner) && !CORES.includes(s.owner))
      .map((s) => `${s.owner} writes ${s.kind} at ${s.file}:${s.line} with no snapshot or no mark`)
    expect(unguarded).toEqual([])
  })

  it('a core is called only from a guarded scope, another core, or the tool path (PLANNER slice 2)', () => {
    const guarded = (scope: string) =>
      scope.includes('snapshotForUndo()') &&
      (scope.includes('markUndoLeft()') || scope.includes('runChange('))
    const loose = callSites(CORES)
      .filter((c) => !guarded(c.scope) && !CORES.includes(c.owner) && !TOOL_PATH.includes(c.owner))
      .map((c) => `${c.owner} calls ${c.callee} with no snapshot or no mark`)
    expect(loose).toEqual([])
    /* the new tool-path functions are reached only through runChange */
    const offPath = callSites(PINNED_TOOL_PATH)
      .filter((c) => !c.viaRunChange)
      .map((c) => `${c.owner} calls ${c.callee} outside runChange`)
    expect(offPath).toEqual([])
  })
  /* a source walk: under v8 coverage (the desktop workflow's coverage job) its first row took
     5,514 ms in run 53035824599 and 12,153 ms in run 53039154253. The run varies about
     2.2x between runners, so 60 s is about 4.9x the slower one */
}, 60_000)
