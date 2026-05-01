# econgame — Design

## Vision

A personal, replayable, sandbox-style central-banking simulation. The player runs the central bank of a procedurally-generated country in a procedurally-generated world. Each quarter, they read the data, weigh the tradeoffs, and pull policy levers. Decisions ripple out through sectors, banks, foreign markets, and inflation/employment over decades. Crises emerge — they are not pre-scripted to a year.

The point is not to win. The point is to read graphs, form a thesis, set a policy path, and then watch the data come in and see if you were right. Like Football Manager for a Fed chair.

## Inspirations and how this differs

Inspired by **Federal Reserve Simulator** (Steam), and an older browser game in the same lineage. Differences from FRS:

| Aspect | FRS (Steam) | econgame |
|---|---|---|
| Setting | Real-world US, historical | Procedural fictional country in a procedural world |
| Events | Scripted to historical dates (1929, WW2, 2008…) | Stochastic shocks layered on emergent dynamics |
| Tools available over time | Unlock by historical era | All tools available from the start |
| Run length | Era-bounded scenarios | Decades-long campaign across multiple chair terms |
| Foreign world | Implicit | Explicit lightweight peer simulation |
| Failure | Lose conditions tied to scenario | No game over; soft "not reappointed" cycle only |

## Core gameplay loop

1. Quarter starts. New official statistics (CPI, GDP advance estimate, unemployment, sectoral indicators) arrive — **lagged and noisy**, sometimes revising prior quarters.
2. News & events feed updates: domestic events, foreign central bank moves, market reactions to your last announcements, occasional exogenous shocks.
3. Player reviews dashboard tabs and graphs.
4. Player adjusts policy tools (rate moves, OMO, forward guidance, etc.).
5. Player advances the quarter. Simulation runs one tick: agents, sectors, banks, foreign peers all step forward; markets price in your decisions; new statistics will be released next quarter.
6. Repeat. Periodic reappointment decisions punctuate the campaign (see "Reappointment").

## World structure

- **Player country:** one procedurally generated country. Parameters rolled at run start: economic size, sector mix, demographic distribution, banking system size, openness to trade, FX regime (assume floating for v1), credibility, starting cycle phase.
- **Foreign world:** 3–5 lightweight peer countries plus a "rest of world" aggregate. Each peer has aggregate state (GDP, inflation, policy rate, currency) and a simple central-bank reaction function (Taylor-rule-ish). They interact with the player via trade flows, capital flows, and FX.
- **Time:** quarterly tick. ~120 quarters in a 30-year campaign. No real-time or sub-quarter mechanics in v1.

## Player role: chairman with a tenure

The player is a named central-bank chair. The mandate is a dual mandate: an inflation target and a (soft) employment target, configurable at run start, defaulted to 2% CPI and full employment.

**Reappointment cycle:**
- Term length is configurable (default 5 years / 20 quarters).
- At end of term, an appointment decision happens. Decision is influenced by recent macro performance vs. mandate, credibility, and political pressure.
- If reappointed: continue as same chair, accruing a longer legacy.
- If not reappointed: a new procedurally-named chair takes over. **The simulation continues** — this is a soft-fail and a narrative beat, not a game over. The country and the player's own play session continue uninterrupted.
- Career stats are tracked per chair (e.g. average inflation deviation, recessions during tenure, banking failures during tenure).

This gives the sandbox a personal arc layered on a continuing world — the same pleasure as a Football Manager career across multiple clubs.

## Player tools (monetary policy only)

All tools are available from quarter 1; no historical unlock gate.

**Baseline (FRS parity):**
1. **Federal funds rate** — overnight policy rate target. Primary lever.
2. **Discount rate** — rate banks pay to borrow directly from the central bank.
3. **Open market operations (QE / QT)** — asset purchases/sales; expand or contract the central-bank balance sheet.
4. **Public forecast / forward guidance** — announce intended future rate path. Hits build credibility, misses cost it.

