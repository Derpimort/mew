#!/usr/bin/env node
/* PERF 25 (task 204): the generator of the move. It takes the store as it was
   before the move and writes the two files of the move commit: the store, and
   state/executors.ts. Run on the store of 735f558 (the commit before the move),
   it writes 2794965's two files byte for byte; on a newer store it writes that
   store's move, so a merge of a newer RC tip re-runs it instead of
   hand-joining the moved code.

     node app/scripts/move-executors.mjs <store.ts before the move> <out dir>

   It writes <out dir>/store.ts and <out dir>/executors.ts, formatted by the
   repo's Prettier. To prove the move:

     git show 735f558:app/src/state/store.ts > before.ts
     node app/scripts/move-executors.mjs before.ts out
     git show 2794965:app/src/state/store.ts | diff - out/store.ts
     git show 2794965:app/src/state/executors.ts | diff - out/executors.ts

   The rule (the move commit's message says the same):
   - the 28 exec* functions in the store's create(), and every create() name
     that only they reach (found to a fixed point), go to createExecutors(ctx)
     with their text unchanged;
   - the create() names they read come in through ctx: helpers and get/set
     destructured once at the top, the lets as ctx.<name> at each read and
     write, through get/set accessors on the store's own variables;
   - the module-level names they read are exported from the store and imported
     (an import is a live binding); five closure-scope types are hoisted to
     module level;
   - each reference to a moved name left in the store reads ex().<name>;
   - the imports only the moved code used go with it.
   The frame is data here, written once by hand: the header, ExecCtx's entries
   (one per shared name; a new shared name stops the run and names itself),
   and the five hoisted types' doc lines. Exit 0 when both files are written,
   1 when the store's shape no longer fits the rule, 2 on usage. */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as prettier from 'prettier'
import ts from 'typescript'

const [input, outDir] = process.argv.slice(2)
if (!input || !outDir) {
  console.error('usage: node app/scripts/move-executors.mjs <store.ts before the move> <out dir>')
  process.exit(2)
}
const stop = (why) => {
  console.error(`move-executors: ${why}`)
  process.exit(1)
}

/* ── the frame: written once by hand ─────────────────────────────────────── */

const HEADER = `/* PERF 25 (task 204): the tool executors. The 28 exec* functions every tool
   call runs (plan, batch, undo, remove and the rest), with the helpers only
   they use, lived inside the store's create(). The code below is the store's
   own, moved as it was: what it reads of the store comes through ExecCtx, its
   helpers by reference and the turn's flags and the undo hold through
   accessors, so a write from here lands in the store. */
`

