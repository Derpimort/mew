# Contributing to MEW

Thanks for helping MEW grow. MEW is a calm, local-first weekly planner with a
hexagonal core and a few **product laws** that never bend. This guide gets you
running in minutes, then points you at the deeper references when you need them.

New here? Read this top to bottom once — it is short by design. The two deep
references are [ARCHITECTURE.md](ARCHITECTURE.md) (the shape) and
[code_review_framework.md](code_review_framework.md) (how we review).

---

## 1. Local setup

You need **Node 22** and **pnpm**. No API key is required — MEW runs on a
deterministic parser floor out of the box, so you get a full, working week with
zero secrets.

```sh
make dev          # → http://localhost:5173 (vite + HMR)
```

`make dev` is the one entry point; it wraps `pnpm -C app dev`. First run seeds a
lived-in week (plus three weeks of memory) so the app has honest numbers from the
start. To go beyond the keyless floor, add an Anthropic key in
**Settings → Privacy & model**, or point MEW at a local Ollama — but you never
need a key to develop, test, or review.

Prefer Docker? `make up` runs the same stack on port 3000. Run `make help` to see
every target.

---

## 2. Quality gates

Every PR must be green. The gates run from `app/` and are what CI enforces:

```sh
make check        # tests + typecheck — the pre-commit gate
make build        # production bundle (runs the gates first)
```

Equivalently, from `app/`:

```sh
pnpm install --frozen-lockfile
npx tsc -b        # strict typecheck — no errors
npx vitest run    # the domain + adapter + store suite — all green
pnpm build        # production bundle succeeds (also enforces the size-budget warning)
node scripts/check-bundle-size.mjs dist   # hard bundle budgets (CI: ci.yml `bundle` job)
```

**Tests live with behavior.** Add them at the right layer:

| Change | Test home |
|---|---|
| Pure domain logic | `app/src/domain/**/__tests__` |
| A store flow (speak → executor → week) | `app/src/state/__tests__/scenarios.test.ts` |
| A model adapter | `app/src/adapters/model/__tests__` |

**If you touched `app/src/ui/`,** also run the visual gates — the overlap count
must be **0**:

```sh
pnpm -C app shoot
pnpm -C app shoot:overlap
```

Both gates run on one pinned calendar day (`app/scripts/lib/shootClock.mjs`, a
Wednesday), so the seeded week and the canon PNGs are the same whatever weekday
you run them. `SHOOT_DATE=YYYY-MM-DD pnpm -C app shoot` probes another day (the
gate is proven for a Monday and mid-week); the pin, not the override, is the gate.
Probe caveats: a malformed `SHOOT_DATE` stops the run (it never falls back silently); only
a probe may self-seed the done block, so on the pin a week with no seeded done block fails;
a Sunday probe fails day-load (a Sunday week has no days ahead to tint).

**A run writes to `app/shots/latest/` and leaves the tracked canon alone.** That directory sits
inside the gitignored `app/shots/`, so an ordinary run — gate, probe or scenario proof — leaves
`git status` clean. Re-pinning canon is deliberate:

```sh
PIN_CANON=1 pnpm -C app shoot        # writes 1-focus-rest … 8-sync-paused in place
git add -f app/shots/<file>          # review the image diff, then commit it
```

It used to be the other way round: every run rewrote the committed PNGs and the remedy was
remembering `git checkout -- app/shots` afterwards. Two runs in one night rewrote seven and then
sixteen of them, each caught only because someone looked. A proof that silently rewrites the
evidence it is judged against can be made to agree with whatever the code now does, so the
overwrite now costs a keystroke and the restore costs nothing.

**Who owns which canon** (`app/shots/`, re-pin with `git add -f <file>`): `shoot.mjs` owns
`1-focus-rest` … `8-sync-paused`. The scenario proofs run keyless against the same preview
(`node scripts/shoot-<name>.mjs http://localhost:5199`) on the shared `scripts/lib/harness.mjs`
and `lib/tauri-stub.mjs`: `shoot-update.mjs` owns `update-1-offer`, `update-2-accepted`;
`shoot-desktop.mjs` owns `desktop-1-restore-offer`, `desktop-2-settings-row`, `desktop-3-restored`;
`shoot-threads.mjs` owns `threads-1-pill` … `threads-4-resumed`; `shoot-oauth.mjs` owns
`oauth-1-connecting`, `oauth-2-after-redirect`. The scenario proofs document shipped features;
they are not merge gates.