**Extras enabled:**
5. **Reserve requirements** — fraction of deposits banks must hold; tunes credit-creation capacity.
6. **Macroprudential tools** — LTV caps and capital ratios, targetable per sector (notably housing).
7. **FX intervention** — buy/sell foreign currency to push the exchange rate.
8. **Emergency liquidity facilities** — crisis-only backstops, special lending programs.

## UI shape: tabbed dashboard

A primary dashboard plus deep-dive tabs. Information density is the design priority. Charts are first-class citizens (ECharts).

**Top bar (always visible):** date (quarter/year), chairman name, term info, global KPIs (CPI, unemployment, GDP growth, policy rate, market index, credibility, mandate proximity score).

**Tabs:**
- **Dashboard** — top-line KPIs, monetary policy tool panels, news/events feed, key graphs (rate path, inflation+target, unemployment+natural, output gap).
- **Markets** — yield curve, equity index, bond spreads, FX rates, commodity prices.
- **Sectors** — per-sector output, employment, price level, leverage, credit growth. Sectoral heatmap of stress.
- **Banking** — named-bank table with balance sheets, capital ratios, loan books, distress flags. Interbank exposure graph.
- **Foreign** — peer country table (rate, inflation, GDP, currency), trade balances, capital flows, FX history.
- **History** — full time series of every published statistic, including revisions vs. real-time series.
- **News & events** — chronological log of all events, decisions, announcements.
- **About chairman** — your career arc, prior chairs, legacy stats.

## Data realism: lagged and noisy

Simulation tracks **truth**. Player sees **published official statistics**, which differ from truth by:
- **Release lag:** e.g. CPI for quarter Q is released at start of Q+1. GDP releases as advance/second/final estimates over Q+1, Q+2, Q+3.
- **Noise:** initial estimates have measurement error; later releases are more accurate.
- **Revisions:** later estimates revise earlier ones. The History tab shows real-time vs. revised series so you can see when you were flying blind.

Markets and the simulation engine internally use truth; the player's dashboard uses what's been published. This drives the "I made the right call given what I knew" feeling.

## Sandbox framing

No score. No win condition. Reappointment is the only soft-fail and it doesn't end the run. The implicit goals are emergent: keep mandate variables near target, manage credibility, survive crises gracefully, leave a legacy.

Difficulty / shock intensity is **fixed** at a single tuned setting in v1. Calibration is a development task, not a player-facing slider.

## Tech stack

**Frontend & sim:** TypeScript + React + Vite. Single-page app, runs entirely in the browser (no backend). Sim engine is plain TS modules running on the main thread initially; can be moved to a Web Worker later if quarter ticks get heavy.

**Charts:** Apache ECharts (primary). Reasoning: dense, supports many series, good zooming/brushing, well documented, performs well with 100+ quarters of data. Plotly-react is the fallback if a specific chart type is awkward in ECharts.

**State:** Zustand for app/UI state. Sim state lives in pure TS modules with explicit `step(state, decisions, rng) -> state` semantics — no React in the sim layer.

**Randomness:** seeded PRNG (e.g. seedrandom or a custom mulberry32) so runs are reproducible and save/load is deterministic.

**Persistence:** save state serialized to JSON and stored in IndexedDB (via `idb-keyval` or similar). Multi-slot saves and autosave per quarter.

**Testing:** Vitest for unit tests of the sim. Sim modules are pure functions, easy to test. Snapshot tests for end-to-end scenario reproducibility.

**Tooling:** pnpm, Biome (or ESLint + Prettier), strict TS. No CI for now (personal project).

## Out of scope (v1, possibly forever)

- Multiplayer.
- Real-money / leaderboard / online features.
- Asset/animation polish — UI is dashboards, not skeuomorphism.
- Localization (English only).
- Mobile-first responsive layout (desktop only).
- Fiscal policy as a player tool (treated as exogenous).
- Sub-quarter time scales.
- Modding / scenario editor in-app (tweak via code).