/* one entry per name the executors share with the store, as ExecCtx types it */
const EXEC_CTX_ENTRIES = `  get: StoreApi<MewState>['getState']
  set: StoreApi<MewState>['setState']
  Cap: (t: string) => string
  applyEditPatch: (b: Block, patch: EditPatch) => Block
  applyPriorityOrder: (
    order: string[],
    stated: string,
    tags?: Record<string, Tag>,
    named?: readonly string[]
  ) => { sets: PrefPayload[]; gone: PrefPayload[] }
  baseOf: (text: string) => string
  captureInstead: (args: MoveArgs) => string | null
  changedSince: (mark: WeekMark) => string[]
  clearReferent: () => void
  dayName: (key: string, todayKey: string) => string
  dayOfChoices: (choices: readonly ChatChoice[], todayKey: string) => string
  dayProposalMsg: (pr: DayProposal, todayKey: string, applied?: Block[] | null) => ChatMessage
  dismissExternal: (blocks: Block[]) => void
  dropBlocks: (named: Block[], wholeSeries: boolean, todayKey: string) => string
  endSeries: (blocks: Block[], removed: Block[]) => Block[]
  fireEventNudges: (event: {
    justCompleted?: Block
    newCapture?: Capture
    justCleared?: { scope: string; count: number }
  }) => void
  forgetPrefCore: (pref: Pick<PrefPayload, 'kind' | 'match'>) => void
  histDurations: (s: MewState) => Map<string, TaskDuration>
  keepPrefs: (prefs: PrefPayload[]) => void
  kindPatch: (b: Block, kind: ScopeKind) => EditPatch
  learnedRules: (s: MewState) => LearnedRule[]
  liftTombstones: (keys: string[]) => void
  logMemory: (ev: Omit<MewState['memory'][number], 'id' | 'ts'> & { ts?: number }) => void
  moveResolved: (
    target: Block,
    toKey: string,
    toStartMin?: number,
    relStartMin?: number,
    allowOverlap?: boolean,
    offerBack?: 'named' | 'gesture' | 'none',
    landing?: { notes: PlacementNote[]; alternative: Placement | null }
  ) => string
  noteDrifted: (
    was: Map<string, Block>,
    before: readonly Block[],
    ids: string[],
    forId?: string
  ) => void
  noteReferentId: (id: string) => void
  offerAlternative: (
    placedId: string,
    alt: Placement,
    todayKey: string,
    keepNotes: PlacementNote[],
    rested?: Block[]
  ) => boolean
  offerDayLoadGuard: (days: Set<string>, todayKey: string) => Set<string>
  offerDriftBack: (
    was: ReadonlyMap<string, Block>,
    placedIds: string[],
    todayKey: string
  ) => boolean
  offerDriftChoices: (
    stuck: { placedId: string; stuckIds: string[]; keptIds?: string[] }[],
    todayKey: string
  ) => boolean
  offerPutBack: (
    blockId: string,
    from: { dayKey: string; startMin: number; endMin: number },
    todayKey: string,
    notes: PlacementNote[],
    link?: Block['external'],
    bent?: string
  ) => boolean
  orderAfterNamed: (
    all: Block[],
    landed: Block,
    prefs: PrefPayload[]
  ) => { note: PlacementNote; alternative: Placement | null } | null
  persistBlocks: (blocks: Block[]) => void
  persistCaptures: (cs: Capture[]) => void
  persistDeleteCaptures: (ids: string[]) => void
  persistDeleteMemory: (ids: string[]) => void
  persistMemory: (evs: MewState['memory']) => void
  persistSettings: (st: Settings) => void
  post: (msgs: ChatMessage[], opts?: { mirror?: boolean }) => void
  proposalFor: (key: string, forModel?: boolean) => DayProposal | null
  resolveNudge: (msgId: string, label: string) => void
  rulebookNow: () => ReturnType<typeof activePrefsFrom>
  setBlocks: (blocks: Block[]) => void
  setDay: (p: OptionPreview, side?: SidePiece) => string | null
  snapshotForUndo: () => void
  standingWhy: (pr: DayProposal) => string
  chatCompletion: boolean
  pendingAltMsgs: ChatMessage[]
  pendingEstimateMsgs: ChatMessage[]
  preMutationSnapshot: UndoSnapshot | null
  restTap: boolean
  turnInFlight: boolean
  undoLeft: WeekMark | null
  brainOffered: (ev: MemoryEvent | undefined) => boolean
  completionOf: (
    memory: MemoryEvent[],
    b: Block,
    skip?: ReadonlySet<string>
  ) => MemoryEvent | undefined
  ingestBlockEvent: (
    b: Block,
    kind: BlockEventKind,
    atMin: number,
    ts: number,
    owed?: boolean
  ) => void
  marksFor: (match: string) => Pick<PrefPayload, 'takenFrom' | 'fromBrain'>
  reopenDone: (target: Block) => void
  reopenedLine: (b: Block) => string
  retireDoneOffers: (b: Block) => void
  seriesParts: (
    blocks: readonly Block[],
    seriesId: string
  ) => { first: Block; others: Block[] } | null
  setOwed: (owed: NonNullable<Settings['brainEventsOwed']>) => void
  showBrain: (lines: readonly string[]) => void
  offerUndo: { snap: UndoSnapshot; left: WeekMark }[]
  snapFromOffer: boolean
  snapshotHolds: boolean`

const EXEC_CTX_DOC = `/** What the executors read from the store: the store builds one, typed by
    this, the first time a tool runs with the chunk in. Its helpers come by
    reference; the turn's flags and the undo hold are accessors on the store's
    own variables. */`

/* the imports ExecCtx needs that the store itself has none of */
const EXEC_CTX_IMPORTS = [`import type { StoreApi } from 'zustand'`]

/* the closure-scope types both sides read, hoisted to module level with a doc
   line each; UndoSnapshot is the undo hold's type, named here */
