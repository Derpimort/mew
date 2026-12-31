import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'

const DAY = '2026-09-17'
const H = (h: number, m = 0) => h * 60 + m

type StoredBlock = {
  id: string
  title: string
  dayKey: string
  startMin: number
  endMin: number
  status: string
  external?: { calId: string; eventId: string }
}

type StoredCapture = { id: string; title: string; status: string }

const own = (id: string, title: string, startMin: number, endMin: number) => ({
  id,
  title,
  tag: 'work',
  dayKey: DAY,
  startMin,
  endMin,
  protected: true,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})

const SEEDED = [
  own('dock-walk', 'Walk', H(12), H(13)),
  own('dock-stretch', 'Stretch', H(14), H(15)),
]

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])

async function localOnly(context: BrowserContext) {
  await context.route(
    (url) => !LOCAL.has(url.hostname),
    (route) => route.abort('blockedbyclient')
  )
  await context.route('**/__blank', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' })
  )
}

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

function rows<T>(page: Page, table: string): Promise<T[]> {
  return page.evaluate(
    (name) =>
      new Promise<T[]>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction(name, 'readonly').objectStore(name).getAll()
          get.onsuccess = () => {
            db.close()
            resolve(get.result as T[])
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      }),
    table
  )
}

const blocks = (page: Page) => rows<StoredBlock>(page, 'blocks')
const captures = (page: Page) => rows<StoredCapture>(page, 'captures')
const byId = async (page: Page, id: string) => (await blocks(page)).find((b) => b.id === id)
const byTitle = async (page: Page, title: string) =>
  (await blocks(page)).find((b) => b.title === title)

async function settings(page: Page): Promise<{ dismissedEvents?: string[] }> {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction('kv', 'readonly').objectStore('kv').get('settings')
          get.onsuccess = () => {
            db.close()
            resolve(get.result?.value ?? {})
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      })
  )
}

async function weekOf(page: Page, context: BrowserContext, seeded = SEEDED) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await localOnly(context)
  await wednesday(context)
  await boot(page, { at: '' })
  await page.goto('/__blank')
  await page.waitForTimeout(1_000)
  await page.evaluate(
    ({ seeded, day }) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const tx = db.transaction('blocks', 'readwrite')
          const store = tx.objectStore('blocks')
          const all = store.getAll()
          all.onsuccess = () => {
            for (const b of all.result as { id: string; dayKey: string; title: string }[])
              if (
                b.dayKey === day ||
                b.title === 'Walk' ||
                b.title === 'Stretch' ||
                b.title === 'Imported review'
              )
                store.delete(b.id)
            for (const b of seeded) store.put(b)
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
    { seeded, day: DAY }
  )
  await page.goto('/')
  await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toHaveCount(0)
  await page.locator('.seg2 button', { hasText: 'Week' }).click()
  await expect(tile(page, 'Walk')).toBeVisible()
}

const tile = (page: Page, title: string) =>
  page.locator(`.nxb-col[data-daykey="${DAY}"]`).locator(`.nxb-blk[aria-label^="${title}, "]`)
const dock = (page: Page) => page.locator('.wk-dock .nx-card')
const composer = (page: Page) => page.locator('.prompt-row textarea')

