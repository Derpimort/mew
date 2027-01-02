/* Core domain types. Product law is encoded here: a block can be open, done,
   or rolled — there is no failed/overdue/missed state anywhere in the system. */

import type { Rrule } from './recurrence'
import type { Scenario } from './scenarios'
import type { LearnedRule } from './prefs'
import type { OptionPreview } from './preview'

export type Tag = 'work' | 'private' | 'health' | 'rest'
export type BlockStatus = 'open' | 'done' | 'rolled'
export type Visibility = 'details' | 'busy' | 'hidden'
export type VisibleTag = Exclude<Tag, 'rest'>
/** A time-of-day band. The scheduler scores placement against it; a CONFIRMED
    rule (or the user's explicit ask) makes it FIRM (off-window collapses, like
    the meal seam), an inferred tag default stays the soft scorer term. Owned
    here so the resolver (prefs.ts) and the scorer (scheduler.ts) share it. */
export type TimeWindow = 'morning' | 'afternoon' | 'evening'

/** One event on one connected calendar. */
export interface CalendarLink {
  calId: string
  eventId: string
  /** task 263: a live calendar's event names its meeting by this (Google's
      iCalUID), so a file's copy meets it by UID. An .ics file's event id is
      its UID already, so a file's link holds none; a link pulled before this
      holds none until its next pull. */
  iCalUID?: string
}

export interface Block {
  id: string
  title: string
  tag: Tag
  /** the owner set this tag by hand (an edit or a retag): the pass that moves
      life blocks out of work (task 103) leaves it as they set it */
  tagBy?: 'owner'
  dayKey: string // YYYY-MM-DD (local)
  startMin: number // minutes from local midnight
  endMin: number
  protected: boolean
  status: BlockStatus
  calendarRefs: string[]
  estimateSource: 'user' | 'mew' | 'history'
  /** MEW placed this block itself as scaffolding (#123): a breather from the
      pacing pass, or a meal from the sustenance scaffold. Not the owner's work,
      so the weekly review never offers it to roll into next week. Unset for
      every block the owner asked for, including meals and rest they named. */
  placedBy?: 'pacing' | 'sustenance'
  /** Task 84: a day's shape laid this block (the store's setDay, on every
      piece it adds). "propose today again" reads the day's pieces from it:
      the ones a new shape may take back. A block the owner placed carries
      none, also once MEW has rolled it to another day. The mark holds for
      the day the shape laid the piece on: a piece that changes day (a roll,
      a move, a batch move) leaves it behind and is the owner's on its new
      day, and a move inside the day keeps it (week.onDay, task 245). */
  setBy?: 'shape'
  rolledToId?: string
  completedAt?: number
  /** Task 233: a block of the sample week a first run seeds carries its own
      print as seeded (domain/sampleWeek's samplePrint). While its print is
      still that one it is the sample's, and no calendar is sent it; a change
      of the owner's makes it theirs. Task 87 shares this mark. */
  sample?: string
  /** Set by "Start now" — a started block completes or gets interrupted; it
      never silently re-starts. */
  startedAt?: number
  /** Set when this block came IN from a connected calendar. External blocks are
      never pushed back out, and MEW never reschedules them (not ours to move).
      One meeting on several calendars is one block: `calId`/`eventId` name the
      copy it follows, and `alsoOn` the copies on the other calendars (the same
      iCalUID, or the same start, end and title), so a takeover tombstones
      every copy and a pull matches the block by any of them. */
  external?: CalendarLink & { alsoOn?: CalendarLink[] }
  /** SEC 5b (task 163): the calendar a block's words came from, once MEW took its
      event as the owner's own copy (a move, an edit, a split, a merge, a copy, a
      calendar let go; outsideText.ts's ownCopy). Someone else wrote that title, so
      the model reads it quoted, as it read the event. A title written anew drops it. */
  takenFrom?: string
  /** SEC 5d (task 222): the calendar whose event a block's TITLE repeats, when the
      block itself is MEW's own piece: one placed or retitled under an invite's words
      (12 characters of them in a row, or a short title that is not plain words,
      whole), by the model or the owner alike (modelCopy.ts's markOf). The model reads
      the title quoted, as it reads the event's. Unlike takenFrom, it says nothing of
      the block's time: the piece plans and yields as any other. */
  titleFrom?: string
  /** Optional events don't hard-block time: invisible to free-slot search,
      load math, the now-headline and close-the-loop; rendered as a thin tint. */
  optional?: boolean
  /** Does the block hold YOU, or just hold the clock (a 3h phone restore)?
      undefined ⇒ focus. Background never occupies the Focus center and is
      transparent to slot search — a different axis from optional, which
      holds no time at all. */
  attention?: 'focus' | 'background'
  /** An all-day calendar entry — a holiday, OOO, a birthday (#27). A THIRD axis
      beside optional (holds no time) and attention (holds the clock, not you):
      all-day holds neither — it is a label on the day, never a claim on time.
      Transparent to slot search, conflicts, load, live-now, rescue, nudges and
      insights through the one predicate week.isAllDay. It only ever arrives by
      calendar pull, and MEW never pushes one out. Stored with startMin =
      endMin = 0, so a reader that forgets the predicate meets a zero-length
      span that overlaps nothing. `false` is written only when a pull finds a
      load-healed block is really timed, so the heal never re-applies to it
      (undefined ⇒ never classified). */
  allDay?: boolean
  /** The inclusive LAST day of a multi-day all-day span: a Mon–Wed OOO is
      dayKey Mon + endDayKey Wed, one block. Absent ⇒ the entry covers dayKey
      alone. */
  endDayKey?: string
  /** Optional hard deadline (minutes from midnight), independent of endMin.
      With duration it yields latest-start math for the start-by nudge. */
  due?: number
  /** Task 107: why the block stands where it is, kept when MEW places or
      moves it and when the owner moves it, so "why is X there?" answers
      after the receipt has scrolled away. A block found away from the place
      its reason explains has moved since, by a step that keeps none. */
  why?: BlockWhy
  /** Links every block expanded from one user-created recurring rule (#159), so
      the whole series can be removed together while a single occurrence still
      deletes alone. Absent ⇒ a one-off block. */
  recurringBlockId?: string
  /** The rule that generated this occurrence — kept on each block so a
      save/load cycle preserves the series and a UI can show "repeats weekly".
      DAILY/WEEKLY only; recurrence is MEW's, never pushed to a calendar. */
  rrule?: Rrule
}

