/* Task 294: in the Week, a window under 1236 px folds the chat behind its toggle, so the Week
   shows whole; Focus keeps its chat beside it at any width over 860; and where even the folded
   chat leaves the stage too narrow for the Week (its 730 px block), the Week gives way to its line
   alone. The looks are proved by shoot-overlap.mjs (its task 294 step); the browser rows here, on
   the built app, are what the fold must not lose:
   1. At 1000 x 800: a line typed in the composer and an open offer (its chip enabled) are there
      after the Week folds the chat and its toggle opens it again, and back in Focus, where the chat
      shows beside with no toggle. With the chat open in the Week, the stage has no room for the
      Week, and its line shows alone (no Week block shows under it); closing the chat brings the
      Week back.
   2. The toggle counts what MEW said after the chat left the screen: "chat" when the Week folds it
      right after the owner had it beside Focus, "chat · 1" after one line of MEW's own.
   3. Round 2: a chat the owner opened in a fold closes when the fold ends, so the next fold
      starts folded: the Week, then Focus, then the Week at 1000; and Focus at 800 with the chat
      opened, then the Week at 1000.
   4. Round 2: with the chat open in the Week at 1000 the line says closing it gives the Week
      back, and its "close chat" does: the Week shows again with the block the owner chose still
      chosen (the Week stays mounted under its line); closed by its toggle, the same.
   5. At 1280 x 800 the Week keeps the chat beside it, with no toggle.
   6. Round 2: a jump to a chat message (the Week's "nudge in chat") opens the folded chat and
      brings that message into view; the CONTROL, the same chat opened by its toggle, shows its
      newest lines with the nudge out of view. Round 4: focus lands on that message.
   7. Round 4: a door that leaves the screen hands focus to what it opened: the toggle, when the
      window widens past the fold with the chat open (in Focus and in the Week), to the composer;
      the narrow line's "Focus view" to the Focus view's first stop.
   A boot waits for the dial at 1280 x 800 (a narrower stage lists the day, with no dial), then the
   window shrinks. Quiet hours hold the engine's nudges (rows 1 to 5). One shifted Date for the
   context (09:40 today, running; no ?t), so MEW's lines and the proof's own are stamped by one
   clock. Written while local runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { boot } from './helpers'

const OFFER = 'Would a walk at four suit the afternoon?'
const CHIP = 'a walk at four'
const TYPED = 'move my reading to friday evening'

/** the in-page hooks this spec drives (store.ts); typed here, so global.d.ts stays as is */
interface Hooks {
  __mewConfigure?: (patch: { quietHours: { startMin: number; endMin: number } }) => void
  __mewSay?: (body: string) => void
  __mewSayChoices?: (choices: { label: string; reply: string }[], body: string) => void
}

const oneClock = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(t0)
  at.setHours(9, 40, 0, 0)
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

const view = (page: Page, name: 'Focus' | 'Week') =>
  page.getByRole('group', { name: 'View' }).getByRole('button', { name, exact: true }).click()
const chat = (page: Page) => page.locator('#main-chat')
const toggle = (page: Page) => page.locator('.main-chat-toggle')
const composer = (page: Page) => page.getByLabel('compose message to MEW')
const offerChip = (page: Page) => page.locator('.chip-choices button', { hasText: CHIP }).last()
const weekBlock = (page: Page) => page.locator('.nxs1')
const roomLine = (page: Page) => page.locator('[data-week-room]')
/* round 2: with the chat open, and room for the Week once it closes, the line says so */
const FOLD_LINE = 'The Week shows whole with the chat closed.'
const lineButton = (page: Page, name: string) =>
  roomLine(page).getByRole('button', { name, exact: true })
const dock = (page: Page) => page.locator('.wk-dock .nx-card')
const LUNCH = '.wk-grid .nxb-blk[aria-label^="Lunch, away from screen, "]'
/** a chat row's top is inside the chat's scroll view */
const inView = (row: Locator) =>
  row.evaluate((el) => {
    const view = el.closest('.session-scroll')
    if (!view) return false
    const r = el.getBoundingClientRect()
    const v = view.getBoundingClientRect()
    return r.height > 0 && r.top >= v.top - 1 && r.top < v.bottom - 8
  })

