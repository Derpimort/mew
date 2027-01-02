/* Desktop-shell proof: with the shell stubbed before boot (lib/tauri-stub.mjs),
   the Tauri-only surfaces render in a plain headless browser. It covers the
   first-boot restore offer in chat, the Settings "Desktop auto-backup" row, a
   restore that round-trips through the real store, and the backup write path
   (the window's close request flushes a pending snapshot through the stub,
   instead of sitting out the 30s coalescer).
   It also shoots (task 117) the Global quick-capture row after the OS refused to
   release the key: desktop-4-hotkey-held.png, and (task 307) Settings' note after
   its "download", saved and refused, in both themes: desktop-5-copy-saved(-white).png
   and desktop-5-copy-refused(-white).png. Task 314: the Claude plan card's guide
   for the owner's install, too old, signed out and missing, in both themes
   (desktop-6/7/8-claude-*.png), with its copy chip and its check that clears it.
   Owns canon: shots/desktop-1-restore-offer.png · shots/desktop-2-settings-row.png ·
               shots/desktop-3-restored.png, and the way back (MEMORY S6b): the ask,
               the put-back, and what "bring it back" says, each also in the white theme
   Usage: node scripts/shoot-desktop.mjs [baseUrl]  (default http://localhost:5199) */

import {
  assertBuild,
  baseUrl,
  boot,
  checks,
  launch,
  shot,
  say,
  shotsDir,
  until,
} from './lib/harness.mjs'
import { SHOOT_DATE } from './lib/shootClock.mjs'
import { installTauriStub } from './lib/tauri-stub.mjs'
import { configure } from './lib/configure.mjs'

const base = baseUrl()
await assertBuild(base)
const out = shotsDir()
const { browser, page, pageErrors } = await launch()
const { check, finish } = checks()

/* a backup from the day before the pinned canon day, holding one block on it */
const backup = {
  blocks: [
    {
      id: 'restored-1',
      title: 'the restored block — deep work',
      tag: 'work',
      dayKey: SHOOT_DATE,
      startMin: 13 * 60,
      endMin: 15 * 60,
      protected: true,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'user',
    },
  ],
  captures: [],
  chat: [],
  memory: [],
  settings: null,
}
const prior = new Date(`${SHOOT_DATE}T12:00:00`)
prior.setDate(prior.getDate() - 1)
const priorKey = `${prior.getFullYear()}-${String(prior.getMonth() + 1).padStart(2, '0')}-${String(prior.getDate()).padStart(2, '0')}`

await page.addInitScript(installTauriStub, {
  files: {
    'MEW/mew-backup.json': JSON.stringify(backup),
    [`MEW/mew-backup-${priorKey}.json`]: JSON.stringify(backup),
  },
})
await boot(page, base)

/* 1 · first-boot restore offer (an empty profile finds the backup) */
const offerEl = page.locator('.tui-nudge', { hasText: 'Documents/MEW' })
const offer = await until(() => offerEl.textContent(), 8000)
console.log('restore offer:', offer?.trim().slice(0, 110) ?? 'NOT FOUND')
check(!!offer, 'first boot offers the backup found in Documents/MEW')
check(!!offer?.includes(priorKey), 'the offer names the backup date')
await offerEl.scrollIntoViewIfNeeded().catch(() => {})
await shot(page, `${out}/desktop-1-restore-offer.png`)

/* 2 · the Settings row exists only on the desktop */
await page.click('.navlink:has-text("settings")')
await page.waitForSelector('.set-card h2')
const row = page.locator('.set-row', { hasText: 'Desktop auto-backup' })
check((await row.count()) === 1, 'Settings shows the Desktop auto-backup row')
const serverRow = page.locator('.set-row', { hasText: 'Local tool server' })
check((await serverRow.count()) === 1, 'Settings shows the Local tool server row')
const serverToggle = serverRow.locator('[role=switch]')
check(
  (await serverToggle.getAttribute('aria-checked')) === 'true',
  'the local tool server defaults on'
)
await serverToggle.click()
await page.waitForFunction(() =>
  window.__tauri.invokes.some(
    (call) => call.cmd === 'mcp_server_set_enabled' && call.args?.enabled === false
  )
)
check(
  (await serverToggle.getAttribute('aria-checked')) === 'false',
  'the server switch turns the listener off'
)
await serverToggle.click()
await row.scrollIntoViewIfNeeded().catch(() => {})
await shot(page, `${out}/desktop-2-settings-row.png`)

