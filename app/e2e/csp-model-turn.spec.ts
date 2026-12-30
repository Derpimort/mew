/* SEC 3 rider (task 115): the built app, under the CSP it ships, runs a model turn with
   no policy event. The AI SDK's chunk builds zod schemas as it loads; zod's compiled
   fast path probes `new Function("")` there, and the CSP refuses and reports it. MEW's
   entry sets zod jitless first (zodJitless.ts), so the probe is skipped. Only a built
   bundle can show this: vitest loads modules in another order than the chunks do.
   The model is a stand-in Ollama on the address the CSP allows, answered here. */

import { test, expect, type Page } from '@playwright/test'
import { boot } from './helpers'

const OLLAMA = 'http://localhost:11434'

async function standInOllama(page: Page) {
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
  }
  const sse = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`
  const chunk = (delta: object, finish: string | null) => ({
    id: 'c1',
    object: 'chat.completion.chunk',
    created: 1,
    model: 'llama3.2',
    choices: [{ index: 0, delta, finish_reason: finish }],
  })
  await page.context().route(`${OLLAMA}/**`, (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    if (/chat\/completions/.test(route.request().url()))
      return route.fulfill({
        status: 200,
        headers: { ...cors, 'content-type': 'text/event-stream' },
        body:
          sse(chunk({ role: 'assistant', content: 'Your morning is clear.' }, null)) +
          sse(chunk({}, 'stop')) +
          'data: [DONE]\n\n',
      })
    return route.fulfill({
      status: 200,
      headers: { ...cors, 'content-type': 'application/json' },
      body: JSON.stringify({ models: [{ name: 'llama3.2' }], data: [{ id: 'llama3.2' }] }),
    })
  })
}

test.describe('the shipped CSP during a model turn (SEC 3 rider)', () => {
  test('a stand-in Ollama turn answers, with no CSP event at load or in the turn', async ({
    page,
  }) => {
    const policy = (await page.request.get('/')).headers()['content-security-policy'] ?? ''
    expect(policy).toContain("script-src 'self'") // the preview serves the shipped policy
    await page.addInitScript(() => {
      const w = window as unknown as { __csp: string[] }
      w.__csp = []
      document.addEventListener('securitypolicyviolation', (e) =>
        w.__csp.push(`${e.effectiveDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber}`)
      )
    })
    const csp = () => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)
    await standInOllama(page)
    await boot(page)
    expect(await csp()).toEqual([])
    await page.evaluate(
      (url) =>
        window.__mewConfigure?.({
          modelLocation: 'local',
          ollamaUrl: url,
          ollamaModel: 'llama3.2',
        }),
      OLLAMA
    )
    const box = page.getByLabel('compose message to MEW')
    await box.click()
    await box.fill('how does my morning look?')
    await box.press('Enter')
    await expect(page.locator('.session-scroll .log [data-msg]').last()).toContainText(
      'Your morning is clear.',
      { timeout: 15_000 }
    )
    await page.waitForTimeout(200) // a policy event's report lands after the parse
    expect(await csp()).toEqual([])
  })
})
