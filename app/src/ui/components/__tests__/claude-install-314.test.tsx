/* Task 314: when Claude Code is missing, too old or signed out on this system, the card and
   chat say what MEW found and where (home-relative), the one command that works for that
   install as the owner runs it, with a chip that copies exactly that command, and the
   notes that keep the step on the right install: which one MEW runs when it found two,
   and on Windows, Windows' own install beside one in the Windows Subsystem for Linux.
   The installs are the ones mew-agent's rows build (install_tests.rs), one per kind. MEW
   shows each command and never runs it; the shell's search and its commands are pinned
   in Rust. */
import { readFileSync } from 'node:fs'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { AgentProbe, ClaudeInstall } from '../../../adapters/desktop'
import {
  CLAUDE_COMMAND_BY_HAND,
  CLAUDE_COMMAND_COPIED,
  CLAUDE_OUTSIDE_HOME,
  CLAUDE_PROBE_FIXES,
  CLAUDE_WINDOWS_OWN,
  claudeGuide,
  claudeProbeFix,
  claudeSaidText,
  type ClaudeSaid,
} from '../../../adapters/model/claudeProbe'
import { ClaudePlanAccessCard } from '../ClaudePlanAccess'
import { CommandCopyChip } from '../CommandCopyChip'

/* the positive-voice ratchet's negation pattern (positive-voice.test.ts) */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i

type Found = Pick<AgentProbe, 'system' | 'install'> & { install: ClaudeInstall }

const windows = (kind: ClaudeInstall['kind'], place: string, update?: string): Found => {
  const run = `& "$env:USERPROFILE${place.slice(1)}"`
  return {
    system: 'windows',
    install: {
      kind,
      place,
      run,
      update: update ?? `${run} update`,
      signIn: `${run} auth login`,
      powershell: true,
    },
  }
}

const unix = (
  system: 'mac' | 'linux',
  kind: ClaudeInstall['kind'],
  place: string,
  run: string,
  update?: string
): Found => ({
  system,
  install: {
    kind,
    place,
    run,
    update: update ?? `${run} update`,
    signIn: `${run} auth login`,
    powershell: false,
  },
})

const NPM = 'npm install -g @anthropic-ai/claude-code@latest'
/* PowerShell runs `npm` as npm.ps1, which the default script policy stops: on Windows the
   shell names the .cmd launcher, and the card shows it as given */
const NPM_WINDOWS = 'npm.cmd install -g @anthropic-ai/claude-code@latest'
/* the owner's case: the native installer's folder, outside MEW's PATH */
const WINDOWS_NATIVE = windows('native', '~\\.local\\bin\\claude.exe')

const KINDS: [string, Found][] = [
  ['Windows, native, in the home folder', WINDOWS_NATIVE],
  ['Windows, npm’s .cmd', windows('npm', '~\\AppData\\Roaming\\npm\\claude.cmd', NPM_WINDOWS)],
  [
    'Windows, WinGet',
    windows(
      'winget',
      '~\\AppData\\Local\\Microsoft\\WinGet\\Links\\claude.exe',
      'winget upgrade Anthropic.ClaudeCode'
    ),
  ],
  [
    'Mac, Homebrew',
    unix(
      'mac',
      'homebrew',
      '/opt/homebrew/bin/claude',
      '/opt/homebrew/bin/claude',
      'brew upgrade claude-code'
    ),
  ],
  [
    'Mac, Homebrew’s @latest',
    unix(
      'mac',
      'homebrewLatest',
      '/opt/homebrew/bin/claude',
      '/opt/homebrew/bin/claude',
      'brew upgrade claude-code@latest'
    ),
  ],
  ['Mac, npm', unix('mac', 'npm', '/usr/local/bin/claude', '/usr/local/bin/claude', NPM)],
  ['Linux, native', unix('linux', 'native', '~/.local/bin/claude', '~/.local/bin/claude')],
  [
    'Linux, apt',
    unix(
      'linux',
      'apt',
      '/usr/bin/claude',
      '/usr/bin/claude',
      'sudo apt update && sudo apt upgrade claude-code'
    ),
  ],
  [
    'Linux, a home folder with a space in its name',
    unix('linux', 'other', '~/Dev Tools/claude', "~/'Dev Tools/claude'"),
  ],
]