/** Task 107: a block's reason, in the owner's words where it has them. */
export interface BlockWhy {
  /** who set the place: MEW, or the owner (a drag, a typed move). Absent
      when the step that placed it keeps no reason yet */
  by?: 'mew' | 'owner'
  act: 'placed' | 'moved'
  /** the day of the act (YYYY-MM-DD) */
  on: string
  /** the place the reason explains */
  day: string
  start: number
  /** a move: where the block stood before it */
  from?: { day: string; start: number }
  /** the standing rule it follows, by its match ("paperwork") */
  rule?: string
  /** the owner's words that asked for it */
  ask?: string
  /** the bends its receipt named, in owner words */
  notes?: string[]
  /** a move MEW made to make room: what it cleared the way for */
  cleared?: string
  /** a day's shape laid it ("plan my day", a day proposal) */
  shape?: true
}

/** Task 107: "why is X there?" as the keyless floor reads it: the block as
    the owner named it, the place they named, and whether they asked about a
    move. `weekday` is 0 (Sunday) to 6. */
export interface WhyAsk {
  query: string
  moved?: boolean
  dayOffset?: number
  weekday?: number
  startMin?: number
}

export interface Capture {
  id: string
  title: string
  createdAt: number
  status: 'open' | 'placed' | 'done'
  placedBlockId?: string
  /** #348 inbox hints — the owner's optional shape for a captured intent that
      holds no time. `tag`/`durationMin` size the placement offer and pick the
      energy match; `energy` names the focus class outright when the owner knows
      it (else it's derived from tag+duration via #321). All optional: a bare
      "call the bank" carries none and behaves exactly as a #171 quick-capture. */
  tag?: Tag
  durationMin?: number
  /** the focus class hint, mirroring energy.FocusClass — kept inline so the core
      types file never cycles with energy.ts. undefined ⇒ fitOffers derives it. */
  energy?: 'deep' | 'admin' | 'health'
  /** #348 offer dedupe: the dayKey gbrain last OFFERED a slot for this item, so a
      proactive offer fires at most once per item per day. "not now" sets it too —
      a dismissal keeps the item waiting without re-nagging the same day. */
  lastOfferedDay?: string
}

/** #348: the inbox's name for a captured intent that holds no time (MEW law:
    optional/unscheduled events hold no time). An inbox item IS a Capture — the
    #171 substrate, so the same table, lifecycle, persistence, and export carry
    it with no new storage seam; #348 enriches it with the hints above and adds
    the deterministic, owner-confirmed placement offer (domain/inbox.fitOffers).
    Placed, it becomes an ordinary block and the mew is its completion. */
export type InboxItem = Capture

export type NudgeId =
  | 'right-size'
  | 'drift'
  | 'guard'
  | 'celebrate'
  | 'close-loop'
  | 'when-where'
  | 'protect-rest'
  | 'kinder-plan'
  | 'fresh-start'
  | 'break-smaller'
  | 'post-buffer'
  | 'next-up'
  | 'micro-break'
  | 'update' // system offer (desktop update staged), not an engine nudge
  | 'restore' // system offer (desktop backup found on first boot), not an engine nudge
  | 'reload' // system offer (a part that loads on first use did not arrive; state/reloadMew.ts), not an engine nudge
  | 'storage' // system line (this device did not take MEW's writes), not an engine nudge
  | 'held-copy' // system offer (task 109: a copy a reload's line kept on the desktop), not an engine nudge
  | 'start-by'
  | 'pref-drift'
  | 'delegate'
  | 'debrief'
  | 'heads-up'
  | 'morning-brief'
  | 'evening-wrap'
  | 'weekly-ritual'
  | 'learn-offer' // gbrain Pillar 1 (#327): a learned-rule offer — a store ritual, not an engine nudge
  | 'remove-done' // #334: an explicit done-block delete → a one-tap confirm (mews aren't walled off), not an engine nudge
  | 'weekly-review' // #346: the once-a-week "want your week in review?" offer — a store ritual, not an engine nudge
  | 'inbox-offer' // #348: gbrain OFFERS a fitting slot for a waiting inbox item — a store ritual (fitOffers), owner-confirmed, never auto-scheduled
  | 'estimate' // #322: the once-a-day plan-time "give them room?" offer — a store ritual, keyed by the day it fired on
  | 'scaffold-week' // #349: the once-a-week "rough out next week your usual way?" offer — a store ritual, keyed by the coming week

/** What can occupy a lastFired slot: an engine nudge id, the sustenance
    scaffold's daily pass (#299 — a store ritual, not an engine nudge), one
    rescue landing (#286) — `rescue:<calId>:<eventId>:<dayKey>:<startMin>`,
    one slot per landing so several live conflicts dedupe independently, one
    day-load guard (#301) — `dayload:<dayKey>`, its `key` holding the todayKey
    it fired on, so the same over-line day speaks at most once per calendar day
    — a back-to-back meeting observation (#302) — `buffer:<dayKey>`, one per
    day so a re-pull of the same tight pair never re-observes it — or one rest
    block asked about by protect-rest (#14) — `rest:<blockId>|<dayKey>`, so each
    rest gets its one ask. */
export type FiredKey =
  | NudgeId
  | 'sustenance'
  | 'day-proposal'
  /* task 221: a weekly review that came due inside quiet hours, held under
     its week's key for the first tick after them that week */
  | 'review-held'
  | `rescue:${string}`
  | `dayload:${string}`
  | `buffer:${string}`
  | `rest:${string}`

/** Per-slot last-fired marker (ts + contextual key). The engine's dedupe
    state, persisted through `Settings.nudgeLastFired` so once-per-day rituals
    (morning brief, evening wrap) hold across a restart. Rescue slots ride the
    same map (and thus the same mirror): small, TTL-swept by offerRescues. */
export type NudgeFiredMap = Partial<Record<FiredKey, { ts: number; key?: string }>>

export interface NudgeAction {
  id: string
  label: string
  kind: 'primary' | 'secondary'
  /** what the tap would do to the week (domain/preview.ts), for an action that
      changes it — the morning proposal's "use this day" carries one */
  preview?: OptionPreview
}

/** A clickable option chip on a mew message (#254 · offer_choices). A pick
    posts `reply` as the user's next turn — the chips never touch the week
    themselves. `picked` persists with the message so chips rehydrate inert. */
export interface ChatChoice {
  id: string
  label: string
  reply: string
  picked?: boolean
  /** the offer family a spent label belongs to, when its words need a next step */
  family?: 'series' | 'rescue' | 'ack' | 'todo'
  /** what the pick would do to the week (domain/preview.ts): every chip MEW
      posts carries one, `ghosts: []` when the pick leaves the week as it is.
      Optional on the type so chips stored before it rehydrate as they were. */
  preview?: OptionPreview
  /** the pick applies `preview` through the executor as one undo step, while
      the preview still describes the live week (an alternative MEW offers
      beside what it just did); otherwise, and without this, the pick speaks
      `reply` */
  appliesPreview?: boolean
  /** a way back MEW keeps open (MEMORY S6b, the restore's "put it back" and
      what follows it): live until it is picked or withdrawn, whatever is said
      in between */
  lasting?: boolean
  /** SEC 3 (task 115): the change a turn that read the web offered instead of
      making it: the tool call as the model sent it, and its line. The pick makes
      exactly this call through the executor, with its receipt and undo. */
  appliesTool?: { name: string; input: unknown; line: string }
  /** SEC 3: a taken line whose change was not made says what happened instead of
      ✓: 'asked' (the change asks first, below), 'unchanged' (it stays as it is) */
  result?: 'asked' | 'unchanged'
  /** a side chip beside a proposal's shapes (task 100: the day's start, an
      anchor's nearest room): its tap leaves the message's other options live */
  side?: boolean
}

