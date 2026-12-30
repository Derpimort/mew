/* FIX (task 192): an OpenAI key works on the web build. Settings offers OpenAI on
   the web, so the policy the web build is served with (vite preview serves the
   nginx file's CSP) must let the key's probe reach https://api.openai.com. Every
   host but this machine is blocked here at the network, so nothing leaves the
   test: a probe the policy lets out reaches that block and is stopped there, and
   one the policy refuses never reaches the network and is reported as a CSP
   violation. Keyless, fixed clock, fresh seed (the construction every spec here
   shares). */

import { test, expect } from '@playwright/test'
import { boot } from './helpers'

const PROBE = 'https://api.openai.com/v1/models'
const LOCAL = new Set(['localhost', '127.0.0.1'])

test.describe('FIX 192 — an OpenAI key on the web build', () => {
  test("the key's probe is stopped by the network, not by the page's policy", async ({ page }) => {
    /* every host but this machine: blocked at the network, and counted */
    const reached: string[] = []
    await page.route(
      (url) => !LOCAL.has(url.hostname),
      (route) => {
        reached.push(route.request().url())
        return route.abort('internetdisconnected')
      }
    )
    /* what the page's policy refuses: the browser reports each refusal */
    await page.addInitScript(() => {
      const w = window as unknown as { refused: string[] }
      w.refused = []
      document.addEventListener('securitypolicyviolation', (e) =>
        w.refused.push(`${e.effectiveDirective} ${e.blockedURI}`)
      )
    })
    const said: string[] = []
    page.on('console', (m) => {
      if (/Content Security Policy/i.test(m.text())) said.push(m.text())
    })

    await boot(page)
    await page.getByRole('button', { name: 'settings', exact: true }).click()
    const remote = page.locator('.set-row', {
      has: page.locator('.rt', { hasText: /^Remote brain$/ }),
    })
    await remote.getByRole('button', { name: 'OpenAI', exact: true }).click()
    await page.getByRole('button', { name: 'Set up AI' }).click()
    await page.getByRole('button', { name: 'next →' }).click()
    await page.getByRole('button', { name: 'next →' }).click()
    await page.getByLabel('OpenAI API key').fill('sk-test-not-a-real-key')
    await page.getByRole('button', { name: 'test key' }).click()
    /* the probe has its answer: no network, so the field offers another try */
    await expect(page.getByRole('button', { name: 'try again' })).toBeVisible({
      timeout: 15_000,
    })

    const refused = await page.evaluate(() => (window as unknown as { refused: string[] }).refused)
    expect(refused.filter((r) => r.includes('api.openai.com'))).toEqual([])
    expect(said.filter((line) => line.includes('api.openai.com'))).toEqual([])
    expect(reached).toContain(PROBE)
  })
})
