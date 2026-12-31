/* PERF 1 E2E: parts of MEW that load on first use, against the built app, so
   each chunk really is cold on its first open. The command palette's chunk is
   held back while keys are typed, then let through; the weekly review opens
   from its offer chip on a Friday evening. A chunk cut off on its way (the
   palette's, the review's) gives one chat line that a reload brings it, with a
   'reload MEW' chip; with the route let through, the chip reloads the page and
   the surface opens (lazy-load rule 7). Keyless, fixed clock, fresh seed (the
   construction every spec here shares). */

import { test, expect, type Page } from '@playwright/test'
import { boot } from './helpers'

const PALETTE_CHUNK = /\/assets\/CommandPalette-[\w-]+\.js$/
const REVIEW_CHUNK = /\/assets\/WeeklyReview-[\w-]+\.js$/
/* with its retries: a load after a failed one asks under a fresh URL
   (firstUse), and the Settings card's own load comes first (PERF 7) */
const CALENDAR_CHUNK = /\/assets\/calendarChunk-[\w-]+\.js(\?.*)?$/
/* the Week's columns, under any retry address the loader asks with */
const WEEK_CHUNK = /\/assets\/WeekColumns-[\w-]+\.js(\?[^/]*)?$/
/* lazy-load rule 7: the line says what stays and that a reload brings it */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i

const palette = (page: Page) => page.getByRole('dialog', { name: 'Command palette' })
const composer = (page: Page) => page.locator('.prompt-row textarea')
const reloadOffer = (page: Page) => page.locator('.tui-nudge', { hasText: 'nudge/reload' })

/** Tap the offer's chip and wait for the page it reloads into: the boot
    helper's checks, less onboarding, which the first boot already put away. */
async function tapReload(page: Page) {
  const loaded = page.waitForEvent('load')
  await reloadOffer(page).getByRole('button', { name: 'reload MEW' }).click()
  await loaded
  await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toHaveCount(0)
}

