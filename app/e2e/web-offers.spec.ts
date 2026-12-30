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

/* five changes of four kinds (a model that read the page and plans the afternoon) */
const FIVE: [string, unknown][] = [
  ['capture_intention', { title: 'call the plumber' }],
  [
    'plan_blocks',
    { places: [{ title: 'reading', dayOffset: 0, startMin: 17 * 60, durationMin: 30 }] },
  ],
  ['remember', RULE],
  ['move_task', { query: 'Q3 deck', toStartMin: 15 * 60 }],
  ['complete_task', { query: 'Paperwork' }],
]
/* the answer to the message queued during the searched turn, a few lines long */
const QUEUED_REPLY =
  'The evening stays free: nothing is placed after 18:00, and the reading block ends at 17:30. If something comes up after six, I will ask before it goes on the week. The plumber call waits in your inbox until you give it a time.'
const TWO: [string, unknown][] = [
  ['clear_blocks', { scope: 'week' }],
  ['remember', RULE],
]

/* the model searches, then calls the changes (two unless named); then it replies.
   `held` keeps the first answer back until it settles, `asked` hears that request
   arrive, and `then` answers the turns after this one. */
async function standInAnthropic(
  page: Page,
  opts: {
    calls?: [string, unknown][]
    held?: Promise<void>
    asked?: () => void
    then?: string[]
  } = {}
) {
  const { calls = TWO, held, asked, then = [] } = opts
  const replies: Ev[][] = [
    [
      start(),
      ...searchBlocks(0, 'srvtoolu_1', [PAGE]),
      ...calls.flatMap(([name, input], i) => toolUse(i + 2, `toolu_${i}`, name, input)),
      ...finish('tool_use'),
    ],
    [
      start(),
      ...citedText(0, 'One trial found that scheduled leisure felt more like work.', []),
      ...finish('end_turn'),
    ],
    ...then.map((text) => [start(), ...citedText(0, text, []), ...finish('end_turn')]),
  ]
  let first = true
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
    const wait = first && held ? held : null
    first = false
    if (wait) asked?.()
    return (wait ?? Promise.resolve()).then(() =>
      route.fulfill({
        status: 200,
        headers: { ...cors, 'content-type': 'text/event-stream' },
        body: sse(next),
      })
    )
  })
}

async function bootWithStandIn(page: Page) {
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
}

async function searchedTurn(page: Page): Promise<{ offer: Locator; box: Locator }> {
  await standInAnthropic(page)
  await bootWithStandIn(page)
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

  /* B2 with what else lands in that tick (review 8221816008): the offer posts at the
     turn's end, and with it a nudge the turn held, then a message queued meanwhile
     sends as the next turn and its reply streams in. All of it lands below the offer,
     and the offer's top stays in view; at 1280x720 a five-line offer is taller than
     the chat, so its top shows and the rest scrolls. */
  for (const [width, height] of [
    [1440, 900],
    [1280, 720],
  ] as const)
    test(`B2 at ${width}x${height}: a nudge due in the turn and a queued message land below the offer, whose top stays in view`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height })
      let release!: () => void
      const held = new Promise<void>((resolve) => (release = resolve))
      let asked!: () => void
      const inTurn = new Promise<void>((resolve) => (asked = resolve))
      await standInAnthropic(page, { calls: FIVE, held, asked, then: [QUEUED_REPLY] })
      await bootWithStandIn(page)
      const box = page.getByLabel('compose message to MEW')
      await box.click()
      await box.fill('what should my afternoon hold?')
      await box.press('Enter')
      await inTurn

      /* while the reply runs: the owner checks the running block off (its nudge waits
         for the turn), and queues a second thought */
      await page.locator('.seg2 button', { hasText: 'Week' }).click()
      await page.locator('.nxb-blk.now').first().click()
      await page
        .locator('.wk-dock .nx-card')
        .getByRole('button', { name: /done — a mew/i })
        .click()
      await page.locator('.seg2 button', { hasText: 'Focus' }).click()
      await box.fill('and keep the evening free')
      await box.press('Enter')
      release()

      const offer = page.locator('.session-scroll [data-msg]', {
        has: page.locator('.offer-lines'),
      })
      await expect(offer).toHaveCount(1, { timeout: 15_000 })
      await expect(offer.locator('.offer-lines li')).toHaveCount(FIVE.length)
      const rows = page.locator('.session-scroll [data-msg]')
      const nudge = rows.filter({ hasText: /that's a mew/i })
      const answer = rows.filter({ hasText: QUEUED_REPLY.slice(0, 40) })
      await expect(nudge).toHaveCount(1)
      await expect(answer).toHaveCount(1, { timeout: 15_000 })
      const order = await rows.evaluateAll((els) =>
        els.map((el) =>
          el.querySelector('.offer-lines')
            ? 'offer'
            : /that's a mew/i.test(el.textContent ?? '')
              ? 'nudge'
              : (el.textContent ?? '').includes('keep the evening free')
                ? 'queued'
                : null
        )
      )
      expect(order.filter(Boolean)).toEqual(['offer', 'nudge', 'queued'])

      /* a smooth jump has had its time; the offer's top is in view, and the pill
         says there is more below */
      await page.waitForTimeout(1500)
      expect(await firstLineInView(page, offer)).toBe(true)
      await expect(page.getByRole('status', { name: 'new messages available' })).toBeVisible()
    })
})
