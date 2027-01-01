/* Task 233 (DATA SAFETY): the sample week stays on this device. A first start seeds a sample
   week; the owner then connects a Google calendar ("+ connect a calendar" in Settings). The
   first sync after that must send no sample block to that calendar: the sample is MEW's
   demo, not the owner's plans. A block the owner makes does go out, so the way out is open.

   Before the fix this case is red, and the red is the finding: the first sync's push plan
   (adapters/calendar/sync.ts, planPush via runSync) holds every block in the window that
   is not external, all-day or rolled, sample blocks included, so the calendar is sent a
   "Busy" event for each of them. The red names each sample block the calendar was sent.

   Through the built app, keyless, at the fixed clock (helpers' boot), with the Google
   stand-in (googleStandIn.ts): nothing reaches Google, and the case ends by asserting that
   every request for accounts.google.com or www.googleapis.com was answered by the
   stand-in. Every other host but this machine is refused and counted.

   The sample week is every block stored once the first start has settled, before any
   change: the seed writes it all at the first start (state/seed.ts), and no calendar is
   connected then (the seed has none), so nothing else is in it.

   The flow, as the owner meets it (ui/pages/SettingsPage.tsx, the calendars card):
   "+ connect a calendar" -> the client ID field (a made-up plain-word ID) -> Enter -> the
   sign-in (the stand-in's token) -> the calendar list -> "+ Stand-in" adds it, and its
   first sync runs on the next tick (state/calendarActions.ts addGoogleCalendar sets
   lastSyncAt 0). The card's status line reads "synced H:MM" once a sync has run. The
   owner's block is added in the chat, clear of the sample ("add pottery at 15:00 for 30
   min", today's 15:00 being free in the seed), and the calendar's own "sync now" (its edit
   panel) runs the second sync.

   Kept clear of the five known spec faults: every element waited for paints in that state
   (the client ID field after the connect tap, "+ Stand-in" once the list is in, the status
   line once a live calendar is there, "sync now" in a live calendar's panel); no row is
   found by a speaker's mark; no hidden text is read; IndexedDB is read on one page load
   (the Settings and week switches are in-page, no navigation); each element found by text
   is the only one (the status line by its whole text, the one calendar's "edit" proved
   single).

   Written while local runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'
import { googleStandIn, STAND_IN_CALENDAR, STAND_IN_CLIENT } from './googleStandIn'

interface Stored {
  id: string
  title: string
  dayKey: string
  startMin: number
  endMin: number
  status?: string
  [k: string]: unknown
}
type Week = Map<string, Stored>

const OWNER_TITLE = 'pottery'
const OWNER_LINE = `add ${OWNER_TITLE} at 15:00 for 30 min`
const GOOGLE_HOSTS = new Set(['accounts.google.com', 'www.googleapis.com'])

/** every host but this machine and Google's two (the stand-in's) is refused; kept */
async function localOnly(context: BrowserContext) {
  const refused: string[] = []
  await context.route(
    (url) =>
      url.hostname !== 'localhost' &&
      url.hostname !== '127.0.0.1' &&
      !GOOGLE_HOSTS.has(url.hostname),
    (route) => {
      refused.push(route.request().url())
      return route.abort()
    }
  )
  return refused
}
/** page errors and console errors (a refused outside request's own line aside) */
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    const at = m.location().url
    const outside = /^https?:/.test(at) && !/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(at)
    if (m.type() === 'error' && !outside) w.consoleErrors.push(m.text())
  })
  return w
}

/** the stored blocks (IndexedDB "mew"), read-only; a read before the database exists fails
    rather than making it */
