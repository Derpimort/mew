#!/usr/bin/env node
/* Rehearse MEMORY S6's move on a COPY of a MEW backup, against a throwaway
   gbrain at the pin, and report counts and verdicts only.

     node app/scripts/rehearse-brain-move.mjs --backup <mew-backup.json> --report <report.json>

   In order:
   1. Hash the backup and copy it into a fresh temp folder (read-only). The
      original is only read: here, and again at the end for its hash.
   2. Start a throwaway gbrain at the pin (desktop/gbrain.version) in Docker,
      listening on 127.0.0.1 only. The image is built once if it is missing.
   3. Run the engine (src/state/__tests__/brain-rehearsal-live.test.ts). The
      real store restores the copy into a throwaway in-memory profile, a
      desktop launch moves it into the brain, and six checks run.
   4. Vet the engine's report (scripts/lib/rehearsalReport.mjs). Only counts,
      kinds, dates and verdicts pass, or the whole report is withheld. The
      engine's own output is never shown: it can hold record text.
   5. Remove the brain and the temp folder, also when a check fails or the
      run is stopped, then check the backup's hash again.

   Exit 0 only when every check passes, the backup is unchanged and both are
   removed; 1 when a check failed; 2 when the command could not run (usage,
   an unreadable backup, no Docker, a brain that would not start). */

import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import {
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { failedReport, renderReport, vetReport } from './lib/rehearsalReport.mjs'

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PIN_FILE = resolve(APP, '..', 'desktop', 'gbrain.version')
const ENGINE = 'src/state/__tests__/brain-rehearsal-live.test.ts'
const VITEST = join(APP, 'node_modules', 'vitest', 'vitest.mjs')
const ENGINE_CAP_MS = 45 * 60_000
const BRAIN_CAP_MS = 120_000

const USAGE = `Rehearse the move of MEW's memory into gbrain on a copy of a backup.

  node app/scripts/rehearse-brain-move.mjs --backup <mew-backup.json> --report <report.json>

  --backup   a MEW backup (Settings → Backup & restore → download); only read
  --report   where the counts and verdicts go (JSON)
  --image    the gbrain image to use (default: built from desktop/gbrain.version)

Needs Docker. Prints counts, kinds, dates and verdicts only.`

const say = (line) => process.stdout.write(`${line}\n`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Whether `report` would write over `backup`: the same file by any path,
    a symlink or a hard link included. */
export function sameFile(backup, report) {
  try {
    const a = statSync(backup)
    if (existsSync(report)) {
      const b = statSync(report)
      return a.dev === b.dev && a.ino === b.ino
    }
    return join(realpathSync(dirname(report)), basename(report)) === realpathSync(backup)
  } catch {
    return false
  }
}

/** --flag value pairs; anything else is a usage error */
export function parseArgs(argv) {
  const known = new Set(['--backup', '--report', '--image', '--run-id', '--stand-in-fault'])
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    if (flag === '--help' || flag === '-h') return { help: true }
    if (!known.has(flag) || i + 1 >= argv.length) return { error: `unknown or incomplete: ${flag}` }
    out[flag.slice(2)] = argv[++i]
  }
  return out
}

/** the pin, "owner/repo#ref" */
function readPin() {
  const pin = readFileSync(PIN_FILE, 'utf8').trim()
  const m = /^([\w.-]+\/[\w.-]+)#([0-9a-f]{7,40})$/.exec(pin)
  if (!m) throw new Error('desktop/gbrain.version does not read as owner/repo#commit')
  return { repo: m[1], ref: m[2] }
}

const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')

function docker(args, { input, timeout = 120_000 } = {}) {
  const r = spawnSync('docker', args, { input, timeout, encoding: 'utf8' })
  return { ok: r.status === 0, out: (r.stdout ?? '').trim() }
}

/** Docker Desktop sometimes times out on a busy machine, so a call is tried
    a few times. `docker run` goes through here too: a retry after a run that
    did start fails on the container's name, and the cleanup removes that
    container either way. */
async function dockerRetry(args, opts, tries = 3) {
  for (let i = 0; i < tries; i++) {
    const r = docker(args, opts)
    if (r.ok) return r
    await sleep(2_000)
  }
  return { ok: false, out: '' }
}

/** The pinned gbrain, as the live tests run it: bun, gbrain at the pin
    under /work, nothing else. */
function dockerfile({ repo, ref }) {
  const pkg = JSON.stringify({
    name: 'mew-rehearsal-brain',
    private: true,
    dependencies: { gbrain: `github:${repo}#${ref}` },
  })
  return [
    'FROM oven/bun:1',
    'WORKDIR /work',
    `RUN printf '%s' '${pkg}' > package.json && bun install --production`,
    '',
  ].join('\n')
}

const CLI = 'bun node_modules/gbrain/src/cli.ts'
const BOOT = [
  `${CLI} init --pglite --non-interactive --no-embedding >/dev/null 2>&1`,
  `${CLI} auth create mew-rehearsal --takes-holders world >/work/token 2>/dev/null`,
  `exec ${CLI} serve --http --port 3131 --bind 0.0.0.0 --suppress-bootstrap-token`,
].join(' && ')

/** Start the throwaway brain; resolves to its url and token. */
async function startBrain(name, image) {
  const run = await dockerRetry(
    [
      'run',
      '-d',
      '--rm',
      '--name',
      name,
      '--label',
      'mew-rehearsal=1',
      '-w',
      '/work',
      '-e',
      'GBRAIN_HOME=/work/brain',
      '-p',
      '127.0.0.1::3131',
      image,
      'sh',
      '-c',
      BOOT,
    ],
    {},
    2
  )
  if (!run.ok) return null
  const stop = Date.now() + BRAIN_CAP_MS
  let url = ''
  let token = ''
  while (Date.now() < stop) {
    if (!url) {
      const port = docker(['port', name, '3131/tcp'], { timeout: 20_000 })
      const m = /127\.0\.0\.1:(\d+)/.exec(port.out)
      if (m) url = `http://127.0.0.1:${m[1]}`
    }
    if (!token) {
      const t = docker(['exec', name, 'cat', '/work/token'], { timeout: 20_000 })
      token = /gbrain_[A-Za-z0-9_-]+/.exec(t.out)?.[0] ?? ''
    }
    if (url && token) {
      try {
        const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(3_000) })
        if (res.ok) return { url, token }
      } catch {
        /* not listening yet */
      }
    }
    const running = docker(['inspect', '-f', '{{.State.Running}}', name], { timeout: 20_000 })
    if (running.ok && running.out === 'false') return null
    await sleep(1_000)
  }
  return null
}

