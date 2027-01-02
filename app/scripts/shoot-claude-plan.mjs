/* One quiet-mode visual proof of the real installed-Claude Settings card, in each state:
   ready (the model choice), and the web, not-installed, signed-out and update-needed lines
   with their one Check again chip (none on the web), and the not-installed line's copy
   link chip (task 312).
   Task 195: and each route state, so the card's look can be read from CI's artifact
   (ui-proof-shots-b, claude-plan-access.png): a key above the plan with its offer, after
   that tap, a key above a token sign-in with its offer, after that tap, a key alone (with
   Check again), a gateway with the plan, after the tap with a gateway, and a gateway with
   a token. Task 208: and the sign-ins Claude Code reports by name where the route has no
   words: a token, a Console API key, a key helper and a cloud provider. Each state's words
   and chips are checked on the page, so the shot shows what the rows pin. It writes to
   shots/latest (shotsRelDir), so a run leaves the tracked canon as it is. */
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { findChromium } from './lib/chromium.mjs'
import { shotsRelDir } from './lib/shotsPath.mjs'

const vite = await createServer({
  configFile: false,
  root: process.cwd(),
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true },
})
let browser
try {
  const { ClaudePlanAccessCard } = await vite.ssrLoadModule(
    '/src/ui/components/ClaudePlanAccess.tsx'
  )
  const ready = {
    installed: true,
    path: '/test/claude',
    version: '2.1.336 (Claude Code)',
    supported: true,
    loggedIn: true,
    authMethod: 'claude.ai',
  }
  const keyAbovePlan = {
    ...ready,
    authMethod: 'api_key',
    route: 'asIs',
    environmentKey: true,
    environmentGateway: false,
    asideMethod: 'claude.ai',
  }
  const setAside = { ...keyAbovePlan, authMethod: 'claude.ai', route: 'withoutKeys' }
  const gateway = { ...ready, route: 'asIs', environmentKey: false, environmentGateway: true }
  /* each state: its props, and the words and chips its card shows */
  const states = [
    ['ready', {}, ['signed in with your Claude plan'], []],
    ['web', { desktop: false, probe: null }, [], []],
    /* task 312: the install line's page opens in the system browser, so its copy
       chip sits beside Check again */
    [
      'not-installed',
      { probe: { ...ready, installed: false, path: null } },
      [],
      ['copy link', 'Check again'],
    ],
    ['signed-out', { probe: { ...ready, loggedIn: false } }, [], ['Check again']],
    [
      'update-needed',
      { probe: { ...ready, version: '2.1.220', supported: false } },
      [],
      ['Check again'],
    ],
    [
      'key above the plan: the offer',
      { probe: keyAbovePlan },
      ['signed in with the key in your environment', 'Your Claude plan is signed in too'],
      ['Run on your plan here'],
    ],
    [
      'after that tap',
      { probe: setAside, keysAside: true },
      ['Claude Code then signs in with your plan wherever its own settings send it'],
      ['Use the environment as it is'],
    ],
    [
      'key above a token sign-in: the offer',
      { probe: { ...keyAbovePlan, asideMethod: 'oauth_token' } },
      ['Claude Code also holds a token sign-in of its own', 'claude setup-token'],
      ["Run on Claude Code's own sign-in here"],
    ],
    [
      'after that tap, a token sign-in',
      {
        probe: { ...setAside, authMethod: 'oauth_token', asideMethod: 'oauth_token' },
        keysAside: true,
      },
      ['Claude Code then reports a token sign-in'],
      ['Use the environment as it is'],
    ],
    [
      'a key alone',
      { probe: { ...keyAbovePlan, asideMethod: null } },
      ['For your Claude plan, run claude auth login'],
      ['Check again'],
    ],
    [
      'a gateway with the plan',
      { probe: gateway },
      [
        'signed in with your Claude plan, through your gateway',
        'billed where that gateway sends them',
      ],
      [],
    ],
    [
      'after the tap, with a gateway',
      { probe: { ...setAside, environmentGateway: true }, keysAside: true },
      [
        'signed in with your Claude plan, through your gateway',
        'billed where that gateway sends them',
      ],
      ['Use the environment as it is'],
    ],
    [
      'a gateway with a token',
      { probe: { ...gateway, authMethod: 'oauth_token', environmentKey: true } },
      ['running through your gateway'],
      [],
    ],
    /* task 208: the sign-in Claude Code reports, by name, where the route has no words */
    [
      'a token sign-in',
      { probe: { ...ready, authMethod: 'oauth_token' } },
      ['signed in with a token', 'A token from claude setup-token counts toward your plan'],
      [],
    ],
    [
      'a Console API key',
      { probe: { ...ready, authMethod: 'api_key' } },
      ['signed in with a Claude Console API key', 'billed to that API key'],
      ['Check again'],
    ],
    [
      'a key helper',
      { probe: { ...ready, authMethod: 'api_key_helper' } },
      ['signed in with the key from apiKeyHelper', 'or ask whoever manages them'],
      ['Check again'],
    ],
    [
      'a cloud provider',
      { probe: { ...ready, authMethod: 'third_party' } },
      ['signed in through a cloud provider', 'the cloud provider that a CLAUDE_CODE_USE_…'],
      [],
    ],
  ]
  const base = {
    desktop: true,
    checked: true,
    probe: ready,
    selectedModel: 'sonnet',
    onModel() {},
    onCheck() {},
  }
  const cards = states
    .map(
      ([name, state], i) =>
        `<section data-state="${i}"><h2 class="proof-state">${name}</h2>${renderToStaticMarkup(
          React.createElement(ClaudePlanAccessCard, { ...base, ...state })
        )}</section>`
    )
    .join('\n')
  const css = ['ui/tokens.css', 'ui/primitives/primitives.css', 'ui/components/components.css']
    .map((file) => readFileSync(path.resolve('src', file), 'utf8'))
    .join('\n')
  browser = await chromium.launch({
    executablePath: findChromium(),
    args: ['--disable-gpu', '--disable-dev-shm-usage'],
  })
  const page = await browser.newPage({ viewport: { width: 900, height: 720 } })
  await page.setContent(
    `<!doctype html><html data-pet="cat"><head><meta charset="utf-8"><style>${css}
      body { background: var(--bg); padding: 24px; }
      main { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
      .proof-state { color: var(--ink); font: 14px ui-monospace, monospace; }
      .set-card { height: auto; min-height: 150px; }
    </style></head><body class="nx sys stl" data-pet="cat"><main>${cards}</main></body></html>`
  )
  const failures = []
  for (const [i, [name, , words, chips]] of states.entries()) {
    const card = page.locator(`section[data-state="${i}"] .set-card`)
    const text = (await card.innerText()).replace(/\s+/g, ' ')
    for (const word of words)
      if (!text.includes(word)) failures.push(`${name}: "${word}" is missing`)
    const got = (await card.locator('button').allInnerTexts()).map((b) => b.trim()).join(' | ')
    const want = chips.join(' | ')
    if (got !== want) failures.push(`${name}: chips "${got}", expected "${want}"`)
  }
  mkdirSync(path.resolve(shotsRelDir()), { recursive: true })
  const output = path.resolve(shotsRelDir(), 'claude-plan-access.png')
  await page.screenshot({ path: output, fullPage: true, animations: 'disabled' })
  if (failures.length) {
    console.error(failures.join('\n'))
    process.exitCode = 1
  }
  console.log(`${failures.length ? '✗' : '✓'} ${states.length} Claude plan states → ${output}`)
} finally {
  await browser?.close()
  await vite.close()
}
