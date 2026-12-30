import { readFileSync } from 'node:fs'
import path from 'node:path'
/* vitest/config is a superset of vite's defineConfig — it adds the `test` field
   while leaving the build untouched (vite ignores `test`). We use it so the unit
   runner can be scoped to src/, keeping the Playwright e2e/*.spec.ts (which
   imports @playwright/test and needs a browser) out of `vitest run`. */
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { chunkModulesPlugin } from './scripts/lib/appGroup.mjs'

/* Match an installed package by name, wherever it sits in the tree. pnpm nests
   real packages under `…/node_modules/.pnpm/<pkg>@<ver>/node_modules/<pkg>/…`,
   so anchor on the LAST `node_modules/<pkg>` boundary rather than a fixed depth. */
const pkg = (...names: string[]) =>
  new RegExp(
    `[\\\\/]node_modules[\\\\/](?:\\.pnpm[\\\\/][^\\\\/]+[\\\\/]node_modules[\\\\/])?(?:${names.join('|')})(?:[\\\\/]|$)`
  )

const motionOnDemandPath =
  /[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?(?:motion-dom|framer-motion)[\\/]dist[\\/]es[\\/](?:projection|gestures[\\/](?:drag|pan)|motion[\\/]features[\\/](?:layout|layout-fetched|drag|drag-measure))(?:[\\/]|\.mjs$)/
// Core HTML/SVG rendering needs these small helpers before any feature loads.
const motionEagerShell =
  /(?:projection[\\/]node[\\/]root|projection[\\/](?:utils[\\/]measure-viewport-box|geometry[\\/](?:conversion|models)|styles[\\/]scale-correction)|gestures[\\/]drag[\\/](?:state[\\/]is-active|early-press)|motion[\\/]features[\\/]layout[\\/]MeasureLayoutShell)\.mjs$/

export const motionOnDemand = (id: string) =>
  motionOnDemandPath.test(id) && !motionEagerShell.test(id)

/* PERF 4: each AI provider's package rides its own lazy chunk, which the
   model adapter imports when that provider is the one chosen (aiAdapter.ts,
   webResearch.ts), so a session on one provider downloads that package
   alone. The names are load-bearing: check-bundle-size.mjs
   (PROVIDER_CHUNKS) fails a build where a chunk loads two of them, or the
   adapter's chunk loads one before it is chosen. */
const aiProviders = [
  { name: 'ai-anthropic', test: pkg('@ai-sdk[\\\\/]anthropic') },
  { name: 'ai-openai', test: pkg('@ai-sdk[\\\\/]openai') },
  { name: 'ai-ollama', test: pkg('@ai-sdk[\\\\/]openai-compatible') },
]
const aiSdk = pkg('ai', '@ai-sdk', '@anthropic-ai')

/* PERF 4: the AI SDK's default provider, the Vercel AI Gateway, is a stub
   (src/adapters/model/gatewayStub.ts). `ai` reaches for it only when a call
   passes a bare model id string; MEW builds every model with its provider's
   own factory, so the real package and @vercel/oidc stay out of the build.
   The tests run `ai` through the same alias (test.server.deps.inline). */
const gatewayStub = path.resolve(__dirname, 'src/adapters/model/gatewayStub.ts')

/** The app's own source files (src/), which the `app` group may hold. */
const appSrc = path.resolve(__dirname, 'src') + path.sep
const appSource = (id: string) => id.startsWith(appSrc)
/* check-bundle-size.mjs's app-group check (scripts/lib/appGroup.mjs) builds
   the app with the `app` group and without it (MEW_APP_GROUP=off), each
   writing its chunks' modules (MEW_CHUNK_MODULES=1), and fails when the group
   moves a module between the first load and a lazy chunk. A plain build sets
   neither. */
const withAppGroup = process.env.MEW_APP_GROUP !== 'off'
const chunkModules = process.env.MEW_CHUNK_MODULES === '1'

const vendorPackages = pkg(
  'react',
  'react-dom',
  'scheduler',
  'zustand',
  'motion',
  'framer-motion',
  'motion-dom',
  'motion-utils',
  'lucide-react',
  'dexie'
)

/* `vite preview` serves the build under the web CSP the app ships with
   (docker/security-headers.conf), so every proof run against it meets the same
   policy as a real install: a runtime <style> element is refused there, not
   only after release. Read from the nginx file so the two cannot drift;
   csp.test.ts locks what the policy says. */
const shippedCsp = readFileSync(
  path.resolve(__dirname, 'docker/security-headers.conf'),
  'utf8'
).match(/add_header\s+Content-Security-Policy\s+"([^"]+)"/i)?.[1]
if (!shippedCsp)
  throw new Error('no Content-Security-Policy add_header in docker/security-headers.conf')

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), ...(chunkModules ? [chunkModulesPlugin()] : [])],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@ai-sdk/gateway': gatewayStub,
    },
  },
  preview: {
    headers: { 'Content-Security-Policy': shippedCsp },
  },
  test: {
    /* unit/integration suites live beside the code they cover, under src/, plus
       the gate scripts' own policy tests (scripts/__tests__: the bundle and
       lighthouse budgets), which sat outside this glob and never ran (#80).
       Coverage still counts src/** only (vitest.config.ts). The e2e suite is a
       separate runner (pnpm e2e / Playwright) — never collected here, even
       though it shares the .spec naming. */
    include: ['src/**/*.{test,spec}.{ts,tsx}', 'scripts/__tests__/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', 'e2e/**'],
    /* `ai` runs through Vite's resolver in the tests, as in the build, so
       its import of the gateway meets the stub (resolve.alias above) */
    server: { deps: { inline: [/[\\/]node_modules[\\/]ai[\\/]/] } },
  },
  build: {
    // Emit dist/.vite/manifest.json so scripts/check-bundle-size.mjs can read
    // the real entry/chunk graph (which file is the main entry, what's lazy)
    // and stat each chunk against its budget. Without this the size check would
    // have to guess from filenames.
    manifest: true,
    // Warn during `vite build` when any single chunk crosses this (uncompressed)
    // size. 400KB is the soft line; the hard budget that fails CI lives in
    // scripts/check-bundle-size.mjs. Keep the two in sync with CONTRIBUTING.md.
    chunkSizeWarningLimit: 400,
    // Vite 8 bundles with rolldown, whose chunk grouping is `codeSplitting.groups`
    // (rolldown's `manualChunks` only accepts a function, not Rollup's object form,
    // and is deprecated — see node_modules/rolldown .d.mts). These manual groups
    // split two heavy dependency families out of the main entry so a change to app
    // code never silently re-bundles react or the AI SDK into the main chunk:
    //   vendor → react/react-dom/scheduler + zustand + dexie + motion + lucide
    //            (the eager framework runtime + small always-on libs; kept lean).
    //            Pulling these out of the entry drops the main chunk under its
    //            520 KB budget and lets the browser cache the runtime separately.
    //   ai     → ai + @ai-sdk/* + @anthropic-ai/* (only reached when a model call
    //            runs, behind a dynamic import('./aiAdapter'); stays off the
    //            keyless/brainless boot path).
    //
    // codeSplitting stays on (the default) so every dynamic import() lands in its
    // own named lazy chunk: the lazy AI adapter (aiAdapter), plus the v0.6
    // first-paint-optional surfaces split off the entry (#340) — onboarding
    // (OnboardingModal), the plan-mode picker (ScenarioPicker), and the Settings
    // route (SettingsPage). Shared eager code those pull alongside the entry may
    // hoist into first-load SIBLING chunks (e.g. Button/rules) rather than the
    // entry file itself — expected, and still counted under the first-load budget.
    // Priority orders the groups: a higher-priority group claims its modules first
    // and removes them from lower ones, so the catch-all `vendor` never swallows
    // the AI SDK. The chunk NAMES (vendor/ai) are load-bearing — check-bundle-size.mjs
    // categorizes each chunk by name against its budget (see CONTRIBUTING.md).
    //
    //   app    → (PERF 17, task 140) the app's own code that the entry reaches by
    //            static imports, in ONE chunk. Without it, each new lazy chunk
    //            that shares eager code with the entry made rolldown split that
    //            code into many small eager chunks (main went from 9 to 19 when
    //            the Week's columns went lazy, #312), and every seam cost
    //            import/export bytes: about 4.6 KB there. `$initial` is
    //            rolldown's own mark for a module on an entry's static chain,
    //            so a module reached only through import() is never captured
    //            and stays in its lazy chunk (the lazy guard,
    //            lazy-first-use-guard.test.ts, holds each one to that). The tag
    //            reads the import graph before tree-shaking: a re-export the
    //            entry never uses still puts its module on the chain, so a
    //            lazy screen's helper is imported from its own file, never
    //            through a barrel the entry loads (the key probe, validate.ts).
    //            The entry module itself keeps the entry chunk.
    //            check-bundle-size.mjs counts `app` in main, as it counts every
    //            chunk the entry statically imports, and in CI it builds the app
    //            without the group too and fails if the group moved any module
    //            between the first load and a lazy chunk (scripts/lib/appGroup.mjs).
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            /* the SDK core first, with all it imports (the provider
               utilities, zod, the gateway stub), so each provider chunk
               below shares it and none imports another (PERF 4) */
            {
              name: 'ai',
              test: (id) =>
                id === gatewayStub || (aiSdk.test(id) && !aiProviders.some((p) => p.test.test(id))),
              priority: 30,
            },
            ...aiProviders.map((p) => ({ ...p, priority: 20 })),
            {
              name: 'vendor',
              // Motion 15 loads layout and drag on demand. Keep that graph out of
              // the eager vendor chunk so its own dynamic imports stay lazy.
              test: (id) => vendorPackages.test(id) && !motionOnDemand(id),
              priority: 10,
            },
            ...(withAppGroup
              ? [{ name: 'app', test: appSource, tags: ['$initial' as const], priority: 5 }]
              : []),
          ],
        },
      },
    },
  },
})
