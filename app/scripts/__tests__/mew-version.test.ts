/* Task 297, round 1 (M1): every build names the version, the deployed web image
   too. The image builds from app/ alone, so docker-compose.yml hands it the
   desktop shell's config as a named build context and the Dockerfile puts it
   where vite.config.ts reads it; a production build that still has no version
   stops rather than ship a Settings page without its line. */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'

const here = path.dirname(fileURLToPath(import.meta.url)) // app/scripts/__tests__
const APP = path.resolve(here, '../..')
const REPO = path.resolve(APP, '..')
/* where vite.config.ts reads the version: in the repo, and in the image, where
   /app is the WORKDIR and the Dockerfile puts the config at /desktop/src-tauri */
const DESKTOP_CONF = path.join(REPO, 'desktop/src-tauri/tauri.conf.json')
/* the image's own test run (the app helper's `test`) holds app/ alone: the
   compose and Dockerfile rows read the repo, as CI's unit job does */
const inRepo = existsSync(path.join(REPO, '.github'))

type Lib = {
  buildVersion?: (confPath: string, env?: Record<string, string | undefined>) => string
  versionRequired?: (version: string) => {
    name: string
    apply?: string
    buildStart?: (this: { error: (m: string) => never }) => void
  }
}
/* written before the module, so each row loads it itself and is red at its
   own claim, not the file at load */
const lib = (): Promise<Lib> =>
  import(/* @vite-ignore */ new URL('../lib/mewVersion.mjs', import.meta.url).href).catch(
    () => ({})
  )

const scratch = mkdtempSync(path.join(tmpdir(), 'mew-version-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

describe('task 297: every build names the version', () => {
  it("the version is the desktop config's, else MEW_VERSION, else none", async () => {
    const { buildVersion } = await lib()
    expect(typeof buildVersion).toBe('function')
    const conf = path.join(scratch, 'tauri.conf.json')
    writeFileSync(conf, JSON.stringify({ version: '2027.1.0' }))
    expect(buildVersion!(conf, { MEW_VERSION: '2026.12.9' })).toBe('2027.1.0')
    const none = path.join(scratch, 'absent.json')
    expect(buildVersion!(none, { MEW_VERSION: '2026.12.9' })).toBe('2026.12.9')
    expect(buildVersion!(none, {})).toBe('')
    /* the image's stand-in config holds no version: MEW_VERSION still counts */
    const empty = path.join(scratch, 'empty.json')
    writeFileSync(empty, '{}')
    expect(buildVersion!(empty, { MEW_VERSION: '2026.12.9' })).toBe('2026.12.9')
  })

  it('a production build with no version stops; with one it goes on', async () => {
    const { versionRequired } = await lib()
    expect(typeof versionRequired).toBe('function')
    const stop = (m: string): never => {
      throw new Error(m)
    }
    const none = versionRequired!('')
    expect(none.apply).toBe('build')
    expect(() => none.buildStart!.call({ error: stop })).toThrow(/MEW_VERSION/)
    expect(() => versionRequired!('2026.12.1').buildStart!.call({ error: stop })).not.toThrow()
  })

  it('vite.config.ts stamps the config version and holds the build to it', async () => {
    const config = (await import('../../vite.config')).default as unknown as {
      define?: Record<string, string>
      plugins?: unknown[]
    }
    const names = (config.plugins ?? []).flat(3).map((p) => (p as { name?: string } | null)?.name)
    expect(names).toContain('mew-version-required')
    /* the stamp itself, the same read as every build's */
    const { buildVersion } = await lib()
    expect(typeof buildVersion).toBe('function')
    expect(config.define?.__MEW_VERSION__).toBe(JSON.stringify(buildVersion!(DESKTOP_CONF)))
  })

  it.skipIf(!inRepo)(
    'the web image gets the desktop config where vite.config.ts reads it, in the stage the build and dev servers share',
    async () => {
      const compose = readFileSync(path.join(REPO, 'docker-compose.yml'), 'utf8')
      /* the named build context, in the file the Makefile and the app helper both drive */
      expect(compose).toMatch(/additional_contexts:\s*\n\s+desktop: \.\/desktop\/src-tauri\s*\n/)
      const dockerfile = readFileSync(path.join(APP, 'Dockerfile'), 'utf8')
      const stage = (name: string) => {
        const m = dockerfile.match(
          new RegExp(`^FROM [^\\n]+ AS ${name}\\n([\\s\\S]*?)(?=^FROM |(?![\\s\\S]))`, 'm')
        )
        return m ? m[1] : ''
      }
      /* /app is the WORKDIR, so ../desktop/src-tauri is /desktop/src-tauri */
      expect(stage('deps')).toContain(
        'COPY --from=desktop /tauri.conf.json /desktop/src-tauri/tauri.conf.json'
      )
      expect(dockerfile).toMatch(/^FROM deps AS build$/m)
      expect(dockerfile).toMatch(/^FROM deps AS dev$/m)
      /* a plain `docker build app/` has a stand-in the named context replaces */
      expect(dockerfile).toMatch(/^FROM [^\n]+ AS desktop$/m)
      /* the context sends that one file, not the shell's build output beside it */
      const ignore = readFileSync(path.join(REPO, 'desktop/src-tauri/.dockerignore'), 'utf8')
      expect(ignore.split('\n').filter((l) => l && !l.startsWith('#'))).toEqual([
        '*',
        '!tauri.conf.json',
      ])
      /* and in the repo the config always names one */
      const { buildVersion } = await lib()
      expect(typeof buildVersion).toBe('function')
      expect(buildVersion!(DESKTOP_CONF, {})).toMatch(/^\d{4}\.\d+\.\d+/)
    }
  )
})
