/* Task 297: the version Settings names, for vite.config.ts. Every build reads
   it from the desktop shell's own config, desktop/src-tauri/tauri.conf.json,
   so the web build and the installer say the same. The web image builds from
   app/ alone: docker-compose.yml hands it that file as the named build context
   "desktop", and the Dockerfile puts it where vite.config.ts reads it. */
import { existsSync, readFileSync } from 'node:fs'

/** The config's version, else MEW_VERSION (a plain `docker build app/`, whose
    stand-in config names none), else ''. */
export function buildVersion(confPath, env = process.env) {
  if (existsSync(confPath)) {
    const version = JSON.parse(readFileSync(confPath, 'utf8')).version
    if (version) return String(version)
  }
  return env.MEW_VERSION ?? ''
}

/** Stops a production build that has no version, so the Settings line cannot
    drop out of a build unseen. The dev server and the tests do not build, so
    they run without it. */
export function versionRequired(version) {
  return {
    name: 'mew-version-required',
    apply: 'build',
    buildStart() {
      if (!version)
        this.error(
          'no version for Settings: desktop/src-tauri/tauri.conf.json is absent or names none. ' +
            'Build from the repo (docker compose hands the image that file), or pass ' +
            'MEW_VERSION (docker build --build-arg MEW_VERSION=<version> app/).'
        )
    },
  }
}
