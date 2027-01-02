#!/usr/bin/env node
// Windows link proof: start the BUILT desktop app, get a real reply with links into its chat,
// click them the way a person does, and fail unless Windows started the default browser with
// exactly the address each link points at. Until this, every check that clicked a chat link ran
// against a stand-in shell; none clicked one inside the real app, where the maintainer clicked
// the 'Leroy, 2009' source under a reply and nothing happened.
//
// HOW IT SEES INSIDE THE APP. When the app makes its webview, the WebView2 loader appends extra
// browser arguments to the ones the app passes (wry's own --disable-features list stays), from
// the machine policy HKLM\Software\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments
// (the value named after the exe) or from WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS. An elevated
// process, which a GitHub runner is, gets the machine policy only: WebView2 150 and later drop
// the variable and the per-user policy there. So the script sets the machine policy for this exe
// alone (the variable when it cannot), removes it when it ends, and --remote-debugging-port
// opens the Chrome DevTools Protocol on 127.0.0.1 for this run. The script talks that protocol directly over Node's WebSocket: no
// dependencies, nothing added to the app. The clicks are Input.dispatchMouseEvent, which Blink
// takes as trusted input (isTrusted is true), so every listener sees what a mouse would give it.
//
// HOW A REPLY WITH LINKS GETS THERE. A stand-in Ollama on localhost:11434, an address the app's
// CSP allows, answers the chat's model turn. The question is one MEW's evidence table covers, so
// the reply names 'Leroy, 2009' and the app itself puts that paper under it as a source (the row
// the maintainer clicked); the reply also carries a markdown link of its own. The model settings
// are set through the app's own scenario hook (__mewConfigure), the way the e2e specs do.
//
// HOW IT SEES THE BROWSER START. A stand-in default browser: for this Windows user, the http and
// https handlers (and the handler the user's https choice names, when there is one) run a small
// recorder that writes one line per start with the address Windows gave it. Windows starts it
// the way it starts a browser, so the record is the address the default browser would have
// opened. New processes whose command line carries the address are recorded too, in case the
// runner keeps a choice this cannot override.
//
// WHAT PASSES A CLICK: that it opened its address ONCE. After the first start the proof waits a
// little longer, then counts: exactly one openUrl call for the address (resolved), exactly one
// recorder start with it, and exactly one refusal of the shell plugin's own ask for it. That
// plugin's script asks for shell.open on every new-window click, and the capability grants no
// shell permission; its rejection (a release build's "Command plugin:shell|open not allowed by
// ACL") reaches the page unhandled, where the DevTools exception event carries its reason. The
// ask itself cannot be wrapped from the page: Tauri defines __TAURI_INTERNALS__ and its invoke
// as read-only.
//
// WHEN IT CLICKS: only once the chat has settled, before each case: no new row, the log at the
// same height and no scroll for QUIET_MS (6 s, longer than the app's 5 s engine tick, whose
// rows, such as the learn offer, can land after the reply). It finds what it presses inside the
// reply's own row, scrolls it to the centre, waits until its box holds still, and reads the box
// again right before the press. After the press on the sources chip it records the chip's
// aria-expanded, whether the list shows, what was under the pointer and the click's path, and
// takes a shot, so a miss says "the click did not open the list" and what the press met.
//
// WHAT IT RECORDS PER CLICK, so a red names its cause: a window-level trace (the click's path,
// and whether it was handled by the time it bubbled back to the window), every call to the
// opener's openUrl and how it ended, the IPC requests the webview sent, console warnings and
// errors, the recorder's addresses, new processes, a shot of the webview and of the screen.
// A direct openUrl call to a third address comes last: it tells "the click never reached the
// opener" from "the opener refuses".
//
// Only on a throwaway machine: it replaces this user's http and https handlers, sets a machine
// WebView2 policy for the exe, and starts and ends MEW. So it refuses (exit 2, before it writes
// anything) unless GITHUB_ACTIONS=true or --clean-vm says it is on a clean virtual machine made
// for it.
//
// IT LEAVES THE MACHINE AS IT FOUND IT, since another proof can run after it on the same runner
// (the install proof's first case is a clean machine): the handlers it replaced are put back
// (saved first when they were there, deleted when it made them), the policy comes out with any
// key it made for it, and MEW's folders the run made are removed (its app data, roaming and
// local, where the webview keeps the week and settings, and Documents\MEW). A folder that was
// there before the run is left as it is. Anything it could not put back is named, and the run
// fails (exit 4).
//
// Usage: node desktop/scripts/windows-link-proof.mjs --app <built exe> [--out <dir>]
//          [--port <devtools port>] [--timeout <seconds>] [--clean-vm]
// Writes to --out (default ./link-proof): link-proof.json, summary.md, link-proof.log, the
// app's own output (app.log) and the shots. Exit 0 = each link opened its address once, 1 = a link
// did not (each named), 2 = refused or bad usage, 3 = could not test (the app never gave a
// webview, or the reply never came), so nothing was proven either way, 4 = every link opened,
// but something the run changed could not be put back (named).

import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The question and the reply the stand-in model gives. The question is one the evidence table
    (app/src/domain/evidence.ts, 'focus-length') covers: question-shaped, with a research cue and
    the topic. The reply names the paper's author and year, so the app puts that paper under the
    reply as a source. */
export const QUESTION = 'What does the research say about how long my focus blocks should be?'
export const SOURCE = { title: 'Leroy, 2009', url: 'https://doi.org/10.1016/j.obhdp.2009.04.002' }
export const REPLY_LINK = { title: 'a short summary', url: 'https://example.org/mew-link-proof/reply' }
export const DIRECT_URL = 'https://example.org/mew-link-proof/direct'
export const REPLY = `Keep focus in one unbroken stretch, sized to the work: finishing before you switch keeps your attention whole (${SOURCE.title}). There is [${REPLY_LINK.title}](${REPLY_LINK.url}) too.`

/** The two clicks, in order: the source under the reply, then the link inside it. Each selector
    is read inside the reply's own row (the chat row that carries REPLY_LINK), never across the
    log. The source's link is in the list its sources chip (`opens`) shows. */
export const CASES = [
  { name: 'source', what: `the '${SOURCE.title}' source under the reply`, url: SOURCE.url, selector: ':scope > .sources .src-list a.md-link', text: SOURCE.title, opens: ':scope > .sources > .src-chip' },
  { name: 'reply', what: 'the markdown link in the reply', url: REPLY_LINK.url, selector: 'a.md-link', text: REPLY_LINK.title },
]

