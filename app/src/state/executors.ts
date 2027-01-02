/* PERF 25 (task 204): the tool executors. The 28 exec* functions every tool
   call runs (plan, batch, undo, remove and the rest), with the helpers only
   they use, lived inside the store's create(), so main shipped them although
   first paint runs none of them. They load through one loader
   (executorsChunk.ts, lazy-load rule 1), which hydrate starts at idle once
   the week is on screen; a send, and a tap that runs one, wait for it (rule
   3). The code below is the store's own, moved as it was: what it reads of
   the store comes through ExecCtx, its helpers by reference and the turn's
   flags and the undo hold through accessors, so a write from here lands in
   the store. */

import type { StoreApi } from 'zustand'
import type {
  Block,
  Capture,
  ChatChoice,
  MemoryEvent,
  NudgeAction,
  PrefPayload,
  Tag,
  ChatMessage,
  Settings,
  StoredScenario,
  WhyAsk,
} from '../domain/types'
import {
  addDaysKey,
  dayInWords,
  dayKey,
  dayWord,
  fmtDowLong,
  fmtShortDate,
  fmtShortDateFrom,
  fmtTime,
  minOfDay,
  snapStart,
  spell,
  uid,
  weekKeys,
} from '../domain/time'
import { rangeDayKeys, rangeStartLabel, readRange, stripRangePhrase } from '../domain/timeRange'
import * as week from '../domain/week'
import { placeTag } from '../domain/lifeTag'
import { SPLIT_MIN_PIECE, halvesGeometry, nextPartTitle, splitGeometry } from '../domain/split'
import {
  type BatchOp,
  type BatchScope,
  type BatchSelector,
  type BatchSkip,
  batchActsNow,
  batchToken,
  planBatch,
} from '../domain/batch'
import {
  RRULE_DEFAULT_WEEKS,
  describeRrule,
  expandRrule,
  splitSeriesFrom,
} from '../domain/recurrence'
import { moveSeriesDay } from '../domain/seriesDay'
import { liveNow } from '../domain/liveNow'
import { aggregates } from '../domain/memory'
import {
  ESTIMATE_FIRED_KEY,
  ESTIMATE_PAD_FLOOR,
  computeInsights,
  estimateFactorByTag,
  padDuration,
  type TaskDuration,
} from '../domain/insights'
import { dayShape } from '../domain/dayShape'
import { listReadout, nextReadout, progressReadout } from '../domain/listing'
import { keptMarks, modelTitle, ownCopy, wordsMark } from '../domain/outsideText'
import { titled } from '../domain/modelCopy'
import { quoted } from '../domain/quoted'
import { type SlotQuery, type TimeWindow, moveBlockedBy, scoreSlots } from '../domain/scheduler'
import { eveningStartOf, plannableLabel, plannableOf } from '../domain/plannable'
import { correctMeal, mealClassOf } from '../domain/sustenance'
import { CAPTURE_NUDGE_NOTE } from '../adapters/model/modelNotes'
import { NUDGES } from '../domain/nudges/library'
import { wayBackFor, whyHolds, whyLine, whyMissing, whyTarget } from '../domain/whyAnswer'
import { brainRecordsOn } from './brainSync'
import type { BrainPage } from '../adapters/brain/types'
import type { StateRef } from '../domain/memorySync'
import type { BlockEventKind } from '../adapters/brain/senses'
import { knownProjectsFrom, slugify } from '../adapters/brain/senseNames'
import { localPrefState, prefKey } from '../domain/prefMerge'
import {
  type LearnedRule,
  batchAdminRule,
  deepWorkAnytime,
  parseDurationValue,
  parseTimeValue,
  resolveTaskSpec,
} from '../domain/prefs'
import {
  FOCUS_CLASS_LABEL,
  type FocusClass,
  energyProfile,
  focusClassOfTask,
} from '../domain/energy'
import {
  type BatchArgs,
  type RuleToTodoArgs,
  CHOICES_POSTED,
  type ChoiceOption,
  type CompleteArgs,
  type DuplicateArgs,
  type EditArgs,
  type FindSlotArgs,
  type ForgetArgs,
  type ListBlocksArgs,
  type MergeArgs,
  type MoveArgs,
  type OfferChoicesArgs,
  type PlanArgs,
  type PlanningContextArgs,
  type ProposeDayArgs,
  type ProposeScenariosArgs,
  type ProposeWeekArgs,
  type RelativeMoveArgs,
  type RememberAllArgs,
  type RemoveArgs,
  type ReorderPrioritiesArgs,
  type ResizeArgs,
  type ScenarioTaskSpec,
  type SplitArgs,
  type SuggestSlotsArgs,
  type SwapArgs,
  type UncompleteArgs,
} from '../adapters/model'
import { type ScenarioTask, generateScenarios, validateScenario } from '../domain/scenarios'
import {
  lengthText,
  movedOrder,
  namedIn,
  prefValueText,
  priorityChanges,
  priorityLine,
  priorityOrder,
  rankOf,
} from '../domain/planPrefs'
import { specFromWords } from '../domain/specWords'
import { budgetsReply, budgetsTap, fitReply, planningContextText } from '../domain/planningContext'
import { REMOVE_NAMED, choicePicked } from '../domain/choices'
import type { DayCtx, DayProposal, WeekLine, WeekPiece } from '../domain/dayProposal'
import { spanText } from '../domain/ledger'
import { keptOrderText, piecesLine, workStopMin } from '../domain/plannerTerms'
import {
  type PlacementNote,
  editedSpan,
  ghostOf,
  previewOf,
  restoreGhosts,
  type OptionPreview,
} from '../domain/preview'
import {
  type Placement,
  andList,
  bendNotes,
  heldOverlapNotes,
  noteOverlaps,
  notesText,
  placementLabel,
  placementTiers,
  placementsFor,
} from '../domain/placement'
import type { AskOrder, TakenSpan, Trim } from '../domain/askOrder'
import { linkKeys, wholeEvents } from '../domain/calendarLinks'
import { type PlanItem, planAcross } from '../domain/planAcross'
import { NOT_LOADED } from './firstUse'
import type { BrainStack } from './lazyBrain'
import {
  activePrefsFrom,
  afterPlanner,
  asideSentences,
  brain,
  brainChunk,
  brainIsOn,
  brainOn,
  brainPrefs,
  brainScope,
  choicesMsg,
  clashNote,
  dayPlanner,
  driftReply,
  grantedOverlap,
  joinHuman,
  LINE_REST,
  listShort,
  livedMemory,
  loadDayPlanner,
  log,
  mewMsg,
  mirrorOff,
  namesOfBlocks,
  nowFn,
  olderPages,
  ordinal,
  paceRest,
  plannerReload,
  prefRef,
  QUERY_BRAIN_RACE_MS,
  records,
  refreshBrainPrefs,
  replyReader,
  RESTED,
  RULE_FIT,
  scenariosMsg,
  SERIES_CLASH,
  SERIES_ONE,
  setBrainPrefs,
  sharedTimeNote,
  upFirst,
  YIELD_BACK,
  type AdoptionBack,
  type EditPatch,
  type MewState,
  type RecurScope,
  type RuleFitPlace,
  type SidePiece,
  type UndoSnapshot,
  type WeekMark,
} from './store'

/** What the executors read from the store: the store builds one, typed by
    this, the first time a tool runs with the chunk in. Its helpers come by
    reference; the turn's flags and the undo hold are accessors on the store's
    own variables. */
export interface ExecCtx {
  get: StoreApi<MewState>['getState']
  set: StoreApi<MewState>['setState']
  Cap: (t: string) => string
  applyEditPatch: (b: Block, patch: EditPatch) => Block
  applyPriorityOrder: (
    order: string[],
    stated: string,
    tags?: Record<string, Tag>,
    named?: readonly string[],
    wholeList?: boolean
  ) => { sets: PrefPayload[]; gone: PrefPayload[] }
  baseOf: (text: string) => string
  brainOffered: (ev: MemoryEvent | undefined) => boolean
  captureInstead: (args: { query: string; orCapture?: string }) => string | null
  changedSince: (mark: WeekMark) => string[]
  clearReferent: () => void
  completionOf: (
    memory: MemoryEvent[],
    b: Block,
    skip?: ReadonlySet<string>
  ) => MemoryEvent | undefined
  dayName: (key: string, todayKey: string) => string
  dayOfChoices: (choices: readonly ChatChoice[], todayKey: string) => string
  /** what the planner reads for a day (task 84: a set day's other shapes) */
  dayInputs: (
    key: string,
    forModel?: boolean
  ) => readonly [readonly Block[], string, readonly PrefPayload[], DayCtx]
  dayProposalMsg: (pr: DayProposal, todayKey: string, applied?: Block[] | null) => ChatMessage
  dismissExternal: (blocks: Block[]) => void
  dropBlocks: (named: Block[], wholeSeries: boolean, todayKey: string) => string
  dropPrefRows: (ids: readonly string[]) => void
  endSeries: (blocks: Block[], removed: Block[]) => Block[]
  fireEventNudges: (event: {
    justCompleted?: Block
    newCapture?: Capture
    justCleared?: { scope: string; count: number }
  }) => void
  forgetPrefCore: (pref: Pick<PrefPayload, 'kind' | 'match'>) => void
  histDurations: (s: MewState) => Map<string, TaskDuration>
  ingestBlockEvent: (
    b: Block,
    kind: BlockEventKind,
    atMin: number,
    ts: number,
    owed?: boolean
  ) => void
  keepPrefs: (prefs: PrefPayload[]) => void
  learnedRules: (s: MewState) => LearnedRule[]
  liftTombstones: (keys: string[]) => void
  logMemory: (ev: Omit<MewState['memory'][number], 'id' | 'ts'> & { ts?: number }) => void
  marksFor: (match: string) => Pick<PrefPayload, 'takenFrom' | 'fromBrain'>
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
    rested?: Block[],
    trims?: Trim[]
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
    bent?: string,
    setBy?: Block['setBy'],
    /* task 107 (review Y2): the reason the block had where it stood */
    whyThere?: Block['why'] | null
  ) => boolean
  /** a set day's other shapes as chips, each taking the set pieces back (task 84) */
  otherShapesMsg: (
    word: string,
    todayKey: string,
    chips: ChatChoice[],
    applied: Block[],
    extra?: ChatChoice[],
    lead?: string
  ) => ChatMessage
  orderAfterNamed: (
    all: Block[],
    landed: Block,
    prefs: PrefPayload[]
  ) => { note: PlacementNote; alternative: Placement | null } | null
  persistBlocks: (blocks: Block[]) => void
  persistCaptures: (cs: Capture[]) => void
  persistChat: (msgs: ChatMessage[]) => void
  persistDeleteCaptures: (ids: string[]) => void
  persistDeleteMemory: (ids: string[]) => void
  persistMemory: (evs: MewState['memory']) => void
  persistSettings: (st: Settings) => void
  post: (msgs: ChatMessage[], opts?: { mirror?: boolean }) => void
  proposalFor: (key: string, forModel?: boolean) => DayProposal | null
  reopenDone: (target: Block) => void
  reopenedLine: (b: Block) => string
  resolveNudge: (msgId: string, label: string) => void
  retireDoneOffers: (b: Block) => void
  rulebookNow: () => ReturnType<typeof activePrefsFrom>
  seriesParts: (
    blocks: readonly Block[],
    seriesId: string
  ) => { first: Block; others: Block[] } | null
  setBlocks: (blocks: Block[]) => void
  setDay: (p: OptionPreview, side?: SidePiece) => string | null
  setOwed: (owed: NonNullable<Settings['brainEventsOwed']>) => void
  showBrain: (lines: readonly string[]) => void
  snapshotForUndo: () => void
  standingWhy: (pr: DayProposal) => string
  undoAdoption: () => string
  /* accessors on the store's own variables */
  adoptionBack: AdoptionBack | null
  chatCompletion: boolean
  offerUndo: { snap: UndoSnapshot; left: WeekMark }[]
  pendingAltMsgs: ChatMessage[]
  pendingEstimateMsgs: ChatMessage[]
  preMutationSnapshot: UndoSnapshot | null
  ruleToTodoLine: UndoSnapshot | null
  restTap: boolean
  snapFromOffer: boolean
  snapshotHolds: boolean
  turnInFlight: boolean
  undoLeft: WeekMark | null
}

/* task 86 (e): a weekly series' days, said in full */
const DAY_LONG: Record<string, string> = {
  MO: 'Monday',
  TU: 'Tuesday',
  WE: 'Wednesday',
  TH: 'Thursday',
  FR: 'Friday',
  SA: 'Saturday',
  SU: 'Sunday',
}

