/* PERF 7 (C3): the calendar and settings actions' bodies, in the calendar chunk
   (state/calendarChunk.ts) with the calendar's network side. Each is moved
   from state/store.ts as it was; the store's action loads the chunk (a caller
   that finds it in goes on in the same turn) and hands each body the store's
   own reads and writes. Only the store imports this module, and only through
   import() (the guard in __tests__/lazy-first-use-guard.test.ts). */

import { googleAccount } from '../adapters/calendar/google'
import { seatedAccount } from '../adapters/calendar/seated'
import { holdSignInDoor } from '../adapters/signInLink'
import { icsToRemoteEvents } from '../adapters/calendar/ics'
import { dropCalendar, mergePull, syncWindow } from '../adapters/calendar/merge'
import { ledgerDay } from '../adapters/calendar/sync'
import { ReauthRequiredError, type RemoteCalendar } from '../adapters/calendar/types'
import type { StoragePort } from '../adapters/storage'
import { NEW_CALENDAR_DEFAULTS } from '../domain/project'
import { sampleIds } from '../domain/sampleWeek'
import { shortName } from '../domain/calendarLinks'
import { fmtDowLong, fmtShortDate, fmtTime, fromDayKey } from '../domain/time'
import type { Block, Settings, VisibleTag } from '../domain/types'
import type { MewState } from './store'

/** What the bodies read and write: the store's own state and its writers. */
export interface CalendarDeps {
  get: () => MewState
  set: (patch: Partial<MewState>) => void
  /** posts one line of MEW's in the chat */
  say: (body: string) => void
  /** offers the cleanup choices for a calendar whose events could not be removed */
  offer: (body: string, calId: string, signedOut?: boolean) => void
  persistSettings: (settings: Settings) => void
  persistBlocks: (blocks: Block[]) => void
  dismissedSet: () => Set<string>
  storage: Pick<StoragePort, 'loadSyncMap' | 'deleteSyncForCalendar'>
  /** whether storage says this tab holds the writer seat (task 77): the
      calendar's remote writes are made only by the tab that writes */
  seatHeld: () => Promise<boolean>
}

export function cycleVisibility(d: CalendarDeps, calId: string, tag: VisibleTag): void {
  const s = d.get()
  const order = ['details', 'busy', 'hidden'] as const
  const row = s.settings.matrix[calId] ?? { ...NEW_CALENDAR_DEFAULTS }
  const next = order[(order.indexOf(row[tag]) + 1) % order.length]
  const settings: Settings = {
    ...s.settings,
    matrix: { ...s.settings.matrix, [calId]: { ...row, [tag]: next } },
  }
  d.set({ settings })
  d.persistSettings(settings)
  /* matrix edits apply on next sync (acceptance #6) — pull it forward */
  if (s.settings.calendars.find((c) => c.id === calId)?.kind === 'live') {
    d.set({ lastSyncAt: 0 })
  }
}

export function cycleDefaultTag(d: CalendarDeps, calId: string): void {
  const s = d.get()
  const order: VisibleTag[] = ['work', 'private', 'health']
  const settings: Settings = {
    ...s.settings,
    calendars: s.settings.calendars.map((c) =>
      c.id === calId
        ? {
            ...c,
            defaultTag: order[(order.indexOf(c.defaultTag ?? 'work') + 1) % order.length],
          }
        : c
    ),
  }
  d.set({ settings })
  d.persistSettings(settings)
  d.set({ lastSyncAt: 0 })
}

