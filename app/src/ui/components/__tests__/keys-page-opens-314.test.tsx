/* Task 314, the link review's finding: the key set-up said "It opens in a new tab" on the
   desktop too, where the keys page opens in the system's default browser. The line now
   says where it opens in each build. */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

const build = vi.hoisted(() => ({ desktop: false }))
vi.mock('../../../adapters/desktop', async (original) => ({
  ...(await original<typeof import('../../../adapters/desktop')>()),
  isTauri: () => build.desktop,
}))

const { ApiKeySetupFlow } = await import('../ApiKeySetupFlow')
const { keysPageOpens } = await import('../apiKeySetup')

/* the positive-voice ratchet's negation pattern (positive-voice.test.ts) */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i

const DESKTOP = 'It opens in your browser — come back to MEW when you have the key.'
const WEB = 'It opens in a new tab — come back here when you have the key.'

const keysStep = () =>
  renderToStaticMarkup(
    <ApiKeySetupFlow provider="anthropic" onClose={() => {}} onDone={() => {}} initialStep={1} />
  )

afterEach(() => {
  build.desktop = false
})

describe('task 314: where the keys page opens, per build', () => {
  it('the desktop hands it to the browser, and the line says so', () => {
    build.desktop = true
    const html = keysStep()
    expect(html).toContain(`<p class="aks-copy aks-floor">${DESKTOP}</p>`)
    expect(html).not.toContain('new tab')
  })

  it('the web build opens it in a new tab, as before', () => {
    const html = keysStep()
    expect(html).toContain(`<p class="aks-copy aks-floor">${WEB}</p>`)
    expect(html).toContain('target="_blank"')
  })

  it('each line in positive words', () => {
    expect([keysPageOpens(true), keysPageOpens(false)]).toEqual([DESKTOP, WEB])
    for (const line of [DESKTOP, WEB]) expect(line).not.toMatch(NEGATION)
  })
})
