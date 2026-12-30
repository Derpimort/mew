/* PERF 4: no MEW source hands the AI SDK a bare model id string.

   `ai` sends a model id string to its default provider, the Vercel AI
   Gateway, which MEW's build replaces with a stub that refuses
   (gatewayStub.ts, aliased in vite.config.ts). So every model the SDK gets
   is one MEW built with a provider's own factory. This guard reads every
   source that imports from 'ai':
     · each value it imports is named below, as taking a model or not, so a
       new SDK call joins this list before it ships;
     · every call that takes a model passes one `buildModel` made, either
       directly or through a `const` set from it, whose name nothing else in
       the file declares (no second const, let, parameter or destructured
       binding), so the name at the call can only mean such a const, or
       a wrapLanguageModel call, whose own model is read the same way;
     · nothing takes the SDK through import('ai'), past the import scan;
     · `buildModel` is typed to return a provider's model and never a string
       (`ProviderModel`, `Exclude<LanguageModel, string>`), so the compiler
       holds each of its branches to that.
   The last tests hand the reader such slips and check it names each one. */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const SRC = path.resolve(__dirname, '../../..')

/** The SDK's calls that take a model (ai 7). */
const TAKES_A_MODEL = new Set([
  'generateText',
  'streamText',
  'generateObject',
  'streamObject',
  'embed',
  'embedMany',
  'generateImage',
  'experimental_generateImage',
  'generateSpeech',
  'experimental_generateSpeech',
  'transcribe',
  'experimental_transcribe',
  'rerank',
  'wrapLanguageModel',
  'Agent',
  'ToolLoopAgent',
])

/** The SDK's values MEW imports that take no model. */
const TAKES_NO_MODEL = new Set([
  'smoothStream',
  'tool',
  'jsonSchema',
  'isStepCount',
  'APICallError',
])

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return name === '__tests__' ? [] : sourceFiles(full)
    return /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !name.endsWith('.d.ts')
      ? [full]
      : []
  })
}

const isBuildModelCall = (e: ts.Expression | undefined): boolean => {
  const inner = e && ts.isAwaitExpression(e) ? e.expression : e
  return (
    !!inner &&
    ts.isCallExpression(inner) &&
    ts.isIdentifier(inner.expression) &&
    inner.expression.text === 'buildModel'
  )
}

/** `const <name> = [await] buildModel(…)` */
const isBuiltConst = (node: ts.Node): node is ts.VariableDeclaration =>
  ts.isVariableDeclaration(node) &&
  ts.isIdentifier(node.name) &&
  ts.isVariableDeclarationList(node.parent) &&
  !!(node.parent.flags & ts.NodeFlags.Const) &&
  isBuildModelCall(node.initializer)

/** The name a value declaration binds (a variable, a parameter, a
    destructured binding, a function, a class, an import, an enum); null for
    anything else. A pattern's names are its binding elements'. */
