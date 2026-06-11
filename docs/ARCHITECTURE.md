# econgame — Architecture (as built)

This describes the simulation **as it actually exists today**, for a future Claude Code
session that needs to understand or change it. It is intentionally honest about what's
real, what's a stub, and what's still rough. When code and this doc disagree, the code
wins — fix the doc.

For the project's *values and working style*, see `CLAUDE.md`. For the player-facing lever
guide, see `POLICY.md`.

---

## Where to look for X (orientation map)

A symptom/topic → file index for the cold-start hunt. When code and a row disagree, the
code wins — fix the row. Section names in the right column point elsewhere in this doc.

| If you're chasing… | Open… |
|---|---|
| **A lever "does nothing"** | Its default in `config.ts` (e.g. `defaultDiscountSpread`, `defaultHouseholdDtiCap`, `structuralReserveRatio`) → where it's *applied*: the housing-LTV and capital-ratio levers both flow through `macroprudentialModifier` in `step.ts` (`macropruModifier = macroprudentialModifier(…)`), but only the LTV leg is gated by the per-sector `housingLtvAffected` flag in `sectors.ts` — the capital-ratio leg (`capAdj`) scales credit in *every* sector; the DTI cap gates the positive credit impulse in `households.ts` (`stepTiers`, via `dtiCap`/`dtiCapGateBand`) → and the **UI bridge** in `store.ts` (`PendingDecisions`, `pendingFromMacro`, `buildDecisionsFromPending`, `INITIAL_PENDING`). A new lever is a *five-site* change — see "The state & UI layer". |
| **FX / currency looks wrong** | `peerStep.ts`: `stepFx` (bilateral-vs-home cross-rate update + PPP `fxAnchor` reversion) and `computeNationTrade` (multilateral effective index + net-export drag off a frozen prev-frame). Home FX intervention is routed in `step.ts` (the "3c. FX intervention + trade-weighted FX index" block). See "Player tools → FX intervention" and "Trade / FX coupling". |
| **Credibility / inflation expectations** | `step.ts` pipeline steps 11 (two-horizon expectations: `inflationExpected` anchor + `inflationExpectedShort`, with `expectationsAnchorFloor`) and 12 (credibility incl. `warrantedRate` policy-error erosion). Market-side signals — `inflationRiskPremium`, `breakeven` — in `markets.ts`. See "Known weak spots → Credibility & expectations". |
| **A new event / chaining / archetype affinity** | `events.ts`: the `EventTemplateId` catalog + `EVENT_TEMPLATES`, `aggregateCountryEffects`, `relevanceOf`/`nationEventLog`. Chain successors are spawned in `step.ts` (`maxChainDepth`, the `"chain:"+ownerId` sub-stream). See "What's genuinely simulated → World events". |
| **The chair / traits / the confirmation vote** | `traits.ts` (`ChairTraitId` catalog + `ChairModifierEffects` + `combineModifiers`), `election.ts` (the pure `beginElection`/`castConfirmationVote`/`confirmReappointment`/`installChallenger` state machine), `chairmen.ts` (records/tenure). Peer governors reuse all of it via `governors.ts`. See "What's genuinely simulated → Chairmen, traits…". |
| **The quarter loop / save / observer mode** | `store.ts`: `nextQuarter` (animated 13-tick loop + `animationToken` guard), `skipAnimation` (reuses the snapshotted `activeDecisions`), `viewedCountryId` + `useViewed.ts` (nation-POV read-only swap to a synthetic run), the four election action wrappers (`standForConfirmation`/`stepAside`/`pickCard`/`acknowledgeDefeat`). Serialization in `persistence.ts` (`SCHEMA_VERSION`). See "The state & UI layer". |
| **"Is a run realistic?" (decades-long trajectories)** | The `*.measure.test.ts` harnesses — print-only diagnostics, run `--reporter=verbose`: `recessionary-bias` (spiral/drift), `extreme-policy`, `spiral-sweep` (`SWEEP_SEEDS=1000` gate), `phase9-content` (`MEAS_SEEDS=40 MEAS_YEARS=150`), `foreign-nations`, `trait-stability`, `equity-returns` (per-nation equity CAGR vs drift). See "Verification → Measurement harnesses". |
| **Tuning a number** | `config.ts` first (global `SimConfig`/`DEFAULT_CONFIG` "physics"). But per-*nation* statics live on `NationProfile` (`types.ts`), per-*sector* in `SectorParams` (`sectors.ts`), per-*tier* in `TierParams` (`households.ts`), and the CB reaction function in `CentralBankParams` (`founder.ts`). See "Calibration philosophy" and "Config & type navigation". |
| **The rules before editing the sim** | "Invariants you must not break" — the per-tick RNG discipline, `× DT` weekly scaling, frozen prev-frame cross-nation reads, `noiseRng`-not-`rng` for releases, soft-limiters, and the spiral-stability gate. Read it before touching `step.ts` steps 6–8/11–12. |

---

## The shape of it

- **Frontend & sim:** TypeScript + React + Vite SPA, browser-only, no backend.
- **Sim** lives in `src/sim/` as pure functions. **UI** in `src/ui/`. **App/UI state** in
  `src/state/` (Zustand store + IndexedDB persistence). **Charts** wrap ECharts in
  `src/charts/`.
- The simulation never imports React. The UI reads sim state; the sim knows nothing about
  the UI.

### Time: weekly engine, quarterly decisions

The engine ticks **weekly** — `src/sim/time.ts` defines `WEEKS_PER_QUARTER = 13` and
`DT = 1/13`. But the **player acts quarterly**: a quarter is 13 weekly `step()` calls under
constant decisions, then end-of-quarter housekeeping (publish the quarter-end stats incl.
GDP, reappointment check, record decisions).

Stat **releases**, though, are ~monthly: CPI and unemployment print three times a quarter
(`isMonthlyReleaseWeek`, at week-offsets 4 and 9 plus the quarter-end boundary), mirroring
real release calendars. GDP growth is published quarterly (trailing-1y / YoY real GDP
growth — the same horizon as its sectoral decomposition, so the headline and the sector
breakdown line up), so it rides only the quarter-end release — hence
`PublishedStats.gdpGrowth` is optional. Per-income-tier **household figures** also ride every monthly release: default
rate (a noisy level) and trailing-1y real income/consumption growth (`tierDefaultRates`,
`tierIncomeYoY`, `tierConsumptionYoY` — the growth ones absent in the first warmup year,
before a year-ago state exists). Per-sector **GDP-growth contributions**
(`sectorGdpContributions`) are a decomposition of GDP, so they ride only the quarter-end
release (same year-ago requirement as the growth figures). Measurement noise is drawn from a dedicated
`RunState.noiseRng`, separate from the economy's `rng`, so publication frequency never
perturbs the underlying trajectory: a given seed yields the identical economy whether stats
are published monthly, quarterly, or never. Yields and the equity index are *not* released —
they're continuously-traded market data, read live from the true state.

This weekly/quarterly split is fundamental and easy to trip over:

- Most coefficients in `config.ts` are written **per-quarter** and scaled to weekly inside
  `step`/`stepCountry` via `× DT` (flows), `arPersistWeekly` / `arSigmaWeekly` (AR(1) states),
  `partialAlphaWeekly` (partial-adjustment speeds), or `noiseSigmaWeekly` (i.i.d. noise).
  **When you add a term, scale it the same way** or 13 weekly applications will be ~13×
  too strong.
- Some things only happen on quarter boundaries (`isQuarterStart` / `firstTickOfQuarter`):
  peer central banks re-set their rate, decision-change events are logged, guidance is
  announced/superseded, peer history buffers roll forward.

### 10-year warmup

`startNewRun` (`src/state/store.ts`) pre-simulates **40 quarters (10 years)** under a
procedurally-generated "founder" chair driven by a Taylor rule (`founderTaylorDecisions`),
then hands over to the player. So **every run starts with ≥10 years of populated history**
— charts and YoY stats are never empty at game start, and never need an "annualize from
start" fallback. The founder reads the *true* macro state (no release lag), since it's not
a player.

### Determinism

All randomness flows from a single seeded PRNG (`mulberry32`, `src/sim/rng.ts`) threaded
through `step`. Same seed + same decisions ⇒ identical trajectory. Save/load and the
determinism test depend on this. **Never** use `Math.random()` or `Date.now()` inside the
sim. (The store uses `Math.random()` only to pick a *fresh seed* for a new run — that's
outside the deterministic core.)

---

## Invariants you must not break

These are the load-bearing rules that, when violated, fail **silently** — no compile error, usually no failing test — and corrupt determinism, save-compat, peer-order-independence, or calibration. Scan this before editing the step pipeline. (When code and this doc disagree, the code wins — fix the doc.)

1. **One master RNG draw per tick; everything else is a salted sub-stream.** `step` draws exactly one entropy value from the master `rng` per tick (`tickEntropy = nextU32(rng)`, `step.ts:1217`), then derives every per-scope stream from it via `subStream(tickEntropy, salt)` (`rng.ts:55-60`): the world stream (`WORLD_SALT`), home's economy (`HOME_SALT`), one per peer (salted by `hashStringToU32(id)`), and per-nation event streams (`"evt:"+id`, `"chain:"+ownerId`). The master therefore advances by **one** draw regardless of how much any sub-stream consumes (`step.ts:1210-1219`). **Adding a stray `rng.next()` / `nextU32(rng)` in the tick body shifts every downstream draw and breaks determinism + save-compat.** New randomness goes through a `subStream`, never the master.

2. **Within a sub-stream the draw ORDER is fixed — append, never splice.** A sub-stream is reproducible only if its draw *sequence* is preserved. In `stepCountry` the order is per-sector **demand-then-supply** across the sectors (`step.ts:529-538`, inside the `sectorParams.map`), *then* the markets draw (`computeMarkets`, `step.ts:893-897`). In `stepPeerNation` it is demand, supply, tpShock (`step.ts:1025-1038`), then `stepCountry`, then `stepFx` (`step.ts:1092`, `1104`). Inserting a new draw in the middle, or reordering two existing draws, yields a **different economy from the same seed** even though the master advanced identically. New draws go at the **END** of the relevant sub-stream's sequence. The determinism test (`step.test.ts:165`, `expect(a).toEqual(b)`) catches this — expect it to go red.

3. **Scale every per-quarter term to weekly, or it runs ~13× too strong.** The engine ticks weekly; config coefficients are per-quarter. A flow needs `× DT`; an AR(1) state needs `arPersistWeekly`/`arSigmaWeekly`; a partial-adjustment speed `partialAlphaWeekly`; i.i.d. noise `noiseSigmaWeekly` (`time.ts`). **Nothing compiles-checks or tests this** — an unscaled term simply applies 13× per quarter and silently over-drives the sim. When you add a term, scale it the same way the surrounding code does (`ARCHITECTURE.md:47-51`).

4. **Cross-nation reads use the FROZEN prev-tick frame.** Trade/FX coupling reads `prev` state, never this-tick peer state: `computeNationTrade(self, partners)` is RNG-free and reads partners' `outputGap`/`fxVsHome` off a frozen frame (`peerStep.ts:104-123`); `stepPeerNation` builds its partners from `prevWorld` + `prevWorld.peers` (`step.ts:1064-1068`) and feeds `stepFx` home's **prev** rate (`step.ts:1109`). The one-tick lag is what makes the N×N web acyclic and **peer-order-independent**. Reading this-tick peer state would create same-tick circularity and make the result depend on peer-map order.

