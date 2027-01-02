// The Windows link proof's pure parts: what a click came to, the addresses the stand-in browser
// was started with, and every landmark it relies on still being in the app's source. The proof
// itself runs on the dry-run's Windows leg (desktop.yml) against the built app.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { CASES, chipMiss, judgeCase, LANDMARKS, madeByTheRun, openedAddresses, QUIET_MS, REPLY, shellRefusals, SOURCE, stillFor, startsWith, summarize } from '../windows-link-proof.mjs'

const url = SOURCE.url
const capture = (link = url) => ({ phase: 'capture', trusted: true, handled: false, link })
const after = (handled) => ({ phase: 'after', trusted: true, handled, link: url })

const once = { trace: [capture(), after(true)], calls: [{ url, outcome: 'resolved' }], opened: [url], starts: 1, refusals: 1 }

test('a click that opened its address once passes, with no reasons', () => {
  const v = judgeCase({ url, ...once })
  assert.deepEqual(v, { url, opened: true, counts: { calls: 1, starts: 1, refusals: 1 }, reasons: [] })
})

test('each way a click can come to nothing is named', () => {
  const cases = [
    [{ trace: [] }, /never reached the page/],
    [{ trace: [capture('https://example.org/')] }, /not on the link/],
    [{ trace: [capture()] }, /stopped before it bubbled back to the window/],
    [{ trace: [capture(), after(false)] }, /nothing handled the click/],
    [{ trace: [capture(), after(true)] }, /never asked for this address/],
    [{ trace: [capture(), after(true)], calls: [{ url, outcome: 'rejected', error: 'not allowed' }] }, /the opener refused: not allowed/],
    [{ trace: [capture(), after(true)], calls: [{ url, outcome: 'resolved' }] }, /did not start the default browser/],
    [{ ...once, calls: [{ url, outcome: 'resolved' }, { url, outcome: 'resolved' }] }, /the opener was asked 2 times for this address/],
    [{ ...once, starts: 2 }, /Windows started the default browser 2 times with this address/],
    [{ ...once, starts: 0 }, /no start with this address, so once cannot be counted/],
    [{ ...once, refusals: 0 }, /shell plugin’s own ask \(shell\.open\) was not seen refused/],
    [{ ...once, refusals: 2 }, /shell plugin’s own ask was refused 2 times/],
  ]
  for (const [seen, reason] of cases) {
    const v = judgeCase({ url, ...seen })
    assert.equal(v.opened, false)
    assert.ok(v.reasons.some((r) => reason.test(r)), `${reason} in ${JSON.stringify(v.reasons)}`)
  }
})

test('a click passes only when it opened once: one call, one start, one refused shell ask', () => {
  assert.equal(judgeCase({ url, ...once }).opened, true)
  assert.equal(judgeCase({ url, opened: [url] }).opened, false) // a start alone says nothing of once
  assert.equal(judgeCase({ url, ...once, opened: ['https://example.org/other'] }).opened, false)
  assert.equal(judgeCase({ url, ...once, calls: [{ url: 'https://example.org/other', outcome: 'resolved' }, { url, outcome: 'resolved' }] }).opened, true) // another address's call is not this one's
})

test('the starts are counted line by line, a torn line not one', () => {
  const line = (args) => JSON.stringify({ at: 1, args })
  const text = [line([url]), line(['https://example.org/other']), line([url]), '{"at":2,"ar', ''].join('\n')
  assert.equal(startsWith(text, url), 2)
  assert.equal(startsWith(text, 'https://example.org/other'), 1)
  assert.equal(startsWith('', url), 0)
})

test('the shell plugin’s refused asks are read from the page’s exceptions by their reason', () => {
  const refused = { type: 'exception', text: 'Uncaught (in promise)', reason: 'shell.open not allowed. Permissions associated with this command: shell:allow-open, shell:default' }
  assert.equal(shellRefusals([refused, { type: 'exception', text: 'Uncaught (in promise)', reason: 'other' }, { type: 'warning', text: 'shell.open not allowed' }]), 1)
  assert.equal(shellRefusals([refused, refused]), 2)
  assert.equal(shellRefusals([]), 0)
})

test('the refusal as a release build words it, the one the proof meets, is read too', () => {
  /* the built exe's console in desktop run 53266292455: one per click (tauri webview/mod.rs
     rejects with this outside debug builds) */
  const refused = { type: 'exception', text: 'Uncaught (in promise)', reason: 'Command plugin:shell|open not allowed by ACL' }
  assert.equal(shellRefusals([refused]), 1)
  assert.equal(shellRefusals([refused, refused]), 2)
  assert.equal(shellRefusals([{ type: 'exception', text: 'Uncaught (in promise)', reason: 'Command plugin:opener|open_url not allowed by ACL' }]), 0)
})

test('openedAddresses reads the recorder’s lines and the new processes, and skips a torn line', () => {
  const text = `${JSON.stringify({ at: 1, args: [url] })}\n{"at":2,"ar\n`
  const procs = [{ CommandLine: '"msedge.exe" --single-argument https://example.org/mew-link-proof/reply' }, { CommandLine: null }]
  assert.deepEqual(openedAddresses(text, procs, [url, 'https://example.org/mew-link-proof/reply']), [url, 'https://example.org/mew-link-proof/reply'])
  assert.deepEqual(openedAddresses('', [], [url]), [])
})

test('the stand-in reply names the paper and carries the reply link the proof clicks', () => {
  assert.match(REPLY, /\bLeroy\b[^\n]{0,24}?\b2009\b/) // what evidenceCited looks for
  for (const c of CASES) assert.ok(c.name === 'source' || REPLY.includes(`](${c.url})`), c.name)
})