const HOISTED = [
  /* its doc comment in the store moves with it */
  { name: 'SidePiece', ownDoc: true },
  {
    name: 'WeekMark',
    doc: "/** The week as an undo found it (the undo hold's mark: see `undoLeft`). */",
  },
  { name: 'RecurScope', doc: '/** The scope word a series edit or removal carries (#343). */' },
  { name: 'EditPatch', doc: "/** One edit's patch, as the executor applies it to a block. */" },
  {
    name: 'UndoSnapshot',
    doc: '/** The week just before a mutating tool ran, for "undo that" (#162). */',
    from: 'preMutationSnapshot',
  },
]
const HOISTED_HEAD = `/* PERF 25 (task 204): the types the store and its executors' chunk
   (state/executors.ts) both read, at module level so the chunk can import them. */`

const CTX_DOC = `  /* ── the tool executors (PERF 25, task 204) ─────────────────────────────
     The 28 exec* functions and the helpers only they use live in
     state/executors.ts. What they read of the store comes in one context
     object: its helpers by reference, and the variables the store shares
     with them through accessors, so both sides read and write the same ones
     (the store's own module-level lets, such as brainPrefs, the module
     imports: an import is a live binding). Built at first use, once per
     store, so every name below is set by then. */`
const CTX_BEFORE = '  /* ── the tool executor (PLANNER slice 0)'
const STORE_IMPORT = `import { createExecutors, type ExecCtx, type Executors } from './executors'`

/* ── read the store ──────────────────────────────────────────────────────── */

const text = readFileSync(input, 'utf8')
const sf = ts.createSourceFile('store.ts', text, ts.ScriptTarget.Latest, true)

const namesOf = (b, out = []) => {
  if (ts.isIdentifier(b)) out.push(b.text)
  else if (b.elements) for (const e of b.elements) if (e.name) namesOf(e.name, out)
  return out
}
const lineStart = (pos) => text.lastIndexOf('\n', pos - 1) + 1

/* module scope: the imports in source order, and the top-level declarations */
const importDecls = []
const importOf = new Map()
const topDecl = new Map()
let createCall = null
let useMewStmt = null
let lastImport = null
for (const st of sf.statements) {
  if (ts.isImportDeclaration(st)) {
    lastImport = st
    const c = st.importClause
    if (!c) continue
    const module = st.moduleSpecifier.text
    const specs = []
    if (c.name) specs.push({ local: c.name.text, imported: 'default', type: !!c.isTypeOnly })
    if (c.namedBindings && ts.isNamespaceImport(c.namedBindings))
      specs.push({ local: c.namedBindings.name.text, imported: '*', type: !!c.isTypeOnly })
    else if (c.namedBindings)
      for (const e of c.namedBindings.elements)
        specs.push({
          local: e.name.text,
          imported: e.propertyName ? e.propertyName.text : e.name.text,
          type: !!c.isTypeOnly || e.isTypeOnly,
        })
    importDecls.push({ module, specs })
    for (const s of specs) importOf.set(s.local, { module, ...s })
    continue
  }
  const exported = (ts.getCombinedModifierFlags(st) & ts.ModifierFlags.Export) !== 0
  if (
    (ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)) &&
    st.name
  )
    topDecl.set(st.name.text, { kind: 'value', st, exported })
  else if (ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st))
    topDecl.set(st.name.text, { kind: 'type', st, exported })
  else if (ts.isVariableStatement(st))
    for (const d of st.declarationList.declarations) {
      for (const n of namesOf(d.name)) topDecl.set(n, { kind: 'value', st, exported })
      const i = d.initializer
      if (i && ts.isCallExpression(i) && i.expression.getText(sf) === 'create') {
        createCall = i
        useMewStmt = st
      }
    }
}
if (!createCall) stop("the store's top level has no `create(...)` call")
const body = createCall.arguments[0].body

/* create() scope */
const decl = new Map()
const typeDecl = new Map()
for (const st of body.statements) {
  if (ts.isFunctionDeclaration(st) && st.name) decl.set(st.name.text, { kind: 'fn', st })
  else if (ts.isTypeAliasDeclaration(st)) typeDecl.set(st.name.text, st)
  else if (ts.isVariableStatement(st)) {
    const kind = st.declarationList.flags & ts.NodeFlags.Let ? 'let' : 'const'
    const multi = st.declarationList.declarations.length > 1
    for (const d of st.declarationList.declarations)
      for (const n of namesOf(d.name)) decl.set(n, { kind, st, d, multi })
  }
}

