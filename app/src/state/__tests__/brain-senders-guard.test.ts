/* Task 108, the guard over every brain sender. The store holds one brain port
   (state/lazyBrain.ts), and its gate (`hears`, the store's brainHears) holds
   every page, timeline entry, link and query while the profile is the
   untouched sample week or DS-1's offer is open. lazyBrain.test.ts places
   each port method and checks the port is made in one place. This file
   checks the callers: the few calls that pass the gate on purpose are each
   named here, with why they carry none of the sample week, so a new sender
   that skips the gate fails here until it is named. The last test adds such
   senders and checks the guard trips. */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { seed } from '../seed'

const SRC = path.resolve(__dirname, '../..')

/** The brain calls the gate lets through. `ingestWord` is the owner's own
    word (a rule page); `putRecord` and `restorePage` are the records'
    writes. `ingestClaimed` is a page whose claim was written with the gate
    open and landed under the writer seat (task 77 × task 108, F3). Reads
    (a page by slug, the change feed, health, the rule list) carry nothing
    of the week. */
const PASSING = new Set(['ingestWord', 'putRecord', 'restorePage', 'ingestClaimed'])

/** Every place a passing call is made from, and why it carries none of the
    sample week. `fn`: the nearest named function. */
const NAMED: { file: string; fn: string; call: string; why: string }[] = [
  {
    file: 'state/store.ts',
    fn: 'replayLocalPrefs',
    call: 'ingestWord',
    why: "the owner's standing rules, replayed at connect; the seed holds no rule (below)",
  },
  {
    file: 'state/store.ts',
    fn: 'olderPages',
    call: 'ingestWord',
    why: 'a rule the owner just changed, for a brain MEW has not moved into',
  },
  {
    file: 'state/brainOutbox.ts',
    fn: 'drainOnce',
    call: 'putRecord',
    why: "the marked records, once DS-1's hold lifts (it checks `ready` first); a seed row is never marked (refOf)",
  },
  {
    file: 'state/brainOutbox.ts',
    fn: 'drainOnce',
    call: 'restorePage',
    why: 'the same drain, bringing back a record it deleted',
  },
  {
    file: 'state/brainOutbox.ts',
    fn: 'reconcileOnce',
    call: 'putRecord',
    why: 'the reconcile of the rulebook pages, which checks `ready` first',
  },
  {
    file: 'state/brainOutbox.ts',
    fn: 'moveIn',
    call: 'putRecord',
    why: 'the move into a brain, reached only from reconcileOnce (below)',
  },
  {
    file: 'state/brainOutbox.ts',
    fn: 'finishMove',
    call: 'putRecord',
    why: "the move's last step, reached only from moveIn (below)",
  },
  {
    file: 'state/brainOutbox.ts',
    fn: 'offWrite',
    call: 'putRecord',
    why: "the owner's rule change with the switch off, at any time (the offer may be open): its refs are rule refs only (StateRef: a preference or a learned rule), and the sample week holds no rule (below)",
  },
  {
    file: 'state/store.ts',
    fn: 'ingestBlockEvent',
    call: 'ingestClaimed',
    why: "a live event of the owner's, claimed only after brainHears() answered (the line above it returns while the gate is shut), sent once its claim landed",
  },
  {
    file: 'state/store.ts',
    fn: 'maybeBackfillBrain',
    call: 'ingestClaimed',
    why: 'the backfill, which starts only with the gate open, asks it again before each claim, and leaves seed rows out (isSeedRow)',
  },
  {
    file: 'state/store.ts',
    fn: 'seatedPut',
    call: 'putRecord',
    why: "the writer seat's wrap of the port (seatedBrain, task 77): it forwards the outbox's own putRecord (named above) from the tab that holds the seat, and makes none of its own",
  },
  {
    file: 'state/store.ts',
    fn: 'seatedRestore',
    call: 'restorePage',
    why: 'the same wrap, forwarding the drain’s restorePage',
  },
]

/** The outbox writers above whose reason rests on `ready`: each checks it
    first, and the move's two steps are reached only through them. */
const READY_FIRST = ['drainOnce', 'reconcileOnce']
const REACHED_FROM: Record<string, string[]> = {
  moveIn: ['reconcileOnce'],
  finishMove: ['moveIn'],
}

/** The port itself (it forwards each call) and the adapters it is built
    from are where the calls are answered, not made. */
const ANSWERED_IN = (rel: string) =>
  rel === 'state/lazyBrain.ts' || rel.startsWith('adapters/brain/')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return name === '__tests__' ? [] : sourceFiles(full)
    return /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !name.endsWith('.d.ts')
      ? [full]
      : []
  })
}

/** the nearest function with a name around `node` */
function enclosingName(node: ts.Node): string {
  for (let n = node.parent; n; n = n.parent) {
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name)
      return n.name.getText()
    if (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) {
      const p = n.parent
      if ((ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p)) && p.name)
        return p.name.getText()
    }
  }
  return '(top level)'
}

type Use = { file: string; fn: string; call: string; line: number; called: boolean }

/** Every use of a passing call in one file: a call, or a reference kept to
    make one later (an alias would pass the guard unnamed otherwise). */
