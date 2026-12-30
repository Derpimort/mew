/* PERF 4: the bundle gate's read of the provider chunks, without a build.

   Each AI provider's package rides its own lazy chunk (vite.config.ts), and
   the model adapter imports one when it is the provider chosen. The gate
   (check-bundle-size.mjs, checkProviderChunks) reads that from the manifest:
   every provider chunk is in the build, no chunk loads two of them through
   its static imports, and the adapter's chunk loads none. These manifests
   are shaped like Vite's: keys, `file`, `name`, static `imports` and
   `dynamicImports`. */

import { describe, expect, it } from 'vitest'
import { PROVIDER_CHUNKS, checkProviderChunks } from '../check-bundle-size.mjs'

const ADAPTER = 'src/adapters/model/aiAdapter.ts'
const ANTHROPIC = 'node_modules/@ai-sdk/anthropic/dist/index.js'
const OPENAI = 'node_modules/@ai-sdk/openai/dist/index.js'
const LOCAL = 'node_modules/@ai-sdk/openai-compatible/dist/index.js'

/** A build where each provider loads alone, beside the shared SDK core. */
function healthy(): Record<string, Record<string, unknown>> {
  return {
    'index.html': { file: 'assets/index-a.js', name: 'index', isEntry: true },
    [ADAPTER]: {
      file: 'assets/aiAdapter-a.js',
      name: 'aiAdapter',
      isDynamicEntry: true,
      imports: ['_ai-a.js'],
      dynamicImports: [ANTHROPIC, OPENAI, LOCAL],
    },
    'src/adapters/model/chatgptPlan.ts': {
      file: 'assets/chatgptPlan-a.js',
      name: 'chatgptPlan',
      isDynamicEntry: true,
      imports: [ADAPTER],
    },
    '_ai-a.js': { file: 'assets/ai-a.js', name: 'ai' },
    [ANTHROPIC]: {
      file: 'assets/ai-anthropic-a.js',
      name: 'ai-anthropic',
      isDynamicEntry: true,
      imports: ['_ai-a.js'],
    },
    [OPENAI]: {
      file: 'assets/ai-openai-a.js',
      name: 'ai-openai',
      isDynamicEntry: true,
      imports: ['_ai-a.js'],
    },
    [LOCAL]: {
      file: 'assets/ai-ollama-a.js',
      name: 'ai-ollama',
      isDynamicEntry: true,
      imports: ['_ai-a.js'],
    },
  }
}

describe('the gate holds each provider to its own chunk (PERF 4)', () => {
  it('names the three provider chunks', () => {
    expect(PROVIDER_CHUNKS).toEqual(['ai-anthropic', 'ai-openai', 'ai-ollama'])
  })

  it('a build where each provider loads alone passes, and says so', () => {
    const r = checkProviderChunks(healthy())
    expect(r.problems).toEqual([])
    expect(r.ok).toBe(true)
    expect(r.line).toBe(
      'provider chunks: ai-anthropic, ai-openai and ai-ollama each load alone; the model adapter loads none until one is chosen'
    )
  })

  it('a provider chunk that statically imports another fails, by file', () => {
    const m = healthy()
    m[ANTHROPIC].imports = ['_ai-a.js', OPENAI]
    const r = checkProviderChunks(m)
    expect(r.ok).toBe(false)
    expect(r.problems).toEqual([
      'assets/ai-anthropic-a.js loads ai-anthropic and ai-openai together',
    ])
  })

  it("the adapter's chunk loading a provider statically fails, named", () => {
    const m = healthy()
    m[ADAPTER].imports = ['_ai-a.js', OPENAI]
    const r = checkProviderChunks(m)
    expect(r.ok).toBe(false)
    expect(r.problems).toContain(
      "the model adapter's chunk (assets/aiAdapter-a.js) loads ai-openai before a provider is chosen"
    )
    /* and through it, the ChatGPT plan's chunk loads it too: only the
       adapter's own line says so, the plan's loads one provider */
    expect(r.problems).toHaveLength(1)
  })

  it('every provider back in one chunk (the shape before PERF 4) fails', () => {
    const m = healthy()
    for (const key of [ANTHROPIC, OPENAI, LOCAL]) delete m[key]
    m[ADAPTER].dynamicImports = []
    const r = checkProviderChunks(m)
    expect(r.ok).toBe(false)
    expect(r.problems).toEqual([
      "no ai-anthropic, ai-openai or ai-ollama chunk in the build: each provider's package rides its own (vite.config.ts)",
    ])
  })

  it('a manifest without the model adapter fails, named', () => {
    const m = healthy()
    delete m[ADAPTER]
    delete m['src/adapters/model/chatgptPlan.ts']
    const r = checkProviderChunks(m)
    expect(r.ok).toBe(false)
    expect(r.problems).toEqual([
      `no ${ADAPTER} in the manifest: the gate reads what the model adapter loads from its entry there`,
    ])
  })
})