/* the identifiers a statement reads that it does not declare itself */
function refs(node) {
  const locals = new Set()
  const walkDecl = (n) => {
    if ((ts.isVariableDeclaration(n) || ts.isParameter(n) || ts.isBindingElement(n)) && n.name)
      for (const x of namesOf(n.name)) locals.add(x)
    if ((ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n)) && n.name && n !== node)
      locals.add(n.name.text)
    ts.forEachChild(n, walkDecl)
  }
  walkDecl(node)
  if (ts.isFunctionDeclaration(node) && node.name) locals.delete(node.name.text)
  const list = []
  const walk = (n) => {
    if (ts.isIdentifier(n)) {
      const p = n.parent
      const isPropName =
        (ts.isPropertyAccessExpression(p) && p.name === n) ||
        (ts.isPropertyAssignment(p) && p.name === n) ||
        (ts.isMethodDeclaration(p) && p.name === n) ||
        (ts.isPropertySignature(p) && p.name === n) ||
        (ts.isQualifiedName(p) && p.right === n) ||
        (ts.isFunctionDeclaration(p) && p.name === n) ||
        (ts.isBindingElement(p) && p.propertyName === n) ||
        ts.isImportSpecifier(p) ||
        (ts.isLabeledStatement(p) && p.label === n) ||
        ((ts.isBreakStatement(p) || ts.isContinueStatement(p)) && p.label === n)
      if (!isPropName && !locals.has(n.text)) list.push(n)
    }
    ts.forEachChild(n, walk)
  }
  ts.forEachChild(node, walk)
  return list
}

/* who reads each create() name */
const ownerOf = (st) =>
  ts.isFunctionDeclaration(st) && st.name
    ? [st.name.text]
    : ts.isVariableStatement(st)
      ? st.declarationList.declarations.map((d) => d.name.getText(sf))
      : [`statement at ${st.getStart(sf)}`]
const users = new Map()
for (const st of body.statements) {
  const owners = ownerOf(st)
  for (const id of refs(st)) {
    if (!decl.has(id.text) || owners.includes(id.text)) continue
    if (!users.has(id.text)) users.set(id.text, new Set())
    for (const o of owners) users.get(id.text).add(o)
  }
}

/* ── what moves ──────────────────────────────────────────────────────────── */

/* the exec* functions, and every create() name only moving code reads (to a
   fixed point); a let the store reads too stays, behind ctx's accessors */
const moving = new Set(
  [...decl.keys()].filter((k) => decl.get(k).kind === 'fn' && /^exec[A-Z]/.test(k))
)
for (let grew = true; grew;) {
  grew = false
  for (const [k, v] of decl) {
    if (moving.has(k) || v.multi) continue
    const u = users.get(k)
    if (u && u.size && [...u].every((x) => moving.has(x))) {
      moving.add(k)
      grew = true
    }
  }
}
const movedStmts = body.statements.filter((st) => ownerOf(st).some((o) => moving.has(o)))
for (const st of movedStmts)
  if (!ownerOf(st).every((o) => moving.has(o)))
    stop(`one statement declares a moving and a staying name: ${ownerOf(st).join(', ')}`)
const isMoved = new Set(movedStmts)

/* what the moved code reads: the store's create() names, module names, hoisted types */
const shared = new Set(['get', 'set'])
const moduleUsed = new Set()
const hoistedUsed = new Set()
const letReads = []
for (const st of movedStmts)
  for (const id of refs(st)) {
    const n = id.text
    if (decl.has(n) && !moving.has(n)) {
      shared.add(n)
      if (decl.get(n).kind === 'let') letReads.push(id)
    } else if (!decl.has(n) && (importOf.has(n) || topDecl.has(n))) moduleUsed.add(n)
    else if (HOISTED.some((h) => h.name === n)) hoistedUsed.add(n)
    else if (typeDecl.has(n)) stop(`the moved code reads create()'s type ${n}: hoist it in HOISTED`)
  }
const lets = [...new Set(letReads.map((i) => i.text))].sort()
const helpers = [...shared].filter((n) => !lets.includes(n)).sort()
const execs = [...moving].filter((n) => /^exec[A-Z]/.test(n)).sort()

