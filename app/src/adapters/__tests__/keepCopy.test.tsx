/* Task 307: "download a copy" on the desktop is written by the shell
   (save_backup_copy), so MEW can say where it went. These rows hold the
   adapter (adapters/keepCopy.ts) at the shell's window.__TAURI__ seam, the
   real export it hands over (Dexie over fake-indexeddb), Settings' note
   (CopyNote, rendered) and Settings' wiring. The chat line's rows are in
   state/__tests__/held-line-273.test.ts. Rows red first. */
import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dayKey } from '../../domain/time'
import { DEFAULT_SETTINGS } from '../../domain/types'
import { CopyNote, CopyNoteSlot } from '../../ui/components/CopyNote'
import { keepBackupCopy, keepCopy } from '../keepCopy'
import { createDexieStorage } from '../storage'

const web = vi.hoisted(() => ({ got: [] as { json: string; name: string }[] }))
vi.mock('../download', async (real) => ({
  ...(await real<typeof import('../download')>()),
  downloadJson: (json: string, name: string) => void web.got.push({ json, name }),
}))

const NOW = new Date(2027, 0, 2, 9, 30)
const NAME = `mew-backup-${dayKey(NOW)}.json`
/* the system user's name, made at run time, in the path the shell answers */
const HOME = `/home/${['owner', Math.random().toString(36).slice(2, 8)].join('-')}`

/** The shell at its seam: every invoke asked, answered by `answer`. */
function desktop(answer: (cmd: string, args: Record<string, unknown>) => unknown) {
  const asked: { cmd: string; args: Record<string, unknown> }[] = []
  vi.stubGlobal('window', {
    __TAURI_INTERNALS__: {},
    __TAURI__: {
      core: {
        invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
          asked.push({ cmd, args })
          return answer(cmd, args)
        },
      },
    },
  })
  return asked
}
/** save_backup_copy as the shell answers it: the file, its folder in words, the path */
const saves = (_cmd: string, args: Record<string, unknown>) => ({
  file: args.name,
  folder: 'Downloads',
  path: `${HOME}/Downloads/${String(args.name)}`,
})