const BASE: AgentProbe = {
  installed: true,
  version: '2.1.336 (Claude Code)',
  supported: true,
  loggedIn: true,
  authMethod: 'claude.ai',
  others: [],
  looked: [],
}
const tooOld = (found: Found): AgentProbe => ({
  ...BASE,
  ...found,
  version: '2.1.220 (Claude Code)',
  supported: false,
})
const signedOut = (found: Found): AgentProbe => ({ ...BASE, ...found, loggedIn: false })

const STATES: [string, (found: Found) => AgentProbe, (i: ClaudeInstall) => string][] = [
  ['too old', tooOld, (install) => install.update],
  ['signed out', signedOut, (install) => install.signIn],
]

const card = (probe: AgentProbe | null, checked = true) =>
  renderToStaticMarkup(
    <ClaudePlanAccessCard
      desktop
      checked={checked}
      probe={probe}
      selectedModel="sonnet"
      onModel={() => {}}
      onCheck={() => {}}
    />
  )

/** SSR's escaping of text and attribute values */
const esc = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
/** a line as the card reads it: its pieces, with no backticks */
const plain = (said: ClaudeSaid) =>
  said.map((piece) => (typeof piece === 'string' ? piece : piece.code)).join('')

/** The card's tree, with its step rows (hook-free) opened; the copy chip stays an element,
    so a row reads the command it was given. */
function elements(node: ReactNode, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) node.forEach((child) => elements(child, out))
  else if (isValidElement(node)) {
    out.push(node)
    const type = node.type as { name?: string } | string
    if (typeof type === 'function' && (type as { name: string }).name === 'StepRows')
      elements((type as (props: unknown) => ReactNode)(node.props), out)
    elements((node.props as { children?: ReactNode }).children, out)
  }
  return out
}
const tree = (probe: AgentProbe) =>
  elements(
    ClaudePlanAccessCard({
      desktop: true,
      checked: true,
      probe,
      selectedModel: 'sonnet',
      onModel: () => {},
      onCheck: () => {},
    })
  )

describe('task 314: the owner’s case, as chat says it', () => {
  it('Windows, the native installer outside MEW’s PATH, one patch below the floor', () => {
    expect(claudeProbeFix(true, tooOld(WINDOWS_NATIVE))).toBe(
      'Claude Code 2.1.220 at `~\\.local\\bin\\claude.exe` is older than MEW needs: 2.1.221 or newer. ' +
        'Update it with `& "$env:USERPROFILE\\.local\\bin\\claude.exe" update` in PowerShell, then come back to MEW. ' +
        'MEW runs Claude Code installed in Windows itself. One in the Windows Subsystem for Linux is a separate install, with its own updates and sign-in.'
    )
  })

  it('then signed out: the sign-in command for the same install', () => {
    expect(claudeProbeFix(true, signedOut(WINDOWS_NATIVE))).toBe(
      'Claude Code 2.1.336 at `~\\.local\\bin\\claude.exe` is signed out. ' +
        'Sign in with `& "$env:USERPROFILE\\.local\\bin\\claude.exe" auth login` in PowerShell, then come back to MEW. ' +
        CLAUDE_WINDOWS_OWN
    )
  })
})

