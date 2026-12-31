/* Task 99 in the browser: one meeting in two imported .ics files is one block
   that names both. Each file is made here and picked through Settings'
   "+ import .ics" as an owner picks one (the page's own file input; nothing is
   stubbed). Every reading is the page's own: MEW's receipt line in the chat,
   the Week's tiles, the block card's line, and the blocks on disk (IndexedDB
   "mew", read only).

   The claims, from the task and #444 (round 2 for the review's M1):
   1, 2. Work then Family, and Family then Work: one block names both, on disk
         and on screen; its card says "on Work and Family" in Settings' order;
         the second import's receipt says its event joined a meeting already in
         the week. Re-importing either file adds nothing and says "up to date".
         Removing the calendar the block follows leaves that same block, naming
         the other file alone.
   3, 4. The meeting moved in both files (14:00 to 15:00), the files imported
         one after the other, in either order: ONE block at 15:00 that names
         both (the review's M1). Half way, the receipt says where the other copy
         stays, and each copy is a block at its own time; these two wait on the
         base join. The end claims read the end state whatever came before.
   5.    Two UIDs, one title, one time: two blocks, and re-importing either
         keeps them two. CONTROL: a third file holding the first UID joins that
         block in the same run, so the two stayed two by the UID rule.
   6.    One UID at two times: two blocks, and re-importing either keeps them
         two. CONTROL: a third file holding the UID at the second time joins
         that block.

   What the release tip (v2026.12-rc2 without #444) reads:
   - 1, 2: RED at the second receipt ("1 event in this window landed in the
     week"), at one block (two, one per file), at one tile (two side by side)
     and at the card's line (no " · on …": the tip keeps no copy on a block).
     Every claim after the join waits on it: it reads "unread" there, so red.
   - 3, 4: RED at the base (two blocks); the half-way claims read "unread"
     there (no base join), so red, and the tip's receipt lacks "its copy on …
     stays at 14:00" anyway; RED at the last receipt ("0 events … landed in
     the week, 1 updated"), at one block at 15:00 (two), at one tile, and at
     the card. At #444's first head (9d76aa7) the end claims read RED as well (two
     blocks at 15:00), as the review read M1.
   - 5, 6: the guard claims read GREEN at the tip too, by design: the tip never
     joins across files, and they turn red only if the join reaches too far.
     Each CONTROL reads RED at the tip (no join), so each test reads red there
     for the reason it should.

   Task 263, the last describe: a file's meeting and a Google meeting join by
   UID. Google is the stand-in (googleStandIn.ts). Its calendar holds one
   meeting made outside MEW, "Weekly team sync" on Friday at 14:00 to 14:30,
   whose iCalUID is the file's UID; Settings connects it as an owner does, and
   its first sync reads it. The file's title is "Team sync", so only the UID
   can join the two.
   7. Google first, then the Work file: the Google copy keeps its UID on disk;
      the file's receipt says its event joined a meeting already in the week;
      one block, on disk and on screen, holds both copies; its card says "on
      Stand-in and Work". Re-importing the file and the next sync keep that
      block as it is.
   8. The Work file first, then Google: one block holds both copies, the Google
      copy with its UID; its card says "on Work and Stand-in". Re-importing the
      file and the next sync keep that block as it is.
   In both, nothing about the meeting is written to Google, and every request
   for Google's two hosts is answered or aborted by the stand-in.

   What the release (v2026.12-rc2 without task 263) reads:
   - 7: RED at the Google copy's UID (its link holds none), at the receipt
     ("1 event in this window landed in the week"), at one block (two: the
     titles differ, and the Google block has no UID to meet the file's by), at
     one tile and at the card. The claims after the join wait on it: "unread"
     there, so red.
   - 8: RED at the Google copy's UID alone: the pull joins the file's block by
     the file's UID there too (#444), but the copy it adds holds no UID.

   "SPEC" marks a premise of this file: the clock, the seed, the first file
   landing as it does at the tip, the right Settings row. A red there is the
   spec's or the seed's, and the claims after it mean nothing. "CLAIM (APP)"
   marks the app's. Claims are soft, so one run reads all of them.

   The clock: ?d=2027-01-13&t=09:40, a Wednesday, with the sample week. The
   meeting sits on Friday 2027-01-15 at 14:00 to 14:30 (moved: 15:00 to
   15:30), where the sample week holds nothing. Every non-local host is
   refused. Written while local runs were paused: CI's e2e job is its first
   run. */

import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'
import {
  googleStandIn,
  STAND_IN_CALENDAR,
  STAND_IN_CLIENT,
  type GoogleStandIn,
} from './googleStandIn'

