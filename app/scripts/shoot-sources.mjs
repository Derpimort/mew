/* The sources under a reply: one tinted chip, "sources · N", that opens in place
   into a list of links, each with its site and a short preview.

   Keyless, against the built preview. A research question the evidence table
   answers pins its paper (with the paper's finding as the preview); then a
   seeded reply carries five sources of every kind a chat can hold: a titled
   page with the words the search cited, a page the search sent with no title,
   a paper, an address that is not a web page (a restored backup can carry
   one), and a plain titled page. The proof checks:
   - the chip and its count, closed by default, with its name for a screen reader;
   - keyboard: Tab reaches the chip, Enter opens, Escape from a link inside
     closes and hands focus back to the chip, Space opens, Escape closes;
   - every row shows a title, every web row its site, no row is a bare host,
     only web addresses are links, the preview shows where there is one;
   - the open list fits its column, no row cut, at 1280 wide, at the narrowest
     desktop window (520 wide, the chat open) in the Week and in Focus, and in
     a 320-wide browser window, where the chat column is at its floor;
   - carbon and white, closed and open.
   Writes to shots/latest (shotsDir), so a run leaves the tracked canon as it is.
   Usage: node scripts/shoot-sources.mjs [baseUrl]  (default http://localhost:5199) */

import path from 'node:path'
import { configure } from './lib/configure.mjs'
import {
  assertBuild,
  baseUrl,
  boot,
  checks,
  launch,
  say,
  shot,
  shotsDir,
  until,
} from './lib/harness.mjs'

const base = baseUrl()
await assertBuild(base)
const out = shotsDir()
const { browser, page, pageErrors } = await launch()
const { check, finish } = checks()