/** A plan scenario as chat carries it (#293 · propose_scenarios): the engine's
    Scenario (an exact placement quote — id, name, line, todayKey, places,
    dayLoad) plus the pick state. `picked` persists with the message so the
    picker rehydrates settled — chips-pattern (#254): render never re-validates;
    staleness is checked at pick time against the live week. Type-only import
    of the engine shape, so persistence and the engine can never drift. */
export interface StoredScenario extends Scenario {
  picked?: boolean
  /** the scenario's places as ghosts (domain/preview.ts scenarioPreview) —
      every scenario MEW posts carries one */
  preview?: OptionPreview
  /** task 102: the week ask this option answers. A stale pick works it out
      again from the week as it stands, rather than re-quoting the places */
  week?: WeekAsk
}

/** One thing a week ask names (task 102): "paperwork 4h", "gaming 3
    sessions", "partner time long block", or a bare "fitness". */
export interface WeekItem {
  /** as the owner said it, without the amount or the scope words */
  title: string
  /** the minutes asked for the week */
  minutes?: number
  /** the sessions asked for the week */
  sessions?: number
  /** "long block": one longer block on the weekend */
  long?: boolean
  /** a session's or a single block's length, when no rule gives one (the
      executor resolves it as a plan's length is resolved) */
  lengthMin?: number
}

/** "plan my week: …" (`only` unset: the day rules and the budgets too) or
    "plan X this week" (`only`: just the items). No items: what the budgets
    still ask. */
export interface WeekAsk {
  items: WeekItem[]
  only?: boolean
}

/** A tool card's lifecycle (#282). `running` is only ever live — hydration maps
    any stored `running` to `interrupted`, so history can never wear a shimmer. */
export type ToolCardState = 'running' | 'done' | 'error' | 'interrupted'

/** The receipt of ONE executor tool invocation (#282), rendered as a compact
    activity card in the session log. Born at the executor seam in store.ts —
    the only place tools run — so a card always records real activity, never a
    model stream event. `verb`/`target` come from domain/toolCard.ts; `note` is
    the wrapper's short MEW-voiced settle line (error/interrupted). */
export interface ToolCard {
  name: string
  verb: string
  target?: string
  state: ToolCardState
  note?: string
}

export interface ChatMessage {
  id: string
  role: 'user' | 'mew' | 'nudge' | 'tool'
  body: string
  ts: number
  /* tool messages (#282): the executor receipt this row renders as a card */
  tool?: ToolCard
  /* mew messages: optional muted observation line */
  observation?: string
  /* mew messages: the model's pre-action reasoning snapshot — what it planned
     before any tool ran (#166). Captured only when the model exposes a thinking
     stream and the user opted in (Settings.showReasoning); a short, human-readable
     slice rendered as a collapsible note. Absent on every keyless/local turn. */
  reasoning?: string
  /* mew messages: clickable option chips (#254) — MEW's enumerable questions
     and offers, answerable with one tap. Chat-only by law: a pick posts the
     choice's reply as an ordinary user turn; the week changes only via tools. */
  choices?: ChatChoice[]
  /* mew messages: plan-mode scenario cards (#293) — named week-placements the
     user picks among. Chat-only data: proposing mutates nothing; the pick
     applies the stored places byte-exactly through the plan executor. */
  scenarios?: StoredScenario[]
  /* mew messages: what the reply drew on (PLANNER 4) — the pages a web search
     read, or the papers behind a keyless evidence answer. Data only; the row
     under the reply is the VIEW lane's to style. */
  sources?: SourceRef[]
  /* mew messages of a turn that searched the web (SEC 3): every page that search
     returned. A link in the message opens only to one of these; any other shows
     as plain text with its address. Absent on a turn that did not search. */
  linkable?: string[]
  /** SEC 3: the body shows as written, with no Markdown read in it: an offer's line
      quotes the model's words, and they show as plain text. */
  plain?: boolean
  /* mew messages: said while the profile was the untouched sample week
     (task 108). It is no part of the owner's story: the brain's chat digest
     leaves it out, and it stays in chat on this device. */
  sample?: true
  /* MEW's lines (SEC 5b, task 163): the words as the model reads them in a later
     turn's thread, kept from when the line was saved, when they name outside text
     (a calendar's title, a brain line). The screen reads `body`. */
  modelBody?: string
  /* nudge messages */
  nudgeType?: NudgeId
  nudgeLabel?: string
  footnote?: string
  actions?: NudgeAction[]
  resolved?: string // label of the action taken
  payload?: Record<string, string | number> // action context (blockId, dayKey, …)
}

/** One source a reply drew on (PLANNER 4): a web page a provider search read,
    or a paper's DOI link from the evidence table. http(s) only. */
export interface SourceRef {
  url: string
  title?: string
  /** a short line from the page, when the search itself returned one: the text
      a keyed Claude search cited, or an evidence paper's finding. At most
      PREVIEW_MAX characters (domain/sources.ts); never fetched. */
  preview?: string
}

/** A standing rule the user stated, structured enough to apply later. The
    last six are the planner's (PLANNER slice 2): what matters most, weekly
    budgets, and the shapes of a day. */
export type PrefKind =
  | 'time-default'
  | 'duration-default'
  | 'flexibility'
  | 'ordering'
  | 'fact'
  | 'priority'
  | 'budget'
  | 'anchor'
  | 'flex'
  | 'float'
  | 'if-then'
/* every PrefKind once, so a new kind fails tsc here by name */
const PREF_KIND_SET: Record<PrefKind, true> = {
  'time-default': true,
  'duration-default': true,
  flexibility: true,
  ordering: true,
  fact: true,
  priority: true,
  budget: true,
  anchor: true,
  flex: true,
  float: true,
  'if-then': true,
}
/** Every PrefKind, in declaration order: the remember tool's enum and the
    readers that check a kind read this one list. */
export const PREF_KINDS = Object.keys(PREF_KIND_SET) as PrefKind[]

export type Dow = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'

/** The structured half of a planner rule (PLANNER slice 2, design 1.1): plain
    JSON beside the words, so the brain's page carries it as-is. Clock values
    are minutes from midnight. */
