#!/usr/bin/env node
// Updater signature check: every updater signature a build just made must verify against the
// public key committed in tauri.conf.json (plugins.updater.pubkey). The release job runs it
// right after `tauri build` whenever a signing key is set.
//
// Why: the installed app accepts an update only when its signature verifies against that
// committed key. A signing secret that is not the pair of the committed key builds and
// uploads fine, and every installed MEW then drops the update without a word. Nothing else
// checks the pair.
//
// What it checks, the same way the updater does (tauri-plugin-updater's verify_signature,
// with the minisign-verify crate):
//   - the key and each .sig file are strict standard base64 (no trim, no whitespace, no
//     URL-safe characters, canonical padding: base64 STANDARD in the updater) holding UTF-8
//     minisign text, whose key and signature lines are strict base64 too (minisign-verify);
//   - the signature's key id is the committed key's id;
//   - the Ed25519 signature holds over the artifact's bytes (over their BLAKE2b-512 hash for
//     a pre-hashed 'ED' signature, as `tauri signer` makes them);
//   - the trusted comment's global signature holds.
// And one check of MEW's own, which the updater does not make: the version signed into the
// trusted comment (its `version:` field, which `tauri build` writes) is the config's version.
// Reads public material only: the committed public key, the .sig files, the artifacts.
//
//   node desktop/scripts/verify-updater-signatures.mjs [--require]
//        [--conf desktop/src-tauri/tauri.conf.json]
//        [--bundle desktop/src-tauri/target/release/bundle]
// --require: fail when no .sig file is found (a platform that must make updater artifacts).

import { createHash, createPublicKey, verify } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}
const CONFIG = opt('--conf', 'desktop/src-tauri/tauri.conf.json')
const BUNDLE = opt('--bundle', 'desktop/src-tauri/target/release/bundle')
const REQUIRE = args.includes('--require')

const TRUSTED = 'trusted comment: '

function fail(lines) {
  for (const line of [].concat(lines)) console.error(`✗ ${line}`)
  process.exit(1)
}

/** minisign's display form of a key id: the 8 bytes as one little-endian number, in hex */
const keyIdHex = (id) => Buffer.from(id).reverse().toString('hex').toUpperCase()

/* Strict standard base64, as the updater reads it: Node's own reader skips whitespace and
   takes URL-safe characters, so a key pasted with a stray space or line break would pass
   here and fail in every installed MEW. Only the standard alphabet, up to two '=' at the
   end, a length that divides by 4, and canonical padding bits (it re-encodes to itself). */
const STRICT_B64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/

function bytes(b64, what) {
  const s = typeof b64 === 'string' ? b64 : ''
  if (!s || !STRICT_B64.test(s) || Buffer.from(s, 'base64').toString('base64') !== s)
    fail(
      `${what} is not strict standard base64 (a space, a line break, a URL-safe character or ` +
        `stray padding): the updater reads it strictly and would refuse it`
    )
  return Buffer.from(s, 'base64')
}

/** strict base64 → UTF-8 minisign text → its lines (Rust's lines(): \n or \r\n) */
function textLines(b64, what) {
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes(b64, what))
  } catch {
    fail(`${what} does not decode to UTF-8 text`)
  }
  return text.split(/\r?\n/)
}

function readPublicKey(config) {
  const pubkey = config.plugins?.updater?.pubkey
  const where = `${CONFIG} plugins.updater.pubkey`
  if (!pubkey || /^REPLACE_WITH/.test(pubkey))
    fail(`${where} is not a public key: put the public half of the signing key there`)
  const lines = textLines(pubkey, where)
  const bin = bytes(lines[1], `${where} (its key line)`)
  if (bin.length !== 42 || bin.subarray(0, 2).toString('latin1') !== 'Ed')
    fail(`${where} is not a minisign Ed25519 public key (${bin.length} bytes)`)
  const raw = bin.subarray(10, 42)
  let key
  try {
    key = createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') },
      format: 'jwk',
    })
  } catch {
    fail(`${where} does not hold a usable Ed25519 key`)
  }
  return { id: bin.subarray(2, 10), key }
}

