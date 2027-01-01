/* Task 244 (DATA SAFETY): a disconnect whose sign-in check fails keeps MEW's record of the
   events it put on the owner's calendar. "disconnect" (the calendar's panel in Settings) takes
   the calendar out at once, then, unawaited, reads MEW's ledger of the events it pushed there
   (IndexedDB "sync"), signs in silently and deletes each event (state/calendarActions.ts
   disconnectCalendar). On the head this case was written for, ANY throw from that sign-in is
   read as "signed out", and the ledger goes either way: the events stay on the calendar and
   MEW no longer knows them. Expected RED at the CLAIM, with every SPEC line held.

   The fault is the network's, not a signed-out answer: Google's sign-in script cannot be
   fetched. The Google stand-in (googleStandIn.ts) puts a fake sign-in in each page and aborts
   every request for accounts.google.com. After the first sync the page reloads with that fake
   taken out, so MEW fetches the sign-in script itself and the stand-in aborts the request
   (adapters/calendar/google.ts loadGis: "could not load Google Identity Services"). A reload
   is needed for any failed sign-in here: googleAccount() keeps one account per client ID
   with its token in memory, so in the page that connected, the disconnect's sign-in check
   passes on the token it already holds. After the reload the start's own sync fails the
   same way first, and its status line says so: the fault is shown before the disconnect.

   Through the built app, keyless, at helpers' fixed clock (?t=09:40, kept by the reload).
   Nothing reaches Google: the client ID and the token are made-up plain words, every request
   for Google's two hosts is answered or aborted by the stand-in, and every other host but
   this machine is refused and counted.

   The owner's block is made in the chat before the calendar is connected ("add pottery at
   15:00 for 30 min", today's 15:00 being free in the seed), so the first sync sends it. That
   sync may also send blocks the owner did not make (the sample week, on a head without task
   233's fix): they are counted in an annotation, not claimed. The CLAIM reads the one event
   made for the owner's block: its id is still held in some store of this profile (MEW's
   record of it, wherever a fix keeps it), or a line on screen or in the chat says MEW's
   events stay on the calendar. Before the disconnect the id is proved to be held in the
   ledger alone and no line says so, so either half can only be the disconnect's doing.

   Kept clear of the five known spec faults: every element waited for paints in that state;
   no row is found by a speaker's mark; no hidden text is read (the page's rendered text, and
   the stored chat); each IndexedDB poll starts and ends inside one page load (the reload
   comes after the ledger's poll, and every read after it is the new load's); each element
   found by text is the only one (the status line is read with the calendar's panel closed,
   one calendar so one "edit").

   Written while local runs were paused: CI's e2e job is its first run. */

import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'
import { googleStandIn, STAND_IN_CALENDAR, STAND_IN_CLIENT } from './googleStandIn'

interface Row {
  [field: string]: unknown
}

const OWNER_TITLE = 'pottery'
const OWNER_LINE = `add ${OWNER_TITLE} at 15:00 for 30 min`
const GOOGLE_HOSTS = new Set(['accounts.google.com', 'www.googleapis.com'])
/* what the sign-in check throws when Google's sign-in script does not load (google.ts) */
const SIGN_IN_FAULT = 'could not load Google Identity Services'
/* a line that says MEW's events stay on the calendar ("Stand-in" is the stand-in's name) */
const STAYS_THERE = new RegExp(
  '\\b(?:stay|stays|remain|remains|still|left)\\b[^.\\n]{0,80}' +
    '\\bon (?:(?:your|the|that|this|its) (?:Google )?calendar|Stand-in)\\b',
  'i'
)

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

/** page errors and console errors. Left out: a request to another host (refused or aborted:
    its own line), and the failed sync's own log line (store.ts log.error 'calendar/sync'),
    which is the fault this case makes; those are kept apart */
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[], syncLogged: 0 }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() !== 'error') return
    const at = m.location().url
    if (/^https?:/.test(at) && !/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(at)) return
    if (/\bcalendar\/sync\b/.test(m.text())) w.syncLogged++
    else w.consoleErrors.push(m.text())
  })
  return w
}

/** a table of this profile's copy, read straight from IndexedDB; a read before the database
    exists fails rather than making it */
const stored = (p: Page, table: string) =>
  p.evaluate(
    (t) =>
      new Promise<Row[]>((done, fail) => {
        const open = indexedDB.open('mew')
        open.onupgradeneeded = () => open.transaction?.abort()
        open.onerror = () => fail(open.error)
        open.onsuccess = () => {
          const db = open.result
          const all = db.transaction(t, 'readonly').objectStore(t).getAll()
          all.onerror = () => {
            db.close()
            fail(all.error)
          }
          all.onsuccess = () => {
            db.close()
            done(all.result as Row[])
          }
        }
      }),
    table
  )