export type PrefSpec =
  /** 1 matters most; `tag` names the area when the match is a tag word */
  | { t: 'priority'; rank: number; tag?: Tag }
  /** a weekly budget, in minutes or in sessions ('count') */
  | {
      t: 'budget'
      unit: 'min' | 'count'
      floor?: number
      target?: number
      cap?: number
      /** at least this much on each of `days` (or every weekday) */
      dailyFloorMin?: number
      days?: Dow[]
    }
  /** a fixed point of the day, kept within its tolerance */
  | {
      t: 'anchor'
      atMin: number
      durationMin?: number
      toleranceMin: number
      weekendToleranceMin?: number
    }
  /** a length range that starts anywhere in a window */
  | {
      t: 'flex'
      minMin: number
      maxMin: number
      earliestStartMin: number
      latestStartMin: number
      skippable?: boolean
    }
  /** time held for one of several uses */
  | {
      t: 'float'
      startMin: number
      endMin: number
      uses: string[]
      useByDay?: Partial<Record<Dow, string>>
    }
  /** prose for the model: a preference it weighs, written as when → then */
  | { t: 'if-then'; when: string; then: string }

export interface PrefPayload {
  kind: PrefKind
  /** what the rule is about — "gym", "order lunch", "deep work" */
  match: string
  /** the rule itself — "starts 07:00", "45m", "stays where it is" (older
      rules say "never moves"; both still read) */
  value: string
  /** the user's own words, kept verbatim */
  stated: string
  /** the planner's structured rule (PLANNER slice 2); absent on the older kinds */
  spec?: PrefSpec
  /** told by the owner, or offered from what they do and confirmed */
  source?: 'stated' | 'observed'
  /** SEC 5b: the calendar whose event's words the match repeats (modelCopy.ts markOf),
      set when it is remembered; the model reads that match quoted */
  takenFrom?: string
  /** SEC 5b: the match repeats a line the brain gave the model, set when it is
      remembered; the model reads that match quoted as the brain's */
  fromBrain?: true
}

export type MemoryKind =
  | 'completed'
  | 'rolled'
  | 'drift'
  | 'interruption'
  | 'nudge_outcome'
  /** task 94, B9: the owner quieted this nudge kind; undo drops the row */
  | 'nudge_mute'
  | 'rest_kept'
  | 'rest_skipped'
  | 'preference' // a stated standing rule (the brain-off home for remember)
  | 'learned_rule' // gbrain Pillar 1 (#327): a rule confirmed from repetition — state, never ages out
  | 'dismissed_rule' // #327: a candidate the user rejected — never offered again
  | 'forgotten_pref' // #15: a standing rule the owner forgot — a tombstone over the brain's copy
  | 'weekly_summary' // consolidation artifact — old raw events compacted per ISO week

export interface MemoryEvent {
  id: string
  ts: number
  kind: MemoryKind
  dayKey: string
  /** the device the event was created on (MEMORY: the brain outbox stamps it,
      migration stamps older rows); travels with the row everywhere */
  by?: string
  /** Last time a weekly summary folded in another night's events. */
  foldedAt?: number
  tag?: Tag
  plannedMin?: number
  deep?: boolean
  /* pattern fuel (GBrain): which block, when it sat in the day */
  title?: string
  startMin?: number
  endMin?: number
  /** whether the completed block held your focus or ran in the background —
      the fourth signal repetition-learning reads (#327). undefined ⇒ focus. */
  attention?: 'focus' | 'background'
  /** task 78 (M12): the block a completion belongs to, so its un-complete
      takes back its own (rows written before it match by their moment) */
  blockId?: string
  nudgeType?: NudgeId
  outcome?: 'accepted' | 'declined' | 'ignored'
  /* preference payload (kind:'preference') */
  pref?: PrefPayload
  /* the confirmed/dismissed learned rule (kind:'learned_rule'|'dismissed_rule',
     #327). A dismissal carries only `match`; a confirmation the full rule. */
  rule?: LearnedRule
  /** a dismissal MEW made because a delete in the brain let the rule go
      (MEMORY S4), not the owner's own "not a rule". It travels with the row,
      so a restore onto another machine still reads it as the brain's */
  letGo?: true
  /** task 185: a row of the sample history 2026.9.0's first-run seed wrote
      (domain/sampleHistory). It stays on this device: on no brain page, kept
      raw by the fold, and in every backup, until the owner sends it too. It
      travels with the row, as `letGo` does. */
  sample?: true
  /* weekly_summary payload */
  summary?: {
    completed: number
    rolled: number
    deepMin: number
    restKept: number
    restSkipped: number
    drifts: number
  }
}

export interface ConnectedCalendar {
  id: string
  name: string
  who: string
  provider: 'google' | 'outlook' | 'caldav' | 'ics'
  /** 'live' syncs two-way; 'import' is an .ics snapshot; demo rows are 'simulated'. */
  kind?: 'live' | 'simulated' | 'import'
  /** Inbound events land in the week under this tag (PRD §4). */
  defaultTag?: VisibleTag
  /** We pull from read-only calendars but never push. */
  readOnly?: boolean
}

export type RoutingMatrix = Record<string, Record<VisibleTag, Visibility>>

/** The meals the standing scaffold owns (#299, v0.5 16b). Breakfast and
    snacks stay the user's own asks — the scaffold covers the two meals the
    morning instruction kept repeating. */
export type ScaffoldMealId = 'lunch' | 'dinner'
/** Per-meal scaffold knobs: the window the meal may land in (minutes from
    midnight) and how long it holds. A remembered pref recenters the window;
    these govern otherwise. */
export interface ScaffoldMealPlan {
  startMin: number
  endMin: number
  durationMin: number
}
/** Window defaults mirror the circadian anchors (sustenance.MEAL_WINDOWS —
    a test pins them equal); durations are kind defaults, not prescriptions. */
export const DEFAULT_SUSTENANCE_MEALS: Record<ScaffoldMealId, ScaffoldMealPlan> = {
  lunch: { startMin: 12 * 60, endMin: 14 * 60, durationMin: 45 },
  dinner: { startMin: 18 * 60 + 30, endMin: 20 * 60 + 30, durationMin: 60 },
}

/** The plannable day (#22): the hours placement looks in, minutes from
    midnight. A same-day span (no past-midnight bounds), and a separate fact
    from quietHours — "don't notify me" is not "I never schedule anything". */
export interface PlannableHours {
  startMin: number
  endMin: number
}
/** 08:00 keeps every placement inside the old working day byte-identical;
    22:30 is the ceiling find_slot and nextSlotAfter already searched to. */
export const DEFAULT_PLANNABLE_HOURS: PlannableHours = { startMin: 8 * 60, endMin: 22 * 60 + 30 }

export type PetId = 'cat' | 'dog' | 'fox' | 'bunny' | 'bird'

/** Plan mode's auto-offer gear (#293) — see Settings.planMode. */
export type PlanMode = 'auto' | 'always' | 'off'