5. **Measurement noise draws from `noiseRng`, never the economy `rng`.** Stat-release noise uses the dedicated `RunState.noiseRng` (`types.ts:457-462`), kept separate so publication frequency never perturbs the trajectory — a given seed yields the identical economy whether stats print monthly, quarterly, or never. Drawing release noise from `rng` silently breaks that invariant.

6. **Soft limiters for new bounded quantities; hard clamps only for true invariants.** Use `softClamp` / `softFloor` (`clamp.ts:18`, `46`) so charts approach extremes smoothly instead of slamming into flat absorbing lines. Reserve hard `Math.min`/`Math.max` for genuine invariants (credibility ∈ [0,1], non-negative indices, the `fxVsHome ∈ [0.2, 5.0]` clamp, `peerStep.ts:79`).

7. **Home steps LAST.** The world loop runs the event pre-pass, background shocks, and every peer (`step.ts:1449`), *then* routes home's FX intervention onto the resolved peers (`routedPeers`, `step.ts:1531-1541`) and only then computes home's trade and steps home through `stepCountry` (`step.ts:1549`, `1575`). Home's `computeNationTrade` reads the **already-resolved routed peers** non-circularly because home is last (`step.ts:1542-1549`). Moving home earlier would make it read stale or unrouted peers.

8. **Symmetric engine, asymmetric storage — `MacroState extends CountryEconomy`.** The same `stepCountry` engine advances every nation, but the storage is *not* a symmetric `nations[]` array. `MacroState extends CountryEconomy` (`types.ts:274`), so **home's economy IS the top level** — `state.policyRate` is home's rate, `state.outputGap` is home's gap, etc. The 5 peers live in `state.peers` as plain `CountryEconomy` (`types.ts:300`), and the world-global fields (`week`, `commodityShock`/`commodityCycle`, `levelShock`, `worldDemandGap`, `activeEvents`, `peers`) exist **only** on `MacroState`, never on a `CountryEconomy` — so a peer carries no world state and there is no recursion (`types.ts:156-162`, `275-302`). Do **not** "fix" this asymmetry to match the no-privileged-home *value* (which governs the engine, not the storage) — the entire UI/save layer reads `state.policyRate` and friends, and reshaping it into a `nations[]` array breaks all of it. The reconciliation: symmetric engine, home hoisted onto `MacroState`, peers in `state.peers`.

9. **AI central banks see TRUE state; the player sees released stats.** Both the warmup founder (`ARCHITECTURE.md:62-63`) and every peer governor read the true, no-lag macro state by design (`centralBankPolicy(prevPeer, …)`, `step.ts:1015-1021` — the comment flags released-stats parity as a *deferred* refinement, not an oversight). The player, by contrast, reads the noisy lagged releases (`publish.ts`). The known player-facing true-state leaks (the output-gap panel, the TopBar "true (analyst est.)" peek) are **accepted, not bugs** — don't route peer CBs through released stats, and don't re-litigate those UI leaks as if they were defects.

10. **The deflation-spiral stability gate.** The passive (fixed-rate) deflation spiral is **near-unstable by design** (a fixed rate *should* be unstable — Taylor principle). What actually caps it is **the anchor, not the soft clamps**: the `expectationsAnchorFloor` on the long expectations weight (`step.ts:734-750`) plus the credibility-scaled deflation floor on the short series (`step.ts:764-785`, which adds *no* new responsiveness to the spiral loop). The stress→spread `softClamp` is only a cushion. Therefore **any change to the IS / stress / expectations / credibility / anchor machinery MUST re-run the ≥1000-seed passive-floor sweep before *and* after** — a plausible-looking tweak can flip a stable economy into a tail-only cartoon spiral that `make test` never shows. The gate is `recessionary-bias.measure.test.ts` and `spiral-sweep.measure.test.ts` (run at `SWEEP_SEEDS=1000 … --reporter=verbose`; the default 250 seeds is deliberately too small to surface the tail, `spiral-sweep.measure.test.ts:47`).

---

## The step pipeline

`step(prev, decisions, rng, config = DEFAULT_CONFIG, mods = NEUTRAL_MODIFIERS)` in
`src/sim/step.ts` returns `{ state, events }`. The numbered list below is the **logical**
decomposition of one weekly tick, grouped by topic. The **actual call order is world-first**:
`step()` runs the events pre-pass, the background shocks, peer evolution, and home's FX-intervention
+ trade, and only *then* steps **home** through the same `stepCountry` engine the peers use — so
home's per-economy stages (apply-decisions, guidance, the real-rate/sector/household machinery)
actually execute last, inside that `stepCountry` call. Order is immaterial to the result (home's
stages don't read this tick's freshly-rolled event/shock state):

1. **Apply decisions** — policy rate, discount spread, reserve ratio, QE flow (added to the
   CB balance sheet `× DT`), LTV cap, capital-ratio min, household DTI cap. Decision-change
   events are logged only on the first week of the quarter.
2. **Forward-guidance bookkeeping** — roll the standing rate path forward (re-anchored to the
   current rate); apply an annual-assessment revision if due; compute the move's **surprise**
   vs. the **absolute level the path announced for this quarter** (publish-time anchor + the
   moves landed since, blended with the inertial prior rate) — so re-timing a move isn't
   double-counted (drives the policy-rate stress pulse + a credibility nick).
3. **Events pre-pass** — cull expired, then in ONE pre-pass *before any economy is stepped*
   roll **every nation's own domestic event** (each on its id-salted `"evt:"+id` sub-stream) +
   **one international/global event** (world stream) + any **boom→bust chain successors**
   (`"chain:"+id` stream), freezing an immutable `activeEvents` set; then aggregate each
   nation's effects from it (`src/sim/events.ts`). Freezing the event set before stepping is
   what makes the world order-independent (a nation's effects can't depend on peer-map order).
4. **Background shocks** — demand and supply (i.i.d. Gaussian noise, no persistence),
   plus term-premium (slope), level, and commodity AR(1) processes. All weekly-scaled.
5. **Peers, FX & trade** — each peer steps through the shared `stepCountry` engine on its own
   sub-stream. Then home's **FX intervention** (a standing units/quarter order, with `fxReserves` as
   the buy-side ammunition constraint → the currency-crisis dynamic) is routed onto the bilateral
   cross-rates, and `computeNationTrade` (multilateral, home = numeraire, off a frozen prev-frame)
   derives every nation's effective FX index + net-export drag, feeding its OWN output gap.
6. **Effective real rate** — blends short and long real rates (the short leg nets out the
    near-term `inflationExpectedShort`, the long leg the long anchor), plus discount-spread,
   reserve, and financial-stress spreads; compared to neutral to get the real-rate gap,
   which is **lagged** through a ring buffer (`realRateGapBuffer`, length =
   `isLagQuarters × 13`) to model transmission lag.
7. **Sectors** — 10 sectors each update output gap (IS), inflation (Phillips), credit
   growth & leverage (with macroprudential modifiers), and a composite stress index
   (`src/sim/sectors.ts`).
8. **Aggregate rollup** — GDP output gap = output-weighted sector gaps + net exports +
   household-consumption contribution; CPI inflation = CPI-weighted sector inflation. Soft
   limiters keep extremes smooth (see "Soft limiters").
9. **Households** — 5 income tiers update income, debt service, consumption, and default
   rate, including the housing-leverage "double trigger" (`src/sim/households.ts`).
10. **Financial stress** — decays weekly; spikes on large policy moves (discounted if a
    move was telegraphed via guidance) and on weighted sector/household stress; feeds back
    into next tick's effective real rate as a credit spread.
11. **Inflation expectations** — TWO horizons. The long anchor (`inflationExpected`) is a
    credibility-weighted, floored blend of target and realized inflation (drives Phillips, the
    long real rate, FX, equity, peers). The near-term `inflationExpectedShort` (~1y) tracks the
    cycle — realized pass-through + a gap-implied lead, with a credibility-scaled deflation-side
    floor — and feeds ONLY the displayed real rate and the IS `shortReal` leg (step 6), so the
    real policy rate breathes during shocks.
12. **Credibility** — partial-adjusts toward a target set by BOTH the inflation deviation AND the
    *policy error*: how far the policy rate sits from the Taylor-warranted rate (`warrantedRate()`, a
    1.5-inflation / 0.5-gap rule, ZLB-floored), beyond a tolerance dead-band so ordinary smoothing is
    free. A clearly-wrong stance (e.g. 0% into a boom, 7% into a slump) craters both the level
    credibility falls toward (convex — `× policyError²`) and how fast it falls, independent of the
    inflation print. The guidance surprise nick (step 2) and event deltas are then applied.
13. **Other macro** — potential GDP grows; real GDP = potential × (1 + gap); unemployment
    partial-adjusts toward its Okun target then through a soft frictional floor.
14. **Markets** — yield curve, term premium, equity index (`src/sim/markets.ts`).