/** Every selector or hook this proof relies on, and the app source it must still be found in
    (the cases read the files, so a rename fails release-guard instead of this proof going
    quietly blind). Paths are relative to the repo root. */
export const LANDMARKS = [
  { needle: 'aria-label="compose message to MEW"', file: 'app/src/ui/components/SessionLog.tsx', why: 'the chat box the question is typed into' },
  { needle: 'className="sources"', file: 'app/src/ui/components/SessionLog.tsx', why: 'the sources under a reply' },
  { needle: 'className="src-chip"', file: 'app/src/ui/components/SessionLog.tsx', why: 'the chip that opens them' },
  { needle: 'className="md-link src-title"', file: 'app/src/ui/components/SessionLog.tsx', why: 'a source’s link in the open list' },
  { needle: 'className="md-link"', file: 'app/src/ui/components/Markdown.tsx', why: 'a reply’s markdown link' },
  { needle: 'data-msg', file: 'app/src/ui/components/SessionLog.tsx', why: 'each message row' },
  { needle: 'role="log"', file: 'app/src/ui/components/SessionLog.tsx', why: 'the chat’s rows, watched until they settle' },
  { needle: 'className="session-scroll"', file: 'app/src/ui/components/SessionLog.tsx', why: 'the chat’s scroller, watched until it holds still' },
  { needle: 'const TICK_MS = ', file: 'app/src/App.tsx', why: 'the engine tick the settle quiet outlasts' },
  { needle: 'ariaLabel="MEW loading"', file: 'app/src/App.tsx', why: 'the boot curtain' },
  { needle: 'className="ob-scrim"', file: 'app/src/ui/components/OnboardingModal.tsx', why: 'the first-run tour, skipped before any click' },
  { needle: 'Skip all', file: 'app/src/ui/components/OnboardingModal.tsx', why: 'the tour’s skip button' },
  { needle: 'main-chat-toggle', file: 'app/src/ui/pages/MainPage.tsx', why: 'the folded chat column’s toggle' },
  { needle: 'window.__mewConfigure = ', file: 'app/src/state/store.ts', why: 'the scenario hook that sets the stand-in model' },
  { needle: "cite: 'Leroy, 2009'", file: 'app/src/domain/evidence.ts', why: 'the paper the reply names' },
  { needle: "url: 'https://doi.org/10.1016/j.obhdp.2009.04.002'", file: 'app/src/domain/evidence.ts', why: 'its address, the one the click must open' },
  { needle: 'http://localhost:11434', file: 'desktop/src-tauri/tauri.conf.json', why: 'the CSP lets the app reach the stand-in model' },
]

/** The shell plugin's ask for shell.open, refused by the capability: the rejection's reason,
    as Tauri words it. A release build, the one the proof runs, says "Command plugin:shell|open
    not allowed by ACL" (tauri webview/mod.rs); a debug build says "shell.open not allowed. …"
    (ipc/authority.rs). */
export const SHELL_REFUSAL = /^(?:Command plugin:shell\|open not allowed by ACL$|shell\.open not allowed\b)/

/** Pure: what one click came to, from what was recorded around it. `opened` is the addresses
    the stand-in browser (or a new process) was started with; `calls` the opener's openUrl calls
    during this click; `starts` how many recorder lines carry the address; `refusals` how many
    times the shell plugin's own ask was refused during this click. It opened when every count
    is exactly one. */
export function judgeCase({ url, trace = [], calls = [], opened = [], starts = 0, refusals = 0 }) {
  const reasons = []
  const reached = trace.filter((t) => t.phase === 'capture')
  const after = trace.filter((t) => t.phase === 'after')
  const mine = calls.filter((c) => c.url === url)
  const call = mine[0]
  const ok = opened.includes(url) && starts === 1 && mine.length === 1 && call.outcome === 'resolved' && refusals === 1
  if (!reached.length) reasons.push('the click never reached the page (no click event at the window)')
  else if (!reached.some((t) => t.link === url)) reasons.push(`the click reached the page but not on the link (its path held ${reached.map((t) => t.link ?? 'no link').join(', ')})`)
  else if (!after.length) reasons.push('the click stopped before it bubbled back to the window')
  else if (!after.some((t) => t.handled)) reasons.push('nothing handled the click by the time it bubbled back to the window, so the webview’s own new-window request took it')
  if (!call) reasons.push('the opener was never asked for this address')
  else if (mine.length > 1) reasons.push(`the opener was asked ${mine.length} times for this address`)
  else if (call.outcome !== 'resolved') reasons.push(`the opener refused: ${call.error ?? call.outcome}`)
  if (!opened.includes(url)) reasons.push('Windows did not start the default browser with this address')
  else if (starts === 0) reasons.push('the stand-in browser has no start with this address, so once cannot be counted')
  else if (starts > 1) reasons.push(`Windows started the default browser ${starts} times with this address`)
  if (refusals === 0) reasons.push('the shell plugin’s own ask (shell.open) was not seen refused')
  else if (refusals > 1) reasons.push(`the shell plugin’s own ask was refused ${refusals} times`)
  return { url, opened: ok, counts: { calls: mine.length, starts, refusals }, reasons: ok ? [] : reasons }
}

/** The chat has settled when no row lands, the log keeps its height and nothing scrolls for this
    long. The app's engine ticks every 5 s (app/src/App.tsx, TICK_MS) and a tick can post a row
    after the reply (the learn offer lands on the first regular one), so the quiet is longer
    than one tick: a row a tick posts lands before the clicks, not between a box and its press. */
export const QUIET_MS = 6000
/** The longest the proof waits for that quiet; past it nothing is proven (exit 3). */
export const SETTLE_SECONDS = 45

/** Pure: how long the chat has held still, in ms: from the first of the latest samples that
    read alike (the rows, the last row, the log's height, the scroll) to the last sample. */
export function stillFor(samples) {
  if (!samples.length) return 0
  const last = samples[samples.length - 1]
  const alike = (s) => s.rows === last.rows && s.last === last.last && s.height === last.height && s.top === last.top
  let first = samples.length - 1
  while (first > 0 && alike(samples[first - 1])) first--
  return last.t - samples[first].t
}