export interface Settings {
  calendars: ConnectedCalendar[]
  matrix: RoutingMatrix
  /** `calId:eventId` of imported events the user deleted or took ownership of
      (moved/edited). A re-sync must not resurrect them. Optional — absent ⇒ []. */
  dismissedEvents?: string[]
  /** Task 81: how far each recurring series is filled, by series id: the day
      its rule counts from and the last day filled (domain/seriesFill.ts).
      Machine state like dismissedEvents: a day at or before `through` is
      never filled again, so an occurrence the owner deleted or moved stays
      as they left it. Absent for a series ⇒ read from its blocks. */
  seriesFill?: Record<string, import('./seriesFill').SeriesFill>
  /** Theme follows pet (PRD §3b): the pet swaps only the accent pair. */
  pet: PetId
  themeMode: 'carbon' | 'white'
  /** Interface (prose/sans) font — drives `--font-sans` only. Mono and numerals
      stay JetBrains Mono regardless. Default 'hanken', so existing users see no
      change; all options are self-hosted (no network fetch). */
  uiFont: 'hanken' | 'open-sans' | 'system'
  browserMirror: boolean
  quietHours: { startMin: number; endMin: number } // 18:30–08:30 default, wraps midnight
  /** Where auto-placement, find_slot and suggest_slots look (#22). Independent
      of quietHours: changing one never moves the other. */
  plannableHours: PlannableHours
  /** Once-a-day ritual times, minutes from midnight (#285). The morning brief
      posts at briefMin (default 8:30 — exactly where default quiet hours end,
      so the boundary resolves to "posts at 8:30"); the evening wrap at wrapMin
      (default 17:30). The engine owns the once-per-day key; the quiet-hours
      queue owns delivery timing. */
  briefMin: number
  wrapMin: number
  /** The weekly planning ritual's time (#304), minutes from midnight: Sunday
      at this time MEW posts one shaping invite per ISO week (default 17:00 —
      ahead of default quiet hours, so the boundary resolves to "posts at
      17:00"). Once-per-week rides the persisted weekKey, same law as the
      daily rituals' once-per-day. */
  weeklyRitualMin: number
  /** Engine dedupe state — machine state like dismissedEvents/brainBackfillAt,
      not a preference. Persisting it is what makes "fired today" survive a
      restart (the brief/wrap once-per-day law); hydrate seeds the engine from
      it. Absent ⇒ nothing has fired yet. */
  nudgeLastFired?: NudgeFiredMap
  /** DS-1: the print of the demo week this profile was seeded with
      (state/seedPrint.ts), kept until the owner makes the profile theirs.
      While the profile is still that untouched seed, a backup already on disk
      stays as it is. Absent ⇒ not seeded here, or the owner's now. */
  seedPrint?: string
  /** Task 87: the demo week went here ("later — an empty week" ended
      onboarding on it), so a later start that finds the week empty never
      seeds it back. */
  sampleLetGo?: true
  /** DS-1: a seeded boot's restore offer holds the disk. 'offer': the offer
      is open and the profile is still the untouched seed, so no backup is
      written and the brain waits; 'keep': mew-backup.json is kept under a
      dated name before the next backup is written (an offer declined, a
      backup that did not open, or a profile that became the owner's while
      the offer was open). Absent ⇒ backups are written as usual. */
  backupHold?: 'offer' | 'keep'
  /** DS-1: the file in Documents/MEW the restore offer brings back while it
      is open or still owed: mew-backup.json, or the dated copy kept from it.
      Absent ⇒ no offer is open. Machine state, like backupHold. */
  backupOffer?: string
  /** DS-1 (task 113): the dated copy kept of mew-backup.json after an
      import answered the offer it was owed to, so a put-back of that import
      offers the kept copy again. The next import lets it go. Machine state,
      like backupHold. */
  backupKept?: string
  /** DS-1 ruling 7 (#291 round 2): the dated copy in Documents/MEW this
      profile writes while mew-backup.json is held, by its file name (the day
      is in it), so a start later that day rewrites that one. It goes with
      the hold. Machine state, like backupHold. */
  backupDated?: string
  /** PERF 22: the local day this device last wrote its dated copy of a
      backup (Documents/MEW/mew-backup-<day>.json). The day's first backup
      writes one, the rest keep mew-backup.json current, and a start later
      that day writes none. Machine state, like backupHold. */
  backupDatedDay?: string
  /** Task 305: the tag of each restore's way-back copy on this device's
      disk (Documents/MEW), by file: the id of the restore whose copy it
      holds, set as that copy is first written, and moved to the earlier
      file when a later restore keeps it there. The line about a copy that
      reads cut off carries it, so it is said once per copy. A random id
      MEW makes, nothing of the copy's contents. Machine state, like
      backupHold. */
  wayBackTags?: { restore?: string; earlier?: string }
  /** The standing day-scaffold (#299, v0.5 16b): each morning, after the
      brief, the day's missing meals + paced breathers join the day proposal
      (PLANNER slice 6) and land on the owner's tap, through the executor.
      'off' leaves the meals out of the proposal. */
  sustenance: 'on' | 'off'
  /** Per-meal window/duration the scaffold places with (see ScaffoldMealPlan). */
  sustenanceMeals: Record<ScaffoldMealId, ScaffoldMealPlan>
  showScience: boolean
  /** Show the model's pre-tool reasoning snapshot in the session log (#166).
      Off by default: turning it on asks Anthropic models to think before acting
      (a small extra cost/latency on the user's own key), then renders that plan
      as a collapsible note. Off ⇒ no thinking is requested and nothing shows —
      the same graceful degradation as a keyless turn. Anthropic-only for now
      (see PROVIDER_CONTRACT.reasoning); other providers ignore it. */
  showReasoning: boolean
  modelLocation: 'remote' | 'local'
  /** Which remote brain answers (BYO key either way). */
  remoteProvider: 'anthropic' | 'openai'
  anthropicKey: string
  /** Active model per provider — chosen in Settings, or any id typed in
      (model ids change often, so the picker is a convenience, not a fence). */
  anthropicModel: string
  openaiKey: string
  openaiModel: string
  ollamaUrl: string
  ollamaModel: string
  /** Google OAuth client ID (Web) from the user's own Cloud project — BYO
      credentials, same ethos as BYO key; there is no MEW server to hold one. */
  googleClientId: string
  overnightConsolidation: boolean
  mewName: string
  /** GBrain (optional): a `gbrain serve` endpoint MEW writes senses to and
      recalls from. BYO endpoint + token, off by default — the insights floor
      never depends on it. */
  brainEnabled: boolean
  brainUrl: string
  brainToken: string
  /** Where the brain lives: the desktop-managed sidecar, any gbrain serve
      you run, or a Supabase-backed serve — all the same wire contract. */
  brainMode: 'sidecar' | 'endpoint' | 'supabase'
  /** Recall scope: MEW's own pages only (default) or the whole shared brain
      — strictly opt-in; whole-brain in a calendar is noise until it isn't. */
  brainScope: 'mew' | 'all'
  /** MEMORY S6: the brain is where MEW keeps its memory (every change saved
      on this device first). Unset: on with the desktop's built-in brain;
      with your own gbrain MEW asks once, since memory would then leave this
      device. Off: the copy on this device is the record. */
  brainRecords?: boolean
  /** MEMORY S6: MEW has asked once whether your own gbrain keeps its memory */
  brainRecordsAsked?: boolean
  /** task 185: the owner tapped "send them too", so the sample history an
      earlier MEW started this profile with goes to the brain as theirs, and
      no later start marks it again. A profile key: it follows the memory. */
  sampleSent?: true
  /** Backfill ledger (#249), machine state like dismissedEvents — not a
      preference. Per-brain watermark: the newest event ts that brain has
      already been OFFERED (live dispatch or replay), keyed by
      effectiveBrainKey, so switching brains replays the gap into the one
      that missed it and never re-offers to one that saw it. Absent ⇒ that
      brain has been offered nothing yet. */
  brainBackfillAt?: Record<string, number>
  /** The evening debrief pages a brain has yet to take (task 108), machine
      state like brainBackfillAt: kept from the evening until a reachable
      brain stack takes the page, keyed by effectiveBrainKey. */
  brainDebriefOwed?: { key: string; day: string; body: string }[]
  /** Block events a brain has yet to hear that memory keeps no row of, so
      the backfill cannot offer them (task 88): a completion taken back while
      the brain was away, and an undo's own line. Machine state like
      brainDebriefOwed, keyed by effectiveBrainKey. */
  brainEventsOwed?: {
    key: string
    kind: 'completed' | 'rolled' | 'interrupted' | 'reopened'
    ts: number
    title: string
    tag: Tag
    dayKey: string
    startMin: number
    endMin: number
  }[]
  /** Quick-capture default (Cmd/Ctrl+Shift+C, #171): 'open' queues a capture
      with no when-where interrupt; 'auto-place' drops it in the first free
      30-min slot today, falling back to 'open' when the day is full. Default
      'open' — suggest, don't seize. */
  quickCaptureMode: 'open' | 'auto-place'
  /** OS-global quick-capture hotkey (#284, desktop shell only): a Tauri
      accelerator string the shell registers system-wide; null = disabled.
      Only a binding the OS accepted persists — the Settings row validates by
      attempting registration. The in-app ⌘/Ctrl+Shift+C handler is
      independent and always on. */
  globalCaptureHotkey: string | null
  /** Plan mode's auto-offer gear (#293): when does a multi-task ask get the
      scenario picker instead of a one-pass placement? 'auto' (default) offers
      it at 3+ new un-pinned items, 'always' already at 2, 'off' never — the
      pre-picker behavior. Steers both the model (tool advertising) and the
      keyless rules floor, so the gear means the same thing with zero keys. */
  planMode: PlanMode
  /** First-run state, not a preference: false until the guided concept tour
      (Focus/Week/Talk) is dismissed or completed, then true forever. There is
      deliberately no Settings control to re-show it — the three pillars are
      learned in context after the first pass (NN/g: onboarding shouldn't
      return). Clearing storage is the only reset. */
  hasSeenOnboarding: boolean
  /** #302 (v0.5 item 13): a prep/decompress buffer MEW keeps around EXTERNAL
      (calendar) meetings for its OWN placements — deep work lands shy of a
      meeting's edges. Minutes; presets 0/5/10/15. 0 (default) = off, so the
      placement paths reproduce today's behavior byte-for-byte. External events
      never move; only MEW's candidate generation honors it. */
  meetingBufferMin: number
  /** #321: energy-fit planning — deep work placed where you DEMONSTRABLY finish
      it (learned from completions, never a textbook curve) and admin batched.
      'on' (default) only ENGAGES once the data floor is met (a real
      energyProfile) or a stated batch/deep rule forces it — a fresh profile
      behaves exactly as today. 'off' omits the energy-fit scenario always. */
  energyFit: 'on' | 'off'
  /** #322: estimate correction at plan time — size blocks to how they REALLY
      run, per task-type (deep work vs admin, learned from completion lateness).
      'off' (default) is byte-identical to today. 'ask' offers ONE chip nudge
      after a plan places under-booked work of a run-long kind ("give them
      room?"). 'always' silently pre-sizes the plan-mode scenario picker. A
      duration stated in the ask is never touched, in any mode. */
  estimateAutosize: 'off' | 'ask' | 'always'
  /* PLANNER 4: cited web research. 'on' (default) lets a keyed Anthropic or
     OpenAI turn search the web, at most three searches a turn, and cite its
     sources under the reply. The searches run at the user's provider, billed
     to their key per search plus the tokens the results add. 'off' sends no
     search tool. Local and keyless turns
     answer from the built-in evidence table either way. On the Claude plan
     (ACCESS 2) it decides whether the installed Claude Code gets its own
     WebSearch tool; those searches count toward the owner's plan. */
  webResearch: 'on' | 'off'
  /** ACCESS: use the owner's provider key or their existing plan sign-in. */
  modelAccess: 'key' | 'plan'
  claudePlanModel: string
  /** Task 195: the owner chose, in Settings, to run this device's Claude Code on the plan
      with any ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN in MEW's environment set aside.
      This device's own: a restore keeps it, and a backup carries none. Absent until chosen. */
  claudeKeysAside?: true
  chatgptPlanModel: string
  /** The desktop loopback tool listener; no bearer is valid until MEW mints one. */
  mcpServer: boolean
}