const AT = '?d=2027-01-13&t=09:40'
const TODAY = '2027-01-13'
const FRIDAY = '2027-01-15'
const TITLE = 'Team sync'
const UID = 'team-sync-77@acme.example'
const OTHER_UID = 'team-sync-12@home.example'
const TAIL = " They're calendar facts: I plan around them, never over them."

type Cal = 'Work' | 'Family' | 'Home'
type Slot = '14:00' | '15:00'
const END: Record<Slot, string> = { '14:00': '14:30', '15:00': '15:30' }
const WIRE: Record<Slot, [string, string]> = {
  '14:00': ['140000', '143000'],
  '15:00': ['150000', '153000'],
}

/** one calendar file holding the one meeting, as an export writes it */
function icsFile(cal: Cal, uid: string, slot: Slot) {
  const [from, to] = WIRE[slot]
  const text = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//e2e//ics-merge//EN',
    `X-WR-CALNAME:${cal}`,
    'BEGIN:VEVENT',
    `UID:${uid}`,
    'DTSTAMP:20270101T120000Z',
    `DTSTART:20270115T${from}`,
    `DTEND:20270115T${to}`,
    `SUMMARY:${TITLE}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')
  return { cal, name: `${cal.toLowerCase()}.ics`, text }
}
type IcsFile = ReturnType<typeof icsFile>

/** every host but this machine is refused and kept; `leave` names hosts a stand-in answers */
async function localOnly(context: BrowserContext, leave: string[] = []) {
  const here = ['localhost', '127.0.0.1', '[::1]', ...leave]
  const refused: string[] = []
  await context.route(
    (url) => !here.includes(url.hostname),
    (route) => {
      refused.push(route.request().url())
      return route.abort()
    }
  )
  return refused
}

/* ── on disk (IndexedDB "mew"), read only: a missing database is not made ── */

interface Link {
  calId: string
  eventId: string
  iCalUID?: string
}
interface Stored {
  id: string
  title: string
  dayKey: string
  startMin: number
  endMin: number
  calendarRefs?: string[]
  external?: Link & { alsoOn?: Link[] }
}

const blocksOnDisk = (p: Page) =>
  p.evaluate(
    () =>
      new Promise<Stored[]>((done, fail) => {
        const open = indexedDB.open('mew')
        open.onupgradeneeded = () => open.transaction?.abort()
        open.onerror = () => fail(open.error)
        open.onsuccess = () => {
          const db = open.result
          const get = db.transaction('blocks', 'readonly').objectStore('blocks').getAll()
          get.onsuccess = () => {
            db.close()
            done(get.result as Stored[])
          }
          get.onerror = () => {
            db.close()
            fail(get.error)
          }
        }
      })
  )

const meetings = async (p: Page) => (await blocksOnDisk(p)).filter((b) => b.title === TITLE)
const linksOf = (b: Stored): Link[] =>
  b.external ? [b.external, ...(b.external.alsoOn ?? [])] : []
const hm = (min: number) =>
  `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`

/** a stored block as one line: its span, the copies it holds and the calendars it names */
const shape = (b: Stored) =>
  `${b.dayKey} ${hm(b.startMin)}-${hm(b.endMin)} copies ${linksOf(b)
    .map((l) => `${l.calId} ${l.eventId}`)
    .sort()
    .join(' + ')} names ${[...(b.calendarRefs ?? [])].sort().join(' + ')}`
const shapes = async (p: Page) => (await meetings(p)).map(shape).sort()
const idShapes = async (p: Page) => (await meetings(p)).map((b) => `${b.id} ${shape(b)}`).sort()

/** the line one block reads as: at `slot`, holding `uid` on each of `cals` */
function want(slot: Slot, cals: Cal[], uid = UID) {
  const ids = cals.map((c) => `ics:${c}`).sort()
  const copies = ids.map((id) => `${id} ${uid}`).join(' + ')
  return `${FRIDAY} ${slot}-${END[slot]} copies ${copies} names ${ids.join(' + ')}`
}

/** read until it equals `goal`, 25 × 200 ms at most; the claim then reads the last value */
async function settle<T>(p: Page, read: () => Promise<T>, goal: T): Promise<T> {
  const same = (v: T) => JSON.stringify(v) === JSON.stringify(goal)
  let v = await read()
  for (let i = 0; i < 25 && !same(v); i++) {
    await p.waitForTimeout(200)
    v = await read()
  }
  return v
}

/** a claim that needs the join above it reads this while that join is red */
const UNREAD = 'unread: no one block named both files above'
function gate<T>(ok: unknown, v: T): T | string {
  return ok ? v : UNREAD
}

/* ── the page: Settings' import, the chat's receipt, the Week ─────────── */

const settingsLink = (p: Page) => p.getByRole('button', { name: 'settings', exact: true })
const picker = (p: Page) => p.locator('input[type="file"][accept=".ics,text/calendar"]')
const calendarsCard = (p: Page) => p.locator('.set-card', { hasText: 'Calendars & what they see' })
const chatRows = (p: Page) => p.locator('.session-scroll [data-msg]')
const rowIds = (p: Page) =>
  chatRows(p).evaluateAll((els) => els.map((e) => e.getAttribute('data-msg') ?? ''))

/** the text of each chat row not in `before`, without its "mew ❯" */
const newLines = (p: Page, before: string[]) =>
  chatRows(p).evaluateAll(
    (els, seen) =>
      els
        .filter((e) => !seen.includes(e.getAttribute('data-msg') ?? ''))
        .map((e) =>
          (e.textContent ?? '')
            .replace(/\s+/g, ' ')
            .trim()
            .replace(/^mew ❯ /, '')
        ),
    before
  )

/** Settings, "+ import .ics", one file; MEW's receipt for it */
async function importFile(p: Page, file: IcsFile): Promise<string> {
  const before = await rowIds(p)
  await settingsLink(p).click()
  await expect(picker(p), 'SPEC: Settings shows the .ics picker').toBeAttached()
  await picker(p).setInputFiles({
    name: file.name,
    mimeType: 'text/calendar',
    buffer: Buffer.from(file.text),
  })
  let line = ''
  await expect
    .poll(
      async () => {
        const lines = await newLines(p, before)
        line = lines.filter((l) => l.startsWith(`Imported ${file.cal} — `)).at(-1) ?? ''
        return line
      },
      { message: `SPEC: MEW answers the import of ${file.name}`, timeout: 15_000 }
    )
    .not.toBe('')
  return line
}

/** the Week, by its switch, unless it is up already */
async function toWeek(p: Page) {
  const view = p.getByRole('group', { name: 'View', exact: true })
  const week = view.getByRole('button', { name: 'Week', exact: true })
  if ((await week.getAttribute('aria-pressed')) !== 'true') await week.click()
  await expect(p.locator('.wk-grid .nxb-col[data-daykey]'), 'SPEC: the Week shows').toHaveCount(7)
}

const tiles = (p: Page) =>
  p.locator(`.wk-grid [data-daykey="${FRIDAY}"] .nxb-blk[aria-label^="${TITLE}, "]`)
const tileLabels = async (p: Page) => {
  await toWeek(p)
  return tiles(p).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? '').sort())
}
const tileAt = (slot: Slot) => `${TITLE}, ${slot} to ${END[slot]}, from your calendar`

/** the card's time line for the block titled `title` at `slot`, opened by its tile */
async function cardLine(p: Page, slot: Slot, title = TITLE): Promise<string> {
  await toWeek(p)
  const tile = p.locator(
    `.wk-grid [data-daykey="${FRIDAY}"] .nxb-blk[aria-label^="${title}, ${slot} to "]`
  )
  if ((await tile.count()) === 0) return `no ${slot} tile to open`
  await tile.first().click()
  const line = p.locator('.wk-dock .nx-card .cm')
  await expect(line, 'SPEC: the tile opens its card').toBeVisible()
  return ((await line.textContent()) ?? '').replace(/\s+/g, ' ').trim()
}

/** Settings: the calendar's "edit", then "remove import"; back to the week */
async function removeImport(p: Page, cal: Cal) {
  await settingsLink(p).click()
  const card = calendarsCard(p)
  const names = card.locator('span[title^="ICS · "]')
  await expect(names.first(), 'SPEC: Settings lists the imported calendars').toBeVisible()
  const at = (await names.allTextContents()).map((n) => n.trim()).indexOf(`ICS · ${cal}`)
  expect(at, `SPEC: Settings lists ICS · ${cal}`).toBeGreaterThanOrEqual(0)
  await card.getByRole('button', { name: 'edit', exact: true }).nth(at).click()
  await expect(
    card.getByText(`what ICS · ${cal} sees today`),
    `SPEC: the open row is ICS · ${cal}`
  ).toBeVisible()
  await card.getByRole('button', { name: 'remove import', exact: true }).click()
  await expect(card.locator(`span[title="ICS · ${cal}"]`), `SPEC: ICS · ${cal} left`).toHaveCount(0)
  await p.getByRole('button', { name: '← back to your week', exact: true }).click()
  await expect(settingsLink(p), 'SPEC: back on the week').toBeVisible()
}

/* ── the walks ───────────────────────────────────────────────────────── */

/** the first file lands as it does at the tip: a premise of every walk */
async function firstLands(p: Page, file: IcsFile, slot: Slot, uid = UID) {
  expect(await importFile(p, file), `SPEC: ${file.cal} lands, as it does at the tip`).toBe(
    `Imported ${file.cal} — 1 event in this window landed in the week.${TAIL}`
  )
  const one = [want(slot, [file.cal], uid)]
  expect(await settle(p, () => shapes(p), one), `SPEC: one block, on ${file.cal}`).toEqual(one)
}

/** 1 and 2: `first`, then `second`, one meeting; re-imports; `first` removed */
async function joinWalk(page: Page, first: Cal, second: Cal) {
  await firstLands(page, icsFile(first, UID, '14:00'), '14:00')

  const joinedLine = await importFile(page, icsFile(second, UID, '14:00'))
  expect
    .soft(joinedLine, `CLAIM (APP): ${second}'s receipt says its event joined the meeting`)
    .toBe(
      `Imported ${second} — its 1 event in this window joined a meeting already in the week.${TAIL}`
    )
  const both = [want('14:00', [first, second])]
  const read = await settle(page, () => shapes(page), both)
  expect.soft(read, 'CLAIM (APP): on disk, one block holds both copies').toEqual(both)
  const one = [tileAt('14:00')]
  expect
    .soft(await settle(page, () => tileLabels(page), one), 'CLAIM (APP): on screen, one block')
    .toEqual(one)
  const named = `14:00 – 14:30 · 30 min · on ${first} and ${second}`
  const line = await cardLine(page, '14:00')
  expect.soft(line, `CLAIM (APP): its card names both, in Settings' order`).toBe(named)

  /* what the claims below stand on: the one block that named both */
  const joined = await meetings(page)
  const joinedId = joined.length === 1 && linksOf(joined[0]).length === 2 ? joined[0].id : undefined
  const kept = [`${joinedId} ${both[0]}`]

  for (const cal of [first, second]) {
    const again = await importFile(page, icsFile(cal, UID, '14:00'))
    expect
      .soft(gate(joinedId, again), `CLAIM (APP): re-importing ${cal} says it is up to date`)
      .toBe(
        `Imported ${cal} — its 1 event in this window is already in the week, up to date.${TAIL}`
      )
    const after = await settle(page, () => idShapes(page), kept)
    expect
      .soft(gate(joinedId, after), `CLAIM (APP): re-importing ${cal} adds nothing`)
      .toEqual(kept)
    const still = await settle(page, () => tileLabels(page), one)
    expect.soft(gate(joinedId, still), 'CLAIM (APP): on screen, still one block').toEqual(one)
  }

  await removeImport(page, first)
  const left = [`${joinedId} ${want('14:00', [second])}`]
  const afterRemove = await settle(page, () => idShapes(page), left)
  expect
    .soft(
      gate(joinedId, afterRemove),
      `CLAIM (APP): ${first} removed: the same block stays, on ${second} alone`
    )
    .toEqual(left)
  const stays = await settle(page, () => tileLabels(page), one)
  expect.soft(gate(joinedId, stays), 'CLAIM (APP): on screen, it stays').toEqual(one)
  expect
    .soft(
      gate(line === named, await cardLine(page, '14:00')),
      'CLAIM (APP): its card names no second calendar now'
    )
    .toBe('14:00 – 14:30 · 30 min')
}