describe.each(STATES)('task 314, %s: each install kind', (state, probeOf, commandOf) => {
  it.each(KINDS)('%s: chat names the place and gives the install’s own command', (_, found) => {
    const line = claudeProbeFix(true, probeOf(found))!
    const command = commandOf(found.install)
    const where = found.install.powershell ? 'in PowerShell' : 'in a terminal'
    expect(line).toContain(`at \`${found.install.place}\``)
    expect(line).toContain(` with \`${command}\` ${where}, then come back to MEW.`)
    expect(
      line.endsWith(found.system === 'windows' ? CLAUDE_WINDOWS_OWN : 'come back to MEW.')
    ).toBe(true)
    expect(line.replace(/`[^`]*`/g, '')).not.toMatch(NEGATION)
  })

  it.each(KINDS)(
    '%s: the card shows the command as code, and its chip copies exactly that string',
    (_, found) => {
      const probe = probeOf(found)
      const command = commandOf(found.install)
      const html = card(probe)
      /* the found line speaks through the card's one status line */
      const guide = claudeGuide(true, probe)
      expect(guide, 'the guide for this install').not.toBeNull()
      expect(text(html.match(/<p class="rs plan-fix" role="status">(.*?)<\/p>/)![1])).toBe(
        plain(guide!.found)
      )
      /* the step: where, the command as code, the chip */
      const lead = state === 'too old' ? 'update it' : 'sign in'
      const where = found.install.powershell ? 'In PowerShell' : 'In a terminal'
      expect(text(html)).toContain(`${where}, ${lead}:`)
      const all = tree(probe)
      const codes = all.filter((element) => element.type === 'code')
      const chips = all.filter((element) => element.type === CommandCopyChip)
      expect(chips).toHaveLength(1)
      const chip = chips[0].props as { command: string; what: string }
      expect(chip.command).toBe(command)
      expect(chip.what).toBe(state === 'too old' ? 'update Claude Code' : 'sign in to Claude Code')
      expect(codes.some((code) => (code.props as { children: string }).children === command)).toBe(
        true
      )
      /* as rendered: the same string, in the code and in the chip's value */
      expect(html).toContain(`<div class="plan-cmd"><code>${esc(command)}</code>`)
      expect(html).toContain(`value="${esc(command)}">copy</button>`)
      expect(html).toContain('When you come back to MEW, this card checks again.')
    }
  )

  it.each(KINDS)(
    '%s: Windows says its own install apart from one in the Windows Subsystem for Linux',
    (_, found) => {
      const html = text(card(probeOf(found)))
      if (found.system === 'windows') expect(html).toContain(CLAUDE_WINDOWS_OWN)
      else expect(html).not.toContain('Windows Subsystem')
    }
  )
})

describe('task 314: the copy chip', () => {
  it('carries the command as its value and copies that string, exactly', () => {
    const command = WINDOWS_NATIVE.install.update
    const html = renderToStaticMarkup(
      <CommandCopyChip command={command} what="update Claude Code" />
    )
    expect(html).toBe(
      `<span class="cmd-copy"><button type="button" class="vis-chip det link-chip" aria-label="copy command: update Claude Code" value="${esc(command)}">copy</button><span role="status" class="cmd-copy-said"></span></span>`
    )
    const source = readFileSync(new URL('../CommandCopyChip.tsx', import.meta.url), 'utf8')
    expect(source).toContain(
      'onClick={() => void copy(command).then((ok) => setCopied({ command, ok }))}'
    )
    expect(source).toContain('value={command}')
    expect([CLAUDE_COMMAND_COPIED, CLAUDE_COMMAND_BY_HAND]).toEqual([
      'Copied.',
      'Select the command and copy it.',
    ])
  })
})

describe('task 314: two installs', () => {
  const NPM_TOO = { kind: 'npm' as const, place: '~\\AppData\\Roaming\\npm\\claude.cmd' }
  const MINE = 'MEW runs the one at `~\\.local\\bin\\claude.exe`'

  it('chat says which one MEW runs and names the other, so the owner updates MEW’s', () => {
    const line = claudeProbeFix(true, { ...tooOld(WINDOWS_NATIVE), others: [NPM_TOO] })!
    expect(line).toContain(
      `${MINE}; the one at \`~\\AppData\\Roaming\\npm\\claude.cmd\` is a separate install, and updating it leaves MEW’s as it is.`
    )
    const three = claudeProbeFix(true, {
      ...tooOld(WINDOWS_NATIVE),
      others: [NPM_TOO, { kind: 'winget', place: 'C:\\Program Files\\WinGet\\Links\\claude.exe' }],
    })!
    expect(three).toContain(
      `${MINE}; the ones at \`~\\AppData\\Roaming\\npm\\claude.cmd\` and \`C:\\Program Files\\WinGet\\Links\\claude.exe\` are separate installs, and updating them leaves MEW’s as it is.`
    )
  })

  it('the card says it too, when the step is due and when Claude Code is ready', () => {
    const said =
      'MEW runs the one at ~\\.local\\bin\\claude.exe; the one at ~\\AppData\\Roaming\\npm\\claude.cmd is a separate install, and updating it leaves MEW’s as it is.'
    for (const probe of [
      tooOld(WINDOWS_NATIVE),
      signedOut(WINDOWS_NATIVE),
      { ...BASE, ...WINDOWS_NATIVE },
    ]) {
      const html = card({ ...probe, others: [NPM_TOO] })
      expect(text(html)).toContain(said)
      expect(html).toContain('<code>~\\AppData\\Roaming\\npm\\claude.cmd</code>')
    }
    /* one install: nothing to tell apart */
    expect(text(card({ ...BASE, ...WINDOWS_NATIVE }))).not.toContain('MEW runs the one at')
  })
})

