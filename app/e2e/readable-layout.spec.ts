import { expect, test } from '@playwright/test'
import { boot } from './helpers'

test('at 1280x720 the companion shrinks first and the conversation keeps 360 px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await boot(page)

  const room = await page.evaluate(() => {
    const box = (selector: string) => {
      const r = document.querySelector(selector)?.getBoundingClientRect()
      return { width: r?.width ?? 0, height: r?.height ?? 0 }
    }
    return {
      chat: box('.session-scroll'),
      stage: box('.stage'),
      pet: box('.stage-pet'),
    }
  })

  expect(room.chat.width, 'the chat column stays at least 360 px wide').toBeGreaterThanOrEqual(360)
  expect(
    room.chat.height,
    `the visible conversation is at least 360 px tall (measured ${room.chat.height.toFixed(2)})`
  ).toBeGreaterThanOrEqual(360)
  expect(
    room.stage.height,
    `the companion gives room first (stage ${room.stage.height.toFixed(2)} px)`
  ).toBeLessThan(330)
  expect(
    room.pet.height,
    `the picture itself shrinks with its stage (pet ${room.pet.height.toFixed(2)} px)`
  ).toBeLessThan(188)

  await page.evaluate(() => window.__mewConfigure?.({ pet: 'dog' }))
  const orb = page.locator('.stage-orb')
  await expect(orb).toHaveCount(1)
  const orbHeight = await orb.evaluate((el) => el.getBoundingClientRect().height)
  expect(
    orbHeight,
    `the non-cat companion fills its smaller picture box (${orbHeight.toFixed(2)} px)`
  ).toBe(room.pet.height)
  expect(orbHeight, 'the non-cat companion itself shrinks').toBeLessThan(188)
})