function readSignature(file) {
  const lines = textLines(readFileSync(file, 'utf8'), file)
  const sig = bytes(lines[1], `${file} (its signature line)`)
  const trusted = lines[2] ?? ''
  if (sig.length !== 74 || !trusted.startsWith(TRUSTED))
    fail(`${file} is not a minisign signature (${sig.length} bytes, trusted comment line missing)`)
  const alg = sig.subarray(0, 2).toString('latin1')
  if (alg !== 'ED' && alg !== 'Ed') fail(`${file} uses an unknown algorithm '${alg}'`)
  const global = bytes(lines[3], `${file} (its global signature line)`)
  if (global.length !== 64) fail(`${file}: the global signature is ${global.length} bytes, not 64`)
  return {
    prehashed: alg === 'ED',
    id: sig.subarray(2, 10),
    signature: sig.subarray(10, 74),
    comment: trusted.slice(TRUSTED.length),
    global,
  }
}

/** the updater's own reading: tab-separated key:value pairs, the `version:` one */
const signedVersion = (comment) =>
  comment
    .split('\t')
    .map((field) => (field.startsWith('version:') ? field.slice('version:'.length) : null))
    .find((v) => v !== null) ?? null

function sigFiles(dir) {
  if (!existsSync(dir)) return []
  const out = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...sigFiles(path))
    else if (name.endsWith('.sig')) out.push(path)
  }
  return out.sort()
}

const config = JSON.parse(readFileSync(CONFIG, 'utf8'))
const version = String(config.version ?? '').replace(/^v/, '')
const pub = readPublicKey(config)
const files = sigFiles(BUNDLE)

console.log(`committed public key: key id ${keyIdHex(pub.id)} (${CONFIG})`)
if (!files.length) {
  if (REQUIRE)
    fail(`no updater signature (.sig) under ${BUNDLE}: this build made no signed updater artifact`)
  console.log(`• no updater signature (.sig) under ${BUNDLE}: nothing to check on this platform`)
  process.exit(0)
}

const problems = []
for (const file of files) {
  const name = relative(BUNDLE, file)
  const artifact = file.slice(0, -'.sig'.length)
  if (!existsSync(artifact)) {
    problems.push(`${name}: the artifact it signs (${relative(BUNDLE, artifact)}) is missing`)
    continue
  }
  const s = readSignature(file)
  if (!Buffer.from(s.id).equals(Buffer.from(pub.id))) {
    problems.push(
      `${name}: signed with key id ${keyIdHex(s.id)}, but the committed public key is ` +
        `${keyIdHex(pub.id)}: the signing secret and plugins.updater.pubkey are not a pair`
    )
    continue
  }
  const data = readFileSync(artifact)
  const message = s.prehashed ? createHash('blake2b512').update(data).digest() : data
  if (!verify(null, message, pub.key, s.signature)) {
    problems.push(
      `${name}: the signature does not verify against plugins.updater.pubkey: the signing ` +
        `secret and the committed public key are not a pair, or the artifact changed after signing`
    )
    continue
  }
  const global = Buffer.concat([s.signature, Buffer.from(s.comment, 'utf8')])
  if (!verify(null, global, pub.key, s.global)) {
    problems.push(`${name}: the trusted comment's signature does not verify`)
    continue
  }
  const signed = signedVersion(s.comment)
  if (signed !== null && signed.replace(/^v/, '') !== version) {
    problems.push(`${name}: signed for version ${signed}, but this build is ${version}`)
    continue
  }
  console.log(
    `✓ ${name}: verifies against the committed public key` +
      (signed === null ? ' (no version in its trusted comment)' : `, signed for ${signed}`)
  )
}

if (problems.length)
  fail([
    ...problems,
    `every installed MEW would refuse these updates: fix the pair before tagging (.github/RELEASES.md)`,
  ])
console.log(`✓ ${files.length} updater signature(s) verify against plugins.updater.pubkey`)