function declaredName(node: ts.Node): ts.Identifier | null {
  const binds =
    ts.isVariableDeclaration(node) ||
    ts.isParameter(node) ||
    ts.isBindingElement(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isClassDeclaration(node) ||
    ts.isClassExpression(node) ||
    ts.isImportClause(node) ||
    ts.isImportSpecifier(node) ||
    ts.isNamespaceImport(node) ||
    ts.isImportEqualsDeclaration(node) ||
    ts.isEnumDeclaration(node)
  if (!binds) return null
  const name = (node as ts.NamedDeclaration).name
  return name && ts.isIdentifier(name) ? name : null
}

/** What one source gets wrong, one line each; [] when it holds. */
function bareModelIds(rel: string, text: string): string[] {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true)
  const lineOf = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
  const problems: string[] = []
  const takers = new Map<string, string>() // local name → the SDK's name
  /* Names a buildModel const declares, and every value declaration in the
     file by name. A name is trusted at a call only when each of its
     declarations is such a const: then whichever one the call's scope binds
     holds a model buildModel made. One parse, no checker: a second
     declaration of the name anywhere in the file is named as the slip. */
  const builtNames = new Set<string>()
  const declarations = new Map<string, ts.Node[]>()
  const builtConsts = new Set<string>()
  let buildModelType: string | null = null
  let providerModelType: string | null = null

  /* import('ai') takes the SDK whole, past the import scan below */
  const dynamicImports = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const specifier = node.arguments[0]
      if (specifier && ts.isStringLiteralLike(specifier) && /^ai(\/|$)/.test(specifier.text))
        problems.push(
          `${rel}:${lineOf(node)} imports the SDK through import(): import each value by name, so this guard reads it`
        )
    }
    ts.forEachChild(node, dynamicImports)
  }
  dynamicImports(sf)

  for (const st of sf.statements) {
    if (
      ts.isImportDeclaration(st) &&
      ts.isStringLiteral(st.moduleSpecifier) &&
      /^ai(\/|$)/.test(st.moduleSpecifier.text) &&
      !st.importClause?.isTypeOnly
    ) {
      const named = st.importClause?.namedBindings
      if (st.importClause?.name || (named && ts.isNamespaceImport(named)))
        problems.push(`${rel} imports the whole SDK: import each value by name`)
      if (named && ts.isNamedImports(named))
        for (const el of named.elements) {
          if (el.isTypeOnly) continue
          const sdkName = (el.propertyName ?? el.name).text
          if (TAKES_A_MODEL.has(sdkName)) takers.set(el.name.text, sdkName)
          else if (!TAKES_NO_MODEL.has(sdkName))
            problems.push(
              `${rel} imports ${sdkName} from 'ai': name it in this guard, as taking a model or not`
            )
        }
    }
  }
  if (!takers.size) return problems

  const visit = (node: ts.Node) => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'buildModel')
      buildModelType = node.type?.getText(sf) ?? '(none)'
    if (ts.isTypeAliasDeclaration(node) && node.name.text === 'ProviderModel')
      providerModelType = node.type.getText(sf)
    if (isBuiltConst(node) && ts.isIdentifier(node.name)) builtNames.add(node.name.text)
    const name = declaredName(node)
    if (name) declarations.set(name.text, [...(declarations.get(name.text) ?? []), node])
    ts.forEachChild(node, visit)
  }
  visit(sf)

  for (const name of builtNames) {
    const others = (declarations.get(name) ?? []).filter((d) => !isBuiltConst(d))
    if (!others.length) builtConsts.add(name)
    for (const d of others)
      problems.push(
        `${rel}:${lineOf(d)} ${name} is declared again here, where a const holds what buildModel made: give one of them another name`
      )
  }

  const check = (node: ts.Node) => {
    if (
      (ts.isCallExpression(node) || ts.isNewExpression(node)) &&
      ts.isIdentifier(node.expression) &&
      takers.has(node.expression.text)
    ) {
      const call = `${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} ${takers.get(node.expression.text)}`
      const opts = node.arguments?.[0]
      const prop =
        opts && ts.isObjectLiteralExpression(opts)
          ? opts.properties.find(
              (p) => p.name && ts.isIdentifier(p.name) && p.name.text === 'model'
            )
          : undefined
      if (!opts || !ts.isObjectLiteralExpression(opts))
        problems.push(`${call}: pass its options as an object literal, so its model can be read`)
      else if (!prop) problems.push(`${call}: no model`)
      else {
        const value = ts.isShorthandPropertyAssignment(prop)
          ? prop.name
          : ts.isPropertyAssignment(prop)
            ? prop.initializer
            : undefined
        /* a model wrapped in middleware is the model it wraps: the wrap's own
           call is read here as well, for the model it takes */
        const wrapped =
          !!value &&
          ts.isCallExpression(value) &&
          ts.isIdentifier(value.expression) &&
          takers.get(value.expression.text) === 'wrapLanguageModel'
        const ok =
          !!value &&
          (isBuildModelCall(value) ||
            (ts.isIdentifier(value) && builtConsts.has(value.text)) ||
            wrapped)
        if (!ok)
          problems.push(
            `${call}: its model is ${value ? value.getText(sf) : prop.getText(sf)}, where it takes one buildModel made`
          )
      }
    }
    ts.forEachChild(node, check)
  }
  check(sf)

  if (buildModelType !== 'Promise<ProviderModel>')
    problems.push(
      `${rel}: buildModel returns ${buildModelType ?? '(no buildModel here)'}, where it returns Promise<ProviderModel>`
    )
  if (providerModelType !== 'Exclude<LanguageModel, string>')
    problems.push(
      `${rel}: ProviderModel is ${providerModelType ?? '(missing)'}, where it is Exclude<LanguageModel, string>`
    )
  return problems
}