/* 2b · task 117: the OS refuses to release the capture key; the key stays MEW's,
   the switch stays on, and the row names the key */
const keyRow = page.locator('.set-row', { hasText: 'Global quick-capture' })
check((await keyRow.count()) === 1, 'Settings shows the Global quick-capture row')
const keySwitch = keyRow.locator('[role=switch]')
await page.evaluate(() => {
  window.__tauri.refuseRelease = true
})
await keySwitch.click()
const heldLine = await until(
  async () =>
    ((await keyRow.textContent()) ?? '').includes(
      'The OS kept CmdOrCtrl+Shift+C with MEW. Tap the switch to release it again.'
    ),
  4000
)
check(!!heldLine, 'a release the OS refused: the row names the key the OS kept with MEW')
check(
  (await keySwitch.getAttribute('aria-checked')) === 'true',
  'the switch stays on while the OS holds the key'
)
await page.evaluate(() => {
  window.__tauri.refuseRelease = false
})
await keyRow.scrollIntoViewIfNeeded().catch(() => {})
await shot(page, `${out}/desktop-4-hotkey-held.png`)

/* 2c · task 307: Settings' "download" on the desktop. The shell saves the copy
   (save_backup_copy) and a tinted note under the Backup & restore row says where,
   with "show in folder"; a copy the shell refuses says why there, and "download"
   stays. Each in both themes. */
const backupRow = page.locator('.set-row', { hasText: 'Backup & restore' })
const download = backupRow.locator('button', { hasText: /^download$/ })
const noteShots = async (note, name) => {
  await note.scrollIntoViewIfNeeded().catch(() => {})
  await shot(page, `${out}/${name}.png`)
  await configure(page, { themeMode: 'white' })
  await page.waitForTimeout(150)
  await note.scrollIntoViewIfNeeded().catch(() => {})
  await shot(page, `${out}/${name}-white.png`)
  await configure(page, { themeMode: 'carbon' })
  await page.waitForTimeout(150)
}
/* the note's look: tinted, rounded, its ring inside, no border on any side */
const noteLook = (note) =>
  note.evaluate((el) => {
    const cs = getComputedStyle(el)
    return {
      tinted: cs.backgroundColor !== 'rgba(0, 0, 0, 0)',
      radius: cs.borderTopLeftRadius,
      ring: cs.boxShadow.includes('inset'),
      borders: ['Top', 'Right', 'Bottom', 'Left'].map((e) => cs[`border${e}Width`]),
    }
  })
