// Cases for the internal-references guard. The shipped lists are hashes of words this
// file must not hold either, so every positive case runs on MADE-UP lists (vocabOf), and
// the shipped lists are checked for shape, for staying quiet on ordinary lines, and
// against this file and the guard itself. The CLI runs on a diff from stdin and on a
// throwaway git repo, so what CI runs is what is tested. Run: `pnpm --dir desktop test`.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  KINDS,
  SALT,
  VOCAB,
  addedLines,
  findRefs,
  hashWord,
  scanDiff,
  vocabOf,
} from '../check-internal-refs.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const SCRIPT = join(HERE, '..', 'check-internal-refs.mjs')
const dir = mkdtempSync(join(tmpdir(), 'mew-refs-guard-'))
after(() => rmSync(dir, { recursive: true, force: true }))

const MADE_UP = {
  word: ['zorbit'],
  name: ['wizard', 'sky-pilot'],
  number: ['decree', 'scroll'],
  phrase: ["baron's decree", 'baron decreed'],
}
const V = vocabOf(MADE_UP)
const refs = (text) => findRefs(text, V)
/* '#' and five digits, built at run time so this file holds none (the rule reads every
   added line, this file's too) */
const hashFive = (n) => '#' + n

test('hashWord is salted SHA-256, hex', () => {
  assert.match(hashWord('zorbit'), /^[0-9a-f]{64}$/)
  assert.notEqual(hashWord('zorbit'), hashWord('zorbit', 'another salt'))
  assert.equal(hashWord('zorbit'), hashWord('zorbit', SALT))
})

test('word: a whole word on the list, any case', () => {
  assert.deepEqual(refs('see zorbit for the rest'), ['word'])
  assert.deepEqual(refs('ZORBIT said so'), ['word'])
  assert.deepEqual(refs('(zorbit)'), ['word'])
  /* part of a longer word or identifier is not the word */
  assert.deepEqual(refs('zorbits and zorbitFoo and my_zorbit2'), [])
})

test('name: a hyphenated name whose leading part is listed, with a name after it', () => {
  assert.deepEqual(refs('wizard-north said so'), ['name'])
  assert.deepEqual(refs("Wizard-north's check"), ['name'])
  assert.deepEqual(refs('the sky-pilot-east run'), ['name'])
  assert.deepEqual(refs('branch fix/wizard-view-gate'), ['name'])
  /* the listed part alone, or without a name after it, is plain prose */
  assert.deepEqual(refs('the wizard said'), [])
  assert.deepEqual(refs('a sky-pilot walked in'), [])
  assert.deepEqual(refs('wizard- and wizard'), [])
  /* only the LEADING part counts */
  assert.deepEqual(refs('old-wizard-north'), [])
})

test('number: a listed word before four or five digits, and # with five digits', () => {
  assert.deepEqual(refs('as decree 1234 says'), ['number'])
  assert.deepEqual(refs('(Decree #4567)'), ['number'])
  assert.deepEqual(refs('scroll 12345, item 2'), ['number'])
  assert.deepEqual(refs(`see ${hashFive(12345)} there`), ['number'])
  /* three or six digits, another word, an HTML entity, a four-digit # */
  assert.deepEqual(refs('decree 123 and decree 123456'), [])
  assert.deepEqual(refs('decrees 1234'), [])
  assert.deepEqual(refs('task 1234 and comment 8212802202'), [])
  assert.deepEqual(refs('a sign &#20013; here'), [])
  assert.deepEqual(refs('#1234 and #123456 and #12345a'), [])
})

test('phrase: a listed two-word phrase on one line, apostrophes straightened', () => {
  assert.deepEqual(refs("as the baron's decree said"), ['phrase'])
  assert.deepEqual(refs('as the baron’s decree said'), ['phrase'])
  assert.deepEqual(refs("'baron decreed' it"), ['phrase'])
  assert.deepEqual(refs('The Baron Decreed so'), ['phrase'])
  assert.deepEqual(refs('the baron, decreed'), ['phrase'])
  assert.deepEqual(refs('the baron said: a decree'), [])
})

test('several kinds on one line come back once each, in a fixed order', () => {
  assert.deepEqual(refs('baron decreed: zorbit, wizard-north, decree 1234, zorbit'), KINDS)
})

const DIFF = [
  'diff --git a/app/x.ts b/app/x.ts',
  'index 1111111..2222222 100644',
  '--- a/app/x.ts',
  '+++ b/app/x.ts',
  '@@ -3,2 +3,3 @@ export const a = 1',
  '-/* old line */',
  '-/* old two */',
  '+/* new three, zorbit */',
  '++ an added line that starts with two pluses',
  '+/* plain */',
  '@@ -40 +41 @@',
  '-old',
  '+/* wizard-north */',
  '\\ No newline at end of file',
  'diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml',
  '--- a/pnpm-lock.yaml',
  '+++ b/pnpm-lock.yaml',
  '@@ -1 +1 @@',
  '-a',
  '+zorbit in a lockfile is noise',
  'diff --git a/docs/new.md b/docs/new.md',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/docs/new.md',
  '@@ -0,0 +1,2 @@',
  '+# New',
  '+decree 1234',
  'diff --git a/gone.md b/gone.md',
  'deleted file mode 100644',
  '--- a/gone.md',
  '+++ /dev/null',
  '@@ -1 +0,0 @@',
  '-zorbit, deleted',
  '',
].join('\n')

