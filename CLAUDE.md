# econgame

A single-player, sandbox **central-banking simulator**. You run the central bank of a
procedurally-generated country in a small procedural world: read the charts each quarter,
form a thesis, pull monetary-policy levers, advance time, and watch decades of macro
dynamics play out. Think "Football Manager for a Fed chair." There is no score, no win
condition, and no game-over — being un-reappointed is a soft narrative beat, not a loss.

Pure TypeScript + React + Vite SPA, runs entirely in the browser. The simulation is a set
of pure functions in `src/sim/`; the UI is React in `src/ui/`.

---

## What this project values (read this before changing the sim)

1. **A realistic simulator first, a game second.** The fun is in pressing buttons and
   moving sliders to optimize charts that behave like a real economy would. We are *not*
   building a gamified product — no arbitrary challenges, no unrealistic bonuses, no
   leaderboards, no "+50% GDP for completing a quest." When a mechanic could go the
   gamey way or the realistic way, choose realistic.

2. **Plausible macro dynamics are the yardstick.** Changes should make trajectories look
   *more* like how a real economy behaves (Phillips-curve trade-offs, transmission lags,
   business cycles, credibility-anchored expectations, FX feedback), not less. When you're
   unsure whether something is realistic, lean on your own macro knowledge for the common
   cases; for anything you're genuinely unsure of, it's worth doing real research rather
   than guessing. It doesn't need to be textbook-precise — "directionally right with the
   right lags and orders of magnitude" is the bar.

3. **It's a hobby project, vibe-coded.** Andreas is not attached to any specific mechanic
   and doesn't care about commit history or process ceremony. Don't preserve a mechanic
   just because it exists; do preserve the *feel* of a believable economy. Optimize for a
   fun, detailed, realistic sim.

---

## Who you're working with, and how to talk about the game

Andreas enjoys tycoon/simulation/stats games but is **not a macroeconomics expert** (no
formal background). So:

- **Explain mechanisms freely.** When he asks what a lever or term does, explain it fully
  in plain English — the mechanism, the direction of effect, and the trade-offs. Example:
  "Raising the housing LTV cap lets people borrow more against their homes, which can
  stimulate the housing market but raises default risk in a downturn." Teaching the macro
  is part of the point — he's also using this to *learn*.

- **Use qualitative magnitudes, not exact in-game numbers.** Words like *slight*, *modest*,
  *significant*, *somewhat* are great. But **don't hand him a cheat-sheet** of the precise
  parameters a lever touches or the exact numeric outcome of pressing a button, and don't
  hand him an "optimal strategy." Knowing the game's exact internals kills the immersion —
  it should feel like reacting to a real economy, not executing a known formula.

- **This is a conversational rule, not a code rule.** It governs how you *explain gameplay*
  to Andreas. It does **not** restrict technical work: `src/sim/config.ts`, calibration,
  tests, and `docs/ARCHITECTURE.md` all contain exact numbers, and that's correct — those
  are for understanding and changing the code, not gameplay spoilers. You have latitude to
  tune numbers as part of dev work; just don't turn a gameplay explanation into a parameter
  dump.

---

## How to work in this repo

- **Big features → plan first.** For anything substantial (a new subsystem, a reworked
  model), sketch the approach before diving in. For small tuning/bugfixes, just do it.
- **You own the numbers.** Andreas deliberately stays out of the exact parameter values to
  protect immersion. Tune `config.ts` and calibration with reasonable autonomy; explain
  your *reasoning* and the *qualitative* effect rather than asking him to bless specific
  constants.
- **Verify behavior, don't just trust the diff.** See "Verification" below. A sim change
  isn't done until you've confirmed the trajectories still look sane.
- **Match the surrounding code.** The sim modules are heavily commented with the *why*
  behind each mechanism and every `× DT` weekly-scaling. Keep that density — these comments
  are load-bearing context.
- **Prefer strict types over generic ones.** Andreas explicitly wants this: reach for the most
  *specific* type the domain allows, not the loosest one that compiles. Strict types are
  load-bearing documentation — they tell the next reader (a human, *or an AI worker skimming the
  file cold*) exactly which values are legal, catch typos at compile time, and turn a missing case
  into a build error. Helping future Claude Code workers understand the code at a glance is an
  explicit goal here, not just a nicety. Concretely:
  - **Literal unions over bare `string`** when a value is drawn from a fixed, known domain —
    archetype ids, event-template ids, sector ids, nation ids, lever/decision keys, UI tab keys,
    tone/relevance tags. Define the union *once* at the source of truth
    (e.g. `type ArchetypeId = "advancedServices" | "energyExporter" | …`), import it, and type the
    maps/records/catalog against it (`Record<ArchetypeId, …>`, `Partial<Record<…>>` for sparse) —
    never `Record<string, …>`. This makes a missing case a build error and documents the domain.
  - **No `any`.** Prefer a precise interface/union, or `unknown` + a narrowing guard, or a generic.
    An `any` (explicit or implicit) erases exactly the context a reader needs.
  - **Numeric/literal unions** where a number or flag has a small fixed domain and naming the
    members aids clarity.
  - **Narrow over widen.** Don't fall back to `string`/`number`/`any` when a tighter type fits;
    don't loosen a type just to silence one call site — fix the call site.
  Define unions at the source of truth and import them; don't redeclare the same domain in two
  places.
- **No privileged "home" type.** Model the world symmetrically — the home nation is just one of
  the N archetypes/nations, not a special `"default"` case. Any nation can become the player's
  (a future nation-picker), so don't special-case home in identity, types, or tables.

### Run & test

```
make start      # dev server (vite) — http://localhost:5173
make test       # vitest run (sim unit tests + scenario harness)
make typecheck  # tsc -b --noEmit
make build      # production build
```