/** Run the engine; its output is drained and never shown. Resolves to its
    exit code, or null when it ran past the cap or could not start. */
function runEngine(env, onChild) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [VITEST, 'run', ENGINE, '--maxWorkers=1', '--silent'], {
      cwd: APP,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    onChild(child)
    child.stdout.resume()
    child.stderr.resume()
    const cap = setTimeout(() => child.kill('SIGKILL'), ENGINE_CAP_MS)
    child.on('error', () => {
      clearTimeout(cap)
      done(null)
    })
    child.on('exit', (code) => {
      clearTimeout(cap)
      done(code)
    })
  })
}

export async function main(argv) {
  const args = parseArgs(argv)
  if (args.help) {
    say(USAGE)
    return 0
  }
  if (args.error || !args.backup || !args.report) {
    say(USAGE)
    return 2
  }
  const backup = resolve(args.backup)
  const reportPath = resolve(args.report)
  if (reportPath === backup || sameFile(backup, reportPath)) {
    say('The report goes to its own file: --report must name a different file from --backup.')
    return 2
  }
  if (!existsSync(dirname(reportPath))) {
    say('The folder for --report does not exist.')
    return 2
  }
  const runId = args['run-id'] ?? randomBytes(4).toString('hex')
  if (!/^[a-z0-9]{1,16}$/.test(runId)) {
    say('--run-id takes 1-16 lowercase letters and digits.')
    return 2
  }
  const fault = args['stand-in-fault'] ?? ''
  if (fault && fault !== 'lose-one-record') {
    say('--stand-in-fault takes: lose-one-record')
    return 2
  }

  /* 1. the backup: read, hashed, checked for the shape exportJson writes */
  let hashBefore
  try {
    if (!statSync(backup).isFile()) throw new Error('not a file')
    hashBefore = sha256(backup)
    const parsed = JSON.parse(readFileSync(backup, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.memory)) throw new Error()
  } catch {
    say('That file does not read as a MEW backup (Settings → Backup & restore → download).')
    return 2
  }
  if (!docker(['version', '--format', '{{.Server.Version}}'], { timeout: 30_000 }).ok) {
    say('Docker is needed for the throwaway brain: start Docker and run this again.')
    return 2
  }
  let pin
  try {
    pin = readPin()
  } catch {
    say('desktop/gbrain.version does not read as owner/repo#commit.')
    return 2
  }
  const image = args.image ?? `mew-rehearsal-gbrain:${pin.ref}`
  const name = `mew-rehearsal-${runId}`
  const work = mkdtempSync(join(tmpdir(), `mew-rehearsal-${runId}-`))

  let child = null
  let started = false
  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    if (child && child.exitCode === null) child.kill('SIGKILL')
    if (started) docker(['rm', '-f', name], { timeout: 60_000 })
    rmSync(work, { recursive: true, force: true })
  }
  const onSignal = () => {
    say('stopped: removing the throwaway brain and profile')
    cleanup()
    process.exit(130)
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)

  let report
  try {
    const copy = join(work, 'backup.json')
    copyFileSync(backup, copy, constants.COPYFILE_EXCL)
    chmodSync(copy, 0o400)
    const raw = join(work, 'report.json')

    /* 2. the throwaway brain */
    if (!docker(['image', 'inspect', image], { timeout: 30_000 }).ok) {
      if (args.image) throw Object.assign(new Error(), { phase: 'start-brain' })
      say('building the pinned gbrain image (once)')
      const built = docker(['build', '-q', '-t', image, '-'], {
        input: dockerfile(pin),
        timeout: 15 * 60_000,
      })
      if (!built.ok) throw Object.assign(new Error(), { phase: 'start-brain' })
    }
    say('starting a throwaway brain at the pinned gbrain')
    started = true
    const brain = await startBrain(name, image)
    if (!brain) throw Object.assign(new Error(), { phase: 'start-brain' })

    /* 3. the engine, on the copy */
    say('rehearsing the move on a copy of the backup')
    const env = { ...process.env }
    for (const k of ['MEW_BRAIN_LIVE', 'MEW_PROFILE_BACKUP', 'MEW_REHEARSAL_LIVE']) delete env[k]
    Object.assign(env, {
      MEW_REHEARSAL_BACKUP: copy,
      MEW_REHEARSAL_OUT: raw,
      MEW_REHEARSAL_FAULT: fault,
      MEW_BRAIN_URL: brain.url,
      MEW_BRAIN_TOKEN: brain.token,
    })
    await runEngine(env, (c) => (child = c))
    if (!existsSync(raw)) throw Object.assign(new Error(), { phase: 'engine' })

    /* 4. vetted, or withheld */
    let parsed = null
    try {
      parsed = JSON.parse(readFileSync(raw, 'utf8'))
    } catch {
      /* withheld below */
    }
    report = vetReport(parsed) ?? failedReport({ withheld: true })
  } catch (err) {
    report = failedReport({ stoppedAt: err?.phase ?? 'engine' })
  } finally {
    say('removing the throwaway brain and profile')
    cleanup()
    process.removeListener('SIGINT', onSignal)
    process.removeListener('SIGTERM', onSignal)
  }

  /* 5. read-only and cleanup, checked */
  let hashAfter = ''
  try {
    hashAfter = sha256(backup)
  } catch {
    /* unreadable now: counted as changed */
  }
  const left = started
    ? await dockerRetry(['ps', '-a', '-q', '--filter', `name=^/${name}$`], { timeout: 30_000 })
    : { ok: true, out: '' }
  report.readOnly = { backupUnchanged: hashAfter === hashBefore }
  report.cleanup = { brainRemoved: left.ok && left.out === '', profileRemoved: !existsSync(work) }
  if (
    !report.readOnly.backupUnchanged ||
    !report.cleanup.brainRemoved ||
    !report.cleanup.profileRemoved
  )
    report.verdict = 'FAIL'

  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`)
  for (const line of renderReport(report)) say(line)
  if (report.verdict === 'PASS') return 0
  /* a brain that would not start is a run that could not happen, not a failed check */
  return report.stoppedAt === 'start-brain' ? 2 : 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    () => {
      say('the rehearsal could not finish')
      process.exit(2)
    }
  )
}
