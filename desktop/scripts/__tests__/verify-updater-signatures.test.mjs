// Cases for the updater signature check. Each one runs the real CLI against a throwaway
// tauri.conf.json (--conf) and a throwaway bundle folder (--bundle), with a key pair made
// here for the case alone and dropped with the temp folder: no real key is read or written.
// The signatures are made the way `tauri signer` makes them (minisign's format, base64 text,
// pre-hashed 'ED'), so what the release job runs is what is tested.
// Run: node --test desktop/scripts/__tests__/verify-updater-signatures.test.mjs
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const SCRIPT = join(HERE, '..', 'verify-updater-signatures.mjs')
const CONF = join(HERE, '..', '..', 'src-tauri', 'tauri.conf.json')
const dir = mkdtempSync(join(tmpdir(), 'mew-updater-sig-'))
after(() => rmSync(dir, { recursive: true, force: true }))
let n = 0

const VERSION = '2026.12.1'
const b64 = (s) => Buffer.from(s).toString('base64')
const hexId = (id) => Buffer.from(id).reverse().toString('hex').toUpperCase()

/** a minisign Ed25519 key pair, its public half as tauri.conf.json holds it */
function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url')
  const id = randomBytes(8)
  const text = `untrusted comment: minisign public key: ${hexId(id)}\n${Buffer.concat([Buffer.from('Ed'), id, raw]).toString('base64')}\n`
  return { id, privateKey, pubkey: b64(text) }
}

/** a .sig file's content for `data`, as `tauri signer` writes it */
function signature(pair, data, comment, { prehashed = true } = {}) {
  const message = prehashed ? createHash('blake2b512').update(data).digest() : data
  const sig = sign(null, message, pair.privateKey)
  const global = sign(null, Buffer.concat([sig, Buffer.from(comment)]), pair.privateKey)
  const line = Buffer.concat([Buffer.from(prehashed ? 'ED' : 'Ed'), pair.id, sig]).toString('base64')
  return b64(
    `untrusted comment: signature from tauri secret key\n${line}\ntrusted comment: ${comment}\n${global.toString('base64')}\n`
  )
}

const comment = (version = VERSION) => `timestamp:1767286800\tfile:MEW_${version}_x64-setup.exe\tversion:${version}`

/** a config and a bundle folder: files maps a path under the bundle to its content */
function build(pubkey, files) {
  const root = join(dir, `case-${n++}`)
  const bundle = join(root, 'bundle')
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(bundle, path)), { recursive: true })
    writeFileSync(join(bundle, path), content)
  }
  mkdirSync(bundle, { recursive: true })
  const conf = join(root, 'tauri.conf.json')
  writeFileSync(conf, JSON.stringify({ version: VERSION, plugins: { updater: { pubkey } } }))
  return { conf, bundle }
}

function run({ conf, bundle }, ...args) {
  const r = spawnSync(process.execPath, [SCRIPT, '--conf', conf, '--bundle', bundle, ...args], {
    encoding: 'utf8',
  })
  return { code: r.status, out: r.stdout + r.stderr }
}
function passes(r, ...needles) {
  assert.equal(r.code, 0, r.out)
  for (const s of needles) assert.match(r.out, s)
}
function fails(r, ...needles) {
  assert.equal(r.code, 1, r.out)
  for (const s of needles) assert.match(r.out, s)
}

/** the Windows leg's two updater artifacts, signed by `pair` */
function windowsBundle(pair, pubkey = pair.pubkey, note = comment()) {
  const exe = Buffer.from('an installer')
  const msi = Buffer.from('another installer')
  return build(pubkey, {
    'nsis/MEW_2026.12.1_x64-setup.exe': exe,
    'nsis/MEW_2026.12.1_x64-setup.exe.sig': signature(pair, exe, note),
    'msi/MEW_2026.12.1_x64_en-US.msi': msi,
    'msi/MEW_2026.12.1_x64_en-US.msi.sig': signature(pair, msi, note),
  })
}

test('a matching pair: every signature verifies, with its key id and signed version', () => {
  const pair = keyPair()
  passes(
    run(windowsBundle(pair), '--require'),
    new RegExp(`key id ${hexId(pair.id)}`),
    /✓ msi\/MEW_2026\.12\.1_x64_en-US\.msi\.sig: verifies against the committed public key, signed for 2026\.12\.1/,
    /✓ nsis\/MEW_2026\.12\.1_x64-setup\.exe\.sig: verifies/,
    /✓ 2 updater signature\(s\) verify/
  )
})

test('one character of the committed key changed: red, by name', () => {
  const pair = keyPair()
  /* a character inside the key itself (the last line's bytes), not the comment */
  const text = Buffer.from(pair.pubkey, 'base64').toString()
  const at = text.lastIndexOf('\n', text.length - 2) + 20
  const changed = text.slice(0, at) + (text[at] === 'A' ? 'B' : 'A') + text.slice(at + 1)
  /* character 20 of the key line is inside the 32 key bytes, the key id intact: only the
     Ed25519 check can catch it */
  const r = run(windowsBundle(pair, b64(changed)), '--require')
  fails(
    r,
    /msi\.sig: the signature does not verify against plugins\.updater\.pubkey/,
    /setup\.exe\.sig: the signature does not verify against plugins\.updater\.pubkey/,
    /every installed MEW would refuse these updates/
  )
  assert.doesNotMatch(r.out, /key id .* but the committed public key|not strict standard base64/)
})