test.describe('PERF 1 — first use with the chunk cold', () => {
  test('the palette opens on the first hotkey press and takes the keys typed meanwhile', async ({
    page,
  }) => {
    /* hold the palette's chunk until the keys below are typed */
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    let fetched = 0
    await page.route(PALETTE_CHUNK, async (route) => {
      fetched++
      await held
      await route.continue()
    })
    await boot(page)
    /* focus sits in the composer: the typed keys must reach the palette, not it */
    await composer(page).focus()

    await page.keyboard.press('ControlOrMeta+k')
    await page.keyboard.type('dek')
    await page.keyboard.press('Backspace')
    await page.keyboard.type('ck')
    await expect.poll(() => fetched).toBe(1)
    await expect(palette(page)).toHaveCount(0) // still on its way

    release()
    const input = palette(page).locator('.cmdk-input')
    await expect(input).toHaveValue('deck')
    await expect(input).toBeFocused()
    await page.keyboard.type('s') // typing goes on where it left off
    await expect(input).toHaveValue('decks')
    await expect(composer(page)).toHaveValue('')

    /* Esc closes it; the next open is instant and starts empty */
    await page.keyboard.press('Escape')
    await expect(palette(page)).toHaveCount(0)
    await page.keyboard.press('ControlOrMeta+k')
    await expect(palette(page).locator('.cmdk-input')).toHaveValue('')
    expect(fetched).toBe(1)
  })

  /* the fast path: no key is lost however soon the chunk lands. Each case
     types straight on after the hotkey, with no wait for the palette. */
  test('keys typed as the chunk lands all reach the palette', async ({ page }) => {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route(PALETTE_CHUNK, async (route) => {
      await held
      await route.continue()
    })
    await boot(page)
    await composer(page).focus()
    await page.keyboard.press('ControlOrMeta+k')
    await page.keyboard.type('w')
    release()
    await page.keyboard.type('eekly review')
    await expect(palette(page).locator('.cmdk-input')).toHaveValue('weekly review')
    await expect(composer(page)).toHaveValue('')
  })

  test('a key that lands between the palette mounting and taking focus is kept', async ({
    page,
  }) => {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route(PALETTE_CHUNK, async (route) => {
      await held
      await route.continue()
    })
    await boot(page)
    await composer(page).focus()
    await page.keyboard.press('ControlOrMeta+k')
    await page.keyboard.type('week')
    /* the moment the palette's input is in the page, before its effects run:
       one more key, the way a fast typist's lands there */
    await page.evaluate(() => {
      const watch = new MutationObserver(() => {
        if (!document.querySelector('.cmdk-input')) return
        watch.disconnect()
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true }))
      })
      watch.observe(document.body, { childList: true, subtree: true })
    })
    release()
    const input = palette(page).locator('.cmdk-input')
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('weekl')
    await page.keyboard.type('y review')
    await expect(input).toHaveValue('weekly review')
  })

  test('with the chunk already in, keys typed right after the hotkey reach the palette', async ({
    page,
  }) => {
    await boot(page)
    await page.keyboard.press('ControlOrMeta+k')
    await expect(palette(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(palette(page)).toHaveCount(0)
    await composer(page).focus()
    await page.keyboard.press('ControlOrMeta+k')
    await page.keyboard.type('weekly review')
    await expect(palette(page).locator('.cmdk-input')).toHaveValue('weekly review')
    await expect(composer(page)).toHaveValue('')
  })

  test('after a reload, the chunk comes from the cache and every key typed meanwhile is kept', async ({
    page,
  }) => {
    await boot(page)
    await page.keyboard.press('ControlOrMeta+k')
    await expect(palette(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await page.reload()
    await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    await composer(page).focus()
    await page.keyboard.press('ControlOrMeta+k')
    await page.keyboard.type('weekly review')
    await expect(palette(page).locator('.cmdk-input')).toHaveValue('weekly review')
    await expect(composer(page)).toHaveValue('')
  })

  /* F8 (lazy-load rule 5b): Enter is one of the keys typed while the chunk
     loads, so it lands in order too: it runs the row the text before it
     selects, as it would with the palette in */
  test('an Enter typed while the chunk loads runs the row the text before it selects', async ({
    page,
  }) => {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    let fetched = 0
    await page.route(PALETTE_CHUNK, async (route) => {
      fetched++
      await held
      await route.continue()
    })
    await boot(page)
    await composer(page).focus()
    await expect(page.locator('.wk-grid')).toHaveCount(0) // MEW starts in Focus
    await page.keyboard.press('ControlOrMeta+k')
    await page.keyboard.type('go to week')
    await page.keyboard.press('Enter')
    await expect.poll(() => fetched).toBe(1)
    await expect(palette(page)).toHaveCount(0) // still on its way

    release()
    await expect(page.locator('.wk-grid')).toBeVisible()
    await expect(palette(page)).toHaveCount(0) // the command ran and closed it
    await expect(composer(page)).toHaveValue('')
  })

  test('after a reload, an Enter typed right after the hotkey runs its row', async ({ page }) => {
    await boot(page)
    await page.keyboard.press('ControlOrMeta+k')
    await expect(palette(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await page.reload()
    await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    await composer(page).focus()
    await page.keyboard.press('ControlOrMeta+k')
    await page.keyboard.type('go to week')
    await page.keyboard.press('Enter')
    await expect(page.locator('.wk-grid')).toBeVisible()
    await expect(palette(page)).toHaveCount(0)
  })

  test('keys typed after a held Enter land after it: a capture files, and the next one starts', async ({
    page,
  }) => {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route(PALETTE_CHUNK, async (route) => {
      await held
      await route.continue()
    })
    await boot(page)
    await composer(page).focus()
    await page.keyboard.press('ControlOrMeta+Shift+c')
    await page.keyboard.type('buy stamps')
    await page.keyboard.press('Enter')
    await page.keyboard.type('call the bank')
    release()
    const input = palette(page).locator('.cmdk-input')
    await expect(input).toHaveValue('call the bank')
    /* the first one filed: the palette's toast says so */
    await expect(palette(page).locator('.cmdk-toast')).toContainText('Captured: buy stamps')
  })

  /* each held key acts once: a pane opened after the palette came in (the
     hotkey for another pane, or the tray's quick capture) starts empty, and
     the Enter held for the first pane stays spent */
  test('a pane opened after the palette came in starts empty: the held Enter ran once, in its own pane', async ({
    page,
  }) => {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route(PALETTE_CHUNK, async (route) => {
      await held
      await route.continue()
    })
    await boot(page)
    await composer(page).focus()
    await page.keyboard.press('ControlOrMeta+k')
    await page.keyboard.type('zzq')
    await page.keyboard.press('Enter') // no row reads zzq: the palette stays open on it
    release()
    const input = palette(page).locator('.cmdk-input')
    await expect(input).toHaveValue('zzq')

    await page.keyboard.press('ControlOrMeta+Shift+c')
    await expect(palette(page).getByRole('tab', { name: 'capture' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    /* a key typed in the new pane lands after everything its opening ran;
       the toast is read once, then: a waiting check would outlast its 3 s */
    await page.keyboard.type('x')
    await expect(input).toHaveValue('x')
    expect(await palette(page).locator('.cmdk-toast').allTextContents()).toEqual([])
  })

  /* the keys typed while it loads belong to the pane they were typed for: a
     hotkey for another pane before the palette comes in opens that pane
     empty, and the keys stay with the first */
  test('a pane switched while the palette loads opens empty: the keys typed for the first pane stay there', async ({
    page,
  }) => {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route(PALETTE_CHUNK, async (route) => {
      await held
      await route.continue()
    })
    await boot(page)
    await composer(page).focus()
    await page.keyboard.press('ControlOrMeta+k')
    await page.keyboard.type('zzq')
    await page.keyboard.press('Enter')
    await page.keyboard.press('ControlOrMeta+Shift+c')
    release()
    await expect(palette(page).getByRole('tab', { name: 'capture' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    const input = palette(page).locator('.cmdk-input')
    await expect(input).toHaveValue('')
    /* a capture of zzq would say so in the toast: read once, as a waiting
       check would outlast its 3 s */
    expect(await palette(page).locator('.cmdk-toast').allTextContents()).toEqual([])
    await page.keyboard.type('x')
    await expect(input).toHaveValue('x')
  })

  test('the weekly review opens from its chip', async ({ page }) => {
    /* Friday 2026-06-12 at 18:15: after the 17:30 wrap, so the boot tick offers
       the review; the seed's "Rest — earned" block is running. Task 87: boot
       shows the sample week, so the review is the sample week's, marked */
    await boot(page, { at: '?d=2026-06-12&t=18:15' })
    const offer = page.locator('.tui-nudge', { hasText: 'nudge/weekly-review' })
    await expect(offer).toHaveCount(1)
    await offer.getByRole('button', { name: 'show me' }).click()
    const review = page.getByRole('dialog', { name: 'the sample week in review' })
    await expect(review).toBeVisible()
    await expect(review.getByText("the sample week's review: what it finished")).toBeVisible()
    await expect(review.locator('.sample-mark')).toHaveText('sample week')
  })

  test('a palette cut off on its way: one line says a reload brings it, and its chip reloads MEW', async ({
    page,
  }) => {
    let offline = true
    let fetched = 0
    await page.route(PALETTE_CHUNK, (route) => {
      fetched++
      return offline ? route.abort('internetdisconnected') : route.continue()
    })
    await boot(page)

    await page.keyboard.press('ControlOrMeta+k')
    await expect(reloadOffer(page)).toHaveCount(1)
    const line = reloadOffer(page).locator('p')
    await expect(line).toHaveText(
      'the command palette is one reload away: reloading MEW brings it, and your week and chats stay as they are.'
    )
    expect(await line.textContent()).not.toMatch(NEGATION)
    await expect(palette(page)).toHaveCount(0)
    expect(fetched).toBe(1)

    /* the way back: the route let through, the chip saves and reloads */
    offline = false
    await tapReload(page)
    await expect(reloadOffer(page)).toHaveCount(1) // the line stays, answered
    await expect(reloadOffer(page).getByRole('button')).toHaveCount(0)
    await expect(reloadOffer(page)).toContainText('✓ reload MEW')
    await page.keyboard.press('ControlOrMeta+k')
    await expect(palette(page)).toBeVisible()
    expect(fetched).toBe(2)
  })

  test('a weekly review cut off on its way says a reload brings it, and opens after the chip', async ({
    page,
  }) => {
    let offline = true
    await page.route(REVIEW_CHUNK, (route) =>
      offline ? route.abort('internetdisconnected') : route.continue()
    )
    await boot(page, { at: '?d=2026-06-12&t=18:15' })
    const offer = page.locator('.tui-nudge', { hasText: 'nudge/weekly-review' })
    /* task 87: boot shows the sample week, so the review is the sample week's */
    const review = page.getByRole('dialog', { name: 'the sample week in review' })

    await offer.getByRole('button', { name: 'show me' }).click()
    await expect(reloadOffer(page)).toHaveCount(1)
    const line = reloadOffer(page).locator('p')
    await expect(line).toHaveText(
      "the sample week's review is one reload away: reloading MEW brings it, and your week and chats stay as they are."
    )
    expect(await line.textContent()).not.toMatch(NEGATION)
    await expect(review).toHaveCount(0)

    offline = false
    await tapReload(page)
    /* the review's own way in after the reload: the command palette's entry */
    await page.keyboard.press('ControlOrMeta+k')
    await page.keyboard.type('weekly review')
    /* the palette's chunk is cold again after the reload: Enter once it is in */
    await expect(palette(page).locator('.cmdk-input')).toHaveValue('weekly review')
    await page.keyboard.press('Enter')
    await expect(review).toBeVisible()
    await expect(review.getByText("the sample week's review: what it finished")).toBeVisible()
    await expect(review.locator('.sample-mark')).toHaveText('sample week')
  })

  /* PERF 15: the Week's columns ride their own chunk, asked for once the
     first paint is up and the page is idle, so they are in before the first
     tap on Week */
  test('the Week arrives after the first paint, ahead of the tap, and stays out of the preloads', async ({
    page,
  }) => {
    let fetched = 0
    page.on('request', (r) => {
      if (WEEK_CHUNK.test(r.url())) fetched++
    })
    await boot(page)
    await expect.poll(() => fetched).toBe(1)
    const timing = await page.evaluate(() => {
      const chunk = performance
        .getEntriesByType('resource')
        .find((e) => /\/assets\/WeekColumns-/.test(e.name))
      const paint = performance.getEntriesByName('first-contentful-paint')[0]
      return {
        requestAt: chunk ? Math.round(chunk.startTime) : null,
        firstPaintAt: paint ? Math.round(paint.startTime) : null,
      }
    })
    test.info().annotations.push({ type: 'week-chunk', description: JSON.stringify(timing) })
    expect(timing.requestAt).not.toBeNull()
    expect(timing.firstPaintAt).not.toBeNull()
    expect(timing.requestAt!).toBeGreaterThan(timing.firstPaintAt!)
    /* the served page names no Week chunk among its preloads (the loader's
       own modulepreload is added at the import, after that paint) */
    const html = await (await page.request.get('/')).text()
    expect(html).toMatch(/rel="modulepreload"/)
    expect(html).not.toMatch(/WeekColumns/)

    await page.locator('.seg2 button', { hasText: 'Week' }).click()
    await expect(page.locator('.nxs1')).toBeVisible()
    expect(fetched).toBe(1)
  })

  test('a Week cut off on its way: the stage says a reload brings it over Focus, and its chip brings the Week', async ({
    page,
  }) => {
    let offline = true
    let fetched = 0
    await page.route(WEEK_CHUNK, (route) => {
      fetched++
      return offline ? route.abort('internetdisconnected') : route.continue()
    })
    await boot(page)
    await expect.poll(() => fetched).toBe(1) // the quiet start, cut off

    await page.locator('.seg2 button', { hasText: 'Week' }).click()
    const line = page.locator('[data-week-reload]')
    await expect(line).toBeVisible()
    await expect(line.locator('span')).toHaveText(
      'The Week view is one reload away: reloading MEW brings it, and your blocks and chats stay as they are.'
    )
    expect(await line.locator('span').textContent()).not.toMatch(NEGATION)
    await expect(page.getByRole('status').filter({ has: line })).toHaveCount(1)
    expect(fetched).toBe(2) // the tap asked again
    /* Focus stays on screen and usable: its mode switch still answers */
    await expect(page.locator('.focus-view')).toBeVisible()
    await expect(page.locator('.nxs1')).toHaveCount(0)
    const mode = (name: string) => page.locator('.focus-mode-switch button', { hasText: name })
    await mode('list').click()
    await expect(mode('list')).toHaveAttribute('aria-pressed', 'true')
    await mode('auto').click() // the choice is kept: back to auto, so the start after the reload shows the dial
    await expect(mode('auto')).toHaveAttribute('aria-pressed', 'true')

    /* the way back: the route let through, the chip saves and reloads */
    offline = false
    const loaded = page.waitForEvent('load')
    await line.getByRole('button', { name: 'reload MEW' }).click()
    await loaded
    await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    await page.locator('.seg2 button', { hasText: 'Week' }).click()
    await expect(page.locator('.nxs1')).toBeVisible()
    await expect(page.locator('[data-week-reload]')).toHaveCount(0)
  })
})

/* PERF 7: the calendar and settings actions' bodies ride the calendar chunk
   (state/calendarChunk.ts). An imported calendar's Settings row reaches it on
   its first tap after a start. */
test.describe('PERF 7 — the calendar settings with the chunk cold', () => {
  const STUDIO_ICS = [
    'BEGIN:VCALENDAR',
    'X-WR-CALNAME:Studio',
    'BEGIN:VEVENT',
    'UID:critique@example',
    'DTSTART:20260609T160000',
    'DTEND:20260609T163000',
    'SUMMARY:Studio critique',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')
  const settingsLink = (page: Page) => page.getByRole('button', { name: 'settings', exact: true })
  /* the imported calendar's row is the last one: its first chip is its work cell */
  const studioWork = (page: Page) =>
    page.getByTitle('click to cycle details → busy → hidden').nth(-3)

  test("a calendar setting tapped with its chunk cut off says on its card that a reload brings it; after the card's chip, the tap acts", async ({
    page,
  }) => {
    let offline = false
    let aborted = 0
    await page.route(CALENDAR_CHUNK, (route) => {
      if (!offline) return route.continue()
      aborted++
      return route.abort('internetdisconnected')
    })
    await boot(page)
    await settingsLink(page).click()
    await page.locator('input[type="file"][accept=".ics,text/calendar"]').setInputFiles({
      name: 'studio.ics',
      mimeType: 'text/calendar',
      buffer: Buffer.from(STUDIO_ICS),
    })
    await expect(page.getByText(/^Imported Studio/i)).toBeVisible()

    /* a new start: the chunk is cold, and cut off on its way (the card's
       own load when it opens, then the tap's) */
    offline = true
    await page.reload()
    await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    await settingsLink(page).click()
    await expect(page.getByText('ICS · Studio')).toBeVisible()
    const card = page.locator('.set-card', { hasText: 'Calendars & what they see' })
    const cardLine = card.locator('[data-calendar-reload]')
    await expect(studioWork(page)).toHaveText('busy')
    /* the card's own warm-up load has been cut off, and it leaves no line */
    await expect.poll(() => aborted).toBeGreaterThan(0)
    await expect(cardLine).toHaveCount(0)
    await studioWork(page).click()
    await expect(studioWork(page)).toHaveText('busy')

    /* the line is on the card the tap was on, whole, with its chip: no
       navigating to find it */
    await expect(cardLine).toBeVisible()
    await expect(cardLine).toContainText(
      /your calendar settings are one reload away: reloading mew brings them, and your week and chats stay as they are\./i
    )
    expect(await cardLine.textContent()).not.toMatch(NEGATION)

    /* the route let through: the card's chip reloads, and the same tap acts */
    offline = false
    const loaded = page.waitForEvent('load')
    await cardLine.getByRole('button', { name: /reload mew/i }).click()
    await loaded
    await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    await settingsLink(page).click()
    await expect(cardLine).toHaveCount(0)
    await studioWork(page).click()
    await expect(studioWork(page)).toHaveText('hidden')
  })
})