/** Pure: what a press on the sources chip came to when the list did not open, or null when it
    opened. `expanded` is the chip's aria-expanded after the press (null: no chip in the reply's
    row), `list` whether the list shows, `under` what was under the pointer at the press and
    `hit` whether that was the chip; `pressed` is false when there was no chip to press. */
export function chipMiss({ x, y, under, hit, expanded, list, pressed }) {
  if (expanded === 'true' && list) return null
  if (expanded == null) return pressed === false ? 'the reply’s row has no sources chip to press' : 'the reply’s row has no sources chip after the press'
  const at = `under the pointer at ${Math.round(x)},${Math.round(y)} was ${hit ? `the chip (${under})` : `${under}, not the chip`}`
  if (expanded === 'true') return `the chip says aria-expanded=true, but no list shows; ${at}`
  return `the click did not open the list: the chip says aria-expanded=${expanded}; ${at}`
}

/** Pure: how many starts the recorder wrote (one JSON line each) with `url` among their
    arguments; a torn line is not a start. */
export function startsWith(recordText, url) {
  let n = 0
  for (const line of recordText.split(/\r?\n/)) {
    if (!line.trim()) continue
    try {
      if ((JSON.parse(line).args ?? []).some((a) => String(a) === url)) n++
    } catch {
      /* a torn line */
    }
  }
  return n
}

/** Pure: the shell plugin's refused asks among console entries (exceptions with its reason). */
export const shellRefusals = (entries) =>
  entries.filter((c) => c.type === 'exception' && SHELL_REFUSAL.test(c.reason ?? '')).length

/** Pure: the addresses the recorder wrote (one JSON line per start) and the new processes'
    command lines that carry one of `urls`. */
export function openedAddresses(recordText, processes, urls) {
  const out = []
  for (const line of recordText.split(/\r?\n/)) {
    if (!line.trim()) continue
    try {
      const { args } = JSON.parse(line)
      for (const a of args ?? []) out.push(String(a))
    } catch {
      /* a torn line: the next start writes a whole one */
    }
  }
  for (const p of processes) for (const u of urls) if ((p.CommandLine ?? '').includes(u)) out.push(u)
  return [...new Set(out)]
}

/** Pure: the folders the run made, missing before it and there after it; the only ones it
    removes. `before` and `after` map each folder to whether it exists. */
export function madeByTheRun(before, after) {
  return Object.keys(after).filter((dir) => after[dir] === true && before[dir] === false)
}

/* ── the run ────────────────────────────────────────────────────────────── */

function parseArgs(argv) {
  const opts = { out: 'link-proof', port: 9333, timeout: 90, cleanVm: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--app') opts.app = argv[++i]
    else if (a === '--out') opts.out = argv[++i]
    else if (a === '--port') opts.port = Number(argv[++i])
    else if (a === '--timeout') opts.timeout = Number(argv[++i])
    else if (a === '--clean-vm') opts.cleanVm = true
    else throw new Error(`unknown argument ${a}`)
  }
  return opts
}