const SEEDED = [
  {
    url: 'https://www.example.org/studies/walks-and-mood',
    title: 'Short walks and mood across a working day',
    preview:
      'A ten-minute walk between tasks lifted mood and attention for the hour that followed, in a two-week diary study.',
  },
  { url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6534416/' },
  {
    url: 'https://doi.org/10.1016/j.obhdp.2009.04.002',
    title: 'Leroy, 2009',
    preview:
      'Finishing a task before you switch keeps your full attention for the next one; switching mid-task leaves part of it behind.',
  },
  { url: 'file:///restored/notes.txt', title: 'A note from a restored backup' },
  { url: 'https://research.example.com/focus', title: 'Focus and breaks: a review' },
]
const REPLY = 'Short breaks between focus blocks help most people; here is what I drew on.'

const lastChip = () => page.locator('.sources .src-chip').last()
const lastList = () => page.locator('.sources .src-list').last()
const expanded = async () => (await lastChip().getAttribute('aria-expanded')) === 'true'
const chipFocused = () => lastChip().evaluate((el) => el === document.activeElement)
/* a shot shows the chip at rest: no focus ring, no hover tint, the chip and its
   list at the top of the log */
const still = async (file) => {
  await page.evaluate(() => document.activeElement?.blur?.())
  await page.mouse.move(1, 1)
  await page
    .locator('.sources')
    .last()
    .evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await shot(page, path.join(out, file))
}

/* every row of the open list: its title, site, preview, link, and whether any
   part of it is cut or outside the chat column */
const rows = () =>
  lastList().evaluate((list) => {
    const col = list.closest('.right-col')?.getBoundingClientRect()
    const box = list.getBoundingClientRect()
    /* the lowest contrast of any text in the list on the list's own surface */
    const rgb = (c) => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number)
    const lum = (c) => {
      const [r, g, b] = rgb(c).map((v) => {
        v /= 255
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const bg = lum(getComputedStyle(list).backgroundColor)
    const ratios = [...list.querySelectorAll('.src-title, .src-site, .src-preview')].map((el) => {
      const fg = lum(getComputedStyle(el).color)
      return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)
    })
    return {
      contrast: Math.round(Math.min(...ratios) * 100) / 100,
      inColumn: !!col && box.left >= col.left - 0.5 && box.right <= col.right + 0.5,
      listWidth: Math.round(box.width),
      colWidth: col ? Math.round(col.width) : 0,
      rows: [...list.querySelectorAll('.src-row')].map((row) => {
        const r = row.getBoundingClientRect()
        const parts = [...row.children]
        return {
          title: row.querySelector('.src-title')?.textContent ?? '',
          link: row.querySelector('a.src-title')?.getAttribute('href') ?? null,
          site: row.querySelector('.src-site')?.textContent ?? '',
          preview: row.querySelector('.src-preview')?.textContent ?? '',
          uncut:
            row.scrollWidth <= row.clientWidth + 1 &&
            parts.every((p) => {
              const b = p.getBoundingClientRect()
              return b.left >= r.left - 0.5 && b.right <= r.right + 0.5
            }),
        }
      }),
    }
  })

const checkOpenList = async (where) => {
  const got = await rows()
  check(
    got.rows.length === SEEDED.length,
    `${where}: the open list shows all ${SEEDED.length} sources`
  )
  check(
    got.inColumn,
    `${where}: the list sits inside the chat column (${got.listWidth} of ${got.colWidth} px)`
  )
  check(
    got.rows.every((r) => r.uncut),
    `${where}: no row is cut or spills out of the list`
  )
  check(
    got.contrast >= 4.5,
    `${where}: every line in the list reads at ${got.contrast}:1 (4.5 or more)`
  )
  return got
}

/* 1 · the keyless evidence answer pins its paper behind a chip */
await boot(page, base)
await say(page, 'is a 90-minute focus block better?')
check(
  !!(await until(async () => (await page.locator('.sources .src-chip').count()) > 0, 6000)),
  'the evidence answer shows a sources chip'
)
check((await lastChip().textContent())?.startsWith('sources · 1'), 'the chip counts its one paper')
check(!(await expanded()), 'the chip is closed by default')
check(
  !/# sources/.test((await page.textContent('.session-scroll')) ?? ''),
  'the old "# sources:" row is gone'
)
await lastChip().click()
const paper = (await rows()).rows[0]
check(
  paper?.title === 'Leroy, 2009' &&
    paper.site === 'doi.org' &&
    /^Finishing a task/.test(paper.preview),
  `the paper shows its title, site and finding: ${JSON.stringify(paper)}`
)
check(paper?.link === 'https://doi.org/10.1016/j.obhdp.2009.04.002', 'the paper title is its link')
check(
  (await lastList().locator('a').first().getAttribute('target')) === '_blank',
  'a source opens outside the MEW window'
)
await lastChip().click()

/* 2 · a reply with five sources of every kind */
await page.evaluate(({ body, sources }) => window.__mewSay?.(body, 'mew', sources), {
  body: REPLY,
  sources: SEEDED,
})
await until(async () => (await lastChip().textContent())?.startsWith('sources · 5'))
check((await lastChip().textContent())?.startsWith('sources · 5'), 'the chip counts five sources')
check(
  (await lastChip().getAttribute('aria-label')) === 'sources, 5 links',
  'a screen reader hears "sources, 5 links"'
)
check(!(await expanded()), 'closed by default, so the reply stays a reply')
await lastChip().evaluate((el) => el.scrollIntoView({ block: 'end' }))
await shot(page, path.join(out, 'sources-1-closed-carbon.png'))
await lastChip().click()
await still('sources-2-open-carbon.png')
await lastChip().click()

/* keyboard: Tab reaches the chip from the focusable before it */
await lastChip().evaluate((chip) => {
  const all = [
    ...document.querySelectorAll(
      'a[href], button:not([disabled]), textarea, input, [tabindex="0"]'
    ),
  ].filter((el) => el.getClientRects().length > 0)
  all[all.indexOf(chip) - 1]?.focus()
})
await page.keyboard.press('Tab')
check(await chipFocused(), 'Tab reaches the chip')
await page.keyboard.press('Enter')
check(await expanded(), 'Enter opens the list')
const open = await checkOpenList('1280')
check(
  open.rows.every((r) => r.title && (r.link ? r.site && r.title !== r.site : !r.site)),
  'every row has a title; every web row its site, never a bare host as its title'
)
check(
  open.rows[1]?.title === 'Articles › PMC6534416' && open.rows[1]?.site === 'pmc.ncbi.nlm.nih.gov',
  `a page with no title reads its path: ${JSON.stringify(open.rows[1])}`
)
check(
  open.rows[3]?.link === null && open.rows[3]?.title === 'A note from a restored backup',
  'an address that is not a web page is plain text'
)
check(
  open.rows.filter((r) => r.preview).length === 2,
  'a preview shows where the search gave one, and nowhere else'
)
await page.keyboard.press('Tab')
check(
  await lastList().evaluate((list) => list.contains(document.activeElement)),
  'Tab moves into the open list'
)
await page.keyboard.press('Escape')
check(!(await expanded()), 'Escape from a link inside closes the list')
check(await chipFocused(), 'and focus returns to the chip')
await page.keyboard.press(' ')
check(await expanded(), 'Space opens the list')
await page.keyboard.press('Escape')
check(!(await expanded()) && (await chipFocused()), 'Escape on the chip closes it; focus stays')

/* 3 · white: closed and open */
await configure(page, { themeMode: 'white' })
await page.waitForTimeout(300)
await page.evaluate(() => document.activeElement?.blur?.())
await page.mouse.move(1, 1)
await lastChip().evaluate((el) => el.scrollIntoView({ block: 'end' }))
await shot(page, path.join(out, 'sources-3-closed-white.png'))
await lastChip().click()
await checkOpenList('1280, white')
await still('sources-4-open-white.png')

/* 4 · the narrowest window (the desktop minimum, 520 wide), the chat open, in
   the Week and in Focus: the view is picked at full width, then the window narrows */
const toggle = page.locator('.main-chat-toggle')
for (const [view, file] of [
  ['Week', 'sources-5-narrow-week.png'],
  ['Focus', 'sources-6-narrow-focus.png'],
]) {
  await page.setViewportSize({ width: 1280, height: 840 })
  await page.getByRole('button', { name: view, exact: true }).click()
  await page.setViewportSize({ width: 520, height: 720 })
  await toggle.waitFor()
  if (!(await page.locator('.main-page.chat-open').count())) await toggle.click()
  await page.locator('.right-col').waitFor()
  if (!(await expanded())) await lastChip().click()
  await checkOpenList(`520 wide, ${view}`)
  await still(file)
}

/* 5 · past the desktop minimum: a 320-wide browser window, where the chat
   column is at its floor (the column is 452 px wide at every desktop width) */
await page.setViewportSize({ width: 320, height: 720 })
await page.locator('.right-col').waitFor()
if (!(await expanded())) await lastChip().click()
await checkOpenList('320 wide')
await still('sources-7-narrowest-320.png')

await finish(browser, pageErrors, 'sources chip: closed and open, keys, rows and widths asserted')
