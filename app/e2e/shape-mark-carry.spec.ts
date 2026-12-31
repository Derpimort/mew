/* PR #421 (task 245): a shape's mark ('laid by a shape', Block.setBy) holds for the day the shape
   laid the piece on. Through the built app, keyless: a piece Thursday's shape laid, carried to
   Friday, is the owner's there, so Friday's "propose friday again" does not take it for one of
   Friday's set pieces; the same piece moved inside Thursday keeps its place in Thursday's set;
   "undo that" after the carry brings it home with its mark.

   The case, one test:
   (1) the two flex rules of the neutral scenario (day-proposal.test.ts), said in the chat, so a
       set day has other shapes;
   (2) "plan tomorrow": Thursday set by its shape, its personal time laid (and marked);
   (3) "move personal time 15 min later": inside its day. CLAIM 1 (guard): still marked, and
       "propose tomorrow again" names it in Thursday's set at its new time;
   (4) "move personal time to friday": CLAIM 2: on Friday it carries no mark;
   (5) "undo that": back on Thursday. CLAIM 3 (guard): marked again, and one of Thursday's set;
   (6) carried to Friday again, then "plan friday": Friday's own shape, drawn around it;
   (7) "propose friday again": CLAIM 4: Friday's set line does not name it;
   (8) a tap on Friday's other shape ('at your minimums'): CLAIM 5: it stands where it was, and
       nothing is laid across it.
   The other doors that carry a piece (a roll, a batch move, the kinder shape's apply) are the
   PR's unit rows; this file takes the ask's move.

   Expected: all green with #421 (d938bf5b, and 232cb931, whose train merge leaves these paths
   as they were). On the release branch without #421 (#391's mark in, the
   move copying the whole block), RED at CLAIM 2 (still marked), CLAIM 4 (Friday's set line
   names personal time) and CLAIM 5 (the tap takes it back and lays a personal time across its
   time); CLAIMS 1 and 3 green there too (the undo restores the rows as they were).

   The clock: Wednesday 2026-09-16 at 09:40 on a shifted Date set by an init script (no
   page.clock). Thursday's and Friday's sample blocks are taken out with MEW closed (a
   same-origin blank page), so both days hold only what this case puts there. Every host but
   this one is refused. Claims are soft, so each is read; every premise is a SPEC line. */

import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { boot } from './helpers'

const THU = '2026-09-17'
const FRI = '2026-09-18'
/* the neutral scenario's two flex rules (day-proposal.test.ts): with both, a set day has other
   shapes, with or without its lunch */
const RULES = [
  'lunch between 11:00 and 13:30 for 45-60 min',
  'personal time between 20:00 and 21:00 for 30-90 min',
]
/** the piece carried: its title, as a shape lays it, lower-cased */
const PIECE = 'personal time'

interface Block {
  id: string
  title: string
  dayKey: string
  startMin: number
  endMin: number
  status: string
  setBy?: string
}

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])
/** every host but this one is refused, and counted; /__blank is a same-origin page with no app */
async function localOnly(context: BrowserContext) {
  const refused: string[] = []
  await context.route(
    (url) => !LOCAL.has(url.hostname),
    (route) => {
      refused.push(route.request().url())
      return route.abort('blockedbyclient')
    }
  )
  await context.route('**/__blank', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' })
  )
  return refused
}
/** Wednesday 2026-09-16 at 09:40 on a shifted Date (week-hour.spec.ts'): the clock runs on */
const wednesday = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(2026, 8, 16, 9, 40, 0, 0)
  const now = () => Real.now() + (at.getTime() - t0)
  function OneClock(...a) {
    if (!new.target) return new Real(now()).toString()
    return a.length ? new Real(...a) : new Real(now())
  }
  OneClock.prototype = Real.prototype
  OneClock.now = now
  OneClock.parse = Real.parse
  OneClock.UTC = Real.UTC
  globalThis.Date = OneClock
})()`,
  })

/** page errors and console errors */
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') w.consoleErrors.push(m.text())
  })
  return w
}

/** the profile's settings row, as stored: the tour's answer is on disk */
const seenOnboarding = (p: Page) =>
  p.evaluate(
    () =>
      new Promise<boolean>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction('kv', 'readonly').objectStore('kv').get('settings')
          get.onsuccess = () => {
            db.close()
            resolve(get.result?.value?.hasSeenOnboarding === true)
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      })
  )
/** every block, as stored */
const blocks = (p: Page) =>
  p.evaluate(
    () =>
      new Promise<Block[]>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction('blocks', 'readonly').objectStore('blocks').getAll()
          get.onsuccess = () => {
            db.close()
            resolve(get.result as Block[])
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      })
  )
/** with MEW closed (the blank page), every block of `days` taken out */
const clearDays = (p: Page, days: string[]) =>
  p.evaluate(
    (days) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const tx = db.transaction('blocks', 'readwrite')
          const store = tx.objectStore('blocks')
          const all = store.getAll()
          all.onsuccess = () => {
            for (const b of all.result as { id: string; dayKey: string }[])
              if (days.includes(b.dayKey)) store.delete(b.id)
          }
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onerror = () => {
            db.close()
            reject(tx.error)
          }
        }
      }),
    days
  )

const fmt = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`
const span = (b: { startMin: number; endMin: number }) => `${fmt(b.startMin)}–${fmt(b.endMin)}`
/** where a block stands, and whether it carries a shape's mark */
const where = (b: Block | undefined) =>
  b ? `${b.dayKey} ${span(b)}, ${b.setBy === 'shape' ? 'marked' : 'unmarked'}` : 'gone'
