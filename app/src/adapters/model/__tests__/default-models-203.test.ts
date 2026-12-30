/* PERF 14 (task 203): the model adapter's entry (./index, in main) read the
   whole provider contract (./contract, about 4 KB, and ./searchRefusals with
   it) for four default model ids. The ids now live in ./defaultModels, a
   small module with no imports at run time. The contract reads the same
   module, so each id is written once, and main leaves the contract to the
   chunks that use it. Checked on the TypeScript AST, so multi-line imports,
   re-exports and import() all count. */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { PROVIDER_CONTRACT, type ProviderKey } from '../contract'
import { DEFAULT_MODEL } from '../defaultModels'

const MODEL = path.resolve(__dirname, '..')

/** the module specifiers a source binds at run time. Only `import type …`
    erases: under verbatimModuleSyntax an inline `import { type X } from …`
    keeps the import (the build writes `import '…'`), so it counts */
function importsIn(source: string, file = 'inline.ts'): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const out: string[] = []
  const visit = (n: ts.Node) => {
    if (ts.isImportDeclaration(n) && !n.importClause?.isTypeOnly) {
      out.push((n.moduleSpecifier as ts.StringLiteral).text)
    } else if (ts.isExportDeclaration(n) && n.moduleSpecifier && !n.isTypeOnly) {
      out.push((n.moduleSpecifier as ts.StringLiteral).text)
    } else if (
      ts.isCallExpression(n) &&
      n.expression.kind === ts.SyntaxKind.ImportKeyword &&
      n.arguments[0] &&
      ts.isStringLiteral(n.arguments[0])
    ) {
      out.push(n.arguments[0].text)
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return out
}
const runtimeImports = (file: string) =>
  importsIn(readFileSync(path.join(MODEL, file), 'utf8'), file)

describe('PERF 14 (task 203): the default model ids leave the contract import', () => {
  it("every provider's default id in the contract is the small module's", () => {
    const keys = Object.keys(PROVIDER_CONTRACT) as ProviderKey[]
    expect(Object.keys(DEFAULT_MODEL).sort()).toEqual([...keys].sort())
    for (const k of keys) expect(PROVIDER_CONTRACT[k].defaultModel).toBe(DEFAULT_MODEL[k])
  })

  it('the adapter entry (in main) reads the ids from ./defaultModels and binds nothing of ./contract', () => {
    const imports = runtimeImports('index.ts')
    expect(imports).toContain('./defaultModels')
    expect(imports).not.toContain('./contract')
  })

  it('./defaultModels binds no module at run time', () => {
    expect(runtimeImports('defaultModels.ts')).toEqual([])
  })

  it('an inline type-only import binds its module; only `import type` erases', () => {
    expect(importsIn("import { type ProviderKey } from './contract'")).toEqual(['./contract'])
    expect(importsIn("import type { ProviderKey } from './contract'")).toEqual([])
  })
})
