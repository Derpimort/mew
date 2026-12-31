/* Task 257, its first claim: "put it back" typed after a drag over a meeting takes the drag's way
   back, the newest one on screen, and not an older restore's. Its browser proof, on the built app,
   keyless.

   The claims, named in each assertion's message, labelled APP:
   CLAIM 1  with a restore's way back still open and, since it, a drag of Reply to Sam (today
            14:30) over Team standup (11:30), "put it back" typed puts Reply to Sam back at 14:30,
            on screen and on disk;
   CLAIM 2  and the restored copy is still what the week holds: the restore's own block (Archive
            sort) is still in the week, and the restore's way back did not run (no ask to set
            aside what changed since the restore, no Put back line);
   CLAIM 3  and the restore's "put it back" chip is still live on its line.

   GUARD (SPEC, its own test): with the restore's way back the only one on screen, the same words
   restore: the Put back line comes (after its ask, answered by the same words typed again, when
   anything changed since the restore) and the week is the one from before the restore, row for
   row. With the guard green, a red at a claim is the typed words taking the older way back.

   The profile (premises, each asserted and labelled SPEC): a first start on Wednesday 2026-11-25
   at 09:40, the tour skipped. The seed's today holds Team standup 11:30–12:00 (fixed time: its
   title says standup) and Reply to Sam 14:30–15:00, with 15:00–16:00 free. This device's own
   backup is downloaded from Settings and edited in Node: one block of its own is added, Archive
   sort today 15:00–16:00, and nothing else changes. It is restored through Settings → restore…,
   in the tab the words are typed in (on the web the restore's copy is kept in that tab only).

   The drag is a real pointer drag on the Week grid (useGridDrag.ts): a press at the tile's centre,
   a move past the 4 px threshold, twelve paced steps, and a release with the tile's top at Team
   standup's top. Where it landed is read back from IndexedDB, not assumed.

   The clock: a shifted Date by init script on the context, running from Wednesday 09:40
   (morning-after.spec.ts); it is read back after the start. Every host but this machine is
   refused; 0 page errors, 0 console errors and 0 non-local requests asserted. Chat rows are found
   by their stored ids (data-msg), tiles by their names in today's column (weekKeys.ts
   blockAriaLabel). Written while local runs were paused: CI's e2e job is its first run. */

import { readFile } from 'node:fs/promises'
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test'

const OFFSET_KEY = '__e2eClockOffset'
const WED_0940 = new Date(2026, 10, 25, 9, 40).getTime()
const TODAY = '2026-11-25' // a Wednesday

/* the words (store.ts at f011f2a1: the restore's line and setAsideLine's ask, read by their
   leads; putBackLine; the drag's reply in moveResolved and mover.ts dragMessage) */
const RESTORED = 'Restored — the week, captures, chat, and memory are back.'
const ASK = 'Putting it back sets aside what changed here since the restore'
const PUT_BACK = 'Put back: your data is as it was before the restore.'
const MOVED = 'Moved — Reply to Sam now lives today at '
const BACK_LINE = 'Putting it back at 14:30 is one tap away on screen.'
const PUT_IT_BACK = 'put it back'
/* the restore's way back (PUT_BACK) and its ask's (SET_ASIDE); the drag's chip is 'back' */
const CHIP = 'put-back-'
const DRAG_CHIP = 'back'

/* the seed's today (sampleWeek.ts planFor(0)) and the restore's own block */
const SAM = { title: 'Reply to Sam', startMin: 14 * 60 + 30, endMin: 15 * 60 }
const STANDUP = { title: 'Team standup', startMin: 11 * 60 + 30, endMin: 12 * 60 }
const MARK = { id: 'e2e-restored-mark', title: 'Archive sort', startMin: 15 * 60, endMin: 16 * 60 }

