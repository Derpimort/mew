/* PERF 2 E2E: the brain stack (the gbrain port, the page builders and the
   record format) loads on first brain use, against the built app. A profile
   with the brain off fetches none of it. A brain stack cut off on its way
   gives Settings' Brain row one line that a reload brings it, with a 'reload
   MEW' button; with the route let through, the button reloads, the brain
   arrives and the row reads it as enriching (lazy-load rule 7). The brain is
   a stand-in on MEW's own origin (the shipped CSP's connect-src lets the web
   build reach 'self') that answers its health check. Keyless, fixed clock,
   fresh seed (the construction every spec here shares). */

import { test, expect, type Page } from '@playwright/test'
import { boot } from './helpers'

/* the chunk's entry, and the fresh URL a second try asks for (state/firstUse.ts) */
const BRAIN_CHUNK = /\/assets\/brainStack-[\w-]+\.js(\?retry=\d+)?$/
/* the record format, shared by the brain stack and the outbox */
const RECORDS_CHUNK = /\/assets\/records-[\w-]+\.js(\?retry=\d+)?$/
/* the stand-in brain's path on the app's own origin */
const BRAIN_PATH = '/brainstub'
/* lazy-load rule 7: the line says what stays and that a reload brings it */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i
const RELOAD_LINE =
  "Your brain's connection is one reload away: reloading MEW brings it, and MEW plans from your on-device memory meanwhile."
const WEB_LINE = 'The desktop app reaches your gbrain; here MEW uses on-device memory.'

const brainRow = (page: Page) =>
  page.locator('.set-row', { has: page.locator('.rt', { hasText: /^Brain$/ }) })

async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'settings', exact: true }).click()
  await expect(brainRow(page)).toBeVisible()
}

/** The stand-in brain: its health check answers, and the rest of its calls
    go unanswered (the row reads health alone). */
async function standInBrain(page: Page) {
  await page.route(`**${BRAIN_PATH}/**`, (route) =>
    new URL(route.request().url()).pathname === `${BRAIN_PATH}/health`
      ? route.fulfill({ status: 200, body: 'ok' })
      : route.abort('connectionrefused')
  )
}

test.describe('PERF 2 — the brain stack loads on first brain use', () => {
  test('a brain-off profile fetches none of the brain stack', async ({ page }) => {
    const fetched: string[] = []
    page.on('request', (req) => {
      const url = req.url()
      if (BRAIN_CHUNK.test(url) || RECORDS_CHUNK.test(url)) fetched.push(url)
    })
    await boot(page)
    /* a turn told, a block done and Settings opened: each reaches a brain
       when one is on */
    const log = page.locator('.session-scroll .log')
    const box = page.getByLabel('compose message to MEW')
    await box.click()
    await box.fill('block 1h for the investor memo today')
    await box.press('Enter')
    await expect(log.getByText(/held for .*investor memo/i)).toBeVisible()
    await page.locator('.seg2 button', { hasText: 'Week' }).click()
    await page.locator('.nxb-blk.now').first().click()
    await page
      .locator('.wk-dock .nx-card')
      .getByRole('button', { name: /done — a mew/i })
      .click()
    await expect(log.getByText(/that's a mew/i)).toBeVisible()
    await openSettings(page)
    await expect(brainRow(page).locator('.rs')).toContainText(
      'MEW learns and applies on this device'
    )

    expect(fetched).toEqual([])
  })

  test('a brain stack cut off on its way: the Brain row says a reload brings it, and a reload does', async ({
    page,
  }) => {
    let offline = true
    let fetched = 0
    await page.route(BRAIN_CHUNK, (route) => {
      fetched++
      return offline ? route.abort('internetdisconnected') : route.continue()
    })
    await standInBrain(page)
    await boot(page)
    const brainUrl = new URL(BRAIN_PATH, page.url()).href
    await openSettings(page)

    /* the brain turned on: its first use asks for the stack, which stays out */
    await page.evaluate(
      (url) => window.__mewConfigure?.({ brainEnabled: true, brainUrl: url }),
      brainUrl
    )
    const line = brainRow(page).locator('.rs')
    await expect(line).toHaveText(RELOAD_LINE)
    expect(await line.textContent()).not.toMatch(NEGATION)
    await expect(brainRow(page)).toContainText('on device')
    expect(fetched).toBeGreaterThanOrEqual(1)

    /* the way back: the route let through, the row's 'reload MEW' saves and
       reloads; the stack starts during hydrate (the brain is on now), and the
       row reads the brain answering */
    const reload = brainRow(page).getByRole('button', { name: 'reload MEW' })
    offline = false
    const loaded = page.waitForEvent('load')
    await reload.click()
    await loaded
    await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    await expect(page.locator('.ob-scrim')).toHaveCount(0)
    await openSettings(page)
    await expect(line).toHaveText(
      `Enriching your on-device memory with cross-session recall — gbrain at ${brainUrl}.`
    )
    await expect(brainRow(page)).toContainText('enriching')
    await expect(reload).toHaveCount(0)
  })

  test('a policy-blocked brain says where it is reached and sends no request', async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __csp: string[] }
      w.__csp = []
      document.addEventListener('securitypolicyviolation', (e) =>
        w.__csp.push(`${e.effectiveDirective} ${e.blockedURI}`)
      )
    })
    await boot(page)
    await openSettings(page)
    const blocked: string[] = []
    page.on('request', (request) => {
      if (request.url().startsWith('http://localhost:3131')) blocked.push(request.url())
    })

    await brainRow(page).getByRole('switch').click()
    await expect(brainRow(page).locator('.rs')).toHaveText(WEB_LINE)
    await expect(brainRow(page).getByRole('link', { name: 'Get the desktop app' })).toHaveAttribute(
      'href',
      'https://github.com/Derpimort/mew/releases/latest'
    )
    await expect(brainRow(page).getByRole('switch')).toBeChecked()
    await expect(page.getByText(/Shall your gbrain be where I keep my memory\?/)).toHaveCount(0)
    await expect(page.locator('[data-records]')).toHaveCount(0)
    await page.waitForTimeout(250)
    expect(blocked).toEqual([])
    expect(await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)).toEqual([])
  })
})
