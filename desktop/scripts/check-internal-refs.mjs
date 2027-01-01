#!/usr/bin/env node
// Internal-references guard: a pull request adds no line that carries one of this
// repo's internal references. A comment cites a task or a pull request number, or says
// the thing itself; a test title is plain words.
//
// Why: the tree is public. Such lines were taken out of comments and test titles by
// hand (task 300); this keeps them from coming back one pull request at a time.
//
// What it reads: only the lines a pull request ADDS (in CI, the merge commit against its
// first parent), so a line already in the tree never fails someone else's change.
// Lockfiles are skipped: their hashes are noise, and nobody writes prose there.
//
// What it matches, in four shapes:
//   - word:   a whole word on the list (any case);
//   - name:   a hyphenated name (any case) whose leading part is on the list (the part
//             after it is the name, so the listed part alone in prose is fine);
//   - number: a listed word followed by a four- or five-digit number ("word 1234",
//             "word #1234"), and "#" followed by five digits (not an HTML entity);
//   - phrase: a listed two-word phrase on one line (curly apostrophes straightened).
// The lists hold salted SHA-256 hashes, never the words: a word is compared by its
// hash. Anyone who guesses a word can confirm it, so this keeps the words out of plain
// sight; it is not a secret.
//
// Usage:
//   node desktop/scripts/check-internal-refs.mjs --diff <base> <head>
//   node desktop/scripts/check-internal-refs.mjs --stdin          (a unified diff)
//   either with --vocab <file.json> to use other lists (the cases use made-up words)
// Exit 0: nothing found. Exit 1: found (one ::error per line). Exit 2: could not run.

import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

export const SALT = 'mew-refs-1'

export const hashWord = (word, salt = SALT) =>
  createHash('sha256').update(`${salt}\0${word}`).digest('hex')

export const KINDS = ['word', 'name', 'number', 'phrase']

/** The shipped lists, as hashes. */
export const VOCAB = {
  salt: SALT,
  word: ['243a9377fce6deb877ea11f7b6d3216dfd3effee1e3b558287fffcff2fba0fbe'],
  name: [
    '279520851a761512ec3c49c609c1f3edd46bcdf632d6573c938f021012e4b653',
    'dd6bb246e1f22f8f8362b184b03394292cede3402b22be7d8e0f77042a5bb62b',
    'e6ddfacbab357296fc6b13d4e9716147f67dd30dfeb9d3a49d436c12002857c5',
  ],
  number: [
    '2705dab319e3b604354490178ad702f3897cca0d6f63e3aa96a373f0085670b4',
    '39180f2b6affb4e4344c4cd178abd4af992d69853595d884903b7615cbbcd7d2',
    '43e10a1d67022a2e2eb3b619170fa3394b9251cf4fea0f4e64c39ac8e298e178',
    '4db52562a57f5a99c3603bc7b85cd47d9bc2e1203ce1335d53cfc8dad8615fcd',
    '6d507647d7bc5092ee58ae33f806ea2b80fa2e983488ee84cfe7cfc78ab6ea98',
    'bda6ad3f608c34c04c2b8936f56a69ee05d10e413c3f0e0e68498fba434aefdb',
    'cdccc83f947276f00aa9753a4271ce317a96187413128127d28bf6b0c47b9c7d',
    'e4b6f2c012d821e49bc117c8eb1cdec0a016c686fe43bab3e160c0aa4be1b786',
  ],
  phrase: [
    '5f391249cbd368aba7e8437c7583a5197c78ebd102fc97374f68c6f132a2a274',
    '67651c91b8597224fd4fa4e4f77225f17a08693df34b52a46f2f67d1a58d8270',
    '86e9de33e3a55ff9a0e99367aa6496d205d433ba4df19ed4f2b45c993c8aab42',
    '90fba84ce6f6281758a897adc12fbcbbf68e445727587b193e6c0fae27cfe1ae',
    '9c7f7c079fb9e24bc02a0735945f1920cbc3353174492594f60374e383302194',
    '9e9ddd832653a6b95f0e6c69ac0ce96bbc9af0022031821a56be348bf19d6e5a',
    'ad386641005757922753076dcb5d5918cb44bcc19d8fb94eb992d8de09c31081',
    'c6ad1b4447bb3c881692ab9ea090832f23ac08eeb563fd54ca43734a0a09e47c',
    'dd35fe2d5d0e0f0772106b9f7c89aa6d0612568c80cad88e4de874edb98c52f4',
  ],
}

/** Lists of plain words to the hashed form the guard reads (for the cases). */
export function vocabOf(words, salt = SALT) {
  const out = { salt }
  for (const kind of KINDS) out[kind] = (words[kind] ?? []).map((w) => hashWord(w, salt))
  return out
}

function sets(vocab) {
  const salt = vocab.salt ?? SALT
  const set = (kind) => new Set(vocab[kind] ?? [])
  return {
    salt,
    word: set('word'),
    name: set('name'),
    number: set('number'),
    phrase: set('phrase'),
  }
}

