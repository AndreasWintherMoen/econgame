# econgame — Roadmap

Phased build plan. Each phase aims to leave the project in a playable, testable state — no dead branches sitting half-finished.

The model spec in `MODEL.md` is the destination. We get there incrementally; earlier phases use simpler stand-ins for things later phases will flesh out.

## Phase 0 — Scaffolding

Goal: keystrokes-to-running app. Boring infrastructure only.

- npm + Vite + React + TS strict (pnpm originally specified; switched to npm because pnpm wasn't installed and a personal project doesn't need workspace features).
- ECharts + Zustand + idb-keyval + a seeded PRNG installed.
- Vitest set up with one passing test.
- Project layout:
  ```
  src/
    sim/         pure simulation modules
    ui/          React components, organized by tab
    state/       Zustand stores, save/load
    charts/      ECharts wrapper components
    data/        config / calibration constants
    types/       shared TS types
  docs/          (already exists)
  ```
- One trivial App that renders "econgame" and a single chart of fake data, just to prove the pipeline.

## Phase 1 — Closed-economy macro core

Goal: a single-country quarterly tick with a working Phillips/IS/Taylor loop and the federal funds rate as the only player tool.

- WorldState v0: macro variables only (no sectors, no banks, no foreign).
- `step` function with phases 1, 4 (aggregate-only), 6, 8 from MODEL.md. Skip banking, foreign, markets details.
- Phillips curve, output gap, Okun, simple short-rate-only "yield curve".
- Player tool: federal funds rate. Just a number input + "next quarter" button.
- Lagged + noisy CPI, GDP, unemployment publishing.
- One-screen dashboard with rate-path graph, inflation-vs-target, unemployment.
- Seed from URL query string for reproducibility.
- Calibration tests: 100bp hike → expected response on output gap + inflation over the next 8 quarters (impulse-response unit tests).

**Exit criteria:** can play a 60-quarter run, see business cycles emerge, hit the inflation target most of the time with reasonable rate moves.

## Phase 2 — Dashboard UI shell

Goal: the tabbed dashboard structure from DESIGN.md, even if most tabs are mostly empty.

- Top bar with KPIs.
- Tabs: Dashboard, History, News & events. Other tabs added as their content lands.
- ECharts wrapper with consistent theming (dark, dense).
- Time-series store (history) wired up.
- Save/load with multiple slots in IndexedDB; autosave each quarter.
- Run-setup screen: name your country, name your chair, confirm seed.

**Exit criteria:** UI feels like a tool, not a prototype. Saving and reloading a run is reliable.

## Phase 3 — Full monetary toolset (closed economy)

Goal: all monetary tools in place against the simple closed-economy macro core.

- Discount rate (affects bank funding stand-in cost).
- Reserve requirements (scales credit-creation stand-in).
- Open market operations (QE/QT) with central-bank balance sheet.
- Public forecast / forward guidance with credibility dynamics.
- Yield curve (short + long rates with term premium responding to QE).
- Markets tab with yield curve + simple equity index.

Banks still abstracted as a single representative bank for now.

**Exit criteria:** all baseline FRS-style tools work; forward-guidance credibility loop is fun.

## Phase 4 — Multi-sector model

Goal: introduce the ~10-sector decomposition with sectoral output, employment, prices, leverage.

- Sectoral state per MODEL.md.
- Aggregate variables (GDP, CPI, employment) become weighted rollups of sector states.
- Sectors react asymmetrically to rates (rate-sensitive: housing/durables; less so: services/healthcare).
- Sectors tab with sectoral table + heatmap of stress.
- Macroprudential tools (LTV cap, capital-ratio target) wired to specific sectors.

**Exit criteria:** sectoral graphs tell the story of a cycle. A housing-targeted LTV cap visibly slows housing without smashing the broader economy.

## Phase 5 — Banking system & contagion

Goal: replace the representative bank with named banks and balance-sheet dynamics.

- 10–20 procedurally generated banks per MODEL.md.
- Bank step: lending, NIM, capital, distress, default.
- Sparse interbank exposure graph + contagion.
- Emergency liquidity facilities tool wired to bank distress.
- Banking tab with named-bank table, balance sheets, distress flags, exposure graph.
- Sectoral leverage feeds bank stress.

**Exit criteria:** an emergent banking crisis is reachable and survivable; emergency facilities have a meaningful role.

## Phase 6 — Foreign peers, FX, open economy

Goal: the world.

- 3–5 procedurally generated peer countries + ROW aggregate.
- Each peer has slim macro state and Taylor-rule reaction function.
- Trade flows with home (net exports as part of IS).
- Capital flows; FX market; UIP-ish drift.
- FX intervention tool wired up.
- Foreign tab.
- Markets tab gets FX section.

**Exit criteria:** a foreign rate divergence visibly moves home FX, capital flows, and net exports.

## Phase 7 — Heterogeneous households

Goal: ~5 income tiers with asymmetric rate impacts.

- Tier-level income, debt, debt service, default rate.
- Rate hikes hit high-LTV tiers harder; cuts help.
- Sectoral consumption mix per tier.
- A household / inequality view (probably folded into Sectors or a new sub-tab).

**Exit criteria:** the inequality channel of monetary policy is visible in the data.

## Phase 8 — Reappointment & chairman persona

Goal: career arc layered on top of the continuing simulation.

- Chairman state (name, term start/end, performance stats).
- Term-end appointment decision: probability based on mandate proximity, credibility, recent crises, political pressure.
- Procedural successor generation.
- "About chairman" tab with career stats and predecessors.

**Exit criteria:** running 30+ years, you've seen at least one chairman transition, and the legacy stats feel meaningful.

## Phase 9 — Polish

Catch-all final pass:

- Calibration sweep — verify shock frequencies, recession depths, banking-crisis frequency match the targets in MODEL.md.
- Snapshot tests for end-to-end reproducibility from seed.
- Real-time vs. revised series view in History tab.
- Performance pass (move sim to Web Worker if needed; profile).
- UX pass: keyboard shortcuts, chart brushing, tooltips.
- Anything obviously missing from `DESIGN.md`.

## What's deferred indefinitely

Per `DESIGN.md` non-goals: multiplayer, mobile, fiscal as a player tool, sub-quarter time, in-app modding, localization. These are not in any phase.

## How phases relate

Phases 1–3 are sequential; each builds the foundation for the next.

Phases 4 (sectors), 5 (banks), 6 (foreign), 7 (households) are largely independent extensions on top of the core. Recommended order is 4 → 5 → 6 → 7 because banking is more interesting once sectors exist, and foreign is more interesting once domestic dynamics are rich.

Phase 8 (reappointment) is independent of phases 4–7 and could ship anytime after Phase 2.

Phase 9 (polish) is the final pass.
