/* SEC 3 (task 115), the round's B2, B5 and B7 in the built app. A key-route turn reads
   the web (a stand-in Anthropic wire, answered here; no real key exists) and its model
   calls two changes, so MEW offers them: one message under the reply, in view, each
   change on its own line with its own "do it". After a tap, by mouse or by Enter, the
   chat input has focus. With MEW's tools chunk refused, a tap brings the reload line
   and its button into view, and a second tap does the same, with one line; with the
   chunk served again, "reload MEW" reloads, and the offer's tap makes its change
   (lazy-load rule 7). */

import { test, expect, type Locator, type Page } from '@playwright/test'
import { boot } from './helpers'
import {
  citedText,
  finish,
  searchBlocks,
  start,
  toolUse,
  type Ev,
} from '../src/adapters/model/__tests__/anthropicSse'

const PAGE = { url: 'https://research.example/leisure-trial', title: 'Leisure scheduling trial' }
const RULE = { kind: 'fact', match: 'meetings', value: 'none before noon' }
const CLEAR_LINE = "clear the week's open blocks"
const RULE_LINE = 'keep the rule "meetings: none before noon" (fact)'
/* a nudge row shows its words in lower case */
const RELOAD_LINE = /this change is one reload away/i

const sse = (events: Ev[]) =>
  events.map((e) => `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`).join('')

/* the model searches, then calls two changes; then it replies */
async function standInAnthropic(page: Page) {
  const replies: Ev[][] = [
    [
      start(),
      ...searchBlocks(0, 'srvtoolu_1', [PAGE]),
      ...toolUse(2, 'toolu_clear', 'clear_blocks', { scope: 'week' }),
      ...toolUse(3, 'toolu_rule', 'remember', RULE),
      ...finish('tool_use'),
    ],
    [
      start(),
      ...citedText(0, 'One trial found that scheduled leisure felt more like work.', []),
      ...finish('end_turn'),
    ],
  ]
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
  }
  await page.context().route('https://api.anthropic.com/**', (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    if (req.method() !== 'POST' || !/\/v1\/messages/.test(req.url()))
      return route.fulfill({
        status: 200,
        headers: { ...cors, 'content-type': 'application/json' },
        body: JSON.stringify({ data: [] }),
      })
    const next = replies.shift()
    if (!next) return route.fulfill({ status: 500, headers: cors, body: '{}' })
    return route.fulfill({
      status: 200,
      headers: { ...cors, 'content-type': 'text/event-stream' },
      body: sse(next),
    })
  })
}

async function searchedTurn(page: Page): Promise<{ offer: Locator; box: Locator }> {
  await standInAnthropic(page)
  await boot(page)
  await page.evaluate(() =>
    window.__mewConfigure?.({
      modelLocation: 'remote',
      remoteProvider: 'anthropic',
      modelAccess: 'key',
      anthropicKey: 'stand-in-key',
      anthropicModel: 'claude-sonnet-5',
      webResearch: 'on',
    })
  )
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill('does scheduling leisure make it less fun?')
  await box.press('Enter')
  const offer = page.locator('.session-scroll [data-msg]', { has: page.locator('.offer-lines') })
  await expect(offer).toHaveCount(1, { timeout: 15_000 })
  return { offer, box }
}

const doIt = (offer: Locator, line: string) =>
  offer.getByRole('button', { name: `choose do it: ${line}`, exact: true })

/** the top of `el` sits inside the chat's scroller */
async function firstLineInView(page: Page, el: Locator): Promise<boolean> {
  const box = await el.boundingBox()
  const view = await page.locator('.session-scroll').boundingBox()
  return !!box && !!view && box.y >= view.y && box.y + 16 <= view.y + view.height
}

test.describe('SEC 3: a searched turn’s offers in use (B2, B5, B7)', () => {
  test('one message under the reply, its first line in view, tab order top to bottom', async ({
    page,
  }) => {
    const { offer } = await searchedTurn(page)
    await expect(offer.locator('.offer-lines li')).toHaveText([
      `${CLEAR_LINE} do it`,
      `${RULE_LINE} do it`,
    ])
    await expect.poll(() => firstLineInView(page, offer)).toBe(true)

    await doIt(offer, CLEAR_LINE).focus()
    const names: (string | null)[] = []
    for (let i = 0; i < 4; i++) {
      names.push(
        await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null)
      )
      await page.keyboard.press('Tab')
    }
    expect(names).toEqual([
      `choose do it: ${CLEAR_LINE}`,
      `choose do it: ${RULE_LINE}`,
      'choose do all 2',
      'choose keep things as they are',
    ])
  })

  test('after a tap, by mouse or by Enter, the chat input has focus', async ({ page }) => {
    const { offer, box } = await searchedTurn(page)
    /* the boot's own nudges may land after the line a tap brings */
    const said = (text: string) => page.locator('.session-scroll [data-msg]', { hasText: text })
    await doIt(offer, CLEAR_LINE).click()
    await expect(said('Done: ')).toHaveCount(1)
    await expect(box).toBeFocused()

    await doIt(offer, RULE_LINE).focus()
    await page.keyboard.press('Enter')
    await expect(said('Remembered — meetings')).toHaveCount(1)
    await expect(box).toBeFocused()
  })

  test('with the tools chunk refused, each tap brings the reload line into view, one line; reload MEW brings the tap back', async ({
    page,
  }) => {
    const { offer } = await searchedTurn(page)
    /* the offer outlives a reload; this session's tools chunk is refused */
    const TOOLS_CHUNK = /\/assets\/tools-[^/]*\.js$/
    await page.route(TOOLS_CHUNK, (route) => route.abort())
    await page.reload()
    await expect(offer).toHaveCount(1, { timeout: 15_000 })
    const reloadLine = page.locator('.session-scroll [data-msg]', { hasText: RELOAD_LINE })
    const reloadButton = reloadLine.getByRole('button', { name: /reload mew/i })

    await doIt(offer, CLEAR_LINE).click()
    await expect(reloadLine).toHaveCount(1)
    await expect(reloadButton).toBeFocused()

    await offer.scrollIntoViewIfNeeded()
    await doIt(offer, CLEAR_LINE).click()
    await expect(reloadButton).toBeFocused()
    await expect.poll(() => firstLineInView(page, reloadLine)).toBe(true)
    await expect(reloadLine).toHaveCount(1)
    await expect(doIt(offer, CLEAR_LINE)).toBeEnabled()

    /* the chunk is served again: the line's chip reloads MEW, and the tap makes it */
    await page.unroute(TOOLS_CHUNK)
    await Promise.all([page.waitForEvent('load'), reloadButton.click()])
    await expect(offer).toHaveCount(1, { timeout: 15_000 })
    await doIt(offer, CLEAR_LINE).click()
    await expect(page.locator('.session-scroll [data-msg]', { hasText: 'Done: ' })).toHaveCount(1)
    await expect(
      offer.getByRole('button', { name: `do it: ${CLEAR_LINE} — picked`, exact: true })
    ).toBeDisabled()
  })
})