type Json = Record<string, unknown>
interface Row {
  id: string
}
interface Message extends Row {
  role: string
  body?: string
  ts: number
  choices?: { id: string; label: string }[]
}
interface StoredBlock extends Row {
  title: string
  dayKey: string
  startMin: number
  endMin: number
}
interface Backup {
  blocks: (Json & StoredBlock)[]
  captures: (Json & Row)[]
  chat: (Json & Message)[]
  memory: (Json & Row)[]
  settings: Json
}
const TABLES = ['blocks', 'captures', 'chat', 'memory'] as const
type Table = (typeof TABLES)[number]
type Tables = Record<Table, (Json & Row)[]>

/** the in-page hook this spec uses; typed here, so global.d.ts stays as is */
interface Hooks {
  __mewHydrated?: () => boolean
}

/** One Date for every page of the profile: `startAt` from the first load on, real time after.
    A page with no storage keeps its own. */
async function shiftedClock(context: BrowserContext, startAt: number) {
  await context.addInitScript(
    ({ key, at }) => {
      try {
        const Real = Date
        if (localStorage.getItem(key) == null) localStorage.setItem(key, String(at - Real.now()))
        const offset = () => Number(localStorage.getItem(key))
        class Shifted extends Real {
          constructor(...args: [] | [string | number | Date]) {
            if (args.length) super(...args)
            else super(Real.now() + offset())
          }
          static now() {
            return Real.now() + offset()
          }
        }
        window.Date = Shifted as DateConstructor
      } catch {
        /* a page with no storage keeps the real Date */
      }
    },
    { key: OFFSET_KEY, at: startAt }
  )
}

/** (SPEC premise) the page's clock reads `to`, give or take `slackMs` */
async function clockAt(page: Page, to: number, slackMs: number, when: string) {
  const lag = (await page.evaluate(() => Date.now())) - to
  expect(
    lag >= 0 && lag < slackMs,
    `(SPEC premise) ${when}: the page clock is there (lag ${lag} ms)`
  ).toBe(true)
}

/** every host but this machine is refused (what was asked for is kept); the shifted clock */
async function profile(context: BrowserContext) {
  const refused: string[] = []
  await context.route('**/*', (route) => {
    const { hostname } = new URL(route.request().url())
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]')
      return route.continue()
    refused.push(route.request().url())
    return route.abort('blockedbyclient')
  })
  await shiftedClock(context, WED_0940)
  return refused
}

/** page errors and console errors, from the first load */
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') w.consoleErrors.push(m.text())
  })
  return w
}

function clean(when: string, w: ReturnType<typeof watch>, refused: string[]) {
  expect(w.pageErrors, `${when}: page errors`).toEqual([])
  expect(w.consoleErrors, `${when}: console errors`).toEqual([])
  expect(refused, 'requests to any host but this machine').toEqual([])
}

/** what a test notes for the reader of its report, beside the assertions */
const note = (type: string, description: string) =>
  test.info().annotations.push({ type, description })

/* ── IndexedDB ("mew"), read only ───────────────────────────────────────── */

/** a table of the profile's IndexedDB; a missing database is never made here */
function table<T>(p: Page, name: Table): Promise<T[]> {
  return p.evaluate(
    (name) =>
      new Promise<unknown[]>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onupgradeneeded = () => req.transaction?.abort()
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction(name, 'readonly').objectStore(name).getAll()
          get.onsuccess = () => {
            db.close()
            resolve(get.result)
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      }),
    name
  ) as Promise<T[]>
}
const chat = (p: Page) => table<Message>(p, 'chat')
const blocks = (p: Page) => table<StoredBlock>(p, 'blocks')
async function tables(p: Page): Promise<Tables> {
  const out = {} as Tables
  for (const name of TABLES) out[name] = await table<Json & Row>(p, name)
  return out
}
const byId = <T extends Row>(rows: T[]) =>
  [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
const chipIds = (m: Message | undefined) => (m?.choices ?? []).map((c) => c.id)
/** today's stored Reply to Sam (the seed holds one) */
const samStored = async (p: Page) =>
  (await blocks(p)).filter((b) => b.title === SAM.title && b.dayKey === TODAY)

/** read until `ok` or `ms` pass, then the last read: a claim reads it softly, so every claim
    reads, and a late write is not taken for a red */
async function settled<T>(p: Page, read: () => Promise<T>, ok: (v: T) => boolean, ms = 10_000) {
  let v = await read()
  for (let waited = 0; !ok(v) && waited < ms; waited += 250) {
    await p.waitForTimeout(250)
    v = await read()
  }
  return v
}

/* ── the start ──────────────────────────────────────────────────────────── */

/** Wednesday 09:40, the first start: the tour skipped, the store hydrated, the clock read back */
async function firstStart(page: Page) {
  await page.goto('/')
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Skip all' }).click()
  await expect(page.locator('.ob-scrim')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Current time slot' })).toBeVisible({
    timeout: 15_000,
  })
  await page.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
  await clockAt(page, WED_0940, 60_000, 'the first start')
}

