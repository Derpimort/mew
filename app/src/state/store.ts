/* The one store. UI subscribes here; domain stays pure; adapters do I/O.
   Anything about "now" is derived via domain/liveNow on each tick — never stored. */

import { useMemo } from 'react'
import { create } from 'zustand'
import {
  type Block,
  type Capture,
  type ChatChoice,
  type ChatMessage,
  type ConnectedCalendar,
  DEFAULT_PLANNABLE_HOURS,
  DEFAULT_SETTINGS,
  type MemoryEvent,
  type NudgeAction,
  type NudgeId,
  type PlannableHours,
  type PrefKind,
  type PrefPayload,
  type Settings,
  type SourceRef,
  type StoredScenario,
  type Tag,
  type ToolCardState,
  type VisibleTag,
} from '../domain/types'
import { TOOL_ERROR_NOTE, toolCardLabel } from '../domain/toolCard'
import {
  detectRescues,
  rescueKey,
  rescueLine,
  rescueOptions,
  withinDayWords,
} from '../domain/rescue'
import {
  addDaysKey,
  comingWeekKey,
  dayKey,
  dayInWords,
  dayWord,
  fmtDowLong,
  fmtLongDate,
  fmtShortDate,
  fmtShortDateFrom,
  fmtTime,
  fromDayKey,
  inQuietHours,
  minOfDay,
  snapStart,
  spell,
  spentFor,
  uid,
  weekKey,
  weekKeys,
} from '../domain/time'
import { rangeDayKeys, rangeStartLabel, readRange, stripRangePhrase } from '../domain/timeRange'
import * as week from '../domain/week'
import { lifeNames, livedEvents, placeTag, relabelLife } from '../domain/lifeTag'
import { nextPartTitle, splitGeometry, SPLIT_MIN_PIECE } from '../domain/split'
import {
  batchActsNow,
  batchToken,
  planBatch,
  type BatchOp,
  type BatchScope,
  type BatchSelector,
  type BatchSkip,
} from '../domain/batch'
import {
  searchIndex,
  searchIndexed,
  type SearchHit,
  type SearchIndex,
  type SearchKind,
} from '../domain/search'
import {
  describeRrule,
  expandRrule,
  RRULE_DEFAULT_WEEKS,
  splitSeriesFrom,
} from '../domain/recurrence'
import { fillSeries } from '../domain/seriesFill'
import { liveNow } from '../domain/liveNow'
import {
  aggregates,
  consolidate,
  interruptionsLastHour,
  isDayEvent,
  isoWeekKey,
} from '../domain/memory'
import {
  computeInsights,
  dayLoadAssessment,
  dayLoadFiredKey,
  dayThroughputMin,
  estimateFactorByTag,
  ESTIMATE_FIRED_KEY,
  ESTIMATE_PAD_FLOOR,
  normTitle,
  padDuration,
  proposeKinderPlan,
  taskDurations,
  trimMove,
  type TaskDuration,
} from '../domain/insights'
import { consoleSummary, memoryConsole } from '../domain/console'
import { isRollCandidate, weeklyReview, type WeeklyReview } from '../domain/review'
import { composeReviewOffer, shouldOfferReview } from '../domain/nudges/review'
import { pixieInputs } from '../domain/pixie'
import { dayShape } from '../domain/dayShape'
import { listReadout } from '../domain/listing'
import { modelTitle, ownCopy, relink, wordsFrom } from '../domain/outsideText'
import {
  aboutEvent,
  brainMarkOf,
  carrying,
  markOf,
  modelCopy,
  outsideOf,
  ruleRead,
  threadCopy,
  titled,
  type Outside,
} from '../domain/modelCopy'
import { bareName } from '../domain/blockNames'
import { quoted } from '../domain/quoted'
import {
  moveBlockedBy,
  restInsertion,
  scoreSlots,
  type SlotQuery,
  type TimeWindow,
} from '../domain/scheduler'
import { eveningStartOf, ownPassDay, plannableLabel, plannableOf } from '../domain/plannable'
import { correctMeal, mealClassOf, mealWindowNote } from '../domain/sustenance'
import { CAPTURE_NUDGE_NOTE, DRIFT_OFFER_NOTE } from '../adapters/model/modelNotes'
import { keyless } from '../adapters/model/keylessChunk'
import {
  buildCtx,
  dayEndOf,
  evaluateEvent,
  evaluateTick,
  recordFired,
  type EngineState,
} from '../domain/nudges/engine'
import {
  closeLoopOffer,
  NUDGES,
  slotDayWord,
  starterChips,
  type NudgeInstance,
} from '../domain/nudges/library'
import { coalesceNudges } from '../domain/nudges/queue'
import { carrySlot, settleQueued, starterSlot } from '../domain/nudges/morning'
import {
  createDexieStorage,
  createSeatStore,
  type SeatStore,
  type StoragePort,
} from '../adapters/storage'
import {
  brainRecordsOn,
  brainRecordsStatus,
  brainRecordsWanted,
  createBrainSync,
  mergedSlice,
  setBrainRecords,
  type BrainAdoption,
  type BrainMove,
  type DaySlice,
  type LedgerTimes,
} from './brainSync'
import type { BrainPage, BrainPort } from '../adapters/brain/types'
import type { StateRef } from '../domain/memorySync'
import type { BrainSyncStore, ChatDigest, KeptRule } from '../adapters/brain/syncStore'
import {
  LEGACY_DIGESTS_MARKER,
  backupOf,
  restoredSettings,
  stripSecrets,
  type ImportReport,
  type RestoreAside,
} from '../adapters/storage-port'
import type { BlockEventKind } from '../adapters/brain/senses'
import { knownProjectsFrom, slugify } from '../adapters/brain/senseNames'
import {
  PREF_CAP,
  brainOnlyPrefKeys,
  localPrefState,
  mergeActivePrefs,
  prefKey,
  prefReplayPlan,
} from '../domain/prefMerge'
import {
  adoptSidecarSnapshot,
  effectiveBrain,
  effectiveBrainKey,
  setSidecarBrain,
  setSidecarStatus,
  sidecarStatus,
  type SidecarStatus,
} from '../adapters/brain/sidecar'
import {
  batchAdminRule,
  deepWorkAnytime,
  parseTimeValue,
  matchesPref,
  resolveTaskSpec,
  type LearnedRule,
} from '../domain/prefs'
import {
  energyProfile,
  focusClassOfTask,
  FOCUS_CLASS_LABEL,
  type FocusClass,
} from '../domain/energy'
import { DEFAULT_DURATION_MIN, fitOffers, type InboxOffer, offerBody } from '../domain/inbox'
import {
  candidateToRule,
  confirmedRulesFrom,
  detectTaskRules,
  dismissedMatchesFrom,
  offerPhrase,
  parseLearnedRule,
  detectPlanPrefs,
  observedCovered,
  parseObservedPref,
  planDismissLine,
  planOfferPhrase,
  relearnLine,
  taskRuleCovered,
  type PlanCandidate,
  type RuleCandidate,
} from '../domain/learn'
import {
  applyUpdate,
  backupPath,
  brainEndpoint,
  brainStatus,
  desktopShellLoaded,
  desktopShellReady,
  isTauri,
  latestBackupDate,
  onBrainEndpoint,
  onBrainStatus,
  onShellTick,
  onTrayAction,
  onUpdateReady,
  readBackup,
  readRestoreSnapshot,
  hasBackup,
  keepBackup,
  openBackupFolder,
  registerCloseFlush,
  restoreSnapshotPath,
  safetyBackupPath,
  setCaptureHotkey,
  updateTray,
  writeBackup,
  writeRestoreSnapshot,
  writeSafetyBackup,
  type Snapshot,
} from '../adapters/desktop'
import { trayShape, type TrayShape } from '../domain/tray'
import {
  CHOICES_POSTED,
  classifyFailure,
  selectAdapters,
  type ChatTurn,
  type ChoiceOption,
  type MergeArgs,
  type BatchArgs,
  type CompleteArgs,
  type UncompleteArgs,
  type DuplicateArgs,
  type EditArgs,
  type FindSlotArgs,
  type ForgetArgs,
  type ListBlocksArgs,
  type MoveArgs,
  type PlanningContextArgs,
  type ProposeDayArgs,
  type OfferChoicesArgs,
  type ProposeScenariosArgs,
  type RelativeMoveArgs,
  type ResizeArgs,
  type SuggestSlotsArgs,
  type PlaceSpec,
  type PlanArgs,
  type RemoveArgs,
  type ReorderPrioritiesArgs,
  type SplitArgs,
  type ScenarioTaskSpec,
  type ToolExecutor,
  type ToolOffer,
  type WeekContext,
} from '../adapters/model'
import type { OfferHost } from '../adapters/model/offerTap'
import {
  generateScenarios,
  validateScenario,
  type ScenarioPlace,
  type ScenarioTask,
} from '../domain/scenarios'
import { weekScaffold } from '../domain/scaffold'
import {
  plannerContextLines,
  movedOrder,
  namedIn,
  prefLine,
  AS_SAID,
  type RuleRead,
  prefValueText,
  priorityChanges,
  priorityLine,
  priorityOrder,
  prioritiesFrom,
  rankOf,
} from '../domain/planPrefs'
import { budgetsReply, fitReply, planningContextText } from '../domain/planningContext'
import {
  REMOVE_NAMED,
  choicePicked,
  choicesActive,
  lastUserIndex,
  scenariosActive,
  typedChipLabel,
  typedRemoveAnswer,
} from '../domain/choices'
import type { DayProposal } from '../domain/dayProposal'
import type { CollisionDrift } from '../domain/mover'
import { heldOn, piecesLine, proposalDay } from '../domain/plannerTerms'
import {
  editedSpan,
  ghostOf,
  noChangePreview,
  previewFresh,
  previewOf,
  restoreGhosts,
  scenarioPreview,
  type GhostBlock,
  type GhostSpan,
  type OptionPreview,
  type PlacementNote,
} from '../domain/preview'
import {
  andList,
  bendNotes,
  dayLabel,
  heldOverlapNotes,
  noteOverlaps,
  notesText,
  placementLabel,
  placementsFor,
  placementTiers,
  type Placement,
} from '../domain/placement'
import type { AskOrder, TakenSpan } from '../domain/askOrder'
import { orderGivesWay, orderKeptText, plainWorkStop } from '../domain/plannerTerms'
import { linkKeys, wholeEvents } from '../domain/calendarLinks'
import { planAcross, type PlanItem } from '../domain/planAcross'
import type { ReplyPreviewCtx } from '../domain/replyPreview'
import { createNotifier, type NotifyActionId } from '../adapters/notify'
import { logger } from '../adapters/logger'
import {
  adoptOrphanedExternals,
  healAllDayBlocks,
  mergePull,
  syncWindow,
} from '../adapters/calendar/merge'
import type { RemoteCalendar } from '../adapters/calendar/types'
import { ReauthRequiredError } from '../adapters/calendar/types'
import { BRAIN_LANDED, firstUse, NOT_LOADED, SEED_LANDED } from './firstUse'
import type { CalendarDeps } from './calendarActions'
import { lazyBrain, type BrainStack } from './lazyBrain'
import { beforeLeave, trackWrites, writesSettled } from './pendingWrites'
import { reloadMew, reloadOffer } from './reloadMew'
import { claimSeat, seatEnv, type SeatEvents, type WriterSeat } from './writer'
import { isSeedRow, onNoPage } from '../domain/seedRow'
import { printWeek, untouchedSeed } from './seedPrint'
import { keepWrites, type WriteHooks, type WriteKeeper } from './writeKeeper'
import { heldLines } from './heldLines'
import { downloadJson } from '../adapters/download'
import type { OfferDoor } from './backupCare'

/* PERF 1: the calendar's network side (Google, the two-way sync run, the .ics
   reader) and the first-run seed load on first use, each in its own chunk. A
   caller that finds the module already in goes on in the same turn. PERF 7:
   the calendar and settings actions' bodies ride the calendar chunk
   (calendarChunk.ts). */
const calendarLive = firstUse(() => import('./calendarChunk'), 'runSync')
type CalendarChunk = typeof import('./calendarChunk')
const firstRunSeed = firstUse(() => import('./seed'), 'seed')
/* SEC 3 (task 115): MEW's tools, for the tap on a change a turn that read the
   web offered. A turn that searched loaded them already; an offer kept from an
   earlier session loads them on its tap. */
const offerTools = firstUse(() => import('../adapters/model/tools'), 'runTool')
/* the backup chunk (state/backupCare): what MEW says about this device's
   copy and its backups, Settings' restore picker, a held backup's dated copy
   (#291 J7) and DS-1's answers to the restore offer (PERF 16). hydrate
   starts it in its one wait; each use waits for that load (withBackupCare),
   and a tap on the offer before it is in waits in nudgeAction. */
const backupCare = firstUse(() => import('./backupCare'), 'answerOffer')
/* task 185: the pass that knows 2026.9.0's sample history by its shape; a
   start loads it only when a row may be one (sampleOwed) */
const sampleChunk = firstUse(() => import('../domain/sampleHistory'), 'sampleRows')
/** task 185: the start's sample pass under way (its number, 0 when none);
    the brain waits for it (brainSyncReady), so nothing goes from a row it is
    about to keep here. Each start numbers its own: a pass a later start
    replaced (a restore's hydrate meanwhile) ends without a word, and that
    start's own pass lifts the hold. */
let samplePass = 0
let samplePasses = 0
/** the last start's pass, to its end: a restore tells the brain's outbox
    once the rows it brought are marked (restoreNow) */
let samplePassDone: Promise<void> = Promise.resolve()
/** A row the sample pass may know: a rest row or a weekly summary stamped
    21:00 sharp on its day, as 2026.9.0's seed and its fold stamped them. */
const sampleOwed = (memory: readonly MemoryEvent[], settings: Settings) =>
  !settings.sampleSent &&
  memory.some(
    (e) =>
      !onNoPage(e) && /^(rest_|weekly_s)/.test(e.kind) && e.ts === fromDayKey(e.dayKey).setHours(21)
  )
/** the move's line: the sample history stays here, one tap sends it. In
    main with its chip, so the move says it whether or not the sample chunk
    is in (lazy-load rule 7); the tap loads the chunk before it is spent. */
const SAMPLE_SEND = 'sample-send'
const sampleKeptLine = (n: number) =>
  `${n} sample entr${n === 1 ? 'y' : 'ies'} an earlier MEW started you with stay${n === 1 ? 's' : ''} on this device, so your brain holds your own history.`
const SEND_TOO = 'send them too'
const SAMPLE_CHOICE: ChatChoice = {
  id: SAMPLE_SEND,
  label: SEND_TOO,
  reply: SEND_TOO,
  /* a way to send them, live whatever is said after it, until it is picked */
  lasting: true,
}

/** The settings an owner moved off their defaults: a late seed fills only the
    rest, so a choice made on a start without the seed is kept. */
function ownSettings(saved: Settings | null | undefined): Partial<Settings> {
  if (!saved) return {}
  const defaults = DEFAULT_SETTINGS as unknown as Record<string, unknown>
  return Object.fromEntries(
    Object.entries(saved).filter(
      ([key, value]) => JSON.stringify(value) !== JSON.stringify(defaults[key])
    )
  ) as Partial<Settings>
}

/* Task 77: one writer per profile. A tab that finds the profile open in
   another follows it (writer.ts): `following` holds every write door shut,
   the tick, sync, backup and brain passes stand still, and the page shows
   the week as storage holds it until the owner says "use MEW here". */
let following = false
let seat: WriterSeat | null = null
/** this tab took the seat and its launch read has not landed yet: nothing
    acts on the week it read as a follower (its pages stay a follower's, the
    tick runs no pass, the brain outbox waits), since that read replaces it */
let relaunching = false
/** The write doors: shut from the moment this tab takes the seat until its
    launch read lands (the claim, then the read, then the doors), so a write
    a follower's timer or listener queued never lands with the new seat.
    Shut too from the start of startProfile, so nothing lands while the
    claim at launch is out (review n1). Open before it for what opens the
    database with no seat at all (tools, and tests that never start one). */
let doorsOpen = true
/** what the tab that takes the seat says once (receipts from the other tab
    offer "undo that", which reaches only what was done in this one) */
const SEAT_HERE_LINE =
  'This tab writes your week now. "undo that" reaches the changes made in this tab since it took over.'
/** storage refused a write: another tab holds the seat (adapters/storage) */
const seatMovedError = (err: unknown) => err instanceof Error && err.name === 'SeatMoved'
/** What a pass writes (the tick and its nudges, a launch read's heals, a
    sync's pull, what the brain hands over) is no change of the owner's
    (task 77, M2): a refused one never says the owner's change is lost. The
    synchronous part of each pass runs inside `asPass`; a launch read is a
    pass from start to end (nothing of the owner's runs while it reads). */
let passDepth = 0
function asPass<T>(run: () => T): T {
  passDepth++
  try {
    return run()
  } finally {
    passDepth--
  }
}
/** whether a write made now is the owner's: read when it is made */
const ownersWrite = () => passDepth === 0
/** the launch reads under way, each counted in passDepth from start to end */
let hydrating = 0
/** A write came back refused: the seat moved. The tab follows and reads
    storage again, if it has not heard yet. When the write was the owner's,
    its page says that it is not in the week, whichever came first, the
    refusal or the news (H11); a pass's write says nothing (M2). The write
    itself resolves: a moved seat is an outcome. */
function seatMovedUnder(owners: boolean): void {
  if (owners) useMew.setState({ seatLostWrite: true })
  if (!following) seat?.moved()
}
/** The seat moved before this tab heard, and nothing of the owner's was
    lost (a background step, or what already landed): it follows. */
function seatMovedAway(): void {
  if (!following) seat?.moved()
}
/** the seat's row in storage (startProfile), for the reads below */
let seatStore: SeatStore | null = null
/** this tab writes: it holds the seat, as far as it has heard, and its
    launch read has landed */
const seated = () => !following && doorsOpen
/** Whether this tab still writes, asking storage: before what no
    transaction checks (a brain call, a calendar write, a file), since the
    outside world cannot be un-sent (H5). A tab that finds the seat moved
    follows; the write after the read stays checked as every write is. */
async function stillSeated(): Promise<boolean> {
  return seated() && (await seatHeld()) && seated()
}
/** stillSeated, for what goes on while the launch read lands too (the
    brain's pages): this tab holds the seat storage records */
async function seatHeld(): Promise<boolean> {
  if (following) return false
  if (seatStore && !(await seatStore.holds())) seatMovedAway()
  return !following
}
/** An operation the owner asked for (a restore, a put-back, a file) stops
    where this tab no longer writes, says nothing of what it did not do and
    touches no ledger after it (H8); the page says once that it is not in
    the week, naming the other tab (FollowerLine). true: it stops. */
function cutBySeat(): boolean {
  if (seated()) return false
  if (following) useMew.setState({ seatLostWrite: true })
  return true
}
/** What reaches the brain cannot be taken back (task 77, H5): each call that
    changes it goes only once storage says this tab holds the seat. One that
    finds the seat moved is not sent: the tab follows, an ingest resolves as
    its failures do, and a put or a restore rejects with SeatMoved, which
    the outbox takes as "the writer sends". A read changes nothing there,
    and what a tab does with one is a write here, which storage checks. */
function seatedBrain(port: BrainPort): BrainPort {
  const notHere = () =>
    Object.assign(new Error('the writer seat is held by another tab'), { name: 'SeatMoved' })
  /* the outbox's record writes, forwarded from the seat (named in the
     senders' guard, brain-senders-guard.test.ts: they make no call of
     their own) */
  const seatedPut: BrainPort['putRecord'] = async (page) => {
    if (!(await seatHeld())) throw notHere()
    return port.putRecord(page)
  }
  const seatedRestore: BrainPort['restorePage'] = async (slug) => {
    if (!(await seatHeld())) throw notHere()
    return port.restorePage(slug)
  }
  return {
    ...port,
    /* with no seat in play (nothing claimed one), at once, as before */
    ingest: (page) =>
      seatStore ? seatHeld().then((held) => (held ? port.ingest(page) : false)) : port.ingest(page),
    putRecord: seatedPut,
    restorePage: seatedRestore,
  }
}
/** cutBySeat, asking storage first: before a file every window reads */
const cutBySeatAsked = async () => !(await stillSeated()) && cutBySeat()
/** The owner's operations of several steps in flight here (a restore, a
    put-back, keeping the earlier backup): "use MEW here" in another tab
    waits for them, so none is cut halfway by the owner's own tap (H6). */
const ownerOps = new Set<Promise<unknown>>()
function ownerOp<T>(op: Promise<T>): Promise<T> {
  ownerOps.add(op)
  const done = () => ownerOps.delete(op)
  op.then(done, done)
  return op
}
/** Another tab asks for the seat: what this one has in flight lands first,
    the operations, then every write they and others queued. */
async function handOverSettled(): Promise<void> {
  while (ownerOps.size) await Promise.allSettled([...ownerOps])
  await writesSettled()
}
const WRITES = [
  'putBlocks',
  'deleteBlocks',
  'putCaptures',
  'deleteCaptures',
  'putChat',
  'deleteChat',
  'foldMemory',
  'putMemory',
  'deleteMemory',
  'putSettings',
  'saveSyncMap',
  'deleteSyncForCalendar',
  'importJson',
  'wipe',
  'putChatDigest',
  'putSyncValue',
  /* task 118's mark goes once the put-back's line is said */
  'putBackSaid',
] as const
/** Every write door of the storage, shut while this tab follows, so no
    path (a timer, a listener, a promise from before a takeover) writes past
    it; the writer's writes tell the followers to read storage again. The
    brain outbox writes its ledger through its own connection: `ready` below
    stands it still while following, and persistMemory sends it nothing. */
/** The store's writes, and whether the seat refused one. */
type SeatedWrites<T> = T & {
  /** Whether the write that carried `row` (its first argument) was refused:
      the tab followed, its doors were shut, or its transaction found the
      seat moved. Read once that write has settled. For a claim whose landing
      decides what follows, a brain send (F3): the claim's own write is its
      seat check, and it goes through the write keeper like any other (#291),
      so a write held before it is never tried again over it. */
  refused(row: object): boolean
}
/** the rows of the writes the seat refused */
const refusedRows = new WeakSet<object>()
function writerOnly<T extends object>(port: T): SeatedWrites<T> {
  /* one .then over the port's own promise, no async layers: a write
     settles, and a failure reaches its caller (PERF 3's writeAllNext), in
     the turns it takes without the seat */
  const write = (key: string, args: unknown[]): Promise<unknown> => {
    /* a refused write answers as written (undefined), its row marked */
    const refuse = () => {
      if (typeof args[0] === 'object' && args[0] !== null) refusedRows.add(args[0])
      return undefined
    }
    if (following || !doorsOpen) return Promise.resolve(refuse())
    const owners = ownersWrite()
    let p: Promise<unknown>
    try {
      p = (port as Record<string, (...a: unknown[]) => Promise<unknown>>)[key](...args)
    } catch (err) {
      p = Promise.reject(err)
    }
    return p.then(
      (wrote) => {
        seat?.changed()
        return wrote
      },
      (err: unknown) => {
        if (!seatMovedError(err)) throw err
        seatMovedUnder(owners)
        return refuse()
      }
    )
  }
  const out = { ...port } as Record<string, unknown>
  /* what the write answers (importJson: the rows it kept aside) */
  for (const key of WRITES)
    if (typeof out[key] === 'function') out[key] = (...args: unknown[]) => write(key, args)
  out.refused = (row: object) => refusedRows.has(row)
  return out as SeatedWrites<T>
}

/* DATA-SAFETY M5: every write of the owner's data is kept until it lands
   (state/writeKeeper.ts). Its lines and the backup queue are the store's,
   wired where the store is made. The writes are tracked, so "reload MEW"
   waits for what is in flight (state/pendingWrites.ts); the tracker sits
   next to the store, so the keeper's retries are tracked too. Innermost,
   the writer seat (writerOnly, task 77): a write it refuses answers as
   written, so the keeper holds none of a follower's, and a held write tried
   again after the seat moved is refused the same way */
const writeHooks: WriteHooks = { trouble: () => {}, recovered: () => {}, wrote: () => {} }
const storage: SeatedWrites<StoragePort & BrainSyncStore> & { keeper: WriteKeeper } = keepWrites(
  trackWrites(writerOnly(createDexieStorage())),
  writeHooks
)
const notifier = createNotifier() // native on the desktop shell, browser API on web (#168)
const log = logger.withContext('store')

/* DS-1: the one door every disk backup goes through (the 30 s timer, the
   window's close, a reconcile, a digest import), so a seeded profile never
   writes over the owner's real backup:
   - a seeded boot's restore offer reads the backup once and holds it
     (heldBackup); the tap restores exactly that. settings.backupOffer names
     the file the offer brings back;
   - while the offer is open and the profile is still the untouched seed
     (seedPrint.ts), settings.backupHold is 'offer': nothing is written, and
     the brain waits (its `ready` below);
   - once the profile is the owner's with the offer still open, the offered
     backup is kept under a dated name, the offer points at that copy, and
     backups and the brain run again: act, then offer;
   - 'keep': mew-backup.json is kept under a dated name before the next
     write. With backupOffer on it too, the offer is owed: the file did not
     open, and it is offered once it does (settleKeep);
   - an untouched seed leaves a backup already on disk as it is. */
let heldBackup: string | null = null
/* an import re-hydrates with the file's own settings; its start is no start */
let importing = false
/* task 141: an import committed that no hydrate has shown yet. Only then
   does landing it load the tables: a start has just loaded them, and a
   live session's minute retry would load the disk over the owner's edits
   whose writes are still waiting. It is set once the commit is known (the
   import answered, or the put-back's mark says landed), so an import that
   stopped short leaves it as it was */
let importUnshown = false
/* Task 171 (C): from an import's start (a restore's and a put-back's: from
   before their way back's copy, m1) until the hydrate that shows its
   tables, the settings the store holds are the ones the import replaces,
   and a whole-settings write would put them back over the imported row.
   While this window is open:
   - a settings write is kept as what it changed (`patch`, against the
     settings when the window opened), and the hydrate lays it on the row it
     reads, once (holdLaid): the imported settings stand, with the change;
   - the tick's passes wait (a nudge's mark, a series fill, a fold), and a
     calendar tap waits for `shown`;
   - a calendar pull lands nothing, and a sync waits: one runs once the
     import is on screen, on its calendars (`sync`). */
type LandingHold = {
  base: Settings
  patch: Partial<Record<keyof Settings, unknown>>
  /** a write in the patch was the owner's: made outside a pass, the
      read-back's own depth aside (heldSettings) */
  owners: boolean
  sync: boolean
  shown: Promise<void>
  show: () => void
}
let landingHold: LandingHold | null = null
/* read through a call, past an await that may have opened it */
const holdNow = (): LandingHold | null => landingHold
/* every window opened so far: a pull begun before one lands nothing */
let landings = 0
/** An import is about to replace the tables: the window opens. The window
    it opened, or null when one was open already (holdLetGo). */
function holdForImport(): LandingHold | null {
  if (landingHold) return null
  landings++
  let show = () => {}
  const shown = new Promise<void>((r) => (show = r))
  landingHold = {
    base: useMew.getState().settings,
    patch: {},
    owners: false,
    sync: false,
    shown,
    show,
  }
  return landingHold
}
/** A whole-settings write while the window is open: kept as its change. */
function heldSettings(st: Settings): boolean {
  const h = landingHold
  if (!h) return false
  /* An import's read-back is a hydrate with its doors open: the owner's
     changes go on while it reads, and are held here. Its own settings come
     after holdLaid has closed the window, so a write held with only the
     hydrates' depth up is no pass's (review J1). The one settings write a
     hydrate makes past an await is a start's backup offer on the desktop
     (an import's read-back skips it): held in a restore's window, it counts
     as the owner's. */
  if (passDepth === hydrating) h.owners = true
  for (const k of new Set([...Object.keys(h.base), ...Object.keys(st)]) as Set<keyof Settings>)
    if (st[k] !== h.base[k]) h.patch[k] = st[k]
    else delete h.patch[k]
  return true
}
/** The window closes where this tab stops writing (the seat moved, #289):
    what it held goes, as every write of a tab that follows does, and when
    a change of the owner's was held, its line says that change is not in
    the week (H11). Taps waiting on `shown` go on; the writer syncs. Every
    exit between holdForImport and the hydrate's holdLaid closes it this
    way or with holdReleased (review J1; holdLetGo picks one for a way back
    that stops before its import, m1), and a tab that starts to follow
    closes whatever is open (follow). */
function holdDropped(): void {
  const h = landingHold
  if (!h) return
  landingHold = null
  h.show()
  if (h.owners && Object.keys(h.patch).length) useMew.setState({ seatLostWrite: true })
}
/** The window closes on `settings` (the row the import landed, or the
    store's own when it did not land): what was written meanwhile, laid on.
    Called in the same turn as the store takes those settings, so a tap
    waiting on `shown` acts on them. A hydrate whose read fails leaves it
    open, and the next one that shows the import closes it. */
function holdLaid(settings: Settings): { settings: Settings; laid: boolean; sync: boolean } {
  const h = landingHold
  if (!h) return { settings, laid: false, sync: false }
  landingHold = null
  h.show()
  const out = { ...settings } as Record<string, unknown>
  const keys = Object.keys(h.patch)
  for (const k of keys) {
    const v = h.patch[k as keyof Settings]
    if (v === undefined) delete out[k]
    else out[k] = v
  }
  return { settings: out as unknown as Settings, laid: keys.length > 0, sync: h.sync }
}
const LATEST_FILE = 'mew-backup.json'
const fileOf = (where: string) => where.slice(where.lastIndexOf('/') + 1)
/* the door posts its own lines; the store hands in its poster once it exists.
   `settled` marks an earlier open offer as answered by this one */
let sayBackup: (message: ChatMessage, settled?: string) => void = () => {}
/* PERF 11: the backup queue, handed in by the store once it exists, for the
   writes made outside it (the brain's reconcile, a digest import) */
let queueBackupSoon: () => void = () => {}
/* PERF 22: a chat line alone waits this long for its backup (PERF 11's
   window for every other write is 30 s) */
const CHAT_BACKUP_MS = 10 * 60_000

/* #291 J7: the backup side MEW needs only now and then is a chunk of its
   own, off main (the backupCare loader above). The keeper's lines and the
   open-failed line stay in main (heldLines). */
type BackupLines = (typeof import('./backupCare'))['backupLines']

/** The backup chunk once it is in; null when it did not arrive. */
const withBackupCare = () => backupCare.load()
/** Task 77 (H8): a way-back row another tab shows asks for its words (they
    ride the backup chunk); true once they are in. When the chunk did not
    arrive the row keeps its own words, and the reload line says so. */
export const wayBackWords = () =>
  withBackupCare().then((care) => {
    if (!care) useMew.getState().noteNotLoaded(NOT_LOADED.backupLines)
    return !!care
  })

/** Post the line `make` writes from the backup lines (sayBackup's
    `settled` as there). When their chunk did not arrive, the reload line goes
    in its place, with its "reload MEW" chip (lazy-load rule 7). */
async function sayBackupLine(make: (lines: BackupLines) => ChatMessage, settled?: string) {
  const care = await withBackupCare()
  if (care) sayBackup(make(care.backupLines), settled)
  else useMew.getState().noteNotLoaded(NOT_LOADED.backupLines)
}

/** DS-1: the restore offer, or with `retry` the one tap that tries a backup
    that did not open again. */
function restoreNudge(body: string, retry = false): ChatMessage {
  return {
    id: uid(),
    role: 'nudge',
    body,
    ts: nowFn(),
    nudgeType: 'restore',
    nudgeLabel: 'backup found',
    actions: retry
      ? [{ id: 'retry', label: 'try again now', kind: 'primary' }]
      : [
          { id: 'accept', label: 'bring it back', kind: 'primary' },
          { id: 'decline', label: 'start fresh', kind: 'secondary' },
        ],
  }
}

/** DATA-SAFETY M5: the one line MEW posts when this device keeps refusing
    its writes: what is safe (the backup just written, named), and the one
    tap that keeps a copy. */
function storageNudge(written: string | null): ChatMessage {
  return {
    id: uid(),
    role: 'nudge',
    body: heldLines.held(written),
    ts: nowFn(),
    nudgeType: 'storage',
    nudgeLabel: 'saving',
    actions: written
      ? [{ id: 'folder', label: 'open the folder', kind: 'secondary' }]
      : [{ id: 'download', label: 'download a copy', kind: 'primary' }],
  }
}

/** Machine state in settings (seedPrint, backupHold, backupOffer,
    backupKept, backupDated, backupDatedDay): set in the store and on disk before the caller goes on, so
    the export that follows carries it. */
async function saveMachineSettings(
  patch: Partial<
    Pick<
      Settings,
      'seedPrint' | 'backupHold' | 'backupOffer' | 'backupKept' | 'backupDated' | 'backupDatedDay'
    >
  >
) {
  const settings: Settings = { ...useMew.getState().settings, ...patch }
  for (const key of [
    'seedPrint',
    'backupHold',
    'backupOffer',
    'backupKept',
    'backupDated',
    'backupDatedDay',
  ] as const)
    if (key in patch && patch[key] === undefined) delete settings[key]
  useMew.setState({ settings })
  if (!heldSettings(settings)) await storage.putSettings(settings)
  return settings
}

/** DS-1: keep mew-backup.json under a dated name, then lift the hold. When an
    offer is open or owed on that file, it points at the copy from then on,
    and MEW offers it again in one line. With no offer on it (an import or
    "start fresh" answered it), MEW says once where it is kept, and a
    put-back of that import offers it again (backupKept, task 113). 'unread':
    the file is there and did not open; 'refused': the copy could not be
    written; 'gone': no backup to keep. Either of the first two leaves the
    hold as it is. */
function settleKeep(): Promise<'kept' | 'gone' | 'unread' | 'refused'> {
  return ownerOp(keepEarlierBackup())
}
async function keepEarlierBackup(): Promise<'kept' | 'gone' | 'unread' | 'refused'> {
  const offered = useMew.getState().settings.backupOffer === LATEST_FILE
  const json = (offered ? heldBackup : null) ?? (await readBackup())
  if (json === null && (await hasBackup())) return 'unread'
  const where = json === null ? null : await keepBackup(json)
  if (json !== null && where === null) return 'refused'
  heldBackup = null // from here the offer reads the kept copy
  /* the hold lifts, and the dated copy it kept going (backupDated) with it */
  if (offered && where) {
    await saveMachineSettings({
      backupHold: undefined,
      backupDated: undefined,
      backupOffer: fileOf(where),
    })
    await sayBackupLine((l) => restoreNudge(l.keptAndOffered(where)), 'kept as a dated copy')
  } else if (where) {
    await saveMachineSettings({
      backupHold: undefined,
      backupDated: undefined,
      backupKept: fileOf(where),
    })
    await sayBackupLine((l) => mewMsg(l.kept(where)))
  } else
    await saveMachineSettings({
      backupHold: undefined,
      backupDated: undefined,
      ...(offered ? { backupOffer: undefined } : {}),
    })
  return where ? 'kept' : 'gone'
}

/** DS-1's try at each start, except while a put-back whose import landed
    is still to finish (its mark is there): the start's resume lands it, and
    the copy owed is kept once the put-back is said (task 113, R1), so this
    start keeps no copy and says no line first. A mark that does not read
    waits for the next start too (task 118) */
function settleKeepAtStart(): Promise<void> {
  /* the writer's (task 77, H9), and "use MEW here" elsewhere waits for it
     (H6): a tab whose seat moved while it read the mark keeps no copy */
  return ownerOp(
    (async () => {
      const landed = storage.putBackLanded
        ? await storage.putBackLanded().catch(() => 'unread')
        : null
      if (!landed && seated()) await settleKeep()
    })()
  )
}

/** DS-1's offer at a start: the backup in Documents/MEW is read and offered,
    and a tap restores the copy read here. Said at the seeded first start,
    and (task 153) at a later start that still owes it: one whose backup
    lines did not arrive said the reload line in its place, and that line's
    promise is that a reload brings them. Without the shell's calls the disk
    is held as it is and the next start reads it (PERF 6); a file that is
    there and does not open is held and tried again at each start. */
async function offerBackupAtStart(): Promise<void> {
  if (!(await desktopShellReady())) {
    await saveMachineSettings({ backupHold: 'keep' })
    return
  }
  const json = await readBackup()
  if (json === null) {
    if (await hasBackup()) {
      await saveMachineSettings({ backupHold: 'keep' })
      await sayBackupLine((l) => restoreNudge(l.outOfReachAtStart(backupPath()), true))
    } else await saveMachineSettings({ backupHold: undefined, backupOffer: undefined })
    return
  }
  heldBackup = json
  const when = (await latestBackupDate()) ?? 'earlier'
  await sayBackupLine((l) => restoreNudge(l.offer(when)))
}

/* Task 113: an import is landing, from its write to DS-1's lines, and a
   put-back's on to its own line, so a copy it keeps is offered after that
   line (5512). A backup asked for meanwhile (the 30 s timer, the close
   flush, the outbox's reconcile) is written once it has landed: in between,
   the store shows an offer and a hold the landing is about to answer, over
   tables it has already replaced. It waits by being asked again, never by awaiting: the
   reconcile that asks for one runs inside a put-back's landing, and would
   wait on itself. Only the flush the shell asks for (the exit's, the
   window's close) waits for that write to land (task 188 m4); nothing
   inside a landing awaits it. This guards every vehicle and door, also one whose
   settings do not come through restoredSettings (the keys rule, the first
   guard, covers the ones that do). */
let importsLanding = 0
let backupAfterLanding = false
async function whileLanding<T>(run: () => Promise<T>): Promise<T> {
  importsLanding++
  try {
    return await run()
  } finally {
    importsLanding--
    if (!importsLanding && backupAfterLanding) {
      backupAfterLanding = false
      /* the write asked during the landing: its mark, set at the ask, ends
         once this write lands (task 188 m4) */
      void backupToDisk()
        .catch((err: unknown) =>
          log.warn('backup/write', { note: 'will retry on the next change' }, err)
        )
        .finally(backupLanded)
    }
  }
}

/* Task 188 m4: every backup write under way, whoever asked for it (the
   30 s flush, the write a landing defers, the storage trouble line, a
   put-back's end), so an exit waits for each of them. A write asked
   during a landing counts from the ask. Writes go one at a time, in the
   order asked, so the newest copy lands last. */
let backupsUnderWay = 0
let backupQueue: Promise<unknown> = Promise.resolve()
let backupIdle: (() => void)[] = []
function backupLanded(): void {
  if (--backupsUnderWay) return
  const waiting = backupIdle
  backupIdle = []
  for (const done of waiting) done()
}
/** Resolves once no backup write is under way: at once when none is. */
function backupsLanded(): Promise<void> {
  return backupsUnderWay ? new Promise((done) => backupIdle.push(done)) : Promise.resolve()
}
/** A write asked while an import lands: whileLanding writes it after. */
function backupAfterTheLanding(): null {
  if (!backupAfterLanding) backupsUnderWay++
  backupAfterLanding = true
  return null
}

/** The backup just written with the week on screen (its display path), or
    null when none was written. */
async function backupToDisk(): Promise<string | null> {
  /* a tab that follows writes nothing to the disk either (task 77) */
  if (!isTauri() || following) return null
  if (importsLanding) return backupAfterTheLanding()
  backupsUnderWay++
  const write = backupQueue.then(() =>
    following ? null : importsLanding ? backupAfterTheLanding() : writeBackupNow()
  )
  backupQueue = write.catch(() => undefined)
  try {
    return await write
  } finally {
    backupLanded()
  }
}

async function writeBackupNow(): Promise<string | null> {
  let settings = useMew.getState().settings
  if (settings.backupHold === 'offer') {
    if (settings.seedPrint && untouchedSeed(settings.seedPrint, useMew.getState())) return null
    /* the week is the owner's now, with the offer still open: the offered
       backup is kept first, then backups and the brain run again */
    settings = await saveMachineSettings({ backupHold: 'keep' })
  }
  if (settings.backupHold === 'keep') {
    const kept = await settleKeep()
    if (kept === 'unread') {
      /* DS-1 ruling 7: mew-backup.json stays as it is, and today's dated
         copy keeps the week on disk meanwhile (an untouched seed's is no
         one's week, so it writes none). The copy rides the backup chunk:
         while it is out of reach, this backup waits for the next change. */
      const seeded = settings.seedPrint && untouchedSeed(settings.seedPrint, useMew.getState())
      log.warn('backup/write', { note: 'mew-backup.json waits until it is kept' })
      if (seeded) return null
      const dated = await (
        await withBackupCare()
      )?.datedCopy(() => storage.exportJson(), settings.backupDated)
      if (!dated) return null
      if (dated.file && useMew.getState().settings.backupDated !== dated.file)
        await saveMachineSettings({ backupDated: dated.file })
      return dated.path
    }
    if (kept === 'refused') {
      log.warn('backup/write', { note: 'waits until the earlier backup is kept' })
      return null
    }
    settings = useMew.getState().settings
  }
  if (settings.seedPrint) {
    if (untouchedSeed(settings.seedPrint, useMew.getState())) {
      if (await hasBackup()) return null
    } else await saveMachineSettings({ seedPrint: undefined })
  }
  /* PERF 11: the day's first backup writes the dated copy, the rest keep
     mew-backup.json current. PERF 22: the day is this device's machine
     state (backupDatedDay), so a start later that day writes none */
  const today = dayKey(new Date(nowFn()))
  const dated = useMew.getState().settings.backupDatedDay !== today
  if ((await writeBackup(await storage.exportJson(), { dated })) !== true) return null
  if (dated) await saveMachineSettings({ backupDatedDay: today })
  return backupPath()
}

/* the optional knowledge brain — config read per call so Settings edits
   (and the desktop sidecar's handshake) apply live; every method is a no-op
   while no brain is on. effectiveBrain ranks: Settings opt-in > sidecar > off.
   PERF 2: the HTTP port and the page builders load on first brain use, in
   their own chunk (state/lazyBrain.ts): with the brain on, hydrate starts it,
   and every call made before it lands waits in one queue, in order. A chunk
   that lands after a miss runs `brainBack`, which the store hands in once it
   exists: what the miss left undone is offered again. The HTTP port is
   seated where it is built, so every call and every page the stack builds
   reaches the brain only from the tab that writes (H5, task 77). */
let brainBack: () => void = () => {}
const brainChunk = lazyBrain(
  {
    url: () => effectiveBrain(useMew.getState().settings).url,
    token: () => effectiveBrain(useMew.getState().settings).token,
    enabled: () => effectiveBrain(useMew.getState().settings).on,
  },
  firstUse(() => import('../adapters/brain/brainStack'), 'createGbrainHttp'),
  { landed: () => brainBack(), hears: () => brainHears(), wrap: seatedBrain }
)

/** DS-1's hold, the outbox's `ready`: brain sync waits until the store has
    loaded, and while a seeded boot's restore offer is open on the untouched
    seed (no page is read into or sent from the demo week), and while the
    start's sample pass runs (task 185: what it keeps here goes nowhere). One
    tab keeps the brain (task 77): a tab that follows, or whose launch read
    after it took the seat is still out, reads, sends and adopts nothing, so
    the gate below is shut there too, and taking the seat opens it once. */
const brainSyncReady = (s: { hydrated: boolean; settings: Settings }) =>
  s.hydrated && !following && !relaunching && s.settings.backupHold !== 'offer' && !samplePass

/** Task 108: what the brain may hear. The sample week is nobody's history:
    besides the hold above, while the profile is still the untouched seed
    (seedPrint.ts), no page, timeline entry, link or recall query goes to
    the brain, and nothing is claimed as sent. The owner's first change makes
    the week theirs (DS-1's own rule), the gate opens, and what waited goes
    then (the store's subscription below runs brainBack). Seed rows never go:
    the backfill leaves them out, and the outbox's pages never carry one
    (round 284). The outbox reads and writes records on `brainSyncReady`: its
    rows are the owner's and MEW's own, never a seed row. */
function brainHears(): boolean {
  const s = useMew.getState()
  return brainSyncReady(s) && !untouchedSeed(s.settings.seedPrint, s)
}
const brain: BrainPort = brainChunk.port
/** brain-on truth for the store's own gates — same ranking the port reads */
const brainOn = () => effectiveBrain(useMew.getState().settings).on
/** A merged read of one slice of memory (a day, a week) applied to the
    store and to storage: the rows it now holds are written, the rows it
    dropped are deleted. False when it is as it was. */
async function mergeInto(
  inSlice: (event: MemoryEvent) => boolean,
  merged: MemoryEvent[],
  slice?: DaySlice
): Promise<boolean> {
  const current = useMew.getState().memory
  const next = mergedSlice(current, inSlice, merged, slice)
  if (!next) return false
  useMew.setState({ memory: [...current.filter((event) => !inSlice(event)), ...next.events] })
  const kept = new Set(next.events.map((event) => event.id))
  const removed = next.before.filter((event) => !kept.has(event.id)).map((event) => event.id)
  /* both writes go now, as a pass's (task 77, M2) */
  const [put, gone] = asPass(() => [
    storage.putMemory(next.events),
    removed.length ? storage.deleteMemory(removed) : null,
  ])
  await put
  await gone
  return true
}
/* the brain outbox (MEMORY S3): with brainRecords on, every memory write
   lands with its dirty mark in one local transaction and the drain sends the
   page. Off (today), memory writes go exactly where they always went. */
const records = createBrainSync({
  brain,
  brainKey: () => effectiveBrainKey(useMew.getState().settings),
  brainOn,
  link: () => {
    const s = useMew.getState()
    const b = effectiveBrain(s.settings)
    return `${b.url}|${b.token}|${s.brainSidecar}`
  },
  memory: () => useMew.getState().memory,
  /* the day keeps only its own events, the week its own summaries
     (mergedSlice) */
  mergeEvents: (day, merged, slice) =>
    mergeInto((event) => isDayEvent(event) && event.dayKey === day, merged, slice),
  mergeSummaries: (week, merged) =>
    mergeInto(
      (event) => event.kind === 'weekly_summary' && isoWeekKey(event.dayKey) === week,
      merged
    ),
  /* the merge wrote through storage, which queued a backup; this keeps the
     one queue (PERF 11) */
  reconciled: async () => queueBackupSoon(),
  /* one tab keeps the brain (task 77): a tab that follows sends, reads and
     adopts nothing, and a round in flight when the seat moved stops there.
     DS-1: while a seeded boot's restore offer is open on the untouched seed,
     the brain waits: no page is read into or sent from the demo week */
  ready: () => brainSyncReady(useMew.getState()),
  now: () => Date.now(),
  onClose: registerCloseFlush,
  adopt: (batch) => useMew.getState().adoptBrainRecords(batch),
  /* MEMORY S6: the way back, kept before the move sends anything. DS-1: the
     brain waits while a seeded boot's offer is open (ready above), so the
     move never starts there; this answer is the same rule at the copy */
  safetyBackup: async () =>
    useMew.getState().settings.backupHold === 'offer'
      ? false
      : writeSafetyBackup(() => storage.exportJson()),
  /* DS-1: this device reads a brain that already holds MEW memory for the
     first time: the demo history the seed wrote here is let go first, so it
     never reaches that brain, and the brain's own memory comes in */
  joining: async () => {
    useMew.getState().sayKeptSample() // task 185: the sample history stays here
    const demo = useMew.getState().memory.filter(isSeedRow)
    if (!demo.length) return
    const gone = new Set(demo.map((event) => event.id))
    useMew.setState((s) => ({ memory: s.memory.filter((event) => !gone.has(event.id)) }))
    await asPass(() => storage.deleteMemory([...gone]))
  },
  movedIn: (move) => useMew.getState().brainMovedIn(move),
})

/* MEMORY S6: the two answers to the once-only ask about your own gbrain */
const BRAIN_RECORDS_YES = 'brain-records-yes'
const BRAIN_RECORDS_HERE = 'brain-records-here'

/* MEMORY S6b: the chip after a restore; its id names the snapshot it puts
   back, so a chip from an earlier restore never puts back a later one */
const PUT_BACK = 'put-back-'
/* when something changed since the restore, the tap names it and this chip
   confirms; and the chip that brings back what a put-back set aside */
const SET_ASIDE = 'set-aside-'
const BRING_BACK = 'bring-back-'
/** Task 77 (H8): a way back's chip. Its tap is the owner's act, as "use MEW
    here" is: pickChoice takes the seat first when the tab follows, so a
    following tab lets this tap through (SessionLog marks it data-takes-seat) */
export const takesSeat = (choiceId: string) =>
  [PUT_BACK, SET_ASIDE, BRING_BACK].some((p) => choiceId.startsWith(p))
/* task 118: MEW's own lines about a put-back carry ids of their own: its
   end, the step it has waiting, the chip offered again, and (task 141) a
   tap whose copy is out of reach. A start says each once, and a tap counts
   none of them as a change since the restore */
const PUT_BACK_LINE = 'putback-'
const putBackLineId = (which: 'said' | 'wait' | 'again' | 'unread', id: string) =>
  `${PUT_BACK_LINE}${which}-${id}`
/** task 132: the tap that moves a series off what it shares time with */
const SERIES_CLASH = 'series-clash-'
/* task 161 (round 5): the chip under a series the owner typed that keeps its
   first day alone; the series id follows */
const SERIES_ONE = 'series-one-'
/** task 144: a rest-of-line chip; its tap is the second half of the line
    the owner typed, so it places without the twin offer */
const LINE_REST = 'line-rest-'
/** task 103 R3: the life pass's one tap that puts what it moved back as work */
const LIFE_BACK = 'life-back'
/* task 78 (M10): a brain adoption's own way back, on its receipt */
const ADOPT_BACK = 'adopt-back'

/* task 105: the chip on a receipt that moved blocks to make room: it puts
   them back where they were, and the new block stays */
const DRIFT_BACK = 'drift-back'
/* task 101 (round 3): the reply's own lasting way back for the pieces that
   gave their time; a one-off waits in the inbox under RESTED + its block id */
const YIELD_BACK = 'yield-back'
const RESTED = 'rested-'
/* task 105 (round 1): keeping a drop on a drag's one question ("just
   today", "keep it here"); the id names the dropped block, so that tap
   offers the drop's overlap choices */
const DRAG_KEEP = 'drag-keep-'
/** The way-back copies a tab holds, for the chips it shows (wayBackHere). */
export interface WayBackHeld {
  /** the copies live in this tab's memory (the web), not on disk */
  web: boolean
  /** the restore whose copy this tab holds ([put it back], its ask) */
  restore: string | null
  /** the put-back whose set-aside copy this tab holds ([bring it back]) */
  putBack: string | null
}
const TAB_KEPT =
  ' What changed since is kept while this tab stays open, and one tap brings it back.'
const ASK_KEPT = ', for as long as this tab stays open, and one tap brings it back.'
/** Task 77 (H8): a row with a way back, as this tab shows it. On the web a
    restore's copy, and what a put-back set aside, live in the memory of the
    tab that made them, so a chip shows only in the tab that holds its copy
    (its tap works there, and takes the seat first when the tab follows); in
    any other tab, the line says where the copy is, with no chip. The stored
    row stays as it is: a tab never strips a chip it cannot serve. On the
    desktop the copies are on disk, and every row shows as it is. */
export function wayBackHere(
  msg: ChatMessage,
  held: WayBackHeld,
  /* the words ride the backup chunk (backupCare.wayBackBody, beside its
     lines); until it is in, the row keeps its own words, less what they
     say of this tab (wayBackWords) */
  words = backupCare.ready()?.wayBackBody
): ChatMessage {
  if (!held.web || !msg.choices?.length) return msg
  const servedHere = (id: string) =>
    id.startsWith(BRING_BACK)
      ? held.putBack === id.slice(BRING_BACK.length)
      : id.startsWith(SET_ASIDE)
        ? held.restore === id.slice(SET_ASIDE.length)
        : id.startsWith(PUT_BACK)
          ? held.restore === id.slice(PUT_BACK.length)
          : true
  const gone = msg.choices.filter((c) => !servedHere(c.id))
  if (!gone.length) return msg
  const has = (p: string) => gone.some((c) => c.id.startsWith(p))
  let body = msg.body
  if (words)
    body = words(
      body,
      { bring: has(BRING_BACK), ask: has(SET_ASIDE), restore: has(PUT_BACK) },
      { tab: TAB_KEPT, ask: ASK_KEPT }
    )
  else {
    /* while they are out, the row drops what it says of a copy in this tab
       and of its tap (m3): the words, once in, say where the copy is */
    if (has(BRING_BACK)) body = body.replace(TAB_KEPT, '')
    if (has(SET_ASIDE)) body = body.replace(ASK_KEPT, '.')
    if (has(PUT_BACK)) body = body.split(' One tap puts it back')[0]
  }
  const left = msg.choices.filter((c) => servedHere(c.id))
  const { choices: _all, ...rest } = msg
  return { ...rest, body, ...(left.length ? { choices: left } : {}) }
}

/** The local data just after a restore, so a put-back can say what changed
    here since: each row printed, and the restore line (chat after it is new). */
interface SinceRestore {
  at: number
  msg: string
  blocks: Record<string, string>
  captures: Record<string, string>
  memory: Record<string, string>
}

interface RestoreSnapshot {
  json: string
  memory: MemoryEvent[]
  times: LedgerTimes | null
  /** null until the restore it belongs to is done */
  since: SinceRestore | null
  /** for the copy a put-back keeps: what it set aside, in counts, said when
      "bring it back" brings it ('' when not known) */
  what: string
}

/** A row as text with its keys sorted, so the same row prints the same
    however it was built (a row read back from a brain page has its keys in
    another order). */
function sortedJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null'
  if (Array.isArray(v)) return `[${v.map((x) => sortedJson(x ?? null)).join(',')}]`
  const o = v as Record<string, unknown>
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${sortedJson(o[k])}`)
    .join(',')}}`
}

/** Each row's print (FNV-1a over its JSON), by id. */
function printRows(rows: readonly { id: string }[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const row of rows) {
    const text = sortedJson(row)
    let h = 0x811c9dc5
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
    out[row.id] = (h >>> 0).toString(36)
  }
  return out
}

/** The chat messages after the restore line (by time, when that line is no
    longer loaded). */
/** The chat messages since the restore line, yours and MEW's, by time: a
    reload orders chat by time, and lines of the same moment may change places.
    A nudge is left out: a restore and a put-back replace chat, so hydrate
    posts today's nudges again where their card is gone, with nothing anyone
    did. So is the line a tap on "put it back" asks with, and so are MEW's
    own lines about the put-back (task 118). */
function chatAfter(chat: readonly ChatMessage[], since: SinceRestore): number {
  return chat.filter(
    (m) =>
      m.ts > since.at &&
      m.id !== since.msg &&
      m.role !== 'nudge' &&
      !m.id.startsWith(PUT_BACK_LINE) &&
      !m.choices?.some((c) => c.id.startsWith(SET_ASIDE))
  ).length
}

/** How many rows were added, changed or removed between two prints. */
function printsChanged(then: Record<string, string>, now: Record<string, string>): number {
  let n = 0
  for (const [id, print] of Object.entries(now)) if (then[id] !== print) n++
  for (const id of Object.keys(then)) if (!(id in now)) n++
  return n
}

/** The snapshot `id` names, or null when it is gone (a reload on the web,
    or a later restore replaced it). A snapshot is the backup shape, plus its
    id and the brain ledger's times then (null while brain records were
    off); `held` is the one this session holds. While the desktop side is not
    in, the read rejects with the reload line: nothing is gone then (PERF 6). */
async function snapshotFor(
  id: string,
  held: { id: string; json: string } | null,
  which: 'restore' | 'put-back' = 'restore'
): Promise<RestoreSnapshot | 'unread' | null> {
  const json = held?.id === id ? held.json : await readRestoreSnapshot(which)
  if (!json) return null
  /* forward join J2: a copy that is there and reads as something other than
     whole JSON is out of reach, never "none": its chip stays */
  try {
    JSON.parse(json)
  } catch {
    return 'unread'
  }
  try {
    const got = JSON.parse(json) as {
      memory?: MemoryEvent[]
      restoreSnapshot?: {
        id?: string
        times?: LedgerTimes | null
        since?: SinceRestore
        what?: string
      }
    }
    if (got.restoreSnapshot?.id !== id) return null
    return {
      json,
      memory: got.memory ?? [],
      times: got.restoreSnapshot.times ?? null,
      since: got.restoreSnapshot.since ?? null,
      what: got.restoreSnapshot.what ?? '',
    }
  } catch {
    return null
  }
}

/** The one receipt line of the move (MEMORY S6). */
function movedInLine({ rules, days }: BrainMove): string {
  const what = [
    rules ? `${rules} rule${rules === 1 ? '' : 's'}` : '',
    days ? `${days} page${days === 1 ? '' : 's'} of history` : '',
  ].filter(Boolean)
  const kept = isTauri()
    ? ` A copy from before the move is in ${safetyBackupPath()}; switch this off anytime in Settings.`
    : ' Switch this off anytime in Settings.'
  return `Your memory now lives in your brain${what.length ? `: ${what.join(' and ')}` : ''}. Every change is saved here first and reaches your brain as soon as it answers.${kept}`
}
/** the same truth for UI selectors: Settings health must render the EFFECTIVE
    brain (sidecar included), never the bare toggle — a running or dead sidecar
    must not look "Off" (#249). Reactive through useMew: brainSidecar ticks on
    every sidecar transition, re-running any selector that calls this. */
export const brainIsOn = (settings: Settings) => effectiveBrain(settings).on
/** recall scope truth — the live toggle, so a 'Whole brain' choice reaches
    every recall site (heads-up, week-review, rollups), not just chat */
const brainScope = () => useMew.getState().settings.brainScope
/* recall races: a slow brain must never hold a turn hostage. The chat turn's
   context ride-along stays tight; query_brain is the one tool whose whole job
   is history, so it gets a looser bound (#249 — under the transport's 3s cap,
   so a hang is still the race's to call). Losing the race (or a port error)
   reads as "the brain didn't answer", never as an empty history. */
const TURN_RECALL_RACE_MS = 1500
/** PLANNER slice 8: "forget that" (or it, this), said on its own */
const FORGET_THAT = /^(?:forget|drop)\s+(?:that|it|this)(?:\s+one)?[.!]?$/i
const QUERY_BRAIN_RACE_MS = 2500
/** exposed for the Settings health dot — same instance the store writes through */
export const mewBrain = brain
/** PERF 2: the brain stack's last load ended without the chunk, so a reload
    is what brings the brain back (lazy-load rule 7) */
export const mewBrainMissed = () => brainChunk.missed()
/** re-exported so the UI reads sidecar state through the store, not the adapter */
export type { SidecarStatus } from '../adapters/brain/sidecar'

/* the brain's copy of the rulebook, cached per session and refreshed after every
   remember/forget and on (re)connect. What APPLIES is always the merge with local
   memory (activePrefsFrom): local rules and forgets win, and brain-only rules join. */
let brainPrefs: PrefPayload[] | null = null
/* #71: every write to the cache is mirrored into state, so the memory console (a
   React surface) re-renders when the brain's list lands or changes */
function setBrainPrefs(prefs: PrefPayload[] | null): void {
  brainPrefs = prefs
  if (useMew.getState().brainPrefs !== prefs) useMew.setState({ brainPrefs: prefs })
}
/** `connected`: the brain just came on (boot, a reconnect, a restore's
    hydrate), the one time the legacy chat-digest import looks for pages */
function refreshBrainPrefs(connected = false): void {
  if (following) return // the writer's tab keeps the brain (task 77)
  if (connected) pullLegacyChatDigests()
  /* MEMORY S4: with brain records on, what the brain holds becomes local rows
     through the reconcile, and this cache stays empty */
  if (brainRecordsOn()) {
    setBrainPrefs(null)
    if (brainOn()) void records.reconcile().catch(() => {})
    return
  }
  if (!brainOn()) {
    setBrainPrefs(null)
    return
  }
  void brain.listPrefs().then((prefs) => {
    setBrainPrefs(prefs)
    replayLocalPrefs(prefs)
  })
}

let legacyDigestPull: { key: string; promise: Promise<void> } | null = null
function pullLegacyChatDigests(): void {
  if (!brainOn()) return
  if (typeof storage.getSyncValue !== 'function') return
  const key = effectiveBrainKey(useMew.getState().settings)
  if (legacyDigestPull?.key === key) return
  const promise = (async () => {
    /* the digest slugs come with the brain stack, and a port without the
       feed (a stand-in) has nothing to import */
    const stack = await brainChunk.load()
    const port = brainChunk.loaded()
    if (!stack || typeof port?.listChanged !== 'function' || typeof port.getPage !== 'function')
      return
    const marker = `${LEGACY_DIGESTS_MARKER}${key}`
    if ((await storage.getSyncValue(marker)) === true) return
    const feed = await brain.listChanged(undefined, { tag: 'chat-digest' })
    if (effectiveBrainKey(useMew.getState().settings) !== key) return
    const local = await storage.loadChatDigests()
    const known = new Set(local.map((digest) => stack.condensedChatSlug(digest.dayKey)))
    let imported = 0
    let failed = 0
    for (const change of feed.pages) {
      const match = /^week\/(\d{4}-\d{2}-\d{2})-chat$/.exec(change.slug)
      if (!match || known.has(change.slug)) continue
      if (effectiveBrainKey(useMew.getState().settings) !== key) return
      try {
        const page = await brain.getPage(change.slug)
        const lines = (page?.body ?? '')
          .split('\n')
          .filter((line) => line.startsWith('- '))
          .map((line) => line.slice(2))
        if (!page || !lines.length) {
          failed++
          continue
        }
        if (effectiveBrainKey(useMew.getState().settings) !== key) return
        const ts = Date.parse(page.updatedAt ?? change.updatedAt)
        await storage.putChatDigest({
          dayKey: match[1],
          lines,
          ts: Number.isFinite(ts) ? ts : 0,
        })
        known.add(change.slug)
        imported++
      } catch {
        failed++
      }
    }
    if (effectiveBrainKey(useMew.getState().settings) !== key) return
    if (imported) queueBackupSoon()
    if (failed) {
      log.warn('chat-digest/import', {
        note: `${failed} legacy digest page(s) stayed unchanged for a later retry`,
        imported,
      })
    } else {
      await storage.putSyncValue(marker, true)
    }
  })()
    .catch((err) => {
      log.warn('chat-digest/import', { note: 'legacy digest import will retry on reconnect' }, err)
    })
    .finally(() => {
      if (legacyDigestPull?.key === key) legacyDigestPull = null
    })
  legacyDigestPull = { key, promise }
}

/* #15: what the owner told MEW while the brain was away (or forgot since) reaches
   the brain once it answers. The plan comes from the pure merge rule
   (prefReplayPlan). A session ledger keyed by brain + rule + value makes each
   replay happen exactly once. Nothing is claimed unless the brain proves
   reachable, so a down brain is simply retried on the next connect.
   Task 72: the brain lists only its newest 30 preference pages, so a rule
   that list leaves out is asked for by its own page before it is written,
   and a launch with nothing changed writes nothing. A brain MEW has moved
   into takes each rule as its record (mirrorOff). */
const replayedPrefs = new Set<string>()
function replayLocalPrefs(fromBrain: PrefPayload[]): void {
  const s = useMew.getState()
  if (following || !s.hydrated || !brainOn()) return
  const plan = prefReplayPlan(s.memory, fromBrain)
  if (!plan.remember.length && !plan.forget.length) return
  const brainKey = effectiveBrainKey(s.settings)
  const listed = new Set(fromBrain.map(prefKey))
  void (async () => {
    /* the pages come with the brain stack (PERF 2): a stack that did not
       arrive claims nothing, and its landing replays (brainBack) */
    const stack = await brainChunk.load()
    if (!stack || !(await brain.health())) return
    const todo = [
      ...plan.remember.map((p) => ({
        p,
        id: `${brainKey}|${prefKey(p)}|${p.value}`,
        page: () => stack.prefPage(p),
      })),
      ...plan.forget.map((p) => ({
        p,
        id: `${brainKey}|${prefKey(p)}|forgotten`,
        page: () => stack.forgottenPrefPage(p),
      })),
    ].filter((t) => !replayedPrefs.has(t.id))
    if (!todo.length) return
    /* claim before the write, so a concurrent replay can't double it; a
       brain that went away releases what it did not take, and the next
       reachable connect replays it instead of the ledger remembering a
       write that never landed */
    for (const t of todo) replayedPrefs.add(t.id)
    const release = (from: number) => {
      for (const t of todo.slice(from)) replayedPrefs.delete(t.id)
    }
    let sent: number | null
    try {
      sent = await records.offWrite(
        todo.map((t) => prefRef(t.p)),
        { ifChanged: true }
      )
    } catch {
      return release(0)
    }
    let wrote = !!sent
    /* a brain MEW has not moved into takes the older pages; ingest never
       throws, so the brain is asked whether it is still there after each */
    if (sent === null)
      for (const [i, t] of todo.entries()) {
        if (!listed.has(prefKey(t.p)) && (await pageHolds(stack, t.page().slug, t.p.value)))
          continue
        await brainChunk.ingestWord(t.page())
        if (!(await brain.health())) return release(i)
        wrote = true
      }
    // re-read the brain's copy; no second replay, the ledger already holds these
    if (wrote)
      void brain.listPrefs().then((prefs) => {
        setBrainPrefs(prefs)
      })
  })()
}

/** Whether the brain's page at `slug` holds a rule with this value (a port
    that cannot read a page holds nothing it can show). */
async function pageHolds(stack: BrainStack, slug: string, value: string): Promise<boolean> {
  if (typeof brain.getPage !== 'function') return false
  const page = await brain.getPage(slug).catch(() => null)
  return !!page?.body && stack.parsePrefBody(page.body)?.value === value
}

const prefRef = (p: Pick<PrefPayload, 'kind' | 'match'>): StateRef => ({
  rec: 'preference',
  key: prefKey(p),
})
/** a learned rule's page, for mirrorOff */
const ruleOff = (rule: LearnedRule): [StateRef[], (k: BrainStack) => BrainPage[]] => [
  [{ rec: 'learned_rule', key: rule.match }],
  (k) => [k.learnedRulePage(rule)],
]

/** Task 72: with the switch off, a rule change still reaches a connected
    brain. A brain MEW has moved into (it holds mew/meta) takes the rule's
    record, as the outbox writes it, at its record's page; a brain never
    moved takes the older page, as before. When the brain does not answer,
    the rule stays here, and a standing rule goes with the next connect's
    replay. The older pages come with the brain stack (PERF 2). */
function mirrorOff(refs: StateRef[], older: (k: BrainStack) => BrainPage[]): Promise<void> {
  return records.offWrite(refs).then(
    async (sent) => {
      if (sent === null) await olderPages(older)
    },
    (err: unknown) => {
      log.warn('brain/off-write', { note: 'the change is kept on this device' }, err)
    }
  )
}

/** the older pages, once the brain stack is in; a stack that did not arrive
    sends none, and the rule stays here for the next connect's replay */
async function olderPages(older: (k: BrainStack) => BrainPage[]): Promise<void> {
  const k = await brainChunk.load()
  if (k) await Promise.all(older(k).map((p) => brainChunk.ingestWord(p)))
}

/** newest-first, deduped by kind+match — the standing rulebook, as data */
export function activePrefsFrom(
  memory: MemoryEvent[],
  fromBrain: PrefPayload[] | null
): PrefPayload[] {
  /* #15: ONE merge rule (domain/prefMerge.ts). Local rules and forgets win, and
     brain-only rules join. The brain's list used to REPLACE local memory whenever
     it held anything, dropping rules told to MEW while it was away and bringing
     back rules the owner had forgotten.
     MEMORY S4: with brain records on, the brain's rules are local rows, and
     every live rule applies at placement; PREF_CAP limits only the prompt
     (prefLinesFrom). With it off, exactly the merge above. */
  if (brainRecordsOn()) return localPrefState(memory).live
  return mergeActivePrefs(memory, fromBrain)
}

/** #71: the standing rulebook the owner sees — exactly what the planners read
    (the merge with the brain's list when a brain answered, local memory alone
    otherwise), plus which of those rules come from the brain alone. One selector
    for the memory console and the keyless "what do you know about me?" reply. */
export function standingRulebook(s: Pick<MewState, 'memory' | 'settings' | 'brainPrefs'>): {
  prefs: PrefPayload[]
  brainOnly: Set<string>
} {
  const fromBrain = brainIsOn(s.settings) ? s.brainPrefs : null
  return {
    prefs: activePrefsFrom(s.memory, fromBrain),
    brainOnly: brainOnlyPrefKeys(s.memory, fromBrain),
  }
}

/** Task 103: the history the readers count from (the usual, the realistic
    best, the energy bands, the insights): the events as recorded, read
    through the rulebook's names (domain/lifeTag.ts livedEvents), so a past
    session of something the owner keeps apart from work is not counted as
    work. One selector for the store and the views; it reads again only when
    memory, the week or the brain's rules change. */
let livedCache: {
  memory: MemoryEvent[]
  blocks: Block[]
  /** what the week gives the reading: its blocks tagged work by hand */
  owned: string
  fromBrain: PrefPayload[] | null
  records: boolean
  out: MemoryEvent[]
} | null = null
const ownedWork = (blocks: Block[]) =>
  blocks
    .filter((b) => b.tagBy === 'owner' && b.tag === 'work')
    .map((b) => `${b.dayKey}|${b.title}`)
    .join('\n')
export function livedMemory(
  s: Pick<MewState, 'memory' | 'blocks' | 'settings' | 'brainPrefs'>
): MemoryEvent[] {
  const fromBrain = brainIsOn(s.settings) ? s.brainPrefs : null
  const records = brainRecordsOn()
  const c = livedCache
  /* a drag changes the week and not its hand tags: the same history, the
     same array (reviewer-gate's yellow on #299) */
  const owned = c?.blocks === s.blocks ? c.owned : ownedWork(s.blocks)
  if (
    c?.memory === s.memory &&
    c.owned === owned &&
    c.fromBrain === fromBrain &&
    c.records === records
  ) {
    c.blocks = s.blocks
    return c.out
  }
  const out = livedEvents(s.memory, activePrefsFrom(s.memory, fromBrain), s.blocks)
  livedCache = { memory: s.memory, blocks: s.blocks, owned, fromBrain, records, out }
  return out
}

/** The rulebook a drag reads (PLANNER 1b): the drop's reply (dragMove) and
    the hover cue (useGridDrag) both take it from here, so the window and the
    held time the cue shows are the ones the reply names. */
export function dragRulebook(): PrefPayload[] {
  return activePrefsFrom(useMew.getState().memory, brainOn() ? brainPrefs : null)
}

/** the same rulebook, rendered for the context block: "match → value", in
    the positive wording (PLANNER slice 2). Priorities and budgets ride their
    own one-line blocks (<priorities>, <budgets>), so they are left out here. */
export function prefLinesFrom(
  memory: MemoryEvent[],
  fromBrain: PrefPayload[] | null,
  read: RuleRead = AS_SAID
): string[] {
  /* the prompt carries at most PREF_CAP rules (the merge already caps when
     brain records are off, so this changes nothing there); priorities and
     budgets ride their own context lines and take no cap slot */
  return activePrefsFrom(memory, fromBrain)
    .filter((p) => p.kind !== 'priority' && p.kind !== 'budget')
    .slice(0, PREF_CAP)
    .map((p) => prefLine(p, read))
}

/* Dev/design affordance: `?t=HH:MM` shifts the app clock so any moment of the
   day can be previewed deterministically (now-line, end-of-day, quiet hours);
   `?d=YYYY-MM-DD` shifts the DAY the same way (#304 — the Sunday ritual can be
   previewed midweek). Calendar math via setFullYear/setDate so DST can't skew
   the offset; both compose (`?d=…&t=17:05`). */
function clockOffsetMs(): number {
  if (typeof location === 'undefined') return 0
  const params = new URLSearchParams(location.search)
  const t = params.get('t')?.match(/^(\d{1,2}):(\d{2})$/)
  const d = params.get('d')?.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!t && !d) return 0
  const target = new Date()
  if (d) target.setFullYear(Number(d[1]), Number(d[2]) - 1, Number(d[3]))
  if (t) target.setHours(Number(t[1]), Number(t[2]), 0, 0)
  return target.getTime() - Date.now()
}
const CLOCK_OFFSET = clockOffsetMs()
const nowFn = () => Date.now() + CLOCK_OFFSET
/** The app clock (honors the ?t= override) — for UI that ticks faster than the store. */
export const clockNow = nowFn

/** A restore's answer: restored; no MEW backup in it (nothing changed); not
    here: another tab writes the profile now (task 77), and nothing changed.
    'needs-reload' and 'copy-waits' (PERF 6 G1): the restore waits for its
    way back, nothing imported; MEW's desktop side is out (a reload brings
    it), or the disk took no copy. */
export type ImportOutcome = 'restored' | 'not-a-backup' | 'not-here' | 'needs-reload' | 'copy-waits'
/** What restoreFrom made of a backup it was handed (one, by then) */
type RestoreTo = Exclude<ImportOutcome, 'not-a-backup'>

/** PERF 6 G1: what a restore that waits for its way back says, where the
    owner is looking (the Settings row, the offer's card, the chat). */
export const RESTORE_WAITS =
  'The restore waits for its way back: I write a copy of this week to disk before any restore, and that copy is still to be written. This week stays as it is, and the next try writes the copy first.'

export interface MewState {
  hydrated: boolean
  /** Task 77: whether this tab writes the profile or follows another */
  writerSeat: 'writer' | 'follower'
  /** Task 77: a change the owner made in this tab was refused because the
      seat had moved, so it is not in the week (until this tab writes again) */
  seatLostWrite: boolean
  /** Task 77 (M1): this tab took the seat and its launch read failed: it
      writes nothing until a read lands ("use MEW here" reads again) */
  seatReadFailed: boolean
  /** DATA-SAFETY M5: this device's copy did not open at the last start.
      Nothing is written until it opens (hydrate again: "try again now"). */
  openFailed: boolean
  blocks: Block[]
  captures: Capture[]
  /** The hydrated chat window (#250 phase 2): boot loads only the newest
      page from storage; scrolling up prepends older pages via
      loadEarlierChat. Appends land at the tail exactly as before — every
      tail-anchored reader (thread building, live streaming, nudge lookups)
      sees the same world it always did. */
  chat: ChatMessage[]
  /** True while storage holds chat older than the window's head — drives the
      session log's "· earlier ·" sentinel past the in-memory rows. */
  chatHasEarlier: boolean
  memory: import('../domain/types').MemoryEvent[]
  settings: Settings

  page: 'week' | 'settings' | 'inbox'
  view: 'focus' | 'week'
  /** Non-persisted first-run cursor (#306). `hasSeenOnboarding` is the gate that
      decides whether the modal shows at all; this says WHERE inside it we are:
      the concept tour (#160), then the three guided steps. It is deliberately
      not persisted — a refresh mid-onboarding restarts the tour, and completion
      is carried by the persisted flag, never this. */
  onboardingStep: 'tour' | 'keys' | 'calendar' | 'plan'
  /** Week view paging: 0 = this week, ±n weeks. */
  weekOffset: number
  focusedDayKey: string | null
  nowMs: number
  scrollToMsgId: string | null
  celebratePulse: number
  thinking: boolean
  /** Non-persisted: a short, positive label for what MEW is doing this turn
      ("placing blocks…", "checking your week…"). Set by the executors as each
      tool fires, rendered by the thinking row, cleared in speak's finally. */
  workingStatus: string | null
  /** Draft prompt text — held in the store so it survives a screen switch
      (Focus/Week/Settings unmount the composer, which would drop local state). */
  promptDraft: string
  /** Non-persisted: a message composed while a turn was in flight, parked to
      send as its own next turn the moment this one settles (#280 — the
      composer never locks). One slot, not a FIFO: a second Enter merges into
      it, so the drain in speak's finally sends exactly one combined turn. */
  queuedSpeak: string | null
  /** Non-persisted conversational referent (#320): the block a turn's executor
      last touched (single-block plan / move / edit / complete) or the user last
      tapped. "move it", "make that 45", "30 min earlier" resolve against it on
      every path — keyless included. Session context, never week state: not
      persisted, cleared on day rollover. One slot covers the vast majority; a
      wrong-block mutation is worse than a kind "which one?", so an absent or
      removed referent asks rather than guesses. */
  lastReferent: { blockId: string; ts: number } | null
  /** Non-persisted: the desktop sidecar brain's lifecycle, live from the
      shell's mew://brain-status beats ('off' on the web, or before the first
      beat). Settings renders it so a dead built-in brain is visibly dead —
      the user can always answer "is my brain on?" (#249). */
  brainSidecar: SidecarStatus
  /** Non-persisted (MEMORY S6b): the copy from before the last restore,
      held for this session (on the desktop it is also on disk; on the web
      it is gone after a reload). Its id names the chip that puts it back. */
  restoreSnapshot: { id: string; json: string } | null
  /** Non-persisted (PERF 6 G1): a Settings restore that waits for its way
      back, for the Settings row to say (with the reload chip when MEW's
      desktop side is out); the next pick answers it. */
  restoreWait: 'needs-reload' | 'copy-waits' | null
  /** Non-persisted (MEMORY S6b): what the last put-back set aside, kept the
      same way (on disk too on the desktop). Its id names the chip that
      brings it back. */
  putBackSnapshot: { id: string; json: string } | null
  /** Non-persisted (#71): the brain's copy of the standing rulebook, as last
      listed this session (null until a brain answers, or with the brain off).
      Mirrors the store's cache so the memory console can show brain-only rules. */
  brainPrefs: PrefPayload[] | null

  engine: EngineState
  lastActivityMs: number
  guardUntilMin: number | null
  guardDayKey: string | null
  queuedNudges: ChatMessage[]
  lastTickDay: string

  /* calendar sync */
  googlePicker: RemoteCalendar[] | null
  connecting: boolean
  syncing: boolean
  lastSyncAt: number
  syncError: string | null
  /** PERF 7: the reload line a calendar settings tap got when the calendar
      chunk was cut off; the Settings calendar card shows it with its chip
      (as it shows a connect's or a sync's NOT_LOADED.calendarSync). Both
      settle when the chunk lands. */
  calendarReload: string | null
  /** PERF 7 round 3: a Settings calendar tap waits for the calendar chunk.
      The card's chunk controls wait with it (pressed, aria-busy), so a
      second tap during the wait starts nothing; they free once it acts. */
  calendarLanding: boolean
  /** Desktop pause (#25): google needs a fresh sign-in and the browser may
      only open on a deliberate click — Settings shows `reconnect` while true. */
  needsReconnect: boolean

  /* power-user surface (#169/#170/#171): the command palette is a UI-only
     overlay; its open flag lives here so any shortcut (Cmd/Ctrl+K) and any
     close (Esc / outside click / a chosen action) share one source of truth.
     Search and quick-capture are read/additive actions below — neither is a
     new mutation path: search is read-only, quick-capture reuses the capture
     executor and the same slot proposer the rail already uses. The pane the
     next open lands on lives beside the flag for the same reason: hotkeys
     and the tray's quick-capture route (#283) must agree on it. */
  commandPaletteOpen: boolean
  commandPaletteMode: 'command' | 'search' | 'capture'

  /* weekly review (#346): a UI-only overlay flag, same discipline as the
     command palette — the offer's "show me", the command palette, and a dev
     seam all open it through openWeeklyReview(); Esc / "leave them" close it.
     The surface reads the pure presenter live, so a roll re-renders it. */
  weeklyReviewOpen: boolean

  /** The OS refused the global capture hotkey (#284) — owned by another app.
      Non-persisted, re-derived on every registration attempt; the Settings
      row reads it for the kind collision note. */
  hotkeyCollision: boolean
  /** Rebind (accelerator string) or disable (null) the OS-global capture
      hotkey. The shell is the validator: only a binding the OS accepted
      persists — a refusal flips hotkeyCollision and keeps the old binding
      working, in Settings and at the OS alike. Resolves with the outcome. */
  applyCaptureHotkey(accel: string | null): Promise<boolean>

  hydrate(): Promise<void>
  /** Task 77: claim this profile's writer seat, then hydrate as its writer,
      or show the week as storage holds it while another tab writes. */
  startProfile(): Promise<void>
  /** "use MEW here": this tab takes the profile; the other follows */
  takeOverHere(): Promise<void>
  /** Prepend the previous page of chat from storage onto the window (#250
      phase 2) — the session log calls this once its in-memory head is
      exhausted. Returns how many messages arrived (0 = history fully loaded);
      flips chatHasEarlier off on the final page. Concurrent calls coalesce. */
  loadEarlierChat(): Promise<number>
  /** Every locally held chat digest, including after a brainless restore. */
  loadChatDigests(): Promise<ChatDigest[]>
  tick(): void
  activity(): void
  interruption(): void
  /** One turn for what the owner said. `floor` keeps the turn on the rules
      floor: a chip's tap whose picture is the floor's reading (VIEW 5). */
  speak(text: string, opts?: { floor?: boolean }): Promise<void>
  /** The composer's one submit path (#280): consumes the draft and decides by
      turn phase — idle, this is speak(); mid-turn, the message queues (a
      second Enter merges: queued + newline + new, one combined turn). The
      phase decision lives here, not in the composer, so typing and Enter work
      at every phase. Whitespace-only text no-ops. */
  send(text: string): void
  /** Un-queue the parked message and put it back in the draft — a queued
      thought is never lost (any newer draft typing is kept below it). */
  cancelQueuedSpeak(): void
  /** Stop the in-flight turn (the composer's ■ / Esc). Aborts the live
      stream/fetch and clears the turn state; whatever already streamed or
      committed stays — an abort is the user's call, never a rollback, and
      never replayed through a fallback. No-op when nothing is mewing. With a
      message queued this IS stop-and-send: the settle drain in speak's
      finally fires it — same action, no second path. */
  stopSpeaking(): void
  /** Read-only history answer: real sums over the stretch the question names
      — this week, a past one ("last week", "two weeks ago"), or any span
      ("since August 1", "the last three weeks", "this month") — + brain recall
      color. Never mutates — chat is where the reply lands, via the tool. */
  queryBrain(question: string): Promise<string>
  /** PERF 2: resolves once the brain stack is in and every brain call made
      before this one has run (at once while the brain is off; never rejects).
      The brain's own calls wait for the stack by themselves: this is for a
      caller that turns the brain on and then reads what it did. */
  brainReady(): Promise<void>
  toggleComplete(blockId: string): void
  /** task 88: a done block opens again from its card's "Open again" (the
      dock's too): its mew leaves the count, a receipt says so, and "undo
      that" marks it done again */
  reopenBlock(blockId: string): void
  /** Record the conversational referent (#320) — the block the user just
      tapped (the detail card already knows its id). Keeps "it/that/this"
      resolving to what they're looking at, the same slot the executors set
      when they act, so a tap-then-"move it earlier" lands on the right block. */
  noteReferent(blockId: string): void
  /** A tap on a nudge's action. An answer to the restore offer gives the
      promise of its work, done and said (its chunk may load first). */
  nudgeAction(msgId: string, actionId: string): void | Promise<void>
  /* ── memory console (#330) — see & correct what MEW knows. Edits go through
     the same append-only memory the learn/remember paths write; a forget is
     honest (the rule is really gone from what applies, and recorded so it
     won't instantly re-learn). No brain/key needed — the local floor is the
     source of truth for what applies. */
  /** Confirm a learned task rule — a pending offer accepted, or an edited rule
      saved. Appends it to memory (newest per match wins) and mirrors to the
      brain when on; #328's resolver then applies it silently. */
  confirmTaskRule(rule: LearnedRule): void
  /** Forget a task rule for `match`: delete its learned_rule event(s) so it
      stops applying, and record a dismissal so repetition won't re-offer it at
      once. Covers a confirmed rule (deletes + dismisses) and a pending offer
      declined (dismisses only). */
  forgetRule(match: string): void
  /** Re-enable a dismissed/forgotten pattern: drop the dismissal so MEW may
      notice and offer it again. */
  reEnableRule(match: string): void
  /** Save a standing rule (stated preference) — the same remember path a typed
      rule takes; newest per kind+match wins. */
  saveStandingPref(pref: PrefPayload): void
  /** Forget a standing rule: delete its preference event(s) so it stops
      applying (and refresh the brain-backed cache). */
  forgetStandingPref(pref: PrefPayload): void
  /** MEMORY S4: what a reconcile took from the brain, already saved on the
      device, joins memory; one receipt line offers "undo that". */
  adoptBrainRecords(batch: BrainAdoption): void
  /** MEMORY S6: the move's one receipt; it takes the place of the answer to
      "keep it in my brain" when that answer is still waiting for it. */
  brainMovedIn(move: BrainMove): void
  /** Task 185: at the move (or a join), how many sample entries stay on this
      device, with "send them too"; says nothing when there are none. */
  sayKeptSample(): void
  /** MEMORY S6: the rules a delete in the brain let go here, with the rows
      each had, for the memory console to offer back (none while brain
      records are off). */
  keptRules(): Promise<KeptRule[]>
  /** MEMORY S6: bring back a rule let go by a delete in the brain, one undo
      step: a standing rule is told again; a learned rule is confirmed again
      and its "not learning" entry lifted. */
  bringBackRule(rule: { pref?: PrefPayload; rule?: LearnedRule }): void
  /** Set the ranked priorities (PLANNER slice 2), first first: one set per
      rank that changes, an entry left out is let go, one undo step. The memory
      console's reorder handles call it. */
  reorderPriorities(order: string[]): void
  /** Open the weekly review (#346) and return its data — a READ-ONLY presenter,
      like the memory console: it computes weeklyReview() over the local week +
      memory (no key, no I/O, no mutation) and flips the surface open. The offer
      chip, the command palette, and a dev seam all route here. */
  openWeeklyReview(): WeeklyReview
  /** Close the weekly review surface ("leave them" / Esc). */
  closeWeeklyReview(): void
  /** Roll the owner-SELECTED carried blocks forward into `targetWeekKey` — each
      lands on its same weekday and the original is marked rolled (week.roll, the
      evening roll's primitive), so it leaves the carried set and one "undo that"
      takes the whole roll back (#19). Only ids that pass isRollCandidate move
      (own + flexible + open): a mew, an external event, or a fixed-time block
      handed in is refused at the gate, so nothing rolls that the owner didn't
      pick from a legitimate carried set. Human-in-the-loop by construction. */
  rollForward(blockIds: string[], targetWeekKey: string): void
  /** Draft the owner's learned week-shape for `targetWeekKey` (#349) — confirmed
      rules, their recurrences, and learned energy bands, laid AROUND existing/
      external events by weekScaffold (pure, keyless). Presented as a plan-mode
      scenario the owner previews and accepts/tweaks/discards: proposing mutates
      NOTHING; only pickScenario places, through the executor. Empty signal ⇒ an
      honest "I don't know your week yet" line, never a guessed week. Default
      target is the coming week; the offer nudge and the command palette both
      route here. Returns whether a draft was posted (false = the honest-empty
      line, or the week already holds the shape). */
  proposeScaffold(targetWeekKey?: string): boolean
  /** Pick an option chip (#254): mark it picked, then post its reply as an
      ordinary user turn — the same speak() path as typing, so the model sees
      a normal message and the week still changes only via tools. Inert by
      law: a no-op once any option was picked, once a newer user message
      landed, or while a turn is in flight (a pick would race the live
      stream — the same phase gate send() queues on, #280). */
  pickChoice(msgId: string, choiceId: string): Promise<void>
  /** Pick a plan scenario (#293): liveness exactly the chips grammar — inert
      after any pick, after a newer user message, or while a turn is in flight.
      A live pick re-validates the stored quote against the LIVE week; stale
      refuses kindly and re-offers, fresh applies the stored places byte-
      exactly through the plan executor (snapshot taken first, so "undo that"
      as the very next turn reaches it). Synchronous end to end — the apply is
      one deterministic executor call, never a model round-trip (#102). */
  pickScenario(msgId: string, scenarioId: string): void
  focusDay(key: string | null): void
  setPage(page: 'week' | 'settings' | 'inbox'): void
  setView(view: 'focus' | 'week'): void
  /** Mark first-run onboarding as seen and persist it — one-way, fired when the
      user skips-all, completes the last guided step, or closes the modal. Resets
      the (non-persisted) cursor so a re-show would start clean. */
  dismissOnboarding(): void
  /** Advance the guided onboarding one step (#306): tour → keys → calendar →
      plan, and from plan → done (which dismisses). Every step's "later" and
      every step's success land here; nothing this walks through mutates a
      setting, so skipping forward always leaves clean defaults (the keyless
      floor, local-only calendar, an empty planned week). */
  advanceOnboarding(): void
  setPromptDraft(text: string): void
  /** Set the live working label for the current turn (null clears it). The
      executors call this; the thinking row reads it. Non-persisted. */
  setWorking(label: string | null): void
  setWeekOffset(offset: number): void
  /** Pull a block to start at the current minute (detail-card "Start now"). */
  startNow(blockId: string): void
  /** Stop a started block now; the remainder rolls to the next free slot. */
  interruptBlock(blockId: string): void
  /** Re-place a block in the next free slot today (else tomorrow morning). */
  moveToNextFree(blockId: string): void
  /** Direct-manipulation move from a week-grid drag to an exact day/start. The
      only mutation path for drag (the executor law) — and for the keyboard
      nudge/resize (#303), which commits through this same door: an optional
      durationMin resizes as it lands (keyboard Alt+arrows pass it; drag never
      does, so drag behavior is byte-unchanged). The drop lands where it falls
      (PLANNER slice 1b, owner answers Q1-Q3): over a fixed meeting, a calendar
      event (which becomes MEW's own copy; the calendar itself stays as it was),
      a protected block or protected rest, with the overlap named and "put it
      back" on screen. Returns 'moved' ('resized' when the length changed), or
      'noop' for a drop onto the block's own slot at its own length. 'external'
      and 'conflict' stay in the type for the view's bounce path, which a drop
      no longer takes. */
  dragMove(
    blockId: string,
    toDayKey: string,
    toStartMin: number,
    durationMin?: number
  ): 'moved' | 'resized' | 'external' | 'conflict' | 'noop'
  toggleProtected(blockId: string): void
  /** Delete a block outright from its detail card (#334) — the block-card remove
      affordance. Shares the chat proposal's confirm path (removeBlocksConfirmed):
      a DONE block's completion event goes too (never resurrects it as open), and
      it's undoable ("undo that"). The card owns the one-line confirm before it
      calls this; external (calendar) blocks aren't offered it (not ours). */
  removeBlock(blockId: string): void
  /** Promotion/demotion from the Focus orbit — the click writes attention;
      the center swap falls out of liveNow. Quiet: the swap IS the feedback. */
  setAttention(blockId: string, attention: 'focus' | 'background'): void
  /** Land an open capture in the first free 30-min slot (the same proposal +
      placement the when-where nudge's accept runs) — the rail's "place". */
  placeCapture(captureId: string): void
  clearScroll(): void
  updateSettings(patch: Partial<Settings>): void
  /* PERF 7: these calendar actions settle once the calendar chunk is in */
  cycleVisibility(calId: string, tag: VisibleTag): Promise<void>
  cycleDefaultTag(calId: string): Promise<void>
  /** Consume an exported .ics snapshot as external events (re-import updates).
      Resolves once the file is in (the .ics reader loads on first use). */
  importIcs(fileName: string, text: string): Promise<void>
  /** Full-state backup as JSON (API keys stripped — they stay on-device). */
  exportData(): Promise<string>
  /** Restore a backup, then re-hydrate the live store from storage. A file
      that holds no MEW backup changes nothing and gets one line; the outcome
      says which, for a caller that branches on it. */
  importData(json: string): Promise<ImportOutcome>
  /** DATA-SAFETY m2: Settings' restore picker. A file that does not open as
      a backup, or a restore that does not go through, keeps the week as it
      is; the line to show where the tap was comes back (null once restored:
      the restore says so in chat). */
  restoreFile(text: string | null): Promise<string | null>
  connectGoogle(): Promise<void>
  /** The deliberate click that ends a `needsReconnect` pause: interactive
      sign-in, then an immediate catch-up sync. The ONLY silent-path exit. */
  reconnectGoogle(): Promise<void>
  addGoogleCalendar(cal: RemoteCalendar): Promise<void>
  dismissPicker(): void
  disconnectCalendar(calId: string): Promise<void>
  syncNow(): Promise<void>
  /** PERF 7: the Settings calendar card asks for the calendar chunk when it
      opens (a first use), so its taps act in the same turn */
  warmCalendar(): Promise<void>
  /** Dev/scenario seam (#286): drive an inbound calendar listing through the
      REAL pull path — mergePull diffs it against the week exactly as runSync
      does, then the same rescue-offer pass runs — with no network and no
      OAuth. Each call is one complete simulated listing for its calendar
      (an event absent from a later call reads as deleted, same as a real
      pull). RC verification is one paste: window.__mewSimulatePull. An
      all-day entry (#27) rides the same seam: `allDay: true` (+ an inclusive
      `endDayKey` for a multi-day span); its clock span is ignored. */
  simulatePull(
    events: {
      eventId: string
      title: string
      startMin: number
      endMin: number
      dayKey?: string
      calId?: string
      optional?: boolean
      allDay?: boolean
      endDayKey?: string
    }[]
  ): void

  /** A part of MEW that loads on first use did not arrive (offline on the
      web, or a chunk gone after an update): one positive line with the
      "reload MEW" chip (state/reloadMew.ts), never twice in a row. */
  noteNotLoaded(line: string): void

  /* ── power-user surface (#169/#170/#171), all additive ─────────────── */
  /** Open the command palette on a pane ('command' unless asked otherwise),
      remembering where focus was so Esc can return it (the component
      restores the saved element). */
  openCommandPalette(mode?: 'command' | 'search' | 'capture'): void
  /** Close the palette. Idempotent — closing a closed palette is a no-op. */
  closeCommandPalette(): void
  /** Read-only global search (#170): blocks, captures, chat scored by
      domain/search and grouped by kind. Never mutates — the palette renders
      the result, the store stays still. */
  searchAll(query: string): Record<SearchKind, SearchHit[]>
  /** Quick-capture (#171): jot a title with no chat round-trip. 'open' (the
      default, or whenever autoPlace is false) queues a capture with NO
      when-where nudge; 'auto-place' lands it in today's first free 30-min slot
      and falls back to 'open' when the day is full. Returns what happened so
      the caller can toast it; the chat thread is never touched by the capture
      itself. autoPlace defaults to the user's quickCaptureMode setting. */
  quickCapture(
    title: string,
    autoPlace?: boolean
  ): { kind: 'open' | 'placed' | 'empty'; message: string }
  /* ── quick-capture inbox (#348) — capture holds no time; gbrain OFFERS a
     fitting slot the owner confirms; placement routes through the executor.
     The inbox IS the open-capture queue (#171 substrate), enriched. ───────── */
  /** Capture an intent that holds NO time — an open inbox item, no chat turn,
      no when-where interrupt (capture-now, place-later). Optional hints size a
      later offer. Returns the item so a surface can toast it. Never touches the
      week (MEW law: optional/unscheduled events hold no time). */
  capture(
    text: string,
    opts?: { tag?: Tag; durationMin?: number; energy?: 'deep' | 'admin' | 'health' }
  ): { kind: 'open' | 'empty'; item?: Capture; message: string }
  /** The owner CONFIRMS a slot for a waiting item → the executor places it (the
      same one-mutation path when-where accept and the rail use), marks it placed
      and links its block. Only the owner's confirm calls this — gbrain never
      auto-schedules. Returns false if the item is gone/placed or the day filled. */
  placeFromInbox(
    itemId: string,
    slot: { dayKey: string; startMin: number; durationMin?: number }
  ): boolean
  /** "not now" on an offer — keep the item WAITING (still open) and mark it
      offered today so the proactive offer doesn't nag again the same day. */
  dismissInboxOffer(itemId: string): void
  /** Drop a waiting item from the inbox for good (the surface's ×). */
  removeInboxItem(itemId: string): void
  /** The fitting-slot offers for the waiting items right now — pure fitOffers
      over the live week + local memory, keyless. Read-only: the surface renders
      them; a placement happens only on the owner's confirm. */
  inboxOffers(): InboxOffer[]
  /** Surface ONE proactive placement offer as a nudge the owner confirms — the
      top waiting item not already offered today. A store ritual (rides the
      tick, once per item per day), never an auto-schedule. */
  offerNextInboxPlacement(): void
  /** Jump to a block from a search hit: focus its day and surface its week so
      the card is on screen. Read-only navigation — no mutation. */
  revealBlock(blockId: string): void
  /** Jump to a chat message from a search hit: route to the week page and ask
      the session log to scroll the message into view (reuses scrollToMsgId). */
  revealChatMessage(msgId: string): void
}

/* ── helpers ──────────────────────────────────────────────────────── */

/** PERF 3: in dev builds and tests every block the store writes or loads is
    frozen, with the lists and objects it holds, so a change made in place
    throws where it is made instead of slipping past persistBlocks, which
    compares blocks by object. A production build drops this. */
function frozenBlock(b: Block): Block {
  if (import.meta.env.DEV) deepFreeze(b)
  return b
}
function deepFreeze(v: unknown): void {
  if (!v || typeof v !== 'object' || Object.isFrozen(v)) return
  Object.freeze(v)
  for (const x of Object.values(v)) deepFreeze(x)
}

function mewMsg(body: string, observation?: string): ChatMessage {
  return { id: uid(), role: 'mew', body, ts: nowFn(), ...(observation ? { observation } : {}) }
}

/* #325 — the acknowledgment vocabulary of a correction ("you're right", "good
   catch", "sorry"), longest-first so a phrase always wins over its own suffix
   ("right you are" before a bare match). Only correction/apology openers live
   here — not generic affirmations — so the classifier stays narrow. */
const ACK_PHRASES = [
  "you're absolutely right",
  'you are absolutely right',
  "you're totally right",
  "you're so right",
  "you're right about that",
  "you're right",
  'you are right',
  'right you are',
  "you're correct",
  'you are correct',
  'fair point',
  'fair enough',
  "that's fair",
  'good point',
  'good catch',
  'nice catch',
  'great catch',
  'my apologies',
  'my mistake',
  'my bad',
  'my fault',
  'apologies',
  'sorry about that',
  'so sorry',
  'sorry',
  'oops',
  'understood',
  'noted',
  'got it',
  'gotcha',
  'you got it',
  'i hear you',
].sort((a, b) => b.length - a.length)

/* #325 — is this streamed reply row nothing but acknowledgment? A correction
   should land as one "got it" plus one reshape, never a chain of "you're
   right / fair point / good catch". A row is acknowledgment-only when, after
   peeling the known ack phrases and the punctuation/fillers that join them,
   nothing is left AND at least one real phrase was peeled: the fix line
   ("moved dinner to 20:00 — here's the evening") always leaves a remainder, so
   it is never mistaken for grovel. Pure and exported for the guardrail's tests. */
export function isAcknowledgmentOnly(body: string): boolean {
  const trimEdges = (t: string) => t.replace(/^[\s,.!?;:—–-]+|[\s,.!?;:—–-]+$/g, '')
  let s = trimEdges(
    body
      .toLowerCase()
      .replace(/[*_`~#>]/g, ' ') // strip light-markdown emphasis
      .replace(/\s+/g, ' ')
      .trim()
  )
  if (!s) return false
  let peeledPhrase = false
  let changed = true
  while (changed && s) {
    changed = false
    /* a leading connective that joins two acks ("and sorry", "oh, you're right") */
    const defiller = s.replace(/^(and|but|also|so|oh|well|really|truly|again|totally|just)\b/, '')
    if (defiller !== s) {
      s = trimEdges(defiller)
      changed = true
      continue
    }
    for (const p of ACK_PHRASES) {
      const rest = s.slice(p.length)
      /* match only on a word/punctuation boundary — never chop "rightly" at "right" */
      if (s.startsWith(p) && (rest === '' || /^[\s,.!?;:—–-]/.test(rest))) {
        s = trimEdges(rest)
        peeledPhrase = true
        changed = true
        break
      }
    }
  }
  return peeledPhrase && s.length === 0
}

/** A model error's own user-facing line (`err.mewNote`), when the transport
    that threw it wrote one: trimmed, its closing period dropped so it reads
    inside MEW's aside. Null for every other error. */
export function mewNoteOf(err: unknown): string | null {
  const note = (err as { mewNote?: unknown } | null)?.mewNote
  if (typeof note !== 'string') return null
  const line = note.trim().replace(/[.\s]+$/, '')
  return line || null
}

/** The #254 chips message shape — one home, shared by the offer_choices
    executor and the sync-side rescue offers (#286), so the two paths can
    never drift. Chat-only by law: a pick posts the choice's reply as an
    ordinary user turn; the week changes only through tools. */
function choicesMsg(body: string, choices: ChatChoice[]): ChatMessage {
  return { id: uid(), role: 'mew', body, ts: nowFn(), choices: withPreviews(choices) }
}

/* SEC 3 (task 115): the changes a turn that read the web offers instead of making,
   in ONE message under its reply (B2): each change on its own line (the session
   log draws a side chip's line beside it) with its own "do it", then "do all N"
   and "keep things as they are". One change reads as its own sentence with "do
   it". The chips last until taken (B3), and a line's tap leaves the others live. */
const OFFER_DO = 'offer-do-'
const OFFER_ALL = 'offer-all-'
const OFFER_KEEP = 'offer-keep-'
/* T2: "do all" counts the lines not yet taken; with one left it names that one */
const doAllLabel = (left: number) => (left === 1 ? 'do the last one' : `do all ${left}`)
/** one chip of an offer as a tap leaves it: taken, or a "do all" still live that
    counts the `left` lines not yet taken (T2) */
function offerPicked(c: ChatChoice, ids: Set<string>, left: number): ChatChoice {
  if (ids.has(c.id)) return { ...c, picked: true }
  if (c.id.startsWith(OFFER_ALL) && !c.picked)
    return { ...c, label: doAllLabel(left), reply: doAllLabel(left) }
  return c
}
function offerMsg(offers: ToolOffer[]): ChatMessage {
  const n = uid()
  const today = dayKey(new Date(useMew.getState().nowMs))
  const one = offers.length === 1
  /* "do it" holds nothing a reply reader can draw: its preview says so, and the
     line above names the change */
  const unread = () => previewOf(today, [], [], { unresolved: true })
  const msg = choicesMsg(
    one
      ? offers[0].body
      : `This turn read the web, so these ${offers.length} changes wait for your tap, each on its own or all at once:`,
    [
      ...offers.map((o, i) => ({
        id: `${OFFER_DO}${n}-${i}`,
        label: 'do it',
        reply: 'do it',
        appliesTool: { name: o.name, input: o.input, line: o.line },
        lasting: true,
        side: !one,
        preview: unread(),
      })),
      ...(one
        ? []
        : [
            {
              id: `${OFFER_ALL}${n}`,
              label: doAllLabel(offers.length),
              reply: doAllLabel(offers.length),
              lasting: true,
              preview: unread(),
            },
          ]),
      {
        id: `${OFFER_KEEP}${n}`,
        label: 'keep things as they are',
        reply: 'keep things as they are',
        lasting: true,
        preview: previewOf(today, []),
      },
    ]
  )
  /* the lines quote the model's words: they show as written (R2) */
  return { ...msg, plain: true }
}

/* The chip reply reader (domain/replyPreview.ts) is code first paint can do
   without, so it loads in its own chunk once the week is on screen (hydrate
   starts it). A chip posted before it lands carries an `unresolved` preview
   (MEW works the change out at the pick, which is true of any chip until it is
   read), and is refilled from the reader the moment it arrives. */
let replyReader: typeof import('../domain/replyPreview') | null = null
let replyReaderLoad: Promise<void> | null = null
const unreadPreviews = new WeakSet<OptionPreview>()

/** Load the chip reply reader once; a failed chunk load tries again on the
    next call. Resolves when the reader is in. */
function loadReplyReader(): Promise<void> {
  replyReaderLoad ??= import('../domain/replyPreview').then(
    (m) => {
      replyReader = m
      refillUnreadPreviews()
    },
    () => {
      replyReaderLoad = null
    }
  )
  return replyReaderLoad
}

/* The day planner (domain/dayProposal.ts, PLANNER slice 6) runs once a
   morning and on propose_day, so it loads in its own chunk the same way:
   hydrate starts it, the morning pass waits for it before it burns its key,
   and propose_day awaits it. */
let dayPlanner: typeof import('../domain/dayProposal') | null = null
/** what a failed planner load tells the owner (lazy-load rule 7, the
    manager's ruling on reviewer-gate's line): a reload is the way through,
    and the day it was asked about stays as it is */
const plannerReload = (word: string, many = false) =>
  `The day planner is one reload away: reloading MEW brings it, and ${word} ${many ? 'stay as they are' : 'stays as it is'}.`
let dayPlannerLoad: Promise<void> | null = null
/** What waits for the planner chunk: each runs once a load lands, the first
    or a later one (task 132: a series' clash line, when its load failed) */
const afterPlanner = new Map<string, () => void>()

/** Load the day planner once; a failed chunk load tries again on the next
    call. Resolves when the attempt ends (`dayPlanner` says whether it is in). */
function loadDayPlanner(): Promise<void> {
  dayPlannerLoad ??= import('../domain/dayProposal').then(
    (m) => {
      dayPlanner = m
      afterPlanner.forEach((run) => run())
      afterPlanner.clear()
    },
    () => {
      dayPlannerLoad = null
    }
  )
  return dayPlannerLoad
}

/** PLANNER slice 6, one a morning: today's chat already holds a proposal for
    today, whichever path posted it (the morning pass, the owner's "propose
    today", a model's offer, or the other shapes after a set day). Every such
    chip asks for today again. The morning pass and hydrate's heal both read it. */
export function holdsTodayProposal(chat: readonly ChatMessage[], todayKey: string): boolean {
  return chat.some(
    (m) =>
      dayKey(new Date(m.ts)) === todayKey &&
      (m.choices ?? []).some((c) => DAY_SHAPE_CHIPS.has(c.id) && c.reply === 'propose today again')
  )
}
const DAY_SHAPE_CHIPS = new Set(['day-use', 'day-min', 'day-meals'])
/** an anchor's nearest room on a proposal (round of #298, check 8) */
const DAY_ROOM = 'day-room-'

/** What a chip's preview reads besides the week: the owner's hours, meeting
    buffer and plan-mode gear, and execPlan's length resolver. */
function previewCtx(s: MewState): ReplyPreviewCtx {
  return {
    hours: plannableOf(s.settings),
    bufferMin: s.settings.meetingBufferMin ?? 0,
    planMode: s.settings.planMode,
    lengthOf: planningReads?.lengthOf,
    prefs: planningReads?.prefs(),
  }
}

function readReply(s: MewState, reply: string, now: Date): OptionPreview {
  if (replyReader) return replyReader.replyPreview(s.blocks, reply, now, previewCtx(s))
  void loadReplyReader()
  const p = previewOf(dayKey(now), [], [], { unresolved: true })
  unreadPreviews.add(p)
  return p
}

/** The chips posted before the reader arrived, read now. */
function refillUnreadPreviews() {
  const unread = (c: ChatChoice) => !!c.preview && unreadPreviews.has(c.preview)
  const s = useMew.getState()
  if (!s.chat.some((m) => m.choices?.some(unread))) return
  const now = new Date(s.nowMs)
  const refilled: ChatMessage[] = []
  const chat = s.chat.map((m) => {
    if (!m.choices?.some(unread)) return m
    const next = {
      ...m,
      choices: m.choices.map((c) =>
        unread(c) ? { ...c, preview: readReply(s, c.reply, now) } : c
      ),
    }
    refilled.push(next)
    return next
  })
  useMew.setState({ chat })
  storage.putChat(refilled).catch(() => {})
}

/** Every chip MEW posts carries what its pick would do to the week (PLANNER
    slice 0), so the owner can see an option on the dial and the day list
    before choosing it. A chip built with its own exact preview keeps it; any
    other reads its reply against the live week, at the store clock and the
    owner's hours, through the same resolver the pick-time recheck uses, and
    marks what it cannot draw (domain/replyPreview.ts). */
function withPreviews(choices: ChatChoice[]): ChatChoice[] {
  const s = useMew.getState()
  const now = new Date(s.nowMs)
  return choices.map((c) => (c.preview ? c : { ...c, preview: readReply(s, c.reply, now) }))
}

/** Task 144 (m8): a turn whose keyless floor was out gets the floor's
    reload line as its answer. The turn notes it, so the model's note under
    that line says only the model's own part (modelOutLine). The returned
    read says whether the floor was out this turn. PERF 8 (B1): the whole
    floor's chunk, keylessOut, in place of the line reads' alone. */
function watchFloorOut(exec: ToolExecutor): () => boolean {
  let out = false
  const sayOut = exec.keylessOut
  exec.keylessOut = () => {
    out = true
    sayOut?.()
  }
  return () => out
}

/** Task 144 (m8): a model's note on a turn whose keyless floor was out. The
    floor handled nothing (its reload line says what brings it), so the note
    says the model's own part, per class, as the handled forms do (#153). */
function modelOutLine(
  own: string | null | undefined,
  kind: ReturnType<typeof classifyFailure>,
  local: boolean
): string {
  if (own) return `(${own}.)`
  switch (kind) {
    case 'auth':
      return `(your API key was rejected — open Settings to check it.)`
    case 'model':
      return `(that model was out of reach — check the model name in Settings.)`
    case 'rejected':
      return `(the model rejected that request.)`
    case 'busy':
      return local
        ? `(the local model was busy, also after a retry.)`
        : `(the model was busy just now.)`
    case 'dropped':
      return `(the connection to the model hiccuped.)`
    default:
      return `(the model was out of reach just now.)`
  }
}

/** The drift drop chip's exactness guard (#12): its reply resolves exactly as
    execRemove will (the day pin becomes the resolver's day) to block `id` and
    nothing else. It runs when the chip is offered AND again when it's picked:
    the reply's day words mean the day it's spoken, so a chip picked after
    midnight has to single out its block all over again. */
function dropReplySinglesOut(
  blocks: Block[],
  reply: string,
  now: Date,
  todayKey: string,
  id: string
): boolean {
  /* #94: the one chip resolver, in the keyless floor's chunk (PERF 8): with
     it out, no drop chip is offered, since none can be checked */
  const e = keyless.ready()?.chipReplyEffect(blocks, reply, now, todayKey)
  return (
    e?.kind === 'remove' &&
    Array.isArray(e.remove) &&
    e.remove.length === 1 &&
    e.remove[0] === id &&
    Array.isArray(e.candidates) &&
    !e.candidates.length
  )
}

/** The #293 scenario-picker message shape — the chips pattern with cards:
    ONE mew message carrying the engine's named placements. Chat-only data;
    the week changes only when pickScenario routes the stored places through
    the plan executor. */
function scenariosMsg(body: string, scenarios: StoredScenario[]): ChatMessage {
  return {
    id: uid(),
    role: 'mew',
    body,
    ts: nowFn(),
    /* a scenario's preview is its own quote: the places the pick will put */
    scenarios: scenarios.map((sc) => (sc.preview ? sc : { ...sc, preview: scenarioPreview(sc) })),
  }
}

/** The learn-from-doing offer (#327): ONE nudge carrying the candidate rule and
    two chips. The pick resolves DETERMINISTICALLY in nudgeAction — confirm
    stores the rule, dismiss records a dismissal — so the loop is identical
    keyless (no model reconstructs the rule from prose). The rule rides `payload`
    as JSON; `match` lets the pass see the pattern was already offered. */
function learnOfferMsg(c: RuleCandidate): ChatMessage {
  return {
    id: uid(),
    role: 'nudge',
    body: offerPhrase(c),
    ts: nowFn(),
    nudgeType: 'learn-offer',
    actions: [
      { id: 'confirm', label: 'yes, always', kind: 'primary' },
      { id: 'dismiss', label: 'not a rule', kind: 'secondary' },
    ],
    payload: { match: c.match, rule: JSON.stringify(candidateToRule(c)) },
  }
}

/** PLANNER slice 8: the same one offer for a priority or an "X after Y"
    pattern learned from what the owner does. The rule it keeps rides
    `payload.pref` as JSON (source 'observed', with its spec), so the pick
    resolves deterministically in nudgeAction, keyless as well; `match` is the
    pattern's key, which a "leave it off" tap keeps as the dismissal. */
function planOfferMsg(c: PlanCandidate): ChatMessage {
  const priority = c.pref.kind === 'priority'
  return {
    id: uid(),
    role: 'nudge',
    body: planOfferPhrase(c),
    ts: nowFn(),
    nudgeType: 'learn-offer',
    actions: [
      {
        id: 'confirm',
        label: priority ? 'yes, it matters' : 'yes, keep that order',
        kind: 'primary',
      },
      { id: 'dismiss', label: priority ? 'leave it off' : 'keep it loose', kind: 'secondary' },
    ],
    payload: { match: c.key, pref: JSON.stringify(c.pref) },
  }
}

/** The inbox placement offer (#348): ONE nudge carrying the fitting slot and two
    chips — gbrain OFFERS, the owner confirms. `place` resolves DETERMINISTICALLY
    in nudgeAction (placeFromInbox → the executor's one mutation path); `notnow`
    keeps the item waiting (dismissInboxOffer). The slot rides `payload` so a
    keyless confirm is identical — no model reconstructs it, nothing auto-places. */
function inboxOfferMsg(title: string, offer: InboxOffer, todayKey: string): ChatMessage {
  return {
    id: uid(),
    role: 'nudge',
    body: offerBody(title, offer, todayKey),
    ts: nowFn(),
    nudgeType: 'inbox-offer',
    actions: [
      { id: 'place', label: 'place it', kind: 'primary' },
      { id: 'notnow', label: 'not now', kind: 'secondary' },
    ],
    payload: {
      captureId: offer.itemId,
      dayKey: offer.dayKey,
      startMin: offer.startMin,
      durationMin: offer.durationMin,
    },
  }
}

/** The per-chunk paint path for ONE streaming mew reply (#281): the first delta
    creates the message row and flips `thinking` off; every later delta rewrites
    that same row immutably, so SessionRow's liveTail subscription repaints
    exactly one row per chunk. speak() drives it with live adapter chunks and
    the __mewSayStream dev hook drives it with scripted ones — one seam, so the
    e2e paint pin observes the real flush mechanics, never a simulation. */
function streamedReply() {
  let msgId: string | null = null
  let buffer = ''
  let reasoning: string | undefined // the model's pre-tool plan (#166)
  let sources: SourceRef[] | undefined // the pages the reply drew on (PLANNER 4)
  /* SEC 3: the pages this turn's search returned; it outlives closeRow, so every
     row of the turn carries it, and the rows opened so far are patched */
  let linkable: string[] | undefined
  const rows: string[] = []
  const extras = () => ({
    ...(reasoning ? { reasoning } : {}),
    ...(sources ? { sources } : {}),
    ...(linkable ? { linkable } : {}),
  })
  const flush = () => {
    if (msgId == null) {
      msgId = uid()
      rows.push(msgId)
      const msg: ChatMessage = {
        id: msgId,
        role: 'mew',
        body: buffer,
        ts: nowFn(),
        ...extras(),
      }
      useMew.setState((s) => ({ thinking: false, chat: [...s.chat, msg] }))
    } else {
      const id = msgId
      useMew.setState((s) => ({
        chat: s.chat.map((m) => (m.id === id ? { ...m, body: buffer, ...extras() } : m)),
      }))
    }
  }
  return {
    /** null until the first delta lands — no message row exists yet */
    get msgId() {
      return msgId
    },
    /** everything appended so far — speak's catch reads it for honest copy */
    get buffer() {
      return buffer
    },
    append(delta: string) {
      buffer += delta
      flush()
    },
    /** pin the pre-action plan to the message; it renders as a collapsible
        note. Before the row exists it parks here and rides the first flush. */
    attachReasoning(note: string) {
      reasoning = note
      if (msgId) flush()
    },
    /** pin the reply's sources (PLANNER 4) to the open row; they arrive at the
        end of the turn, so they land on the reply's last row. With no row open
        they park and ride the next flush, like the reasoning note. */
    attachSources(refs: SourceRef[]) {
      sources = refs
      if (msgId) flush()
    },
    /** SEC 3: the turn searched; a link in any of its rows opens only to these
        pages. Pins them to the open row, to every row this reply already
        closed, and to the rows it opens next. Returns the closed rows it
        changed, for the caller to save again. */
    attachLinkable(urls: string[]): ChatMessage[] {
      linkable = urls
      const closed = rows.filter((id) => id !== msgId)
      if (closed.length)
        useMew.setState((s) => ({
          chat: s.chat.map((m) => (closed.includes(m.id) ? { ...m, linkable: urls } : m)),
        }))
      if (msgId) flush()
      return useMew.getState().chat.filter((m) => closed.includes(m.id))
    },
    /** A tool card is about to land after reply text began (#282): detach the
        live row where it stands so post-tool deltas open a NEW mew row and the
        transcript stays strictly chronological (text → card → text). Returns
        the closed row — final now, the caller owns persisting or dropping it —
        or null when nothing has streamed yet (nothing to close). The parked
        reasoning is spent with the row it flushed into, never re-pinned. */
    closeRow(): ChatMessage | null {
      if (msgId == null) return null
      const closed = useMew.getState().chat.find((m) => m.id === msgId) ?? null
      msgId = null
      buffer = ''
      reasoning = undefined
      sources = undefined
      return closed
    },
  }
}

/* ── tool-call activity cards (#282) ─────────────────────────────────
   Every executor invocation leaves one role:'tool' receipt row in the log:
   appended as `running` BEFORE the tool touches anything, then settled
   immutably (id-matched replace, the same pattern as flush()) — `done` on
   return, `error` + a MEW-voiced note on throw. Cards OBSERVE the executor
   seam; they are never a second mutation path. Module-level beside
   streamedReply so the lifecycle is one tested unit: speak()'s wrappers feed
   it live, tests feed it a scripted run (the SessionWindow precedent). */

const cardLabel = (name: string, args?: Record<string, unknown>) =>
  toolCardLabel(name, { todayKey: dayKey(new Date(useMew.getState().nowMs)), ...args })

function openToolCard(name: string, args?: Record<string, unknown>): string {
  const { verb, target } = cardLabel(name, args)
  const card: ChatMessage = {
    id: uid(),
    role: 'tool',
    body: '',
    ts: nowFn(),
    tool: { name, verb, ...(target ? { target } : {}), state: 'running' },
  }
  useMew.setState((s) => ({ chat: [...s.chat, card] }))
  /* the running row persists too (same delta putChat as settle): a crash
     mid-tool must replay as `interrupted` on reload — an in-flight action
     that simply vanished from the receipt would be a silent lie */
  storage.putChat([card]).catch(() => {})
  return card.id
}

function settleToolCard(id: string, state: 'done' | 'error', note?: string, target?: string) {
  useMew.setState((s) => ({
    chat: s.chat.map((m) =>
      m.id === id && m.tool
        ? {
            ...m,
            tool: { ...m.tool, state, ...(note ? { note } : {}), ...(target ? { target } : {}) },
          }
        : m
    ),
  }))
  const settled = useMew.getState().chat.find((m) => m.id === id)
  if (settled) storage.putChat([settled]).catch(() => {})
}

/** Run one executor tool inside its card lifecycle. On throw the card settles
    `error` (MEW-voiced note), the raw error goes to log.error, and the throw
    travels on UNCHANGED — the SDK/model sees the failure exactly as before.
    A remove or a move that left the week as it was takes its card away, so
    "✓ taking it off" / "✓ moving it" names only what happened (task 138). */
export function runToolWithCard(
  name: string,
  args: Record<string, unknown> | undefined,
  run: () => string
): string
export function runToolWithCard(
  name: string,
  args: Record<string, unknown> | undefined,
  run: () => Promise<string>
): Promise<string>
export function runToolWithCard(
  name: string,
  args: Record<string, unknown> | undefined,
  run: () => string | Promise<string>
): string | Promise<string> {
  const id = openToolCard(name, args)
  const fail = (err: unknown) => {
    log.error(`tool/${name}`, { tool: name }, err)
    settleToolCard(id, 'error', TOOL_ERROR_NOTE)
  }
  const was =
    name === 'remove' || name === 'move' || name === 'plan' ? useMew.getState().blocks : null
  const done = () => {
    const now = useMew.getState().blocks
    /* task 144: a plan's row says the day and span its first block got (a
       ruled length, the nearest day with room), as the block and the receipt do */
    if (name === 'plan') {
      const ps = (args?.places ?? []) as Record<string, unknown>[]
      const old = new Set(was)
      const b = now.find((x) => !old.has(x) && x.title === ps[0]?.title)
      const todayKey = dayKey(new Date(useMew.getState().nowMs))
      const dayOffset =
        b &&
        Math.round((fromDayKey(b.dayKey).getTime() - fromDayKey(todayKey).getTime()) / 86_400_000)
      return settleToolCard(
        id,
        'done',
        undefined,
        b &&
          cardLabel(name, {
            ...args,
            todayKey,
            places: [
              { ...ps[0], dayOffset, startMin: b.startMin, endMin: b.endMin },
              ...ps.slice(1),
            ],
          }).target
      )
    }
    if (now !== was) return settleToolCard(id, 'done')
    useMew.setState((s) => ({ chat: s.chat.filter((m) => m.id !== id) }))
    storage.deleteChat([id]).catch(() => {})
  }
  try {
    const out = run()
    if (out instanceof Promise) {
      return out.then(
        (line) => {
          done()
          return line
        },
        (err) => {
          fail(err)
          throw err
        }
      )
    }
    done()
    return out
  } catch (err) {
    fail(err)
    throw err
  }
}

/** Honest replay (#282): a stored `running` card is a turn the app never got
    to settle (closed/crashed mid-tool). Map it to `interrupted` AT HYDRATION —
    never at render — so history can never wear a live shimmer. Returns the
    flipped rows separately so callers converge storage with the same delta
    putChat the live path uses. */
function interruptStoredToolCards(msgs: ChatMessage[]): {
  msgs: ChatMessage[]
  flipped: ChatMessage[]
} {
  const flipped: ChatMessage[] = []
  const mapped = msgs.map((m) => {
    if (m.role !== 'tool' || m.tool?.state !== 'running') return m
    const settled: ChatMessage = { ...m, tool: { ...m.tool, state: 'interrupted' } }
    flipped.push(settled)
    return settled
  })
  return { msgs: flipped.length ? mapped : msgs, flipped }
}

function nudgeMsg(n: NudgeInstance): ChatMessage {
  return {
    id: uid(),
    role: 'nudge',
    body: n.body,
    ts: nowFn(),
    nudgeType: n.type,
    nudgeLabel: n.label,
    footnote: n.footnote,
    actions: n.actions,
    payload: n.payload,
  }
}

/** a sentence's first letter in capitals */
const upFirst = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)

/** Factual collision note for tool results — names what the placement overlaps
    and whether each side can shift, so the model OFFERS to drift the flexible
    side rather than reactively re-placing the block it was just asked to set
    (#102: an explicit time is the user's judgment — place it, then offer). */
function clashNote(clash: Block[], prefs: PrefPayload[] = []): string {
  if (!clash.length) return ''
  /* a protected rest isn't "flexible": protect-rest owns it, so it's named the
     way #122 names it, with no offer to drift it */
  const rests = clash.filter((c) => !week.isFixedTime(c, prefs) && isProtectedRest(c))
  const parts = clash
    .filter((c) => !rests.includes(c))
    .map((c) => {
      const base = `${c.title.split('—')[0].trim()} ${fmtTime(c.startMin)}–${fmtTime(c.endMin)}`
      return week.isFixedTime(c, prefs)
        ? `${base} (fixed${c.optional ? ', tentative' : ''} — it holds its time)`
        : `${base} (flexible${DRIFT_OFFER_NOTE})`
    })
  return `${parts.length ? ` — note: it overlaps ${parts.join(' and ')}` : ''}${restRunsOver(rests)}`
}

/** PLANNER 1b: what a drop shares time with, in owner words and time order.
    A held block reads as `held` names it ("…, a fixed time"); own flexible
    work reads by name. A drag is the owner's gesture, so its reply carries
    these words, never the clash note written for the model. */
function dropOverlapNotes(
  blocks: Block[],
  dayKey: string,
  startMin: number,
  endMin: number,
  selfId: string,
  prefs: PrefPayload[],
  held: PlacementNote[]
): PlacementNote[] {
  return week
    .conflictsWith(blocks, dayKey, startMin, endMin, selfId, prefs)
    .sort((a, b) => a.startMin - b.startMin)
    .map(
      (c) =>
        held.find((n) => n.blockId === c.id) ?? {
          kind: 'overlaps' as const,
          text: `shares ${fmtTime(Math.max(c.startMin, startMin))}–${fmtTime(Math.min(c.endMin, endMin))} with ${c.title.split('—')[0].trim()}`,
          blockId: c.id,
        }
    )
}

/** A protected rest: sacred time protect-rest owns, never moved by a placement
    and never called flexible (#122) */
function isProtectedRest(b: Block): boolean {
  return b.tag === 'rest' && b.protected
}

/** #122's words for the protected rest a change runs over ('' when none):
    " — it runs over your evening walk 18:00–18:45" */
function restRunsOver(rests: Block[]): string {
  return rests.length
    ? ` — it runs over your ${andList(
        rests.map(
          (r) =>
            `${r.title.split('—')[0].trim().toLowerCase()} ${fmtTime(r.startMin)}–${fmtTime(r.endMin)}`
        )
      )}`
    : ''
}

/** #49: a GRANTED overlap — the owner said, in their own words this turn, that
    sharing time is fine. It covers their own FLEXIBLE blocks only: fixed-time
    and [calendar] blocks are scheduled around, never over, so a landing on one
    is refused (and a grant can't be read as licence to cover a meeting). */
function grantedOverlap(
  blocks: Block[],
  dayKey: string,
  startMin: number,
  endMin: number,
  selfId: string | undefined,
  prefs: PrefPayload[]
): { refuse: Block[]; shares: Block[] } {
  const clash = week.conflictsWith(blocks, dayKey, startMin, endMin, selfId, prefs)
  return {
    refuse: clash.filter((c) => week.isFixedTime(c, prefs)),
    shares: clash.filter((c) => !week.isFixedTime(c, prefs)),
  }
}
/** the receipt of a granted overlap: named plainly, no offer to drift */
function sharedTimeNote(shares: Block[]): string {
  if (!shares.length) return ''
  const names = shares.map(
    (c) => `${c.title.split('—')[0].trim()} ${fmtTime(c.startMin)}–${fmtTime(c.endMin)}`
  )
  return ` — it shares time with ${names.join(' and ')}, as you said`
}

/** With the mover's chunk out (task 105's cut): every block the new work
    lands on stays where it is, a fixed one as a fact and the rest named as
    sharing that time; protected rest as always. */
function staysAll(blocks: Block[], placed: Block, prefs: PrefPayload[]): CollisionDrift {
  const clash = week.isBackground(placed)
    ? []
    : week.conflictsWith(blocks, placed.dayKey, placed.startMin, placed.endMin, placed.id, prefs)
  const rest = (c: Block) => c.tag === 'rest' && c.protected
  return {
    drifts: [],
    fixed: clash.filter((c) => week.isFixedTime(c, prefs)),
    stuck: clash.filter((c) => !week.isFixedTime(c, prefs) && !rest(c)),
    rests: clash.filter((c) => !week.isFixedTime(c, prefs) && rest(c)),
  }
}

/** #324 own-vs-own collision drift — the placement-time sibling of #345's
    edit-time drift-offer. New explicit-time WORK landing on the user's own
    flexible blocks clears them out of its way in the SAME pass (meals re-anchor
    through the circadian scorer, everything else takes the nearest later gap)
    and the reply names what moved — no place-then-ask (#102 reversed). External
    and fixed blocks are never moved (the honest overlap note); a flexible block
    with no clean slot becomes an offer (offer_choices is the fallback, never a
    silent overlap). `blocks` MUST already include `placed`; returns the reshaped
    blocks, the reply fragment, and the drifted ids (for touched-day tracking). */
function driftReply(
  blocks: Block[],
  placed: Block,
  todayKey: string,
  nowMin: number,
  prefs: PrefPayload[],
  /* PLANNER 1b: a drag holds the owner's protected blocks where they are */
  holdProtected = false,
  /* #22: the owner's plannable day — a moved block stays inside it (task 105) */
  hours: PlannableHours = DEFAULT_PLANNABLE_HOURS
): {
  blocks: Block[]
  note: string
  /** the drift alone, in owner words (a drag names its overlaps itself) */
  driftNote: string
  driftedIds: string[]
  stuckIds: string[]
  /** PLANNER 5: blocks ranked above the new work, keeping their time */
  keptIds: string[]
  /** why those blocks keep their time, in owner words (a drag adds it too) */
  keptNote: string
} {
  /* the mover rides the day planner's chunk (domain/mover.ts), which hydrate
     loads; with it out, every block the new work lands on stays, named */
  const mover = dayPlanner
  if (!mover) void loadDayPlanner()
  const res = mover
    ? mover.driftCollisions(blocks, placed, todayKey, nowMin, prefs, holdProtected, hours)
    : staysAll(blocks, placed, prefs)
  let next = blocks
  const driftedIds: string[] = []
  const moved: string[] = []
  const placedBase = placed.title.split('—')[0].trim()
  for (const d of res.drifts) {
    next = week.move(next, d.block.id, d.toDayKey, d.toStartMin)
    driftedIds.push(d.block.id)
    const name = d.block.title.split('—')[0].trim()
    const where = d.toDayKey === placed.dayKey ? '' : `${dayInWords(d.toDayKey, todayKey)} `
    /* task 105 round 1: a move that bends the block's own rule says so */
    const bend =
      d.offUsual != null ? ` (off its usual ${fmtTime(d.offUsual)})` : d.bent ? ` (${d.bent})` : ''
    moved.push(`${name} to ${where}${fmtTime(d.toStartMin)}${bend}`)
  }
  const driftPart = moved.length ? ` — moved ${moved.join(', ')} to clear ${placedBase}` : ''
  // external/fixed never move — the same honest note clashNote has always given
  const fixedPart = clashNote(res.fixed, prefs)
  /* #12: no clean slot to drift to — the note states the fact only; the
     executor's offerDriftChoices turns it into a real choice (chips) */
  const stuckNames = res.stuck.map((b) => b.title.split('—')[0].trim())
  const stuckPart = stuckNames.length
    ? ` — ${stuckNames.join(' and ')} still ${stuckNames.length === 1 ? 'shares' : 'share'} that time`
    : ''
  /* task 105: a block with a usual time is never moved to clear anything */
  const heldPart = mover && res.held ? mover.heldNote(res.held) : ''
  /* #122: work over a protected rest stays where it was asked and the rest
     stays too, so the reply names the time it runs over; a rest the owner kept
     after protect-rest's one ask would otherwise go unmentioned */
  const restPart = restRunsOver(res.rests)
  /* PLANNER 5: a block the owner ranks above the new work keeps its time */
  const kept = res.kept ?? []
  const keptPart = kept.length ? ` — ${keptLine(kept, placedBase)}` : ''
  return {
    blocks: next,
    note: `${driftPart}${fixedPart}${stuckPart}${heldPart}${keptPart}${restPart}`,
    driftNote: driftPart,
    driftedIds,
    stuckIds: res.stuck.map((b) => b.id),
    keptIds: kept.map((b) => b.id),
    keptNote: keptPart,
  }
}

/** "Personal time comes before Paperwork in your priorities, so it keeps
    14:00–15:00": why a block stays where the new work wanted to be */
function keptLine(kept: Block[], placedBase: string): string {
  const names = kept.map((b) => b.title.split('—')[0].trim())
  const spans = kept.map((b) => `${fmtTime(b.startMin)}–${fmtTime(b.endMin)}`)
  const list = (xs: string[]) =>
    xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0]
  return `${list(names)} ${kept.length === 1 ? 'comes' : 'come'} before ${placedBase} in your priorities, so ${kept.length === 1 ? 'it keeps' : 'they keep'} ${list(spans)}`
}

/** Task 105: what moving block `id` to `to` would move out of its way, read
    by the same mover a typed time, a drag and a chip's tap run (driftReply,
    rule 4), so a chip's preview names exactly what its tap moves. Each such
    block is a ghost that `clears` the moved one; the note names each move
    ("moves Q3 deck to 18:00"). The words and ghosts are the planner chunk's
    (domain/mover.ts); with it out, the preview names nothing it moves, as
    its tap then moves nothing. */
function clearingFor(
  blocks: Block[],
  id: string,
  to: GhostSpan,
  todayKey: string,
  nowMin: number,
  prefs: PrefPayload[],
  hours: PlannableHours
): { ghosts: GhostBlock[]; note: PlacementNote | null } {
  const moved = week.move(blocks, id, to.dayKey, to.startMin)
  const landed = moved.find((b) => b.id === id)
  if (!landed || landed.tag !== 'work' || week.isBackground(landed))
    return { ghosts: [], note: null }
  if (!dayPlanner) return { ghosts: [], note: null }
  const d = driftReply(moved, landed, todayKey, nowMin, prefs, false, hours)
  return dayPlanner.clearingOf(blocks, d, id, to, todayKey)
}

function weekContext(
  s: MewState,
  recallLines: string[] = [],
  recallDegraded = false,
  rules: RuleRead = AS_SAID
): WeekContext {
  const now = new Date(s.nowMs)
  const todayKey = dayKey(now)
  const live = liveNow(s.blocks, todayKey, minOfDay(now))
  const lived = livedMemory(s) // task 103: history read through the rules
  const agg = aggregates(lived, now)
  const summary: string[] = []
  for (let i = 0; i < 7; i++) {
    const key = addDaysKey(todayKey, i)
    const day = week.blocksForDay(s.blocks, key)
    if (!day.length) continue
    const items = day
      .map(
        (b) =>
          `${fmtTime(b.startMin)}\u2013${fmtTime(b.endMin)} ${modelTitle(b, s.settings.calendars)} [${week.contextMarkers(b)}]`
      )
      .join(' · ')
    summary.push(`${i === 0 ? 'today' : fmtDowLong(key)} (${key}): ${items}`)
  }
  const insights = computeInsights(lived, agg, now)
  /* the conversational referent (#320), named for the keyed model so it
     resolves "it/that/the one after lunch" the SAME way the keyless floor does
     — one slot drives both paths, no drift. Only a live block qualifies (a
     removed referent names nothing). */
  const refBlock = s.lastReferent
    ? s.blocks.find((b) => b.id === s.lastReferent!.blockId)
    : undefined
  const referent = refBlock
    ? `${modelTitle(refBlock, s.settings.calendars, refBlock.title.split('—')[0].trim())} — ${refBlock.dayKey === todayKey ? 'today' : fmtDowLong(refBlock.dayKey)} ${fmtTime(refBlock.startMin)}`
    : undefined
  return {
    todayKey,
    todayLabel: fmtLongDate(now),
    nowLabel: fmtTime(minOfDay(now)),
    /* #22: the model reasons about the bounds instead of guessing them */
    plannableHours: plannableLabel(plannableOf(s.settings)),
    weekSummary: summary,
    ...(referent ? { referent } : {}),
    realisticBestH: agg.realisticBestH,
    mewsToday: live.mewsToday,
    insightLines: insights.lines,
    /* the full set rides along so the rules floor's `show insights` renders
       the same presenter rows as the Settings card (#287) */
    insights,
    /* the memory console, spoken (#330): the keyless "what do you know about
       me?" reply renders these — the SAME presenter the Settings console
       shows, over LOCAL memory (brain-off by law), so reply and card are one
       summary. Computed here so runIntent stays a pure render of ctx. */
    knownLines: consoleSummary(
      memoryConsole({
        events: s.memory,
        ...standingRulebook(s), // #71: the card's rulebook, brain rows only once it answered
        insights,
        energy: energyProfile(lived, agg, now), // #15: rhythm rows, parity with the card
      })
    ),
    recallLines,
    recallDegraded,
    brainOn: brainOn(),
    prefLines: prefLinesFrom(s.memory, brainOn() ? brainPrefs : null, rules),
    /* PLANNER slice 2: the ranking and the budgets, one line each */
    ...plannerContextLines(activePrefsFrom(s.memory, brainOn() ? brainPrefs : null), rules),
    /* the structured rulebook + open captures ride along un-rendered (#304):
       the keyless ritual route derives its default tasks from them */
    prefs: activePrefsFrom(s.memory, brainOn() ? brainPrefs : null),
    openCaptures: s.captures.filter((c) => c.status === 'open').map((c) => c.title),
    blocks: s.blocks,
    knownTitles: [
      ...new Set(
        s.memory.flatMap((e) => (e.kind === 'completed' && e.title ? [normTitle(e.title)] : []))
      ),
    ],
  }
}

/* ── store ────────────────────────────────────────────────────────── */

/** What one caller of the tool executor lends it (PLANNER slice 0). speak()
    passes all four for a chat turn; a caller outside a turn (the MCP bridge)
    passes what it has, and each one left out changes nothing visible: no flag
    to set, no label to show, no row to close, and every read-only query runs
    fresh. What a caller outside a turn gets in general is on makeExecutor. */
export interface ExecutorHooks {
  /** a tool that changes the week, or puts an ask on screen, is about to run */
  onAct?: () => void
  /** the short working label the thinking row shows while a tool runs */
  working?: (label: string) => void
  /** a tool card is about to land: close the live streamed row first (#282) */
  beforeCard?: () => void
  /** a read-only slot query repeated in one turn returns its first answer (#325) */
  dedupReadOnly?: (key: string, run: () => string) => string
}

/* set once, by the store below, the moment it is created (module load): the
   executor's wrappers reach the store's own exec* functions, so the literal
   lives inside the store and makeExecutor is its one door out */
let executorFactory: ((hooks: Required<ExecutorHooks>) => ToolExecutor) | null = null
/* the chat turn's phase, read and awaited from outside the store (slice 0
   review): set once, by the store below, beside executorFactory */
let turnPhase: { inFlight: () => boolean; settled: () => Promise<void> } | null = null
/* what the option previews read from the store's planning state, lent by the
   store below: the length a standing rule or the owner's history gives a task
   with none stated (execPlan's own resolver), and the owner's active rules */
let planningReads: {
  lengthOf: (title: string, tag: Block['tag']) => number | undefined
  prefs: () => PrefPayload[]
} | null = null

export const useMew = create<MewState>((set, get) => {
  /* desktop auto-backup: every persisted change marks the snapshot dirty; a
     30s coalescing timer writes ONE on-disk copy (keys already stripped by
     exportJson), through backupToDisk (DS-1: a seeded boot's offer holds the
     disk). Failures warn and wait for the next change — the backup must
     never block the week. No-ops outside the desktop shell. */
  let backupTimer: ReturnType<typeof setTimeout> | null = null
  let backupDirty = false
  /* when the queued backup writes: the sooner of its asks (PERF 22) */
  let backupDue = 0
  /* the settings a backup carries (keys stripped), as last written */
  let backedSettings = ''
  const flushBackup = async () => {
    /* task 77: a tab that follows writes no backup */
    if (following) return
    if (backupDirty) {
      backupDirty = false
      if (backupTimer) {
        clearTimeout(backupTimer)
        backupTimer = null
      }
      try {
        await backupToDisk()
      } catch (err) {
        log.warn('backup/write', { note: 'will retry on the next change' }, err)
      }
    }
    /* task 188 B2, m4: dirty is cleared as a write starts, so the flush
       (the exit's) also waits for every write still under way, whoever
       asked for it, a write a landing holds until it ends included */
    await backupsLanded()
  }
  /** One write per quiet window (coalesced): 30 s after a write. PERF 22:
      every backup carries all of chat, so a chat line alone asks for one
      within 10 minutes; the week's next write, that window or the window's
      close takes it, whichever is first. */
  const queueBackup = (wait = 30_000) => {
    if (!isTauri() || following) return
    backupDirty = true
    /* the sooner of the asks, on a timer armed afresh at each one, so the
       backup that waits always has a live timer (task 188: under a hold the
       way out leaves it waiting; a test harness that discards its pending
       timers leaves no handle that could hold a later ask back). A time that
       has passed while its timer had not run yet (a wake from sleep, a busy
       thread) is still the sooner one, so that backup writes at once (n1) */
    const now = Date.now()
    const due = backupTimer ? Math.min(backupDue, now + wait) : now + wait
    if (backupTimer) clearTimeout(backupTimer)
    backupDue = due
    backupTimer = setTimeout(
      () => {
        backupTimer = null
        void flushBackup()
      },
      Math.max(0, due - now)
    )
  }
  /* every way out (the window's close, the shell's exit, a reload, an
     update's restart) writes the backup that waits. A disk DS-1 holds (an
     offer open, or a backup kept first) stays as it is for the start that
     reads it: the way out keeps no copy and moves no offer (#341's round 4
     (e) for a reload; PERF 6: a reload is what brings the shell's calls, and
     the start after it keeps and offers the backup). The shell's close and
     exit carry the same check (task 188, the second of the two to land). A
     write already under way still lands first (m4). */
  const flushOnTheWayOut = () => (get().settings.backupHold ? backupsLanded() : flushBackup())
  registerCloseFlush(
    () => backupsUnderWay > 0 || (backupDirty && !get().settings.backupHold),
    flushOnTheWayOut
  )
  beforeLeave(flushOnTheWayOut)
  queueBackupSoon = queueBackup
  /* DS-1: the backup door's own lines; a new offer answers any earlier one */
  sayBackup = (message, settled) => {
    if (settled)
      for (const m of get().chat)
        if (m.nudgeType === 'restore' && !m.resolved && m.actions?.length)
          resolveNudge(m.id, settled)
    post([message])
  }
  /* DATA-SAFETY M5: the write keeper's lines and the backup queue. Every
     write of the owner's data queues a backup, a chat line's too (m5).
     PERF 11: only a write that changed what a backup holds: a settings write
     equal to the last one, keys aside (a backup carries none), queues none.
     PERF 22: a chat write waits for the chat window; the dated copy's day
     is the backup's own bookkeeping, so a change to it alone queues none */
  writeHooks.wrote = (table, settings) => {
    if (table === 'chat') return queueBackup(CHAT_BACKUP_MS)
    if (settings) {
      const { backupDatedDay: _day, ...held } = stripSecrets(settings)!
      const print = JSON.stringify(held)
      if (print === backedSettings) return
      backedSettings = print
    }
    queueBackup()
  }
  writeHooks.trouble = (err) => {
    log.warn('storage/write', { note: 'kept on screen, tried again every 30 s' }, err)
    void (async () => {
      /* on the desktop a backup now carries everything on screen: the export
         lays what is held over this device's copy */
      const written = isTauri() ? await backupToDisk().catch(() => null) : null
      post([storageNudge(written)])
    })()
  }
  writeHooks.recovered = () => post([mewMsg(heldLines.saved)])
  /* DATA-SAFETY M6: this device's copy was cleared while MEW ran (deleted,
     evicted). Everything the screen holds goes back into it, and one line
     says so; the chat older than the screen's window lives on in the backups
     on the desktop. Only after a start: before one, the screen holds none of
     the owner's week. */
  /** A backup of what the screen holds, for a download when this device's
      copy reads nothing: the week, captures, the chat on screen, memory and
      settings (keys stripped). The chat older than the screen's window and
      the day digests live in the backups from earlier days. */
  const screenCopy = () => {
    const s = get()
    return JSON.stringify(
      {
        blocks: s.blocks,
        captures: s.captures,
        chat: s.chat,
        memory: s.memory,
        chatDigests: [],
        settings: stripSecrets(s.settings),
      },
      null,
      2
    )
  }

  storage.onLost?.(() => {
    const s = get()
    /* the tab that writes puts it back, and says so (task 77): a follower's
       screen is the writer's week, read */
    if (!s.hydrated || following) return
    log.warn('storage/lost', { note: 'everything on screen is put back' })
    const back = (write: Promise<void>) => write.catch(() => {}) // the keeper holds a refusal
    void back(storage.putSettings(s.settings))
    void back(storage.putBlocks(s.blocks))
    void back(storage.putCaptures(s.captures))
    void back(storage.putMemory(s.memory))
    void back(storage.putChat(s.chat))
    void sayBackupLine((l) =>
      mewMsg(l.cleared(isTauri() ? backupPath().replace(/\/[^/]+$/, '') : null))
    )
  })
  /* PERF 16: what DS-1's answers to the offer (state/backupCare) use of the store */
  const offerDoor: OfferDoor = {
    latest: LATEST_FILE,
    offered: () => get().settings.backupOffer,
    held: () => heldBackup,
    hold: (json) => {
      heldBackup = json
    },
    save: saveMachineSettings,
    queueBackup,
    say: (body) => post([mewMsg(body)]),
    offer: (body, retry) => post([restoreNudge(body, retry)]),
    restore: restoreBackup,
    settleKeep,
    waits: (outcome) => {
      if (outcome === 'needs-reload') get().noteNotLoaded(NOT_LOADED.desktop)
      post([restoreNudge(RESTORE_WAITS)])
    },
  }

  /* Task 77: the two sides of one writer per profile (writer.ts). */
  let reread: ReturnType<typeof setTimeout> | null = null
  let leading: Promise<void> | null = null
  /** bumped at each change of seat: a read begun before one is stale */
  let seatTurn = 0
  /** The week as storage holds it, for a tab that follows: no heal and no
      pass, which are the writer's. */
  async function readStored() {
    const turn = seatTurn
    const loaded = await storage.load()
    const chatTotal = await storage.countChat().catch(() => loaded.chat.length)
    /* this tab took the profile while it read: what the writer loaded
       stands, and a write from this read would put back what it missed */
    if (!following || turn !== seatTurn) return
    const settings = { ...DEFAULT_SETTINGS, ...(loaded.settings ?? {}) }
    set({
      blocks: loaded.blocks,
      captures: loaded.captures,
      chat: loaded.chat,
      chatHasEarlier: chatTotal > loaded.chat.length,
      memory: loaded.memory,
      settings,
      engine: { lastFired: { ...(settings.nudgeLastFired ?? {}) }, lastDriftBlockId: null },
      hydrated: true,
      nowMs: nowFn(),
    })
  }
  /** Another tab writes the profile: this one stops writing, drops what it
      had waiting, and shows what storage holds. */
  function follow(): Promise<void> {
    following = true
    relaunching = false
    seatTurn++
    backupDirty = false
    if (backupTimer) clearTimeout(backupTimer)
    backupTimer = null
    preMutationSnapshot = null
    /* #291 M5: what the write keeper held for this tab's screen is not in
       the week, and a retry would be refused: it goes with the screen the
       writer's read replaces, and the line says a change here is not in it */
    const lost = storage.keeper.held() > 0
    storage.keeper.reset()
    /* task 171 (J1): an import's landing window goes with the seat, also
       one a failed read-back left open for the read that shows the import:
       a tab that follows writes nothing, and holds nothing for later */
    holdDropped()
    set({ writerSeat: 'follower', seatReadFailed: false, ...(lost ? { seatLostWrite: true } : {}) })
    return readStored()
  }
  /** This tab writes the profile now: it reads storage as a launch does. */
  function lead(): Promise<void> {
    following = false
    seatTurn++
    if (reread) clearTimeout(reread)
    reread = null
    preMutationSnapshot = null
    /* the claim is in; the doors open when the launch read lands (hydrate),
       and the pages open to the owner and the brain outbox boots on what it
       found (also in a tab that wrote before and followed since) */
    doorsOpen = false
    relaunching = true
    const turn = seatTurn
    return (leading = get()
      .hydrate()
      .then(
        () => {
          if (turn !== seatTurn) return // the seat moved on while it read
          /* #291 M5: the copy did not open (hydrate says so in its place):
             as a read that failed (M1), the doors stay shut, and the retry
             reads again through here */
          if (get().openFailed) return void set({ seatReadFailed: true })
          relaunching = false
          set({ writerSeat: 'writer', seatLostWrite: false, seatReadFailed: false })
          records.observe()
          asPass(sayHere)
        },
        (err: unknown) => {
          if (turn !== seatTurn) return
          /* M1: the read failed. The tab holds the seat but is not shown as
             the writer: its doors stay shut, and its line says the week did
             not read here, with the tap that reads it again */
          log.warn('writer/launch-read', { note: '"use MEW here" reads it again' }, err)
          set({ seatReadFailed: true })
        }
      ))
  }
  /** Receipts written in the other tab offer "undo that", which reaches only
      what is done here from now on: said once per take-over. One said at an
      earlier take-over that the owner has not written past goes, so swaps
      back and forth leave one line (nit a). */
  function sayHere() {
    const chat = get().chat
    const last = chat.findLastIndex((m) => m.body === SEAT_HERE_LINE)
    if (last >= 0 && last === chat.length - 1) return
    const earlier =
      last >= 0 && !chat.slice(last + 1).some((m) => m.role === 'user') ? chat[last] : null
    if (earlier) {
      set((s) => ({ chat: s.chat.filter((m) => m.id !== earlier.id) }))
      storage.deleteChat([earlier.id]).catch(() => {})
    }
    post([mewMsg(SEAT_HERE_LINE)])
  }

  /* persistence helpers (fire-and-forget; IndexedDB failures must never block the week) */

  /* PERF 3 (S1): the block rows storage holds, by id, as the very objects last
     written or loaded. The store never changes a block in place (every change
     is a new object; dev builds freeze each one, see frozenBlock), so a block
     whose object is the one stored is unchanged: a change writes the rows it
     touched and deletes the ones that left, never the whole history. A write
     that fails writes everything on the next change, and a delete that fails
     goes again with it, so storage heals as it did when every change wrote
     every row. */
  let storedBlocks = new Map<string, Block>()
  let rewriteAll = false
  const deleteAgain = new Set<string>()
  /** Storage was just loaded with or wholly replaced by `blocks` (a launch, a
      restore or an import, the first seed): they are its rows now. */
  const blocksStored = (blocks: readonly Block[]) => {
    storedBlocks = new Map(blocks.map((b) => [b.id, frozenBlock(b)]))
    rewriteAll = false
    deleteAgain.clear()
  }
  /** a block write failed: the next change writes every block */
  const writeAllNext = () => {
    rewriteAll = true
  }
  /* Task 147: the seed's print goes the moment the profile is the owner's,
     on every platform (DS-1 let it go only in the desktop's backup), so no
     later change prints the week to ask. Asked once a turn after a block,
     capture or message of the owner's is saved, from the state that saved
     it; with no print left it costs nothing. */
  let seedAsked = false
  const seedMayGo = () => {
    if (seedAsked || !get().settings.seedPrint) return
    seedAsked = true
    queueMicrotask(() => {
      seedAsked = false
      const s = get()
      if (s.hydrated && s.settings.seedPrint && !untouchedSeed(s.settings.seedPrint, s))
        void saveMachineSettings({ seedPrint: undefined })
    })
  }
  const persistBlocks = (blocks: Block[]) => {
    seedMayGo()
    const next = new Map(blocks.map((b) => [b.id, frozenBlock(b)]))
    const put = rewriteAll ? blocks : blocks.filter((b) => storedBlocks.get(b.id) !== b)
    const gone = [...storedBlocks.keys(), ...deleteAgain].filter((id) => !next.has(id))
    storedBlocks = next
    rewriteAll = false
    deleteAgain.clear()
    if (put.length) storage.putBlocks(put).catch(writeAllNext)
    if (gone.length)
      storage.deleteBlocks([...new Set(gone)]).catch(() => {
        for (const id of gone) deleteAgain.add(id)
      })
  }
  const persistChat = (msgs: ChatMessage[]) => {
    if (msgs.some((m) => m.role === 'user')) seedMayGo()
    return storage.putChat(keepModelCopy(msgs)).catch(() => {})
  }
  /* the brain lines MEW holds for a heads-up and the Monday review */
  const heldBrain = () => [...Object.values(personRecall).flat(), ...(weekColor?.lines ?? [])]
  /* SEC 5b (task 163): the outside text the week holds now (outsideOf): each calendar
     event's names, the brain lines MEW holds, and each standing rule's match that keeps
     where its words came from. Kept while the week, the calendars, those lines and the
     rulebook stay as they are, so a turn that changes nothing reads it (and leaks'
     index of it) once. */
  let outsideKept: {
    blocks: Block[]
    calendars: ConnectedCalendar[]
    lines: string
    memory: MemoryEvent[]
    prefs: PrefPayload[] | null
    outside: Outside
  } | null = null
  const outsideNow = (): Outside => {
    const { blocks, settings, memory } = get()
    const brain = heldBrain()
    const lines = brain.join('\n')
    const prefs = brainOn() ? brainPrefs : null
    const kept = outsideKept
    if (
      kept?.blocks === blocks &&
      kept.calendars === settings.calendars &&
      kept.lines === lines &&
      kept.memory === memory &&
      kept.prefs === prefs
    )
      return kept.outside
    const marked = activePrefsFrom(memory, prefs).filter((p) => p.takenFrom != null || p.fromBrain)
    const outside = outsideOf(blocks, settings.calendars, brain, marked)
    outsideKept = { blocks, calendars: settings.calendars, lines, memory, prefs, outside }
    return outside
  }
  /* SEC 5b: the brain lines the model was handed (a turn's <brain-recall>, its
     query_brain answers), so a rule it copies from one keeps the brain's mark. They
     outlast the turn: the plan route's Claude Code keeps earlier turns' answers in its
     context. The latest BRAIN_SHOWN of them, in memory only. */
  const BRAIN_SHOWN = 200
  let brainShown: string[] = []
  const showBrain = (lines: readonly string[]) => {
    if (!lines.length) return
    brainShown = [...brainShown.filter((l) => !lines.includes(l)), ...lines].slice(-BRAIN_SHOWN)
  }
  /** SEC 5b: where a rule's match came from, when it repeats outside text: a
      calendar's event in the week, else a brain line the model was handed or MEW
      holds. */
  const marksFor = (match: string): Pick<PrefPayload, 'takenFrom' | 'fromBrain'> => {
    const from = markOf(match, get().blocks)
    if (from != null) return { takenFrom: from }
    return brainMarkOf(match, [...brainShown, ...heldBrain()]) ? { fromBrain: true } : {}
  }
  /* the calendar event a nudge is about, when its block is one; a heads-up carries
     the brain's lines besides */
  const aboutOf = (m: ChatMessage) => {
    const b = get().blocks.find((x) => x.id === m.payload?.blockId)
    const event = b && wordsFrom(b) != null ? aboutEvent(b, get().settings.calendars) : undefined
    return m.nudgeType === 'heads-up' ? carrying(event) : event
  }
  /* A line MEW saves keeps the model's copy of its words (threadCopy) when they name
     outside text, so a later turn's thread reads them quoted even after the event is
     gone */
  function keepModelCopy(msgs: ChatMessage[]): ChatMessage[] {
    const lines = msgs.filter((m) => m.role !== 'user' && m.role !== 'tool' && m.modelBody == null)
    if (!lines.length) return msgs
    const outside = outsideNow()
    const copies = new Map<string, string>()
    for (const m of lines) {
      const modelBody = threadCopy(m.body, outside, aboutOf(m))
      if (modelBody !== m.body) copies.set(m.id, modelBody)
    }
    if (!copies.size) return msgs
    const kept = (m: ChatMessage) => (copies.has(m.id) ? { ...m, modelBody: copies.get(m.id)! } : m)
    set((s) => ({ chat: s.chat.map(kept) }))
    return msgs.map(kept)
  }
  /* with brainRecords on, the outbox writes the rows with their marks; if it
     cannot (its chunk failed to load, its ledger failed), the rows are saved
     the plain way, and the next boot's safety net marks again any page that
     had already landed */
  const persistMemory = (evs: MewState['memory']) => {
    if (!evs.length || following || !doorsOpen) return // the ledger is outside writerOnly
    const owners = ownersWrite()
    if (brainRecordsOn()) {
      records.save(evs).catch((err) => {
        if (seatMovedError(err)) return seatMovedUnder(owners)
        log.warn('brain-outbox/save', { note: 'saved on the device without a mark' }, err)
        storage.putMemory(evs).catch(() => {})
      })
      queueBackup() // the outbox writes the rows itself, past the keeper's hook
    } else storage.putMemory(evs).catch(() => {})
  }
  /* undo (#162) clears the memory events its reversed tool logged (a completion,
     a drift mark, a stated preference) — the only path that retracts a logged
     event (memory is otherwise append-only). */
  const persistDeleteMemory = (ids: string[]) => {
    if (!ids.length || following || !doorsOpen) return
    const owners = ownersWrite()
    if (brainRecordsOn()) {
      records.remove(ids).catch((err) => {
        if (seatMovedError(err)) return seatMovedUnder(owners)
        log.warn('brain-outbox/remove', { note: 'removed on the device without a mark' }, err)
        storage.deleteMemory(ids).catch(() => {})
      })
      queueBackup() // the outbox writes the rows itself, past the keeper's hook
    } else storage.deleteMemory(ids).catch(() => {})
  }
  /* PERF 11: each write below queues its backup through the keeper's hook
     (writeHooks.wrote), so a change that writes nothing queues none */
  const persistSettings = (st: Settings) => {
    if (!heldSettings(st)) storage.putSettings(st).catch(() => {})
  }
  /** Task 171 (C): an import that did not land: the window closes on the
      store's own settings, with what was written meanwhile */
  function holdReleased() {
    const held = holdLaid(get().settings)
    if (held.laid) {
      set({ settings: held.settings })
      persistSettings(held.settings)
    }
    if (held.sync) void get().syncNow()
  }
  /** Task 171 (m1): a way back opens the window before its copy is taken
      (restoreNow, keepPutBackCopy). One that stops before its import closes
      the window it opened (`mine`): with the seat when that moved
      (holdDropped), or on the store's own settings (holdReleased). A window
      open from before (a read-back that failed) waits for the hydrate that
      shows its import. */
  function holdLetGo(mine: LandingHold | null) {
    if (!mine || landingHold !== mine) return
    if (seated()) holdReleased()
    else holdDropped()
  }
  const persistCaptures = (cs: Capture[]) => {
    seedMayGo()
    if (cs.length) storage.putCaptures(cs).catch(() => {})
  }
  /* undo (#162) may take back a capture a tool jotted this turn — the only path
     that deletes one (a placed capture is updated in place, never removed). */
  const persistDeleteCaptures = (ids: string[]) => {
    if (!ids.length) return
    storage.deleteCaptures(ids).catch(() => {})
  }
  const dismissedSet = () => new Set(get().settings.dismissedEvents ?? [])
  /* PERF 7: what the calendar and settings actions' bodies (in the calendar
     chunk, calendarActions.ts) read and write */
  const calendarDeps: CalendarDeps = {
    get,
    set,
    say: (body) => post([mewMsg(body)]),
    persistSettings,
    persistBlocks,
    dismissedSet,
    storage,
    seatHeld,
  }
  /** Calls of loadCalendar between their ask and the end of their act, and
      what waits for them all: the sync a cut-off chunk owed, and a sync
      that loaded the chunk itself. */
  let calendarWaiters = 0
  let afterCalendarActs: (() => void)[] = []
  /** Settles once every act that waited on the calendar chunk's load has
      run; at once when none waits. */
  const calendarActsRun = () =>
    new Promise<void>((done) => {
      if (calendarWaiters === 0) done()
      else afterCalendarActs.push(done)
    })
  /** The calendar chunk's load, then `act` (the tap that asked for it).
      Once it lands, the card's reload line and a connect's or sync's
      NOT_LOADED line are settled: what they named is in. Callers ask
      `calendarLive.ready()` first, so a caller that finds the chunk in goes
      on in the same turn.

      A sync cut off from the chunk runs once it lands, after every act that
      waited on the same load: it reads the calendars and the matrix those
      acts leave, so a disconnect's calendar is out of it and a visibility
      tap's push goes out with it (round 3). */
  const loadCalendar = async (act?: (chunk: CalendarChunk) => unknown) => {
    calendarWaiters++
    try {
      const chunk = await calendarLive.load()
      if (!chunk) return null
      const { calendarReload, syncError } = get()
      const syncWaited = syncError === NOT_LOADED.calendarSync
      if (syncWaited) calendarSyncOwed = true
      if (calendarReload || syncWaited)
        set({
          calendarReload: null,
          ...(syncWaited ? { syncError: null } : {}),
        })
      if (act) await act(chunk)
      return chunk
    } finally {
      if (--calendarWaiters === 0) {
        const waiting = afterCalendarActs
        afterCalendarActs = []
        for (const done of waiting) done()
        /* the sync cut off from the chunk, now that it is in and the taps
           have acted (the status line reads the last sync that ran, so this
           one runs to say it) */
        if (calendarSyncOwed) {
          calendarSyncOwed = false
          void get().syncNow()
        }
      }
    }
  }
  let calendarSyncOwed = false
  /** When a calendar sync was last tried, run or cut off: the tick's back-off
      clock. lastSyncAt is the last sync that ran, which the card shows. */
  let syncTriedAt = 0
  /** One of those actions: in the same turn when the chunk is in, else once
      it loads, ahead of a sync it owed; a load that fails says `missing`
      (the reload line) and changes nothing: in the chat, or on the Settings
      calendar card where the tap was (`onCard`). The promise settles once
      the action has run. */
  const withCalendar = async (
    act: (chunk: CalendarChunk) => unknown,
    missing: string,
    onCard = false
  ) => {
    /* task 171 (C): a tap while an import lands acts on its tables */
    if (landingHold) await landingHold.shown
    const ready = calendarLive.ready()
    if (ready) return void (await act(ready))
    /* a card tap: the card's controls wait with it (round 3) */
    if (onCard && cardWaits++ === 0) set({ calendarLanding: true })
    try {
      if (await loadCalendar(act)) return
    } finally {
      if (onCard && --cardWaits === 0) set({ calendarLanding: false })
    }
    return onCard ? set({ calendarReload: missing }) : get().noteNotLoaded(missing)
  }
  let cardWaits = 0
  /* tombstone imported events the user deleted or took ownership of (moved/
     edited) — a re-sync (mergePull reads dismissedEvents) won't resurrect them. */
  const dismissExternal = (blocks: Block[]) =>
    /* every copy of the meeting (#80): one on two calendars stays taken over whole */
    dismissKeys(blocks.flatMap((b) => linkKeys(b.external)))
  const dismissKeys = (keys: string[]) => {
    if (!keys.length) return
    const cur = get().settings
    const next = {
      ...cur,
      dismissedEvents: [...new Set([...(cur.dismissedEvents ?? []), ...keys])],
    }
    set({ settings: next })
    persistSettings(next)
  }
  /** the way back from dismissExternal: these events read from their calendar
      again on the next sync (undo, and "put it back" on a moved event) */
  const liftTombstones = (keys: string[]) => {
    const lift = new Set(keys)
    const cur = get().settings
    const dismissed = cur.dismissedEvents ?? []
    if (!dismissed.some((k) => lift.has(k))) return
    const next = { ...cur, dismissedEvents: dismissed.filter((k) => !lift.has(k)) }
    set({ settings: next })
    persistSettings(next)
  }
  /** detach an imported block from its source so the user's change sticks */
  const detachExternal = (blocks: Block[], id: string): Block[] =>
    blocks.map((b) => (b.id === id ? ownCopy(b) : b))

  /* desktop self-update: the shell stages the download and announces it;
     MEW offers a restart in chat and installs only on accept — an update
     never restarts a running week by itself. The shell can announce before
     the store hydrates, so the version parks until chat exists. */
  let stagedUpdateVersion: string | null = null
  const offerUpdate = (version: string) =>
    post([
      {
        id: uid(),
        role: 'nudge',
        body: `v${version} is downloaded and ready — restart when you like and it's yours. I'll keep running this one until then.`,
        ts: nowFn(),
        nudgeType: 'update',
        nudgeLabel: 'update ready',
        actions: [
          { id: 'restart', label: 'restart now', kind: 'primary' },
          { id: 'later', label: 'not now', kind: 'secondary' },
        ],
      },
    ])
  /* subscribed from hydrate(), not at store creation: module-init order is
     undefined for test fakes (TDZ), and an update can't precede a boot anyway */
  let updateOffersSubscribed = false
  function subscribeUpdateOffers() {
    if (updateOffersSubscribed) return // hydrate re-runs (restore); one listener is plenty
    updateOffersSubscribed = true
    onUpdateReady((version) => {
      if (get().hydrated) offerUpdate(version)
      else stagedUpdateVersion = version
    })
  }

  /* desktop sidecar brain: the shell spawns `gbrain serve` and hands the
     webview {url, token} — zero user setup. The endpoint can land before or
     after hydrate (the shell both stores it and emits an event), and lands
     again with fresh credentials after a health-restart; module state in
     adapters/brain/sidecar absorbs every ordering. Each handshake also
     refreshes the pref cache: the brain that just came on must serve the
     always-on rulebook, not only receive the senses' writes. The shell's
     status beats land in state (brainSidecar) so Settings renders the
     lifecycle live — a spawn that never succeeds is visible, not silent. */
  let sidecarSubscribed = false
  function connectSidecarBrain() {
    if (sidecarSubscribed || !isTauri()) return
    sidecarSubscribed = true
    onBrainStatus((status) => {
      setSidecarStatus(status)
      set({ brainSidecar: sidecarStatus() })
    })
    onBrainEndpoint((e) => {
      setSidecarBrain(e)
      set({ brainSidecar: sidecarStatus() })
      refreshBrainPrefs(true)
      maybeBackfillBrain()
    })
    /* pull both snapshots too: the shell beats "starting" while React is
       still mounting, and a reload after the give-up gets no beat ever —
       event-only status would show the retired "Off" copy for the first-boot
       PGLite window (up to 90s) and forget "unavailable" for the session */
    void Promise.all([brainEndpoint(), brainStatus()]).then(([e, s]) => {
      adoptSidecarSnapshot(e, s)
      if (e) {
        refreshBrainPrefs(true)
        maybeBackfillBrain() // pre-hydrate adoptions are re-offered by hydrate's own call
      }
      set({ brainSidecar: sidecarStatus() })
    })
  }

  /* ── system tray (#283): remote controls + the shell metronome ─────────
     Every tray route lands on a door that already exists — toggleComplete
     (the checkbox's path), startNow (the start-by nudge's accept), the
     quick-capture overlay — never a second mutation path. The shell's 60s
     mew://tick keeps tick() honest while the window hides to the tray:
     webview timers throttle there, and the 5-min syncNow gate rides on
     tick, so the hidden-window sync cadence hangs off the shell clock. */
  const quietTrayToast = (body: string) =>
    notifier.mirror({ title: 'MEW', body, tag: 'tray', onClick: () => {} })
  let shellTraySubscribed = false
  function connectShellTray() {
    if (shellTraySubscribed || !isTauri()) return
    shellTraySubscribed = true
    onShellTick(() => get().tick())
    onTrayAction((action) => {
      /* a following window raises (the shell did) and leaves the week to
         the window that writes it (task 77) */
      if (following) return
      const s = get()
      const now = new Date(s.nowMs)
      const live = liveNow(s.blocks, dayKey(now), minOfDay(now))
      switch (action) {
        case 'start-next':
          if (live.next) get().startNow(live.next.id)
          else quietTrayToast('nothing queued today — the day is yours')
          break
        case 'done':
          /* liveNow.current is open by construction, so this can only ever
             complete — the toggle's un-complete branch is unreachable here */
          if (live.current) get().toggleComplete(live.current.id)
          else quietTrayToast('nothing live right now — all yours')
          break
        case 'quick-capture':
          get().openCommandPalette('capture')
          break
        case 'open':
          break // the shell already raised the window — nothing to do here
      }
    })
  }

  /* OS-global capture hotkey (#284): the shell registers what the webview
     pushes — on hydrate (the persisted binding) and on rebind. The shell is
     the validator; false lands as the collision flag the Settings row reads.
     The trigger needs no wiring of its own: the shell emits the tray's
     quick-capture route, which onTrayAction above already owns. */
  async function syncCaptureHotkey(accel: string | null): Promise<boolean> {
    const ok = await setCaptureHotkey(accel)
    set({ hotkeyCollision: !ok })
    return ok
  }

  /* what searchAll matches against, folded once per blocks, captures and
     chat (PERF 13) */
  let searchFolded: {
    blocks: Block[]
    captures: Capture[]
    chat: ChatMessage[]
    index: SearchIndex
  } | null = null

  /* tray dot + tooltip (#283): recomputed per tick, pushed only on change —
     the shell repaints on block transitions and countdown-minute flips,
     never on the raw 5 s cadence. */
  let lastTray: TrayShape | null = null
  function pushTray() {
    if (!isTauri()) return
    const s = get()
    const now = new Date(s.nowMs)
    const shape = trayShape(liveNow(s.blocks, dayKey(now), minOfDay(now)))
    if (lastTray && lastTray.state === shape.state && lastTray.tooltip === shape.tooltip) return
    lastTray = shape
    void updateTray(shape.state, shape.tooltip)
  }

  /* ── backfill-on-connect (#249 fix 4) ──────────────────────────────
     Ingest no-ops while no brain is on, so every block event of a brainless
     stretch used to be lost to the brain forever. When one becomes reachable,
     replay the recent events it never saw through the same sense
     (blockEventPage). The ledger is a per-brain watermark
     (settings.brainBackfillAt): an event ts ≤ the mark has had its ONE offer
     — live dispatch or replay — because add_timeline_entry cannot be deduped
     from this side (the gbrain server is an external pin; page upserts are
     safe, timeline appends are not). Each event is claimed BEFORE it is
     sent, one at a time: a quit mid-replay costs at most the event in
     flight, and the next connect resumes at the mark instead of forfeiting
     the tail — while a sent-but-unclaimed event (the duplicate window) can
     never exist. The claim persists per event for the same reason: batching
     the writes would reopen that window across a quit. */
  const BACKFILL_WINDOW_MS = 30 * 24 * 60 * 60 * 1000 // raw events outlive it (56d consolidation)
  const BACKFILL_MAX_EVENTS = 400 // a decade of imported history must not turn connect into a flood
  /* one live replay pass per brain: a newer pass (second connect beat, or a
     sidecar restart mid-replay) re-selects from the advanced mark and
     supersedes the old loop, which aborts at its next event — between them,
     every event is offered exactly once */
  const backfillPass = new Map<string, number>()

  /** Advance one brain's offer mark — monotonic, persisted. The key is the
      caller's truth: live dispatch claims for the brain it dispatches to,
      a replay claims for the brain it captured at start. */
  function claimBrainOffer(key: string, ts: number): Promise<boolean> {
    const s = get()
    if (ts <= (s.settings.brainBackfillAt?.[key] ?? 0)) return Promise.resolve(true)
    return claimLands({
      ...s.settings,
      brainBackfillAt: { ...s.settings.brainBackfillAt, [key]: ts },
    })
  }
  /** A claim made before a brain send (task 77 × task 108, F3), set here at
      once and written, and the answer awaited: true once storage took it
      under this tab's seat (its transaction checks the seat), so the send
      that follows is this tab's and goes without asking again
      (ingestClaimed); false when the seat had moved: no send, and the
      writer, which reads storage, sends it. A disk that fails is no seat
      move: the write keeper holds the claim and tries it again (#291), and
      the send goes, as before. */
  function claimLands(settings: Settings): Promise<boolean> {
    set({ settings })
    queueBackup()
    return storage.putSettings(settings).then(
      () => !storage.refused(settings),
      () => true
    )
  }

  /** The one path a live block event reaches the brain. Dispatch and claim
      are inseparable: once offered — even if this send silently fails while
      the sidecar is between deaths — the event is never offered again. `ts`
      must be the ts the matching MemoryEvent is logged with, or a later
      replay window could half-overlap the event and double it.
      PERF 2: the claim goes with a send handed to a LOADED brain stack. While
      the stack is on its way or missed, the event stays under the mark, and
      the replay offers it, once, in order with the history it joins: when
      this load lands, when a later one lands (brainBack), or at the next
      start. The replay runs a microtask later, after the caller has logged
      the event (every caller logs it in the same turn).
      Task 108: the same while the brain may not hear (brainHears): the
      event stays under the mark, and the replay offers it once the gate
      opens (the owner's change that opens it may land in this very turn). */
  function ingestBlockEvent(
    b: Block,
    kind: BlockEventKind,
    atMin: number,
    ts: number,
    /* task 88 review Y1: an event memory keeps no row of (a reopen, and an
       undo's own line), which the replay therefore cannot offer: while the
       brain may not hear, or when its page does not land, it waits in the
       owed list for the brain that missed it */
    owed = false
  ) {
    /* the port sends nothing while no brain is on, so the page waits for one */
    if (!brainOn()) return
    if (!brainChunk.loaded() || !brainHears()) {
      if (owed) oweBlockEvent(b, kind, ts)
      return queueMicrotask(maybeBackfillBrain)
    }
    const claimed = claimBrainOffer(effectiveBrainKey(get().settings), ts)
    const known = [...knownProjectsFrom(get().blocks.map((x) => x.title)).keys()]
    /* F3: the send goes once its claim has landed under this tab's seat;
       review Y3: the day it happened, named when it is another day's page */
    void claimed.then((mine) => {
      if (mine)
        void brainChunk
          .ingestClaimed((k) =>
            k.blockEventPage(b, kind, b.dayKey, atMin, known, dayKey(new Date(ts)))
          )
          .then((sent) => {
            if (!sent && owed) oweBlockEvent(b, kind, ts)
          })
    })
  }

  /** Task 88 review Y1: whether the brain was offered this completion (the
      backfill's mark is at or past it), so taking it back owes it a line */
  function brainOffered(ev: MemoryEvent | undefined): boolean {
    const s = get()
    return !!ev && ev.ts <= (s.settings.brainBackfillAt?.[effectiveBrainKey(s.settings)] ?? -1)
  }

  /** The owed list (machine state, like the debriefs): one entry per event,
      for the brain it is owed to */
  function setOwed(owed: NonNullable<Settings['brainEventsOwed']>) {
    const settings = { ...get().settings, brainEventsOwed: owed }
    set({ settings })
    persistSettings(settings)
  }
  function oweBlockEvent(b: Block, kind: BlockEventKind, ts: number) {
    const { title, tag, dayKey: day, startMin, endMin } = b
    const key = effectiveBrainKey(get().settings)
    setOwed([
      ...(get().settings.brainEventsOwed ?? []),
      { key, kind, ts, title, tag, dayKey: day, startMin, endMin },
    ])
  }
  /* each owed event goes once its page has landed, in order; one that did
     not land stays first in line for the next time the brain hears */
  let owedSending = false
  async function sendOwedEvents() {
    const key = effectiveBrainKey(get().settings)
    const next = () => (get().settings.brainEventsOwed ?? []).find((o) => o.key === key)
    if (owedSending || !next() || !brainHears()) return
    owedSending = true
    try {
      if (!(await brainChunk.load())) return
      const known = [...knownProjectsFrom(get().blocks.map((x) => x.title)).keys()]
      for (let o = next(); o; o = next()) {
        if (!brainHears() || effectiveBrainKey(get().settings) !== key) return
        const b: Block = {
          ...o,
          id: o.title,
          protected: false,
          status: 'open',
          calendarRefs: [],
          estimateSource: 'user',
        }
        const at = new Date(o.ts)
        const sent = await brainChunk.ingestPage((k) =>
          k.blockEventPage(b, o.kind, o.dayKey, minOfDay(at), known, dayKey(at))
        )
        if (!sent) return
        setOwed((get().settings.brainEventsOwed ?? []).filter((x) => x !== o))
      }
    } finally {
      owedSending = false
    }
  }

  /* MEMORY S6b: put back the copy from before a restore: the local data,
     and with brain records on, the brain's pages as they were. The steps:
     plan (in the brain ledger), import the snapshot (its mark commits with
     it, task 110), mark it imported, then the ledger's part and the send.
     Task 118: a cut before the import lands leaves the owner's tables, and
     the chip, for a fresh tap; one after it is finished from the mark, by
     a try a minute later or the next start, and never imported again. */
  let puttingBack: Promise<void> | null = null
  /** puttingBack while it is a start's resume (resumePutBack) */
  let resuming: Promise<void> | null = null

  /** `aside`: where the copy of what changed since is kept (a path on the
      desktop, `memory` until MEW closes, `tab` while this tab stays open),
      or false when nothing was set aside. */
  function putBackLine(kept: boolean, aside: false | 'tab' | 'memory' | string = false): string {
    const keptLine = !aside
      ? ''
      : aside === 'tab'
        ? TAB_KEPT
        : aside === 'memory'
          ? ' What changed since is kept until MEW closes, and one tap brings it back.'
          : ` What changed since is kept in ${aside}, and one tap brings it back.`
    if (!kept) return `Put back: your data is as it was before the restore.${keptLine}`
    const status = brainRecordsStatus()
    if (status?.phase === 'read-only')
      return `Put back: your data is as it was before the restore, and your brain holds memory from a newer MEW, so I keep it here until this app updates.${keptLine}`
    return status?.phase === 'kept' && status.waiting === 0 && brainOn()
      ? `Put back: your data and your brain's pages are as they were before the restore.${keptLine}`
      : `Put back: your data is as it was before the restore, and your brain's pages follow as soon as it answers.${keptLine}`
  }

  /** The local data now, printed, for what a put-back would set aside. Memory
      counts only this device's rows: what syncs in from another device is
      the brain's, and a put-back keeps it. A row prints without its `by`:
      the outbox stamping this device on a restored row changes nothing the
      owner made. */
  function printsNow(): Omit<SinceRestore, 'at' | 'msg'> {
    const s = get()
    const me = records.origin().by
    return {
      blocks: printRows(s.blocks),
      captures: printRows(s.captures),
      memory: printRows(
        s.memory.filter((e) => !me || !e.by || e.by === me).map(({ by: _by, ...row }) => row)
      ),
    }
  }

  /** What a put-back of `snap` sets aside: what changed here since its
      restore finished, counted (null when the restore never finished saying
      so). Memory counts this device's own rows changed since, with brain
      records on too: a change that reached the brain can still be one the
      put-back dates over, and the copy keeps it either way. What the restore
      itself queued for the brain is no change since. */
  function setAsideSince(snap: RestoreSnapshot) {
    const since = snap.since
    if (!since) return null
    const now = printsNow()
    return {
      blocks: printsChanged(since.blocks, now.blocks),
      captures: printsChanged(since.captures, now.captures),
      chat: chatAfter(get().chat, since),
      memory: printsChanged(since.memory, now.memory),
    }
  }

  /** What a put-back sets aside, in counts: "1 block and 2 chat messages". */
  function asideWhat(aside: ReturnType<typeof setAsideSince>): string {
    if (!aside) return ''
    const n = (count: number, one: string) =>
      count ? [`${count} ${one}${count === 1 ? '' : 's'}`] : []
    const parts = [
      ...n(aside.blocks, 'block'),
      ...n(aside.captures, 'capture'),
      ...n(aside.chat, 'chat message'),
      ...n(aside.memory, 'memory change'),
    ]
    return parts.length > 1
      ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
      : (parts[0] ?? '')
  }

  /** The line a tap gets when a put-back would set something aside. */
  function setAsideLine(aside: ReturnType<typeof setAsideSince>): string {
    const what = asideWhat(aside)
    const lead = `Putting it back sets aside what changed here since the restore${what ? `: ${what}` : ''}. I keep a copy of that first`
    return isTauri()
      ? `${lead} in ${restoreSnapshotPath('put-back')}, and one tap brings it back.`
      : `${lead}${ASK_KEPT}`
  }

  /** A tap on a way back whose copy is on disk and out of reach: the week
      and the copy stay as they are, the chip stays, one line says so. */
  function snapshotUnread(which: 'restore' | 'put-back', tapId?: string) {
    /* task 141's tap carries a put-back line's id (task 118), so a later tap
       counts it as no change since the restore; a copy that does not parse
       (#291 J2) says it as a chat line, as its own test pins */
    return sayBackupLine((l) => ({
      ...mewMsg(l.snapshotOutOfReach(restoreSnapshotPath(which))),
      ...(tapId ? { id: `${putBackLineId('unread', tapId)}-${uid()}` } : {}),
    }))
  }

  /** PERF 6: a way back MEW could not read stays as it is: the chip, a
      planned put-back, the copy on disk. A tap (`tap`: its way back and the
      file it reads) says what brings it: the reload line when the desktop
      side is not in, or (task 141) that the copy is out of reach just now,
      when it is there and does not open, in the backup lines' words
      (snapshotUnread, as for a copy that does not parse; reviewer-mem m1).
      The next tap or the next start reads it again. */
  const UNREAD = Symbol('unread')
  function keptUnread(err: unknown): typeof UNREAD
  function keptUnread(
    err: unknown,
    tap: { id: string; which: Snapshot }
  ): typeof UNREAD | Promise<typeof UNREAD>
  function keptUnread(
    err: unknown,
    tap?: { id: string; which: Snapshot }
  ): typeof UNREAD | Promise<typeof UNREAD> {
    if (tap && err instanceof Error && err.message === NOT_LOADED.desktop)
      get().noteNotLoaded(NOT_LOADED.desktop)
    else {
      log.warn('restore/snapshot', { note: 'the way back stays; it is read again' }, err)
      if (tap) return snapshotUnread(tap.which, tap.id).then(() => UNREAD)
    }
    return UNREAD
  }

  /** A put-back chip whose snapshot is gone is no longer offered. */
  function dropPutBackChip(msgId: string) {
    const msg = get().chat.find((m) => m.id === msgId)
    if (!msg?.choices) return
    /* the message keeps its words and gives up its options: nothing is
       offered here, so the two builders stay the only way options are given */
    const { choices: _gone, ...updated } = msg
    set((s) => ({ chat: s.chat.map((m) => (m.id === msgId ? updated : m)) }))
    persistChat([updated])
  }

  /** A tap on "put it back": with something changed since the restore, the
      first tap names it and the confirming tap (`confirmed`) acts. What it
      sets aside is kept first, the way a restore keeps its snapshot.
      Task 118: whether the import landed decides what a step that fails
      leaves. Before it lands, the tables are the owner's: the plan goes, so
      the brain's lane runs, and the chip stays for a fresh tap. Once it has
      landed, the screen shows those tables, and the rest is tried again a
      minute later, with one line. */
  function putBack(msgId: string, id: string, confirmed = false): Promise<void> {
    /* a start's resume runs first (a way back's tap in a following tab
       starts one with the take-over): the tap is its own once that ends */
    if (puttingBack && puttingBack === resuming)
      return puttingBack.catch(() => {}).then(() => putBack(msgId, id, confirmed))
    puttingBack ??= ownerOp(
      (async () => {
        /* what this tab kept aside before, kept while nothing is put back */
        const wasAside = get().putBackSnapshot
        let landed = false
        /* the brain's passes wait for this put-back (task 151, planPutBack) */
        let planned = false
        /* task 171 (m1): the window its copy opened (keepPutBackCopy), and
           whether its import is under way: an exit before that closes it */
        let mine: LandingHold | null = null
        let atImport = false
        try {
          /* task 77 (H8): a put-back is the writer's. One the seat cuts says
             nothing of a put-back and makes no ledger call after the cut; a
             plan it left in the ledger is the new writer's to finish or drop,
             as after a crash (resumePutBack) */
          if (cutBySeat()) return
          const snap = await snapshotFor(id, get().restoreSnapshot).catch((err: unknown) =>
            keptUnread(err, { id, which: 'restore' })
          )
          if (snap === UNREAD) return
          if (cutBySeat()) return
          if (!snap) return isTauri() ? dropPutBackChip(msgId) : undefined
          if (snap === 'unread') return snapshotUnread('restore')
          const kept = brainRecordsOn() && snap.times !== null
          /* task 110: its import landed before a cut (the mark commits in the
             import's own transaction): the tables are the snapshot's, so it
             is finished from here, with the copy its first tap kept */
          if ((await storage.putBackLanded?.()) === id) {
            if (cutBySeat()) return
            landed = true
            return await whileLanding(async () => {
              await landImport('put-back')
              await endPutBack(id, kept)
            })
          }
          const copy = await keepPutBackCopy(id, snap, confirmed)
          if (!copy) return
          mine = copy.mine
          if (kept) await records.planPutBack(id, snap.memory, snap.times!)
          planned = kept
          if (cutBySeat()) return set({ putBackSnapshot: wasAside })
          atImport = true
          const cut = await whileLanding(async () => {
            try {
              holdForImport()
              await storage.importJson(snap.json, { putBack: id })
            } catch (err) {
              /* a cut can come after the import's commit: its mark tells */
              if ((await storage.putBackLanded?.().catch(() => null)) !== id) {
                holdReleased()
                /* letting the plan go can fail with the import (one database):
                   then the resume's own answer, one line and a try a minute
                   later, lets it go, so the brain's lane runs again */
                if (kept) await records.dropPutBack().catch((dropErr) => putBackWaits(id, dropErr))
                throw err
              }
              landed = true
              importUnshown = true
              await landImport('put-back')
              throw err
            }
            /* the seat moved: storage refused the import (the tab follows), or
               this tab heard first and shut its doors. A plan it left, and an
               import that landed after all, are the new writer's (task 77).
               Its landing window closes with it (task 171, J1) */
            if (!seated()) {
              holdDropped()
              return true
            }
            landed = true
            importUnshown = true
            await landImport('put-back', kept ? () => records.putBackImported() : undefined)
            /* #330: its line is said while it lands, so a copy it keeps is
               offered after that line (5512) */
            await endPutBack(id, kept)
            return false
          })
          if (cut) {
            /* M1: an import that landed before the tab heard of the move
               keeps the copy MEW said it kept (its mark says it landed); one
               the seat refused leaves the copy from before */
            if ((await storage.putBackLanded?.().catch(() => null)) !== id)
              set({ putBackSnapshot: wasAside })
            cutBySeat()
          }
        } catch (err) {
          /* the ledger refused a step: the seat moved under it (task 77); a
             put-back that landed is the new writer's to finish */
          if (seatMovedError(err)) {
            if (landed) return seatMovedAway()
            set({ putBackSnapshot: wasAside })
            return seatMovedUnder(true)
          }
          if (!landed) throw err
          putBackWaits(id, err)
        } finally {
          puttingBack = null
          if (!atImport) holdLetGo(mine)
          /* the seat moved: its plan is the new writer's to finish or drop,
             and this tab's passes are let go (they stay shut while it
             follows), so a take-over back finds them free */
          if (planned && !seated()) void records.resume().catch(() => {})
        }
      })()
    )
    return puttingBack
  }

  /** A put-back's copy of the data as it is now, before its import. With
      something changed since the restore, the first tap (unconfirmed) names
      it and asks once more, and gives null. `of` and `changed`: the restore
      this put-back undoes, and whether it set anything aside. */
  async function keepPutBackCopy(id: string, snap: RestoreSnapshot, confirmed: boolean) {
    const aside = setAsideSince(snap)
    const changed = !aside || aside.blocks + aside.captures + aside.chat + aside.memory > 0
    if (changed && !confirmed) {
      post([
        choicesMsg(setAsideLine(aside), [
          {
            id: `${SET_ASIDE}${id}`,
            label: 'put it back',
            reply: 'put it back',
            lasting: true,
          },
        ]),
      ])
      return null
    }
    /* task 171 (m1): the window opens before the copy of now is taken (a
       tap that only asks opens none), so a settings change made from here
       until the import lands is laid on the row the put-back lands, and
       the import does not put the copy's row back over it. An exit before
       the import closes it (holdLetGo): here, and in putBack (`mine`) */
    const mine = holdForImport()
    try {
      const asideId = uid()
      const asideJson = JSON.stringify({
        ...(JSON.parse(await storage.exportJson()) as Record<string, unknown>),
        restoreSnapshot: { id: asideId, times: null, what: asideWhat(aside), of: id, changed },
      })
      /* on the desktop the copy is a file every window reads: only the tab
         that writes keeps it (task 77) */
      if (await cutBySeatAsked()) {
        holdLetGo(mine)
        return null
      }
      set({ putBackSnapshot: { id: asideId, json: asideJson } })
      const wrote = await writeRestoreSnapshot(asideJson, 'put-back')
      const at = wrote === null ? 'tab' : wrote ? restoreSnapshotPath('put-back') : 'memory'
      return { id: asideId, changed, at, mine }
    } catch (err) {
      holdLetGo(mine)
      throw err
    }
  }

  /** The tap that brings back what the put-back kept as `asideId`. */
  function bringBackChoice(asideId: string) {
    return {
      id: `${BRING_BACK}${asideId}`,
      label: 'bring it back',
      reply: 'bring it back',
      lasting: true,
    }
  }

  /** The copy a put-back of restore `id` kept before its import, and where
      it is kept (putBackLine's `aside`). A tap reads it only once that
      import has landed (putBack). A copy that does not parse is 'unread',
      never "none": endPutBack then finishes the put-back, and its line says
      the copy is out of reach, with no chip (#291 J2). */
  async function putBackCopy(id: string) {
    const onDisk = await readRestoreSnapshot('put-back')
    const json = get().putBackSnapshot?.json ?? onDisk
    if (!json) return null
    try {
      const got = (
        JSON.parse(json) as {
          restoreSnapshot?: { id?: string; of?: string; changed?: boolean }
        }
      ).restoreSnapshot
      if (!got?.id || got.of !== id) return null
      set({ putBackSnapshot: { id: got.id, json } })
      const at = json === onDisk ? restoreSnapshotPath('put-back') : isTauri() ? 'memory' : 'tab'
      return { id: got.id, changed: got.changed === true, at }
    } catch {
      return 'unread' as const
    }
  }

  /** A tap on "bring it back": what a put-back set aside comes back as a
      restore of that copy, with its own line and its own way back. */
  async function bringBack(msgId: string, id: string) {
    const snap = await snapshotFor(id, get().putBackSnapshot, 'put-back').catch((err: unknown) =>
      keptUnread(err, { id, which: 'put-back' })
    )
    if (snap === UNREAD) return
    if (!snap) return isTauri() ? dropPutBackChip(msgId) : undefined
    if (snap === 'unread') return snapshotUnread('put-back')
    const outcome = await restoreFrom(
      snap.json,
      (brain) =>
        `Brought back what the put-back set aside${snap.what ? `: ${snap.what}` : ''}.${brain ? ` ${brain}` : ''}`
    )
    /* G1: it waits for its way back; the chip stays for the next tap */
    if (outcome === 'needs-reload') get().noteNotLoaded(NOT_LOADED.desktop)
    else if (outcome === 'copy-waits') post([mewMsg(RESTORE_WAITS)])
  }

  /** the way-back copies this tab holds, for the chips it shows (H8) */
  /** which line says where a way back's copy is (backupLines) */
  type There = 'bringBackThere' | 'putBackThere'
  const wayBackHeld = (): WayBackHeld => ({
    web: !isTauri(),
    restore: get().restoreSnapshot?.id ?? null,
    putBack: get().putBackSnapshot?.id ?? null,
  })

  /** While a way back from a restore is open, the typed words for it: its
      tap, also after other messages. "undo that" stays the last change's. */
  /* task 144: "bring it back" names a way back too: any live one on screen */
  const TYPED_WAY_BACK =
    /^(?:put it back|undo the restore|(bring|get) (?:it|that|them) back)[.!]?$/i
  const restoreWayBack = (id: string) => id.startsWith(PUT_BACK) || id.startsWith(SET_ASIDE)
  function typedWayBack(
    text: string
  ): { msgId: string; choiceId: string } | { there: There } | 'none' | null {
    const m = text.replace(/\s+/g, ' ').match(TYPED_WAY_BACK)
    if (!m) return null
    const bring = m[1]
    const named = (c: ChatChoice) =>
      restoreWayBack(c.id) ||
      (!!bring && (c.id.startsWith(BRING_BACK) || c.label === 'put it back'))
    const chat = get().chat
    let there: There | null = null
    for (let i = chat.length - 1; i >= 0; i--) {
      if (!choicesActive(chat, chat[i])) continue
      /* H8: the chips this tab shows (on the web, those whose copy it
         holds); one held in another tab is answered with where it is */
      const chip = wayBackHere(chat[i], wayBackHeld()).choices?.find(named)
      if (chip) return { msgId: chat[i].id, choiceId: chip.id }
      const held: ChatChoice | undefined = there ? undefined : chat[i].choices?.find(named)
      if (held) there = held.id.startsWith(BRING_BACK) ? 'bringBackThere' : 'putBackThere'
    }
    return there ? { there } : bring ? 'none' : null
  }
  /** H8: a way-back chip typed in a tab that does not show it (its copy is
      in another tab's memory): where the copy is, said as an answer */
  function wayBackThere(msgId: string, choiceId: string): There | null {
    if (!restoreWayBack(choiceId) && !choiceId.startsWith(BRING_BACK)) return null
    const msg = get().chat.find((m) => m.id === msgId)
    if (!msg || wayBackHere(msg, wayBackHeld()).choices?.some((c) => c.id === choiceId)) return null
    return choiceId.startsWith(BRING_BACK) ? 'bringBackThere' : 'putBackThere'
  }
  /** the answer, in the backup chunk's words (its reload line while it is
      out) */
  function saidThere(text: string, there: There) {
    post([{ id: uid(), role: 'user', body: text, ts: nowFn() }])
    return sayBackupLine((l) => mewMsg(l[there]))
  }

  /** Restore a file the owner picked: one that holds no MEW backup changes
      nothing (restore safety M4), before any snapshot is kept, so an earlier
      restore's way back stays as it was (MEMORY S6b). The outcome is the
      caller's to say: importData posts the not-a-backup line. */
  async function restoreBackup(json: string): Promise<ImportOutcome> {
    if (!backupOf(json)) return 'not-a-backup'
    return restoreFrom(json, (brain) =>
      !brain
        ? `Restored — the week, captures, chat, and memory are back. Keys stay per-device; check Settings if the brain needs one.`
        : `Restored. ${brain} The week, captures, chat, and memory are back; keys stay per-device, so check Settings if the brain needs one.`
    )
  }

  /** Replace the tables with `json` and hydrate them: the one way a
      restore and a file come in (a put-back runs the same two steps), so
      each runs DS-1's lines once, and gives the import's report. `restore`
      is a restore's import (M1). null: the import did not land, since this
      tab no longer writes (task 77), and nothing after it ran. */
  async function importTables(
    json: string,
    opts: { restore?: boolean } = {}
  ): Promise<{ report: ImportReport | void } | null> {
    /* DS-1: what an offer still owes, read before the import */
    const owed = owedNow()
    /* PERF 3: a restore replaces every table whole, a full write; the
       hydrate after it makes the restored rows the base persistBlocks
       compares with */
    return whileLanding(async () => {
      holdForImport()
      const report = await storage
        .importJson(json, opts.restore ? { restore: true } : undefined)
        .catch((err: unknown) => {
          holdReleased()
          throw err
        })
      /* the seat moved: storage refused the import (the tab follows and
         reads storage again), or this tab heard first and shut its doors.
         Its landing window closes with it (task 171, J1) */
      if (!seated()) {
        holdDropped()
        return null
      }
      importUnshown = true
      await landImport(owed)
      return { report }
    })
  }

  /** DS-1: the label an offer's card takes when an import answers it */
  const OFFER_ANSWERED = 'answered by the data brought back'
  /** DS-1, read before an import and handed to landImport: a copy still
      owed to a declined offer stays owed, and the dated copy this device
      writes meanwhile stays its own (a backup's names another device's) */
  type Owed = { keep: boolean; dated: string | undefined }
  const owedNow = (): Owed => ({
    keep: get().settings.backupHold === 'keep',
    dated: get().settings.backupDated,
  })
  /** DS-1's part in an import that landed: a restore's (a restore, a file,
      a bring-back), with what was owed before its import, or a put-back's */
  type Landing = Owed | 'put-back'
  /** What follows an import that landed, the one way it lands (a restore, a
      put-back's tap, and a put-back's resume after a cut): `imported` (the
      brain's put-back mark), then the hydrate and DS-1's lines in a finally
      (task 118), so the screen shows the tables the import landed even when
      the mark fails. A restore's `landing` is read before its import
      (owedNow). Task 141: the hydrate runs only while the import is not on
      screen yet (importUnshown), so a start and the minute retry run DS-1's
      lines alone. A tab whose seat moved since (the ledger refused the mark,
      or storage says so) follows instead, and the new writer lands it
      (task 77, H9). */
  function landImport(landing: Landing, imported?: () => Promise<void>): Promise<void> {
    return whileLanding(() => landTables(landing, imported))
  }
  /** an open offer's card in the chat names `file` */
  const offerOn = (file: string) =>
    get().chat.some(
      (m) =>
        m.nudgeType === 'restore' &&
        !m.resolved &&
        !!m.actions?.length &&
        m.body.includes(backupPath(file))
    )
  async function landTables(landing: Landing, imported?: () => Promise<void>) {
    try {
      if (imported) await imported()
    } finally {
      /* the seat moved after the import landed: the new writer lands it,
         and this tab's landing window closes (task 171, J1) */
      if (!(await stillSeated())) holdDropped()
      else {
        if (importUnshown) {
          importing = true
          try {
            await get().hydrate()
          } finally {
            importing = false
          }
        }
        heldBackup = null
        const machine = get().settings
        if (landing === 'put-back') {
          /* task 113, R1: the put-back's import brought back this device's
           own hold and offer from before the restore, where the disk still
           matches them (putBackDisk). Both are said after the put-back's
           line (endPutBack) */
          if (machine.backupKept) await saveMachineSettings({ backupKept: undefined })
        } else {
          /* DS-1: a profile brought back by a tap (a restore, a file, a
           bring-back) is the owner's choice, so it answers any offer, and
           an offer's hold never comes back with it, even in a copy taken
           while one was open */
          const hold = landing.keep ? ('keep' as const) : undefined
          const dated = landing.keep ? landing.dated : undefined
          if (
            machine.backupHold !== hold ||
            machine.backupOffer !== undefined ||
            machine.backupKept !== undefined ||
            machine.backupDated !== dated
          )
            await saveMachineSettings({
              backupHold: hold,
              backupOffer: undefined,
              backupKept: undefined,
              backupDated: dated,
            })
        }
        /* the offer's card a copy brings with it reads as answered too, unless
         a put-back brought its offer back */
        if (landing !== 'put-back' || !get().settings.backupOffer)
          for (const m of get().chat)
            if (m.nudgeType === 'restore' && !m.resolved && m.actions?.length)
              resolveNudge(m.id, OFFER_ANSWERED)
      }
    }
  }

  /** Restore `json` with a way back: a snapshot of the local data first,
      then the import, the brain's part, and one line with "put it back".
      `say` gives that line's words, handed the brain's part of it; what this
      device kept its own of, and the rows kept aside, follow it. 'not-here':
      it did not land, since this tab no longer writes (task 77, H8): no
      line, no chip, no ledger call, and the page says so (cutBySeat). */
  function restoreFrom(json: string, say: (brain: string | null) => string): Promise<RestoreTo> {
    /* "use MEW here" in another tab waits for it (H6) */
    return ownerOp(restoreNow(json, say))
  }
  async function restoreNow(
    json: string,
    say: (brain: string | null) => string
  ): Promise<RestoreTo> {
    if (cutBySeat()) return 'not-here'
    /* task 171 (m1): the window opens before the way back's copy is taken,
       so a settings change made from here until the import lands is laid
       on the restored row, and the import does not put the row of before
       back over it. An exit before the import closes it (holdLetGo); from
       the import on, importTables closes it, or the hydrate that shows it */
    const mine = holdForImport()
    const step = { atImport: false }
    try {
      return await restoreHeld(json, say, step)
    } finally {
      if (!step.atImport) holdLetGo(mine)
    }
  }
  /** restoreNow with its window open; `step.atImport` once the import is
      under way */
  async function restoreHeld(
    json: string,
    say: (brain: string | null) => string,
    step: { atImport: boolean }
  ): Promise<RestoreTo> {
    /* MEMORY S6b: the way back, kept before the import: the local copy as
       it is now, with the brain ledger's times */
    const kept = brainRecordsOn()
    const id = uid()
    const times = kept ? await records.times().catch(() => null) : null
    const before = JSON.parse(await storage.exportJson()) as Record<string, unknown>
    const snapshot = JSON.stringify({ ...before, restoreSnapshot: { id, times } })
    /* on the desktop the copy is a file every window reads: only the tab
       that writes keeps it */
    if (await cutBySeatAsked()) return 'not-here'
    const was = get().restoreSnapshot
    /* PERF 6 G1: on the desktop a restore starts only once its way back is
       on disk (the web keeps it in memory: null). A write that answers false
       imports nothing, and the caller says why. The facade answers false for
       a disk that took no copy and for a desktop side that is out; whether
       the shell is in tells the two apart. The earlier way back stays. */
    const wrote = await writeRestoreSnapshot(snapshot)
    if (wrote === false) return desktopShellLoaded() ? 'copy-waits' : 'needs-reload'
    set({ restoreSnapshot: { id, json: snapshot } })
    /* SEC 2: what of the backup's this device keeps its own of, for the line */
    const theirs = (JSON.parse(json) as { settings?: Settings | null }).settings
    const aside = theirs ? restoredSettings(theirs, get().settings).aside : {}
    /* task 151: the brain's pass running stops before the import, and none
       starts until the restore is told to the outbox (or let go) */
    if (kept) await records.quiesce().catch(() => {})
    /* the import forgets what landed on the brain in its own transaction,
       and leaves the rest of the restore to the outbox (M1) */
    step.atImport = true
    const landed = await importTables(json, { restore: true }).catch(async (err: unknown) => {
      if (kept) await records.resume().catch(() => {})
      throw err
    })
    /* the seat moved (task 77): this tab's brain passes are let go, as after
       an import that failed (task 151); they stay shut while it follows, and
       a take-over back finds them free */
    if (kept && (!landed || !seated())) await records.resume().catch(() => {})
    /* nothing was restored here: an earlier restore's way back stays */
    if (!landed) {
      set({ restoreSnapshot: was })
      cutBySeat()
      return 'not-here'
    }
    /* task 185: the import's start marks the backup's sample rows first
       (its pass), so the pages the outbox marks for the restored copy leave
       them out: a day they alone fill gets no page */
    if (kept) await samplePassDone
    /* landed, and the seat moved since: the new writer's outbox finishes
       the brain's part, as after a crash (M1), and the week it reads says
       the rest */
    if (!seated()) return 'restored'
    /* task 185: a pass that did not end (its chunk or the audit log did
       not come) keeps the hold: the passes are let go, and the outbox
       finishes the restore at the start whose pass marks the rows, as
       after a crash (the import's restore mark) */
    if (kept && samplePass) await records.resume().catch(() => {})
    /* MEMORY S3: the brain gets the restored copy as new; nothing is
       retired. With the switch off, it happens when the switch is on. */
    else if (kept)
      await records.restored().catch(async (err: unknown) => {
        if (!seatMovedError(err)) return
        await records.resume().catch(() => {})
        seatMovedAway()
      })
    if (!seated()) return 'restored'
    get().tick()
    /* MEMORY S6: where the brain keeps memory, say where its pages stand */
    const status = kept ? brainRecordsStatus() : null
    const brain = !status
      ? null
      : status.phase === 'read-only'
        ? `Your brain holds memory from a newer MEW, so I keep this restore here until this app updates.`
        : status.phase === 'kept' && status.waiting === 0
          ? `Your brain's pages for these records now match this backup.`
          : `Your brain's pages for these records follow as soon as it answers.`
    const line = choicesMsg(
      `${say(brain)}${restoreAsideLine(aside)}${keptAsideLine(landed.report)}`,
      [{ id: `${PUT_BACK}${id}`, label: 'put it back', reply: 'put it back', lasting: true }]
    )
    post([line])
    /* what changes from here on is what a put-back would set aside */
    const since: SinceRestore = { at: line.ts, msg: line.id, ...printsNow() }
    const done = JSON.stringify({ ...before, restoreSnapshot: { id, times, since } })
    set({ restoreSnapshot: { id, json: done } })
    /* a failed second write keeps the first copy on disk */
    await writeRestoreSnapshot(done)
    return 'restored'
  }

  /** The put-back of restore `id`, its import landed, is finished (task
      118): the ledger's part when it holds this put-back, then its line,
      once, with "bring it back" when it set something aside, and then the
      import's mark goes. `kept`: the brain's pages come back with it. The
      writer's (task 77, H8): from a tab whose seat moved, nothing more is
      done or said, and the new writer finishes it (resumePutBack). */
  async function endPutBack(id: string, kept: boolean) {
    if (!seated()) return
    const p = brainRecordsOn() ? await records.putBackState() : null
    if (p?.id === id) {
      if (p.stage === 'planned') await records.putBackImported()
      await records.finishPutBack()
    }
    if (!seated()) return
    get().tick()
    const said = putBackLineId('said', id)
    if (!get().chat.some((m) => m.id === said)) {
      /* what the put-back set aside is offered back, as its tap offers it.
         A copy that did not read while MEW's desktop side is out (PERF 6)
         keeps the line owed: the import's mark stays, and the next start
         says it */
      const copy = await putBackCopy(id).catch(unreadWhileShellOut)
      if (copy === UNREAD) return
      /* #291 J2: a copy on disk that does not parse is out of reach, never
         none: the line says where it stays, in words from the backup chunk */
      const lines = copy === 'unread' ? (await withBackupCare())?.backupLines : null
      /* the put-back's line is the writer's to say (task 77) */
      if (!seated()) return
      const line =
        copy === 'unread'
          ? mewMsg(
              `${putBackLine(kept)}${lines ? ` ${lines.putBackCopyOutOfReach(restoreSnapshotPath('put-back'))}` : ''}`
            )
          : copy?.changed
            ? choicesMsg(putBackLine(kept, copy.at), [bringBackChoice(copy.id)])
            : mewMsg(putBackLine(kept))
      post([{ ...line, id: said }])
      if (copy === 'unread' && !lines) get().noteNotLoaded(NOT_LOADED.backupLines)
    }
    await storage.putBackSaid?.(id)
    /* task 113, R1: after the put-back's line, an offer on a kept copy whose
       card is not in the chat is said once, with its card; a copy owed, as
       it was before the restore, is kept now, and offered (settleKeep) */
    const offer = get().settings.backupOffer
    if (offer && offer !== LATEST_FILE && !offerOn(offer))
      await sayBackupLine(
        (l) => restoreNudge(l.keptAndOffered(backupPath(offer))),
        'kept as a dated copy'
      )
    if (get().settings.backupHold === 'keep')
      void backupToDisk().catch((err: unknown) =>
        log.warn('backup/write', { note: 'will retry on the next change' }, err)
      )
  }

  /** PERF 6 with task 118: a read that needs MEW's desktop side while it is
      out waits for the next start (hydrate says the reload line once); any
      other failure is a step that waits, tried again a minute later. */
  function unreadWhileShellOut(err: unknown): typeof UNREAD {
    if (err instanceof Error && err.message === NOT_LOADED.desktop) return keptUnread(err)
    throw err
  }

  /** A put-back of restore `id` whose import never landed is let go at a
      start (task 118): the work done since stands, and the restore's chip
      comes again as the newest line's, so a tap takes a fresh copy with its
      ask. Its older chips give way to it. */
  async function offerPutBackAgain(id: string) {
    /* PERF 6: a snapshot that did not read keeps the chips as they are,
       whether the desktop side is out or (task 141) the copy is there and
       does not open, and so does one on disk that does not parse (#291 J2):
       the next start reads it again */
    const snap = await snapshotFor(id, get().restoreSnapshot).catch((err: unknown): typeof UNREAD =>
      keptUnread(err)
    )
    if (snap === UNREAD || snap === 'unread' || !seated()) return
    /* H8: on the web, a copy this tab does not hold leaves the rows as they
       are, for the tab that holds it */
    if (!snap && !isTauri()) return
    for (const m of get().chat)
      if (m.choices?.some((c) => c.id === `${PUT_BACK}${id}` || c.id === `${SET_ASIDE}${id}`))
        dropPutBackChip(m.id)
    if (!snap) return
    post([
      {
        ...choicesMsg(
          'Your data is as you left it, and the put-back from before is ready again. One tap puts it back, and I keep a copy of what changed first.',
          [{ id: `${PUT_BACK}${id}`, label: 'put it back', reply: 'put it back', lasting: true }]
        ),
        id: `${putBackLineId('again', id)}-${uid()}`,
      },
    ])
  }

  /* task 118: a put-back with a step waiting tries it again a minute later */
  const PUT_BACK_RETRY_MS = 60_000
  let putBackRetry: ReturnType<typeof setTimeout> | null = null
  /** A step of the put-back of restore `id` failed: one line, once, then a
      try again a minute later (and on, a minute apart). With `id` unknown
      (the ledger could not be read), the next start reads it again. Only
      the writer says it and tries again (task 77, H9): a step the seat
      refused, or one that failed in a tab that no longer writes, is the new
      writer's, whose start finishes the put-back. */
  function putBackWaits(id: string | null, err: unknown) {
    if (seatMovedError(err)) return seatMovedAway()
    if (!seated()) return
    log.warn('restore/put-back', { note: 'the step waits for the next try' }, err)
    if (!id) return
    const wait = putBackLineId('wait', id)
    /* #291 J6: a load that failed after the import took the week off the
       screen, and the open-failed line with "try again now" shows in its
       place, so no line here says the week is whole */
    if (!get().openFailed && !get().chat.some((m) => m.id === wait))
      post([
        {
          ...mewMsg(
            'A put-back has a step waiting, and the week on screen is whole. I try that step again in a minute.'
          ),
          id: wait,
        },
      ])
    if (putBackRetry) clearTimeout(putBackRetry)
    putBackRetry = setTimeout(() => {
      putBackRetry = null
      void resumePutBack()
    }, PUT_BACK_RETRY_MS)
  }

  /** At start, and a minute after a step failed: a put-back cut off partway
      is finished when its import landed (the mark committed with it), with
      brain records on or off, and never imported again; one whose import
      never landed is let go, and the restore's chip comes again (task 118).
      Chips whose snapshot is gone are no longer offered. A snapshot that did
      not read (the desktop side not in: hydrate says the reload line once)
      keeps its chip and its put-back for the next start (PERF 6). Only the
      tab that writes does this (task 77, H9), the minute's try too: another
      tab's put-back is that tab's to finish, and a tab that takes the seat
      over one cut partway finishes or drops it here, as a start after a
      crash would. */
  async function resumePutBack() {
    if (!seated()) return
    for (const m of get().chat) {
      if (!m.choices || !choicesActive(get().chat, m)) continue
      for (const chip of m.choices) {
        const [prefix, held, which] = chip.id.startsWith(BRING_BACK)
          ? ([BRING_BACK, get().putBackSnapshot, 'put-back'] as const)
          : chip.id.startsWith(SET_ASIDE)
            ? ([SET_ASIDE, get().restoreSnapshot, 'restore'] as const)
            : chip.id.startsWith(PUT_BACK)
              ? ([PUT_BACK, get().restoreSnapshot, 'restore'] as const)
              : [null, null, null]
        if (!prefix) continue
        const snap = await snapshotFor(chip.id.slice(prefix.length), held, which).catch(
          (err: unknown) => keptUnread(err)
        )
        /* H8: on the web a copy this tab does not hold may be in another
           tab's memory; its row stays as it is (wayBackHere shows it) */
        if (!snap && seated() && isTauri()) dropPutBackChip(m.id)
      }
    }
    if (puttingBack || !seated()) return
    let waiting: string | null = null
    resuming = puttingBack = ownerOp(
      (async () => {
        try {
          /* a vehicle with no mark reads the ledger's own guess instead */
          const mark = storage.putBackLanded ? await storage.putBackLanded() : undefined
          waiting = mark ?? null
          const p = brainRecordsOn() ? await records.putBackState() : null
          if (p) waiting = p.id
          if (!seated()) return
          if (
            p?.stage === 'planned' &&
            !(mark === undefined ? await records.putBackLanded() : mark === p.id)
          ) {
            /* its import never landed: the tables are the owner's, the
               brain's lane runs again, and the chip comes again */
            if (!seated()) return
            await records.dropPutBack()
            return await offerPutBackAgain(p.id)
          }
          const id = p?.id ?? mark
          if (!id || !seated()) return
          /* its import landed: it lands on screen as the tap's does (the
             hydrate, DS-1's lines), whether or not the tap got that far, and
             with the desktop side out too (ui-tester-putback, B) */
          await whileLanding(async () => {
            await landImport('put-back')
            if (!seated()) return
            /* with records on and the ledger let go, the snapshot says whether
               the brain had a part; one that does not read keeps the line for
               the next start */
            const snap =
              p || !brainRecordsOn()
                ? null
                : await snapshotFor(id, get().restoreSnapshot).catch(unreadWhileShellOut)
            if (snap === UNREAD) return
            /* a copy on disk that does not parse (#291 J2) stays out of reach at
               every start, so its line is said now, claiming no brain part */
            const brainPart = p !== null || (snap !== 'unread' && !!snap?.times)
            await endPutBack(id, brainRecordsOn() && brainPart)
          })
        } finally {
          puttingBack = resuming = null
        }
      })()
    )
    await puttingBack.catch((err: unknown) => putBackWaits(waiting, err))
  }

  /* MEMORY S6: with your own gbrain, MEW asks once whether the brain keeps
     its memory, since memory would then leave this device. The built-in
     brain needs no ask: it runs on this machine. */
  /* the answer to "keep it in my brain", until the move's receipt takes its
     place (one line, not two) */
  let yesLine: string | null = null

  function maybeAskBrainRecords() {
    const s = get()
    if (following || !s.hydrated || !s.settings.brainEnabled) return
    if (s.settings.brainRecords !== undefined || s.settings.brainRecordsAsked) return
    get().updateSettings({ brainRecordsAsked: true })
    post([
      choicesMsg(
        'Shall your gbrain be where I keep my memory? Every change is saved here first and reaches it as soon as it answers, and you can switch this anytime in Settings.',
        [
          {
            id: BRAIN_RECORDS_YES,
            label: 'keep it in my brain',
            reply: 'keep my memory in my brain',
          },
          {
            id: BRAIN_RECORDS_HERE,
            label: 'keep it on this device',
            reply: 'keep my memory on this device',
          },
        ]
      ),
    ])
  }

  /** Replay what the effective brain missed — fire-and-forget, off-gated,
      never blocks the UI. Hydration-gated too: claiming over an unloaded
      memory would mark events as offered that were never even seen. Only
      events carrying the full block shape replay (title, tag, times) —
      a page can't be honest about a block it can't describe. */
  function maybeBackfillBrain() {
    const s = get()
    /* task 108: a shut gate claims nothing; its opening runs this again */
    if (!brainHears() || !effectiveBrain(s.settings).on) return
    void sendDebriefs()
    void sendOwedEvents()
    const key = effectiveBrainKey(s.settings)
    const mark = s.settings.brainBackfillAt?.[key]
    const since = Math.max(mark ?? 0, nowFn() - BACKFILL_WINDOW_MS)
    const events = s.memory
      .filter(
        (e) =>
          !onNoPage(e) &&
          (e.kind === 'completed' || e.kind === 'rolled') &&
          e.ts > since &&
          e.title != null &&
          e.tag != null &&
          e.startMin != null
      )
      .sort((a, b) => a.ts - b.ts)
      .slice(-BACKFILL_MAX_EVENTS)
    if (!events.length) return // an empty pass claims nothing and supersedes nothing
    const pass = (backfillPass.get(key) ?? 0) + 1
    backfillPass.set(key, pass)
    const known = [
      ...knownProjectsFrom([
        ...s.blocks.map((b) => b.title),
        ...events.map((e) => e.title!),
      ]).keys(),
    ]
    void (async () => {
      /* the pages come with the brain stack: a stack that did not arrive
         claims nothing, so the history is offered again when it lands
         (brainBack) or on the next start. A stack already in goes on in this
         turn, so the first claim lands with the call. */
      if (!brainChunk.loaded() && !(await brainChunk.load())) return
      for (const ev of events) {
        /* abort while the loop holds the thread, before claiming or sending:
           — a newer pass owns this brain (it re-selected from the advanced
             mark, so stopping here is what keeps the handover overlap-free);
           — the effective brain is no longer the one this replay claimed
             for: the port reads config live, so the remainder would land on
             the NEW brain while claimed under the old key — and the new
             brain's own pass offers these same events. Its ledger stops at
             the last event actually offered, so switching back resumes
             exactly there; at most the event in flight straddles a switch. */
        if (backfillPass.get(key) !== pass || effectiveBrainKey(get().settings) !== key) return
        if (!brainHears()) return // the gate shut mid-pass: the rest waits under the mark
        /* F3: a claim the seat refused sends nothing: the rest waits under
           the mark for the writer */
        if (!(await claimBrainOffer(key, ev.ts))) return
        /* the sense reads only title/tag/times — the rest is shape filler */
        const b: Block = {
          id: ev.id,
          title: ev.title!,
          tag: ev.tag!,
          dayKey: ev.dayKey,
          startMin: ev.startMin!,
          endMin: ev.endMin ?? ev.startMin! + (ev.plannedMin ?? 30),
          protected: false,
          status: 'open',
          calendarRefs: [],
          estimateSource: 'user',
        }
        const kind: BlockEventKind = ev.kind === 'completed' ? 'completed' : 'rolled'
        await brainChunk.ingestClaimed((k) =>
          k.blockEventPage(
            b,
            kind,
            ev.dayKey,
            minOfDay(new Date(ev.ts)),
            known,
            dayKey(new Date(ev.ts))
          )
        )
      }
    })()
  }

  /* task 108: the evening debrief's page is kept owed until a brain takes
     it: a stack that missed or a brain that is down leaves it owed, and it
     goes when the brain comes back (brainBack), at the next connect and at
     the next start (the backfill's moments). It leaves the owed list once
     its write has landed (task 147: a timeline write the brain refused,
     with its health answering, kept it nowhere). A debrief of the untouched
     sample week is nobody's story: it is never owed. */
  const DEBRIEFS_KEPT = 14
  let debriefsSending = false
  function oweDebrief(day: string, body: string) {
    const s = get()
    if (untouchedSeed(s.settings.seedPrint, s)) return
    const key = effectiveBrainKey(s.settings)
    const owed = [
      ...(s.settings.brainDebriefOwed ?? []).filter((d) => d.key !== key || d.day !== day),
      { key, day, body },
    ].slice(-DEBRIEFS_KEPT)
    const settings = { ...s.settings, brainDebriefOwed: owed }
    set({ settings })
    persistSettings(settings)
    void sendDebriefs()
  }
  async function sendDebriefs() {
    const key = effectiveBrainKey(get().settings)
    const mine = () => (get().settings.brainDebriefOwed ?? []).filter((d) => d.key === key)
    if (debriefsSending || !mine().length || !brainOn() || !brainHears()) return
    debriefsSending = true
    try {
      if (!(await brainChunk.load()) || !(await brain.health())) return
      for (let d = mine()[0]; d; d = mine()[0]) {
        if (!brainHears() || effectiveBrainKey(get().settings) !== key) return
        const { day, body } = d
        /* task 147: a story leaves the owed list once its timeline write has
           landed; one that did not stays owed, first in line, for the next
           connect. A cut between the write and this leaves it owed, so it
           can go twice, never zero times. F3 (task 77): the send asks the
           seat (seatedBrain), so a tab that lost it sends nothing and the
           story stays owed for the writer; a removal the seat refuses
           leaves it owed there too */
        if (!(await brainChunk.ingestPage((k) => k.debriefPage(body, day)))) return
        const settings = {
          ...get().settings,
          brainDebriefOwed: (get().settings.brainDebriefOwed ?? []).filter(
            (x) => x.key !== d.key || x.day !== day || x.body !== body
          ),
        }
        set({ settings })
        persistSettings(settings)
      }
    } finally {
      debriefsSending = false
    }
  }

  /** PERF 2: an open "reload MEW" line for the brain reads as answered once
      its stack is in */
  function settleBrainOffers() {
    if (!brainChunk.loaded()) return
    for (const m of get().chat)
      if (m.nudgeType === 'reload' && m.body === NOT_LOADED.brain && !m.resolved)
        resolveNudge(m.id, BRAIN_LANDED)
  }

  /* the brain stack landed after a load that missed: what the miss skipped
     runs now, as when a brain comes on (the rules' read and replay, the
     legacy digests, the backfill), and its reload lines are answered */
  brainBack = () => {
    refreshBrainPrefs(true)
    maybeBackfillBrain()
    settleBrainOffers()
  }

  /* chat → brain: user/mew turns batch into one timeline write per quiet
     minute (nudges stay out — engine chatter isn't the user's story). The
     batcher comes with the brain stack (PERF 2): a turn told while it loads
     waits in the brain's queue, in order, and joins the batch when it lands */
  let chatBatcher: ReturnType<BrainStack['makeChatBatcher']> | null = null
  /* a turn told while the brain may not hear is no turn of the owner's
     story: it never joins a batch, so no later flush carries it (task 108) */
  const chatToBrain = (turn: ChatMessage, day: string) => {
    if (!brainHears()) return
    void brainChunk.load().then((k) => {
      if (!k) return
      chatBatcher ??= k.makeChatBatcher((turns, d) => {
        void brainChunk.ingestPage((stack) => stack.chatBatchPage(turns, d))
      })
      chatBatcher.add(turn, day)
    })
  }

  /* ── chat condensation (#250 phase 2) ────────────────────────────────
     At the day-debrief moment, chat older than the horizon distills into one
     durable digest page per day (senses.condenseChatPage) and the raw rows
     prune — locally bounded store, old conversations recallable instead of
     dead scrollback. Two hard laws:
       · brainless profiles prune NOTHING — no brain, no condensation, ever;
       · the digest is stored locally and queued for backup BEFORE the brain write;
       · a day prunes only on PROOF its digest landed. ingest never throws
         (failures are swallowed to a health flip), so proof is a read-back:
         the digest page's links must include the day page. The digest is an
         idempotent body upsert, so a pass that failed mid-way simply re-runs
         next debrief — history is never destroyed un-condensed.
     The horizon rounds to a DAY boundary: only whole days condense, so one
     day is distilled exactly once and its digest never self-overwrites with
     a partial remainder. */
  const CONDENSE_HORIZON_DAYS = 14
  let condenseInFlight = false
  /* the earlier-page loader's single-flight handle (loadEarlierChat) — page
     size mirrors the session log's render page, but any size stays correct:
     the log reveals exactly what a page returns */
  const EARLIER_CHAT_PAGE = 50
  let earlierChatPending: Promise<number> | null = null
  async function condenseOldChat(): Promise<void> {
    if (condenseInFlight || !brainOn()) return
    /* MEMORY S6: until the brain is where memory is kept, chat stays whole */
    if (brainRecordsOn() && brainRecordsStatus()?.phase !== 'kept') return
    condenseInFlight = true
    try {
      /* the digest page comes from the brain stack */
      const stack = await brainChunk.load()
      if (!stack) return
      const todayKey = dayKey(new Date(get().nowMs))
      /* everything before the first kept day (today − horizon) condenses */
      const cutoffTs = fromDayKey(addDaysKey(todayKey, -CONDENSE_HORIZON_DAYS)).getTime()
      /* task 108: MEW's lines on the sample week stay on this device */
      const old = (await storage.loadChatOlderThan(cutoffTs)).filter((m) => !m.sample)
      if (!old.length) return
      const byDay = new Map<string, ChatMessage[]>()
      for (const m of old) {
        const k = dayKey(new Date(m.ts))
        const day = byDay.get(k)
        if (day) day.push(m)
        else byDay.set(k, [m])
      }
      const pruneIds: string[] = []
      for (const [day, msgs] of byDay) {
        const page = stack.condenseChatPage(msgs, day)
        if (page) {
          const lines = (page.body ?? '')
            .split('\n')
            .filter((line) => line.startsWith('- '))
            .map((line) => line.slice(2))
          await storage.putChatDigest({ dayKey: day, lines, ts: msgs[msgs.length - 1].ts })
          queueBackup()
          await brain.ingest(page)
          /* the proof: the digest's link to its day page is readable back.
             Absent (brain down, write lost), the day stays — next debrief
             retries the same upsert. */
          const linked = await brain.links(stack.condensedChatSlug(day))
          if (!linked.includes(`week/${day}`)) continue
        }
        /* page === null: the day held only nudges — engine chatter carries
           no user story, so it prunes without an ingest */
        for (const m of msgs) pruneIds.push(m.id)
      }
      if (!pruneIds.length) return
      await storage.deleteChat(pruneIds)
      /* the window may reach that far back on a small profile — drop the
         pruned rows from live state so the log and storage agree */
      const drop = new Set(pruneIds)
      set((s) => ({ chat: s.chat.filter((m) => !drop.has(m.id)) }))
      queueBackup() // the desktop's on-disk copy converges to the pruned table
    } finally {
      condenseInFlight = false
    }
  }

  /* The two universal quick-actions (#305) a mirrored nudge grows, or null.
     A nudge earns them when it points at a block that is still to come and
     ours to touch: open, not external (never our meeting to move), not already
     ended, and not the one you're in right now — the live block is drift's and
     guard's moment, not a done/+15 moment. The pair is fixed for every nudge,
     never tailored per type, so the toast and the card show the SAME two. */
  function blockQuickActions(msg: ChatMessage): NudgeAction[] | null {
    const id = msg.payload?.blockId
    if (typeof id !== 'string') return null
    const s = get()
    const b = s.blocks.find((x) => x.id === id)
    if (!b || b.status !== 'open' || b.external) return null
    const now = new Date(s.nowMs)
    /* task 88 (ruling A): Done is for a block of today's that has started and
       is still open (the live one, or one that ended earlier today); +15 is
       for a block still to come. The toast and the card show the same set */
    if (blockStarted(b, now)) return [{ id: 'done', label: 'Done', kind: 'secondary' }]
    const todayKey = dayKey(now)
    const toCome = b.dayKey > todayKey || (b.dayKey === todayKey && b.startMin > minOfDay(now))
    return toCome ? [{ id: 'snooze15', label: '+15 min', kind: 'secondary' }] : null
  }
  /** a block of today's that has started: the moment its Done belongs to */
  function blockStarted(b: Block, now: Date): boolean {
    return b.dayKey === dayKey(now) && b.startMin <= minOfDay(now)
  }

  function post(msgs: ChatMessage[], opts?: { mirror?: boolean }) {
    if (!msgs.length) return
    const last = msgs[msgs.length - 1]
    /* a mirrored block reminder grows done/+15 (#305): the same pair feeds the
       native toast and the card, so a platform that can't render buttons still
       lands the click on a card that carries them — parity, never an error. */
    const quick = opts?.mirror && last.role === 'nudge' ? blockQuickActions(last) : null
    if (quick) last.actions = [...(last.actions ?? []), ...quick]
    if (turnLinks)
      for (const m of msgs)
        if (m.role === 'mew') {
          m.linkable = turnLinks.urls
          turnLinks.rows.push(m.id)
        }
    /* task 108: MEW's lines on the untouched sample week are marked, so no
       later digest carries them to the brain */
    if (!msgs.some((m) => m.role === 'user') && untouchedSeed(get().settings.seedPrint, get()))
      for (const m of msgs) if (m.role === 'mew') m.sample = true
    set((s) => ({ chat: [...s.chat, ...msgs] }))
    /* whether the line is in the week: a write the seat refused is not
       (task 77); one that failed otherwise is said as before. SEC 5b: each line
       keeps the model's copy of its words (keepModelCopy), as persistChat does */
    const written = storage.putChat(keepModelCopy(msgs)).then(seated, seated)
    if (brainOn()) {
      const day = dayKey(new Date(get().nowMs))
      for (const m of msgs) if (m.role !== 'nudge') chatToBrain(m, day)
    }
    if (opts?.mirror && last.role === 'nudge') {
      /* the rituals announce themselves by name (#285); everything else keeps
         the companion's own title */
      const title =
        last.nudgeType === 'morning-brief'
          ? 'mew — morning brief'
          : last.nudgeType === 'evening-wrap'
            ? 'mew — evening wrap'
            : last.nudgeType === 'weekly-ritual'
              ? 'mew — weekly ritual'
              : `${get().settings.mewName} · MEW`
      /* the toast goes once the line is written: a tab whose seat moved (a
         page that woke still thinking it writes) shows none (H5). With no
         seat in play (nothing claimed one), it goes at once, as before */
      const toast = (inWeek: boolean) => {
        if (!inWeek) return
        notifier.mirror({
          title,
          body: last.body.split('\n')[0],
          tag: last.id,
          onClick: () => {
            useMew.setState({ page: 'week', scrollToMsgId: last.id })
          },
          ...(quick
            ? {
                actions: quick.map((a) => ({ id: a.id as NotifyActionId, label: a.label })),
                onAction: (aid: NotifyActionId) => get().nudgeAction(last.id, aid),
              }
            : {}),
        })
      }
      if (seatStore) void written.then(toast)
      else toast(seated())
    }
  }

  function logMemory(ev: Omit<MewState['memory'][number], 'id' | 'ts'> & { ts?: number }) {
    /* with brainRecords on, a new event carries the device it was created on */
    const full = { id: uid(), ts: ev.ts ?? nowFn(), ...ev, ...records.origin() }
    set((s) => ({ memory: [...s.memory, full] }))
    persistMemory([full])
  }

  function logOutcome(nudgeType: NudgeId, outcome: 'accepted' | 'declined' | 'ignored') {
    logMemory({ kind: 'nudge_outcome', dayKey: dayKey(new Date(get().nowMs)), nudgeType, outcome })
  }

  function resolveNudge(msgId: string, label: string) {
    set((s) => ({
      chat: s.chat.map((m) => (m.id === msgId ? { ...m, resolved: label } : m)),
    }))
    const msg = get().chat.find((m) => m.id === msgId)
    if (msg) persistChat([msg])
  }

  /* task 88 browser walk, finding A, as ruled: the offers a Done makes (the next block to pull in, a
     micro-break) answer that Done; once the block is open again they settle
     with these words, and a tap on one changes the week in no way */
  const DONE_OFFERS: ReadonlySet<string> = new Set(['next-up', 'micro-break'])
  const DONE_OFFER_SETTLED = 'for when '
  function retireDoneOffers(b: Block) {
    for (const m of get().chat)
      if (
        m.nudgeType &&
        DONE_OFFERS.has(m.nudgeType) &&
        !m.resolved &&
        String(m.payload?.doneId) === b.id
      )
        resolveNudge(m.id, `${DONE_OFFER_SETTLED}${baseOf(b.title)} was done`)
  }

  function markFired(n: NudgeInstance, nowMs: number) {
    set((s) => {
      const lastFired = recordFired(s.engine.lastFired, n, nowMs, dayKey(new Date(nowMs)))
      return {
        engine: {
          lastFired,
          lastDriftBlockId:
            n.type === 'drift' ? String(n.payload.blockId) : s.engine.lastDriftBlockId,
        },
        /* dedupe keys ride Settings as machine state (like dismissedEvents),
           so "fired today" survives a restart — the brief/wrap once-per-day
           law depends on it. hydrate() seeds the engine back from it. */
        settings: { ...s.settings, nudgeLastFired: lastFired },
      }
    })
    persistSettings(get().settings)
    /* a drift check-in IS the drift signal — log it so insights can find where
       attention slips (driftBand reads these; weekly summaries count them) */
    if (n.type === 'drift') {
      logMemory({ kind: 'drift', dayKey: dayKey(new Date(nowMs)), ts: nowMs })
    }
  }

  /* Rescue offers (#286): after a pull that changed blocks, name each NEW
     inbound-meeting landing in chat with one-tap re-plan chips. Chat-only —
     nothing here mutates the week; a pick posts the choice's reply as a user
     turn and the executor does the rest. Dedupe rides the engine.lastFired
     key mechanism, one slot per landing: the same event re-pulled every 5
     minutes never re-nudges, the same event moving again (new startMin) is a
     fresh key and correctly re-fires. */
  const RESCUE_KEY_TTL = 21 * 24 * 60 * 60 * 1000 // the sync window — older landings can't recur
  function offerRescues(prevBlocks: Block[]) {
    const s = get()
    const now = new Date(s.nowMs)
    const todayKey = dayKey(now)
    const conflicts = detectRescues(prevBlocks, s.blocks, todayKey)
    if (!conflicts.length) return
    const lastFired = { ...s.engine.lastFired }
    const msgs: ChatMessage[] = []
    for (const c of conflicts) {
      const key = rescueKey(c)
      if (lastFired[key]) continue // this landing was already offered
      const options = rescueOptions(s.blocks, c, todayKey, minOfDay(now), plannableOf(s.settings))
      if (options.length) {
        msgs.push(choicesMsg(rescueLine(c, todayKey), options))
      } else if (!withinDayWords(c.block.dayKey, todayKey)) {
        /* beyond the chip horizon the landing would otherwise go PERMANENTLY
           silent — detection is diff-based, so a merged event never re-detects
           as it drifts into range. Say it once, in prose, with no fake taps. */
        msgs.push(mewMsg(rescueLine(c, todayKey)))
      } else {
        /* a near day with zero viable options stays quiet: the week view
           already shows the overlap, and there is nothing honest to offer */
        continue
      }
      lastFired[key] = { ts: s.nowMs }
    }
    if (!msgs.length) return
    for (const k of Object.keys(lastFired) as (keyof typeof lastFired)[]) {
      const fired = lastFired[k]
      if (String(k).startsWith('rescue:') && fired && fired.ts < s.nowMs - RESCUE_KEY_TTL) {
        delete lastFired[k]
      }
    }
    set((st) => ({ engine: { ...st.engine, lastFired } }))
    post(msgs)
  }

  /* Back-to-back observation (#302): after a pull, if the meeting buffer is on
     and the pull LANDED external meetings sitting ≤ bufferMin apart on a day,
     ONE positive line per day rides the arrival message's observation slot —
     never a separate message, never blame. Dedupe through the persisted
     nudgeLastFired map (`buffer:<dayKey>`), so re-pulling the same tight pair
     never re-observes it; keys sweep on the same sync-window TTL as rescue
     landings. Pure detection lives in week.tightMeetingJunction; the events
     never move — this only notices. Returns the joined lines, or undefined. */
  function meetingBufferObservation(prePull: Block[]): string | undefined {
    const s = get()
    const bufferMin = s.settings.meetingBufferMin ?? 0
    if (bufferMin <= 0) return undefined
    const had = new Set(prePull.filter((b) => b.external).map((b) => b.id))
    const landedDays = [
      ...new Set(
        get()
          .blocks.filter((b) => b.external && b.status === 'open' && !had.has(b.id))
          .map((b) => b.dayKey)
      ),
    ].sort()
    if (!landedDays.length) return undefined
    const lastFired = { ...s.engine.lastFired }
    const lines: string[] = []
    for (const day of landedDays) {
      const key = `buffer:${day}` as `buffer:${string}`
      if (lastFired[key]) continue // this day was already observed
      const pivot = week.tightMeetingJunction(get().blocks, day, bufferMin)
      if (pivot == null) continue
      lines.push(
        `two meetings back-to-back at ${fmtTime(pivot)} — i kept your ${bufferMin} min after free`
      )
      lastFired[key] = { ts: s.nowMs, key: day }
    }
    if (!lines.length) return undefined
    /* TTL sweep, mirroring rescue: buffer keys past the sync window can't recur */
    for (const k of Object.keys(lastFired) as (keyof typeof lastFired)[]) {
      const fired = lastFired[k]
      if (String(k).startsWith('buffer:') && fired && fired.ts < s.nowMs - RESCUE_KEY_TTL) {
        delete lastFired[k]
      }
    }
    set((st) => ({
      engine: { ...st.engine, lastFired },
      settings: { ...st.settings, nudgeLastFired: lastFired },
    }))
    persistSettings(get().settings)
    return lines.join('\n')
  }

  /* The honest day-load meter (#301, v0.5 item 12): after a plan-executor run
     that placed work on a day now past the user's demonstrated line, ONE
     choicesMsg (the #296 shape) — the kindness line plus keep/trim chips.
     Chat-only by law: a pick posts the chip's reply as an ordinary user turn
     and the executor does the rest; the keep chip's reply parses as plain
     chat on the rules floor (deliberately — an acknowledgment, not an ask).
     Dedupe per assessed day per calendar day rides the persisted
     nudgeLastFired mechanism (#297), so it survives a restart. Mid-turn the
     message parks (a guard is reflection, not an interrupt — #115) and
     flushes after the reply; outside a turn it posts on the next microtask so
     the plan's own line lands first. Under the line, and under the data
     floor, this function says nothing — silence is pinned. */
  let pendingDayLoadMsgs: ChatMessage[] = []
  function offerDayLoadGuard(days: Set<string>, todayKey: string): Set<string> {
    const spoke = new Set<string>()
    if (!days.size) return spoke
    const s = get()
    const now = new Date(s.nowMs)
    const lived = livedMemory(s)
    const throughput = dayThroughputMin(lived, aggregates(lived, now), todayKey)
    if (throughput == null) return spoke // data floor: no meter, no claims
    const lastFired = { ...s.engine.lastFired }
    const msgs: ChatMessage[] = []
    for (const k of [...days].sort()) {
      if (k < todayKey) continue // only days still being planned
      const a = dayLoadAssessment(s.blocks, k, throughput)
      if (!a?.over) continue // zero nagging under the line
      const slot = dayLoadFiredKey(k)
      if (lastFired[slot]?.key === todayKey) continue // once per day per day-key
      const trim = trimMove(s.blocks, k, todayKey, minOfDay(now), throughput)
      /* no honest keyless trim → no chips faked; the density tint still
         carries the truth (the rescue offers' zero-viable-options rule) */
      if (!trim) continue
      msgs.push(
        choicesMsg(a.line, [
          { id: 'keep', label: 'keep it as planned', reply: 'ok, keep it as planned' },
          { id: 'trim', label: 'trim to my usual', reply: trim.reply },
        ])
      )
      lastFired[slot] = { ts: s.nowMs, key: todayKey }
      spoke.add(k)
    }
    if (!msgs.length) return spoke
    /* sweep spent slots — a day already lived can't be re-planned */
    for (const k of Object.keys(lastFired) as (keyof typeof lastFired)[]) {
      if (String(k).startsWith('dayload:') && String(k).slice('dayload:'.length) < todayKey) {
        delete lastFired[k]
      }
    }
    set((st) => ({
      engine: { ...st.engine, lastFired },
      /* persisted like the rituals' keys (#297) — "spoke today" must hold
         across a restart or the guard would nag again on reload */
      settings: { ...st.settings, nudgeLastFired: lastFired },
    }))
    persistSettings(get().settings)
    if (turnInFlight) pendingDayLoadMsgs.push(...msgs)
    else queueMicrotask(() => post(msgs))
    return spoke
  }

  /* Estimate correction at plan time (#322, ask mode): after a plan places
     under-booked work of a kind the user's OWN history shows runs long, ONE
     choicesMsg (the #296 shape) offers to give it room — kindly, once per day,
     their choice. Per task-type (deep runs long; batched admin usually doesn't),
     so admin is never over-padded to fix deep. `pendingEstimatePad` remembers
     the EXACT blocks the offer is about, so the pad chip resizes those and no
     others (like the day-load guard's parked chips, it's store-held guard state
     — the pick reads it back through execGiveRoom).

     THE ONE-VOICE COORDINATION (#301 precedent): the day-load meter runs first
     and returns `guarded` (the days it spoke for). If it spoke at all for this
     placement, the estimate offer stays silent AND does not burn its key — one
     guard voice per placement, and the offer waits for a turn the meter is quiet
     on. Under the ask setting, under the pad floor, or with a stated duration,
     this says nothing. */
  let pendingEstimateMsgs: ChatMessage[] = []

  /* No clean drift (#12): new explicit work landed on the owner's own flexible
     blocks and one of them has nowhere clean to go. The owner gets ONE chips
     message with the honest ways forward: shift the work to its next clean
     slot, drop the flexible block, or keep both. Every chip's reply is a plain
     ask the executor runs (so it's keyless-safe: the rules floor parses each
     one), and a chip is offered only when that exact reply resolves to exactly
     its block through the same resolvers the executor uses. A pick can never
     touch a block its label didn't name. Nothing moves until a pick. Parked
     like the day-load chips (#301) so the ask lands after the turn's reply.
     Returns whether chips went out, so the reply can say the options are on
     screen. */
  /* One clock per turn (#96). The store clock (nowMs) only moves on a tick —
     every 5 s, on visibility, on the shell's tick — while a turn can start in the
     seconds after midnight before one lands. Everything a turn resolves (the rules
     floor's day words, every executor's todayKey, the model's week context) reads
     nowMs, so bring it to now once, first. Forward only: the store clock never
     runs backwards under a turn. */
  function syncTurnClock() {
    const now = nowFn()
    if (now > get().nowMs) set({ nowMs: now })
  }

  /* task 105 (round 1): a drag is one act, one message. While a drag's
     move runs, the offers it makes are gathered here by kind instead of
     posted, and the drag's receipt carries them as one row of chips */
  type OfferKind = 'overlap' | 'alt' | 'back'
  let gathered: Partial<Record<OfferKind, ChatMessage[]>> | null = null
  /** the drag's one row of chips, for dragMove to post with its receipt */
  let dragRow: ChatChoice[] | null = null
  function postOffer(kind: OfferKind, msgs: ChatMessage[], pending: ChatMessage[]) {
    if (gathered) (gathered[kind] ??= []).push(...msgs)
    else if (turnInFlight) pending.push(...msgs)
    else queueMicrotask(() => post(msgs))
  }

  let pendingDriftMsgs: ChatMessage[] = []
  function offerDriftChoices(
    stuck: { placedId: string; stuckIds: string[]; keptIds?: string[] }[],
    todayKey: string
  ): boolean {
    const s = get()
    const now = new Date(s.nowMs)
    const hours = plannableOf(s.settings)
    const base = (b: Block) => b.title.split('\u2014')[0].trim()
    const msgs: ChatMessage[] = []
    for (const rec of stuck) {
      const placed = s.blocks.find((b) => b.id === rec.placedId)
      if (!placed) continue
      const flex = [...rec.stuckIds, ...(rec.keptIds ?? [])]
        .map((id) => s.blocks.find((b) => b.id === id))
        .filter(
          (b): b is Block =>
            b != null &&
            b.status === 'open' &&
            b.dayKey === placed.dayKey &&
            b.startMin < placed.endMin &&
            b.endMin > placed.startMin
        )
      if (!flex.length) continue // resolved in the meantime — nothing to ask
      /* task 105 round 1 (lazy-load rule 7): with the mover's chunk out,
         nothing was tried, so no reason is given: the line names the overlap
         and says a reload brings the planner, with the "reload MEW" chip */
      if (!dayPlanner) {
        const names = flex.map(base)
        const from = Math.max(placed.startMin, Math.min(...flex.map((b) => b.startMin)))
        const to = Math.min(placed.endMin, Math.max(...flex.map((b) => b.endMin)))
        const msg = reloadOffer(
          uid(),
          `${andList([...names, base(placed)])} share ${fmtTime(from)}\u2013${fmtTime(to)} for now. ${plannerReload(andList(names), names.length > 1)}`,
          nowFn()
        )
        if (turnInFlight) pendingDriftMsgs.push(msg)
        else queueMicrotask(() => post([msg]))
        continue
      }
      const choices: ChatChoice[] = []

      /* shift the work: its next clean slot at or after where it asked to be */
      const slot = week.nextSlotAfter(s.blocks, placed, placed.startMin, hours)
      const toDay = slot ? dayWord(slot.dayKey, todayKey) : null
      if (slot && toDay) {
        const reply = `move the ${base(placed)} at ${fmtTime(placed.startMin)} to ${toDay} at ${fmtTime(slot.startMin)}`
        /* PERF 8: the grammar rides the keyless floor's chunk; with it out,
           the shift chip waits, since its reply cannot be checked */
        const ask = keyless.ready()?.parseCommand(reply, now)
        const hit =
          ask?.kind === 'move' && ask.at
            ? week.findTarget(s.blocks, ask.query ?? '', todayKey, {
                at: parseTimeValue(ask.at),
              })
            : null
        const landsOn =
          ask?.toDayKey != null && /^\d+$/.test(ask.toDayKey)
            ? addDaysKey(todayKey, Number(ask.toDayKey))
            : null
        if (
          hit?.status === 'ok' &&
          hit.block.id === placed.id &&
          landsOn === slot.dayKey &&
          ask?.toStartMin === slot.startMin
        )
          choices.push({
            id: 'shift',
            label: `move ${base(placed)} to ${toDay === 'today' ? '' : `${toDay} `}${fmtTime(slot.startMin)}`,
            reply,
          })
      }

      /* drop the flexible block: only a one-off (a series asks this/following/
         series first) that its own reply singles out. The reply names its DAY
         (#62's day pin: "today", "tomorrow", "on thursday"), so a same-titled
         block at the same time on another day no longer hides the chip. Past the
         day words (a week or more out) it stays day-less, and the exactness guard
         below withholds it whenever that could reach another day. */
      for (const b of flex.slice(0, 3)) {
        if (b.recurringBlockId) continue
        const word = dayWord(b.dayKey, todayKey)
        const onDay =
          word == null ? '' : word === 'today' || word === 'tomorrow' ? ` ${word}` : ` on ${word}`
        const reply = `remove the ${base(b)}${onDay} at ${fmtTime(b.startMin)}`
        if (dropReplySinglesOut(s.blocks, reply, now, todayKey, b.id))
          choices.push({ id: `drop-${b.id}`, label: `drop ${base(b)}`, reply })
      }

      if (!choices.length) continue // no exact way to act — the plain note stands
      choices.push({ id: 'keep', label: 'keep both', reply: 'ok, keep both as they are' })
      /* PLANNER 5: a block ranked above the new work keeps its time for that
         reason, so it is named apart from the ones with no clean slot */
      const ranked = flex.filter((b) => rec.keptIds?.includes(b.id))
      const loose = flex.filter((b) => !rec.keptIds?.includes(b.id))
      const parts: string[] = []
      if (loose.length) {
        const overlapStart = Math.max(placed.startMin, Math.min(...loose.map((b) => b.startMin)))
        const overlapEnd = Math.min(placed.endMin, Math.max(...loose.map((b) => b.endMin)))
        const names = [...loose.map(base), base(placed)] // "a, b and c", however many are stuck
        parts.push(
          `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} share ${fmtTime(overlapStart)}\u2013${fmtTime(overlapEnd)} for now, since the nearby slots are all held.`
        )
      }
      if (ranked.length) parts.push(`${keptLine(ranked, base(placed))}.`)
      msgs.push(choicesMsg(`${parts.join(' ')} How should it go?`, choices))
    }
    if (!msgs.length) return false
    postOffer('overlap', msgs, pendingDriftMsgs)
    return true
  }
  /* PLANNER slice 1 (design 1.5): the one-tap alternative beside a placement
     that landed outside its asked span. ONE chips message per placement: the
     swap chip carries the move as its preview and its pick applies that preview
     through the executor (the same block moves, one undo step, keyless); the
     keep chip leaves the week as it is, and its preview carries what keeping
     costs (the placement's own notes, as data). The swap's reply is a plain move ask, so
     a pick after the week moved still means the same thing through the rules
     floor. Parked like the drift ask, so it lands right after the turn's reply. */
  let pendingAltMsgs: ChatMessage[] = []
  /** Task 105 (rule 5): whether a drag already asked about this block's rule
      on this day. Read from the chat, so the ask holds across a reload: its
      "put it back" chip previews this block, dropped on this day */
  const ruleAsked = (blockId: string, dayKey: string): boolean =>
    [...get().chat, ...pendingAltMsgs].some(
      (m) =>
        m.choices?.some((c) => c.label === 'just today') &&
        m.choices.some(
          (c) =>
            c.id === 'back' &&
            c.preview?.ghosts.some((g) => g.blockId === blockId && g.from?.dayKey === dayKey)
        )
    )
  /* PLANNER 8 (the manager's ruling on #268): a block at a time the owner
     named (in words, by a standing time rule, or by a drag), before the Y
     their "X after Y" puts first that day. The time stands: this gives the
     line that says so, and the first fitting slot after Y as the one-tap
     alternative (null when the owner's hours after Y are full). Null when the
     order holds or the day has no Y. */
  function orderAfterNamed(
    all: Block[],
    landed: Block,
    prefs: PrefPayload[]
  ): { note: PlacementNote; alternative: Placement | null } | null {
    const gives = orderGivesWay(all, landed, prefs)
    if (!gives) return null
    const s = get()
    const now = new Date(s.nowMs)
    const kept = scoreSlots(
      all.filter((b) => b.id !== landed.id),
      { title: landed.title, tag: landed.tag, durationMin: week.duration(landed) },
      dayKey(now),
      minOfDay(now),
      prefs,
      undefined,
      undefined,
      undefined,
      s.settings.meetingBufferMin ?? 0,
      plannableOf(s.settings)
    ).find((c) => c.dayKey === landed.dayKey && c.after != null)
    return {
      note: gives.note,
      alternative: kept ? { ...kept, tier: 'fits', notes: [] } : null,
    }
  }

  /** "add" made a block beside one of the same name that day (task 73): the
      one tap, built by the reader chunk (`twinOffer`) */
  function offerTwin(madeId: string, keptId: string, todayKey: string) {
    const made = get().blocks.find((b) => b.id === madeId)
    const kept = get().blocks.find((b) => b.id === keptId)
    const offer = made && kept ? replyReader?.twinOffer(made, kept, todayKey) : null
    if (offer) post([choicesMsg(offer.body, offer.choices)])
  }

  /** PERF 8 (B2): the turn's chain is the keyless floor alone (no model set) */
  function keylessChain(): boolean {
    return selectAdapters(get().settings, () => new Date(get().nowMs)).every(
      (a) => a.id === 'rules'
    )
  }

  function offerAlternative(
    placedId: string,
    alt: Placement,
    todayKey: string,
    keepNotes: PlacementNote[],
    /** task 101: the pieces that rested for it; the tap gives them back */
    rested: Block[] = []
  ): boolean {
    const placed = get().blocks.find((b) => b.id === placedId)
    /* the reply names the day in words the rules floor reads (the rescue rule) */
    const toWord = dayWord(alt.dayKey, todayKey)
    if (!placed || !toWord) return false
    const base = placed.title.split('—')[0].trim()
    const at = fmtTime(placed.startMin)
    /* the reply names the block by title alone when that singles it out, so a
       pick after the owner nudged it still finds it; otherwise by its time too */
    const to = `to ${toWord} at ${fmtTime(alt.startMin)}`
    const byTitle = `move the ${base} ${to}`
    /* PERF 8: with the keyless floor's chunk out, the reply names the time too */
    const reply =
      keyless.ready()?.chipReplyEffect(get().blocks, byTitle, new Date(get().nowMs), todayKey)
        ?.target === placed.id
        ? byTitle
        : `move the ${base} at ${at} ${to}`
    /* task 105: what the tap would move out of the way, by the tap's own
       mover, is named in the line and drawn in the preview */
    const landing = {
      dayKey: alt.dayKey,
      startMin: alt.startMin,
      endMin: alt.startMin + week.duration(placed),
    }
    const s = get()
    const clearing = clearingFor(
      s.blocks,
      placed.id,
      landing,
      todayKey,
      minOfDay(new Date(s.nowMs)),
      activePrefsFrom(s.memory, brainOn() ? brainPrefs : null),
      plannableOf(s.settings)
    )
    const altNotes = clearing.note ? [...alt.notes, clearing.note] : alt.notes
    const msg = choicesMsg(
      `${base} is held ${placementLabel(placed, todayKey)}${keepNotes.length ? ` (${notesText(keepNotes)})` : ''}, and ${placementLabel(alt, todayKey)} is the other option${altNotes.length ? ` (${notesText(altNotes)})` : ''}.`,
      [
        {
          id: 'alt',
          label: `${dayLabel(alt.dayKey, todayKey)} ${fmtTime(alt.startMin)} instead`,
          reply,
          preview: previewOf(
            todayKey,
            [
              ghostOf('move', placed, landing),
              ...clearing.ghosts,
              ...rested.map((b): GhostBlock => ({
                kind: 'add',
                title: b.title,
                tag: b.tag,
                dayKey: b.dayKey,
                startMin: b.startMin,
                endMin: b.endMin,
                restores: b,
              })),
            ],
            altNotes
          ),
          appliesPreview: true,
        },
        {
          id: 'keep',
          label: `keep ${at}`,
          reply: 'ok, keep it as it is',
          preview: previewOf(todayKey, [], keepNotes),
        },
      ]
    )
    postOffer('alt', [msg], pendingAltMsgs)
    return true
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
    if (turnInFlight) pendingAltMsgs.push(msg)
    else queueMicrotask(() => post([msg]))
  }

  /** A series' first block and the others, in day order. */
  function seriesParts(
    blocks: readonly Block[],
    seriesId: string
  ): { first: Block; others: Block[] } | null {
    const all = blocks
      .filter((b) => b.recurringBlockId === seriesId)
      .sort((a, b) => a.dayKey.localeCompare(b.dayKey) || a.startMin - b.startMin)
    return all.length ? { first: all[0], others: all.slice(1) } : null
  }

  /** Task 161 (round 5, the manager's ruling): a series the owner typed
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
    if (turnInFlight) pendingAltMsgs.push(msg)
    else queueMicrotask(() => post([msg]))
  }

  /** The one-day chip: the series' first block stays, on its own, and what
      is still open of the rest is taken back, as a series removal takes it
      (removeSeriesFollowing): one already done stays as it is, and the line
      says so. One undo step brings the series back. */
  function keepOneOfSeries(seriesId: string): string {
    const s = get()
    const parts = seriesParts(s.blocks, seriesId)
    if (!parts) return 'That series has already left the week, so the week stays as it is.'
    const { first, others } = parts
    const open = others.filter((b) => b.status === 'open')
    /* r6 (Y2): the done ones stay, with the series id and without its rule,
       so nothing reads them as the series' head and no fill brings the
       series back once its mark falls behind */
    const done = new Set(others.filter((b) => b.status === 'done').map((b) => b.id))
    const stays = done.size
    const { recurringBlockId: _series, rrule: _rrule, ...one } = first
    const ruleless = ({ rrule: _rule, ...b }: Block): Block => b
    const gone = new Set(open.map((b) => b.id))
    const name = baseOf(first.title)
    snapshotForUndo()
    return runChange('remove', { query: name }, () => {
      if (gone.has(s.lastReferent?.blockId ?? '')) clearReferent()
      setBlocks(
        s.blocks
          .filter((b) => !gone.has(b.id))
          .map((b) => (b.id === first.id ? one : done.has(b.id) ? ruleless(b) : b))
      )
      const said = [
        open.length
          ? `the rest of the series (${open.length} block${open.length === 1 ? '' : 's'}) is taken back`
          : '',
        stays
          ? `the ${stays === 1 ? 'one' : stays} already done ${stays === 1 ? 'stays as it is' : 'stay as they are'}`
          : '',
      ].filter(Boolean)
      const held = `${name.charAt(0).toUpperCase()}${name.slice(1)} is held ${placementLabel(one, dayKey(new Date(s.nowMs)))} on its own`
      return said.length ? `${held}; ${said.join(', and ')}.` : `${held}.`
    })
  }

  /** The clash tap: what still shares time moves, one undo step, one line. */
  function moveSeriesClash(seriesId: string): string {
    if (!dayPlanner) return plannerReload('the week')
    const s = get()
    const at = new Date(s.nowMs)
    const m = dayPlanner.seriesMove(s.blocks, seriesId, rulebookNow(), plannableOf(s.settings), {
      todayKey: dayKey(at),
      nowMin: minOfDay(at),
    })
    if (!m.blocks) return m.line
    const next = m.blocks
    snapshotForUndo()
    return runChange('move', { query: m.name }, () => {
      setBlocks(next)
      return m.line
    })
  }

  /** Task 138: the which-block ask's "both" takes exactly the blocks it
      named, by id, while each is where the ask saw it (the planner chunk
      reads which, and says so when they changed); one undo step */
  function removeNamed(choice: ChatChoice): void {
    /* the owner's answer reads in the chip's own words */
    post([{ id: uid(), role: 'user', body: choice.label, ts: nowFn() }])
    const s = get()
    /* the tap loaded the chunk before it spent the chip */
    const named = dayPlanner!.namedStill(s.blocks, choice.preview?.ghosts ?? [])
    if (typeof named === 'string') return post([mewMsg(named)])
    snapshotForUndo()
    post([
      mewMsg(
        runChange('remove', { query: baseOf(named[0].title) }, () =>
          dropBlocks(named, false, dayKey(new Date(s.nowMs)))
        )
      ),
    ])
  }

  /* PLANNER slice 1b (owner answers Q1-Q3): a time the owner named, or a
     drag, lands even over a fixed meeting, a calendar event, a protected block
     or protected rest. The reply names what it shares time with, and this one
     chips message carries the way back: "put it back" applies its own preview
     (the block returns to where it stood, one undo step); "keep it here" leaves
     the week as it is, its preview carrying the overlap notes as data. A
     calendar event the gesture made MEW's own copy comes back as that event:
     its ghost carries the calendar link (`relinks`), so the pick restores it
     exactly as undo does. */
  function offerPutBack(
    blockId: string,
    from: { dayKey: string; startMin: number; endMin: number },
    todayKey: string,
    notes: PlacementNote[],
    link?: Block['external'],
    /* task 105 (rule 5): the block's own rule the drag took it away from,
       in owner words; the one message asks about it, the notes beside it */
    bent?: string
  ): boolean {
    const s = get()
    const b = s.blocks.find((x) => x.id === blockId)
    const word = dayWord(from.dayKey, todayKey)
    if (!b || !word || (!notes.length && !bent)) return false
    const base = b.title.split('—')[0].trim()
    const resized = from.endMin - from.startMin !== week.duration(b)
    const back = {
      ...ghostOf(resized ? 'resize' : 'move', b, from),
      ...(link ? { relinks: { ...link } } : {}),
    }
    /* task 105: what the way back would move out of its own way is named */
    const clearing =
      resized || link
        ? { ghosts: [], note: null }
        : clearingFor(
            s.blocks,
            b.id,
            from,
            todayKey,
            minOfDay(new Date(s.nowMs)),
            activePrefsFrom(s.memory, brainOn() ? brainPrefs : null),
            plannableOf(s.settings)
          )
    const reply = resized
      ? `make ${base} at ${fmtTime(b.startMin)} ${from.endMin - from.startMin} min`
      : `move the ${base} at ${fmtTime(b.startMin)} to ${word} at ${fmtTime(from.startMin)}`
    const ask = bent && dayPlanner ? dayPlanner.bentAsk(bent, b, notes, todayKey) : null
    const msg = choicesMsg(
      ask
        ? ask
        : `${base} sits ${placementLabel(b, todayKey)}, as you asked: it ${notesText(notes)}. It stood ${placementLabel(from, todayKey)} before.`,
      [
        ...(ask
          ? [
              {
                id: 'keep',
                label: 'just today',
                reply: 'ok, keep it as it is',
                preview: previewOf(todayKey, [], notes),
              },
            ]
          : []),
        {
          id: 'back',
          label: 'put it back',
          reply,
          preview: previewOf(
            todayKey,
            [back, ...clearing.ghosts],
            clearing.note ? [clearing.note] : []
          ),
          appliesPreview: true,
        },
        ...(ask
          ? []
          : [
              {
                id: 'keep',
                label: 'keep it here',
                reply: 'ok, keep it as it is',
                preview: previewOf(todayKey, [], notes),
              },
            ]),
      ]
    )
    postOffer('back', [msg], pendingAltMsgs)
    return true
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
    if (turnInFlight) pendingAltMsgs.push(msg)
    else queueMicrotask(() => post([msg]))
    return true
  }

  /** Each block a drift moved, as it stood before it (task 105's way back),
      and, when the act places several blocks, the one whose landing moved
      it (`forId`: the way back pairs each move with what it cleared). */
  function noteDrifted(
    was: Map<string, Block>,
    before: readonly Block[],
    ids: string[],
    forId?: string
  ) {
    for (const id of ids) {
      const b = before.find((x) => x.id === id)
      if (!b || was.has(id)) continue
      was.set(id, b)
      if (forId) driftedFor.set(id, forId)
      else driftedFor.delete(id)
    }
  }
  /** noteDrifted's `forId`, per moved block, for its act's way back */
  const driftedFor = new Map<string, string>()

  /* Task 105: every receipt that moved blocks to make room carries one chip
     that puts them back where they were (restore ghosts, one undo step). The
     new blocks stay where they were asked, so the line says what then shares
     their time; "undo that" still takes back the whole act. `was` holds each
     moved block as it stood before the act. */
  function offerDriftBack(was: ReadonlyMap<string, Block>, placedIds: string[], todayKey: string) {
    const way = driftBackWay(was, placedIds, todayKey)
    if (!way) return false
    const msg = choicesMsg(way.body, [way.chip])
    if (turnInFlight) pendingAltMsgs.push(msg)
    else queueMicrotask(() => post([msg]))
    return true
  }

  /** Task 105 (round 1): the owner kept a drag's drop, so what it shares
      with their own blocks that have nowhere clean to go is theirs to settle
      now: the choices a drop with no question carries, read from the week as
      it stands (the drag's own mover, dry). */
  function offerKeptDropOverlap(blockId: string) {
    const s = get()
    const b = s.blocks.find((x) => x.id === blockId)
    if (!b || b.status !== 'open' || b.tag !== 'work' || week.isBackground(b)) return
    const now = new Date(s.nowMs)
    const todayKey = dayKey(now)
    const prefs = activePrefsFrom(s.memory, brainOn() ? brainPrefs : null)
    const d = driftReply(s.blocks, b, todayKey, minOfDay(now), prefs, true, plannableOf(s.settings))
    if (d.stuckIds.length || d.keptIds.length)
      offerDriftChoices([{ placedId: b.id, stuckIds: d.stuckIds, keptIds: d.keptIds }], todayKey)
  }

  /** The drift's way back as words and its one chip: `body` names the moves,
      `tail` only what the tap then keeps (a drag's receipt names the moves). */
  function driftBackWay(
    was: ReadonlyMap<string, Block>,
    placedIds: string[],
    todayKey: string
  ): { body: string; tail: string; chip: ChatChoice } | null {
    /* its words and ghosts are the planner chunk's (domain/mover.ts); a drift
       happened, so the mover, and with it the chunk, is in */
    const offer = dayPlanner?.driftBackOffer(
      was.values(),
      get().blocks,
      placedIds,
      todayKey,
      (id) => driftedFor.get(id)
    )
    if (!offer) return null
    return {
      body: offer.body,
      tail: offer.tail,
      chip: {
        id: DRIFT_BACK,
        label: offer.label,
        reply: offer.reply,
        preview: previewOf(todayKey, offer.ghosts),
        appliesPreview: true,
      },
    }
  }

  /** task 101 (round 3): a piece that gave its time comes back, so what
      waited for it in the inbox goes (placed since or not) */
  function outOfInbox(back: readonly Block[]) {
    const ids = new Set(back.map((b) => `${RESTED}${b.id}`))
    const gone = get().captures.filter((c) => ids.has(c.id))
    if (!gone.length) return
    set((st) => ({ captures: st.captures.filter((c) => !gone.includes(c)) }))
    persistDeleteCaptures(gone.map((c) => c.id))
  }

  /** task 101 (round 4): where a piece that gave its time stands now. Its
      inbox copy, placed since and left as placed, moves back as the piece
      (`lift`: one block); a copy the owner changed, finished or took off
      stays, and so does a piece checked off in the inbox: `line` says which. */
  function restedFate(b: Block): { back: boolean; lift?: string; line?: string } {
    const s = get()
    const cap = s.captures.find((c) => c.id === `${RESTED}${b.id}`)
    if (!cap || cap.status === 'open') return { back: true }
    const todayKey = dayKey(new Date(s.nowMs))
    const at = (x: Block) => `${dayInWords(x.dayKey, todayKey)} ${fmtTime(x.startMin)}`
    const name = b.title.split('—')[0].trim()
    const stays = (how: string) => ({ back: false, line: `${name} ${how}.` })
    const copy = s.blocks.find((x) => x.id === cap.placedBlockId)
    if (cap.status === 'done') return stays('is checked off in your inbox, so it stays there')
    if (!copy) return stays('came off the week since, so it stays off')
    const now = `${at(copy)}–${fmtTime(copy.endMin)}`
    if (copy.status === 'done') return stays(`is done at ${now}, so it stays there`)
    if (copy.status !== 'open' || copy.title !== cap.title || copy.tagBy || copy.startedAt)
      return stays(`is on the week at ${now}, as you changed it, so it stays there`)
    return {
      back: true,
      lift: copy.id,
      line: `${name} moves back from ${at(copy)} to ${at(b)}–${fmtTime(b.endMin)}.`,
    }
  }

  /** "put it back" after a merge, split or batch (PLANNER 1c): every block the
      preview carries returns to its slot, under one undo snapshot, and keeps
      what the owner changed since (task 170: the receipt names it). A block
      the change added goes; a calendar event comes back linked, and its
      tombstone lifts so the next sync follows it again. `sharesNamed` (task
      105, the drift's way back): the line also says what each block then
      shares its time with. A piece that gave its time (task 101) comes back
      as restedFate reads it; with nothing to change, the line alone. */
  function applyRestore(p: OptionPreview, sharesNamed = false): void {
    /* "Lunch shares 12:00–12:45 with STG push." (the planner chunk's words) */
    const sharesLine = (b: Block): string => dayPlanner?.sharesLine(get().blocks, b) ?? ''
    const todayKey = dayKey(new Date(get().nowMs))
    const fates = p.ghosts.flatMap((g) =>
      g.kind === 'add' && g.restores ? [{ b: g.restores, ...restedFate(g.restores) }] : []
    )
    const told = fates.flatMap((f) => (f.line ? [f.line] : []))
    const lifts = fates.flatMap((f) => (f.lift ? [f.lift] : []))
    /* task 170: the slot goes back on the LIVE block, and what the owner
       changed since stays (the planner chunk: the pick loads it first) */
    const { back, since } = dayPlanner!.wayBack(get().blocks, p.ghosts)
    const adds = fates.filter((f) => f.back).map((f) => f.b)
    const gone = new Set([
      ...p.ghosts.filter((g) => g.kind === 'remove' && g.blockId).map((g) => g.blockId!),
      ...lifts,
    ])
    if (!back.size && !adds.length && !gone.size) {
      post([mewMsg(told.join(' '))])
      return
    }
    snapshotForUndo()
    try {
      const line = runChange('move', { query: 'put it back' }, () => {
        const restored = [...back.values(), ...adds]
        outOfInbox(adds)
        setBlocks([
          ...get()
            .blocks.filter((b) => !gone.has(b.id))
            .map((b) => back.get(b.id) ?? b),
          ...adds,
        ])
        const links = restored.flatMap((b) => linkKeys(b.external))
        if (links.length) liftTombstones(links)
        const first = restored[0]
        if (first) noteReferentId(first.id)
        const moved = new Set(fates.filter((f) => f.lift).map((f) => f.b.id))
        const spans = restored
          .filter((b) => !moved.has(b.id))
          .sort((a, b) => a.dayKey.localeCompare(b.dayKey) || a.startMin - b.startMin)
          .map(
            (b) =>
              `${b.title.split('—')[0].trim()} ${b.dayKey === todayKey ? '' : `${dayInWords(b.dayKey, todayKey)} `}${fmtTime(b.startMin)}–${fmtTime(b.endMin)}`
          )
        const shares = sharesNamed ? restored.map(sharesLine).filter(Boolean) : []
        return [
          spans.length
            ? `Back ${since ? 'where' : 'as'} it was — ${andList(spans)}${links.length ? ', your calendar events linked to your calendar again' : ''}.${since}`
            : '',
          ...told,
          ...shares,
        ]
          .filter(Boolean)
          .join(' ')
      })
      post([mewMsg(line)])
    } catch (err) {
      /* the receipt card already settled 'error' with its note (pickScenario's way) */
      log.error('pickChoice/applyRestore', {}, err)
    }
  }

  /* ── the day proposal (PLANNER slice 6, design 1.6) ─────────────────
     MEW proposes the day against its calendar: the owner's standing shapes
     around the day's meetings, then the meals and breathers. Proposed, it
     changes nothing; a tap on a chip applies exactly the ghosts it previewed,
     one undo step, keyless. */

  /** The block a proposal's piece becomes: a meal or a breather is MEW's
      scaffolding (#123), never the owner's work to carry into next week. */
  const pieceOwner = (g: { title: string; tag: string }) =>
    mealClassOf(g.title)
      ? ('sustenance' as const)
      : g.tag === 'rest' && /^breather$/i.test(g.title)
        ? ('pacing' as const)
        : undefined

  /** "today", "tomorrow", or the weekday's name ("Sunday"), for the
      proposal's lines; `Cap` starts a sentence with it. */
  const dayName = (key: string, todayKey: string) => {
    const w = dayWord(key, todayKey)
    return w === 'today' || w === 'tomorrow' ? w : fmtDowLong(key)
  }
  const Cap = (t: string) => `${t.charAt(0).toUpperCase()}${t.slice(1)}`

  /** The rule pieces a shape adds that the day already holds (task 96): the
      owner put that rule's block there since the shape was drawn. The day and
      the match are the draw's own (`proposalDay`, `heldOn`), so the tap and
      the draw agree. Meals have their own check; a day may hold two
      breathers. A ghost drawn before pieces carried their rule reads by its
      title. */
  const heldAlready = (ghosts: readonly GhostBlock[], blocks: readonly Block[]): Block[] =>
    ghosts.flatMap((g) => {
      if (g.kind !== 'add') return []
      const match =
        g.match ?? (mealClassOf(g.title) || /^breather$/i.test(g.title) ? null : g.title)
      const b = match ? heldOn(proposalDay(blocks, g.dayKey), match) : undefined
      return b ? [b] : []
    })

  /** The day as a shape's tap reads it: without the pieces it takes back. */
  const restOf = (p: OptionPreview, blocks: readonly Block[]): Block[] => {
    const gone = new Set(p.ghosts.filter((g) => g.kind === 'remove').map((g) => g.blockId))
    return blocks.filter((b) => !gone.has(b.id))
  }

  /** Whether a day's ghosts still land as drawn: each piece it takes back
      still stands as drawn (same title, same place); with those gone, no rule
      piece is held already, each add sits in free air, a meal joins a day that
      has none of that meal yet, and today's are ahead of the clock. */
  function dayLands(p: OptionPreview): boolean {
    const s = get()
    const now = new Date(s.nowMs)
    const todayKey = dayKey(now)
    const live = new Map(s.blocks.map((b) => [b.id, b]))
    const rest = restOf(p, s.blocks)
    if (heldAlready(p.ghosts, rest).length) return false
    return p.ghosts.every((g) => {
      if (g.kind === 'remove') {
        const b = g.blockId ? live.get(g.blockId) : undefined
        return (
          b != null &&
          b.title === g.title &&
          b.dayKey === g.dayKey &&
          b.startMin === g.startMin &&
          b.endMin === g.endMin
        )
      }
      if (g.kind !== 'add') return true
      if (g.dayKey === todayKey && g.startMin < minOfDay(now)) return false
      const meal = mealClassOf(g.title)
      if (meal && rest.some((b) => b.dayKey === g.dayKey && mealClassOf(b.title) === meal))
        return false
      const air = week.freeWindows(rest, g.dayKey, g.startMin, g.endMin)
      return air.length === 1 && air[0].startMin === g.startMin && air[0].endMin === g.endMin
    })
  }

  /** What a side chip on a proposal places (an anchor's room): its one piece,
      while the shape itself waits for "use this day" or was set already. */
  type SidePiece = { restWaits: boolean }

  /** Set a day from its ghosts: removes first, then each add exactly where
      its ghost sits; the receipt line. Null (the week stays as it is) when
      the day moved under it (dayLands). A side chip's receipt says the piece
      is placed, and that the rest waits when it does (4689). */
  function setDay(p: OptionPreview, side?: SidePiece): string | null {
    if (!dayLands(p)) return null
    const s = get()
    const todayKey = dayKey(new Date(s.nowMs))
    const gone = new Set(p.ghosts.filter((g) => g.kind === 'remove').map((g) => g.blockId))
    const adds = p.ghosts.filter((g) => g.kind === 'add')
    let blocks = s.blocks.filter((b) => !gone.has(b.id))
    for (const g of adds) {
      const made = week.place(blocks, {
        title: g.title,
        tag: g.tag,
        dayKey: g.dayKey,
        startMin: g.startMin,
        endMin: g.endMin,
        protected: false,
        estimateSource: 'mew',
        placedBy: pieceOwner(g),
      })
      if (made) blocks = [...blocks, made]
    }
    setBlocks(blocks)
    /* setBlocks only writes what is there; the pieces taken back leave storage
       too, so a relaunch shows the day as it was set */
    const taken = [...gone].filter((id): id is string => id != null)
    if (taken.length) storage.deleteBlocks(taken).catch(() => {})
    const key = adds[0]?.dayKey ?? todayKey
    const word = dayName(key, todayKey)
    if (side)
      return `${Cap(piecesLine(adds))} is placed ${word}${side.restWaits ? `; the rest of ${word}'s shape waits for "use this day"` : ''}. "undo that" takes it back in one step.`
    return `${Cap(word)} is set: ${piecesLine(adds)}. "undo that" takes it back in one step.`
  }

  /** A tap on a proposal chip: the day it previewed, one undo step. False
      when the day moved since it was offered, so the chip's reply asks for
      a fresh proposal. */
  function applyDayGhosts(p: OptionPreview, side?: SidePiece): boolean {
    if (!dayLands(p)) return false
    snapshotForUndo()
    const todayKey = dayKey(new Date(get().nowMs))
    /* the card names where the day lands, like any placing: "today 11:00–12:00 +3 more" */
    const places = p.ghosts
      .filter((g) => g.kind === 'add')
      .map((g) => ({
        title: g.title,
        dayOffset: Math.round(
          (fromDayKey(g.dayKey).getTime() - fromDayKey(todayKey).getTime()) / 86_400_000
        ),
        startMin: g.startMin,
        endMin: g.endMin,
      }))
    const again = `"propose ${dayName(p.ghosts.find((g) => g.kind === 'add')?.dayKey ?? todayKey, todayKey)} again" shapes it from the day as it stands`
    try {
      const line = runChange(
        'plan',
        { places, todayKey },
        () =>
          setDay(p, side) ??
          `The day changed while MEW was setting it, so everything stays as it is; ${again}.`
      )
      post([mewMsg(line)])
    } catch (err) {
      log.error('pickChoice/applyDayGhosts', {}, err)
      post([mewMsg(`The day stays as it is for now; ${again}.`)])
    }
    return true
  }

  /** The day a proposal's chips are about: their first added piece's day. */
  const dayOfChoices = (choices: readonly ChatChoice[], todayKey: string): string =>
    choices.flatMap((c) => c.preview?.ghosts ?? []).find((g) => g.kind === 'add')?.dayKey ??
    todayKey

  /** A day chip tapped after its day changed: MEW says so, and offers a fresh
      shape from the day as it stands as its own message. The tap is the
      owner's whole say, so nothing posts in their name. */
  async function reofferDay(choices: readonly ChatChoice[], tapped: ChatChoice) {
    const todayKey = dayKey(new Date(get().nowMs))
    const key = dayOfChoices(choices, todayKey)
    const word = dayName(key, todayKey)
    await loadDayPlanner()
    /* task 96: a piece of the tapped shape the owner put there since is named,
       read as dayLands reads it */
    const held = tapped.preview
      ? heldAlready(tapped.preview.ghosts, restOf(tapped.preview, get().blocks)).filter(
          (b, i, all) => all.indexOf(b) === i
        )
      : []
    const changed = held.length
      ? `${Cap(word)} already holds ${joinHuman(held.map((b) => `${b.title.split('—')[0].trim()} ${fmtTime(b.startMin)}–${fmtTime(b.endMin)}`))}, so everything stays as it is.`
      : `${Cap(word)} changed since this shape was drawn, so everything stays as it is.`
    if (!dayPlanner) {
      post([mewMsg(`${Cap(word)} changed since this shape was drawn. ${plannerReload(word)}`)])
      return
    }
    const pr = proposalFor(key)
    post(
      pr
        ? [
            mewMsg(`${changed} Here is a fresh shape from the day as it stands.`),
            dayProposalMsg(pr, todayKey),
          ]
        : [mewMsg(`${changed} It already holds what your rules and meals ask of it.`)]
    )
  }

  /** The proposal as one message with its chips. `applied` is the day just
      set (propose_day with apply): the chips then offer the other shapes, each
      taking that day's pieces back first. */
  /** Why each standing time in a proposal is held (ruling 4386), said the
      first time: a reason already in the chat is left to it. */
  function standingWhy(pr: DayProposal): string {
    const chat = get().chat
    const fresh = (pr.standing ?? []).filter(
      (l) => !chat.some((m) => m.role === 'mew' && m.body.toLowerCase().includes(l.toLowerCase()))
    )
    return fresh.length ? ` ${fresh.map(Cap).join('. ')}.` : ''
  }

  function dayProposalMsg(
    pr: DayProposal,
    todayKey: string,
    applied: Block[] | null = null
  ): ChatMessage {
    const word = dayName(pr.dayKey, todayKey)
    const Word = Cap(word)
    const reply = `propose ${word} again`
    const chip = (o: DayProposal['recommended']): ChatChoice => ({
      id: o.id,
      label: o.label,
      reply,
      preview: o.preview,
      appliesPreview: true,
    })
    const notes = notesText(pr.recommended.preview.notes)
    const waits = pr.waits.length
      ? ` ${pr.waits.map((w) => `${w.charAt(0).toUpperCase()}${w.slice(1)}`).join('. ')}.`
      : ''
    /* set at once: the receipt above already lists the other shapes, so the
       chips follow with a short lead */
    /* task 100: an anchor before the owner's day begins: one tap moves the start */
    const start: ChatChoice[] =
      pr.dayStart != null
        ? [
            {
              id: 'day-start',
              label: `start my day at ${fmtTime(pr.dayStart)}`,
              reply: `start my day at ${fmtTime(pr.dayStart)}`,
              preview: noChangePreview(todayKey),
              side: true,
            },
          ]
        : []
    /* round of #298 (check 8): an anchor the day holds something else on, at
       the nearest room, one tap away */
    const rooms: ChatChoice[] = (pr.rooms ?? []).map(({ piece: x, preview }, i) => ({
      id: `${DAY_ROOM}${i}`,
      label: `${x.title.toLowerCase()} at ${fmtTime(x.startMin)}`,
      reply: `block ${x.title.toLowerCase()} ${fmtTime(x.startMin)} to ${fmtTime(x.endMin)} ${word}`,
      preview,
      appliesPreview: true,
      side: true,
    }))
    if (applied)
      return otherShapesMsg(word, todayKey, pr.alternates.map(chip), applied, [...start, ...rooms])
    return choicesMsg(
      `${Word} ${pr.fit.line}. A shape for ${word}: ${piecesLine(pr.recommended.pieces)}.${standingWhy(pr)}${notes ? ` ${notes.charAt(0).toUpperCase()}${notes.slice(1)}.` : ''}${waits} Pick one and it lands; the day stays as it is until then.`,
      [
        chip(pr.recommended),
        ...pr.alternates.map(chip),
        ...start,
        ...rooms,
        {
          id: 'day-keep',
          label: 'keep the day as it is',
          reply: 'ok, keep it as it is',
          preview: noChangePreview(todayKey),
        },
      ]
    )
  }

  /** A set day's other shapes, offered as chips under "Or shape <day> another
      way:": each takes the set pieces (`applied`) back first, then lands its
      own. "plan my day" and a tap on the morning proposal both offer them. */
  function otherShapesMsg(
    word: string,
    todayKey: string,
    chips: ChatChoice[],
    applied: Block[],
    extra: ChatChoice[] = []
  ): ChatMessage {
    const back = applied.map((b) => ghostOf('remove', b))
    return choicesMsg(`Or shape ${word} another way:`, [
      ...chips.map((c) => ({
        ...c,
        preview: { ...c.preview!, ghosts: [...back, ...c.preview!.ghosts] },
      })),
      ...extra,
      {
        id: 'day-keep',
        label: 'keep the day as it is',
        reply: 'ok, keep it as it is',
        preview: noChangePreview(todayKey),
      },
    ])
  }

  /** The live inputs of a proposal for `key` (the planner is in: the pass and
      propose_day both wait for it). `forModel`: its lines quote a calendar's
      titles (SEC 5). */
  function proposalFor(key: string, forModel = false): DayProposal | null {
    const s = get()
    const now = new Date(s.nowMs)
    if (!dayPlanner) return null
    return dayPlanner.proposeDay(
      s.blocks,
      key,
      activePrefsFrom(s.memory, brainOn() ? brainPrefs : null),
      {
        todayKey: dayKey(now),
        nowMin: minOfDay(now),
        hours: plannableOf(s.settings),
        meals: s.settings.sustenance === 'off' ? null : s.settings.sustenanceMeals,
        learned: learnedRules(s),
        bufferMin: s.settings.meetingBufferMin ?? 0,
        ...(forModel ? { title: (b: Block) => modelTitle(b, s.settings.calendars) } : {}),
      }
    )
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
    /* task 96: with the planner a reload away, the tasks still go in first */
    if (!dayPlanner)
      return tasks
        ? withTasks(
            'The day planner is one reload away: reloading MEW brings it; meanwhile each task you named goes in on its own.'
          )
        : plannerReload(word)
    const pr = proposalFor(key)
    /* the ask that shapes the day afresh: one the owner can send as is, and a
       bare one, so a braindump's tasks are never sent twice */
    const ask = `"${word === 'today' ? 'plan my day' : `plan ${word}`}"`
    if (!pr) {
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
      if (turnInFlight) pendingAltMsgs.push(msg)
      else queueMicrotask(() => post([msg]))
    }
    const notes = notesText(told.recommended.preview.notes)
    const waits = told.waits.map((w) => ` ${Cap(w)}.`).join('')
    const line = `${Cap(word)} is set: ${piecesLine(pr.recommended.pieces)}.${standingWhy(pr)}${notes ? ` ${Cap(notes)}.` : ''}${waits}${pr.alternates.length ? ` The other options, one tap away on screen: ${pr.alternates.map((a) => `${a.label} (${piecesLine(a.pieces)})`).join('; ')}.` : ''}`
    return tasks ? withTasks(line) : `${line} "undo that" takes it back in one step.`
  }

  /** task 101 (round 4): a lone mover's receipt says the bends its offer
      said (the preview's past-hours notes) */
  const bendsOf = (p: OptionPreview, movers: readonly GhostBlock[]) =>
    movers.length === 1
      ? { notes: p.notes.filter((n) => n.kind === 'past-hours'), alternative: null }
      : undefined

  /** Apply a picked alternative's preview through the executor (design 1.5):
      each moved block takes the move tail every move takes (ownership, drift,
      the clash note), under one undo snapshot and one receipt card. Returns
      false when the preview holds a kind this pick does not apply, so the
      caller speaks the reply instead. */
  function applyPreview(p: OptionPreview, side?: SidePiece): boolean {
    /* task 101: an ask's other option that gives back the pieces that rested
       for it: the ask moves, then those pieces come back exactly as they were */
    const giveBack = p.ghosts.filter((g) => g.kind === 'add' && g.restores).map((g) => g.restores!)
    const asks = p.ghosts.filter((g) => g.kind === 'move' && g.blockId && !g.restores && !g.clears)
    /* what the ask's landing clears goes with its mover (task 105), as below */
    const clears = p.ghosts.filter((g) => g.kind === 'move' && g.clears).length
    if (
      giveBack.length &&
      asks.length &&
      asks.length + giveBack.length + clears === p.ghosts.length
    ) {
      snapshotForUndo()
      try {
        const line = runChange('move', { query: asks.map((g) => g.title).join(', ') }, () => {
          const moved = asks
            .map((g) => {
              const b = get().blocks.find((x) => x.id === g.blockId)
              return b
                ? moveResolved(b, g.dayKey, g.startMin, undefined, false, 'none', bendsOf(p, asks))
                : ''
            })
            .filter(Boolean)
            .join(' ')
          /* round 4: each piece as restedFate reads it (a copy placed since moves back) */
          const fates = giveBack.map((b) => ({ b, ...restedFate(b) }))
          const lifts = new Set(fates.flatMap((f) => (f.lift ? [f.lift] : [])))
          const back = fates.filter((f) => f.back).map((f) => f.b)
          const plain = fates.filter((f) => f.back && !f.lift).map((f) => f.b)
          setBlocks([...get().blocks.filter((b) => !lifts.has(b.id)), ...back])
          outOfInbox(back)
          const spans = plain.map(
            (b) =>
              `${b.title.split('—')[0].trim()} ${dayLabel(b.dayKey, dayKey(new Date(get().nowMs)))} ${fmtTime(b.startMin)}–${fmtTime(b.endMin)}`
          )
          return [
            moved,
            spans.length
              ? `${Cap(andList(spans))} ${spans.length > 1 ? 'are' : 'is'} back as ${spans.length > 1 ? 'they were' : 'it was'}.`
              : '',
            ...fates.flatMap((f) => (f.line ? [f.line] : [])),
          ]
            .filter(Boolean)
            .join(' ')
        })
        post([mewMsg(line)])
      } catch (err) {
        log.error('pickChoice/applyPreview', {}, err)
      }
      return true
    }
    /* PLANNER 1c: a way back that restores blocks exactly */
    if (p.ghosts.some((g) => g.restores)) {
      applyRestore(p)
      return true
    }
    /* PLANNER 6: a proposed day adds its pieces (and an alternate after an
       applied day takes that day's pieces back first) */
    if (p.ghosts.length && p.ghosts.every((g) => g.kind === 'add' || g.kind === 'remove'))
      return applyDayGhosts(p, side)
    /* task 73: "move the existing one instead" takes the new block back,
       then moves the one already there, as one undo step */
    const gone = p.ghosts.filter((g) => g.kind === 'remove').map((g) => g.blockId)
    const moves = p.ghosts.filter((g) => g.kind !== 'remove')
    if (!moves.length || p.ghosts.some((g) => g.kind === 'add' || !g.blockId)) return false
    /* task 105: a block the preview moves out of the way goes with the
       mover of the block it clears, which names it */
    const lead = moves.filter((g) => !g.clears)
    snapshotForUndo()
    try {
      if (gone.length) {
        const kept = get().blocks.filter((b) => !gone.includes(b.id))
        set({ blocks: kept })
        persistBlocks(kept)
        storage.deleteBlocks(gone as string[]).catch(() => {})
      }
      const line = runChange('move', { query: lead.map((g) => g.title).join(', ') }, () =>
        lead
          .map((g) => {
            const b = get().blocks.find((x) => x.id === g.blockId)
            if (!b) return ''
            /* slice 1b: a calendar event comes back as that event, as undo
               brings it: its span, its link, and the next sync reading it */
            if (g.relinks) return relinkPutBack(b, g, g.relinks)
            /* a length coming back: the span returns as it stood, nothing else moves */
            if (g.kind === 'resize') {
              setBlocks(week.move(get().blocks, b.id, g.dayKey, g.startMin, g.endMin - g.startMin))
              return `Back as it was — ${b.title.split('—')[0].trim()} runs ${fmtTime(g.startMin)}–${fmtTime(g.endMin)} again.`
            }
            /* the way back is the owner's own earlier time: it offers no way back of its own */
            return moveResolved(b, g.dayKey, g.startMin, undefined, false, 'none', bendsOf(p, lead))
          })
          .filter(Boolean)
          .join(' ')
      )
      post([mewMsg(line)])
    } catch (err) {
      /* the receipt card already settled 'error' with its note (pickScenario's way) */
      log.error('pickChoice/applyPreview', {}, err)
    }
    return true
  }

  /** "put it back" on a calendar event the owner moved: the block returns to
      the event's span, takes its calendar link back, and the tombstone lifts,
      so the next sync follows the event again (the state undo restores). */
  function relinkPutBack(
    b: Block,
    to: { dayKey: string; startMin: number; endMin: number },
    link: NonNullable<Block['external']>
  ): string {
    const back = week
      .move(get().blocks, b.id, to.dayKey, to.startMin, to.endMin - to.startMin)
      .map((x) => (x.id === b.id ? relink(x, link) : x))
    setBlocks(back)
    liftTombstones(linkKeys(link))
    noteReferentId(b.id)
    const prefs = activePrefsFrom(get().memory, brainOn() ? brainPrefs : null)
    const clash = week.conflictsWith(back, to.dayKey, to.startMin, to.endMin, b.id, prefs)
    return `Back as it was — ${b.title.split('—')[0].trim()} runs ${fmtTime(to.startMin)}–${fmtTime(to.endMin)} again, as your calendar has it, and its changes there reach MEW again.${clashNote(clash, prefs)}`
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
    if (turnInFlight) pendingEstimateMsgs.push(msg)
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

  /* task→person link snapshot for the delegate nudge — fetched once per
     week, on the first tick inside the fresh-start window (the only moment
     the nudge can use it). The engine stays pure: it reads pairs as data.
     Brain off → never fetched → the nudge cannot exist. */
  let brainLinks: { weekOf: string; pairs: { from: string; to: string }[] } | null = null
  let brainLinksPending = false
  /* task 108: the three primes ask only a brain that may hear, so a shut
     gate caches no empty answer for the day */
  function primeBrainLinks(s: MewState, todayKey: string, nowMin: number, now: Date) {
    if (!brainOn() || !brainHears()) return
    const dowMon0 = (now.getDay() + 6) % 7
    if (dowMon0 !== 0 || nowMin < 8 * 60 || nowMin >= 11 * 60) return
    if (brainLinks?.weekOf === todayKey || brainLinksPending) return
    /* the kinds worth asking about: trailing-28d completed work, normalized */
    const floor = s.nowMs - 28 * 24 * 60 * 60 * 1000
    const kinds = [
      ...new Set(
        s.memory
          .filter((e) => e.kind === 'completed' && e.ts >= floor && e.title)
          .map((e) =>
            e
              .title!.split('—')[0]
              .trim()
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-+|-+$/g, '')
          )
          .filter(Boolean)
      ),
    ].slice(0, 12)
    if (!kinds.length) return
    brainLinksPending = true
    void Promise.all(
      kinds.map(async (k) => {
        const targets = await brain.links(`task/${k}`).catch(() => [])
        return targets
          .filter((t) => t.startsWith('person/'))
          .map((t) => ({ from: `task/${k}`, to: t }))
      })
    )
      .then((nested) => {
        brainLinks = { weekOf: todayKey, pairs: nested.flat() }
      })
      .finally(() => {
        brainLinksPending = false
      })
  }

  /* Monday color for the week review: one recall per Monday, cached for the
     day, threaded into the engine as data. Brain off → never asked, the
     review runs on local events alone. */
  let weekColor: { day: string; lines: string[] } | null = null
  let weekColorPending = false
  function primeWeekColor(todayKey: string, now: Date) {
    if (!brainOn() || !brainHears()) return
    if ((now.getDay() + 6) % 7 !== 0) return
    if (weekColor?.day === todayKey || weekColorPending) return
    weekColorPending = true
    brain
      .recall(`debrief last week — week of ${addDaysKey(todayKey, -7)}`, {
        limit: 2,
        scope: brainScope(),
      })
      .then((lines) => {
        weekColor = { day: todayKey, lines: lines ?? [] } // color-only: degraded = no color
      })
      .catch(() => {
        weekColor = { day: todayKey, lines: [] }
      })
      .finally(() => {
        weekColorPending = false
      })
  }

  /* pre-meeting recall: fetched a tick ahead of the 8–12 min window (the
     engine stays pure — it only reads the map). Cached per block id for the
     session; a failed or empty recall caches [] so the brain is asked once.
     Brain off → never asked, never fired: no degradation theater. */
  const personRecall: Record<string, string[]> = {}
  const personRecallPending = new Set<string>()
  function primePersonRecall(s: MewState, todayKey: string, nowMin: number) {
    if (!brainOn() || !brainHears()) return
    /* the names come with the brain stack (PERF 2): with it in, this runs on
       the next microtask; on its way, once it lands */
    void brainChunk.load().then((k) => k && primeFrom(k, s, todayKey, nowMin))
  }
  function primeFrom(k: BrainStack, s: MewState, todayKey: string, nowMin: number) {
    for (const b of week.blocksForDay(s.blocks, todayKey)) {
      if (b.status !== 'open' || b.optional || !week.isFixedTime(b)) continue
      const lead = b.startMin - nowMin
      if (lead < 0 || lead > 15) continue
      if (b.id in personRecall || personRecallPending.has(b.id)) continue
      const people = k.peopleFrom(b.title)
      if (!people.length) continue
      personRecallPending.add(b.id)
      const names = people.map((p) => p.split('/')[1]).join(', ')
      brain
        .recall(`person ${names} recent interactions and outcomes`, {
          limit: 2,
          scope: brainScope(),
        })
        .then((lines) => {
          personRecall[b.id] = lines ?? [] // color-only: degraded = no color
        })
        .catch(() => {
          personRecall[b.id] = [] // silence, not error — the floor never hears about it
        })
        .finally(() => personRecallPending.delete(b.id))
    }
  }

  /* ── the morning day proposal (PLANNER slice 6, design 1.6) ─────────
     Once a day, at/after the morning brief's tick and after the brief itself,
     MEW proposes the day against its calendar in one message: the owner's
     standing shapes and the day's missing meals and breather (the #299
     scaffold, folded in), each chip with its preview. The week changes only
     on a tap (owner answer Q4: what MEW starts itself waits for a tap). The
     'day-proposal' key rides the same persisted map as the rituals (#297):
     it burns whether or not the day needed anything (checked once per day
     either way), and hydrate heals it by chat truth. */
  function burnDayProposalKey(todayKey: string, nowMs: number) {
    set((s) => {
      const lastFired = { ...s.engine.lastFired, 'day-proposal': { ts: nowMs, key: todayKey } }
      return {
        engine: { ...s.engine, lastFired },
        settings: { ...s.settings, nudgeLastFired: lastFired },
      }
    })
    persistSettings(get().settings)
  }

  function runDayProposalPass() {
    const s = get()
    if (!s.hydrated) return
    const now = new Date(s.nowMs)
    const todayKey = dayKey(now)
    const nowMin = minOfDay(now)
    if (nowMin < s.settings.briefMin) return
    /* once a day, forwards only within a bound (spentFor, task 82): a clock set
       back a day asks nothing, and a key a ?d= preview left ahead reads as unspent */
    if (spentFor(s.engine.lastFired['day-proposal']?.key, todayKey)) return
    /* inside quiet hours the pass waits, key unburned: the first tick after
       them builds the proposal from the morning as it is then, so its words
       and its start chip are true when they post (a 7:30 brief time with
       quiet until 8:30 used to post 7:30's shape at 8:30) */
    if (inQuietHours(nowMin, s.settings.quietHours)) return
    /* the planner loads in its own chunk: the pass runs once it is in, and
       the key burns only then */
    if (!dayPlanner) {
      void loadDayPlanner().then(() => {
        if (dayPlanner) runDayProposalPass()
      })
      return
    }
    burnDayProposalKey(todayKey, s.nowMs)
    /* one a morning: the owner's ask or a model's offer already put today's
       proposal on screen, and that one stands */
    if (holdsTodayProposal(s.chat, todayKey)) return
    const pr = proposalFor(todayKey)
    if (!pr) return // the day already holds it all: checked, and quiet
    post([dayProposalMsg(pr, todayKey)])
  }

  /* ── the learn-from-doing pass (#327, gbrain Pillar 1) ─────────────
     Rides the tick like the rituals: detectTaskRules is pure over local
     memory, and this surfaces ONE fresh candidate as a single offer. Gated
     three ways so it offers-once-then-stays-silent (never nags): at most one
     offer per calendar day (the key burns only when an offer actually posts),
     never a pattern already confirmed (a rule in force) or dismissed
     (detectTaskRules skips both), and never one already offered in the log.
     Confirm/dismiss resolve deterministically in nudgeAction. */
  function burnLearnKey(todayKey: string, nowMs: number) {
    set((s) => {
      const lastFired = { ...s.engine.lastFired, 'learn-offer': { ts: nowMs, key: todayKey } }
      return {
        engine: { ...s.engine, lastFired },
        settings: { ...s.settings, nudgeLastFired: lastFired },
      }
    })
    persistSettings(get().settings)
  }

  function runLearnPass() {
    const s = get()
    if (!s.hydrated) return
    const todayKey = dayKey(new Date(s.nowMs))
    if (s.engine.lastFired['learn-offer']?.key === todayKey) return // one offer/day
    const rulebook = activePrefsFrom(s.memory, brainOn() ? brainPrefs : null)
    const covered = taskRuleCovered(confirmedRulesFrom(s.memory), rulebook)
    const dismissed = dismissedMatchesFrom(s.memory)
    /* an offer already in the log is never made twice; one the owner opened
       again with "let me learn it" (payload.relearn) has stopped counting */
    const offered = (match: string) =>
      s.chat.some(
        (m) =>
          m.nudgeType === 'learn-offer' && m.payload?.match === match && m.payload.relearn == null
      )
    const candidate = detectTaskRules(s.memory, covered, dismissed).find((c) => !offered(c.match))
    if (candidate) {
      post([learnOfferMsg(candidate)])
      burnLearnKey(todayKey, s.nowMs)
      return
    }
    /* PLANNER slice 8: with no task rule to offer, a priority or an "X after
       Y" from the last four weeks, one at a time, on the same one-a-day key */
    const plan = detectPlanPrefs(s.memory, todayKey, rulebook, dismissed).find(
      (c) => !offered(c.key)
    )
    if (!plan) return
    post([planOfferMsg(plan)])
    burnLearnKey(todayKey, s.nowMs)
  }

  /* the fitting-slot offers for the WAITING items — pure fitOffers over the live
     week + local memory (keyless, the energyFit gear honored). One home for the
     surface's inline offers and the proactive pass below. */
  function computeInboxOffers(s: MewState): InboxOffer[] {
    const open = s.captures.filter((c) => c.status === 'open')
    if (!open.length) return []
    return fitOffers(open, s.blocks, livedMemory(s), new Date(s.nowMs), {
      energyFit: s.settings.energyFit !== 'off',
      hours: plannableOf(s.settings), // #22
    })
  }

  /* burn the once-per-day offer marker onto the item — "not now" and the
     proactive pass share it, so neither re-nags today. Persisted with the
     capture, so the dedupe survives a reload. */
  function markInboxOffered(itemId: string, todayKey: string) {
    let updated: Capture | undefined
    set((st) => ({
      captures: st.captures.map((c) => {
        if (c.id !== itemId) return c
        updated = { ...c, lastOfferedDay: todayKey }
        return updated
      }),
    }))
    if (updated) persistCaptures([updated])
  }

  /* ── the inbox placement offer (#348, gbrain OFFERS) ─────────────────
     Rides the tick like the learn offer: fitOffers is pure over the live week +
     local memory, and this surfaces ONE fitting slot as a single nudge the owner
     confirms. Gated so it offers-once-then-stays-quiet: at most one offer per
     item per day (lastOfferedDay burns only when an offer posts), never one
     already live in the log. gbrain NEVER auto-schedules — place/notnow resolve
     deterministically in nudgeAction. Silent with no waiting item, no fitting
     slot, or an item already covered today. */
  function runInboxOfferPass() {
    const s = get()
    if (!s.hydrated) return
    const todayKey = dayKey(new Date(s.nowMs))
    const offer = computeInboxOffers(s).find((o) => {
      const item = s.captures.find((c) => c.id === o.itemId)
      return (
        item != null &&
        item.lastOfferedDay !== todayKey &&
        !s.chat.some((m) => m.nudgeType === 'inbox-offer' && m.payload?.captureId === o.itemId)
      )
    })
    if (!offer) return
    const item = s.captures.find((c) => c.id === offer.itemId)
    if (!item) return
    post([inboxOfferMsg(item.title, offer, todayKey)])
    markInboxOffered(offer.itemId, todayKey)
  }

  /* ── the weekly-review offer (#346) ─────────────────────────────────
     The once-a-week invite to close the week kindly. Same ritual shape as the
     learn offer: the pure trigger + copy live in domain/nudges/review.ts, and
     the dedup key ('weekly-review') rides the persisted nudgeLastFired map keyed
     on the ISO weekKey — so it offers at most once per week and survives a
     restart, the weekly-ritual law. The invite OPENS the review; it never rolls
     anything (the owner selects inside). An empty week burns the key and stays
     silent — checked once, no theater (the sustenance pattern). */
  function reviewOfferMsg(review: WeeklyReview): ChatMessage {
    return {
      id: uid(),
      role: 'nudge',
      body: composeReviewOffer(review).body,
      ts: nowFn(),
      nudgeType: 'weekly-review',
      actions: [
        { id: 'open', label: 'show me', kind: 'primary' },
        { id: 'later', label: 'not now', kind: 'secondary' },
      ],
    }
  }

  function burnReviewKey(wk: string, nowMs: number) {
    set((s) => {
      const lastFired = { ...s.engine.lastFired, 'weekly-review': { ts: nowMs, key: wk } }
      return {
        engine: { ...s.engine, lastFired },
        settings: { ...s.settings, nudgeLastFired: lastFired },
      }
    })
    persistSettings(get().settings)
  }

  function runReviewOfferPass() {
    const s = get()
    if (!s.hydrated) return
    const now = new Date(s.nowMs)
    const wk = weekKey(now)
    if (s.engine.lastFired['weekly-review']?.key === wk) return // one offer per ISO week
    const dowMon0 = (fromDayKey(dayKey(now)).getDay() + 6) % 7
    if (!shouldOfferReview(dowMon0, minOfDay(now), s.settings.wrapMin)) return
    const prefs = activePrefsFrom(s.memory, brainOn() ? brainPrefs : null)
    const review = weeklyReview(s.blocks, s.memory, wk, prefs)
    burnReviewKey(wk, s.nowMs) // burn whether or not the week had anything — once per week either way
    if (review.empty) return // nothing to celebrate or carry: stay silent
    post([reviewOfferMsg(review)])
  }

  /* ── the week-scaffold offer (#349, the gbrain marquee at week scale) ─
     Offers ONCE per coming week to rough it out the owner's usual way — the
     "empty/new week" trigger. Same ritual shape as the review offer: the pure
     draft lives in domain/scaffold.ts (weekScaffold), the dedup key
     ('scaffold-week', keyed on the coming week's key) rides the persisted
     nudgeLastFired map so it survives a restart and never nags. It INVITES; the
     chip runs proposeScaffold, which posts a preview the owner accepts/tweaks —
     nothing commits from the offer. "Empty" ignores recurrences and synced
     events (a week that's only your standing shape is still unshaped); a week
     the owner has already planned is left alone, unburned. No learned shape yet
     ⇒ burn the key and stay silent (an honest nothing, the sustenance pattern). */
  function scaffoldOfferMsg(target: string): ChatMessage {
    return {
      id: uid(),
      role: 'nudge',
      body: 'want me to rough out next week the way your weeks usually go? nothing lands until you say so.',
      ts: nowFn(),
      nudgeType: 'scaffold-week',
      actions: [
        { id: 'draft', label: 'rough it out', kind: 'primary' },
        { id: 'later', label: 'not now', kind: 'secondary' },
      ],
      payload: { weekKey: target },
    }
  }

  function burnScaffoldKey(target: string, nowMs: number) {
    set((s) => {
      const lastFired = { ...s.engine.lastFired, 'scaffold-week': { ts: nowMs, key: target } }
      return {
        engine: { ...s.engine, lastFired },
        settings: { ...s.settings, nudgeLastFired: lastFired },
      }
    })
    persistSettings(get().settings)
  }

  function runScaffoldOfferPass() {
    const s = get()
    if (!s.hydrated) return
    const now = new Date(s.nowMs)
    const target = comingWeekKey(now) // the coming week, by calendar days
    if (s.engine.lastFired['scaffold-week']?.key === target) return // one offer per coming week
    /* an owner-planned week is already shaped — leave it, and DON'T burn: if they
       clear it later, the empty week can still be offered. Recurrences and synced
       events don't count as "planned" (a week that's only your standing shape is
       a blank canvas for the week's real work). */
    const targetDays = new Set(weekKeys(now, 1))
    const ownerPlanned = s.blocks.some(
      (b) => targetDays.has(b.dayKey) && b.status === 'open' && !b.external && !b.recurringBlockId
    )
    if (ownerPlanned) return
    /* no learned shape yet ⇒ an honest silence, and the key stays UNBURNED so a
       rhythm learned later this same week can still earn the one offer (the
       learn-offer pattern: the key burns only when an offer actually posts). */
    if (!weekScaffold(livedMemory(s), s.blocks, target, now, plannableOf(s.settings)).length) return
    post([scaffoldOfferMsg(target)])
    burnScaffoldKey(target, s.nowMs)
  }

  /** The nudge engine's view of this moment: the week, the lived history
      and the rituals' times, as the tick reads them. */
  function nudgeCtxNow() {
    const s = get()
    const now = new Date(s.nowMs)
    const todayKey = dayKey(now)
    const lived = livedMemory(s)
    return buildCtx(
      {
        nowMs: s.nowMs,
        nowMin: minOfDay(now),
        todayKey,
        blocks: s.blocks,
        agg: aggregates(lived, now),
        events: lived,
        captures: s.captures,
        idleMin: (s.nowMs - s.lastActivityMs) / 60000,
        interruptionsLastHour: interruptionsLastHour(s.memory, s.nowMs),
        guardUntilMin: s.guardDayKey === todayKey ? s.guardUntilMin : null,
        quietStartMin: s.settings.quietHours.startMin,
        briefMin: s.settings.briefMin,
        wrapMin: s.settings.wrapMin,
        weeklyRitualMin: s.settings.weeklyRitualMin,
        prefs: activePrefsFrom(s.memory, brainOn() ? brainPrefs : null),
        brainLinks: brainOn() ? brainLinks?.pairs : undefined,
        brainWeekLines: weekColor?.day === todayKey ? weekColor.lines : undefined,
        personRecall,
      },
      s.engine
    )
  }

  function runTickEngine(opts?: { skipLearn?: boolean }) {
    /* task 103: the life pass, first, so the brief and every count below read
       the tags right; it waits while "undo that" could still act */
    if (!(preMutationSnapshot && (snapshotHolds || turnInFlight))) relabelLifeNow()
    /* the learn offer waits for a regular tick — the boot tick belongs to the
       morning brief (#285); a gentle offer never front-loads the launch. */
    if (!opts?.skipLearn) runLearnPass()
    /* the weekly-review offer rides the same tick, once per ISO week (#346) */
    runReviewOfferPass()
    /* the week-scaffold offer rides the same tick, once per coming week (#349) */
    runScaffoldOfferPass()
    /* the inbox placement offer rides the same tick — a fitting slot for a
       waiting item, once per item per day; skipped on the boot tick like the
       learn offer, so a gentle offer never front-loads the launch (#348) */
    if (!opts?.skipLearn) runInboxOfferPass()
    const s = get()
    const now = new Date(s.nowMs)
    const todayKey = dayKey(now)
    const nowMin = minOfDay(now)
    primeBrainLinks(s, todayKey, nowMin, now)
    primeWeekColor(todayKey, now)
    primePersonRecall(s, todayKey, nowMin)
    const ctx = nudgeCtxNow()
    const fired = evaluateTick(ctx)
    for (const n of fired) {
      markFired(n, s.nowMs)
      const msg = nudgeMsg(n)
      if (inQuietHours(nowMin, s.settings.quietHours)) {
        set((st) => ({ queuedNudges: [...st.queuedNudges, msg] }))
      } else {
        post([msg], { mirror: s.settings.browserMirror })
      }
      /* the day's story is durable knowledge, not just chat — when a brain
         is connected it lands on the day page for week-in-review to read.
         The same once-an-evening moment runs the condensation pass: old chat
         distills into digests and prunes (#250 phase 2, brain-gated). */
      if (n.type === 'debrief' && brainOn()) {
        oweDebrief(todayKey, n.body)
        void condenseOldChat()
      }
    }
    /* PLANNER slice 6: the day's proposal follows the brief */
    runDayProposalPass()
  }

  function fireEventNudges(event: {
    justCompleted?: Block
    newCapture?: Capture
    justCleared?: { scope: string; count: number }
  }) {
    const s = get()
    const now = new Date(s.nowMs)
    const ctx = buildCtx(
      {
        nowMs: s.nowMs,
        nowMin: minOfDay(now),
        todayKey: dayKey(now),
        blocks: s.blocks,
        agg: aggregates(livedMemory(s), now),
        events: livedMemory(s),
        captures: s.captures,
        idleMin: 0,
        interruptionsLastHour: 0,
        guardUntilMin: null,
      },
      s.engine,
      event
    )
    for (const n of evaluateEvent(ctx)) {
      /* a chat completion celebrates in the model's own reply — posting the
         celebrate line too would say the same thing twice in a row */
      if (n.type === 'celebrate' && chatCompletion) continue
      markFired(n, s.nowMs)
      /* mid-turn (#115): park the nudge so it lands after the reply, not spliced
         into the stream. The flush in speak's finally drains the queue. */
      if (turnInFlight) {
        pendingNudgeQueue.push(n)
        continue
      }
      // event nudges answer the user's own action — straight to chat, no mirror.
      // celebrations are brief and concrete (voice law): a plain line, not a card.
      post([eventNudgeMsg(n)])
    }
  }

  /* event nudges answer the user's own action — celebrations are a brief plain
     line (voice law), every other nudge a card. One place so the immediate path
     and the deferred flush (#115) phrase them identically. */
  function eventNudgeMsg(n: NudgeInstance): ChatMessage {
    return n.type === 'celebrate' ? mewMsg(n.body) : nudgeMsg(n)
  }

  /* drain parked nudges once the turn is done (#115): coalesce exact dupes so a
     multi-action plan that re-triggers the same nudge speaks it once, then post
     in order. Idempotent and safe on the error path — an empty queue is a no-op. */
  function flushPendingNudges() {
    /* the one-tap alternative (PLANNER slice 1) is the reply's own other
       option, so it comes first, straight after the reply */
    if (pendingAltMsgs.length) {
      const msgs = pendingAltMsgs
      pendingAltMsgs = []
      post(msgs)
    }
    if (pendingNudgeQueue.length) {
      const drained = pendingNudgeQueue
      pendingNudgeQueue = []
      post(coalesceNudges(drained).map(eventNudgeMsg))
    }
    /* the day-load guard's parked chips (#301) ride the same beat — after the
       reply, after the nudges, so the meter reads as reflection on the turn.
       Already deduped at build time (the burned key), so a multi-plan turn
       parks each over day exactly once. */
    if (pendingDayLoadMsgs.length) {
      const msgs = pendingDayLoadMsgs
      pendingDayLoadMsgs = []
      post(msgs)
    }
    /* the estimate offer's parked chips (#322) ride the same beat, last — the
       day-load meter has already yielded to it (or vice versa), so at most one
       guard voice reaches this point for a given placement */
    if (pendingEstimateMsgs.length) {
      const msgs = pendingEstimateMsgs
      pendingEstimateMsgs = []
      post(msgs)
    }
    /* the no-clean-drift ask (#12) rides the same beat: it's a direct question
       about this turn's own placement, so it comes after the reply too */
    if (pendingDriftMsgs.length) {
      const msgs = pendingDriftMsgs
      pendingDriftMsgs = []
      post(msgs)
    }
  }

  function setBlocks(blocks: Block[]) {
    /* refresh the clock with the mutation so liveNow, the now-line, and the
       dial reflect the change this frame instead of waiting for the next tick */
    set({ blocks, nowMs: nowFn() })
    persistBlocks(blocks)
  }

  /** Task 81: a series removed whole ends where it stops. Its occurrences
      left behind (the done ones) keep a rule that ends on the last of them,
      so the fill never brings the series back. */
  function endSeries(blocks: Block[], removed: Block[]): Block[] {
    const ended = new Set(removed.flatMap((b) => (b.recurringBlockId ? [b.recurringBlockId] : [])))
    if (!ended.size) return blocks
    const last = new Map<string, string>()
    for (const b of blocks) {
      const sid = b.recurringBlockId
      if (sid && ended.has(sid) && b.dayKey > (last.get(sid) ?? '')) last.set(sid, b.dayKey)
    }
    return blocks.map((b) => {
      const end = b.recurringBlockId && b.rrule ? last.get(b.recurringBlockId) : undefined
      if (!end || (b.rrule!.until && b.rrule!.until <= end)) return b
      return { ...b, rrule: { ...b.rrule!, until: end } }
    })
  }

  /** Task 81: a new series is filled from its anchor through its window, so
      the next fill goes on from there and never fills a day of it again. */
  function markSeriesFilled(seriesId: string, from: string, through: string) {
    const cur = get().settings
    const settings = { ...cur, seriesFill: { ...cur.seriesFill, [seriesId]: { from, through } } }
    set({ settings })
    persistSettings(settings)
  }

  /* ── the tool executor — the only path from a model to the week ─────
     Each function mutates the live week and returns a short factual line.
     Whatever model is talking, these strings are the ground truth it must
     confirm from (and the rules/Ollama composers use them verbatim). */

  /* per-kind duration medians, recomputed only when memory actually changed
     (array identity flips on every write) — cheap, and always tick-fresh */
  let histCache: { mem: unknown; map: Map<string, TaskDuration> } | null = null
  function histDurations(s: MewState): Map<string, TaskDuration> {
    if (histCache?.mem !== s.memory) {
      histCache = { mem: s.memory, map: taskDurations(s.memory, s.nowMs) }
    }
    return histCache.map
  }

  /* The confirmed task rules the resolver applies (gbrain Pillar 2, #328).
     Pillar 1 (#327, the learn side) forms these from repetition and the learn
     pass below confirms them into the append-only memory; this reads them back
     — the always-on floor, pure over local memory so keyless is identical. No
     confirmed rule ⇒ [], so resolveTaskSpec stays byte-identical to before. */
  function learnedRules(s: MewState): LearnedRule[] {
    return confirmedRulesFrom(s.memory)
  }
  planningReads = {
    lengthOf: (title, tag) => {
      const s = get()
      const prefs = activePrefsFrom(s.memory, brainOn() ? brainPrefs : null)
      return resolveTaskSpec(title, { tag }, prefs, histDurations(s), learnedRules(s)).spec
        .durationMin
    },
    prefs: () => activePrefsFrom(get().memory, brainOn() ? brainPrefs : null),
  }

  /* one named object (#165) — see PlanArgs. `report.landed` gathers the index
     of each place that landed on the week, for a caller that keeps the rest
     (task 96) */
  function execPlan(args: PlanArgs, report?: { landed: Set<number> }): string {
    const { places, frees } = args
    const s = get()
    const now = new Date(s.nowMs)
    const todayKey = dayKey(now)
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
         and the ask to place again when its offer is taken by the reply */
      yields?: Block[]
      redo?: SlotQuery
    }[] = []
    /* task 101: each new placement's line, whose "other option" clause is
       said once every offer of the reply is known to be real */
    const altLines: { at: number; placedId: string }[] = []
    /* task 101 (round 3): the pieces each placement's time came from */
    const restedFor: Block[][] = []
    const twins: [string, string][] = []
    /* slice 1b (owner answers Q1-Q3): a named time re-planned over held time
       stands, with the way back on screen */
    const putBacks: {
      id: string
      from: { dayKey: string; startMin: number; endMin: number }
      notes: PlacementNote[]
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
          report?.landed.add(i)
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
      const twin = p.fresh && !restTap ? sameName : undefined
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
      let q: SlotQuery | null = null // the slot query, kept for the placement fallback
      /* PLANNER 5: what the owner's planner rules say about the slot MEW
         picked, and the best slot they say nothing about, as the one tap */
      let pickNotes: PlacementNote[] = []
      let pickAlt: Placement | null = null
      /* PLANNER 8: the block MEW's pick follows by the owner's "X after Y" */
      let pickAfter: string | undefined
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
          (c) => c.dayKey === key && (p.window == null || c.startMin >= eveningFrom(key))
        )
        /* with no time asked for, and no planner rule shaping the pick or
           saying when this title goes, that hour, when its span is free that
           day (and still ahead, today) */
        atHabit =
          habit != null &&
          !existing &&
          p.window == null &&
          !pick?.after &&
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
        pickAfter = best?.after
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
        report?.landed.add(i)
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
          `moved ${p.title.split('—')[0].trim()} to ${dayInWords(key, todayKey)} ${fmtTime(moved.startMin)}–${fmtTime(moved.endMin)}${pickAfter && !named ? ` — ${orderKeptText(pickAfter)}` : ''}${orderAlt ? ` — ${orderAlt.note.text}` : ''}${clashPart}${mealAlt ? `; the other option is ${dayWord(mealAlt.alternative.dayKey, todayKey) ? 'one tap away on screen' : placementLabel(mealAlt.alternative, todayKey)}` : ''}${orderAlt?.alternative ? `; the other option is ${dayWord(orderAlt.alternative.dayKey, todayKey) ? 'one tap away on screen' : placementLabel(orderAlt.alternative, todayKey)}` : ''}${back ? `; putting it back at ${fmtTime(existing.startMin)} is one tap away on screen` : ''}`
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
                      p.window != null ? eveningFrom(key) : 0
                    ),
                  }
                : planHours
            )
      /* PLANNER slice 1: the asked span is held, so the ask still lands — at the
         best place the tiers find (past the usual hours that day, the nearest
         other day, or sharing time with own flexible work), named with what it
         costs, and the runner-up waits as a one-tap alternative */
      let landNotes: PlacementNote[] = pick ? pick.notes : pickNotes
      let alternative: Placement | null = ordered ? ordered.alternative : pickAlt
      if (pick) pickAfter = pick.after
      if (!placed && auto && q) {
        const evening = p.window != null // #117: an evening ask is bound to its own day
        const found = placementsFor(
          blocks,
          q,
          {
            dayKey: key,
            ...(evening
              ? { fromMin: eveningFrom(key), dayBound: true, partOfDay: 'evening' as const }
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
          pickAfter = found.best.after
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
      /* slice 1b: a named time over held time lands as asked, and the nearest
         clean place for it waits as the one-tap alternative */
      blocks = [...blocks, placed]
      targetedIds.push(placed.id) // #320
      report?.landed.add(i)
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
      /* PLANNER 8 (the manager's ruling on #268): a time the owner names for X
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
            : bendNotes(bent, planHours, tag === 'work' ? plainWorkStop(prefs) : null, landNotes)
      if (bends.length) landNotes = [...landNotes, ...bends]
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
      if (rested.length) restedFor.push(rested)
      if (alternative)
        alternatives.push({
          placedId: placed.id,
          alternative,
          notes: rested.length ? landNotes : keepNotes,
          ...(rested.length ? { yields: rested } : {}),
          ...(q && auto ? { redo: q } : {}),
        })
      if (twin) twins.push([placed.id, twin.id])
      lines.push(
        `${dayInWords(landKey, todayKey, p.dated)} ${fmtTime(placed.startMin)}–${fmtTime(placed.endMin)} is held for ${p.title}${week.isBackground(placed) ? ' (running in the background)' : ''}${credit ? ` — ${credit}` : applied.length ? ' (your standing rule)' : atHabit || (usual && habit == null) ? ' (your usual)' : usual ? ' (your usual length)' : ''}${placed.due != null ? ` · due ${fmtTime(placed.due)}` : ''}${pickAfter && !named ? ` — ${orderKeptText(pickAfter)}` : ''}${landNotes.length ? ` — ${notesText(landNotes)}` : ''}${twin ? ` — ${p.title} already sits ${placementLabel(twin, todayKey)}` : ''}${clashPart}`
      )
      altLines.push({ at: lines.length - 1, placedId: placed.id })
    }
    for (const f of frees) {
      const key = addDaysKey(todayKey, f.dayOffset)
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
      lines.push(`${fmtDowLong(key)} ${f.startMin === 13 * 60 ? 'afternoon ' : ''}kept free`)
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
    const waits = restedFor.flat().filter((b) => !b.recurringBlockId)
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
      if (a.alternative) offerAlternative(a.placedId, a.alternative, todayKey, a.notes, a.yields)
    /* round 4 (d): after the line that says the piece gave its time */
    for (const rested of restedFor) {
      const back = dayPlanner?.yieldBackOffer(rested, blocks, todayKey)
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
      if (turnInFlight) pendingAltMsgs.push(msg)
      else queueMicrotask(() => post([msg]))
    }
    for (const [made, kept] of twins) offerTwin(made, kept, todayKey)
    /* task 73 (ruling 5116): what the line said past its blocks is named in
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
      if (turnInFlight) pendingAltMsgs.push(rest)
      else post([rest])
    }
    for (const b of putBacks) offerPutBack(b.id, b.from, todayKey, b.notes)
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
    return `Done — ${joinHuman(lines)}.${observation}${pacing}${mealAside}${choiceAside}${leftAside}`
  }

  /* completions through CHAT celebrate in the reply itself — the celebrate
     nudge stays quiet so one mew speaks once (UI clicks still get the nudge) */
  let chatCompletion = false
  /** task 88: the completion event a done block logged. Task 78 (M12): a
      row that names its block (`blockId`) is that block's own, and only that
      block's. A row from before rows named their block keeps the older keys,
      and only such a row: the block's `completedAt` is the event's own `ts`
      (toggleComplete reads the clock once for both), so a block renamed,
      retimed or dragged since still finds its own (review B1); where two
      share that instant, its title and start decide. Then its title and
      start on its day (its title alone where it kept no start), and a row
      with no title, its day and planned length.
      `skip`: the rows another block of the same removal already took. */
  function completionOf(
    memory: readonly MemoryEvent[],
    b: Block,
    skip: ReadonlySet<string> = new Set()
  ): MemoryEvent | undefined {
    const rev = [...memory].reverse().filter((e) => e.kind === 'completed' && !skip.has(e.id))
    const named = rev.find((e) => e.blockId === b.id)
    if (named) return named
    const older = rev.filter((e) => !e.blockId)
    const own = (e: MemoryEvent) =>
      e.dayKey === b.dayKey &&
      e.title === b.title &&
      (e.startMin == null || e.startMin === b.startMin)
    const at = older.filter((e) => b.completedAt != null && e.ts === b.completedAt)
    return (
      (at.length === 1 ? at[0] : at.find(own)) ??
      older.find(own) ??
      older.find(
        (e) => e.title == null && e.dayKey === b.dayKey && e.plannedMin === week.duration(b)
      )
    )
  }

  /** task 88: a done block opens again, one door for the checkbox, the dock
      and the floor: its completion leaves memory, on the device and in the
      brain's records alike, and the brain's day page gets "reopened" after its
      "completed", so the timeline reads as the day went */
  function reopenDone(target: Block): void {
    const s = get()
    const ev = completionOf(s.memory, target)
    const nowMs = nowFn()
    setBlocks(week.uncomplete(s.blocks, target.id))
    retireDoneOffers(target)
    if (ev) {
      set((st) => ({ memory: st.memory.filter((e) => e.id !== ev.id) }))
      persistDeleteMemory([ev.id])
    }
    ingestBlockEvent(target, 'reopened', minOfDay(new Date(nowMs)), nowMs, brainOffered(ev))
  }

  /** task 88, finding B: several done blocks answer a reopen; the chips name
      each one's day when they sit on more than one, the most recent first,
      and each chip's line pins its day and time */
  function askWhichReopen(query: string, cands: Block[], todayKey: string): string {
    const base = baseOf(query)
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

  /** task 88: the receipt for a block opened again, counting its own day */
  function reopenedLine(b: Block): string {
    const s = get()
    const now = new Date(s.nowMs)
    const todayKey = dayKey(now)
    const base = baseOf(b.title)
    if (b.dayKey !== todayKey)
      return `${base} (${fmtDowLong(b.dayKey)} ${fmtTime(b.startMin)}) is open again, and its mew is off ${fmtDowLong(b.dayKey)}'s count; say "undo that" and it's done again.`
    const n = liveNow(s.blocks, todayKey, minOfDay(now)).mewsToday
    return `${base} (today ${fmtTime(b.startMin)}) is open again: ${spell(n)} mew${n === 1 ? '' : 's'} today; say "undo that" and it's done again.`
  }

  /* task 144: a rest-of-line chip's tap is running */
  let restTap = false

  /* a nudge is reflection, not an interrupt (#115): while a turn is in flight
     the executors' nudges park here instead of splicing into the live stream;
     speak's finally flushes them once the reply is done. turnInFlight (not
     `thinking`) is the gate — thinking flips false on the first streamed token,
     but the turn keeps mutating after that, so an executor firing post-stream
     must still defer. Idle ticks/timers leave it false and post at once. */
  let turnInFlight = false
  /* SEC 3: once this turn has read the web, every MEW row it posts links only to the
     pages its search returned: none until they arrive, then those (review R2) */
  type TurnLinks = { urls: string[]; rows: string[] }
  let turnLinks: TurnLinks | null = null
  /* SEC 3: the turn's offers, posted as one message once it ends, under its reply */
  let heldOffers: ToolOffer[] = []
  /* whenTurnSettles' waiters: each re-checks the gate when a turn settles, so a
     message queued behind the turn (#280) keeps it waiting */
  let settleWaiters: (() => void)[] = []
  turnPhase = {
    inFlight: () => turnInFlight,
    settled: () =>
      new Promise<void>((resolve) => {
        const check = () => (turnInFlight ? settleWaiters.push(check) : resolve())
        check()
      }),
  }
  /* the live turn's cancel handle (#117): speak owns it for the turn, the
     composer's stopSpeaking() aborts it. The adapter wires .signal into its
     stream/fetch, so an abort ends the turn within a beat. Cleared in speak's
     finally — a stale controller must never abort the next turn. */
  let turnAbort: AbortController | null = null
  let pendingNudgeQueue: NudgeInstance[] = []

  /* undo an AI action (#162): the snapshot of the mutable week taken just
     BEFORE the turn's most recent mutating tool ran — undo_last_action restores
     it. speak resets it to null at entry (a new exchange starts fresh); each
     mutating exec calls snapshotForUndo() before it runs, so this always holds
     "the week as it was before the last change". Shallow arrays are a true
     point-in-time copy here: every mutation replaces element objects (week.*
     return new arrays, set/logMemory spread), never edits one in place — the
     same immutability the rest of the store leans on. Chat is deliberately NOT
     snapshotted: the reply about the undone action stays as context (the spec's
     "undo does not touch chat history"). */
  type UndoSnapshot = {
    blocks: Block[]
    captures: Capture[]
    memory: MewState['memory']
    /** the brain's list as the step found it (switch off; M11) */
    brainPrefs: PrefPayload[] | null
    /** the day's start before a "start my day at" tap (task 100) */
    startMin?: number
    /** a side chip on a proposal made this change: its undo leaves the
        proposal's chips one tap away (4689) */
    chipsFrom?: { msgId: string; chipId: string }
    /** the life lines this change made (task 78, 5824 a): its undo takes
        their way back with it */
    lifeLines?: string[]
  }
  let preMutationSnapshot: UndoSnapshot | null = null
  /* the owner's very next message reaches MEW's last change (#120): a change
     made in a turn (typed, keyed or a picked chip) or by a tap outside any turn
     (#293: a scenario pick, a drag, a confirmed remove) keeps its snapshot across
     exactly one speak() entry, so "undo that" right after takes it back. One
     message only: the entry after that clears it, and a change made in the
     meantime replaces it, so an undo always takes back the newest change. */
  let snapshotHolds = false
  /* task 78 (M10): a brain adoption is its own step, apart from the owner's
     undo: the rows it replaced (`before`) and the rows it added. Its receipt's
     chip takes it back; a typed "undo that" reaches it in the owner's next
     message only while no change of the owner's own is pending. */
  let adoptionBack: {
    msgId: string
    before: MemoryEvent[]
    added: string[]
    /** the owner's messages since: a typed undo reaches it in the first */
    age: number
  } | null = null
  function undoAdoption(): string {
    const a = adoptionBack
    adoptionBack = null
    if (!a) return 'Your rules stay as they are now.'
    const gone = new Set([...a.added, ...a.before.map((e) => e.id)])
    const memory = [...get().memory.filter((e) => !gone.has(e.id)), ...a.before].sort(
      (x, y) => x.ts - y.ts
    )
    set({ memory })
    persistDeleteMemory(a.added)
    if (a.before.length) persistMemory(a.before)
    refreshBrainPrefs()
    return 'Kept what I had: I plan with it again, and your brain gets it back as the newest edit.'
  }
  /* SEC 3 (B1): offer taps in a row each stay undoable, newest first. A tap that
     follows another while the week stands as that one left it keeps the earlier
     tap's snapshot here; execUndo takes it up once the newer tap is undone. */
  type UndoStep = { snap: UndoSnapshot; left: WeekMark }
  let offerUndo: UndoStep[] = []
  let offerTapping = false
  let snapFromOffer = false
  function snapshotForUndo() {
    /* task 78 (5824 c): a rule that came while the last undo was pending
       moves its blocks now, ahead of this change, with its own line and way
       back, so this change's undo leaves them */
    relabelLifeNow()
    if (!offerTapping) {
      offerUndo = []
      snapFromOffer = false
    }
    const s = get()
    preMutationSnapshot = {
      blocks: s.blocks,
      captures: s.captures,
      memory: s.memory,
      brainPrefs,
    }
    snapshotHolds = true
    undoLeft = null
  }

  /* the week as MEW's last change left it (#130): the undo restores the snapshot
     whole, so it acts only while the week is still exactly what that change
     left. A calendar sync, a checkbox, a capture or any other change since would
     be swept back with it, so the undo declines and changes nothing. Compared by
     what the owner can change on a block (its title, day, time, status, tag,
     protection, attention, optional flag, due and start; an inbox item's status;
     the completion ledger), never by clock ticks or nudge bookkeeping. */
  type WeekMark = {
    blocks: Map<string, { sig: string; title: string; status: string; external: boolean }>
    captures: Map<string, { status: string; title: string }>
    mews: Set<string>
    /** task 78 (M2): memory as the change left it, so its undo takes back
        the rows the change wrote and leaves every row written since */
    memory: MewState['memory']
  }
  let undoLeft: WeekMark | null = null
  function weekMark(): WeekMark {
    const s = get()
    return {
      blocks: new Map(
        s.blocks.map((b) => [
          b.id,
          {
            sig: [
              b.title,
              b.dayKey,
              b.startMin,
              b.endMin,
              b.status,
              b.tag,
              b.protected,
              b.attention ?? '',
              b.optional ?? false,
              b.due ?? '',
              b.startedAt ?? '',
            ].join('|'),
            title: baseOf(b.title),
            status: b.status,
            external: !!b.external,
          },
        ])
      ),
      captures: new Map(s.captures.map((c) => [c.id, { status: c.status, title: c.title }])),
      mews: new Set(s.memory.filter((e) => e.kind === 'completed').map((e) => e.id)),
      memory: s.memory,
    }
  }
  /* Task 103: stored blocks a rule names apart from work leave work once that
     rule exists (domain/lifeTag.ts relabelLife), through setBlocks. It runs
     where a change completes, before the change's mark, so its undo step
     holds the retags too ("undo that" takes a rule and its retags back
     together), and at the tick while no undo is pending. A week and rulebook
     it has read already are not read again. A tag set by hand stays. */
  let lifeSeen: { blocks: Block[]; print: string } | null = null
  function relabelLifeNow(): void {
    const prefs = rulebookNow()
    const names = lifeNames(prefs)
    /* PERF 22: while no name leaves work, no block moves: nothing to read */
    if (!names.some((n) => n.tag)) return
    const print = JSON.stringify(names)
    const { blocks } = get()
    if (lifeSeen?.blocks === blocks && lifeSeen.print === print) return
    const r = relabelLife(blocks, prefs)
    if (r.changed.length) {
      setBlocks(r.blocks)
      /* R3: nothing moves silently. One line says what moved, with one tap
         that puts it back; after a turn's change it lands after the reply */
      const msg = lifeMovedMsg(r.changed, r.names)
      /* made while a change's undo is live: that undo takes it (a line made
         after the change's mark moved blocks since, so that undo declines) */
      if (preMutationSnapshot) (preMutationSnapshot.lifeLines ??= []).push(msg.id)
      if (turnInFlight) pendingAltMsgs.push(msg)
      else post([msg])
    }
    lifeSeen = { blocks: get().blocks, print }
  }
  /** Task 185: the start's pass over the sample history 2026.9.0's seed
      wrote (domain/sampleHistory, its own chunk): those rows stay on this
      device, marked, before the brain reads memory. A chunk that did not
      arrive keeps the hold, so they wait here for the next start. `pass` is
      the start's number: a pass a later start replaced (a restore landing
      meanwhile) ends as it is, and the later start's own pass marks the
      memory on screen then. */
  async function markSample(pass: number): Promise<void> {
    const chunk = await sampleChunk.load()
    const audit =
      chunk &&
      (await Promise.resolve()
        .then(() => storage.getAuditLog())
        .catch(() => null))
    if (pass !== samplePass) return
    /* the chunk or the audit log did not come: the hold stays (what goes to
       the brain cannot be taken back), and with a brain the reload line says
       so; the next start tries again */
    if (!chunk || !audit) {
      log.warn('sample/pass', { note: 'brain records wait for the next start' })
      if (brainOn()) get().noteNotLoaded(NOT_LOADED.brainRow)
      return
    }
    samplePass = 0
    const rows = chunk.markedRows(get().memory, audit)
    swapRows(rows) // the hold lifts with the marks on screen, in one change
    /* straight to the device: these rows mark no page, as they never had
       one (the outbox's save would mark their days from the rows before) */
    if (rows.length) storage.putMemory(rows).catch(() => {})
  }
  /** task 185: rows the sample pass marked, or "send them too" let go, on
      screen in place of the rows they were */
  function swapRows(rows: MemoryEvent[]) {
    const by = new Map(rows.map((e) => [e.id, e]))
    set((st) => ({ memory: st.memory.map((e) => by.get(e.id) ?? e) }))
  }
  /** The life pass's line (round-299 R3): what it counts apart from work now
      and the titles that moved (task 145), with "put them back" (the blocks it
      moved, as the preview's touches) */
  function lifeMovedMsg(changed: Block[], names: string[]): ChatMessage {
    return choicesMsg(`I count ${andList(names)} apart from work now: ${movedTitles(changed)}.`, [
      {
        id: LIFE_BACK,
        label: 'put them back',
        reply: 'put them back',
        /* a way back, live whatever is said after it, until it is picked */
        lasting: true,
        preview: {
          ...noChangePreview(dayKey(new Date(get().nowMs))),
          touches: changed.map((b) => ({ blockId: b.id, label: 'counts as work' })),
        },
      },
    ])
  }
  /** "put them back": the blocks the pass moved that still wear its tag count
      as work again, as the owner's, so no later pass moves them; one undo step */
  function putLifeBack(ids: Set<string>): void {
    const back = new Set(
      get()
        .blocks.filter((b) => ids.has(b.id) && b.tag !== 'work' && b.tagBy !== 'owner')
        .map((b) => b.id)
    )
    /* task 78 (5824 b): a tap that changes nothing takes no undo step, so
       the owner's last undo stays where it was */
    if (!back.size) {
      const own = get().blocks.filter((b) => ids.has(b.id) && b.tag !== 'work')
      const one = own.length === 1
      post([
        mewMsg(
          own.length
            ? `${movedTitles(own)} keep${one ? 's' : ''} the tag you gave ${one ? 'it' : 'them'}, so everything stays as it is.`
            : 'Those blocks count as work already, so everything stays as it is.'
        ),
      ])
      return
    }
    snapshotForUndo()
    const line = runChange('batch', { query: 'put them back' }, () => {
      const moved = get().blocks.filter((b) => back.has(b.id))
      setBlocks(
        get().blocks.map((b) =>
          back.has(b.id) ? { ...b, tag: 'work' as const, tagBy: 'owner' as const } : b
        )
      )
      const n = back.size
      return `Put back: ${movedTitles(moved)} count${n === 1 ? 's' : ''} as work again, and keep${n === 1 ? 's' : ''} that tag as yours.`
    })
    post([mewMsg(line)])
  }
  /** a change is complete: remember the week it left */
  function markUndoLeft() {
    relabelLifeNow()
    if (preMutationSnapshot) undoLeft = weekMark()
  }
  /** "undo that" in the owner's next message would take a change back: a
      snapshot that lasts through that message, over a week still exactly as
      its change left it. A line that names undo as the way back asks this
      first, so it names undo only when undo would act. */
  function undoWouldAct(): boolean {
    return (
      !!preMutationSnapshot && snapshotHolds && !!undoLeft && changedSince(undoLeft).length === 0
    )
  }
  /** a change made through a tool: its receipt card, then the mark of the week it left */
  function runChange(
    name: string,
    args: Record<string, unknown> | undefined,
    run: () => string
  ): string {
    return runToolWithCard(name, args, () => {
      const out = run()
      markUndoLeft()
      return out
    })
  }
  /* the week as each offer message found it, so a tap the week has moved past
     can say what moved (B3); this session's offers only */
  const offeredOn = new Map<string, WeekMark>()
  /** SEC 3 (task 115): what the tap on an offer (adapters/model/offerTap.ts, in the
      tools chunk) borrows from the store: its chat, an executor, the week's mark,
      and the undo step around each call. Offer taps in a row each stay undoable,
      newest first (B1); a tap that changes nothing leaves the way back as it was. */
  const offerHost: OfferHost = {
    chat: () => get().chat,
    pick(msgId, ids) {
      const left = (m: ChatMessage) =>
        m.choices!.filter((c) => c.appliesTool && !c.picked && !ids.has(c.id)).length
      set((st) => ({
        chat: st.chat.map((m) =>
          m.id === msgId
            ? { ...m, choices: m.choices!.map((c) => offerPicked(c, ids, left(m))) }
            : m
        ),
      }))
      const updated = get().chat.find((m) => m.id === msgId)
      if (updated) persistChat([updated])
    },
    settle(msgId, results) {
      set((st) => ({
        chat: st.chat.map((m) =>
          m.id === msgId
            ? {
                ...m,
                choices: m.choices!.map((c) => {
                  const result = results.get(c.id)
                  return result ? { ...c, result } : c
                }),
              }
            : m
        ),
      }))
      const updated = get().chat.find((m) => m.id === msgId)
      if (updated) persistChat([updated])
    },
    drop(ids) {
      set((st) => ({ chat: st.chat.filter((m) => !ids.includes(m.id)) }))
      void storage.deleteChat(ids).catch(() => {})
    },
    say: (line) => post([mewMsg(line)]),
    executor: () => makeExecutor(),
    mark: () => weekMark(),
    since: (mark) => changedSince(mark as WeekMark),
    offeredOn: (msgId) => offeredOn.get(msgId),
    async step(run) {
      const was = get()
      const mark = weekMark()
      const held = { snap: preMutationSnapshot, left: undoLeft, holds: snapshotHolds }
      const prior: UndoStep | null =
        snapFromOffer && undoWouldAct() && preMutationSnapshot && undoLeft
          ? { snap: preMutationSnapshot, left: undoLeft }
          : null
      offerTapping = true
      let out
      try {
        out = await run()
      } finally {
        offerTapping = false
      }
      const took = !!preMutationSnapshot && preMutationSnapshot !== held.snap
      const now = get()
      const undoable =
        took &&
        (changedSince(mark).length > 0 ||
          now.memory !== was.memory ||
          now.settings !== was.settings)
      if (undoable) {
        if (prior) offerUndo.push(prior)
        else offerUndo = []
        snapFromOffer = true
      } else if (took) {
        preMutationSnapshot = held.snap
        undoLeft = held.left
        snapshotHolds = held.holds
      }
      return { out, undoable }
    },
    undoWouldAct: () => undoWouldAct(),
  }
  /** what changed the week since `mark`, as the owner would name it (empty: nothing) */
  function changedSince(mark: WeekMark): string[] {
    const now = weekMark()
    const out: string[] = []
    for (const [id, b] of now.blocks) {
      const was = mark.blocks.get(id)
      if (!was)
        out.push(b.external ? `${b.title} came in from your calendar` : `${b.title} was added`)
      else if (was.sig !== b.sig)
        out.push(
          b.status === 'done' && was.status !== 'done'
            ? `${b.title} was checked off`
            : `${was.title} changed`
        )
    }
    for (const [id, b] of mark.blocks) if (!now.blocks.has(id)) out.push(`${b.title} was removed`)
    for (const [id, c] of now.captures) {
      const was = mark.captures.get(id)
      if (!was) out.push(`"${c.title}" went into your inbox`)
      else if (was.status !== c.status) out.push(`"${c.title}" changed in your inbox`)
    }
    for (const [id, c] of mark.captures)
      if (!now.captures.has(id)) out.push(`"${c.title}" left your inbox`)
    const mewsChanged =
      now.mews.size !== mark.mews.size || [...now.mews].some((id) => !mark.mews.has(id))
    if (!out.length && mewsChanged) out.push('a mew was logged')
    return out
  }

  /* ── conversational referents (#320) ────────────────────────────────────
     The session's last-touched (or last-tapped) block, so a follow-up that
     names nothing — "move it", "make that 45", "the one after lunch" — lands on
     the right block on EVERY path, keyless included. The executors set it when
     they touch one specific block; resolveTarget turns a parse.ts sentinel into
     a concrete target through the one shared resolver. */
  function noteReferentId(id: string) {
    set({ lastReferent: { blockId: id, ts: nowFn() } })
  }
  function clearReferent() {
    if (get().lastReferent) set({ lastReferent: null })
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

  /* ── precise name+time targeting + done-block confirm (#334) ─────────────
     findTarget addresses ONE block by name AND (optional) start time; an
     ambiguous bare name surfaces as offer_choices chips rather than a silent
     wrong pick (the transcript's rename hit 21:30 instead of 19:45). A DONE
     block is not walled off from an EXPLICIT named delete — the mew guard lifts
     for single-target intent — but deleting a mew is consequential, so it goes
     through a one-tap confirm (chat chips or the block card, one shared path):
     the confirm deletes the block AND its completion event cleanly (never
     un-completes), and it is undoable. clear_blocks stays the silent-collateral
     guard: it never sweeps a mew, only surfaces the ones it kept as selectable. */

  /** A query's human base title — em-dash detail and a leading article dropped
      (blockNames.ts holds every name MEW gives a block, SEC 5b). */
  function baseOf(text: string): string {
    return bareName(text)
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

  /** Delete blocks the user explicitly confirmed removing (chat chip or block
      card, one path) — including DONE ones, whose completion event is dropped
      too so history stays honest and mews-today (derived) recounts. Snapshots
      for undo, which holds across the next typed turn like every change (#120),
      so "undo that" restores the block AND its mew. Runs outside a chat turn. */
  function removeBlocksConfirmed(ids: string[]): void {
    const s = get()
    /* an overnight event goes whole: both its pieces (task 82) */
    const whole = wholeEvents(
      s.blocks,
      s.blocks.filter((b) => ids.includes(b.id))
    )
    const targets = whole.blocks
    if (!targets.length) return
    snapshotForUndo()
    const todayKey = dayKey(new Date(s.nowMs))
    /* drop each removed DONE block's completion event: one per block, found
       the way a reopen finds it (completionOf, task 88 review B1), each used
       once so several same-shaped mews don't collapse to one drop */
    const dropEv = new Set<string>()
    for (const b of targets.filter((x) => x.status === 'done')) {
      const ev = completionOf(s.memory, b, dropEv)
      if (ev) dropEv.add(ev.id)
    }
    const keep = new Set(targets.map((b) => b.id))
    const kept = s.blocks.filter((b) => !keep.has(b.id))
    set({
      blocks: kept,
      memory: dropEv.size ? s.memory.filter((e) => !dropEv.has(e.id)) : s.memory,
      nowMs: nowFn(),
    })
    persistBlocks(kept)
    if (dropEv.size) persistDeleteMemory([...dropEv])
    markUndoLeft()
    dismissKeys(whole.keys) // an external we deleted stays gone across a re-sync
    if (targets.some((b) => b.id === get().lastReferent?.blockId)) clearReferent()
    const names = targets
      .map(
        (b) =>
          `${baseOf(b.title)} (${b.dayKey === todayKey ? 'today' : fmtDowLong(b.dayKey)} ${fmtTime(b.startMin)})`
      )
      .join(', ')
    post([mewMsg(`Removed — ${names}. Its mew is off the count; say "undo that" and it's back.`)])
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
    chatCompletion = true
    try {
      get().toggleComplete(target.id)
    } finally {
      chatCompletion = false
    }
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
    todayKey: string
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
    if (done.length === 1) return { block: done[0] }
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
      const names = done.map(name)
      const tail =
        names.length === 2
          ? `${names[0]} or ${names[1]}`
          : `${names.slice(0, -1).join(', ')}, or ${names[names.length - 1]}`
      const pin = (b: Block) => (b.dayKey === todayKey ? ' today' : ` on ${fmtDowLong(b.dayKey)}`)
      return {
        reply: postChoices(
          `${spell(done.length)} done blocks${where} — ${tail}? Which one?`,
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

  /* task 88: "not done with the deck", "reopen the deck": the named done block
     opens again (the same args as complete) */
  function execUncomplete(args: UncompleteArgs): string {
    const { query, at } = args
    const s = get()
    const todayKey = dayKey(new Date(s.nowMs))
    /* parse.ts's DONE_PICK: a description by day and time, read before the
       referent resolver, which only knows pointers */
    if (query === '@done') {
      const pick = pickDoneByPin(args, todayKey)
      if ('reply' in pick) return pick.reply
      noteReferentId(pick.block.id)
      reopenDone(pick.block)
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
      const named = week
        .titleMatches(s.blocks, query)
        .filter(
          (b) =>
            b.status === 'done' && days.includes(b.dayKey) && (onDay == null || b.dayKey === onDay)
        )
        .sort((a, b) => b.dayKey.localeCompare(a.dayKey) || a.startMin - b.startMin)
      const pinned = atMin == null ? named : named.filter((b) => b.startMin === atMin)
      if (pinned.length === 1) target = pinned[0]
      else if (pinned.length) return askWhichReopen(query, pinned, todayKey)
      else {
        /* no done block answers: an open one by that name says so */
        const r = resolvePrecise(
          query,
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
    return reopenedLine(target)
  }

  /* One named object rather than seven positions (#165). Every field is
     documented on MoveArgs in adapters/model/types.ts; the notes that used to
     sit on these parameters live there now, beside the field each describes.
     Destructured immediately so the body below is unchanged — this is a
     signature refactor and nothing inside it moved. */
  /** the keyless "put paperwork at 22:00" names no block: its words, for the
      inbox (null when a block answers to the name, or the ask is a plain move) */
  function captureInstead(args: MoveArgs): string | null {
    const s = get()
    return args.orCapture &&
      week.findTarget(s.blocks, args.query, dayKey(new Date(s.nowMs))).status === 'none'
      ? args.orCapture
      : null
  }

  function execMove(args: MoveArgs): string {
    const {
      query,
      toDayOffset,
      toStartMin,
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
    else {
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

  /** Move an already-resolved block to (toKey, start) — the shared tail of
      execMove and execRelativeMove (#335), so both take ownership of an external
      (detach + tombstone), auto-slot the same way (#80/#302), drift own flexible
      work (#324), and word the clash identically. `toStartMin` places it exactly;
      `relStartMin` shifts against its current start (clamped to the day); neither
      ⇒ the scoring oracle picks the conflict-free, rest-aware slot on toKey. */
  function moveResolved(
    target: Block,
    toKey: string,
    toStartMin?: number,
    relStartMin?: number,
    /* #49: the owner said, this turn, that overlapping is fine */
    allowOverlap = false,
    /* slice 1b: a time the owner named that lands over held time offers the
       way back ('named'); a drag reads protected blocks as held too
       ('gesture'); the way back itself offers none ('none') */
    offerBack: 'named' | 'gesture' | 'none' = 'named',
    /* PLANNER slice 1: a caller that already placed through the tiers (next
       free slot) hands in what the landing costs and the runner-up */
    landing?: { notes: PlacementNote[]; alternative: Placement | null }
  ): string {
    const s = get()
    const now = new Date(s.nowMs)
    const todayKey = dayKey(now)
    /* where it lands: the asked day, unless that day's hours are held (slice 1) */
    let landKey = toKey
    let landNotes: PlacementNote[] = landing?.notes ?? []
    let landAlt: Placement | null = landing?.alternative ?? null
    const grantPrefs = allowOverlap ? activePrefsFrom(s.memory, brainOn() ? brainPrefs : null) : []
    /* #49: a granted overlap shares time as the owner said; slice 1b (owner
       answers Q1-Q2): that covers fixed and calendar blocks too, named in the
       reply with the way back on screen */
    const grantStart =
      toStartMin ??
      (relStartMin != null
        ? Math.max(0, Math.min(24 * 60 - week.duration(target), target.startMin + relStartMin))
        : undefined)
    const grant =
      allowOverlap && grantStart != null
        ? grantedOverlap(
            s.blocks,
            toKey,
            grantStart,
            grantStart + week.duration(target),
            target.id,
            grantPrefs
          )
        : null
    /* an imported event CAN be moved — moving it takes ownership: detach from
       the source and tombstone it so a re-sync leaves your placement alone (a
       VAGUE referent onto an external event already refused, upstream) */
    let blocks = s.blocks
    if (target.external) {
      dismissExternal([target])
      blocks = detachExternal(blocks, target.id)
    }
    /* same rulebook as plan/edit — a move's collision wording must not
       contradict its siblings about whether the other side can shift */
    const prefs = activePrefsFrom(s.memory, brainOn() ? brainPrefs : null)
    let start = toStartMin
    /* PLANNER 8: the block a slot MEW picked follows by the owner's order */
    let moveAfter: string | undefined
    /* relative shift against the block's current start, clamped to the day so
       "an hour earlier" can't push it below midnight or past its end (#320) */
    if (start == null && relStartMin != null) {
      start = Math.max(0, Math.min(24 * 60 - week.duration(target), target.startMin + relStartMin))
    }
    if (start == null) {
      /* the scoring oracle picks the destination — rest-aware and conflict-free
         — instead of the first open hole; fall back to first-fit if it finds
         none (e.g. the asked day is past the scorer horizon) (#80). An
         auto-slotted move IS a placement, so it honors the meeting buffer
         (#302) the same as plan/findSlot/suggestSlots — an explicit toStartMin
         above skips this branch entirely (explicit intent wins). */
      const bufferMin = s.settings.meetingBufferMin ?? 0
      const hours = plannableOf(s.settings)
      const q: SlotQuery = {
        title: target.title,
        tag: target.tag,
        durationMin: week.duration(target),
      }
      const best = scoreSlots(
        blocks.filter((b) => b.id !== target.id),
        q,
        todayKey,
        minOfDay(now),
        prefs,
        undefined, // weights: the default profile
        undefined, // horizonDays: the default week
        undefined, // mealBase: the circadian default (#298)
        bufferMin, // #302: keep the moved block shy of external meetings
        hours // #22: the owner's plannable day
      ).find((c) => c.dayKey === toKey)
      if (best) {
        start = best.startMin
        moveAfter = best.after
      } else {
        const slot = week.findFreeSlot(
          blocks.filter((b) => b.id !== target.id),
          toKey,
          week.duration(target),
          toKey === todayKey ? minOfDay(now) + 15 : hours.startMin,
          hours.endMin, // #22: the plannable day's end
          bufferMin // #302: the first-fit fallback honors the buffer too
        )
        if (slot) start = slot.startMin
        else {
          /* PLANNER slice 1: the asked day's hours are held, so the move still
             lands at the best place the tiers find, named with its cost, and
             the runner-up waits as a one-tap alternative */
          const found = placementsFor(
            blocks.filter((b) => b.id !== target.id),
            q,
            { dayKey: toKey },
            { todayKey, nowMin: minOfDay(now), hours, prefs, bufferMin }
          )
          if (!found.best)
            return `${fmtDowLong(toKey)} and the week after it are held, so ${target.title.split('—')[0].trim()} stays at ${fmtTime(target.startMin)} — name a time and it moves there.`
          start = found.best.startMin
          landKey = found.best.dayKey
          landNotes = found.best.notes
          landAlt = found.alternative
          moveAfter = found.best.after
        }
      }
    }
    let moved = week.move(blocks, target.id, landKey, start)
    const landedBlock = moved.find((b) => b.id === target.id)!
    /* #324: an explicit-time move of WORK onto the user's own flexible blocks
       drifts them clear in the same pass and names what moved; other moves keep
       the honest place-then-offer note. External/fixed are never moved. */
    let clashPart: string
    let moveStuck: string[] = [] // #12
    let moveKept: string[] = [] // PLANNER 5: ranked above the moved work
    const driftWas = new Map<string, Block>() // task 105: the way back
    if (grant) {
      clashPart = sharedTimeNote([...grant.shares, ...grant.refuse]) // #49: as the owner said — no drift
    } else if (landedBlock.tag === 'work' && !week.isBackground(landedBlock)) {
      /* a drag holds the owner's protected blocks: the drop lands where it
         fell, they stay, and the reply and put-back name them (browser 4a) */
      const d = driftReply(
        moved,
        landedBlock,
        todayKey,
        minOfDay(now),
        prefs,
        offerBack === 'gesture',
        plannableOf(get().settings)
      )
      noteDrifted(driftWas, moved, d.driftedIds)
      moved = d.blocks
      clashPart = offerBack === 'gesture' ? `${d.driftNote}${d.keptNote}` : d.note
      moveStuck = d.stuckIds
      moveKept = d.keptIds
    } else {
      const landed = week.conflictsWith(
        moved,
        landKey,
        start,
        start + week.duration(target),
        target.id,
        prefs
      )
      clashPart = offerBack === 'gesture' ? '' : clashNote(landed, prefs) // a drag words its own
    }
    setBlocks(moved)
    noteReferentId(target.id) // the turn touched one block — "it" now points here
    /* task 105 (round 1): a drag's offers are gathered for its one message */
    const gesture = offerBack === 'gesture'
    if (gesture && dayPlanner) gathered = {}
    const moveAsk =
      moveStuck.length || moveKept.length
        ? offerDriftChoices(
            [{ placedId: target.id, stuckIds: moveStuck, keptIds: moveKept }],
            todayKey
          )
        : false
    /* PLANNER 8 (the manager's ruling on #268): the owner's own time before
       the Y their order puts first stands; the line says so, and the slot
       after Y is the one tap */
    const ownTime = offerBack !== 'none' && (toStartMin != null || relStartMin != null)
    const orderAlt = ownTime ? orderAfterNamed(moved, landedBlock, prefs) : null
    if (orderAlt) {
      landNotes = [...landNotes, orderAlt.note]
      landAlt ??= orderAlt.alternative
    }
    const altOffered = landAlt ? offerAlternative(target.id, landAlt, todayKey, landNotes) : false
    /* slice 1b: the owner's own time over held time stands, with the way back */
    const held =
      offerBack !== 'none' && (toStartMin != null || relStartMin != null)
        ? heldOverlapNotes(
            moved,
            landKey,
            start,
            start + week.duration(target),
            target.id,
            prefs,
            offerBack === 'gesture'
          )
        : []
    /* browser 4d: a meal the owner moved outside its window lands there, the
       note names the window, and the way back waits, as for a new meal */
    const windowNote =
      offerBack !== 'none' && (toStartMin != null || relStartMin != null)
        ? mealWindowNote(target.title, start, start + week.duration(target), prefs)
        : null
    const backNotes = windowNote ? [...held, windowNote] : held
    /* task 105 (rule 5): a drag that takes a block away from its own rule
       asks once, in the same message as its way back */
    const bent =
      offerBack === 'gesture' && !ruleAsked(target.id, landKey)
        ? (dayPlanner?.ruleBentBy(target, start, prefs) ?? null)
        : null
    const backOffered =
      backNotes.length || bent
        ? offerPutBack(
            target.id,
            { dayKey: target.dayKey, startMin: target.startMin, endMin: target.endMin },
            todayKey,
            backNotes,
            target.external,
            bent ?? undefined
          )
        : false
    /* task 105: what the move cleared out of its way, one tap back (a drag
       says it in its one message, below) */
    const offers = gathered
    gathered = null
    if (driftWas.size && !gesture) offerDriftBack(driftWas, [target.id], todayKey)
    /* the reply speaks to the owner: a drag names every overlap in owner words
       (what it shares, and what kind of time that is); a typed move keeps the
       clash note the model reads, which the keyless floor trims to owner words */
    const at = start
    const until = start + week.duration(target)
    const sharedWords: PlacementNote[] =
      offerBack === 'gesture'
        ? dropOverlapNotes(moved, landKey, at, until, target.id, prefs, held)
        : []
    const ownWords = windowNote ? [...sharedWords, windowNote] : sharedWords
    /* one sentence: where it lives, then what it costs; the period closes it */
    const notePart = `${moveAfter ? ` — ${orderKeptText(moveAfter)}` : ''}${landNotes.length ? ` — ${notesText(landNotes)}` : ''}${clashPart}${ownWords.length ? ` — it ${notesText(ownWords)}` : ''}`
    /* task 161: a typed move of one day of a series says where the rest stays */
    const rest =
      target.recurringBlockId && !gesture
        ? s.blocks.filter(
            (b) =>
              b.recurringBlockId === target.recurringBlockId &&
              b.id !== target.id &&
              b.status === 'open'
          )
        : []
    const restLine = rest.length ? (dayPlanner?.restKeepsLine(rest) ?? '') : ''
    const lives = `Moved — ${target.title.split('—')[0].trim()} now lives ${dayInWords(landKey, todayKey)} at ${fmtTime(start)}${notePart}.${restLine}${landAlt ? ` The other option is ${altOffered ? 'one tap away on screen' : placementLabel(landAlt, todayKey)}.` : ''}`
    const copy = target.external
      ? ' It is your own copy now; your calendar keeps the original.'
      : ''
    const backLine = ` Putting it back at ${fmtTime(target.startMin)} is one tap away on screen.`
    /* task 105 (round 1): one drag, one message, in the planner chunk's
       words (domain/mover.ts); a drag gathers its offers only with it in */
    const drag =
      offers && dayPlanner
        ? dayPlanner.dragMessage({
            offers,
            target,
            landed: landedBlock,
            todayKey,
            prefs,
            bent,
            before: driftWas.size ? s.blocks : null,
            after: get().blocks,
            copy,
            keepId: `${DRAG_KEEP}${target.id}`,
            way: () => (driftWas.size ? driftBackWay(driftWas, [target.id], todayKey) : null),
          })
        : null
    if (!drag)
      return `${lives}${moveAsk ? ' The options for that overlap are on screen.' : ''}${copy}${backOffered ? backLine : ''}`
    dragRow = drag.chips.length ? drag.chips : null
    return `${lives}${drag.tail}`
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
          takenFrom: wordsFrom(target),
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
      takenFrom: wordsFrom(target),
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
        : ownCopy({ ...b, dayKey: m.dayKey, startMin: m.startMin, endMin: m.endMin })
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
          { label: 'keep them as they are', reply: 'ok, keep them as they are' },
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

  /** Split one block into two around a gap (#73, the #16 command surface). One
      executor for every door: the typed "split the deck around the 1pm call",
      the keyed split_block tool, and the rescue chip's exact "split the deck
      around 13:00-13:45, keep 45m after" (rules.ts runSplit). The geometry is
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
    const { query, around } = args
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
    const aroundAsTyped =
      'startMin' in around
        ? clock(around)
        : `the ${around.at ? `${around.at} ` : ''}${around.query}`

    const onDay = opts.dayOffset != null ? addDaysKey(todayKey, opts.dayOffset) : undefined
    const res = resolveTarget(query, 'edit')
    if ('reply' in res) return res.reply
    let target: Block | undefined
    if ('block' in res) target = res.block
    else {
      const r = resolvePrecise(
        query,
        'split',
        opts.at,
        false,
        (b) =>
          `split ${q} at ${fmtTime(b.startMin)} around ${aroundAsTyped}${keep}${dayPhrase(b.dayKey)}${scoped(opts.scope)}`,
        onDay
      )
      if ('reply' in r) return r.reply
      target = r.block
    }
    if (!target) return `I'm looking for "${query}" to split — say it the way it reads on the week?`
    const t = target
    const base = t.title.split('—')[0].trim()
    const when = t.dayKey === todayKey ? 'today' : fmtDowLong(t.dayKey)
    if (t.status !== 'open') return `${base} is already done, so it stays whole.`
    noteReferentId(t.id) // the turn touched one block — "it" now points here

    /* the gap: a clock range as given, or the span of the block to split around
       on the same day (it may be a calendar event — that's the common case) */
    let gap: { startMin: number; endMin: number }
    let aroundName: string | null = null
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
    const gapName = aroundName ?? `${fmtTime(gap.startMin)}–${fmtTime(gap.endMin)}`

    /* #343: a live series asks how far the split reaches, re-asked with the
       resolved clock gap so this & following / the whole series can apply it */
    const membership = week.seriesMembership(s.blocks, t)
    if (membership && membership.count > 1 && opts.scope !== 'this') {
      if (!opts.scope) {
        return offerRecurringScope(
          base,
          (sc) =>
            `split ${q} at ${fmtTime(t.startMin)} around ${clock(gap)}${keep}${dayPhrase(t.dayKey)} ${scopeWord(sc)}`
        )
      }
      return splitSeries(t, gap, opts.tailMin, opts.scope, todayKey)
    }

    const geo = splitGeometry(t, gap.startMin, gap.endMin, opts.tailMin)
    if (!geo.ok) return splitRefusal(geo.reason, base, t, gap, gapName, opts.tailMin)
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
      takenFrom: wordsFrom(t),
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
    const between = aroundName ? `, around ${aroundName}` : `, leaving ${gapName} free`
    const notes = noteOverlaps(over, tail.startMin, tail.endMin, prefs)
    const shares = notes.length ? ` — ${tail.title} ${notesText(notes)}` : ''
    const ownWords = owned ? ' It is your own copy now; your calendar keeps the original.' : ''
    const back =
      notes.length || owned
        ? offerRestore(
            `${base} splits${onWhen} around ${gapName}, as you asked${notes.length ? `: ${tail.title} ${notesText(notes)}` : ''}.${ownWords} ${base} stood ${fmtTime(t.startMin)}–${fmtTime(t.endMin)} before.`,
            before,
            todayKey,
            notes
          )
        : false
    return `Split — ${base} now runs ${fmtTime(geo.head.startMin)}–${fmtTime(geo.head.endMin)}${onWhen}, and ${tail.title} picks up ${fmtTime(tail.startMin)}–${fmtTime(tail.endMin)}${between}${driftNote}${shares}.${pacing}${choices ? ' The options for that overlap are on screen.' : ''}${ownWords}${back ? ' Putting it back is one tap away on screen.' : ''}`
  }

  /** #73: split every open occurrence a scope reaches around the same clock gap
      — 'series' all of them, 'following' this one and the ones after (re-linked
      as their own series from here, the way applyEditScope bounds an edit). An
      occurrence the gap doesn't fit, or whose part 2 would land on something,
      stays whole and is named; the rest split as a single split does. PLANNER
      1c lands a single split over held time; across a series, an occurrence
      keeps that check, so one ask never covers many blocks at once. */
  function splitSeries(
    target: Block,
    gap: { startMin: number; endMin: number },
    tailMin: number | undefined,
    scope: 'following' | 'series',
    todayKey: string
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
    let splitCount = 0
    for (const occ of affected) {
      const relink = newId
        ? { recurringBlockId: newId, ...(bound?.tail ? { rrule: bound.tail } : {}) }
        : {}
      const geo = splitGeometry(occ, gap.startMin, gap.endMin, tailMin)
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
      if (!geo.ok || clash.length) {
        whole.push(occ.dayKey === todayKey ? 'today' : fmtDowLong(occ.dayKey))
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
      })!
      blocks = [...blocks, tail]
      splitCount++
      if (tail.tag === 'work' && !week.isBackground(tail)) days.add(occ.dayKey)
    }
    const base = target.title.split('—')[0].trim()
    if (!splitCount)
      return `none of the ${base} blocks had room to split around ${fmtTime(gap.startMin)}–${fmtTime(gap.endMin)}, so they all stay whole — pick another gap?`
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
    const kept = whole.length
      ? ` ${joinHuman(whole).charAt(0).toUpperCase()}${joinHuman(whole).slice(1)} was full around that time, so ${whole.length === 1 ? 'that one stays' : 'those stay'} whole.`
      : ''
    const pacing = asideSentences(paced.notes)
    return `Split — ${base} ${reach}: ${splitCount} block${splitCount === 1 ? '' : 's'} now pause ${fmtTime(gap.startMin)}–${fmtTime(gap.endMin)} and pick up again after.${kept}${pacing}`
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

  /* ── recurring-edit scope (#343) ─────────────────────────────────────────
     Every calendar app asks scope when you touch a repeating event: just this
     one / this & following / the whole series. MEW handled the ends (a single
     delete drops one occurrence; all:true/seriesOf drops the series); this adds
     the middle (split from a date forward) and surfaces the choice as chips when
     an edit/delete lands on a series block and the ask named no scope. Every
     chip re-issues the SAME op with an explicit scope word, so the pick routes
     back through the executor (tools-only, positive voice) and never repeats. */
  type RecurScope = 'this' | 'following' | 'series'
  type EditPatch = {
    startMin?: number
    endMin?: number
    durationMin?: number
    /** #320: a relative length delta ("give it another 30" = +30, "make it
        shorter" = −15) — applied to the block's CURRENT duration here, since
        only the live block knows it and parse.ts stays pure. */
    relDurationMin?: number
    title?: string
    tag?: import('../domain/types').Tag
    attention?: 'focus' | 'background'
    due?: number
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

  /** Apply an edit patch to ONE block — the same field math execEdit runs on its
      single target, factored so a series/following scope applies it per
      occurrence. Retime keeps length; a relative length clamps to 5–720. */
  function applyEditPatch(b: Block, patch: EditPatch): Block {
    /* the span math lives in domain/preview.ts, so an edit chip's preview and
       the edit itself read one rule (a retime keeps the length) */
    const { startMin, endMin } = editedSpan(b, patch)
    const own = ownCopy(b)
    return {
      ...own,
      startMin,
      endMin,
      ...(patch.title ? titled(own, patch.title) : {}),
      ...(patch.tag ? { tag: patch.tag, tagBy: 'owner' as const } : {}),
      ...(patch.attention ? { attention: patch.attention } : {}),
      ...(patch.due != null ? { due: patch.due } : {}),
    }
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
      ...(patch.title ? titled(own, patch.title) : {}),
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

  function execRemember(said: PrefPayload): string {
    /* SEC 5b: a match that repeats outside text keeps where its words came from */
    const marks = marksFor(said.match)
    const pref = marks.takenFrom == null && !marks.fromBrain ? said : { ...said, ...marks }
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
       brain mirrors it when connected, and a restated rule upserts both
       sides (slug = kind+match in the brain; newest event wins locally) */
    logMemory({ kind: 'preference', dayKey: dayKey(new Date(get().nowMs)), pref })
    if (brainOn() && !brainRecordsOn()) {
      void mirrorOff([prefRef(pref)], (k) => [k.prefPage(pref)]).then(() => refreshBrainPrefs())
    }
    return `Remembered — ${pref.match} ${pref.value}.${standingSaid(before)}`
  }

  /* ── PLANNER slice 2: forget and rank, through the same memory ──────── */

  /** whether a rule is held anywhere: local events, or the brain's copy */
  function prefHeld(pref: Pick<PrefPayload, 'kind' | 'match'>): boolean {
    const key = prefKey(pref)
    return (
      get().memory.some((e) => e.kind === 'preference' && e.pref && prefKey(e.pref) === key) ||
      (brainPrefs ?? []).some((p) => prefKey(p) === key)
    )
  }

  /** Let one rule go (#15): its local events leave, a tombstone is logged so
      the forget stays with the brain on, and the brain's page is retired to
      match. The caller takes the undo snapshot. */
  function forgetPrefCore(pref: Pick<PrefPayload, 'kind' | 'match'>): void {
    const key = prefKey(pref)
    const drop = get()
      .memory.filter((e) => e.kind === 'preference' && e.pref && prefKey(e.pref) === key)
      .map((e) => e.id)
    if (drop.length) {
      const gone = new Set(drop)
      set((s) => ({ memory: s.memory.filter((e) => !gone.has(e.id)) }))
      persistDeleteMemory(drop)
    }
    /* #15: the forget is a TOMBSTONE, so it sticks with the brain on. The merge
       rule lets it win over the brain's copy (listPrefs would otherwise bring
       the rule straight back), and the brain's page is retired to match. A
       later remember of the same rule is newer and simply wins again. */
    logMemory({
      kind: 'forgotten_pref',
      dayKey: dayKey(new Date(get().nowMs)),
      pref: { kind: pref.kind, match: pref.match, value: '', stated: '' },
    })
    /* MEMORY S3: with brain records on, the outbox carries the change */
    if (brainOn() && !brainRecordsOn())
      void mirrorOff([prefRef(pref)], (k) => [k.forgottenPrefPage(pref)]).then(() =>
        refreshBrainPrefs()
      )
    else refreshBrainPrefs()
  }

  /** Keep several rules at once (a reorder): each is logged as remember logs
      it, and the brain reads its list again once, after the last page. */
  function keepPrefs(prefs: PrefPayload[]): void {
    if (!prefs.length) return
    const today = dayKey(new Date(get().nowMs))
    for (const pref of prefs) logMemory({ kind: 'preference', dayKey: today, pref })
    if (brainOn() && !brainRecordsOn())
      void mirrorOff(prefs.map(prefRef), (k) => prefs.map((p) => k.prefPage(p))).then(() =>
        refreshBrainPrefs()
      )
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

  const rulebookNow = () => activePrefsFrom(get().memory, brainOn() ? brainPrefs : null)

  /** PLANNER slice 8: keep a rule MEW observed and the owner confirmed. A
      priority joins below every rank already held, so a stated rank always
      outranks it; nothing else moves. Logged as remember logs it. Returns
      the rule as kept. The caller takes the undo snapshot. */
  function keepObserved(pref: PrefPayload): PrefPayload {
    let kept = pref
    if (pref.kind === 'priority') {
      const ranks = prioritiesFrom(rulebookNow()).map((p) => rankOf(p) ?? 0)
      const rank = Math.max(0, ...ranks) + 1
      const tag = pref.spec?.t === 'priority' ? pref.spec.tag : undefined
      kept = {
        ...pref,
        value: `priority ${rank}`,
        spec: { t: 'priority', rank, ...(tag ? { tag } : {}) },
      }
    }
    keepPrefs([kept])
    return kept
  }

  /** The tap on an observed offer: the rule kept as one undo step, then its
      receipt. Its own function, so the write guard reads this body alone.
      The offer may be older than the rulebook: when a rule the owner has
      stated since (or a tap already kept) covers it, that rule stands, the
      tap keeps nothing, and the reply says how things stand. */
  function confirmObserved(pref: PrefPayload) {
    const holder = observedCovered(pref, rulebookNow())
    if (holder) {
      post([mewMsg(standingReply(pref, holder))])
      return
    }
    snapshotForUndo()
    const kept = keepObserved(pref)
    post([learnedReceipt(kept)])
    markUndoLeft()
  }

  /** How things stand when a tap meets a rule that already covers it. */
  function standingReply(pref: PrefPayload, holder: PrefPayload): string {
    if (pref.kind === 'priority')
      return `Your priorities already cover ${pref.match}: ${priorityLine(rulebookNow()) ?? `1 ${holder.match}`}. I'll keep them as they stand.`
    return `Your rules already place ${holder.match}: ${holder.match} ${prefValueText(holder)}. I'll keep it as it stands.`
  }

  /** The observed rule the last message kept, while it still stands: what
      "forget that" means right after its receipt. */
  function learnedJustNow(): { kind: PrefKind; match: string } | null {
    const last = get().chat.at(-1)
    const kind = last?.role === 'mew' ? last.payload?.learnedKind : undefined
    const match = last?.payload?.learnedMatch
    if ((kind !== 'priority' && kind !== 'ordering') || typeof match !== 'string') return null
    const key = prefKey({ kind, match })
    return rulebookNow().some((p) => prefKey(p) === key) ? { kind, match } : null
  }

  /** The receipt for a kept observed rule. It carries the rule, so "forget
      that" as the very next message lets exactly this one go. */
  function learnedReceipt(pref: PrefPayload): ChatMessage {
    const ranked = rulebookNow()
    const line = priorityLine(ranked) ?? `1 ${pref.match}`
    /* PLANNER 8 round 3: a priority that is already first has no way up to name */
    const first = priorityOrder(ranked)[0]?.trim().toLowerCase() === pref.match.trim().toLowerCase()
    const body =
      pref.kind !== 'priority'
        ? `Got it — I'll plan ${pref.match} ${pref.value}. "Forget that" lets it go.`
        : first
          ? `Got it — ${pref.match} is your first priority: ${line}. "Forget that" lets it go.`
          : `Got it — ${pref.match} is on your priorities: ${line}. "Put ${pref.match} first" moves it up; "forget that" lets it go.`
    return { ...mewMsg(body), payload: { learnedKind: pref.kind, learnedMatch: pref.match } }
  }

  /** The ranking becomes `order`: one set per rank that changes, a forget per
      entry left out. Returns what it changed. The caller takes the snapshot. */
  function applyPriorityOrder(
    order: string[],
    stated: string,
    tags: Record<string, Tag> = {},
    named?: readonly string[]
  ): { sets: PrefPayload[]; gone: PrefPayload[] } {
    const live = rulebookNow()
    const { set, forget: gone } = priorityChanges(live, order, stated, tags, named)
    /* SEC 5b: a priority keeps the mark it had, or takes one from the outside text its
       name repeats */
    const sets = set.map((p) => {
      const was = live.find((q) => prefKey(q) === prefKey(p))
      const marks: Pick<PrefPayload, 'takenFrom' | 'fromBrain'> =
        was?.takenFrom != null
          ? { takenFrom: was.takenFrom }
          : was?.fromBrain
            ? { fromBrain: true }
            : marksFor(p.match)
      return marks.takenFrom == null && !marks.fromBrain ? p : { ...p, ...marks }
    })
    for (const p of gone) forgetPrefCore(p)
    keepPrefs(sets)
    return { sets, gone }
  }

  function execReorderPriorities(args: ReorderPrioritiesArgs): string {
    const before = standingNow()
    return reorderCore(args.order, args.stated) + standingSaid(before)
  }

  /** The ranking becomes `order`, and the reply says how it stands. `also`
      names an entry the words may not spell out (the rule a remember moved). */
  function reorderCore(
    raw: string[],
    said?: string,
    tags: Record<string, Tag> = {},
    also: string[] = []
  ): string {
    const order = raw.map((m) => m.trim()).filter(Boolean)
    const stated = said?.trim() || `priorities: ${order.join(', ')}`
    /* what the owner's words named is recorded as told; an entry that only
       moved down a place keeps its own words and where it came from */
    const named = said?.trim() ? [...also, ...namedIn(said, order)] : undefined
    const { sets, gone } = applyPriorityOrder(order, stated, tags, named)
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
      which-block ask's named chip); a model's options carry words only */
  function postChoices(prompt: string, options: ChoiceOption[], own?: ChatChoice): string {
    const chips = [
      ...options.map((o, i) => ({ id: `c${i + 1}`, label: o.label, reply: o.reply })),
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
    requote = false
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
    post([scenariosMsg(body, scenarios)])
    /* the CHOICES_POSTED token is deliberately shared with offer_choices: one
       token means "the ask is on screen — end the turn", for every model and
       for the keyless floor, so the two paths can never disagree. */
    return `${CHOICES_POSTED}: ${scenarios.map((sc) => `"${sc.name}"`).join(' · ')}. END your turn here; the pick (or the user's own typed words) arrives as the next user message.`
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

  /** Take `removed` off the week and say what went: a remove's last step, and
      the which-block ask's named chip (task 138) */
  function dropBlocks(named: Block[], wholeSeries: boolean, todayKey: string): string {
    const s = get()
    /* an overnight event goes whole: both its pieces (task 82) */
    const whole = wholeEvents(s.blocks, named)
    const removed = whole.blocks
    /* the touched block is gone — a dangling "it" would resolve to nothing, so
       clear it (subsequent "it" then asks, never guesses) (#320) */
    if (removed.some((b) => b.id === s.lastReferent?.blockId)) clearReferent()
    /* imported events CAN be removed now — tombstone them so a re-sync won't
       resurrect them; everything else just deletes */
    dismissKeys(whole.keys)
    const keep = new Set(removed.map((b) => b.id))
    const kept = endSeries(
      s.blocks.filter((b) => !keep.has(b.id)),
      wholeSeries ? removed : []
    )
    set({ blocks: kept, nowMs: nowFn() })
    persistBlocks(kept)
    const fromCal = removed.filter((b) => b.external).length
    /* task 132: a series reads once, with how many and through when (the
       planner chunk's words; a count while it is out) */
    const names =
      dayPlanner?.removedNames(removed, todayKey) ??
      `${removed.length} block${removed.length === 1 ? '' : 's'}`
    return `Removed — ${names}.${fromCal ? ` (${fromCal} from a connected calendar — it stays off the week through the next sync.)` : ''}`
  }

  /** ONE home for "a capture becomes a block": place, mark, announce. Used by
      the when-where accept, the thread rail's place, and the #348 inbox confirm.
      The user already chose the slot, so start stands; `durationMin` is the
      caller's (the 30-min quick-slot default, or the inbox offer's sized hint),
      and the resolver (#328) fills the softer spec a confirmed rule may know —
      the tag, attention, protection — so a captured "deck" lands as its usual
      kind. No rule ⇒ the work-tagged default, byte-identical to before. */
  function placeCaptureAt(
    cap: Capture,
    toDayKey: string,
    startMin: number,
    durationMin = DEFAULT_DURATION_MIN,
    /* PLANNER slice 1: a place the tiers found carries what it costs and the
       runner-up, offered one tap away */
    landing?: { notes: PlacementNote[]; alternative: Placement | null }
  ): boolean {
    const s = get()
    const { spec: prefd } = resolveTaskSpec(
      cap.title,
      {},
      activePrefsFrom(s.memory, brainOn() ? brainPrefs : null),
      undefined, // duration is the caller's (the quick-slot default or the inbox offer)
      learnedRules(s)
    )
    const placed = week.place(s.blocks, {
      title: cap.title,
      tag: prefd.tag ?? 'work',
      dayKey: toDayKey,
      startMin,
      durationMin,
      ...(prefd.protected != null ? { protected: prefd.protected } : {}),
      ...(prefd.attention != null ? { attention: prefd.attention } : {}),
    })
    if (!placed) return false
    const todayKey = dayKey(new Date(s.nowMs))
    /* #21: the tool path every placement takes — a receipt card in the log and
       ONE undo. Its snapshot holds across the owner's next message ("undo
       that"), like every change's (#120); undo returns the capture to the inbox. */
    snapshotForUndo()
    const utcDay = (k: string) => {
      const [y, m, d] = k.split('-').map(Number)
      return Date.UTC(y, m - 1, d) / 86_400_000
    }
    runChange(
      'plan',
      {
        places: [
          {
            title: cap.title,
            dayOffset: utcDay(toDayKey) - utcDay(todayKey),
            startMin,
            durationMin,
          },
        ],
      },
      () => {
        setBlocks([...get().blocks, placed])
        const updated: Capture = { ...cap, status: 'placed', placedBlockId: placed.id }
        set((st) => ({ captures: st.captures.map((c) => (c.id === cap.id ? updated : c)) }))
        persistCaptures([updated])
        const notes = landing?.notes ?? []
        const alt = landing?.alternative ?? null
        const altOffered = alt ? offerAlternative(placed.id, alt, todayKey, notes) : false
        const line = `Placed — "${cap.title}" lives ${dayInWords(toDayKey, todayKey)} at ${fmtTime(startMin)}${notes.length ? ` — ${notesText(notes)}` : ''}.${alt ? ` The other option is ${altOffered ? 'one tap away on screen' : placementLabel(alt, todayKey)}.` : ''}`
        post([mewMsg(line)])
        return line
      }
    )
    return true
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
    if (args.reply === 'budgets') return budgetsReply(inp, args.about)
    const span = Math.min(7, Math.max(1, Math.round(args.span ?? 1)))
    return planningContextText(inp, dayOffset, span)
  }

  /* list_blocks (#333): MEW's eyes on the calendar — the itemized, addressable
     readout analyze lacks. Read-only like execAnalyze: reads the live week and
     hands it to the pure formatter, mutating nothing and taking no snapshot. */
  /* one named object (#165) — see ListBlocksArgs */
  function execListBlocks(args: ListBlocksArgs): string {
    const { day, tag, forModel } = args
    const s = get()
    const todayKey = dayKey(new Date(s.nowMs))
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
    if (!removed.length && !doneInScope.length)
      return `${scope === 'upcoming' ? 'Everything ahead' : scope === 'week' ? 'The week' : `${scope.charAt(0).toUpperCase()}${scope.slice(1)}`} is already a blank page.`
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
      scope === 'today'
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
    const snap = preMutationSnapshot
    /* M10: with no change of the owner's own pending, the brain's adoption
       just before is the step "undo that" takes back */
    if (!snap && adoptionBack && adoptionBack.age <= 1) return undoAdoption()
    if (!snap)
      return `undo reaches the change from your message just before this one, and everything on the week stays as it stands — name what to put back and I'll move it directly.`
    /* a snapshot with no mark of the week its change left can't be checked:
       fail closed rather than restore blind (#130 review) */
    if (!undoLeft) {
      preMutationSnapshot = null
      return `undo reaches the change from your message just before this one, and everything on the week stays as it stands — name what to put back and I'll move it directly.`
    }
    const left = undoLeft
    const since = changedSince(left)
    if (since.length) {
      /* #130: restoring the snapshot would sweep these back too — decline, change nothing */
      preMutationSnapshot = null
      undoLeft = null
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
      preMutationSnapshot = null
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
    const earlier = offerUndo.pop()
    preMutationSnapshot = earlier?.snap ?? null
    undoLeft = earlier?.left ?? null
    if (earlier) snapshotHolds = true
    else snapFromOffer = false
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
      /* ruling 6207 Y5: say what was taken back (the checkbox) and what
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
    if (turnInFlight) pendingAltMsgs.push(msg)
    else queueMicrotask(() => post([msg]))
  }

  /** Chat history → model thread. Nudges ride along as labeled assistant turns.
      Tool cards never do (#282): they're receipts for humans — the SDK's own
      loop already carried the tool results within their turn, and replaying
      them as prose would double the model's ground truth. */
  function buildThread(chat: ChatMessage[]): ChatTurn[] {
    const outside = outsideNow()
    return chat
      .filter((m) => m.role !== 'tool')
      .filter((m) => m.body.trim())
      .slice(-16)
      .map((m) => {
        /* SEC 5b: MEW's lines as the model reads them, from their saved copy, or made
           now for a line saved without one; the owner's words as written */
        const body =
          m.role === 'user' ? m.body : (m.modelBody ?? threadCopy(m.body, outside, aboutOf(m)))
        return {
          role: m.role === 'user' ? ('user' as const) : ('assistant' as const),
          /* a row of a turn that read the web may carry a page's words: it comes back as
             quoted material, on both routes (SEC 3) */
          text:
            m.role === 'nudge'
              ? `[nudge · ${m.nudgeLabel ?? m.nudgeType}] ${body}`
              : m.linkable
                ? quoted('an earlier reply that drew on web pages', body)
                : body,
        }
      })
  }

  /* ── the tool executor (PLANNER slice 0) ─────────────────────────────────
     The ONE ToolExecutor, built by makeExecutor (exported below the store):
     speak() builds it for each turn, and any other caller (the ACCESS lane's MCP
     bridge) builds the same one through the same door. The caller lends the
     hooks that belong to it: the turn's no-replay flag (onAct), its working
     label, the live streamed row to close before a card lands (beforeCard), and
     its read-only dedup (#325). Everything else, the undo snapshot, the cards,
     the #165 forwarding law, lives here once. */
  executorFactory = ({ onAct, working, beforeCard: closeStreamRow, dedupReadOnly }) => {
    /* SEC 3: whether this executor's turn has read a web result */
    let searchedTurn = false
    /* every tool below (offerChoices excepted — its chips message IS the
       visible artifact) also leaves one activity card in the log (#282):
       closeStreamRow keeps the chronology, runToolWithCard owns the card's
       append→settle lifecycle and rethrows errors unchanged. */
    /* snapshot the mutable week just before a mutating tool runs, so
       undo_last_action can take back exactly that one change (#162). The
       read-only tools below never snapshot — there's nothing to reverse. */
    const exec: ToolExecutor = {
      /* SEC 5b (task 163): the model's one door (runTool) hands each call through
         here. What a call says is written for the owner; it reaches the model with
         its outside text quoted (modelCopy), read against the week before the call
         and after it, so an event the call took out is still known */
      forModel: (run) => {
        const before = outsideNow()
        const read = (said: string) => {
          const after = outsideNow()
          return modelCopy(said, after === before ? after : new Map([...before, ...after]))
        }
        const said = run()
        return typeof said === 'string' ? read(said) : said.then(read)
      },
      plan: (args) => {
        onAct()
        snapshotForUndo()
        working('placing blocks…')
        closeStreamRow()
        /* forwarded whole — never rebuilt (#165) */
        return runChange('plan', { places: args.places, frees: args.frees }, () => execPlan(args))
      },
      complete: (args) => {
        onAct()
        snapshotForUndo()
        working('marking it done…')
        closeStreamRow()
        /* forwarded whole — never rebuilt (#165) */
        return runChange('complete', { query: args.query }, () => execComplete(args))
      },
      uncomplete: (args) => {
        onAct()
        snapshotForUndo()
        closeStreamRow()
        return runChange('uncomplete', { query: args.query }, () => execUncomplete(args))
      },
      /* THE OBJECT IS FORWARDED WHOLE, and that is the fix rather than the
         naming (#165): a wrapper that rebuilt it field by field could still
         forget an optional one with tsc green, which is precisely how #160
         shipped. Nothing here may destructure `args`. */
      move: (args) => {
        onAct()
        /* execMove takes the snapshot: a joined move rides the one before (task 144) */
        /* "put paperwork at 22:00" with no block by that name is a thought for
           the inbox, as it always was: execMove jots it, under its own card */
        const jot = captureInstead(args)
        working(jot ? 'jotting it down…' : 'moving it…')
        closeStreamRow()
        return runChange(
          jot ? 'capture' : 'move',
          jot
            ? { title: jot }
            : { query: args.query, toDayOffset: args.toDayOffset, toStartMin: args.toStartMin },
          () => execMove(args)
        )
      },
      capture: (t) => {
        onAct()
        snapshotForUndo()
        working('jotting it down…')
        closeStreamRow()
        return runChange('capture', { title: t }, () => execCapture(t))
      },
      clear: (scope) => {
        onAct()
        snapshotForUndo()
        working('clearing the time…')
        closeStreamRow()
        return runChange('clear', { scope }, () => execClear(scope))
      },
      edit: (args) => {
        onAct()
        snapshotForUndo()
        working('reshaping it…')
        closeStreamRow()
        return runChange('edit', { query: args.query }, () => execEdit(args))
      },
      remove: (args) => {
        onAct()
        snapshotForUndo()
        working('taking it off…')
        closeStreamRow()
        /* forwarded whole — never rebuilt (#165) */
        return runChange('remove', { query: args.query }, () => execRemove(args))
      },
      analyze: (d) => {
        working('reading your week…')
        closeStreamRow()
        return runToolWithCard('analyze', { dayOffset: d }, () => execAnalyze(d)) // read-only: not an action
      },
      proposeDay: async (args) => {
        /* PLANNER 6: asked for, the day is set at once (one undo step) and the
           other shapes wait as chips; proposed, the chips message is the visible
           artifact and the week stays as it is (the #254 discipline). The
           planner loads in its own chunk, so the call waits for it first. */
        onAct()
        working(args.apply ? 'setting the day…' : 'shaping the day…')
        closeStreamRow()
        await loadDayPlanner()
        const todayKey = dayKey(new Date(get().nowMs))
        if (!args.apply) return execProposeDay(args)
        snapshotForUndo()
        return runChange('proposeDay', { dayOffset: args.dayOffset, apply: true, todayKey }, () =>
          execProposeDay(args)
        )
      },
      planningContext: (args) => {
        working('reading your plan…')
        closeStreamRow()
        // read-only: not an action — no acted flag, no undo snapshot
        return runToolWithCard(
          'planningContext',
          { dayOffset: args.dayOffset, span: args.span },
          () => execPlanningContext(args)
        )
      },
      listBlocks: (args) => {
        working('listing your blocks…')
        closeStreamRow()
        // read-only: not an action — no acted flag, no undo snapshot
        return runToolWithCard('listBlocks', { day: args.day, tag: args.tag }, () =>
          execListBlocks(args)
        )
      },
      findSlot: (args) =>
        /* #325: an identical slot query this turn returns the cached answer —
           no second run, no duplicate card. The dedup key still names every
           field it depends on: a key built from fewer fields than the call
           carries would collapse two DIFFERENT questions into one answer. */
        dedupReadOnly(
          `findSlot:${args.durationMin}:${args.dayOffset}:${args.notBeforeMin ?? ''}:${args.notAfterMin ?? ''}`,
          () => {
            working('finding a slot…')
            closeStreamRow()
            return runToolWithCard(
              'findSlot',
              {
                durationMin: args.durationMin,
                dayOffset: args.dayOffset,
                notBeforeMin: args.notBeforeMin,
                notAfterMin: args.notAfterMin,
              },
              () => execFindSlot(args) // read-only
            )
          }
        ),
      suggestSlots: (args) =>
        /* #325: the same target twice this turn collapses — the ranking
           already ran; the second call is the flail, not a new question. The
           key still names all five fields: one built from fewer than the call
           carries would collapse two different questions into one answer. */
        dedupReadOnly(
          `suggestSlots:${args.title}:${args.tag}:${args.durationMin}:${args.dueMin ?? ''}:${args.window ?? ''}`,
          () => {
            working('finding a slot…')
            closeStreamRow()
            return runToolWithCard(
              'suggestSlots',
              { title: args.title, durationMin: args.durationMin },
              () => execSuggestSlots(args) // read-only
            )
          }
        ),
      queryBrain: (q) => {
        working('checking what I know…')
        closeStreamRow()
        return runToolWithCard('queryBrain', { question: q }, () => execQueryBrainForModel(q)) // read-only
      },
      remember: (pref) => {
        onAct()
        snapshotForUndo()
        working('remembering that…')
        closeStreamRow()
        return runChange('remember', { match: pref.match, value: pref.value }, () =>
          execRemember(pref)
        )
      },
      forget: (args) => {
        onAct()
        snapshotForUndo()
        working('letting it go…')
        closeStreamRow()
        /* forwarded whole — never rebuilt (#165) */
        return runChange('forget', { match: args.match }, () => execForget(args))
      },
      reorderPriorities: (args) => {
        onAct()
        snapshotForUndo()
        working('ranking your priorities…')
        closeStreamRow()
        /* forwarded whole — never rebuilt (#165) */
        return runChange('reorderPriorities', { order: args.order.join(', ') }, () =>
          execReorderPriorities(args)
        )
      },
      keylessOut: () => get().noteNotLoaded(NOT_LOADED.keyless),
      offerChoices: (args) => {
        /* chat-only, but the ask is now on screen — a fallback replay would
           double it, so the turn counts as acted. Never a snapshot: there is
           nothing week-side to undo (#254 law: this tool mutates nothing).
           No card either — the chips message IS the visible artifact. */
        onAct()
        working('offering choices…')
        closeStreamRow()
        return execOfferChoices(args)
      },
      proposeScenarios: (args) => {
        /* the #254 discipline exactly (#293): chat-only, the picker message
           is the visible artifact (no card), never a snapshot — proposing
           mutates nothing; the PICK snapshots before it applies. acted stays
           true even on the no-picker fall-throughs: a replay through a
           fallback adapter could double a posted picker, and skipping the
           replay on a read-only line is graceful, never a lie. */
        onAct()
        working('shaping the week…')
        closeStreamRow()
        return execProposeScenarios(args)
      },
      undoLast: () => {
        /* the reversal itself isn't a fresh action: it consumes the snapshot
           rather than taking one, so a misfired "undo that" can't be undone
           into a loop. acted stays as-is — the turn already mutated. */
        working('putting that back…')
        closeStreamRow()
        return runToolWithCard('undoLast', undefined, () => execUndo())
      },
      resize: (args) => {
        onAct()
        snapshotForUndo()
        working('resizing it…')
        closeStreamRow()
        return runChange('resize', { query: args.query }, () => execResize(args))
      },
      duplicate: (args) => {
        onAct()
        snapshotForUndo()
        working('duplicating it…')
        closeStreamRow()
        return runChange(
          'duplicate',
          { query: args.query, toDayOffset: args.toDayOffset, toStartMin: args.toStartMin },
          () => execDuplicate(args)
        )
      },
      batch: (args) => {
        onAct()
        snapshotForUndo()
        /* a retag moves nothing: its card and working line say so (#75 slice 2) */
        const retag = args.op.kind === 'setTag'
        working(retag ? 'tagging them…' : 'moving them…')
        closeStreamRow()
        return runChange(
          retag ? 'retag' : 'batch',
          { query: args.selector.titleQuery ?? args.selector.tag },
          () => execBatch(args)
        )
      },
      merge: (args) => {
        onAct()
        snapshotForUndo()
        working('merging them…')
        closeStreamRow()
        /* forwarded whole — never rebuilt (#165) */
        return runChange('merge', { query: args.query, dayOffset: args.dayOffset }, () =>
          execMerge(args)
        )
      },
      relativeMove: (args) => {
        onAct()
        snapshotForUndo()
        working('nudging it…')
        closeStreamRow()
        return runChange('relativeMove', { query: args.query }, () => execRelativeMove(args))
      },
      split: (args) => {
        onAct()
        snapshotForUndo()
        working('splitting it…')
        closeStreamRow()
        /* forwarded whole — never rebuilt (#165) */
        return runChange('split', { query: args.query }, () => execSplit(args))
      },
      giveRoom: (focusClass) => {
        onAct()
        snapshotForUndo()
        working('giving them room…')
        closeStreamRow()
        return runChange('giveRoom', { focusClass }, () => execGiveRoom(focusClass))
      },
      /* SEC 3 (task 115): once this turn has read a web result, runTool offers
         each change instead of making it. The offer is on screen, so a fallback
         replay would post it twice: the turn counts as acted. Nothing changes,
         so no snapshot and no card; the tap makes the change with both. */
      markSearched: () => {
        searchedTurn = true
        turnLinks ??= { urls: [], rows: [] }
      },
      searched: () => searchedTurn,
      today: () => dayKey(new Date(get().nowMs)),
      offer: (offer) => {
        onAct()
        /* a turn posts its offers once it ends, under its reply; outside a
           turn an offer posts at once, as a nudge does */
        if (turnInFlight) heldOffers.push(offer)
        else {
          const msg = offerMsg([offer])
          offeredOn.set(msg.id, weekMark())
          post([msg])
        }
      },
    }
    return exec
  }

  const api: MewState = {
    hydrated: false,
    writerSeat: 'writer',
    seatLostWrite: false,
    seatReadFailed: false,
    openFailed: false,
    blocks: [],
    captures: [],
    chat: [],
    chatHasEarlier: false,
    memory: [],
    settings: DEFAULT_SETTINGS,

    page: 'week',
    view: 'focus',
    onboardingStep: 'tour',
    weekOffset: 0,
    focusedDayKey: null,
    nowMs: nowFn(),
    scrollToMsgId: null,
    celebratePulse: 0,
    thinking: false,
    workingStatus: null,
    promptDraft: '',
    queuedSpeak: null,
    lastReferent: null,
    brainSidecar: 'off',
    restoreSnapshot: null,
    restoreWait: null,
    putBackSnapshot: null,
    brainPrefs: null,

    engine: { lastFired: {}, lastDriftBlockId: null },
    lastActivityMs: nowFn(),
    guardUntilMin: null,
    guardDayKey: null,
    queuedNudges: [],
    /* the day the ticks read (?d= and ?t= included), so the forwards-only
       rollover compares one clock with itself (task 82) */
    lastTickDay: dayKey(new Date(nowFn())),

    googlePicker: null,
    connecting: false,
    syncing: false,
    lastSyncAt: 0,
    syncError: null,
    calendarReload: null,
    calendarLanding: false,
    needsReconnect: false,

    commandPaletteOpen: false,
    commandPaletteMode: 'command',
    weeklyReviewOpen: false,
    hotkeyCollision: false,

    queryBrain(question: string) {
      return execQueryBrain(question)
    },

    async startProfile() {
      /* the doors stay shut from here until the launch read lands, the
         writer's as after any claim (review n1): a write made before the
         claim settles would carry a week this page has not read yet */
      doorsOpen = false
      /* the lock's name is tied to the profile's storage (MewDb 'mew') */
      const name = 'mew-writer:mew'
      const events: SeatEvents = {
        writer: () => void lead(),
        follower: () => void follow(),
        stale: () => {
          if (reread) clearTimeout(reread)
          reread = setTimeout(() => {
            reread = null
            if (following) void readStored()
          }, 400)
        },
        /* "use MEW here" elsewhere: what is in flight here lands first (H6) */
        settle: handOverSettled,
      }
      try {
        /* the seat row in the profile's storage decides who writes */
        seat = await claimSeat(name, events, {
          ...seatEnv(),
          store: (seatStore = createSeatStore()),
        })
      } catch (err) {
        /* storage's own failures are caught in claimSeat (n2r). Should
           anything else throw, the tab claims on the seat row alone, as with
           neither Web Locks nor a channel: it writes only on a seat storage
           gave it, so a tab that claims after it stops its writes */
        log.warn('writer/claim', { note: 'this tab claims on the seat row alone' }, err)
        seat = await claimSeat(name, events, { store: (seatStore ??= createSeatStore()) })
      }
      if (typeof window !== 'undefined')
        window.addEventListener('pagehide', (e) => {
          if (!e.persisted) seat?.release()
        })
      if (seat?.seat === 'follower') return follow()
      return get().hydrate()
    },

    async takeOverHere() {
      /* the seat is this tab's and its launch read failed (M1): read again */
      if (seat?.seat === 'writer' && get().seatReadFailed) return lead()
      await seat?.takeOver()
      await leading
    },

    async brainReady() {
      await brainChunk.load()
    },

    async hydrate() {
      subscribeUpdateOffers()
      connectSidecarBrain()
      connectShellTray()
      heldBackup = null // a start holds no backup read before it (DS-1)
      storage.keeper.reset() // nor a write held for the screen before it (M5)
      /* nor an undo: no undo reaches across a start (task 78), as a reloaded
         page holds none */
      preMutationSnapshot = null
      snapshotHolds = false
      undoLeft = null
      adoptionBack = null
      let loaded: Awaited<ReturnType<typeof storage.load>>
      try {
        loaded = await storage.load()
      } catch (err) {
        /* DATA-SAFETY M5: this device's copy did not open. The screen holds
           none of the owner's week, so nothing is written (it would land over
           the copy on disk); the app says so in one line, with one tap that
           tries again (App.tsx, OpenFailed) */
        log.warn('storage/open', { note: 'nothing is written until it opens' }, err)
        storage.keeper.close(true)
        /* a read-back (a restore's, a put-back's) that fails leaves the
           screen holding the week from before it: that goes too, so the line
           shows instead of a screen whose changes reach no disk, and the
           error reaches the restore, which stops there as it always has */
        const again = get().hydrated
        set({ openFailed: true, hydrated: false })
        /* an import's landing rejects too when the screen was already down
           (task 118's resume, a minute later), so its line waits */
        if (again || importing) throw err
        return
      }
      storage.keeper.close(false)
      if (get().openFailed) set({ openFailed: false })
      /* the seat moved while it read (task 77): the tab follows, and its
         follower's read, newer than this one, shows the week; nothing of a
         writer's start runs here (H9), and an import's landing window
         closes (task 171, J1) */
      if (following) return holdDropped()
      /* PERF 3: what storage holds now, the base every later change is
         compared with (a restore or an import replaced the tables just
         before this load, so its full write is already done) */
      blocksStored(loaded.blocks)
      /* task 171 (C): the tables an import landed: the settings written
         while it landed are laid on its row, once, as the store takes it */
      const showsImport = importUnshown
      let held: ReturnType<typeof holdLaid> | null = null
      importUnshown = false // the tables on screen now are storage's
      /* a fresh profile: the seed loads in its own chunk (PERF 1) */
      const fresh = loaded.blocks.length === 0 && loaded.memory.length === 0
      /* DS-1's word at the start (the offer, or a held backup tried again):
         it waits on the backup chunk, and hydrate's one wait below
         takes it in (lazy-load rule 2) */
      let backupSaid: Promise<unknown> | undefined
      const seedChunk = fresh ? await firstRunSeed.load() : null
      if (seedChunk) {
        const s = seedChunk.seed(new Date(nowFn()))
        /* a profile that started without its seed (it did not arrive) may
           have settings and chat of its own by now: the owner's settings win
           and the seed fills only what is still at its default, and their
           chat stays ahead of the seed's */
        /* DS-1: the seed's print, so a later backup can tell an untouched
           seed; on the desktop the disk is held from the seed's first write
           until the offer below is answered, or finds no backup to offer */
        let settings: Settings = {
          ...s.settings,
          ...ownSettings(loaded.settings),
          seedPrint: printWeek(s.blocks),
          ...(isTauri() ? { backupHold: 'offer' as const, backupOffer: LATEST_FILE } : {}),
        }
        if (showsImport) settings = (held = holdLaid(settings)).settings
        /* the reload offer an earlier start made for the seed is settled now
           that the sample week is here */
        const settled = loaded.chat
          .filter((m) => m.nudgeType === 'reload' && m.body === NOT_LOADED.seed && !m.resolved)
          .map((m) => ({ ...m, resolved: SEED_LANDED }))
        const ownChat = loaded.chat.map((m) => settled.find((o) => o.id === m.id) ?? m)
        samplePass = 0 // task 185: the seed's rows carry DS-1's mark
        doorsOpen = true // the launch read landed (task 77)
        set({
          blocks: s.blocks,
          memory: s.memory,
          chat: [...ownChat, ...s.chat],
          chatHasEarlier: false, // a fresh seed IS the whole history
          settings,
          hydrated: true,
          nowMs: nowFn(),
        })
        /* the first seed fills empty tables: a full write, and one that
           fails writes them all with the next change */
        blocksStored(s.blocks)
        await Promise.all([
          storage.putBlocks(s.blocks).catch(writeAllNext),
          storage.putMemory(s.memory),
          storage.putChat([...settled, ...s.chat]),
          storage.putSettings(settings),
        ]).catch(() => {})
        /* desktop first boot on an empty DB: a disk backup may hold the real
           week — offer it in chat. Suggest, don't seize: restore only on
           accept, and restore the backup this offer read (DS-1). */
        if (isTauri())
          backupSaid = offerBackupAtStart().catch((err) =>
            log.warn('backup/offer', { note: 'the backup stays on disk as it is' }, err)
          )
      } else {
        /* loaded.chat is the newest window (#250 phase 2); counting after the
           load keeps the flag exact even if load's recovery cleared the table */
        const chatTotal = await storage.countChat().catch(() => loaded.chat.length)
        // merge so settings keys added in newer versions (pet, themeMode, …) backfill
        let settings = { ...DEFAULT_SETTINGS, ...(loaded.settings ?? {}) }
        if (showsImport) settings = (held = holdLaid(settings)).settings
        /* the persisted dedupe keys come back before the first tick — a brief
           that fired this morning must not fire again (#285). One heal: a
           ritual that fired INTO the quiet-hours queue dies with the queue on
           restart (queuedNudges is in-memory), leaving a burned key and no
           delivery. Chat is the source of truth: today's key with no ritual
           card in today's chat means the user never got it — drop the key so
           it re-fires (late is honest; the re-fire writes a fresh key, so
           once-per-day still holds). */
        const bootDay = dayKey(new Date(nowFn()))
        const lastFired = { ...(settings.nudgeLastFired ?? {}) }
        for (const ritual of ['morning-brief', 'evening-wrap'] as const) {
          const delivered = loaded.chat.some(
            (m) => m.nudgeType === ritual && dayKey(new Date(m.ts)) === bootDay
          )
          if (lastFired[ritual]?.key === bootDay && !delivered) delete lastFired[ritual]
        }
        /* the weekly ritual (#304) heals by the same chat-as-truth rule at
           week scope: this ISO week's key with no ritual card anywhere in
           this week's chat means the invite never landed — drop the key so
           it re-fires (the re-fire writes a fresh key; once-per-week holds) */
        const bootWeek = weekKey(new Date(nowFn()))
        const ritualDelivered = loaded.chat.some(
          (m) => m.nudgeType === 'weekly-ritual' && weekKey(new Date(m.ts)) === bootWeek
        )
        if (lastFired['weekly-ritual']?.key === bootWeek && !ritualDelivered) {
          delete lastFired['weekly-ritual']
        }
        /* heal the 0:00–23:59 blocks a pre-#27 pull minted from all-day events
           back into all-day labels — FIRST, so a healed label the orphan sweep
           then adopts as native is still never pushed */
        const healed = healAllDayBlocks(loaded.blocks)
        /* heal blocks whose source calendar is gone (restored backup, cleared
           connections): adopt them as MEW's own so sync can place them again */
        const swept = adoptOrphanedExternals(healed.blocks, settings.calendars)
        /* task 81: every live series reaches SERIES_AHEAD_WEEKS ahead again */
        const filled = fillSeries(swept.blocks, settings.seriesFill, bootDay)
        if (filled.changed) settings = { ...settings, seriesFill: filled.fill }
        /* the day-proposal key (PLANNER slice 6) heals by the same chat-as-truth
           rule: today's key with no proposal in today's chat means the pass
           never landed, so drop the key and it re-runs (the re-run writes a
           fresh key, so once-per-day still holds; a day that needs nothing
           stays quiet on the re-run too) */
        if (lastFired['day-proposal']?.key === bootDay && !holdsTodayProposal(loaded.chat, bootDay))
          delete lastFired['day-proposal']
        /* a `running` tool card in storage means the app closed mid-tool —
           replay it honestly as `interrupted`, never as a live shimmer (#282) */
        const cards = interruptStoredToolCards(loaded.chat)
        doorsOpen = true // the launch read landed (task 77)
        /* task 185: held before the store says it has loaded, so brain
           records wait for the pass from their first look */
        samplePass = sampleOwed(loaded.memory, settings) ? ++samplePasses : 0
        set({
          blocks: filled.blocks,
          captures: loaded.captures,
          chat: cards.msgs,
          chatHasEarlier: chatTotal > loaded.chat.length,
          memory: loaded.memory,
          settings,
          engine: { lastFired, lastDriftBlockId: null },
          hydrated: true,
          nowMs: nowFn(),
        })
        if (swept.adopted || swept.relinked || healed.healed || filled.added.length)
          persistBlocks(filled.blocks)
        if (filled.changed || held?.laid) persistSettings(settings)
        /* task 103: the week as stored meets the rulebook (no undo reaches
           across a start) */
        relabelLifeNow()
        if (samplePass) samplePassDone = markSample(samplePass).catch(() => {})
        if (cards.flipped.length) persistChat(cards.flipped)
        /* restore safety (M3): a saved row MEW cannot read was kept aside,
           and every other row loaded; said once, on the load that did it */
        if (loaded.setAside) post([mewMsg(loadAsideLine(loaded.setAside))])
        /* a fresh profile whose seed did not arrive (offline on the web, or
           gone after an update) starts as an empty returning one: MEW says
           the sample week is one reload away while the page stays empty */
        if (fresh) get().noteNotLoaded(NOT_LOADED.seed)
        /* DS-1: a backup that did not open at the seeded boot is tried again
           at each start, and offered once it opens; a put-back still to
           finish goes first */
        if (
          isTauri() &&
          !importing &&
          settings.backupHold === 'keep' &&
          settings.backupOffer === LATEST_FILE
        )
          backupSaid = settleKeepAtStart().catch((err) =>
            log.warn('backup/keep', { note: 'tried again at the next backup' }, err)
          )
        /* task 153: the offer is still owed and its card is in no chat (the
           backup lines did not arrive when it was due): it is said again.
           Task 171: a card older than the chat a start reads is read from
           storage (B2), and the offer is said on the untouched sample only:
           a week that became the owner's since (B1) settles the hold as its
           next backup would have, and that backup keeps the file under a
           dated name first */
        else if (isTauri() && !importing && settings.backupHold === 'offer') {
          const open = (chat: ChatMessage[]) =>
            chat.some((m) => m.nudgeType === 'restore' && !m.resolved && !!m.actions?.length)
          const { chat, chatHasEarlier } = get()
          if (!open(chat))
            backupSaid = (async () => {
              if (chatHasEarlier && open(await storage.loadChatOlderThan(chat[0].ts + 1))) return
              if (untouchedSeed(settings.seedPrint, get())) await offerBackupAtStart()
              else await saveMachineSettings({ backupHold: 'keep' })
            })().catch((err) =>
              log.warn('backup/offer', { note: 'the backup stays on disk as it is' }, err)
            )
        }
      }
      /* task 171 (A): a sync asked while the import landed runs once, on
         its calendars */
      if (held?.sync) void get().syncNow()
      /* the persisted binding registers on every desktop boot — and again
         after a restore re-hydrates (#284); null keeps the OS untouched
         beyond releasing whatever this session held */
      if (isTauri()) void syncCaptureHotkey(get().settings.globalCaptureHotkey)
      /* the week is set: the chip reply reader loads in its own chunk now,
         and so does the backup chunk (#291 J7, PERF 16); a line said
         meanwhile (DS-1's word above, a put-back's) and a tap on the restore
         offer wait on this same load. A failed load says nothing here: the
         next use tries again, and says the reload line if it fails too */
      const reader = loadReplyReader()
      const planner = loadDayPlanner()
      /* the keyless floor (PERF 8: the grammar, the rules floor and its line
         reads): a line sent meanwhile, and a chip's recheck, wait on this
         same load, so the first line typed after a start reads with it */
      const floor = keyless.load()
      const care = backupCare.load()
      /* inside the desktop shell its calls load at boot (PERF 6): the close
         flush asked for them at store creation, so this waits on that load.
         The start says the reload line; the hydrate that lands an import
         later in the same session says it only when no card holds it (task
         118): the start's may have been posted while this one read the chat
         back from disk, and then it is not on screen */
      const landing = importing
      const shellCalls = isTauri()
        ? desktopShellReady().then((ok) => {
            const open = get().chat.some(
              (m) => m.nudgeType === 'reload' && m.body === NOT_LOADED.desktop && !m.resolved
            )
            if (!ok && !(landing && open)) get().noteNotLoaded(NOT_LOADED.desktop)
          })
        : null
      runTickEngine({ skipLearn: true })
      /* an update announced during boot waits for chat to exist */
      if (stagedUpdateVersion) {
        offerUpdate(stagedUpdateVersion)
        stagedUpdateVersion = null
      }
      refreshBrainPrefs(true)
      /* a brain already on at boot (persisted Settings opt-in, or a sidecar
         adopted before memory loaded) gets its offer now that memory exists */
      maybeBackfillBrain()
      maybeAskBrainRecords()
      void resumePutBack().catch(() => {})
      /* PERF 2: with the brain on, its chunk loads now, off the first paint;
         the brain calls above (the rules' read, the backfill, the tick's
         person recall) wait for it in its one queue, ahead of this load's
         own place in it. With the brain off it resolves at once and loads
         nothing. */
      const brainStack = brainChunk.load()
      /* nobody waits on hydrate to paint (App fires and forgets it); a caller
         that does (a test, a restore) gets the boot chunks in, and with the
         planner the morning pass that waited for it has run: its re-run is
         queued on the same load, ahead of this await. With the brain, every
         brain call made in hydrate has run. This is the one wait every boot
         shares. */
      await Promise.all([reader, planner, floor, care, backupSaid, shellCalls, brainStack])
      /* a reload line an earlier start left open is answered now the stack
         is in */
      settleBrainOffers()
    },

    loadChatDigests() {
      return storage.loadChatDigests()
    },

    async loadEarlierChat() {
      /* one page in flight at a time: the sentinel can fire repeatedly while
         a slow read runs, and a doubled prepend would duplicate rows */
      if (earlierChatPending) return earlierChatPending
      const head = get().chat[0]
      if (!head || !get().chatHasEarlier) return 0
      earlierChatPending = (async () => {
        try {
          const older = await storage.loadChatBefore(head.ts, head.id, EARLIER_CHAT_PAGE)
          /* stored pages hydrate too: a `running` card in an older page maps
             to `interrupted` exactly as boot does — never a shimmer (#282) */
          const cards = interruptStoredToolCards(older)
          if (older.length) set((s) => ({ chat: [...cards.msgs, ...s.chat] }))
          if (cards.flipped.length) persistChat(cards.flipped)
          /* a short page means the table's head is reached — the sentinel
             yields to the beginning-of-session endstop */
          if (older.length < EARLIER_CHAT_PAGE) set({ chatHasEarlier: false })
          return older.length
        } catch {
          return 0 // a failed read leaves the flag on — scrolling retries
        } finally {
          earlierChatPending = null
        }
      })()
      return earlierChatPending
    },

    tick() {
      if (get().openFailed) return // nothing to tick until the copy opens (M5)
      /* Task 77: a follower keeps its clock and runs no pass (the writer
         elsewhere runs them once for the profile) */
      if (following || relaunching) {
        set({ nowMs: nowFn() })
        return
      }
      /* task 171 (C): an import is landing: the passes wait for its tables */
      if (landingHold) return
      const prevDay = get().lastTickDay
      const nowMs = nowFn()
      const todayKey = dayKey(new Date(nowMs))
      set({ nowMs })

      /* the day rolls over forwards only: a clock set back (or a flight west
         across midnight) leaves the day MEW has reached as it is, so no rest is
         logged for a day still ahead and no fold runs early (task 82) */
      if (todayKey > prevDay) {
        /* day rollover: log whether yesterday's rest was honored */
        const s = get()
        const yRest = week.blocksForDay(s.blocks, prevDay).find((b) => b.tag === 'rest')
        if (yRest) {
          const workLeftOpen = week.openItems(s.blocks, prevDay).length > 0
          logMemory({
            kind: workLeftOpen ? 'rest_skipped' : 'rest_kept',
            dayKey: prevDay,
            ts: nowMs,
          })
        }
        /* overnight consolidation (PRD §8): compact old raw events per ISO week */
        if (s.settings.overnightConsolidation) {
          const fold = () => {
            const result = consolidate(
              get().memory,
              new Date(nowMs),
              uid,
              records.origin().by,
              (event) => !brainRecordsOn() || records.canFold(event)
            )
            if (!result.removedIds.length) return
            set({ memory: result.kept })
            queueBackup()
            const foldFailed = (err: unknown) =>
              log.warn(
                'memory/consolidate',
                { note: 'the fold will retry on the next launch' },
                err
              )
            if (brainRecordsOn()) {
              void records.fold(result.summaries, result.removedIds).catch(foldFailed)
            } else {
              void (async () => {
                if (storage.foldMemory)
                  await storage.foldMemory(result.summaries, result.removedIds)
                else {
                  /* saves first, so it must keep what it saves: from a week's
                     second night removedIds also names the summary's own
                     deterministic id. A crash in between double-counts until
                     the next fold and never loses the week. */
                  const saving = new Set(result.summaries.map((e) => e.id))
                  await storage.putMemory(result.summaries)
                  await storage.deleteMemory(result.removedIds.filter((id) => !saving.has(id)))
                }
              })().catch(foldFailed)
            }
          }
          /* A fold starts from the production merged read, including a weekly
             summary another adopter landed since this install's last sync. */
          if (brainRecordsOn()) void records.drain(true).then(() => asPass(fold))
          else fold()
        }
        /* task 81: each new day, every live series reaches a day further. While
           the owner's next message could still undo a change, the fill waits:
           a block it added would read as "something else changed" and the
           undo would decline. The next rollover, or the next start, fills the
           days it waited, since it fills on from the mark. */
        const undoOpen = !!preMutationSnapshot && (snapshotHolds || turnInFlight)
        const filled = undoOpen
          ? null
          : fillSeries(get().blocks, get().settings.seriesFill, todayKey)
        if (filled?.added.length) setBlocks(filled.blocks)
        if (filled?.changed) {
          const settings = { ...get().settings, seriesFill: filled.fill }
          set({ settings })
          persistSettings(settings)
        }
        set({ lastTickDay: todayKey, guardUntilMin: null, guardDayKey: null })
        clearReferent() // a new day: yesterday's "it" no longer means anything (#320)
      }

      /* quiet hours over → flush the queue into chat (morning catch-up), each
         line checked against this morning first: what was about a day that
         has ended stays with it, an offer is made again from the week as it
         is now, and one of a kind speaks per subject */
      const s = get()
      const nowMin = minOfDay(new Date(nowMs))
      if (s.queuedNudges.length && !inQuietHours(nowMin, s.settings.quietHours)) {
        const due = settleQueued(s.queuedNudges, nudgeCtxNow())
        set({ queuedNudges: [] })
        /* this morning's brief, let go because its time has moved past now:
           its key goes too, so the engine builds it at that time */
        const briefLetGo =
          s.queuedNudges.some((m) => m.nudgeType === 'morning-brief') &&
          !due.some((m) => m.nudgeType === 'morning-brief') &&
          s.engine.lastFired['morning-brief']?.key === todayKey
        if (briefLetGo) {
          set((st) => {
            const { ['morning-brief']: _let, ...lastFired } = st.engine.lastFired
            return {
              engine: { ...st.engine, lastFired },
              settings: { ...st.settings, nudgeLastFired: lastFired },
            }
          })
          persistSettings(get().settings)
        }
        if (due.length) post(due)
      }

      /* background calendar sync every ~5 minutes when live calendars exist */
      const hasLive = s.settings.calendars.some((c) => c.kind === 'live')
      if (hasLive && !s.syncing && nowMs - Math.max(s.lastSyncAt, syncTriedAt) > 5 * 60_000) {
        void get().syncNow()
      }

      runTickEngine()
      pushTray()
    },

    activity() {
      set({ lastActivityMs: nowFn() })
    },

    interruption() {
      /* a follower, or a tab whose launch read is still out, logs nothing on
         the week it shows (task 77) */
      if (following || relaunching) return
      const s = get()
      const now = new Date(s.nowMs)
      const live = liveNow(s.blocks, dayKey(now), minOfDay(now))
      if (live.current && live.current.tag === 'work') {
        logMemory({ kind: 'interruption', dayKey: dayKey(now) })
      }
    },

    async speak(text: string, opts?: { floor?: boolean }) {
      const trimmed = text.trim()
      if (!trimmed) return
      /* #131: a typed answer to a live remove ask is that chip's pick — the
         same path as the tap, #94's pick-time re-check included — never a new
         ask or a thought for the inbox */
      syncTurnClock() // #96: one today for the parse, the executors and the model
      /* MEMORY S6b: "put it back" or "undo the restore" while a restore's way
         back is open is its tap, whatever was said since */
      const wayBack = typedWayBack(trimmed)
      if (wayBack && wayBack !== 'none')
        return 'there' in wayBack
          ? saidThere(trimmed, wayBack.there)
          : get().pickChoice(wayBack.msgId, wayBack.choiceId)
      const typed = typedRemoveAnswer(get().chat, trimmed, get().nowMs)
      if (typed && 'choiceId' in typed) return get().pickChoice(typed.msgId, typed.choiceId)
      /* #139: any live chip, typed exactly as it reads on screen, is that chip's
         pick — the rescue offer, a no-room time, a batch confirm, a scope ask.
         Only when the remove ask's own reader had nothing to say about it, so
         "both" for three blocks still gets its plain answer rather than a pick. */
      if (!typed) {
        const label = typedChipLabel(get().chat, trimmed)
        const there = label && wayBackThere(label.msgId, label.choiceId)
        if (there) return saidThere(trimmed, there)
        if (label) return get().pickChoice(label.msgId, label.choiceId)
      }
      /* PLANNER slice 8: "forget that" as the very next message after MEW kept
         a rule it learned from what you do lets exactly that rule go, as one
         undo step, keyless or not. Anywhere else "forget that" stays the
         shrug it always was (parse.ts). */
      const learned = !typed && FORGET_THAT.test(trimmed) ? learnedJustNow() : null
      if (learned) {
        post([{ id: uid(), role: 'user', body: trimmed, ts: nowFn() }])
        snapshotForUndo()
        post([mewMsg(runChange('forget', { match: learned.match }, () => execForget(learned)))])
        return
      }
      post([{ id: uid(), role: 'user', body: trimmed, ts: nowFn() }])
      if (typed) {
        /* a count word that doesn't fit the ask ("both" for three) is answered
           plainly: nothing changes, and it's never a thought for the inbox. It
           is still a message, so an older undo hold lets go here (#130) */
        if (snapshotHolds) snapshotHolds = false
        else preMutationSnapshot = null
        /* the ask's own chips ride the line home: the answer settled the ones
           above, so these are how a tap — or "the thursday one" — still lands */
        post([typed.choices ? choicesMsg(typed.clarify, typed.choices) : mewMsg(typed.clarify)])
        return
      }
      /* task 144: "bring it back" with no way back on screen: the blocks stay
         where they are, and "undo that" is one tap away while an undo would
         act (this line keeps the undo hold, so the tap still reaches it) */
      if (wayBack) {
        const undo = undoWouldAct()
        return post([
          choicesMsg(
            `The week stays as it is: "bring it back" takes a way back shown on screen.${undo ? ' "undo that" takes back your newest change:' : ''}`,
            undo ? [{ id: uid(), label: 'undo that', reply: 'undo that' }] : []
          ),
        ])
      }
      set({ thinking: true })
      turnInFlight = true // executors' nudges park until this turn finishes (#115)
      if (adoptionBack) adoptionBack.age++
      turnLinks = null
      heldOffers = []
      /* PERF 8 (lazy-load rule 3): a send waits for the keyless floor's one
         loader, which hydrate started, so what reads the grammar in this turn
         (the floor, the drift offer's chips) finds it in or knows it is out */
      await keyless.load()
      /* "undo that" reaches MEW's last change through this one message (#120,
         #162, #293): a snapshot taken before this entry survives it once, and
         one older than that clears here */
      if (snapshotHolds) snapshotHolds = false
      else preMutationSnapshot = null
      /* fresh cancel handle for this turn; .signal rides into the adapter so a
         user 'stop' aborts the live stream/fetch (#117) */
      const abort = new AbortController()
      turnAbort = abort

      let acted = false // once the week mutated, never re-run the message through a fallback
      /* mew text already closed into the log this turn (#282): a tool card cut
         the streamed row loose mid-reply, so `reply.buffer` no longer vouches
         for it — this flag does, keeping the no-replay law exactly as strong */
      let spoke = false
      /* the live attempt's stream row — assigned per adapter in the loop below;
         the tool wrappers reach it through here to keep the log chronological */
      let reply: ReturnType<typeof streamedReply> | null = null
      /* #325 — the store is the behavior net for a flailed correction, because
         the model can't be trusted to obey MEW_VOICE alone (the live bug: five
         "you're right" messages + repeated find_slot — Dinner to move one
         block). Both guardrails are turn-scoped — they live in speak(), so a
         fresh turn starts clean. */
      const readOnlyTurnCache = new Map<string, string>()
      let apologyPosted = false
      /* a read-only slot query the model repeats for the SAME target this turn
         returns the first answer verbatim — no second executor run, no
         duplicate card. The executor already has the answer; re-asking is the
         flail. Keyed by tool+args, so a genuinely different query still runs. */
      const dedupReadOnly = (key: string, run: () => string): string => {
        const hit = readOnlyTurnCache.get(key)
        if (hit !== undefined) return hit
        const out = run()
        readOnlyTurnCache.set(key, out)
        return out
      }
      /* a committed streamed row whose whole body is acknowledgment is kept the
         first time and dropped after — the reshape and its one crisp line carry
         the correction. Substantive rows (the fix itself) never match, so they
         always stay. Returns true when it dropped the row. */
      const coalesceApology = (msg: ChatMessage): boolean => {
        if (!isAcknowledgmentOnly(msg.body)) return false
        if (apologyPosted) {
          set((s) => ({ chat: s.chat.filter((m) => m.id !== msg.id) }))
          return true
        }
        apologyPosted = true
        return false
      }
      /* mid-turn ordering (#282): a card is about to land — when reply text has
         already begun, close the live streamed row first, so post-tool deltas
         open a NEW mew row (text → card → text). The closed row is final:
         persist it and feed the brain sense exactly as stream-end would; a
         whitespace-only row is dropped the same way stream-end drops one. */
      const closeStreamRow = () => {
        const closed = reply?.closeRow()
        if (!closed) return
        if (!closed.body.trim()) {
          set((s) => ({ chat: s.chat.filter((m) => m.id !== closed.id) }))
          return
        }
        if (coalesceApology(closed)) return // #325: a repeated apology row is dropped
        spoke = true
        persistChat([closed])
        if (brainOn()) chatToBrain(closed, dayKey(new Date(get().nowMs)))
      }
      /* one short, positive label per tool — what MEW is doing right now. The
         thinking row shows it while `thinking`; speak's finally clears it. */
      const working = (label: string) => set({ workingStatus: label })
      /* the one executor (makeExecutor): this turn lends it the hooks that keep
         the log chronological and the no-replay law (`acted`) exact */
      const exec = makeExecutor({
        onAct: () => {
          acted = true
        },
        working,
        beforeCard: closeStreamRow,
        dedupReadOnly,
      })
      const floorOut = watchFloorOut(exec)

      try {
        /* hybrid recall rides into context — raced so a slow brain can never
           hold the turn hostage (history informs; liveNow decides). null from
           either leg = the brain didn't answer: the context carries an
           explicit degraded marker instead of a silence that would read as an
           empty history (#249) */
        let recallLines: string[] = []
        let recallDegraded = false
        if (brainOn()) {
          const today = week
            .blocksForDay(get().blocks, dayKey(new Date(get().nowMs)))
            .map((b) => b.title.split('—')[0].trim())
            .join(', ')
          const got = await Promise.race([
            brain.recall(`${text} · today: ${today}`, { limit: 5, scope: brainScope() }),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), TURN_RECALL_RACE_MS)),
          ]).catch(() => null)
          if (got == null) recallDegraded = true
          else {
            recallLines = got
            showBrain(got)
          }
        }
        /* SEC 5b: a rule whose match repeats a calendar's title reads it quoted (the
           rulebook is the model's alone; the floor never shows these lines) */
        const outside = outsideNow()
        const { calendars } = get().settings
        const ctx = weekContext(get(), recallLines, recallDegraded, ruleRead(calendars, outside))
        const thread = buildThread(get().chat)
        /* #96: the rules floor counts day words ("on thursday") from the SAME clock
           every executor resolves them against — never the wall clock beside it */
        const chain = selectAdapters(get().settings, () => new Date(get().nowMs))
        /* the rules floor is the chain's last adapter */
        const adapters = opts?.floor ? chain.slice(-1) : chain
        const failed: string[] = []
        let lastModelErr: unknown = null // why a model adapter threw, for honest fallback copy

        /* the week as this turn found it: the floor's line names what the floor
           changed since (task 95) */
        const turnMark = weekMark()
        for (const adapter of adapters) {
          /* the one per-chunk paint path (streamedReply, #281) — each text
             delta repaints the same growing message row. Assigned to speak's
             hoisted handle so the tool wrappers can close the live row (#282). */
          const live = streamedReply()
          reply = live
          try {
            for await (const chunk of adapter.converse(thread, ctx, exec, abort.signal)) {
              if (!chunk) continue
              if (typeof chunk !== 'string') {
                /* an activity chunk is what the model is doing right now while
                   nothing visible streams (#281) — show it on the status line
                   beside the dots, exactly like a tool's working label; never a
                   chat message. speak's finally clears it with the rest. */
                if ('activity' in chunk) {
                  working(chunk.activity)
                  continue
                }
                /* the pages or papers the reply drew on (PLANNER 4): data on
                   the reply's message, shown as a sources row under it */
                if ('sources' in chunk) {
                  live.attachSources(chunk.sources)
                  continue
                }
                /* SEC 3: the turn searched — every row of it links only to the
                   pages its search returned */
                if ('linkable' in chunk) {
                  const patched = live.attachLinkable(chunk.linkable)
                  /* set by the executor's markSearched, mid-turn */
                  const links = turnLinks as TurnLinks | null
                  const posted = links?.rows ?? []
                  if (links) links.urls = chunk.linkable
                  if (posted.length)
                    set((st) => ({
                      chat: st.chat.map((m) =>
                        posted.includes(m.id) ? { ...m, linkable: chunk.linkable } : m
                      ),
                    }))
                  const rows = [...patched, ...get().chat.filter((m) => posted.includes(m.id))]
                  if (rows.length) persistChat(rows)
                  continue
                }
                /* a reasoning chunk is the pre-action plan, not reply text — pin
                   it to the message (it renders as a collapsible note) and keep
                   going. It arrives BEFORE the first tool/text, so the snapshot
                   is on the record ahead of any mutation (#166). */
                live.attachReasoning(chunk.reasoning)
                continue
              }
              live.append(chunk)
            }
            if (live.msgId) {
              const final = get().chat.find((m) => m.id === live.msgId)
              if (final && !final.body.trim())
                set((s) => ({ chat: s.chat.filter((m) => m.id !== live.msgId) }))
              /* #325: a repeated apology tail is dropped — one acknowledgment
                 stands for the turn (the catch path stays as-is: an error is not
                 the flail, and a hiccuped turn keeps whatever streamed) */ else if (
                final &&
                !coalesceApology(final)
              ) {
                persistChat([final])
                /* streamed replies bypass post() — feed the sense directly,
                   same brain-on gate as post() */
                if (brainOn()) chatToBrain(final, dayKey(new Date(get().nowMs)))
              }
            }
            if (failed.length && adapter.id === 'rules') {
              /* an upstream adapter threw and we've landed on the rules floor.
                 Tell the truth about WHY, per class (#153) — the fixes live in
                 different places: a rejected key (401/403) or unknown model
                 (404) is PERMANENT and points at Settings; a refused request
                 (400/422) is the model saying no — for a local model, usually
                 one that can't run tools; busy is transient. Only the LOCAL
                 busy line claims a retry, because only the local adapter
                 retries (the SDK's backoff) — remote fails fast to this floor
                 by design (#156), so its copy never claims a retry that didn't
                 happen. A dropped reply (2xx, then the connection broke) claims
                 none on either side: the SDK never retries a started stream.
                 When the floor was out (task 144, m8), its reload line is the
                 turn's answer and the note says the model's part alone. */
              const local = failed.includes('ollama')
              const kind = classifyFailure(lastModelErr)
              /* a transport that knows the fixing step says it itself (ACCESS:
                 not installed, signed out, usage limit) — its ready line wins */
              const own = mewNoteOf(lastModelErr)
              /* task 95 (D-M1): when the floor acted, the change is done, and the
                 line says so by name. A transport's own line says only its fixing
                 step: asked to send the message again, the owner would have the
                 floor act on it a second time (a relative move twice, a capture
                 doubled). */
              const done = acted ? changedSince(turnMark) : []
              const handled =
                own && acted
                  ? `(${own}. I handled this one myself, and ${done.length ? `it's done: ${joinHuman(done)}` : `what's above stands`}.)`
                  : null
              post([
                mewMsg(
                  floorOut()
                    ? modelOutLine(own, kind, local)
                    : own
                      ? (handled ?? `(${own} — I handled this one myself.)`)
                      : kind === 'auth'
                        ? `(your API key was rejected — open Settings to check it. I handled this one myself.)`
                        : kind === 'model'
                          ? `(that model was out of reach — check the model name in Settings. I handled this myself.)`
                          : kind === 'rejected'
                            ? `(the model rejected that request — I handled this myself.)`
                            : kind === 'busy'
                              ? local
                                ? `(the local model was busy — I retried, then handled it myself.)`
                                : `(the model was busy — I handled this one myself.)`
                              : kind === 'dropped'
                                ? `(the connection to the model hiccuped — I handled this one myself.)`
                                : `(the model was out of reach just now — I handled this myself.)`
                ),
              ])
            }
            return
          } catch (err) {
            if (live.msgId) {
              const final = get().chat.find((m) => m.id === live.msgId)
              if (final?.body.trim()) {
                persistChat([final])
                /* streamed replies bypass post() — feed the sense directly,
                   same brain-on gate as post() */
                if (brainOn()) chatToBrain(final, dayKey(new Date(get().nowMs)))
              } else if (final) set((s) => ({ chat: s.chat.filter((m) => m.id !== live.msgId) }))
            }
            if (abort.signal.aborted) {
              /* the user pressed stop — a clean end, not a failure. Whatever
                 streamed or committed stays; never retry, never fall to the
                 rules floor (#117). The signal is the truth here, not the error
                 type, so a stop reads the same however the stream rejected. */
              post([mewMsg(`(stopped — what's above stands.)`)])
              return
            }
            if (acted || spoke || live.buffer.trim()) {
              /* the week already changed (or MEW already spoke — including a
                 row a tool card closed, #282) — finish honestly, don't replay.
                 A transport that knows why the turn ended says so in its own
                 line (SEC 6: the plan signed out between two steps). */
              const own = mewNoteOf(err)
              post([
                mewMsg(
                  own
                    ? `(${own}. Everything above did go through.)`
                    : `(The connection hiccuped mid-thought — everything above did go through.)`
                ),
              ])
              return
            }
            /* surface WHY (never swallow): the failed adapter's error drives
               the honest per-class fallback copy above (#153, local included —
               a 404'd model tag or a tool-less local model must not read as
               "busy"), and every non-rules failure is logged so a key/model/
               network cause is diagnosable in devtools. A transport's own
               owner-facing line (mewNote: sign in, install, choose a model) is
               a handled outcome, so it logs at info. */
            if (adapter.id !== 'rules') lastModelErr = err
            if (adapter.id !== 'rules')
              (mewNoteOf(err) ? log.info : log.error)('model/adapter', { adapter: adapter.id }, err)
            failed.push(adapter.id)
          }
        }
      } finally {
        /* the turn is over (success, hiccup, or stop): flip the gate, then drain
           the parked nudges so nothing fired mid-stream is lost (#115). Order
           matters — flushPendingNudges posts straight to chat only with the
           gate already down. Drop this turn's cancel handle so a later
           stopSpeaking() can't abort the next turn (#117). */
        set({ thinking: false, workingStatus: null })
        turnInFlight = false
        const links = turnLinks as TurnLinks | null // set by the executor, mid-turn
        turnLinks = null
        if (turnAbort === abort) turnAbort = null
        /* SEC 3 (B2): the turn's offers, one message straight under its reply,
           ahead of any nudge it held, and scrolled into view */
        if (heldOffers.length) {
          const offers = offerMsg(heldOffers)
          offeredOn.set(offers.id, weekMark())
          heldOffers = []
          post([links ? { ...offers, linkable: links.urls } : offers])
          set({ scrollToMsgId: offers.id })
        }
        flushPendingNudges()
        /* callers waiting on whenTurnSettles re-check after this tick's queued
           send (#280, below) has had its chance to start the next turn */
        if (settleWaiters.length) {
          const waiting = settleWaiters
          settleWaiters = []
          setTimeout(() => waiting.forEach((check) => check()), 0)
        }
        /* #280 — a message queued mid-turn sends as its own next turn. Every
           settle path (success, hiccup, stop) passes through this finally
           exactly once, so exactly-once falls out — and plain stop with a
           queued message IS stop-and-send, with the stop note already posted
           above. Take the value and null the slot BEFORE invoking (the next
           turn must start with an empty queue), then queueMicrotask so this
           turn fully unwinds before the fresh speak begins. */
        const queued = get().queuedSpeak
        if (queued != null) {
          set({ queuedSpeak: null })
          queueMicrotask(() => void get().speak(queued))
        }
      }
    },

    send(text: string) {
      const trimmed = text.trim()
      if (!trimmed) return // Enter on an empty draft stays a no-op
      if (!turnInFlight) {
        set({ promptDraft: '' })
        void get().speak(trimmed)
        return
      }
      /* mid-turn: park it (merging a second thought into the slot), one
         atomic set so the draft never lingers a render behind the queue */
      set((s) => ({
        queuedSpeak: s.queuedSpeak != null ? `${s.queuedSpeak}\n${trimmed}` : trimmed,
        promptDraft: '',
      }))
    },

    cancelQueuedSpeak() {
      const queued = get().queuedSpeak
      if (queued == null) return
      /* restore into the draft; anything typed since queueing stays, below it
         (same order the merge rule would have sent) — never lose a thought */
      set((s) => ({
        queuedSpeak: null,
        promptDraft: s.promptDraft.trim() ? `${queued}\n${s.promptDraft}` : queued,
      }))
    },

    stopSpeaking() {
      /* abort the live turn; speak's catch sees signal.aborted, keeps whatever
         streamed or committed, and ends cleanly without a fallback. No turn in
         flight → nothing to stop. The finally clears turnAbort, so a second
         press is a harmless no-op. */
      turnAbort?.abort()
    },

    noteReferent(blockId: string) {
      /* a tap on a block's detail card makes it the conversational "it" (#320)
         — the same slot the executors set when they act, so tap-then-"move it
         earlier" lands here. Ignore an unknown id (a stale card). */
      if (get().blocks.some((b) => b.id === blockId)) noteReferentId(blockId)
    },

    toggleComplete(blockId: string) {
      const s = get()
      const target = s.blocks.find((b) => b.id === blockId)
      if (!target) return
      /* task 88: a tap's completion (the dock, a nudge's Done, the checkbox)
         is a change "undo that" takes back, as a typed one is; the chat's own
         path takes its snapshot in the executor's wrapper */
      const tap = !chatCompletion
      if (target.status === 'done') {
        /* a misclick undo: the completion event leaves too, on disk as well */
        if (tap) snapshotForUndo()
        reopenDone(target)
        if (tap) markUndoLeft()
        return
      }
      if (target.status !== 'open') return
      if (tap) snapshotForUndo()
      const nowMs = nowFn()
      setBlocks(week.complete(s.blocks, blockId, nowMs))
      ingestBlockEvent(target, 'completed', minOfDay(new Date(nowMs)), nowMs)
      logMemory({
        kind: 'completed',
        dayKey: target.dayKey,
        tag: target.tag,
        plannedMin: week.duration(target),
        deep: week.isDeep(target),
        title: target.title,
        startMin: target.startMin,
        endMin: target.endMin,
        ...(target.attention ? { attention: target.attention } : {}), // #327 detection fuel
        blockId: target.id,
        ts: nowMs,
      })
      set({ celebratePulse: nowMs })
      const done = { ...target, status: 'done' as const, completedAt: nowMs }
      fireEventNudges({ justCompleted: done })
      if (tap) markUndoLeft()
    },

    reopenBlock(blockId: string) {
      const target = get().blocks.find((b) => b.id === blockId)
      if (!target || target.status !== 'done') return
      snapshotForUndo()
      reopenDone(target)
      markUndoLeft()
      noteReferentId(target.id)
      post([mewMsg(reopenedLine(target))])
    },

    removeBlock(blockId: string) {
      /* the block-card remove affordance (#334): the card confirmed already; this
         is the same door the chat proposal's "remove it" chip runs, so a done
         block's completion event drops with it and the whole thing is undoable. */
      if (get().blocks.some((b) => b.id === blockId)) removeBlocksConfirmed([blockId])
    },

    async pickChoice(msgId: string, choiceId: string) {
      /* chips park while a turn is in flight — a pick mid-turn would start a
         concurrent speak racing the live stream. turnInFlight is the phase
         authority (same gate send() queues on, #280): `thinking` alone is too
         narrow — it flips off at the first streamed token while the turn
         keeps running. */
      if (turnInFlight) {
        /* SEC 3 (review 7): an offer tapped while a reply runs says so, and is
           made once that reply is done */
        const c = get()
          .chat.find((m) => m.id === msgId)
          ?.choices?.find((x) => x.id === choiceId)
        if (!c || !/^offer-(do|all|keep)-/.test(c.id)) return
        const wait = 'This reply is still going; your tap takes effect once it ends.'
        if (get().chat.at(-1)?.body !== wait) post([mewMsg(wait)])
        return whenTurnSettles().then(() => get().pickChoice(msgId, choiceId))
      }
      /* #96: a pick starts a turn, so its pick-time checks (#89) read the same
         synced clock the spoken reply will — right after midnight, before a
         tick, the check and the executor both say Wednesday */
      syncTurnClock()
      const s = get()
      const msg = s.chat.find((m) => m.id === msgId)
      const choice = msg?.choices?.find((c) => c.id === choiceId)
      if (!msg || !choice) return
      if (!choicesActive(s.chat, msg)) return // picked or superseded — inert by law
      if (choice.picked) return // a side chip taken once (task 100)
      if (takesSeat(choice.id)) {
        /* task 77 (H8): on the web a way back's tap works in the tab that
           holds its copy, and only there is the chip shown. There the tap
           is the owner's act, as "use MEW here" is: a tab that follows
           takes the seat first, then acts on the chip as it stands */
        if (!wayBackHere(msg, wayBackHeld()).choices?.some((c) => c.id === choiceId)) return
        if (following) {
          await get().takeOverHere()
          if (!seated()) return
        }
      }
      /* task 138: the named chip reads its blocks through the planner chunk.
         Its tap loads it first; while it stays out, the reload line, and the
         chip stays live, so the same tap works once it is in (rule 7) */
      /* a series clash's chip moves blocks through the same chunk: the same
         guard, so a chip kept across a restart and tapped before the chunk
         lands is still live once it does */
      /* task 170: a way back puts blocks back through the same chunk */
      if (
        (choice.id === REMOVE_NAMED ||
          choice.id.startsWith(SERIES_CLASH) ||
          choice.preview?.ghosts.some((g) => g.restores)) &&
        !dayPlanner
      ) {
        await loadDayPlanner()
        if (!dayPlanner) return post([mewMsg(plannerReload('the week'))])
        return get().pickChoice(msgId, choiceId)
      }
      /* MEMORY S6b: put back the copy from before the restore. The chip
         stays until the put-back's own import replaces chat, so a put-back
         cut off before then is finished by the next tap */
      if (choice.id.startsWith(PUT_BACK) || choice.id.startsWith(SET_ASIDE)) {
        const confirmed = choice.id.startsWith(SET_ASIDE)
        const id = choice.id.slice((confirmed ? SET_ASIDE : PUT_BACK).length)
        return putBack(msgId, id, confirmed).catch((err) =>
          log.warn('restore/put-back', { note: 'the chip stays for the next tap' }, err)
        )
      }
      if (choice.id.startsWith(BRING_BACK))
        return bringBack(msgId, choice.id.slice(BRING_BACK.length)).catch((err) =>
          log.warn('restore/bring-back', { note: 'the next tap tries again' }, err)
        )
      /* SEC 3 (task 115): a change a turn that read the web offered runs through
         MEW's tools. They arrive before the chip settles, so a tap whose load
         failed leaves the chip live, beside the line that a reload brings them */
      if (choice.appliesTool || choice.id.startsWith(OFFER_ALL)) {
        const tools = offerTools.ready() ?? (await offerTools.load())
        if (!tools) {
          /* B7: the line a refused tap already brought since the owner last
             wrote is still the answer: it comes back into view */
          const chat = get().chat
          const from = Math.max(
            chat.findIndex((m) => m.id === msgId),
            lastUserIndex(chat)
          )
          const said = chat.findLast((m, i) => i > from && m.body === NOT_LOADED.offer)
          if (said) return set({ scrollToMsgId: said.id })
          return get().noteNotLoaded(NOT_LOADED.offer)
        }
        if (turnInFlight) return get().pickChoice(msgId, choiceId)
        return tools.tapOffer(offerHost, msgId, choiceId)
      }
      /* PERF 8 (lazy-load rule 3): a drop chip's guard and the recheck of a
         chip picked on a later day read the reply with the keyless floor's
         grammar, so the tap waits for the floor's one loader, which hydrate
         started. While it stays out, the reload line, and the chip stays live,
         so the same tap works once it is in (rule 7; task 138's guard) */
      const readsGrammar =
        choice.id.startsWith('drop-') || dayKey(new Date(msg.ts)) !== dayKey(new Date(s.nowMs))
      /* task 185: "send them too" runs in the sample chunk, so it loads
         before the chip is spent the same way (a later day's tap needs both,
         one at a time) */
      const needs =
        (readsGrammar && !keyless.ready() && keyless) ||
        (choice.id === SAMPLE_SEND && !sampleChunk.ready() && sampleChunk)
      if (needs) {
        await needs.load()
        if (!needs.ready()) return get().noteNotLoaded(NOT_LOADED.keylessTap)
        return get().pickChoice(msgId, choiceId)
      }
      set((st) => ({
        chat: st.chat.map((m) =>
          m.id === msgId
            ? {
                ...m,
                choices: m.choices!.map((c) => (c.id === choiceId ? { ...c, picked: true } : c)),
              }
            : m
        ),
      }))
      const updated = get().chat.find((m) => m.id === msgId)
      if (updated) persistChat([updated]) // delta putChat, same as resolveNudge
      /* SEC 3 (task 115): keeping things as they are changes nothing */
      if (choice.id.startsWith(OFFER_KEEP)) {
        post([
          mewMsg(
            msg.choices!.some((c) => c.appliesTool && c.picked)
              ? 'The rest stays as it is.'
              : 'Everything stays as it is.'
          ),
        ])
        return
      }
      if (choice.id.startsWith(SERIES_CLASH)) {
        post([mewMsg(moveSeriesClash(choice.id.slice(SERIES_CLASH.length)))])
        return
      }
      if (choice.id.startsWith(SERIES_ONE)) {
        post([mewMsg(keepOneOfSeries(choice.id.slice(SERIES_ONE.length)))])
        return
      }
      if (choice.id === REMOVE_NAMED) return removeNamed(choice)
      /* task 78 (M10): an adoption's own way back, whatever the owner's undo holds */
      if (choice.id === ADOPT_BACK) {
        post([
          mewMsg(
            adoptionBack?.msgId === msg.id
              ? undoAdoption()
              : 'That way back was for your rules as they stood then, so they stay as they are now.'
          ),
        ])
        return
      }
      /* task 185: the sample history goes to the brain too, as the owner's */
      if (choice.id === SAMPLE_SEND) {
        const { rows, settings, line } = sampleChunk.ready()!.sendAll(get())
        swapRows(rows)
        set({ settings })
        persistMemory(rows)
        persistSettings(settings)
        post([mewMsg(line)])
        return
      }
      /* task 103 R3: the life pass's way back */
      if (choice.id === LIFE_BACK) {
        putLifeBack(new Set(choice.preview?.touches?.map((t) => t.blockId) ?? []))
        return
      }
      /* MEMORY S6: the answer to the once-only ask about your own gbrain */
      if (choice.id === BRAIN_RECORDS_YES || choice.id === BRAIN_RECORDS_HERE) {
        const yes = choice.id === BRAIN_RECORDS_YES
        get().updateSettings({ brainRecords: yes })
        const answer = mewMsg(
          yes
            ? 'Done: your brain keeps my memory from now on, and every change is saved here first.'
            : 'Done: my memory stays on this device. Switch it to your brain anytime in Settings.'
        )
        yesLine = yes ? answer.id : null
        post([answer])
        return
      }
      /* a drift drop chip (#12) re-runs its exactness guard with the pick's own
         clock: "remove the Groceries today at 14:00", offered Tuesday and picked
         after midnight, means Wednesday's Groceries now. It speaks only while it
         still singles out the block it was offered for; otherwise the chip is
         spent, MEW names that block, and everything stays as it is. */
      if (choice.id.startsWith('drop-')) {
        const id = choice.id.slice('drop-'.length)
        const now = new Date(s.nowMs)
        const todayKey = dayKey(now)
        if (!dropReplySinglesOut(s.blocks, choice.reply, now, todayKey, id)) {
          const b = s.blocks.find((x) => x.id === id)
          const word = b ? dayWord(b.dayKey, todayKey) : null
          const whose = !b
            ? ''
            : word === 'today' || word === 'tomorrow'
              ? `${word}'s `
              : `${fmtDowLong(b.dayKey)}'s `
          const name = b
            ? `${b.title.split('—')[0].trim()} at ${fmtTime(b.startMin)}`
            : choice.label.replace(/^drop /, '')
          post([mewMsg(`That choice was for ${whose}${name}, so everything stays as it is.`)])
          return
        }
      }
      /* PLANNER slice 6: keeping the proposed day is MEW's to confirm, in words
         that say the day stays as it is */
      /* task 100: the owner's day begins at the anchor's time */
      if (choice.id === 'day-start') {
        const m = choice.label.match(/(\d{1,2}):(\d\d)/)
        const hours = plannableOf(s.settings)
        const startMin = m ? +m[1] * 60 + +m[2] : hours.startMin
        /* the proposal's shapes stay live (the chip alone leaves the message),
           and "undo that" puts the start back (round of #298, check 2) */
        if (startMin < hours.startMin) {
          snapshotForUndo()
          preMutationSnapshot!.startMin = hours.startMin
          preMutationSnapshot!.chipsFrom = { msgId: msg.id, chipId: choice.id }
          get().updateSettings({ plannableHours: { ...hours, startMin } })
          markUndoLeft()
        }
        post([
          mewMsg(
            `Your day now begins at ${fmtTime(Math.min(startMin, hours.startMin))}. Settings, under Plannable day, holds your hours${startMin < hours.startMin ? `, and "undo that" puts ${fmtTime(hours.startMin)} back` : ''}.`
          ),
        ])
        return
      }
      if (choice.id === 'day-keep') {
        const todayKey = dayKey(new Date(s.nowMs))
        const word = dayName(dayOfChoices(msg.choices ?? [], todayKey), todayKey)
        post([
          mewMsg(`${Cap(word)} stays as it is; "propose ${word} again" brings the shapes back.`),
        ])
        return
      }
      /* task 105: the drift's way back puts the moved blocks back and says
         what they then share time with (a stale one falls to PLANNER 1c's
         line below) */
      if (
        (choice.id === DRIFT_BACK || choice.id === YIELD_BACK) &&
        choice.preview &&
        previewFresh(s.blocks, choice.preview, dayKey(new Date(s.nowMs)))
      ) {
        applyRestore(choice.preview, true)
        return
      }
      /* PLANNER slice 1 (design 1.5): an alternative MEW offered beside what it
         just did applies its own preview — the same block moves, one undo step,
         keyless — while the preview still describes the live week. Otherwise
         the reply speaks below, as every chip's does. */
      /* 4689: a room chip on a proposal places its one piece, and the rest
         of the shape waits while "use this day" is still on the card */
      const side: SidePiece | undefined = choice.id.startsWith(DAY_ROOM)
        ? { restWaits: (msg.choices ?? []).some((c) => c.id === 'day-use' && !c.picked) }
        : undefined
      if (
        choice.appliesPreview &&
        choice.preview &&
        previewFresh(s.blocks, choice.preview, dayKey(new Date(s.nowMs))) &&
        applyPreview(choice.preview, side)
      ) {
        if (choice.side && preMutationSnapshot)
          preMutationSnapshot.chipsFrom = { msgId: msg.id, chipId: choice.id }
        /* PLANNER slice 6: a shape tapped on the morning proposal leaves its
           other shapes one tap away, as "plan my day" does */
        const proposal = (msg.choices ?? []).some((c) => c.id === 'day-use')
        const others = (msg.choices ?? []).filter(
          (c) => DAY_SHAPE_CHIPS.has(c.id) && c.id !== choice.id
        )
        const was = new Set(s.blocks.map((b) => b.id))
        const applied = get().blocks.filter((b) => !was.has(b.id))
        if (proposal && DAY_SHAPE_CHIPS.has(choice.id) && others.length && applied.length) {
          const todayKey = dayKey(new Date(s.nowMs))
          const word = dayName(dayOfChoices(others, todayKey), todayKey)
          post([
            otherShapesMsg(
              word,
              todayKey,
              others,
              applied,
              (msg.choices ?? []).filter((c) => c.id === 'day-start')
            ),
          ])
        }
        return
      }
      /* PLANNER slice 6: a day chip offered today whose day changed since */
      if (
        choice.appliesPreview &&
        DAY_SHAPE_CHIPS.has(choice.id) &&
        dayKey(new Date(msg.ts)) === dayKey(new Date(s.nowMs))
      ) {
        await reofferDay(msg.choices ?? [], choice)
        return
      }
      /* PLANNER 1c: a way back that restores blocks exactly speaks for the week
         it was offered on; once those blocks have changed, the week stays as it
         is. The line names "undo that" only while an undo would act (it takes
         back the newest change, once); otherwise it offers the direct move */
      if (choice.appliesPreview && choice.preview?.ghosts.some((g) => g.restores)) {
        const back = undoWouldAct()
          ? `"undo that" takes back the newest change; for anything older, name what to put back and I'll move it directly.`
          : `Name what to put back and I'll move it directly.`
        post([
          mewMsg(
            `That way back was for the week as it stood then, and those blocks have changed since, so everything stays as it is. ${back}`
          ),
        ])
        return
      }
      /* #94: every chip's reply speaks in the pick's day words. Picked on a later
         calendar day than it was offered, a chip acts only while its reply still
         reaches the same blocks on the same absolute day and time ("to thursday"
         still does; "to tomorrow" moved a day). Otherwise the chip is spent, MEW
         says when it was offered, and everything stays as it is. */
      const offeredAt = new Date(msg.ts)
      const pickedAt = new Date(s.nowMs)
      /* PERF 8: the floor is in here, the guard above waited for it */
      if (
        dayKey(offeredAt) !== dayKey(pickedAt) &&
        !keyless.ready()?.chipStillMeans(s.blocks, choice.reply, offeredAt, pickedAt)
      ) {
        post([
          mewMsg(
            `That choice was offered on ${fmtDowLong(dayKey(offeredAt))} ("${choice.label}"), so everything stays as it is.`
          ),
        ])
        return
      }
      /* VIEW 5: what a chip draws is what its tap does, with a key and
         without. A chip whose picture shows ghosts or touches, while it still
         describes the live week, speaks its reply on the rules floor: the
         reading the picture was drawn from (domain/replyPreview.ts), the one
         a keyless MEW acts on. The model reads every other reply. */
      const p = choice.preview
      const drawn =
        !!p &&
        (p.ghosts.length > 0 || !!p.touches?.length) &&
        previewFresh(get().blocks, p, dayKey(new Date(get().nowMs)))
      /* PERF 8 (B2): the keyless floor reads the chip's reply with no model on
         the chain, and for a drawn chip with one (above). While its chunk
         stays out, the tap is handed back: the chip stays ready for the same
         tap once the floor is in, and the reload line says so (rule 7) */
      if (!keyless.ready() && (keylessChain() || drawn)) {
        await keyless.load()
        if (!keyless.ready()) {
          set((st) => ({
            chat: st.chat.map((m) =>
              m.id === msgId
                ? {
                    ...m,
                    choices: m.choices!.map((c) =>
                      c.id === choiceId ? { ...c, picked: undefined } : c
                    ),
                  }
                : m
            ),
          }))
          const back = get().chat.find((m) => m.id === msgId)
          if (back) persistChat([back])
          return get().noteNotLoaded(NOT_LOADED.keylessTap)
        }
      }
      /* the pick IS the user's next message — the normal turn does the rest */
      restTap = choice.id.startsWith(LINE_REST)
      try {
        await get().speak(choice.reply, drawn ? { floor: true } : undefined)
      } finally {
        restTap = false
      }
      /* task 105 (round 1): keeping a drag's drop brings its overlap's choices */
      if (choice.id.startsWith(DRAG_KEEP)) offerKeptDropOverlap(choice.id.slice(DRAG_KEEP.length))
    },

    pickScenario(msgId: string, scenarioId: string) {
      const s = get()
      /* the same phase gate as pickChoice (#254/#280): a pick mid-turn would
         mutate the week under a live stream. turnInFlight is the authority —
         `thinking` alone flips off at the first streamed token. */
      if (turnInFlight) return
      const msg = s.chat.find((m) => m.id === msgId)
      const scenario = msg?.scenarios?.find((x) => x.id === scenarioId)
      if (!msg || !scenario) return
      if (!scenariosActive(s.chat, msg)) return // picked or superseded — inert by law

      const now = new Date(s.nowMs)
      const todayKey = dayKey(now)
      /* the staleness gate — at pick time, never at render: the quote must be
         appliable exactly as previewed. Same day zero (dayOffsets count from
         the scenario's todayKey), no today-place already behind the clock, and
         every place still conflict-free against the LIVE week. */
      const fresh =
        scenario.todayKey === todayKey &&
        !scenario.places.some((p) => p.dayOffset === 0 && p.startMin < minOfDay(now)) &&
        validateScenario(s.blocks, scenario)
      if (!fresh) {
        /* refuse kindly — never a lying apply — then offer the same shapes a
           fresh look at the week as it stands. Proposing mutates nothing, so
           the re-offer is safe outside a turn (the rescue-offer precedent);
           a fall-through line (one shape, nothing fits) posts as prose. */
        post([mewMsg('the week moved under this plan — want a fresh look?')])
        const offer = execProposeScenarios(
          {
            prompt: '',
            tasks: scenario.places.map((p) => ({
              title: p.title,
              tag: p.tag,
              durationMin: p.durationMin,
              ...(p.due != null ? { due: p.due } : {}),
              ...(p.durationStated ? { durationStated: true } : {}), // #81
            })),
          },
          true // #81: a re-quote of the stored lengths
        )
        if (!offer.startsWith(CHOICES_POSTED)) post([mewMsg(offer)])
        return
      }

      /* settle the cards first (picked persists with the message, so the
         picker rehydrates settled), then apply the STORED places byte-exactly
         through the plan executor — the same door plan_blocks uses, receipt
         card included. Deterministic invocation of the stored quote; never a
         second derivation (#102). */
      set((st) => ({
        chat: st.chat.map((m) =>
          m.id === msgId
            ? {
                ...m,
                scenarios: m.scenarios!.map((x) =>
                  x.id === scenarioId ? { ...x, picked: true } : x
                ),
              }
            : m
        ),
      }))
      const updated = get().chat.find((m) => m.id === msgId)
      if (updated) persistChat([updated]) // delta putChat, same as pickChoice
      snapshotForUndo() // "undo that" must reach the applied plan (#162)
      try {
        const line = runChange('plan', { places: scenario.places, frees: [] }, () =>
          execPlan({ places: scenario.places, frees: [] })
        )
        post([mewMsg(line)])
      } catch (err) {
        /* runToolWithCard already settled the receipt card 'error' with its
           kind note — the card speaks for the step; keep the raw cause
           diagnosable and the pick handler quiet. */
        log.error('pickScenario/plan', {}, err)
      }
    },

    proposeScaffold(targetWeekKey?: string): boolean {
      const s = get()
      const now = new Date(s.nowMs)
      const todayKey = dayKey(now)
      /* default target = the coming week: "rough out NEXT week the way your weeks
         usually go." A caller may name any week. */
      const target = targetWeekKey ?? comingWeekKey(now)
      /* the whole draft is one pure, keyless call — confirmed rules + their
         recurrences + learned bands, laid around what already sits in the week
         (external events included). Nothing here mutates the week. */
      const specs = weekScaffold(livedMemory(s), s.blocks, target, now, plannableOf(s.settings))
      /* dayOffsets count from todayKey (the scenario contract); drop any place
         already behind us (a mid-week look at the current week), so a preview is
         always appliable and never lands in the past. */
      const dayOffsetOf = (key: string): number =>
        Math.round((fromDayKey(key).getTime() - fromDayKey(todayKey).getTime()) / 86_400_000)
      const places: ScenarioPlace[] = specs
        .filter((p) => p.dayKey >= todayKey && p.startMin != null && p.endMin != null)
        .map((p) => ({
          title: p.title,
          tag: p.tag,
          dayOffset: dayOffsetOf(p.dayKey),
          startMin: p.startMin!,
          durationMin: p.endMin! - p.startMin!,
          ...(p.due != null ? { due: p.due } : {}),
        }))
      if (!places.length) {
        /* honest empty: no learned shape yet (the data floor), or the week
           already holds it — an "I don't know your week" than a guessed week
           (the sustenance/review pattern: checked once, no theater). */
        post([
          mewMsg(
            "I don't know your week yet — once I've picked up a few of your rhythms, I'll rough one out for you to tweak."
          ),
        ])
        return false
      }
      const dayLoad: Record<string, number> = {}
      for (const p of places) {
        const key = addDaysKey(todayKey, p.dayOffset)
        dayLoad[key] = (dayLoad[key] ?? 0) + p.durationMin
      }
      const n = places.length
      const scenario: StoredScenario = {
        id: uid(),
        name: 'your usual week',
        line: `${spell(n)} block${n === 1 ? '' : 's'} the way your weeks usually go — laid around what's already there`,
        todayKey,
        places,
        dayLoad,
      }
      /* the same post-time gate the picker uses (#293): every stored place still
         lands conflict-free against the LIVE week. weekScaffold already fits
         around it, so this is belt-and-braces — a moved week just re-offers. */
      if (!validateScenario(s.blocks, scenario)) {
        post([mewMsg('your week is already shaped — nothing to rough out right now.')])
        return false
      }
      /* one picker message — chat-only data, exactly like propose_scenarios.
         Accept (pick) places it through the executor; tell them anything to
         change flows as an ordinary turn; leaving it settles like any offer.
         NOTHING commits here. */
      post([
        scenariosMsg(
          "here's next week, roughed out your usual way — accept it, tell me what to change, or leave it for now.",
          [scenario]
        ),
      ])
      return true
    },

    nudgeAction(msgId: string, actionId: string) {
      const s = get()
      const msg = s.chat.find((m) => m.id === msgId)
      /* task 88 browser walk, finding A, as ruled: an offer a Done made, tapped once its block is open
         again (on the toast too, after the chat settled it), says whose it
         was and leaves the week as it is */
      const doneId = msg?.nudgeType && DONE_OFFERS.has(msg.nudgeType) ? msg.payload?.doneId : null
      const reopened = doneId == null ? undefined : s.blocks.find((b) => b.id === String(doneId))
      if (
        msg &&
        reopened &&
        reopened.status !== 'done' &&
        (!msg.resolved || msg.resolved.startsWith(DONE_OFFER_SETTLED))
      ) {
        const base = baseOf(reopened.title)
        if (!msg.resolved) retireDoneOffers(reopened)
        post([
          mewMsg(
            `That offer was for when ${base} was done; ${base} is open again, so everything stays as it is.`
          ),
        ])
        return
      }
      if (!msg || msg.resolved || !msg.nudgeType) return
      const label = msg.actions?.find((a) => a.id === actionId)?.label ?? actionId
      const now = new Date(s.nowMs)
      const todayKey = dayKey(now)
      const payload = msg.payload ?? {}

      const accept = () => logOutcome(msg.nudgeType!, 'accepted')
      const decline = () => logOutcome(msg.nudgeType!, 'declined')

      /* PERF 6: the restore offer's "bring it back" and "try again now" read
         the file through the desktop side, so the tap asks for it first and
         then goes on. When it does not arrive, MEW has not tried the file:
         the offer stays open as it is and the reload line says what brings
         it. "start fresh" keeps the file whatever the disk answers, and its
         line says so, so it goes ahead */
      if (msg.nudgeType === 'restore' && actionId !== 'decline' && !desktopShellLoaded())
        return desktopShellReady().then((ok) =>
          ok ? get().nudgeAction(msgId, actionId) : get().noteNotLoaded(NOT_LOADED.desktop)
        )
      /* PERF 16: the offer's answers ride their own chunk (state/backupCare).
         A tap before it is in waits for that one load and goes on through
         here, so taps made during the load act once: the first answers the
         offer, and the rest find it answered. When it does not arrive,
         nothing is tried: the offer stays open as it is, and the reload line
         says what brings it */
      if (msg.nudgeType === 'restore' && !backupCare.ready())
        return backupCare
          .load()
          .then((care) =>
            care ? get().nudgeAction(msgId, actionId) : get().noteNotLoaded(NOT_LOADED.backupCare)
          )
      let answered: Promise<void> | undefined

      /* the two notification quick-actions (#305), routed through the doors the
         checkbox and a move already use — never a second mutation path, so a
         toast-done logs the completed event exactly like the card. Handled for
         ANY nudge type: the pair is uniform, never per-type. A block that
         completed or moved between mirror and tap resolves quietly, no error. */
      if (actionId === 'done' || actionId === 'snooze15') {
        const id = typeof payload.blockId === 'string' ? payload.blockId : ''
        const target = s.blocks.find((b) => b.id === id)
        /* task 88: a Done kept from before its block started completes
           nothing: the chip settles, and the block waits for its moment */
        const early = actionId === 'done' && target && !blockStarted(target, new Date(s.nowMs))
        if (early && target.status === 'open' && !target.external) {
          /* task 88 review Y4: the chip settles with words that say so, and
             MEW says it in the chat, in place of a tick on Done */
          const todayKey = dayKey(new Date(s.nowMs))
          const word = dayWord(target.dayKey, todayKey)
          const day =
            target.dayKey === todayKey
              ? ''
              : word === 'tomorrow'
                ? ' tomorrow'
                : word
                  ? ` ${fmtDowLong(target.dayKey)}`
                  : ` on ${fmtShortDate(target.dayKey)}`
          const starts = `${baseOf(target.title)} starts${day} at ${fmtTime(target.startMin)}`
          resolveNudge(msgId, starts)
          post([
            mewMsg(
              `${starts}, so it stays open; its checkbox marks it done whenever you finish it.`
            ),
          ])
          return
        }
        if (target && target.status === 'open' && !target.external) {
          if (actionId === 'done') {
            get().toggleComplete(target.id) // the checkbox's path: a mew, event logged, celebrated
          } else {
            /* +15: the same week.move the other move-nudges use; it rides the
               next sync run (tick's 5-min gate pushes the new time out) */
            setBlocks(week.move(s.blocks, target.id, target.dayKey, target.startMin + 15))
            post([
              mewMsg(
                `Moved — ${target.title.split('—')[0].trim()} now starts ${fmtTime(target.startMin + 15)}.`
              ),
            ])
          }
          accept()
        }
        resolveNudge(msgId, label)
        return
      }

      /* done-block removal confirm (#334): the explicit-delete cage-lift. One tap
         removes the named mew(s) through removeBlocksConfirmed (the block card's
         path too) — deterministic, so it deletes exactly the confirmed block(s)
         and their completion events, undoable; "keep" just closes the offer. */
      if (msg.nudgeType === 'remove-done') {
        if (actionId === 'keep-done') {
          resolveNudge(msgId, label)
          return
        }
        if (actionId.startsWith('rm-done:')) {
          const which = actionId.slice('rm-done:'.length)
          const listed = typeof payload.doneIds === 'string' ? payload.doneIds.split(',') : []
          const ids = which === 'all' ? listed : [which]
          removeBlocksConfirmed(ids)
          resolveNudge(msgId, label)
          return
        }
      }

      switch (`${msg.nudgeType}:${actionId}`) {
        case 'learn-offer:confirm': {
          /* PLANNER slice 8: a priority or an "X after Y" offer keeps an
             observed standing rule, one undo step, and the receipt says how
             to let it go */
          if (typeof payload.pref === 'string') {
            const pref = parseObservedPref(payload.pref)
            if (pref) confirmObserved(pref)
            resolveNudge(msgId, label)
            break
          }
          /* confirm = "remember this" (tools-only law: the confirm stores a
             pref, placement stays the executor's). The rule lands in the
             append-only memory — the always-on floor, survives restart — and
             ingests to gbrain when on, so #328's resolver applies it silently
             forever. Deterministic here, so keyless confirms identically. */
          const rule = parseLearnedRule(typeof payload.rule === 'string' ? payload.rule : '')
          if (rule) {
            /* #182: the same tap from the chat rather than the console, so it
               gets the same snapshot — a chip is an action too. The snapshot
               sits inside the `if`, so a chip carrying an unparseable rule
               changes nothing and spends no undo slot. */
            snapshotForUndo()
            logMemory({ kind: 'learned_rule', dayKey: todayKey, rule })
            if (brainOn() && !brainRecordsOn()) void mirrorOff(...ruleOff(rule))
            post([mewMsg("Got it — I'll just do that from now on.")])
            markUndoLeft()
          }
          resolveNudge(msgId, 'yes, always')
          break
        }
        case 'learn-offer:dismiss': {
          /* dismiss = "not a rule": a persisted dismissal so this pattern is
             never offered again (detectTaskRules skips it). No week change. */
          const match = typeof payload.match === 'string' ? payload.match : ''
          if (match) {
            /* #182: as above — and an empty match writes nothing, so it must not
               take a snapshot either. */
            snapshotForUndo()
            logMemory({ kind: 'dismissed_rule', dayKey: todayKey, rule: { match } })
            /* PLANNER 8 round 3: a planner offer set aside says what happens
               next, and where the offer comes back from */
            const pref = typeof payload.pref === 'string' ? parseObservedPref(payload.pref) : null
            if (pref) post([mewMsg(planDismissLine(pref))])
            markUndoLeft()
          }
          resolveNudge(msgId, label)
          break
        }
        case 'inbox-offer:place': {
          /* the owner CONFIRMED the slot → the executor places it (placeFromInbox
             → placeCaptureAt, the one mutation path), sized by the offered
             duration. gbrain never reaches here on its own — only a confirm, so
             nothing is ever auto-scheduled (human-in-the-loop). */
          const capId = String(payload.captureId)
          const cap = s.captures.find((c) => c.id === capId)
          if (cap && cap.status === 'open') {
            get().placeFromInbox(capId, {
              dayKey: String(payload.dayKey),
              startMin: Number(payload.startMin),
              durationMin: payload.durationMin != null ? Number(payload.durationMin) : undefined,
            })
          }
          accept()
          break
        }
        case 'inbox-offer:notnow': {
          /* "not now" keeps the item WAITING and dedupes today's offer — the
             intent is never lost, never re-nagged the same day. */
          get().dismissInboxOffer(String(payload.captureId))
          decline()
          break
        }
        case 'drift:still': {
          set({ lastActivityMs: nowFn() })
          accept()
          break
        }
        case 'drift:move': {
          const id = String(payload.blockId)
          const target = s.blocks.find((b) => b.id === id)
          if (target) {
            const without = s.blocks.filter((b) => b.id !== id)
            const { endMin: planEnd } = plannableOf(s.settings) // #22
            const todaySlot = week.findFreeSlot(
              without,
              todayKey,
              week.duration(target),
              minOfDay(now) + 15,
              planEnd
            )
            const slot =
              todaySlot ??
              week.findFreeSlot(
                without,
                addDaysKey(todayKey, 1),
                week.duration(target),
                9 * 60,
                planEnd
              )
            if (slot) {
              const toKey = todaySlot ? todayKey : addDaysKey(todayKey, 1)
              setBlocks(week.move(s.blocks, id, toKey, slot.startMin))
              post([
                mewMsg(
                  `Moved — it lives ${toKey === todayKey ? 'later today' : 'tomorrow'} at ${fmtTime(slot.startMin)}.`
                ),
              ])
            }
          }
          accept()
          break
        }
        case 'drift:guard':
        case 'guard:guard': {
          const id = String(payload.blockId)
          const target = s.blocks.find((b) => b.id === id)
          if (target) {
            set({ guardUntilMin: target.endMin, guardDayKey: todayKey })
            post([
              mewMsg(`Guarded until ${fmtTime(target.endMin)} — nothing non-urgent gets through.`),
            ])
          }
          accept()
          break
        }
        case 'guard:notnow':
          decline()
          break
        case 'post-buffer:buffer': {
          const srcId = payload.blockId ? String(payload.blockId) : null
          const src = srcId ? s.blocks.find((b) => b.id === srcId) : null
          const today = dayKey(new Date(s.nowMs))
          const start = Math.ceil(minOfDay(new Date(s.nowMs)) / 5) * 5
          const placed = week.place(s.blocks, {
            title: `${src ? src.title.split('—')[0].trim() + ' — ' : ''}review & notes`,
            tag: 'work',
            dayKey: today,
            startMin: start,
            durationMin: 15,
            protected: true,
          })
          if (placed) {
            setBlocks([...s.blocks, placed])
            post([
              mewMsg(
                `Held — review & notes ${fmtTime(start)}–${fmtTime(start + 15)}. Capture it while it's warm.`
              ),
            ])
          }
          accept()
          break
        }
        case 'post-buffer:skip':
          decline()
          break
        case 'right-size:rightsize': {
          const heavyKey = String(payload.dayKey)
          const day = week
            .blocksForDay(s.blocks, heavyKey)
            .filter((b) => week.isDeep(b) && b.status === 'open')
            .sort((a, b) => week.duration(a) - week.duration(b))
          const candidate = day[0]
          if (candidate) {
            let moved = false
            for (let i = 1; i <= 6 && !moved; i++) {
              const toKey = addDaysKey(heavyKey, i)
              const slot = week.findFreeSlot(
                s.blocks,
                toKey,
                week.duration(candidate),
                9 * 60,
                plannableOf(s.settings).endMin // #22
              )
              if (slot) {
                setBlocks(week.move(s.blocks, candidate.id, toKey, slot.startMin))
                post([
                  mewMsg(
                    `Right-sized — ${candidate.title.split('—')[0].trim()} moved to ${fmtDowLong(toKey)} ${fmtTime(slot.startMin)}. ${fmtDowLong(heavyKey)} breathes again.`
                  ),
                ])
                moved = true
              }
            }
            if (!moved)
              post([mewMsg(`The week is tight everywhere — want to look at it together?`)])
          }
          accept()
          break
        }
        case 'right-size:keep':
          decline()
          break
        case 'close-loop:roll': {
          const id = String(payload.blockId)
          const toKey = String(payload.toDayKey)
          const toStart = Number(payload.toStartMin)
          const target = s.blocks.find((b) => b.id === id)
          /* the span the chip names, read at the tap: it may have gone by or
             been taken since the offer was made. Then nothing moves, and the
             carry-over is offered again at the next free time */
          const tapMin = minOfDay(new Date(s.nowMs))
          /* the owner's day end, as the engine reads it: today is searched until then */
          const eod = dayEndOf(s.blocks, todayKey, s.settings.quietHours.startMin)
          const slot =
            target && target.status === 'open'
              ? carrySlot(s.blocks, todayKey, tapMin, eod, target, toKey, toStart)
              : null
          if (
            target &&
            target.status === 'open' &&
            (slot?.toDayKey !== toKey || slot.toStartMin !== toStart)
          ) {
            const named = upFirst(`${slotDayWord(toKey, todayKey)} at ${fmtTime(toStart)}`)
            const dur = week.duration(target)
            const holder = week
              .conflictsWith(s.blocks, toKey, toStart, toStart + dur, target.id)
              .find((b) => !week.isAllDay(b))
            const gone =
              toKey < todayKey || (toKey === todayKey && toStart < tapMin)
                ? `${named} has gone by.`
                : `${named} holds ${holder ? holder.title.split('—')[0].trim() : 'something else'} now.`
            const title = target.title.split('—')[0].trim()
            const def = NUDGES.find((d) => d.id === 'close-loop')!
            post(
              slot
                ? [
                    mewMsg(`${gone} ${title} can take the next free time.`),
                    nudgeMsg({
                      type: 'close-loop',
                      label: def.label,
                      ...closeLoopOffer(target, slot, todayKey, tapMin >= eod),
                    }),
                  ]
                : [
                    mewMsg(
                      `${gone} ${tapMin < eod ? 'The rest of today and the next three days are' : 'The next three days are'} full, so ${title} stays open where it is.`
                    ),
                  ]
            )
            accept()
            break
          }
          if (target && target.status === 'open') {
            /* task 78: the carry-over is a change of its own, so "undo that"
               puts the block back where it was (#336's browser check) */
            snapshotForUndo()
            const { blocks } = week.roll(get().blocks, id, toKey, toStart)
            setBlocks(blocks)
            const evTs = nowFn() // one ts for the event and its brain offer
            ingestBlockEvent(target, 'rolled', minOfDay(new Date(evTs)), evTs)
            logMemory({
              kind: 'rolled',
              dayKey: target.dayKey,
              tag: target.tag,
              plannedMin: week.duration(target),
              deep: week.isDeep(target),
              title: target.title,
              startMin: target.startMin,
              endMin: target.endMin,
              ts: evTs,
            })
            /* the words of the moment of the tap: a tap the next morning holds
               it today, and the day is ahead rather than done; "tonight" once
               the owner's day has ended, as the offer reads it */
            const tonight = toKey > todayKey && tapMin >= eod
            post([
              mewMsg(
                `Held — ${target.title.split('—')[0].trim()} lives ${slotDayWord(toKey, todayKey)} at ${fmtTime(toStart)}.${tonight ? ' Let it go for tonight.' : ''}`
              ),
            ])
            markUndoLeft()
          }
          accept()
          break
        }
        case 'close-loop:leave':
          decline()
          break
        case 'when-where:placecap': {
          const capId = String(payload.captureId)
          const cap = s.captures.find((c) => c.id === capId)
          if (cap && cap.status === 'open') {
            placeCaptureAt(cap, String(payload.dayKey), Number(payload.startMin))
          }
          accept()
          break
        }
        case 'when-where:later':
          decline()
          break
        case 'protect-rest:keeprest': {
          const intruderId = payload.intruderId ? String(payload.intruderId) : null
          const intruder = intruderId ? s.blocks.find((b) => b.id === intruderId) : null
          if (intruder?.external) {
            /* someone else's meeting — not ours to move; the rest still stands */
            post([
              mewMsg(
                `Kept. I can't move their meeting, but the rest stays on your calendar — they see you as busy.`
              ),
            ])
            accept()
            break
          }
          if (intruder) {
            const fromMin =
              intruder.dayKey === dayKey(new Date(s.nowMs)) ? minOfDay(new Date(s.nowMs)) : 0
            const next = week.nextSlotAfter(s.blocks, intruder, fromMin)
            if (next) {
              setBlocks(week.move(s.blocks, intruder.id, next.dayKey, next.startMin))
              const dayLabel = next.dayKey === intruder.dayKey ? '' : ' tomorrow'
              post([
                mewMsg(
                  `Kept. ${intruder.title.split('—')[0].trim()} moved${dayLabel} to ${fmtTime(next.startMin)} — the rest stays yours.`
                ),
              ])
            } else {
              post([
                mewMsg(
                  `Kept — the rest stays. I couldn't find a later slot for ${intruder.title.split('—')[0].trim()}, so it's still where it was; move it where you like.`
                ),
              ])
            }
          } else {
            post([mewMsg(`Kept. Tonight's rest is yours.`)])
          }
          accept()
          break
        }
        case 'protect-rest:moverest': {
          const restId = String(payload.restId)
          const rest = s.blocks.find((b) => b.id === restId)
          if (rest) {
            const slot = week.findFreeSlot(
              s.blocks.filter((b) => b.id !== restId),
              rest.dayKey,
              week.duration(rest),
              rest.endMin,
              plannableOf(s.settings).endMin // #22
            )
            if (slot) {
              setBlocks(week.move(s.blocks, restId, rest.dayKey, slot.startMin))
              post([
                mewMsg(
                  `Moved — rest now starts at ${fmtTime(slot.startMin)}. It still happens; that's the deal.`
                ),
              ])
            } else {
              post([mewMsg(`There's nowhere later for it today — I left it where it was.`)])
            }
          }
          decline()
          break
        }
        case 'kinder-plan:kinder': {
          accept()
          const agg = aggregates(livedMemory(s), now)
          const { moves, summary } = proposeKinderPlan(s.blocks, agg, todayKey, week.findFreeSlot)
          if (!moves.length) {
            post([
              mewMsg(
                `The days ahead already fit inside your realistic best${agg.realisticBestH != null ? ` (~${agg.realisticBestH}h deep work a day)` : ''} — the shape is kind. The carry-over story is about size, not placement: try booking blocks a touch longer than instinct says.`
              ),
            ])
            break
          }
          post([
            {
              id: uid(),
              role: 'nudge',
              ts: nowFn(),
              nudgeType: 'kinder-plan',
              nudgeLabel: 'the kinder shape',
              body: `Here's the kinder shape: ${summary}. Every day stays inside ~${agg.realisticBestH ?? 5}h of deep work. Nothing moves unless you say so.`,
              footnote: `Proposed, not imposed — suggest, don't seize.`,
              actions: [
                { id: 'apply', label: 'Apply the shape', kind: 'primary' },
                { id: 'skip', label: 'Not this week', kind: 'secondary' },
              ],
              payload: { moves: JSON.stringify(moves) },
            },
          ])
          break
        }
        case 'kinder-plan:apply': {
          try {
            const moves = JSON.parse(
              String(payload.moves)
            ) as import('../domain/insights').KinderMove[]
            let blocks = s.blocks
            const applied: string[] = []
            for (const m of moves) {
              const target = blocks.find((b) => b.id === m.blockId && b.status === 'open')
              if (!target) continue
              blocks = week.move(blocks, m.blockId, m.toDayKey, m.toStartMin)
              applied.push(
                `${m.title} → ${fmtDowLong(m.toDayKey).toLowerCase()} ${fmtTime(m.toStartMin)}`
              )
            }
            setBlocks(blocks)
            post([
              mewMsg(
                applied.length
                  ? `Done — ${joinHuman(applied)}. The week breathes again.`
                  : `Those blocks moved on their own since I proposed this — the shape may already be kinder.`
              ),
            ])
          } catch {
            post([
              mewMsg(
                `That proposal went stale — ask me for a kinder shape again and I'll recompute it.`
              ),
            ])
          }
          accept()
          break
        }
        case 'kinder-plan:skip':
        case 'kinder-plan:notweek':
          decline()
          break
        case 'fresh-start:shape': {
          accept()
          const agg = aggregates(livedMemory(s), now)
          post([
            mewMsg(
              `Good. Give me the one thing that matters most — "block tomorrow morning for the deck" works — and I'll place the rest around it${agg.realisticBestH != null ? `, keeping every day inside ~${agg.realisticBestH}h of deep work` : ''}.`
            ),
          ])
          break
        }
        case 'fresh-start:later':
          decline()
          break
        case 'break-smaller:starter': {
          const title = String(payload.title ?? 'it')
          const toKey = payload.dayKey ? String(payload.dayKey) : todayKey
          const toStart = payload.startMin != null ? Number(payload.startMin) : null
          /* the starter is for a block still open on the week, at a time still
             ahead and free, read at the tap: the card may have waited since
             it was made. A rolled block lives on in its open copy
             (rolledToId), so the starter is for that one. A block gone or
             done says so; a time gone by or taken offers the next free 25
             minutes, as the carry-over does */
          let target = s.blocks.find((b) => b.id === payload.blockId)
          for (let hop = 0; target?.status === 'rolled' && hop < s.blocks.length; hop++) {
            const to = target.rolledToId
            target = to ? s.blocks.find((b) => b.id === to) : undefined
          }
          if (!target || target.status !== 'open') {
            post([
              mewMsg(
                `"${title}" ${target?.status === 'done' ? 'is done' : 'has left the week'}, so everything stays as it is.`
              ),
            ])
            accept()
            break
          }
          const tapMin = minOfDay(now)
          const slot =
            toStart != null
              ? starterSlot(s.blocks, todayKey, tapMin, { dayKey: toKey, startMin: toStart })
              : null
          if (toStart != null && (slot?.dayKey !== toKey || slot.startMin !== toStart)) {
            const named = upFirst(`${slotDayWord(toKey, todayKey)} at ${fmtTime(toStart)}`)
            const holder = week
              .conflictsWith(s.blocks, toKey, toStart, toStart + 25)
              .find((b) => !week.isAllDay(b))
            const gone =
              toKey < todayKey || (toKey === todayKey && toStart < tapMin)
                ? `${named} has gone by.`
                : `${named} holds ${holder ? holder.title.split('—')[0].trim() : 'something else'} now.`
            const def = NUDGES.find((d) => d.id === 'break-smaller')!
            post(
              slot
                ? [
                    mewMsg(`${gone} The starter can take the next free time.`),
                    nudgeMsg({
                      type: 'break-smaller',
                      label: def.label,
                      body: msg.body,
                      footnote: msg.footnote ?? '',
                      ...starterChips({ blockId: target.id, title }, slot, todayKey),
                      key: title,
                    }),
                  ]
                : [mewMsg(`${gone} Today and tomorrow are full, so "${title}" stays whole.`)]
            )
            accept()
            break
          }
          if (toStart != null) {
            const placed = week.place(s.blocks, {
              title: `Starter: ${title}`,
              tag: 'work',
              dayKey: toKey,
              startMin: toStart,
              durationMin: 25,
            })
            if (placed) {
              setBlocks([...s.blocks, placed])
              post([
                mewMsg(
                  `Placed — a 25-minute starter for "${title}" ${toKey === todayKey ? 'today' : fmtDowLong(toKey).toLowerCase()} at ${fmtTime(toStart)}. Crack it open; the rest follows.`
                ),
              ])
            }
          }
          accept()
          break
        }
        case 'break-smaller:leave':
          decline()
          break
        case 'micro-break:take': {
          const dur = Math.max(5, Number(payload.durMin) || 10)
          const placed = week.place(s.blocks, {
            title: 'Micro-break — move, water, stretch',
            tag: 'rest',
            dayKey: todayKey,
            startMin: minOfDay(now),
            durationMin: dur,
            protected: false,
          })
          if (placed) {
            setBlocks([...s.blocks, placed])
            post([mewMsg(`${dur} minutes claimed. Away from the screen — the block is yours.`)])
          }
          accept()
          break
        }
        case 'micro-break:keep':
          decline()
          break
        case 'next-up:pull': {
          if (payload.kind === 'block') {
            get().startNow(String(payload.id))
          } else {
            const cap = s.captures.find((c) => c.id === String(payload.id))
            if (cap) {
              const placed = week.place(s.blocks, {
                title: cap.title,
                tag: 'work',
                dayKey: todayKey,
                startMin: minOfDay(now),
                durationMin: Math.max(15, Number(payload.durMin) || 30),
              })
              if (placed) {
                setBlocks([...s.blocks, placed])
                const updated: Capture = { ...cap, status: 'placed', placedBlockId: placed.id }
                set((st) => ({ captures: st.captures.map((c) => (c.id === cap.id ? updated : c)) }))
                persistCaptures([updated])
                post([mewMsg(`Pulled in — "${cap.title}" lives now, while the engine's warm.`)])
              }
            }
          }
          accept()
          break
        }
        case 'next-up:leave':
          decline()
          break
        /* reload is a system offer, not an engine nudge — no outcome stats.
           The reload waits for the store's pending writes, this offer's own
           resolve (below) included (lazy-load rule 7). */
        case 'reload:reload':
          void reloadMew(writesSettled)
          break
        /* update is a system offer, not an engine nudge — no outcome stats */
        case 'update:restart': {
          /* the restart waits for the store's writes and the backup, as a
             reload does (PERF 22). Then the shell hands the staged update
             over (it is MEW's no longer) and rejects with the installer's
             own words, a string. On Windows, an installer that fails to
             start after the exit routine restarts MEW at once (task 188),
             and that start offers the update again. */
          void writesSettled()
            .then(() => applyUpdate())
            .catch((err) => {
              const why =
                typeof err === 'string' && err
                  ? err
                  : err instanceof Error
                    ? err.message
                    : 'the installer gave no reason'
              post([
                mewMsg(
                  `The update is on hold: ${why}. MEW keeps this version running and offers the update again at its next start.`
                ),
              ])
            })
          break
        }
        case 'update:later':
          /* "later" defers the staged update — a pure dismissal, no restore, no
             outcome stats (update is a system offer, not an engine nudge) */
          break
        /* restore is a system offer, not an engine nudge — no outcome stats.
           DS-1's answers ("bring it back", "start fresh", "try again now")
           are in their chunk (PERF 16), which the guard above has in */
        case 'restore:accept':
        case 'restore:decline':
        case 'restore:retry':
          answered = backupCare.ready()?.answerOffer(actionId, offerDoor)
          break
        /* start-by proposes the latest start; only an accept starts anything */
        case 'start-by:start': {
          get().startNow(String(payload.blockId))
          accept()
          break
        }
        case 'start-by:ack':
          decline() // "I know" — learning stretches the cooldown, not the deadline
          break
        /* the rulebook keeps up with the life it describes */
        case 'pref-drift:update': {
          post([
            mewMsg(
              execRemember({
                kind: payload.kind as PrefPayload['kind'],
                match: String(payload.match),
                value: String(payload.observed),
                stated: `updated from how it actually lives (was: "${String(payload.stated)}")`,
              })
            ),
          ])
          accept()
          break
        }
        case 'pref-drift:keep':
          decline() // outcome learning stretches the 7d cooldown toward 14d
          break
        /* delegate suggests, never seizes: accepting creates a capture for
           the handoff — nothing is reassigned, MEW has no one to assign to */
        case 'delegate:capture': {
          execCapture(`Hand the ${String(payload.label)} thread to ${String(payload.personLabel)}`)
          accept()
          break
        }
        case 'delegate:later':
          decline()
          break
        /* heads-up is information; "got it" means it landed, not "stop" */
        case 'heads-up:ack':
          accept()
          break
        /* the weekly ritual (#304): the nudge INVITES, the turn does the work
           (chat-first law) — the chip's words become an ordinary user turn
           through the same speak() door typing them would use; the keyed
           recipe or the keyless route takes it from there. */
        case 'weekly-ritual:plan': {
          accept()
          void get().speak('plan my week')
          break
        }
        /* the weekly-review offer (#346): "show me" opens the read-only review
           surface (the owner selects what to roll inside — the offer itself
           moves nothing); "not now" dismisses it, offered again next week. */
        case 'weekly-review:open': {
          accept()
          get().openWeeklyReview()
          break
        }
        case 'weekly-review:later':
          decline()
          break
        /* the week-scaffold offer (#349): "rough it out" runs proposeScaffold,
           which posts the plan-mode preview the owner accepts/tweaks — the offer
           itself places NOTHING (human-in-the-loop). "not now" dismisses it,
           offered again for a future coming week. */
        case 'scaffold-week:draft': {
          accept()
          get().proposeScaffold(typeof payload.weekKey === 'string' ? payload.weekKey : undefined)
          break
        }
        case 'scaffold-week:later':
          decline()
          break
        /* DATA-SAFETY M5: a system line, not an engine nudge (no outcome stats) */
        case 'storage:download':
          void storage
            .exportJson()
            .catch((err: unknown) => {
              /* this device reads nothing either: the copy is the screen's */
              log.warn('storage/export', { note: 'the copy comes from the screen' }, err)
              return screenCopy()
            })
            .then((json) => downloadJson(json, `mew-backup-${todayKey}.json`))
          break
        case 'storage:folder':
          void openBackupFolder()
          break
        default:
          decline()
      }
      resolveNudge(msgId, label)
      return answered
    },

    focusDay(key) {
      set({ focusedDayKey: key })
    },
    setPage(page) {
      set({ page })
    },
    setView(view) {
      set({ view })
    },
    dismissOnboarding() {
      set({ onboardingStep: 'tour' }) // non-persisted cursor back to the start
      if (get().settings.hasSeenOnboarding) return // idempotent — never re-persist
      get().updateSettings({ hasSeenOnboarding: true })
    },
    advanceOnboarding() {
      const next = { tour: 'keys', keys: 'calendar', calendar: 'plan' } as const
      const step = get().onboardingStep
      if (step === 'plan') {
        get().dismissOnboarding() // last step done → the modal closes for good
        return
      }
      set({ onboardingStep: next[step] })
    },
    setPromptDraft(text) {
      set({ promptDraft: text })
    },
    setWorking(label) {
      set({ workingStatus: label })
    },
    setWeekOffset(offset) {
      set({ weekOffset: offset, focusedDayKey: null })
    },
    startNow(blockId) {
      const s = get()
      const target = s.blocks.find((b) => b.id === blockId)
      if (!target || target.status !== 'open' || target.external) return
      const now = new Date(s.nowMs)
      const nowMin = minOfDay(now)
      /* started is a state, not a button to mash: a live started block stays put */
      if (
        target.startedAt != null &&
        target.dayKey === dayKey(now) &&
        target.startMin <= nowMin &&
        nowMin < target.endMin
      ) {
        post([
          mewMsg(
            `${target.title.split('—')[0].trim()} is already running — finish it for the mew, or interrupt it to park the rest.`
          ),
        ])
        return
      }
      const moved = week.move(s.blocks, blockId, dayKey(now), nowMin)
      setBlocks(moved.map((b) => (b.id === blockId ? { ...b, startedAt: s.nowMs } : b)))
      post([mewMsg(`Started — ${target.title.split('—')[0].trim()} is the now.`)])
    },

    interruptBlock(blockId) {
      const s = get()
      const target = s.blocks.find((b) => b.id === blockId)
      if (!target || target.status !== 'open' || target.external) return
      const now = new Date(s.nowMs)
      const todayKey = dayKey(now)
      const nowMin = minOfDay(now)
      const remaining = Math.max(15, target.endMin - nowMin)
      const without = s.blocks.filter((b) => b.id !== blockId)
      /* the remainder needs a real home — search up to 3 days out, like close-loop */
      let slot: { startMin: number } | null = null
      let toKey = todayKey
      for (let i = 0; i <= 3 && !slot; i++) {
        const key = addDaysKey(todayKey, i)
        slot = week.findFreeSlot(
          without,
          key,
          remaining,
          i === 0 ? nowMin + 15 : 9 * 60,
          plannableOf(s.settings).endMin // #22
        )
        if (slot) toKey = key
      }
      if (!slot) {
        post([
          mewMsg(
            `Nowhere kind to park the rest this week — it stays open; say the word and we'll find it a home.`
          ),
        ])
        return
      }
      const { blocks: rolled, rolled: next } = week.roll(s.blocks, blockId, toKey, slot.startMin)
      setBlocks(rolled)
      const evTs = nowFn() // one ts for the event and its brain offer
      ingestBlockEvent(target, 'interrupted', nowMin, evTs)
      /* full block shape, matching the close-loop roll — the backfill replay
         can only re-tell an interruption its event fully describes */
      logMemory({
        kind: 'rolled',
        dayKey: target.dayKey,
        tag: target.tag,
        plannedMin: week.duration(target),
        deep: week.isDeep(target),
        title: target.title,
        startMin: target.startMin,
        endMin: target.endMin,
        ts: evTs,
      })
      logMemory({ kind: 'interruption', dayKey: todayKey })
      const base = target.title.split('—')[0].trim()
      post([
        mewMsg(
          `Paused — no blame, things land mid-block. The remaining ${remaining} min of ${base} now lives ${toKey === todayKey ? 'today' : fmtDowLong(toKey)} at ${fmtTime(slot.startMin)}.`
        ),
      ])
      void next
    },
    moveToNextFree(blockId) {
      const s = get()
      const target = s.blocks.find((b) => b.id === blockId)
      if (!target || target.external) return
      const now = new Date(s.nowMs)
      const todayKey = dayKey(now)
      const without = s.blocks.filter((b) => b.id !== blockId)
      const { endMin: planEnd } = plannableOf(s.settings) // #22
      const todaySlot = week.findFreeSlot(
        without,
        todayKey,
        week.duration(target),
        minOfDay(now) + 15,
        planEnd
      )
      const slot =
        todaySlot ??
        week.findFreeSlot(without, addDaysKey(todayKey, 1), week.duration(target), 9 * 60, planEnd)
      if (!slot) {
        post([mewMsg(`Nowhere kind to put it yet — want to look at the week together?`)])
        return
      }
      const toKey = todaySlot ? todayKey : addDaysKey(todayKey, 1)
      setBlocks(week.move(s.blocks, blockId, toKey, slot.startMin))
      post([
        mewMsg(
          `Moved — ${target.title.split('—')[0].trim()} now lives ${toKey === todayKey ? 'today' : 'tomorrow'} at ${fmtTime(slot.startMin)}.`
        ),
      ])
    },
    dragMove(blockId, toDayKey, toStartMin, durationMin) {
      const s = get()
      const target = s.blocks.find((b) => b.id === blockId)
      if (!target) return 'noop'
      const curDur = week.duration(target)
      const dur = durationMin ?? curDur
      const endMin = toStartMin + dur
      const resized = durationMin != null && dur !== curDur
      const moved = toDayKey !== target.dayKey || toStartMin !== target.startMin
      /* dropped exactly where it already sits, at its own length → a click */
      if (!moved && !resized) return 'noop'
      const prefs = dragRulebook()
      const todayKey = dayKey(new Date(s.nowMs))
      /* PLANNER slice 1b (owner answers Q1-Q3): the gesture IS the owner's
         intent, so the drop lands where it falls — over a fixed meeting, a
         calendar event, a protected block or protected rest too. A dragged
         calendar event becomes MEW's own copy (the calendar itself stays as it
         was, and undo brings the event back). The reply names what the drop
         shares time with, and "put it back" waits on screen with its preview.
         Snapshot first so undo_last_action ("undo that") takes the gesture
         back, held across the next turn's fresh-exchange reset exactly as a
         scenario pick is (#293). Then the SAME merged executor a chat command
         uses: a move through moveResolved (#335: drift, clash note, ownership),
         a resize through applyEditPatch (#335, execEdit's own field math). */
      const from = { dayKey: target.dayKey, startMin: target.startMin, endMin: target.endMin }
      snapshotForUndo()
      let reply: string
      if (resized) {
        let blocks = s.blocks
        if (target.external) {
          dismissExternal([target])
          blocks = detachExternal(blocks, target.id)
        }
        const own = blocks.find((b) => b.id === target.id)!
        const next = applyEditPatch(own, { startMin: toStartMin, endMin })
        const after = blocks.map((b) => (b.id === target.id ? next : b))
        setBlocks(after)
        noteReferentId(target.id)
        const held = heldOverlapNotes(
          after,
          next.dayKey,
          next.startMin,
          next.endMin,
          next.id,
          prefs,
          true
        )
        const back = held.length
          ? offerPutBack(target.id, from, todayKey, held, target.external)
          : false
        /* the owner's gesture: owner words, one sentence, then the way back */
        const shared = dropOverlapNotes(
          after,
          next.dayKey,
          next.startMin,
          next.endMin,
          next.id,
          prefs,
          held
        )
        reply = `Resized — ${target.title.split('—')[0].trim()} now runs ${fmtTime(next.startMin)}–${fmtTime(next.endMin)} (${next.endMin - next.startMin} min)${shared.length ? ` — it ${notesText(shared)}` : ''}.${target.external ? ' It is your own copy now; your calendar keeps the original.' : ''}${back ? ' Putting it back is one tap away on screen.' : ''}`
      } else {
        dragRow = null
        try {
          reply = moveResolved(target, toDayKey, toStartMin, undefined, false, 'gesture')
        } finally {
          gathered = null
        }
      }
      markUndoLeft()
      /* task 105 (round 1): one drag, one message: the receipt and its row */
      const row = dragRow
      dragRow = null
      post([row ? choicesMsg(reply, row) : mewMsg(reply)])
      return resized ? 'resized' : 'moved'
    },
    setAttention(blockId, attention) {
      const s = get()
      const target = s.blocks.find((b) => b.id === blockId)
      if (!target || (target.attention ?? 'focus') === attention) return
      setBlocks(s.blocks.map((b) => (b.id === blockId ? { ...b, attention } : b)))
    },

    placeCapture(captureId) {
      const s = get()
      const cap = s.captures.find((c) => c.id === captureId)
      if (!cap || cap.status !== 'open') return
      const now = new Date(s.nowMs)
      const todayKey = dayKey(now)
      const clean = week.proposeCaptureSlot(s.blocks, todayKey, minOfDay(now))
      /* PLANNER slice 1: a held week still has a place — past the usual end
         today, the nearest day with room, or time shared with own flexible
         work — named with what it costs, the runner-up one tap away */
      const found = clean
        ? null
        : placementsFor(
            s.blocks,
            { title: cap.title, tag: 'work', durationMin: DEFAULT_DURATION_MIN },
            { dayKey: todayKey },
            {
              todayKey,
              nowMin: minOfDay(now),
              hours: plannableOf(s.settings),
              prefs: activePrefsFrom(s.memory, brainOn() ? brainPrefs : null),
              bufferMin: s.settings.meetingBufferMin ?? 0,
            }
          )
      const proposal = clean ?? found?.best ?? null
      if (!proposal) {
        post([
          mewMsg(
            `"${cap.title}" stays in your inbox: the next eight days are held hour by hour, so name a time and it lands there.`
          ),
        ])
        return
      }
      const landing = found?.best
        ? { notes: found.best.notes, alternative: found.alternative }
        : undefined
      if (!placeCaptureAt(cap, proposal.dayKey, proposal.startMin, DEFAULT_DURATION_MIN, landing))
        return
    },

    toggleProtected(blockId) {
      const s = get()
      const target = s.blocks.find((b) => b.id === blockId)
      if (!target || target.external) return
      setBlocks(s.blocks.map((b) => (b.id === blockId ? { ...b, protected: !b.protected } : b)))
      post([
        mewMsg(
          target.protected
            ? `Released — ${target.title.split('—')[0].trim()} can flex now: I may move it when right-sizing, and the slot reads as open.`
            : `Held — ${target.title.split('—')[0].trim()} is protected: I won't move it, and connected calendars show you busy there.`
        ),
      ])
    },
    clearScroll() {
      set({ scrollToMsgId: null })
    },

    /* ── memory console edits (#330) — every one goes through the append-only
       memory the learn/remember paths already write, so keyless and keyed
       behave identically and the console stays tools-only. */
    confirmTaskRule(rule) {
      /* #182: confirming a rule is something the OWNER did, so it snapshots and
         marks like every other action. Before this it was invisible to undo in
         both directions, and the second one was the damaging half: the next
         unrelated "undo that" restored a memory snapshot taken BEFORE the
         confirmation and threw it away without a word.
         NO GUARD HERE, on purpose: memory is append-only, so a confirm always
         changes something and there is no no-op to protect the undo slot from —
         unlike the forget below, where there is. */
      snapshotForUndo()
      logMemory({ kind: 'learned_rule', dayKey: dayKey(new Date(get().nowMs)), rule })
      if (brainOn() && !brainRecordsOn()) void mirrorOff(...ruleOff(rule))
      markUndoLeft()
    },
    forgetRule(match) {
      const drop = get()
        .memory.filter((e) => e.kind === 'learned_rule' && e.rule?.match === match)
        .map((e) => e.id)
      /* #182: the OTHER button labelled "forget", one screen from the one #158
         fixed. It took no snapshot, and because weekMark() records blocks,
         captures and completions but not memory it did not trip #130's guard
         either — so "undo that" after it reverted an unrelated MOVE while the
         rule stayed forgotten. Two identical-looking buttons, opposite
         behaviour. See rule-taps-undoable.test.ts for both directions.
         THE GUARD FIRST, then the snapshot, the same order forgetStandingPref
         uses: a forget with nothing left to forget must not spend the undo slot,
         or "undo that" would answer the no-op instead of whatever the owner
         actually did last. Nothing left means no stored rule AND a dismissal
         already on file — a first dismissal is a real change, which is what the
         "not a rule" chip does. */
      const dismissed = get().memory.some(
        (e) => e.kind === 'dismissed_rule' && e.rule?.match === match
      )
      if (!drop.length && dismissed) return
      snapshotForUndo()
      if (drop.length) {
        const gone = new Set(drop)
        set((s) => ({ memory: s.memory.filter((e) => !gone.has(e.id)) }))
        persistDeleteMemory(drop)
      }
      /* record the dismissal so detectTaskRules won't re-offer it at once. The
         brain's copy is append-only and not ours to retract (as with undo of a
         remember); applying reads confirmedRulesFrom(local memory) only, so the
         rule truly stops applying regardless of the brain. */
      logMemory({ kind: 'dismissed_rule', dayKey: dayKey(new Date(get().nowMs)), rule: { match } })
      markUndoLeft()
    },
    reEnableRule(match) {
      const drop = get()
        .memory.filter((e) => e.kind === 'dismissed_rule' && e.rule?.match === match)
        .map((e) => e.id)
      if (!drop.length) return
      /* #182: same treatment, and the reason is the bug rather than symmetry —
         without a snapshot of its own, re-enabling would let the next "undo
         that" reach past it and revert unrelated work while the re-enable
         stood.
         WHAT RE-ENABLE MEANS IS UNCHANGED, and undo does not make it redundant:
         a forget DELETES the stored rule and writes a dismissal, so undoing a
         forget brings the rule itself back, while re-enabling only lifts the
         dismissal so the pattern can be OFFERED again. One returns what MEW
         knew; the other lets MEW ask again. They stay different acts. */
      snapshotForUndo()
      const gone = new Set(drop)
      set((s) => ({ memory: s.memory.filter((e) => !gone.has(e.id)) }))
      persistDeleteMemory(drop)
      /* PLANNER 8 round 3: the offer turned away is still in the chat, and the
         learn pass makes no offer the log already holds, so it stops counting
         here: only an offer made from now on keeps the pass from asking */
      const at = get().nowMs
      const reopened: ChatMessage[] = []
      set((s) => ({
        chat: s.chat.map((m) => {
          if (m.nudgeType !== 'learn-offer' || m.payload?.match !== match) return m
          if (m.payload.relearn != null) return m
          const next = { ...m, payload: { ...m.payload, relearn: at } }
          reopened.push(next)
          return next
        }),
      }))
      if (reopened.length) persistChat(reopened)
      post([mewMsg(relearnLine(match))])
      markUndoLeft()
    },
    keptRules() {
      return records.kept().catch(() => [])
    },
    bringBackRule({ pref, rule }) {
      if (!pref && !rule) return
      snapshotForUndo()
      if (pref) execRemember(pref)
      if (rule) {
        const drop = get()
          .memory.filter((e) => e.kind === 'dismissed_rule' && e.rule?.match === rule.match)
          .map((e) => e.id)
        if (drop.length) {
          const gone = new Set(drop)
          set((s) => ({ memory: s.memory.filter((e) => !gone.has(e.id)) }))
          persistDeleteMemory(drop)
        }
        logMemory({ kind: 'learned_rule', dayKey: dayKey(new Date(get().nowMs)), rule })
        if (brainOn() && !brainRecordsOn()) void mirrorOff(...ruleOff(rule))
      }
      markUndoLeft()
    },
    saveStandingPref(pref) {
      /* the same remember path a typed rule takes (append + mirror to brain);
         the console re-renders from memory, so no chat confirmation is posted. */
      execRemember(pref)
    },
    forgetStandingPref(pref) {
      if (!prefHeld(pref)) return
      /* #158: forgetting a rule is undoable, like every other action that takes
         something away. It reaches no tool, so it marks itself the way the other
         tool-less taps do — snapshot before the change, mark the week after.
         AFTER the guard above on purpose: a forget that finds nothing to forget
         must not spend the undo slot, or "undo that" would answer the no-op
         instead of whatever the owner actually did last.
         The receipt already knows what to say — #176 wrote the restored-preference
         clause and could not reach it, because nothing restored one. This is what
         reaches it. */
      snapshotForUndo()
      forgetPrefCore(pref)
      markUndoLeft()
    },
    reorderPriorities(order) {
      /* PLANNER slice 2: the console's reorder, one undo step; a reorder that
         changes nothing leaves the undo slot alone (the forget's rule above) */
      const want = order.map((m) => m.trim()).filter(Boolean)
      const { set: sets, forget: gone } = priorityChanges(rulebookNow(), want, '')
      if (!sets.length && !gone.length) return
      snapshotForUndo()
      applyPriorityOrder(want, `priorities: ${want.join(', ')}`)
      markUndoLeft()
    },
    adoptBrainRecords({ put, del, stamp, receipt, notes }) {
      /* MEMORY S4: the rows are already on the device (the reconcile wrote
         them in one transaction), so this shows them. A change the owner can
         see has its own way back (task 78, M10): the receipt's chip, "keep
         what I had", puts back what this device had, which then goes back to
         the brain as the newer edit. */
      const msgs = (notes ?? []).map((n) => mewMsg(n))
      /* task 78 (M10): the owner's own pending undo stays theirs; this
         adoption keeps the rows it replaces for its own way back */
      const had = new Map(get().memory.map((e) => [e.id, e]))
      const before = [...del, ...put.map((e) => e.id)].flatMap((id) => {
        const e = had.get(id)
        return e ? [e] : []
      })
      const added = put.filter((e) => !had.has(e.id)).map((e) => e.id)
      if (put.length || del.length) {
        const gone = new Set([...del, ...put.map((e) => e.id)])
        const memory = get().memory.filter((e) => !gone.has(e.id))
        /* each where a reload puts it: memory loads in ts order */
        for (const e of put) {
          let at = memory.length
          while (at > 0 && memory[at - 1].ts > e.ts) at--
          memory.splice(at, 0, e)
        }
        set({ memory })
      }
      if (stamp?.ids.length) {
        const ids = new Set(stamp.ids)
        set((s) => ({
          memory: s.memory.map((e) => (ids.has(e.id) && !e.by ? { ...e, by: stamp.by } : e)),
        }))
      }
      if (receipt) {
        const msg = choicesMsg(receipt, [
          { id: ADOPT_BACK, label: 'keep what I had', reply: 'keep what I had' },
        ])
        adoptionBack = { msgId: msg.id, before, added, age: 0 }
        msgs.push(msg)
      }
      if (msgs.length) post(msgs)
      /* the ledger wrote these rows on its own connection: tell the tabs
         that follow to read storage again */
      if (!following && (put.length || del.length || stamp?.ids.length)) seat?.changed()
    },
    brainMovedIn(move) {
      const line = movedInLine(move)
      const answer = yesLine ? get().chat.find((m) => m.id === yesLine) : undefined
      yesLine = null
      if (!answer) post([mewMsg(line)])
      else {
        const updated = { ...answer, body: line }
        set((s) => ({ chat: s.chat.map((m) => (m.id === answer.id ? updated : m)) }))
        persistChat([updated])
      }
      get().sayKeptSample()
    },
    sayKeptSample() {
      const n = get().memory.filter((e) => e.sample).length
      if (n) post([choicesMsg(sampleKeptLine(n), [SAMPLE_CHOICE])])
    },

    /* ── weekly review (#346) ──────────────────────────────────────────
       A read-only presenter over the LOCAL week + memory (no key, no I/O), the
       memory-console discipline: openWeeklyReview computes and returns the shape
       AND flips the surface open; the UI re-derives it live so a roll re-renders.
       rollForward is the ONLY write: the owner's pick, rolled through the same
       week.roll primitive the evening wind-down and an interrupt use (#19). */
    openWeeklyReview() {
      const s = get()
      const prefs = activePrefsFrom(s.memory, brainOn() ? brainPrefs : null)
      const review = weeklyReview(s.blocks, s.memory, weekKey(new Date(s.nowMs)), prefs)
      set({ weeklyReviewOpen: true })
      return review
    },
    closeWeeklyReview() {
      set({ weeklyReviewOpen: false })
    },
    rollForward(blockIds, targetWeekKey) {
      const s = get()
      const now = new Date(s.nowMs)
      const todayKey = dayKey(now)
      const prefs = activePrefsFrom(s.memory, brainOn() ? brainPrefs : null)
      /* the human-in-the-loop gate, enforced in code: only the ids the owner
         selected AND that pass isRollCandidate (own + flexible + open) can move.
         A mew, an external event, or a fixed-time block handed in — even by a
         buggy caller — is refused here, so nothing rolls that wasn't a real,
         owner-picked carried block. External events are never moved (law). */
      const want = new Set(blockIds)
      const picked = s.blocks.filter((b) => want.has(b.id) && isRollCandidate(b, prefs))
      if (!picked.length) return

      /* #19: a roll MOVES the work, the way the evening wind-down and an
         interrupt already do. week.roll marks the original rolled and links it
         (rolledToId) to a fresh copy, so it leaves this week's carried list for
         good and can never roll twice. It deliberately skips execPlan: a plan
         place is re-resolved through confirmed rules (one rolled Gym under a
         recurring rule became a year of them) and de-duped by title (next week's
         same-named block was re-slotted while nothing landed). The copy is the
         block as it is (length, tag, protection, attention), timed on its SAME
         weekday by the oracle a plan uses: the owner's rules, the circadian meal
         seam, rest-aware and conflict-free. */
      const learned = learnedRules(s)
      const hours = plannableOf(s.settings) // #22: the owner's plannable day
      const bufferMin = s.settings.meetingBufferMin ?? 0 // #302
      let blocks = s.blocks
      const places: PlaceSpec[] = [] // what landed, for the tool card
      const landed: string[] = []
      const withSeries: string[] = []
      const rolledOriginals: Block[] = [] // every original this roll marks rolled
      const noRoom: { name: string; toKey: string }[] = []
      const workDays = new Set<string>()
      for (const b of picked) {
        const name = b.title.split('—')[0].trim()
        const toKey = addDaysKey(targetWeekKey, (fromDayKey(b.dayKey).getDay() + 6) % 7) // Mon=0 … Sun=6
        const dayOffset = Math.round(
          (fromDayKey(toKey).getTime() - fromDayKey(todayKey).getTime()) / 86_400_000
        )
        /* a series occurrence whose own series already comes back that day rides
           with it: linked to that occurrence, never a twin beside it */
        const next = b.recurringBlockId
          ? blocks.find(
              (x) =>
                x.recurringBlockId === b.recurringBlockId &&
                x.dayKey === toKey &&
                x.status === 'open'
            )
          : undefined
        if (next) {
          blocks = blocks.map((x) =>
            x.id === b.id ? { ...x, status: 'rolled' as const, rolledToId: next.id } : x
          )
          withSeries.push(name)
          rolledOriginals.push(b)
          continue
        }
        const durationMin = week.duration(b)
        let startMin: number | undefined
        if (week.isBackground(b)) {
          startMin = b.startMin // holds the clock, not a slot: same time, that day
        } else {
          /* a confirmed rule's window stays firm (#328); none of its other fields
             re-resolve a roll. No `due` in the query (the oracle confines a due
             to today): a slot that still ends by the block's own due wins. */
          const rule = learned.find((r) => matchesPref(b.title, r.match))
          const q: SlotQuery = {
            title: b.title,
            tag: b.tag,
            durationMin,
            ...(rule?.window ? { window: rule.window, windowFirm: true } : {}),
          }
          const onDay = scoreSlots(
            blocks,
            q,
            todayKey,
            minOfDay(now),
            prefs,
            undefined, // weights: the default profile
            dayOffset, // horizon: reach the target day
            undefined, // mealBase: the circadian default (#298)
            bufferMin,
            hours
          ).filter((c) => c.dayKey === toKey)
          const due = b.due
          const byDue = due != null ? onDay.find((c) => c.endMin <= due) : undefined
          startMin = (byDue ?? onDay[0])?.startMin
        }
        if (startMin == null) {
          noRoom.push({ name, toKey })
          continue
        }
        const rolled = week.roll(blocks, b.id, toKey, startMin)
        const copyId = rolled.rolled!.id
        /* a fresh session of the same work: not a second member of a series,
           and not already started */
        blocks = rolled.blocks.map((x) => {
          if (x.id !== copyId) return x
          const { recurringBlockId: _series, rrule: _rrule, startedAt: _started, ...copy } = x
          return copy
        })
        places.push({
          title: b.title,
          tag: b.tag,
          dayOffset,
          startMin,
          durationMin,
          protected: b.protected,
          ...(b.attention ? { attention: b.attention } : {}),
        })
        if (b.tag === 'work' && !week.isBackground(b)) workDays.add(toKey)
        landed.push(name)
        rolledOriginals.push(b)
      }

      const parts: string[] = []
      if (landed.length)
        parts.push(
          `${joinHuman(landed)} now ${landed.length === 1 ? 'lives' : 'live'} in next week`
        )
      if (withSeries.length)
        parts.push(
          `${joinHuman(withSeries)} already ${withSeries.length === 1 ? 'comes back with its' : 'come back with their'} series`
        )
      const lines: string[] = []
      if (parts.length) lines.push(`Rolled forward — ${parts.join('; ')}. Nothing else moved.`)
      if (noRoom.length) {
        const days = [...new Set(noRoom.map((r) => fmtDowLong(r.toKey)))]
        const names = noRoom.map((r) => r.name)
        lines.push(
          `${joinHuman(days)} next week ${days.length === 1 ? 'is' : 'are'} full, so ${joinHuman(names)} ${names.length === 1 ? 'stays' : 'stay'} carried for now.`
        )
      }
      const reply = lines.join(' ')

      if (blocks !== s.blocks) {
        /* the roll lands outside any turn: snapshot so one "undo that" takes the
           whole roll back (the copies AND the marks), held across the next
           turn's fresh-exchange reset (#293, the scenario-pick pattern) */
        snapshotForUndo()
        const commit = () => {
          setBlocks(blocks)
          /* a review roll is a roll: logged and ingested exactly like the evening
             wind-down roll and an interrupt, once per original it marks, so the
             carry ratio, the energy profile and the roll insights all see it.
             Inside the snapshot, so "undo that" drops these events too. */
          for (const b of rolledOriginals) {
            const evTs = nowFn() // one ts for the event and its brain offer
            ingestBlockEvent(b, 'rolled', minOfDay(new Date(evTs)), evTs)
            logMemory({
              kind: 'rolled',
              dayKey: b.dayKey,
              tag: b.tag,
              plannedMin: week.duration(b),
              deep: week.isDeep(b),
              title: b.title,
              startMin: b.startMin,
              endMin: b.endMin,
              ts: evTs,
            })
          }
          return reply
        }
        if (places.length) runChange('plan', { places, frees: [] }, commit)
        else {
          commit()
          markUndoLeft()
        }
      }
      post([mewMsg(reply)])
      /* the day-load meter (#301) still looks at every day the roll filled */
      if (workDays.size) offerDayLoadGuard(workDays, todayKey)
    },

    updateSettings(patch) {
      const settings = { ...get().settings, ...patch }
      set({ settings })
      persistSettings(settings)
      /* flipping the brain choice is a connect: the now-effective brain
         (opt-in on, or the sidecar it falls back to) gets its offer (#249).
         URL/token edits alone don't trigger — a half-typed endpoint must not
         be sprayed with a replay; the next launch converges it. */
      if ('brainEnabled' in patch) {
        maybeBackfillBrain()
        /* #15: the connect re-reads the brain's rulebook, and that read replays
           whatever the owner told MEW while it was away (once, idempotently) */
        refreshBrainPrefs(true)
        maybeAskBrainRecords()
      } else if ('brainRecords' in patch) refreshBrainPrefs(true)
    },

    async applyCaptureHotkey(accel) {
      const ok = await syncCaptureHotkey(accel)
      /* register-then-persist: a refusal leaves the setting (and the OS
         binding the shell rolled back to) exactly where it was — the
         collision flag carries the story to the Settings row */
      if (ok) get().updateSettings({ globalCaptureHotkey: accel })
      return ok
    },

    cycleVisibility(calId, tag) {
      return withCalendar(
        (c) => c.actions.cycleVisibility(calendarDeps, calId, tag),
        NOT_LOADED.calendarSettings,
        true
      )
    },

    cycleDefaultTag(calId) {
      return withCalendar(
        (c) => c.actions.cycleDefaultTag(calendarDeps, calId),
        NOT_LOADED.calendarSettings,
        true
      )
    },

    async exportData() {
      return storage.exportJson()
    },

    async importData(json: string) {
      if (get().restoreWait) set({ restoreWait: null })
      /* a file that holds no MEW backup changes nothing and gets one line */
      const outcome = await restoreBackup(json)
      if (outcome === 'not-a-backup') post([mewMsg(NOT_A_BACKUP)])
      /* G1: one that waits for its way back is said on the Settings row;
         one this tab could not make (another writes now) is said by its line */
      else if (outcome === 'needs-reload' || outcome === 'copy-waits') set({ restoreWait: outcome })
      return outcome
    },

    async restoreFile(text) {
      if (get().restoreWait) set({ restoreWait: null })
      /* Settings' restore picker rides the backup chunk (#291 J7); while it
         is out of reach, the picker's line says a reload brings it. A failed
         read-back says so on the screen instead (hydrate). */
      const care = await withBackupCare()
      return care
        ? care.pickedFile(
            text,
            async (json) => {
              const outcome = await restoreBackup(json)
              /* G1: one that waits for its way back is said on the row */
              if (outcome === 'needs-reload' || outcome === 'copy-waits')
                set({ restoreWait: outcome })
              return outcome
            },
            () => get().openFailed
          )
        : NOT_LOADED.backupLines
    },

    importIcs(fileName: string, text: string) {
      /* the .ics reader is in the calendar chunk; a pick while it can't load
         says so once, and the next pick loads it */
      return withCalendar(
        (c) => c.actions.importIcs(calendarDeps, fileName, text),
        NOT_LOADED.calendarFile
      )
    },

    async connectGoogle() {
      const s = get()
      if (!s.settings.googleClientId.trim()) return
      /* a sync cut off from the chunk stays owed past the line this clears */
      if (s.syncError === NOT_LOADED.calendarSync) calendarSyncOwed = true
      set({ connecting: true, syncError: null })
      const ready = calendarLive.ready()
      if (ready) return ready.actions.connectGoogle(calendarDeps, s)
      const live = await loadCalendar((c) => c.actions.connectGoogle(calendarDeps, s))
      if (!live) set({ syncError: NOT_LOADED.calendarSync, connecting: false })
    },

    async reconnectGoogle() {
      const s = get()
      if (!s.settings.googleClientId.trim()) return
      /* a sync cut off from the chunk stays owed past the line this clears */
      if (s.syncError === NOT_LOADED.calendarSync) calendarSyncOwed = true
      set({ connecting: true, syncError: null })
      const ready = calendarLive.ready()
      if (ready) return ready.actions.reconnectGoogle(calendarDeps, s)
      const live = await loadCalendar((c) => c.actions.reconnectGoogle(calendarDeps, s))
      if (!live) set({ syncError: NOT_LOADED.calendarSync, connecting: false })
    },

    addGoogleCalendar(cal) {
      return withCalendar(
        (c) => c.actions.addGoogleCalendar(calendarDeps, cal),
        NOT_LOADED.calendarSettings,
        true
      )
    },

    dismissPicker() {
      set({ googlePicker: null })
    },

    disconnectCalendar(calId) {
      return withCalendar(
        (c) => c.actions.disconnectCalendar(calendarDeps, calId),
        NOT_LOADED.calendarSettings,
        true
      )
    },

    async warmCalendar() {
      if (!calendarLive.ready()) await loadCalendar()
    },

    async syncNow() {
      let s = get()
      const liveIn = (st: MewState) =>
        st.settings.calendars.filter((c) => c.kind === 'live' && c.provider === 'google')
      let live = liveIn(s)
      /* Task 77: the calendar is the writer's to sync */
      if (following || !live.length || s.syncing || !s.settings.googleClientId.trim()) return
      /* task 171 (A): an import is landing: one sync runs once it is shown */
      if (landingHold) return void (landingHold.sync = true)
      set({ syncing: true })
      /* a run begun before an import landed stops at its next step (its
         pull and its push read the tables the import replaced); one more
         runs on the imported tables */
      const landed = landings
      const stale = new Error('an import landed')
      const fresh = () => {
        if (landingHold || landed !== landings) throw stale
      }
      let again = false
      /* the pull's before-snapshot for rescue detection (#286) — captured the
         moment the pull commits (runSync's one setBlocks), so a user turn that
         lands mid-await can never smear the diff. Null ⇒ the pull changed
         nothing and there is nothing to detect. */
      let prePull: Block[] | null = null
      try {
        /* the first sync waits for the calendar chunk; one that can't load
           backs off like any failed sync and says when it picks up */
        let chunk = calendarLive.ready()
        if (!chunk) {
          chunk = await loadCalendar()
          if (!chunk) {
            /* no sync ran: the back-off clock moves, the card's "synced"
               time stays the last sync that did */
            syncTriedAt = nowFn()
            set({ syncError: NOT_LOADED.calendarSync })
            return
          }
          /* taps that waited on the same load act first; the sync reads the
             calendars they leave (a disconnect's calendar is out of it) */
          await calendarActsRun()
          s = get()
          live = liveIn(s)
          if (!live.length || !s.settings.googleClientId.trim()) return
        }
        const report = await chunk.runSync({
          /* its writes read the seat first (task 77, H5: calendar/seated.ts) */
          account: chunk.seatedAccount(
            chunk.googleAccount(s.settings.googleClientId.trim()),
            seatHeld
          ),
          calendars: live,
          matrix: get().settings.matrix,
          now: new Date(nowFn()),
          /* read once the listing is in (#80): a takeover mid-fetch stays one */
          dismissed: dismissedSet,
          getBlocks: () => (fresh(), get().blocks),
          setBlocks: (blocks) =>
            asPass(() => {
              fresh()
              prePull ??= get().blocks
              set({ blocks })
              /* the rows a pull removed leave storage with this write */
              persistBlocks(blocks)
            }),
          loadSyncMap: () => storage.loadSyncMap(),
          saveSyncMap: (put, removeIds) => asPass(() => storage.saveSyncMap(put, removeIds)),
        })
        set({ lastSyncAt: nowFn(), syncError: null })
        const inbound = report.pulled.added + report.pulled.updated
        if (report.pulled.added > 0) {
          asPass(() =>
            post([
              mewMsg(
                `${report.pulled.added} event${report.pulled.added === 1 ? '' : 's'} arrived from your calendar${inbound > 1 ? 's' : ''} — they're in the week now.`,
                prePull ? meetingBufferObservation(prePull) : undefined
              ),
            ])
          )
        }
      } catch (e) {
        /* the seat moved before a calendar write (task 77): the writer syncs */
        if (seatMovedError(e)) return
        if (e === stale) again = true
        else if (e instanceof ReauthRequiredError) {
          /* honest pause (#25): no browser opened, none will until the owner
             clicks reconnect. Ticks keep landing here every backoff window —
             the chat line posts once per episode, on the false→true edge. */
          const firstOfEpisode = !get().needsReconnect
          set({ lastSyncAt: nowFn(), needsReconnect: true, syncError: null })
          if (firstOfEpisode) {
            asPass(() =>
              post([
                mewMsg(
                  `your google sign-in expired, so calendar sync is paused — hit reconnect in settings when you're ready and I'll catch the week up.`
                ),
              ])
            )
          }
        } else {
          /* swallowed to state (syncError drives honest Settings copy), but logged
             with structure so a token/CORS/API cause is diagnosable in devtools —
             the calendar count is safe context; the error is redacted on the way out */
          log.error('calendar/sync', { calendars: live.length }, e)
          set({
            lastSyncAt: nowFn(), // back off; don't hammer a failing API every tick
            syncError: e instanceof Error ? e.message : 'sync failed',
          })
        }
      } finally {
        /* rescues ride even a failed push — a landed pull is a real landing
           (#286); on success this posts right after the arrival line. One
           an import replaced is the run after it's to read (task 171) */
        if (prePull && !again) offerRescues(prePull)
        set({ syncing: false })
        if (again) {
          const hold = holdNow()
          if (hold) hold.sync = true
          else void get().syncNow()
        }
      }
    },

    simulatePull(events) {
      const s = get()
      const todayKey = dayKey(new Date(s.nowMs))
      const calId = events[0]?.calId ?? 'demo@sim'
      const listing = events.map((e) => ({ calId, dayKey: todayKey, ...e }))
      /* each event's own calendar: one in Settings keeps its name, tag and
         order, so a meeting on two calendars is one simulated pull (#80). Any
         other is a synthetic source, so mergePull tags/keys the events exactly
         as a live pull would; it never enters Settings, so a later hydrate's
         orphan sweep adopts anything left behind — self-healing by design */
      const ids = new Set(listing.map((e) => e.calId))
      const known = s.settings.calendars.filter((c) => ids.has(c.id))
      const cals: ConnectedCalendar[] = [
        ...known,
        ...[...ids]
          .filter((id) => !known.some((c) => c.id === id))
          .map((id): ConnectedCalendar => ({
            id,
            name: 'Simulated',
            who: 'dev seam',
            provider: 'google',
            kind: 'simulated',
            defaultTag: 'work',
          })),
      ]
      const prev = s.blocks
      const pulled = mergePull(prev, listing, cals, syncWindow(new Date(s.nowMs)), dismissedSet())
      if (pulled.added || pulled.updated || pulled.removed) {
        setBlocks(pulled.blocks)
        offerRescues(prev)
      }
    },

    noteNotLoaded(line) {
      if (get().chat.at(-1)?.body !== line) post([reloadOffer(uid(), line, nowFn())])
    },

    /* ── power-user surface (#169/#170/#171) — additive ──────────────── */

    openCommandPalette(mode = 'command') {
      set({ commandPaletteOpen: true, commandPaletteMode: mode })
    },

    closeCommandPalette() {
      if (!get().commandPaletteOpen) return
      set({ commandPaletteOpen: false })
    },

    searchAll(query: string) {
      const s = get()
      /* PERF 13: the palette's first keystroke folds what it searches, and
         the next ones reuse it while the blocks, captures and chat stay */
      if (
        searchFolded?.blocks !== s.blocks ||
        searchFolded.captures !== s.captures ||
        searchFolded.chat !== s.chat
      )
        searchFolded = {
          blocks: s.blocks,
          captures: s.captures,
          chat: s.chat,
          index: searchIndex(s.blocks, s.captures, s.chat),
        }
      return searchIndexed(searchFolded.index, {
        query,
        weekKeys: weekKeys(new Date(s.nowMs)),
        nowMs: s.nowMs,
      })
    },

    quickCapture(title: string, autoPlace?: boolean) {
      const clean = title.trim().slice(0, 120) // matches Block.title constraint (#171)
      if (!clean)
        return { kind: 'empty' as const, message: 'Nothing to capture yet — type a few words.' }
      const wantPlace = autoPlace ?? get().settings.quickCaptureMode === 'auto-place'

      /* AUTO-PLACE: today's first free 30-min slot, after the quiet-hours/now
         floor the rail already honors (proposeCaptureSlot scans from now+15,
         9:00 floor). We constrain to TODAY (i === 0) per the spec; no slot
         today → fall through to an open capture, never tomorrow silently. */
      if (wantPlace) {
        const s = get()
        const now = new Date(s.nowMs)
        const todayKey = dayKey(now)
        const slot = week.findFreeSlot(
          s.blocks,
          todayKey,
          30,
          Math.max(minOfDay(now) + 15, 9 * 60),
          plannableOf(s.settings).endMin // #22
        )
        if (slot) {
          const placed = week.place(s.blocks, {
            title: clean,
            tag: 'work',
            dayKey: todayKey,
            startMin: slot.startMin,
            durationMin: 30,
          })
          if (placed) {
            const cap: Capture = {
              id: uid(),
              title: clean,
              createdAt: nowFn(),
              status: 'placed',
              placedBlockId: placed.id,
            }
            setBlocks([...s.blocks, placed])
            set((st) => ({ captures: [...st.captures, cap] }))
            persistCaptures([cap])
            /* the day's block landed — feed the brain the same sense a chat
               placement would, brain-on gated; chat itself stays untouched */
            return {
              kind: 'placed' as const,
              message: `Placed: ${clean} ${fmtTime(placed.startMin)}–${fmtTime(placed.endMin)} today`,
            }
          }
        }
        /* no free slot today — keep it, don't drop it: an open capture, with
           copy that says exactly what happened (acceptance: "No free slot
           today—captured as open"). */
        const cap: Capture = { id: uid(), title: clean, createdAt: nowFn(), status: 'open' }
        set((st) => ({ captures: [...st.captures, cap] }))
        persistCaptures([cap])
        return {
          kind: 'open' as const,
          message: `No free slot today — captured "${clean}" as open.`,
        }
      }

      /* OPEN MODE (default): a parallel capture, NO when-where nudge, NO chat
         turn — it waits quietly in the rail/search until you place it. This is
         the one capture path that deliberately skips fireEventNudges, because a
         quick-capture is "jot it and move on", not "let's find a slot now". */
      const cap: Capture = { id: uid(), title: clean, createdAt: nowFn(), status: 'open' }
      set((st) => ({ captures: [...st.captures, cap] }))
      persistCaptures([cap])
      return { kind: 'open' as const, message: `Captured: ${clean}` }
    },

    capture(text, opts) {
      const clean = text.trim().slice(0, 120) // Block.title constraint (#171)
      if (!clean)
        return { kind: 'empty' as const, message: 'Nothing to capture yet — type a few words.' }
      const item: Capture = {
        id: uid(),
        title: clean,
        createdAt: nowFn(),
        status: 'open',
        ...(opts?.tag ? { tag: opts.tag } : {}),
        ...(opts?.durationMin != null ? { durationMin: opts.durationMin } : {}),
        ...(opts?.energy ? { energy: opts.energy } : {}),
      }
      set((st) => ({ captures: [...st.captures, item] }))
      persistCaptures([item])
      /* holds NO time: no block, no when-where interrupt — it waits in the inbox
         until the owner places it (capture-now, place-later; MEW law). */
      return { kind: 'open' as const, item, message: `Added to your inbox: ${clean}` }
    },

    placeFromInbox(itemId, slot) {
      const s = get()
      const item = s.captures.find((c) => c.id === itemId)
      if (!item || item.status !== 'open') return false
      /* the owner CONFIRMED a slot → the executor places it (placeCaptureAt: the
         one mutation path the when-where accept + rail use), sized by the offer's
         duration hint. gbrain never reaches here on its own — only a confirm, so
         nothing is ever auto-scheduled. */
      return placeCaptureAt(
        item,
        slot.dayKey,
        slot.startMin,
        slot.durationMin ?? item.durationMin ?? DEFAULT_DURATION_MIN
      )
    },

    dismissInboxOffer(itemId) {
      const s = get()
      const item = s.captures.find((c) => c.id === itemId)
      if (!item || item.status !== 'open') return
      /* keep it WAITING (still open); mark it offered today so the proactive
         offer doesn't nag again the same day (#348 offer-once dedupe). */
      markInboxOffered(itemId, dayKey(new Date(s.nowMs)))
    },

    removeInboxItem(itemId) {
      if (!get().captures.some((c) => c.id === itemId)) return
      set((st) => ({ captures: st.captures.filter((c) => c.id !== itemId) }))
      persistDeleteCaptures([itemId])
    },

    inboxOffers() {
      return computeInboxOffers(get())
    },

    offerNextInboxPlacement() {
      runInboxOfferPass()
    },

    revealBlock(blockId: string) {
      const s = get()
      const target = s.blocks.find((b) => b.id === blockId)
      if (!target) return
      /* page to the week, focus the day, and page the week-grid to the week
         that holds it — read-only navigation, the card comes on screen */
      const todayKey = dayKey(new Date(s.nowMs))
      const offset = Math.round(
        (fromDayKey(target.dayKey).getTime() - fromDayKey(todayKey).getTime()) / (7 * 86400_000)
      )
      set({ page: 'week', focusedDayKey: target.dayKey, view: 'week', weekOffset: offset })
    },

    revealChatMessage(msgId: string) {
      /* the session log already knows how to scroll to a message id (a nudge
         clicked from a mirror uses the same field) — route there and hand it off */
      set({ page: 'week', scrollToMsgId: msgId })
    },
  }
  /* the passes (task 77, M2): what they write is no change of the owner's */
  for (const key of ['tick', 'interruption', 'adoptBrainRecords', 'brainMovedIn'] as const) {
    const run = api[key] as (...a: unknown[]) => unknown
    ;(api as unknown as Record<string, unknown>)[key] = (...a: unknown[]) => asPass(() => run(...a))
  }
  const read = api.hydrate
  api.hydrate = async () => {
    passDepth++
    hydrating++
    try {
      await read()
    } finally {
      passDepth--
      hydrating--
    }
  }
  return api
})
/* the outbox boots once memory has loaded, and sends what waited whenever
   the brain comes back or changes */
let brainShut = false
useMew.subscribe(() => {
  /* MEMORY S6: the switch follows its setting */
  setBrainRecords(brainRecordsWanted(useMew.getState().settings, isTauri()))
  if (!following) records.observe()
  /* task 108: the brain's gate opens on a loaded store (the owner's first
     change to the sample week, or DS-1's hold lifting): what waited behind
     it goes now, as when the brain stack comes back. A microtask later, so
     the change that opened it has logged its own event first. */
  if (!useMew.getState().hydrated) return
  /* task 147: with no brain on, nothing hears, so the gate is not asked
     (it prints the week while the seed's print is there) */
  if (!brainOn()) {
    brainShut = false
    return
  }
  const hears = brainHears()
  if (hears && brainShut) queueMicrotask(() => brainBack())
  brainShut = !hears
})

/** The store's tool executor, the same one every chat turn uses: every tool
    a model can call, wired to the store's one mutation path, the undo snapshot
    and the tool cards. Another caller (the ACCESS lane's MCP bridge) pairs it
    with mewTools/runTool from adapters/model/tools.ts. Called outside a chat
    turn, three things differ from a turn:
    - Nothing gates the call on a running turn. Check turnInFlightNow(), or
      await whenTurnSettles(), before a change, as pickChoice and pickScenario
      do, so a change never lands under a live stream.
    - The nudges a tool raises post to chat at once; a turn parks them until
      its reply is done (#115).
    - The turn-start step that scopes undo to one exchange does not run. Each
      change still takes its own snapshot, so undo_last_action takes back the
      last change made through any door, and the next chat message can still
      undo it once (the hold a scenario pick gets, #293). */
export function makeExecutor(hooks: ExecutorHooks = {}): ToolExecutor {
  if (!executorFactory)
    throw new Error(
      'makeExecutor runs once the store exists: it is created as state/store.ts loads'
    )
  return executorFactory({
    onAct: hooks.onAct ?? (() => {}),
    working: hooks.working ?? (() => {}),
    beforeCard: hooks.beforeCard ?? (() => {}),
    dedupReadOnly: hooks.dedupReadOnly ?? ((_key, run) => run()),
  })
}

/** Whether a chat turn is running right now (the gate pickChoice and
    pickScenario keep). A caller outside a turn reads it before a change. */
export function turnInFlightNow(): boolean {
  return turnPhase?.inFlight() ?? false
}

/** Resolves when no chat turn is running: at once when none is, else once the
    running turn settles, and once any message queued behind it has settled
    too. Act in the same tick it resolves. */
export function whenTurnSettles(): Promise<void> {
  return turnPhase ? turnPhase.settled() : Promise.resolve()
}

/* ── derived hooks — select primitives/stable refs, compute via useMemo
      (zustand v5 selectors must not return fresh objects each render) ── */

export function useLive() {
  const blocks = useMew((s) => s.blocks)
  const nowMs = useMew((s) => s.nowMs)
  return useMemo(() => {
    const now = new Date(nowMs)
    return liveNow(blocks, dayKey(now), minOfDay(now))
  }, [blocks, nowMs])
}

export function usePixie() {
  const blocks = useMew((s) => s.blocks)
  const memory = useMew(livedMemory) // task 103: the realistic best, through the rules
  const nowMs = useMew((s) => s.nowMs)
  const nudgeWaiting = useMew((s) =>
    s.chat.some((m) => m.role === 'nudge' && !m.resolved && (m.actions?.length ?? 0) > 0)
  )
  return useMemo(() => {
    const now = new Date(nowMs)
    const todayKey = dayKey(now)
    return pixieInputs({
      plannedDeepTodayH: week.plannedDeepMin(blocks, todayKey) / 60,
      agg: aggregates(memory, now),
      dayClear: week.dayClear(blocks, todayKey),
      nudgeWaiting,
    })
  }, [blocks, memory, nowMs, nudgeWaiting])
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return n + (s[(v - 20) % 10] ?? s[v] ?? s[0])
}

/** #90: "a, b, c" or "a, b and 2 more" — the offer's parenthetical of names */
function listShort(parts: string[]): string {
  return parts.length > 3
    ? `${parts.slice(0, 2).join(', ')} and ${parts.length - 2} more`
    : parts.join(', ')
}

/** The one line a restore of a file that holds no MEW backup gets. */
const NOT_A_BACKUP =
  'Your week stays just as it was. To restore, pick a MEW backup: the .json that "download" under Backup & restore saves, with your blocks and memory in it.'

/** The rows a load kept aside, said once. */
function loadAsideLine(n: number): string {
  return `Your week and memory are here. I kept ${n === 1 ? '1 saved row' : `${n} saved rows`} aside, since ${n === 1 ? 'it misses' : 'they miss'} a field MEW reads; ${n === 1 ? 'it stays' : 'they stay'} saved on this device.`
}

/** The rows of a backup a restore kept aside, said once. */
function keptAsideLine(report: ImportReport | void): string {
  const n = report?.setAside ?? 0
  if (!n) return ''
  return ` I kept ${n === 1 ? '1 row' : `${n} rows`} of the backup aside, since ${n === 1 ? 'it misses' : 'they miss'} a field MEW reads; ${n === 1 ? 'it stays' : 'they stay'} saved on this device.`
}

/** SEC 2: what a restore left with this device rather than take from the
    backup, said once in the restore line. Settings is where it changes. */
function restoreAsideLine(aside: RestoreAside): string {
  const every = (parts: string[]) =>
    parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
  const kept: string[] = []
  const theirs: string[] = []
  if (aside.brain) {
    kept.push('brain connection')
    theirs.push(`brain address was ${aside.brain}`)
  }
  if (aside.ollama) {
    kept.push('Ollama address')
    theirs.push(`Ollama address was ${aside.ollama}`)
  }
  if (aside.hotkey) {
    kept.push('capture shortcut')
    theirs.push(`capture shortcut was ${aside.hotkey} (a shortcut here holds Ctrl, Alt or Cmd)`)
  }
  /* task 184: the switches that describe this device */
  kept.push(...(aside.device ?? []))
  const own = kept.length
    ? ` This device keeps its own ${every([...kept, 'keys'])}${theirs.length ? `; the backup's ${every(theirs)}` : ''}.`
    : ''
  const ready = aside.brainReady
    ? ` Settings holds the backup's brain address, ${aside.brainReady}, ready to switch on with its token.`
    : ''
  return `${own}${ready}`
}

/** Task 145: the blocks the life pass moved, by title: up to three titles (one
    several blocks hold says how many), then how many blocks more */
function movedTitles(blocks: Block[]): string {
  const by = new Map<string, number>()
  for (const b of blocks) {
    const t = b.title.split('—')[0].trim()
    by.set(t, (by.get(t) ?? 0) + 1)
  }
  const named = [...by].map(([t, k]) => (k > 1 ? `${t} (${k} blocks)` : t))
  if (named.length <= 3) return andList(named)
  const rest = [...by.values()].slice(3).reduce((n, k) => n + k, 0)
  return `${named.slice(0, 3).join(', ')} and ${rest} more block${rest === 1 ? '' : 's'}`
}

/** #90: the spoken names of the blocks with `ids`, in id order, each title once */
function namesOfBlocks(blocks: Block[], ids: string[]): string[] {
  const names: string[] = []
  for (const id of ids) {
    const b = blocks.find((x) => x.id === id)
    const name = b?.title.split('—')[0].trim()
    if (name && !names.includes(name)) names.push(name)
  }
  return names
}

/** The pacing pass (#103) over the days a placement touched: a long unbroken
    work run earns one unprotected micro-rest in a free seam, or an offer when
    the run is wall to wall. Shared by execPlan and execSplit (#73), so part 2
    of a split paces rest exactly as a planned block does. */
function paceRest(
  blocks: Block[],
  days: Iterable<string>,
  todayKey: string,
  nowMin: number,
  hours: PlannableHours
): { blocks: Block[]; notes: string[]; tucked: string[]; offered: string[] } {
  const notes: string[] = []
  const tucked: string[] = []
  const offered: string[] = []
  for (const key of days) {
    if (key < todayKey) continue // #116: a day already lived gets no breather
    // #22: the pacing pass keeps the owner's own-pass day; #116: today's starts from now
    const r = restInsertion(blocks, key, key === todayKey ? nowMin : 0, ownPassDay(hours))
    if (!r) continue
    const when = key === todayKey ? 'today' : fmtDowLong(key)
    if (r.kind === 'place') {
      const rest = week.place(blocks, {
        title: 'Breather',
        tag: 'rest',
        dayKey: key,
        startMin: r.startMin,
        endMin: r.endMin,
        protected: false,
        placedBy: 'pacing', // #123: MEW's own pacing, never carried work
      })
      if (rest) {
        blocks = [...blocks, rest]
        tucked.push(key)
        notes.push(
          `tucked a ${rest.endMin - rest.startMin}-min breather into ${when} at ${fmtTime(rest.startMin)}`
        )
      }
    } else {
      offered.push(key)
      notes.push(
        `${when} runs ${fmtTime(r.startMin)}–${fmtTime(r.endMin)} unbroken — want me to make room for a short breather?`
      )
    }
  }
  return { blocks, notes, tucked, offered }
}

/** Asides as sentences (#126): the statements joined into one sentence with its
    period, and a note that already ends a sentence ("want me to make room for a
    short breather?") standing as its own, never given a second mark ("?.") */
function asideSentences(notes: string[]): string {
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
  const ends = (s: string) => /[?!.]$/.test(s)
  const statements = notes.filter((s) => !ends(s))
  const parts = [
    ...(statements.length ? [`${cap(joinHuman(statements))}.`] : []),
    ...notes.filter(ends).map(cap),
  ]
  return parts.length ? ` ${parts.join(' ')}` : ''
}

function joinHuman(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? ''
  return parts.slice(0, -1).join(', ') + ', ' + parts[parts.length - 1]
}

declare global {
  interface Window {
    __mewReset?: () => Promise<void>
    /** Dev/scenario helper: patch settings programmatically (e.g. inject a test key). */
    __mewConfigure?: (patch: Partial<Settings>) => void
    /** Dev/scenario helper: true once hydrate has landed (the proofs configure after it). */
    __mewHydrated?: () => boolean
    /** Dev/scenario helper: force the #25 sync pause so the paused/reconnect
        Settings state is shootable keylessly (the real trigger is a dead
        desktop token, which no keyless CI lane can produce). */
    __mewPauseSync?: () => void
    /** Dev/scenario helper: push a mew reply into the log (visual/markdown proofs). */
    __mewSay?: (body: string, role?: ChatMessage['role']) => void
    /** Dev/scenario helper (E2E): stream a scripted mew reply chunk-by-chunk,
        `gapMs` apart, through the SAME per-chunk flush path speak() uses
        (streamedReply, #281) — so the paint pin observes the real repaint
        mechanics of one growing message row, never a simulation. Resolves when
        the last chunk has painted. */
    __mewSayStream?: (chunks: string[], gapMs: number) => Promise<void>
    /** Dev/scenario helper: append a scripted tool activity card (#282) so the
        multi-tool-turn shot is deterministic and keyless. Renders through the
        same role:'tool' LogLine path the live executor wrappers feed. */
    __mewSayTool?: (verb: string, target?: string, state?: ToolCardState) => void
    /** Dev/scenario helper (#293): post a scenario-picker message so the
        plan-mode cards render deterministically and keyless (the shoot shot).
        id / todayKey / dayLoad fill in when omitted; the message rides the
        same LogLine → ScenarioCards path a live propose feeds. */
    __mewSayScenarios?: (
      scenarios: (Pick<StoredScenario, 'name' | 'line' | 'places'> & Partial<StoredScenario>)[],
      body?: string
    ) => void
    /** Dev/scenario helper (PLANNER slice 0): post a chips message whose every
        choice carries a preview, for the VIEW lane's hover proofs, keyless. An
        option given its own `preview` keeps it; any other reads its reply
        against the live week, exactly as a live chip does (choicesMsg). */
    __mewSayChoices?: (
      choices: { label: string; reply: string; id?: string; preview?: OptionPreview }[],
      body?: string
    ) => void
    /** Dev/scenario helper: drive the turn-in-flight UI (typing-indicator /
        working-status visual proofs) without a live model. */
    __mewSetTurn?: (thinking: boolean, workingStatus?: string | null) => void
    /** Dev/scenario helper (#280): park text as the queued composer message
        (null clears it) — display state only, so a shot can capture the
        queued row + stop & send without a live model turn. */
    __mewSetQueued?: (text: string | null) => void
    /** Dev/scenario helper: drive the sidecar lifecycle DISPLAY state (#249) —
        the web build has no shell to emit real beats. Display-only: it never
        touches the effective-brain ranking, so recall stays honestly off. */
    __mewSetBrainSidecar?: (status: SidecarStatus) => void
    /** Dev/scenario helper (E2E): rewind last-activity by `minutes` and run one
        tick, so the drift check-in can be exercised deterministically without
        advancing the wall clock. Mirrors how the real ticker evaluates drift. */
    __mewSetIdle?: (minutes: number) => void
    /** Dev/scenario helper (E2E): the append-only memory events, kind + day only
        (no payload), so a test can assert a flow logged what it should. */
    __mewMemoryKinds?: () => { kind: MemoryEvent['kind']; dayKey: string }[]
    /** Dev/scenario helper (#286): feed a simulated inbound calendar listing
        through the REAL pull + rescue path (mergePull diff → rescue chips) —
        no OAuth, no network. dayKey defaults to today; calId to 'demo@sim'.
        One paste verifies the rescue loop end-to-end:
        __mewSimulatePull([{ eventId:'e1', title:'Product sync', startMin:780, endMin:825 }])
        An all-day entry (#27): { eventId:'h1', title:'Civic Holiday', startMin:0, endMin:0, allDay:true } */
    __mewSimulatePull?: (
      events: {
        eventId: string
        title: string
        startMin: number
        endMin: number
        dayKey?: string
        calId?: string
        optional?: boolean
        allDay?: boolean
        endDayKey?: string
      }[]
    ) => void
    /** Dev/scenario helper (#346): open the weekly-review surface directly, the
        way the offer's "show me" chip does — for a deterministic UI proof shot. */
    __mewOpenReview?: () => void
    /** Dev/scenario helper (#349): confirm a learned rule into local memory, so
        the week-scaffold offer/preview has a rhythm to draft from — the same
        append-only path the learn-offer's "yes, always" writes. Keyless. */
    __mewConfirmRule?: (rule: LearnedRule) => void
  }
}
if (typeof window !== 'undefined') {
  window.__mewReset = async () => {
    await storage.wipe()
    location.reload()
  }
  window.__mewConfigure = (patch) => {
    useMew.getState().updateSettings(patch)
  }
  window.__mewHydrated = () => useMew.getState().hydrated
  window.__mewPauseSync = () => {
    useMew.setState({ needsReconnect: true })
  }
  window.__mewSay = (body, role = 'mew') => {
    useMew.setState((s) => ({ chat: [...s.chat, { id: uid(), role, body, ts: Date.now() }] }))
  }
  window.__mewSayStream = async (chunks, gapMs) => {
    const reply = streamedReply()
    for (const c of chunks) {
      reply.append(c)
      await new Promise((r) => setTimeout(r, gapMs))
    }
  }
  window.__mewSayTool = (verb, target, state = 'done') => {
    useMew.setState((s) => ({
      chat: [
        ...s.chat,
        {
          id: uid(),
          role: 'tool',
          body: '',
          ts: Date.now(),
          tool: { name: 'scripted', verb, ...(target ? { target } : {}), state },
        },
      ],
    }))
  }
  window.__mewSayScenarios = (scenarios, body) => {
    const todayKey = dayKey(new Date(nowFn()))
    const full: StoredScenario[] = scenarios.map((sc, i) => {
      const t = sc.todayKey ?? todayKey
      return {
        id: sc.id ?? `scn-dev-${i + 1}`,
        name: sc.name,
        line: sc.line,
        todayKey: t,
        places: sc.places,
        dayLoad:
          sc.dayLoad ??
          sc.places.reduce<Record<string, number>>((acc, p) => {
            const key = addDaysKey(t, p.dayOffset)
            acc[key] = (acc[key] ?? 0) + p.durationMin
            return acc
          }, {}),
        ...(sc.picked ? { picked: true } : {}),
      }
    })
    useMew.setState((s) => ({
      chat: [
        ...s.chat,
        scenariosMsg(
          body ??
            `${spell(full.length)} ways this week could hold it — pick the one that feels right.`,
          full
        ),
      ],
    }))
  }
  window.__mewSayChoices = (choices, body) => {
    const msg = choicesMsg(
      body ?? 'which feels right?',
      choices.map((c, i) => ({ ...c, id: c.id ?? `c${i + 1}` }))
    )
    useMew.setState((s) => ({ chat: [...s.chat, msg] }))
  }
  window.__mewSetTurn = (thinking, workingStatus = null) => {
    useMew.setState({ thinking, workingStatus })
  }
  window.__mewSetQueued = (text) => {
    useMew.setState({ queuedSpeak: text })
  }
  window.__mewSetBrainSidecar = (status) => {
    useMew.setState({ brainSidecar: status })
  }
  window.__mewSetIdle = (minutes) => {
    useMew.setState({ lastActivityMs: nowFn() - minutes * 60_000 })
    useMew.getState().tick()
  }
  window.__mewMemoryKinds = () =>
    useMew.getState().memory.map((e) => ({ kind: e.kind, dayKey: e.dayKey }))
  window.__mewSimulatePull = (events) => {
    useMew.getState().simulatePull(events)
  }
  window.__mewOpenReview = () => {
    useMew.getState().openWeeklyReview()
  }
  window.__mewConfirmRule = (rule) => {
    useMew.getState().confirmTaskRule(rule)
  }
}
