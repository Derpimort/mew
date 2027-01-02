// The Windows link proof's pure parts: what a click came to, the addresses the stand-in browser
// was started with, and every landmark it relies on still being in the app's source. The proof
// itself runs on the dry-run's Windows leg (desktop.yml) against the built app.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { CASES, judgeCase, LANDMARKS, madeByTheRun, openedAddresses, REPLY, shellRefusals, SOURCE, startsWith, summarize } from '../windows-link-proof.mjs'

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