async function main(argv) {
  let opts
  try {
    opts = parseArgs(argv)
  } catch (err) {
    console.error(`windows-link-proof: ${err.message}`)
    return 2
  }
  // only on a machine made for it, before anything is written or started
  if (process.env.GITHUB_ACTIONS !== 'true' && !opts.cleanVm) {
    console.error(
      'windows-link-proof: refused. It replaces this user’s http and https handlers, sets a machine WebView2 policy for the exe, and starts and ends MEW, ' +
        'so it runs only on a GitHub Actions runner (GITHUB_ACTIONS=true) or, with --clean-vm, on a clean virtual machine made for it.'
    )
    return 2
  }
  if (process.platform !== 'win32' || !opts.app || !existsSync(opts.app)) {
    console.error('windows-link-proof: needs Windows and --app <the built exe>')
    return 2
  }
  const out = resolve(opts.out)
  mkdirSync(out, { recursive: true })
  const logFile = join(out, 'link-proof.log')
  const log = (line) => {
    const s = `[${new Date().toISOString()}] ${line}`
    console.log(s)
    appendFileSync(logFile, s + '\n')
  }
  const report = { app: resolve(opts.app), browser: null, facts: {}, cases: [], direct: null, ipc: [], console: [] }
  const shots = []
  let app = null
  let server = null
  let cdp = null
  let port = null
  let browser = null
  let folders = null
  try {
    // a port that already answers is another app's page: the proof would read the wrong one
    if (await devtoolsAnswers(opts.port)) throw new Error(`port ${opts.port} already answers DevTools before MEW starts: end what holds it`)
    folders = existing(mewFolders())
    log(`MEW's folders before the run: ${JSON.stringify(folders)}`)
    server = await standInModel(log)
    browser = standInBrowser(out, log, report)
    const record = browser.record
    port = debugPort(opts, log)
    app = startApp(opts, out, log, port.env)
    cdp = await attach(opts, log, app)
    // whether the exe runs elevated (a GitHub runner is): an installer's "run MEW now" can start it so
    report.elevated = elevated(app.pid)
    log(`app elevated: ${report.elevated}`)
    await watch(cdp, report)
    await boot(cdp, log, opts)
    report.facts = await evaluate(cdp, FACTS, { commandLine: true })
    log(`facts: ${JSON.stringify(report.facts)}`)
    await evaluate(cdp, INSTRUMENT)
    await evaluate(cdp, `window.__mewConfigure({ modelLocation: 'local', ollamaUrl: 'http://localhost:11434', ollamaModel: 'llama3.2' })`)
    await ask(cdp, log)
    const all = [...CASES.map((c) => c.url), DIRECT_URL]
    for (const c of CASES) {
      await skipTour(cdp, log)
      // no row landing and nothing scrolling, so a box read is still true at its press
      await settle(cdp, log, c.name)
      if (c === CASES[0]) shots.push(await shoot(cdp, out, 'settled'))
      const before = processes()
      let chip = null
      if (c.opens) {
        chip = await openChip(cdp, log, c)
        shots.push(await shoot(cdp, out, `${c.name}-chip`))
        const miss = chipMiss(chip)
        if (miss) {
          report.cases.push({ ...c, opened: false, chip, reasons: [miss] })
          log(`${c.name}: ${miss}`)
          continue
        }
      }
      await evaluate(cdp, 'window.__linkProof.trace.length = 0; window.__linkProof.calls.length = 0')
      const consoleFrom = report.console.length
      const at = await press(cdp, inReply(c.selector, c.text))
      if (!at) {
        report.cases.push({ ...c, opened: false, chip, reasons: [`${c.what} is not in the reply’s row`] })
        log(`${c.name}: not in the reply’s row`)
        continue
      }
      log(`click ${c.name}: ${c.what} at ${Math.round(at.x)},${Math.round(at.y)} (${at.href}, target ${at.target}; under the pointer: ${at.under})`)
      const opened = await waitOpened(record, before, all, c.url)
      // a second open would come after the first: wait, then count
      await sleep(SETTLE_MS)
      const seen = await evaluate(cdp, 'JSON.parse(JSON.stringify(window.__linkProof))')
      const starts = startsWith(readFileSync(record, 'utf8'), c.url)
      const refusals = shellRefusals(report.console.slice(consoleFrom))
      const verdict = judgeCase({ url: c.url, trace: seen.trace, calls: seen.calls, opened, starts, refusals })
      report.cases.push({ ...c, ...verdict, chip, press: at, trace: seen.trace, calls: seen.calls, newProcesses: fresh(before, processes()) })
      log(`${c.name}: ${verdict.opened ? 'OPENED ONCE' : 'NOT OPENED ONCE'} ${JSON.stringify(verdict.counts)}${verdict.reasons.length ? ' — ' + verdict.reasons.join('; ') : ''}`)
      shots.push(await shoot(cdp, out, c.name))
    }
    // the opener asked directly, without a click: tells "never reached the opener" from "refused"
    const before = processes()
    const direct = await evaluate(
      cdp,
      `(() => {
        const open = window.__TAURI__ && window.__TAURI__.opener && window.__TAURI__.opener.openUrl
        if (typeof open !== 'function') return { outcome: 'no opener in the page' }
        return window.__TAURI__.opener.openUrl(${JSON.stringify(DIRECT_URL)}).then(() => ({ outcome: 'resolved' }), (e) => ({ outcome: 'rejected', error: String((e && e.message) || e) }))
      })()`
    )
    const openedDirect = await waitOpened(record, before, all, DIRECT_URL)
    report.direct = { url: DIRECT_URL, ...direct, opened: openedDirect.includes(DIRECT_URL) }
    log(`direct openUrl: ${JSON.stringify(report.direct)}`)
  } catch (err) {
    report.error = String(err?.stack ?? err)
    log(`could not test: ${report.error}`)
  } finally {
    if (cdp) {
      try {
        shots.push(await shoot(cdp, out, 'last'))
      } catch {
        /* the webview is gone: the screen shot below still says what showed */
      }
      cdp.close()
    }
    screen(join(out, 'screen-last.png'))
    if (app?.pid && app.exitCode === null) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' })
      if (app.exitCode === null) app.kill()
    }
    if (app) await ended(app, 15000)
    server?.close()
    // put back what the run changed, and name what could not be
    report.leftBehind = [port?.undo(), ...(browser?.putBack() ?? []), ...(folders ? removeMade(folders, log) : [])].filter(Boolean)
    log(report.leftBehind.length ? `left behind: ${report.leftBehind.join('; ')}` : 'the machine is as the run found it')
  }
  writeFileSync(join(out, 'link-proof.json'), JSON.stringify(report, null, 2))
  const code = report.error ? 3 : !report.cases.every((c) => c.opened) ? 1 : report.leftBehind?.length ? 4 : 0
  const summary = summarize(report, code)
  writeFileSync(join(out, 'summary.md'), summary)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n')
  return code
}

/** Pure: the job summary. */
export function summarize(report, code) {
  const head =
    code === 0
      ? 'every link opened its address in the default browser, once'
      : code === 1
        ? 'a link did not open'
        : code === 4
          ? 'every link opened once, but the run left something behind'
          : 'could not test'
  const lines = [`## Windows link proof: ${head}`, '']
  if (report.elevated != null) lines.push(`MEW ran ${report.elevated ? 'elevated' : 'not elevated'}.`, '')
  for (const c of report.cases) {
    const n = c.counts ? ` (opener asked ${c.counts.calls}×, browser started ${c.counts.starts}×, the shell plugin’s ask refused ${c.counts.refusals}×)` : ''
    lines.push(`- ${c.opened ? 'opened once' : '**not opened once**'}: ${c.what} → ${c.url}${n}`)
    for (const r of c.reasons) lines.push(`  - ${r}`)
  }
  if (report.direct) lines.push(`- the opener asked directly (${report.direct.url}): ${report.direct.outcome}${report.direct.error ? ` (${report.direct.error})` : ''}, ${report.direct.opened ? 'opened' : 'not opened'}`)
  if (report.leftBehind) {
    lines.push('')
    if (!report.leftBehind.length) lines.push('The run put back everything it changed on the runner.')
    else for (const l of report.leftBehind) lines.push(`- **left behind**: ${l}`)
  }
  if (report.error) lines.push('', '```', report.error, '```')
  return lines.join('\n') + '\n'
}

/* ── the stand-ins ───────────────────────────────────────────────────────── */