beforeEach(() => {
  web.got = []
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('task 307: a copy the owner asks for', () => {
  it("in a plain browser it is the browser's download, as before, and no shell is asked", async () => {
    vi.stubGlobal('window', {})
    expect(await keepCopy('{"week":1}', NAME)).toEqual({ kind: 'downloaded' })
    expect(web.got).toEqual([{ json: '{"week":1}', name: NAME }])
  })

  it('on the desktop the shell is asked to save that json under that name, and its answer says where', async () => {
    const asked = desktop(saves)
    const kept = await keepCopy('{"week":1}', NAME)
    expect(asked).toEqual([{ cmd: 'save_backup_copy', args: { name: NAME, json: '{"week":1}' } }])
    expect(kept).toEqual({
      kind: 'saved',
      file: NAME,
      folder: 'Downloads',
      path: `${HOME}/Downloads/${NAME}`,
    })
    expect(web.got, 'no webview download on the desktop').toEqual([])
  })

  it("a copy the shell refuses comes back with the shell's reason", async () => {
    desktop(() => Promise.reject('Access is denied. (os error 5)'))
    expect(await keepCopy('{}', NAME)).toEqual({
      kind: 'refused',
      reason: 'Access is denied. (os error 5)',
    })
  })

  it("Settings' copy is the real export, as it is, and a key-shaped value made at run time is in none of it", async () => {
    const key = ['sk', 'ant', Math.random().toString(36).slice(2, 12)].join('-')
    const storage = createDexieStorage()
    await storage.wipe()
    await storage.putSettings({
      ...DEFAULT_SETTINGS,
      anthropicKey: key,
      openaiKey: `${key}-openai`,
      brainToken: `${key}-brain`,
      mewName: 'Pixie',
    })
    const exported: string[] = []
    const asked = desktop(saves)
    const kept = await keepBackupCopy(async () => {
      exported.push(await storage.exportJson())
      return exported[0]
    }, NOW)
    expect(kept.kind).toBe('saved')
    expect(asked).toHaveLength(1)
    const sent = asked[0].args as { name: string; json: string }
    expect(sent.name).toBe(NAME)
    expect(sent.json, 'the export, as it is').toBe(exported[0])
    expect(sent.json).toContain('Pixie')
    expect(sent.json).not.toContain(key)
  })

  it('an export that reads nothing is a refusal with its reason, and asks the shell nothing', async () => {
    const asked = desktop(saves)
    const kept = await keepBackupCopy(async () => {
      throw new Error('the copy reads nothing')
    }, NOW)
    expect(kept).toEqual({ kind: 'refused', reason: 'the copy reads nothing' })
    expect(asked).toEqual([])
  })

  it("two taps on Settings' download while its copy is on its way make one copy, and both hear its answer (review n2)", async () => {
    let release = () => {}
    const asked = desktop(
      (cmd, args) => new Promise((done) => (release = () => done(saves(cmd, args))))
    )
    const first = keepBackupCopy(async () => '{"week":1}', NOW)
    const second = keepBackupCopy(async () => '{"week":2}', NOW)
    await vi.waitFor(() => expect(asked).toHaveLength(1))
    release()
    const answers = await Promise.all([first, second])
    expect(answers[1]).toEqual(answers[0])
    expect(answers[0].kind).toBe('saved')
    expect(asked.map((a) => a.args.json)).toEqual(['{"week":1}'])
    /* once it is answered, the next tap asks again */
    const asks = asked.length
    const third = keepBackupCopy(async () => '{"week":3}', NOW)
    await vi.waitFor(() => expect(asked).toHaveLength(asks + 1))
    release()
    expect((await third).kind).toBe('saved')
  })

  it("with MEW's desktop side out (one reload away), the copy is the webview's download, as before the shell wrote copies, and the answer says it was handed over (review m1)", async () => {
    const asked = desktop(saves)
    vi.resetModules()
    vi.doMock('../desktopShell', () => {
      throw new TypeError('Failed to fetch dynamically imported module')
    })
    try {
      const out = await import('../keepCopy')
      expect(await out.keepCopy('{"week":1}', NAME)).toEqual({ kind: 'handed', file: NAME })
      expect(web.got).toEqual([{ json: '{"week":1}', name: NAME }])
      expect(asked, 'the shell is out of reach: nothing asked').toEqual([])
    } finally {
      vi.doUnmock('../desktopShell')
      vi.resetModules()
    }
  })
})

describe("task 307: Settings' note under its download", () => {
  const saved = {
    kind: 'saved' as const,
    file: NAME,
    folder: 'Downloads',
    path: `${HOME}/Downloads/${NAME}`,
  }

  it('a saved copy: its name and folder, the whole path while the note is on screen, and "show in folder"', () => {
    const html = renderToStaticMarkup(<CopyNote kept={saved} reveal={async () => {}} />)
    expect(html).toContain('class="copy-note"')
    expect(html).toMatch(
      new RegExp(
        `class="copy-note-text">Saved ${NAME.replace(/\./g, '\\.')} in Downloads: <span class="copy-path">`
      )
    )
    expect(html).toContain(`${HOME}/Downloads/${NAME}`)
    expect(html).toMatch(/<button[^>]*>show in folder<\/button>/)
  })

  it('a refused copy: the reason and the tap that tries again, with no "Saved", no path and no "show in folder"', () => {
    const html = renderToStaticMarkup(
      <CopyNote kept={{ kind: 'refused', reason: 'Access is denied. (os error 5)' }} />
    )
    expect(html).toContain(
      'This device refused that copy just now (Access is denied. (os error 5)). &quot;download&quot; tries again whenever you like.'
    )
    expect(html).not.toMatch(/Saved|show in folder|copy-path/)
  })

  it('a copy handed to the webview\'s download (the desktop side out): its name and where to look, with no path and no "show in folder" (review m1)', () => {
    const html = renderToStaticMarkup(<CopyNote kept={{ kind: 'handed', file: NAME }} />)
    expect(html).toContain('data-copy="handed"')
    expect(html).toContain(
      `I handed the system a copy to save as ${NAME}. Look for it in Downloads.`
    )
    expect(html).not.toMatch(/Saved|show in folder|copy-path|refused/)
  })

  it("the note's live region is on the page before any copy is asked, and each note arrives inside it, the one region (review m2)", () => {
    expect(renderToStaticMarkup(<CopyNoteSlot kept={null} />)).toBe(
      '<div class="copy-slot" role="status"></div>'
    )
    for (const kept of [
      saved,
      { kind: 'handed' as const, file: NAME },
      { kind: 'refused' as const, reason: 'Access is denied. (os error 5)' },
    ]) {
      const html = renderToStaticMarkup(<CopyNoteSlot kept={kept} reveal={async () => {}} />)
      expect(html.startsWith('<div class="copy-slot" role="status"><div class="copy-note"')).toBe(
        true
      )
      expect(html.match(/role="status"/g), 'one live region, the slot').toHaveLength(1)
    }
  })

  it('"download" in Settings keeps the export through the same adapter, and the note sits under its row', () => {
    const page = readFileSync(new URL('../../ui/pages/SettingsPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('keepBackupCopy(exportData, new Date())')
    expect(page).not.toContain('downloadJson(')
    const row = page.indexOf('t="Backup &amp; restore"')
    /* the slot is there on the desktop before any copy (review m2) */
    const note = page.indexOf('{isTauri() && <CopyNoteSlot kept={copyNote} />}')
    const webRow = page.indexOf('{!isTauri() && storageKept === false && (')
    expect(row).toBeGreaterThan(0)
    expect(note).toBeGreaterThan(row)
    expect(webRow).toBeGreaterThan(note)
  })
})