A failing gate is a bug in your change, not the harness. Read the error, fix it,
re-run. Never ship red.

**Rehearse the move into the brain on a copy of a backup** (MEMORY S6; needs Docker): download a backup (Settings →
Backup & restore), copy it, then `node app/scripts/rehearse-brain-move.mjs --backup <copy> --report <out.json>`. It
only reads the copy, removes its throwaway brain and profile, and prints counts, kinds, dates and verdicts; exit 0: all six checks passed. CI runs it on the synthetic backup by dispatch: `gh workflow run 473806159 --ref <branch>` (§3, *Live brain tests*).

---

## 3. Branch flow & CI

MEW uses a calm two-tier gitflow, and CI matches it so day-to-day work stays
fast and the heavy suite runs only when it earns its keep:

- **Feature branches → PR into `develop`** (or the active RC, `v*-rc*`). This fires
  the **quick gate** (`ci.yml`): typecheck (`tsc -b`), unit tests (`vitest run`),
  lint (ESLint + Prettier `--check`), and the **`bundle`** job (`pnpm build` + the
  hard bundle budgets, §4). It lands in a few minutes, so you get fast feedback on
  every push.
- **Promote with a `develop → main` PR.** A PR whose base is `main` is a release
  promotion, and it runs the **full suite** on top of the quick gate: the app
  build + `cargo check` (`desktop.yml`), Playwright e2e (`e2e.yml`), Lighthouse
  Core Web Vitals (`lighthouse.yml`), the UI-overlap guard (`ui-overlap.yml`),
  and the dependency audit (`audit.yml`). This is where the slower, heavier
  confidence checks happen — once, at the gate to `main`.
- **Releases cut from `main` via a `v*` tag.** Pushing a `v*` tag triggers the
  desktop release (cross-platform installers + the updater manifest) — unchanged
  by the gitflow.

So: open feature work against `develop` and iterate fast; open a `develop → main`
PR when you're ready to ship and let the full suite vouch for it; tag from `main`
to release. Same green-everywhere bar — just measured at the right moment.

**Live brain tests (`brain-live.yml`).** It builds the pinned gbrain (`desktop/gbrain.version`), starts a fresh brain for each of the five `*-live.test.ts` files, and fails unless every live case runs and passes.
It runs on PRs into `main` or a `v*-rc*` branch that touch the brain adapters, state's brain/sync modules, `state/store.ts`, `adapters/storage*.ts`, `domain/memory*.ts` or the pin.
Run it by hand with `gh workflow run brain-live.yml --ref <branch>` (until the file is on `main` that name answers 404: use the id, `gh workflow run 473806159 --ref <branch>`); `-f control=no-brain` or `-f control=skipped` runs a negative control that must fail.

---

## 4. Bundle size budget

The build is **code-split** so the heavy dependency families load lazily and
never bloat first paint: `react`/`zustand`/`dexie` → a `vendor` chunk,
`ai` and the SDK's shared packages → a lazy `ai` chunk (only a model call needs it),
and each provider's package (`@ai-sdk/anthropic`, `@ai-sdk/openai`,
`@ai-sdk/openai-compatible`) → its own lazy chunk (`ai-anthropic`, `ai-openai`,
`ai-ollama`), loaded when that provider is the one chosen. The SDK's default
provider, `@ai-sdk/gateway`, is aliased to a stub that refuses a bare model id
string (`app/src/adapters/model/gatewayStub.ts`), so it stays out of the build.
The split lives in `app/vite.config.ts` (`build.rolldownOptions.output`). No build
emits a `three` chunk today: three.js was removed with the ambient WebGL animations,
and its budget stays as a backstop only.

Two checks guard it:

1. **`pnpm build` warns** when any single chunk exceeds **400 KB** (uncompressed) —
   `build.chunkSizeWarningLimit`.