/** A stand-in Ollama (OpenAI-compatible, streamed) on localhost:11434 that gives every turn REPLY. */
function standInModel(log) {
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
  }
  const chunk = (delta, finish) =>
    `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'llama3.2', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
  const server = createServer((req, res) => {
    log(`model: ${req.method} ${req.url}`)
    if (req.method === 'OPTIONS') return res.writeHead(204, cors).end()
    if (/chat\/completions/.test(req.url)) {
      req.resume()
      res.writeHead(200, { ...cors, 'content-type': 'text/event-stream' })
      return res.end(chunk({ role: 'assistant', content: REPLY }, null) + chunk({}, 'stop') + 'data: [DONE]\n\n')
    }
    res.writeHead(200, { ...cors, 'content-type': 'application/json' })
    res.end(JSON.stringify({ models: [{ name: 'llama3.2' }], data: [{ id: 'llama3.2' }] }))
  })
  return new Promise((ok, fail) => {
    server.once('error', fail)
    // '::' takes IPv4 too on Windows, so localhost answers whichever family it resolves to
    server.listen(11434, '::', () => ok(server))
  })
}

const reg = (...args) => spawnSync('reg', args, { encoding: 'utf8' })
/** Only a key reg says it cannot find counts as missing: one it could not read for another
    reason is treated as there, so the put-back never deletes a key the run did not make. */
const missing = (key) => {
  const q = reg('query', key)
  return q.status === 1 && /unable to find/i.test(q.stderr ?? '')
}

/** The stand-in default browser: this user's http and https handlers (and the ProgId the
    user's https choice names, if any) run a recorder that writes down the address it got. */
function standInBrowser(out, log, report) {
  const recorder = join(out, 'stand-in-browser.mjs')
  const record = join(out, 'stand-in-browser.jsonl')
  writeFileSync(
    recorder,
    "import { appendFileSync } from 'node:fs'\n" +
      'appendFileSync(process.argv[2], JSON.stringify({ at: Date.now(), args: process.argv.slice(3) }) + "\\n")\n'
  )
  writeFileSync(record, '')
  const command = `"${process.execPath}" "${recorder}" "${record}" "%1"`
  const choice = (scheme) => {
    const q = reg('query', `HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\${scheme}\\UserChoice`, '/v', 'ProgId')
    return /ProgId\s+REG_SZ\s+(\S+)/.exec(q.stdout ?? '')?.[1] ?? null
  }
  const before = {
    httpChoice: choice('http'),
    httpsChoice: choice('https'),
    httpsCommand: (reg('query', 'HKCR\\https\\shell\\open\\command', '/ve').stdout ?? '').trim(),
  }
  report.browser = before
  log(`default browser before: ${JSON.stringify(before)}`)
  const keys = new Set(['http', 'https', before.httpChoice, before.httpsChoice].filter(Boolean))
  // each key as it was, outside --out (the artifact): saved when it was there, else deleted later
  const saved = mkdtempSync(join(tmpdir(), 'link-proof-'))
  const undo = []
  for (const key of keys) {
    const base = `HKCU\\Software\\Classes\\${key}`
    const file = join(saved, `${key}.reg`)
    const was = !missing(base)
    const kept = was && reg('export', base, file, '/y').status === 0
    undo.push(() => {
      if (was && !kept) return `${base}: the stand-in browser is still set (its old value could not be saved)`
      reg('delete', base, '/f')
      if (kept && reg('import', file).status !== 0) return `${base}: deleted, and its old value could not be brought back`
      const now = reg('query', `${base}\\shell\\open\\command`, '/ve').stdout ?? ''
      return now.includes(basename(recorder)) ? `${base}: the stand-in browser is still set` : null
    })
    if (key === 'http' || key === 'https') {
      reg('add', base, '/ve', '/d', `URL:${key}`, '/f')
      reg('add', base, '/v', 'URL Protocol', '/d', '', '/f')
    }
    const r = reg('add', `${base}\\shell\\open\\command`, '/ve', '/d', command, '/f')
    log(`stand-in browser on ${key}: ${r.status === 0 ? 'set' : `not set (${(r.stderr ?? '').trim()})`}${was ? ` (over this user's own key, ${kept ? 'saved' : 'NOT saved'})` : ''}`)
  }
  const putBack = () => {
    const left = undo.map((u) => u())
    rmSync(saved, { recursive: true, force: true })
    return left
  }
  return { record, putBack }
}

/* ── the app ─────────────────────────────────────────────────────────────── */

const WEBVIEW2_ARGS = 'HKLM\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments'

/** The DevTools port for this exe: the machine policy when it can be set (an elevated run,
    which is the one that needs it), else the variable. `undo` takes the policy back out, with
    the keys on its path the run made, and names what it could not take out. */
function debugPort(opts, log) {
  const name = basename(opts.app)
  const args = `--remote-debugging-port=${opts.port}`
  // the outermost key on the policy's path that is not there yet: undo deletes from it down
  const path = WEBVIEW2_ARGS.split('\\')
  let made = null
  for (let i = 4; i <= path.length && !made; i++) if (missing(path.slice(0, i).join('\\'))) made = path.slice(0, i).join('\\')
  const r = reg('add', WEBVIEW2_ARGS, '/v', name, '/d', args, '/f')
  if (r.status === 0) {
    log(`DevTools port: machine policy ${WEBVIEW2_ARGS} "${name}" = ${args}${made ? ` (made ${made})` : ''}`)
    const undo = () => {
      if (made) reg('delete', made, '/f')
      else reg('delete', WEBVIEW2_ARGS, '/v', name, '/f')
      return reg('query', WEBVIEW2_ARGS, '/v', name).status === 0 ? `${WEBVIEW2_ARGS} "${name}": the DevTools port policy is still set` : null
    }
    return { env: {}, undo }
  }
  log(`DevTools port: WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS (the machine policy was not set: ${(r.stderr ?? r.error?.message ?? '').trim()})`)
  return { env: { WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: args }, undo: () => null }
}

function startApp(opts, out, log, extra) {
  const fd = openSync(join(out, 'app.log'), 'a')
  const env = { ...process.env, ...extra }
  const child = spawn(resolve(opts.app), [], { env, stdio: ['ignore', fd, fd], windowsHide: false })
  child.on('exit', (code) => log(`app exited: ${code}`))
  log(`app started: ${resolve(opts.app)} (pid ${child.pid})`)
  return child
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/** How long after a click's first start the proof waits for a second one before it counts. */
const SETTLE_MS = 3000

/** Until the app has exited, or `ms` pass. */
async function ended(child, ms) {
  if (child.exitCode !== null || child.signalCode !== null) return
  await Promise.race([new Promise((r) => child.once('exit', r)), sleep(ms)])
}

/** MEW's folders on this machine, read as the app finds them: its app data, roaming and local
    (named after the identifier in tauri.conf.json), and its backups in Documents\MEW. */
function mewFolders() {
  const { identifier } = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'))
  if (!identifier) throw new Error('tauri.conf.json names no identifier')
  const docs = (powershell("[Environment]::GetFolderPath('MyDocuments')").stdout ?? '').trim()
  return [process.env.APPDATA, process.env.LOCALAPPDATA].filter(Boolean).map((d) => join(d, identifier)).concat(docs ? [join(docs, 'MEW')] : [])
}

const existing = (dirs) => Object.fromEntries(dirs.map((d) => [d, existsSync(d)]))

/** Remove the folders the run made (the webview may hold its profile a moment after the app
    ends, so each is retried); names each one still there. */
function removeMade(before, log) {
  const made = madeByTheRun(before, existing(Object.keys(before)))
  const left = []
  for (const dir of made) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 })
    } catch (err) {
      log(`could not remove ${dir}: ${err.message}`)
    }
    if (existsSync(dir)) left.push(`${dir}: the run made it and it is still there`)
    else log(`removed ${dir} (the run made it)`)
  }
  return left
}

async function attach(opts, log, app) {
  const until = Date.now() + opts.timeout * 1000
  let last = ''
  while (Date.now() < until) {
    if (app.exitCode !== null) throw new Error(`the app exited (${app.exitCode}) before it gave a webview`)
    try {
      const list = await (await fetch(`http://127.0.0.1:${opts.port}/json/list`)).json()
      const page = list.find((t) => t.type === 'page' && /^https?:\/\/tauri\.localhost/.test(t.url))
      last = JSON.stringify(list.map((t) => `${t.type} ${t.url}`))
      if (page) {
        log(`webview: ${page.url}`)
        return await connect(page.webSocketDebuggerUrl)
      }
    } catch (err) {
      last = `${err?.message ?? err}${err?.cause?.code ? ` ${err.cause.code}` : ''}`
    }
    await sleep(500)
  }
  throw new Error(`the app never gave a webview on port ${opts.port} (${last})`)
}

