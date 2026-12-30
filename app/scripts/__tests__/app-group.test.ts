/* PERF 17 (task 140): the app group's standing check (scripts/lib/appGroup.mjs,
   run by check-bundle-size.mjs in CI). Real rolldown builds of a small
   fixture in the key probe's shape from #315's first build: the entry loads
   a barrel, the barrel re-exports a module the entry never uses, and a lazy
   screen uses that module through the barrel. With vite.config.ts's `app`
   group the module rides the first load; without the group it rides the
   screen's lazy chunk. The check fails and names the module and the barrel.
   With the screen importing the module from its own file, the check passes. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build } from 'vite'
import { afterAll, describe, expect, it } from 'vitest'
import { eagerFiles } from '../check-bundle-size.mjs'
import {
  appGroupMoves,
  chunkModulesPlugin,
  formatMoves,
  readBuild,
  type ChunkBuild,
} from '../lib/appGroup.mjs'

const root = mkdtempSync(path.join(tmpdir(), 'mew-app-group-test-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

/** The fixture app. `throughBarrel`: the barrel re-exports the probe and the
    screen imports it from there; else the screen imports it from its own
    file and the barrel leaves it out (#315's fix for the key probe). */
function fixture(name: string, throughBarrel: boolean) {
  const from = throughBarrel ? './barrel' : './probe'
  const dir = path.join(root, name)
  mkdirSync(path.join(dir, 'src'), { recursive: true })
  const files: Record<string, string> = {
    'src/main.ts': [
      `import { used } from './barrel'`,
      `document.title = used()`,
      `;(globalThis as { openScreen?: () => unknown }).openScreen = () =>`,
      `  import('./screen').then((m) => m.run())`,
    ].join('\n'),
    'src/barrel.ts': [
      throughBarrel ? `export { probe } from './probe'` : '',
      `import { word } from './util'`,
      `export const used = () => word().toUpperCase()`,
    ].join('\n'),
    'src/util.ts': `export const word = () => 'used'`,
    'src/probe.ts': `export const probe = (s: string) => s.split('').reverse().join('-')`,
    'src/screen.ts': [
      `import { probe } from '${from}'`,
      `export const run = () => probe('screen')`,
    ].join('\n'),
  }
  for (const [file, text] of Object.entries(files)) writeFileSync(path.join(dir, file), text + '\n')
  return dir
}

/** One build of the fixture, with the `app` group as vite.config.ts writes it
    or without it, read as the check reads it. */
async function built(dir: string, group: boolean): Promise<ChunkBuild> {
  const outDir = path.join(dir, group ? 'grouped' : 'plain')
  const src = path.join(dir, 'src') + path.sep
  await build({
    configFile: false,
    root: dir,
    logLevel: 'silent',
    plugins: [chunkModulesPlugin()],
    build: {
      outDir,
      emptyOutDir: true,
      manifest: true,
      minify: false,
      rolldownOptions: {
        input: path.join(dir, 'src/main.ts'),
        output: {
          codeSplitting: {
            groups: group
              ? [
                  {
                    name: 'app',
                    test: (id: string) => id.startsWith(src),
                    tags: ['$initial' as const],
                    priority: 5,
                  },
                ]
              : [],
          },
        },
      },
    },
  })
  return readBuild(outDir, eagerFiles)
}

describe('PERF 17 — the app group moves no module between the first load and a lazy chunk', () => {
  it('a barrel the entry loads re-exports a module only a lazy screen uses: the check fails and names it, with the barrel', async () => {
    const dir = fixture('through-barrel', true)
    const grouped = await built(dir, true)
    const plain = await built(dir, false)

    /* rolldown's own placement: the probe rides the screen's lazy chunk */
    expect(plain.eager.has('src/probe.ts')).toBe(false)
    expect(plain.eager.has('src/util.ts')).toBe(true)
    /* the group's: the probe rides the first load */
    expect(grouped.eager.has('src/probe.ts')).toBe(true)

    const moves = appGroupMoves(grouped, plain)
    expect(moves).toHaveLength(1)
    expect(moves[0]).toMatchObject({
      module: 'src/probe.ts',
      into: 'first load',
      eagerImporters: ['src/barrel.ts'],
      lazyThroughEager: ['src/screen.ts'],
      grouped: [expect.stringMatching(/^assets\/main-/)],
      plain: [expect.stringMatching(/^assets\/screen-/)],
    })
    const report = formatMoves(moves).join('\n')
    expect(report).toContain('src/probe.ts: the app group puts it in the first load')
    expect(report).toContain('imported or re-exported from the first load by: src/barrel.ts')
    expect(report).toContain('lazy modules importing those: src/screen.ts')
  })

  it('the screen imports the module from its own file and the barrel leaves it out: the same modules load first with the group and without it', async () => {
    const dir = fixture('own-file', false)
    const grouped = await built(dir, true)
    const plain = await built(dir, false)
    expect(grouped.eager.has('src/probe.ts')).toBe(false)
    expect(appGroupMoves(grouped, plain)).toEqual([])
    expect([...grouped.eager].sort()).toEqual([...plain.eager].sort())
  })
})