describe('task 314: Claude Code missing', () => {
  const LOOKED = [
    '~\\.local\\bin',
    '~\\AppData\\Roaming\\npm',
    '~\\AppData\\Local\\Microsoft\\WinGet\\Links',
  ]
  const MISSING: AgentProbe = {
    ...BASE,
    installed: false,
    version: null,
    supported: false,
    loggedIn: false,
    authMethod: null,
    install: null,
    system: 'windows',
    looked: LOOKED,
  }

  it('the setup page, then where MEW looks, then Windows’ own install', () => {
    expect(claudeProbeFix(true, MISSING)).toBe(
      `${CLAUDE_PROBE_FIXES.missing} MEW looks on its PATH and in \`~\\.local\\bin\`, \`~\\AppData\\Roaming\\npm\` and \`~\\AppData\\Local\\Microsoft\\WinGet\\Links\`. ${CLAUDE_WINDOWS_OWN}`
    )
    const html = card(MISSING)
    expect(html).toContain(
      '<a class="md-link" href="https://code.claude.com/docs/en/setup">code.claude.com/docs/en/setup</a>'
    )
    for (const folder of LOOKED) expect(html).toContain(`<code>${esc(folder)}</code>`)
    expect(text(html)).toContain(CLAUDE_WINDOWS_OWN)
    /* no command to copy: the setup page is the step */
    expect(html).not.toContain('plan-cmd')
  })

  it('the set-up link’s copy chip sits under its line, before where MEW looks (the copy link of task 312)', () => {
    const html = card(MISSING)
    const link = html.indexOf('href="https://code.claude.com/docs/en/setup"')
    const chip = html.indexOf('aria-label="copy link: the Claude Code setup page"')
    const looked = html.indexOf('MEW looks on its PATH')
    const check = html.indexOf('Check again')
    expect(link, 'the set-up link').toBeGreaterThan(-1)
    expect(chip, 'its copy link, after the link').toBeGreaterThan(link)
    expect(looked, 'where MEW looks, after the copy link').toBeGreaterThan(chip)
    expect(check, 'Check again, last').toBeGreaterThan(looked)
    expect(html.split('aria-label="copy link:').length - 1, 'one copy link').toBe(1)
    /* a found install's step has its command's copy, and no copy link */
    for (const probe of [tooOld(WINDOWS_NATIVE), signedOut(WINDOWS_NATIVE)])
      expect(card(probe)).not.toContain('aria-label="copy link:')
  })

  it('on a Mac, the folders alone', () => {
    const mac = {
      ...MISSING,
      system: 'mac' as const,
      looked: ['~/.local/bin', '/opt/homebrew/bin'],
    }
    expect(claudeProbeFix(true, mac)).toBe(
      `${CLAUDE_PROBE_FIXES.missing} MEW looks on its PATH and in \`~/.local/bin\` and \`/opt/homebrew/bin\`.`
    )
  })
})

