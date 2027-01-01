import { existsSync, readFileSync } from 'node:fs'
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

/* Motion's projection, layout and drag modules, which Motion 15 loads on
   demand. Since PERF 5 vendor takes no Motion module the first paint does not
   run (vendorModule, below); codeSplitting.test.ts still holds these out of
   vendor and the first load. */
const motionOnDemandPath =
  /[\\/]node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?(?:motion-dom|framer-motion)[\\/]dist[\\/]es[\\/](?:projection|gestures[\\/](?:drag|pan)|motion[\\/]features[\\/](?:layout|layout-fetched|drag|drag-measure))(?:[\\/]|\.mjs$)/
// Core HTML/SVG rendering needs these small helpers before any feature loads.
const motionEagerShell =
  /(?:projection[\\/]node[\\/]root|projection[\\/](?:utils[\\/]measure-viewport-box|geometry[\\/](?:conversion|models)|styles[\\/]scale-correction)|gestures[\\/]drag[\\/](?:state[\\/]is-active|early-press)|motion[\\/]features[\\/]layout[\\/]MeasureLayoutShell)\.mjs$/

export const motionOnDemand = (id: string) =>
  motionOnDemandPath.test(id) && !motionEagerShell.test(id)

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

/* PERF 5 (task 63): Motion's part of vendor is what the first paint runs. MEW
   renders Motion's light `m` components inside <LazyMotion>, whose animation
   features (src/ui/motion/motionFeatures.ts: the renderer, the animation
   engine and the gestures) load with import() after the first paint. Vendor
   takes the modules behind the names the first load takes from Motion (m,
   LazyMotion, useReducedMotion) and, through the group's default recursion,
   what they import. Rolldown places every other Motion module by what uses
   it after tree-shaking, so the features ride their own lazy chunk. Taking
   Motion whole here would pull them back into the first load
   (codeSplitting.test.ts holds that). PERF 26: AnimatePresence is not among
   them: the boot curtain, its one eager user, moves in CSS, and it rides the
   lazy chunks of the surfaces that animate an exit. */
const motionPackages = pkg('motion', 'framer-motion', 'motion-dom', 'motion-utils')
const motionFirstPaint =
  /[\\/]node_modules[\\/](?:motion[\\/]dist[\\/]es[\\/]react|framer-motion[\\/]dist[\\/]es[\\/](?:render[\\/]components[\\/]m[\\/]proxy|components[\\/]LazyMotion[\\/]index|utils[\\/]reduced-motion[\\/]use-reduced-motion))\.mjs$/
/* Vite's preload helper, which every import() in the build calls. It rode
   vendor as a dependency of Motion's own import() of layout and drag; with
   those gone from the build it would land in main (1.6 KB), so vendor names it. */
const preloadHelper = '\0vite/preload-helper.js'
const vendorModule = (id: string) =>
  id === preloadHelper ||
  (vendorPackages.test(id) && (!motionPackages.test(id) || motionFirstPaint.test(id)))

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

/* Task 297: the version Settings names (src/ui/pages/appVersion.ts), stamped
   from the desktop shell's own config so the web build and the installer say
   the same, and the release guard already holds that file's shape. The Docker
   image builds from app/ alone (docker-compose.yml's context), where the file
   is absent: MEW_VERSION from the build's environment stands in there, and with
   neither the line is left out. */
const tauriConf = path.resolve(__dirname, '../desktop/src-tauri/tauri.conf.json')
const mewVersion: string = existsSync(tauriConf)
  ? String(JSON.parse(readFileSync(tauriConf, 'utf8')).version ?? '')
  : (process.env.MEW_VERSION ?? '')

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), ...(chunkModules ? [chunkModulesPlugin()] : [])],
  define: { __MEW_VERSION__: JSON.stringify(mewVersion) },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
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
    //   vendor → react/react-dom/scheduler + zustand + dexie + lucide + the
    //            part of motion the first paint runs (PERF 5)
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
            { name: 'ai', test: pkg('ai', '@ai-sdk', '@anthropic-ai'), priority: 20 },
            {
              name: 'vendor',
              // Motion's part is what the first paint runs (vendorModule, above):
              // its animation features, and layout and drag, stay lazy.
              test: vendorModule,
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