/* a key-shaped value made at run time, set for this tap alone */
const key = ['sk', 'ant', Math.random().toString(36).slice(2, 12)].join('-')
await configure(page, { anthropicKey: key })
await page.waitForTimeout(300) // the settings write lands before the export reads it
await download.click()
const savedNote = page.locator('.copy-note[data-copy="saved"]')
const savedText = await until(() => savedNote.textContent(), 4000)
const copyAsks = await page.evaluate(() =>
  window.__tauri.invokes.filter((c) => c.cmd === 'save_backup_copy').map((c) => c.args)
)
const copyName = copyAsks[0]?.name ?? ''
console.log('copy saved:', savedText?.trim() ?? 'NOT FOUND')
check(
  copyAsks.length === 1 && /^mew-backup-\d{4}-\d{2}-\d{2}\.json$/.test(copyName),
  "Settings' download asks the shell to save the day's file"
)
check(
  /"blocks":/.test(copyAsks[0]?.json ?? '') && !(copyAsks[0]?.json ?? key).includes(key),
  'the shell is handed the export, and the key set a moment before is in none of it'
)
await configure(page, { anthropicKey: '' })
check(
  !!savedText?.includes(`Saved ${copyName} in Downloads: /Users/you/Downloads/${copyName}`),
  'the note names the file and Downloads, and shows the whole path while it is on screen'
)
const look = await noteLook(savedNote)
check(
  look.tinted && look.radius === '10px' && look.ring && look.borders.every((w) => w === '0px'),
  `the note is tinted and rounded with no edge border (${JSON.stringify(look)})`
)
await savedNote.locator('button', { hasText: 'show in folder' }).click()
const revealed = await until(async () => {
  const files = await page.evaluate(() =>
    window.__tauri.invokes.filter((c) => c.cmd === 'reveal_saved_copy').map((c) => c.args.file)
  )
  return files.length ? files : null
}, 3000)
check(
  JSON.stringify(revealed) === JSON.stringify([copyName]),
  '"show in folder" asks the shell to show that exact file'
)
await noteShots(savedNote, 'desktop-5-copy-saved')
await page.evaluate(() => {
  window.__tauri.refuseCopy = 'Access is denied. (os error 5)'
})
await download.click()
const refusedNote = page.locator('.copy-note[data-copy="refused"]')
const refusedText = await until(() => refusedNote.textContent(), 4000)
check(
  refusedText ===
    'This device refused that copy just now (Access is denied. (os error 5)). "download" tries again whenever you like.',
  'a refused copy: the note gives the reason and the tap that tries again'
)
check((await savedNote.count()) === 0, 'a refused copy shows no "Saved"')
check(await download.isEnabled(), '"download" stays for another try')
await noteShots(refusedNote, 'desktop-5-copy-refused')
await page.evaluate(() => {
  window.__tauri.refuseCopy = null
})

/* 3 · accepting restores the week through the real store */
await page.click('text=back to your week')
await page.locator('.tui-nudge', { hasText: 'Documents/MEW' }).locator('.tui-btn.pri').click()
/* the line says "Restored." with brain records on (the desktop's default),
   "Restored —" with them off; either way it offers the way back (MEMORY S6b) */
const restored = await until(
  async () => /Restored(\.| —) /.test((await page.textContent('.session-scroll')) ?? ''),
  8000
)
check(!!restored, 'bring it back → "Restored" in chat')
check(
  (await page.locator('.chip-choices button', { hasText: 'put it back' }).count()) === 1,
  'the restore offers one "put it back"'
)
const snapshot = await page.evaluate(
  () => window.__tauri.files.get('MEW/mew-backup-before-restore.json') ?? ''
)
check(snapshot.includes('"restoreSnapshot"'), 'the copy from before the restore is on disk')

/* both themes: the carbon default, and white */
const bothThemes = async (name) => {
  await page.locator('.session-scroll').evaluate((el) => (el.scrollTop = el.scrollHeight))
  await shot(page, `${out}/${name}.png`)
  await configure(page, { themeMode: 'white' })
  await page.waitForTimeout(150)
  await page.locator('.session-scroll').evaluate((el) => (el.scrollTop = el.scrollHeight))
  await shot(page, `${out}/${name}-white.png`)
  await configure(page, { themeMode: 'carbon' })
  await page.waitForTimeout(150)
}
await bothThemes('desktop-3-restored')

/* where focus is after a way-back tap (MEMORY S6b): the newest line's chip,
   or the composer when that line offers none; never the page itself */
const focusedOn = () =>
  page.evaluate(() => {
    const el = document.activeElement
    if (!el || el === document.body) return 'body'
    if (el.matches('.prompt-card textarea')) return 'composer'
    const rows = [...document.querySelectorAll('.log [data-msg]')]
    const row = el.closest('[data-msg]')
    return `${row && row === rows.at(-1) ? 'newest' : 'older'}: ${el.getAttribute('aria-label')}`
  })
const focusLands = async (where, what) =>
  check(!!(await until(async () => (await focusedOn()) === where, 3000)), what)
const wayBack = (label) => page.locator('.chip-choices button', { hasText: label })

/* 3a · the owner says something: the way back stays open through it */
const rows = await page.locator('.log [data-msg]').count()
await say(page, 'hello there')
await until(async () => (await page.locator('.log [data-msg]').count()) >= rows + 2, 8000)
check(
  await wayBack('put it back').first().isEnabled(),
  'after a message of yours, "put it back" stays live'
)

