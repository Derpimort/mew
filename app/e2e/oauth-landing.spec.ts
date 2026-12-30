/* SEC (task 193): the desktop's Google sign-in leaves no token in the address bar
   or the back button. The system browser lands on MEW's loopback page with the
   access token in the URL's fragment; the page posts it to MEW on this device. The
   tab shows and keeps the address it landed on, so the page clears that address as
   its first act, before anything can fail. (The browser's visited-page list keeps
   the address as it landed; this page cannot reach that.) Here the page is served as the
   loopback serves it (src/adapters/oauthLandingPage.ts) on a loopback address the
   route answers, in a real browser. */

import { test, expect, type Page } from '@playwright/test'
import { OAUTH_RESPONSE_HTML } from '../src/adapters/oauthLandingPage'

const ORIGIN = 'http://127.0.0.1:47613'
const TOKEN = 'ya29.not-a-real-token'
const LANDING = `${ORIGIN}/#access_token=${TOKEN}&token_type=Bearer&expires_in=3599&state=s1`

/** Serve the landing page for every hit, as the loopback does, and keep the query
    each forward brings. The page's own close is recorded, not done. */
async function loopback(page: Page, forwards: string[], fetchThrows = false) {
  await page.route(
    (url) => url.origin === ORIGIN,
    (route) => {
      const req = route.request()
      if (req.resourceType() !== 'document') forwards.push(new URL(req.url()).search)
      return route.fulfill({ status: 200, contentType: 'text/html', body: OAUTH_RESPONSE_HTML })
    }
  )
  await page.addInitScript((throws) => {
    const w = window as unknown as { atForward: string[]; closeAsked: boolean }
    w.atForward = []
    w.closeAsked = false
    window.close = () => {
      w.closeAsked = true
    }
    const real = window.fetch.bind(window)
    window.fetch = (input, init) => {
      /* the address the browser shows, at the moment the token leaves the page */
      w.atForward.push(location.href)
      if (throws) throw new Error('the forward failed')
      return real(input, init)
    }
  }, fetchThrows)
}

test.describe('SEC 193 — the sign-in page clears its address first', () => {
  test('the token leaves the page only after the address holds none of it', async ({ page }) => {
    const forwards: string[] = []
    await loopback(page, forwards)
    await page.goto(LANDING)
    await expect(page.locator('#m')).toHaveText('✓ connected — you can close this tab')
    /* the page's words say what is true: the token is gone from this tab's address */
    await expect(page.locator('#p')).toHaveText(
      'the key went straight to MEW on this device — it is gone from this tab’s address'
    )
    const at = await page.evaluate(() => {
      const w = window as unknown as { atForward: string[]; closeAsked: boolean }
      return { atForward: w.atForward, href: location.href, closeAsked: w.closeAsked }
    })
    expect(at.atForward).toEqual([`${ORIGIN}/`])
    expect(at.href).toBe(`${ORIGIN}/`)
    /* the token still reaches MEW */
    expect(forwards).toHaveLength(1)
    expect(forwards[0]).toContain(`access_token=${TOKEN}`)
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { closeAsked: boolean }).closeAsked))
      .toBe(true)
  })

  test('a throw after the address is cleared leaves it clear', async ({ page }) => {
    const forwards: string[] = []
    const thrown: string[] = []
    page.on('pageerror', (err) => thrown.push(err.message))
    await loopback(page, forwards, true)
    await page.goto(LANDING)
    await expect.poll(() => thrown).toContain('the forward failed')
    expect(await page.evaluate(() => location.href)).toBe(`${ORIGIN}/`)
    expect(forwards).toEqual([])
  })

  test('an error the sign-in brings back reads as one, and its address is cleared too', async ({
    page,
  }) => {
    const forwards: string[] = []
    await loopback(page, forwards)
    await page.goto(`${ORIGIN}/?error=access_denied&state=s1`)
    await expect(page.locator('#m')).toHaveText(
      "that didn't go through — head back to MEW and try again"
    )
    expect(await page.evaluate(() => location.href)).toBe(`${ORIGIN}/`)
  })
})