function connect(url) {
  return new Promise((ok, fail) => {
    const ws = new WebSocket(url)
    let id = 0
    const pending = new Map()
    const listeners = []
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data)
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id)
        pending.delete(msg.id)
        if (msg.error) rej(new Error(`${msg.error.message} ${msg.error.data ?? ''}`))
        else res(msg.result)
      } else if (msg.method) for (const l of listeners) l(msg)
    }
    ws.onerror = () => fail(new Error(`no DevTools connection at ${url}`))
    ws.onopen = () =>
      ok({
        send: (method, params = {}) =>
          new Promise((res, rej) => {
            pending.set(++id, { res, rej })
            ws.send(JSON.stringify({ id, method, params }))
          }),
        on: (fn) => listeners.push(fn),
        close: () => ws.close(),
      })
  })
}

/** What the page logs and the IPC it sends, into the report. */
function watch(cdp, report) {
  const reqs = new Map()
  cdp.on(async (msg) => {
    const p = msg.params
    if (msg.method === 'Runtime.consoleAPICalled' && ['warning', 'error'].includes(p.type))
      report.console.push({ type: p.type, text: p.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 400) })
    else if (msg.method === 'Runtime.exceptionThrown') {
      // a rejected promise's reason: a string rides in `value`, an Error in `description`
      const ex = p.exceptionDetails?.exception
      report.console.push({
        type: 'exception',
        text: String(ex?.description ?? p.exceptionDetails?.text).slice(0, 400),
        reason: String(ex?.value ?? ex?.description ?? '').slice(0, 400),
      })
    }
    else if (msg.method === 'Network.requestWillBeSent' && /ipc\.localhost|^ipc:/.test(p.request.url)) {
      const entry = { url: decodeURIComponent(p.request.url), body: (p.request.postData ?? '').slice(0, 400) }
      reqs.set(p.requestId, entry)
      report.ipc.push(entry)
    } else if (msg.method === 'Network.responseReceived' && reqs.has(p.requestId)) reqs.get(p.requestId).status = p.response.status
    else if (msg.method === 'Network.loadingFinished' && reqs.has(p.requestId)) {
      const entry = reqs.get(p.requestId)
      try {
        entry.answer = (await cdp.send('Network.getResponseBody', { requestId: p.requestId })).body.slice(0, 400)
      } catch {
        /* a body the webview did not keep */
      }
    } else if (msg.method === 'Network.loadingFailed' && reqs.has(p.requestId)) reqs.get(p.requestId).failed = p.errorText
  })
  return Promise.all([cdp.send('Runtime.enable'), cdp.send('Network.enable'), cdp.send('Page.enable')])
}

async function evaluate(cdp, expression, { commandLine = false } = {}) {
  const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, includeCommandLineAPI: commandLine })
  if (r.exceptionDetails) throw new Error(`in the page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`)
  return r.result.value
}

async function waitFor(cdp, expression, what, seconds) {
  const until = Date.now() + seconds * 1000
  while (Date.now() < until) {
    if (await evaluate(cdp, expression).catch(() => false)) return
    await sleep(250)
  }
  throw new Error(`waited ${seconds}s for ${what}`)
}

/** Up, past the boot curtain and the first-run tour, with the chat box showing. */
async function boot(cdp, log, opts) {
  await waitFor(cdp, `!!document.querySelector('[aria-label="compose message to MEW"]') && !document.querySelector('[aria-label="MEW loading"]')`, 'the chat box', opts.timeout)
  // a first start shows the tour over the page; it comes a moment after the chat box
  await waitFor(cdp, `!!document.querySelector('.ob-scrim')`, 'the first-run tour', 10).catch(() => log('no first-run tour'))
  await skipTour(cdp, log)
  // under 860 px wide the chat column is folded behind its toggle
  const fold = await evaluate(cdp, CENTER_OF(`[...document.querySelectorAll('.main-chat-toggle')].find((b) => getComputedStyle(b).display !== 'none' && b.getAttribute('aria-expanded') === 'false')`))
  if (fold) {
    log('chat column folded: opening it')
    await click(cdp, fold)
  }
}

/** The first-run tour's "Skip all", when the tour shows (its scrim takes every click). */
async function skipTour(cdp, log) {
  const skip = await evaluate(cdp, CENTER_OF(`[...document.querySelectorAll('.ob-scrim button')].find((b) => /skip all/i.test(b.textContent + ' ' + (b.getAttribute('aria-label') ?? '')))`))
  if (!skip) return
  log('first-run tour: Skip all')
  await click(cdp, skip)
  await waitFor(cdp, `!document.querySelector('.ob-scrim')`, 'the tour to close', 15)
}

async function devtoolsAnswers(port) {
  try {
    return (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) })).ok
  } catch {
    return false
  }
}

async function ask(cdp, log) {
  await skipTour(cdp, log)
  const box = await evaluate(cdp, CENTER_OF(`document.querySelector('[aria-label="compose message to MEW"]')`))
  await click(cdp, box)
  await cdp.send('Input.insertText', { text: QUESTION })
  const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...enter, text: '\r' })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...enter })
  log(`asked: ${QUESTION}`)
  await waitFor(cdp, `!!${inReply(CASES[0].opens)}`, 'the sources chip in the reply’s row', 60)
  log('the reply and its sources chip are in')
}