/** The kinds of internal reference in one line of text, each once, in a fixed order. */
export function findRefs(text, vocab = VOCAB) {
  const v = sets(vocab)
  const has = (kind, word) => v[kind].has(hashWord(word, v.salt))
  const found = new Set()

  for (const w of text.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    if (has('word', w)) found.add('word')

  for (const name of text.toLowerCase().match(/[a-z][a-z0-9]*(?:-[a-z0-9]+)+/g) ?? []) {
    const parts = name.split('-')
    for (let i = 1; i < parts.length; i++)
      if (has('name', parts.slice(0, i).join('-'))) found.add('name')
  }

  for (const m of text.matchAll(/([A-Za-z]+)\s+#?(\d{4,5})(?!\d)/g))
    if (has('number', m[1].toLowerCase())) found.add('number')
  if (/(?<!&)#\d{5}(?![\dA-Za-z])/.test(text)) found.add('number')

  const words = (
    text
      .replace(/[‘’]/g, "'")
      .toLowerCase()
      .match(/[a-z']+/g) ?? []
  )
    .map((w) => w.replace(/^'+|'+$/g, ''))
    .filter(Boolean)
  for (let i = 0; i + 1 < words.length; i++)
    if (has('phrase', `${words[i]} ${words[i + 1]}`)) found.add('phrase')

  return KINDS.filter((k) => found.has(k))
}

const SKIP = /(?:^|\/)(?:pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.lock)$/

/** The lines a unified diff adds: { file, line, text }, lockfiles left out. A hunk is
    read by its own line counts, so an added line that itself starts "++ " is content,
    never a file header. */
export function addedLines(diff) {
  const out = []
  let file = null
  let line = 0
  let oldLeft = 0
  let newLeft = 0
  for (const raw of diff.split('\n')) {
    if (oldLeft > 0 || newLeft > 0) {
      if (raw.startsWith('+')) {
        if (file != null && !SKIP.test(file)) out.push({ file, line, text: raw.slice(1) })
        line++
        newLeft--
      } else if (raw.startsWith('-')) {
        oldLeft--
      } else if (raw.startsWith(' ')) {
        line++
        oldLeft--
        newLeft--
      }
      if (/^[-+ \\]/.test(raw)) continue
      oldLeft = newLeft = 0 // a short hunk: read this line as a header
    }
    if (raw.startsWith('diff --git ')) {
      file = null
      continue
    }
    if (raw.startsWith('+++ ')) {
      const p = raw.slice(4).replace(/^"|"$/g, '')
      file = p === '/dev/null' ? null : p.replace(/^b\//, '')
      continue
    }
    const hunk = raw.match(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/)
    if (hunk) {
      oldLeft = hunk[1] == null ? 1 : Number(hunk[1])
      line = Number(hunk[2])
      newLeft = hunk[3] == null ? 1 : Number(hunk[3])
    }
  }
  return out
}

/** Every added line that carries an internal reference, with its kinds. */
export function scanDiff(diff, vocab = VOCAB) {
  const hits = []
  for (const a of addedLines(diff)) {
    const kinds = findRefs(a.text, vocab)
    if (kinds.length) hits.push({ file: a.file, line: a.line, kinds })
  }
  return hits
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href
if (isMain) {
  const args = process.argv.slice(2)
  const at = (flag) => args.indexOf(flag)
  let vocab = VOCAB
  let diff
  try {
    if (at('--vocab') >= 0) vocab = JSON.parse(readFileSync(args[at('--vocab') + 1], 'utf8'))
    if (at('--diff') >= 0) {
      const [base, head] = args.slice(at('--diff') + 1, at('--diff') + 3)
      if (!base || !head) throw new Error('--diff needs <base> <head>')
      diff = execFileSync(
        'git',
        [
          'diff',
          '--unified=0',
          '--no-color',
          '--no-ext-diff',
          '--no-textconv',
          '--src-prefix=a/',
          '--dst-prefix=b/',
          base,
          head,
        ],
        { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }
      )
    } else if (at('--stdin') >= 0) {
      diff = readFileSync(0, 'utf8')
    } else {
      throw new Error('say --diff <base> <head> or --stdin')
    }
  } catch (e) {
    console.error(`✗ internal-refs guard: could not run: ${e.message}`)
    process.exit(2)
  }
  const lines = addedLines(diff).length
  const hits = scanDiff(diff, vocab)
  if (!hits.length) {
    console.log(`✓ internal-refs guard: ${lines} added lines, none names an internal reference`)
  } else {
    for (const h of hits)
      console.log(
        `::error file=${h.file},line=${h.line}::an internal reference (${h.kinds.join(', ')}): cite a task or pull request number, or say the thing itself`
      )
    console.error(`✗ internal-refs guard: ${hits.length} of ${lines} added lines`)
    process.exit(1)
  }
}
