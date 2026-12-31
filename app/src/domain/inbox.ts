/* Quick-capture inbox (#348) — the deterministic, keyless offer engine. An
   inbox item is a captured intent that holds NO time (MEW law: optional/
   unscheduled events hold no time); it sits OFF the week grid until the owner
   places it. This module answers one question, purely: given the waiting items,
   the live week, and what local memory has learned, WHICH item fits WHICH free
   slot right now — so gbrain can OFFER a placement the owner confirms.

   It never mutates and never auto-schedules: fitOffers returns proposals, and
   the store turns a proposal into a block only on the owner's confirm, through
   the executor (human-in-the-loop). Pure + keyless: zero brain I/O, no Date.now
   (the caller passes `now`) — the same local floor #287/#321 read, so the offer
   is byte-identical with or without a key.

   The fit reads gbrain Pillars applied to WHERE a task lands: a CONFIRMED rule
   (#328) pins duration/tag/window; the learned energyProfile (#321) says which
   windows the owner DEMONSTRABLY finishes each kind of work. With neither (a
   fresh profile, no rules) it degrades to the honest floor — the soonest clear
   slot that fits — exactly the keyless "next fitting slot" the spec names. */

import type {
  Block,
  InboxItem,
  MemoryEvent,
  PlannableHours,
  PrefPayload,
  Tag,
  TimeWindow,
} from './types'
import { DEFAULT_PLANNABLE_HOURS } from './types'
import { addDaysKey, dayKey, fmtDowLong, fmtTime, minOfDay } from './time'
import { findFreeSlot, freeWindows, nextFreeSlot } from './week'
import { aggregates } from './memory'
import {
  BAND_TO_WINDOW,
  ENERGY_BANDS,
  type EnergyProfile,
  type FocusClass,
  demonstratedDeepWindows,
  energyProfile,
  isDeepTask,
} from './energy'
import { confirmedRulesFrom } from './learn'
import { resolveTaskSpec } from './prefs'
import { plannerTermsFor } from './plannerTerms'
import { notesText, type Placement, placementTiers } from './placement'

/** A quick-capture with no duration hint becomes a 30-min block — the same
    quick-slot contract the #171 capture path and the rail's place already use. */
export const DEFAULT_DURATION_MIN = 30
/** How far forward a fit is worth offering — nextFreeSlot's own horizon. */
const HORIZON_DAYS = 13
/** Day-zero floor: never offer a slot that starts in the next quarter hour
    (proposeCaptureSlot's now+15 ethos) — the owner needs a beat to say yes. */
const NOW_GAP_MIN = 15
/** A band must complete admin/health at least this often before landing there
    counts as "fits your rhythm" — mirrors energy.DEEP_FLOOR for the other axes;
    below it the slot is still offered, just as a plain "soonest clear". */
const RATE_FLOOR = 0.5

/** One placement gbrain OFFERS for a waiting item — a proposal, never applied
    here. The store renders it as the choicesMsg/nudge the owner confirms, and
    only the confirm routes `{dayKey,startMin,durationMin}` through the executor. */
export interface InboxOffer {
  itemId: string
  dayKey: string
  startMin: number
  durationMin: number
  /** true when the slot lands where the owner DEMONSTRABLY fits this kind of
      work (a learned window / confirmed rule) — false is the honest floor: the
      soonest clear slot, offered without an energy claim. */
  fitsEnergy: boolean
  /** MEW-voiced, positive — WHY this slot fits ("you finish deep work in the
      morning" · "the soonest clear 30 min"). The store wraps it into the offer. */
  reason: string
}

const WINDOW_WORD: Record<TimeWindow, string> = {
  morning: 'morning',
  afternoon: 'afternoon',
  evening: 'evening',
}
/** the windows a preference walks through, clock order */
const WINDOW_ORDER: TimeWindow[] = ['morning', 'afternoon', 'evening']

/** A window's placement range, clamped to the plannable day (#22) —
    built from #321's bands so the inbox and the energy model agree on the edges
    (midday+late both fall in the afternoon window). Empty (from ≥ to) ⇒ the
    window doesn't fit inside the day and is skipped. */