/* each reference to a moved name the store keeps */
const movedRefsInStore = []
const walkRemaining = (n) => {
  if (isMoved.has(n)) return
  if (ts.isIdentifier(n)) {
    const p = n.parent
    const isPropName =
      (ts.isPropertyAccessExpression(p) && p.name === n) ||
      (ts.isPropertyAssignment(p) && p.name === n) ||
      ts.isImportSpecifier(p) ||
      (ts.isQualifiedName(p) && p.right === n)
    if (!isPropName && moving.has(n.text) && n.pos >= body.pos && n.end <= body.end) {
      if (ts.isShorthandPropertyAssignment(p)) stop(`{ ${n.text} } names a moved function`)
      movedRefsInStore.push(n)
    }
  }
  ts.forEachChild(n, walkRemaining)
}
for (const st of sf.statements) if (!ts.isImportDeclaration(st)) walkRemaining(st)

/* ExecCtx: one entry per shared name, in the frame's words */
const ctxSf = ts.createSourceFile(
  'ctx.ts',
  `interface ExecCtx {\n${EXEC_CTX_ENTRIES}\n}`,
  ts.ScriptTarget.Latest,
  true
)
const entryOf = new Map()
for (const m of ctxSf.statements[0].members) entryOf.set(m.name.text, m)
const lacking = [...shared].filter((n) => !entryOf.has(n))
if (lacking.length) stop(`ExecCtx has no entry for ${lacking.join(', ')}: add one to the frame`)
const ctxText = ctxSf.text
const entryText = (n) => {
  const m = entryOf.get(n)
  return ctxText.slice(ctxText.lastIndexOf('\n', m.getStart(ctxSf) - 1) + 1, m.getEnd())
}

/* ── the executors' file ─────────────────────────────────────────────────── */

/* the moved text, each let read as ctx.<name> */
let moved = ''
for (const st of movedStmts) {
  const start = st.getFullStart()
  const end = st.getEnd()
  let chunk = text.slice(start, end)
  const local = letReads
    .filter((id) => id.getStart(sf) >= start && id.getEnd() <= end)
    .sort((a, b) => b.getStart(sf) - a.getStart(sf))
  for (const id of local) {
    const s = id.getStart(sf) - start
    const e = id.getEnd() - start
    const shorthand = ts.isShorthandPropertyAssignment(id.parent)
    chunk =
      chunk.slice(0, s) +
      (shorthand ? `${id.text}: ctx.${id.text}` : `ctx.${id.text}`) +
      chunk.slice(e)
  }
  moved += chunk
}

/* the type names ExecCtx reads, in the order it first reads them */
const ctxTypes = []
for (const n of ['get', 'set', ...helpers.filter((h) => h !== 'get' && h !== 'set'), ...lets]) {
  const walk = (x) => {
    if (ts.isTypeReferenceNode(x) || ts.isTypeQueryNode(x)) {
      const id = ts.isTypeReferenceNode(x) ? x.typeName : x.exprName
      if (ts.isIdentifier(id) && !ctxTypes.includes(id.text)) ctxTypes.push(id.text)
    }
    ts.forEachChild(x, walk)
  }
  walk(entryOf.get(n))
}

/* the executors' imports: the store's own lines, in its order, with only what
   the moved code and ExecCtx read; then the store's names */
const used = [...[...moduleUsed].sort(), ...ctxTypes]
const want = new Map()
const fromStore = { values: [], types: [] }
for (const n of new Set(used)) {
  const imp = importOf.get(n)
  if (imp) {
    if (!want.has(imp.module)) want.set(imp.module, new Map())
    want.get(imp.module).set(n, { ...imp, type: imp.type || !moduleUsed.has(n) })
  } else if (topDecl.has(n)) fromStore[topDecl.get(n).kind === 'type' ? 'types' : 'values'].push(n)
  else if (HOISTED.some((h) => h.name === n)) hoistedUsed.add(n)
  /* else a global type (ReturnType, Map) or one of EXEC_CTX_IMPORTS */
}
fromStore.types.push(...hoistedUsed)
const importLines = [...EXEC_CTX_IMPORTS]
for (const module of new Set(importDecls.map((d) => d.module))) {
  const m = want.get(module)
  if (!m) continue
  const specs = [...m.values()]
  const def = specs.find((s) => s.imported === 'default')
  const ns = specs.find((s) => s.imported === '*')
  const named = specs.filter((s) => s.imported !== 'default' && s.imported !== '*')
  if (ns) importLines.push(`import ${ns.type ? 'type ' : ''}* as ${ns.local} from '${module}'`)
  const allType = named.length > 0 && named.every((s) => s.type) && !def
  const namedText = named
    .map(
      (s) =>
        `${!allType && s.type ? 'type ' : ''}${s.imported === s.local ? s.local : `${s.imported} as ${s.local}`}`
    )
    .join(', ')
  if (def || named.length)
    importLines.push(
      `import ${allType ? 'type ' : ''}${def ? def.local + (named.length ? ', ' : '') : ''}${named.length ? `{ ${namedText} }` : ''} from '${module}'`
    )
}
const byName = (a, b) => a.localeCompare(b, 'en')
importLines.push(
  `import { ${[
    ...fromStore.values.sort(byName),
    ...[...new Set(fromStore.types)].sort().map((t) => `type ${t}`),
  ].join(', ')} } from './store'`
)

