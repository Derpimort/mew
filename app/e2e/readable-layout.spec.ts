import { expect, test, type Page } from '@playwright/test'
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

  expect
    .soft(room.chat.width, 'the chat column stays at least 360 px wide')
    .toBeGreaterThanOrEqual(360)
  expect
    .soft(
      room.chat.height,
      `the visible conversation is at least 360 px tall (measured ${room.chat.height.toFixed(2)})`
    )
    .toBeGreaterThanOrEqual(360)
  expect
    .soft(
      room.stage.height,
      `the companion gives room first (stage ${room.stage.height.toFixed(2)} px)`
    )
    .toBeLessThan(330)
  expect
    .soft(
      room.pet.height,
      `the picture itself shrinks with its stage (pet ${room.pet.height.toFixed(2)} px)`
    )
    .toBeLessThan(188)

  await page.evaluate(() => window.__mewConfigure?.({ pet: 'dog' }))
  await expect.soft(page.locator('.stage-orb')).toHaveCount(1)
  const drawn = await page.evaluate(() => ({
    pet: document.querySelector('.stage-pet')?.getBoundingClientRect().height ?? 0,
    orb: document.querySelector('.stage-orb')?.getBoundingClientRect().height ?? 0,
  }))
  expect
    .soft(
      drawn.orb,
      `the non-cat companion fills its smaller picture box (${drawn.orb.toFixed(2)} px)`
    )
    .toBe(drawn.pet)
  expect.soft(drawn.orb, 'the non-cat companion itself shrinks').toBeLessThan(188)
})

test('at 1440x900 the stage keeps 330 px and the pet keeps 188 px', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await boot(page)
  const room = await page.evaluate(() => ({
    stage: document.querySelector('.stage')?.getBoundingClientRect().height ?? 0,
    pet: document.querySelector('.stage-pet')?.clientHeight ?? 0,
  }))
  expect.soft(room.stage, `the larger stage stays 330 px (${room.stage.toFixed(2)})`).toBe(330)
  expect.soft(room.pet, `the larger pet stays 188 px (${room.pet.toFixed(2)})`).toBe(188)

  await page.evaluate(() => window.__mewConfigure?.({ pet: 'dog' }))
  const orb = await page.evaluate(() => ({
    pet: document.querySelector('.stage-pet')?.clientHeight ?? 0,
    orb: document.querySelector('.stage-orb')?.clientHeight ?? 0,
  }))
  expect.soft(orb.orb, 'the non-cat companion fills the unchanged picture box').toBe(orb.pet)
  expect.soft(orb.orb, 'the larger non-cat companion stays 188 px').toBe(188)
})

/* The pet floats (petFloat, 7 s, components.css .stage-pet): at its 50% frame
   it is 7 px up and drawn at scale 1.012 about its centre. A live read lands on
   any frame, so each read pauses the float where that claim is at its worst:
   the gap below the tag and the live row at the peak (3500 ms), the gap above
   the name at rest (0 ms). The cat's framing shares are read at rest, where
   the drawn box is the laid-out box (scale 1), so they are exact. */
async function floatAt(page: Page, ms: number) {
  const frame = await page.evaluate((ms) => {
    const float = document
      .querySelector('.stage-pet')
      ?.getAnimations()
      .find((a) => (a as CSSAnimation).animationName === 'petFloat')
    if (!float) return null
    float.pause()
    float.currentTime = ms
    return {
      name: (float as CSSAnimation).animationName,
      state: float.playState,
      at: Number(float.currentTime),
    }
  }, ms)
  expect(frame, `SPEC: the pet's float is paused at ${ms} ms`).toEqual({
    name: 'petFloat',
    state: 'paused',
    at: ms,
  })
}

/** the picture as drawn, on the paused frame: the pet's box, and the cat
    image wherever the box lets it show past its edge (a box that clips shows
    none of it) */
const pictureOf = (page: Page) =>
  page.evaluate(() => {
    const pet = document.querySelector('.stage-pet')!
    const box = pet.getBoundingClientRect()
    const img = pet.querySelector('img')
    const clips = getComputedStyle(pet).overflow === 'hidden'
    const over = img && !clips ? img.getBoundingClientRect() : box
    return { top: Math.min(box.top, over.top), bottom: Math.max(box.bottom, over.bottom), clips }
  })

for (const themeMode of ['carbon', 'white'] as const) {
  for (const pet of ['cat', 'dog'] as const) {
    test(`at 1280x720 the ${pet} clears the tag and live row in ${themeMode}`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 720 })
      await boot(page)
      await page.evaluate(({ themeMode, pet }) => window.__mewConfigure?.({ themeMode, pet }), {
        themeMode,
        pet,
      })
      if (themeMode === 'white') await expect(page.locator('.nx.sys.sys--light')).toHaveCount(1)
      if (pet === 'cat') await expect(page.locator('.stage-pet img')).toHaveCount(1)
      else await expect(page.locator('.stage-orb')).toHaveCount(1)

      /* at rest: the name's gap, and the cat's framing */
      await floatAt(page, 0)
      const rest = {
        picture: await pictureOf(page),
        info: await page.evaluate(
          () => document.querySelector('.stage-info')?.getBoundingClientRect().top ?? 0
        ),
      }
      if (pet === 'cat') {
        const framing = await page.evaluate(() => {
          const img = document.querySelector('.stage-pet img')!
          const pet = document.querySelector('.stage-pet')!
          return {
            width: img.getBoundingClientRect().width / pet.getBoundingClientRect().width,
            left: parseFloat(getComputedStyle(img).marginLeft) / pet.getBoundingClientRect().width,
            top: parseFloat(getComputedStyle(img).marginTop) / pet.getBoundingClientRect().width,
          }
        })
        expect
          .soft(framing.width, 'the cat keeps the base image width share')
          .toBeCloseTo(252 / 188, 3)
        expect
          .soft(framing.left, 'the cat keeps the base horizontal offset share')
          .toBeCloseTo(-32 / 188, 3)
        expect
          .soft(framing.top, 'the cat keeps the base vertical offset share')
          .toBeCloseTo(-26 / 188, 3)
      }
      const restShot = testInfo.outputPath(`companion-${themeMode}-${pet}-rest.png`)
      await page.screenshot({ path: restShot })
      await testInfo.attach(restShot, { contentType: 'image/png' })

      /* at the peak: the gap below the tag and the live row */
      await floatAt(page, 3500)
      const peak = {
        picture: await pictureOf(page),
        ...(await page.evaluate(() => {
          const bottom = (selector: string) =>
            document.querySelector(selector)?.getBoundingClientRect().bottom ?? 0
          return { tag: bottom('.stage-tag'), live: bottom('.stage-live') }
        })),
      }
      const peakShot = testInfo.outputPath(`companion-${themeMode}-${pet}-peak.png`)
      await page.screenshot({ path: peakShot })
      await testInfo.attach(peakShot, { contentType: 'image/png' })

      const gap = Math.min(peak.picture.top - peak.tag, peak.picture.top - peak.live)
      const bottomGap = rest.info - rest.picture.bottom
      expect
        .soft(
          gap,
          `the pet starts below both labels at the float's peak (measured gap ${gap.toFixed(2)} px)`
        )
        .toBeGreaterThanOrEqual(5)
      expect
        .soft(
          bottomGap,
          `the name starts below the picture at rest (measured gap ${bottomGap.toFixed(2)} px; the box ${rest.picture.clips ? 'clips' : 'shows'} the image)`
        )
        .toBeGreaterThanOrEqual(4)
    })
  }
}