`MacroState` (the full state object) is defined in `src/sim/types.ts`. `Decisions` (the
player's quarterly inputs) and `PublishedStats` (the noisy, no-lag official release) live
there too.

---

## What's genuinely simulated

These have real internal dynamics worth trusting and building on:

- **Macro core** — output gap (IS with lagged real rate), expectations-augmented Phillips
  curve, Okun's-law unemployment, credibility-anchored inflation expectations. Tuned to
  show transmission lags and emergent business cycles.
- **10 sectors** (`src/sim/sectors.ts`) — housing, finance, durable/nondurable mfg, energy,
  tech, retail, healthcare, government, agriculture. Each has its own rate sensitivity,
  Phillips slope, leverage, credit elasticity, and shock loadings. Aggregates are weighted
  rollups of sectors. Housing is the rate-sensitive fault line; healthcare/government are
  near-inert. The housing LTV cap targets the housing sector only; the capital-ratio min
  hits all sectors.
- **5 household tiers** (`src/sim/households.ts`) — income quintiles with realistic-ish DTI,
  variable-rate exposure, MPC, cyclicality, and default rates. Rate hikes hit high-LTV
  middle tiers hardest; the top tier benefits modestly via interest income. Includes the
  "double trigger": accumulated housing leverage amplifies how hard defaults worsen in a
  shock, but is inert in calm times. Each tier's DTI follows a slow, bounded, mean-reverting
  **credit cycle** (builds in a low-rate housing boom, deleverages in a bust), throttled on the
  build-up side by the **household DTI cap** lever (see Player tools).
- **Markets** (`src/sim/markets.ts`) — yield curve (short ≈ policy rate, plus a small
  neutral-reversion pull and the level shock; long = expected avg future short rate + term premium +
  a credibility-driven **inflation risk premium**), the term premium responding to QE (its compression
  is soft-saturated), and the equity index (gap-beta + rate-beta + noise around an anchored drift =
  potential growth + expected inflation + risk premium + `equityEventDragOffset`, the event-crash
  compensation that keeps realized long-run returns on the anchor — measured by
  `equity-returns.measure.test.ts`; see World events). The
  inflation risk premium (`inflationRiskPremium`) is zero while credibility is at/above its reference
  and widens as credibility erodes — gated to upside-inflation risk, so it vanishes in a deflation
  (which also keeps it off the deflation spiral's long-rate leg); it's folded into the reported 10y
  term premium, so the Markets tab responds to credibility, not just QE. Markets also publish a
  **market-implied (breakeven) inflation** series (`breakeven` = the long inflation expectation + that
  same risk premium, bounded) — display-only (the sim never reads it back), surfaced on the Dashboard
  inflation chart as the signal the player reads credibility off: it hugs target while credible and
  peels away, carrying the widening premium, as faith erodes. Forward guidance makes the expected
  short-rate path mean-revert toward the player's published rate path within its horizon
  (curve-follows-path), reverting toward neutral only past it — see the forward-guidance bullet
  under "Known weak spots & intended reworks".
- **World events** (`src/sim/events.ts`) — a **two-layer, per-nation** system (the
  *events-system overhaul*, 2026-06), with a **39-template catalog** (the *Phase 9 content
  sprint* grew it 17 → 39). The originals: bank failure, oil shock, pandemic, bubble pop, war
  (formerly "peer war"), political crisis (formerly the international "peer coup", now a
  domestic template), fiscal stimulus, productivity boom, sovereign crisis, natural disaster,
  trade dispute, credit boom, currency crisis, crop failure, fiscal austerity, cyberattack,
  credit crunch. Phase-9 additions (22, concrete thematic causes, net-negative-leaning): corporate
  fraud, tech mania, **two-sided commodity** (commodity boom / oil glut / bumper harvest), trade
  deal, external demand slump, resource discovery, gigafactory, data-centre, sporting event,
  semiconductor shortage, migration wave, brain drain, wage settlement, rent shock, tourism
  boom, and a 5-type **strike family** (public-sector / healthcare / transport / industrial /
  energy, tuned as a group). Most have 3 severity tiers, randomized severity/duration (±25%).
  Per-archetype **affinities** tilt the MIX (a petrostate sees more oil/commodity events, a hub
  more bank failures) without changing the COUNT. Effects are hidden — only flavor text shows;
  the player infers severity from words and downstream data.
  - **Two roll layers, every tick.** Each nation (home + each peer) rolls **its own domestic
    event** on an id-salted sub-stream — a fully symmetric world, **no privileged "home"**;
    plus **one** international/global roll on the world stream (global templates like pandemic
    can be born *only* here). The per-quarter budget is split across nations (the player's
    nation gets a larger POV slice — a livelier feed, though note it IS a real economic burden:
    more events ≈ more net-negative shocks; see the equity-drag note below), so adding a nation
    never inflates total world load. `ActiveEvent` carries `ownerId` / `targets` / `scope`
    (`domestic`|`international`|`global`); `baseWeight` × **archetype affinity** sets the MIX
    (a petrostate skews toward oil shocks) while a vulnerability gate sets crisis COUNT, so a
    fragile nation rolls crises more often — the *same* function for every nation.
  - **Effect envelopes.** Flow effects ramp in/out over a trapezoid (`rampInQuarters` /
    `rampOutQuarters`) instead of a rectangular pulse — financial busts heal slowly, supply
    shocks spike then grind down, build-and-unwind realism. One-shot *triggers* stay instant.
    Default 0/0 = byte-identical.
  - **Chaining.** A significant (tier ≥ 2) event spawns a causal successor on expiry. The 11 chains
    today: financial cascades (creditBoom→creditCrunch, bubblePop→bankFailure,
    corporateFraud→bankFailure, bankFailure→sovereignCrisis, techMania→bubblePop), the commodity
    supercycle's overshoot (commodityBoom→oilGlut), and every strike→wageSettlement (the pay deal that
    ends the walkout — public-sector / healthcare / transport / industrial / energy). Depth-capped at
    `maxChainDepth` = 2. A boom/bust **mutex** keeps opposite phenomena (boom & crunch, stimulus &
    austerity) from running in one economy at once.
  - **Global events hit everyone.** A `globalScope` event's real-economy flow (demand/supply/
    per-sector/credit) lands on **every** nation scaled by its own sector weights — a worldwide
    crop failure guts a farm-heavy economy's output, not just the owner's — while the world
    *price* (`commodityShock`) stays owner-attributed (single world price). This is why a global
    crop failure is a NET LOSS to an agrarian exporter (lost harvest output dominates the price
    windfall), not a windfall.
  - **Per-sector shocks** (`SectorShock`) let an event hit a named sector's `demand` (output
    gap), `supply` (inflation), and `credit` (credit-growth rate) on top of the aggregate
    shocks. The `credit` term is *additive* (DT×severity scaled), distinct from the global
    `creditGrowthMultiplier`: a multiplier only dampens growth toward zero, whereas the
    additive term can push one sector into outright deleveraging (or, positively, a credit
    boom above trend). This is what makes sector credit growth diverge from near-lockstep
    during crises — e.g. a banking crisis or housing bust collapses finance/housing credit
    specifically while leaving healthcare/government roughly untouched.
  - **Originate at any nation** (2026-06): an international/global event's **owner** (its
    epicentre *party* — a war belligerent, the tariff-imposer, a trade-deal signatory, the
    worst-hit region of a global shock) is drawn **affinity-weighted across ALL nations** on the
    world stream (id-sorted pool → order-independent; draw order: gate, template, owner, tier,
    severity/duration, targets), and the counterparties are drawn from the rest — **home can now
    be a belligerent/counterparty of a peer-originated event**. No nation is a privileged
    observer-owner. Template semantics were re-authored to match: `peerWar` is owner-belligerent
    + ONE target-belligerent with symmetric damage packages (FX/equity/output/inflation;
    bystanders feel a war only via the world commodity price + world-demand channels); the old
    international "peerCoup" became the **domestic `politicalCrisis`** (a coup is the couped
    nation's own affair — EM-tilted via affinities); `tradeWar`/`tradeDeal` already had party
    semantics. **Global events broadcast their market triggers** (equity / credibility / term
    premium — NOT the relative-price FX trigger, which stays owner-only and which no global tier
    authors) to every nation on the firing tick, mirroring the broadened real-economy flow; the
    thin one-shot `peerTrigger` is suppressed for global scope (it would double-hit). The
    boom/bust mutex now guards the world layer too (no global cropFailure + bumperHarvest
    overlap).
  - **Per-nation news.** Each nation's news feed is *derived* from `activeEvents` history
    (`nationEventLog`) — and the dashboard's colour-graded "Active world events" strip is
    **POV-filtered to the same set** via the shared `eventVisibleTo` predicate: a nation sees its
    own events plus every international/global event (world news), and NOT a foreign nation's
    purely-domestic affairs — switch into a nation's POV to see its domestic life. Both surfaces
    classify each event by `relevanceOf` (sim/events.ts, POV-relative): *domestic* (your own),
    *involved* (an international event you're a PARTY to — a war you're fighting, a deal you
    signed), *abroad* (other nations' international affair — you watch it, and feel it only
    through world channels), *worldwide* (global), *irrelevant* (a foreign domestic affair —
    hidden); the news feed shows it as a small type tag, the strip as a coloured left-edge bar.
  - **Event drag on equities is compensated in the drift** (see §14): the catalog's net-negative
    one-shot equity multipliers permanently knock index levels down (multiplicative, no
    rebound-to-trend), worth ≈1.4pp/yr world-average — `equityEventDragOffset` (the equity twin
    of `commodityEventMeanOffset`, an emergent constant re-measured via
    `equity-returns.measure.test.ts`) adds low-end compensation (~1.2pp) back into the drift so
    realized long-run returns land near the designed anchor. **Home still runs ≈1pp/yr below its
    anchor**: it deliberately takes the largest slice of the domestic-event budget
    (`homeDomesticBudgetShare` — a POV-liveliness choice that IS a real economic burden, left
    uncompensated by design; revisit with Andreas if home's markets should be fully symmetric).
    (The **content sprint** that was the deferred payoff is DONE — Phase 9 grew the catalog to
    39 templates.)
- **Chairmen, traits & the confirmation vote** (`src/sim/traits.ts`, `src/sim/election.ts`,
  `src/sim/chairmen.ts`) — a **gamified reputation-progression** layer (rework 2026-06; plan in
  `planning/chairman-traits-progression-plan.md` *(gitignored — local workspace)*). The chair carries a LIST of **all-positive,
  specialised** trait buffs (18-trait catalog, 1:1 field↔trait mapping, tier 1/2/3 scaling at
  0.5/1.0/**2.0**). The player picks one signature trait at tier 3 at setup and **earns more only by
  surviving the 5-year reappointment**, reframed as a **13-ballot board confirmation vote**
  (`election.ts`): each ballot is a seeded `Bernoulli(p)` draw on the chair's performance-derived
  per-ballot win probability (`winProbabilityPerBallot`, which retains a per-term tenure decay so
  chairs age out — no 50-year reigns), and **≥7 confirms**. The ≥7-of-13 binomial *sharpens* `p` (a
  strong record → near-certain confirmation; the old "unlucky loss" is gone), and the vote **margin**
  sets the tiers of a **3-card draft** (`cardTierDistribution`: bare 7 → all T1, unanimous 13 → all
  T3, rolled independently per card). Win → keep your build + draft one card; lose or step aside →
  continue as the shown challenger with **your build reset to their single trait** (the "stick" — not
  a game-over; the world continues). The whole interaction is a **pure, deterministic state machine**
  (`beginElection` / `castConfirmationVote` / `confirmReappointment` / `installChallenger`) on
  `RunState.election`, driven by the **Reappointment-tab UI** (forced-nav + the two-bar vote
  animation + the card draft). **Foreign governors run the EXACT same engine, headless** — they
  accumulate personality-weighted traits over tenure (`governors.ts → rotatePeerGovernors`,
  auto-drafted via `traitAffinity`/`pickBestCard`), feeding their economies through the same
  `combineModifiers` path home uses (no longer `NEUTRAL_MODIFIERS`); a stability sweep
  (`trait-stability.measure.test.ts` — 150 seeds in-suite, verified once at 1200 seeds × 40y)
  confirms the all-positive peer buffs stay bounded.
- **Financial stress** — an aggregate index that couples micro stress and abrupt policy
  moves back into the credit channel. A built bank **capital buffer** damps the micro-stress
  inflow (loss absorption — see Player tools, capital ratio).
- **Foreign peers + world coupling** (`src/sim/nations.ts`, `peerStep.ts`) — the 5 peers are
  **full home-parity economies** (foreign-nations rework, 2026-06): each is a `CountryEconomy`
  generated from an archetype and advanced by the *same* `stepCountry` engine as home (real
  sectors, household tiers, markets, credit, credibility), with its own procedural central-bank
  governor (`governors.ts`). They are coupled into one world: multilateral trade/FX via
  `computeNationTrade` (each nation's effective rate = trade-weighted cross-rates off a frozen
  prev-frame; home is the numeraire), a shared commodity supercycle through each nation's signed
  `commodityExposure`, and the symmetric per-nation event system. A read-only nation-POV UI
  renders any peer from its own seat. *(A deeper as-built writeup of the coupling internals is a
  documented remaining tail — see "Known weak spots".)*

## What's a stub (don't over-trust it)

- **No banking subsystem.** Earlier planning docs described named banks with loan books,
  NIM/NPL, capital ratios, and interbank contagion. **None of that was built** and it was
  never a firm design commitment. Banks exist only abstractly via sector leverage,
  credit growth, the capital-ratio-min lever, and bank-failure *events*. If you see a
  reference to a "Banking tab" or named banks anywhere, it's vestigial — there is none.

## Player tools (9 levers)

Defined by the `Decisions` interface; documented for players in `POLICY.md`. Briefly:
policy rate, **discount spread** (a spread *over* the policy rate — see the corridor below),
reserve ratio, open-market ops (QE/QT), forward guidance, housing LTV cap, capital-ratio
minimum, **household DTI cap**, FX intervention. **Emergency liquidity facilities** appear in
old design docs as an extra tool but were **never implemented as a player lever** —
"emergency"-flavored effects exist only inside the event system.

**Policy corridor (discount spread).** The discount rate is stored and set as a *spread over the
policy rate* (`Decisions.discountSpread` / `CountryEconomy.discountSpread`), not an absolute rate —
so the corridor floats with the policy rate automatically, like a real lending facility. The sim
only ever reads the spread (`discountSpreadEffect ∝ discountSpread − defaultDiscountSpread`), so
moving the policy rate alone never jiggles this channel (the absolute-rate model used to do exactly
that, and also spuriously fired the spread-change stress pulse). Neutral = `defaultDiscountSpread`;
wider = tighter. The UI folds it into the rate box as a second row under one "Policy Corridor" title.

**Macroprudential trio — three distinct credit channels.** All three target credit without moving
the policy rate, but through *different* doors so they don't read as the same knob, and the
procedural governor (`cbMacroprudential`) deploys all three counter-cyclically on every archetype:
- **Housing LTV cap** → the *collateral* channel: scales housing-sector credit growth only
  (`macroprudentialModifier`, `housingLtvAffected`).
- **Household DTI cap** → the *household-balance-sheet* channel: a debt-to-income ceiling that
  throttles each tier's leverage **build-up** as its DTI nears the cap (`stepTiers`, a `[0,1]`-clamped
  gate `(dtiCap − DTI)/dtiCapGateBand` applied to the *positive* credit impulse only — deleveraging
  and the reversion to anchor are never blocked). Non-binding by default (`defaultHouseholdDtiCap`
  3.0 = 300% of income, above the deepest boom DTI any tier reaches), so it's inert at the default
  and only bites once tightened against a boom; one absolute cap binds first on the most-levered
  median/upper-middle tiers. Governors lean it against household booms (steep `dtiGain`, because the
  cap must travel a wide dead-zone before it engages); unlike the EM-only reserve ratio it is a
  universal tool.
- **Capital-ratio minimum** → the *bank* channel: scales credit growth across *all* sectors
  (`capAdj`), AND — distinctly — carries a slow **countercyclical buffer** (next).

**Capital ratio as a countercyclical buffer.** Beyond its instant, symmetric credit-growth effect,
the *accumulated* buffer cushions downturns — what makes it forward-looking and distinct from the
reserve ratio's fast brake. `CountryEconomy.capitalBuffer` is a slow EMA (~2yr) of the
`capitalRatioMin` requirement (banks rebuild capital over years, so a buffer only helps if raised
*before* the bust — the CCyB timing). A buffer above `capitalRatioReference` scales **down** the
micro-distress → systemic-stress *inflow* in the financial-stress update (loss absorption: a
well-capitalised system turns the same sector/household distress into less systemic stress), floored
so it can at most halve it. Inert at the default (buffer = reference ⇒ factor 1, spiral floor
byte-unchanged); only ever reduces stress (adds no spiral gain); self-targets to crises (stress ≈ 0
in calm). The governor already moves capital counter-cyclically (builds in booms, releases under
stress), so peers exercise the cushion emergently. Effect is realistically modest (~0.3pp shallower
severe crises per +8pp buffer), bounded by how much the stress channel drives recession depth — a
release-side counter-cyclical-credit "second channel" is the noted path to more punch.

**Reserve ratio — per-archetype structural baseline.** Each nation's reserve ratio has its own
structural level (`config.structuralReserveRatio[archetypeId]`), which doubles as its **neutral**
(the `reservesEffect` zero point) and its **starting value** — there is no shared global neutral.
Advanced archetypes sit at ~0% (a vestigial requirement held steady — the Fed only zeroed reserve
requirements in 2020, but the model treats it as a standing tool advanced economies don't actively
work); the EM archetypes sit higher (energy 8% / diversified 10% / agrarian 12%) and their governors
lean it against the credit cycle (EM-only — `reserveRatioGain > 0`). The lever measures deviation
from *that* baseline. Because every nation starts *at* its neutral, this is behaviour-neutral at game
start (a realism/UI fix — the player's advanced economy now shows ~0% — not a dynamics change).

**FX intervention** is a *standing* order (`fxFlowQuarterly`, units/quarter), sticky like the
QE flow. Each week the effect (`effectiveWeekly × fxRoutingElasticity × mult`) is **routed
onto the bilateral cross-rates** (every peer's `fxVsHome` is multiplied by `exp(effect)`, clamped),
so intervention moves the actual cross-rate lines and home's effective index falls out of them
(multilateral-FX rework Phase 1). Because the routed rates are *stored*, the push **persists** and
mean-reverts via PPP over the following years — and it is what foreign managed-float CBs lean
against next tick (the currency-war channel). The `fxReserves` stock is the **ammunition
constraint**, not the lever: selling home accumulates reserves without bound; buying home spends
them, throttled at 0. When a depreciation defense exhausts reserves the weekly intervention is
clamped to what's on hand, so the prop is no longer reinforced and the currency *slides back* over
time (currency-crisis dynamic). The whole war loop is bounded (PPP + reserves + the [0.2,5.0]
clamp). See `step.ts` §3c.

**Trade / FX coupling (multilateral).** Every nation — home (the numeraire, `fxVsHome` = 1.0) and
each peer alike — feeds its OWN output gap via `computeNationTrade(self, partners)`
(`src/sim/peerStep.ts`): a demand leg (partners' output gaps pull this nation's exports) minus an
FX leg (a strong own effective currency drags them), read from a **frozen prev-tick frame** of all
nations (one-tick lag ⇒ no same-tick circularity; RNG-free; peer-order-independent). Cross-rates
are derived ratios `fxVsHome_i / fxVsHome_j` (no FX-state re-representation). A GDP-weighted world
output gap (`MacroState.worldDemandGap`) is computed once per tick and feeds the commodity price
(global boom → prices up, slump → crash). The home-centric `computeHomeTrade` is gone.

---

## Calibration philosophy

- **All tunables in `src/sim/config.ts`** (`SimConfig` / `DEFAULT_CONFIG`), each with a
  doc-comment explaining what it does and why it's set where it is. Keep new knobs there
  rather than inlining constants.
- **Calibrate to plausible orders of magnitude, not real-world parameter estimates.** The
  target feel (from the old model spec, still a reasonable north star): roughly one mild
  recession every 6–10 years on average without policy errors, with high variance; rate
  hikes bite output after ~2 quarters and inflation after ~3–4; QE compresses long yields
  more than short. Verify with the scenario harness rather than solving analytically.
- **Soft limiters, not hard clamps.** `src/sim/clamp.ts` provides `softClamp` (tanh-based
  symmetric limiter) and `softFloor` (softplus floor). These replaced hard `Math.min/max`
  clamps so charts approach extremes smoothly instead of slamming into flat absorbing
  lines. Prefer these for any new bounded quantity; reserve hard clamps for true invariants
  (e.g. credibility ∈ [0,1], non-negative indices).

---

## Config & type navigation

Two of the most-referenced files in the sim — `config.ts` (173 fields, 923 lines) and the
scattered domain-type files — have no top-level index. This section is the drill-down the
File map points at: where a given knob lives, where heterogeneity belongs, the closed-union
vocabulary, and the trait↔config bridge that silently rots.

### Where parameters live: the four-place split

`config.ts` is **not** the only home for tunables. There are five distinct stores, with a
hard placement rule: **global "physics" → `config.ts`; what makes one nation/sector/tier
differ → its own profile/params struct, never global `config`.**

| Store | Defined in | Holds | Rule of thumb |
|---|---|---|---|
| `SimConfig` / `DEFAULT_CONFIG` | `config.ts:3` / `config.ts:638` | Global physics — every coefficient shared by *every* nation (IS lags, Phillips slopes' weights, credibility speeds, event budgets, soft-cap widths). | "How the world works." |
| `NationProfile` | `types.ts:89` | Per-nation macro statics carried on each `CountryEconomy.profile`: `neutralRealRate` (r\*), `gdpShareVsHome`, `openness`, signed `commodityExposure`, `fxPersistence` / `fxShockSigma` / `fxUipStrength`. | "What makes *this* nation different." |
| `SectorParams` | `sectors.ts:13` | Per-sector statics: `rateSensitivity` (β_IS), `persistence`, `pcSlope`, `initialLeverage`, `creditElasticityToRate`, the output/CPI/employment weights. Archetypes override only *composition* (the weight vectors + selected `initialLeverage` / `creditElasticityToRate`), never the dynamics knobs (`persistence`, `pcSlope`, `rateSensitivity`) — `archetypes.ts:23`. | "What makes housing ≠ healthcare." |
| `TierParams` | `households.ts:8` | Per-income-tier statics: `incomeShare`, `initialDebtToIncome`, `variableRateExposure`, `mpc`, `savingsRate`, `cyclicality`, `liquidityCap`, `assetExposure`. | "What makes the bottom quintile ≠ the top." |
| `CentralBankParams` / `DEFAULT_CB_PARAMS` | `founder.ts:47` / `founder.ts:120` | The CB *reaction function* — Taylor coefs, smoothing, macropru gains, FX-intervention regime, RRR gains. The shared brain every nation (warmup founder + peers) runs; `archetypeBaseParams` + `effectiveCbParams` (`governors.ts`) differentiate it. | "How a central bank decides," not "how the economy responds." |

The footgun: `config.ts` is the obvious first stop, so a task like "make housing more
rate-sensitive" or "make the petrostate more commodity-exposed" sends you there — but those
knobs are in `SectorParams.rateSensitivity` and `NationProfile.commodityExposure`. Conversely,
adding a *per-nation-varying* knob to global `config` violates the no-privileged-home value
(`nations.ts:1-11` spells out that per-nation CB behaviour lives in `CentralBankParams`
[differentiated in `governors.ts`], not here).

### `config.ts` parameter map

`SimConfig` (the interface, `config.ts:3-636`) and `DEFAULT_CONFIG` (the values,
`config.ts:638-923`) are **two parallel lists kept in sync by hand** — add a field to one and
you must add it to the other (TypeScript catches a missing value, not a mis-ordered or
mis-grouped one). Only 13 informal `// ---` markers exist; several large blocks run
unlabelled. Index by subsystem:

| Subsystem | Field-name prefixes / examples | Read in the step pipeline (`step.ts` unless noted) |
|---|---|---|
| IS / transmission | `isLagQuarters`, `isLongRateWeight`, `isDiscountSpreadSensitivity`, `defaultDiscountSpread` | §6 effective real rate; lag ring-buffer `realRateGapBuffer` |
| Reserves | `structuralReserveRatio` (per-archetype `Record<ArchetypeId,number>`), `reservesDampening` | §6 reserve spread |
| Phillips | `pcExpectationsBase`, `pcExpectationsCredibilityWeight` | §7 sector inflation (`sectors.ts`) |
| Okun / unemployment | `okunCoef`, `unemploymentAdjustSpeed`, `unemploymentFrictionalFloor`, `unemploymentFloorScale` | §13 |
| Credibility | `credibilityAdjustSpeed`, `credibilityDecayDeviationCoef`, `credibilityDeviationScale`, `credibilityPolicyError{Deadband,Scale,SpeedCoef}` | §12 (`warrantedRate()` policy-error erosion) |
| Cushioning / expectations | `fiscalStabilizerStrength`, `expectationsAnchorFloor`, `expectationsShort{Passthrough,GapSensitivity,AdjustSpeed,DeflationBreathe}`, `stressSpread{Soft,Hard}Cap` | §6 (short leg), §8 (cushion), §11 (anchor) — the spiral-stability cluster |
| Shocks / events | `demandShockSigma`, `supplyShockSigma`, `sectorShockMultiplier`, `eventTriggerMultiplier`, `domesticEventBudgetPerQuarter`, `homeDomesticBudgetShare`, `intlEventPerQuarterProb`, `maxChainDepth`, `chainProbabilityScale`, `crisis*` (vulnerability gate) | §3 events pre-pass (`events.ts`), §4 background shocks |
| Measurement noise | `cpiNoiseSigma`, `gdpNoiseSigma`, `unemploymentNoiseSigma`, `household*NoiseSigma`, `sectorContributionNoiseSigma` | release-time only (`publish.ts`, drawn from the dedicated `noiseRng`, not the economy `rng`) |
| Term premium / markets | `termPremiumPerYear`, `cbBalanceSheetNeutral`, `qeTermPremiumElasticity`, `inflationRiskPremium{Scale,CredRef}`, `tpShock*`, `levelShock*`, `expectationsMeanReversionYears` | §14 (`markets.ts`) |
| Forward guidance | `pathBelievabilityWeight`, `pathMaxEasingPull`, `pathEasingSlumpFloor`, `surpriseFloorWeight`, `surpriseCred{Scale,MaxNick}`, `shockForgiveness{Threshold,Ramp,Max}` | §2 (surprise→stress/cred), `markets.ts` (curve-follows-path) |
| Equity | `equityGapBeta`, `equityRateBeta`, `equityNoiseSigma`, `equityRiskPremium`, `equityEventDragOffset` (emergent — re-measure via `equity-returns.measure.test.ts` on catalog changes) | §14 (`markets.ts`) |
| Initial conditions | `initial*` (Inflation, Unemployment, Credibility, PolicyRate, CbBalanceSheet, FxReserves, EquityIndex, …), `nominalRateFloor`, `default{HousingLtvCap,CapitalRatioMin,HouseholdDtiCap}`, `housingLtvReference`, `capitalRatioReference` | `init.ts` / `nations.ts`; defaults are lever zero-points |
| Capital buffer | `capitalBufferAdjustSpeed`, `capitalBufferCushion{Gain,Floor}` | §10 financial-stress cushion |
| FX / trade / commodity | `tradePeerGapElasticity`, `tradeFxElasticity`, `fxInterventionElasticity`, `fxRoutingElasticity`, `fxPppReversion`, `commodity*` (Shock/Cycle σ+persistence, OutputElasticity, CostPushElasticity, FxElasticity, WorldDemandGain, EventMeanOffset), `peerInit*Sigma` | §5 (`peerStep.ts`: `stepFx` / `computeNationTrade`), §4 commodity AR(1) |
| Households / tiers | `dsr*` (Amortization, MortgageSpread, InterestScaler, SavingsIncomeScaler, Reprice*), `tierDefault*`, `leverageFragilityGain`, `householdDti*` (CreditGain, Reversion, Soft/HardBand), `dtiCapGateBand`, `precautionarySaving*`, `share*` (income-share dynamics), `tierConsumption*` | §9 (`households.ts`) |
| Election / traits | `termLengthQuarters`, `reappointment*`, `electionWinProb{Floor,Ceil}`, `newChairCred{Baseline,Recovery}` | `election.ts`, `chairmen.ts` (end-of-quarter, not per-tick) |
| Stress composition | `financialStress*` (Decay, Sector/HouseholdWeight, SmallMoveThreshold, Reserve/Discount/PolicyRateSensitivity, ToSpread), `structuralCreditTrendAnnual`, `creditProcyclicality`, `sectorStress*`, `tierStress*` | §10 (stress); `creditProcyclicality` is the financial accelerator |

### Domain type vocabulary

The strict-id convention (CLAUDE.md) mandates importing each closed union from its one
source of truth, never redeclaring it or falling back to bare `string`. The closed domains
and their member counts (counted from the unions themselves):

| Type | Members (count) | Defined in |
|---|---|---|
| `ArchetypeId` | `advancedServices`, `energyExporter`, `emergingAgrarian`, `financialHub`, `diversifiedEmerging`, `mfgHeavyweight` (**6**) | `archetypes.ts:39` |
| `SectorId` | housing, finance, mfgDurable, mfgNondurable, energy, tech, retail, healthcare, government, agriculture (**10**) | `sectors.ts:1` |
| `NationId` / `NATION_IDS` | `home`, `peer-1` … `peer-5` (**6**); `NationId = (typeof NATION_IDS)[number]` so list and type can't drift | `nations.ts:39` (const) / `:53` (type) |
| `TierId` | `t1`, `t2`, `t3`, `t4`, `t5` (**5**) | `households.ts:6` |
| `EventTemplateId` | the 17 originals + 22 Phase-9 additions = **39** | `events.ts:30` |
| `EventKind` | `decision`, `shock`, `release`, `milestone` (**4**) | `types.ts:379` |
| `EventRelevance` | `domestic`, `abroad`, `worldwide`, `irrelevant` (**4**) | `types.ts:386` |
| `ChairTraitId` | the trait catalog ids (**18**, 1:1 with `CHAIR_TRAITS`) | `traits.ts:22` |
| `Tier` (trait tier) | `1` \| `2` \| `3` (**3**); scales via `TIER_FACTORS` 0.5 / 1.0 / 2.0 | `traits.ts:17` |

(`structuralReserveRatio` is typed `Record<ArchetypeId, number>` — a worked example of keying
a map against the union so a missing archetype is a build error.)

### The trait↔config coupling — and the "dead field" invariant

`ChairModifierEffects` (`traits.ts:57`) has **18 optional fields**, each named to mirror the
config knob it scales. A chair's collected traits are merged into a `ChairModifiers` by
`combineModifiers` (`traits.ts:460`); `step.ts` / `markets.ts` / `households.ts` then read each
field and bend the matching `DEFAULT_CONFIG` value. Examples of the 1:1 naming:

- `credibilityDecayMultiplier` × the credibility partial-adjustment speed (built from `credibilityAdjustSpeed`) — slows credibility erosion
- `pathBelievabilityMultiplier` × `pathBelievabilityWeight` (guidance moves long rates harder)
- `capitalBufferCushionMultiplier` × `capitalBufferCushionGain`
- `dtiGateBandMultiplier` × `dtiCapGateBand`

**Invariant: a `ChairModifierEffects` field with no live consumer outside `traits.ts` is
DEAD** — and nothing makes it a compile error. The guidance redesign once orphaned several
(`forwardGuidance*` / `guidanceHit`/`MissPenalty`) when it removed the config knobs they fed;
they kept type-checking while doing nothing. The inverse is just as silent: rename or repurpose
a config field and its matching trait multiplier quietly goes inert. So when you touch a config
knob, grep `traits.ts` for a multiplier riding on it; when you add a modifier field, confirm a
real consumer reads it. As of this writing all 18 fields have a live consumer (`step.ts`,
`markets.ts`, `households.ts`, `chairmen.ts`/`election.ts`); re-verify after any guidance or
config refactor.

---

## Save / load

`src/state/persistence.ts` serializes the `RunState` to IndexedDB (autosave each quarter +
named slots). Because the run is deterministic from its seed and decisions, the saved state
is the full history plus the PRNG state. Changing the shape of `MacroState`/`RunState` can
break old autosaves — `boot()` falls back to setup if an autosave fails to deserialize.

---

## The state & UI layer (`src/state`, `src/ui`)

The sim is pure; everything non-pure — the player loop, animation, persistence, stat-release *timing*, and observer mode — lives in `src/state/store.ts` (a Zustand store, the UI↔sim bridge) and the hand-rolled router in `src/ui/App.tsx`. The store is exposed at `window.__store` for inspection/automation (`store.ts:820`). This is the single biggest non-pure module and is full of load-bearing, silent-failure-prone invariants; read it before touching the quarter-advance, save, or release flow.

### Quarter advance: the animation loop

A quarter is **not** stepped synchronously in the player path. `nextQuarter()` (`store.ts:669`) plays the 13 weekly `tickWeek` calls out over wall-clock time via a self-rescheduling `window.setTimeout(tick, ANIMATION_TICK_MS)` chain (`ANIMATION_TICK_MS = 1000`, `store.ts:77`, `:697`, `:717`). Four invariants make this safe:

- **`animationToken` guards against orphaned ticks.** A monotonic id (`store.ts:111`) is bumped on every new-run / load / setup / skip (`store.ts:631`, `:649`, `:729`, `:807`). Each scheduled `tick` captures the token at launch and aborts if `cur.animationToken !== token` — so a timer from a superseded run can never tick (and corrupt) the run the user has since replaced (`store.ts:676`, `:690`).
- **Decisions are snapshotted at the quarter's first tick.** `nextQuarter` builds `decisions` once and stores them in `activeDecisions` (`store.ts:115`, `:675`, `:682`). The 13 ticks all use that frozen object; slider edits mid-animation apply to the *next* quarter, not retroactively.
- **`skipAnimation` reuses that exact object.** It runs the remaining ticks in a synchronous loop using `s.activeDecisions` (`store.ts:720`, `:726`, `:732`), so a skipped quarter is byte-identical to a watched one. It also bumps the token first so the in-flight timer aborts.
- **Persist only the post-`finalizeQuarter` state.** `run.rng` is **shared mutable state** — every intermediate per-tick snapshot `tickWeek` returns aliases the *same* PRNG instance, whose serialized position reflects only the latest draw (`store.ts:281-288`). Persisting an intermediate tick would capture an rng state inconsistent with that snapshot's `history` and break reload determinism. Autosave therefore fires only after `finalizeLiveQuarter` (`store.ts:702`, `:735`).

There is also a separate **synchronous** `advance()` (`store.ts:420`) — the 13-tick-loop-then-`finalizeQuarter` path used for the warmup pre-simulation (`startNewRun`, `store.ts:582`) and the release-cadence test. It is exported precisely for that test. The animated path (`finalizeLiveQuarter`, `store.ts:406`) differs from `advance` in one way: it does **not** auto-resolve the player's term-end, instead calling `beginElection` to attach a pending confirmation (see below); the warmup/founder uses `advance` with the headless auto-resolution (and only the *final* warmup quarter skips the term-end check — `store.ts:582-584`).

### Decisions: pending draft → sim `Decisions`

The store holds `pending: PendingDecisions` (the in-progress, slider-edited draft) and bridges it into the sim's `Decisions` at quarter advance. The two types are nearly identical — `PendingDecisions = Omit<Decisions, "guidance"> & { guidance: RatePathRevision | null }` (`store.ts:64`) — i.e. every lever maps 1:1 **except `guidance`**, where the UI edits a draft `RatePathRevision` that `buildDecisionsFromPending` passes straight through into `Decisions.guidance`; `step` applies it only at the annual Q1 assessment boundary (`store.ts:206-219`). `patchPending` merges partial edits (`store.ts:662`); `pendingFromMacro` re-derives the whole draft from the latest `MacroState` after each quarter, on load, and on boot (`store.ts:192`, `:633`, `:709`, `:547`), resetting `guidance` to `null` — which is what makes the annual rate-path "due" prompt fire each Q1.

**Adding a lever is a five-site change**, all in lockstep, or the typecheck passes for the sim while the UI silently drops the new lever ("the slider does nothing"): `Decisions` (sim, `types.ts`), `PendingDecisions` (`store.ts:64`), `pendingFromMacro` (`store.ts:192`), `buildDecisionsFromPending` (`store.ts:206`), and `INITIAL_PENDING` (`store.ts:485`).

### Observer mode (nation POV)

Viewing a peer's economy read-only is implemented by `useViewedRun()` (`useViewed.ts:16`), which returns a **synthetic `RunState`** whose `history` is rebuilt frame-by-frame as a `MacroState`-shaped view (the viewed peer's economy for that week + the world globals copied across: `week`, `commodityShock`, `commodityCycle`, `worldDemandGap`, `levelShock`, `peers`, `activeEvents`), and whose `releases` is swapped to `run.peerReleases[viewedId]` (`useViewed.ts:23-38`). When viewing home, or an unknown id, it returns the real `run` unchanged. The contract:

> **Read-only tab ⇒ `useViewedRun()`; interactive / write path ⇒ `s.run` (home).**

A new read-only tab wired to `s.run` will silently show home's numbers while observing — wrong data, no error. The tabs that opt in (verified): **Dashboard, Sectors, Households, Markets, History, Events, Chairman, and TopBar** (`grep useViewedRun src/ui/*.tsx`). Interactive/home-only surfaces deliberately read `s.run`: `PolicyPanel`, `ReappointmentTab`, `UserInfo`. **`ForeignTab` also reads `s.run` directly** (`ForeignTab.tsx:114`) — it's the all-nations comparison list, not a single-POV view, so it must stay on home. `ActiveEventsBar` uses only `useViewedNation()` (the viewer's identity) to POV-filter the strip.

`viewedCountryId` is **session-only UI state** synced to a `?nation=` URL param (validated against `NATION_IDS`, garbage → home) and is **not serialized** (`store.ts:88-95`, `:511-523`, `readViewedFromUrl` `:180`). `useTimeSeriesAxis` reads `s.run` (home) for its bounds, not the viewed run (`useTimeSeriesAxis.ts:43-46`) — safe only because all nations share one world clock, so home's week range is correct for any POV. While observing, the header swaps "Next Quarter" for a "← Back" button, so time can't advance; the Policy tab is dropped from the tab list and the Reappointment tab is never added, with `activeTab` falling back to Economy if you're on either (`App.tsx:134`, `:144`, `:211-218`).

### Screen/tab map & forced-nav gates

`App.tsx` is a hand-rolled router with three boot states — `BootStatus = "loading" | "setup" | "playing"` (`store.ts:47`) — and a `TabId` union of 10 tabs (`App.tsx:27-37`). Nine are listed in `TABS` (`App.tsx:39`); Reappointment is appended dynamically and flagged `⚠` only while `run.election != null` and not observing (`App.tsx:138`). Policy + Reappointment are home-only and fall back to Economy while observing (`App.tsx:144`). **To add a tab:** add to the `TabId` union, the `TABS` array, and the `activeTab` render switch (`App.tsx:285-294`).

Two **forced-nav beats** hijack the "Next Quarter" button (`handleNextQuarter`, `App.tsx:151`) instead of advancing:

1. **Annual Q1 rate-path assessment.** In Q1, if `pending.guidance === null` the button turns amber "Rate path due →", redirects to Policy, and calls `promptRatePath()` (which bumps `ratePathPrompt`, `store.ts:142-148`; the Policy tab watches it to scroll/flash the Rate Path section). A third button state, red "Fix rate path →", appears when a *staged* adjustment is incomplete (no quarter / 0 bp) — `ratePathBlock` computes `"due" | "invalid" | null` (`App.tsx:114-122`).
2. **Term-end confirmation vote.** `beginElection` attaches `run.election`; the button turns "⚠ Confirmation due →" and a `useEffect` force-navigates to the Reappointment tab, bouncing back to Policy on resolution (`App.tsx:170-176`). `nextQuarter` is **hard-blocked** while `run.election != null` (`store.ts:673`) — the economy must not tick during an election.

**Confirmation-vote binding.** The store exposes four thin, guarded wrappers over the pure election state machine (documented sim-side under "Chairmen, traits & the confirmation vote"): `standForConfirmation` → `castConfirmationVote`, `stepAside`/`acknowledgeDefeat` → `installChallenger`, `pickCard` → `confirmReappointment` (`store.ts:750-776`). Each guards against double-fire by checking `e.vote`, and commits via `commitElectionRun`, which **autosaves but leaves `pending` untouched** because an election is a meta-event — the economy did not advance a quarter (`store.ts:155-166`). The `ReappointmentTab`'s timed multi-stage reveal (`VOTE_START_DELAY_MS` / `BALLOT_REVEAL_MS` / `VERDICT_PAUSE_MS`, `ReappointmentTab.tsx:13-17`) is pure presentation over an already-decided, committed result — retune or skip it freely.

### Stat releases — orchestrated in the store, not a `releases.ts`

There is **no `src/state/releases.ts`** (only `releases.test.ts`). The *publishers* are pure functions in `src/sim/publish.ts` — `publishInterimStats` (monthly CPI+U + household figures) and `publishQuarterlyStats` (adds GDP growth + per-sector contributions) — but **when** they fire and **how** the year-ago anchor is found live in `store.ts`:

- **Interim (monthly) releases** fire mid-quarter inside `tickWeek` when `isMonthlyReleaseWeek(week)` is true, carrying CPI+U (plus the monthly household figures) — no GDP (`store.ts:304-321`).
- **The quarter-end print** (with GDP) is emitted by `finalizeQuarter` (`store.ts:343-348`).
- **Trailing-1y figures** are anchored by `stateAtWeek(history, week - WEEKS_PER_YEAR)` (`store.ts:222-234`), which relies on history being contiguous-from-week-0 so `index === week`, with a `.find` search fallback; returns `undefined` for a week before history starts (only the first warmup year).
- **Per-peer noise streams.** Every foreign nation gets its own deterministic measurement-noise stream `mulberry32(mix32(mix32(seed, hash(peerId)), week))`, so peer releases are independently noisy/lagged; each peer's truth is reconstructed as a `MacroState`-shaped view with the world globals zeroed (`publishPeerReleases`, `store.ts:243-279`).

The determinism invariant: **all measurement noise draws from `run.noiseRng` (or a per-peer stream), never `run.rng`** (`store.ts:309`, `:347`; `publish.ts` takes the noise stream as `rng`). A given seed yields the identical economy whether stats publish monthly, quarterly, or never — adding release noise via the economy stream would silently break this.

### Save / load — what's persisted, the version gate, the write paths

(Extends the brief "Save / load" note above with the load-bearing rules.)

- **Only `run` is serialized** (`buildSlot` → `serializeRun`, `persistence.ts:145`, `:227`). `viewedCountryId`, `chartLegends`, `timeRange`, and all animation state are **session-only UI state, intentionally excluded** (`store.ts:88-101`) — persisting them would risk breaking determinism. The saved state is the full `history` + the two PRNG positions (`rngState`, `noiseRngState`), both re-derived from `seed` on load (`persistence.ts:171-176`).
- **`SCHEMA_VERSION` is an exact-version gate with NO migration** (currently **44**, `persistence.ts:111`). Any mismatch throws in `deserializeRun` (`persistence.ts:166`); `boot()` catches it and falls back to setup (`store.ts:551`), and `loadFromSlot` translates it into a user-facing error (`store.ts:794`). The per-field `?? default` back-compat shims were deliberately removed because the gate makes them unreachable (`persistence.ts:177-181`). **The bump-or-break rule:** any change to the shape of `MacroState` / `RunState` (or anything riding inside `history`) **requires bumping `SCHEMA_VERSION`**, or old autosaves load with a missing field and produce NaN trajectories. Breaking old saves is fine (CLAUDE.md) — bump, don't migrate.
- **Three write paths** all go through `buildSlot` → `writeSlot` to `AUTOSAVE_ID`: per-quarter finalize (`store.ts:703`, `:736`), election resolution (`commitElectionRun`, `store.ts:161`), and load (re-autosaves the loaded run, `store.ts:800`). `saveAs` is the one exception — it writes a named slot under a fresh `newSlotId()` (`store.ts:781`).
- **The changelog at the top of `persistence.ts` (lines 14-110) is the de-facto migration log** — every schema bump is annotated with what shape changed and why old saves are rejected. Add a line when you bump.

### Charts & shared formatters

Two cross-tab conventions live in `src/charts/` and `src/ui/format.ts`:

- **Persisted legend selection.** `LineChart` runs with ECharts `notMerge`, which wipes the internal legend selection on every re-render, so the selection is tracked externally — local state, or, when a `persistKey` is given, in `store.chartLegends` so show/hide survives remounts *and* time-range changes (`LineChart.tsx:123-146`). Charts sharing a `persistKey` are driven by one master legend (the Sectors and Households tabs use this with `hideLegend`). `chartLegends` is session-only (not serialized).
- **Shared time axis.** `useTimeSeriesAxis()` bundles `xMin`/`xMax`/`xInterval` + cross-chart hover-sync state; spread its result onto every time-series chart in a tab so they pan/zoom/hover together (`useTimeSeriesAxis.ts:38-69`).
- **Canonical formatters.** `format.ts` centralises `pct` / `signedPct` / `pp` (the latter two use the Unicode minus U+2212), the `stressBucket` thresholds, and `trailingYoY` — explicitly hoisted to kill per-tab drift in sign glyphs and precision. Reuse these rather than re-implementing percent/pp formatting.

---

## Verification

(Repeated from `CLAUDE.md` because it's the crux of changing the sim safely.)

1. `make test` — `src/sim/step.test.ts` (core relationships, determinism) and
   `src/sim/scenarios.test.ts` (a harness that prints multi-decade trajectory tables; run
   with `--reporter=verbose` and read the console output).
2. **Headless trajectory dumps** (`src/sim/*.measure.test.ts`) — step the sim from a seed over
   multi-decade horizons and print the key series for eyeballing; the best tool for "does a 30-year
   run look realistic?". These aren't pass/fail gates (assertions are loose coherence guards) — run
   with `--reporter=verbose` to read the printed tables, e.g.
   `npx vitest run src/sim/extreme-policy.measure.test.ts --reporter=verbose`. (See "Measurement
   harnesses" below for what each covers.)
3. **Playwright** — the store is on `window.__store`, so you can read exact sim values from
   a running game. Use for UI/interaction checks; read numbers via the store, not canvas
   screenshots.

### Measurement harnesses (`*.measure.test.ts`)

The `*.measure.test.ts` suffix marks a **third class of test**, distinct from the assertion
tests (`*.test.ts`, e.g. `step.test.ts`) and the scenario printer (`scenarios.test.ts`). These
are **headless trajectory/sweep dumps**: they step the sim from seeds over multi-decade horizons
and `console.log` decomposition tables. Their assertions are deliberately loose — anti-regression
floors and anti-NaN/coherence guards that "pass" trivially (`expect(true).toBe(true)` in
`phase9-content`/`recessionary-bias`, or wide bounds like `worstGap > -0.30` in `spiral-sweep`).
**The signal is the printed table, not the green checkmark.** `vite.config.ts` has no `test.exclude`,
so they all run under `make test` — but with the default (silent) reporter you see only "passed". You
must run them with `--reporter=verbose` to read the tables, and a passing `make test` tells you
nothing about whether a calibration change was good.

| File (`src/sim/`) | What it measures | Verbose run command |
| --- | --- | --- |
| `recessionary-bias.measure.test.ts` | Deflation-spiral floor, passive-vs-Taylor depth, `fiscalStabilizerStrength` sweep — the IS/stress/expectations/anchor cluster | `npx vitest run src/sim/recessionary-bias.measure.test.ts --reporter=verbose` |
| `spiral-sweep.measure.test.ts` | Two-horizon expectations: that the credibility-floored `inflationExpectedShort` adds no new spiral gain; near-term real-rate "breathing" | `SWEEP_SEEDS=1000 npx vitest run src/sim/spiral-sweep.measure.test.ts --reporter=verbose` |
| `extreme-policy.measure.test.ts` | Pure transmission under a held extreme rate (0% / 7% / anchor-loosened) — does it overheat/crash realistically vs. self-stabilize | `npx vitest run src/sim/extreme-policy.measure.test.ts --reporter=verbose` |
| `foreign-nations.measure.test.ts` | Per-nation health under the Phase-6 governor personalities (inflation/gap/rate/FX/reserves bounds across the 6 nations) | `npx vitest run src/sim/foreign-nations.measure.test.ts --reporter=verbose` |
| `phase9-content.measure.test.ts` | Commodity `gold>grey` ratio + mean (re-centring `commodityEventMeanOffset`); realized per-template events/decade | `MEAS_SEEDS=40 MEAS_YEARS=150 npx vitest run src/sim/phase9-content.measure.test.ts --reporter=verbose` |
| `trait-stability.measure.test.ts` | Peers accumulating positive trait buffs over tenure don't destabilize the world; confirms the Phase-5 wiring fired | `npx vitest run src/sim/trait-stability.measure.test.ts --reporter=verbose` |
| `equity-returns.measure.test.ts` | 30y equity CAGR per nation vs designed drift, events ON vs OFF — sizes `equityEventDragOffset` (re-run on any catalog change) | `EQUITY_SEEDS=100 npx vitest run src/sim/equity-returns.measure.test.ts --reporter=verbose` |

**High-seed gate — the everyday default is too small to trust.** Two harnesses default to a LOW
seed count so `make test` stays fast, and expose an env var to scale up for the actual calibration
gate. `spiral-sweep` reads `SEEDS = Number(process.env.SWEEP_SEEDS ?? 250)` (`spiral-sweep.measure.test.ts:47`);
`phase9-content` reads `MEAS_SEEDS ?? 8` and `MEAS_YEARS ?? 40` (`phase9-content.measure.test.ts:21-22`).
The phenomena they measure only surface at the high count — the deflation tail "only surfaces at
many hundreds of seeds" (`spiral-sweep.measure.test.ts:5-8`), and the `config.ts`
`commodityEventMeanOffset` was tuned at `MEAS_SEEDS=40 MEAS_YEARS=150` (`phase9-content.measure.test.ts:17-19`).
**Rule: the default run is for a quick green; re-run at the high seed count (`SWEEP_SEEDS=1000`,
`MEAS_SEEDS=40 MEAS_YEARS=150`) before trusting any absolute floor/ratio number or signing off a
calibration change.** `recessionary-bias` is hardcoded (60–120 seeds across its `it`s) and its own
comment (`recessionary-bias.measure.test.ts:230-233`) warns the worst-case floor needs many hundreds
of seeds — so the re-runnable 1000-seed gate is `spiral-sweep`'s `SWEEP_SEEDS`. (`foreign-nations`
60 seeds and `trait-stability` 150 seeds are hardcoded; their headers note one-off 200-/1200-seed
tail sweeps were run and the bounds held with margin.)

**The `seed * 1_000_003` RNG-decoupling idiom.** Every harness inits the world with
`createCalmInitialState(config, mulberry32(seed))` but steps with a *separate* RNG derived as
`mulberry32(seed * 1_000_003)`. World/peer generation consumes RNG draws, so if the step loop reused
the init seed's stream the number of peer-gen draws would shift the economy's shock sequence — "so
peer-gen rng doesn't affect shocks" (`scenarios.test.ts:99`). The literal `1_000_003` recurs across
10 sim test files (`spiral-sweep`, `phase9-content`, `recessionary-bias`, `foreign-nations`,
`scenarios`, `step`, `commodity`, `governors`, `multilateral`, and `trait-stability` — the last using
the `seed * 1_000_003 + 7` variant, `trait-stability.measure.test.ts:48`). **When stepping a run in a
new harness, derive the step RNG this way and reuse the same multiplier** — a given seed only
reproduces an established harness baseline if the step stream is decoupled identically.

**The deterministic-config shock-silencing block.** To get a pure deterministic-drift run (no random
shocks, no events) the harnesses inline the same 14-field override (named `DETERMINISTIC` /
`DET` / `noShockConfig`), copy-pasted with no shared helper across
`recessionary-bias.measure.test.ts:22-38`, `extreme-policy.measure.test.ts:14-30`,
`spiral-sweep.measure.test.ts:29-45`, and `step.test.ts:12-27`. "Fully deterministic" means **all** of
these set to `0`:

```ts
demandShockSigma, supplyShockSigma, equityNoiseSigma, tpShockSigma, levelShockSigma,
sectorShockMultiplier, commodityShockSigma, commodityCycleSigma, commodityWorldDemandGain,
peerInitGapSigma, peerInitInflationSigma, peerInitFxSigma, peerInitSizeSigma,
eventTriggerMultiplier
```

The non-obvious members are the four `peerInit*Sigma` (silence the procedural peer-economy draws —
miss these and randomness leaks in through the trade/FX coupling), `commodityWorldDemandGain`
(closes the world-demand→commodity-price channel), and `eventTriggerMultiplier` (the events gate,
the only non-sigma here). **If a new shock sigma is added to `config.ts`, add it to this block too**
— there is no shared `silenceShocks(cfg)` helper to update in one place, and a missed field makes a
"deterministic" run quietly non-reproducible with no error. (Note: not every harness runs
deterministic — `spiral-sweep`, `phase9-content`, `foreign-nations`, and `trait-stability` step with
full `DEFAULT_CONFIG` shocks ON across many seeds, since the tail/ratio they measure *is* the random
behaviour; `DETERMINISTIC` in `spiral-sweep` is reserved for the single-seed "breathing" probe.)

---

## Known weak spots & intended reworks

- **Recessionary-bias realism refinements (Fixes 1, 2 + warmup DONE; minor items + FX/trade
  pending).** *Under active play the economy is stable at potential* — this is NOT an engine-wide
  doom loop (an earlier draft overstated it). The two core fixes are now implemented:
  - **Fix 1 — consistent neutral (`step.ts`).** The IS curve nets the steady-state term-premium
    baseline (`termPremiumPerYear × 10y`) out of the long leg before blending, so the blended
    real rate equals `neutralRealRate` exactly when policy sits at the neutral *nominal* rate
    (`neutralRealRate + target`). A long no-shock hold at neutral now leaves `|gap| ≈ 0` (was
    ~−0.9% of gap, i.e. the dial read "neutral" while policy was mildly tight).
  - **Fix 2 — gentle cushioning (`step.ts`, `config.ts`).** Three downside-biased terms:
    `fiscalStabilizerStrength` (a partial demand cushion ∝ the negative gap — automatic
    stabilizers), `expectationsAnchorFloor` (a residual nominal anchor that only bites at low
    credibility, capping the deflation-spiral real-rate runaway), and a `softClamp` on the
    stress→spread feedback. **Cushion, not cure:** a +6 pp tightening still disinflates and
    decays credibility (Phillips lever intact), passivity still leaves ~20% of runs in deep
    recession, and the *worst-case passive spiral now bottoms at ~−18% gap / ~−23% deflation*
    (was a cartoon −38% / −40%). Calibrated against a 1000-seed passive-floor sweep — the
    spiral's real-rate feedback is near-unstable, so the cushion alone can't cap it; the anchor
    floor does the anti-spiral work.
  - **Warmup re-centred + founder un-stuck.** With Fixes 1+2 the founder auto-pilot hands the
    player a centred start (inflation ≈ target, worst inherited gap bounded) instead of the old
    soft/occasionally-awful one (mean ~−3.3%, 26% positive, avg deflation, worst inherited gap
    −37%). *(The mean inherited gap was ~−0.3% / ~46% positive right after these fixes; as of
    2026-06-01 it sits at ~−0.7% / ~35% positive — the households + bias work since then tilted it
    slightly more recessionary. Still well inside the sanity bar; re-centring it is broader
    calibration, not yet done.)* The founder rule itself was also retuned (smoothing 0.85→0.70, deadband 50→25 bp): the
    old pair was so sticky it left the rate **frozen at the 2.5% starting value for the whole
    decade in ~70% of runs** — never walking to the true ~3% neutral, never reacting to shocks.
    The looser pair converges to neutral and adjusts ~once every 3–4 quarters. See `founder.ts` /
    `founder.test.ts`.
  - **Headless measurement harness:** `src/sim/recessionary-bias.measure.test.ts` reproduces the
    decompositions (deterministic drift, multi-seed passive/active, spiral floor) — run it to
    re-measure before/after when re-tuning this cluster.
  - **Kept by design:** the net-negative event catalog and the passivity deflation-spiral (a
    fixed rate *should* be unstable — Taylor principle; Fix 2 only caps its magnitude).
  - **Still pending:** the minor bias-coupled items (tier steady-state benchmark, the
    `commonDemandLoading` 0.78 average, AR-vs-noise sigma) and the FX/trade re-tune. Before
    touching the IS/stress/expectations machinery, the neutral-rate definition, or the warmup,
    re-run **`src/sim/recessionary-bias.measure.test.ts`** (the before/after gate for this
    near-unstable cluster) — the standalone plan doc has been removed.
- **Foreign nations rework — DONE (2026-06).** Was "the known weak point" — the peers are now a
  **full simulation with home parity**: each runs the same `stepCountry` engine (real sectors,
  household tiers, markets, procedural governors), coupled by multilateral trade/FX/commodity
  contagion, with a read-only nation-POV UI. The events-system overhaul (2026-06) then made
  events symmetric and per-nation on top of this, the Phase 9 **content sprint** (2026-06) grew
  the catalog to 39 archetype-flavoured templates, and **originate-at-any-nation (2026-06) made
  the world layer symmetric too** (any nation can host an international/global event; home can
  be a war belligerent / counterparty — see World events). Remaining tail: a deeper as-built
  writeup of the multilateral coupling internals (`stepFx` / `computeNationTrade`) — the peer
  engine is now summarized under "What's genuinely simulated", but its coupling could use a
  dedicated pipeline section. The old "don't tune the stub" warning no longer applies.
  - *FX drift (was: home currency slid one-way for decades) — partially addressed.* The peer
    FX update applied UIP carry drift with **no long-run anchor**, so any persistent
    home-vs-peer real-rate gap compounded multiplicatively to the `[0.2, 5.0]` clamp (the
    home index slid ~1.0 → ~0.30 over 40y in no-intervention runs). Root cause was twofold:
    (1) peers tend to run *tighter* than home — genuine cross-country rate heterogeneity (their
    own neutral rates and hawk/dove governor personalities; peers now run the shared
    `centralBankPolicy` via `effectiveCbParams`, not the old overshooting mean-field rule), and
    (2) no PPP mean-reversion. Fixed (2): `stepFx` (`peerStep.ts`) now pulls each peer's FX toward
    an `fxAnchor` fair value (`config.fxPppReversion`), so a persistent real-rate gap parks the
    index at a *bounded* deviation (~0.75–1.05 band) instead of sliding. Any residual below-par
    band center is now a property of that real rate heterogeneity, not a stub artifact.
- **Credit accelerator keys off real output gap, not profitability — proxy breaks for supply/price
  shocks (intended rework).** The per-sector financial accelerator (`step.ts`, procyclical term
  `creditProcyclicality × prevSector.outputGap`) uses the real output gap as its driver. That's a fine
  proxy for demand shocks (output, prices, incomes rise together) but the real financial accelerator
  runs through **balance sheets / collateral / income** (nominal), so the proxy inverts when real
  output and financial health diverge: a **bumper-harvest glut** (volume up, prices/collateral down)
  would lever farms UP, and an **oil price spike** (energy output-gap down, revenue up) deleverages
  energy — both backwards. Surfaced by a Phase-9 bumper-harvest playtest; the interim fix ships
  `bumperHarvest` with no output-gap shock (price/terms-of-trade only). The proper fix — drive the
  accelerator off a profitability / nominal proxy (output gap blended with the sector price/margin) —
  is a core, calibrated change deferred to its own scoped task (sweep-gated). *(Design notes are kept
  in the author's local `planning/` workspace, not committed.)*
- **Forward-guidance — redesigned, BUILT (2026-05/06).** The old single "rate will be X in Y
  quarters" announcement (neutered at long horizons) is **replaced** by a standing **rate path**: the
  yield curve mean-reverts toward the player's published path within its horizon (curve-follows-path,
  `markets.ts`), so guidance moves long rates and horizon matters. How much of the path markets price
  in is a fixed `pathBelievabilityWeight` nudged by the chair's Plain-Spoken/Cryptic trait — **not**
  credibility (credibility moves long yields through the separate inflation-risk-premium channel, see
  the credibility bullet below). **Surprise→stress**: deviating from the published path spikes financial
  stress + a credibility nick. Since the honesty fixes (Strand A, A1–A3) the surprise is scored against
  the **absolute announced level** (publish-time rate + every adjustment landed since), blended with the
  inertial prior rate at a believability weight capped below 1 so a move can't be fully telegraphed away
  (the anti-farming floor); the stress pulse keeps a small-move dead-band, but the credibility nick is
  **convex (quadratic) and dead-band-light** (even an un-telegraphed ~25 bp surprise dents your track
  record), and a deviation FORCED by an extreme exogenous shock is partly forgiven (`shockForgiveness`,
  `step.ts`). The path is revisable only at a **forced annual assessment**. UI: a path editor with a
  live published-vs-market-vs-predicted curve. Spiral-safe via an easing-side cap + output-gap
  slump-gate. (The standalone design + as-built docs have since been removed; this bullet is the
  surviving summary.) **Deferred** (designed, not built): commitments, the ZLB expectations lift
  (Strand F), the extraordinary lever, two-sided credibility (Strand E), and the press-conference Q&A +
  local-LLM layer — tracked in `planning/credibility-expansion.md` *(gitignored)*.
- **Credibility & expectations rework — Phase 1 + legibility + guidance-honesty + policy-error
  erosion DONE; rest planned.** The real policy rate used to be near-rigid because a single
  `inflationExpected` was both the long anchor and the expectation netted out for the real rate.
  **Phase 1 (2026-05-31)** split it: a near-term `inflationExpectedShort` now feeds the displayed real
  rate + IS `shortReal` and breathes with the cycle, guarded by a credibility-scaled deflation floor so
  the spiral stays bounded (the split itself added no new spiral gain). **Shipped since (2026-06):**
  - **Legibility (Strand C).** A credibility-driven **inflation risk premium** in long yields
    (`inflationRiskPremium`, `markets.ts`: zero while credibility is at/above its reference, widening as
    it erodes, gated to upside-inflation risk so it vanishes in a deflation) plus a market-implied
    **breakeven inflation** series surfaced on the Dashboard (`breakeven`); coeffs `inflationRiskPremium*`
    in `config.ts`.
  - **Guidance honesty / anti-farming (Strand A, A1–A3).** Absolute-announced-level surprise scoring,
    a convex dead-band-light credibility nick, and partial forgiveness of shock-forced deviations
    (`step.ts`; detailed in the forward-guidance bullet above).
  - **Policy-error erosion (the difficulty rebalance, step 1).** Credibility now erodes on a wrong
    *stance*, not just realized inflation: the policy rate's distance from a Taylor-**warranted** rate
    (`warrantedRate`, a 1.5-inflation / 0.5-gap rule, ZLB-floored so holding at the floor isn't an
    "error"), beyond a ~150 bp dead-band, docks the credibility target **convexly** (∝ error²) and
    **speeds** the decay toward it (`credibilityPolicyError{Deadband,Scale,SpeedCoef}`, `config.ts`).
    This closes the catch-22 where a too-tame inflation print masked reckless policy — a 0%-into-a-boom
    or 7%-into-a-slump hold now craters credibility even while the anchor keeps realized inflation tame.
    (Sensible play → ≈0; peers self-govern via Taylor, so theirs ≈0.) It deliberately **deepened** the
    1000-seed passive-hold floor (~−14.8% → ~−17.7%) — passivity now costs more, but stays bounded and
    coherent.

  **Still planned:** a reputation-as-track-record accumulator (Strand D), crisis→credibility feedback
  (Strand B), and an optional two-sided (communication vs. mandate) split (Strand E) — all specced in
  `planning/credibility-expansion.md` *(gitignored)*. Hard guardrail throughout: deflation-spiral
  stability — the ≥1000-seed passive-floor sweep (`recessionary-bias.measure.test.ts` /
  `spiral-sweep.measure.test.ts`, run at `SWEEP_SEEDS=1000`) gates any anchor / expectations /
  credibility change.
- **General mechanics audit (done 2026-05).** A full bug/realism/maintainability audit was
  run (the standalone `audit-2026-05.md` write-up has since been removed). Most correctness bugs,
  contained realism gaps, and maintainability items were fixed; the recessionary-bias cluster
  (above) and a few calibration-coupled FX/trade items were deferred to focused follow-ups — see
  the recessionary-bias bullet above.

---

## File map (`src/sim/`)

| File | What |
|---|---|
| `step.ts` | The weekly step function — the core pipeline. |
| `types.ts` | `MacroState`, `Decisions`, `PublishedStats`, `RunState`. |
| `config.ts` | All tunable parameters (`SimConfig` / `DEFAULT_CONFIG`). |
| `time.ts` | Weekly/quarterly constants and per-quarter→per-week scaling helpers. |
| `init.ts` | Initial calm state + run construction. |
| `sectors.ts` | 10-sector parameters and sector identities. |
| `households.ts` | 5 income tiers + the default "double trigger". |
| `markets.ts` | Yield curve, term premium (incl. a credibility-driven inflation risk premium), equity, forward-guidance pricing, and market-implied (breakeven) inflation. |
| `nations.ts` | The single symmetric nation generator: `NATION_SPECS` / `NationId` / `generateCountryEconomy` / `generateWorld` / `sectorParamsFor` — builds home and every peer from one path. |
| `peers.ts` / `peerStep.ts` | Peer semantic alias (`PeerCountry`) + peer FX (bilateral vs home numeraire) & multilateral trade coupling (`stepFx` / `computeNationTrade`). Peer *economies* run via the shared `stepCountry`. |
| `founder.ts` | The shared central-bank brain (`centralBankPolicy` / `founderTaylorDecisions`) and its `CentralBankParams` / `DEFAULT_CB_PARAMS` — drives the warmup founder and every peer CB. |
| `governors.ts` / `governorPersonality.ts` | Per-nation CB governor succession + reaction-param differentiation: `rotatePeerGovernors` (now runs the shared confirmation vote headless + accumulates personality-weighted traits) / `currentGovernor` / `effectiveCbParams` / `archetypeBaseParams`, per-archetype personalities (`ARCHETYPE_PERSONALITY` / `generateGovernor`), and the trait-affinity picker (`traitAffinity` / `pickBestCard`). |
| `archetypes.ts` | Country sector-composition presets (`COUNTRY_ARCHETYPES`), consumed by `nations.ts` (`sectorParamsFor` → `generateCountryEconomy`) to build each nation's real sectors. |
| `events.ts` | World-event catalog and per-nation effect aggregation (`aggregateCountryEffects`). |
| `traits.ts` / `election.ts` / `chairmen.ts` | Trait catalog (18 all-positive specialised buffs) + `combineModifiers`; the 13-ballot confirmation vote, margin-tiered 3-card draft, and the pure election-flow state machine (`begin`/`cast`/`confirm`/`installChallenger`) shared by player + headless peers; chair records + tenure stats. |
| `clamp.ts` | `softClamp` / `softFloor` limiters. |
| `publish.ts` | Noisy, no-lag official stat releases: `publishInterimStats` (monthly CPI+U) and `publishQuarterlyStats` (adds GDP). |
| `rng.ts` / `normal.ts` | Seeded PRNG and normal sampling. |
| `*.test.ts` | Unit tests + the scenario/printing harness. |

UI lives in `src/ui/` (tabs: Economy/Dashboard, Sectors, Households, Foreign, Markets,
History, News & events, Chairman, plus the Policy panel). State/persistence in
`src/state/`.
