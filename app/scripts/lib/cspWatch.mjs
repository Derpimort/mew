/* The proofs run against `vite preview`, which serves the web CSP the app ships
   with (vite.config.ts reads docker/security-headers.conf). A refused <style>,
   style="" string or script logs a `securitypolicyviolation` and nothing else:
   the page keeps going, just looking wrong in a real install. watchCsp records
   every violation across every navigation of the page, so a proof can fail on
   it by name. Dev servers send no CSP; there the list stays empty, which is why
   CI also checks that the policy was really served. */

/** Call before the first goto. */
export async function watchCsp(page, base) {
  const violations = []
  await page.exposeBinding('__mewCspViolation', (_source, violation) => {
    violations.push(violation)
  })
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__mewCspViolation?.({
        directive: event.effectiveDirective,
        blocked: event.blockedURI,
        sample: event.sample,
        source: `${event.sourceFile}:${event.lineNumber}`,
      })
    })
  })
  const policy = (await fetch(base)).headers.get('content-security-policy')
  if (process.env.CI && !policy?.includes("style-src 'self'"))
    throw new Error(`CSP: ${base} served no shipped policy, so the proof could not see a violation`)
  return {
    policy,
    /** Throws when any document so far logged a CSP violation. */
    async assertNone(where) {
      await page.waitForTimeout(50) // let a just-fired violation's report land
      if (violations.length > 0)
        throw new Error(
          `CSP violation (${where}): the shipped policy refused ${violations.length} thing(s): ` +
            JSON.stringify(violations.slice(0, 3))
        )
    },
  }
}