/* ── the Week, read from the DOM ─────────────────────────────────────────── */

const column = (page: Page, day: string) =>
  page.locator(`.wk-grid > .nxb-col[data-daykey="${day}"]`)
/** the tile in today's column whose name starts with `label` (any case) */
const tile = (page: Page, label: string) =>
  column(page, TODAY).locator(`.nxb-blk[aria-label^="${label}" i]`)
const span = (b: { title: string; startMin: number; endMin: number }) =>
  `${b.title}, ${hhmm(b.startMin)} to ${hhmm(b.endMin)}`
const hhmm = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`

async function weekShown(page: Page) {
  await page.locator('.seg2 button', { hasText: 'Week' }).click()
  await expect(page.locator('.wk-grid > .nxb-col')).toHaveCount(7)
}

/** A pointer drag of `from` until its top is at `onto`'s top, in the same column (shoot.mjs's
    drag: press, arm past the 4 px threshold, twelve paced steps, release) */
async function dragOnto(page: Page, from: Locator, onto: Locator) {
  await from.scrollIntoViewIfNeeded()
  const a = await from.boundingBox()
  const b = await onto.boundingBox()
  expect(!!a && !!b, '(SPEC premise) both tiles have a box on screen').toBe(true)
  const x = a!.x + a!.width / 2
  const y0 = a!.y + a!.height / 2
  const y1 = y0 + (b!.y - a!.y)
  const height = page.viewportSize()?.height ?? 0
  expect(
    y1 > 0 && y0 < height,
    `(SPEC premise) the press (y ${Math.round(y0)}) and the release (y ${Math.round(y1)}) are in the viewport`
  ).toBe(true)
  /* the press lands on the tile itself, not on anything drawn over it */
  const hit = await from.evaluate(
    (el, [px, py]) => {
      const at = document.elementFromPoint(px, py)
      return !!at && (at === el || el.contains(at))
    },
    [x, y0] as const
  )
  expect(hit, '(SPEC premise) the press lands on the tile').toBe(true)
  note('the drag', `from y ${Math.round(y0)} to y ${Math.round(y1)} at x ${Math.round(x)}`)
  await page.mouse.move(x, y0)
  await page.mouse.down()
  await page.mouse.move(x, y0 - 6) // past the 4 px threshold: the press is a drag now
  for (let i = 1; i <= 12; i++) {
    await page.mouse.move(x, y0 - 6 + ((y1 - y0 + 6) * i) / 12)
    await page.waitForTimeout(40)
  }
  await page.mouse.up()
}

/* ── the chat ───────────────────────────────────────────────────────────── */

const row = (p: Page, id: string): Locator => p.locator(`.session-scroll [data-msg="${id}"]`)
const chipIn = (r: Locator, label: string) =>
  r.getByRole('button', { name: `choose ${label}`, exact: true })
/** every live "put it back" chip in the chat: an inert chip keeps its name and is drawn
    disabled (SessionLog.tsx ChoiceChips), so live is enabled */
const liveWaysBack = (p: Page) =>
  p
    .locator('.session-scroll')
    .getByRole('button', { name: `choose ${PUT_IT_BACK}`, exact: true, disabled: false })

async function say(page: Page, text: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
}

/* ── Settings: the download and the restore ─────────────────────────────── */

const backupRow = (p: Page) =>
  p.locator('.set-row', { has: p.locator('.rt', { hasText: /^Backup & restore$/ }) })
async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'settings', exact: true }).click()
  await expect(backupRow(page)).toBeVisible()
}
const backToWeek = (page: Page) => page.getByText('back to your week').first().click()

/** This device's own backup, from Settings, with one block of its own added; restored through
    Settings → restore…, in this tab. Returns the Restored line and the tables from just before
    the restore. */
async function restoredWeek(page: Page): Promise<{ restored: Message; before: Tables }> {
  await openSettings(page)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    backupRow(page)
      .getByRole('button', { name: /^download$/i })
      .click(),
  ])
  const base = JSON.parse(await readFile(await download.path(), 'utf8')) as Backup
  expect(
    base.blocks.filter((b) => b.title === SAM.title && b.dayKey === TODAY).length,
    "(SPEC premise) the download holds today's Reply to Sam"
  ).toBe(1)
  expect(
    base.blocks.some((b) => b.title === MARK.title),
    '(SPEC premise) the download holds no Archive sort'
  ).toBe(false)
  const file: Backup = {
    ...base,
    blocks: [
      ...base.blocks,
      {
        id: MARK.id,
        title: MARK.title,
        tag: 'work',
        dayKey: TODAY,
        startMin: MARK.startMin,
        endMin: MARK.endMin,
        protected: false,
        status: 'open',
        calendarRefs: [],
        estimateSource: 'user',
      },
    ],
  }

  const known = new Set((await chat(page)).map((m) => m.id))
  const before = await tables(page)
  await page.locator('input[type="file"][accept=".json,application/json"]').setInputFiles({
    name: 'mew-backup-archive-sort.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file, null, 2)),
  })
  const fresh = async () =>
    (await chat(page)).filter((m) => !known.has(m.id) && m.body?.startsWith(RESTORED))
  await expect
    .poll(async () => (await fresh()).length, {
      message: '(SPEC premise) the Restored line',
      timeout: 15_000,
    })
    .toBe(1)
  const restored = (await fresh())[0]
  note('the Restored line', `${restored.id}: ${restored.body}`)
  expect(
    chipIds(restored),
    "(SPEC premise) the Restored line offers its own way back, alone (no earlier restore's)"
  ).toEqual([expect.stringMatching(new RegExp(`^${CHIP}`))])
  await backToWeek(page)
  await weekShown(page)
  expect(
    (await blocks(page)).filter((b) => b.id === MARK.id).map((b) => b.title),
    "(SPEC premise) the restore's own block is in the week, on disk"
  ).toEqual([MARK.title])
  await expect(
    tile(page, span(MARK)),
    "(SPEC premise) the restore's own block is in today's column"
  ).toHaveCount(1)
  await expect(
    chipIn(row(page, restored.id), PUT_IT_BACK),
    "(SPEC premise) the restore's way back is live on its line"
  ).toBeEnabled()
  return { restored, before }
}

/* ── the cases ──────────────────────────────────────────────────────────── */

test.describe("task 257: typed 'put it back' takes the newest way back on screen", () => {
  test("GUARD: with the restore's way back the only one on screen, 'put it back' typed restores the week from before it", async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000)
    const refused = await profile(context)
    const w = watch(page)
    await firstStart(page)
    await weekShown(page)
    const { restored, before } = await restoredWeek(page)
    await expect(
      liveWaysBack(page),
      "(SPEC premise) the restore's is the only way back on screen"
    ).toHaveCount(1)

    const seen = new Set((await chat(page)).map((m) => m.id))
    const fresh = async (lead: string) =>
      (await chat(page)).filter((m) => !seen.has(m.id) && m.body?.startsWith(lead))
    await say(page, PUT_IT_BACK)
    await expect
      .poll(async () => (await fresh(ASK)).length + (await fresh(PUT_BACK)).length, {
        message: 'GUARD (SPEC): the ask or the Put back line, after the typed words',
        timeout: 15_000,
      })
      .toBeGreaterThan(0)
    /* something changed since the restore (a line of MEW's, a memory row): its ask, and the
       same words typed again are its answer */
    const ask = (await fresh(ASK))[0]
    if (ask && !(await fresh(PUT_BACK)).length) {
      note('the guard', `the ask came first: ${ask.body}`)
      await expect(
        chipIn(row(page, ask.id), PUT_IT_BACK),
        "(SPEC premise) the ask's chip is live"
      ).toBeEnabled()
      await say(page, PUT_IT_BACK)
    } else note('the guard', 'no ask: nothing changed since the restore')
    await expect
      .poll(async () => (await fresh(PUT_BACK)).length, {
        message: 'GUARD (SPEC): the Put back line',
        timeout: 15_000,
      })
      .toBe(1)
    note('the Put back line', (await fresh(PUT_BACK))[0].body ?? '')

    /* the week from before the restore, row for row (the Week shown again: the put-back
       brings back the settings from before the restore too) */
    await weekShown(page)
    const now = await tables(page)
    expect(byId(now.blocks), 'GUARD (SPEC): blocks as before the restore').toEqual(
      byId(before.blocks)
    )
    expect(byId(now.captures), 'GUARD (SPEC): captures as before the restore').toEqual(
      byId(before.captures)
    )
    expect(byId(now.memory), 'GUARD (SPEC): memory as before the restore').toEqual(
      byId(before.memory)
    )
    expect(
      (await chat(page)).filter((m) => m.id === restored.id).length,
      'GUARD (SPEC): the chat is the one from before the restore (no Restored line)'
    ).toBe(0)
    await expect(
      tile(page, span(MARK)),
      "GUARD (SPEC): the restore's own block is off today's column"
    ).toHaveCount(0)
    await expect(tile(page, span(SAM)), 'GUARD (SPEC): Reply to Sam at 14:30').toHaveCount(1)
    clean('the guard', w, refused)
  })

  test("after a restore, a drag of Reply to Sam over Team standup, then 'put it back' typed: the block is back, the restored week stays", async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000)
    const refused = await profile(context)
    const w = watch(page)
    await firstStart(page)
    await weekShown(page)
    const { restored } = await restoredWeek(page)

    /* the seed's today, as the drag finds it */
    await expect(tile(page, span(SAM)), '(SPEC premise) Reply to Sam, 14:30 to 15:00').toHaveCount(
      1
    )
    await expect(
      tile(page, span(STANDUP)),
      '(SPEC premise) Team standup, 11:30 to 12:00'
    ).toHaveCount(1)
    const [sam] = await samStored(page)
    expect(
      [sam?.startMin, sam?.endMin],
      '(SPEC premise) Reply to Sam stored at 14:30–15:00'
    ).toEqual([SAM.startMin, SAM.endMin])

    /* the drag, over the meeting */
    const known = new Set((await chat(page)).map((m) => m.id))
    await dragOnto(page, tile(page, span(SAM)), tile(page, span(STANDUP)))
    const moved = async () =>
      (await chat(page)).filter((m) => !known.has(m.id) && m.body?.startsWith(MOVED))
    await expect
      .poll(async () => (await moved()).length, {
        message: '(SPEC premise) the drag landed: its Moved line',
        timeout: 15_000,
      })
      .toBe(1)
    const line = (await moved())[0]
    note('the Moved line', line.body ?? '')
    expect(line.body, '(SPEC premise) the Moved line offers its way back to 14:30').toContain(
      BACK_LINE
    )
    const [dropped] = await samStored(page)
    note('the drop, stored', JSON.stringify(dropped))
    expect(dropped?.dayKey, '(SPEC premise) the drop is today').toBe(TODAY)
    expect(
      dropped.startMin > STANDUP.startMin - (SAM.endMin - SAM.startMin) &&
        dropped.startMin < STANDUP.endMin,
      `(SPEC premise) the drop (${hhmm(dropped.startMin)}) shares time with Team standup`
    ).toBe(true)
    /* the drag's way back: its own chip, live (in the Moved line, or in its own line just
       before it when the planner chunk was not in) */
    const dragWay = (await chat(page)).filter(
      (m) =>
        !known.has(m.id) &&
        (m.choices ?? []).some((c) => c.id === DRAG_CHIP && c.label === PUT_IT_BACK)
    )
    expect(dragWay.length, "(SPEC premise) one line offers the drag's way back").toBe(1)
    await expect(
      chipIn(row(page, dragWay[0].id), PUT_IT_BACK),
      "(SPEC premise) the drag's way back is live"
    ).toBeEnabled()
    await expect(
      chipIn(row(page, restored.id), PUT_IT_BACK),
      "(SPEC premise) the restore's way back is still live too"
    ).toBeEnabled()
    await expect(
      liveWaysBack(page),
      '(SPEC premise) two ways back on screen: the restore’s and, newer, the drag’s'
    ).toHaveCount(2)

    /* the words */
    const seen = new Set((await chat(page)).map((m) => m.id))
    await say(page, PUT_IT_BACK)
    /* time for the answer (a line, or the block moved); no verdict here, the claims give it */
    const answered = await settled(
      page,
      async () =>
        (await chat(page)).some((m) => !seen.has(m.id) && m.role !== 'nudge') ||
        (await samStored(page))[0]?.startMin === SAM.startMin,
      (v) => v,
      15_000
    )
    note('the typed words got an answer', String(answered))

    /* the claims, each soft, so every one reads */
    await expect
      .soft(tile(page, span(SAM)), 'CLAIM 1 (APP): Reply to Sam is back at 14:30 on screen')
      .toHaveCount(1)
    const [after] = await settled(
      page,
      () => samStored(page),
      (v) => v[0]?.startMin === SAM.startMin
    )
    note('Reply to Sam after the words, stored', JSON.stringify(after))
    expect
      .soft(
        [after?.dayKey, after?.startMin, after?.endMin],
        'CLAIM 1 (APP): Reply to Sam is back at 14:30–15:00 on disk'
      )
      .toEqual([TODAY, SAM.startMin, SAM.endMin])

    const answer = (await chat(page)).filter((m) => !seen.has(m.id) && m.role !== 'nudge')
    note(
      'the lines after the words',
      JSON.stringify(answer.map((m) => [m.role, m.body?.slice(0, 120), chipIds(m)]))
    )
    await expect
      .soft(tile(page, span(MARK)), "CLAIM 2 (APP): the restore's own block is still in the week")
      .toHaveCount(1)
    expect
      .soft(
        (await blocks(page)).filter((b) => b.id === MARK.id).map((b) => b.title),
        "CLAIM 2 (APP): the restore's own block is still on disk"
      )
      .toEqual([MARK.title])
    expect
      .soft(
        answer.filter((m) => m.body?.startsWith(ASK)).map((m) => m.body),
        "CLAIM 2 (APP): the restore's way back did not run: no ask to set aside what changed"
      )
      .toEqual([])
    expect
      .soft(
        answer.filter((m) => m.body?.startsWith(PUT_BACK)).map((m) => m.body),
        "CLAIM 2 (APP): the restore's way back did not run: no Put back line"
      )
      .toEqual([])
    await expect
      .soft(
        chipIn(row(page, restored.id), PUT_IT_BACK),
        "CLAIM 3 (APP): the restore's way back is still live on its line"
      )
      .toBeEnabled()
    clean('the drag and the words', w, refused)
  })
})