export function importIcs(d: CalendarDeps, fileName: string, text: string): void {
  const s = d.get()
  const now = new Date(s.nowMs)
  const win = syncWindow(now)
  const windowStart = fromDayKey(win.startKey)
  const windowEnd = fromDayKey(win.endKey)
  let result: ReturnType<typeof icsToRemoteEvents>
  try {
    const probableOwner = /@/.test(fileName) ? fileName.replace(/\.ics$/i, '') : undefined
    result = icsToRemoteEvents(text, '', windowStart, windowEnd, probableOwner) // calId set below
  } catch {
    d.say(`That file didn't read as a calendar (.ics) — is it the right export?`)
    return
  }
  /* one calendar entry per source name; re-import refreshes it */
  const sourceName = result.calName ?? fileName.replace(/\.ics$/i, '')
  const calId = `ics:${sourceName}`
  const events = result.events.map((e) => ({ ...e, calId }))

  let settings = d.get().settings
  let cal = settings.calendars.find((c) => c.id === calId)
  if (!cal) {
    cal = {
      id: calId,
      name: `ICS · ${sourceName}`,
      who: 'imported · snapshot',
      provider: 'ics',
      kind: 'import',
      defaultTag: 'work',
      readOnly: true,
    }
    settings = {
      ...settings,
      calendars: [...settings.calendars, cal],
      matrix: { ...settings.matrix, [calId]: { ...NEW_CALENDAR_DEFAULTS } },
    }
    d.set({ settings })
    d.persistSettings(settings)
  }

  const before = d.get().blocks
  const merged = mergePull(before, events, [cal], win, d.dismissedSet())
  d.set({ blocks: merged.blocks })
  d.persistBlocks(merged.blocks)

  const optionalCount = events.filter((e) => e.optional).length
  /* all-day entries arrive as day labels now (#27) — only monthly/yearly
     rules still stay out */
  const allDayCount = events.filter((e) => e.allDay).length
  const skipped =
    result.skippedRules > 0
      ? ` (skipped ${result.skippedRules} monthly/yearly-recurring — they don't sit on the day grid)`
      : ''
  /* a re-import that changes nothing says the events are already here (task 89):
     "0 events landed" read as a failure */
  const inWeek = merged.blocks.filter(
    (b) => b.calendarRefs?.includes(calId) && b.dayKey >= win.startKey && b.dayKey < win.endKey
  ).length
  /* task 99: an event of this file that another calendar's block already
     holds joins that block, and the line says so */
  const { added, joined, removed } = merged
  const updated = merged.updated - joined
  const joins = `joined ${joined === 1 ? 'a meeting' : 'meetings'} already in the week`
  const landed =
    added || updated || removed || !inWeek
      ? `${added} event${added === 1 ? '' : 's'} in this window landed in the week${joined ? `, ${joined} ${joins}` : ''}${updated ? `, ${updated} updated` : ''}${removed ? `, ${removed} gone since last import` : ''}`
      : joined
        ? `its ${joined} event${joined === 1 ? '' : 's'} in this window ${joins}${inWeek > joined ? `, the rest up to date` : ''}`
        : `its ${inWeek} event${inWeek === 1 ? ' in this window is' : 's in this window are'} already in the week, up to date`
  /* task 99 (round 2): a moved copy leaves the meeting's other copies at
     their time, and the line says where each stays until it moves too, with
     its day when the moved copy went to another one */
  const cals = d.get().settings.calendars
  const where = merged.stayed.map(({ block: b, movedTo }) => {
    const on = cals.filter((c) => b.calendarRefs.includes(c.id)).map(shortName)
    const day = b.dayKey === movedTo ? '' : `on ${fmtDowLong(b.dayKey)}, ${fmtShortDate(b.dayKey)}`
    const time = b.allDay ? day || 'where it was' : `at ${fmtTime(b.startMin)}${day && ` ${day}`}`
    return `its copy on ${on.join(' and ')} stays ${time}`
  })
  const staysAt =
    where.length === 1
      ? `; ${where[0]}`
      : where.length
        ? `; ${where.length} of them keep a copy at the old time on your other calendars`
        : ''
  /* and the ones the owner took off the week stay off (round 3) */
  const off = d.dismissedSet()
  const keptOff = new Set(
    events.map((e) => `${e.calId}:${e.eventId}`).filter((key) => off.has(key))
  ).size
  const stays = keptOff
    ? `; ${keptOff} stay${keptOff === 1 ? 's' : ''} off the week as you chose`
    : ''
  d.say(
    `Imported ${sourceName} — ${landed}${staysAt}${stays}${optionalCount ? `, ${optionalCount} tentative/free (thin tint — they don't hold time)` : ''}${allDayCount ? `, ${allDayCount} all-day (a label on the day — no time held)` : ''}${skipped}. They're calendar facts: I plan around them, never over them.`
  )
}

/** `s` is the state as the tap found it, before the chunk's load. */
export async function connectGoogle(d: CalendarDeps, s: MewState): Promise<void> {
  try {
    const acct = googleAccount(s.settings.googleClientId.trim())
    await acct.authorize(true)
    const all = await acct.listCalendars()
    const connected = new Set(s.settings.calendars.map((c) => c.id))
    d.set({ googlePicker: all.filter((c) => !connected.has(c.id)), needsReconnect: false })
  } catch (e) {
    d.set({ syncError: e instanceof Error ? e.message : 'sign-in failed' })
  } finally {
    d.set({ connecting: false })
  }
}

/** `s` is the state as the tap found it, before the chunk's load. */
export async function reconnectGoogle(d: CalendarDeps, s: MewState): Promise<void> {
  try {
    /* same memoized account (and so the same token slot) connectGoogle
       uses — the click is the consent, so interactive is honest here */
    await googleAccount(s.settings.googleClientId.trim()).authorize(true)
    d.set({ needsReconnect: false })
    void d.get().syncNow() // catch the week up right away
  } catch (e) {
    d.set({ syncError: e instanceof Error ? e.message : 'sign-in failed' })
  } finally {
    d.set({ connecting: false })
  }
}

export function addGoogleCalendar(d: CalendarDeps, cal: RemoteCalendar): void {
  const s = d.get()
  const entry = {
    id: cal.id,
    /* label by the calendar's real name/email — for a primary that's the
       account address (e.g. "you@acme.com"), so a work account reads as
       work, not a generic "Primary" that hid which account it was (#cal). */
    name: `Google · ${cal.summary}${cal.primary ? ' (primary)' : ''}`,
    who: cal.readOnly ? 'live · read-only' : 'live · two-way',
    provider: 'google' as const,
    kind: 'live' as const,
    defaultTag: 'work' as const,
    readOnly: cal.readOnly,
  }
  const settings: Settings = {
    ...s.settings,
    calendars: [...s.settings.calendars, entry],
    matrix: { ...s.settings.matrix, [cal.id]: { ...NEW_CALENDAR_DEFAULTS } },
  }
  d.set({
    settings,
    googlePicker: s.googlePicker?.filter((c) => c.id !== cal.id) ?? null,
    lastSyncAt: 0, // sync on the next tick
  })
  d.persistSettings(settings)
  /* task 233: what the first sync sends, said at the add while a block of
     the sample week stands in the window a sync reads */
  if (!cal.readOnly) {
    const win = syncWindow(new Date(s.nowMs))
    const standing = s.blocks.filter((b) => b.dayKey >= win.startKey && b.dayKey < win.endKey)
    if (sampleIds(standing, win.startKey).size > 0) d.say(sampleStaysLine(entry.name))
  }
}

/** Task 233: the line at the add. What is true first (the sample is sent
    nowhere), then what the calendar does get, a sample block the owner
    changes among it, so nothing is held back unsaid. */
const sampleStaysLine = (name: string) =>
  `The sample week stays on this device, so none of its blocks go to ${name}. Each block you add goes there as Busy, and so does a sample block once you change it.`

export function disconnectCalendar(d: CalendarDeps, calId: string): void {
  const s = d.get()
  const settings: Settings = {
    ...s.settings,
    calendars: s.settings.calendars.filter((c) => c.id !== calId),
    matrix: Object.fromEntries(Object.entries(s.settings.matrix).filter(([k]) => k !== calId)),
  }
  /* drop this calendar's inbound blocks from the week; a meeting another
     connected calendar also carries stays, following that copy (#80) */
  const { blocks } = dropCalendar(s.blocks, calId)
  /* no live google left ⇒ nothing to reconnect to — the pause dies with it */
  const liveLeft = settings.calendars.some((c) => c.kind === 'live' && c.provider === 'google')
  d.set({ settings, blocks, ...(liveLeft ? {} : { needsReconnect: false }) })
  d.persistSettings(settings)
  d.persistBlocks(blocks)
  void cleanupCalendarEvents(d, calId, false)
}

async function cleanupCalendarEvents(
  d: CalendarDeps,
  calId: string,
  interactive: boolean
): Promise<void> {
  /* best-effort: remove the events MEW pushed there from the sync window's
     Monday on, then forget the ledger. Earlier ones stay as the calendar's
     history (task 198): a past week's row is in the ledger until the first
     sync after its week has ended, so a disconnect before that skips it */
  const { startKey } = syncWindow(new Date(d.get().nowMs))
  let failure: unknown = null
  let stage: 'read' | 'check' | 'remove' = 'read'
  let count = 0
  try {
    const map = (await d.storage.loadSyncMap()).filter(
      (e) => e.calId === calId && ledgerDay(e.hash) >= startKey
    )
    count = map.length
    stage = 'check'
    if (!count) {
      await d.storage.deleteSyncForCalendar(calId).catch(() => {})
      return
    }
    /* task 77 (H5): each delete is made only by the tab that writes */
    const acct = seatedAccount(googleAccount(d.get().settings.googleClientId.trim()), d.seatHeld)
    await acct.authorize(interactive)
    stage = 'remove'
    for (const e of map)
      await acct.deleteEvent(e.calId, e.eventId).catch((e) => {
        failure ??= e
      })
  } catch (e) {
    failure = e
  }
  if (
    (failure instanceof ReauthRequiredError && !interactive) ||
    (interactive && stage === 'check')
  ) {
    d.offer(
      `Signed out — ${count} ${count === 1 ? 'event stays' : 'events stay'} on the calendar. The record is kept on this device — "sign in and remove" deletes ${count === 1 ? 'it' : 'them'}; "leave them" forgets the record.`,
      calId,
      true
    )
    return
  } else if (failure) {
    /* A failed sign-in or delete is not proof that every event is gone: keep
       every row so the owner's interactive retry can finish the cleanup. */
    const reason =
      failure instanceof Error && failure.name === 'SeatMoved'
        ? 'MEW is open in another tab'
        : stage === 'remove'
          ? 'removal did not finish'
          : stage === 'check'
            ? 'sign-in cannot be checked'
            : 'the calendar record could not be read'
    d.offer(
      `${count ? `${count} ${count === 1 ? 'event stays' : 'events stay'}` : 'Any events MEW sent there stay'} on the calendar because ${reason}. The record is kept on this device — "try again" removes it.`,
      calId
    )
    return
  }
  await d.storage.deleteSyncForCalendar(calId).catch(() => {})
}

export function retryCalendarDisconnect(d: CalendarDeps, calId: string, door?: string): void {
  if (d.get().settings.calendars.some((c) => c.id === calId)) {
    d.say(
      'This calendar is connected again, so its sync holds the record. Nothing is disconnected.'
    )
    return
  }
  /* task 296 (review M1): on the desktop with no live token, this tap opens
     the system browser for Google's sign-in; the card it came from offers
     that sign-in's link while the tap's work runs */
  const letGo = door ? holdSignInDoor(door) : undefined
  void cleanupCalendarEvents(d, calId, true).finally(() => letGo?.())
}

export async function leaveCalendarDisconnect(d: CalendarDeps, calId: string): Promise<void> {
  if (d.get().settings.calendars.some((c) => c.id === calId)) {
    d.say('This calendar is connected again, so its sync holds the record. Nothing is forgotten.')
    return
  }
  const otherTab = 'The record is kept on this device because MEW is open in another tab.'
  if (!(await d.seatHeld())) {
    d.say(otherTab)
    return
  }
  try {
    await d.storage.deleteSyncForCalendar(calId)
  } catch {
    d.say('The record is kept on this device because it could not be forgotten.')
    return
  }
  if (!(await d.seatHeld())) {
    d.say(otherTab)
    return
  }
  d.say(
    'The events MEW sent stay on the calendar, as you chose. Their record on this device is forgotten.'
  )
}