test('a signing secret from another pair: red, naming both key ids', () => {
  const committed = keyPair()
  const other = keyPair()
  fails(
    run(windowsBundle(other, committed.pubkey), '--require'),
    new RegExp(`signed with key id ${hexId(other.id)}, but the committed public key is ${hexId(committed.id)}`),
    /are not a pair/
  )
})

test('an artifact changed after signing: red', () => {
  const pair = keyPair()
  const sig = signature(pair, Buffer.from('the installer as signed'), comment())
  fails(
    run(build(pair.pubkey, { 'nsis/MEW-setup.exe': 'the installer, changed', 'nsis/MEW-setup.exe.sig': sig })),
    /MEW-setup\.exe\.sig: the signature does not verify/
  )
})

test('a trusted comment changed after signing: red', () => {
  const pair = keyPair()
  const exe = Buffer.from('an installer')
  const text = Buffer.from(signature(pair, exe, comment()), 'base64').toString()
  const forged = b64(text.replace('timestamp:1767286800', 'timestamp:1767286801'))
  fails(
    run(build(pair.pubkey, { 'nsis/MEW-setup.exe': exe, 'nsis/MEW-setup.exe.sig': forged })),
    /the trusted comment's signature does not verify/
  )
})

test('signed for another version: red, naming both', () => {
  const pair = keyPair()
  fails(
    run(windowsBundle(pair, pair.pubkey, comment('2026.12.0')), '--require'),
    /signed for version 2026\.12\.0, but this build is 2026\.12\.1/
  )
})

test('a legacy (not pre-hashed) signature verifies, as the updater allows it', () => {
  const pair = keyPair()
  const exe = Buffer.from('an installer')
  const sig = signature(pair, exe, comment(), { prehashed: false })
  passes(run(build(pair.pubkey, { 'nsis/MEW-setup.exe': exe, 'nsis/MEW-setup.exe.sig': sig })), /✓ nsis\/MEW-setup\.exe\.sig: verifies/)
})

test('a signature whose artifact is missing: red', () => {
  const pair = keyPair()
  const sig = signature(pair, Buffer.from('x'), comment())
  fails(run(build(pair.pubkey, { 'nsis/MEW-setup.exe.sig': sig })), /the artifact it signs \(nsis\/MEW-setup\.exe\) is missing/)
})

test('no signature at all: red with --require, a plain line without', () => {
  const pair = keyPair()
  const empty = build(pair.pubkey, { 'deb/MEW_2026.12.1_amd64.deb': 'a package' })
  fails(run(empty, '--require'), /no updater signature \(\.sig\).*this build made no signed updater artifact/)
  passes(run(empty), /no updater signature \(\.sig\).*nothing to check on this platform/)
})

test('the placeholder key: red, saying what goes there', () => {
  fails(
    run(build('REPLACE_WITH_TAURI_SIGNER_PUBLIC_KEY', {}), '--require'),
    /plugins\.updater\.pubkey is not a public key: put the public half of the signing key there/
  )
})

test('the committed key is read strictly, as the updater reads it: a stray newline or space is red', () => {
  /* the real public key from tauri.conf.json (public material), with no signature to check */
  const real = JSON.parse(readFileSync(CONF, 'utf8')).plugins.updater.pubkey
  passes(run(build(real, {})), /committed public key: key id [0-9A-F]{16}/)
  const strict = /plugins\.updater\.pubkey is not strict standard base64.*would refuse it/
  fails(run(build(`${real}\n`, {})), strict)
  fails(run(build(`${real.slice(0, 76)} ${real.slice(76)}`, {})), strict)
})

test('inside the key and the .sig, lines are read strictly too', () => {
  const pair = keyPair()
  const exe = Buffer.from('an installer')
  const sig = signature(pair, exe, comment())
  /* the key's own key line with a trailing space (minisign-verify takes no trim) */
  const text = Buffer.from(pair.pubkey, 'base64').toString()
  const spaced = b64(text.replace(/\n$/, ' \n'))
  fails(
    run(build(spaced, { 'nsis/MEW-setup.exe': exe, 'nsis/MEW-setup.exe.sig': sig })),
    /plugins\.updater\.pubkey \(its key line\) is not strict standard base64/
  )
  /* a .sig file with a trailing newline (the updater reads its content as is) */
  fails(
    run(build(pair.pubkey, { 'nsis/MEW-setup.exe': exe, 'nsis/MEW-setup.exe.sig': `${sig}\n` })),
    /MEW-setup\.exe\.sig is not strict standard base64/
  )
  /* the same files, as written: green */
  passes(run(build(pair.pubkey, { 'nsis/MEW-setup.exe': exe, 'nsis/MEW-setup.exe.sig': sig })), /✓ 1 updater/)
})