/* 3b · the tap says what it would set aside, only your own message counted,
   and waits for one more tap, which takes focus */
await wayBack('put it back').first().click()
const asked = await until(
  async () =>
    /Putting it back sets aside what changed here since the restore: 1 chat message\. I keep a copy of that first in Documents\/MEW\/mew-backup-before-put-back\.json/.test(
      (await page.textContent('.session-scroll')) ?? ''
    ),
  8000
)
check(!!asked, 'a tap after a change names what it sets aside, in counts')
check((await wayBack('put it back').count()) === 2, 'the line offers one confirming "put it back"')
await focusLands('newest: choose put it back', 'after the ask, focus is on its confirming chip')
await bothThemes('desktop-3b-ask')

/* 3c · the confirming tap keeps a copy of that first, then puts it back */
await wayBack('put it back').last().click()
const putBack = await until(
  async () =>
    (await page.textContent('.session-scroll'))?.includes(
      'What changed since is kept in Documents/MEW/mew-backup-before-put-back.json, and one tap brings it back.'
    ),
  8000
)
check(!!putBack, 'put it back → "Put back:" in chat, saying where the copy is kept')
const aside = await page.evaluate(
  () => window.__tauri.files.get('MEW/mew-backup-before-put-back.json') ?? ''
)
check(aside.includes('the restored block'), 'what it set aside is on disk')
check((await wayBack('bring it back').count()) === 1, 'the put-back offers one "bring it back"')
await focusLands('newest: choose bring it back', 'after the put-back, focus is on "bring it back"')
await bothThemes('desktop-3b-put-back')

/* 3d · "bring it back" answers with its own line and its own way back */
await wayBack('bring it back').click()
const brought = await until(
  async () =>
    /Brought back what the put-back set aside: 1 chat message\./.test(
      (await page.textContent('.session-scroll')) ?? ''
    ),
  8000
)
check(!!brought, '"bring it back" says what came back')
await focusLands(
  'newest: choose put it back',
  'after "bring it back", focus is on its "put it back"'
)
await bothThemes('desktop-3d-brought-back')

/* 3e · with nothing changed since, the tap puts back at once: no chip on
   that line, so focus goes to the composer */
await wayBack('put it back').last().click()
await until(
  async () =>
    ((await page.textContent('.session-scroll')) ?? '').split('Put back: your data').length > 2,
  8000
)
await focusLands('composer', 'after a put-back with nothing set aside, focus is on the composer')

/* 4 · a change marks the snapshot dirty; the close request flushes it to disk */
const before = await page.evaluate(() => window.__tauri.writes)
await say(page, 'block 30m for inbox today at 16:30')
await until(async () => (await page.textContent('.session-scroll'))?.includes('inbox'), 5000)
await page.evaluate(() => window.__tauri.requestClose())
const wrote = await until(
  async () => (await page.evaluate(() => window.__tauri.writes)) > before,
  5000
)
check(!!wrote, 'the close request writes the backup through the shell (fs.writeTextFile)')
const latest = await page.evaluate(() => window.__tauri.files.get('MEW/mew-backup.json') ?? '')
check(latest.includes('inbox'), 'the written backup carries the new block')

/* 5 · task 162: the Privacy & model card's values and its two "reload MEW"
   buttons, at 1280x720 and 1440x900 in both themes. Each size gets a fresh
   desktop stand-in with the shell's chunk and the brain's chunk cut: the
   owner's brain, switched on at a 127.0.0.1 address, misses its chunk, so the
   Brain row offers "reload MEW"; a restore picked in Settings waits for the
   shell, so the restore-wait row offers its own. Measured in the page: (2) the
   Model picker's label fits inside its box, (3) the two buttons share one
   look, (4) the Serve key value takes the key field's font and box. */
const CUT = /\/assets\/(brainStack|desktopShell)-[^/?]*\.js(\?.*)?$/
const rowOf = (p, title) =>
  p.locator('.set-row', { has: p.locator('.rt', { hasText: new RegExp(`^${title}$`) }) }).first()