/** 3 and 4: the base joined, then the meeting moved in both files, `moved` first */
async function movedWalk(page: Page, moved: Cal, other: Cal) {
  await firstLands(page, icsFile('Work', UID, '14:00'), '14:00')
  await importFile(page, icsFile('Family', UID, '14:00'))
  const base = [want('14:00', ['Work', 'Family'])]
  const baseRead = await settle(page, () => shapes(page), base)
  expect.soft(baseRead, 'CLAIM (APP): the base: one block at 14:00 holds both').toEqual(base)
  const joined = JSON.stringify(baseRead) === JSON.stringify(base)

  /* half way: these wait on the base join (a split needs a joined block) */
  const half = await importFile(page, icsFile(moved, UID, '15:00'))
  expect
    .soft(
      gate(joined, half),
      `CLAIM (APP): ${moved} at 15:00: the receipt says where ${other}'s copy stays`
    )
    .toBe(
      moved === 'Work'
        ? `Imported Work — 0 events in this window landed in the week, 1 updated; its copy on Family stays at 14:00.${TAIL}`
        : `Imported Family — 1 event in this window landed in the week; its copy on Work stays at 14:00.${TAIL}`
    )
  const apart = [want('15:00', [moved]), want('14:00', [other])].sort()
  const halfRead = await settle(page, () => shapes(page), apart)
  expect
    .soft(gate(joined, halfRead), 'CLAIM (APP): half way, each copy is a block at its own time')
    .toEqual(apart)

  const end = await importFile(page, icsFile(other, UID, '15:00'))
  expect
    .soft(end, `CLAIM (APP): ${other} at 15:00: its event joined the meeting`)
    .toBe(
      `Imported ${other} — its 1 event in this window joined a meeting already in the week.${TAIL}`
    )
  const one = [want('15:00', ['Work', 'Family'])]
  expect
    .soft(await settle(page, () => shapes(page), one), 'CLAIM (APP): ONE block at 15:00 holds both')
    .toEqual(one)
  const tile = [tileAt('15:00')]
  expect
    .soft(
      await settle(page, () => tileLabels(page), tile),
      'CLAIM (APP): on screen, one block, at 15:00'
    )
    .toEqual(tile)
  expect
    .soft(await cardLine(page, '15:00'), 'CLAIM (APP): its card names both')
    .toBe('15:00 – 15:30 · 30 min · on Work and Family')
}

