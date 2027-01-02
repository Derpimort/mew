/* Task 311 (review m3): the working line on a real research turn, in the built app.
   A stand-in Anthropic wire (no real key exists) answers the turn from inside the
   page: its fetch for the Messages API returns a stream that sends each step after
   a pause, so each state stays up long enough to be seen. The turn writes a
   preamble, searches (a key glued into its query), gets two pages back, then
   streams its answer. In the real page:
   - the row comes back under the preamble with the query, and the key stays off;
   - then the count;
   - then "writing the answer…" while the answer streams;
   - the row is gone when the turn ends;
   - no line is a chat message. */

import { test, expect, type Page } from '@playwright/test'
import { boot } from './helpers'
import {
  citedText,
  finish,
  start,
  streamedSearch,
  type Ev,
} from '../src/adapters/model/__tests__/anthropicSse'
import { KEY, KEY_PIECE } from '../src/adapters/model/__tests__/keyShapes'

const PREAMBLE = 'Let me look that up.'
const QUERY = `focus block length studies key="${KEY}"`
const HITS = [
  { url: 'https://research.example/focus-blocks', title: 'Focus block length' },
  { url: 'https://research.example/breaks', title: 'Breaks between blocks' },
]
const ANSWER =
  'Most studies find attention holds for about an hour, so a short break between blocks helps.'
const SEARCHING = 'searching: focus block length studies…'
const READING = 'reading what came back · 2 pages…'
const WRITING = 'writing the answer…'

const sse = (events: Ev[]) =>
  events.map((e) => `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`).join('')

/** The turn's stream, as [text, pause before it in ms]: each research step
    waits long enough to be seen, and the answer streams a word at a time. */
function pacedTurn(): [string, number][] {
  const search = streamedSearch(1, 'srvtoolu_1', QUERY, HITS)
  const words = ANSWER.split(/(?<= )/)
  return [
    [sse([start(), ...citedText(0, PREAMBLE, [])]), 0],
    [sse(search.slice(0, 3)), 900],
    [sse(search.slice(3)), 1200],
    [
      sse([{ type: 'content_block_start', index: 3, content_block: { type: 'text', text: '' } }]),
      1200,
    ],
    ...words.map((text): [string, number] => [
      sse([{ type: 'content_block_delta', index: 3, delta: { type: 'text_delta', text } }]),
      120,
    ]),
    [sse([{ type: 'content_block_stop', index: 3 }, ...finish('end_turn')]), 600],
  ]
}

/** The stand-in wire, in the page: the first Messages request gets the paced
    turn; any later one a one-line reply. */
async function pacedAnthropic(page: Page) {
  const later = sse([start(), ...citedText(0, 'Ok.', []), ...finish('end_turn')])
  await page.addInitScript(
    ({ turn, later }: { turn: [string, number][]; later: string }) => {
      const real = window.fetch.bind(window)
      let first = true
      window.fetch = async (input, init) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (!url.startsWith('https://api.anthropic.com/')) return real(input, init)
        if (!/\/v1\/messages/.test(url))
          return new Response(JSON.stringify({ data: [] }), {
            headers: { 'content-type': 'application/json' },
          })
        const chunks: [string, number][] = first ? turn : [[later, 0]]
        first = false
        const enc = new TextEncoder()
        const body = new ReadableStream({
          async start(controller) {
            for (const [text, wait] of chunks) {
              await new Promise((resolve) => setTimeout(resolve, wait))
              controller.enqueue(enc.encode(text))
            }
            controller.close()
          },
        })
        return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
      }
    },
    { turn: pacedTurn(), later }
  )
}

test('a research turn: the row under the preamble, the query, the count, then writing, then gone', async ({
  page,
}) => {
  await pacedAnthropic(page)
  await boot(page)
  await page.evaluate(() =>
    window.__mewConfigure?.({
      modelLocation: 'remote',
      remoteProvider: 'anthropic',
      modelAccess: 'key',
      anthropicKey: 'stand-in-key',
      anthropicModel: 'claude-sonnet-5',
      webResearch: 'on',
    })
  )
  /* every state the chat shows while the turn runs: the row's line (or none),
     and whether the preamble and the answer's first words are on screen */
  await page.evaluate(
    ({ pre, first }) => {
      const seen: { row: string | null; pre: boolean; answer: boolean }[] = []
      const note = () => {
        const log = document.querySelector('.session-scroll')?.textContent ?? ''
        const row = document.querySelector('.mew-thinking')
        const state = {
          row: row ? (row.querySelector('.working')?.textContent ?? '') : null,
          pre: log.includes(pre),
          answer: log.includes(first),
        }
        const last = seen.at(-1)
        if (!last || JSON.stringify(last) !== JSON.stringify(state)) seen.push(state)
      }
      new MutationObserver(note).observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
      })
      ;(window as unknown as { __rowSeen: typeof seen }).__rowSeen = seen
    },
    { pre: PREAMBLE, first: 'Most studies' }
  )

  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill('how long should a focus block be?')
  await box.press('Enter')

  const row = page.locator('.mew-thinking')
  const line = row.locator('.working')
  /* the row comes back under the preamble, with the query and no key */
  await expect(page.locator('.session-scroll')).toContainText(PREAMBLE)
  await expect(line).toHaveText(SEARCHING)
  await expect(line).toHaveText(READING)
  await expect(line).toHaveText(WRITING)
  await expect(page.locator('.session-scroll')).toContainText('Most studies')
  /* the turn's end takes the row down */
  await expect(page.locator('.session-scroll')).toContainText('between blocks helps.')
  await expect(row).toHaveCount(0)

  const seen = await page.evaluate(
    () =>
      (window as unknown as { __rowSeen: { row: string | null; pre: boolean; answer: boolean }[] })
        .__rowSeen
  )
  const at = (label: string) => seen.findIndex((s) => s.row === label)
  expect(at(SEARCHING), JSON.stringify(seen)).toBeGreaterThan(-1)
  expect(seen[at(SEARCHING)].pre, 'the query shows under the preamble').toBe(true)
  expect(at(READING)).toBeGreaterThan(at(SEARCHING))
  expect(at(WRITING)).toBeGreaterThan(at(READING))
  expect(
    seen.some((s) => s.row === WRITING && s.answer),
    'the row says "writing the answer…" while the answer streams'
  ).toBe(true)
  expect(JSON.stringify(seen)).not.toContain(KEY_PIECE)

  /* no line is a chat message */
  const chat = await page.locator('.session-scroll [data-msg]').allTextContents()
  for (const text of chat)
    for (const words of ['searching:', 'reading what came back', 'writing the answer'])
      expect(text).not.toContain(words)
})
