/* The sources under a reply: one tinted chip, "sources · N", that opens in place
   into a list of links, each with its site and, when the search returned one, a
   short preview.

   Keyless, against the built preview. Three replies:
   1. a research question the evidence table answers pins its paper, with the
      paper's finding as the preview;
   2. THE COMMON CASE, first: a reply on a plan route, whose search sends each
      page's title and address only (one page with no title at all). Each row
      must read finished by itself: its title, and its site with the path;
   3. a reply with five sources of every other kind a chat can hold: a titled
      page with the words the search cited, a page with no title, a paper, an
      address that is not a web page (a restored backup can carry one), and a
      plain titled page.
   The proof checks:
   - the chip and its count, closed by default, with its name for a screen reader;
   - keyboard: Tab reaches the chip, Enter opens, Escape from a link inside
     closes and hands focus back to the chip, Space opens, Escape closes; and
     Escape on a closed chip still reaches the chat, which folds;
   - every row shows a title, every web row its site, no row is a bare host,
     only web addresses are links, the preview shows where there is one;
   - the open list fits its column, no row cut, every line at 4.5:1 or more,
     at 1280 wide, at the narrowest desktop window (520 wide, the chat open) in
     the Week and in Focus, and in a 320-wide browser window, where the chat
     column is at its floor;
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

/* a plan route's sources: a title and an address each, or the address alone */
const PLAN = [
  {
    url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6534416/',
    title: 'Ultradian rhythms in task performance, self-evaluation, and EEG activity',
  },
  { url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC2796445/' },
  {
    url: 'https://www.example.org/blog/deep-work-blocks.html',
    title: 'How long should a focus block be?',
  },
  { url: 'https://research.example.com/focus', title: 'Focus and breaks: a review' },
]
const PLAN_REPLY =
  'Most studies find attention dips after about an hour of steady work, so a short break between blocks helps.'

const MIXED = [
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
const MIXED_REPLY = 'Short breaks between focus blocks help most people; here is what I drew on.'

/* the reply under test: its chip and its list */
let box = page.locator('.sources').last()
const chip = () => box.locator('.src-chip')
const list = () => box.locator('.src-list')
const expanded = async () => (await chip().getAttribute('aria-expanded')) === 'true'
const chipFocused = () => chip().evaluate((el) => el === document.activeElement)
const post = async (body, sources) => {
  const before = await page.locator('.sources').count()
  await page.evaluate(({ b, s }) => window.__mewSay?.(b, 'mew', s), { b: body, s: sources })
  await until(async () => (await page.locator('.sources').count()) > before)
  box = page.locator('.sources').nth(before)
}

/* a shot shows the chip at rest: no focus ring, no hover tint, the chip and its
   list at the top of the log (or the chip at its foot, when closed) */
const still = async (file, block = 'start') => {
  await page.evaluate(() => document.activeElement?.blur?.())
  await page.mouse.move(1, 1)
  await box.evaluate((el, b) => el.scrollIntoView({ block: b }), block)
  await shot(page, path.join(out, file))
}

/* every row of the open list: its title, site line, preview, link, whether any
   part of it is cut or outside the chat column, and the lowest contrast of any
   line on the list's own surface */
const rows = () =>
  list().evaluate((el) => {
    const col = el.closest('.right-col')?.getBoundingClientRect()
    const rect = el.getBoundingClientRect()
    const rgb = (c) => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number)
    const lum = (c) => {
      const [r, g, b] = rgb(c).map((v) => {
        v /= 255
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const bg = lum(getComputedStyle(el).backgroundColor)
    const ratios = [...el.querySelectorAll('.src-title, .src-site, .src-preview')].map((t) => {
      const fg = lum(getComputedStyle(t).color)
      return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)
    })
    return {
      contrast: Math.round(Math.min(...ratios) * 100) / 100,
      inColumn: !!col && rect.left >= col.left - 0.5 && rect.right <= col.right + 0.5,
      listWidth: Math.round(rect.width),
      colWidth: col ? Math.round(col.width) : 0,
      rows: [...el.querySelectorAll('.src-row')].map((row) => {
        const r = row.getBoundingClientRect()
        return {
          title: row.querySelector('.src-title')?.textContent ?? '',
          link: row.querySelector('a.src-title')?.getAttribute('href') ?? null,
          site: row.querySelector('.src-site')?.textContent ?? '',
          preview: row.querySelector('.src-preview')?.textContent ?? '',
          uncut:
            row.scrollWidth <= row.clientWidth + 1 &&
            [...row.children].every((p) => {
              const b = p.getBoundingClientRect()
              return b.left >= r.left - 0.5 && b.right <= r.right + 0.5
            }),
        }
      }),
    }
  })

const checkOpenList = async (where, count) => {
  const got = await rows()
  check(got.rows.length === count, `${where}: the open list shows all ${count} sources`)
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
  check(
    got.rows.every((r) => r.title && (r.link ? r.site && r.title !== r.site : !r.site)),
    `${where}: every row has a title; every web row its site, never a bare host as its title`
  )
  return got
}

/* a link looks like one at rest: every link title in the open list has the
   chat's link look (its gold, underlined) and the plain title the ink with no
   underline; a hover tints only what opens, the link, never a row or its
   plain parts. Colours are read from the tokens as the page computes them */
const checkLinkLook = async (where) => {
  const look = await list().evaluate((el) => {
    const probe = (token) => {
      const s = document.createElement('span')
      s.style.color = `var(${token})`
      el.appendChild(s)
      const c = getComputedStyle(s).color
      s.remove()
      return c
    }
    const gold = probe('--gold')
    const ink = probe('--ink')
    return [...el.querySelectorAll('.src-title')].map((t) => {
      const css = getComputedStyle(t)
      return {
        link: t.tagName === 'A',
        underline: css.textDecorationLine.includes('underline'),
        gold: css.color === gold,
        ink: css.color === ink,
      }
    })
  })
  check(
    look.some((t) => t.link) && look.filter((t) => t.link).every((t) => t.gold && t.underline),
    `${where}: at rest, every link title is the chat's link, gold and underlined`
  )
  check(
    look.filter((t) => !t.link).every((t) => t.ink && !t.underline),
    `${where}: at rest, a plain title is ink with no underline`
  )
  const clear = (c) => c === 'rgba(0, 0, 0, 0)' || c === 'transparent'
  const bg = (loc) => loc.evaluate((e) => getComputedStyle(e).backgroundColor)
  const plainRow = list()
    .locator('.src-row')
    .filter({ hasNot: page.locator('a') })
    .first()
  await plainRow.hover()
  const plainBg = await bg(plainRow)
  const linkRow = list()
    .locator('.src-row')
    .filter({ has: page.locator('.src-preview') })
    .first()
  await linkRow.locator('.src-preview').hover()
  const previewRowBg = await bg(linkRow)
  const link = linkRow.locator('a.src-title')
  await link.hover()
  const [linkBg, rowBg] = [await bg(link), await bg(linkRow)]
  check(
    clear(plainBg) && clear(previewRowBg),
    `${where}: hovering a plain row or a row's preview tints nothing (${plainBg}, ${previewRowBg})`
  )
  check(
    !clear(linkBg) && clear(rowBg),
    `${where}: hovering a link tints the link alone (${linkBg}; its row ${rowBg})`
  )
  await page.mouse.move(1, 1)
}

/* 1 · the keyless evidence answer pins its paper behind a chip */
await boot(page, base)
await say(page, 'is a 90-minute focus block better?')
check(
  !!(await until(async () => (await page.locator('.sources .src-chip').count()) > 0, 6000)),
  'the evidence answer shows a sources chip'
)
box = page.locator('.sources').last()
check((await chip().textContent())?.startsWith('sources · 1'), 'the chip counts its one paper')
check(!(await expanded()), 'the chip is closed by default')
check(
  !/# sources/.test((await page.textContent('.session-scroll')) ?? ''),
  'the old "# sources:" row is gone'
)
await chip().click()
const paper = (await rows()).rows[0]
check(
  paper?.title === 'Leroy, 2009' &&
    paper.site === 'doi.org' &&
    /^Finishing a task/.test(paper.preview),
  `the paper shows its title, site and finding: ${JSON.stringify(paper)}`
)
check(paper?.link === 'https://doi.org/10.1016/j.obhdp.2009.04.002', 'the paper title is its link')
check(
  (await list().locator('a').first().getAttribute('target')) === '_blank',
  'a source opens outside the MEW window'
)
await chip().click()

/* 2 · the common case: a plan route's titles and addresses, no previews */
await post(PLAN_REPLY, PLAN)
check((await chip().textContent())?.startsWith('sources · 4'), 'the plan reply counts four sources')
await chip().click()
const plan = await checkOpenList('plan route, 1280', PLAN.length)
check(
  plan.rows.every((r) => !r.preview),
  'a plan route sends no page text, so its rows show no preview'
)
check(
  plan.rows[0]?.site === 'pmc.ncbi.nlm.nih.gov › articles › PMC6534416' &&
    plan.rows[2]?.site === 'example.org › blog › deep work blocks',
  `a titled row with no preview carries its path on the site line: ${JSON.stringify(plan.rows.map((r) => r.site))}`
)
check(
  plan.rows[1]?.title === 'Articles › PMC2796445' && plan.rows[1]?.site === 'pmc.ncbi.nlm.nih.gov',
  `the page sent with no title reads its path, beside its site: ${JSON.stringify(plan.rows[1])}`
)
await still('sources-1-plan-open-carbon.png')
const planBox = box

/* 3 · five sources of every other kind */
await post(MIXED_REPLY, MIXED)
check((await chip().textContent())?.startsWith('sources · 5'), 'the chip counts five sources')
check(
  (await chip().getAttribute('aria-label')) === 'sources, 5, 4 of them links',
  'a screen reader hears "sources, 5, 4 of them links": the plain row is not a link'
)
check(!(await expanded()), 'closed by default, so the reply stays a reply')
await still('sources-2-closed-carbon.png', 'end')
await chip().click()
const open = await checkOpenList('1280', MIXED.length)
check(
  open.rows[1]?.title === 'Articles › PMC6534416' && open.rows[1]?.site === 'pmc.ncbi.nlm.nih.gov',
  `a page with no title reads its path: ${JSON.stringify(open.rows[1])}`
)
check(
  open.rows[3]?.link === null && open.rows[3]?.title === 'A note from a restored backup',
  'an address that is not a web page is plain text'
)
check(
  open.rows.filter((r) => r.preview).length === 2 &&
    open.rows[0]?.site === 'example.org' &&
    open.rows[2]?.site === 'doi.org',
  'a preview shows where the search gave one, and its row keeps the site alone'
)
await checkLinkLook('1280')
await still('sources-3-open-carbon.png')
await chip().click()

/* keyboard: Tab reaches the chip from the focusable before it */
await chip().evaluate((el) => {
  const all = [
    ...document.querySelectorAll(
      'a[href], button:not([disabled]), textarea, input, [tabindex="0"]'
    ),
  ].filter((e) => e.getClientRects().length > 0)
  all[all.indexOf(el) - 1]?.focus()
})
await page.keyboard.press('Tab')
check(await chipFocused(), 'Tab reaches the chip')
await page.keyboard.press('Enter')
check(await expanded(), 'Enter opens the list')
await page.keyboard.press('Tab')
check(
  await list().evaluate((el) => el.contains(document.activeElement)),
  'Tab moves into the open list'
)
await page.keyboard.press('Escape')
check(!(await expanded()), 'Escape from a link inside closes the list')
check(await chipFocused(), 'and focus returns to the chip')
await page.keyboard.press(' ')
check(await expanded(), 'Space opens the list')
await page.keyboard.press('Escape')
check(!(await expanded()) && (await chipFocused()), 'Escape on the chip closes it; focus stays')

/* the Escape that closes the list is the list's alone: its default goes with it,
   as the composer's does (dispatchEvent answers false once it is prevented) */
await chip().click()
const escapeKept = await list()
  .locator('a')
  .first()
  .evaluate((a) =>
    a.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
  )
check(!escapeKept, 'the Escape that closes the list has its default prevented')
check(!!(await until(async () => !(await expanded()), 1000)), 'and that Escape closed the list')

/* 4 · white: the plan list open, the mixed list closed and open */
await configure(page, { themeMode: 'white' })
await page.waitForTimeout(300)
box = planBox
await checkOpenList('plan route, white', PLAN.length)
await still('sources-4-plan-open-white.png')
await chip().click()
box = page.locator('.sources').last()
await still('sources-5-closed-white.png', 'end')
await chip().click()
await checkOpenList('1280, white', MIXED.length)
await checkLinkLook('1280, white')
await still('sources-6-open-white.png')

/* 5 · the narrowest desktop window (520 wide), the chat open, in the Week and
   in Focus: the view is picked at full width, then the window narrows */
const toggle = page.locator('.main-chat-toggle')
for (const [view, file] of [
  ['Week', 'sources-7-narrow-week.png'],
  ['Focus', 'sources-8-narrow-focus.png'],
]) {
  await page.setViewportSize({ width: 1280, height: 840 })
  await page.getByRole('button', { name: view, exact: true }).click()
  await page.setViewportSize({ width: 520, height: 720 })
  await toggle.waitFor()
  if (!(await page.locator('.main-page.chat-open').count())) await toggle.click()
  await page.locator('.right-col').waitFor()
  if (!(await expanded())) await chip().click()
  await checkOpenList(`520 wide, ${view}`, MIXED.length)
  await still(file)
}

/* Escape belongs to the chat while the list is closed: on a closed chip it
   folds the chat column, as anywhere else in it */
await chip().focus()
await page.keyboard.press('Escape')
check(!(await expanded()), 'the first Escape closes the open list')
check(!!(await page.locator('.main-page.chat-open').count()), 'and the chat stays open')
await page.keyboard.press('Escape')
check(
  !!(await until(async () => (await page.locator('.main-page.chat-open').count()) === 0, 2000)),
  'on the closed chip, Escape reaches the chat, which folds'
)

/* 6 · past the desktop minimum: a 320-wide browser window, where the chat
   column is at its floor (the column is 452 px wide at every desktop width) */
await page.setViewportSize({ width: 320, height: 720 })
if (!(await page.locator('.main-page.chat-open').count())) await toggle.click()
await page.locator('.right-col').waitFor()
if (!(await expanded())) await chip().click()
await checkOpenList('320 wide', MIXED.length)
await still('sources-9-narrowest-320.png')

await finish(browser, pageErrors, 'sources chip: closed and open, keys, rows and widths asserted')