const byId = async (p: Page, id: string) => (await blocks(p)).find((b) => b.id === id)
/** the open blocks a shape laid on a day under a title */
const laidOn = async (p: Page, dayKey: string, title: string) =>
  (await blocks(p)).filter(
    (b) =>
      b.dayKey === dayKey &&
      b.status === 'open' &&
      b.setBy === 'shape' &&
      b.title.toLowerCase() === title
  )
/** the open blocks of b's day, other than b, that share any of its time */
const across = async (p: Page, b: Block) =>
  (await blocks(p))
    .filter((x) => x.id !== b.id && x.dayKey === b.dayKey && x.status === 'open')
    .filter((x) => x.startMin < b.endMin && b.startMin < x.endMin)
    .map((x) => `${x.title} ${span(x)}`)

/** a line said in the chat */
async function say(p: Page, text: string) {
  const box = p.getByLabel('compose message to MEW')
  await box.fill(text)
  await box.press('Enter')
}
/** a line said, and the one new row that answers it: the rows carrying `answer`, one more */
async function sayFor(p: Page, text: string, answer: RegExp): Promise<Locator> {
  const answers = p.locator('.session-scroll [data-msg]').filter({ hasText: answer })
  const n = await answers.count()
  await say(p, text)
  await expect(answers, `SPEC: "${text}" is answered`).toHaveCount(n + 1, { timeout: 15_000 })
  return answers.nth(n)
}
/** "propose <day> again" on a set day: the row it posts (the set line, then the other shapes),
    and its set line, what stands between "is set:" and "Or shape" */
async function proposeAgain(p: Page, word: string) {
  const row = await sayFor(
    p,
    `propose ${word} again`,
    new RegExp(`${word} is set:[\\s\\S]*or shape ${word} another way`, 'i')
  )
  const text = await row.innerText()
  return { row, line: text.slice(text.search(/is set:/i), text.search(/or shape/i)) }
}