function windowRange(w: TimeWindow, hours: PlannableHours): { from: number; to: number } {
  const bands = ENERGY_BANDS.filter((b) => BAND_TO_WINDOW[b.band] === w)
  const from = Math.max(hours.startMin, Math.min(...bands.map((b) => b.from)))
  const to = Math.min(hours.endMin, Math.max(...bands.map((b) => b.to)))
  return { from, to }
}

/** The focus class of a captured intent, from its hints alone — the owner's
    explicit `energy` wins, else it's read off tag+duration exactly as #321
    classifies a block (deep = work of an hour or more; private/short work is
    admin; health its own). Keyless and pure. */
function classify(item: InboxItem, tag: Tag, durationMin: number): FocusClass {
  if (item.energy) return item.energy
  if (tag === 'health') return 'health'
  if (isDeepTask({ tag, durationMin })) return 'deep'
  return 'admin'
}

/** The windows where the owner DEMONSTRABLY fits this class of work — deep work
    reads demonstratedDeepWindows (#321's anti-peak-ghetto rule); admin/health
    read a plain per-window completion floor. Empty ⇒ no demonstrated home, so
    the caller falls to the honest "soonest clear slot". */
function preferredWindows(cls: FocusClass, profile: EnergyProfile): TimeWindow[] {
  if (cls === 'deep') return demonstratedDeepWindows(profile)
  const winning = new Set<TimeWindow>()
  for (const b of ENERGY_BANDS) {
    const rate = profile.cells[b.band][cls].rate
    if (rate != null && rate >= RATE_FLOOR) winning.add(BAND_TO_WINDOW[b.band])
  }
  return WINDOW_ORDER.filter((w) => winning.has(w))
}

/** Task 254: the words a typed ask uses for a time or a length the owner
    said for the item ("held for gym (your standing rule)") */
const STANDING = 'your standing rule'

/** Task 254: the first day, today on, whose standing time is still ahead and
    clear for the whole length. The offer keeps the time and moves the day,
    where a typed "add gym" keeps the day: with today's time gone, it lands
    today at the next free time and offers the standing time tomorrow as its
    one tap (executors.ts, task 144) */
function standingDay(
  blocks: readonly Block[],
  todayKey: string,
  nowMin: number,
  at: number,
  durationMin: number,
  bufferMin = 0
): string | null {
  for (let off = 0; off <= HORIZON_DAYS; off++) {
    if (off === 0 && at < nowMin + NOW_GAP_MIN) continue
    const key = addDaysKey(todayKey, off)
    const free = freeWindows([...blocks], key, at, at + durationMin, bufferMin)
    if (free.some((w) => w.startMin === at && w.endMin === at + durationMin)) return key
  }
  return null
}

/** The earliest clear slot of `durationMin` that starts inside one of the
    preferred windows, scanning today (from now+gap) forward. Returns null when
    no preferred window has room in the horizon — the caller then offers the
    plain soonest slot. Pure: obstacles are read via findFreeSlot's own law
    (fixed/external hold time; optional/background stay transparent). */
function slotInWindows(
  blocks: readonly Block[],
  todayKey: string,
  nowMin: number,
  durationMin: number,
  preferred: readonly TimeWindow[],
  hours: PlannableHours
): { dayKey: string; startMin: number } | null {
  if (!preferred.length) return null
  const pool = blocks as Block[]
  for (let off = 0; off <= HORIZON_DAYS; off++) {
    const key = addDaysKey(todayKey, off)
    for (const w of WINDOW_ORDER) {
      if (!preferred.includes(w)) continue
      const { from, to } = windowRange(w, hours)
      const start = off === 0 ? Math.max(from, nowMin + NOW_GAP_MIN) : from
      if (start + durationMin > to) continue
      const slot = findFreeSlot(pool, key, durationMin, start, to)
      if (slot) return { dayKey: key, startMin: slot.startMin }
    }
  }
  return null
}

function reasonFor(
  fitsEnergy: boolean,
  cls: FocusClass,
  window: TimeWindow | null,
  ruleFirm: boolean,
  durationMin: number
): string {
  if (!fitsEnergy || !window) return `the soonest clear ${fmtDurWord(durationMin)}`
  if (ruleFirm) return `your usual ${WINDOW_WORD[window]}`
  if (cls === 'deep') return `you finish deep work in the ${WINDOW_WORD[window]}`
  if (cls === 'health') return `when you keep to health, ${WINDOW_WORD[window]}s`
  return `a clear ${WINDOW_WORD[window]} slot to knock it out`
}