describe('no MEW source hands the AI SDK a bare model id string (PERF 4)', () => {
  it('every source that imports from the SDK passes it a model buildModel made', () => {
    const files = sourceFiles(SRC)
    const problems = files.flatMap((f) =>
      bareModelIds(path.relative(SRC, f).split(path.sep).join('/'), readFileSync(f, 'utf8'))
    )
    expect(problems).toEqual([])
    /* the reader saw the adapter's call: a guard that reads nothing passes too */
    const adapter = readFileSync(path.join(SRC, 'adapters/model/aiAdapter.ts'), 'utf8')
    expect(bareModelIds('adapters/model/aiAdapter.ts', adapter)).toEqual([])
    expect(adapter).toMatch(/\bstreamText\(\{[^}]*?\bmodel: wrapLanguageModel\(\{\s*model,/)
  })

  describe('the reader names each slip', () => {
    const HEAD = `import { streamText } from 'ai'
import type { LanguageModel } from 'ai'
type ProviderModel = Exclude<LanguageModel, string>
async function buildModel(spec: Spec): Promise<ProviderModel> {
  return createAnthropic({ apiKey: spec.apiKey })(spec.model)
}
`
    it('holds a call whose model buildModel made', () => {
      expect(
        bareModelIds(
          'a.ts',
          `${HEAD}async function go(spec: Spec) {
  const model = await buildModel(spec)
  streamText({ model, prompt: 'hi' })
  streamText({ model: await buildModel(spec), prompt: 'hi' })
}`
        )
      ).toEqual([])
    })

    it('a string, a spec field and a model built elsewhere each fail, by line', () => {
      expect(
        bareModelIds(
          'a.ts',
          `${HEAD}function go(spec: Spec, other: ProviderModel) {
  streamText({ model: 'claude-sonnet-5', prompt: 'hi' })
  streamText({ model: spec.model, prompt: 'hi' })
  streamText({ model: other, prompt: 'hi' })
  streamText({ model: \`\${spec.model}\`, prompt: 'hi' })
}`
        )
      ).toEqual([
        "a.ts:8 streamText: its model is 'claude-sonnet-5', where it takes one buildModel made",
        'a.ts:9 streamText: its model is spec.model, where it takes one buildModel made',
        'a.ts:10 streamText: its model is other, where it takes one buildModel made',
        'a.ts:11 streamText: its model is `${spec.model}`, where it takes one buildModel made',
      ])
    })

    it('a model wrapped in middleware holds when the wrap takes one buildModel made, and fails when not', () => {
      const wrap = `import { streamText, wrapLanguageModel } from 'ai'
import type { LanguageModel } from 'ai'
type ProviderModel = Exclude<LanguageModel, string>
async function buildModel(spec: Spec): Promise<ProviderModel> {
  return createAnthropic({ apiKey: spec.apiKey })(spec.model)
}
async function go(spec: Spec) {
  const model = await buildModel(spec)
  streamText({ model: wrapLanguageModel({ model, middleware: [] }), prompt: 'hi' })
  streamText({ model: wrapLanguageModel({ model: 'gpt-4o', middleware: [] }), prompt: 'hi' })
  streamText({ model: pick(spec), prompt: 'hi' })
}`
      expect(bareModelIds('a.ts', wrap)).toEqual([
        "a.ts:10 wrapLanguageModel: its model is 'gpt-4o', where it takes one buildModel made",
        'a.ts:11 streamText: its model is pick(spec), where it takes one buildModel made',
      ])
    })

    it('a let a string can be put in fails, as does a model-taking call by another name', () => {
      expect(
        bareModelIds(
          'a.ts',
          `import { generateText as gen } from 'ai'
import type { LanguageModel } from 'ai'
type ProviderModel = Exclude<LanguageModel, string>
async function buildModel(spec: Spec): Promise<ProviderModel> {
  return createAnthropic({ apiKey: spec.apiKey })(spec.model)
}
async function go(spec: Spec) {
  let model = await buildModel(spec)
  gen({ model, prompt: 'hi' })
}`
        )
      ).toEqual(['a.ts:9 generateText: its model is model, where it takes one buildModel made'])
    })

    it('buildModel typed to allow a string, or left untyped, fails', () => {
      const loose = `import { streamText } from 'ai'
import type { LanguageModel } from 'ai'
type ProviderModel = LanguageModel
function buildModel(spec: Spec) {
  return spec.model
}
function go(spec: Spec) {
  streamText({ model: buildModel(spec), prompt: 'hi' })
}`
      expect(bareModelIds('a.ts', loose)).toEqual([
        'a.ts: buildModel returns (none), where it returns Promise<ProviderModel>',
        'a.ts: ProviderModel is LanguageModel, where it is Exclude<LanguageModel, string>',
      ])
    })

    it('a new SDK value MEW imports must be named here first', () => {
      expect(
        bareModelIds(
          'a.ts',
          `import { simulateReadableStream, tool } from 'ai'
export const t = tool
export const s = simulateReadableStream`
        )
      ).toEqual([
        "a.ts imports simulateReadableStream from 'ai': name it in this guard, as taking a model or not",
      ])
    })
  })

  /* Each slip below is made in the adapter's own file, beside its
     `const model = await buildModel(spec)`, so the reader has to tell which
     declaration a name at a call means, not only that the name is one a
     buildModel const holds. Lines are found in the mutant's text, so the rows
     follow the adapter as it changes. */
  describe("the reader names each slip made in the adapter's own file", () => {
    const REL = 'adapters/model/aiAdapter.ts'
    const adapter = readFileSync(path.join(SRC, REL), 'utf8')
    const mutant = (extra: string) => `${adapter.trimEnd()}\n${extra}\n`
    /** the 1-based line of the first line holding `needle` (0 when none does) */
    const lineOf = (text: string, needle: string) =>
      text.split('\n').findIndex((line) => line.includes(needle)) + 1
    const BUILT = 'const model = await buildModel(spec)'
    /* the adapter hands its model to wrapLanguageModel (the search watch),
       and streamText takes the wrap */
    const CALL = 'model: wrapLanguageModel({'
    const takesBuilt = (text: string, needle: string, taker = 'streamText') =>
      `${REL}:${lineOf(text, needle)} ${taker}: its model is model, where it takes one buildModel made`
    const declaredAgain = (text: string, needle: string) =>
      `${REL}:${lineOf(text, needle)} model is declared again here, where a const holds what buildModel made: give one of them another name`

    it('the adapter as it ships holds, and has the shape these rows mutate', () => {
      expect(bareModelIds(REL, adapter)).toEqual([])
      expect(lineOf(adapter, BUILT)).toBeGreaterThan(0)
      expect(lineOf(adapter, CALL)).toBeGreaterThan(lineOf(adapter, BUILT))
    })

    it('a second const named model, holding a string, fails, and so does each call it shadows', () => {
      const text = mutant(`export function slip() {
  const model = 'gpt-4o'
  return streamText({ model, prompt: 'hi' })
}`)
      expect(bareModelIds(REL, text)).toEqual([
        declaredAgain(text, "const model = 'gpt-4o'"),
        takesBuilt(text, CALL, 'wrapLanguageModel'),
        takesBuilt(text, "return streamText({ model, prompt: 'hi' })"),
      ])
    })

    it('a let named model, holding a string, fails', () => {
      const text = mutant(`export function slip() {
  let model = 'gpt-4o'
  return streamText({ model, prompt: 'hi' })
}`)
      expect(bareModelIds(REL, text)).toEqual([
        declaredAgain(text, "let model = 'gpt-4o'"),
        takesBuilt(text, CALL, 'wrapLanguageModel'),
        takesBuilt(text, "return streamText({ model, prompt: 'hi' })"),
      ])
    })

    it('a parameter named model fails', () => {
      const text = mutant(`export function slip(model: string) {
  return streamText({ model, prompt: 'hi' })
}`)
      expect(bareModelIds(REL, text)).toEqual([
        declaredAgain(text, 'export function slip(model: string)'),
        takesBuilt(text, CALL, 'wrapLanguageModel'),
        takesBuilt(text, "return streamText({ model, prompt: 'hi' })"),
      ])
    })

    it('a destructured binding named model fails', () => {
      const text = mutant(`export function slip(spec: { model: string }) {
  const { model } = spec
  return streamText({ model, prompt: 'hi' })
}`)
      expect(bareModelIds(REL, text)).toEqual([
        declaredAgain(text, 'const { model } = spec'),
        takesBuilt(text, CALL, 'wrapLanguageModel'),
        takesBuilt(text, "return streamText({ model, prompt: 'hi' })"),
      ])
    })

    it("the adapter's own const made a let fails at its call", () => {
      const text = adapter.replace(BUILT, 'let model = await buildModel(spec)')
      expect(text).not.toBe(adapter)
      expect(bareModelIds(REL, text)).toEqual([takesBuilt(text, CALL, 'wrapLanguageModel')])
    })

    it('a dynamic import of the SDK fails, as it escapes the import scan', () => {
      const text = mutant(`export const slip = () => import('ai')`)
      expect(bareModelIds(REL, text)).toEqual([
        `${REL}:${lineOf(text, "export const slip = () => import('ai')")} imports the SDK through import(): import each value by name, so this guard reads it`,
      ])
    })
  })
})