const executors = `${HEADER}
${importLines.join('\n')}

${EXEC_CTX_DOC}
export interface ExecCtx {
${['get', 'set', ...helpers.filter((h) => h !== 'get' && h !== 'set')].map(entryText).join('\n')}
  /* accessors on the store's own variables */
${lets.map(entryText).join('\n')}
}

export function createExecutors(ctx: ExecCtx) {
  const {
${helpers.map((n) => `    ${n},`).join('\n')}
  } = ctx
${moved}

  return {
${execs.map((n) => `    ${n},`).join('\n')}
  }
}

/** what createExecutors hands back: the ${execs.length} executors, once the chunk is in */
export type Executors = ReturnType<typeof createExecutors>
`

/* ── the store ───────────────────────────────────────────────────────────── */

const edits = []
const edit = (s, e, t) => edits.push({ s, e, t })
/* the moved statements go; each reference left reads ex().<name> */
for (const st of movedStmts) edit(st.getFullStart(), st.getEnd(), '')
for (const id of movedRefsInStore) edit(id.getStart(sf), id.getEnd(), `ex().${id.text}`)

/* the hoisted types: each line goes (its comment stays, unless it moves with
   it), and the undo hold names its type */
const dedent = (t) =>
  t
    .split('\n')
    .map((l) => (l.startsWith('  ') ? l.slice(2) : l))
    .join('\n')
const hoisted = []
for (const h of HOISTED) {
  /* the undo hold's type is named in create() once SEC 3 (#302) is in: then
     it hoists as the others do */
  if (h.from && !typeDecl.has(h.name)) {
    const v = decl.get(h.from)
    const u = v?.d?.type
    if (!u || !ts.isUnionTypeNode(u) || !ts.isTypeLiteralNode(u.types[0]))
      stop(`${h.from} is no longer typed { … } | null`)
    hoisted.push(`${h.doc}\nexport type ${h.name} = ${dedent(u.types[0].getText(sf))}`)
    edit(u.getStart(sf), u.getEnd(), `${h.name} | null`)
    continue
  }
  const st = typeDecl.get(h.name)
  if (!st) stop(`create() has no type ${h.name}`)
  const own = h.ownDoc && ts.getLeadingCommentRanges(text, st.getFullStart())?.at(-1)
  if (h.ownDoc && !own) stop(`${h.name} has no doc comment to move with it`)
  const doc = own ? dedent(text.slice(own.pos, own.end)) : h.doc
  hoisted.push(`${doc}\nexport type ${h.name} = ${dedent(st.type.getText(sf))}`)
  edit(own ? st.getFullStart() : lineStart(st.getStart(sf)) - 1, st.getEnd(), '')
}
edit(
  useMewStmt.getStart(sf),
  useMewStmt.getStart(sf),
  `${HOISTED_HEAD}\n\n${hoisted.join('\n\n')}\n\n`
)

/* the store's module names the executors import are exported */
for (const n of fromStore.values) {
  const d = topDecl.get(n)
  if (!d.exported) edit(d.st.getStart(sf), d.st.getStart(sf), 'export ')
}