export function createExecutors(ctx: ExecCtx) {
  const {
    Cap,
    applyEditPatch,
    applyPriorityOrder,
    baseOf,
    brainOffered,
    captureInstead,
    changedSince,
    clearReferent,
    completionOf,
    dayName,
    dayInputs,
    dayOfChoices,
    dayProposalMsg,
    dismissExternal,
    dropBlocks,
    dropPrefRows,
    endSeries,
    fireEventNudges,
    forgetPrefCore,
    get,
    histDurations,
    ingestBlockEvent,
    keepPrefs,
    learnedRules,
    liftTombstones,
    logMemory,
    marksFor,
    moveResolved,
    noteDrifted,
    noteReferentId,
    offerAlternative,
    offerDayLoadGuard,
    offerDriftBack,
    offerDriftChoices,
    offerPutBack,
    orderAfterNamed,
    otherShapesMsg,
    persistBlocks,
    persistCaptures,
    persistChat,
    persistDeleteCaptures,
    persistDeleteMemory,
    persistMemory,
    persistSettings,
    post,
    proposalFor,
    reopenDone,
    reopenedLine,
    resolveNudge,
    retireDoneOffers,
    rulebookNow,
    seriesParts,
    set,
    setBlocks,
    setDay,
    setOwed,
    showBrain,
    snapshotForUndo,
    standingWhy,
    undoAdoption,
  } = ctx

  /** "add" made a block beside one of the same name that day (task 73): the
      one tap, built by the reader chunk (`twinOffer`) */
  function offerTwin(madeId: string, keptId: string, todayKey: string) {
    const made = get().blocks.find((b) => b.id === madeId)
    const kept = get().blocks.find((b) => b.id === keptId)
    const offer = made && kept ? replyReader?.twinOffer(made, kept, todayKey) : null
    if (offer) post([choicesMsg(offer.body, offer.choices)])
  }

  /** Task 132: a series that lands on another series or on a block that stays
      put is said once, with one tap for the nearest free time on those days;
      nothing moves before the tap. The planner chunk reads the clash and its
      words; when its load fails, the line waits for the next load that lands. */
  function offerSeriesClash(seriesId: string, todayKey: string): void {
    /* while the chunk is out, the line waits for the next load that lands
       (this one, or the next planner ask's), read from the week as it is then */
    if (!dayPlanner) {
      afterPlanner.set(SERIES_CLASH + seriesId, () =>
        offerSeriesClash(seriesId, dayKey(new Date(get().nowMs)))
      )
      void loadDayPlanner()
      return
    }
    const s = get()
    const o = dayPlanner.seriesOffer(
      s.blocks,
      seriesId,
      rulebookNow(),
      plannableOf(s.settings),
      todayKey,
      SERIES_CLASH + seriesId,
      minOfDay(new Date(s.nowMs))
    )
    if (!o) return
    const msg = o.choices.length ? choicesMsg(o.body, o.choices) : mewMsg(o.body)
    if (ctx.turnInFlight) ctx.pendingAltMsgs.push(msg)
    else queueMicrotask(() => post([msg]))
  }

  /** Task 161 (round 5): a series the owner typed
      ("add gym every wednesday at 7am") is made as typed; this one chip,
      under its receipt, is the other reading: its first day alone. */
  function offerOneDay(
    t: { seriesId: string; label: string; body: string },
    todayKey: string
  ): void {
    const parts = seriesParts(get().blocks, t.seriesId)
    if (!parts?.others.length) return
    const msg = choicesMsg(t.body, [
      {
        id: SERIES_ONE + t.seriesId,
        label: t.label,
        reply: t.label,
        /* the preview draws the first week of what the tap takes back */
        preview: previewOf(
          todayKey,
          parts.others.slice(0, 7).map((b) => ghostOf('remove', b))
        ),
      },
    ])
    if (ctx.turnInFlight) ctx.pendingAltMsgs.push(msg)
    else queueMicrotask(() => post([msg]))
  }

  /* PLANNER 1c: a merge, split or batch the owner asked for lands over held
     time, or takes a calendar event as MEW's own copy. The reply names what
     it shares, and this chips message carries the way back: "put it back"
     puts every block the change touched back in its slot (restoreGhosts: ids,
     slots and calendar links, one undo step; task 170: the owner's edits
     since stay); "keep it here" leaves the
     week as it is, its preview carrying the notes as data. */
  function offerRestore(
    lead: string,
    before: readonly Block[],
    todayKey: string,
    notes: PlacementNote[]
  ): boolean {
    const ghosts = restoreGhosts(before, get().blocks)
    if (!ghosts.length) return false
    const msg = choicesMsg(lead, [
      {
        id: 'back',
        label: 'put it back',
        reply: 'put it back',
        preview: previewOf(todayKey, ghosts),
        appliesPreview: true,
      },
      {
        id: 'keep',
        label: 'keep it here',
        reply: 'ok, keep it as it is',
        preview: previewOf(todayKey, [], notes),
      },
    ])
    if (ctx.turnInFlight) ctx.pendingAltMsgs.push(msg)
    else queueMicrotask(() => post([msg]))
    return true
  }

  /** propose_day: the proposal for a day. Asked for (`apply`), the day is set
      at once, one undo step, and the other shapes wait as chips; otherwise the
      proposal posts as chips and the week stays as it is. */
  function execProposeDay(args: ProposeDayArgs): string {
    const s = get()
    const todayKey = dayKey(new Date(s.nowMs))
    const key = addDaysKey(todayKey, args.dayOffset ?? 0)
    const word = dayName(key, todayKey)
    /* a failed chunk load (lazy-load rule 7): the line says what happened and
       that a reload brings it; the loader still tries again on the next call */
    /* the keyless braindump ("plan my day: paperwork 1h, …"): each task goes in
       on the day once it is set, inside the same undo step; a task with no
       time to be found goes to the inbox, so every task the owner named is kept */
    const withTasks = (line: string) => {
      const places = args.places ?? []
      /* task 96: execPlan says which places landed (placed, or a block
         re-planned, "Q3 deck — deep work" for "q3 deck"); the rest wait */
      const landed = new Set<number>()
      const placed = execPlan({ places, frees: [] }, { landed })
      const waiting = places.filter((_, i) => !landed.has(i))
      for (const p of waiting) execCapture(p.title, { durationMin: p.durationMin, quiet: true })
      const inbox = waiting.length
        ? ` ${joinHuman(waiting.map((p) => `"${p.title}"`))} ${waiting.length === 1 ? 'is' : 'are'} in your inbox meanwhile.`
        : ''
      return `${line} ${placed.startsWith(CHOICES_POSTED) ? '' : placed}${inbox} "undo that" takes all of it back in one step.`
    }
    const tasks = args.apply === true && (args.places?.length ?? 0) > 0
    /* task 96: with the planner a reload away, the tasks still go in first.
       Task 84: the line carries the "reload MEW" chip (lazy-load rule 7) */
    if (!dayPlanner) {
      const away = tasks
        ? 'The day planner is one reload away: reloading MEW brings it; meanwhile each task you named goes in on its own.'
        : plannerReload(word)
      get().noteNotLoaded(away)
      return tasks
        ? withTasks('').trim()
        : `${CHOICES_POSTED}: ${away} END your turn here; the owner's tap reloads MEW.`
    }
    const pr = proposalFor(key)
    /* the ask that shapes the day afresh: one the owner can send as is, and a
       bare one, so a braindump's tasks are never sent twice */
    const ask = `"${word === 'today' ? 'plan my day' : `plan ${word}`}"`
    /* task 84: a day already set offers the shapes it did not take, each
       taking the set pieces back first; one tap, one undo step */
    const set = !pr && !tasks ? dayPlanner.otherShapes(...dayInputs(key)) : null
    if (set) {
      const reply = `propose ${word} again`
      post([
        otherShapesMsg(
          word,
          todayKey,
          set.shapes.map((o) => ({
            id: o.id,
            label: o.label,
            reply,
            preview: o.preview,
            appliesPreview: true,
          })),
          set.set,
          [],
          `${Cap(word)} is set: ${piecesLine([...set.set].sort((a, b) => a.startMin - b.startMin))}. `
        ),
      ])
      return `${CHOICES_POSTED}: ${word} is set, and its other shapes are on screen. END your turn here; the owner's tap reshapes the day.`
    }
    if (!pr) {
      /* task 106: said only when it does; a block outside a rule is named,
         with the tap that fits it */
      const fit = dayPlanner.ruleFitOffer(
        s.blocks,
        rulebookNow(),
        { todayKey, nowMin: minOfDay(new Date(s.nowMs)), dayKey: key },
        `${RULE_FIT}${key}|`
      )
      if (fit) {
        const rest = `The rest of ${word} holds what your rules and meals ask of it.`
        if (tasks) {
          /* read once the tasks are in, so the tap's picture is the day's;
             the offer names the block outside the rule, then the rest of
             the day (review n2) */
          const line = withTasks('').trim()
          offerRuleFit({ dayKey: key }, todayKey, rest)
          return line
        }
        if (!fit.choices.length) return `${fit.body} ${rest}`
        post([choicesMsg(`${fit.body} ${rest}`, fit.choices)])
        return `${CHOICES_POSTED}: the blocks outside a rule on ${word} are on screen, with a tap to fit them. END your turn here; the owner's tap moves them.`
      }
      const holds = `${Cap(word)} already holds what your rules and meals ask of it`
      return tasks ? withTasks(`${holds}.`) : `${holds}, so the day stays as it is.`
    }
    if (!args.apply) {
      post([dayProposalMsg(pr, todayKey)])
      return `${CHOICES_POSTED}: the proposal for ${word} is on screen (${piecesLine(pr.recommended.pieces)}). END your turn here; the owner's tap sets the day.`
    }
    /* SEC 5: the same proposal, its waits and notes as the model reads them;
       the chips and every screen keep the titles as written */
    const told = proposalFor(key, true) ?? pr
    const before = new Set(get().blocks.map((b) => b.id))
    if (setDay(pr.recommended.preview) == null) {
      const moved = `${Cap(word)} moved while MEW was shaping it; ${ask} shapes it from the day as it stands.`
      return tasks ? withTasks(moved) : moved
    }
    const applied = get().blocks.filter((b) => !before.has(b.id))
    if (pr.alternates.length || pr.rooms?.length || pr.dayStart != null) {
      const msg = dayProposalMsg(pr, todayKey, applied)
      if (ctx.turnInFlight) ctx.pendingAltMsgs.push(msg)
      else queueMicrotask(() => post([msg]))
    }
    const notes = notesText(told.recommended.preview.notes)
    const waits = told.waits.map((w) => ` ${Cap(w)}.`).join('')
    const line = `${Cap(word)} is set: ${piecesLine(pr.recommended.pieces)}.${standingWhy(pr)}${notes ? ` ${Cap(notes)}.` : ''}${waits}${pr.alternates.length ? ` The other options, one tap away on screen: ${pr.alternates.map((a) => `${a.label} (${piecesLine(a.pieces)})`).join('; ')}.` : ''}`
    return tasks ? withTasks(line) : `${line} "undo that" takes it back in one step.`
  }

  let pendingEstimatePad: { ids: string[]; factor: number; focusClass: FocusClass } | null = null
  function offerEstimateGuard(
    placed: { id: string; focusClass: FocusClass }[],
    guarded: Set<string>,
    todayKey: string
  ) {
    if (get().settings.estimateAutosize !== 'ask') return // off / always never offer
    if (!placed.length) return
    /* one guard voice per placement: the day-load meter already spoke this turn
       — defer without burning the key, so the offer still gets its one shot on a
       later turn the meter is quiet on */
    if (guarded.size > 0) return
    const s = get()
    const lastFired = { ...s.engine.lastFired }
    if (lastFired[ESTIMATE_FIRED_KEY]?.key === todayKey) return // once per calendar day
    const factors = estimateFactorByTag(s.memory, new Date(s.nowMs))
    /* group the just-placed, non-stated blocks by kind, keep only kinds whose
       demonstrated factor clears the pad floor — this is where admin (factor ≈ 1)
       drops out and deep (factor > 1.1) stays */
    const byClass = new Map<FocusClass, string[]>()
    for (const p of placed) {
      const f = factors[p.focusClass]
      if (f != null && f >= ESTIMATE_PAD_FLOOR) {
        const ids = byClass.get(p.focusClass) ?? []
        ids.push(p.id)
        byClass.set(p.focusClass, ids)
      }
    }
    if (!byClass.size) return
    /* one message: the kind that runs longest leads (deterministic tie-break by
       clock order of the classes is irrelevant — factor decides) */
    const [focusClass, ids] = [...byClass.entries()].sort(
      (a, b) => factors[b[0]]! - factors[a[0]]!
    )[0]
    const factor = factors[focusClass]!
    const pct = Math.round((factor - 1) * 100)
    const label = FOCUS_CLASS_LABEL[focusClass]
    pendingEstimatePad = { ids, factor, focusClass }
    /* #90: name the blocks the pad would touch, so the offer never lets a class
       word stand in for what it changes */
    const names = namesOfBlocks(s.blocks, ids)
    /* the pad chip's reply reads as a bare "give room" ask, so its picture comes
       from here: exactly the blocks execGiveRoom will grow, to the length it
       will give them */
    const padPreview = previewOf(
      todayKey,
      padTargets(s.blocks, ids, todayKey, minOfDay(new Date(s.nowMs))).map((b) =>
        ghostOf('resize', b, {
          dayKey: b.dayKey,
          ...editedSpan(b, { durationMin: padDuration(week.duration(b), factor) }),
        })
      )
    )
    const msg = choicesMsg(
      `your ${label} blocks tend to run ~${pct}% long — want me to give them room? (${listShort(names)})`,
      [
        {
          id: 'pad',
          label: 'give them room',
          reply: `give my ${label} blocks room`,
          preview: padPreview,
        },
        { id: 'leave', label: 'leave as-is', reply: 'ok, leave them as they are' },
      ]
    )
    lastFired[ESTIMATE_FIRED_KEY] = { ts: s.nowMs, key: todayKey }
    set((st) => ({
      engine: { ...st.engine, lastFired },
      /* persisted like the rituals' keys (#297) — "offered today" holds across a
         restart so the offer never repeats on reload */
      settings: { ...st.settings, nudgeLastFired: lastFired },
    }))
    persistSettings(get().settings)
    if (ctx.turnInFlight) ctx.pendingEstimateMsgs.push(msg)
    else queueMicrotask(() => post([msg]))
  }

  /** The blocks a pad grows: of the offered ids, the ones still open, owned
      and ahead of the clock. One home for the offer's preview and the pad. */
  function padTargets(blocks: Block[], ids: string[], todayKey: string, nowMin: number): Block[] {
    return blocks.filter(
      (b) =>
        ids.includes(b.id) &&
        b.status === 'open' &&
        !b.external &&
        (b.dayKey > todayKey || (b.dayKey === todayKey && b.startMin >= nowMin))
    )
  }

  /* The "give them room" chip / give_room tool (#322): resize the EXACT blocks
     the last offer was about (pendingEstimatePad) up to how the kind really runs,
     through the resize edit path — tools stay the only mutation door. Skips any
     that have since been completed, removed, or moved behind the clock; a stated
     duration was never in the set to begin with. No matching offer on record ⇒
     a gentle no-op (a cold or stale call never mass-resizes the week). */
  function execGiveRoom(focusClass: FocusClass): string {
    const pad = pendingEstimatePad
    if (!pad || pad.focusClass !== focusClass) {
      return `give room works on the blocks from my latest offer; when I next offer on blocks, it's ready for those.`
    }
    const s = get()
    const now = new Date(s.nowMs)
    const todayKey = dayKey(now)
    const targets = padTargets(s.blocks, pad.ids, todayKey, minOfDay(now))
    if (!targets.length) {
      pendingEstimatePad = null
      return `those blocks have already moved on, so they keep the lengths they have.`
    }
    const grown = new Set(targets.map((b) => b.id))
    const next = s.blocks.map((b) =>
      grown.has(b.id)
        ? applyEditPatch(b, { durationMin: padDuration(week.duration(b), pad.factor) })
        : b
    )
    setBlocks(next)
    pendingEstimatePad = null // one pad per offer
    const n = targets.length
    const pct = Math.round((pad.factor - 1) * 100)
    /* #90: name what grew, the same names the offer promised */
    const names = andList(namesOfBlocks(targets, [...grown]))
    return `Gave ${names} room — ${n === 1 ? 'it now runs' : `${n} now run`} about ${pct}% longer, sized to how ${n === 1 ? 'it really goes' : 'they really go'}.`
  }

  /** Task 81: a new series is filled from its anchor through its window, so
      the next fill goes on from there and never fills a day of it again. */
  function markSeriesFilled(seriesId: string, from: string, through: string) {
    const cur = get().settings
    const settings = { ...cur, seriesFill: { ...cur.seriesFill, [seriesId]: { from, through } } }
    set({ settings })
    persistSettings(settings)
  }

  /* one named object (#165) — see PlanArgs. `report.landed` gathers the index
     of each place that landed on the week, for a caller that keeps the rest
     (task 96) */
  function execPlan(
    args: PlanArgs,
    report?: {
      landed?: Set<number>
      /* task 102: a week's pick adds each piece as its offer showed them, side
         by side already, so a piece beside one of its name asks nothing */
      quietTwins?: boolean
    }
  ): string {
    const { places, frees } = args
    const s = get()
    const now = new Date(s.nowMs)
    const todayKey = dayKey(now)
    /* task 86 (e): a weekly time said as a standing fact that already stands
       (a series of that name, on those days, at that time) makes nothing new */
    const stands = places.map((p) => (p.standing ? standsAlready(s.blocks, p) : null))
    if (places.length && !frees?.length && stands.every(Boolean)) return stands.join(' ')
    let standingMade = false
    let blocks = s.blocks
    const lines: string[] = []
    const mealNotes: string[] = [] // #323: one aside per meal the guardrail moved or named
    /* PLANNER slice 1: a place whose asked span is held lands at the best
       place the tiers find; the runner-up is offered beside it as one tap */
    const alternatives: {
      placedId: string
      alternative: Placement | null
      notes: PlacementNote[]
      /* task 101: the pieces that rested for it (the tap gives them back),
         and the ask to place again when its offer is taken by the reply;
         task 173: the pieces trimmed for it, which the tap gives back whole */
      yields?: Block[]
      trims?: Trim[]
      redo?: SlotQuery
    }[] = []
    /* task 101: each new placement's line, whose "other option" clause is
       said once every offer of the reply is known to be real */
    const altLines: { at: number; placedId: string }[] = []
    /* task 101 (round 3): the pieces each placement's time came from, whole
       (rested) or in part (trimmed, task 173) */
    const restedFor: { placedId: string; rested: Block[]; trims: Trim[] }[] = []
    const twins: [string, string][] = []
    /* slice 1b (owner answers Q1-Q3): a named time re-planned over held time
       stands, with the way back on screen */
    const putBacks: {
      id: string
      from: { dayKey: string; startMin: number; endMin: number }
      notes: PlacementNote[]
      /* task 107 (review Y2): the reason it had there, for its way back */
      why: Block['why'] | null
    }[] = []
    let placedDeep: Block | null = null
    const touchedDays = new Set<string>() // days a rest-pacing pass should re-check (#103)
    const madeSeries: string[] = [] // task 132: the series this run made
    /* task 161 (round 5): the series the owner typed, each with its one-day chip */
    const typedSeries: { seriesId: string; label: string; body: string }[] = []
    const covered = new Set([todayKey, ...weekKeys(now, s.weekOffset)])
    /* #322: blocks this run newly PLACED without a stated duration, by focus
       class — the estimate offer's candidate set (moves keep their length, so
       they're never in here; a stated duration is the "stated word wins" veto) */
    const placedForEstimate: { id: string; focusClass: FocusClass }[] = []
    const trackForEstimate = (b: Block, stated: boolean | undefined) => {
      if (stated) return
      const fc = focusClassOfTask({ tag: b.tag, durationMin: week.duration(b) })
      if (fc) placedForEstimate.push({ id: b.id, focusClass: fc })
    }
    const targetedIds: string[] = [] // #320: the user's own blocks this run placed/moved

    const prefs = activePrefsFrom(s.memory, brainOn() ? brainPrefs : null)
    const hist = histDurations(s)
    const learned = learnedRules(s) // #328: confirmed rules, once #327 lands
    const bufferMin = s.settings.meetingBufferMin ?? 0 // #302
    /* task 101: what the order of choices reads (the planner chunk), the
       offers this reply has made so far */
    const planCtx = () => ({
      todayKey,
      nowMin: minOfDay(now),
      hours: plannableOf(s.settings),
      prefs,
      bufferMin,
    })
    const offeredSpans = (): TakenSpan[] =>
      alternatives.flatMap((a) => (a.alternative ? [a.alternative] : []))

    /* #324: a WORK block landing on the user's own flexible blocks drifts them
       clear in this same pass and names what moved (external/fixed stay put, an
       honest note); every other placement keeps the place-then-offer note
       (#102). `blocks` must already hold `landed`. Mutates blocks + touchedDays. */
    const stuckDrifts: { placedId: string; stuckIds: string[]; keptIds?: string[] }[] = [] // #12
    /* task 105: what the drift moved, as it stood, for the receipt's way back */
    const driftWas = new Map<string, Block>()
    const driftFor: string[] = []
    const collisionNote = (landed: Block, key: string): string => {
      if (landed.tag === 'work' && !week.isBackground(landed)) {
        const d = driftReply(
          blocks,
          landed,
          todayKey,
          minOfDay(now),
          prefs,
          false,
          plannableOf(get().settings)
        )
        if (d.stuckIds.length || d.keptIds.length)
          stuckDrifts.push({ placedId: landed.id, stuckIds: d.stuckIds, keptIds: d.keptIds })
        if (d.driftedIds.length) {
          noteDrifted(driftWas, blocks, d.driftedIds, landed.id)
          driftFor.push(landed.id)
        }
        blocks = d.blocks
        for (const id of d.driftedIds) {
          const b = blocks.find((x) => x.id === id)
          if (b && b.tag === 'work' && !week.isBackground(b)) touchedDays.add(b.dayKey)
        }
        return d.note
      }
      const clash = week.isBackground(landed)
        ? []
        : week.conflictsWith(blocks, key, landed.startMin, landed.endMin, landed.id, prefs)
      return clashNote(clash, prefs)
    }
    /* PLANNER 5: MEW picks the day. The places that name no day and leave
       their time to MEW go through planAcross together: the one the owner
       ranks first chooses first, the scarcest next, and several sessions of
       one activity take a day each, inside its weekly budget. This settles
       the day; the scorer below picks the slot on it, as for any other day. */
    const pickedDay = new Map<number, string>()
    const dayless = new Set<number>()
    {
      const groups = new Map<string, { item: PlanItem; at: number[] }>()
      places.forEach((p, i) => {
        if (p.dayOffset != null || p.startMin != null || p.window != null) return
        const { spec } = resolveTaskSpec(
          p.title,
          { durationMin: p.durationMin, tag: p.tag, attention: p.attention, rrule: p.rrule },
          prefs,
          hist,
          learned
        )
        if (spec.startMin != null || spec.rrule || spec.attention === 'background') return
        /* task 103: a title the owner keeps apart from work is not work */
        const tag = placeTag(p.title, spec.tag ?? p.tag, prefs)
        dayless.add(i)
        const id = `${p.title.toLowerCase()}|${tag}`
        const g = groups.get(id)
        if (g) {
          g.at.push(i)
          g.item.count = g.at.length
          return
        }
        groups.set(id, {
          item: {
            title: p.title,
            tag,
            durationMin: spec.durationMin ?? 60,
            count: 1,
            ...(spec.window != null ? { window: spec.window, windowFirm: spec.windowFirm } : {}),
          },
          at: [i],
        })
      })
      if (groups.size) {
        const across = planAcross(
          blocks,
          [...groups.values()].map((g) => g.item),
          { todayKey, nowMin: minOfDay(now), hours: plannableOf(s.settings), prefs, bufferMin }
        )
        for (const g of groups.values()) {
          const days = across.placed
            .filter((x) => x.title === g.item.title && x.tag === g.item.tag)
            .map((x) => x.dayKey)
          g.at.forEach((i, n) => {
            if (days[n]) pickedDay.set(i, days[n])
          })
        }
      }
    }
    for (const [i, p] of places.entries()) {
      const key = pickedDay.get(i) ?? addDaysKey(todayKey, p.dayOffset ?? 0)
      /* deterministic apply (#328): one resolver fills every field the user left
         open this message — their explicit words this turn always win over any
         confirmed rule or history. Seeded with everything a place may leave
         open so a confirmed rule can fill duration, tag, window, attention,
         protected, or recurrence; every branch below reads the filled spec. */
      const {
        spec: prefd,
        applied,
        usual,
        credit,
      } = resolveTaskSpec(
        p.title,
        {
          startMin: p.startMin,
          durationMin: p.durationMin,
          tag: p.tag,
          attention: p.attention,
          protected: p.protected,
          rrule: p.rrule,
        },
        prefs,
        hist,
        learned
      )
      const tag = placeTag(p.title, prefd.tag ?? p.tag, prefs)
      /* recurring block (#159): a rule expands into one block per occurrence,
         all linked by a shared recurringBlockId, before any one-off logic. The
         expansion reuses the same bounded DAILY/WEEKLY walk (and 800-cap) the
         ICS importer uses, but in day-keys; each occurrence keeps the anchor's
         wall-clock start. Window = anchor day → +52 weeks (UNTIL/COUNT cut it
         shorter). Recurrence is MEW's: these land as ordinary dated blocks, so
         the calendar push projects each one individually and never sees an
         RRULE (sync.ts has no rrule field by design). A confirmed rule may
         supply the recurrence itself (#328), routed here like an explicit one. */
      if (prefd.rrule) {
        const anchorStart = prefd.startMin ?? plannableOf(s.settings).startMin
        const durationMin = prefd.durationMin ?? 60
        const windowEnd = addDaysKey(key, RRULE_DEFAULT_WEEKS * 7)
        const occs = expandRrule(prefd.rrule, key, anchorStart, durationMin, key, windowEnd)
        if (!occs.length) {
          lines.push(
            `"${p.title}" waits for a cadence with dates in the coming year — which days should it repeat on?`
          )
          continue
        }
        const seriesId = uid()
        madeSeries.push(seriesId)
        const microRest = tag === 'rest' && durationMin <= 20
        for (const occ of occs) {
          const made = week.place(blocks, {
            title: p.title,
            tag,
            dayKey: occ.dayKey,
            startMin: occ.startMin,
            endMin: occ.endMin,
            protected: prefd.protected ?? !microRest,
            attention: prefd.attention,
            due: p.due,
            recurringBlockId: seriesId,
            rrule: prefd.rrule,
          })
          if (!made) continue // that day is full — skip just this occurrence, keep the series
          blocks = [...blocks, made]
          targetedIds.push(made.id) // a series is many blocks → no single referent (#320)
          report?.landed?.add(i)
          /* task 132: a series is paced on the days this plan covers (today
             and the week on screen); a later week is paced when a plan covers it */
          if (made.tag === 'work' && !week.isBackground(made) && covered.has(occ.dayKey))
            touchedDays.add(occ.dayKey)
          if (!week.isBackground(made)) trackForEstimate(made, p.durationStated) // #322
        }
        const placedCount = blocks.filter((b) => b.recurringBlockId === seriesId).length
        if (!placedCount) {
          lines.push(
            `"${p.title}" waits: every day in that recurrence is full — other days, or a shorter length?`
          )
          continue
        }
        markSeriesFilled(seriesId, key, windowEnd)
        if (p.oneDay) typedSeries.push({ seriesId, ...p.oneDay })
        const cadence = describeRrule(prefd.rrule, key)
        const through = occs[occs.length - 1].dayKey
        /* task 86 (e): said as a standing fact, the receipt says in plain
           words what was made, the length named; its way back ends the reply */
        if (p.standing) {
          standingMade = true
          lines.push(
            `${p.title} repeats each ${weeklyDays(prefd.rrule, key)} at ${fmtTime(anchorStart)} for ${lengthText(durationMin)}${prefd.durationMin == null ? ', the length a weekly block takes when none is said' : ''}: ${placedCount} block${placedCount === 1 ? '' : 's'} through ${fmtShortDateFrom(through, todayKey)}`
          )
          continue
        }
        lines.push(
          `${p.title} repeats ${cadence} ${fmtTime(anchorStart)}–${fmtTime(anchorStart + durationMin)} — ${placedCount} block${placedCount === 1 ? '' : 's'} through ${fmtShortDateFrom(through, todayKey)}${credit ? ` — ${credit}` : applied.length ? ' (your standing rule)' : ''}`
        )
        continue
      }
      /* short rests are pacing, not sacred rest: leave them unprotected so a
         reshape can absorb them instead of tripping protect-rest every move */
      const microRest = tag === 'rest' && (prefd.durationMin ?? 60) <= 20
      const bg = prefd.attention === 'background'
      /* a background block doesn't contend for the slot, so auto-placement
         doesn't hunt for free air — it starts now-ish (today) or at day
         start, and runs over whatever else holds the clock. A standing rule
         outranks this heuristic the same way an explicit time does. */
      const bgAutoStart =
        bg && prefd.startMin == null
          ? key === todayKey
            ? Math.max(plannableOf(s.settings).startMin, Math.ceil(minOfDay(now) / 5) * 5)
            : plannableOf(s.settings).startMin
          : prefd.startMin
      /* de-dup (#89): re-planning a block that already lives in the target day
         is a MOVE, not a twin. Match on the EXACT base title (before any "—"
         qualifier), not a fuzzy/substring tier — so "lunch" never collapses the
         distinct "order lunch" errand. Generic pacing rests repeat freely
         (exempt), and a background hold doesn't contend for a slot. */
      /* PLANNER 5: a place with no day is a new session (MEW picked its day
         among the days without one), so it never re-plans a block; a re-plan
         names its day */
      const sameName = dayless.has(i)
        ? undefined
        : week.replanTarget(blocks, { title: p.title, tag: p.tag, background: bg }, key)
      /* task 73: "add" always makes a new block; one of the same name that day
         is named in the receipt, and moving it instead is the one tap */
      const existing = p.fresh ? undefined : sameName
      /* task 144: the rest of a line lands beside the line's own blocks */
      const twin = p.fresh && !ctx.restTap && !report?.quietTwins ? sameName : undefined
      /* #135: a re-plan has ONE length for choosing its slot and for the block
         that lands there: the length the owner stated this turn, else the block's
         own. Scoring with one and moving with the other landed it over the next
         block */
      const replanLen = existing
        ? p.durationStated && p.durationMin != null
          ? p.durationMin
          : existing.endMin - existing.startMin
        : undefined
      /* the deterministic floor: with no explicit/ruled time (and not a
         background hold), the scoring oracle (#80) picks the slot —
         conflict-free by construction and rest-aware — so even a model that
         skips suggest_slots can't stack work into a busy gap. */
      let start = bgAutoStart
      /* task 144: a ruled start gone by today, in a message that named no
         time, takes the next free time today; the planner chunk names it and
         offers tomorrow at that time */
      const gone =
        p.startMin == null && !bg && key === todayKey && start != null && start < minOfDay(now)
          ? start
          : undefined
      if (gone != null) start = undefined
      /* #117: "tonight" / "this evening" / "after dinner" place from the
         evening's start (the classic day's end, or the owner's own end when it
         comes first), and "after dinner" after that day's dinner too */
      const eveningFrom = (k: string): number =>
        Math.max(
          eveningStartOf(plannableOf(s.settings)),
          ...(p.afterDinner
            ? week
                .blocksForDay(blocks, k)
                .filter((b) => b.status === 'open' && mealClassOf(b.title) === 'dinner')
                .map((b) => b.endMin)
            : [])
        )
      /* task 93: "add paperwork this afternoon" lands inside the afternoon,
         and "this morning" inside the morning */
      const span = p.window && p.window !== 'evening' ? week.PART_SPAN[p.window] : undefined
      const partFrom = (k: string) => (p.window === 'evening' ? eveningFrom(k) : (span?.from ?? 0))
      const partUntil = span?.until
      let q: SlotQuery | null = null // the slot query, kept for the placement fallback
      /* PLANNER 5: what the owner's planner rules say about the slot MEW
         picked, and the best slot they say nothing about, as the one tap */
      let pickNotes: PlacementNote[] = []
      let pickAlt: Placement | null = null
      /* PLANNER 8: the block MEW's pick follows by the owner's "X after Y" */
      let pickKept: string | undefined // the kept order's words, either side (task 83)
      /* a time the owner named (in this message, or by a standing time rule) */
      const named = start != null && !bg
      let ordered: AskOrder | null = null
      /* task 73: the hour the owner's finished history keeps for this title
         (the day planner's chunk reads it) */
      const habit = dayPlanner?.usualStart(s.memory, p.title, s.nowMs)
      let atHabit = false
      if (start == null && !bg) {
        const occupied = existing ? blocks.filter((b) => b.id !== existing.id) : blocks
        q = {
          title: p.title,
          tag,
          durationMin: replanLen ?? prefd.durationMin ?? 60,
          ...(p.due != null ? { due: p.due } : {}),
          /* #328: a confirmed window is FIRM here — the scorer collapses
             off-window, so "deck → mornings" lands in the morning. No confirmed
             window ⇒ unset ⇒ today's soft tag-default scoring, byte-identical. */
          ...(p.window != null
            ? { window: p.window, windowFirm: true } // #117: the owner's own words this turn
            : prefd.window != null
              ? { window: prefd.window, windowFirm: prefd.windowFirm }
              : {}),
        }
        const slots = scoreSlots(
          occupied,
          q,
          todayKey,
          minOfDay(now),
          prefs,
          undefined, // weights: the default profile
          undefined, // horizonDays: the default week
          undefined, // mealBase: the circadian default (#298)
          bufferMin, // #302: keep MEW's placements shy of external meetings
          plannableOf(s.settings) // #22: the owner's plannable day
        )
        const pick = slots.find(
          (c) =>
            c.dayKey === key &&
            (p.window == null ||
              (c.startMin >= partFrom(key) && (partUntil == null || c.endMin <= partUntil)))
        )
        /* with no time asked for, and no planner rule shaping the pick or
           saying when this title goes, that hour, when its span is free that
           day (and still ahead, today) */
        atHabit =
          habit != null &&
          !existing &&
          p.window == null &&
          !keptOrderText(pick) &&
          !pick?.notes?.length &&
          !!dayPlanner?.habitFree(habit, {
            title: p.title,
            dayKey: key,
            todayKey,
            nowMin: minOfDay(now),
            durationMin: q.durationMin,
            occupied,
            prefs,
          })
        const best = atHabit
          ? { dayKey: key, startMin: habit!, after: undefined, notes: undefined }
          : pick
        if (best) start = best.startMin
        pickKept = keptOrderText(best)
        if (best?.notes?.length) {
          pickNotes = best.notes
          const clean = slots.find((c) => !c.notes?.length)
          if (clean)
            pickAlt = { ...clean, tier: clean.dayKey === key ? 'fits' : 'other-day', notes: [] }
        }
        /* task 101: with the planner in, a new ask takes the order of choices
           (a clean slot, a lower piece's time, the nearest day with room), and
           a late slot is the offer; an evening ask keeps its own order (#248),
           and the owner's usual hour, free that day, stands (task 73) */
        if (!atHabit && !existing && p.window == null && key >= todayKey && dayPlanner)
          ordered = dayPlanner.orderAsk(occupied, q, { dayKey: key }, planCtx(), offeredSpans())
      }
      /* #323 the meal guardrail: the circadian window + inter-meal gap engage
         through the SCORER above, so an EXPLICIT meal time (a plan_blocks
         reshape, never the auto floor) bypasses them and the model's own meal
         arithmetic lands uncorrected. Check any meal-classified block placed
         at a model-derived time: since slice 1b (owner answer Q5) one outside
         its window lands as asked, the reply names the window, and the
         in-window slot is the one-tap alternative; a time in the USER's own
         words (startStated) is kept, named once. Pure domain, so keyed and
         keyless behave identically. */
      let mealAlt: { alternative: Placement; notes: PlacementNote[] } | null = null
      if (start != null && !bg && p.startMin != null && mealClassOf(p.title)) {
        const occupied = existing ? blocks.filter((b) => b.id !== existing.id) : blocks
        const durationMin = replanLen ?? prefd.durationMin ?? 60
        const fix = correctMeal(
          occupied,
          key,
          todayKey,
          minOfDay(now),
          { title: p.title, tag, startMin: start, durationMin, stated: p.startStated === true },
          prefs
        )
        if (fix.kind === 'shift') {
          /* slice 1b (owner answer Q5): the time lands as asked; the window is
             named, and the in-window slot waits as the one-tap alternative */
          mealNotes.push(fix.note)
          mealAlt = {
            alternative: {
              dayKey: key,
              startMin: fix.startMin,
              endMin: fix.startMin + durationMin,
              score: 0,
              why: 'its usual window',
              tier: 'fits',
              notes: [{ kind: 'window', text: `inside ${mealClassOf(p.title)}'s usual window` }],
            },
            notes: [{ kind: 'window', text: fix.note }],
          }
        } else if (fix.kind === 'warn') {
          mealNotes.push(fix.reason)
        }
      }
      if (existing) {
        const landStart = start ?? existing.startMin
        /* #49: a granted overlap shares time as the owner said; slice 1b: fixed
           and calendar blocks too, named, with the way back on screen */
        const grant = p.allowOverlap
          ? grantedOverlap(blocks, key, landStart, landStart + replanLen!, existing.id, prefs)
          : null
        blocks = week.move(blocks, existing.id, key, landStart, replanLen)
        const moved = blocks.find((b) => b.id === existing.id)!
        targetedIds.push(moved.id) // #320
        report?.landed?.add(i)
        if (week.isDeep(moved)) placedDeep = moved
        if (moved.tag === 'work' && !week.isBackground(moved)) touchedDays.add(key)
        const clashPart = grant
          ? sharedTimeNote([...grant.shares, ...grant.refuse])
          : collisionNote(moved, key)
        if (start != null && !bg) {
          const held = heldOverlapNotes(blocks, key, moved.startMin, moved.endMin, moved.id, prefs)
          if (held.length)
            putBacks.push({
              id: moved.id,
              from: {
                dayKey: existing.dayKey,
                startMin: existing.startMin,
                endMin: existing.endMin,
              },
              notes: held,
              why: existing.why ?? null,
            })
        }
        if (mealAlt) alternatives.push({ placedId: moved.id, ...mealAlt })
        const orderAlt = !mealAlt && named ? orderAfterNamed(blocks, moved, prefs) : null
        if (orderAlt?.alternative)
          alternatives.push({
            placedId: moved.id,
            alternative: orderAlt.alternative,
            notes: [orderAlt.note],
          })
        const back = putBacks.at(-1)?.id === moved.id && dayWord(existing.dayKey, todayKey)
        lines.push(
          `moved ${p.title.split('—')[0].trim()} to ${dayInWords(key, todayKey)} ${fmtTime(moved.startMin)}–${fmtTime(moved.endMin)}${pickKept && !named ? ` — ${pickKept}` : ''}${orderAlt ? ` — ${orderAlt.note.text}` : ''}${clashPart}${mealAlt ? `; the other option is ${dayWord(mealAlt.alternative.dayKey, todayKey) ? 'one tap away on screen' : placementLabel(mealAlt.alternative, todayKey)}` : ''}${orderAlt?.alternative ? `; the other option is ${dayWord(orderAlt.alternative.dayKey, todayKey) ? 'one tap away on screen' : placementLabel(orderAlt.alternative, todayKey)}` : ''}${back ? `; putting it back at ${fmtTime(existing.startMin)} is one tap away on screen` : ''}`
        )
        continue
      }
      /* #116: an auto-placed block never starts in the past — today's first-fit
         looks from now, and a day already lived has no slot to find */
      const planHours = plannableOf(s.settings) // #22: a first-fit fallback stays inside the plannable day
      const auto = (start == null || ordered?.best != null) && !bg
      const pick = ordered?.best
      /* task 101 (b): the pieces that give their time leave that day: a
         one-off for the inbox, a series day skipped (below, at the commit) */
      const rested = pick ? (ordered?.yields ?? []) : []
      if (rested.length) blocks = blocks.filter((b) => !rested.some((y) => y.id === b.id))
      /* task 173: a piece that gives only part of its time keeps the rest where
         it is, as one block, on that day alone */
      const trimmed = pick ? (ordered?.trims ?? []) : []
      if (trimmed.length)
        blocks = blocks.map((b) => {
          const t = trimmed.find((x) => x.block.id === b.id)
          return t ? { ...b, startMin: t.keep.startMin, endMin: t.keep.endMin } : b
        })
      let placed = pick
        ? week.place(blocks, {
            title: p.title,
            tag,
            dayKey: pick.dayKey,
            startMin: pick.startMin,
            endMin: pick.endMin,
            protected: prefd.protected ?? !microRest,
            attention: prefd.attention,
            due: p.due,
          })
        : auto && key < todayKey
          ? null
          : week.place(
              blocks,
              {
                title: p.title,
                tag,
                dayKey: key,
                startMin: start,
                durationMin: prefd.durationMin,
                protected: prefd.protected ?? !microRest,
                attention: prefd.attention,
                due: p.due,
              },
              auto && (key === todayKey || p.window != null)
                ? {
                    ...planHours,
                    startMin: Math.max(
                      planHours.startMin,
                      key === todayKey ? minOfDay(now) : 0,
                      p.window != null ? partFrom(key) : 0
                    ),
                    ...(partUntil != null ? { endMin: Math.min(planHours.endMin, partUntil) } : {}),
                  }
                : planHours
            )
      /* PLANNER slice 1: the asked span is held, so the ask still lands — at the
         best place the tiers find (past the usual hours that day, the nearest
         other day, or sharing time with own flexible work), named with what it
         costs, and the runner-up waits as a one-tap alternative */
      let landNotes: PlacementNote[] = pick ? pick.notes : pickNotes
      let alternative: Placement | null = ordered ? ordered.alternative : pickAlt
      if (pick) pickKept = keptOrderText(pick)
      if (!placed && auto && q) {
        const part = p.window // #117: an evening ask is bound to its own day (an afternoon too)
        const found = placementsFor(
          blocks,
          q,
          {
            dayKey: key,
            ...(part
              ? {
                  fromMin: partFrom(key),
                  ...(partUntil != null ? { untilMin: partUntil } : {}),
                  dayBound: true,
                  partOfDay: part,
                }
              : {}),
          },
          { todayKey, nowMin: minOfDay(now), hours: planHours, prefs, bufferMin }
        )
        if (found.best) {
          placed = week.place(blocks, {
            title: p.title,
            tag,
            dayKey: found.best.dayKey,
            startMin: found.best.startMin,
            endMin: found.best.endMin,
            protected: prefd.protected ?? !microRest,
            attention: prefd.attention,
            due: p.due,
          })
          landNotes = [
            ...(key < todayKey
              ? [{ kind: 'other-day' as const, text: `${fmtDowLong(key)} has already gone by` }]
              : []),
            ...found.best.notes,
          ]
          pickKept = keptOrderText(found.best)
          alternative = found.alternative
        }
      }
      if (!placed) {
        lines.push(
          `"${p.title}" is waiting for a time: every gap through ${fmtShortDate(addDaysKey(todayKey, 7))} is held, so name a time and it lands there`
        )
        continue
      }
      /* #49: a granted overlap shares time with the owner's blocks as asked (no
         drift, no offer); slice 1b (owner answers Q1-Q2): fixed and calendar
         blocks too, named in the reply */
      const grant = p.allowOverlap
        ? grantedOverlap(blocks, key, placed.startMin, placed.endMin, placed.id, prefs)
        : null
      /* task 107: the place keeps its reason: the owner's words that asked
         for it, the standing time it follows when it landed there, and what
         the landing cost */
      const asked = ctx.turnInFlight
        ? get()
            .chat.findLast((m) => m.role === 'user')
            ?.body.trim()
        : undefined
      const ruled = applied.find(
        (r) => r.kind === 'time-default' && prefd.startMin === placed!.startMin
      )
      placed = {
        ...placed,
        why: {
          by: 'mew',
          act: 'placed',
          on: todayKey,
          day: placed.dayKey,
          start: placed.startMin,
          ...(asked ? { ask: asked } : {}),
          ...(ruled ? { rule: ruled.match } : {}),
          ...(landNotes.length ? { notes: [notesText(landNotes)] } : {}),
        },
      }
      /* slice 1b: a named time over held time lands as asked, and the nearest
         clean place for it waits as the one-tap alternative */
      blocks = [...blocks, placed]
      targetedIds.push(placed.id) // #320
      report?.landed?.add(i)
      if (week.isDeep(placed)) placedDeep = placed
      if (placed.tag === 'work' && !week.isBackground(placed)) touchedDays.add(key)
      if (!week.isBackground(placed)) trackForEstimate(placed, p.durationStated) // #322
      /* background holds the clock, not the slot — placing one over a meeting
         (or vice versa) is the point, never a collision to warn about; a work
         placement over own flexible blocks drifts them clear (#324) */
      const landKey = placed.dayKey // a placement past its asked span may land on another day
      const clashPart = grant
        ? sharedTimeNote([...grant.shares, ...grant.refuse])
        : collisionNote(placed, landKey)
      /* slice 1b (owner answers Q1-Q3): a named time over held time stands, read
         after any drift (#324) has cleared own flexible work, and the clean
         place nearest it waits as the one-tap alternative: past the hours,
         another day or shared time when the day has none */
      let keepNotes = landNotes
      if (!auto && !bg) {
        const at = placed.startMin
        const held = heldOverlapNotes(blocks, landKey, at, placed.endMin, placed.id, prefs)
        const tiers = held.length
          ? placementTiers(
              blocks.filter((b) => b.id !== placed!.id),
              { title: p.title, tag, durationMin: placed.endMin - at },
              { dayKey: landKey },
              { todayKey, nowMin: minOfDay(now), hours: planHours, prefs, bufferMin }
            )
          : []
        const near = [...(tiers[0] ?? [])].sort(
          (a, b) => Math.abs(a.startMin - at) - Math.abs(b.startMin - at) || a.startMin - b.startMin
        )[0]
        const clean = near ?? tiers.slice(1).find((t) => t.length)?.[0] ?? null
        if (clean) {
          alternative = clean
          keepNotes = held
        }
      }
      if (mealAlt && !alternative) {
        alternative = mealAlt.alternative
        keepNotes = mealAlt.notes
      }
      /* PLANNER 8 (#268): a time the owner names for X
         stands; when it lands before the Y their order puts first, the line
         says so and the first slot after Y is the one-tap alternative */
      const orderAlt = !mealAlt && named ? orderAfterNamed(blocks, placed, prefs) : null
      if (orderAlt) {
        landNotes = [...landNotes, orderAlt.note]
        if (orderAlt.alternative) {
          alternative = orderAlt.alternative
          keepNotes = [...keepNotes.filter((n) => n.kind !== 'order'), orderAlt.note]
        }
      }
      /* task 101: every bend is said (past the work stop, past the day's
         end, before its start), wherever the time came from */
      /* round 4 (b): a range past midnight bends by its whole stretch, once */
      const rest = places[i + 1]?.continues && placed.endMin >= 1440 ? places[i + 1] : null
      const bent = rest ? { ...placed, endMin: placed.endMin + (rest.durationMin ?? 0) } : placed
      const bends =
        bg || p.continues
          ? []
          : dayPlanner
            ? dayPlanner.bendsFor(bent, tag, planHours, prefs, landNotes)
            : bendNotes(bent, planHours, tag === 'work' ? workStopMin(prefs) : null, landNotes)
      if (bends.length) landNotes = [...landNotes, ...bends]
      /* task 90: inside a meal window the owner taught, the line says so and
         where the meal still fits (the planner chunk says it) */
      const mealRoom =
        bg || p.continues
          ? []
          : (dayPlanner?.mealRoomNotes(
              placed,
              blocks,
              prefs,
              landKey === todayKey ? minOfDay(now) : 0,
              /* a said time's meal at the morning pass's length (review M1) */
              { meals: s.settings.sustenanceMeals, learned }
            ) ?? [])
      if (mealRoom.length) landNotes = [...landNotes, ...mealRoom]
      /* a stated time's turns and their one tap: gone by today, "next friday"
         on a Friday, a bare "at 7" read as 19:00 (the planner chunk says them) */
      const turns = dayPlanner?.statedTimeTurns(placed, {
        landKey,
        todayKey,
        nowMin: minOfDay(now),
        asked: !auto && !bg,
        taken: !!alternative,
        aWeekOn: p.aWeekOn,
        halfDay: p.halfDay,
        gone,
      })
      if (turns?.notes.length) landNotes = [...landNotes, ...turns.notes]
      if (turns?.alternative) {
        alternative = turns.alternative
        keepNotes = []
      }
      const gave = rested.length + trimmed.length > 0
      if (gave) restedFor.push({ placedId: placed.id, rested, trims: trimmed })
      if (alternative)
        alternatives.push({
          placedId: placed.id,
          alternative,
          notes: gave ? landNotes : keepNotes,
          ...(rested.length ? { yields: rested } : {}),
          ...(trimmed.length ? { trims: trimmed } : {}),
          ...(q && auto ? { redo: q } : {}),
        })
      if (twin) twins.push([placed.id, twin.id])
      lines.push(
        `${dayInWords(landKey, todayKey, p.dated)} ${fmtTime(placed.startMin)}–${fmtTime(placed.endMin)} is held for ${p.title}${week.isBackground(placed) ? ' (running in the background)' : ''}${credit ? ` — ${credit}` : applied.length ? ' (your standing rule)' : atHabit || (usual && habit == null) ? ' (your usual)' : usual ? ' (your usual length)' : ''}${placed.due != null ? ` · due ${fmtTime(placed.due)}` : ''}${pickKept && !named ? ` — ${pickKept}` : ''}${landNotes.length ? ` — ${notesText(landNotes)}` : ''}${twin ? ` — ${p.title} already sits ${placementLabel(twin, todayKey)}` : ''}${clashPart}`
      )
      altLines.push({ at: lines.length - 1, placedId: placed.id })
    }
    for (const f of frees) {
      const key = addDaysKey(todayKey, f.dayOffset)
      /* task 93 (review round 1): the receipt names the part, and what still
         sits inside it; a free moves nothing */
      const part = f.part ?? (f.startMin === 13 * 60 ? 'afternoon' : undefined)
      const inside = week
        .blocksForDay(blocks, key)
        .filter(
          (b) =>
            b.status === 'open' &&
            b.title !== 'Kept free' &&
            b.startMin < f.endMin &&
            f.startMin < b.endMin
        )
      const guard: Block = {
        id: uid(),
        title: 'Kept free',
        tag: 'rest',
        dayKey: key,
        startMin: f.startMin,
        endMin: f.endMin,
        protected: true,
        status: 'open',
        calendarRefs: [],
        estimateSource: 'user',
      }
      blocks = [...blocks, guard]
      lines.push(
        `${fmtDowLong(key)} ${part ? `${part} ` : ''}kept free${inside.length ? ` — ${andList(inside.map((b) => `${b.title} at ${fmtTime(b.startMin)}`))} still ${inside.length > 1 ? 'sit' : 'sits'} in it` : ''}`
      )
    }
    if (!lines.length) return 'the plan arrived empty, so the week stays as it is'

    /* pacing rest (#103): a long unbroken work run earns one short breather.
       The pass is pure and idempotent — it returns at most one rest per day
       and nothing once one sits inside the run, so re-running a reshape never
       stacks rests. A free seam gets an UNPROTECTED micro-rest (≤20m, the same
       absorbable pacing rest a reshape can dissolve); a wall-to-wall run that
       would need a committed block displaced is only OFFERED, never seized. */
    const paced = paceRest(blocks, touchedDays, todayKey, minOfDay(now), plannableOf(s.settings))
    blocks = paced.blocks
    const restNotes =
      (madeSeries.length && dayPlanner?.breatherNotes(paced.tucked, paced.offered, todayKey)) ||
      paced.notes
    /* task 101: an offer is real: still ahead, clear of the anchors, and of
       what this reply placed or offered (the planner chunk checks each) */
    /* task 173 (round 2): a later ask may cut again, or rest, a piece an
       earlier ask trimmed: each ask's other option gives back its own part
       from where the reply left the piece, and the lasting way back gives
       each piece back once, whole (askOrder.ts foldGiven) */
    const given = dayPlanner?.foldGiven(restedFor) ?? { offers: restedFor, back: restedFor }
    for (const a of alternatives) {
      const o = given.offers[restedFor.findIndex((r) => r.placedId === a.placedId)]
      if (!o) continue
      a.yields = o.rested.length ? o.rested : undefined
      a.trims = o.trims.length ? o.trims : undefined
    }
    dayPlanner?.realOffers(alternatives, blocks, targetedIds, planCtx())
    for (const l of altLines) {
      const alt = alternatives.find((a) => a.placedId === l.placedId)?.alternative
      if (alt)
        lines[l.at] +=
          `; the other option is ${dayWord(alt.dayKey, todayKey) ? 'one tap away on screen' : placementLabel(alt, todayKey)}`
    }
    setBlocks(blocks)
    for (const t of typedSeries) offerOneDay(t, todayKey)
    /* task 101 (round 3): a piece that gave its time is never deleted: a
       one-off waits in the inbox (a series day is skipped), and the reply
       carries its own lasting way back */
    const waits = given.back.flatMap((r) => r.rested).filter((b) => !b.recurringBlockId)
    if (waits.length) {
      const caps = waits.map((b): Capture => ({
        id: `${RESTED}${b.id}`,
        title: b.title.split('—')[0].trim(),
        createdAt: nowFn(),
        status: 'open',
        tag: b.tag,
        durationMin: week.duration(b),
      }))
      set((st) => ({ captures: [...st.captures, ...caps] }))
      persistCaptures(caps)
    }
    for (const id of madeSeries) offerSeriesClash(id, todayKey)
    for (const a of alternatives)
      if (a.alternative)
        offerAlternative(a.placedId, a.alternative, todayKey, a.notes, a.yields, a.trims)
    /* round 4 (d): after the line that says the piece gave its time */
    for (const { rested, trims } of given.back) {
      const back = dayPlanner?.yieldBackOffer(rested, blocks, todayKey, trims)
      if (!back) continue
      const msg = choicesMsg(back.body, [
        {
          id: YIELD_BACK,
          label: back.label,
          reply: back.reply,
          preview: previewOf(todayKey, back.ghosts),
          appliesPreview: true,
          lasting: true,
        },
      ])
      if (ctx.turnInFlight) ctx.pendingAltMsgs.push(msg)
      else queueMicrotask(() => post([msg]))
    }
    for (const [made, kept] of twins) offerTwin(made, kept, todayKey)
    /* task 73: what the line said past its blocks is named in
       the receipt, and a time, a day or a length alone is one tap away */
    const left = args.left ?? []
    const again = left.filter((l) => l.again)
    if (again.length) {
      /* task 144: parked like the other offers, so it sits under the receipt */
      const rest = choicesMsg(
        'The rest of that line, one tap away:',
        again.map((l, i) => ({
          id: LINE_REST + i,
          label: l.again!.replace(/^\S+\s+/, ''),
          reply: l.again!,
        }))
      )
      if (ctx.turnInFlight) ctx.pendingAltMsgs.push(rest)
      else post([rest])
    }
    for (const b of putBacks)
      offerPutBack(b.id, b.from, todayKey, b.notes, undefined, undefined, undefined, b.why)
    if (driftWas.size) offerDriftBack(driftWas, driftFor, todayKey)
    /* #12: any own flexible block left overlapping gets a real choice (chips) */
    const driftAsk = stuckDrifts.length ? offerDriftChoices(stuckDrifts, todayKey) : false

    /* referent (#320): a single-block plan is the one unambiguous "it" — set it.
       A multi-block plan or a kept-free window is ambiguous by construction, so
       clear rather than let "it" point at a stale block. */
    if (targetedIds.length === 1 && !frees.length) noteReferentId(targetedIds[0])
    else clearReferent()

    /* the day-load meter (#301): every day this run placed work on gets one
       look against the demonstrated line — the guard posts (or parks) its own
       chips message and burns the per-day key */
    const guarded = offerDayLoadGuard(touchedDays, todayKey)

    /* the estimate offer (#322, ask mode): runs AFTER the meter and yields to it
       — `guarded` non-empty means the meter already spoke for this placement, so
       the offer stays silent (one guard voice per placement). Chat-only; never
       touches the blocks this run placed, so off/always stay byte-identical. */
    offerEstimateGuard(placedForEstimate, guarded, todayKey)

    /* one contextual observation, from the user's own numbers */
    let observation = ''
    if (placedDeep) {
      const agg = aggregates(livedMemory(get()), now)
      const weekStart = addDaysKey(todayKey, -((now.getDay() + 6) % 7))
      const inWeek = placedDeep.dayKey >= weekStart && placedDeep.dayKey <= addDaysKey(weekStart, 6)
      /* task 158: the blocks the work budget counts (the tag, not rolled,
         holding time), an hour or more */
      const deepCount = get().blocks.filter(
        (b) =>
          b.dayKey >= weekStart &&
          b.dayKey <= addDaysKey(weekStart, 6) &&
          week.isDeep(b) &&
          b.status !== 'rolled' &&
          !b.optional
      ).length
      /* #90: the count names the class in the room offer's own words — the same
         turn's offer says "hour-plus work", so an inbox sweep isn't a "deep-work
         block" one message earlier */
      /* the week's count is said for a block inside this week (round of #287) */
      if (inWeek)
        observation = ` That's your ${ordinal(deepCount)} ${FOCUS_CLASS_LABEL.deep} block this week.`
      /* the meter speaking for this day makes the right-size aside a second
         voice in the same turn — the chips carry the offer, the count stands */
      if (agg.realisticBestH != null && !guarded.has(placedDeep.dayKey)) {
        const planned = week.plannedDeepMin(get().blocks, placedDeep.dayKey) / 60
        if (planned > agg.realisticBestH * 1.2) {
          observation = ` ${fmtDowLong(placedDeep.dayKey)} now holds ${Math.round(planned * 2) / 2}h of deep work — your best is ~${agg.realisticBestH}. I can right-size it if you want.`
        }
      }
    }
    const pacing = asideSentences(restNotes)
    /* #323: the meal guardrail's asides — a moved or kept meal named once, in
       the same positive voice as the pacing note above */
    const mealAside = asideSentences(mealNotes)
    const choiceAside = driftAsk ? ' The options for that overlap are on screen.' : ''
    const leftAside = left
      .map(
        (l) =>
          ` "${l.said}" ${l.again ? 'is one tap away on screen' : 'stays here as you said it'}.`
      )
      .join('')
    const seriesBack = standingMade ? ' "undo that" takes the series back.' : ''
    return `Done — ${joinHuman(lines)}.${observation}${pacing}${mealAside}${choiceAside}${leftAside}${seriesBack}`
  }

  /** Task 86 (e): a weekly series' days, as the owner says them */
  function weeklyDays(rule: { byday?: readonly string[] }, anchorKey: string): string {
    const days = rule.byday?.length
      ? rule.byday.map((d) => DAY_LONG[d] ?? d)
      : [fmtDowLong(anchorKey)]
    return days.length > 1 ? `${days.slice(0, -1).join(', ')} and ${days.at(-1)}` : days[0]
  }

  /** Task 86 (e): the line for a weekly time said as a standing fact when a
      series of that name already stands on those days at that time, or null */
  function standsAlready(blocks: readonly Block[], p: PlanArgs['places'][number]): string | null {
    const rule = p.rrule
    if (!rule || p.startMin == null) return null
    const name = p.title.trim().toLowerCase()
    const days = (r: { byday?: readonly string[] }) => [...(r.byday ?? [])].sort().join(',')
    const there = blocks.find(
      (b) =>
        b.recurringBlockId != null &&
        b.rrule != null &&
        b.title.trim().toLowerCase() === name &&
        b.startMin === p.startMin &&
        b.rrule.freq === rule.freq &&
        b.rrule.interval === rule.interval &&
        days(b.rrule) === days(rule)
    )
    return there
      ? `${p.title} already repeats each ${weeklyDays(rule, there.dayKey)} at ${fmtTime(p.startMin)}, so the week stays as it is.`
      : null
  }

  /** task 88, finding B: several done blocks answer a reopen; the chips name
      each one's day when they sit on more than one, the most recent first,
      and each chip's line pins its day and time */
  function askWhichReopen(query: string, cands: Block[], todayKey: string): string {
    const base = baseOf(query)
    set({ lastDoneIds: cands.map((b) => b.id), lastDoneSource: 'chooser' })
    const oneDay = cands.every((b) => b.dayKey === cands[0].dayKey)
    const shown = oneDay ? [...cands].sort((a, b) => a.startMin - b.startMin) : cands
    const dayOf = (b: Block) =>
      b.dayKey === todayKey
        ? 'today'
        : dayWord(b.dayKey, todayKey) === 'tomorrow'
          ? 'tomorrow'
          : fmtDowLong(b.dayKey)
    const name = (b: Block) => (oneDay ? fmtTime(b.startMin) : `${dayOf(b)} ${fmtTime(b.startMin)}`)
    const names = shown.map(name)
    const tail =
      names.length === 2
        ? `${names[0]} or ${names[1]}`
        : `${names.slice(0, -1).join(', ')}, or ${names[names.length - 1]}`
    const pin = (b: Block) => {
      const d = dayOf(b)
      return d === 'today' ? (oneDay ? '' : ' today') : d === 'tomorrow' ? ' tomorrow' : ` on ${d}`
    }
    return postChoices(
      `${spell(cands.length)} "${base}" blocks${oneDay ? '' : ' are done this week'} — ${tail}? Which one?`,
      shown.slice(0, 5).map((b) => ({
        label: oneDay
          ? `the ${fmtTime(b.startMin)}${b.dayKey === todayKey ? '' : ` (${fmtDowLong(b.dayKey)})`}`
          : name(b),
        reply: `reopen ${base}${pin(b)} at ${fmtTime(b.startMin)}`,
      }))
    )
  }

  /** Resolve a tool query that MAY be a referent sentinel (#320) to a concrete
      block. A plain title returns { passthrough } so each executor keeps its
      own findByQuery + miss copy, unchanged. A sentinel resolves against the
      live week + the session referent (week.resolveReferent — the SAME resolver
      a keyed turn would reach, so no path drifts): a hit returns the block;
      absent/ambiguous returns a kind, positive-voice clarifier the caller hands
      straight back — never a wrong-block mutation. op:'move' carries the
      external law: a vague referent landing on a calendar event refuses to move
      it (an explicitly named move still takes ownership — "it" must not). */
  function resolveTarget(
    query: string,
    op: 'move' | 'edit' | 'complete' | 'remove'
  ): { passthrough: true } | { block: Block } | { reply: string } {
    if (!query.startsWith('@')) return { passthrough: true }
    const s = get()
    const todayKey = dayKey(new Date(s.nowMs))
    const r = week.resolveReferent(
      s.blocks,
      query,
      s.lastReferent?.blockId ?? null,
      todayKey,
      minOfDay(new Date(s.nowMs))
    )
    if (r.status === 'ok') {
      if (op === 'move' && r.block.external)
        return {
          reply: `${r.block.title.split('—')[0].trim()} came in from a connected calendar — it lives in that calendar, so open it there, or name a block of your own to shift.`,
        }
      return { block: r.block }
    }
    if (r.status === 'ambiguous') {
      const when = (b: Block) =>
        `${b.title.split('—')[0].trim()}${b.dayKey === todayKey ? '' : ` ${fmtDowLong(b.dayKey)}`} at ${fmtTime(b.startMin)}`
      const list = r.candidates.map(when)
      const tail =
        list.length === 2
          ? `${list[0]} or ${list[1]}`
          : `${list.slice(0, -1).join(', ')}, or ${list[list.length - 1]}`
      return {
        reply: `A couple could be the one — ${tail}? Name which and I'll take it from there.`,
      }
    }
    return {
      reply:
        query === '@referent'
          ? `Which block do you mean? Tap it, or name it, and I'll take it from there.`
          : /* parse.ts's PLURAL_REFERENT ("reopen them", task 88) */
            query === '@them'
            ? `Which blocks do you mean? Tap one, or name it, and I'll take it from there.`
            : `Which block does that point to? Tap the one you mean, or name it.`,
    }
  }

  /** Resolve a plain-title target precisely (#334): the `at` clock string pins
      name AND time. `ok` → the block; `ambiguous` → post name+time chips (each a
      time-pinned re-issue of the SAME op) and return CHOICES_POSTED; `none` → a
      kind miss line the caller returns. Referent sentinels are handled upstream
      by resolveTarget; this owns the plain-title path the executors shared. */
  function resolvePrecise(
    query: string,
    op: 'complete' | 'move' | 'edit' | 'duplicate' | 'split',
    at: string | undefined,
    includeDone: boolean,
    reissue: (b: Block) => string,
    /* #73: a day the ask named pins the target to that day's blocks */
    onDay?: string,
    /* #160: the day to NAME in a miss. Deliberately separate from onDay, which
       some callers default (the rescue split passes today), so only a day the
       owner actually said reaches the sentence — otherwise a miss on an ask that
       named no day reads "I couldn't find X on today", which is both wrong and
       not English. */
    askedDay?: string
  ): { block: Block } | { reply: string } {
    const s = get()
    const todayKey = dayKey(new Date(s.nowMs))
    const atMin = at ? parseTimeValue(at) : null
    const pool = onDay ? s.blocks.filter((b) => b.dayKey === onDay) : s.blocks
    const r = week.findTarget(pool, query, todayKey, { at: atMin, includeDone })
    if (r.status === 'ok') return { block: r.block }
    if (r.status === 'ambiguous') {
      const base = baseOf(query)
      const times = r.candidates.map((b) => fmtTime(b.startMin))
      const tail =
        times.length === 2
          ? `${times[0]} or ${times[1]}`
          : `${times.slice(0, -1).join(', ')}, or ${times[times.length - 1]}`
      return {
        reply: postChoices(
          `${spell(r.candidates.length)} "${base}" blocks — ${tail}? Which one?`,
          r.candidates.slice(0, 5).map((b) => ({
            label: `the ${fmtTime(b.startMin)}${b.dayKey === todayKey ? '' : ` (${fmtDowLong(b.dayKey)})`}`,
            reply: reissue(b),
          }))
        ),
      }
    }
    const verb =
      op === 'complete'
        ? 'in the week'
        : op === 'move'
          ? 'to move'
          : op === 'duplicate'
            ? 'to duplicate'
            : op === 'split'
              ? 'to split'
              : 'to change'
    /* #160: a day the ask named belongs in the miss too. Without it, "move the
       gym on friday" with gyms on Wednesday and Thursday reads `I couldn't find
       "gym"` — wrong about the one thing the parser got right, and it tells an
       owner looking at two gyms that they have none. */
    const word = askedDay ? dayWord(askedDay, todayKey) : null
    const when = !askedDay
      ? ''
      : word === 'today' || word === 'tomorrow'
        ? ` ${word}`
        : ` on ${fmtDowLong(askedDay)}` // weekdays read capitalised, as everywhere else MEW names one
    return {
      reply: `I'm looking for "${query}"${at ? ` at ${at}` : ''}${when} ${verb} — say it the way it reads on the week?`,
    }
  }

  /** Propose deleting done block(s) an explicit ask named — a one-tap confirm,
      never a refusal (#334 refinement). One done block → remove-it / keep-it;
      several → a selectable list (each time, plus all / keep). The tap runs
      through nudgeAction → removeBlocksConfirmed (the block-card's path too), so
      the confirm is deterministic and shares one door. Returns CHOICES_POSTED:
      the ask is on screen, the model ends its turn, the keyless floor stays
      quiet — the tap does the rest. */
  function proposeDoneRemoval(base: string, dones: Block[], todayKey: string): string {
    const ids = dones.map((b) => b.id).join(',')
    const span = (b: Block) =>
      `${fmtTime(b.startMin)}–${fmtTime(b.endMin)}${b.dayKey === todayKey ? '' : ` ${fmtDowLong(b.dayKey)}`}`
    if (dones.length === 1) {
      const b = dones[0]
      post([
        {
          id: uid(),
          role: 'nudge',
          body: `that ${baseOf(b.title)} block (${span(b)}) is a mew — it's done. Remove it anyway? That deletes the block and its completion, and it's undoable.`,
          ts: nowFn(),
          nudgeType: 'remove-done',
          actions: [
            { id: `rm-done:${b.id}`, label: 'remove it', kind: 'primary' },
            { id: 'keep-done', label: 'keep it', kind: 'secondary' },
          ],
          payload: { doneIds: ids },
        },
      ])
    } else {
      const actions: NudgeAction[] = dones.slice(0, 4).map((b) => ({
        id: `rm-done:${b.id}`,
        label: `the ${fmtTime(b.startMin)}`,
        kind: 'secondary',
      }))
      actions.push({ id: 'rm-done:all', label: 'all of them', kind: 'primary' })
      actions.push({ id: 'keep-done', label: 'keep them', kind: 'secondary' })
      post([
        {
          id: uid(),
          role: 'nudge',
          body: `${spell(dones.length)} "${base}" blocks are done (mews) — which to remove? Removing one deletes the block and its completion (undoable).`,
          ts: nowFn(),
          nudgeType: 'remove-done',
          actions,
          payload: { doneIds: ids },
        },
      ])
    }
    return `${CHOICES_POSTED}: a done-block removal confirm is on screen. END your turn here; the tap does the rest.`
  }

  /* one named object (#165) — see CompleteArgs */
  function execComplete(args: CompleteArgs): string {
    const { query, at } = args
    const s = get()
    const todayKey = dayKey(new Date(s.nowMs))
    const res = resolveTarget(query, 'complete')
    if ('reply' in res) return res.reply
    let target: Block | undefined
    if ('block' in res) target = res.block
    else {
      const r = resolvePrecise(
        query,
        'complete',
        at,
        true,
        (b) => `done with ${baseOf(query)} at ${fmtTime(b.startMin)}`
      )
      if ('reply' in r) return r.reply
      target = r.block
    }
    if (!target) return `I'm looking for "${query}" in the week — say it the way it reads there?`
    noteReferentId(target.id) // the turn touched one block — "it" now points here
    const base = target.title.split('—')[0].trim()
    if (target.status === 'done') return `${base} was already done — it counted.`
    /* task 93: a bare "done" names the block the conversation is about, and
       Done is for a block that has started (task 88, ruling A) */
    const nowMin = minOfDay(new Date(s.nowMs))
    if (
      query === '@referent' &&
      (target.dayKey > todayKey || (target.dayKey === todayKey && target.startMin > nowMin))
    ) {
      const when =
        target.dayKey === todayKey
          ? `starts at ${fmtTime(target.startMin)}`
          : `is ${fmtDowLong(target.dayKey)} at ${fmtTime(target.startMin)}`
      return `${base} ${when} — its Done comes once it starts.`
    }
    ctx.chatCompletion = true
    try {
      get().toggleComplete(target.id)
    } finally {
      ctx.chatCompletion = false
    }
    const recent =
      get().lastDoneSource === 'completion'
        ? get().lastDoneIds.filter((id) => id !== target.id)
        : []
    set({ lastDoneIds: [target.id, ...recent], lastDoneSource: 'completion' })
    const after = get()
    const live = liveNow(after.blocks, todayKey, minOfDay(new Date(after.nowMs)))
    const tail =
      live.openToday === 0
        ? ' The day is clear — rest is earned.'
        : live.openToday === 1
          ? ' One to go.'
          : ''
    /* task 88: a line that counts today counts today's blocks only */
    if (target.dayKey !== todayKey)
      return `Marked ${base} done — that's a mew for ${fmtDowLong(target.dayKey)}.`
    return `Marked ${base} done — that's a mew, ${spell(live.mewsToday)} today.${tail}`
  }

  /* task 88, review r1 push 5: a description by its day and time ("reopen
     the one at 9", "the block on monday", parse.ts's DONE_PICK) picks among
     this week's done blocks, the most recent day first; two ask which, by
     name and day. An open block there says so, and otherwise MEW asks */
  function pickDoneByPin(
    args: UncompleteArgs,
    todayKey: string,
    alwaysAsk = false
  ): { block: Block } | { reply: string } {
    const s = get()
    const days = weekKeys(new Date(s.nowMs))
    const onDay = args.fromDayOffset != null ? addDaysKey(todayKey, args.fromDayOffset) : null
    const atMin = args.at ? parseTimeValue(args.at) : null
    const fits = (b: Block) =>
      days.includes(b.dayKey) &&
      (onDay == null || b.dayKey === onDay) &&
      (atMin == null || b.startMin === atMin)
    const done = s.blocks
      .filter((b) => b.status === 'done' && fits(b))
      .sort((a, b) => b.dayKey.localeCompare(a.dayKey) || a.startMin - b.startMin)
    if (done.length === 1 && !alwaysAsk) return { block: done[0] }
    if (done.length >= 2) set({ lastDoneIds: done.map((b) => b.id), lastDoneSource: 'chooser' })
    const dayName = (k: string) => (k === todayKey ? 'today' : fmtDowLong(k))
    const where =
      (onDay == null ? '' : onDay === todayKey ? ' today' : ` on ${fmtDowLong(onDay)}`) +
      (atMin == null ? '' : ` at ${fmtTime(atMin)}`) +
      (onDay == null ? ' this week' : '')
    if (done.length) {
      const name = (b: Block) =>
        [
          baseOf(b.title),
          ...(onDay == null ? [dayName(b.dayKey)] : []),
          ...(atMin == null ? [fmtTime(b.startMin)] : []),
        ].join(' ')
      const names = done.slice(0, 5).map(name)
      const tail =
        done.length > 5
          ? `${names.join(', ')}, and ${spell(done.length - 5)} more`
          : names.length === 1
            ? names[0]
            : names.length === 2
              ? `${names[0]} or ${names[1]}`
              : `${names.slice(0, -1).join(', ')}, or ${names[names.length - 1]}`
      const pin = (b: Block) => (b.dayKey === todayKey ? ' today' : ` on ${fmtDowLong(b.dayKey)}`)
      const question =
        done.length === 1 || !alwaysAsk
          ? 'Which one?'
          : 'Which ones? "reopen all of them" takes every one.'
      return {
        reply: postChoices(
          `${spell(done.length)} done ${done.length === 1 ? 'block' : 'blocks'}${where} — ${tail}? ${question}`,
          done.slice(0, 5).map((b) => ({
            label: name(b),
            reply: `reopen ${baseOf(b.title)}${pin(b)} at ${fmtTime(b.startMin)}`,
          }))
        ),
      }
    }
    const open = s.blocks.filter((b) => b.status === 'open' && fits(b))
    if (open.length === 1)
      return { reply: `${baseOf(open[0].title)} is open already, so everything stays as it is.` }
    return { reply: `I'm looking for a done block${where} — name it, and I'll open it again.` }
  }

  function namedDoneBatch(onDay: string | null): Block[] {
    const s = get()
    const days = weekKeys(new Date(s.nowMs))
    return s.lastDoneIds
      .map((id) => s.blocks.find((b) => b.id === id))
      .filter(
        (b): b is Block =>
          !!b &&
          b.status === 'done' &&
          days.includes(b.dayKey) &&
          (onDay == null || b.dayKey === onDay)
      )
  }

  /* task 88: "not done with the deck", "reopen the deck": the named done block
     opens again (the same args as complete) */
  function execUncomplete(args: UncompleteArgs): string {
    const { query, at } = args
    const s = get()
    const todayKey = dayKey(new Date(s.nowMs))
    if (query === '@done-all' || query === '@done-both') {
      const onDay = args.fromDayOffset != null ? addDaysKey(todayKey, args.fromDayOffset) : null
      const batch = namedDoneBatch(onDay)
      const exact = query === '@done-all' ? batch.length >= 2 : batch.length === 2
      if (exact) {
        for (const b of batch) {
          noteReferentId(b.id)
          reopenDone(b)
        }
        set({ lastDoneIds: [], lastDoneSource: null })
        const named = batch.map(
          (b) =>
            `${baseOf(b.title)} (${b.dayKey === todayKey ? 'today' : fmtDowLong(b.dayKey)} ${fmtTime(b.startMin)})`
        )
        return `${andList(named)} are open again; say "undo that" and they're done again.`
      }
      const days = weekKeys(new Date(s.nowMs))
      const done = s.blocks
        .filter((b) => b.status === 'done' && days.includes(b.dayKey))
        .sort((a, b) => b.dayKey.localeCompare(a.dayKey) || a.startMin - b.startMin)
      if (done.length) {
        const pick = pickDoneByPin(args, todayKey, true)
        if ('reply' in pick) return pick.reply
      }
      return "Which done blocks do you mean? Name them, and I'll open them again."
    }
    /* parse.ts's DONE_PICK: a description by day and time, read before the
       referent resolver, which only knows pointers */
    if (query === '@done') {
      const pick = pickDoneByPin(args, todayKey)
      if ('reply' in pick) return pick.reply
      noteReferentId(pick.block.id)
      reopenDone(pick.block)
      set({ lastDoneIds: [], lastDoneSource: null })
      return reopenedLine(pick.block)
    }
    const res = resolveTarget(query, 'complete')
    if ('reply' in res) return res.reply
    let target: Block | undefined
    if ('block' in res) target = res.block
    else {
      /* a done block by that name first: the one the owner means to reopen.
         Finding B, as ruled: this week's done blocks, past days included,
         the most recent first; two that match ask which */
      const days = weekKeys(new Date(s.nowMs))
      const onDay = args.fromDayOffset != null ? addDaysKey(todayKey, args.fromDayOffset) : null
      const atMin = at ? parseTimeValue(at) : null
      const wholeTitle = query.replace(/^"(.*)"$/, '$1')
      const courtesyTitle = wholeTitle.replace(/\s+(?:please|pls|thanks)$/i, '')
      const candidates = (q: string) =>
        week
          .titleMatches(s.blocks, q)
          .filter(
            (b) =>
              b.status === 'done' &&
              days.includes(b.dayKey) &&
              (onDay == null || b.dayKey === onDay)
          )
          .sort((a, b) => b.dayKey.localeCompare(a.dayKey) || a.startMin - b.startMin)
      let named = candidates(wholeTitle)
      let pinned = atMin == null ? named : named.filter((b) => b.startMin === atMin)
      if (!pinned.length && courtesyTitle !== wholeTitle) {
        named = candidates(courtesyTitle)
        pinned = atMin == null ? named : named.filter((b) => b.startMin === atMin)
      }
      if (pinned.length === 1) target = pinned[0]
      else if (pinned.length) return askWhichReopen(query, pinned, todayKey)
      else {
        /* no done block answers: an open one by that name says so */
        const r = resolvePrecise(
          courtesyTitle,
          'complete',
          at,
          true,
          (b) => `reopen ${baseOf(query)} at ${fmtTime(b.startMin)}`,
          onDay ?? undefined,
          onDay ?? undefined
        )
        if ('reply' in r) return r.reply
        target = r.block
      }
    }
    if (!target) return `I'm looking for "${query}" in the week — say it the way it reads there?`
    noteReferentId(target.id)
    if (target.status !== 'done')
      return `${baseOf(target.title)} is open already, so everything stays as it is.`
    reopenDone(target)
    set({ lastDoneIds: [], lastDoneSource: null })
    return reopenedLine(target)
  }

  function execMove(args: MoveArgs): string {
    const {
      query,
      toDayOffset,
      toStartMin,
      bareHour,
      morningStartMin,
      relStartMin,
      at,
      allowOverlap = false,
      fromDayOffset,
      orCapture,
      joined,
    } = args
    /* the undo step: the keyless floor's second title of one line ("move
       standup and lunch to tomorrow") rides the first one's (task 144) */
    if (!joined) snapshotForUndo()
    if (orCapture && captureInstead(args)) return execCapture(orCapture)
    const s = get()
    const now = new Date(s.nowMs)
    const todayKey = dayKey(now)
    const fromDay = fromDayOffset != null ? addDaysKey(todayKey, fromDayOffset) : undefined
    const res = resolveTarget(query, 'move')
    if ('reply' in res) return res.reply
    let target: Block | undefined
    if ('block' in res) target = res.block
    if (bareHour && toStartMin != null) {
      const hours = plannableOf(s.settings)
      if (toStartMin < hours.startMin || toStartMin >= hours.endMin) {
        const time = fmtTime(toStartMin)
        const hour = Math.floor(toStartMin / 60)
        const minute = toStartMin % 60
        const explicit = `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, '0')}` : ''}${hour >= 12 ? 'pm' : 'am'}`
        const day =
          toDayOffset == null
            ? ''
            : toDayOffset === 1
              ? ' tomorrow'
              : ` ${toDayOffset >= 7 ? 'next ' : ''}${fmtDowLong(addDaysKey(todayKey, toDayOffset))}`
        const name = target ? baseOf(target.title) : baseOf(query)
        const pin = target ? ` at ${fmtTime(target.startMin)}` : ''
        const reissue = (startMin: number) => `move ${name}${pin} to${day} ${fmtTime(startMin)}`
        const options = [{ label: time, reply: reissue(toStartMin) }]
        if (
          morningStartMin != null &&
          morningStartMin >= hours.startMin &&
          morningStartMin < hours.endMin
        )
          options.push({ label: fmtTime(morningStartMin), reply: reissue(morningStartMin) })
        return postChoices(
          `${name} at ${time} is outside your hours (${plannableLabel(hours)}). If you meant ${explicit}, tap ${time} to move it there.`,
          options
        )
      }
    }
    if (!target) {
      const dest =
        toStartMin != null
          ? `to ${fmtTime(toStartMin)}`
          : toDayOffset != null
            ? `to ${toDayOffset === 0 ? 'today' : toDayOffset === 1 ? 'tomorrow' : fmtDowLong(addDaysKey(todayKey, toDayOffset))}`
            : 'to the next free slot'
      const r = resolvePrecise(
        query,
        'move',
        at,
        false, // a done block isn't moved — it's in the past, completed
        (b) => `move ${baseOf(query)} at ${fmtTime(b.startMin)} ${dest}`,
        fromDay,
        fromDay // the move's day pin only exists when the ask named one
      )
      if ('reply' in r) return r.reply
      target = r.block
    }
    /* #160: a day the ask named appears in the miss as well, so the reply is not
       wrong about the one thing the parser got right */
    if (!target)
      return fromDay
        ? `I'm looking for "${query}" on ${dayWord(fromDay, todayKey) ?? fmtDowLong(fromDay)} to move — say it the way it reads on the week?`
        : `I'm looking for "${query}" to move — say it the way it reads on the week?`
    const toKey = toDayOffset != null ? addDaysKey(todayKey, toDayOffset) : target.dayKey
    /* task 161: a new time for a live series takes the scope its words gave;
       with none and no day named, it asks once (the chips name the scope) */
    /* a relative move ("30 min later") is the relative-move path: one block */
    const to = toStartMin
    const membership = week.seriesMembership(s.blocks, target)
    /* task 174: a new weekday for a live series, in the scope its words gave */
    if (
      toKey !== target.dayKey &&
      (args.scope === 'series' || args.scope === 'following') &&
      membership &&
      membership.count > 1 &&
      target.status === 'open' &&
      relStartMin == null
    ) {
      const out = seriesDay(target, toKey, to, args.scope, todayKey)
      if (out) return out
    }
    if (
      to != null &&
      toKey === target.dayKey &&
      membership &&
      membership.count > 1 &&
      target.status === 'open'
    ) {
      const { scope } = args
      if (scope === 'series' || scope === 'following') {
        const earlier = s.blocks.filter(
          (b) =>
            b.recurringBlockId === target.recurringBlockId &&
            b.dayKey < target.dayKey &&
            b.status === 'open'
        )
        return applyEditScope(
          target,
          { startMin: to },
          scope,
          (moved) =>
            dayPlanner?.scopeMoveLine(target, moved, to, scope, earlier, todayKey) ??
            `Moved — ${target.title.split('—')[0].trim()} to ${fmtTime(to)}: ${moved.length} block${moved.length === 1 ? '' : 's'}.`
        )
      }
      if (!scope && !fromDay) {
        const base = baseOf(query)
        return offerRecurringScope(
          base,
          (sc) => `move ${base} at ${fmtTime(target.startMin)} to ${fmtTime(to)} ${scopeWord(sc)}`
        )
      }
    }
    return moveResolved(target, toKey, toStartMin, relStartMin, allowOverlap)
  }

  /* ── granular calendar ops (#335) ────────────────────────────────────────
     resize / duplicate / relative-move — three cohesive single-target commands
     on the standing "more every RC" surface, each a first-class tool + keyless
     route flowing through the ONE mutation path (setBlocks). They REUSE the
     targeting shipped in #345 (resolveTarget/resolvePrecise), the recurring
     scope of #343/#350, and the move/edit tails above — no second door, no
     re-implemented targeting. External/fixed blocks are respected by all three:
     resize never touches a neighbor, the copy is a fresh owned block (the
     original stays), and the next free slot lands clear of them. */

  /** Resize a block's LENGTH keeping its start (#335). A duration-only edit is
      exactly what execEdit already does, so route through it — targeting,
      recurring scope, external ownership, and the clash note come for free, and
      the start never moves (applyEditPatch/execEdit keep it when only the
      duration changes). durationMin sets an absolute length; relDurationMin a
      signed delta ("30 min longer"). */
  /* one named object (#165) — see ResizeArgs */
  function execResize(args: ResizeArgs): string {
    const { query, resize, at, scope } = args
    return execEdit({
      query,
      patch: { durationMin: resize.durationMin, relDurationMin: resize.relDurationMin },
      at,
      scope,
    })
  }

  /** Copy a block to another day/time (#335) — the original is untouched and the
      copy is a NEW independent block (fresh id, same title/tag/length/attention/
      due). Placed with week.place + setBlocks (the one mutation path); NO execPlan
      de-dup (#89), because a duplicate is deliberately a twin, not a re-plan that
      would MOVE the original. Cross-day keeps the source's clock; same-day with no
      time lands in the next free slot (never on top of the original). An rrule
      makes the copy a repeating series, expanded and linked like a planned
      recurrence (#159). An external source copies into an owned block; the
      calendar original is never moved or detached. */
  /* one named object (#165) — see DuplicateArgs. The opts bag is flattened into
     it, so the body reads its three fields through the same `opts` name. */
  function execDuplicate(args: DuplicateArgs): string {
    const { query, at } = args
    const opts: {
      toDayOffset?: number
      toStartMin?: number
      rrule?: import('../domain/recurrence').Rrule
    } = args
    const s = get()
    const now = new Date(s.nowMs)
    const todayKey = dayKey(now)
    const destKey = opts.toDayOffset != null ? addDaysKey(todayKey, opts.toDayOffset) : null
    const destPhrase =
      opts.toStartMin != null
        ? ` to ${fmtTime(opts.toStartMin)}`
        : destKey
          ? ` to ${destKey === todayKey ? 'today' : fmtDowLong(destKey)}`
          : ''
    /* op 'edit' (not 'move'): a referent onto a calendar event resolves here —
       copying an external is allowed (only MOVING it is refused). */
    const res = resolveTarget(query, 'edit')
    if ('reply' in res) return res.reply
    let target: Block | undefined
    if ('block' in res) target = res.block
    else {
      const r = resolvePrecise(
        query,
        'duplicate',
        at,
        true, // a done block is copyable — the copy is a fresh open block
        (b) => `duplicate ${baseOf(query)} at ${fmtTime(b.startMin)}${destPhrase}`
      )
      if ('reply' in r) return r.reply
      target = r.block
    }
    if (!target)
      return `I'm looking for "${query}" to duplicate — say it the way it reads on the week?`

    const base = target.title.split('—')[0].trim()
    const dur = week.duration(target)
    const toKey = destKey ?? target.dayKey
    const prefs = activePrefsFrom(s.memory, brainOn() ? brainPrefs : null)
    const bufferMin = s.settings.meetingBufferMin ?? 0

    /* recurrence (#159): the copy seeds a NEW series — the same bounded DAILY/
       WEEKLY walk execPlan uses, linked under a fresh id. The original stays
       exactly as it is (its own one-off or series untouched). */
    if (opts.rrule) {
      const anchorStart = opts.toStartMin ?? target.startMin
      const windowEnd = addDaysKey(toKey, RRULE_DEFAULT_WEEKS * 7)
      const occs = expandRrule(opts.rrule, toKey, anchorStart, dur, toKey, windowEnd)
      if (!occs.length)
        return `that cadence lands beyond the coming year — pick one with dates in it?`
      const seriesId = uid()
      let blocks = s.blocks
      for (const occ of occs) {
        const made = week.place(blocks, {
          title: target.title,
          ...keptMarks(target),
          tag: target.tag,
          dayKey: occ.dayKey,
          startMin: occ.startMin,
          endMin: occ.endMin,
          protected: target.protected,
          attention: target.attention,
          due: target.due,
          recurringBlockId: seriesId,
          rrule: opts.rrule,
        })
        if (!made) continue // that day is full — skip the occurrence, keep the series
        blocks = [...blocks, made]
      }
      const placed = blocks.filter((b) => b.recurringBlockId === seriesId).length
      if (!placed) return `the copy waits: every day in that cadence is full — other days?`
      setBlocks(blocks)
      markSeriesFilled(seriesId, toKey, windowEnd)
      offerSeriesClash(seriesId, todayKey)
      const cadence = describeRrule(opts.rrule, toKey)
      const through = occs[occs.length - 1].dayKey
      return `Copied — ${base} now repeats ${cadence} ${fmtTime(anchorStart)}–${fmtTime(anchorStart + dur)}, ${placed} block${placed === 1 ? '' : 's'} through ${fmtShortDateFrom(through, todayKey)}.`
    }

    /* single copy: the source's clock on another day, or the next free slot when
       copying within the same day (a copy never lands on top of its original). */
    let startMin = opts.toStartMin
    let copyKey = toKey // where the copy lands: the asked day unless its hours are held
    let copyNotes: PlacementNote[] = []
    let copyAlt: Placement | null = null
    if (startMin == null) {
      if (toKey === target.dayKey) {
        const hours = plannableOf(s.settings) // #22
        /* the one reading the option preview draws too (domain/week.ts) */
        const slot = week.copySlot(s.blocks, toKey, dur, {
          todayKey,
          nowMin: minOfDay(now),
          hours,
          bufferMin,
        })
        if (slot) startMin = slot.startMin
        else {
          /* PLANNER slice 1: the copy still lands, at the best place the tiers
             find, with its cost named and the runner-up offered */
          const found = placementsFor(
            s.blocks,
            { title: target.title, tag: target.tag, durationMin: dur },
            /* today's floor is the clock's lead, so it rides on nowMin and stays
               with today; another day opens at the owner's start */
            { dayKey: toKey, keepIds: [target.id] }, // never on top of its original
            {
              todayKey,
              nowMin: minOfDay(now) + 15,
              hours,
              prefs: activePrefsFrom(s.memory, brainOn() ? brainPrefs : null),
              bufferMin,
            }
          )
          if (!found.best)
            return `${dayInWords(toKey, todayKey)} and the week after it are held — name a time and the copy lands there.`
          startMin = found.best.startMin
          copyKey = found.best.dayKey
          copyNotes = found.best.notes
          copyAlt = found.alternative
        }
      } else {
        startMin = target.startMin
      }
    }
    const made = week.place(s.blocks, {
      title: target.title,
      ...keptMarks(target),
      tag: target.tag,
      dayKey: copyKey,
      startMin,
      endMin: startMin + dur,
      protected: target.protected,
      attention: target.attention,
      due: target.due,
    })
    if (!made) return `${dayInWords(toKey, todayKey)} is full for the copy — want a different day?`
    let blocks = [...s.blocks, made]
    /* the copy is a placement, so it drifts own flexible work and words fixed/
       external clashes exactly like plan/move (#324) — never moving a neighbor. */
    let note: string
    let copyStuck: string[] = [] // #12
    let copyKept: string[] = [] // PLANNER 5: ranked above the copy
    const driftWas = new Map<string, Block>() // task 105: the way back
    if (made.tag === 'work' && !week.isBackground(made)) {
      const d = driftReply(
        blocks,
        made,
        todayKey,
        minOfDay(now),
        prefs,
        false,
        plannableOf(get().settings)
      )
      noteDrifted(driftWas, blocks, d.driftedIds)
      blocks = d.blocks
      note = d.note
      copyStuck = d.stuckIds
      copyKept = d.keptIds
    } else {
      const clash = week.isBackground(made)
        ? []
        : week.conflictsWith(blocks, copyKey, made.startMin, made.endMin, made.id, prefs)
      note = clashNote(clash, prefs)
    }
    setBlocks(blocks)
    noteReferentId(made.id) // the fresh copy is now "it"
    if (driftWas.size) offerDriftBack(driftWas, [made.id], todayKey)
    const copyAsk =
      copyStuck.length || copyKept.length
        ? offerDriftChoices(
            [{ placedId: made.id, stuckIds: copyStuck, keptIds: copyKept }],
            todayKey
          )
        : false
    const altOffered = copyAlt ? offerAlternative(made.id, copyAlt, todayKey, copyNotes) : false
    const when = dayInWords(copyKey, todayKey)
    return `Copied — ${base} now also lives ${when} at ${fmtTime(startMin)}–${fmtTime(startMin + dur)}${copyNotes.length ? ` — ${notesText(copyNotes)}` : ''}.${copyAlt ? ` The other option is ${altOffered ? 'one tap away on screen' : placementLabel(copyAlt, todayKey)}.` : ''}${note}${copyAsk ? ' The options for that overlap are on screen.' : ''}`
  }

  /** Merge (#74): join the matched same-tag blocks on one day into ONE block.
      The earliest keeps its id and grows to span the run; the others go. One
      mutation through setBlocks (the executor wrapper snapshots first, so a
      single "undo that" brings every part back). Open, one-off parts of one
      block and one tag merge; a done, repeating or other-tag part means nothing
      changes and the reply names it. PLANNER 1c ("land it, note it"): the
      merge lands over whatever sits between the parts, a calendar part joins
      as MEW's own copy, the reply names each, and "put it back" waits on
      screen with its preview. */
  /* one named object (#165) — see MergeArgs; destructured here so the body below
     is untouched */
  function execMerge(args: MergeArgs): string {
    const { query, dayOffset, at } = args
    const s = get()
    const todayKey = dayKey(new Date(s.nowMs))
    /* "today" / "tomorrow" / "on Thursday" — reads right mid-sentence */
    const dayWordOf = (k: string) =>
      k === todayKey ? 'today' : k === addDaysKey(todayKey, 1) ? 'tomorrow' : `on ${fmtDowLong(k)}`
    const named = (b: Block) => `${baseOf(b.title)} at ${fmtTime(b.startMin)}`
    const cands = week.mergeCandidates(s.blocks, query, todayKey, {
      dayKey: dayOffset != null ? addDaysKey(todayKey, dayOffset) : undefined,
      at: at ? parseTimeValue(at) : null,
    })
    if (cands.status === 'none')
      return `I'm looking for "${query}"${at ? ` at ${at}` : ''} to merge — say it the way it reads on the week?`
    if (cands.status === 'single')
      return `${named(cands.block)} ${dayWordOf(cands.block.dayKey)} is the only "${baseOf(query)}" there, so it stays as one block.`
    const run = week.mergeRun(
      s.blocks,
      cands.parts.map((b) => b.id)
    )
    const day = dayWordOf(cands.dayKey)
    if (!run.ok) {
      const list = (bs: Block[]) => joinHuman(bs.map(named))
      switch (run.reason) {
        case 'done':
          return `${list(run.parts)} is already done — a mew stays a mew, so everything stays as it is.`
        case 'series':
          return `${list(run.parts)} repeats — I keep a repeating block whole, so everything stays as it is.`
        case 'titles': {
          /* one name per block: a split's pieces are one block, named without
             their "(part N)" (#121 review) */
          const names = [
            ...new Map(
              run.parts.map((b) => [
                week.mergeName(b),
                baseOf(b.title).replace(/\s+\(part \d+\)$/i, ''),
              ])
            ).values(),
          ]
          return `${andList(names)} are different blocks — name the one whose parts you want joined, and I'll merge them. Everything stays as it is for now.`
        }
        case 'tags': {
          const tags = [...new Set(run.parts.map((b) => b.tag))].join(' and ')
          return `those "${baseOf(run.parts[0].title)}" blocks ${day} are tagged ${tags} — give them one tag and I'll merge them. Everything stays as it is for now.`
        }
        default:
          return `the blocks there stay as they are.`
      }
    }
    const keep = run.keep
    const removeIds = new Set(run.removeIds)
    const before = s.blocks
    /* a calendar part joins as MEW's own copy: its event is tombstoned so a
       re-sync leaves the merge alone (the calendar itself stays as it was) */
    const owned = cands.parts.filter((b) => b.external)
    if (owned.length) dismissExternal(owned)
    const next = s.blocks
      .filter((b) => !removeIds.has(b.id))
      .map((b) => (b.id === keep.id ? run.merged : b))
    setBlocks(next)
    noteReferentId(keep.id) // the merged block is now "it"
    const n = run.removeIds.length + 1
    const base = baseOf(keep.title)
    const span = `${fmtTime(run.startMin)}–${fmtTime(run.endMin)}`
    const prefs = activePrefsFrom(get().memory, brainOn() ? brainPrefs : null)
    const notes = noteOverlaps(run.over, run.startMin, run.endMin, prefs)
    const ownWords = owned.length
      ? ' It is your own copy now; your calendar keeps the original.'
      : ''
    const back =
      notes.length || owned.length
        ? offerRestore(
            `${base} runs ${day} ${span} as one block, as you asked${notes.length ? `: it ${notesText(notes)}` : ''}.${ownWords} The parts stood ${andList(
              cands.parts.map((b) => `${fmtTime(b.startMin)}–${fmtTime(b.endMin)}`)
            )} before.`,
            before,
            todayKey,
            notes
          )
        : false
    return `Merged — ${base} now runs ${day} ${span} as one block (${n} joined)${notes.length ? ` — it ${notesText(notes)}` : ''}.${ownWords}${back ? ' Putting it back is one tap away on screen.' : ''}`
  }

  /** Batch (#75): ONE op over the blocks a selector picks on one day. The plan is
      pure (domain/batch.ts): what moves where, what stays put and why. A narrow
      batch (1–2 blocks, same day) acts directly like today's single ops; a wide
      one (3+ blocks, or any move to another day) is OFFERED first as a confirm
      naming every move, every block that stays put and every block a move would
      share time with, and nothing changes until the owner says yes. The yes
      re-asks in the keyless batch grammar with the count and the list token it
      named: if the plan no longer moves exactly that list, MEW offers again.
      One setBlocks under the wrapper's snapshot, so one undo reverses the lot;
      a collision the batch leaves speaks in the existing clash wording. */
  /* one named object (#165) — see BatchArgs. Destructured here so the body
     below is untouched: selIn and opIn keep their names, and scope still means
     "absent asks with chips before touching a series" (#75 slice 3). */
  function execBatch(args: BatchArgs): string {
    const { selector: selIn, op: opIn, confirmCount, confirmToken } = args
    const scope = args.scope as BatchScope | undefined
    const s = get()
    const todayKey = dayKey(new Date(s.nowMs))
    const sel: BatchSelector = {
      dayKey: addDaysKey(todayKey, selIn.dayOffset ?? 0),
      /* an edge at the day's own ends picks every block anyway */
      afterMin: selIn.afterMin != null && selIn.afterMin > 0 ? selIn.afterMin : undefined,
      beforeMin: selIn.beforeMin != null && selIn.beforeMin < 24 * 60 ? selIn.beforeMin : undefined,
      tag: selIn.tag,
      titleQuery: selIn.titleQuery?.trim() || undefined,
    }
    const op: BatchOp =
      opIn.kind === 'shift'
        ? { kind: 'shift', deltaMin: opIn.deltaMin }
        : opIn.kind === 'setTag'
          ? { kind: 'setTag', tag: opIn.tag } // #75 slice 2: a retag, in place
          : { kind: 'moveToDay', toDayKey: addDaysKey(todayKey, opIn.toDayOffset) }
    const retag = op.kind === 'setTag'
    /* a day as MEW says it: "today", "tomorrow", "Thursday", and past this week
       the date too ("Wednesday, Jun 17"), since a weekday alone says this week's */
    const dayName = (k: string) => {
      const w = dayWord(k, todayKey)
      return w === 'today' || w === 'tomorrow'
        ? w
        : w
          ? fmtDowLong(k)
          : `${fmtDowLong(k)}, ${fmtShortDate(k)}`
    }
    const onDay = (k: string) => {
      const d = dayName(k)
      return d === 'today' || d === 'tomorrow' ? d : `on ${d}`
    }
    if (op.kind === 'shift' && !op.deltaMin)
      return `how far should they shift? Say it (30 min, an hour).`
    if (op.kind === 'moveToDay' && op.toDayKey === sel.dayKey)
      return `those already live ${onDay(sel.dayKey)}, so everything stays as it is.`

    const prefs = activePrefsFrom(s.memory, brainOn() ? brainPrefs : null)
    const plan = planBatch(s.blocks, sel, op, prefs, scope)
    /* #75 slice 3 review: an answered series is the first plan whose list can
       cross days, and a sweep's offer is the sentence the owner says yes to — so
       when it does, every row names its own day and the change drops the day
       claim it can no longer make. A move onto one day is not this case: its own
       wording already names both days, and every row lands on the target. A
       single-day sweep reads exactly as it did before. */
    const spansDays =
      op.kind !== 'moveToDay' &&
      new Set([...plan.moves.map((m) => m.dayKey), ...plan.skipped.map((sk) => sk.block.dayKey)])
        .size > 1
    const what = [
      sel.titleQuery ? `"${sel.titleQuery}"` : sel.tag ? `your ${sel.tag} blocks` : 'everything',
      /* both edges read as one window (#75 slice 2) */
      sel.afterMin != null && sel.beforeMin != null
        ? `starting between ${fmtTime(sel.afterMin)} and ${fmtTime(sel.beforeMin)}`
        : sel.afterMin != null
          ? `starting after ${fmtTime(sel.afterMin)}`
          : sel.beforeMin != null
            ? `starting before ${fmtTime(sel.beforeMin)}`
            : '',
      onDay(sel.dayKey),
    ]
      .filter(Boolean)
      .join(' ')
    /* every offer and receipt names its day, so the day a yes acts on is on
       screen before the yes */
    const onDayOf = (k: string) => (spansDays ? '' : ` ${onDay(k)}`)
    const change =
      op.kind === 'shift'
        ? `${Math.abs(op.deltaMin)} min ${op.deltaMin > 0 ? 'later' : 'earlier'}${onDayOf(sel.dayKey)}`
        : op.kind === 'setTag'
          ? `as ${op.tag}${onDayOf(sel.dayKey)}`
          : `from ${dayName(sel.dayKey)} to ${dayName(op.toDayKey)}`
    const why = (sk: BatchSkip): string =>
      sk.reason === 'calendar'
        ? 'from your calendar'
        : sk.reason === 'done'
          ? 'done'
          : sk.reason === 'repeating'
            ? /* a move onto one day asks nothing, so the reason says what does
                 work: this occurrence can go, the run keeps its own days */
              op.kind === 'moveToDay'
              ? 'repeats — "just this one" moves this one'
              : 'repeats'
            : sk.reason === 'series-day'
              ? 'repeats, and a series keeps its own days'
              : sk.reason === 'off-day'
                ? 'would leave the day'
                : `already ${op.kind === 'setTag' ? op.tag : ''}`
    /* a row's own day, once the list crosses days: "Gym Wednesday 18:00→18:30"
       reads as one thing the owner can check against the week afterwards */
    const rowDay = (k: string) => (spansDays ? ` ${dayName(k)}` : '')
    const stays = plan.skipped.map(
      (sk) =>
        `${baseOf(sk.block.title)}${rowDay(sk.block.dayKey)} ${fmtTime(sk.block.startMin)} (${why(sk)})`
    )
    const staysLine = !stays.length
      ? ''
      : retag
        ? ` ${andList(stays)} ${stays.length === 1 ? 'keeps its tag' : 'keep their tags'}.`
        : ` ${andList(stays)} ${stays.length === 1 ? 'stays' : 'stay'} where ${stays.length === 1 ? 'it is' : 'they are'}.`
    /* the words a chip re-asks in: always the keyless batch grammar, for every
       selector a batch holds, so a pick means the same list on either floor. The
       day is named (never 'today' by position), so a chip clicked after midnight
       still asks for the day it was offered for (#96). `tail` is what the pick
       adds: a yes with its count and token, or a scope word (#75 slice 3). */
    const batchAsk = (tail: string): string => {
      const dayRef = (k: string) => dayWord(k, todayKey) ?? k
      const edges = [
        sel.afterMin != null ? `after ${fmtTime(sel.afterMin)}` : '',
        sel.beforeMin != null ? `before ${fmtTime(sel.beforeMin)}` : '',
      ]
        .filter(Boolean)
        .join(' and ')
      const words = sel.titleQuery ? `"${sel.titleQuery.replace(/["“”]/g, '')}"` : ''
      if (op.kind === 'shift') {
        const who =
          sel.tag || words ? ['all', sel.tag, words].filter(Boolean).join(' ') : 'everything'
        const d = dayRef(sel.dayKey)
        const dayPart = d === 'today' || d === 'tomorrow' ? d : `on ${d}`
        const by = `${op.deltaMin > 0 ? 'later' : 'earlier'} by ${Math.abs(op.deltaMin)} min`
        return [`push ${who}`, edges, dayPart, by].filter(Boolean).join(' ') + tail
      }
      const who = [sel.tag, words].filter(Boolean).join(' ') || 'blocks'
      return op.kind === 'setTag'
        ? [`tag all ${dayRef(sel.dayKey)}'s ${who}`, edges, `as ${op.tag}`]
            .filter(Boolean)
            .join(' ') + tail
        : [`move all ${dayRef(sel.dayKey)}'s ${who}`, edges, `to ${dayRef(op.toDayKey)}`]
            .filter(Boolean)
            .join(' ') + tail
    }

    /* #75 slice 3: a repeating block in the sweep, with no answer yet — one calm
       question, and NOTHING moves until it is answered. Asking first (rather
       than moving the one-offs now and asking after) is what keeps a pick exact:
       each chip re-issues this same ask with its scope word, so a sweep that had
       already shifted its one-off blocks would shift them a second time. Only a
       series that still holds more than one open occurrence raises it — with a
       single occurrence the three answers collapse into one. A move onto ONE day
       never asks: two of the three answers cannot act on it (a series keeps its
       own days), so the reply names the occurrence and says what does work.
       The `scope` guard below is belt-and-braces: a plan given an answer reports
       no 'repeating' skip at all (pinned as an invariant in batch-slice3), so
       this can't loop even if that ever changed. */
    const askable =
      scope || op.kind === 'moveToDay'
        ? []
        : plan.skipped.filter(
            (sk) =>
              sk.reason === 'repeating' &&
              (week.seriesMembership(s.blocks, sk.block)?.count ?? 0) > 1
          )
    if (askable.length) {
      const names = andList([...new Set(askable.map((sk) => baseOf(sk.block.title)))])
      return postChoices(`${names} repeat${askable.length === 1 ? 's' : ''} — which do you mean?`, [
        { label: 'just this one', reply: batchAsk(' just this one') },
        { label: 'this & the ones after', reply: batchAsk(' this and following') },
        { label: 'the whole series', reply: batchAsk(' across the whole series') },
      ])
    }

    if (!plan.selected.length)
      return `The search for ${what} comes up empty, so everything stays as it is.`
    /* task 103 R2: a retag is the owner's act on every block it names, also
       those already that tag, so a rule or a root word taught later leaves
       them as the owner said */
    const owner = new Set(
      retag
        ? plan.skipped
            .filter((sk) => sk.reason === 'already' && sk.block.tagBy !== 'owner')
            .map((sk) => sk.block.id)
        : []
    )
    const ownerMarked = (b: Block): Block =>
      owner.has(b.id) ? { ...b, tagBy: 'owner' as const } : b
    if (!plan.moves.length) {
      if (owner.size) setBlocks(s.blocks.map(ownerMarked))
      return `${retag ? `Tagging ${change} leaves each block there with the tag it has` : `Moving ${change} leaves each block there where it is`}:${staysLine} Everything stays as it is.`
    }

    const n = plan.moves.length
    /* PLANNER 1c: a calendar event the batch moves becomes MEW's own copy */
    const owned = plan.moves.filter((m) => m.block.external && !m.tag).map((m) => m.block)
    const ownedNames = andList(owned.map((b) => baseOf(b.title)))
    const line = (m: (typeof plan.moves)[number]) =>
      op.kind === 'shift'
        ? `${baseOf(m.block.title)}${rowDay(m.dayKey)} ${fmtTime(m.block.startMin)}→${fmtTime(m.startMin)}`
        : `${baseOf(m.block.title)}${rowDay(m.dayKey)} ${fmtTime(m.startMin)}`
    const byId = new Map(plan.moves.map((m) => [m.block.id, m]))
    const next = s.blocks.map((b) => {
      const m = byId.get(b.id)
      if (!m) return ownerMarked(b)
      return m.tag
        ? { ...b, tag: m.tag, tagBy: 'owner' as const }
        : ownCopy({
            ...week.onDay(b, m.dayKey), // task 245: a shape's mark stays on its day
            dayKey: m.dayKey,
            startMin: m.startMin,
            endMin: m.endMin,
          })
    })
    /* the blocks that stay put which each move would share time with (a retag
       moves nothing, so it shares nothing new) */
    const sharing = plan.moves.map((m) => ({
      m,
      with: retag
        ? []
        : week
            .conflictsWith(next, m.dayKey, m.startMin, m.endMin, m.block.id, prefs)
            .filter((c) => !byId.has(c.id)),
    }))
    /* wide by what the ask SELECTED, not by what can move: "push everything after
       7pm" over four blocks, two of which stay put, is shown first, list and all.
       A yes names a list: it acts only while the plan still moves exactly that
       list (its count and its token), else MEW offers again, even when the plan
       left would be narrow enough to act directly (domain/batch.ts, the rule the
       option preview reads too) */
    const token = batchToken(plan)
    if (!batchActsNow(plan, op, { count: confirmCount, token: confirmToken })) {
      /* the yes carries the answer the sweep is already acting on (#75 slice 3),
         so confirming does not raise the series question a second time — the
         scope phrase is lifted off the ask before the grammar reads it, and the
         yes tail is read off the end, so the two never collide */
      const yes = `${scope ? ` ${scopeWord(scope)}` : ''} — yes, all ${n} · ${token}`
      const reply = batchAsk(yes)
      const shares = sharing
        .filter((x) => x.with.length)
        .map(
          (x) =>
            `${baseOf(x.m.block.title)}${rowDay(x.m.dayKey)} ${fmtTime(x.m.startMin)} would share time with ${andList(x.with.map((c) => `${baseOf(c.title)} ${fmtTime(c.startMin)}–${fmtTime(c.endMin)}`))}`
        )
      const sharesLine = shares.length ? ` ${shares.join(' · ')}.` : ''
      const ownsLine = owned.length
        ? ` ${ownedNames} ${owned.length === 1 ? 'becomes your own copy; your calendar keeps the original' : 'become your own copies; your calendar keeps the originals'}.`
        : ''
      const changed = confirmCount != null ? 'the week changed since then — ' : ''
      return postChoices(
        `${changed}${retag ? 'tag' : 'move'} ${n} block${n === 1 ? '' : 's'} ${change}? ${plan.moves.map(line).join(' · ')}.${staysLine}${sharesLine}${ownsLine}`,
        [
          { label: 'do it', reply },
          { label: 'keep them as they are', reply: 'ok, keep them as they are', family: 'ack' },
        ]
      )
    }

    const before = s.blocks
    if (owned.length) dismissExternal(owned)
    setBlocks(next)
    /* PLANNER 1c: a move that landed on a fixed or calendar block staying
       where it is names it, block by block; any other block a move shares
       time with speaks in the existing clash wording (#324), never a second
       vocabulary */
    const overNotes = plan.moves
      .filter((m) => m.over?.length)
      .map((m) => ({ m, notes: noteOverlaps(m.over!, m.startMin, m.endMin, prefs) }))
    const named = new Set(overNotes.flatMap((x) => x.m.over!.map((b) => b.id)))
    const clash = [
      ...new Map(
        sharing
          .flatMap((x) => x.with)
          .filter((c) => !named.has(c.id))
          .map((c) => [c.id, c])
      ).values(),
    ]
    const overLine = overNotes.length
      ? ` ${overNotes.map((x) => `${baseOf(x.m.block.title)}${rowDay(x.m.dayKey)} ${notesText(x.notes)}`).join(' · ')}.`
      : ''
    const ownWords = owned.length
      ? ` ${ownedNames} ${owned.length === 1 ? 'is your own copy now; your calendar keeps the original' : 'are your own copies now; your calendar keeps the originals'}.`
      : ''
    const back =
      overNotes.length || owned.length
        ? offerRestore(
            `${n === 1 ? 'It' : `All ${n}`} moved ${change}, as you asked.${overLine}${ownWords} ${andList(
              plan.moves.map(
                (m) =>
                  `${baseOf(m.block.title)}${rowDay(m.block.dayKey)} stood at ${fmtTime(m.block.startMin)}`
              )
            )} before.`,
            before,
            todayKey,
            overNotes.flatMap((x) => x.notes)
          )
        : false
    const clashPart = clashNote(clash, prefs)
    return `${retag ? 'Tagged' : 'Moved'} ${n} block${n === 1 ? '' : 's'} ${change} — ${plan.moves.map(line).join(' · ')}.${staysLine}${overLine}${ownWords}${clashPart}${back ? `${clashPart ? '.' : ''} Putting ${n === 1 ? 'it' : 'them'} back is one tap away on screen.` : ''}`
  }

  /** Move a block relative to where it is now, with no absolute time (#335).
      earlier/later delegate straight to moveResolved's relative shift; next_day
      keeps the clock one day on; next_free relocates to the soonest genuinely
      clear slot from now (week.nextFreeSlot, which lands clear of fixed/external
      by construction). One resolution (reusing #345 targeting), then the shared
      move tail — drift, clash, and ownership are never re-implemented. */
  /* one named object (#165) — see RelativeMoveArgs */
  function execRelativeMove(args: RelativeMoveArgs): string {
    const { query, direction, amountMin, at } = args
    const s = get()
    const now = new Date(s.nowMs)
    const todayKey = dayKey(now)
    const res = resolveTarget(query, 'move')
    if ('reply' in res) return res.reply
    let target: Block | undefined
    if ('block' in res) target = res.block
    else {
      const destPhrase =
        direction === 'earlier'
          ? 'earlier'
          : direction === 'later'
            ? 'later'
            : direction === 'next_day'
              ? 'to the next day'
              : 'to the next free slot'
      const r = resolvePrecise(
        query,
        'move',
        at,
        false, // a done block isn't nudged — it's in the past
        (b) => `move ${baseOf(query)} at ${fmtTime(b.startMin)} ${destPhrase}`
      )
      if ('reply' in r) return r.reply
      target = r.block
    }
    if (!target) return `I'm looking for "${query}" to move — say it the way it reads on the week?`
    if (direction === 'earlier' || direction === 'later') {
      const amt = amountMin ?? 30
      return moveResolved(target, target.dayKey, undefined, direction === 'earlier' ? -amt : amt)
    }
    if (direction === 'next_day') {
      return moveResolved(target, addDaysKey(target.dayKey, 1), target.startMin)
    }
    /* next_free: the earliest clear slot from now across the horizon, target's
       own slot excluded so its current position reads as free. */
    const bufferMin = s.settings.meetingBufferMin ?? 0
    const fromMin = week.nextFreeStartMin(minOfDay(now))
    const durMin = week.duration(target)
    const slot = week.nextFreeSlot(
      s.blocks.filter((b) => b.id !== target!.id),
      todayKey,
      fromMin,
      durMin,
      13,
      bufferMin,
      plannableOf(s.settings) // #22
    )
    if (!slot) {
      /* PLANNER slice 1: two weeks of held hours still leave a place — past the
         usual end today, or sharing time with own flexible work */
      const found = placementsFor(
        s.blocks.filter((b) => b.id !== target!.id),
        { title: target.title, tag: target.tag, durationMin: durMin },
        { dayKey: todayKey }, // the clock's lead rides on nowMin, so it stays with today
        {
          todayKey,
          nowMin: fromMin,
          hours: plannableOf(s.settings),
          prefs: activePrefsFrom(s.memory, brainOn() ? brainPrefs : null),
          bufferMin,
        }
      )
      if (!found.best)
        return `The next two weeks are held hour by hour, tonight past your usual hours too, so ${target.title.split('—')[0].trim()} stays at ${fmtTime(target.startMin)} — name a time and it moves there.`
      /* the landing names what it costs, and the runner-up is one tap away;
         this is MEW's own pick, so the alternative is the way back */
      return moveResolved(
        target,
        found.best.dayKey,
        found.best.startMin,
        undefined,
        false,
        'none',
        {
          notes: found.best.notes,
          alternative: found.alternative,
        }
      )
    }
    if (slot.dayKey === target.dayKey && slot.startMin === target.startMin)
      return `${target.title.split('—')[0].trim()} already sits in the earliest open slot, so it stays.`
    return moveResolved(target, slot.dayKey, slot.startMin)
  }

  /** Split one block around a gap or into contiguous halves. One executor for
      every door: the typed ask, the keyed split_block tool, the rescue chip,
      the Week dock, and the keyless "split it in two". The geometry is
      domain/split.ts; this owns the laws and the ONE mutation:
      — a [calendar] block splits as MEW's own copy (PLANNER 1c); the block
        split AROUND may be one, and that is the common case;
      — a series occurrence asks this / following / series first;
      — a gap outside the block, or a piece under 15 min, asks instead of guessing;
      — part 2 lands where the split puts it (PLANNER 1c): a fixed, calendar
        or protected block there stays, the reply names it, and "put it back"
        waits on screen.
      The first piece is the original block, shortened in place (same id and
      history); part 2 is a new block with the same tag, attention and
      protection. One setBlocks under the wrapper's single snapshot, so one undo
      takes the whole split back, and a work split paces rest like a placement. */
  /* one named object (#165) — see SplitArgs. `opts` used to arrive as a third
     positional bag; its fields are now siblings of query and around, and the
     body reads them through the same `opts` name so nothing below moved. */
  function execSplit(args: SplitArgs): string {
    if (args.orCapture && captureInstead(args)) return execCapture(args.orCapture)
    const { query, around, into, restApproved } = args
    const opts: { at?: string; tailMin?: number; dayOffset?: number; scope?: RecurScope } = args
    const s = get()
    const now = new Date(s.nowMs)
    const todayKey = dayKey(now)
    const q = baseOf(query)
    /* every chip this op posts re-asks in the typed grammar, with its day spoken
       (so a pick after midnight re-checks it, #94) and any rescue tail length */
    const dayPhrase = (key: string): string => {
      const w = dayWord(key, todayKey)
      return w == null ? '' : w === 'today' || w === 'tomorrow' ? ` ${w}` : ` on ${w}`
    }
    const keep = opts.tailMin != null ? `, keep ${opts.tailMin}m after` : ''
    const scoped = (sc?: RecurScope) => (sc ? ` ${scopeWord(sc)}` : '')
    const clock = (g: { startMin: number; endMin: number }) =>
      `${fmtTime(g.startMin)}-${fmtTime(g.endMin)}`
    const aroundAsTyped = around
      ? 'startMin' in around
        ? clock(around)
        : `the ${around.at ? `${around.at} ` : ''}${around.query}`
      : ''
    const intoAsTyped =
      into === 'halves' ? 'in two' : into ? `into two ${into.headMin} min blocks` : ''
    const again = (b: Block, scope?: RecurScope) =>
      `split ${q} at ${fmtTime(b.startMin)} ${into ? intoAsTyped : `around ${aroundAsTyped}`}${keep}${dayPhrase(b.dayKey)}${scoped(scope ?? opts.scope)}${restApproved ? ', then the rest' : ''}`

    if (!into && !around) return `To split ${query}, name a gap, or ask for it in two.`
    const onDay = opts.dayOffset != null ? addDaysKey(todayKey, opts.dayOffset) : undefined
    const byId = args.id ? s.blocks.find((b) => b.id === args.id) : undefined
    if (args.id && !byId) return `That block is gone, so nothing splits.`
    const res = byId ? { block: byId } : resolveTarget(query, 'edit')
    if ('reply' in res) return res.reply
    let target: Block | undefined
    if ('block' in res) target = res.block
    else {
      const r = resolvePrecise(query, 'split', opts.at, false, (b) => again(b), onDay)
      if ('reply' in r) return r.reply
      target = r.block
    }
    if (!target) return `I'm looking for "${query}" to split — say it the way it reads on the week?`
    const t = target
    const base = t.title.split('—')[0].trim()
    const when = t.dayKey === todayKey ? 'today' : fmtDowLong(t.dayKey)
    if (t.status !== 'open') return `${base} is already done, so it stays whole.`
    if (into && into !== 'halves' && !restApproved && week.duration(t) !== into.headMin * 2) {
      const geo = halvesGeometry(t, into)
      if (!geo.ok) {
        if (into.headMin >= week.duration(t))
          return `${base} runs ${lengthText(week.duration(t))}, too short for a ${into.headMin} min first piece and a second, so it stays whole.`
        return `${base} runs ${fmtTime(t.startMin)}–${fmtTime(t.endMin)}; a split in two needs at least ${SPLIT_MIN_PIECE} min on each side, so it stays whole.`
      }
      const rest = week.duration(t) - into.headMin
      return postChoices(
        `${base} runs ${lengthText(week.duration(t))}, not two ${into.headMin} min blocks. Split it ${into.headMin} min, then the rest (${lengthText(rest)})?`,
        [
          {
            label: `split ${into.headMin} min, then the rest`,
            reply: `${again(t, opts.scope)}, then the rest`,
          },
          { label: 'leave it whole', reply: 'ok, keep it as it is' },
        ]
      )
    }
    noteReferentId(t.id) // the turn touched one block — "it" now points here

    /* the gap: a clock range as given, or the span of the block to split around
       on the same day (it may be a calendar event — that's the common case) */
    let gap: { startMin: number; endMin: number } | null = null
    let aroundName: string | null = null
    if (!into && around) {
      if ('startMin' in around) {
        gap = { startMin: around.startMin, endMin: around.endMin }
      } else {
        const pool = s.blocks.filter((b) => b.dayKey === t.dayKey && b.id !== t.id)
        const atMin = around.at ? parseTimeValue(around.at) : null
        const r = week.findTarget(pool, around.query, todayKey, { at: atMin, includeDone: true })
        if (r.status === 'ambiguous') {
          return postChoices(
            `which "${baseOf(around.query)}" should ${base} split around?`,
            r.candidates.slice(0, 5).map((c) => ({
              label: `around the ${fmtTime(c.startMin)}`,
              reply: `split ${q} at ${fmtTime(t.startMin)} around ${clock(c)}${keep}${dayPhrase(t.dayKey)}${scoped(opts.scope)}`,
            }))
          )
        }
        if (r.status !== 'ok') {
          return `I'm looking for "${around.query}"${around.at ? ` at ${around.at}` : ''} ${when === 'today' ? 'today' : `on ${when}`} to split ${base} around — what time is it?`
        }
        gap = { startMin: r.block.startMin, endMin: r.block.endMin }
        aroundName = `${r.block.title.split('—')[0].trim()} ${fmtTime(gap.startMin)}–${fmtTime(gap.endMin)}`
      }
    }
    const gapName = aroundName ?? (gap ? `${fmtTime(gap.startMin)}–${fmtTime(gap.endMin)}` : '')

    /* #343: a live series asks how far the split reaches, re-asked with the
       resolved clock gap so this & following / the whole series can apply it */
    const membership = week.seriesMembership(s.blocks, t)
    if (membership && membership.count > 1 && opts.scope !== 'this') {
      if (!opts.scope)
        return offerRecurringScope(base, (sc) =>
          into
            ? again(t, sc)
            : `split ${q} at ${fmtTime(t.startMin)} around ${clock(gap!)}${keep}${dayPhrase(t.dayKey)} ${scopeWord(sc)}`
        )
      return splitSeries(t, gap, opts.tailMin, opts.scope, todayKey, into)
    }

    const geo = into
      ? halvesGeometry(t, into)
      : splitGeometry(t, gap!.startMin, gap!.endMin, opts.tailMin)
    if (!geo.ok) {
      if (into)
        return `${base} runs ${fmtTime(t.startMin)}–${fmtTime(t.endMin)}; a split in two needs at least ${SPLIT_MIN_PIECE} min on each side, so it stays whole.`
      return splitRefusal(geo.reason, base, t, gap!, gapName, opts.tailMin)
    }
    const prefs = activePrefsFrom(s.memory, brainOn() ? brainPrefs : null)
    const before = s.blocks
    /* PLANNER 1c: a calendar event splits as MEW's own copy; its event is
       tombstoned so a re-sync leaves the pieces alone, and the calendar keeps
       the original */
    const owned = !!t.external
    let blocks = s.blocks.map((b) =>
      b.id === t.id ? { ...ownCopy(t), endMin: geo.head.endMin } : b
    )
    /* part 2 lands where the owner's split puts it (PLANNER 1c). A fixed,
       calendar or protected block there stays where it is, and the reply names
       it, with the way back on screen. An unprotected own-flexible neighbour (a
       paced breather, a meal) yields through #324 drift when part 2 is focus
       work, exactly as a placed block would; any other part 2 names every
       block it shares time with. */
    const focusWork = t.tag === 'work' && !week.isBackground(t)
    const over = week.isBackground(t)
      ? []
      : focusWork
        ? moveBlockedBy(blocks, t.dayKey, geo.tail.startMin, geo.tail.endMin, t.id, prefs)
        : week.conflictsWith(blocks, t.dayKey, geo.tail.startMin, geo.tail.endMin, t.id, prefs)
    const tail = week.place(blocks, {
      title: nextPartTitle(base),
      tag: t.tag,
      dayKey: t.dayKey,
      startMin: geo.tail.startMin,
      endMin: geo.tail.endMin,
      protected: t.protected,
      attention: t.attention,
      ...keptMarks(t),
    })!
    blocks = [...blocks, tail]
    let driftNote = ''
    let stuckIds: string[] = []
    let keptIds: string[] = [] // PLANNER 5: ranked above the second part
    const splitDriftWas = new Map<string, Block>() // task 105: the way back
    if (focusWork) {
      /* the held blocks stay where they are, and the notes below name them */
      const d = driftReply(
        blocks,
        tail,
        todayKey,
        minOfDay(now),
        prefs,
        true,
        plannableOf(get().settings)
      )
      noteDrifted(splitDriftWas, blocks, d.driftedIds)
      blocks = d.blocks
      driftNote = over.length ? `${d.driftNote}${d.keptNote}` : d.note
      stuckIds = d.stuckIds
      keptIds = d.keptIds
    }
    const paced = focusWork
      ? paceRest(blocks, [t.dayKey], todayKey, minOfDay(now), plannableOf(get().settings))
      : { blocks, notes: [] }
    if (owned) dismissExternal([t])
    setBlocks(paced.blocks)
    if (splitDriftWas.size) offerDriftBack(splitDriftWas, [tail.id], todayKey)
    const choices =
      stuckIds.length || keptIds.length
        ? offerDriftChoices([{ placedId: tail.id, stuckIds, keptIds }], todayKey)
        : false
    const pacing = asideSentences(paced.notes)
    const onWhen = when === 'today' ? '' : ` on ${when}`
    const between = into ? '' : aroundName ? `, around ${aroundName}` : `, leaving ${gapName} free`
    const notes = noteOverlaps(over, tail.startMin, tail.endMin, prefs)
    const shares = notes.length ? ` — ${tail.title} ${notesText(notes)}` : ''
    const ownWords = owned ? ' It is your own copy now; your calendar keeps the original.' : ''
    const back =
      notes.length || owned
        ? offerRestore(
            `${base} splits${onWhen} ${into ? intoAsTyped : `around ${gapName}`}, as you asked${notes.length ? `: ${tail.title} ${notesText(notes)}` : ''}.${ownWords} ${base} stood ${fmtTime(t.startMin)}–${fmtTime(t.endMin)} before.`,
            before,
            todayKey,
            notes
          )
        : false
    return `Split — ${base} now runs ${fmtTime(geo.head.startMin)}–${fmtTime(geo.head.endMin)}${onWhen}, and ${tail.title} picks up ${fmtTime(tail.startMin)}–${fmtTime(tail.endMin)}${between}${driftNote}${shares}${membership && opts.scope === 'this' ? ', just this one' : ''}.${pacing}${choices ? ' The options for that overlap are on screen.' : ''}${ownWords}${back ? ' Putting it back is one tap away on screen.' : ''}`
  }

  /** Split every open occurrence a scope reaches around the same clock gap or
      into halves — 'series' all of them, 'following' this one and those after (re-linked
      as their own series from here, the way applyEditScope bounds an edit). An
      occurrence the gap doesn't fit, whose length differs from the confirmed one,
      or whose part 2 would land on something stays whole and is named; the rest
      split as a single split does. PLANNER
      1c lands a single split over held time; across a series, an occurrence
      keeps that check, so one ask never covers many blocks at once. */
  function splitSeries(
    target: Block,
    gap: { startMin: number; endMin: number } | null,
    tailMin: number | undefined,
    scope: 'following' | 'series',
    todayKey: string,
    into?: 'halves' | { headMin: number }
  ): string {
    const s = get()
    const rid = target.recurringBlockId
    const prefs = activePrefsFrom(s.memory, brainOn() ? brainPrefs : null)
    const bound = scope === 'following' ? splitSeriesFrom(target.rrule, target.dayKey) : null
    const newId = scope === 'following' ? uid() : null
    const affected = s.blocks
      .filter(
        (b) =>
          b.recurringBlockId === rid &&
          b.status === 'open' &&
          (scope === 'series' || b.dayKey >= target.dayKey)
      )
      .sort((a, b) => a.dayKey.localeCompare(b.dayKey) || a.startMin - b.startMin)
    let blocks = s.blocks
    const days = new Set<string>()
    const whole: string[] = []
    const wholeForLength: string[] = []
    let splitCount = 0
    for (const occ of affected) {
      const relink = newId
        ? { recurringBlockId: newId, ...(bound?.tail ? { rrule: bound.tail } : {}) }
        : {}
      const geo = into
        ? halvesGeometry(occ, into)
        : splitGeometry(occ, gap!.startMin, gap!.endMin, tailMin)
      const wrongLength =
        !!into && into !== 'halves' && week.duration(occ) !== week.duration(target)
      const shortened = geo.ok
        ? blocks.map((b) => (b.id === occ.id ? { ...occ, endMin: geo.head.endMin } : b))
        : blocks
      const clash = geo.ok
        ? week.conflictsWith(
            shortened,
            occ.dayKey,
            geo.tail.startMin,
            geo.tail.endMin,
            occ.id,
            prefs
          )
        : []
      if (wrongLength || !geo.ok || clash.length) {
        const day = occ.dayKey === todayKey ? 'today' : fmtDowLong(occ.dayKey)
        if (wrongLength || (into && !geo.ok))
          wholeForLength.push(
            `${day}'s ${occ.title.split('—')[0].trim()} runs ${lengthText(week.duration(occ))}`
          )
        else whole.push(day)
        if (newId) blocks = blocks.map((b) => (b.id === occ.id ? { ...occ, ...relink } : b))
        continue
      }
      blocks = blocks.map((b) =>
        b.id === occ.id ? { ...occ, endMin: geo.head.endMin, ...relink } : b
      )
      const base = occ.title.split('—')[0].trim()
      const tail = week.place(blocks, {
        title: nextPartTitle(base),
        tag: occ.tag,
        dayKey: occ.dayKey,
        startMin: geo.tail.startMin,
        endMin: geo.tail.endMin,
        protected: occ.protected,
        attention: occ.attention,
        ...wordsMark(occ),
      })!
      blocks = [...blocks, tail]
      splitCount++
      if (tail.tag === 'work' && !week.isBackground(tail)) days.add(occ.dayKey)
    }
    const base = target.title.split('—')[0].trim()
    const lengthNote = wholeForLength.length
      ? wholeForLength.map((line) => `${line}, so it stays whole.`).join(' ')
      : ''
    const roomNote = whole.length
      ? `${joinHuman(whole).charAt(0).toUpperCase()}${joinHuman(whole).slice(1)} was full around that time, so ${whole.length === 1 ? 'that one stays' : 'those stay'} whole.`
      : ''
    if (!splitCount) {
      if (roomNote || lengthNote)
        return `No ${base} blocks split. ${[roomNote, lengthNote].filter(Boolean).join(' ')}`
      return into
        ? `none of the ${base} blocks could split in two with room for both pieces, so they all stay whole.`
        : `none of the ${base} blocks had room to split around ${fmtTime(gap!.startMin)}–${fmtTime(gap!.endMin)}, so they all stay whole — pick another gap?`
    }
    if (newId && bound?.head) {
      blocks = blocks.map((b) =>
        b.recurringBlockId === rid && b.status !== 'rolled' && b.dayKey < target.dayKey
          ? { ...b, rrule: bound.head }
          : b
      )
    }
    const paced = paceRest(
      blocks,
      days,
      todayKey,
      minOfDay(new Date(s.nowMs)),
      plannableOf(s.settings)
    )
    setBlocks(paced.blocks)
    const reach =
      scope === 'series'
        ? 'across the whole series'
        : `from ${target.dayKey === todayKey ? 'today' : fmtDowLong(target.dayKey)} on`
    const kept = [roomNote, lengthNote]
      .filter(Boolean)
      .map((line) => ` ${line}`)
      .join('')
    const pacing = asideSentences(paced.notes)
    return into
      ? `Split — ${base} ${reach}: ${splitCount} block${splitCount === 1 ? '' : 's'} split in two.${kept}${pacing}`
      : `Split — ${base} ${reach}: ${splitCount} block${splitCount === 1 ? '' : 's'} now pause ${fmtTime(gap!.startMin)}–${fmtTime(gap!.endMin)} and pick up again after.${kept}${pacing}`
  }

  /** #73: why a split didn't happen, asked plainly — nothing changed. */
  function splitRefusal(
    reason: 'outside' | 'short-head' | 'short-tail' | 'past-midnight',
    base: string,
    b: Block,
    gap: { startMin: number; endMin: number },
    gapName: string,
    tailMin: number | undefined
  ): string {
    const span = `${fmtTime(b.startMin)}–${fmtTime(b.endMin)}`
    if (reason === 'outside')
      return `${base} runs ${span}, so ${gapName} sits outside it — name a time inside it and I'll split it there.`
    if (reason === 'short-head')
      return `splitting ${base} at ${fmtTime(gap.startMin)} would leave just ${gap.startMin - b.startMin} min before the gap — pick a split with at least ${SPLIT_MIN_PIECE} min on each side?`
    if (reason === 'short-tail') {
      const rest = tailMin ?? b.endMin - gap.startMin
      return `splitting ${base} around ${gapName} would leave just ${Math.max(0, rest)} min for part 2 — pick a split with at least ${SPLIT_MIN_PIECE} min on each side?`
    }
    return `the rest of ${base} would run past midnight, and a split keeps both pieces on the same day — pick an earlier gap?`
  }

  /** `durationMin`: a length the owner stated; `quiet`: MEW has just said
      where the item stands, so the when-&-where offer stays out */
  function execCapture(
    title: string,
    opts: { durationMin?: number; quiet?: boolean } = {}
  ): string {
    const clean = title.trim()
    if (!clean) return 'what should I capture? Type a few words.'
    const capture: Capture = {
      id: uid(),
      title: clean,
      createdAt: nowFn(),
      status: 'open',
      ...(opts.durationMin != null ? { durationMin: opts.durationMin } : {}),
    }
    set((st) => ({ captures: [...st.captures, capture] }))
    persistCaptures([capture])
    if (!opts.quiet) fireEventNudges({ newCapture: capture })
    return `Captured "${clean}".${CAPTURE_NUDGE_NOTE}`
  }

  /** Task 86: "make it a to-do": the record the words were kept as goes,
      exactly the row their line wrote, so what stood under that name before
      the line decides again, as after "undo that" (round 2, m2), and the
      words go to the inbox, in the one step the wrapper's snapshot holds */
  function execRuleToTodo(args: RuleToTodoArgs): string {
    const lineSnap = ctx.ruleToTodoLine
    const r = args.rule
    const key = prefKey(r)
    const row = get().memory.findLast(
      (e) =>
        e.kind === 'preference' &&
        e.pref != null &&
        prefKey(e.pref) === key &&
        e.pref.value === r.value &&
        e.pref.stated === r.stated
    )
    if (row) {
      /* the chip ends at the next typed line, so the snapshot the wrapper just
         replaced is the line's own when its row is live now and was absent
         then. Its brain list holds what only the brain held before the line */
      const beforeLine = lineSnap && !lineSnap.memory.some((e) => e.id === row.id) ? lineSnap : null
      dropPrefRows([row.id])
      /* with the switch off, the brain's mirror holds the line's copy: it is
         put back as the undo puts it back (with records on, the outbox
         carries the delete) */
      if (brainOn() && !brainRecordsOn())
        undoOffMirror(
          {
            memory: get().memory,
            brainPrefs:
              beforeLine?.brainPrefs ?? (brainPrefs ?? []).filter((p) => prefKey(p) !== key),
          },
          new Map([[key, r]])
        )
      else refreshBrainPrefs()
    }
    return execCapture(args.title)
  }

  /** The scope word each chip's re-issued ask carries — parsed back by the
      keyless floor (extractSeriesScope) and understood by the keyed model, so a
      pick applies the scope without re-triggering the offer. */
  function scopeWord(scope: RecurScope): string {
    return scope === 'this'
      ? 'just this one'
      : scope === 'following'
        ? 'this and following'
        : 'across the whole series'
  }

  /** Post the this / following / series chips — a calm question, one message,
      chat-only. `reissue(scope)` builds each chip's complete ask; the pick
      arrives as an ordinary user turn and routes through the executor. */
  function offerRecurringScope(base: string, reissue: (scope: RecurScope) => string): string {
    return postChoices(`"${base}" repeats — which do you mean?`, [
      { label: 'just this one', reply: reissue('this') },
      { label: 'this & the ones after', reply: reissue('following') },
      { label: 'the whole series', reply: reissue('series') },
    ])
  }

  /** The soonest OPEN occurrence of a single shared series among `pool`, when the
      series still holds more than one occurrence (so the three scope answers
      actually differ) — else null. Guards the offer: a mixed match, a one-off, or
      a lone-occurrence series never raises a scope question. */
  function recurringSeriesTarget(pool: Block[]): Block | null {
    const id = pool[0]?.recurringBlockId
    if (!id || !pool.every((b) => b.recurringBlockId === id)) return null
    const soonest = [...pool].sort(
      (a, b) => a.dayKey.localeCompare(b.dayKey) || a.startMin - b.startMin
    )[0]
    const m = week.seriesMembership(get().blocks, soonest)
    return m && m.count > 1 ? soonest : null
  }

  /** Rebuild an edit as a complete ask a chip re-issues with a scope word —
      pinned by the target's name + current start so the pick lands on the same
      occurrence. Mirrors the keyless edit grammar (rename / range / duration) so
      a keyless pick parses it back identically; times are canonical HH:MM. */
  function editReissue(base: string, target: Block, patch: EditPatch, scope: RecurScope): string {
    const at = fmtTime(target.startMin)
    const w = scopeWord(scope)
    if (patch.title != null) return `rename ${base} at ${at} to ${patch.title} ${w}`
    if (patch.startMin != null && patch.endMin != null)
      return `${base} at ${at} should be ${fmtTime(patch.startMin)}-${fmtTime(patch.endMin)} ${w}`
    if (patch.startMin != null)
      return `${base} at ${at} should be ${fmtTime(patch.startMin)}-${fmtTime(patch.startMin + week.duration(target))} ${w}`
    if (patch.durationMin != null) return `make ${base} at ${at} ${patch.durationMin} min ${w}`
    if (patch.relDurationMin != null)
      return `make ${base} at ${at} ${Math.max(5, Math.min(720, week.duration(target) + patch.relDurationMin))} min ${w}`
    return `${base} at ${at} ${w}`
  }

  /** Task 174: the series' weekday moves (domain/seriesDay.ts), and one chip
      under the receipt holds the other reading, just this one: its preview
      puts every other block back as it stood (restoreGhosts), and the one
      asked about keeps its new day as a one-off of the old series. Null when
      the weekday cannot simply move: the caller moves the one day. */
  function seriesDay(
    target: Block,
    toKey: string,
    to: number | undefined,
    scope: 'following' | 'series',
    todayKey: string
  ): string | null {
    const s = get()
    const newId = uid()
    const m = moveSeriesDay(s.blocks, target, toKey, to, scope, newId)
    if (!m) return null
    setBlocks(m.blocks)
    /* the new series' fill goes on from where the old one stood (task 81),
       so no week of it is skipped or filled twice */
    if (scope === 'following')
      markSeriesFilled(
        newId,
        toKey,
        s.settings.seriesFill?.[target.recurringBlockId!]?.through ??
          m.moved.reduce((k, b) => (b.dayKey > k ? b.dayKey : k), toKey)
      )
    const landed = m.blocks.find((b) => b.id === target.id)!
    const one = dayPlanner?.seriesDayOne(landed, target.dayKey, todayKey)
    if (one) {
      const ghosts = restoreGhosts(s.blocks, m.blocks).map((g) =>
        g.blockId === target.id
          ? {
              ...ghostOf('resize', landed),
              restores: {
                ...target,
                dayKey: landed.dayKey,
                startMin: landed.startMin,
                endMin: landed.endMin,
              },
              left: landed,
            }
          : g
      )
      const msg = choicesMsg(one.body, [
        {
          id: 'series-day-one',
          label: 'just this one',
          reply: 'just this one',
          preview: previewOf(todayKey, ghosts, [{ kind: 'back-line', text: one.line }]),
          appliesPreview: true,
        },
      ])
      if (ctx.turnInFlight) ctx.pendingAltMsgs.push(msg)
      else queueMicrotask(() => post([msg]))
    }
    return (
      dayPlanner?.seriesDayLine(
        target,
        m.moved,
        target.dayKey,
        toKey,
        to,
        scope,
        m.earlier,
        todayKey
      ) ??
      `Moved — ${baseOf(target.title)}: ${m.moved.length} block${m.moved.length === 1 ? '' : 's'}.`
    )
  }

  /** Apply an edit to a whole series ('series') or from the target's day forward
      ('following'). `following` splits: the tail occurrences re-time/rename in
      place and re-link under a fresh id carrying the bounded tail rule, while the
      earlier ones keep their old shape under the bounded head rule
      (splitSeriesFrom). Re-links existing occurrences rather than re-expanding,
      so a previously-deleted occurrence stays deleted and no external event is
      ever recreated. */
  function applyEditScope(
    target: Block,
    patch: EditPatch,
    scope: 'following' | 'series',
    /* task 161: a move says its own receipt, from what moved */
    say?: (moved: Block[]) => string
  ): string {
    const s = get()
    const rid = target.recurringBlockId
    const split = scope === 'following' ? splitSeriesFrom(target.rrule, target.dayKey) : null
    const affected =
      scope === 'series'
        ? s.blocks.filter((b) => b.recurringBlockId === rid && b.status === 'open')
        : s.blocks.filter(
            (b) => b.recurringBlockId === rid && b.status === 'open' && b.dayKey >= target.dayKey
          )
    const newId = scope === 'following' ? uid() : null
    const patched = new Map(
      affected.map((b) => {
        let nb = applyEditPatch(b, patch)
        if (scope === 'following')
          nb = { ...nb, recurringBlockId: newId!, ...(split?.tail ? { rrule: split.tail } : {}) }
        return [b.id, nb] as const
      })
    )
    const next = s.blocks.map((b) => {
      if (patched.has(b.id)) return patched.get(b.id)!
      if (
        scope === 'following' &&
        split?.head &&
        b.recurringBlockId === rid &&
        b.status !== 'rolled' &&
        b.dayKey < target.dayKey
      )
        return { ...b, rrule: split.head } // bound the surviving head to where it now ends
      return b
    })
    setBlocks(next)
    if (say) return say([...patched.values()])
    const base = (patch.title ?? target.title).split('—')[0].trim()
    const n = patched.size
    const when = target.dayKey === dayKey(new Date(s.nowMs)) ? 'today' : fmtDowLong(target.dayKey)
    return scope === 'series'
      ? `Updated — ${base} across the whole series (${n} block${n === 1 ? '' : 's'}).`
      : `Updated — ${base} from ${when} on (${n} block${n === 1 ? '' : 's'}); the earlier ones keep their old shape.`
  }

  /** Delete a series from the target's day forward ('this & following' delete) —
      the tail occurrences come off, the earlier ones stay under a bounded head
      rule. A DONE occurrence never falls here: a done target routes to
      proposeDoneRemoval upstream, and the tail is today-or-ahead (open only), so
      the mew-consent gate is never bypassed. */
  function removeSeriesFollowing(target: Block, todayKey: string): string {
    const s = get()
    const rid = target.recurringBlockId
    const split = splitSeriesFrom(target.rrule, target.dayKey)
    const tail = s.blocks.filter(
      (b) => b.recurringBlockId === rid && b.status === 'open' && b.dayKey >= target.dayKey
    )
    const drop = new Set(tail.map((b) => b.id))
    if (tail.some((b) => b.id === get().lastReferent?.blockId)) clearReferent()
    dismissExternal(tail)
    const kept = s.blocks
      .filter((b) => !drop.has(b.id))
      .map((b) =>
        split?.head &&
        b.recurringBlockId === rid &&
        b.status !== 'rolled' &&
        b.dayKey < target.dayKey
          ? { ...b, rrule: split.head }
          : b
      )
    set({ blocks: kept, nowMs: nowFn() })
    persistBlocks(kept)
    /* the planner chunk's words: what, from when, how many, through when,
       with the year when it crosses one (task 138) */
    return (
      dayPlanner?.followingLine(target, tail, todayKey) ??
      'Removed — that one and the ones after it.'
    )
  }

  /* one named object (#165) — see EditArgs. `at` pins which of several
     same-named blocks (#334, distinct from patch.startMin, a retime); `scope` is
     the recurring-edit scope, and absent asks with chips (#343). */
  function execEdit(args: EditArgs): string {
    const { query, at, scope } = args
    const patch: EditPatch = args.patch
    const s = get()
    const res = resolveTarget(query, 'edit')
    if ('reply' in res) return res.reply
    let target: Block | undefined
    if ('block' in res) target = res.block
    else {
      const r = resolvePrecise(query, 'edit', at, true, (b) => {
        const t = fmtTime(b.startMin)
        const base = baseOf(query)
        if (patch.title) return `rename ${base} at ${t} to ${patch.title}`
        if (patch.durationMin != null) return `make ${base} at ${t} ${patch.durationMin} min`
        if (patch.startMin != null && patch.endMin != null)
          return `${base} at ${t} should be ${fmtTime(patch.startMin)}-${fmtTime(patch.endMin)}`
        return `${base} at ${t}` // retag/attention/due-only — the keyed model re-issues with at
      })
      if ('reply' in r) return r.reply
      target = r.block
    }
    if (!target)
      return `I'm looking for "${query}" to change — say it the way it reads on the week?`
    noteReferentId(target.id) // the turn touched one block — "it" now points here
    /* #343: the edit landed on a live series. With no scope, ask (chips) rather
       than silently editing one; an explicit series/following applies across the
       set. A retag/attention/due-only edit skips the CHIP offer (the keyless
       floor can't reconstruct that ask), but still honors an explicit scope. */
    const membership = week.seriesMembership(s.blocks, target)
    if (membership && membership.count > 1 && target.status === 'open') {
      const reissuable =
        patch.title != null ||
        patch.startMin != null ||
        patch.endMin != null ||
        patch.durationMin != null ||
        patch.relDurationMin != null
      if (!scope && reissuable) {
        const base = baseOf(query)
        return offerRecurringScope(base, (sc) => editReissue(base, target!, patch, sc))
      }
      if (scope === 'series' || scope === 'following') return applyEditScope(target, patch, scope)
    }
    /* editing an imported event takes ownership (detach + tombstone) so the
       change survives a re-sync */
    if (target.external) dismissExternal([target])
    const startMin = patch.startMin ?? target.startMin
    let endMin = patch.endMin ?? target.endMin
    if (patch.durationMin != null) endMin = startMin + patch.durationMin
    /* relative length against the current duration, clamped to the same 5–720
       bounds the absolute edit tool takes (#320) */
    if (patch.relDurationMin != null) {
      endMin = startMin + Math.max(5, Math.min(720, week.duration(target) + patch.relDurationMin))
    }
    if (
      patch.startMin != null &&
      patch.endMin == null &&
      patch.durationMin == null &&
      patch.relDurationMin == null
    ) {
      endMin = startMin + week.duration(target) // retime keeps length
    }
    if (endMin <= startMin) endMin = startMin + 15
    const own = ownCopy(target) // taken over — no longer the calendar's
    const next = {
      ...own,
      startMin,
      endMin,
      ...(patch.title ? titled(own, patch.title, get().blocks) : {}),
      ...(patch.tag ? { tag: patch.tag, tagBy: 'owner' as const } : {}),
      ...(patch.attention ? { attention: patch.attention } : {}),
      ...(patch.due != null ? { due: patch.due } : {}),
    }
    const prefs = activePrefsFrom(s.memory, brainOn() ? brainPrefs : null)
    /* only a real retime can create an overlap — a pure rename/retag/attention
       edit keeps the block's span, so it never warns about a pre-existing
       neighbor it didn't disturb (#334: a rename touches only the title). */
    const timesChanged = startMin !== target.startMin || endMin !== target.endMin
    const clash =
      !timesChanged || week.isBackground(next)
        ? []
        : week.conflictsWith(s.blocks, target.dayKey, startMin, endMin, target.id, prefs)
    setBlocks(s.blocks.map((b) => (b.id === target.id ? next : b)))
    return `Updated — ${next.title.split('—')[0].trim()} is now ${fmtTime(startMin)}–${fmtTime(endMin)} (${endMin - startMin} min)${patch.tag ? `, tagged ${patch.tag}` : ''}${patch.attention ? `, ${patch.attention === 'background' ? 'running in the background' : 'holding your focus'}` : ''}${patch.due != null ? `, due ${fmtTime(patch.due)}` : ''}.${clashNote(clash, prefs)}`
  }

  /** The standing times the rulebook makes (task 100), read through the
      loaded planner; before it is in, a receipt says nothing of them. */
  function standingNow() {
    return dayPlanner?.standingTimes(rulebookNow()) ?? null
  }
  /** What a rule change did to the standing times, for its receipt. */
  function standingSaid(before: ReturnType<typeof standingNow>): string {
    const after = standingNow()
    return before && after && dayPlanner ? dayPlanner.standingChange(before, after) : ''
  }

  /** Task 106: the blocks a rule names that sit outside it, said under the
      receipt that changed it (or for the day asked), with the tap that fits
      them; while the planner chunk is out, it waits for the next load. */
  function offerRuleFit(
    scope: { dayKey?: string; match?: string },
    todayKey: string,
    after = '',
    place?: RuleFitPlace
  ): void {
    const id = `${RULE_FIT}${scope.dayKey ?? ''}|${scope.match ?? ''}`
    if (!dayPlanner) {
      /* the chat's offer and the count in place wait apart: a rule taught in
         chat and a row tapped in Settings before the chunk is in both answer */
      const waits = place ? `${id}|${place}` : id
      afterPlanner.set(waits, () =>
        offerRuleFit(scope, dayKey(new Date(get().nowMs)), after, place)
      )
      void loadDayPlanner()
      return
    }
    const s = get()
    const o = dayPlanner.ruleFitOffer(
      s.blocks,
      rulebookNow(),
      { todayKey, nowMin: minOfDay(new Date(s.nowMs)), ...scope },
      id
    )
    /* review M2: a rule changed in Settings or the console counts in place,
       under the row it changed from; chat says nothing */
    if (place) {
      if (o) set({ ruleFitHere: { match: scope.match ?? '', place, ...o } })
      return
    }
    if (!o) return
    const body = after ? `${o.body} ${after}` : o.body
    const msg = o.choices.length ? choicesMsg(body, o.choices) : mewMsg(body)
    if (ctx.turnInFlight) ctx.pendingAltMsgs.push(msg)
    else queueMicrotask(() => post([msg]))
  }

  function sameHeldRule(a: PrefPayload, b: PrefPayload): boolean {
    const words = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase()
    return (
      a.kind === b.kind &&
      words(a.match) === words(b.match) &&
      words(a.value) === words(b.value) &&
      JSON.stringify(a.spec ?? null) === JSON.stringify(b.spec ?? null)
    )
  }

  /** Task 106: the blocks a flex or anchor rule names that sit outside it
      are offered the fit under the receipt; with a `place` (a save from
      Settings' meal row or the memory console, which posts nothing in chat),
      the count shows in place, under that row (review M2). */
  function execRemember(
    said: PrefPayload,
    more: readonly PrefPayload[] = [],
    place?: RuleFitPlace,
    edited = false
  ): string {
    /* SEC 5b: a match that repeats outside text keeps where its words came from */
    const marked = (p: PrefPayload): PrefPayload => {
      const marks = marksFor(p.match)
      return marks.takenFrom == null && !marks.fromBrain ? p : { ...p, ...marks }
    }
    const next = { ...said }
    if (edited) {
      const spec = specFromWords(said)
      if (spec) next.spec = spec
      else delete next.spec
    }
    const pref = marked(next)
    /* the standing times before the change, for its receipt (task 100) */
    const before = standingNow()
    /* a priority at a rank is a move: the others shift around it in the same
       call, so the whole reorder is one undo step (review #255) */
    const rank = pref.kind === 'priority' ? rankOf(pref) : null
    if (rank != null) {
      const tag = pref.spec?.t === 'priority' ? pref.spec.tag : undefined
      return (
        reorderCore(
          movedOrder(priorityOrder(rulebookNow()), pref.match, rank),
          pref.stated,
          tag ? { [pref.match.trim().toLowerCase()]: tag } : {},
          [pref.match]
        ) + standingSaid(before)
      )
    }
    /* the local memory is the always-on home (single-device floor); the
       brain mirrors it when connected, and a changed rule upserts both
       sides (slug = kind+match in the brain; newest event wins locally). A
       rule already held writes nothing. Task 86: the records one line wrote
       land in this one call, so one "undo that" takes them all back */
    const also = more.map(marked)
    const all = [pref, ...also]
    const held = localPrefState(get().memory).live
    const changed = all.filter((p) => !held.some((current) => sameHeldRule(current, p)))
    for (const p of changed) {
      logMemory({ kind: 'preference', dayKey: dayKey(new Date(get().nowMs)), pref: p })
      if (brainOn() && !brainRecordsOn()) {
        void mirrorOff([prefRef(p)], (k) => [k.prefPage(p)]).then(() => refreshBrainPrefs())
      }
    }
    /* task 106: the flex or anchor rule the line kept offers the fit of the
       blocks outside it. One offer per line is each rule's offer: the only
       line that keeps several records (task 86, rememberAll, the keyless
       floor's alone) is a weekly count with its session length, neither flex
       nor anchor, and the model's remember keeps one rule a call. A line that
       kept two would want one count over both, made when such a line exists */
    const fitted = all.find((p) => p.spec?.t === 'flex' || p.spec?.t === 'anchor')
    if (fitted) offerRuleFit({ match: fitted.match }, dayKey(new Date(get().nowMs)), '', place)
    if (!changed.length) return `I already hold "${rememberedText(pref, also)}". Nothing changed.`
    return `Remembered — ${rememberedText(changed[0], changed.slice(1))}.${standingSaid(before)}`
  }

  /** Task 86 (d): the records one line said, kept in one step; the first
      leads the receipt */
  function execRememberAll(args: RememberAllArgs): string {
    const [first, ...rest] = args.prefs
    return first
      ? execRemember(first, rest)
      : 'what should I remember? A rule needs a subject and a value'
  }

  /** Task 86: what a remember's receipt names. A note kept in the owner's
      words says them once (the keyless note's name is its own first words),
      and a length kept with a count of the same thing reads "40 min a
      session". */
  function rememberedText(pref: PrefPayload, also: readonly PrefPayload[]): string {
    const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
    const head =
      pref.kind === 'fact' && pref.value.toLowerCase().startsWith(pref.match.toLowerCase())
        ? pref.value
        : `${pref.match} ${pref.value}`
    const rest = also.map((p) => {
      const len = p.kind === 'duration-default' ? parseDurationValue(p.value) : null
      return len != null && pref.kind === 'budget' && same(p.match, pref.match)
        ? `${lengthText(len)} a session`
        : `${p.match} ${p.value}`
    })
    return [head, ...rest].join(', ')
  }

  /** M11 (task 72): an undo with the switch off and the brain on. The step's
      mirror left its copy of each rule it touched on the brain, and a rule
      the brain lists that nothing here decides stays in force. So each rule
      the undo touched goes back on the brain as it stood before the step:
      as this device holds it; let go where it is let go here; the brain's
      own earlier copy where only the brain held it; and let go where nothing
      held it. That last kind also leaves a tombstone here, as a forget does,
      so the rule stays out while the brain does not answer and the next
      replay lets the brain's copy go. The rulebook reads the same at once,
      and the brain is read again once the pages are sent.
      A learned rule the step confirmed goes back the same way: as this
      device held it before the step, or let go where it held none (only a
      confirm writes a learned rule to the brain while off, so a rule only the
      brain held is not one the step touched). The brain's learned rules are
      not read while off, so a let-go needs no tombstone here unless the brain
      does not answer: then a dismissal keeps the rule out at the switch-on,
      newer than the step's copy. For the same reason, a rule or preference
      the undo put back is written here again when the brain does not answer:
      the row the undo put back had landed, so only a newer one outranks the
      step's copy at the switch-on.
      A brain MEW has moved into takes each as its record, the brain's own
      copy too (written as this device's, as the move writes an older copy it
      takes); a brain never moved takes the older pages. */
  function undoOffMirror(
    snap: { memory: MemoryEvent[]; brainPrefs: PrefPayload[] | null },
    touched: Map<string, Pick<PrefPayload, 'kind' | 'match'>>,
    rules: ReadonlySet<string> = new Set()
  ): void {
    const { live, tombstoned } = localPrefState(snap.memory)
    const here = new Map(live.map((p) => [prefKey(p), p]))
    const before = new Map((snap.brainPrefs ?? []).map((p) => [prefKey(p), p]))
    const now = get().nowMs
    const today = dayKey(new Date(now))
    const refs: StateRef[] = []
    /* for a brain never moved: the older pages, built once the brain stack
       is in (PERF 2) */
    const pages: ((k: BrainStack) => BrainPage)[] = []
    /* the brain's own earlier copies, for their records */
    const theirs: MemoryEvent[] = []
    let cache = brainPrefs
    /* what the undo put back here: written again if the brain does not answer */
    const prefsBack: PrefPayload[] = []
    const rulesBack: LearnedRule[] = []
    for (const [key, ref] of touched) {
      const mine = here.get(key)
      const copy = tombstoned.has(key) ? undefined : before.get(key)
      if (cache) cache = [...cache.filter((p) => prefKey(p) !== key), ...(copy ? [copy] : [])]
      if (mine) {
        refs.push(prefRef(mine))
        pages.push((k) => k.prefPage(mine))
        prefsBack.push(mine)
      } else if (copy) {
        refs.push(prefRef(copy))
        theirs.push({
          id: `${key}@${now.toString(36)}`,
          ts: now,
          kind: 'preference',
          dayKey: today,
          pref: copy,
        })
        pages.push((k) => k.prefPage(copy))
      } else {
        if (!tombstoned.has(key))
          logMemory({
            kind: 'forgotten_pref',
            dayKey: today,
            pref: { kind: ref.kind, match: ref.match, value: '', stated: '' },
          })
        refs.push(prefRef(ref))
        pages.push((k) => k.forgottenPrefPage(ref))
      }
    }
    const unheld: string[] = []
    for (const match of rules) {
      const was = snap.memory.findLast(
        (e) => (e.kind === 'learned_rule' || e.kind === 'dismissed_rule') && e.rule?.match === match
      )
      refs.push({ rec: 'learned_rule', key: match })
      if (was?.kind === 'learned_rule' && was.rule) {
        const rule = was.rule
        pages.push((k) => k.learnedRulePage(rule))
        rulesBack.push(was.rule)
      } else {
        pages.push((k) => k.forgottenRulePage(match))
        if (!was) unheld.push(match)
      }
    }
    setBrainPrefs(cache)
    void records
      .offWrite(refs, { rows: theirs })
      .then(async (sent) => {
        if (sent === null) await olderPages((k) => pages.map((build) => build(k)))
      })
      .catch((err: unknown) => {
        keepUndoneHere({ out: unheld, rules: rulesBack, prefs: prefsBack }, today)
        log.warn('brain/off-write', { note: 'the undo is kept on this device' }, err)
      })
      .then(() => refreshBrainPrefs())
  }

  /** M11: an undo the brain did not take, kept here newer than the step's
      copy on the brain, so the switch-on sends it: a dismissal for each
      learned rule the undo let go (`out`), and a fresh row for each learned
      rule and preference it put back. Part of the undo (execUndo), so it
      takes no snapshot of its own: one here would make the next "undo that"
      take back the undo's own bookkeeping instead of the owner's last step. */
  function keepUndoneHere(
    undone: {
      out: readonly string[]
      rules: readonly LearnedRule[]
      prefs: readonly PrefPayload[]
    },
    day: string
  ): void {
    for (const match of undone.out)
      logMemory({ kind: 'dismissed_rule', dayKey: day, rule: { match } })
    for (const rule of undone.rules) logMemory({ kind: 'learned_rule', dayKey: day, rule })
    for (const pref of undone.prefs) logMemory({ kind: 'preference', dayKey: day, pref })
  }

  function execReorderPriorities(args: ReorderPrioritiesArgs): string {
    const before = standingNow()
    return reorderCore(args.order, args.stated, {}, [], args.wholeList) + standingSaid(before)
  }

  /** The ranking becomes `order`, and the reply says how it stands. `also`
      names an entry the words may not spell out (the rule a remember moved). */
  function reorderCore(
    raw: string[],
    said?: string,
    tags: Record<string, Tag> = {},
    also: string[] = [],
    wholeList = false
  ): string {
    const order = raw.map((m) => m.trim()).filter(Boolean)
    const stated = said?.trim() || `priorities: ${order.join(', ')}`
    /* what the owner's words named is recorded as told; an entry that only
       moved down a place keeps its own words and where it came from */
    const named = said?.trim() ? [...also, ...namedIn(said, order)] : undefined
    const { sets, gone } = applyPriorityOrder(order, stated, tags, named, wholeList)
    const line = priorityLine(rulebookNow())
    if (!sets.length && !gone.length)
      return line
        ? `Your priorities already stand that way: ${line}.`
        : `Your priorities are open. Say "priorities: a, b, c" and I'll keep that order.`
    const off = gone.map((p) => p.match)
    return `${line ? `Priorities set — ${line}.` : 'Your priorities are open now.'}${
      off.length
        ? ` ${off.join(', ')} came off the list; "put ${off[0]} last on my priorities" brings ${off.length === 1 ? 'it' : 'one'} back.`
        : ''
    }`
  }

  function execForget(args: ForgetArgs): string {
    const before = standingNow()
    const k = args.match.trim().toLowerCase()
    const live = rulebookNow()
    const hits = live.filter(
      (p) => p.match.trim().toLowerCase() === k && (!args.kind || p.kind === args.kind)
    )
    if (!hits.length)
      return `Your standing rules stay as they are: none of them is about "${args.match.trim()}". "What do you know about me?" lists them.`
    const ranked = priorityOrder(live)
    for (const p of hits) forgetPrefCore(p)
    /* a priority let go: the ones below it move up, one set each */
    let moved = ''
    if (hits.some((p) => p.kind === 'priority')) {
      const order = ranked.filter((m) => m.trim().toLowerCase() !== k)
      keepPrefs(priorityChanges(rulebookNow(), order, `${args.match.trim()} let go`, {}, []).set)
      const line = priorityLine(rulebookNow())
      moved = line ? ` Your priorities now: ${line}.` : ''
    }
    return `Let go of ${hits.map((p) => `${p.match} (${prefValueText(p)})`).join('; ')}.${moved} "Undo that" brings it back.${standingSaid(before)}`
  }

  /* Words a single-token subject capture must never be — pronouns,
     determiners, quantifiers, wh-words, counts. The rollup filter matches
     subjects as raw slug substrings, so these function words hide inside
     real titles ("my" ⊂ anatomy, "many" ⊂ germany) and would sum the wrong
     blocks with full confidence; an unresolved subject answers honestly
     instead. Multi-word captures pass through untouched. */
  const SUBJECT_STOP = new Set([
    ...['my', 'our', 'your', 'his', 'her', 'their', 'its', 'me', 'us', 'them', 'it', 'i'],
    ...['the', 'a', 'an', 'this', 'that', 'these', 'those'],
    ...['what', 'which', 'whose', 'how'],
    ...['any', 'all', 'some', 'few', 'more', 'most', 'many', 'much', 'several'],
    ...['both', 'each', 'every', 'either', 'neither', 'no', 'none', 'other'],
    ...['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'],
    ...['first', 'last', 'past', 'next', 'previous', 'recent', 'earlier', 'final'],
  ])

  /** History/entity answers: the asked stretch supplies the NUMBERS (rollup
      over real blocks — never an estimate), the brain supplies citable color.
      The question names its stretch (domain/timeRange): "last week" / "two
      weeks ago" reach back one Mon–Sun week, "since August 1" / "the last three
      weeks" / "this month" any span of days — block history is kept forever,
      so past stretches answer with real sums even with no brain; no time
      phrase means this week, and a span longer than a year keeps its most
      recent year. "Eaten" means held clock time. The subject is matched as a
      title fragment, so projects, tasks, and people all answer — and a name
      only ever spoken to the keyless floor (which lowercases titles) still
      resolves. */
  /* `forModel`: the model's call, whose brain lines arrive quoted as the brain's
     (SEC 5); the owner's own question reads them as written */
  async function execQueryBrain(question: string, forModel = false): Promise<string> {
    const s = get()
    const todayKey = dayKey(new Date(s.nowMs))
    const known = knownProjectsFrom(s.blocks.map((b) => b.title))
    /* a subject NAMED with time words ("Last week review", asked by name)
       must not be mis-windowed by the phrase parser: when a known project
       or a block title that carries a time phrase matches the un-stripped
       question, it IS the subject, and the stretch is read from the rest of
       the question (none left means the live week) */
    const rawSlug = `-${slugify(question)}-`
    const timeWorded = (name: string) => stripRangePhrase(name, todayKey) !== name
    const namedHit: [string, string] | null =
      [...known.entries()].find(
        ([slug, name]) => timeWorded(name) && rawSlug.includes(`-${slug}-`)
      ) ??
      s.blocks
        .map((b) => b.title.split('—')[0].trim())
        .filter((t) => t && timeWorded(t))
        .map((t): [string, string] => [slugify(t), t])
        .find(([slug]) => slug && rawSlug.includes(`-${slug}-`)) ??
      null
    /* which stretch the question means — and the question with the time
       phrase removed, so "gym since August 1" never reads as one title */
    const read = readRange(
      namedHit
        ? question
            .replace(/['’]/g, '')
            .replace(new RegExp(`\\b${namedHit[0].split('-').join('[^a-z0-9]+')}\\b`, 'i'), ' ')
        : question,
      todayKey
    )
    const range = read.range
    const subjectText = namedHit ? question : read.rest
    const label = range.capped ? `${range.label} (the most recent year)` : range.label
    const qSlug = `-${slugify(subjectText)}-`
    /* subject: the time-worded name if one matched, else a declared project
       named in the question, else the noun the question's own shape points
       at ("how much has X eaten", "how long did X take", "my X sessions") —
       single-token captures are stoplist-checked so a bare function word
       never becomes a subject */
    const projectHit =
      namedHit ?? [...known.entries()].find(([slug]) => qSlug.includes(`-${slug}-`))
    const unstopped = (w: string | undefined) =>
      w && !SUBJECT_STOP.has(w.toLowerCase()) ? w : null
    const asked =
      subjectText.match(
        /\b(?:has|have|did)\s+(.+?)\s+(?:eaten|taken|cost|consumed|used)\b/i
      )?.[1] ??
      subjectText.match(
        /\b(?:time|much|long)\s+(?:on|for|with)\s+(.+?)(?:\s+this\s+week|[?.!]|$)/i
      )?.[1] ??
      /* duration shape only — the final take/took/taken is the verb, so the
         greedy capture keeps a subject that itself contains "take" whole */
      unstopped(
        subjectText.match(
          /\bhow\s+(?:long|much\s+time)\s+(?:did|does|has|have)\s+(.+)\s+(?:take|took|taken)\b/i
        )?.[1]
      ) ??
      unstopped(subjectText.match(/\b([\w'-]+)\s+sessions?\b/i)?.[1]) ??
      null
    const slug = projectHit?.[0] ?? (asked ? slugify(asked) : null)
    const name = projectHit?.[1] ?? asked?.trim() ?? null

    /* recall rides along when a brain is connected — raced, optional-path;
       it gets the question verbatim, week phrase and all. null from either
       leg (port error, race timeout) means the brain DIDN'T ANSWER — kept
       apart from an empty answer so the tails below stay honest (#249) */
    let recall: string[] = []
    let brainAnswered = true
    if (brainOn()) {
      const got = await Promise.race([
        brain.recall(question, { limit: 3, scope: brainScope() }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), QUERY_BRAIN_RACE_MS)),
      ]).catch(() => null)
      if (got == null) brainAnswered = false
      else if (forModel) {
        showBrain(got)
        recall = got.map((l) => quoted('brain', l))
      } else recall = got
    }

    if (slug && name && !range.future) {
      const days = rangeDayKeys(range)
      const r = week.rollup(s.blocks, days, (b) => slugify(b.title).includes(slug))
      if (r.plannedMin > 0 || r.rolled > 0) {
        const h = (min: number) =>
          min % 60 === 0 ? `${min / 60}h` : `${Math.round((min / 60) * 10) / 10}h`
        const openMin = r.plannedMin - r.doneMin
        const parts = [
          `${name} ${label}: ${h(r.plannedMin)} across ${r.done + r.open} block${r.done + r.open === 1 ? '' : 's'}`,
          /* nothing open needs no "0h still open" tail — for a past week (as
             ever) and for any other stretch; this week keeps its pre-#8 words */
          openMin === 0 && (range.kind === 'days' || range.toDayKey < todayKey)
            ? `${h(r.doneMin)} done`
            : `${h(r.doneMin)} done, ${h(openMin)} still open`,
        ]
        if (r.rolled) parts.push(`${r.rolled} rolled forward`)
        const lines = recall.length ? `\n${recall.join('\n')}` : ''
        return `${parts.join(' · ')}.${lines}`
      }
    }

    /* no local numbers — recall may still know it; absent both, say so
       honestly, naming the stretch the question asked about. "And the brain" is
       claimed only when the brain really answered: an unanswering brain is
       named as such (it may know more) — its silence is never passed off as
       an empty history (#249) */
    if (recall.length) return recall.join('\n')
    const brainChecked = brainOn() && brainAnswered ? ' and the brain' : ''
    /* PERF 2: a brain stack that did not arrive is one reload away; its line
       and the "reload MEW" chip go to the chat once (lazy-load rule 7) */
    const missed = brainOn() && !brainAnswered && brainChunk.missed()
    if (missed) get().noteNotLoaded(NOT_LOADED.brain)
    const brainSilent =
      brainOn() && !brainAnswered
        ? missed
          ? ` I'm running on what I know on-device.`
          : ` I'm running on what I know on-device — the brain stayed quiet just now, so it may know more; worth asking again in a moment.`
        : ''
    if (range.future)
      return `${rangeStartLabel(range, todayKey)} is still ahead, so the look back waits until it has happened.${brainSilent}`
    /* the miss says what was looked through and what it held: other things,
       or a blank page when the stretch holds no blocks at all (#275) */
    const oneDay = range.kind === 'days' && range.fromDayKey === range.toDayKey
    const now = range.kind !== 'days' && range.weekOffset >= 0
    const span =
      range.kind === 'days' ? (oneDay ? 'that day' : 'those days') : now ? 'this week' : 'that week'
    /* the subject the owner asked about, with the stretch it was asked of;
       with no name to it, the stretch alone */
    const who = name ? upFirst(name) : null
    const subject = now ? who : who ? `${who} ${label}` : upFirst(label)
    const lead = subject ? `${subject}: ` : ''
    const inRange = new Set(rangeDayKeys(range))
    if (!s.blocks.some((b) => inRange.has(b.dayKey))) {
      const blank = now
        ? 'is a blank page so far'
        : oneDay || range.kind !== 'days'
          ? 'was a blank page'
          : 'were a blank page'
      const brainToo = brainChecked ? ', and the brain holds other things' : ''
      return `${lead}I looked through ${span}${brainChecked}. ${upFirst(span)} ${blank}${brainToo}.${brainSilent}`
    }
    const blocksOf = span === 'those days' ? "those days'" : `${span}'s`
    return `${lead}I looked through ${blocksOf} blocks${brainChecked}, and they hold other things${now ? ' so far' : ''}.${brainSilent}`
  }

  /* SEC 5: the model's own query_brain, whose brain lines arrive quoted. A function
     of its own, so the executor hands the question over whole (#165). */
  function execQueryBrainForModel(question: string): Promise<string> {
    return execQueryBrain(question, true)
  }

  /** The ask-a-question / suggestions engine (#254): post one mew message
      carrying clickable choice chips. Chat-only by law — the week never
      changes here; a pick posts the choice's reply as an ordinary user turn
      (pickChoice), so tools remain the only mutation path. The returned
      string leads with CHOICES_POSTED: the model reads it as "end your turn",
      the keyless floor reads it as "stay quiet — the chips ARE the reply". */
  /* one named object (#165) — see OfferChoicesArgs. The tool-facing entry
     delegates to postChoices, which keeps the two-argument shape the store's own
     ask sites have always used: seven of them build a prompt and a list inline,
     and wrapping each in an object would be churn with nothing to forget. The
     WRAPPER is what must forward wholesale, and it does. */
  function execOfferChoices(args: OfferChoicesArgs): string {
    return postChoices(args.prompt, args.options)
  }
  /** `own`: a last chip of MEW's own, with its id and preview (task 138: the
      which-block ask's named chip); an option's family identifies its spent words */
  function postChoices(prompt: string, options: ChoiceOption[], own?: ChatChoice): string {
    const chips = [
      ...options.map((o, i) => ({
        id: `c${i + 1}`,
        label: o.label,
        reply: o.reply,
        ...(o.family ? { family: o.family } : {}),
      })),
      ...(own ? [own] : []),
    ]
    post([choicesMsg(prompt, chips)])
    return `${CHOICES_POSTED}: ${chips.map((o) => `"${o.label}"`).join(' · ')}. END your turn here; the pick (or the user's own typed words) arrives as the next user message.`
  }

  /* insights' follow-through bands → the scenario engine's window vocabulary.
     The 'late' band (15:00–21:00) sits mostly past windowOf's 17:00 afternoon
     edge, so it reads as evening; the alignment is a soft profile weight, so
     a rough edge steers taste, never gates a slot. */
  const BAND_WINDOW: Record<'morning' | 'midday' | 'late', TimeWindow> = {
    morning: 'morning',
    midday: 'afternoon',
    late: 'evening',
  }

  /** Plan mode's propose half (#293): classify → generate → post ONE picker
      message. Mutates NOTHING (the #254 offer_choices precedent) — scenarios
      are chat-only data until pickScenario applies one through the plan
      executor. The resolver (#328) fills exactly as execPlan would (explicit >
      confirmed rule > medians > the 60-min floor; a confirmed window rides
      along), so a preview is sized and windowed the way the apply will be.
      Every scenario is validated against the live week at post time — the
      engine is conflict-free by construction, the gate keeps that checked. */
  /* one named object (#165) — see ProposeScenariosArgs. `requote` stays a
     SECOND parameter rather than a field: it is not part of the tool's contract,
     it is an internal flag only the stale-plan re-offer below sets, and folding
     it into the args object would let a model-facing call set it. The wrapper
     still passes args alone, which is what the forwarding pin checks. */
  function execProposeScenarios(
    args: ProposeScenariosArgs,
    /* #81: a stale plan's re-offer re-quotes the STORED places — their lengths
       are already the honest quote (pre-sized under "always", as asked
       otherwise), so each carries its own stated flag and nothing is pre-sized
       a second time */
    requote = false,
    /* task 102: a stale pick's re-offer says why it is fresh in the same reply */
    lead = ''
  ): string {
    const { prompt } = args
    const specs = args.tasks as (ScenarioTaskSpec & { durationStated?: boolean })[]
    const s = get()
    const now = new Date(s.nowMs)
    const todayKey = dayKey(now)
    const prefs = activePrefsFrom(s.memory, brainOn() ? brainPrefs : null)
    const hist = histDurations(s)
    const learned = learnedRules(s) // #328
    const tasks: ScenarioTask[] = specs
      .filter((t) => t.title.trim())
      .map((t) => {
        const r = resolveTaskSpec(
          t.title.trim(),
          { durationMin: t.durationMin, window: t.window },
          prefs,
          hist,
          learned
        )
        return {
          title: t.title.trim(),
          tag: t.tag,
          durationMin: r.spec.durationMin ?? 60,
          ...(t.due != null ? { due: t.due } : {}),
          // a stated window, else a confirmed rule's — the engine honors both
          ...(r.spec.window ? { window: r.spec.window } : {}),
          // #322: a length in the ask is the user's word — "always" leaves it be.
          // A re-quote (#81) keeps each place's own flag instead: every stored
          // place has a length, but only the stated ones were the owner's word.
          ...((requote ? t.durationStated : t.durationMin != null) ? { durationStated: true } : {}),
        }
      })
    if (!tasks.length) return 'name the tasks and I will lay out the week.'
    const lived = livedMemory(s)
    const agg = aggregates(lived, now)
    const insights = computeInsights(lived, agg, now)
    /* #321: energy-fit joins the set only when the toggle allows AND either a
       learned rhythm exists (energyProfile past the data floor) or a stated
       rule forces it. Off, or a fresh profile with no rule, ⇒ these are all
       absent and the scenario set stays byte-identical to today. Stated word
       wins: a "deep work anytime" rule overrides a peak-leaning profile. */
    const energyOn = s.settings.energyFit !== 'off'
    const profile = energyOn ? energyProfile(lived, agg, now) : null
    const batchAdmin = energyOn && batchAdminRule(prefs)
    const deepFlexible = energyOn && deepWorkAnytime(prefs)
    /* #322 "always": pre-size the whole picker to demonstrated durations, so the
       preview AND the applied quote both carry honest lengths. off/ask ⇒ absent
       ⇒ scenarios are byte-identical to today. */
    const estimateFactor =
      s.settings.estimateAutosize === 'always' && !requote // #81: never pre-size a quote twice
        ? estimateFactorByTag(s.memory, now)
        : undefined
    const all = generateScenarios(s.blocks, tasks, {
      nowMin: minOfDay(now),
      todayKey,
      horizonDays: 7,
      ...(insights.bestBand ? { bestWindow: BAND_WINDOW[insights.bestBand.band] } : {}),
      prefs,
      bufferMin: s.settings.meetingBufferMin ?? 0, // #302: scenarios inherit the seam
      hours: plannableOf(s.settings), // the picker shapes the owner's own-pass day
      ...(profile ? { energyProfile: profile } : {}), // #321
      ...(batchAdmin ? { batchAdmin: true } : {}),
      ...(deepFlexible ? { deepFlexible: true } : {}),
      ...(estimateFactor ? { estimateFactor } : {}), // #322
      ids: uid,
    })
    /* a scenario placing nothing is nothing to pick — it only ever narrates
       what waits; its honesty is kept for the zero-fit line below */
    const scenarios = all.filter((sc) => sc.places.length > 0 && validateScenario(s.blocks, sc))
    if (!scenarios.length) {
      return `The next seven days are too full for these as one plan — ${all[0]?.line ?? 'every gap is held by something fixed'}. Want to trim the list, or look further out?`
    }
    const label = (offset: number) =>
      offset === 0 ? 'today' : offset === 1 ? 'tomorrow' : fmtDowLong(addDaysKey(todayKey, offset))
    if (scenarios.length === 1) {
      /* one honest shape, no picker theater — suggest it in plain prose */
      const sc = scenarios[0]
      const places = sc.places
        .map(
          (p) =>
            `${p.title} ${label(p.dayOffset)} ${fmtTime(p.startMin)}–${fmtTime(p.startMin + p.durationMin)}`
        )
        .join(' · ')
      return `One shape fits — ${sc.name}: ${sc.line}. ${places}. Say the word and I'll place exactly that.`
    }
    const body =
      prompt.trim() ||
      `${spell(scenarios.length)} ways this week could hold it — pick the one that feels right.`
    post([scenariosMsg(lead ? `${lead} ${body}` : body, scenarios)])
    /* the CHOICES_POSTED token is deliberately shared with offer_choices: one
       token means "the ask is on screen — end the turn", for every model and
       for the keyless floor, so the two paths can never disagree. */
    return `${CHOICES_POSTED}: ${scenarios.map((sc) => `"${sc.name}"`).join(' · ')}. END your turn here; the pick (or the user's own typed words) arrives as the next user message.`
  }

  /* one named object (#165) — see ProposeWeekArgs. `lead` stays a second
     parameter, as proposeScenarios' `requote` does: only a stale pick's
     re-offer sets it. Task 102: the week a week ask places, from today to
     Sunday (domain/weekProposal.ts, in the planner's chunk), posted as one
     picker: the whole week (each day's rules too) and the items alone, each
     with its preview. Proposing mutates nothing; the pick applies the stored
     places through the plan executor, as a scenario's pick does. */
  function execProposeWeek(
    args: ProposeWeekArgs,
    lead: { picker: string; alone: string } = { picker: '', alone: '' }
  ): string {
    if (!dayPlanner) {
      const away = plannerReload('the week')
      get().noteNotLoaded(away)
      return `${CHOICES_POSTED}: ${away} END your turn here; the owner's tap reloads MEW.`
    }
    const s = get()
    const todayKey = dayKey(new Date(s.nowMs))
    const [blocks, , stored, dayCtx] = dayInputs(todayKey)
    const hist = histDurations(s)
    const learned = learnedRules(s)
    /* a session's or a single block's length, resolved as a plan's is */
    const items = args.items.map((it) => ({
      ...it,
      lengthMin:
        it.lengthMin ??
        resolveTaskSpec(it.title, {}, [...stored], hist, learned).spec.durationMin ??
        60,
    }))
    const plan = dayPlanner.proposeWeek(blocks, stored, dayCtx, { ...args, items })
    const bare = !args.items.length
    const asked = bare ? 'just your budgets' : 'just what you asked'
    const option = (name: string, line: string, ps: WeekPiece[]): StoredScenario => ({
      id: uid(),
      name,
      line,
      todayKey,
      places: ps.map((p) => ({
        title: p.title,
        tag: p.tag,
        dayOffset: plan.days.indexOf(p.dayKey),
        startMin: p.startMin,
        durationMin: p.endMin - p.startMin,
        durationStated: true,
        /* each piece is a block of its own: one of the same name that day
           (an evening float beside a morning piece) stays as it is */
        fresh: true,
      })),
      dayLoad: ps.reduce<Record<string, number>>(
        (m, p) => ({ ...m, [p.dayKey]: (m[p.dayKey] ?? 0) + p.endMin - p.startMin }),
        {}
      ),
      /* the ask itself, so a stale pick works the week out again */
      week: args,
    })
    const options: StoredScenario[] = []
    if (!args.only && plan.all.length)
      options.push(
        option(
          'your whole week',
          !bare
            ? "your days' rules, and what you asked around them"
            : plan.lines.length
              ? "your days' rules, and what your budgets ask around them"
              : "your days' rules",
          plan.all
        )
      )
    if (plan.asked.length && (args.only || plan.asked.length < plan.all.length))
      options.push(
        option(
          asked,
          bare
            ? 'only what your budgets ask, clear of your standing times'
            : 'only what you asked, clear of your standing times',
          plan.asked
        )
      )
    const live = options.filter((sc) => validateScenario(s.blocks, sc))
    /* a stale pick's lead: its "here is a fresh look" only before a picker */
    const opening = (t: string) => (t ? `${Cap(t)} ` : '')
    if (!live.length)
      return `${opening(lead.alone)}${plan.short.length ? plan.short.join(' ') : 'This week already holds what you asked, from today to Sunday.'}`
    const days = (ks: string[]) =>
      joinHuman(ks.map((k) => (k === todayKey ? 'today' : fmtDowLong(k))))
    const lineOf = (l: WeekLine) =>
      `• ${l.title} ${l.unit === 'count' ? `${l.got} session${l.got === 1 ? '' : 's'}` : spanText(l.got)}${l.days.length ? `: ${days(l.days)}` : ''}${l.long ? `, with ${spanText(l.long.endMin - l.long.startMin)} on ${fmtDowLong(l.long.dayKey)}` : ''}`
    const what = !args.only
      ? 'your week'
      : bare
        ? 'what your budgets still ask'
        : joinHuman(args.items.map((i) => i.title))
    const head =
      live.length > 1
        ? `${opening(lead.picker)}Here's ${what} from today to Sunday: your whole week, with each day's rules, or ${asked}. One tap places either.`
        : `${opening(lead.picker)}Here's ${what} from today to Sunday. One tap places it.`
    post([scenariosMsg([head, ...plan.lines.map(lineOf), ...plan.short].join('\n'), live)])
    return `${CHOICES_POSTED}: ${live.map((sc) => `"${sc.name}"`).join(' · ')}. END your turn here; the pick (or the user's own typed words) arrives as the next user message.`
  }

  /* one named object (#165) — see RemoveArgs. The body reads its pins through
     the same `opts` name, so nothing below this line moved. */
  /** " on friday": a series chip names its occurrence's weekday, which reads
      the same day whenever it is tapped this week; "" past the week, where a
      weekday reads another day (task 132, round 1) */
  const onWeekday = (key: string, todayKey: string) =>
    dayWord(key, todayKey) ? ` on ${fmtDowLong(key).toLowerCase()}` : ''

  function execRemove(args: RemoveArgs): string {
    const { query } = args
    const opts: { at?: string; all?: boolean; scope?: RecurScope; dayOffset?: number } = args
    const s = get()
    const todayKey = dayKey(new Date(s.nowMs))
    /* #62: a named day pins which occurrence; a time alone never reaches across days */
    const day = opts.dayOffset != null ? addDaysKey(todayKey, opts.dayOffset) : undefined
    /* #343: an explicit all sweeps every block by that name. Task 132: a scope
       word acts on the series' own id, so "the whole series" leaves a one-off
       of the same name where it is (below). */
    const scope = opts.scope
    let wholeSeries = !!opts.all
    /* a referent/positional sentinel points at ONE concrete block (#320): the
       clarifier owns absent/ambiguous, and a hit drops exactly that one (no
       at/all pinning). A plain title keeps resolveRemoval's own matching —
       start-time pins, whole-series sweeps, and the ask-which-one path. */
    let matches: Block[] = []
    let candidates: Block[] = []
    let doneProposal: Block[] = []
    const ref = resolveTarget(query, 'remove')
    if ('reply' in ref) return ref.reply
    if ('block' in ref) {
      // a tapped/last-touched done block is named explicitly → propose, not drop
      if (ref.block.status === 'done') doneProposal = [ref.block]
      else matches = [ref.block]
    } else {
      const resolve = (all: boolean) =>
        ({ remove: matches, candidates } = week.resolveRemoval(
          s.blocks,
          query,
          { at: opts.at, all, day },
          todayKey
        ))
      resolve(wholeSeries)
      /* a scope over blocks with no series among them ("all of them" after a
         list) keeps its old meaning: every block by that name. With a day or a
         time named, the scope speaks of that day's series member, so a one-off
         there stays where it is (task 132, round 1). */
      const pool0 = [...matches, ...candidates]
      if (scope === 'series' && pool0.length && !pool0.some((b) => b.recurringBlockId)) {
        if (day != null || opts.at)
          return (
            dayPlanner?.oneOffLine(baseOf(query), pool0[0], s.blocks, query, todayKey) ??
            'That one is a one-off, so everything stays as it is.'
          )
        wholeSeries = true
        resolve(true)
      }
      /* no OPEN target by that name — it may name DONE block(s). The cage lifts
         for explicit single-target intent (#334): propose a one-tap confirm
         rather than refusing ("mews are protected"). clear_blocks keeps the
         silent-collateral guard; this is the named-intent exception. */
      if (!matches.length && !candidates.length) {
        const atMin = opts.at ? parseTimeValue(opts.at) : null
        const r = week.findTarget(s.blocks, query, todayKey, { at: atMin, includeDone: true })
        const hits = r.status === 'ok' ? [r.block] : r.status === 'ambiguous' ? r.candidates : []
        doneProposal = hits.filter((b) => b.status === 'done' && (day == null || b.dayKey === day))
      }
    }
    if (doneProposal.length) return proposeDoneRemoval(baseOf(query), doneProposal, todayKey)
    /* #343 recurring-edit scope: the delete landed on ONE live series and the ask
       named no scope → offer this / following / series, rather than a per-
       occurrence time list or a silent single drop. An explicit scope/all skips
       it: 'following' splits, 'this' drops the next occurrence alone, and
       series/all fall through to the whole-series sweep below. */
    /* task 132: with a scope word, the series members of the pool decide, so a
       one-off of the same name is never the target */
    const pool = matches.length ? matches : candidates
    const seriesTarget = recurringSeriesTarget(
      scope ? pool.filter((b) => b.recurringBlockId) : pool
    )
    if (seriesTarget && !scope && !wholeSeries) {
      const base = baseOf(query)
      const at = fmtTime(seriesTarget.startMin)
      /* each chip names the occurrence's day, so the pick reaches this one */
      const on = onWeekday(seriesTarget.dayKey, todayKey)
      return offerRecurringScope(base, (sc) => `remove ${base}${on} at ${at} ${scopeWord(sc)}`)
    }
    if (seriesTarget && scope === 'following') return removeSeriesFollowing(seriesTarget, todayKey)
    if (seriesTarget && scope) {
      matches = [seriesTarget] // "just this one" = that occurrence alone; 'series' = its own series
      candidates = []
      if (scope === 'series') wholeSeries = true
    }
    /* an overnight event's two pieces are one thing to ask about, and the
       delete takes it whole (task 82): each event is named once */
    candidates = candidates.filter(
      (b, i) => !candidates.slice(0, i).some((a) => wholeEvents([a, b], [a]).blocks.includes(b))
    )
    if (!matches.length && candidates.length === 1) [matches, candidates] = [candidates, []]
    /* several share the title and nothing singled one out — name them with
       their times and ask, rather than dropping a block they didn't mean */
    if (!matches.length && candidates.length > 1) {
      const base = query.split('—')[0].trim()
      /* the question rides a chips message (#254) — the same structure the
         offer_choices tool posts, so the keyless floor gets clickable answers
         too. Each reply is a complete remove the parser (and any model) acts
         on; times dedupe because `at` pins by start minute — one chip removes
         exactly what typing that time would. ≤5 chips: 4 times + the sweep. */
      /* #62: when the SAME time repeats across days, a time-only chip would
         match every one of them again, so each block gets a chip that names
         its day ("remove lunch on thursday at 12:00"). Distinct times keep the
         time-only chips (each is already exact). A block past the day words
         (7+ days out) gets no chip, since its reply would land on the wrong day;
         the question text still names it. */
      /* #161: the chips name their DAY whenever the candidates span more than one
         — not only when a time repeats. The narrower rule left a question like
         "the 12:00, the 13:00, or the 13:20?" for three blocks on three days: one
         vocabulary with the day dropped, so the owner could answer but could not
         tell which block they were answering about. Naming the day in the chip
         keeps the question and the chips in one vocabulary AND keeps the day,
         which is what the bracketed form used to carry. */
      const spansDays = new Set(candidates.map((b) => b.dayKey)).size > 1
      const seen = new Set<string>()
      /* task 138: with a day named, each chip carries it, as the scope ask
         names its occurrence, so the pick reaches that day's block */
      const on = day == null ? '' : onWeekday(day, todayKey)
      /* each chip remembers the block it speaks for, so the question can be
         written in the chips' own words (#161) rather than in a second dialect */
      const chips = spansDays
        ? candidates
            .map((b) => ({ b, word: dayWord(b.dayKey, todayKey) }))
            .filter((x): x is { b: Block; word: string } => x.word != null)
            .slice(0, 4)
            .map(({ b, word }) => ({
              block: b,
              label: `${word} ${fmtTime(b.startMin)}`,
              reply: `remove ${base} ${word === 'today' || word === 'tomorrow' ? word : `on ${word}`} at ${fmtTime(b.startMin)}`,
            }))
        : candidates
            .filter((b) => {
              const t = fmtTime(b.startMin)
              if (seen.has(t)) return false
              seen.add(t)
              return true
            })
            .slice(0, 4)
            .map((b) => ({
              block: b,
              label: `the ${fmtTime(b.startMin)}`,
              reply: `remove ${base}${on}${on && ' at'} ${fmtTime(b.startMin)}`,
            }))
      const timeOptions = chips.map(({ label, reply }) => ({ label, reply }))
      /* #161: the question names each block in the WORDS OF ITS OWN CHIP, so the
         alternatives it offers are alternatives the owner can type back. It used
         to describe them ("the 12:00 (Wednesday 12:00–12:30)") while the chips
         read "tomorrow 12:00" — two vocabularies for one ask, and typing what the
         question printed resolved to nothing. Where two candidates share a start
         time the ask offered the same words twice, distinguished only by the
         bracket nobody would type.
         A candidate with no chip keeps the descriptive form: the chip list is
         capped and skips blocks past the day words, and the question naming every
         block is a guarantee older than this fix (#62). */
      const labelOf = new Map(chips.map((c) => [c.block.id, c.label]))
      const when = (b: Block) =>
        labelOf.get(b.id) ??
        `the ${fmtTime(b.startMin)} (${b.dayKey === todayKey ? '' : `${fmtDowLong(b.dayKey)} `}${fmtTime(b.startMin)}–${fmtTime(b.endMin)})`
      const list = candidates.map(when)
      const tail =
        list.length === 2
          ? `${list[0]} or ${list[1]}`
          : `${list.slice(0, -1).join(', ')}, or ${list[list.length - 1]}`
      /* #124: the line names the all-chip in its own words — "both" for two,
         "all of them" for three or more */
      const everyOne = candidates.length === 2 ? 'both' : 'all of them'
      /* task 138: the all chip takes exactly the blocks this ask names, by id
         (its preview), never a sweep by name */
      return postChoices(
        `${candidates.length} "${base}" blocks ahead — ${tail}? Tell me which, or say "${everyOne}" to drop them all.`,
        timeOptions,
        {
          id: REMOVE_NAMED,
          label: everyOne,
          reply: `remove ${base}: ${everyOne}`,
          preview: previewOf(
            todayKey,
            candidates.map((b) => ghostOf('remove', b))
          ),
        }
      )
    }
    /* #160: when a day was named and understood, the reply that explains the miss
       says so. Without it, "remove the gym on friday" with gyms on Wednesday and
       Thursday answers `I couldn't find "gym"` — wrong about the one thing the
       parser got right, and it reads as "you have no gym" to an owner looking at
       two of them. */
    if (!matches.length) {
      const w = dayWord(day ?? '', todayKey)
      const when = !day
        ? ' ahead'
        : w === 'today' || w === 'tomorrow'
          ? ` ${w}`
          : ` on ${fmtDowLong(day)}`
      return `I'm looking for "${query}"${when} to remove — say it the way it reads on the week?`
    }
    /* "drop all the gym sessions" (#159): an explicit all over a recurring block
       removes the WHOLE linked series (every open occurrence, past or ahead),
       not just the ahead substring matches — so the recurringBlockId drops with
       it and nothing is orphaned. A single delete (no `all`) stays a single
       occurrence: the rule and the rest of the series live on. */
    const removeSet = new Map<string, Block>()
    for (const m of matches) {
      const group = wholeSeries ? week.seriesOf(s.blocks, m) : [m]
      for (const b of group) removeSet.set(b.id, b)
    }
    return dropBlocks([...removeSet.values()], wholeSeries, todayKey)
  }

  function execAnalyze(dayOffset: number): string {
    const s = get()
    const todayKey = dayKey(new Date(s.nowMs))
    const key = addDaysKey(todayKey, dayOffset)
    const fromMin = key === todayKey ? minOfDay(new Date(s.nowMs)) : 0
    /* SEC 5: a calendar's event reads quoted, with its calendar (the model's read) */
    const shape = dayShape(s.blocks, key, fromMin, (b, t) => modelTitle(b, s.settings.calendars, t))
    const agg = aggregates(livedMemory(s), new Date(s.nowMs))
    const deepH = Math.round((week.plannedDeepMin(s.blocks, key) / 60) * 2) / 2
    const load =
      agg.realisticBestH != null && deepH > agg.realisticBestH * 1.2
        ? ` · planned deep work ${deepH}h vs realistic best ~${agg.realisticBestH}h — consider right-sizing`
        : ''
    const label = key === todayKey ? 'today' : fmtDowLong(key)
    return `Day shape (${label}, from ${fmtTime(fromMin)}): ${shape.lines.join(' · ')}${load}`
  }

  /* get_planning_context (PLANNER slice 3): priorities, the week's budget
     ledger, and each day's calendar load and fit — read-only like
     execAnalyze, no snapshot. The keyless "does today fit?" and "how is
     personal time this week?" read the same pure functions (`reply`). */
  function execPlanningContext(args: PlanningContextArgs): string {
    const s = get()
    const inp = {
      blocks: s.blocks,
      prefs: activePrefsFrom(s.memory, brainIsOn(s.settings) ? s.brainPrefs : null),
      todayKey: dayKey(new Date(s.nowMs)),
      hours: plannableOf(s.settings),
      /* today's fit measures the rest of the day, from now */
      nowMin: minOfDay(new Date(s.nowMs)),
      /* a taught time with a length counts on its days (task 100) */
      read: dayPlanner?.asPlannerPrefs,
    }
    const dayOffset = Math.min(13, Math.max(0, Math.round(args.dayOffset ?? 0)))
    if (args.reply === 'fit') return fitReply(inp, dayOffset)
    /* task 101: the week's answer rides the planner chunk */
    if (args.reply === 'week')
      return dayPlanner ? dayPlanner.weekFitReply(inp) : plannerReload('your week')
    if (args.reply === 'budgets') {
      /* task 102: a budget still short offers one tap that plans what the
         budgets ask; reading changes nothing */
      const read = budgetsReply(inp, args.about)
      const tap = budgetsTap(inp, args.about)
      return tap ? postChoices(read, [tap]) : read
    }
    const span = Math.min(7, Math.max(1, Math.round(args.span ?? 1)))
    return planningContextText(inp, dayOffset, span)
  }

  /* task 107: "why is X there?" — what placed the block, read-only: the
     reason it keeps, the steps that laid it, or the rule it sits by. A move
     of MEW's whose way back still applies but has left the screen is offered
     again on the answer, as a copy of its chip; one still on screen is
     named. "It" then points at the block explained. */
  function execExplain(ask: WhyAsk): string {
    const s = get()
    const now = new Date(s.nowMs)
    const todayKey = dayKey(now)
    const prefs = activePrefsFrom(s.memory, brainIsOn(s.settings) ? s.brainPrefs : null)
    const b = whyTarget(s.blocks, ask, todayKey, minOfDay(now), s.lastReferent?.blockId, prefs)
    if (!b) return whyMissing(ask.query)
    noteReferentId(b.id)
    const back =
      whyHolds(b) && b.why!.by === 'mew' && b.why!.act === 'moved'
        ? wayBackFor(s.chat, s.blocks, b, todayKey)
        : null
    const line = whyLine({ b, prefs, todayKey, back })
    if (!back || back.live) return line
    post([choicesMsg(line, [{ ...back.choice, picked: undefined }])])
    return `${CHOICES_POSTED}: ${line}`
  }

  /* list_blocks (#333): MEW's eyes on the calendar — the itemized, addressable
     readout analyze lacks. Read-only like execAnalyze: reads the live week and
     hands it to the pure formatter, mutating nothing and taking no snapshot. */
  /* one named object (#165) — see ListBlocksArgs */
  function execListBlocks(args: ListBlocksArgs): string {
    const { day, tag, forModel } = args
    const s = get()
    const todayKey = dayKey(new Date(s.nowMs))
    if (args.progress) return progressReadout(s.blocks, todayKey)
    if (args.next || args.at != null)
      return nextReadout(s.blocks, {
        todayKey,
        ...(day !== 'week' ? { dayKey: addDaysKey(todayKey, day) } : {}),
        nowMin: minOfDay(new Date(s.nowMs)),
        ...(args.at != null ? { atMin: args.at } : {}),
      })
    const dayKeys =
      day === 'week'
        ? Array.from({ length: 7 }, (_, i) => addDaysKey(todayKey, i))
        : [addDaysKey(todayKey, day)]
    return listReadout(s.blocks, {
      dayKeys,
      todayKey,
      tag,
      /* SEC 5: the model reads a calendar's event quoted, with its calendar; the
         keyless list shows titles as written */
      ...(forModel ? { title: (b: Block) => modelTitle(b, s.settings.calendars) } : {}),
    })
  }

  /* one named object (#165) — see FindSlotArgs */
  function execFindSlot(args: FindSlotArgs): string {
    const { durationMin, dayOffset, notBeforeMin, notAfterMin } = args
    const s = get()
    const todayKey = dayKey(new Date(s.nowMs))
    const key = addDaysKey(todayKey, dayOffset)
    const label = key === todayKey ? 'today' : fmtDowLong(key)
    const bufferMin = s.settings.meetingBufferMin ?? 0 // #302: shy of meeting edges
    const hours = plannableOf(s.settings) // #22: the day find_slot searches by default
    const floor = Math.max(
      notBeforeMin ?? hours.startMin,
      key === todayKey ? minOfDay(new Date(s.nowMs)) + 5 : 0
    )
    const ceil = notAfterMin ?? hours.endMin
    /* #22: the window a model will place at starts at a human time — the first
       free gap whose snapped start still holds the duration */
    const firstFit = (k: string, from: number, to: number): number | null => {
      for (const w of week.freeWindows(s.blocks, k, from, to, bufferMin)) {
        const at = snapStart(w.startMin, w.endMin - durationMin)
        if (at != null) return at
      }
      return null
    }
    const fit = firstFit(key, floor, ceil)
    if (fit != null) {
      return `Clear window ${label}: ${fmtTime(fit)}–${fmtTime(fit + durationMin)} (checked against every time-holding block${notAfterMin ? `, ends before ${fmtTime(ceil)}` : ''}).`
    }
    /* PLANNER slice 1: the asked span is held, so name where it CAN go — the
       best placement the tiers find, with what it costs, and the other option
       beside it. A stated ceiling is the owner's own limit, so it holds. */
    const { best, alternative } = placementsFor(
      s.blocks,
      { title: '', tag: 'private', durationMin },
      {
        dayKey: key,
        /* the owner's own floor travels to another day; the clock's stays today */
        ...(notBeforeMin != null ? { fromMin: notBeforeMin } : {}),
        ...(notAfterMin != null ? { untilMin: ceil } : {}),
      },
      {
        todayKey,
        nowMin: minOfDay(new Date(s.nowMs)) + 5, // the same lead the floor keeps
        hours,
        prefs: activePrefsFrom(s.memory, brainOn() ? brainPrefs : null),
        bufferMin,
      }
    )
    const span = `${label} from ${fmtTime(floor)}${notAfterMin ? ` to ${fmtTime(ceil)}` : ` inside your hours (${plannableLabel(hours)})`}`
    if (!best)
      return `${span.charAt(0).toUpperCase()}${span.slice(1)} and the week after it are held hour by hour, past your usual hours too — name a time and it lands there.`
    return `The longest gap ${span} is shorter than ${durationMin} min. Best place: ${placementLabel(best, todayKey)}${best.notes.length ? ` (${notesText(best.notes)})` : ''}.${alternative ? ` Other option: ${placementLabel(alternative, todayKey)}${alternative.notes.length ? ` (${notesText(alternative.notes)})` : ''}.` : ''}`
  }

  /* suggest_slots: hand the model the scoring oracle's ranked, conflict-free
     candidates (#80) so it places into vetted air. Read-only and keyless —
     scoreSlots scores deterministically; a brain only enriches later. */
  /* one named object (#165) — see SuggestSlotsArgs */
  function execSuggestSlots(args: SuggestSlotsArgs): string {
    const { title, tag, durationMin, dueMin } = args
    const window = args.window as TimeWindow | undefined
    const clean = title.trim()
    if (!clean) return 'name the task and I will rank where it fits best.'
    const s = get()
    const now = new Date(s.nowMs)
    const todayKey = dayKey(now)
    const hours = plannableOf(s.settings)
    const prefs = activePrefsFrom(s.memory, brainOn() ? brainPrefs : null)
    const q: SlotQuery = {
      title: clean,
      /* the tag the block will get, as the add path reads it (task 158) */
      tag: placeTag(clean, tag, prefs),
      durationMin,
      ...(dueMin != null ? { due: dueMin } : {}),
      ...(window ? { window } : {}),
    }
    const ranked = scoreSlots(
      s.blocks,
      q,
      todayKey,
      minOfDay(now),
      prefs,
      undefined, // weights: the default profile
      undefined, // horizonDays: the default week
      undefined, // mealBase: the circadian default (#298)
      s.settings.meetingBufferMin ?? 0, // #302: shy of external meetings
      hours // #22: candidates span the owner's plannable day
    )
    /* PLANNER slice 1: the tiers past a clean fit — tonight past the usual end,
       the nearest other day, time shared with own flexible work — so the answer
       always names a placement, and tonight's free air past the plannable end
       is named rather than read as held (#22) */
    const tiers = placementTiers(
      s.blocks,
      q,
      { dayKey: todayKey },
      {
        todayKey,
        nowMin: minOfDay(now),
        hours,
        prefs,
        bufferMin: s.settings.meetingBufferMin ?? 0,
      }
    )
    const tonight = ranked.some((c) => c.dayKey === todayKey) ? undefined : tiers[1][0]
    const tonightPart = tonight
      ? ` Tonight works too: ${fmtTime(tonight.startMin)}–${fmtTime(tonight.endMin)} (${notesText(tonight.notes)}).`
      : ''
    if (!ranked.length) {
      const [first, second] = tiers.flat()
      const named = (p: Placement) =>
        `${placementLabel(p, todayKey)}${p.notes.length ? ` (${notesText(p.notes)})` : ''}`
      if (!first)
        return `Your week is held hour by hour${dueMin != null ? ' up to its deadline today' : ''}, past your usual hours too — name a time and "${clean}" lands there.`
      return `The longest gap in your hours (${plannableLabel(hours)})${dueMin != null ? ' before its deadline today' : ' this week'} is shorter than the ${durationMin} min "${clean}" needs. Best place: ${named(first)}.${second ? ` Other option: ${named(second)}. Place the first unless the user wants the other.` : ' Place it there unless the user names another time.'}`
    }
    const label = (k: string) =>
      k === todayKey ? 'today' : k === addDaysKey(todayKey, 1) ? 'tomorrow' : fmtDowLong(k)
    const shown = ranked.slice(0, 4)
    /* PLANNER 5: what a planner rule says about a slot rides beside its reason */
    const top = shown.map(
      (c) =>
        `${label(c.dayKey)} ${fmtTime(c.startMin)}–${fmtTime(c.endMin)} (${c.why}${c.notes?.length ? `; ${notesText(c.notes)}` : ''})`
    )
    /* #22: an evening slot ranks low by design, so tomorrow can fill the list —
       when tonight still has room, say so, or the model reads it as held */
    const evening = shown.some((c) => c.dayKey === todayKey)
      ? undefined
      : ranked.find((c) => c.dayKey === todayKey && c.endMin > eveningStartOf(hours))
    const eveningPart = evening
      ? ` Tonight is open too: ${fmtTime(evening.startMin)}–${fmtTime(evening.endMin)}.`
      : ''
    return `Best slots for "${clean}", highest first: ${joinHuman(top)}. Place the first unless the user wants another.${eveningPart}${tonightPart}`
  }

  /** Task 94, B7: two blocks trade times in one step. Calendar blocks become
      MEW's own copies, as a move makes them; the sources stay on the calendar. */
  function execSwap(args: SwapArgs): string {
    if (
      args.orCapture &&
      captureInstead({ query: args.first, orCapture: args.orCapture }) &&
      captureInstead({ query: args.second, orCapture: args.orCapture })
    )
      return execCapture(args.orCapture)
    const first = resolvePrecise(
      args.first,
      'move',
      args.firstAt,
      false,
      (b) => `swap ${baseOf(args.first)} at ${fmtTime(b.startMin)} and ${args.second}`
    )
    if ('reply' in first) return first.reply
    const second = resolvePrecise(
      args.second,
      'move',
      args.secondAt,
      false,
      (b) => `swap ${args.first} and ${baseOf(args.second)} at ${fmtTime(b.startMin)}`
    )
    if ('reply' in second) return second.reply
    const a = first.block
    const b = second.block
    if (a.id === b.id) return `${a.title.split('—')[0].trim()} already has one time, so it stays.`
    const repeated = [a, b].find((x) => {
      const membership = week.seriesMembership(get().blocks, x)
      return membership && membership.count > 1
    })
    if (repeated && !args.scope) {
      const firstAt = args.firstAt ? ` at ${args.firstAt}` : ''
      const secondAt = args.secondAt ? ` at ${args.secondAt}` : ''
      return postChoices(`${baseOf(repeated.title)} repeats — swap just this occurrence?`, [
        {
          label: 'just this one',
          reply: `swap ${args.first}${firstAt} and ${args.second}${secondAt} just this one`,
        },
      ])
    }
    const aLength = a.endMin - a.startMin
    const bLength = b.endMin - b.startMin
    const owned = [a, b].filter((x) => x.external)
    const moved = get().blocks.map((x) =>
      x.id === a.id
        ? {
            ...week.onDay(ownCopy(x), b.dayKey),
            dayKey: b.dayKey,
            startMin: b.startMin,
            endMin: b.startMin + aLength,
          }
        : x.id === b.id
          ? {
              ...week.onDay(ownCopy(x), a.dayKey),
              dayKey: a.dayKey,
              startMin: a.startMin,
              endMin: a.startMin + bLength,
            }
          : x
    )
    setBlocks(moved)
    clearReferent()
    if (owned.length) dismissExternal(owned)
    const prefs = activePrefsFrom(get().memory, brainOn() ? brainPrefs : null)
    const clashes = [
      ...week.conflictsWith(moved, b.dayKey, b.startMin, b.startMin + aLength, a.id, prefs),
      ...week.conflictsWith(moved, a.dayKey, a.startMin, a.startMin + bLength, b.id, prefs),
    ].filter((x, i, all) => all.findIndex((other) => other.id === x.id) === i)
    const todayKey = dayKey(new Date(get().nowMs))
    return `Swapped ${a.title} and ${b.title} — ${a.title} is ${dayName(b.dayKey, todayKey)} at ${fmtTime(b.startMin)}, ${b.title} is ${dayName(a.dayKey, todayKey)} at ${fmtTime(a.startMin)}. Each keeps its own length${clashNote(clashes, prefs)}. "undo that" puts them back.`
  }

  /** Task 94, B9: the last nudge's kind is declined in memory. Existing undo
      drops that event, so the same filter opens the kind again. */
  function execSilence(): string {
    const last = get().chat.findLast((m) => m.role === 'mew' || m.role === 'nudge')
    if (last?.role !== 'nudge' || !last.nudgeType || !NUDGES.some((n) => n.id === last.nudgeType))
      return 'A new suggestion will name its kind; say "stop suggesting that" after it and I\'ll keep that kind quiet.'
    const type = last.nudgeType
    const label = last.nudgeLabel ?? type
    logMemory({
      kind: 'nudge_mute',
      dayKey: dayKey(new Date(get().nowMs)),
      nudgeType: type,
    })
    return `${label.charAt(0).toUpperCase()}${label.slice(1)} stays quiet. "undo that" brings it back.`
  }

  function execClear(scope: import('../domain/types').ClearScope): string {
    const s = get()
    const todayKey = dayKey(new Date(s.nowMs))
    /* the day-window this scope covers — the broom's reach, one rule in domain/
       shared with the option preview; open/done is decided on top of it */
    const inDayScope = (b: Block) => week.inClearDays(b, scope, todayKey)
    const removed = week.clearSweep(s.blocks, scope, todayKey)
    const sweptIds = new Set(removed.map((b) => b.id))
    const inScope = (b: Block) => sweptIds.has(b.id)
    /* the mews the broom keeps (the silent-collateral guard holds): never swept,
       but no longer walled off — surfaced as a selectable removal offer (#334) */
    const doneInScope = s.blocks.filter((b) => b.status === 'done' && !b.external && inDayScope(b))
    if (!removed.length && !doneInScope.length) {
      if (scope === 'morning') return 'This morning is already a blank page.'
      if (scope === 'afternoon') return 'This afternoon is already a blank page.'
      return `${scope === 'upcoming' ? 'Everything ahead' : scope === 'week' ? 'The week' : `${scope.charAt(0).toUpperCase()}${scope.slice(1)}`} is already a blank page.`
    }
    /* task 81: a series this clear leaves with nothing open from today on is
       over, so its rule ends on its last block left (endSeries), and the fill
       never grows it back, even after a long absence. A clear of today or of
       the week leaves a series going. */
    const left = s.blocks.filter((b) => !inScope(b))
    const ended = removed.filter(
      (r) =>
        r.recurringBlockId &&
        !left.some(
          (b) =>
            b.recurringBlockId === r.recurringBlockId && b.status === 'open' && b.dayKey >= todayKey
        )
    )
    const kept = endSeries(left, ended)
    const keptExternal = s.blocks.filter(
      (b) => b.external && b.status === 'open' && b.dayKey >= todayKey
    ).length
    if (removed.length) {
      set({ blocks: kept })
      persistBlocks(kept)
    }
    const scopeLabel =
      scope === 'morning'
        ? 'this morning'
        : scope === 'afternoon'
          ? 'this afternoon'
          : scope === 'today'
            ? 'today'
            : scope === 'tomorrow'
              ? 'tomorrow'
              : scope === 'week'
                ? 'this week'
                : 'ahead'
    /* a deliberate blank page is a temporal landmark — offer the fresh start.
       Surface any kept mews as selectable removals too, so "clear my evening"
       that hit three done blocks proposes them instead of walling them off. */
    setTimeout(() => {
      if (removed.length) fireEventNudges({ justCleared: { scope, count: removed.length } })
      if (doneInScope.length) proposeDoneRemoval(`${scopeLabel} done`, doneInScope, todayKey)
    }, 0)
    if (!removed.length)
      return `Everything open ${scopeLabel} is already clear, and ${spell(doneInScope.length)} completed block${doneInScope.length === 1 ? ' sits' : 's sit'} there. They're mews, so they stay by default; I've offered them for removal if you want the slate truly blank.`
    return `Cleared — ${removed.length} open block${removed.length === 1 ? '' : 's'} ${scopeLabel} removed. Your mews stay counted${keptExternal ? `, and ${keptExternal} synced calendar event${keptExternal === 1 ? '' : 's'} stay (they live in your calendar)` : ''}${doneInScope.length ? `. ${spell(doneInScope.length)} completed block${doneInScope.length === 1 ? '' : 's'} stayed — I've offered ${doneInScope.length === 1 ? 'it' : 'them'} for removal if you want` : ''}. A blank page — say the word and we'll shape it.`
  }

  /* undo_last_action (#162): reverse the turn's most recent mutating tool by
     restoring the pre-call snapshot. Read-only when nothing has changed this
     exchange. Diffs snapshot↔live to (a) describe what came back in MEW's voice
     and (b) drive storage: blocks the call ADDED are deleted, everything from
     the snapshot is re-put (so a remove/clear/move/edit is reversed too), and
     memory events the call logged (completed, drift, a stated preference) are
     cleared. Chat is untouched — the reply about the undone action stays as
     context. The snapshot is consumed: a second "undo that" with nothing new
     finds none and says so (one step back, not a history rewind). */
  /** Task 88 review Y2: an undo that checks a block off again, or opens it
      again, says so on the brain's day page, as the day went: "completed"
      after a "reopened" the brain heard, "reopened" after a "completed" it
      heard. A reopen still owed to the brain leaves the owed list instead,
      since the brain never heard it. */
  function undoOnDayPage(back: Block[], live: Map<string, Block>, memoryBefore: MemoryEvent[]) {
    const nowMs = nowFn()
    const atMin = minOfDay(new Date(nowMs))
    for (const b of back) {
      const was = live.get(b.id)!
      if (b.status === was.status) continue
      if (b.status === 'done') {
        const owed = get().settings.brainEventsOwed ?? []
        const mine = owed.find(
          (o) =>
            o.kind === 'reopened' &&
            o.title === b.title &&
            o.dayKey === b.dayKey &&
            o.startMin === b.startMin
        )
        if (mine) setOwed(owed.filter((o) => o !== mine))
        else if (brainOffered(completionOf(get().memory, b)))
          ingestBlockEvent(b, 'completed', atMin, nowMs, true)
      } else if (was.status === 'done' && brainOffered(completionOf(memoryBefore, was)))
        ingestBlockEvent(b, 'reopened', atMin, nowMs, true)
    }
  }

  function execUndo(): string {
    const snap = ctx.preMutationSnapshot
    /* M10: with no change of the owner's own pending, the brain's adoption
       just before is the step "undo that" takes back */
    if (!snap && ctx.adoptionBack && ctx.adoptionBack.age <= 1) return undoAdoption()
    if (!snap)
      return `undo reaches the change from your message just before this one, and everything on the week stays as it stands — name what to put back and I'll move it directly.`
    /* a snapshot with no mark of the week its change left can't be checked:
       fail closed rather than restore blind (#130 review) */
    if (!ctx.undoLeft) {
      ctx.preMutationSnapshot = null
      return `undo reaches the change from your message just before this one, and everything on the week stays as it stands — name what to put back and I'll move it directly.`
    }
    const left = ctx.undoLeft
    const since = changedSince(left)
    if (since.length) {
      /* #130: restoring the snapshot would sweep these back too — decline, change nothing */
      ctx.preMutationSnapshot = null
      ctx.undoLeft = null
      const named = since.length > 2 ? [...since.slice(0, 2), 'more'] : since
      return `something else changed since (${joinHuman(named)}), so that change stays; tell me what to put back and I'll do it directly.`
    }
    const s = get()

    const snapBlockIds = new Set(snap.blocks.map((b) => b.id))
    const liveBlockById = new Map(s.blocks.map((b) => [b.id, b]))
    const added = s.blocks.filter((b) => !snapBlockIds.has(b.id)) // placed this call → drop
    const removed = snap.blocks.filter((b) => !liveBlockById.has(b.id)) // deleted/cleared → bring back
    const changed = snap.blocks.filter((b) => {
      const live = liveBlockById.get(b.id)
      return live && live !== b // moved/edited (object replaced) → put back
    })
    const addedCaptureIds = s.captures
      .filter((c) => !snap.captures.some((p) => p.id === c.id))
      .map((c) => c.id)
    /* task 78 (M2): memory goes back only where this step changed it, read
       from the memory the step left (its mark) against the snapshot. A rule
       saved in the console, another device's merged day, a nudge's outcome or
       the overnight fold written since all stay (m6: the fold's summary is
       counted once). */
    const snapMem = new Map(snap.memory.map((e) => [e.id, e]))
    const leftMem = new Map(left.memory.map((e) => [e.id, e]))
    const liveMem = new Map(s.memory.map((e) => [e.id, e]))
    const stepRows = left.memory.filter((e) => !snapMem.has(e.id)) // this step logged them
    const droppedMemIds = stepRows.map((e) => e.id).filter((id) => liveMem.has(id))
    /* events the step DELETED (a done-block removal drops its completion, #334)
       or changed come back as they stood, and are re-put, not just restored in
       state — else undo brings the mew back on screen but a reload loses it */
    const restoredMem = snap.memory.filter((e) => leftMem.get(e.id) !== e)
    const restoredIds = new Set(restoredMem.map((e) => e.id))
    const droppedIds = new Set(droppedMemIds)
    /* the snapshot's rows keep their order, and each row written since goes
       where a reload puts it, as an adoption slots it in (memory loads in ts
       order): the rulebook takes the last row per rule, so a row written
       since with an older moment (another device's edit, adopted) stays
       behind this device's newer one, on screen as after a reload */
    const memoryBack = snap.memory.flatMap((e) =>
      restoredIds.has(e.id) ? [e] : liveMem.has(e.id) ? [liveMem.get(e.id)!] : []
    )
    for (const e of s.memory)
      if (!snapMem.has(e.id) && !droppedIds.has(e.id)) {
        let at = memoryBack.length
        while (at > 0 && memoryBack[at - 1].ts > e.ts) at--
        memoryBack.splice(at, 0, e)
      }
    /* a "start my day at" tap: the start it moved comes back (task 100) */
    const hours = plannableOf(s.settings)
    const startBack =
      snap.startMin != null && snap.startMin !== hours.startMin ? snap.startMin : null
    if (startBack != null)
      get().updateSettings({ plannableHours: { ...hours, startMin: startBack } })

    if (
      startBack == null &&
      !added.length &&
      !removed.length &&
      !changed.length &&
      !addedCaptureIds.length &&
      !droppedMemIds.length &&
      !restoredMem.length
    ) {
      ctx.preMutationSnapshot = null
      return `the week is as it was — the last step left it unchanged.`
    }

    /* restore the live state in one pass, then mirror to storage. nowMs ticks
       with the change so liveNow/the dial reflect the rollback this frame. */
    set({ blocks: snap.blocks, captures: snap.captures, memory: memoryBack, nowMs: nowFn() })
    persistBlocks(snap.blocks)
    /* slice 1b: a calendar event the owner moved became MEW's own copy and its
       source was tombstoned; undo brings the event back, so the next sync keeps
       reading it from the calendar again */
    liftTombstones([
      ...snap.blocks.flatMap((b) => linkKeys(b.external)),
      /* a deleted overnight event comes back whole: both pieces (task 82) */
      ...wholeEvents(snap.blocks, removed).keys,
    ])
    if (snap.captures.length) persistCaptures(snap.captures)
    persistDeleteCaptures(addedCaptureIds)
    /* a when-&-where offer for a capture the undo took back is withdrawn */
    for (const m of get().chat)
      if (
        m.nudgeType === 'when-where' &&
        !m.resolved &&
        addedCaptureIds.includes(String(m.payload?.captureId))
      )
        resolveNudge(m.id, 'taken back with the undo')
    /* task 88 browser walk, finding A, as ruled: a Done the undo took back settles that Done's offers */
    for (const b of changed)
      if (b.status === 'open' && liveBlockById.get(b.id)?.status === 'done') retireDoneOffers(b)
    persistDeleteMemory(droppedMemIds)
    if (restoredMem.length) persistMemory(restoredMem) // bring back a deleted completion event (#334)
    undoOnDayPage(changed, liveBlockById, s.memory)
    /* a reversed `remember` must leave the standing rulebook as it was — the
       local memory event is already gone above. With brain records on, the
       outbox carries that to the brain; with the switch off, the brain holds
       the mirror's copy, so the undo puts it back too (undoOffMirror). */
    const touched = new Map<string, Pick<PrefPayload, 'kind' | 'match'>>()
    for (const e of [...stepRows, ...restoredMem])
      if ((e.kind === 'preference' || e.kind === 'forgotten_pref') && e.pref)
        touched.set(prefKey(e.pref), e.pref)
    /* the learned rules the step confirmed: the only learned-rule change
       that reaches the brain with the switch off */
    const rules = new Set(
      stepRows.flatMap((e) => (e.kind === 'learned_rule' && e.rule ? [e.rule.match] : []))
    )
    if ((touched.size || rules.size) && brainOn() && !brainRecordsOn())
      undoOffMirror(snap, touched, rules)
    else if (droppedMemIds.length) refreshBrainPrefs()

    /* one step back; a second undo finds nothing new, except after offer taps
       in a row, whose earlier taps come back newest first (SEC 3, B1) */
    const earlier = ctx.offerUndo.pop()
    ctx.preMutationSnapshot = earlier?.snap ?? null
    ctx.undoLeft = earlier?.left ?? null
    if (earlier) ctx.snapshotHolds = true
    else ctx.snapFromOffer = false
    /* the change undone came from a proposal's side chip: its chips come back,
       whichever earlier offer tap the pop above brought back */
    if (snap.chipsFrom) chipsBack(snap.chipsFrom)
    /* the life lines the step made are taken back with it (5824 a): their way
       back lasts no longer, so this "undo that" leaves it at rest */
    if (snap.lifeLines?.length) {
      const ids = new Set(snap.lifeLines)
      const rested = get()
        .chat.filter((m) => ids.has(m.id) && m.choices)
        .map((m) => ({ ...m, choices: m.choices!.map((c) => ({ ...c, lasting: false })) }))
      const byId = new Map(rested.map((m) => [m.id, m]))
      set((st) => ({ chat: st.chat.map((m) => byId.get(m.id) ?? m) }))
      persistChat(rested)
    }

    /* describe what came back, in MEW's voice — the model confirms from this */
    const base = (b: Block) => b.title.split('—')[0].trim()
    const parts: string[] = []
    if (added.length)
      parts.push(
        `took back ${added.length === 1 ? `the ${base(added[0])} block` : `the ${spell(added.length)} blocks`} I'd just placed`
      )
    if (removed.length)
      parts.push(
        `brought back ${removed.length === 1 ? base(removed[0]) : `${spell(removed.length)} blocks`}`
      )
    /* #149: name what actually came back. `changed` is object identity, so read
       the fields: only a block whose day or time moved is "back where it was",
       and a retag, a resize or a rename each get their own words instead of a
       sentence describing a move that never happened. A block that changed in
       several ways takes the largest fact — where it sits — and anything else
       that differs falls back to "as it was", which is true of every field. */
    const kindOf = (b: Block): 'moved' | 'length' | 'name' | 'tag' | 'open' | 'done' | 'other' => {
      const live = liveBlockById.get(b.id)!
      if (b.dayKey !== live.dayKey || b.startMin !== live.startMin) return 'moved'
      if (b.endMin !== live.endMin) return 'length'
      if (b.title !== live.title) return 'name'
      if (b.tag !== live.tag) return 'tag'
      /* task 88 review Y5: a checkbox or "Open again" taken back */
      if (b.status !== live.status && (b.status === 'open' || b.status === 'done')) return b.status
      return 'other'
    }
    const back = <T>(xs: T[], one: (x: T) => string, many: (n: number) => string) =>
      xs.length ? [xs.length === 1 ? one(xs[0]) : many(xs.length)] : []
    const by = (k: ReturnType<typeof kindOf>) => changed.filter((b) => kindOf(b) === k)
    /* task 105 round 1: a few moved blocks with names of their own are named
       (undoing a put-back: "put Q3 deck v2 and paperwork back where they
       were"); a run of one series, or a longer list, keeps the count */
    const movedBack = by('moved')
    const movedNames = [...new Set(movedBack.map(base))]
    const namesFit = movedNames.length === movedBack.length && movedBack.length <= 3
    parts.push(
      ...back(
        movedBack,
        (b) => `put ${base(b)} back where it was`,
        (n) =>
          namesFit
            ? `put ${andList(movedNames)} back where they were`
            : `put ${spell(n)} blocks back where they were`
      ),
      ...back(
        by('length'),
        (b) => `put ${base(b)} back to its old length`,
        (n) => `put ${spell(n)} blocks back to their old lengths`
      ),
      ...back(
        by('name'),
        (b) => `called it ${base(b)} again`,
        (n) => `put ${spell(n)} names back`
      ),
      ...back(
        by('tag'),
        (b) => `put ${base(b)} back to ${b.tag}`,
        (n) => `put ${spell(n)} tags back`
      ),
      /* review item Y5: say what was taken back (the checkbox) and what
         stays (the block's time, which a status-only change leaves alone) */
      ...back(
        by('open'),
        (b) => `${base(b)} is open again, still at ${fmtTime(b.startMin)}`,
        (n) => `${spell(n)} blocks are open again, each still at its time`
      ),
      ...back(
        by('done'),
        (b) => `${base(b)} is done again, still at ${fmtTime(b.startMin)}`,
        (n) => `${spell(n)} blocks are done again, each still at its time`
      ),
      ...back(
        by('other'),
        (b) => `put ${base(b)} back as it was`,
        (n) => `put ${spell(n)} blocks back as they were`
      )
    )
    if (addedCaptureIds.length) parts.push(`cleared the note I'd jotted`)
    if (startBack != null) parts.push(`your day begins at ${fmtTime(startBack)} again`)
    /* #176: a standing rule has NO BLOCK, so every clause above passed it by and
       the sentence came out `Undone — .` — the #149 class on the one kind #149
       did not cover. Only `preference` earns a clause: an ordinary undo also
       drops drift and completion notes, and naming those would put a rule
       sentence on every undo that never touched one.
       BOTH DIRECTIONS ARE NOW REACHABLE AND BOTH ARE PINNED. When this was
       written only the dropped one was: `remember` snapshotted for undo and
       `forgetStandingPref` did not, so a forgotten rule could not be undone at
       all, and this comment said so rather than letting the restore branch read
       as tested. #158 gave forget its snapshot — the owner's condition is "undo
       allowed for EVERY action", and forgetting is one — which is what reaches
       the restore clause. See forget-undoable.test.ts. */
    const ruleName = (e: MemoryEvent) => e.pref?.match ?? 'that'
    /* a rule MEW worked out for itself is named the way the console names it —
       "what I've picked up" — so the receipt cannot be read as the other kind of
       rule, the kind the owner told MEW. Two buttons say "forget" and #182 is
       what happens when their two halves are confused; the words keep them
       apart. A `dismissed_rule` tombstone still earns no clause: it is
       machinery, not something the owner did. */
    const pickedName = (e: MemoryEvent) => e.rule?.match ?? 'that'
    const droppedSet = new Set(droppedMemIds)
    /* one clause per RULE, not per event (PLANNER slice 2): a priority
       re-ranked twice holds three events, and forgetting it drops all three,
       so undo brings back one rule. A rule that stood before the step and
       stands after it was CHANGED, not added: a reorder, or the ranks closing
       up after a forget, is put back as it was. */
    const oneEach = (xs: MemoryEvent[]) => {
      const seen = new Set<string>()
      return xs.filter((e) => {
        const key = e.pref ? prefKey(e.pref) : e.id
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
    }
    const stoodBefore = new Set(
      snap.memory.flatMap((e) => (e.kind === 'preference' && e.pref ? [prefKey(e.pref)] : []))
    )
    const droppedPrefs = oneEach(
      s.memory.filter((e) => droppedSet.has(e.id) && e.kind === 'preference')
    )
    const wasChange = (e: MemoryEvent) => !!e.pref && stoodBefore.has(prefKey(e.pref))
    parts.push(
      ...back(
        droppedPrefs.filter((e) => !wasChange(e)),
        (e) => `took back the rule about ${ruleName(e)}`,
        (n) => `took back ${spell(n)} rules`
      ),
      ...back(
        oneEach(restoredMem.filter((e) => e.kind === 'preference')),
        (e) => `brought back the rule about ${ruleName(e)}`,
        (n) => `brought back ${spell(n)} rules`
      ),
      ...back(
        droppedPrefs.filter(wasChange),
        (e) => `put the rule about ${ruleName(e)} back as it was`,
        (n) => `put ${spell(n)} rules back as they were`
      ),
      ...back(
        s.memory.filter((e) => droppedSet.has(e.id) && e.kind === 'learned_rule'),
        (e) => `took back what I'd picked up about ${pickedName(e)}`,
        (n) => `took back ${spell(n)} things I'd picked up`
      ),
      ...back(
        restoredMem.filter((e) => e.kind === 'learned_rule'),
        (e) => `brought back what I'd picked up about ${pickedName(e)}`,
        (n) => `brought back ${spell(n)} things I'd picked up`
      )
    )
    /* NOW REACHABLE AND PINNED — the label on this line has changed, and the
       change is the point. #176 added it as INSURANCE and said so, because no
       product path reached it: every undoable action either moved a block or was
       a preference with a clause of its own. #158's forget-undo made one.
       The path: with the brain ON, forgetting a rule THIS DEVICE NEVER STORED
       deletes nothing locally, so undo restores no preference and the only thing
       it drops is the tombstone — which earns no clause, correctly, because a
       tombstone is machinery rather than something the owner did. `parts` comes
       out empty and this line is what answers. See forget-undoable.test.ts;
       removing this line now fails that pin.
       A terse true sentence beats a fluent empty one. */
    if (!parts.length) return 'Undone.'
    return `Undone — ${joinHuman(parts)}.`
  }

  /** A side chip on a proposal taken back by "undo that" (4689): the "undo
      that" is a newer message, so the proposal's chips rest; they come back as
      one message after the reply, the undone chip among them, while the
      proposal's own shape is still untaken. */
  function chipsBack(from: { msgId: string; chipId: string }) {
    const s = get()
    const m = s.chat.find((x) => x.id === from.msgId)
    if (!m?.choices?.length || choicePicked(m)) return
    const choices = m.choices
      .filter((c) => !c.picked || c.id === from.chipId)
      .map((c) => ({ ...c, picked: false }))
    const todayKey = dayKey(new Date(s.nowMs))
    const word = dayName(dayOfChoices(choices, todayKey), todayKey)
    const msg = choicesMsg(`${Cap(word)}'s shapes are one tap away again.`, choices)
    if (ctx.turnInFlight) ctx.pendingAltMsgs.push(msg)
    else queueMicrotask(() => post([msg]))
  }

  return {
    execAnalyze,
    execExplain,
    execBatch,
    execCapture,
    execClear,
    execComplete,
    execDuplicate,
    execEdit,
    execFindSlot,
    execForget,
    execGiveRoom,
    execListBlocks,
    execMerge,
    execMove,
    execOfferChoices,
    execPlan,
    execPlanningContext,
    execProposeDay,
    execProposeScenarios,
    execProposeWeek,
    execQueryBrain,
    execQueryBrainForModel,
    execRelativeMove,
    execRemember,
    execRememberAll,
    execRuleToTodo,
    execRemove,
    execReorderPriorities,
    execResize,
    execSilence,
    execSplit,
    execSuggestSlots,
    execSwap,
    execUncomplete,
    execUndo,
  }
}

/** what createExecutors hands back: the 31 executors, once the chunk is in */
export type Executors = ReturnType<typeof createExecutors>