/** 5 and 6: two blocks stay two, through re-imports; then a CONTROL that joins */
async function apartWalk(
  page: Page,
  family: { uid: string; slot: Slot },
  control: { slot: Slot; joins: Cal }
) {
  await firstLands(page, icsFile('Work', UID, '14:00'), '14:00')
  const second = await importFile(page, icsFile('Family', family.uid, family.slot))
  expect
    .soft(second, 'CLAIM (APP): Family lands as a meeting of its own')
    .toBe(`Imported Family — 1 event in this window landed in the week.${TAIL}`)
  const two = [want('14:00', ['Work']), want(family.slot, ['Family'], family.uid)].sort()
  expect
    .soft(await settle(page, () => shapes(page), two), 'CLAIM (APP): on disk, two blocks')
    .toEqual(two)
  const tilesTwo = [tileAt('14:00'), tileAt(family.slot)].sort()
  expect
    .soft(await settle(page, () => tileLabels(page), tilesTwo), 'CLAIM (APP): on screen, two')
    .toEqual(tilesTwo)

  for (const file of [icsFile('Work', UID, '14:00'), icsFile('Family', family.uid, family.slot)]) {
    const again = await importFile(page, file)
    expect
      .soft(again, `CLAIM (APP): re-importing ${file.cal} says it is up to date`)
      .toBe(
        `Imported ${file.cal} — its 1 event in this window is already in the week, up to date.${TAIL}`
      )
    expect
      .soft(
        await settle(page, () => shapes(page), two),
        `CLAIM (APP): re-importing ${file.cal} keeps them two`
      )
      .toEqual(two)
  }

  /* CONTROL: the same run joins a third file that holds the first UID at the
     time of the block it should join; so the two above stayed two by the rule */
  const home = await importFile(page, icsFile('Home', UID, control.slot))
  expect
    .soft(home, "CLAIM (APP): CONTROL: Home's event joined a meeting")
    .toBe(`Imported Home — its 1 event in this window joined a meeting already in the week.${TAIL}`)
  const joined = [
    ...[want('14:00', ['Work']), want(family.slot, ['Family'], family.uid)].filter(
      (s) => !s.includes(`ics:${control.joins} `)
    ),
    want(control.slot, [control.joins, 'Home']),
  ].sort()
  expect
    .soft(
      await settle(page, () => shapes(page), joined),
      `CLAIM (APP): CONTROL: Home joined ${control.joins}'s block, and the other stays apart`
    )
    .toEqual(joined)
}