/* the executors' import, and ex() above the one ToolExecutor */
edit(lastImport.getEnd(), lastImport.getEnd(), `\n${STORE_IMPORT}`)
const at = text.indexOf(CTX_BEFORE)
if (at < 0 || text.indexOf(CTX_BEFORE, at + 1) >= 0) stop(`expected one "${CTX_BEFORE.trim()}"`)
const accessors = lets
  .map(
    (n) =>
      `      get ${n}() {\n        return ${n}\n      },\n      set ${n}(v) {\n        ${n} = v\n      },`
  )
  .join('\n')
edit(
  at,
  at,
  `${CTX_DOC}
  let executors: Executors | null = null
  /** the executors, built at first use */
  function ex(): Executors {
    if (executors) return executors
    const ctx: ExecCtx = {
${['get', 'set', ...helpers.filter((h) => h !== 'get' && h !== 'set')].map((n) => `      ${n},`).join('\n')}
${accessors}
    }
    return (executors = createExecutors(ctx))
  }

`
)

edits.sort((a, b) => b.s - a.s || b.e - a.e)
for (let i = 1; i < edits.length; i++)
  if (edits[i].e > edits[i - 1].s)
    stop(
      `two edits overlap: ${JSON.stringify([edits[i], edits[i - 1]].map((x) => [x.s, x.e, text.slice(x.s, x.s + 60), x.t.slice(0, 60)]))}`
    )
let store = text
for (const { s, e, t } of edits) store = store.slice(0, s) + t + store.slice(e)

/* the imports only the moved code read go */
store = pruneImports(store)

function pruneImports(src) {
  const f = ts.createSourceFile('store.ts', src, ts.ScriptTarget.Latest, true)
  const read = new Set()
  const walk = (n) => {
    if (ts.isImportDeclaration(n)) return
    if (ts.isIdentifier(n)) {
      const p = n.parent
      const prop =
        (ts.isPropertyAccessExpression(p) && p.name === n) ||
        (ts.isPropertyAssignment(p) && p.name === n) ||
        (ts.isQualifiedName(p) && p.right === n) ||
        (ts.isPropertySignature(p) && p.name === n) ||
        (ts.isMethodDeclaration(p) && p.name === n)
      if (!prop) read.add(n.text)
    }
    ts.forEachChild(n, walk)
  }
  walk(f)
  const cuts = []
  for (const st of f.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause) continue
    const c = st.importClause
    const keepDefault = c.name && read.has(c.name.text)
    let named = null
    if (c.namedBindings && ts.isNamedImports(c.namedBindings)) {
      const keep = c.namedBindings.elements.filter((e) => read.has(e.name.text))
      if (keep.length === c.namedBindings.elements.length && (!c.name || keepDefault)) continue
      named = keep
    } else if (c.namedBindings && ts.isNamespaceImport(c.namedBindings)) {
      if (read.has(c.namedBindings.name.text) && (!c.name || keepDefault)) continue
      if (!read.has(c.namedBindings.name.text)) named = []
    } else if (!c.namedBindings && keepDefault) continue
    const parts = []
    if (keepDefault) parts.push(c.name.text)
    if (named && named.length) parts.push(`{ ${named.map((e) => e.getText(f)).join(', ')} }`)
    const end = st.getEnd()
    const line = parts.length
      ? `import ${c.isTypeOnly ? 'type ' : ''}${parts.join(', ')} from ${st.moduleSpecifier.getText(f)}`
      : ''
    cuts.push({ s: st.getStart(f), e: line ? end : end + (src[end] === '\n' ? 1 : 0), line })
  }
  let out = src
  for (const c of cuts.sort((a, b) => b.s - a.s)) out = out.slice(0, c.s) + c.line + out.slice(c.e)
  return out
}

/* ── write, formatted as the repo formats ────────────────────────────────── */

const app = fileURLToPath(new URL('..', import.meta.url))
const target = join(app, 'src/state/store.ts')
const options = { ...(await prettier.resolveConfig(target)), filepath: target }
mkdirSync(outDir, { recursive: true })
writeFileSync(join(outDir, 'store.ts'), await prettier.format(store, options))
writeFileSync(join(outDir, 'executors.ts'), await prettier.format(executors, options))
console.log(
  `moved ${movedStmts.length} statements (${execs.length} exec*, ${moving.size - execs.length} names only they reach); ` +
    `ctx: ${helpers.length} names and ${lets.length} lets; ${movedRefsInStore.length} references read ex(); ` +
    `wrote ${join(outDir, 'store.ts')} and ${join(outDir, 'executors.ts')}`
)
