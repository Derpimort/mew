/* PLANNER slice 6: the morning's meals and breather arrive as the day
   proposal, one message after the brief, and land on the owner's tap. A
   proof that shoots the fed day taps "use this day" first, as the owner
   does, and waits for the receipt line. */

/** the proposal's chip group: the one holding a "use this day" chip */
export const PROPOSAL_CHIPS = '.chip-choices:has(button:has-text("use this day"))'

export async function useTheDay(page) {
  const chip = page.locator(`${PROPOSAL_CHIPS} button`, { hasText: 'use this day' }).last()
  await chip.waitFor({ timeout: 5000 })
  await chip.click()
  await page.waitForFunction(
    () => [...document.querySelectorAll('.log')].some((e) => /is set: /.test(e.textContent ?? '')),
    null,
    { timeout: 5000 }
  )
}