/** the premises of every case: the clock, a clear Friday afternoon, no meeting yet */
async function weekReady(page: Page) {
  await boot(page, { at: AT })
  await toWeek(page)
  await expect(
    page.locator('.wk-grid .nxb-col.today'),
    'SPEC: the app clock reads Wednesday 2027-01-13'
  ).toHaveAttribute('data-daykey', TODAY)
  const friday = (await blocksOnDisk(page))
    .filter((b) => b.dayKey === FRIDAY && b.startMin < 15 * 60 + 30 && b.endMin > 14 * 60)
    .map((b) => b.title)
  expect(friday, 'SPEC: the sample week holds nothing on Friday, 14:00 to 15:30').toEqual([])
  expect(await shapes(page), `SPEC: no ${TITLE} before the first file`).toEqual([])
}

test.describe('one meeting in two .ics files is one block that names both (task 99)', () => {
  test.describe.configure({ timeout: 180_000 })
  let refused: string[] = []
  const pageErrors: string[] = []
  test.beforeEach(async ({ context, page }) => {
    refused = await localOnly(context)
    pageErrors.length = 0
    page.on('pageerror', (e) => pageErrors.push(e.message))
    await weekReady(page)
  })
  test.afterEach(() => {
    expect(pageErrors, 'SPEC: no page errors').toEqual([])
    expect(refused, 'SPEC: no request left this machine').toEqual([])
  })

  test('Work, then Family: one block names both; re-imports add nothing; Work removed, it stays on Family', async ({
    page,
  }) => {
    await joinWalk(page, 'Work', 'Family')
  })

  test('Family, then Work: one block names both; re-imports add nothing; Family removed, it stays on Work', async ({
    page,
  }) => {
    await joinWalk(page, 'Family', 'Work')
  })

  test("moved in both files, Work's copy first: one block at the new time (M1)", async ({
    page,
  }) => {
    await movedWalk(page, 'Work', 'Family')
  })

  test("moved in both files, Family's copy first: one block at the new time (M1)", async ({
    page,
  }) => {
    await movedWalk(page, 'Family', 'Work')
  })

  test('two UIDs at one title and time stay two; a third file with the first UID joins (CONTROL)', async ({
    page,
  }) => {
    await apartWalk(page, { uid: OTHER_UID, slot: '14:00' }, { slot: '14:00', joins: 'Work' })
  })

  test('one UID at two times stays two; a third file at the second time joins (CONTROL)', async ({
    page,
  }) => {
    await apartWalk(page, { uid: UID, slot: '15:00' }, { slot: '15:00', joins: 'Family' })
  })
})