test('a piece a shape laid keeps its mark inside its day, leaves it on another day, and undo brings it back', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000)
  const refused = await localOnly(context)
  await wednesday(context)
  const errs = watch(page)

  /* MEW on Wednesday, with Thursday and Friday empty */
  await boot(page, { at: '' })
  await expect.poll(() => seenOnboarding(page), { message: 'SPEC: the tour is saved' }).toBe(true)
  await page.goto('/__blank')
  await clearDays(page, [THU, FRI])
  await page.goto('/')
  await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim'), 'SPEC: a returning profile, no tour').toHaveCount(0)
  expect(
    (await blocks(page)).filter((b) => b.dayKey === THU || b.dayKey === FRI),
    'SPEC: Thursday and Friday hold nothing'
  ).toEqual([])

  /* (1) the two rules */
  for (const rule of RULES)
    await sayFor(page, rule, new RegExp(`Remembered — ${rule.split(' between ')[0]}`))

  /* (2) Thursday set by its shape */
  await say(page, 'plan tomorrow')
  await expect
    .poll(async () => (await laidOn(page, THU, PIECE)).length, {
      message: "SPEC: Thursday's shape laid one personal time",
      timeout: 15_000,
    })
    .toBe(1)
  expect((await laidOn(page, THU, 'lunch')).length, 'SPEC: and one lunch').toBe(1)
  const laid = (await laidOn(page, THU, PIECE))[0]
  const id = laid.id
  const moved = { startMin: laid.startMin + 15, endMin: laid.endMin + 15 }
  const atHome = `${THU} ${span(moved)}, marked`

  /* (3) moved inside its day */
  await say(page, `move ${PIECE} 15 min later`)
  await expect
    .poll(async () => (await byId(page, id))?.startMin, {
      message: 'SPEC: it moved 15 min later',
      timeout: 15_000,
    })
    .toBe(moved.startMin)
  expect
    .soft(where(await byId(page, id)), 'CLAIM 1 (guard): moved inside its day, it keeps its mark')
    .toBe(atHome)
  const thu1 = await proposeAgain(page, 'tomorrow')
  expect(thu1.line, "SPEC: the row's set line names Thursday's lunch").toMatch(/lunch \d/)
  expect
    .soft(thu1.line, "CLAIM 1 (guard): and it is one of Thursday's set, at its new time")
    .toContain(`${PIECE} ${span(moved)}`)

  /* (4) carried to Friday */
  await say(page, `move ${PIECE} to friday`)
  await expect
    .poll(async () => (await byId(page, id))?.dayKey, {
      message: 'SPEC: it is carried to Friday',
      timeout: 15_000,
    })
    .toBe(FRI)
  const carried = await byId(page, id)
  expect
    .soft(carried?.setBy, `CLAIM 2: on Friday it is the owner's, with no mark (${where(carried)})`)
    .toBeUndefined()

  /* (5) "undo that" */
  await say(page, 'undo that')
  await expect
    .poll(async () => (await byId(page, id))?.dayKey, {
      message: 'SPEC: "undo that" brings it back to Thursday',
      timeout: 15_000,
    })
    .toBe(THU)
  expect
    .soft(where(await byId(page, id)), 'CLAIM 3 (guard): back where it was, with its mark')
    .toBe(atHome)
  const thu2 = await proposeAgain(page, 'tomorrow')
  expect(thu2.line, "SPEC: the row's set line names Thursday's lunch").toMatch(/lunch \d/)
  expect
    .soft(thu2.line, "CLAIM 3 (guard): and one of Thursday's set again")
    .toContain(`${PIECE} ${span(moved)}`)

  /* (6) carried to Friday again, and Friday set by its own shape around it */
  await say(page, `move ${PIECE} to friday`)
  await expect
    .poll(async () => (await byId(page, id))?.dayKey, {
      message: 'SPEC: it is carried to Friday again',
      timeout: 15_000,
    })
    .toBe(FRI)
  const onFri = (await byId(page, id))!
  await say(page, 'plan friday')
  await expect
    .poll(async () => (await laidOn(page, FRI, 'lunch')).length, {
      message: "SPEC: Friday's own shape laid its lunch",
      timeout: 15_000,
    })
    .toBe(1)
  expect(where(await byId(page, id)), 'SPEC: the carried piece stands where it was').toBe(
    where(onFri)
  )
  expect(await across(page, onFri), "SPEC: Friday's shape drew around it").toEqual([])

  /* (7) "propose friday again" */
  const fri = await proposeAgain(page, 'friday')
  expect(fri.line, "SPEC: the row's set line names Friday's own lunch").toMatch(/lunch \d/)
  expect
    .soft(fri.line, `CLAIM 4: Friday's set is its own pieces; the carried ${PIECE} is not one`)
    .not.toContain(PIECE)

  /* (8) a tap on Friday's other shape */
  const chip = fri.row.getByRole('button', { name: 'choose at your minimums', exact: true })
  await expect(chip, "SPEC: the row offers Friday's other shape").toHaveCount(1)
  const lunchWas = (await laidOn(page, FRI, 'lunch'))[0].id
  await chip.click()
  await expect
    .poll(
      async () => {
        const ids = (await laidOn(page, FRI, 'lunch')).map((b) => b.id)
        return ids.length === 1 && ids[0] !== lunchWas ? 'set again' : ids.join(', ')
      },
      { message: 'SPEC: the tap set Friday again (its lunch laid afresh)', timeout: 15_000 }
    )
    .toBe('set again')
  expect
    .soft(where(await byId(page, id)), "CLAIM 5: Friday's other shape leaves it where it stood")
    .toBe(where(onFri))
  expect.soft(await across(page, onFri), 'CLAIM 5: and lays nothing across it').toEqual([])

  expect(errs.pageErrors, 'SPEC: no page error').toEqual([])
  expect(errs.consoleErrors, 'SPEC: no console error').toEqual([])
  expect(refused, 'SPEC: no request left this machine').toEqual([])
})
