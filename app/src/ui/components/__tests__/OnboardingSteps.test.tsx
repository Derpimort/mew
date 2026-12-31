/* The three guided first-run steps (#306). The app's vitest is headless (no
   DOM), so — like the tour + ApiKeySetupFlow tests — we render each step to
   static markup and assert the contract that matters: the keys step reuses the
   real probe field and links the keys page; the calendar step lists the three
   loopback redirect URIs (copyable) + the Google console link + a client-ID
   field; the plan step offers an editable braindump and a "plan my day" CTA.
   Every step has a positive-voice "later", and no step's markup threatens the
   floor. Clicking through (probe round-trip, pick, apply) is the E2E's job. */

import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { OnboardingKeysStep, OnboardingCalendarStep, OnboardingPlanStep } from '../OnboardingSteps'
import { OAUTH_PORTS } from '../../../adapters/desktop'
import { useMew } from '../../../state/store'

/* The store's own hook (zustand) answers a server render with its INITIAL state,
   which would hide a setState made before the render. Here the hook reads the live
   state, as the browser's first paint does (the Settings page's rows do the same). */
vi.mock('../../../state/store', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../state/store')>()
  const live = <T,>(selector: (state: ReturnType<typeof real.useMew.getState>) => T) =>
    selector(real.useMew.getState())
  return { ...real, useMew: Object.assign(live, real.useMew) }
})

const ids = { titleId: 'ob-t', bodyId: 'ob-b' }
const keys = () => renderToStaticMarkup(<OnboardingKeysStep {...ids} />)
const cal = () => renderToStaticMarkup(<OnboardingCalendarStep {...ids} />)
const plan = () => renderToStaticMarkup(<OnboardingPlanStep {...ids} />)

/** The product laws every step honors, checked on the raw markup. */
function assertPositiveFloor(html: string) {
  const low = html.toLowerCase()
  expect(low).not.toContain('error')
  expect(low).not.toContain('warning')
  expect(low).not.toContain('failed')
  expect(low).not.toContain('missed')
}

describe('OnboardingKeysStep (#306) — reuses the #161 probe, floor stays', () => {
  it('carries the dialog labelling ids on its heading', () => {
    const html = keys()
    expect(html).toContain('id="ob-t"')
    expect(html).toContain('id="ob-b"')
  })

  it('links the provider keys page and offers the real password probe field', () => {
    const html = keys()
    // default provider is anthropic → the anthropic keys page, new tab, no opener leak
    expect(html).toContain('href="https://console.anthropic.com/keys"')
    expect(html).toContain('rel="noreferrer noopener"')
    // the shared KeyProbeField — a labelled password field + a Test CTA, not a chat box
    expect(html).toContain('type="password"')
    expect(html).toContain('aria-label="Anthropic API key"')
    expect(html).toContain('placeholder="sk-ant-…"')
    expect(html).toMatch(/test key/i)
  })

  it('offers a positive-voice "later" that keeps the keyless floor', () => {
    const html = keys()
    expect(html).toMatch(/later — stay keyless/i)
    /* task 87: its hint shows the keyless way by an example */
    expect(html).toMatch(/block 90m for the deck/)
    assertPositiveFloor(html)
  })
})

describe('OnboardingCalendarStep (#306) — loopback, copyable URIs, local-only later', () => {
  it('explains the loopback in one sentence and links the Google console', () => {
    const html = cal()
    expect(html).toMatch(/no server/i)
    expect(html).toMatch(/back to this device/i)
    expect(html).toContain('href="https://console.cloud.google.com/apis/credentials"')
    expect(html).toContain('rel="noreferrer noopener"')
  })

  it('lists all three OAUTH_PORTS redirect URIs, each with a copy affordance', () => {
    const html = cal()
    for (const port of OAUTH_PORTS) {
      expect(html).toContain(`http://localhost:${port}`)
    }
    // one copy button per URI
    expect(html.match(/class="ob-copy/g)?.length).toBe(OAUTH_PORTS.length)
  })

  it('offers a labelled client-ID field and a positive-voice local-only "later"', () => {
    const html = cal()
    expect(html).toContain('aria-label="Google OAuth client ID"')
    expect(html).toMatch(/apps\.googleusercontent\.com/) // the placeholder shape
    expect(html).toMatch(/later — stay local-only/i)
    assertPositiveFloor(html)
  })
})

describe('OnboardingPlanStep (#306) — an editable braindump → a real turn', () => {
  it('pre-fills an editable braindump whose clauses route keyless to the picker', () => {
    const html = plan()
    expect(html).toContain('aria-label="your first braindump"')
    // ≥3 un-pinned "block …" clauses is what the keyless grammar routes to the
    // scenario picker (#293) — the demo depends on it.
    const dumpClauses = (html.match(/block /g) ?? []).length
    expect(dumpClauses).toBeGreaterThanOrEqual(3)
  })

  it('offers "plan my day" and a positive-voice "later" (an empty week)', () => {
    const html = plan()
    expect(html).toMatch(/plan my day/i)
    expect(html).toMatch(/later — an empty week/i)
    assertPositiveFloor(html)
  })
})

/* Task 87: the key card says what is true, and says each thing once. MEW
   plans keyless now; a model is optional. Each build names only what its
   Settings offers: on the web, a key; in the desktop app, your Claude plan,
   your ChatGPT plan, or a key (both plans run through the desktop app).
   Nothing on it reads as if a key is needed. */
describe('OnboardingKeysStep (task 87) — keyless now, a model optional', () => {
  const web = () => renderToStaticMarkup(<OnboardingKeysStep {...ids} desktop={false} />)
  const desktop = () => renderToStaticMarkup(<OnboardingKeysStep {...ids} desktop />)

  it('says MEW plans keyless now, and that a model is optional, on both builds', () => {
    for (const html of [web(), desktop()]) {
      expect(html).toMatch(/plans keyless, right now/i)
      expect(html).toMatch(/a model is optional/i)
      expect(html).toMatch(/Settings connects one whenever you like/)
      assertPositiveFloor(html)
    }
  })

  it('on the web, Settings offers a key, and the card names no plan', () => {
    const html = web()
    expect(html).toMatch(/Settings connects one whenever you like with a key of your own\./)
    expect(html).not.toMatch(/Claude plan|ChatGPT plan/)
  })

  it('in the desktop app, Settings offers your Claude plan, your ChatGPT plan, or a key', () => {
    expect(desktop()).toMatch(
      /Settings connects one whenever you like: your Claude plan, your ChatGPT plan, or a key of your own\./
    )
  })

  it('names the key by its host with "an": an Anthropic key, an OpenAI key', () => {
    expect(web()).toContain('Have an Anthropic key?')
    const was = useMew.getState().settings
    useMew.setState({ settings: { ...was, remoteProvider: 'openai' } })
    try {
      expect(web()).toContain('Have an OpenAI key?')
    } finally {
      useMew.setState({ settings: was })
    }
  })

  it('says each thing once', () => {
    for (const html of [web(), desktop()]) {
      const times = (re: RegExp) => html.match(re)?.length ?? 0
      expect(times(/optional|if you like/gi), 'that a model is optional').toBe(1)
      expect(times(/plain phrases/gi), 'that plain phrases place the week').toBe(1)
      expect(html, 'in the owner’s words, never the team’s').not.toMatch(/keyless floor/i)
    }
  })

  it('never reads as if a key is needed to go on', () => {
    const html = keys()
    expect(html).not.toMatch(/test a key to continue/i)
    expect(html).not.toMatch(/to continue/i)
  })
})