test('the summary says what opened and why not', () => {
  const s = summarize({ cases: [{ what: 'a link', url, opened: false, reasons: ['the opener refused: x'] }], direct: null }, 1)
  assert.match(s, /a link did not open/)
  assert.match(s, /the opener refused: x/)
})

test('the run removes only the folders it made, never one that was there before it', () => {
  const before = { made: false, had: true, untouched: false }
  const after = { made: true, had: true, untouched: false, unread: true }
  assert.deepEqual(madeByTheRun(before, after), ['made'])
  assert.deepEqual(madeByTheRun({}, { unread: true }), [])
})

test('the summary says whether the run put back what it changed', () => {
  const cases = [{ what: 'a link', url, opened: true, counts: { calls: 1, starts: 1, refusals: 1 }, reasons: [] }]
  const clean = summarize({ cases, direct: null, leftBehind: [] }, 0)
  assert.match(clean, /every link opened its address in the default browser, once/)
  assert.match(clean, /opened once: a link → .*\(opener asked 1×, browser started 1×, the shell plugin’s ask refused 1×\)/)
  assert.match(clean, /put back everything it changed/)
  const left = summarize({ cases, direct: null, leftBehind: ['HKCU\\Software\\Classes\\https: the stand-in browser is still set'] }, 4)
  assert.match(left, /every link opened once, but the run left something behind/)
  assert.match(left, /\*\*left behind\*\*: HKCU\\Software\\Classes\\https: the stand-in browser is still set/)
  assert.doesNotMatch(left, /put back everything/)
})

test('every landmark the proof relies on is still in the app source', () => {
  for (const { needle, file, why } of LANDMARKS) {
    const text = readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8')
    assert.ok(text.includes(needle), `${file} no longer has ${needle} (${why})`)
  }
})

// the chat settles before the clicks, and a press on the sources chip that opens nothing names
// what it met (a red run pressed the chip while a row was landing and said only "not on the page")

const sample = (t, over = {}) => ({ t, rows: 4, last: 'm4', height: 900, top: 300, ...over })

test('the chat holds still from the first of the latest samples that read alike', () => {
  assert.equal(stillFor([]), 0)
  assert.equal(stillFor([sample(0)]), 0)
  assert.equal(stillFor([sample(0), sample(200), sample(400)]), 400)
  // a new row, the log growing, a scroll, a row replaced at the end: each starts the quiet again
  assert.equal(stillFor([sample(0), sample(200, { rows: 5, last: 'm5' }), sample(400, { rows: 5, last: 'm5' })]), 200)
  assert.equal(stillFor([sample(0), sample(200), sample(400, { height: 1020 })]), 0)
  assert.equal(stillFor([sample(0), sample(200, { top: 420 }), sample(400, { top: 420 }), sample(600, { top: 420 })]), 400)
  assert.equal(stillFor([sample(0), sample(200, { last: 'm9' })]), 0)
})

test('the quiet outlasts the app’s engine tick, so a row a tick posts lands before the clicks', () => {
  const app = readFileSync(new URL('../../../app/src/App.tsx', import.meta.url), 'utf8')
  const tick = Number(/const TICK_MS = ([\d_]+)/.exec(app)?.[1].replace(/_/g, ''))
  assert.ok(tick > 0, 'App.tsx still names its tick TICK_MS')
  assert.ok(QUIET_MS > tick, `the quiet (${QUIET_MS} ms) is longer than one tick (${tick} ms)`)
})

const chip = { x: 680, y: 486, under: 'button.src-chip "sources · 1"', hit: true, expanded: 'true', list: true }

test('a press that opened the list has no miss', () => {
  assert.equal(chipMiss(chip), null)
})

test('a press that did not open the list says so, with what was under the pointer', () => {
  const closed = chipMiss({ ...chip, expanded: 'false', list: false })
  assert.match(closed, /^the click did not open the list: /)
  assert.match(closed, /aria-expanded=false/)
  assert.match(closed, /under the pointer at 680,486 was the chip \(button\.src-chip "sources · 1"\)/)
  const elsewhere = chipMiss({ ...chip, hit: false, under: 'div.tui-nudge "you\'ve been blocking"', expanded: 'false', list: false })
  assert.match(elsewhere, /^the click did not open the list: /)
  assert.match(elsewhere, /under the pointer at 680,486 was div\.tui-nudge "you've been blocking", not the chip/)
  assert.match(chipMiss({ ...chip, list: false }), /the chip says aria-expanded=true, but no list shows/)
  assert.match(chipMiss({ ...chip, expanded: null, list: false }), /the reply’s row has no sources chip after the press/)
})

test('the summary of a missed chip says the click did not open the list, not that the source is missing', () => {
  const miss = chipMiss({ ...chip, expanded: 'false', list: false })
  const s = summarize({ cases: [{ what: CASES[0].what, url, opened: false, reasons: [miss] }], direct: null }, 1)
  assert.match(s, /the click did not open the list/)
  assert.doesNotMatch(s, /not on the page/)
})

test('each case finds what it presses inside the reply’s own row', () => {
  const source = CASES.find((c) => c.name === 'source')
  assert.equal(source.opens, ':scope > .sources > .src-chip')
  assert.equal(source.selector, ':scope > .sources .src-list a.md-link')
  for (const c of CASES) assert.doesNotMatch(c.selector, /\[data-msg\]/, `${c.name} looks in the reply’s row, not across the log`)
})
