import { expect, test } from '@playwright/test'
import { boot } from './helpers'

test('the dial hover look survives a store clock tick while the pointer rests', async ({
  page,
}) => {
  await boot(page)
  const stage = page.locator('.nx-stage')
  await stage.hover()
  await expect(stage, 'the pointer turned the dial hover look on').toHaveAttribute(
    'data-dial-hover',
    'true'
  )

  await page.evaluate(() => window.__mewSetIdle?.(0))
  await expect(stage, 'a nowMs render keeps the hover look and its document watch').toHaveAttribute(
    'data-dial-hover',
    'true'
  )
})