/* The Rive "PixieMachine" input contract — PRD §6. The placeholder SVG and the
   future pixie.riv are two renderers of exactly this. */
export interface PixieInputs {
  mood: 'healthy' | 'drowsy' | 'rundown'
  resting: boolean
  pace: number // 0–1 rolling sustainability score
  attention: boolean // a nudge is waiting in chat
}

/* The scopes a clear reads: one list for the tool's schema, its dispatch and the
   web gate, so a scope the tool clears is always one the gate offers (task 78, m8) */
export const CLEAR_SCOPES = [
  'today',
  'tomorrow',
  'week',
  'upcoming',
  'morning',
  'afternoon',
] as const
export type ClearScope = (typeof CLEAR_SCOPES)[number]

export interface ScheduleIntent {
  /** insights: read-only — surface what local memory computed (#287); no fields.
      list: read-only — itemize the day/week's blocks (#333); carries `list`.
      rules: read-only — the standing rules, grouped (task 107); no fields.
      why: read-only — what placed a block (task 107); carries `why`. */
  kind:
    | 'plan'
    | 'complete'
    | 'uncomplete'
    | 'move'
    | 'capture'
    | 'undo'
    | 'clear'
    | 'remove'
    | 'edit'
    | 'resize'
    | 'duplicate'
    | 'relmove'
    | 'split'
    | 'swap'
    | 'silence'
    | 'merge'
    | 'batch'
    | 'remember'
    | 'forget'
    | 'priorities'
    | 'fit'
    | 'budgets'
    | 'proposeDay'
    | 'chat'
    | 'insights'
    | 'list'
    | 'giveRoom'
    | 'rules'
    | 'why'
  /** clear: which open MEW-placed blocks to remove (mews + calendar events never) */
  scope?: ClearScope
  /** edit: changes to apply to the matched block */
  edit?: {
    startMin?: number
    endMin?: number
    durationMin?: number
    title?: string
    tag?: Tag
    attention?: 'focus' | 'background'
    due?: number
    /** A relative duration delta in minutes (#320): "make it longer" (+15),
        "give it another 30" (+30), "shorten it by 15" (−15). The executor
        applies it against the referent's CURRENT length after resolution —
        parse.ts stays pure and never reads the block. */
    relDurationMin?: number
  }
  /* plan */
  places?: {
    title: string
    tag: Tag
    dayOffset?: number // relative to today; engine resolves weekday words
    dayKey?: string
    startMin?: number
    endMin?: number
    durationMin?: number
    protected?: boolean
    attention?: 'focus' | 'background'
    due?: number
    /** A standing recurrence (DAILY/WEEKLY) — execPlan expands it into one
        block per occurrence, all linked by recurringBlockId (#159). */
    rrule?: Rrule
    /** #117: "tonight" / "this evening" / "after dinner" with no clock time —
        placed in the evening, from the classic day's end; "add X this
        afternoon" (task 93) inside the afternoon */
    window?: TimeWindow
    /** #117: "after dinner" — the evening, and after that day's dinner too */
    afterDinner?: boolean
    /** "next friday" said on a Friday: a week on, with today one tap away */
    aWeekOn?: boolean
    /** "add": a new block, even beside one of the same name that day */
    fresh?: boolean
    /** a bare "at 7", read as 19:00, with 7:00 one tap away */
    halfDay?: boolean
    /** task 161 (round 2): a series read from "every …" is offered before
        it is made: the line, the chip that makes it ("repeat …"), and the
        chip that holds its first day alone */
    offer?: {
      prompt: string
      series: { label: string; reply: string; family?: 'series' }
      once: { label: string; reply: string; family?: 'series' }
    }
    /** "every month": the words left the title, and the block is held once */
    repeatOnce?: boolean
    /** task 161 (round 5): a plain series, made as typed; the chip that keeps
        its first day alone and takes the rest back */
    oneDay?: { label: string; body: string }
    /** task 86 (e): a weekly time said as a standing fact ("team sync tuesdays
        10:00"): its receipt names the length, and one already standing on that
        day and time makes nothing new */
    standing?: true
    /** the rest of a range past midnight: its bends are said on the first piece */
    continues?: boolean
    /** the day came from a date the owner said ("on the 3rd"): the receipt
        names the date (task 144) */
    dated?: boolean
  }[]
  /** `part`: the part of the day the line named ("free up tomorrow morning"),
      for the receipt (task 93) */
  frees?: { dayKey: string; startMin: number; endMin: number; label: string; part?: TimeWindow }[]
  /** the keyless floor's plan: what the line said past the blocks it placed
      (task 73), each as said, and the same ask again when it is a time, a
      day or a length alone ("block focus 1-3") */
  left?: { said: string; again?: string }[]
  /* complete / move / remove */
  query?: string
  /** swap: two named blocks trade day and start, each keeping its own length */
  swap?: {
    first: string
    second: string
    firstAt?: string
    secondAt?: string
  }
  /** complete/move/edit: the TARGET block's start time ("19:45") pinning which
      of several same-named blocks to act on — name AND time together address
      exactly one (#334). Distinct from toStartMin (a move's new start) and from
      edit.startMin (a retime); remove keeps its own `remove.at`. */
  at?: string
  /** move: the TARGET block's own day, when the ask named one ("move the gym on
      wednesday to 15:00"). #160: move now reads the same day phrases remove has
      read since #72 — today/tomorrow, "on <weekday>", "<weekday>'s", "this
      <weekday>" — through the same reader, so one vocabulary addresses a block
      whichever verb is acting on it. Distinct from toDayKey, which is where the
      block is going. A weekday at the FRONT of a title ("the friday demo") is
      the title's and never a day, on both verbs: #72's decision, pinned.
      uncomplete (task 88, finding B): the done block's day, read inside this
      week, past days included, so it may be negative; yesterday counts too. */
  fromDayOffset?: number
  /** a keyless "put paperwork at 22:00": a move when a block answers to the
      name, and these words go to the inbox when none does */
  orCapture?: string
  toDayKey?: string
  toStartMin?: number
  /** keyless move: the destination was a bare hour, so a start outside the
      owner's hours asks before anything moves. */
  bareHour?: boolean
  /** keyless move: for a bare 1–7, its morning reading, offered when that time
      sits inside the owner's hours. */
  morningStartMin?: number
  /** move: a relative start shift in minutes (#320): "30 min earlier" (−30),
      "push it back an hour" (+60). The executor computes the absolute start
      from the referent's CURRENT start after resolution, on the same day —
      today move needs an absolute target, so the relative math lives there. */
  relStartMin?: number
  /** remove: pin which of several same-named blocks ("22:30"), or drop all */
  remove?: { at?: string; all?: boolean; dayOffset?: number }
  /** edit/remove/batch: the recurring-edit scope a scope word named (#343) —
      'this' (just this one), 'following' (this & the ones after), 'series' (the
      whole set). Absent on a series block ⇒ the executor asks with chips. A
      batch reads it the same way (#75 slice 3), so one vocabulary answers a
      single edit and a sweep alike. */
  seriesScope?: 'this' | 'following' | 'series'
  /* capture / chat */
  title?: string
  reply?: string
  /** keyless help: working asks, each one a chip (task 94, B2) */
  help?: true
  /** the keep-a-rule chip shows the form without writing it */
  helpRule?: true
  /** a correction captures nothing: undo first, and a wrong day also offers
      tomorrow and a day pick (task 94, B3) */
  correction?: 'wrong' | 'day'
  /** the day-pick chip's own ask */
  pickDay?: true
  /* remember */
  pref?: PrefPayload
  /** task 86 (d): more records the same words wrote ("fitness 3 times a
      week, 40 min": the budget and the length), kept in the same step */
  more?: PrefPayload[]
  /** task 86: a rule said in plain talk; its receipt carries the way back */
  plain?: true
  /** task 86 (g): a sentence that reads as a standing rule and fits no kind,
      kept in the owner's words with "make it a to-do" one tap away */
  note?: true
  /** forget (PLANNER slice 2): the standing rule to let go of, by its match
      (every kind with that match when `kind` is absent) */
  forget?: { kind?: PrefKind; match: string }
  /** task 86: a capture in place of the rule its words were kept as ("make
      it a to-do"): that record, as its line wrote it, goes, and what stood
      under its name before that line stands again */
  letGo?: PrefPayload
  /** priorities (PLANNER slice 2): set the whole ranked list, show it, or move
      one entry to a rank (1 = first; 'last' = the end). `named: false` marks
      a move whose words name a rank alone ("put dinner last"): it moves an
      entry already ranked, and offers to add anything else */
  priorities?:
    | { op: 'set'; order: string[] }
    | { op: 'show' }
    | { op: 'move'; match: string; to: number | 'last'; named?: boolean }
  /** fit (PLANNER slice 3): does this day (0–13 days out) hold what the
      owner's rules ask of it — read-only */
  /** `week`: the week from today asked about as a week (task 101) */
  fit?: { dayOffset: number; week?: boolean }
  /** budgets (PLANNER slice 3): how the week stands against one budget (by
      its match) or all of them — read-only */
  budgets?: { about?: string }
  /** why (task 107): the block a "why is X there?" asks about — read-only */
  why?: WhyAsk
  /** proposeDay (PLANNER slice 6): shape one day (0–6 days out); `apply`
      sets it at once ("plan my day"), otherwise it is offered as chips
      ("propose today") */
  proposeDay?: { dayOffset: number; apply: boolean }
  /** list: which day(s) to itemize (a 0–13 day offset, or the whole week) and
      an optional tag filter (#333) — read-only, mutates nothing. `next` names
      the block in progress or the next open one; `at` asks whether that minute
      is free (task 94, B1). `progress` reads the day's done and open counts
      (task 94, B8). */
  list?: { day: number | 'week'; tag?: Tag; next?: true; at?: number; progress?: true }
  /** resize (#335): a duration-only change that keeps the block's start —
      durationMin sets an absolute length, relDurationMin a signed delta
      ("30 min longer" = +30). The executor keeps the start and moves only the
      end; the target is the `query` (+ `at`/`seriesScope` like edit). */
  resize?: { durationMin?: number; relDurationMin?: number }
  /** duplicate (#335): copy the matched block to another day/time — the
      original stays put and the copy is a new independent block. toDayOffset/
      toStartMin place it (absent time ⇒ the source's clock, or the next free
      slot within the same day); rrule makes the copy a repeating series (#159). */
  duplicate?: { toDayOffset?: number; toStartMin?: number; rrule?: Rrule }
  /** relmove (#335): a relative nudge with no absolute time — 'earlier'/'later'
      shift the start by amountMin (default 30) on the same day, 'next_day' moves
      one day on at the same clock, 'next_free' relocates to the soonest clear
      slot from now. The target is the `query` (+ `at`). */
  relmove?: { direction: 'earlier' | 'later' | 'next_day' | 'next_free'; amountMin?: number }
  /** split (#73): split the `query` block (+ `at`/`seriesScope` like edit)
      around a gap or into contiguous halves. The gap is a clock range
      (gapStartMin/gapEndMin) or another block (aroundQuery + aroundAt). `into`
      instead requests halves or a stated first-piece length. dayOffset pins
      the day when the ask names one. */
  split?: {
    gapStartMin?: number
    gapEndMin?: number
    aroundQuery?: string
    aroundAt?: string
    /** two contiguous pieces, evenly or with the first piece's stated length */
    into?: 'halves' | { headMin: number }
    /** the owner confirmed the stated first piece and the unequal remainder */
    restApproved?: boolean
    dayOffset?: number
    /** the rescue chip's explicit length to keep after the gap ("keep 45m after"),
        carried when a split chip re-asks; absent ⇒ the rest of the block's length */
    tailMin?: number
  }
  /** merge (#74): join the matched same-tag blocks on one day into one block —
      the first keeps its id and spans the run. The target is the `query`; `at`
      pins the run's first block, `dayOffset` its day. */
  merge?: { dayOffset?: number }
  /** batch (#75): one op over the blocks a selector picks on one day — a shift
      by minutes ("push everything after 3pm back an hour") or a move to another
      day ("move all of today's work to tomorrow"). A wide batch is offered with
      the exact list first; `confirmCount` and `confirmToken` are the count and
      the list token the owner said yes to. */
  batch?: {
    dayOffset?: number
    afterMin?: number
    beforeMin?: number
    tag?: Tag
    titleQuery?: string
    op: 'shift' | 'moveToDay' | 'setTag'
    deltaMin?: number
    toDayOffset?: number
    /** setTag (#75 slice 2): the tag the selection takes */
    toTag?: Tag
    confirmCount?: number
    confirmToken?: string
  }
  /** giveRoom (#322): the "give them room" chip's ask — resize the just-placed
      blocks of this focus class up to how the kind really runs. The union is
      spelled inline (not imported from energy) to keep types.ts a leaf. */
  focusClass?: 'deep' | 'admin' | 'health'
}