const REVIEW_ICS = [
  'BEGIN:VCALENDAR',
  'X-WR-CALNAME:Work',
  'BEGIN:VEVENT',
  'UID:import-1@example',
  `DTSTART:${DAY.replaceAll('-', '')}T100000`,
  `DTEND:${DAY.replaceAll('-', '')}T110000`,
  'SUMMARY:Imported review',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n')

async function importReview(page: Page) {
  await page.getByRole('button', { name: 'settings', exact: true }).click()
  await page.locator('input[type="file"][accept=".ics,text/calendar"]').setInputFiles({
    name: 'work.ics',
    mimeType: 'text/calendar',
    buffer: Buffer.from(REVIEW_ICS),
  })
  await expect(page.getByText(/^Imported Work/i)).toBeVisible()
  const back = page.getByRole('button', { name: /back to your week/ })
  if (await back.count()) await back.click()
  await expect(tile(page, 'Imported review')).toBeVisible()
}

async function say(page: Page, text: string) {
  await composer(page).fill(text)
  await composer(page).press('Enter')
}

async function expectSplit(page: Page, title: string, id: string, startMin: number) {
  await expect
    .poll(async () => (await byId(page, id))?.endMin, {
      message: `${title} keeps its id and its first half`,
    })
    .toBe(startMin + 30)
  await expect
    .poll(async () => {
      const part = await byTitle(page, `${title} (part 2)`)
      return part ? [part.startMin, part.endMin] : null
    })
    .toEqual([startMin + 30, startMin + 60])
  await expect(page.getByText(new RegExp(`Split — ${title} now runs`)).last()).toBeVisible()
}

test('the dock takes over an imported block in place, with the drag receipt and put-back', async ({
  page,
  context,
}) => {
  await weekOf(page, context)
  await importReview(page)
  const before = await byTitle(page, 'Imported review')
  if (!before?.external) throw new Error('(premise) the real import keeps its external link')
  const id = before.id
  const source = before.external
  const sourceKey = `${source.calId}:${source.eventId}`
  await tile(page, 'Imported review').click()
  await expect(dock(page)).toContainText('Imported review')
  await dock(page).getByRole('button', { name: 'make it my own copy', exact: true }).click()

  await expect
    .poll(async () => (await byId(page, id))?.external, {
      message: 'the calendar link is detached without moving the block',
    })
    .toBeUndefined()
  expect(await byId(page, id)).toMatchObject({
    dayKey: DAY,
    startMin: H(10),
    endMin: H(11),
  })
  await expect.poll(async () => (await settings(page)).dismissedEvents).toContain(sourceKey)
  await expect(
    page
      .getByText(
        'Imported review is your own copy now, still Thursday at 10:00; your calendar keeps the original. Handing it back to your calendar is one tap away.'
      )
      .last()
  ).toBeVisible()
  await expect(
    page.getByText('Imported review stood tomorrow 10:00–11:00 as a calendar event before.').last()
  ).toBeVisible()

  await page
    .getByRole('button', { name: /put it back/ })
    .last()
    .click()
  await expect.poll(async () => (await byId(page, id))?.external).toEqual(source)
  await expect
    .poll(async () => (await settings(page)).dismissedEvents ?? [])
    .not.toContain(sourceKey)
})

test('the dock splits a block in two with a receipt, and one undo restores it', async ({
  page,
  context,
}) => {
  await weekOf(page, context)
  await tile(page, 'Walk').click()
  await dock(page).getByRole('button', { name: 'split in two', exact: true }).click()
  await expectSplit(page, 'Walk', 'dock-walk', H(12))

  await say(page, 'undo that')
  await expect.poll(async () => (await byId(page, 'dock-walk'))?.endMin).toBe(H(13))
  await expect.poll(async () => byTitle(page, 'Walk (part 2)')).toBeUndefined()
})

for (const [words, title, id, startMin] of [
  ['split the walk in two', 'Walk', 'dock-walk', H(12)],
  ['split walk into two 30 min blocks', 'Walk', 'dock-walk', H(12)],
  ['split stretch in half', 'Stretch', 'dock-stretch', H(14)],
] as const) {
  test(`keyless: "${words}" splits with a receipt and undo, never a to-do`, async ({
    page,
    context,
  }) => {
    await weekOf(page, context)
    await say(page, words)
    await expectSplit(page, title, id, startMin)
    expect((await captures(page)).filter((c) => c.title === words)).toEqual([])

    await say(page, 'undo that')
    await expect.poll(async () => (await byId(page, id))?.endMin).toBe(startMin + 60)
    await expect.poll(async () => byTitle(page, `${title} (part 2)`)).toBeUndefined()
  })
}

for (const length of [45, 120] as const) {
  test(`keyless: two 30 min blocks on a ${length} min block asks first, then the confirmed first piece and rest lands`, async ({
    page,
    context,
  }) => {
    const seeded = SEEDED.map((b) =>
      b.id === 'dock-walk' ? { ...b, endMin: b.startMin + length } : b
    )
    await weekOf(page, context, seeded)
    await say(page, 'split walk into two 30 min blocks')

    expect(await byId(page, 'dock-walk')).toMatchObject({ startMin: H(12), endMin: H(12) + length })
    expect(await byTitle(page, 'Walk (part 2)')).toBeUndefined()
    const words =
      length === 45
        ? 'Walk runs 45 min, not two 30 min blocks. Split it 30 min, then the rest (15 min)?'
        : 'Walk runs 2h, not two 30 min blocks. Split it 30 min, then the rest (1.5h)?'
    await expect(page.getByText(words).last()).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'choose leave it whole', exact: true })
    ).toBeVisible()
    await page
      .getByRole('button', { name: 'choose split 30 min, then the rest', exact: true })
      .click()

    expect(await byId(page, 'dock-walk')).toMatchObject({ startMin: H(12), endMin: H(12, 30) })
    expect(await byTitle(page, 'Walk (part 2)')).toMatchObject({
      startMin: H(12, 30),
      endMin: H(12) + length,
    })
  })
}
