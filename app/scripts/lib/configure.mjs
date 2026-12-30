/* The proofs set MEW up through `window.__mewConfigure` (the store's window
   helpers), which patches the settings in memory. Hydrate replaces those
   settings with the stored ones when it lands, so a patch sent before that is
   lost. The helper exists from the first module load, well before hydrate, and
   the optional call `window.__mewConfigure?.(…)` sent nothing at all when the
   page had not loaded it yet, silently either way.

   configure() waits until the store says it has hydrated
   (`window.__mewHydrated`), then sends the patch. It throws, naming the
   helper, when MEW never says so or the helper is missing, so a proof fails at
   the step that could not set MEW up and never later on a screen that only
   looks wrong. Every proof configures MEW through it. */

/** Resolve once the store says it has hydrated; throw if it never does. */
export async function whenHydrated(page, timeout = 20000) {
  try {
    await page.waitForFunction(() => window.__mewHydrated?.() === true, null, { timeout })
  } catch (err) {
    throw new Error(
      `MEW did not say it had hydrated within ${timeout} ms (window.__mewHydrated): ${err.message}`
    )
  }
}

/** Patch MEW's settings once the store has hydrated. */
export async function configure(page, patch, timeout) {
  await whenHydrated(page, timeout)
  const sent = await page.evaluate((p) => {
    if (typeof window.__mewConfigure !== 'function') return false
    window.__mewConfigure(p)
    return true
  }, patch)
  if (!sent) throw new Error('window.__mewConfigure is missing, so the proof cannot set MEW up')
}