function blocks(p: Page): Promise<Stored[]> {
  return p.evaluate(
    () =>
      new Promise<Stored[]>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onupgradeneeded = () => req.transaction?.abort()
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction('blocks', 'readonly').objectStore('blocks').getAll()
          get.onsuccess = () => {
            db.close()
            resolve(get.result as Stored[])
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      })
  )
}
/** every stored block, once two reads 400 ms apart agree */
async function settled(p: Page): Promise<Week> {
  let last = ''
  let rows: Stored[] = []
  await expect
    .poll(
      async () => {
        rows = await blocks(p)
        const now = JSON.stringify([...rows].sort((a, b) => a.id.localeCompare(b.id)))
        const same = now === last
        last = now
        return same
      },
      { message: 'SPEC: the stored week holds still', intervals: [400], timeout: 15_000 }
    )
    .toBe(true)
  return new Map(rows.map((b) => [b.id, b]))
}
const hm = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`

async function say(page: Page, text: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
}

const calendarsCard = (page: Page) =>
  page.locator('.set-card', { hasText: 'Calendars & what they see' })
/** the card's sync status line, whichever of its states it is in */
const syncStatus = (page: Page) =>
  calendarsCard(page).getByText(
    /^(sync pending…|syncing…|synced \d{1,2}:\d{2}|sync hiccup: .*|sync paused — .*)$/
  )
const openSettings = (page: Page) =>
  page.getByRole('button', { name: 'settings', exact: true }).click()

test.describe('DATA SAFETY: the sample week stays on this device (task 233)', () => {
  test('connecting a calendar sends no sample block; a block the owner makes goes out', async ({
    context,
    page,
  }) => {
    test.setTimeout(90_000)
    const refused = await localOnly(context)
    const google = await googleStandIn(context)
    const errs = watch(page)
    await boot(page)

    /* the sample week, as the first start stored it */
    const sample = await settled(page)
    expect(sample.size, 'SPEC: the first start seeded a week').toBeGreaterThan(10)
    const named = (id: string | undefined) => {
      const b = id ? sample.get(id) : undefined
      return b
        ? `"${b.title}" ${b.dayKey} ${hm(b.startMin)}-${hm(b.endMin)}`
        : `not a sample block (${id})`
    }

    /* connect: the client ID, the sign-in, the calendar list, the calendar added */
    await openSettings(page)
    const card = calendarsCard(page)
    await card.getByRole('button', { name: '+ connect a calendar', exact: true }).click()
    const clientId = card.getByPlaceholder('xxxxxxxx.apps.googleusercontent.com', { exact: true })
    await clientId.fill(STAND_IN_CLIENT)
    await clientId.press('Enter')
    const pick = card.getByRole('button', { name: `+ ${STAND_IN_CALENDAR.summary}`, exact: true })
    await expect(pick, 'SPEC: the sign-in ran and the calendar list came back').toHaveCount(1)
    await pick.click()

    /* the first sync, on the next tick */
    await expect(syncStatus(page), 'SPEC: the calendar is connected (its status line)').toHaveCount(
      1
    )
    await expect(syncStatus(page), 'the first sync runs and ends').toHaveText(
      /^synced \d{1,2}:\d{2}$/,
      { timeout: 20_000 }
    )
    expect(
      google.calls.filter((c) => /^GET .*\/calendars\/[^/]+\/events$/.test(c)).length,
      "SPEC: the first sync read the calendar's events through the stand-in"
    ).toBeGreaterThan(0)
    const first = [...google.writes]
    const sampleOut = first
      .filter((w) => w.method === 'POST' && w.mewBlockId && sample.has(w.mewBlockId))
      .map((w) => `${named(w.mewBlockId)}, sent as "${w.summary}"`)
    test.info().annotations.push({
      type: 'first sync',
      description: `${first.filter((w) => w.method === 'POST').length} create(s), ${sampleOut.length} of them sample blocks`,
    })
    expect
      .soft(
        sampleOut,
        `APP: the first sync sent ${sampleOut.length} sample block(s) to the owner's calendar (each: the sample block, and the summary the calendar got)`
      )
      .toEqual([])
    expect
      .soft(
        first
          .filter((w) => !(w.method === 'POST' && w.mewBlockId && sample.has(w.mewBlockId)))
          .map((w) => `${w.method} ${w.eventId}: ${named(w.mewBlockId)}`),
        'APP: and no other write either (nothing but the sample was in the week)'
      )
      .toEqual([])

    /* the owner makes a block, beside the sample */
    await page.getByRole('button', { name: '← back to your week', exact: true }).click()
    await say(page, OWNER_LINE)
    let owned: Stored[] = []
    await expect
      .poll(
        async () =>
          (owned = (await blocks(page)).filter((b) => b.title === OWNER_TITLE && !sample.has(b.id)))
            .length,
        { message: `SPEC: "${OWNER_LINE}" made one block` }
      )
      .toBe(1)
    const own = owned[0]
    test.info().annotations.push({
      type: "the owner's block",
      description: `${own.dayKey} ${hm(own.startMin)}-${hm(own.endMin)} (${own.id})`,
    })

    /* the calendar's "sync now": the owner's block goes out */
    await openSettings(page)
    const edit = calendarsCard(page).getByRole('button', { name: 'edit', exact: true })
    await expect(edit, 'SPEC: one calendar is connected, so one "edit"').toHaveCount(1)
    await edit.click()
    const syncNow = calendarsCard(page).getByRole('button', { name: 'sync now', exact: true })
    await syncNow.click()
    await expect
      .poll(() => google.creates().filter((w) => w.mewBlockId === own.id).length, {
        message: 'APP: the block the owner made goes out to the calendar, once',
      })
      .toBe(1)
    /* while the panel is open and a sync runs, its button reads "syncing…" as the status line
       does, so the status is read only once the button reads "sync now" again */
    await expect(
      syncNow,
      'the second sync ends (the panel\'s button reads "sync now" again)'
    ).toBeVisible()
    await expect(syncStatus(page), 'the second sync ends').toHaveText(/^synced \d{1,2}:\d{2}$/)
    /* the second sync may also send blocks MEW placed itself (the owner's work block can bring
       a Breather): those are recorded by title, not claimed */
    const second = google.writes.slice(first.length)
    const now = new Map((await blocks(page)).map((b) => [b.id, b]))
    const titled = (w: (typeof second)[number]) => {
      const b = w.mewBlockId ? (now.get(w.mewBlockId) ?? sample.get(w.mewBlockId)) : undefined
      const what = b
        ? `"${b.title}" ${b.dayKey} ${hm(b.startMin)}-${hm(b.endMin)}`
        : `no stored block (${w.mewBlockId})`
      return `${w.method} ${what}, sent as "${w.summary}"`
    }
    const others = second.filter((w) => w.mewBlockId !== own.id)
    test.info().annotations.push({
      type: "second sync, writes besides the owner's block",
      description: others.length ? others.map(titled).join(' / ') : 'none',
    })
    expect
      .soft(
        second
          .filter((w) => w.method !== 'DELETE' && w.mewBlockId && sample.has(w.mewBlockId))
          .map((w) => `${w.method} ${named(w.mewBlockId)}`),
        'APP: the second sync sent no sample block'
      )
      .toEqual([])
    expect
      .soft(
        second.filter((w) => w.mewBlockId === own.id).map((w) => w.method),
        "APP: the second sync sent the owner's block exactly once, as a create"
      )
      .toEqual(['POST'])

    /* nothing reached Google, or any host but this machine */
    expect(
      google.unanswered(),
      'SPEC first: a request for accounts.google.com or www.googleapis.com went past the stand-in'
    ).toEqual([])
    expect(refused, 'APP first: a keyless run asked another host (read the URL)').toEqual([])
    expect(errs.pageErrors, 'APP: page errors').toEqual([])
    expect(errs.consoleErrors, 'APP: console errors').toEqual([])
  })
})