/** Where on this origin `part` is stored: every IndexedDB database and store, read raw (keys
    and values), then local and session storage (keys-held.spec.ts). */
const storedTraces = (p: Page, part: string) =>
  p.evaluate(async (needle) => {
    const hits: string[] = []
    const read = (name: string) =>
      new Promise<void>((done, fail) => {
        const open = indexedDB.open(name)
        open.onerror = () => fail(open.error)
        open.onsuccess = () => {
          const db = open.result
          const names = Array.from(db.objectStoreNames)
          if (!names.length) {
            db.close()
            return done()
          }
          const tx = db.transaction(names, 'readonly')
          for (const s of names) {
            const store = tx.objectStore(s)
            const keys = store.getAllKeys()
            keys.onsuccess = () => {
              if (JSON.stringify(keys.result).includes(needle)) hits.push(`${name}/${s} (a key)`)
            }
            const values = store.getAll()
            values.onsuccess = () => {
              if (JSON.stringify(values.result).includes(needle)) hits.push(`${name}/${s}`)
            }
          }
          tx.oncomplete = () => {
            db.close()
            done()
          }
          tx.onerror = () => fail(tx.error)
        }
      })
    for (const d of await indexedDB.databases()) if (d.name) await read(d.name)
    for (const [label, area] of [
      ['localStorage', localStorage],
      ['sessionStorage', sessionStorage],
    ] as const)
      for (let i = 0; i < area.length; i++) {
        const k = area.key(i) ?? ''
        if (k.includes(needle) || (area.getItem(k) ?? '').includes(needle))
          hits.push(`${label}:${k}`)
      }
    return hits
  }, part)

/** the ids of the calendars the settings row on this profile's disk lists (storage.ts: kv) */
async function calendarsOnDisk(p: Page): Promise<unknown[] | undefined> {
  const row = (await stored(p, 'kv')).find((r) => r.key === 'settings')
  const calendars = (row?.value as Row | undefined)?.calendars as Row[] | undefined
  return calendars?.map((c) => c.id)
}

/** MEW's ledger rows for the stand-in's calendar (storage.ts: sync) */
async function ledger(p: Page): Promise<Row[]> {
  return (await stored(p, 'sync')).filter((r) => r.calId === STAND_IN_CALENDAR.id)
}

/** every line that says MEW's events stay on the calendar: the page's rendered text, and the
    chat as stored */
async function saysItStays(p: Page): Promise<string[]> {
  const screen = (await p.locator('body').innerText()).split('\n')
  const chat = (await stored(p, 'chat')).map((m) => String(m.body ?? ''))
  return [...screen, ...chat].filter((line) => STAYS_THERE.test(line))
}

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