/** An expression that scrolls the element into view and answers its centre (or null). */
const CENTER_OF = (find) => `(() => {
  const el = ${find}
  if (!el) return null
  el.scrollIntoView({ block: 'center' })
  const r = el.getBoundingClientRect()
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, href: el.href ?? null, target: el.getAttribute('target') }
})()`

/** The reply's own row: the chat row that carries the reply's link. */
const REPLY_ROW = `[...document.querySelectorAll('[role="log"] [data-msg]')].find((row) => [...row.querySelectorAll('a.md-link')].some((a) => a.textContent.includes(${JSON.stringify(REPLY_LINK.title)})))`

/** An expression for the first element in the reply's row that matches `selector` (and holds
    `text`, when given), or null. */
const inReply = (selector, text) =>
  `([...((${REPLY_ROW})?.querySelectorAll(${JSON.stringify(selector)}) ?? [])].find((el) => ${text == null ? 'true' : `el.textContent.includes(${JSON.stringify(text)})`}) ?? null)`

/** In the page: an element said short, for a log line (its tag, classes, name or text, and the
    chat row it sits in). */
function describeElement(el) {
  if (!el) return 'nothing'
  const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : ''
  const words = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 48)
  const row = el.closest('[data-msg]')
  const inRow = row && row !== el ? ` in the row ${row.className ? '.' + row.className.trim().split(/\s+/)[0] + ' ' : ''}"${row.getAttribute('aria-label') ?? ''}"` : ''
  return `${el.tagName.toLowerCase()}${cls}${words ? ` "${words}"` : ''}${inRow}`
}

/** An expression that answers the element's centre and box, what is under that point and
    whether that is the element (or null when there is no element). With `intoView`, it scrolls
    the element to the centre of the chat first. */
const BOX_OF = (find, intoView = false) => `(() => {
  const describe = ${describeElement}
  const el = ${find}
  if (!el) return null
  ${intoView ? "el.scrollIntoView({ block: 'center' })" : ''}
  const r = el.getBoundingClientRect()
  const x = r.left + r.width / 2
  const y = r.top + r.height / 2
  const under = document.elementFromPoint(x, y)
  return { x, y, width: r.width, height: r.height, href: el.href ?? null, target: el.getAttribute('target'), under: describe(under), hit: !!under && (under === el || el.contains(under)) }
})()`

/** What the chat looks like now: its rows, the last row, the log's height and the scroll. */
const CHAT_NOW = `(() => {
  const rows = document.querySelectorAll('[role="log"] [data-msg]')
  const log = document.querySelector('[role="log"]')
  const view = document.querySelector('.session-scroll')
  return { rows: rows.length, last: rows.length ? rows[rows.length - 1].getAttribute('data-msg') : null, height: log ? log.scrollHeight : 0, top: view ? Math.round(view.scrollTop) : 0 }
})()`

/** Wait until the chat has settled: no new row, the same height and no scroll for QUIET_MS. */
async function settle(cdp, log, name) {
  const from = Date.now()
  const samples = []
  while (Date.now() - from < SETTLE_SECONDS * 1000) {
    samples.push({ t: Date.now(), ...(await evaluate(cdp, CHAT_NOW)) })
    if (stillFor(samples) >= QUIET_MS) {
      const now = samples[samples.length - 1]
      log(`${name}: the chat settled (${now.rows} rows, height ${now.height}, scroll ${now.top}, still for ${QUIET_MS / 1000}s) after ${((Date.now() - from) / 1000).toFixed(1)}s`)
      return now
    }
    await sleep(200)
  }
  const changes = samples.filter((s, i) => i > 0 && stillFor(samples.slice(0, i + 1)) === 0).slice(-3)
  throw new Error(
    `waited ${SETTLE_SECONDS}s for the chat to settle (no new row and no scroll for ${QUIET_MS / 1000}s); its last changes: ${JSON.stringify(changes.map(({ t, ...rest }) => ({ at: `${((t - from) / 1000).toFixed(1)}s`, ...rest })))}`
  )
}

/** Press on an element the way a person does, once it holds still: scroll it to the centre,
    wait until its box reads the same twice in a row, move the pointer there, then read its box
    again right before the press and press at that centre. Answers the box it pressed (with what
    was under the pointer), or null when the element is not there. */
async function press(cdp, find) {
  let box = await evaluate(cdp, BOX_OF(find, true))
  if (!box) return null
  for (let i = 0; i < 20; i++) {
    await sleep(150)
    const again = await evaluate(cdp, BOX_OF(find))
    if (!again) return null
    const still = again.x === box.x && again.y === box.y
    box = again
    if (still) break
  }
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y })
  const at = await evaluate(cdp, BOX_OF(find))
  if (!at) return null
  const where = { x: at.x, y: at.y, button: 'left', clickCount: 1 }
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', buttons: 1, ...where })
  await sleep(60)
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', buttons: 0, ...where })
  return { ...at, moved: at.x !== box.x || at.y !== box.y }
}

/** Open the sources chip in the reply's row and say what the press came to: where it pressed,
    what was under the pointer then and after, the click's path at the window, the chip's
    aria-expanded and whether its list shows. */
async function openChip(cdp, log, c) {
  const chipAt = inReply(c.opens)
  const stateNow = (x, y) =>
    evaluate(
      cdp,
      `(() => {
        const describe = ${describeElement}
        const chip = ${chipAt}
        return { expanded: chip ? chip.getAttribute('aria-expanded') : null, list: !!(${REPLY_ROW})?.querySelector(':scope > .sources .src-list'), underAfter: ${x == null ? 'null' : `describe(document.elementFromPoint(${x}, ${y}))`} }
      })()`
    )
  const was = await stateNow()
  if (was.expanded === 'true' && was.list) {
    log(`${c.name}: the sources chip is already open`)
    return { pressed: false, ...was, x: 0, y: 0, under: 'not pressed', hit: true }
  }
  await evaluate(cdp, 'window.__linkProof.trace.length = 0')
  const at = await press(cdp, chipAt)
  if (!at) return { pressed: false, expanded: null, list: false }
  log(`${c.name}: pressed the sources chip at ${Math.round(at.x)},${Math.round(at.y)} (under the pointer: ${at.under}${at.moved ? '; it moved after the pointer came, so the press followed it' : ''})`)
  const until = Date.now() + 2000
  let now = await stateNow(at.x, at.y)
  while (!(now.expanded === 'true' && now.list) && Date.now() < until) {
    await sleep(100)
    now = await stateNow(at.x, at.y)
  }
  const trace = await evaluate(cdp, 'JSON.parse(JSON.stringify(window.__linkProof.trace))')
  log(`${c.name}: after the press the chip says aria-expanded=${now.expanded}, the list ${now.list ? 'shows' : 'does not show'}; under the pointer now: ${now.underAfter}; the click at the window: ${JSON.stringify(trace.map((t) => `${t.phase} on ${t.on}${t.cls ? '.' + t.cls : ''}`))}`)
  return { pressed: true, ...at, ...now, trace }
}