/* ── task 263: a file's meeting and a Google meeting, by UID ─────────── */

const GOOGLE_HOSTS = ['accounts.google.com', 'www.googleapis.com']
const GOOGLE_TITLE = 'Weekly team sync'
const GOOGLE_NAME = `Google · ${STAND_IN_CALENDAR.summary} (primary)`
/** the meeting on the stand-in's calendar, made outside MEW: the file's UID, another title */
const GOOGLE_MEETING = {
  id: 'weekly-team-sync',
  iCalUID: UID,
  summary: GOOGLE_TITLE,
  start: { dateTime: `${FRIDAY}T14:00:00` },
  end: { dateTime: `${FRIDAY}T14:30:00` },
}
/** the copies as `copyLine` writes them */
const GOOGLE_COPY = `${STAND_IN_CALENDAR.id} ${GOOGLE_MEETING.id} uid ${UID}`
const WORK_COPY = `ics:Work ${UID}`
const SYNCED = /^synced \d{1,2}:\d{2}$/

/** the meeting's blocks, under either title */
const syncBlocks = async (p: Page) =>
  (await blocksOnDisk(p)).filter((b) => /team sync/i.test(b.title))
/** a copy as one line, with the UID its link holds */
const copyLine = (l: Link) => `${l.calId} ${l.eventId}${l.iCalUID ? ` uid ${l.iCalUID}` : ''}`
/** a stored block as one line: title, span, each copy with its UID, the calendars it names */
const uidShape = (b: Stored) =>
  `${b.title} ${b.dayKey} ${hm(b.startMin)}-${hm(b.endMin)} copies ${linksOf(b)
    .map(copyLine)
    .sort()
    .join(' + ')} names ${[...(b.calendarRefs ?? [])].sort().join(' + ')}`
const uidShapes = async (p: Page) => (await syncBlocks(p)).map(uidShape).sort()
const uidIdShapes = async (p: Page) =>
  (await syncBlocks(p)).map((b) => `${b.id} ${uidShape(b)}`).sort()

/** the line one block reads as: titled `title`, at 14:00, holding `copies` */
function wantUid(title: string, copies: string[]) {
  const names = copies.map((c) => c.split(' ')[0]).sort()
  const held = [...copies].sort().join(' + ')
  return `${title} ${FRIDAY} 14:00-14:30 copies ${held} names ${names.join(' + ')}`
}

/** the Week's tiles for the meeting on Friday, under either title */
async function syncTileLabels(p: Page) {
  await toWeek(p)
  const labels = await p
    .locator(`.wk-grid [data-daykey="${FRIDAY}"] .nxb-blk`)
    .evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))
  return labels.filter((l) => /team sync, /i.test(l)).sort()
}

/** the card's sync status line, whichever of its states it is in */
const syncStatus = (p: Page) =>
  calendarsCard(p).getByText(
    /^(sync pending…|syncing…|synced \d{1,2}:\d{2}|sync hiccup: .*|sync paused — .*)$/
  )
/** how many times a sync read a calendar's events from the stand-in */
const listReads = (google: GoogleStandIn) =>
  google.calls.filter((c) => /^GET .*\/calendars\/[^/]+\/events$/.test(c)).length

async function backToWeek(p: Page) {
  await p.getByRole('button', { name: '← back to your week', exact: true }).click()
  await expect(settingsLink(p), 'SPEC: back on the week').toBeVisible()
}

/** Settings: "+ connect a calendar", the stand-in's client ID, "+ Stand-in"; its first sync
    runs on the next tick and ends; back to the week */