test.describe('the Week folds the chat under 1236 px (task 294)', () => {
  test.beforeEach(async ({ context }) => {
    await oneClock(context)
  })

  test('1000 x 800: the typed line and the open offer are there after the fold; the toggle counts only what came after', async ({
    page,
  }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.setViewportSize({ width: 1280, height: 800 })
    await boot(page, { at: '' })
    /* quiet hours over the clock hold the engine's own nudges, so the chat moves only by the
       spec's own lines (what MEW posts reads quiet hours; nothing else does) */
    await page.evaluate(() =>
      (window as unknown as Hooks).__mewConfigure?.({
        quietHours: { startMin: 9 * 60, endMin: 23 * 60 },
      })
    )
    await page.setViewportSize({ width: 1000, height: 800 })
    await expect(chat(page), 'seed: Focus at 1000 shows the chat beside it').toBeVisible()
    await expect(toggle(page), 'seed: no toggle beside Focus').toBeHidden()
    await page.evaluate(
      ([body, label]) =>
        (window as unknown as Hooks).__mewSayChoices?.([{ label, reply: `yes, ${label}` }], body),
      [OFFER, CHIP] as const
    )
    await expect(offerChip(page), 'seed: the offer is open').toBeEnabled()
    await composer(page).fill(TYPED)

    /* row 1 and 2: the Week folds the chat, and counts nothing the owner had on screen */
    await view(page, 'Week')
    await expect(weekBlock(page), 'the Week is open').toBeVisible()
    await expect(chat(page), 'the Week at 1000 folds the chat').toBeHidden()
    await expect(toggle(page), 'behind its toggle').toBeVisible()
    await expect(roomLine(page), 'the Week shows whole, with no room line').toHaveCount(0)
    await expect(toggle(page), 'the chat the owner had beside Focus counts as seen').toHaveText(
      'chat'
    )
    await page.evaluate(() =>
      (window as unknown as Hooks).__mewSay?.('A line of MEW’s own, while the chat is folded.')
    )
    await expect(toggle(page), 'a line of MEW’s own while folded counts').toHaveText('chat · 1')

    await toggle(page).click()
    await expect(chat(page), 'the toggle opens the chat').toBeVisible()
    await expect(composer(page), 'the typed line is there').toHaveValue(TYPED)
    await expect(offerChip(page), 'the offer is still open').toBeEnabled()
    await expect(roomLine(page), 'with the chat open, the Week gives way to its line').toBeVisible()
    await expect(weekBlock(page), 'and no cut Week shows under it').toBeHidden()
    await toggle(page).click()
    await expect(chat(page), 'the toggle folds it again').toBeHidden()
    await expect(weekBlock(page), 'the Week is back').toBeVisible()
    await expect(roomLine(page)).toHaveCount(0)

    /* leaving the Week gives the chat back, with both */
    await view(page, 'Focus')
    await expect(chat(page), 'Focus at 1000 shows the chat beside it again').toBeVisible()
    await expect(toggle(page), 'with no toggle').toBeHidden()
    await expect(composer(page), 'the typed line is there').toHaveValue(TYPED)
    await expect(offerChip(page), 'the offer is open').toBeEnabled()
    expect(errors, 'page errors').toEqual([])
  })

  /* round 2, M1: an open chat is a fold's own state. Opened in the Week at
     1000 and left by Focus, or opened in Focus under 860 and widened, it
     would hide the Week at the next visit, with no toggle on screen to close
     it; each fold starts folded (round 3: one row per path, so each claim
     shows its own red) */
  test('M1: a chat opened in the Week at 1000, then Focus, then the Week: the Week starts folded', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await boot(page, { at: '' })
    await page.setViewportSize({ width: 1000, height: 800 })
    await view(page, 'Week')
    await toggle(page).click()
    await expect(chat(page), '(premise) the chat is open in the Week').toBeVisible()
    await view(page, 'Focus')
    await expect(chat(page), 'Focus shows the chat beside it').toBeVisible()
    await expect(toggle(page), 'with no toggle').toBeHidden()
    await view(page, 'Week')
    await expect
      .soft(weekBlock(page), 'CLAIM (Focus, then the Week): the Week shows whole')
      .toBeVisible()
    await expect.soft(chat(page), 'CLAIM: the chat starts folded').toBeHidden()
    await expect.soft(roomLine(page)).toHaveCount(0)
  })

  test('M1: a chat opened in Focus at 800, then a wider window and the Week: the Week starts folded', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await boot(page, { at: '' })
    await view(page, 'Focus')
    await page.setViewportSize({ width: 800, height: 800 })
    await toggle(page).click()
    await expect(chat(page), '(premise) the chat is open in Focus under 860').toBeVisible()
    await page.setViewportSize({ width: 1000, height: 800 })
    await expect(chat(page), 'Focus at 1000 shows it beside').toBeVisible()
    await view(page, 'Week')
    await expect.soft(weekBlock(page), 'CLAIM (a wider window): the Week shows whole').toBeVisible()
    await expect.soft(chat(page), 'CLAIM: the chat starts folded').toBeHidden()
  })

  /* round 2 (m2): with the chat open at 1000 the Week has
     room once it closes, so the line says so and its button closes it; the
     Week stays mounted under the line, so the block the owner chose is still
     chosen when it comes back */
  test('the line with the chat open says closing it gives the Week back; its button does, and the chosen block is still chosen', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await boot(page, { at: '' })
    await page.setViewportSize({ width: 1000, height: 800 })
    await view(page, 'Week')
    await page.locator(LUNCH).first().click()
    await expect(dock(page), '(premise) the block is chosen').toContainText('Lunch')
    await toggle(page).click()
    await expect(roomLine(page), '(premise) the line shows').toBeVisible()
    await expect
      .soft(
        roomLine(page).locator('span').first(),
        'CLAIM: the line says closing the chat gives the Week back'
      )
      .toHaveText(FOLD_LINE)
    await lineButton(page, 'close chat').click()
    await expect(chat(page), 'CLAIM: its button closes the chat').toBeHidden()
    await expect(weekBlock(page), 'the Week is back').toBeVisible()
    await expect(dock(page), 'CLAIM: the chosen block is still chosen').toContainText('Lunch')
  })

  /* round 3 (n2): the Week stays mounted under its line, whichever door
     closes the chat: here the toggle, a door every build had */
  test('the chat opened and closed by its toggle in the Week at 1000: the chosen block is still chosen', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await boot(page, { at: '' })
    await page.setViewportSize({ width: 1000, height: 800 })
    await view(page, 'Week')
    await page.locator(LUNCH).first().click()
    await expect(dock(page), '(premise) the block is chosen').toContainText('Lunch')
    await toggle(page).click()
    await expect(chat(page), '(premise) the chat is open').toBeVisible()
    await toggle(page).click()
    await expect(chat(page), '(premise) the chat is closed').toBeHidden()
    await expect(weekBlock(page), '(premise) the Week is back').toBeVisible()
    await expect(dock(page), 'CLAIM: the chosen block is still chosen').toContainText('Lunch')
  })

  /* round 4 (m1): the toggle leaves the screen when the window widens past
     the fold with the chat open; focus then lands on the chat it opened */
  for (const [where, from, to] of [
    ['Focus', 800, 1000],
    ['Week', 1000, 1280],
  ] as const)
    test(`the toggle leaves the screen with the chat open (${where}, ${from} then ${to}): focus lands on the composer`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await boot(page, { at: '' })
      await view(page, where)
      await page.setViewportSize({ width: from, height: 800 })
      await toggle(page).focus()
      await page.keyboard.press('Enter')
      await expect(chat(page), '(premise) the toggle opens the chat').toBeVisible()
      await expect(toggle(page), '(premise) focus is on the toggle').toBeFocused()
      await page.setViewportSize({ width: to, height: 800 })
      await expect(toggle(page), '(premise) the toggle leaves the screen').toBeHidden()
      await expect(chat(page), '(premise) the chat shows beside').toBeVisible()
      await expect.soft(composer(page), 'CLAIM: focus lands on the composer').toBeFocused()
    })

  /* round 4 (m1): the narrow line's "Focus view" leaves with the Week it
     stood for; focus lands on the Focus view's first stop */
  test('720 x 800: the line’s "Focus view" opens Focus, and focus lands on its first stop', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await boot(page, { at: '' })
    await page.setViewportSize({ width: 720, height: 800 })
    await view(page, 'Week')
    const go = lineButton(page, 'Focus view')
    await expect(go, '(premise) the line alone, with its tap').toBeVisible()
    await go.focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('.focus-view'), '(premise) Focus opens').toBeVisible()
    await expect
      .soft(
        page.locator('.focus-view .focus-mode-switch button').first(),
        'CLAIM: focus lands on the Focus view’s first stop'
      )
      .toBeFocused()
  })

  test('1280 x 800: the Week keeps the chat beside it', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await boot(page, { at: '' })
    await view(page, 'Week')
    await expect(weekBlock(page), 'the Week is open').toBeVisible()
    await expect(chat(page), 'the chat shows beside the Week').toBeVisible()
    await expect(toggle(page), 'with no toggle').toBeHidden()
  })
})

