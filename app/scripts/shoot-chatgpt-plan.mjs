/* One quiet-mode visual proof: render the real Settings plan card states through
   Vite SSR, then capture them together in one Chromium page. */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { findChromium } from './lib/chromium.mjs'

const vite = await createServer({
  configFile: false,
  root: process.cwd(),
  appType: 'custom',
  logLevel: 'error',
  server: { middlewareMode: true },
})
let browser
try {
  const { PlanAccessCard } = await vite.ssrLoadModule('/src/ui/components/PlanAccess.tsx')
  const account = {
    email: 'owner@example.test',
    planUsage: true,
    storage: 'OS secret store',
  }
  const states = [
    ['web', { desktop: false }],
    ['signed-out', {}],
    ['signed-in', { account, models: [{ slug: 'gpt-test', label: 'Test plan model' }] }],
    ['not-enabled', { account: { ...account, planUsage: false } }],
    ['usage-limit', { account, issue: 'usage-limit' }],
    ['expired', { account, issue: 'signed-out' }],
  ]
  const base = {
    desktop: true,
    account: null,
    models: [],
    selectedModel: 'gpt-test',
    issue: null,
    busy: false,
    error: '',
    onContinue() {},
    onSignOut() {},
    onModel() {},
    onManage() {},
    onUseKey() {},
  }
  const cards = states
    .map(
      ([name, state]) =>
        `<section data-state="${name}"><h2 class="proof-state">${name}</h2>${renderToStaticMarkup(
          React.createElement(PlanAccessCard, { ...base, ...state })
        )}</section>`
    )
    .join('\n')
  const css = ['ui/tokens.css', 'ui/primitives/primitives.css', 'ui/components/components.css']
    .map((file) => readFileSync(path.resolve('src', file), 'utf8'))
    .join('\n')
  browser = await chromium.launch({ executablePath: findChromium(), args: ['--disable-gpu'] })
  const page = await browser.newPage({ viewport: { width: 900, height: 900 } })
  await page.setContent(
    `<!doctype html><html data-pet="cat"><head><meta charset="utf-8"><style>${css}
      body { background: var(--bg); padding: 24px; }
      main { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
      .proof-state { color: var(--ink); font: 14px ui-monospace, monospace; }
      .set-card { height: auto; min-height: 150px; }
    </style></head><body class="nx sys stl" data-pet="cat"><main>${cards}</main></body></html>`
  )
  const output = path.resolve('shots/chatgpt-plan-access.png')
  await page.screenshot({ path: output, fullPage: true })
  console.log(`✓ six ChatGPT plan states → ${output}`)
} finally {
  await browser?.close()
  await vite.close()
}