/** "30 min" / "1h 30m" — the offer's duration in words. */
function fmtDurWord(min: number): string {
  const h = Math.floor(min / 60)
  const m = min % 60
  if (h && m) return `${h}h ${m}m`
  if (h) return `${h}h`
  return `${m} min`
}

/** The one-line offer body the store shows, MEW voice, positive:
    "Free 90 min at 15:00 today — you finish deep work in the afternoon. Drop
    'call the bank' in?" */
export function offerBody(title: string, offer: InboxOffer, todayKey: string): string {
  const when = offer.dayKey === todayKey ? 'today' : fmtDowLong(offer.dayKey)
  return `Free ${fmtDurWord(offer.durationMin)} at ${fmtTime(offer.startMin)} ${when} — ${offer.reason}. Drop “${title}” in?`
}

/** For each WAITING inbox item, the single best slot that fits it right now, or
    nothing when the horizon holds no room. Deterministic and keyless: a
    confirmed rule (#328) and the learned energyProfile (#321) shape the fit; with
    neither it's the soonest clear slot that fits. Offers are returned soonest
    first (then by id) so the caller's "offer one" pick is stable. Does NOT read
    lastOfferedDay — that once-per-day dedupe is the store's policy; this only
    answers "what fits now". `opts.energyFit` false omits the energy read (the
    Settings.energyFit 'off' gear), leaving the honest floor. An item a planner
    rule in `opts.prefs` speaks for is offered its clean placement from the
    typed ask's ranking instead (task 83). A time or a length the owner said
    for an item ("gym is always at 9am", "deck review takes 90 min") is read
    with the typed ask's resolver: the offer is that time, on the first day
    it is ahead and clear, for that length (task 254). Where the typed ask
    keeps today and offers the time tomorrow, the offer goes to that day
    (standingDay). */