async function connectGoogle(p: Page, google: GoogleStandIn) {
  await settingsLink(p).click()
  const card = calendarsCard(p)
  await card.getByRole('button', { name: '+ connect a calendar', exact: true }).click()
  const clientId = card.getByPlaceholder('xxxxxxxx.apps.googleusercontent.com', { exact: true })
  await clientId.fill(STAND_IN_CLIENT)
  await clientId.press('Enter')
  const pick = card.getByRole('button', { name: `+ ${STAND_IN_CALENDAR.summary}`, exact: true })
  await expect(pick, 'SPEC: the sign-in ran and the calendar list came back').toHaveCount(1)
  await pick.click()
  await expect(syncStatus(p), 'SPEC: the calendar is connected (its status line)').toHaveCount(1)
  await expect(syncStatus(p), 'SPEC: its first sync runs and ends').toHaveText(SYNCED, {
    timeout: 20_000,
  })
  const reads = listReads(google)
  expect(reads, "SPEC: the sync read the calendar's events from the stand-in").toBeGreaterThan(0)
  await backToWeek(p)
}

/** the Google calendar's own "sync now" (its edit panel): a new read of its events, the end */
async function syncGoogleNow(p: Page, google: GoogleStandIn) {
  await settingsLink(p).click()
  const card = calendarsCard(p)
  const names = card.locator('span[title^="Google · "], span[title^="ICS · "]')
  await expect(names.first(), 'SPEC: Settings lists the calendars').toBeVisible()
  const at = (await names.allTextContents()).map((n) => n.trim()).indexOf(GOOGLE_NAME)
  expect(at, `SPEC: Settings lists ${GOOGLE_NAME}`).toBeGreaterThanOrEqual(0)
  await card.getByRole('button', { name: 'edit', exact: true }).nth(at).click()
  const syncNow = card.getByRole('button', { name: 'sync now', exact: true })
  await expect(syncNow, `SPEC: the open row is a live calendar's`).toHaveCount(1)
  const before = listReads(google)
  await syncNow.click()
  await expect
    .poll(() => listReads(google), { message: "SPEC: the sync read the calendar's events" })
    .toBeGreaterThan(before)
  /* while it runs, the button reads "syncing…" as the status line does: the status is read
     once the button reads "sync now" again */
  await expect(syncNow, 'SPEC: the sync ends (the button reads "sync now" again)').toBeVisible()
  await expect(syncStatus(p), 'SPEC: the sync ends').toHaveText(SYNCED)
  await backToWeek(p)
}

/** every write the stand-in was asked for about the meeting: its Google event, a block of
    it, or its title */
function meetingWrites(google: GoogleStandIn, blockIds: Set<string>) {
  return google.writes
    .filter(
      (w) =>
        w.eventId === GOOGLE_MEETING.id ||
        (w.mewBlockId !== undefined && blockIds.has(w.mewBlockId)) ||
        /team sync/i.test(w.summary ?? '')
    )
    .map((w) => `${w.method} ${w.calId} ${w.eventId} "${w.summary ?? ''}"`)
}

/** 7 and 8, the end: re-importing the file and the next sync keep the block as it is, and
    nothing about the meeting is written to Google */
async function keptAsIs(page: Page, google: GoogleStandIn, joinedId: string | undefined) {
  const ids = new Set((await syncBlocks(page)).map((b) => b.id))
  const kept = (await uidIdShapes(page)).filter((s) => s.startsWith(`${joinedId} `))

  const again = await importFile(page, icsFile('Work', UID, '14:00'))
  expect
    .soft(gate(joinedId, again), 'CLAIM (APP): re-importing Work says it is up to date')
    .toBe(`Imported Work — its 1 event in this window is already in the week, up to date.${TAIL}`)
  const afterImport = await settle(page, () => uidIdShapes(page), kept)
  expect
    .soft(gate(joinedId, afterImport), 'CLAIM (APP): re-importing Work keeps the block as it is')
    .toEqual(kept)

  await syncGoogleNow(page, google)
  const afterSync = await settle(page, () => uidIdShapes(page), kept)
  expect
    .soft(gate(joinedId, afterSync), 'CLAIM (APP): the next sync keeps the block as it is')
    .toEqual(kept)
  const one = (await syncTileLabels(page)).length
  expect.soft(gate(joinedId, one), 'CLAIM (APP): on screen, still one block').toBe(1)

  for (const b of await syncBlocks(page)) ids.add(b.id)
  test.info().annotations.push({
    type: 'writes to the stand-in',
    description: google.writes.length
      ? google.writes.map((w) => `${w.method} ${w.eventId} "${w.summary ?? ''}"`).join(' / ')
      : 'none',
  })
  expect
    .soft(meetingWrites(google, ids), 'CLAIM (APP): nothing about the meeting is written to Google')
    .toEqual([])
}