describe('task 314: the card clears itself', () => {
  it('one status line, mounted from the first check, says each state in turn', () => {
    const head = (html: string) => html.slice(0, html.indexOf('</p>') + 4)
    const checking = head(card(null, false))
    const due = head(card(signedOut(WINDOWS_NATIVE)))
    const ready = head(card({ ...BASE, ...WINDOWS_NATIVE }))
    const at = '<div class="sub">Runs your installed Claude Code, signed in by you.</div>'
    expect(checking).toContain(
      `${at}<p class="rs" role="status">Checking your Claude Code install…</p>`
    )
    expect(due).toContain(`${at}<p class="rs plan-fix" role="status">Claude Code 2.1.336 at`)
    expect(ready).toContain(
      `${at}<p class="rs" role="status">Claude Code 2.1.336 · signed in with your Claude plan.</p>`
    )
    /* ready: the step and its notes are gone */
    const html = card({ ...BASE, ...WINDOWS_NATIVE })
    expect(html).not.toContain('plan-cmd')
    expect(html).not.toContain('plan-step')
    expect(text(html)).not.toContain(CLAUDE_WINDOWS_OWN)
  })

  it('the card checks again on the owner’s return, and each check is a new search', () => {
    const card = readFileSync(new URL('../ClaudePlanAccess.tsx', import.meta.url), 'utf8')
    expect(card).toContain('const stop = isTauri() ? recheckOnFocus(window, check) : () => {}')
    const shell = readFileSync(
      new URL('../../../../../desktop/src-tauri/src/claude.rs', import.meta.url),
      'utf8'
    )
    expect(shell).toMatch(
      /fn probe\(keys_aside: bool\) -> AgentProbe \{\n {4}let \(path, search\) = search\(\);/
    )
  })
})

describe('task 314: the route notes’ commands run as written', () => {
  const KEY_ALONE: AgentProbe = {
    ...BASE,
    authMethod: 'api_key',
    route: 'asIs',
    environmentKey: true,
    environmentGateway: false,
    asideMethod: null,
  }

  it('with the install named, the plan sign-in is its own command, in PowerShell on Windows', () => {
    const html = card({ ...KEY_ALONE, ...WINDOWS_NATIVE })
    expect(html).toContain(
      `<code>${esc('& "$env:USERPROFILE\\.local\\bin\\claude.exe" auth login')}</code> in PowerShell`
    )
    expect(html).not.toContain('<code>claude auth login</code>')
    const linux = card({
      ...KEY_ALONE,
      ...unix('linux', 'native', '~/.local/bin/claude', '~/.local/bin/claude'),
    })
    expect(linux).toContain('<code>~/.local/bin/claude auth login</code> in a terminal')
  })

  it('from a probe that names no install, the words stay as they were', () => {
    const html = card(KEY_ALONE)
    expect(html).toContain('<code>claude auth login</code> in a terminal')
  })
})

describe('task 314: every line in positive words', () => {
  it('found, step and notes, for every kind in every state', () => {
    const lines: string[] = [CLAUDE_WINDOWS_OWN, CLAUDE_COMMAND_COPIED, CLAUDE_COMMAND_BY_HAND]
    for (const [, found] of KINDS)
      for (const [, probeOf] of STATES) {
        const guide = claudeGuide(true, {
          ...probeOf(found),
          others: [{ kind: 'npm', place: 'x' }],
        })
        expect(guide, 'the guide for this install').not.toBeNull()
        lines.push(claudeSaidText(guide!.found), ...guide!.notes.map(claudeSaidText))
        lines.push(`${guide!.step!.where}, ${guide!.step!.lead}:`, guide!.step!.what)
      }
    lines.push('When you come back to MEW, this card checks again.')
    for (const line of lines) expect(line.replace(/`[^`]*`/g, '')).not.toMatch(NEGATION)
  })
})

/* the privacy read: a folder that would name the user (a per-user folder in a system tree,
   or one named like the user in the home folder) is said by its file alone, with the bare
   command (mew-agent install_tests.rs pins the Rust side); the words set only the file as
   code */
describe('task 314: an install in a folder the words leave unnamed', () => {
  const UNNAMED: Found = {
    system: 'windows',
    install: {
      kind: 'other',
      place: `claude.exe${CLAUDE_OUTSIDE_HOME}`,
      run: 'claude',
      update: 'claude update',
      signIn: 'claude auth login',
      powershell: true,
    },
  }

  it('chat sets the file as code, then says where in words, with the bare command', () => {
    expect(claudeProbeFix(true, tooOld(UNNAMED))).toBe(
      'Claude Code 2.1.220 at `claude.exe` in a folder outside your home folder is older than MEW needs: 2.1.221 or newer. ' +
        'Update it with `claude update` in PowerShell, then come back to MEW. ' +
        CLAUDE_WINDOWS_OWN
    )
    expect(
      claudeProbeFix(true, {
        ...tooOld(WINDOWS_NATIVE),
        others: [{ kind: 'other', place: `claude.exe${CLAUDE_OUTSIDE_HOME}` }],
      })
    ).toContain(
      'the one at `claude.exe` in a folder outside your home folder is a separate install'
    )
  })

  it('the card does the same', () => {
    const html = card(signedOut(UNNAMED))
    expect(html).toContain(
      '<p class="rs plan-fix" role="status">Claude Code 2.1.336 at <code>claude.exe</code> in a folder outside your home folder is signed out.</p>'
    )
    expect(html).toContain('<div class="plan-cmd"><code>claude auth login</code>')
  })

  it('the words are the ones Rust sends', () => {
    const rust = readFileSync(
      new URL('../../../../../desktop/src-tauri/crates/mew-agent/src/install.rs', import.meta.url),
      'utf8'
    )
    expect(rust).toContain(`format!("{name}${CLAUDE_OUTSIDE_HOME}")`)
  })
})