2. **CI fails** (`app/scripts/check-bundle-size.mjs`, run after `pnpm build`) when a
   chunk or the total crosses its hard budget. It runs in the quick gate's **`bundle`
   job** (`ci.yml`) on every PR into `develop` and the RC, and in the `desktop.yml`
   check job on PRs into `main` (where `bundle` skips, so the minutes don't double).
   It reads the build manifest, stats each chunk, and prints a per-chunk breakdown to
   the job summary. It also fails when a chunk loads two provider chunks through its
   static imports, or the model adapter's chunk loads one before a provider is chosen
   (`checkProviderChunks`). The policy itself is unit-tested (`app/scripts/__tests__/`), and
   those tests run in `pnpm test`, so a broken budget rule fails CI too.

**Budgets** (uncompressed; the targets to keep):

- **main (the eager app) < 520 KB** — first paint depends on it; keep it tightest.
  It's **one sum**: the entry chunk plus every chunk the entry statically imports
  outside the named families (`vendor`, `three`, `ai`). Rolldown hoists shared eager
  code out of the entry into sibling chunks (`Button`, `rules`, `rolldown-runtime` today),
  so the entry file alone reads ~99 KB while the eager app is ~399 KB. Those siblings
  are rated `main`, not `lazy` (#80). Re-set 340 → 440 KB for v2026.09: the gate
  used to cap only the entry file, so the eager app grew unmeasured from v0.6's 309 KB
  to ~381 KB on the RC and ~401 KB with the queue behind it. 440 keeps v0.6's ~10%
  headroom. Re-set 440 → 520 KB for v2026.12-rc2 (owner decision, 2026-12-29): the RC
  adds the planner, memory flip, plan access and Focus view, and its 399.4 KB starting
  main leaves too little room under 440 KB for four lanes. The next RC splits the planner
  into a post-paint chunk and lowers the gate again. (History: 370 → 340 for v0.6 (#340),
  when onboarding, the plan-mode picker and the Settings route went lazy.)
- **vendor chunk < 460 KB** — react, react-dom, zustand, dexie, lucide + the motion family
  (motion 12.41+ ships a non-dissolvable re-export shim, so framer-motion/motion-dom ride here).
- **lazy chunks < 300 KB** by default. The known-heavy lazy families have their own
  larger ceilings (`ai`; `three` keeps one as a backstop, with no such chunk built
  today) — all the hard budgets live in the `BUDGETS` map at the top of
  `app/scripts/check-bundle-size.mjs`; everything else holds the 300 KB line.
- **first-load JS < 1.2 MB** — the entry chunk plus everything it statically imports
  (the eager app + vendor), i.e. what a first visit actually downloads. `ai` is
  lazy and excluded. The script also caps the grand total of all chunks so
  nothing grows unbounded.

A PR that grows a chunk past its budget fails the check with a clear message.
Growing a budget is allowed — but it's a deliberate decision: raise the value in
the `BUDGETS` map in **`app/scripts/check-bundle-size.mjs`** (and the soft
`chunkSizeWarningLimit` in **`app/vite.config.ts`** if you're moving the warn line
too), update this section, and say why in the PR. The default answer to "the bundle
grew" is to lazy-load or split, not to raise the ceiling.

---

## 5. Architecture in one paragraph

MEW is **hexagonal** (ports & adapters). The dependency rule is
`ui → state → domain ← adapters`:

- **`domain/`** is pure TypeScript with zero I/O — the week model, GBrain
  insights, the nudge engine. It is **fully tested** and imports nothing.
- **`adapters/`** are the I/O boundary — models (Anthropic / Ollama / the
  rules floor), calendar sync, storage. They implement the domain's ports.
- **`state/store.ts`** is the **only mutation path**: the executor is the single
  place a model — or anything else — can change the week.
- **`ui/`** is a thin, replaceable skin: Carbon & Pet White tokens → primitives →
  views. A design change must never reach domain logic.

Deep reference: **[ARCHITECTURE.md](ARCHITECTURE.md) §2 ("The shared core")**.

---

## 6. Product laws (non-negotiable)

These are enforced in review and encoded in the types where possible. From
**[HANDOFF.md](HANDOFF.md) §60**, the locked laws are:

1. **Positive-only voice.** A completed task is *a mew* — the only thing MEW ever
   counts. No streaks, no shame, no guilt mechanics. Care, not blame.
2. **The executor is the only mutation path.** Tools are the only way the week
   changes; nothing edits the week around the store.
3. **MEW plans around fixed points; the owner's word lands.** MEW's own choices
   go around fixed-time blocks, calendar events and protected time. A time the
   owner names, typed or dragged, lands there with a note and a one-tap way back.
   A calendar event the owner moves or edits becomes MEW's own copy, and the
   source calendar stays as it was.
4. **Keys never leave the device.** Keys and tokens stay on-device (and
   `exportJson` strips them from backups); they are sent only to the model
   endpoint you chose. This one has teeth — see §7.
5. **Works keyless, and works while the brain is away.** MEW keeps a complete copy
   of its memory on this device and plans from it, so planning and placement are
   the same, and its nudges keep coming, with no API key, on the web build, and
   while the desktop brain is starting, stopped or unreachable. When the brain
   answers, recall adds colour to chat answers and to some nudge lines, and two
   nudges come from it alone: a heads-up before a meeting with someone, and the
   idea of handing them a task you often do together. On desktop the brain is where
   memory is kept: every change is saved on the device first and reaches the brain
   as soon as it answers. The web build keeps its memory on the device; with your
   own brain endpoint it also writes there once you say yes, and with no brain
   endpoint configured it makes no brain call. With no API key, only free-form
   parsing quality changes; nudges are fully templated and never need a model.
   Where memory lives, with the data flow: [ARCHITECTURE.md §2.5](ARCHITECTURE.md#25-where-memory-lives).

When in doubt, the review compass is
**[code_review_framework.md](code_review_framework.md) — Dimension 2
("Decision/Action Separation")**: decide, then act; never both in one place.

---

## 7. Secrets never leave the device

MEW holds three on-device secrets — `anthropicKey`, `openaiKey`, `brainToken`.
They live in IndexedDB (browser) or SQLite (desktop) and must not escape through
any exit a backup, a log line, or a crash report can reach:

- **Backups carry zero keys.** `exportJson` runs every settings object through
  `stripSecrets` (`app/src/adapters/storage-port.ts`) — the one source of truth
  for what counts as a secret, shared by both storage vehicles. A backup file
  can travel (downloads, cloud drives, a synced Documents folder); a restore
  re-enters this device's keys in Settings.
- **No key is ever logged or thrown.** Do not pass a secret field — or a whole
  `settings` object that still holds one — to `console.*` or into a thrown
  `Error`. Log the *state* of a key ("no key set"), never its value. Per the
  [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html),
  credentials never belong in logs.
- **The UI masks.** Key fields are `type="password"`; resting readouts show
  `••••••••` + the last 4 chars, never the raw value.
- **A new secret field?** Add it to `SECRET_SETTING_KEYS` in the same change.
  An OAuth *client id* (e.g. `googleClientId`) is a public identifier, not a
  secret, and is intentionally excluded.

This isn't only a convention: the audit at
`app/src/adapters/__tests__/key-audit.test.ts` enforces all four points and
fails CI the day a leak is reintroduced. If it flags your change, the leak is
real — fix the source, not the test.

---

## 8. Claiming work

MEW runs a lightweight dev loop on top of GitHub Issues:

- **Issues labeled `dev:queued` are claimable** — they have a full spec,
  acceptance criteria, and architecture placement.
- **`/dev-plan`** is the entry point for *new* work: it turns a feature request
  into a fully-specified, claimable `[dev]` issue (or, with no arguments, sweeps
  the queue).
- **`/dev-code`** claims a queued issue and builds it in an isolated worktree
  against the gates above, then opens a PR.
- **`/dev-review`** is the audit gate: it reviews a PR against the code review
  framework and the product laws before merge.

A `#NNN` in this repo's older prose (CHANGELOG sections below `[2026.9.0]`, and some code comments)
is a `mew-archive` number from before the migration — **not** this repo's issue of that number, which
in most cases now exists and is about something else. The archive is private, so the link answers
404 unless you are a maintainer: that 404 is the expected answer, not a broken doc. Read such a
citation as provenance you cannot follow rather than as a pointer into this repo. (A bare `#N` in
`ARCHITECTURE.md` is an internal index — an acceptance criterion or a nudge — and not a citation at
all.)

Picking up your first change? Start from a `dev:queued` issue (look for
`good first issue` too), or run `/dev-plan` to propose something new.

---

## 9. Shipping

- **`main` is protected.** You cannot push to it directly.
- Open a PR against `main`. It needs **1 approval** and all gates green.
- Merges land via **admin merge from CI** once review and checks pass.

Keep PRs focused — one issue, one collision-group — and write the body so a
reviewer can see *what changed* and *which gates you ran*. Reference the issue
with `Closes #NNN`.

---

## Getting help

- **GitHub Issues** — feature requests and bug reports. New work starts here
  (or via `/dev-plan`).
- **Discussions** — open-ended questions and design talk (once enabled).
- **Code-review comments** — in-line feedback on your PR is the fastest way to
  resolve specifics during review.

Welcome aboard. Keep it calm, keep it kind, keep it green.
