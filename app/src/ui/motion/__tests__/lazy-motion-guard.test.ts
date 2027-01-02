/* PERF 5, the guard: Motion's animation features stay out of the first load.

   MEW renders Motion's light `m` components inside one <LazyMotion> (App.tsx).
   Its features come from ui/motion/lazyFeatures.ts, which loads the features
   module (domAnimation) with import() after the first paint. The full `motion`
   component carries those features itself, so one import of it, or of a
   feature bundle anywhere else, puts them back in the first load.

   Every source file is read for what it takes from Motion's packages:
   · each value it imports is named below as light (it runs without the
     features and does not bring them), or it fails, named;
   · no default, namespace or bare import of a Motion package, no `export *`
     from one, and no import() of one;
   · only the features modules take a feature bundle, and only lazyFeatures.ts
     loads them, through import().
   App.tsx is read for the boundary itself. The last tests hand the reader
   each way back in and check that it names it. */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const SRC = path.resolve(__dirname, '../../..')

/** The file that loads the features modules, through import(). */
const LOADER = 'ui/motion/lazyFeatures.ts'

/** Each features module, with the one bundle it takes from Motion. */
const FEATURES: Record<string, string> = {
  'ui/motion/motionFeatures.ts': 'domAnimation',
  'ui/motion/motionFeaturesMax.ts': 'domMax',
}

/** The values MEW takes from Motion outside the features modules. Each runs
    without the animation features and does not import them. A new one is
    added here once its module is checked for that. */
const LIGHT = new Set([
  'm',
  'LazyMotion',
  'AnimatePresence',
  'useReducedMotion',
  'useInView',
  'useMotionValue',
  'useTransform',
])

const MOTION_PACKAGE = /^(?:motion|framer-motion)(?:\/.*)?$/

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return name === '__tests__' ? [] : sourceFiles(full)
    return /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !name.endsWith('.d.ts')
      ? [full]
      : []
  })
}

/** The features module a relative specifier names, or null. */
function featuresModule(rel: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null
  const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec))
  return Object.keys(FEATURES).find((f) => f.replace(/\.tsx?$/, '') === target) ?? null
}

/** What a file (`rel`, from src/) takes from Motion that the first load must
    not carry, one line each. */
function motionFindings(rel: string, text: string): string[] {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true)
  const bundle = FEATURES[rel]
  const allowed = (name: string) => LIGHT.has(name) || name === bundle
  const out: string[] = []

  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) && !ts.isExportDeclaration(st)) continue
    const spec = st.moduleSpecifier
    if (!spec || !ts.isStringLiteral(spec)) continue
    const from = spec.text
    const features = featuresModule(rel, from)
    const typeOnly = ts.isImportDeclaration(st)
      ? st.importClause?.isTypeOnly === true
      : st.isTypeOnly
    if (features && !typeOnly)
      out.push(`loads ${features} statically; only import() in ${LOADER} may`)
    if (!MOTION_PACKAGE.test(from) || typeOnly) continue

    if (ts.isImportDeclaration(st)) {
      const clause = st.importClause
      if (!clause) {
        out.push(`imports '${from}' bare`)
        continue
      }
      if (clause.name) out.push(`takes the default of '${from}' as ${clause.name.text}`)
      const named = clause.namedBindings
      if (named && ts.isNamespaceImport(named))
        out.push(`takes all of '${from}' as ${named.name.text}`)
      if (named && ts.isNamedImports(named))
        for (const el of named.elements) {
          const name = (el.propertyName ?? el.name).text
          if (!el.isTypeOnly && !allowed(name)) out.push(`takes ${name} from '${from}'`)
        }
    } else {
      const clause = st.exportClause
      if (!clause) out.push(`re-exports all of '${from}'`)
      else if (ts.isNamespaceExport(clause))
        out.push(`re-exports all of '${from}' as ${clause.name.text}`)
      else
        for (const el of clause.elements) {
          const name = (el.propertyName ?? el.name).text
          if (!el.isTypeOnly && !allowed(name)) out.push(`re-exports ${name} from '${from}'`)
        }
    }
  }

  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      const from = node.arguments[0].text
      if (MOTION_PACKAGE.test(from)) out.push(`imports '${from}' with import()`)
      const features = featuresModule(rel, from)
      if (features && rel !== LOADER) out.push(`loads ${features}; only ${LOADER} may`)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