test('addedLines: each added line with its file and new line number, lockfiles left out', () => {
  assert.deepEqual(addedLines(DIFF), [
    { file: 'app/x.ts', line: 3, text: '/* new three, zorbit */' },
    { file: 'app/x.ts', line: 4, text: '+ an added line that starts with two pluses' },
    { file: 'app/x.ts', line: 5, text: '/* plain */' },
    { file: 'app/x.ts', line: 41, text: '/* wizard-north */' },
    { file: 'docs/new.md', line: 1, text: '# New' },
    { file: 'docs/new.md', line: 2, text: 'decree 1234' },
  ])
})

test('scanDiff: only added lines, with their kinds; a deleted reference is no finding', () => {
  assert.deepEqual(scanDiff(DIFF, V), [
    { file: 'app/x.ts', line: 3, kinds: ['word'] },
    { file: 'app/x.ts', line: 41, kinds: ['name'] },
    { file: 'docs/new.md', line: 2, kinds: ['number'] },
  ])
})

test('the shipped lists: hashes only, each kind non-empty, no repeats, none a made-up word', () => {
  assert.equal(VOCAB.salt, SALT)
  const madeUp = new Set(Object.values(V).flat())
  for (const kind of KINDS) {
    const list = VOCAB[kind]
    assert.ok(list.length > 0, `${kind} is empty`)
    for (const h of list) assert.match(h, /^[0-9a-f]{64}$/, `${kind}: ${h}`)
    assert.equal(new Set(list).size, list.length, `${kind} repeats a hash`)
    for (const h of list) assert.ok(!madeUp.has(h), `${kind} holds a made-up word`)
  }
})

test('the shipped lists stay quiet on ordinary lines', () => {
  const ORDINARY = [
    '/* Task 73: the first sentences owners type (#292, comment 8212802202) */',
    'it(\'"next friday" said on a Friday is a week on\', () => {',
    '## [2026.12.1] - 2027-01-01',
    '- The update line names the version (#513).',
    'note: 2 hours, then show 3 more on the board',
    'the window manager keeps its own order',
    'a review of #320, round 3 (m6), and browser check c5',
    'preview-pane and interview-x and pre-review-pass',
    'color: #ffffff; content: "&#20013;"',
    'const at = new Date(2027, 0, 1, 10) // 1440 minutes',
  ]
  for (const line of ORDINARY) assert.deepEqual(findRefs(line), [], line)
})

test('the guard and these cases carry nothing the shipped lists match', () => {
  for (const f of [SCRIPT, fileURLToPath(import.meta.url)]) {
    const lines = readFileSync(f, 'utf8').split('\n')
    const hits = lines.flatMap((l, i) => (findRefs(l).length ? [i + 1] : []))
    assert.deepEqual(hits, [], f)
  }
})

const vocabFile = join(dir, 'vocab.json')
writeFileSync(vocabFile, JSON.stringify(V))
const run = (args, input, cwd) =>
  spawnSync(process.execPath, [SCRIPT, ...args], { input, cwd, encoding: 'utf8' })

test('CLI --stdin: exit 1 with one ::error per line found, 0 when clean, 2 with no mode', () => {
  const found = run(['--stdin', '--vocab', vocabFile], DIFF)
  assert.equal(found.status, 1, found.stderr)
  assert.match(found.stdout, /^::error file=app\/x\.ts,line=3::an internal reference \(word\)/m)
  assert.match(
    found.stdout,
    /^::error file=docs\/new\.md,line=2::an internal reference \(number\)/m
  )
  assert.equal(found.stdout.trim().split('\n').length, 3)

  const clean = run(
    ['--stdin', '--vocab', vocabFile],
    DIFF.replace(/zorbit|wizard|decree/g, 'plain')
  )
  assert.equal(clean.status, 0, clean.stderr)
  assert.match(clean.stdout, /none names an internal reference/)

  const none = run([], '')
  assert.equal(none.status, 2)
  assert.match(none.stderr, /could not run/)
})

test('CLI --diff: reads what a commit adds in a real repo', () => {
  const repo = join(dir, 'repo')
  const git = (...args) => {
    const r = spawnSync(
      'git',
      [
        '-c',
        'user.name=guard',
        '-c',
        'user.email=guard@example.test',
        '-c',
        'commit.gpgsign=false',
        '-c',
        'init.defaultBranch=main',
        ...args,
      ],
      { cwd: repo, encoding: 'utf8' }
    )
    assert.equal(r.status, 0, r.stderr)
  }
  mkdirSync(repo)
  git('init', '-q')
  writeFileSync(join(repo, 'a.md'), 'zorbit was here\n')
  git('add', '.')
  git('commit', '-q', '-m', 'base')
  writeFileSync(join(repo, 'a.md'), 'zorbit was here\nplain words\n')
  git('commit', '-qam', 'clean')
  /* the reference already in the tree does not fail a change that leaves it be */
  const clean = run(['--diff', 'HEAD~1', 'HEAD', '--vocab', vocabFile], '', repo)
  assert.equal(clean.status, 0, clean.stdout + clean.stderr)
  writeFileSync(join(repo, 'a.md'), 'zorbit was here\nplain words\nwizard-north\n')
  git('commit', '-qam', 'adds one')
  const found = run(['--diff', 'HEAD~1', 'HEAD', '--vocab', vocabFile], '', repo)
  assert.equal(found.status, 1, found.stdout + found.stderr)
  assert.match(found.stdout, /^::error file=a\.md,line=3::an internal reference \(name\)/m)
})