async function click(cdp, { x, y }) {
  const at = { x, y, button: 'left', clickCount: 1 }
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', buttons: 1, ...at })
  await sleep(60)
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', buttons: 0, ...at })
}

/** Facts about the shell, read in the page (with DevTools' getEventListeners). */
const FACTS = `(() => ({
  origin: location.origin,
  shell: '__TAURI_INTERNALS__' in window,
  globals: Object.keys(window.__TAURI__ ?? {}).sort(),
  openUrl: typeof window.__TAURI__?.opener?.openUrl,
  clickListeners: (getEventListeners(window).click ?? []).map((l) => ({ capture: l.useCapture, source: String(l.listener).slice(0, 160) })),
}))()`

/** The window-level trace and the openUrl record. The capture listener on window runs before
    anything else; the bubbling one is added after MEW's hook (already in at boot), so it runs
    after it and reads whether the click was handled. openUrl keeps its own behaviour. */
const INSTRUMENT = `(() => {
  const proof = (window.__linkProof = { trace: [], calls: [] })
  const linkOf = (e) => e.composedPath().find((n) => n && n.nodeName === 'A')
  const note = (phase) => (e) => {
    const a = linkOf(e)
    proof.trace.push({ phase, trusted: e.isTrusted, handled: e.defaultPrevented, link: a ? a.href : null, target: a ? a.getAttribute('target') : null, on: e.target && e.target.nodeName, cls: e.target && typeof e.target.className === 'string' ? e.target.className : null })
  }
  window.addEventListener('click', note('capture'), true)
  window.addEventListener('click', note('after'))
  document.addEventListener('securitypolicyviolation', (e) => proof.trace.push({ phase: 'csp', on: e.effectiveDirective + ' ' + e.blockedURI }))
  const opener = window.__TAURI__ && window.__TAURI__.opener
  if (opener && typeof opener.openUrl === 'function') {
    const real = opener.openUrl
    opener.openUrl = function (url, ...rest) {
      const call = { url: String(url), outcome: 'pending' }
      proof.calls.push(call)
      return Promise.resolve(real.call(this, url, ...rest)).then(
        (v) => { call.outcome = 'resolved'; return v },
        (e) => { call.outcome = 'rejected'; call.error = String((e && e.message) || e); throw e }
      )
    }
  }
  return true
})()`

/* ── Windows ─────────────────────────────────────────────────────────────── */

function powershell(script) {
  return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
}

/** Whether the process runs elevated, read from its own token (TokenElevation); null when
    Windows does not say. */
function elevated(pid) {
  const r = powershell(
    `Add-Type @'\nusing System; using System.Runtime.InteropServices;\n` +
      `public static class ProofToken {\n` +
      `  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint a, bool i, uint p);\n` +
      `  [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr h, uint a, out IntPtr t);\n` +
      `  [DllImport("advapi32.dll")] static extern bool GetTokenInformation(IntPtr t, int c, out int v, int l, out int r);\n` +
      `  public static int Elevated(uint pid) { IntPtr h = OpenProcess(0x1000, false, pid); IntPtr t; int v, r;\n` +
      `    if (h == IntPtr.Zero || !OpenProcessToken(h, 0x8, out t)) return -1;\n` +
      `    return GetTokenInformation(t, 20, out v, 4, out r) ? v : -1; } }\n'@\n` +
      `[ProofToken]::Elevated(${Number(pid)})`
  )
  const v = Number((r.stdout ?? '').trim())
  return v === 1 ? true : v === 0 ? false : null
}

function processes() {
  const r = powershell('Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress')
  try {
    return [].concat(JSON.parse(r.stdout || '[]')).filter(Boolean)
  } catch {
    return []
  }
}

const fresh = (before, after) => {
  const had = new Set(before.map((p) => p.ProcessId))
  return after.filter((p) => !had.has(p.ProcessId)).map((p) => ({ name: p.Name, command: (p.CommandLine ?? '').slice(0, 300) }))
}

/** The addresses opened since `before`, once `url` is among them or about 15 s pass. The
    recorder's file is read first; the process list (slower) only when it lacks `url`. */
async function waitOpened(record, before, urls, url) {
  let opened = []
  for (let i = 0; i < 10; i++) {
    await sleep(1000)
    opened = openedAddresses(readFileSync(record, 'utf8'), [], urls)
    if (opened.includes(url)) break
    const started = fresh(before, processes()).map((p) => ({ CommandLine: p.command }))
    opened = openedAddresses(readFileSync(record, 'utf8'), started, urls)
    if (opened.includes(url)) break
  }
  return opened
}

async function shoot(cdp, out, name) {
  const file = join(out, `webview-${name}.png`)
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(file, Buffer.from(data, 'base64'))
  screen(join(out, `screen-${name}.png`))
  return file
}

function screen(file) {
  powershell(
    `Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [System.Windows.Forms.SystemInformation]::VirtualScreen; ` +
      `$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height; $g = [System.Drawing.Graphics]::FromImage($bmp); ` +
      `$g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size); $bmp.Save('${file.replace(/'/g, "''")}', 'Png')`
  )
}

/* Last, so every declaration above is in place before the run starts: a top-level await
   above them would reach one still in its temporal dead zone. */
const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const code = await main(process.argv.slice(2)).catch((err) => {
    console.error(`windows-link-proof: could not test: ${err?.stack ?? err}`)
    return 3
  })
  process.exit(code)
}