export const DEFAULT_SETTINGS: Settings = {
  calendars: [],
  matrix: {},
  pet: 'cat',
  themeMode: 'carbon',
  uiFont: 'hanken',
  browserMirror: true,
  quietHours: { startMin: 18 * 60 + 30, endMin: 8 * 60 + 30 },
  plannableHours: DEFAULT_PLANNABLE_HOURS,
  briefMin: 8 * 60 + 30,
  wrapMin: 17 * 60 + 30,
  weeklyRitualMin: 17 * 60,
  sustenance: 'on',
  sustenanceMeals: DEFAULT_SUSTENANCE_MEALS,
  showScience: true,
  showReasoning: false,
  modelLocation: 'remote',
  remoteProvider: 'anthropic',
  anthropicKey: '',
  anthropicModel: 'claude-sonnet-5',
  openaiKey: '',
  openaiModel: 'gpt-5.4-mini',
  ollamaUrl: 'http://localhost:11434',
  ollamaModel: 'llama3.2',
  googleClientId: '',
  overnightConsolidation: true,
  mewName: 'Pixie',
  brainEnabled: false,
  brainUrl: 'http://localhost:3131',
  brainToken: '',
  brainMode: 'endpoint',
  brainScope: 'mew',
  quickCaptureMode: 'open',
  globalCaptureHotkey: 'CmdOrCtrl+Shift+C',
  planMode: 'auto',
  hasSeenOnboarding: false,
  meetingBufferMin: 0,
  energyFit: 'on',
  estimateAutosize: 'off',
  webResearch: 'on',
  modelAccess: 'key',
  claudePlanModel: 'sonnet',
  chatgptPlanModel: 'gpt-5.4',
  mcpServer: true,
}
