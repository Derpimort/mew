/* One quiet-mode visual proof of the real installed-Claude Settings card. */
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
  const { ClaudePlanAccessCard } = await vite.ssrLoadModule(
    '/src/ui/components/ClaudePlanAccess.tsx'
  )
  const ready = {
    installed: true,
    path: '/test/claude',
    version: '2.1.336',
    supported: true,
    loggedIn: true,
    authMethod: 'subscription',
  }
  const states = [
    ['ready', {}],
    ['web', { desktop: false, probe: null }],
    ['signed-out', { probe: { ...ready, loggedIn: false } }],
    ['update-needed', { probe: { ...ready, version: '2.1.220', supported: false } }],
  ]
  const base = {
    desktop: true,
    checked: true,
    probe: ready,
    selectedModel: 'sonnet',
    onModel() {},
  }
  const cards = states
    .map(
      ([name, state]) =>
        `<section data-state="${name}"><h2 class="proof-state">${name}</h2>${renderToStaticMarkup(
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
  const page = await browser.newPage({ viewport: { width: 900, height: 520 } })
  await page.setContent(
    `<!doctype html><html data-pet="cat"><head><meta charset="utf-8"><style>${css}
      body { background: var(--bg); padding: 24px; }
      main { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
      .proof-state { color: var(--ink); font: 14px ui-monospace, monospace; }
      .set-card { height: auto; min-height: 150px; }
    </style></head><body class="nx sys stl" data-pet="cat"><main>${cards}</main></body></html>`
  )
  const output = path.resolve('shots/claude-plan-access.png')
  await page.screenshot({ path: output, fullPage: true, animations: 'disabled' })
  console.log(`✓ four Claude plan states → ${output}`)
} finally {
  await browser?.close()
  await vite.close()
}