(`make` with no target lists everything. Underlying scripts live in `package.json`.)

### Verification (how to check a sim change without Andreas in the loop)

Three tiers, cheapest first:

1. **Unit + scenario tests** (`make test`). `src/sim/step.test.ts` asserts the core
   relationships (rate hike → lagged negative output gap, QE compresses term premium,
   determinism, etc.). `src/sim/scenarios.test.ts` is a **harness that prints multi-decade
   trajectory tables** to the console for eyeballing — run it with
   `npx vitest run src/sim/scenarios.test.ts --reporter=verbose` and read the output.
2. **Headless trajectory dumps** (`src/sim/*.measure.test.ts`). For "does a 30-year run look
   realistic?" step the sim from a seed over multi-decade horizons and print/inspect the key
   series — the way to catch "the charts look wrong and nobody noticed." This pattern *is* built:
   the `*.measure.test.ts` family (extreme-policy, recessionary-bias, spiral-sweep, foreign-nations,
   phase9-content, trait-stability) does exactly this. They're print-only diagnostics, not pass/fail
   gates — run with `--reporter=verbose`. See `docs/ARCHITECTURE.md` → Verification for what each
   covers and the high-seed env-var knobs.
3. **Playwright (drive the real app).** The Zustand store is exposed at `window.__store`, so
   Playwright can read **exact sim state** out of a running game (not just eyeball canvas
   charts). Good for verifying UI/interaction ("does moving the LTV slider actually change
   the sim?"). Note charts are ECharts *canvas* — screenshots show shape, not numbers; read
   values via `window.__store` instead.

---

## Architecture in brief

- **Time:** the engine ticks **weekly** (`src/sim/time.ts`, `WEEKS_PER_QUARTER = 13`,
  `DT = 1/13`). The **player decides quarterly** — decisions are held constant across the 13
  weekly ticks, and official stats are released at quarter boundaries (lagged + noisy vs.
  the true state). Most config coefficients are expressed per-quarter and scaled to weekly
  via `DT` / the helpers in `time.ts` — respect this when adding terms.
- **Pure step function:** `step(prev, decisions, rng, config, mods) -> { state, events }`
  in `src/sim/step.ts` is the heart. No React, no globals; deterministic given inputs.
- **Seeded determinism:** all randomness comes from a single seeded PRNG
  (`mulberry32`, `src/sim/rng.ts`). Same seed + same decisions → identical run. Save/load
  relies on this. Never introduce `Math.random()` / `Date.now()` into the sim.
- **10-year warmup:** every run pre-simulates 40 quarters under a procedural "founder" chair
  (a Taylor rule) so the player joins with ~10 years of populated history. **Runs always
  have ≥10y of history at game start** — YoY stats never need a "from start" fallback.
- **Config-driven:** all tunables live in `src/sim/config.ts` (`DEFAULT_CONFIG`). Avoid
  burying magic numbers in modules.
- **State on `window.__store`** in the browser for inspection/automation.

For the full as-built model — the step pipeline, what's genuinely simulated vs. stubbed,
calibration philosophy, invariants, and known weak spots — see **`docs/ARCHITECTURE.md`**.
Before editing the sim, scan its **"Invariants you must not break"** checklist — those rules
(RNG discipline, `× DT` scaling, frozen prev-frame reads, the spiral-stability gate) fail
*silently* if broken.

## The docs

- **`docs/ARCHITECTURE.md`** — the simulation model as actually built. Start here for sim work.
- **`POLICY.md`** — player-facing guide to the policy levers (plain-English, qualitative).
- **`planning/credibility-expansion.md`** *(gitignored)* — forward plan for the credibility &
  forward-guidance system (legibility, reputation-as-track-record, crisis→credibility,
  guidance honesty/anti-farming, optional two-sided split). The shipped pieces (two-horizon
  expectations, the rate-path MVP) are as-built in `docs/ARCHITECTURE.md`.

(The recessionary-bias refinements no longer have a standalone plan doc — the core fixes
shipped and are as-built in `docs/ARCHITECTURE.md` → "Known weak spots"; the before/after gate
for that near-unstable cluster is `src/sim/recessionary-bias.measure.test.ts`.)

The foreign peers used to be a thin mean-field stub; that's no longer true. The
**foreign-nations rework** (done 2026-06) made the 5 peers **full home-parity economies** —
each runs the same `stepCountry` engine as home (real sectors, household tiers, markets,
procedural governors), coupled by multilateral trade/FX/commodity contagion, with a read-only
nation-POV UI. The **events-system overhaul** (done 2026-06) then made events symmetric and
per-nation on top of that. The **Phase 9 content sprint** (done 2026-06) then grew the event
catalog **17 → 39 templates** (22 new — commodity boom / oil glut / bumper harvest two-sided
commodity, a strike family, trade deal, external demand slump, FDI gigafactory & data-centre,
sporting event, migration / brain-drain, rent shock, wage settlement, etc.), each archetype-
flavoured via affinities, net-negative-leaning by design. The **originate-at-any-nation**
refinement (done 2026-06) then made the world layer symmetric too: any nation can host an
international/global event (affinity-weighted owner draw), home can be a war belligerent or
counterparty, global market triggers broadcast to every nation, and the net-negative event drag
on equities is recentred by `equityEventDragOffset` (measured via
`equity-returns.measure.test.ts`). See `docs/ARCHITECTURE.md` (→ "World events"). Remaining
tail: a full as-built rewrite of the ARCHITECTURE.md peer section.

## Other notes

Backwards compatibility is not important. We started working with backwards compatibility initially, but it's no longer important. It's a hobby project in development and I have no problem starting over with a new save. So if you're making code changes that require additional code to be backwards compatible, just make a breaking change instead.