/** Every finding across src/, as `file: finding`. */
function findingsInSource(): string[] {
  return sourceFiles(SRC).flatMap((file) => {
    const rel = path.relative(SRC, file).split(path.sep).join('/')
    return motionFindings(rel, readFileSync(file, 'utf8')).map((f) => `${rel}: ${f}`)
  })
}

const read = (rel: string) => readFileSync(path.join(SRC, rel), 'utf8')

/** The `<LazyMotion>` elements in a file, each with its `features` value as written. */
function lazyMotionElements(rel: string, text: string): string[] {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true)
  const out: string[] = []
  const visit = (node: ts.Node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText(sf) === 'LazyMotion'
    ) {
      const features = node.attributes.properties.find(
        (p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText(sf) === 'features'
      )
      const value = features?.initializer
      out.push(
        value && ts.isJsxExpression(value) && value.expression
          ? value.expression.getText(sf)
          : '(none)'
      )
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

/** What each <tag> in a file passes as `prop`, as written. */
function jsxProps(rel: string, text: string, tag: string, prop: string): string[] {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true)
  const out: string[] = []
  const visit = (node: ts.Node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText(sf) === tag
    ) {
      const attr = node.attributes.properties.find(
        (p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText(sf) === prop
      )
      const value = attr?.initializer
      out.push(
        value && ts.isJsxExpression(value) && value.expression
          ? value.expression.getText(sf)
          : '(none)'
      )
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

/** Each call of `name` in a file, by its line. */
function calls(rel: string, text: string, name: string): string[] {
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true)
  const out: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(sf) === name)
      out.push(`${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`)
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return out
}

describe('PERF 5: the animation features stay out of the first load', () => {
  it('no source file takes the full motion component, a feature bundle or the features modules', () => {
    expect(findingsInSource()).toEqual([])
  })

  it('each features module takes its bundle from Motion and nothing else', () => {
    for (const [rel, bundle] of Object.entries(FEATURES)) {
      const sf = ts.createSourceFile(rel, read(rel), ts.ScriptTarget.Latest, true)
      const taken = sf.statements.flatMap((st) => {
        if (!ts.isImportDeclaration(st) && !ts.isExportDeclaration(st)) return []
        const spec = st.moduleSpecifier
        if (!spec || !ts.isStringLiteral(spec) || !MOTION_PACKAGE.test(spec.text)) return []
        const clause = ts.isImportDeclaration(st) ? st.importClause?.namedBindings : st.exportClause
        return clause && (ts.isNamedImports(clause) || ts.isNamedExports(clause))
          ? clause.elements.map((el) => (el.propertyName ?? el.name).text)
          : ['(not named)']
      })
      expect(taken, rel).toEqual([bundle])
    }
  })

  it('lazyFeatures.ts loads each features module through import()', () => {
    const text = read(LOADER)
    for (const rel of Object.keys(FEATURES)) {
      const spec = `./${path.posix.basename(rel).replace(/\.tsx?$/, '')}`
      expect(text, `${LOADER} loads ${spec}`).toContain(`import('${spec}')`)
    }
  })

  it('App.tsx renders the app inside <LazyMotion features={loadMotionFeaturesAfterCurtain}>', () => {
    const text = read('App.tsx')
    expect(lazyMotionElements('App.tsx', text)).toEqual(['loadMotionFeaturesAfterCurtain'])
    expect(text).toMatch(
      /import \{[^}]*\bloadMotionFeaturesAfterCurtain\b[^}]*\} from '\.\/ui\/motion\/lazyFeatures'/
    )
  })

  /* PERF 26: the boot curtain moves in CSS, so the features wait for it to
     lift: their request starts after the first screen's largest paint, and
     nothing on that screen waits for it. */
  it('the boot curtain lifts the gate, and App.tsx starts no load of its own', () => {
    const text = read('App.tsx')
    expect(jsxProps('App.tsx', text, 'Preloader', 'onLoadingComplete')).toEqual(['curtainLifted'])
    expect(calls('App.tsx', text, 'loadMotionFeatures')).toEqual([])
  })
  /* a source walk: under v8 coverage (the desktop workflow's coverage job) its first row took
     2,797 ms in run 53035824599 and 4,514 ms in run 53039154253. The run varies about
     2.2x between runners, so 30 s is about 6.6x the slower one */
}, 30_000)

