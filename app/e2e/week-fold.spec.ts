/* Task 294: in the Week, a window under 1236 px folds the chat behind its toggle, so the Week
   shows whole; Focus keeps its chat beside it at any width over 860; and where even the folded
   chat leaves the stage too narrow for the Week (its 730 px block), the Week gives way to its line
   alone. The looks are proved by shoot-overlap.mjs (its task 294 step); the browser rows here, on
   the built app, are what the fold must not lose:
   1. At 1000 x 800: a line typed in the composer and an open offer (its chip enabled) are there
      after the Week folds the chat and its toggle opens it again, and back in Focus, where the chat
      shows beside with no toggle. With the chat open in the Week, the stage has no room for the
      Week, and its line shows alone (no Week block under it); closing the chat brings the Week
      back.
   2. The toggle counts what MEW said after the chat left the screen: "chat" when the Week folds it
      right after the owner had it beside Focus, "chat · 1" after one line of MEW's own.
   3. At 1280 x 800 the Week keeps the chat beside it, with no toggle.
   A boot waits for the dial at 1280 x 800 (a narrower stage lists the day, with no dial), then the
   window shrinks. Quiet hours hold the engine's nudges. One shifted Date for the context (09:40 today, running; no ?t), so MEW's lines
   and the proof's own are stamped by one clock. Written while local runs were paused: CI's e2e
   job is its first run. */

import { test, expect, type BrowserContext, type Page } from '@playwright/test'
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
    await expect(weekBlock(page), 'and no cut Week sits under it').toHaveCount(0)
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

  test('1280 x 800: the Week keeps the chat beside it', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await boot(page, { at: '' })
    await view(page, 'Week')
    await expect(weekBlock(page), 'the Week is open').toBeVisible()
    await expect(chat(page), 'the chat shows beside the Week').toBeVisible()
    await expect(toggle(page), 'with no toggle').toBeHidden()
  })
})
