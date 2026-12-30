/* One MEW at a time (task 187), pinned where a Rust test cannot run: CI runs
   `cargo test` on the shell's member crates only, never on the desktop crate
   itself. So these rows read the shell's own files, the way csp.test.ts reads
   tauri.conf.json:
   - the single-instance plugin is the FIRST plugin in run(), before every
     other plugin and before setup starts the brain, and its callback brings
     the running window forward (focus_main);
   - on macOS a Dock or Finder reopen brings the hidden window forward too;
   - the plugin is pinned to the release the lock holds, with its checksum,
     and `time` stays at 0.3.47. */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url)) // app/src/adapters/__tests__
const TAURI = resolve(here, '../../../../desktop/src-tauri')
const read = (file: string) => readFileSync(resolve(TAURI, file), 'utf8')

/** The body of `pub fn run()`, up to the end of the file. */
function runBody(): string {
  const lib = read('src/lib.rs')
  const at = lib.indexOf('pub fn run()')
  expect(at).toBeGreaterThan(-1)
  return lib.slice(at)
}

/** One `[[package]]` entry of Cargo.lock, by name and version. */
function lockEntry(name: string, version: string): string | undefined {
  return read('Cargo.lock')
    .split('[[package]]')
    .find(
      (entry) => entry.includes(`name = "${name}"\n`) && entry.includes(`version = "${version}"\n`)
    )
}

describe('one MEW at a time (task 187)', () => {
  it('the single-instance plugin is the first plugin in run(), and its callback brings the window forward', () => {
    const run = runBody()
    const first = run.indexOf('.plugin(')
    expect(first).toBeGreaterThan(-1)
    expect(run.slice(first, first + 80)).toMatch(/^\.plugin\(tauri_plugin_single_instance::init\(/)
    /* its callback is focus_main, and it closes before the next plugin */
    const next = run.indexOf('.plugin(', first + 1)
    expect(next).toBeGreaterThan(first)
    expect(run.slice(first, next)).toMatch(/\|app, _args, _cwd\|\s*\{\s*focus_main\(app\);\s*\}/)
    /* the brain starts in setup, after every plugin */
    expect(run.indexOf('manage_brain(')).toBeGreaterThan(run.lastIndexOf('.plugin('))
  })

  /* an `if let` in run() or a match arm (task 188's exit match) reads the same */
  it('on macOS, a Dock reopen with no visible window brings the window forward', () => {
    expect(runBody()).toMatch(
      /#\[cfg\(target_os = "macos"\)\][\s\S]{0,120}tauri::RunEvent::Reopen \{\s*has_visible_windows: false,[\s\S]{0,80}focus_main\(handle\)[;,]/
    )
  })

  it('the plugin is pinned to the release the lock holds, and time stays at 0.3.47', () => {
    expect(read('Cargo.toml')).toMatch(/^tauri-plugin-single-instance = "=2\.5\.5"$/m)
    const entry = lockEntry('tauri-plugin-single-instance', '2.5.5')
    expect(entry).toBeDefined()
    expect(entry).toContain(
      'checksum = "726b6da0dd5bd1344f84f4108a622c07d01923baacb5c803a605189672c5352f"'
    )
    /* mew-desktop names it among its dependencies */
    expect(lockEntry('mew-desktop', '0.1.0')).toMatch(/"tauri-plugin-single-instance",/)
    expect(lockEntry('time', '0.3.47')).toBeDefined()
    expect(read('Cargo.lock').match(/^name = "time"$/gm)).toHaveLength(1)
  })
})
