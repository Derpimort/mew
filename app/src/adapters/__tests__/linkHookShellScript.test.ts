/* Why a chat link did nothing on the built desktop app (the maintainer
   clicked 'Leroy, 2009' under a reply on Windows, 2026.12.1): the shell
   plugin, which the desktop keeps for the brain sidecar, injects a click
   script of its own that no option switches off. On document.body it
   cancels every target=_blank http(s) click and asks for shell.open, which
   the capability never grants, so that ask opens nothing. MEW's hook then
   listened in the bubble phase at the window, after body: it found the click
   already cancelled and let it be. The Windows link proof
   (desktop/scripts/windows-link-proof.mjs) showed it on the built exe: the
   click was cancelled before the hook, the opener was never asked, and the
   same opener asked directly opened the address.

   These rows run that exact script (copied from the pinned crate; the guard
   below ties the copy to Cargo.lock) against MEW's own installLinkHook, in a
   small model of DOM event flow: capture from the window down to the link,
   then bubble back up, with preventDefault and stopPropagation. */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CLAUDE_SETUP_URL } from '../desktop'
import { installLinkHook, linkClickHook, type LinkClick } from '../desktopShell'

const SHELL_VERSION = '2.3.6'
const SHELL_SCRIPT_FILE = `./fixtures/tauri-plugin-shell-${SHELL_VERSION}-init-iife.js.txt`
/* sha256 of src/init-iife.js in tauri-plugin-shell 2.3.6 from crates.io (the
   crate's checksum is the lockfile's); 2.6.0, the newest 2.x, ships the same
   bytes */
const SHELL_SCRIPT_SHA256 = '0a5e858de752c1c75e928c1dba39358a92792a5c43aae357126b0133f4456f98'

const shellScript = () => readFileSync(new URL(SHELL_SCRIPT_FILE, import.meta.url), 'utf8')

const APP = 'http://tauri.localhost'
const PAPER = 'https://doi.org/10.1016/j.obhdp.2009.04.002'

type Fn = (event: ModelEvent) => void
interface ModelEvent extends LinkClick {
  type: string
  target: ModelNode
}

/** A node in the model: listeners by phase, a parent, and what the shell
    plugin's script reads of an element (nodeName, matches, href, target). */
class ModelNode {
  listeners: { fn: Fn; capture: boolean }[] = []
  readonly nodeName: string
  readonly parentElement: ModelNode | null
  readonly attrs: { href?: string; target?: string }
  constructor(
    nodeName: string,
    parentElement: ModelNode | null,
    attrs: { href?: string; target?: string } = {}
  ) {
    this.nodeName = nodeName
    this.parentElement = parentElement
    this.attrs = attrs
  }
  get href() {
    return this.attrs.href ?? ''
  }
  get target() {
    return this.attrs.target ?? ''
  }
  matches(selector: string) {
    return selector === 'a' && this.nodeName === 'A'
  }
  addEventListener(_type: string, fn: Fn, opts?: boolean | { capture?: boolean }) {
    this.listeners.push({ fn, capture: typeof opts === 'boolean' ? opts : !!opts?.capture })
  }
  removeEventListener(_type: string, fn: Fn, opts?: boolean | { capture?: boolean }) {
    const capture = typeof opts === 'boolean' ? opts : !!opts?.capture
    this.listeners = this.listeners.filter((l) => l.fn !== fn || l.capture !== capture)
  }
}

/** The page: window → html → body → #root → the reply → the link. */
function page() {
  const win = new ModelNode('#window', null)
  const html = new ModelNode('HTML', null)
  const body = new ModelNode('BODY', html)
  const root = new ModelNode('DIV', body)
  const reply = new ModelNode('DIV', root)
  const link = new ModelNode('A', reply, { href: PAPER, target: '_blank' })
  const label = new ModelNode('SPAN', link)
  const document = {
    readyState: 'complete',
    querySelector: (s: string) => (s === 'body' ? body : null),
  }
  return { win, html, body, root, reply, link, label, document }
}

/** One left click on `target`, through capture, target and bubble; `ctrlKey`
    for a Ctrl-click. */
function click(p: ReturnType<typeof page>, target: ModelNode, ctrlKey = false): ModelEvent {
  const up: ModelNode[] = []
  for (let n: ModelNode | null = target; n; n = n.parentElement) up.push(n)
  const path = [...up, p.win] // composedPath: the target first, the window last
  let stopped = false
  const event: ModelEvent = {
    type: 'click',
    target,
    defaultPrevented: false,
    button: 0,
    metaKey: false,
    altKey: false,
    ctrlKey,
    shiftKey: false,
    composedPath: () => path,
    preventDefault() {
      event.defaultPrevented = true
    },
  }
  ;(event as unknown as { stopPropagation(): void }).stopPropagation = () => {
    stopped = true
  }
  const run = (node: ModelNode, phase: 'capture' | 'target' | 'bubble') => {
    for (const l of [...node.listeners])
      if (phase === 'target' || l.capture === (phase === 'capture')) l.fn(event)
  }
  for (const node of [...path].reverse().slice(0, -1)) {
    run(node, 'capture')
    if (stopped) return event
  }
  run(target, 'target')
  for (const node of path.slice(1)) {
    if (stopped) return event
    run(node, 'bubble')
  }
  return event
}