export function fitOffers(
  inbox: readonly InboxItem[],
  blocks: readonly Block[],
  memory: readonly MemoryEvent[],
  now: Date,
  opts?: {
    energyFit?: boolean
    hours?: PlannableHours
    /** task 83: the owner's live rulebook; a rule that speaks for an item
        places its offer the way a typed ask places it */
    prefs?: readonly PrefPayload[]
    /** task 251: how the typed ask reads that rulebook (the day planner's
        asPlannerPrefs, with its chunk in): a work stop or a standing time
        taught in plain talk is the anchor it reads */
    read?: (prefs: readonly PrefPayload[]) => PrefPayload[]
    /** MEW's meeting buffer, as the typed ask keeps it */
    bufferMin?: number
    /** task 254: only the items a rule the owner set speaks for (a time or a
        length said for it, or a planner rule); an item none names gets no
        offer here, so the caller keeps its own (the card, the rail's place) */
    ruled?: boolean
  }
): InboxOffer[] {
  const hours = opts?.hours ?? DEFAULT_PLANNABLE_HOURS // #22: the owner's plannable day
  const todayKey = dayKey(now)
  const nowMin = minOfDay(now)
  const learned = confirmedRulesFrom(memory)
  const prefs = opts?.prefs && (opts.read ? opts.read(opts.prefs) : [...opts.prefs])
  const profile =
    opts?.energyFit === false ? null : energyProfile([...memory], aggregates([...memory], now), now)

  const offers: InboxOffer[] = []
  for (const item of inbox) {
    if (item.status !== 'open') continue

    /* the same resolver the typed ask uses (#328): a time or a length the
       owner said for it fills what the item left open, then a confirmed rule
       fills the duration/tag and a FIRM window it pins outranks the learned
       profile (stated/confirmed word wins). Task 254: the OFFER reads the
       stated rules, so the owner sees them before the tap, and the tap
       (placeCaptureAt) lands where the offer said. History stays out. */
    const res = resolveTaskSpec(
      item.title,
      { tag: item.tag, durationMin: item.durationMin },
      [...(opts?.prefs ?? [])],
      undefined,
      learned
    )
    const durationMin = res.spec.durationMin ?? item.durationMin ?? DEFAULT_DURATION_MIN
    const tag: Tag = res.spec.tag ?? item.tag ?? 'work'
    const cls = classify(item, tag, durationMin)
    const ruleFirm = res.spec.window != null && res.spec.windowFirm === true
    /* task 254: a length the owner said for it, credited in the typed ask's words */
    const lengthSaid = res.applied.some((p) => p.kind === 'duration-default')
    const credit = (why: string) => (lengthSaid ? (why ? `${why} (${STANDING})` : STANDING) : why)
    const at = res.spec.startMin
    const day =
      at != null ? standingDay(blocks, todayKey, nowMin, at, durationMin, opts?.bufferMin) : null
    if (at != null && day) {
      offers.push({
        itemId: item.id,
        dayKey: day,
        startMin: at,
        durationMin,
        fitsEnergy: false,
        reason: STANDING,
      })
      continue
    }

    /* task 83: a planner rule the owner set for this item (an order, an
       anchor, a flex window, a budget, the work stop) places the offer through
       the typed ask's own ranking, and its line says why. The offer is a clean
       placement only, today or the nearest day with room: one that runs past
       the owner's hours or shares their time waits for the owner to ask for
       the item by name, where the reply says its cost. With no rule for the
       item, the floor below runs as it always has. */
    const q = {
      title: item.title,
      tag,
      durationMin,
      ...(ruleFirm ? { window: res.spec.window as TimeWindow, windowFirm: true } : {}),
    }
    const terms = prefs && plannerTermsFor(q, prefs)
    if (terms && prefs) {
      const [fits, , otherDay] = placementTiers(
        [...blocks],
        q,
        { dayKey: todayKey },
        {
          todayKey,
          nowMin: nowMin + NOW_GAP_MIN,
          hours,
          prefs,
          bufferMin: opts?.bufferMin,
        }
      )
      const inHours = (c: Placement) => !c.notes.some((n) => n.kind === 'past-hours')
      const clean = fits.find(inHours) ?? otherDay.find(inHours)
      /* a work stop (review m1): when every fit today runs past it, the
         offer goes to another day, and its line says why */
      const stop = terms.workStopMin
      const pastStop =
        stop != null && fits.length > 0 && fits.every((c) => c.endMin > stop)
          ? `the free time today runs past your ${fmtTime(stop)} stop`
          : ''
      if (clean) {
        const kept = clean.after != null || clean.before != null
        offers.push({
          itemId: item.id,
          dayKey: clean.dayKey,
          startMin: clean.startMin,
          durationMin,
          fitsEnergy: false,
          reason: credit(
            [kept || !clean.notes.length ? clean.why : '', notesText(clean.notes), pastStop]
              .filter(Boolean)
              .join('; ')
          ),
        })
      }
      continue
    }

    if (opts?.ruled && !lengthSaid) continue // no rule the owner set names it
    let preferred: TimeWindow[] = []
    if (ruleFirm) preferred = [res.spec.window as TimeWindow]
    else if (profile) preferred = preferredWindows(cls, profile)

    let slot = slotInWindows(blocks, todayKey, nowMin, durationMin, preferred, hours)
    let fitsEnergy = slot != null
    if (!slot) {
      slot = nextFreeSlot(
        [...blocks],
        todayKey,
        nowMin + NOW_GAP_MIN,
        durationMin,
        HORIZON_DAYS,
        0,
        hours
      )
      fitsEnergy = false
    }
    if (!slot) continue // the horizon is full — no honest slot to offer

    const window = ruleFirm ? (res.spec.window as TimeWindow) : windowOfMin(slot.startMin)
    offers.push({
      itemId: item.id,
      dayKey: slot.dayKey,
      startMin: slot.startMin,
      durationMin,
      fitsEnergy,
      reason: credit(reasonFor(fitsEnergy, cls, window, ruleFirm, durationMin)),
    })
  }

  offers.sort(
    (a, b) =>
      a.dayKey.localeCompare(b.dayKey) ||
      a.startMin - b.startMin ||
      a.itemId.localeCompare(b.itemId)
  )
  return offers
}

/** The window a minute falls in, via #321's bands (one home for the edges). */
function windowOfMin(min: number): TimeWindow | null {
  const band = ENERGY_BANDS.find((b) => min >= b.from && min < b.to)
  return band ? BAND_TO_WINDOW[band.band] : null
}