/* scroll a row into view when it is there: a missing one is a check's red, not a crash */
const scrollTo = async (loc, block) => {
  if ((await loc.count()) > 0)
    await loc.first().evaluate((e, b) => e.scrollIntoView({ block: b }), block)
}
for (const vp of [
  { width: 1280, height: 720 },
  { width: 1440, height: 900 },
]) {
  const size = `${vp.width}x${vp.height}`
  const ctx = await browser.newContext({ viewport: vp })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => {
    console.log(`PAGE ERROR (${size}):`, e.message)
    if (!/brainStack|desktopShell/.test(e.message)) pageErrors.push(e.message)
  })
  /* each chunk's own count, so the precondition names both (round 1 review) */
  const cut = { brainStack: 0, desktopShell: 0 }
  await p.route(CUT, (route) => {
    cut[new URL(route.request().url()).pathname.match(CUT)[1]]++
    return route.abort('failed')
  })
  await p.addInitScript(installTauriStub, {})
  await boot(p, base)
  await configure(p, {
    brainEnabled: true,
    brainMode: 'endpoint',
    brainUrl: 'http://127.0.0.1:9/',
    brainToken: '',
  })
  await p.click('.navlink:has-text("settings")')
  await p.waitForSelector('.set-card h2')
  const brainReload = rowOf(p, 'Brain').locator('button', { hasText: 'reload MEW' })
  check(
    !!(await until(async () => (await brainReload.count()) === 1, 20000)),
    `${size}: (precondition) the Brain row offers "reload MEW", its chunk cut`
  )
  const [chooser] = await Promise.all([
    p.waitForEvent('filechooser'),
    rowOf(p, 'Backup & restore').locator('button', { hasText: 'restore' }).click(),
  ])
  await chooser.setFiles({
    name: 'mew-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  })
  const waitRow = p.locator('[data-restore-wait="needs-reload"]')
  check(
    !!(await until(async () => (await waitRow.count()) === 1, 10000)),
    `${size}: (precondition) the restore waits for the shell, on its own row`
  )
  check(
    cut.brainStack > 0 && cut.desktopShell > 0,
    `${size}: (precondition) the two chunks were asked for, and cut (brain ${cut.brainStack}, shell ${cut.desktopShell})`
  )

  for (const theme of ['carbon', 'white']) {
    await configure(p, { themeMode: theme })
    await p.waitForTimeout(300)
    const m = await p.evaluate(async () => {
      await document.fonts.ready
      const row = (t) =>
        [...document.querySelectorAll('.set-row')].find(
          (r) => r.querySelector('.rt')?.textContent?.trim() === t
        )
      const reload = (root) =>
        [...(root?.querySelectorAll('button') ?? [])].find(
          (b) => b.textContent?.trim() === 'reload MEW'
        )
      const css = (e) => getComputedStyle(e)
      const sel = row('Model')?.querySelector('select')
      let fit = null
      if (sel) {
        const s = css(sel)
        const g = document.createElement('canvas').getContext('2d')
        g.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`
        const label = sel.options[sel.selectedIndex]?.text ?? ''
        fit = {
          label,
          need: Math.ceil(g.measureText(label).width),
          room: Math.floor(
            sel.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)
          ),
        }
      }
      const look = (b) =>
        b && {
          cls: b.className,
          bg: css(b).backgroundColor,
          border: `${css(b).borderTopWidth} ${css(b).borderTopStyle} ${css(b).borderTopColor}`,
          color: css(b).color,
          radius: css(b).borderTopLeftRadius,
        }
      const serve = row('Serve key')?.querySelector('button.keyfield')
      return {
        fit,
        value: sel && { family: css(sel).fontFamily, size: css(sel).fontSize },
        serve: serve && {
          text: serve.textContent?.trim(),
          family: css(serve).fontFamily,
          size: css(serve).fontSize,
          border: css(serve).borderTopWidth,
          pad: `${css(serve).paddingTop} ${css(serve).paddingLeft}`,
        },
        brain: look(reload(row('Brain'))),
        wait: look(reload(document.querySelector('[data-restore-wait]'))),
      }
    })
    console.log(`${size} ${theme}:`, JSON.stringify(m))
    const at = `${size} ${theme}`
    check(
      m.fit?.label === 'Claude Sonnet 5 · cheap & capable',
      `${at}: (precondition) the Model picker shows Claude Sonnet 5`
    )
    check(
      !!m.fit && m.fit.need <= m.fit.room,
      `${at}: (2) the Model picker's label fits its box (${m.fit?.need} px in ${m.fit?.room} px)`
    )
    check(!!m.brain && !!m.wait, `${at}: (precondition) both "reload MEW" buttons are on screen`)
    check(
      !!m.brain && JSON.stringify(m.brain) === JSON.stringify(m.wait),
      `${at}: (3) the two "reload MEW" buttons share one look`
    )
    check(
      m.serve?.text === 'no key (local serve)',
      `${at}: (precondition) the Serve key value reads "no key (local serve)"`
    )
    check(
      !!m.serve &&
        m.serve.family === m.value?.family &&
        m.serve.size === m.value?.size &&
        m.serve.border === '1px' &&
        m.serve.pad === '5px 10px',
      `${at}: (4) the Serve key value takes the key field's font and box`
    )
    await scrollTo(rowOf(p, 'Model'), 'start')
    await shot(p, `${out}/small-truths-${size}-${theme}-model.png`)
    await scrollTo(waitRow, 'end')
    await shot(p, `${out}/small-truths-${size}-${theme}-reload.png`)
  }
  await ctx.close()
}

/* 6 · task 314: the Claude plan card guides the owner's own install, in the states the
   owner hit on Windows: the native installer's folder outside MEW's PATH, one patch below
   the floor, with a second install beside it; then signed out; then Claude Code missing.
   Each state is shot in both themes. The copy chip puts exactly the command the card
   shows on the clipboard, and MEW's own check (Check again, or the window's focus coming
   back) clears the card once the install is ready, with no restart. The stand-in answers
   claude_probe as the shell's search would for that install. */
{
  const run = '& "$env:USERPROFILE\\.local\\bin\\claude.exe"'
  const install = {
    kind: 'native',
    place: '~\\.local\\bin\\claude.exe',
    run,
    update: `${run} update`,
    signIn: `${run} auth login`,
    powershell: true,
  }
  const found = {
    installed: true,
    version: '2.1.220 (Claude Code)',
    supported: false,
    loggedIn: true,
    authMethod: 'claude.ai',
    install,
    others: [{ kind: 'npm', place: '~\\AppData\\Roaming\\npm\\claude.cmd' }],
    looked: [
      '~\\.local\\bin',
      '~\\AppData\\Roaming\\npm',
      '~\\AppData\\Local\\Microsoft\\WinGet\\Links',
    ],
    system: 'windows',
  }
  const signedOut = { ...found, version: '2.1.336 (Claude Code)', supported: true, loggedIn: false }
  const missing = {
    ...found,
    installed: false,
    version: null,
    supported: false,
    loggedIn: false,
    authMethod: null,
    install: null,
    others: [],
  }
  const ready = { ...signedOut, loggedIn: true, others: [] }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => pageErrors.push(e.message))
  await p.addInitScript(installTauriStub, { claudeProbe: found })
  await boot(p, base)
  await configure(p, { modelLocation: 'remote', remoteProvider: 'anthropic', modelAccess: 'plan' })
  await p.click('.navlink:has-text("settings")')
  const claudeCard = p.locator('section.set-card[aria-label="Use your Claude plan"]')
  const status = claudeCard.locator('p[role="status"]').first()
  const said = async (words) =>
    !!(await until(async () => (await status.textContent())?.includes(words) && true, 6000))
  const bothThemes = async (name) => {
    await claudeCard.scrollIntoViewIfNeeded()
    await shot(claudeCard, `${out}/${name}.png`)
    await configure(p, { themeMode: 'white' })
    await p.waitForTimeout(200)
    await shot(claudeCard, `${out}/${name}-white.png`)
    await configure(p, { themeMode: 'carbon' })
    await p.waitForTimeout(200)
  }
  /* the chip's copy is exactly the code the card shows */
  const copies = async (command, what) => {
    /* a card with no command to copy is a check's red, not a stop */
    const box = claudeCard.locator('.plan-cmd code')
    if (!(await until(async () => (await box.count()) > 0, 3000))) {
      check(false, `${what}: the card shows a command to copy`)
      return
    }
    const code = (await box.textContent()) ?? ''
    check(code === command, `${what}: the card shows the install's own command (${code})`)
    await claudeCard.locator('.plan-cmd button', { hasText: 'copy' }).click()
    let last = ''
    const copied = await until(async () => {
      last = await p.evaluate(() => navigator.clipboard.readText().catch(() => ''))
      return last === code ? last : null
    }, 3000)
    check(copied === code, `${what}: the chip copies exactly that command (${last || 'nothing'})`)
    check(
      (await claudeCard.locator('.cmd-copy-said').textContent()) === 'Copied.',
      `${what}: the chip says "Copied."`
    )
  }

  check(
    await said('Claude Code 2.1.220 at ~\\.local\\bin\\claude.exe is older than MEW needs'),
    'too old: the card names the version and the place, home-relative'
  )
  const text = async () => ((await claudeCard.innerText()) ?? '').replace(/\s+/g, ' ')
  check((await text()).includes('In PowerShell, update it:'), 'too old: run in PowerShell')
  check(
    (await text()).includes(
      'MEW runs the one at ~\\.local\\bin\\claude.exe; the one at ~\\AppData\\Roaming\\npm\\claude.cmd is a separate install'
    ),
    'two installs: the card says which one MEW runs and names the other'
  )
  check(
    (await text()).includes('One in the Windows Subsystem for Linux is a separate install'),
    "Windows: the card says Windows' own install, apart from one in the Windows Subsystem for Linux"
  )
  await copies(install.update, 'too old')
  await bothThemes('desktop-6-claude-update')

  /* the owner updates; Check again reads the install again: now signed out */
  await p.evaluate((probe) => (window.__tauri.claudeProbe = probe), signedOut)
  await claudeCard.locator('button', { hasText: 'Check again' }).click()
  check(
    await said('Claude Code 2.1.336 at ~\\.local\\bin\\claude.exe is signed out.'),
    'Check again: the card moves on to the sign-in, with no restart'
  )
  check((await text()).includes('In PowerShell, sign in:'), 'signed out: run in PowerShell')
  await copies(install.signIn, 'signed out')
  await bothThemes('desktop-7-claude-sign-in')

  /* missing: the setup page, and where MEW looks */
  await p.evaluate((probe) => (window.__tauri.claudeProbe = probe), missing)
  await p.evaluate(() => window.dispatchEvent(new Event('focus')))
  check(
    await said('Install Claude Code from code.claude.com/docs/en/setup'),
    'missing: the setup page'
  )
  check(
    (await text()).includes(
      'MEW looks on its PATH and in ~\\.local\\bin, ~\\AppData\\Roaming\\npm and ~\\AppData\\Local\\Microsoft\\WinGet\\Links.'
    ),
    'missing: the card names the folders MEW looks in'
  )
  check((await claudeCard.locator('.plan-cmd').count()) === 0, 'missing: no command to copy')
  await bothThemes('desktop-8-claude-missing')

  /* the owner's return: the focus check finds the install ready and the card clears */
  await p.evaluate((probe) => (window.__tauri.claudeProbe = probe), ready)
  await p.evaluate(() => window.dispatchEvent(new Event('focus')))
  check(
    await said('Claude Code 2.1.336 · signed in with your Claude plan.'),
    "the owner's return: the card clears itself once the install is ready"
  )
  check((await claudeCard.locator('.plan-step').count()) === 0, 'ready: the step is gone')
  const probes = await p.evaluate(
    () => window.__tauri.invokes.filter((i) => i.cmd === 'claude_probe').length
  )
  check(probes >= 4, `each check asked the shell again (${probes} probes)`)
  await ctx.close()
}

await finish(browser, pageErrors, `✓ desktop surfaces verified → ${out}`)