/* round 2, M2: a door that jumps to a chat message (here the Week's own
   "nudge in chat"; a nudge's notice click and the palette's chat hit set the
   same jump) opens the folded chat and lands on that message, and the jump is
   kept until the row lays out. The helpers' clock (09:40 on the sample week)
   raises the seed's right-size nudge at boot, as core-flows reads it, and the
   learn pass its learn-offer. */
test.describe('a jump to a chat message opens the folded chat (task 294, round 2)', () => {
  /* twenty lines after the nudges: the chat opened without the jump shows the
     newest. Round 3: both nudges land a moment after boot, so the lines wait
     until the chat beside Focus shows them (e2e 53226415834 had the nudges
     after the lines, in view either way) */
  const twentyLines = async (page: Page) => {
    for (const type of ['right-size', 'learn-offer'])
      await expect(
        page.locator('.tui-nudge', { hasText: `nudge/${type}` }),
        `(premise) the seed's ${type} nudge is in the chat before the lines`
      ).toBeVisible()
    await page.evaluate(() => {
      for (let i = 1; i <= 20; i++)
        (window as unknown as Hooks).__mewSay?.(`A line of MEW’s own, ${i} (proof).`)
    })
  }

  test('1000 x 800 in the Week: "nudge in chat" opens the chat on that nudge', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await boot(page)
    await twentyLines(page)
    await page.setViewportSize({ width: 1000, height: 800 })
    await view(page, 'Week')
    await expect(chat(page), '(premise) the Week folds the chat').toBeHidden()
    const door = page.getByRole('button', { name: 'nudge in chat', exact: true })
    await expect(door, '(premise) a nudge waits in the chat').toBeVisible()
    /* task 317: the seed's heavy day has its right-size nudge waiting, so the
       door's words name that day, and its tap opens that nudge, not the newer
       learn-offer */
    await expect(
      page.locator('.week-summary'),
      'CLAIM: the door names the heavy day'
    ).toContainText('wants a kinder shape — nudge in chat')
    /* round 4 (m1): by the keyboard, as the browser pass found focus lost */
    await door.focus()
    await page.keyboard.press('Enter')
    await expect.soft(chat(page), 'CLAIM: the jump opens the chat').toBeVisible()
    await expect.soft(toggle(page)).toHaveAttribute('aria-expanded', 'true')
    /* the nudge the words name: the heavy day's right-size nudge */
    const nudge = page.locator('.tui-nudge', { hasText: 'nudge/right-size' })
    await expect
      .poll(() => inView(nudge), { message: 'CLAIM: the jump lands on that nudge' })
      .toBe(true)
    /* round 4 (m1): the door is hidden with the Week under the line, so
       focus lands on the nudge, in the chat, where the next Tab reaches its
       chips */
    await expect.soft(nudge, 'CLAIM: focus lands on that nudge').toBeFocused()
  })

  /* round 3 (n2): the same chat opened by its toggle shows its newest lines,
     so the nudge is out of view: the jump's landing is the jump's own */
  test('CONTROL: the same chat opened by its toggle shows the newest lines, with the nudge out of view', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await boot(page)
    await twentyLines(page)
    await page.setViewportSize({ width: 1000, height: 800 })
    await view(page, 'Week')
    await expect(chat(page), '(premise) the Week folds the chat').toBeHidden()
    await expect(
      page.getByRole('button', { name: 'nudge in chat', exact: true }),
      '(premise) a nudge waits in the chat'
    ).toBeVisible()
    await toggle(page).click()
    await expect(chat(page), '(premise) the toggle opens the chat').toBeVisible()
    const newest = chat(page).getByText('A line of MEW’s own, 20 (proof).').first()
    await expect
      .poll(() => inView(newest), { message: 'CONTROL: the newest line is in view' })
      .toBe(true)
    expect(
      await inView(page.locator('.tui-nudge').last()),
      'CONTROL: the nudge is out of view'
    ).toBe(false)
  })
})