test.describe('DATA SAFETY: a disconnect whose sign-in fails keeps its record (task 244)', () => {
  test("Google's sign-in cannot load, the owner disconnects: MEW still knows its event", async ({
    context,
    page,
  }) => {
    test.setTimeout(120_000)
    const refused = await localOnly(context)
    const google = await googleStandIn(context)
    const errs = watch(page)
    await boot(page)

    /* the owner's block, made before any calendar is connected */
    await say(page, OWNER_LINE)
    let owned: Row[] = []
    await expect
      .poll(
        async () =>
          (owned = (await stored(page, 'blocks')).filter((b) => b.title === OWNER_TITLE)).length,
        { message: `SPEC: "${OWNER_LINE}" made one block` }
      )
      .toBe(1)
    const ownId = String(owned[0].id)

    /* connect: the client ID, the sign-in (the stand-in's), the calendar list, the calendar */
    await openSettings(page)
    const card = calendarsCard(page)
    await card.getByRole('button', { name: '+ connect a calendar', exact: true }).click()
    const clientId = card.getByPlaceholder('xxxxxxxx.apps.googleusercontent.com', { exact: true })
    await clientId.fill(STAND_IN_CLIENT)
    await clientId.press('Enter')
    const pick = card.getByRole('button', { name: `+ ${STAND_IN_CALENDAR.summary}`, exact: true })
    await expect(pick, 'SPEC: the sign-in ran and the calendar list came back').toHaveCount(1)
    await pick.click()

    /* the first sync, on the next tick: the owner's block goes out, and the ledger has it */
    await expect(syncStatus(page), 'SPEC: the calendar is connected (its status line)').toHaveCount(
      1
    )
    await expect(syncStatus(page), 'SPEC: the first sync runs and ends').toHaveText(
      /^synced \d{1,2}:\d{2}$/,
      { timeout: 30_000 }
    )
    const sent = google.creates().filter((w) => w.mewBlockId === ownId)
    expect(
      sent.map((w) => w.calId),
      "SPEC: the first sync sent the owner's block to the calendar, once"
    ).toEqual([STAND_IN_CALENDAR.id])
    const eventId = sent[0].eventId
    await expect
      .poll(
        async () => (await ledger(page)).filter((r) => r.blockId === ownId).map((r) => r.eventId),
        { message: "SPEC: MEW's ledger records the event it made for the owner's block" }
      )
      .toEqual([eventId])
    test.info().annotations.push({
      type: 'first sync',
      description: `${google.creates().length} event(s) made, the owner's block's is ${eventId}`,
    })

    /* the next load has no sign-in in the page: MEW fetches Google's sign-in script, and the
       stand-in aborts that request (the stand-in's fake is taken out after it is put in) */
    await page.getByRole('button', { name: '← back to your week', exact: true }).click()
    const callsBefore = google.calls.length
    await context.addInitScript(() => {
      delete (window as unknown as { google?: unknown }).google
    })
    await page.reload()
    await expect(page.locator('.nx-count'), 'SPEC: MEW starts again').toBeVisible({
      timeout: 15_000,
    })
    await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    await page.waitForFunction(
      () => (window as unknown as { __mewHydrated?: () => boolean }).__mewHydrated?.() === true
    )

    /* the start's own sync meets the fault first, and the status line says it */
    await openSettings(page)
    await expect(
      syncStatus(page),
      "SPEC: after the reload the sign-in check fails on the network (the start's sync says so)"
    ).toHaveText(`sync hiccup: ${SIGN_IN_FAULT}`, { timeout: 20_000 })
    expect(
      google.calls.slice(callsBefore).filter((c) => c === 'ABORTED GET accounts.google.com'),
      "SPEC: the page asked for Google's sign-in script and the stand-in aborted the request"
    ).not.toEqual([])

    /* before the disconnect: the event is known to the ledger alone, and nothing says yet
       that MEW's events stay on the calendar */
    const quoted = JSON.stringify(eventId)
    expect(
      await storedTraces(page, quoted),
      "SPEC: before the disconnect the event's id is held in MEW's ledger and nowhere else"
    ).toEqual(['mew/sync'])
    const ledgerBefore = (await ledger(page)).length
    expect(
      await saysItStays(page),
      "SPEC: before the disconnect no line says MEW's events stay on the calendar"
    ).toEqual([])
    expect(errs.pageErrors, 'SPEC: no page error before the disconnect').toEqual([])
    expect(
      errs.consoleErrors,
      "SPEC: no console error before the disconnect (the failed sync's own log line aside)"
    ).toEqual([])

    /* the owner disconnects the calendar */
    const edit = calendarsCard(page).getByRole('button', { name: 'edit', exact: true })
    await expect(edit, 'SPEC: one calendar is connected, so one "edit"').toHaveCount(1)
    await edit.click()
    const disconnect = calendarsCard(page).getByRole('button', { name: 'disconnect', exact: true })
    await expect(disconnect, 'SPEC: the calendar\'s panel offers "disconnect"').toHaveCount(1)
    await disconnect.click()
    await expect
      .poll(() => calendarsOnDisk(page), {
        message: 'SPEC: the disconnect ran: the calendar is gone from the settings on disk',
      })
      .not.toContain(STAND_IN_CALENDAR.id)
    /* the rest of the disconnect runs after the tap, unawaited: one ledger read, the sign-in
       check (a promise that has already failed, above), and on the head written for, the
       ledger's delete. That is well under a second; the claim reads once, after this */
    await page.waitForTimeout(3_000)
    expect(
      google.writes.filter((w) => w.method === 'DELETE').map((w) => w.eventId),
      'SPEC: no delete reached the calendar (the sign-in check failed before any)'
    ).toEqual([])
    expect(refused, "SPEC: no request left for a host but this machine and Google's").toEqual([])
    expect(
      google.unanswered(),
      "SPEC: every request for Google's hosts was answered or aborted by the stand-in"
    ).toEqual([])
    expect(errs.pageErrors, 'SPEC: no page error').toEqual([])
    test.info().annotations.push({
      type: 'the failed sync',
      description: `${errs.syncLogged} 'calendar/sync' console line(s), left out of the checks`,
    })

    /* CLAIM */
    const keptIn = await storedTraces(page, quoted)
    const ledgerAfter = (await ledger(page)).length
    const said = await saysItStays(page)
    expect(
      keptIn.length > 0 || said.length > 0,
      `CLAIM: after a disconnect whose sign-in check failed on the network, MEW still holds its ` +
        `record of the event it put on the calendar for the owner's block (${eventId}), or says ` +
        `plainly that the event stays there. The event's id is held in: ` +
        `${keptIn.join(', ') || 'nothing'}. Ledger rows for the calendar: ${ledgerBefore} ` +
        `before the disconnect, ${ledgerAfter} after. Lines that say it stays: ` +
        `${said.map((l) => `"${l}"`).join(' / ') || 'none'}.`
    ).toBe(true)
  })
})