function passingUses(rel: string, text: string): Use[] {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true)
  const out: Use[] = []
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAccessExpression(node) && PASSING.has(node.name.text)) {
      const called = ts.isCallExpression(node.parent) && node.parent.expression === node
      out.push({
        file: rel,
        fn: enclosingName(node),
        call: node.name.text,
        line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1,
        called,
      })
    }
    if (ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression))
      if (PASSING.has(node.argumentExpression.text))
        out.push({
          file: rel,
          fn: enclosingName(node),
          call: node.argumentExpression.text,
          line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1,
          called: false,
        })
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

/** the uses no entry above names, each as `file:line fn call` */
function unnamed(uses: Use[]): string[] {
  return uses
    .filter(
      (u) =>
        !u.called || !NAMED.some((n) => n.file === u.file && n.call === u.call && n.fn === u.fn)
    )
    .map((u) => `${u.file}:${u.line} ${u.fn} ${u.call}${u.called ? '' : ' (kept, not called)'}`)
}

function allUses(): Use[] {
  return sourceFiles(SRC).flatMap((full) => {
    const rel = path.relative(SRC, full).split(path.sep).join('/')
    return ANSWERED_IN(rel) ? [] : passingUses(rel, readFileSync(full, 'utf8'))
  })
}

describe('task 108 — every brain sender goes through the gate, or is named here', () => {
  it('each call the gate lets through is one named above, with its reason', () => {
    const uses = allUses()
    expect(unnamed(uses)).toEqual([])
    /* and each named place still makes its call: a stale entry would name a
       place a later sender could fill unseen */
    for (const n of NAMED)
      expect(
        uses.some((u) => u.file === n.file && u.call === n.call && u.fn === n.fn),
        `${n.file} ${n.fn} ${n.call}`
      ).toBe(true)
  })

  it("the outbox writers named for `ready` check it first, and the move's steps are reached only through them", () => {
    const text = readFileSync(path.join(SRC, 'state/brainOutbox.ts'), 'utf8')
    const sf = ts.createSourceFile('brainOutbox.ts', text, ts.ScriptTarget.Latest, true)
    const firsts: Record<string, string> = {}
    const callers: Record<string, string[]> = {}
    const visit = (node: ts.Node) => {
      if (ts.isFunctionDeclaration(node) && node.name && READY_FIRST.includes(node.name.text))
        firsts[node.name.text] = node.body?.statements[0]?.getText() ?? ''
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression))
        if (node.expression.text in REACHED_FROM)
          (callers[node.expression.text] ??= []).push(enclosingName(node))
      ts.forEachChild(node, visit)
    }
    visit(sf)
    for (const fn of READY_FIRST) expect(firsts[fn], fn).toContain('!deps.ready()')
    expect(callers).toEqual(REACHED_FROM)
  })

  it("the store hands the port its gate, and the gate is the store's brainHears", () => {
    const text = readFileSync(path.join(SRC, 'state/store.ts'), 'utf8')
    const sf = ts.createSourceFile('store.ts', text, ts.ScriptTarget.Latest, true)
    const made: ts.CallExpression[] = []
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && node.expression.getText() === 'lazyBrain') made.push(node)
      ts.forEachChild(node, visit)
    }
    visit(sf)
    expect(made).toHaveLength(1)
    const hooks = made[0].arguments[2]
    expect(hooks && ts.isObjectLiteralExpression(hooks)).toBe(true)
    const hears = (hooks as ts.ObjectLiteralExpression).properties.find(
      (p) => p.name?.getText() === 'hears'
    )
    expect(hears?.getText().replace(/\s+/g, ' ')).toBe('hears: () => brainHears()')
  })

  it('the sample week holds no rule, so the rule pages that pass the gate carry none of it', () => {
    const { memory } = seed(new Date(2026, 5, 10, 9, 0))
    expect(memory.length).toBeGreaterThan(0)
    expect(memory.filter((e) => e.kind === 'preference' || e.kind === 'forgotten_pref')).toEqual([])
  })

  it('the guard trips on a new sender that skips the gate', () => {
    const store = `
      function sayTheWeek(page) { void brainChunk.ingestWord(page) }
      function replayLocalPrefs() { const word = brainChunk.ingestWord; return word }
      const later = { send: (page) => deps.brain['putRecord'](page) }
      function olderPages() { return brainChunk.ingestWord(page) }
    `
    const senses = `export async function drain(deps, page) { await deps.brain.putRecord(page) }`
    /* a new outbox writer that skips `ready`, beside the named ones */
    const outbox = `
      async function drainOnce(page) { await deps.brain.putRecord(page) }
      async function sendTheWeek(page) { await deps.brain.putRecord(page) }
    `
    expect(
      unnamed([
        ...passingUses('state/store.ts', store),
        ...passingUses('state/senses.ts', senses),
        ...passingUses('state/brainOutbox.ts', outbox),
      ])
    ).toEqual([
      'state/store.ts:2 sayTheWeek ingestWord',
      'state/store.ts:3 replayLocalPrefs ingestWord (kept, not called)',
      'state/store.ts:4 send putRecord (kept, not called)',
      'state/senses.ts:1 drain putRecord',
      'state/brainOutbox.ts:3 sendTheWeek putRecord',
    ])
  })
  /* a source walk: under v8 coverage (the desktop workflow's coverage job) its first row took
     2,563 ms in run 53035824599 and 5,498 ms in run 53039154253. The run varies about
     2.2x between runners, so 30 s is about 5.5x the slower one */
}, 30_000)