describe('PERF 5: the guard names each way back in', () => {
  const at = 'ui/components/Example.tsx'

  it('names the full component, a whole package and the feature bundles', () => {
    expect(motionFindings(at, `import { motion, m } from 'motion/react'`)).toEqual([
      "takes motion from 'motion/react'",
    ])
    expect(motionFindings(at, `import { motion as mo } from 'framer-motion'`)).toEqual([
      "takes motion from 'framer-motion'",
    ])
    expect(motionFindings(at, `import * as M from 'motion/react-client'`)).toEqual([
      "takes all of 'motion/react-client' as M",
    ])
    expect(motionFindings(at, `import Motion from 'motion/react'`)).toEqual([
      "takes the default of 'motion/react' as Motion",
    ])
    expect(motionFindings(at, `import 'motion/react'`)).toEqual(["imports 'motion/react' bare"])
    expect(motionFindings(at, `import { domAnimation } from 'motion/react'`)).toEqual([
      "takes domAnimation from 'motion/react'",
    ])
    expect(motionFindings(at, `import { animate } from 'motion'`)).toEqual([
      "takes animate from 'motion'",
    ])
    expect(motionFindings(at, `export { motion } from 'motion/react'`)).toEqual([
      "re-exports motion from 'motion/react'",
    ])
    expect(motionFindings(at, `export * from 'motion/react'`)).toEqual([
      "re-exports all of 'motion/react'",
    ])
    expect(motionFindings(at, `const load = () => import('motion/react')`)).toEqual([
      "imports 'motion/react' with import()",
    ])
  })

  it('names a features module loaded anywhere but the loader', () => {
    expect(motionFindings(at, `import features from '../motion/motionFeatures'`)).toEqual([
      `loads ui/motion/motionFeatures.ts statically; only import() in ${LOADER} may`,
    ])
    expect(motionFindings(at, `const f = () => import('../motion/motionFeaturesMax')`)).toEqual([
      `loads ui/motion/motionFeaturesMax.ts; only ${LOADER} may`,
    ])
    expect(motionFindings(LOADER, `import features from './motionFeatures'`)).toEqual([
      `loads ui/motion/motionFeatures.ts statically; only import() in ${LOADER} may`,
    ])
    expect(motionFindings(LOADER, `export const f = () => import('./motionFeatures')`)).toEqual([])
  })

  it('passes the light values, types, and each bundle in its own features module', () => {
    expect(
      motionFindings(
        at,
        [
          `import { m, AnimatePresence, useReducedMotion, type Transition } from 'motion/react'`,
          `import type { MotionProps } from 'motion/react'`,
          `import { type PanInfo, useMotionValue } from 'motion/react'`,
        ].join('\n')
      )
    ).toEqual([])
    expect(
      motionFindings(
        'ui/motion/motionFeatures.ts',
        `export { domAnimation as default } from 'motion/react'`
      )
    ).toEqual([])
    expect(
      motionFindings('ui/motion/motionFeatures.ts', `import { domMax } from 'motion/react'`)
    ).toEqual(["takes domMax from 'motion/react'"])
  })

  it('reads the boundary in App.tsx as written', () => {
    expect(
      lazyMotionElements(
        'A.tsx',
        `const A = () => <LazyMotion features={domAnimation}><B /></LazyMotion>`
      )
    ).toEqual(['domAnimation'])
    expect(lazyMotionElements('A.tsx', `const A = () => <B />`)).toEqual([])
  })
})