/** 7: Google first, then the Work file of the same UID under another title */
async function googleFirstWalk(page: Page, google: GoogleStandIn) {
  google.seed(STAND_IN_CALENDAR.id, GOOGLE_MEETING)
  await connectGoogle(page, google)
  const plain = async () => (await syncBlocks(page)).map((b) => `${b.title} ${shape(b)}`).sort()
  const landed = [
    `${GOOGLE_TITLE} ${FRIDAY} 14:00-14:30 copies ${STAND_IN_CALENDAR.id} ${GOOGLE_MEETING.id} names ${STAND_IN_CALENDAR.id}`,
  ]
  expect(
    await settle(page, plain, landed),
    "SPEC: Google's meeting lands as a block of its own, as it does at the tip"
  ).toEqual(landed)
  const pulled = [wantUid(GOOGLE_TITLE, [GOOGLE_COPY])]
  expect
    .soft(await uidShapes(page), "CLAIM (APP): its Google copy holds the meeting's UID")
    .toEqual(pulled)

  const receipt = await importFile(page, icsFile('Work', UID, '14:00'))
  expect
    .soft(receipt, "CLAIM (APP): Work's receipt says its event joined the meeting")
    .toBe(`Imported Work — its 1 event in this window joined a meeting already in the week.${TAIL}`)
  const both = [wantUid(GOOGLE_TITLE, [GOOGLE_COPY, WORK_COPY])]
  expect
    .soft(
      await settle(page, () => uidShapes(page), both),
      'CLAIM (APP): on disk, one block holds both copies'
    )
    .toEqual(both)
  const one = [`${GOOGLE_TITLE}, 14:00 to 14:30, from your calendar`]
  expect
    .soft(await settle(page, () => syncTileLabels(page), one), 'CLAIM (APP): on screen, one block')
    .toEqual(one)
  expect
    .soft(
      await cardLine(page, '14:00', GOOGLE_TITLE),
      "CLAIM (APP): its card names both, in Settings' order"
    )
    .toBe('14:00 – 14:30 · 30 min · on Stand-in and Work')

  /* what the claims below stand on: the one block that named both */
  const joined = await syncBlocks(page)
  const joinedId = joined.length === 1 && linksOf(joined[0]).length === 2 ? joined[0].id : undefined
  await keptAsIs(page, google, joinedId)
}

/** 8: the Work file first, then Google's meeting of the same UID under another title */
async function fileFirstWalk(page: Page, google: GoogleStandIn) {
  await firstLands(page, icsFile('Work', UID, '14:00'), '14:00')
  google.seed(STAND_IN_CALENDAR.id, GOOGLE_MEETING)
  await connectGoogle(page, google)

  const both = [wantUid(TITLE, [GOOGLE_COPY, WORK_COPY])]
  expect
    .soft(
      await settle(page, () => uidShapes(page), both),
      "CLAIM (APP): on disk, one block holds both copies, the Google copy with the meeting's UID"
    )
    .toEqual(both)
  const one = [`${TITLE}, 14:00 to 14:30, from your calendar`]
  expect
    .soft(await settle(page, () => syncTileLabels(page), one), 'CLAIM (APP): on screen, one block')
    .toEqual(one)
  expect
    .soft(await cardLine(page, '14:00'), "CLAIM (APP): its card names both, in Settings' order")
    .toBe('14:00 – 14:30 · 30 min · on Work and Stand-in')

  const joined = await syncBlocks(page)
  const joinedId = joined.length === 1 && linksOf(joined[0]).length === 2 ? joined[0].id : undefined
  await keptAsIs(page, google, joinedId)
}

test.describe("a file's meeting and a Google meeting join by UID (task 263)", () => {
  test.describe.configure({ timeout: 180_000 })
  let refused: string[] = []
  let google: GoogleStandIn
  const pageErrors: string[] = []
  test.beforeEach(async ({ context, page }) => {
    refused = await localOnly(context, GOOGLE_HOSTS)
    google = await googleStandIn(context)
    pageErrors.length = 0
    page.on('pageerror', (e) => pageErrors.push(e.message))
    await weekReady(page)
    expect(await syncBlocks(page), 'SPEC: no team sync in the week before the case').toEqual([])
  })
  test.afterEach(() => {
    expect(pageErrors, 'SPEC: no page errors').toEqual([])
    expect(google.unanswered(), "SPEC: every request for Google's hosts was answered here").toEqual(
      []
    )
    expect(refused, 'SPEC: no request left this machine').toEqual([])
  })

  test('Google first, then a file of the same UID under another title: one block names both', async ({
    page,
  }) => {
    await googleFirstWalk(page, google)
  })

  test("a file first, then Google's meeting of the same UID: one block, the copy keeps the UID", async ({
    page,
  }) => {
    await fileFirstWalk(page, google)
  })
})