/** The shell with what the hook and the plugin's script reach: the opener,
    and the IPC, which records each command asked for. Tauri refuses
    shell.open (the capability grants no shell permission); the model
    records the ask and answers nothing, so no rejection goes unhandled. */
function shell(p: ReturnType<typeof page>) {
  const opened: string[] = []
  const asked: { cmd: string; args: unknown }[] = []
  const win = Object.assign(p.win, {
    __TAURI_INTERNALS__: {
      invoke: (cmd: string, args: unknown) => {
        asked.push({ cmd, args })
        return new Promise(() => {})
      },
    },
    __TAURI__: { opener: { openUrl: async (url: string) => void opened.push(url) } },
    location: { origin: APP },
  })
  vi.stubGlobal('window', win)
  vi.stubGlobal('document', p.document)
  return { opened, asked }
}

const runShellScript = () => new Function(shellScript())()
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => vi.unstubAllGlobals())

describe('the shell plugin’s own click script (the cause)', () => {
  it('is the pinned crate’s script, byte for byte', () => {
    const lock = readFileSync(
      new URL('../../../../desktop/src-tauri/Cargo.lock', import.meta.url),
      'utf8'
    )
    const pinned = /name = "tauri-plugin-shell"\nversion = "([^"]+)"/.exec(lock)?.[1]
    /* a new shell plugin: copy its src/init-iife.js here under its version,
       set the two constants above, and read these rows again */
    expect(pinned).toBe(SHELL_VERSION)
    expect(createHash('sha256').update(shellScript()).digest('hex')).toBe(SHELL_SCRIPT_SHA256)
    const lib = readFileSync(
      new URL('../../../../desktop/src-tauri/src/lib.rs', import.meta.url),
      'utf8'
    )
    expect(lib).toContain('.plugin(tauri_plugin_shell::init())')
  })

  it('cancels a target=_blank web link on body and asks for shell.open', () => {
    const p = page()
    const { asked } = shell(p)
    runShellScript()
    const event = click(p, p.label)
    expect(event.defaultPrevented).toBe(true)
    expect(asked).toEqual([{ cmd: 'plugin:shell|open', args: { path: PAPER } }])
  })

  it('a hook in the bubble phase at the window finds the click cancelled and opens nothing', async () => {
    const p = page()
    const { opened } = shell(p)
    runShellScript()
    const bubbling = linkClickHook((url) => opened.push(url), APP)
    p.win.addEventListener('click', bubbling as unknown as Fn)
    click(p, p.label)
    await settle()
    expect(opened).toEqual([])
  })
})

describe('MEW’s hook with the shell plugin’s script in the page', () => {
  it('opens a reply’s link through the opener, once', async () => {
    const p = page()
    const { opened, asked } = shell(p)
    runShellScript()
    const report = vi.fn()
    installLinkHook(report)
    click(p, p.label)
    await settle()
    expect(opened).toEqual([PAPER])
    expect(report).toHaveBeenCalledWith(PAPER, true, undefined)
    /* the plugin's script still asks for shell.open, which the capability
       refuses (linkHook.test.tsx pins that no shell permission is granted) */
    expect(asked.map((a) => a.cmd)).toEqual(['plugin:shell|open'])
  })

  it('whichever script the page loads first: the hook added before it opens the link too', async () => {
    const p = page()
    const { opened } = shell(p)
    installLinkHook()
    runShellScript()
    click(p, p.label)
    await settle()
    expect(opened).toEqual([PAPER])
  })

  it('a link that opens itself answers a Ctrl-click once, and the hook leaves it be', async () => {
    /* the Claude Code setup link (ClaudePlanAccess): no target, and a click
       handler of its own, which React runs from the root in the bubble phase:
       it cancels the click and opens the page itself */
    const p = page()
    const { opened } = shell(p)
    runShellScript()
    installLinkHook()
    const setup = new ModelNode('A', p.reply, { href: CLAUDE_SETUP_URL })
    const itself: string[] = []
    p.root.addEventListener('click', (event) => {
      if (event.target !== setup) return
      event.preventDefault()
      itself.push(CLAUDE_SETUP_URL)
    })
    click(p, setup, true)
    await settle()
    expect(itself).toEqual([CLAUDE_SETUP_URL])
    expect(opened).toEqual([])
  })

  it('a Ctrl-click on a web link with no target still opens it, once', async () => {
    const p = page()
    const { opened, asked } = shell(p)
    runShellScript()
    installLinkHook()
    const plain = new ModelNode('A', p.reply, { href: PAPER })
    click(p, plain, true)
    await settle()
    expect(opened).toEqual([PAPER])
    expect(asked).toEqual([]) // the shell plugin's script takes target=_blank links only
  })

  it('takes a new-window link in the capture phase and any other in the bubble phase; its removal takes both out', () => {
    const p = page()
    shell(p)
    const remove = installLinkHook()
    expect(p.win.listeners.map((l) => l.capture)).toEqual([true, false])
    remove()
    expect(p.win.listeners).toEqual([])
  })
})
