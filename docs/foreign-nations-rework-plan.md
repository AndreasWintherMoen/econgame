# Foreign-nations rework — full parity + nation POV

**Decision locked:** full parity — every foreign peer becomes a *complete* home-equivalent
economy, driven by an AI that sets the same 7 policy levers the player does; and the UI
gains a **nation POV** mode (navigate into any country, see the whole app from its point of
view, read-only).

This doc is the living roadmap. It supersedes the thin-stub peer model described in
`docs/ARCHITECTURE.md` → "What's a stub" / "Known weak spots" (foreign nations).

---

## ⮕ CURRENT STATUS (updated 2026-06-02) — read this first

**DONE:** Phases 0–5 (full peer economies + nation-POV UI). **Phase 6 Thread A** (per-archetype
governor *personalities* + procedural governors) and **Thread B** (FX-intervention + reserve-ratio
CB rules) + a round of **FX correctness fixes**. **Commodity-cycle channel**: signed per-nation
`commodityExposure` → terms-of-trade output + importer cost-push + petrocurrency FX, off a slow
supercycle + fast/event component; Markets "Commodity price index" chart. **Multilateral-FX / trade
rework (item 2 below) — DONE 2026-06-02** (7 staged commits): a multilateral READ-LAYER over the
retained home numeraire. 187 tests green. All committed.

**REMAINING work, in the agreed implementation ORDER (decided 2026-06-02 — sequenced to minimise
rework):**

1. ~~**Commodity-cycle channel**~~ ✅ **DONE.** Follow-up (commodity-event upward asymmetry) was
   fixed by the events overhaul's `commodityEventMeanOffset` re-centring — see
   `docs/events-overhaul-build-plan.md`.
2. ~~**Multilateral-FX / trade rework**~~ ✅ **DONE 2026-06-02.** Built as a read-layer (no FX-state
   migration): `computeNationTrade(self, partners)` — home (numeraire, fxVsHome 1.0) and every peer
   alike — derives each nation's effective FX index + net-export drag from cross-rate ratios off a
   FROZEN prev-tick frame (one-tick lag, RNG-free, order-independent). Shipped in 7 swept stages:
   (0) world-demand-proxy scaffold; (1) intervention bilateral-routing — FX intervention now moves the
   cross-rates **persistently** (mean-reverts via PPP; necessary for the chart + currency war —
   `fxInterventionElasticity` is the feel dial, see Phase-5 note); (2) peer FX feeds own output;
   (3) peer↔peer trade contagion; (4) home migrated onto the symmetric engine (computeHomeTrade
   deleted; home tail unchanged); (5) currency-war stress test (bounded by PPP + reserves + clamp);
   (6) world-demand→commodity coupling (`commodityWorldDemandGain` 0.5, conservative, doesn't fatten
   home's tail); (7) UI/test/docs. KNOWN edges flagged for later: fxAnchor is frozen (a slow anchor
   crawl would soften the currency-war ratchet); peer event-HOST selection is order-dependent (an
   events-system issue → the events overhaul should roll per-nation events on id-salted sub-streams);
   general FX import-cost-push (depreciation → own inflation) deferred. SCHEMA → 32.
3. ~~**Events-system overhaul**~~ ✅ **DONE 2026-06.** Symmetric per-nation events on id-salted
   sub-streams (killed the host-order-dependence), effect envelopes, chained boom→bust, vulnerability-
   gated crises, archetype affinities, global broad-output, the commodity mean-offset, and a per-nation
   colour-graded news UI. Plan + as-built record: `docs/events-overhaul-build-plan.md` (the old
   `events-overhaul-plan.md` / `event-envelopes-plan.md` directions were folded in and retired; the
   as-built model now lives in `docs/ARCHITECTURE.md`).
4. **Nation-picker** (+ batch the small polish here) — the CAPSTONE: do it LAST so "play as any
   archetype" inherits all the above for free with minimal rework. The kept-on-file basket-numeraire
   stepFx generalization (symmetric carry vs world-average) is the FX piece to revisit here. Small
   polish backlog: cap the FX-intervention lever; the observe-a-peer UserInfo identity leak; the
   TopBar/output-gap true-state peeks.

*Why this order:* events-after-multilateral and nation-picker-last are the firm constraints; commodity
led as a warm-up and multilateral is now the completed foundation.

---

## 1. Why, and what "done" looks like

Today the 5 peers are a **mean-field stub**: a handful of aggregate equations (one IS gap,
one Phillips inflation, an anchored expectation, a smoothed Taylor rate, an FX rate, an
equity index) with **no economy underneath** — no sectors, households, credit, or markets.
That's why their history charts look fake and why they throw cartoon inflation (15–43%) and
rates (7–26%): a loose inflation soft-clamp (~30–60%) plus oscillation-prone Taylor momentum
terms, with no real economy to damp them. The docs already concluded tuning the stub further
is a dead end ("the ceiling is low by construction").

**The player only ever controls 7 levers** (the Policy tab: policy rate, discount rate,
reserve ratio, QE/QT flow, forward-guidance rate path, housing LTV cap, capital-ratio min;
FX intervention is the 8th standing order). Every other tab is read-only. So a believable
foreign central bank is *tractable*: feed it the same information the player sees and let it
fine-tune the same levers. We already do a primitive version of this — the 10-year warmup is
driven by `founderTaylorDecisions`, which emits a full `Decisions` object every quarter and
steps the full home economy on it.

**Done =**
- Each of the 6 countries (1 home + 5 peers) is a full economy stepped by **one shared
  engine**. Peer history charts look as believable as home's.
- Each peer's central bank is run by an AI reaction function that uses the levers the way
  real central banks do, with a per-archetype *personality* (the petrostate tolerates more
  inflation; the financial hub is macroprudentially active; the manufacturing exporter is
  hawkish).
- You can click into any nation and see the **entire existing UI** rendered from its POV at
  `/nations/{id}`, with a back button and all interactive controls disabled. This doubles as
  the AI debugger: jump into the AI's seat, see what it saw, compare to what you'd have done.
- The home economy is **behaviorally unchanged** by the refactor (verified against the
  existing test harnesses).

---

## 2. State map (what we learned from the code)

### 2a. Country-specific vs. world-global

`MacroState` (`src/sim/types.ts:68`) is almost entirely **one country's economy**. The only
**truly world-global** fields:

| Global field | Where | Note |
|---|---|---|
| `week` | types.ts | shared time tick |
| `commodityShock` | types.ts:120 | global oil/commodity AR(1); every country applies it via its own `commoditySensitivity` |
| `activeEvents` | types.ts:127 | world event list; each event targets home and/or specific peers |
| `levelShock` | types.ts | ambiguous "money-market jitter" — provisionally global; resolve during Phase 1 |
| RNG (`rng`, `noiseRng`) | RunState | one shared stream today |
| chair/persona, `chairmen` | RunState | the *player* is home's chair; peers get AI "chairs" |

**Everything else is country-specific** and must exist per country: `policyRate`,
`discountRate`, `reserveRatio`, `cbBalanceSheet`, `qeFlowQuarterly`, `housingLtvCap`,
`capitalRatioMin`, `inflation`, `inflationExpected`, `inflationExpectedShort`, `outputGap`,
`realGDP`, `potentialGDP`, `unemployment`, `naturalUnemployment`, `credibility`,
`inflationTarget`, `guidance` (rate path), `realRateGapBuffer`, `tpShock`, `markets`
(yield curve + term premium + equity), `sectors[]`, `tiers[]` (households), `fxIndex`,
`fxFlowQuarterly`, `fxReserves`, `equityEMA`, `financialStress`.

### 2b. How history & saves are stored (the memory constraint)

- `run.history` is appended **every week** (`src/state/store.ts:~226`), holding the **full
  deep `MacroState`** (all sectors, tiers, yield curve, peers). ~2–3 KB/snapshot, ~1560
  snapshots per 30-year run → ~4 MB raw / ~8 MB serialized today.
- Six full economies at weekly resolution ≈ **6×** that.
- **Decision (2026-06-01): weekly snapshots for all six nations.** The user has ample RAM
  (128 GB), so the in-memory cost is a non-issue, and the on-disk IndexedDB save (the only real
  limit — disk, not RAM; modern browsers allow GBs) is only tens of MB even for a 40-year,
  6-nation run. No decimation; peers get the same chart fidelity as home. Phase 4 is therefore
  just a "confirm the save size is sane" verification, not a decimation scheme.
- `persistence.ts` gates on exact `SCHEMA_VERSION` (currently 26) with **no migration** — a
  shape change bumps it and rejects old saves. Per CLAUDE.md, breaking saves is fine.

### 2c. Coupling points (home ↔ peers), today

- **Commodity shock:** global; each peer applies it via `commoditySensitivity` (peerStep.ts:65).
- **Trade/FX:** `computeHomeTrade` (peerStep.ts:337) reads all peers' `fxVsHome` + `outputGap`,
  weighted by `gdpShare × openness`, to produce home's FX index + net-exports gap contribution.
  **One-tick lagged** (peers stepped, then home reads them). Peers do *not* see home's gap or
  credibility — only the real-rate differential via UIP.
- **Events:** each `ActiveEvent` carries `targets` (shipped as `targets`, not the planned `peerTargets`); effects aggregated per-country via `aggregateCountryEffects`.

### 2d. RNG

One shared `rng` stream; peers draw in fixed order after home's shocks. **Planned
improvement:** per-country sub-streams derived from the master seed, so a country's
randomness is independent of how many countries exist / their order. Breaks determinism vs.
old saves (fine).

### 2e. UI state-sourcing (the POV constraint)

- App shell `src/ui/App.tsx`; **tab state is local `useState`, not the store**; 9 tabs.
- **Every tab hard-codes home**: `useGameStore((s) => s.run)` + `currentMacro(run)` /
  `run.history` / `run.releases`. (TopBar, PolicyPanel, Dashboard, Sectors, Households,
  Markets, History, Events, Chairman, Foreign all follow this pattern.)
- **No routing library exists.** Only URL use today is reading a seed from `location.search`.
- **All interactive controls live in PolicyPanel** (~41 handlers, all `patchPending(...)`),
  plus the header's "Next Quarter" / skip buttons and SavesPanel.
- `ForeignTab.tsx` already renders a per-peer detail view (`PeerDetail`) from
  `run.history[].peers[]` — largely obsoleted by the POV approach (the tab becomes a nations
  list; the whole app becomes the "detail view").

---

## 3. Target architecture

**Minimal-churn state split (recommended).** Keep home's economy fields at the *top level* of
`MacroState` (so existing home code & UI keep working), and upgrade peers from stub to the
same rich shape:

```
CountryEconomy   // all country-specific fields (policyRate … financialStress, sectors, tiers, markets, fx…)
MacroState  =  CountryEconomy
             & { week, commodityShock, levelShock, activeEvents,
                 peers: CountryEconomy[] }     // home is the top level; peers are full economies
```

- `CountryEconomy` contains **no** `peers`/`week`/events (those are world-level) → no recursion.
- A new **`stepCountry(economy, decisions, worldCtx, rng, config, mods) → { economy, events }`**
  is extracted from today's home pipeline. Home is stepped by destructuring the top-level
  fields into a `CountryEconomy`, stepping, and spreading back; each peer is stepped directly.
- A thin **world loop** (`stepWorld`, effectively today's `step`): evolve global shocks + roll
  events → step every country (home with the player's `Decisions`, peers with their AI's) →
  resolve trade/FX coupling across countries → assemble the new `MacroState`.
- A shared **`centralBankPolicy(economy, observedStats, config, personality) → Decisions`** —
  the generalized, leveled-up founder rule — drives every non-player central bank (and the
  home warmup).
- UI gains accessors **`viewedEconomy(run, id)` / `viewedHistory(run, id)` /
  `viewedReleases(run, id)`** returning a uniform `CountryEconomy`(+history/releases) for home
  (top-level) or any peer. Every tab reads through these instead of `currentMacro(run)` etc.

Why this shape: it protects the working home sim (the #1 priority) by keeping home's fields
where they are, turning a terrifying whole-codebase type migration into a contained
extraction + a peer upgrade.

**Home is just the player-flagged archetype nation.** There are already six archetypes in
`archetypes.ts` — the five peers plus a `"advancedServices"` advanced-services one that home implicitly
*is*. Principle: **all six nations are built by one uniform generator from their archetype
(sector composition + dynamics profile); the only thing that makes home special is a "player"
flag.** At world-generation we build six `CountryEconomy` objects, then place the
player-flagged one in the home (top-level) slot and the other five in `peers[]`. Generation is
symmetric; storage keeps home cheap (minimal churn). This delivers the longer-term goal — *home
is no longer a hand-named special case, and "choose which nation you play as" is just picking
which archetype gets the player flag at startup* — **without** the riskier "rip every home
field into a uniform `countries[]` array" refactor. (You're appointed to one central bank and
run it; nation choice is a startup decision, not a mid-game swap, so top-level home is fine.)
Concrete near-term tasks this implies: give the `"advancedServices"` archetype a fixed name + a dynamics
profile, and remove the country-name field from the setup screen (the name comes from the
archetype, like the peers'). The nation-*picker* UI itself is deferred (see Phase 6 / future).

---

## 4. Phased plan

Each phase is independently testable and committable; the home sim is never left broken.

### Phase 0 — Level up the warmup/founder central-bank AI *(standalone win + the AI foundation)* — DONE 2026-06-01
**Done:** restructured `founder.ts` into one reaction rule per lever (the seed of the shared CB
brain). Added **QE at the ZLB** (expand the balance sheet when the rate is pinned at the floor
and the Taylor rule still wants to ease; taper back toward neutral on recovery) and a
**countercyclical macroprudential lean** (tighten housing LTV as housing leverage builds; raise
the capital buffer in credit booms, release it in high financial stress — keyed off the smooth
leverage signal, quantised with a deadband at default). FX intervention / reserve ratio /
guidance deliberately left at defaults (FX is a managed-float *personality* trait for peers;
guidance left null to avoid self-inflicted surprise-stress). Verified **dormant in calm** (the
200-seed warmup distribution is unchanged to 2 d.p. — mean gap −0.7%, inflation ≈ target — so no
destabilization) and **correct in regime** via 6 new unit tests in `founder.test.ts` (QE
engages/tapers; LTV tightens in a housing boom; capital buffer rises in a broad boom and
releases under stress; everything dormant in calm). 143 tests pass. *(Note: the warmup mean gap
is −0.7% / 35% positive, more recessionary-skewed than the docs' stale "−0.3% / 46%" — that's
the current rate-rule baseline after the households + recessionary-bias work, not introduced
here; re-centring it is broader-calibration work, out of Phase 0 scope.)*

Original scope notes:
The founder (`src/sim/founder.ts`) only actively moves the **policy rate** (discount just
trails it); reserve/QE/guidance/LTV/capital/FX are pinned at defaults, and it may not read
signals added since it was written. Turn it into the **shared CB brain**:
- Audit available signals vs. what it reads; wire in the missing ones (credibility,
  financial stress, sector credit-growth/leverage, FX deviation, the two-horizon expectations).
- Add reaction rules for the other levers, each firing only in the regime where real CBs use
  it: **QE/QT** near the zero bound (or to lean on the term premium), **FX intervention** to
  defend a currency far from fair value (reserves permitting), **LTV cap + capital-ratio**
  macroprudential leaning into a credit/leverage boom, and an optional **guidance rate path**
  consistent with the Taylor projection. Conservative by default — must not destabilize warmup.
- **Acceptance:** `founder.test.ts` warmup-distribution checks stay centred/sane; ideally the
  inherited-start distribution *improves* (more runs near zero-gap neutral). Commit.

### Phase 1 — Extract `stepCountry` (engine refactor, home-only, behavior-preserving) *(highest risk)*

**Sub-step 1a — DONE 2026-06-01.** Split `types.ts` into `CountryEconomy` + `MacroState extends
CountryEconomy & {week, commodityShock, levelShock, activeEvents, peers}` (an intersection with the
identical field set → transparent to every call site; `step`'s signature is unchanged). Extracted
`stepCountry(prev, decisions, ctx, rng, config, mods) → {economy, events}` from the monolith: the
world loop (`step`) now owns the world-level bits (cull/roll events, the five background-shock
draws, the peer-stub loop, the FX/trade coupling) and hands a `CountryStepContext` to `stepCountry`,
which runs the per-country pipeline (decisions/guidance/surprise, real rate, sectors, tiers,
aggregates, expectations, credibility, markets). `levelShock` resolved as **world-global**; `tpShock`
stays **country-specific**. Peers remain the `PeerCountry` stub (Phase 2). The single RNG stream and
its exact draw order are preserved, so home is **bit-identical** — proven by a true old-vs-new
fingerprint comparison (ran the actual HEAD code): identical SHA across **neutral + non-neutral
mods × 14 decision scenarios × 10 seeds × 80 quarters**, capturing the full state (peers, sectors,
tiers, markets) + the event stream + event ordering on co-firing ticks. 143 tests green; typecheck
clean. A 4-lens adversarial audit (RNG-order, field-mapping, mods-threading, edge-paths) returned
PASS with no defects.

**Sub-step 1b — DONE 2026-06-01.** Switched the economy RNG from one shared stream to per-country
sub-streams. Each tick `step` draws ONE entropy value from the master stream and derives
independent, salted sub-streams (`mix32` splitmix-style avalanche + FNV-1a id hash, in `rng.ts`):
a world-event stream, the two world-global shocks (level + commodity) on that same world stream,
home's stream (salted "home"), and one per peer (salted by its id). The master advances exactly one
draw per tick regardless of how much any sub-stream consumes — so a country's randomness is now
independent of event rolls, of peer draws, and of nation count/order. `step`'s signature is
unchanged (still takes the master `rng`); store/founder/tests are untouched. This intentionally
changes per-seed trajectories (bit-identity is gone), so the bar is behavioral, and it's met: 144
tests green — determinism, every relationship test, save/load determinism, the warmup distribution,
plus a NEW test proving home is byte-identical when the peer set is reversed / reduced / emptied
(events + trade coupling off) — the independence guarantee Phase 2 relies on. Spiral floor (deepest
−11.2% vs −11.8% baseline) and warmup distribution (mean gap −0.55% vs ~−0.7%, 37% positive) sit
within seed noise; a 30-year trajectory and the live app (10y warmup populates, no NaN, old save
gracefully rejected) are both sane. SCHEMA bumped 26→27 (shape unchanged, but the RNG regime
changed, so old saves are rejected to keep a run's noise consistent end-to-end). Two knife-edge
boundary assertions (a near-zero healthcare gap's sign; a ~46 bp breathing peak vs a 50 bp floor)
were re-tuned to test the mechanism rather than one exact noise draw.

**Phase 1 COMPLETE.** Next: Phase 2 — promote peers to full economies via the uniform nation
generator (consume `archetypes.ts`), step each through `stepCountry` with `centralBankPolicy`, and
build the `stepWorld` loop.

- Introduce `CountryEconomy`; restructure `MacroState` per §3 (home fields stay top-level).
- Extract `stepCountry` from the home pipeline; route home through it; resolve the `levelShock`
  global-vs-country ambiguity. Peers may stay on the *old stub* this phase (the goal is purely:
  prove home is unchanged through the new structure).
- Add per-country RNG sub-streams (master seed → derived streams).
- **Acceptance:** home behaves the same — `step.test.ts` relationships hold, the scenario
  harness trajectories look unchanged, `recessionary-bias.measure.test.ts` floor unchanged
  within noise. (Bit-identical to *old saves* is **not** required — no backcompat.) SCHEMA bump.
  This is the scariest phase; do it alone, prove home unchanged, commit.

**Phase 1 execution detail (captured 2026-06-01 with full survey context — follow this):**
Split the scary refactor into TWO sub-steps with different, complementary safety nets:
- **1a — pure extraction, keep the EXACT same RNG draw order → verify BIT-IDENTICAL.** Introduce
  `CountryEconomy` (the country-specific fields from §2a) and make `MacroState = CountryEconomy &
  { week, commodityShock, levelShock (resolve as global), activeEvents, peers: PeerCountry[] }`.
  **Peers STAY the stub this phase** — `peers` remains `PeerCountry[]`, not `CountryEconomy[]`
  (that's Phase 2). Extract `stepCountry(economy, decisions, worldCtx, rng, config, mods)` from the
  home pipeline; the outer `step`/`stepWorld` keeps the world-level bits (cull/roll events, evolve
  the commodity shock, step the peer stubs, compute the trade/FX context) and then calls
  `stepCountry` for home with that context. **Do NOT change RNG threading yet** — keep the single
  stream and the identical draw order, so the same seed produces a BIT-IDENTICAL run. That gives a
  perfect test: assert `step` output is unchanged for many seeds. This sub-step is a pure refactor.
- **1b — per-country RNG sub-streams → verify BEHAVIORAL equivalence.** Only after 1a is proven
  bit-identical, switch to per-country derived RNG streams (master seed → home stream + per-peer
  streams). This DOES change trajectories per seed (draw order changes), so the bar drops to
  behavioral: relationship tests hold, warmup distribution unchanged, spiral floor within noise.
  Isolating this as its own sub-step means the one change that *can't* be bit-checked is the only
  thing in flight.
- **Capture a baseline BEFORE touching anything:** record the spiral floor (`recessionary-bias.
  measure.test.ts`), `make test` (143 pass), and a few seeds' 30y home trajectories — that's the
  "before" to compare against. Under ultracode, a workflow can fan this out (N seeds × M metrics,
  pre/post) plus an adversarial "find where home diverged" pass.
- Then SCHEMA bump + update call sites (founder/peer/UI/init/persistence) for the new shape; commit.

### Phase 2 — Promote peers to full economies (sim) — DONE 2026-06-02 (commit 7b2d89c)
**Done:** `nations.ts` builds every nation (home + 5 peers) from its archetype sector composition
(`archetypes.ts`, finally consumed) + a structural `NationProfile` (r*, target, trade weights, FX
dynamics); home is the player-flagged `advancedServices` archetype and reproduces the old home seed.
`CountryEconomy` gained id/name/archetypeId/profile + bilateral fxVsHome/fxAnchor/fxShock;
`MacroState.peers` is now `CountryEconomy[]`. The world loop steps each peer through the SAME
`stepCountry` as home (its CB = the shared `centralBankPolicy`, deciding quarterly, on its own RNG
sub-stream + neutral-rate config + sector params), then evolves its bilateral FX (`stepFx`).
`events.ts` `aggregateCountryEffects` unifies host (rich) vs target (thin) event effects so events
drive every nation's full pipeline. SCHEMA 27→28. **Verified:** 144 tests green; a 30y×30-seed sweep
+ a live warmup show all 6 nations believable & distinct (EMs run hotter w/ weaker FX, advanced
economies anchored ~2%) — no cartoon inflation/rates, none exploding; warmup 6 economies in ~113 ms.
**Deferred to Phase 6 (by the user's "one brain, tune params per archetype" decision):** per-archetype
CB *personality* (Taylor aggressiveness, crisis damper, managed-float FX), the continuous
commodity-cycle channel, and multilateral (peer↔peer, peer←home) trade — peers are home-centric/closed
to trade-in for now. Original scope notes below.

- Build **one uniform nation generator** that turns an archetype into a full `CountryEconomy`
  — **finally consume the parked `archetypes.ts` sector compositions** (energy-heavy, agrarian,
  finance-heavy, …) plus the `ARCHETYPE_PROFILES` dynamics knobs. Households, sectors, yield
  curve, markets, credit, financial stress, CB balance sheet. **Home is regenerated through this
  same path** as the player-flagged `"advancedServices"` archetype (give that archetype a fixed name + a
  dynamics profile). The player flag is the only asymmetry.
- Step every peer through `stepCountry`, with `centralBankPolicy` (Phase 0) producing its
  `Decisions`. Build the `stepWorld` loop.
- Generalize the coupling: multilateral trade/FX (extend `computeHomeTrade`), keep the global
  commodity shock + event targeting. Decide whether peers now also feel home's cycle (trade)
  symmetrically.
- Each peer needs a procedural **warmup** too (so it joins with ~10y of believable history).
- **Acceptance:** peer histories look believable (no cartoon inflation/rates); home still sane;
  spiral floor unchanged; multi-decade sweep shows peers cycling, not exploding or flatlining.

### Phase 3 — Per-country published-stats streams + peer AI on releases — STREAMS DONE 2026-06-02 (commit 74a1e84)
**Done:** every foreign nation publishes its own noisy/lagged release stream (`RunState.peerReleases`,
keyed by nation id) on the same cadence as home, via the store (`publishPeerReleases`), drawing
per-(nation×week) measurement noise that's independent across nations and never perturbs the economy.
`publishQuarterlyStats` takes the nation's `sectorParams`. SCHEMA 28→29. Verified live (5 streams,
120 releases each, released CPI noisily ≠ true). **Deferred:** the second half — each peer's CB acting
on its OWN released stats (info handicap) — peer CBs stay on true quarterly state for now; the clean
version wants the store to drive every CB (releases live at the store layer, not the pure sim), a
larger refactor with small behavioral upside. Original scope below.

### Phase 4 — History/memory verification — DONE 2026-06-02 (no code; measurement only)
**Done:** measured a 6-nation save — ~17.7 MB at 10y → ~70 MB extrapolated for a 40-year run (the
full weekly history is the bulk, ~34 KB/week; per-nation releases add <1 MB/10y). Within IndexedDB
limits; write 36 ms; the full write→IndexedDB→read→deserialize→boot round-trip works (autosave reload
restored 521 weeks + all 5 peer release streams, schema 29). Weekly snapshots for all six confirmed
viable — no decimation needed, as planned. Original scope below.
- Give every country its own noisy/lagged **releases** stream (generalize `publish.ts`).
- Have each peer CB act on its **own releases** (the same information handicap the player has on
  home) — the honest parity version, and it keeps the debugger truthful.
- **Acceptance:** peer behavior stays sane under the information lag; POV renders peer releases.

**Original scope (history/memory verification):**
- Weekly snapshots for all six nations (decision §2b — no decimation). Measure real save size
  on a long 6-nation run; confirm IndexedDB write/read and load times are fine. Only revisit
  decimation if something surprises us.
- **Acceptance:** a 40-year, 6-nation save writes, loads, and renders all nations' charts; size
  and load time sane.

### Phase 5 — UI: nation POV + observer mode + routing — DONE 2026-06-02 (commit 4a4ef12)
**Done:** click a nation → the whole app renders from its seat, read-only. Store gains
`viewedCountryId` + `setViewedCountry`, synced to a `?nation=<id>` deep link (lightweight, no
router; resets to home on new run). `useViewedRun()` (src/ui/useViewed.ts) returns a SYNTHETIC
`RunState` whose `history`/`releases` are swapped to the viewed nation's — so each read-only tab
needed only a one-line change (`s.run` → `useViewedRun()`) and all its `currentMacro`/`run.history`/
`run.releases` code renders the viewed nation unchanged. Economy/Sectors/Households/Markets/History/
TopBar routed through it. Observer mode: a banner + "Back to <home>" button, Policy + Chairman tabs
hidden, Next Quarter disabled (time advances from home only). ForeignTab gained an "Enter view →"
button per nation. RunSetup's editable country-name field removed (home's name comes from its
archetype; static "Westoria" note). Verified live (entered Zayambe's POV → its full economy renders,
URL synced, Back restores the home game; home play untouched). 144 tests green. **Deferred polish
(small):** AI-reasoning debug overlay (why the peer CB chose its last move — wants `centralBankPolicy`
to emit a reasoning trace); UserInfo panel still shows the player's identity in a POV; the Foreign
tab keeps "vs home" framing (peer-relative multilateral view is Phase 6). Original scope below.
- Add **"viewed country"** state + `/nations/{id}` URL sync (lightweight hash/search-param
  router; avoid a heavy dep unless we want react-router). Default view = home.
- Introduce `viewedEconomy/History/Releases` accessors; **route every tab through them** (the
  bulk of the UI work — mechanical, centralized via the existing `currentMacro`/`run.history`
  call sites).
- **Observer mode:** when viewed ≠ home, disable all PolicyPanel controls + header
  advance/skip + saves; show a **back button** and a clear "observing {Nation}" banner.
- Repurpose `ForeignTab` into a **nations list** (click a row → navigate into its POV).
- **Debug overlay:** in a peer POV, surface *why* the AI chose its last move (which rule fired,
  with the inputs) — turns "the AI did something weird" into a one-click investigation.
- **Remove the country-name field** from the setup screen; home's name now comes from its
  archetype (the player-facing half of "home is just an archetype nation").
- **Acceptance:** can navigate into any nation, see every tab from its POV, nothing mutable;
  back returns home; home play unaffected; setup screen no longer asks for a country name.

### Phase 6 — Calibration, personalities, polish

> **Thread A — "personalities + governors" FOUNDATION: DONE 2026-06-02** (per the user's
> "foundation solo, then tune together" call). Built the *mechanism* on neutral defaults so it's
> behaviour-preserving (economic trajectories proven **bit-identical** to pre-governor — governor
> RNG is fully isolated; 157 tests green, typecheck clean, live POV smoke-tested with 0 console
> errors). What shipped:
> - **`src/sim/governors.ts`** — `GovernorPersonality` (axes: hawkishness / gradualism /
>   macropruActivism / qeBoldness, each 0 = neutral), `applyGovernorPersonality(base, p)` (neutral →
>   identity; modest sensitivities per the conservative-tuning rule), `archetypeBaseParams(id)`
>   (returns DEFAULT_CB_PARAMS for ALL archetypes today — the one place tuning differentiates),
>   `effectiveCbParams(eco)`, `currentGovernor`, `generateGovernor`, `rotatePeerGovernors`
>   (reappoint/replace at term end, reusing chairmen.ts `rollReappointment` on current-state proxies).
> - **`CountryEconomy.governors: GovernorRecord[]`** (types.ts) — explicit stored succession list,
>   last = current (the user waived the storage concern, so no diff-reconstruction). Home leaves it
>   empty (player-chaired via `RunState.chairmen`); peers carry it. SCHEMA 29→30.
> - **stepPeerNation** derives `effectiveCbParams(prevPeer)` for the CB decision and rotates the
>   governor on quarter boundaries via a DEDICATED `"gov:"+id` RNG sub-stream (isolated from the
>   economic sub-stream → economics bit-identical; locked by a "rotating vs never-rotating peer is
>   economically identical" test). Initial governors seeded in nations.ts from `rng.getState()`
>   (read, not advanced) so world-gen draws are unshifted.
> - **POV UI**: Chairman tab un-hidden for a foreign POV (App.tsx), `ChairmanTab` branches
>   home(chairmen) vs foreign(eco.governors + personality chips + reused `computeChairmanStats`),
>   `EventsTab` reconstructs governor-appointment/reappointment milestones into the peer feed.
>
> **Thread A — personality VALUES: DONE 2026-06-02** (collaborative, user-approved sketch). Each
> archetype now has an institutional character + a governor-to-governor spread in
> **`src/sim/governorPersonality.ts` → `ARCHETYPE_PERSONALITY`** (the ONE table to re-tune later):
> energyExporter dovish (Russia/Kazakhstan); emergingAgrarian dovish+reactive+HIGH variance
> (Kenya/Pakistan); financialHub hawkish+gradualist+macropru-zealous, low variance
> (Switzerland/Singapore); diversifiedEmerging mild dove+macropru (Mexico/Indonesia); mfgHeavyweight
> hawkish+very-gradualist, low variance (Germany/South Korea); default/home neutral (player-driven).
> Governors sample their personality around the archetype center on appointment, so rotation shifts
> temperament. Safety rails: a Taylor-principle floor (effective inflation coef never < 1.05) + dial
> clamps, so no tail-sampled governor destabilises. **Verified:** `foreign-nations.measure.test.ts`
> (60-seed keepable + one-off 250-seed × 40y) — every nation's mean inflation sits on its target, no
> cartoon inflation / pinned rates / runaway slump; worst tail is HOME's own −15.1% recessionary-bias
> floor (the founder brain, not a personality), and every peer is within that envelope. 162 tests
> green, home warmup distribution essentially unchanged, Playwright-verified (personality chips show
> in the POV Chairman tab). **To re-tune after playtesting: edit `ARCHETYPE_PERSONALITY` only, then
> re-run `foreign-nations.measure.test.ts`.**
>
> **Thread B — FX-intervention + reserve-ratio RULES: DONE 2026-06-02.** Both reaction rules now
> exist in the shared brain (`founder.ts`): **`cbFxIntervention`** (a managed float leans against its
> currency's deviation from the PPP anchor — sells its own currency when appreciated/accumulates
> reserves, buys it when depreciated/spends reserves; the reserves constraint makes a thin-reserves
> EM able to fail = currency crisis) and **`cbReserveRatio`** (a PBoC-style credit-cycle tool that
> leans the required-reserve ratio against the aggregate-leverage cycle and eases under stress — the
> reserve ratio already transmits to the real rate, so no new transmission was needed). The gains
> are an exchange-rate/credit REGIME in **`archetypeBaseParams` (governors.ts → `ARCHETYPE_CB_PARAMS`)**,
> stable across governor rotations: petrostate + both EMs manage their float and steer the RRR; the
> financial hub manages its float (SNB-style) with a dormant RRR; the manufacturer + home free-float
> with a dormant RRR. Peer FX intervention is now wired into `stepPeerNation` (nudges the peer's own
> `fxVsHome` + spends/accumulates `fxReserves`, mirroring home); the POV EventsTab reconstructs FX +
> RRR decisions into the peer feed. **Verified** (the extended `foreign-nations.measure.test.ts`,
> 60-seed + one-off 200-seed × 40y): managed floats track their anchor TIGHTER than free floaters
> (mean FX deviation ~2.8–3.1% vs ~3.9%), reserves move (and hit 0 in crises) without exploding
> (peak ~500), the EMs are now MORE macro-stable (countercyclical RRR → milder slumps: Zayambe's
> worst gap −9.1%→−7.2%), and nothing breaks. 166 tests green, home warmup unchanged,
> Playwright-verified (an EM defending its currency + steering RRR shows in its own news feed).
>
> **Remaining Phase 6 (still TODO — other threads):** the commodity-cycle channel; multilateral/
> peer-relative trade+FX (would also let a peer's FX feed back into its OWN output — today it's
> home-centric); the nation-picker at startup.
>
> **Multilateral-FX thread — captured items (found 2026-06-02 during FX bug-testing):**
> - **Home FX intervention only moves the AGGREGATE index, not the bilateral rates.** Home is the
>   FX numeraire (its own rate is pinned at 1.0), so there's no single "home rate" to move; today
>   `computeHomeTrade` applies the intervention multiplier to the trade-weighted `fxIndex` directly,
>   leaving every peer's `fxVsHome` untouched. Visible symptom: intervening craters the "Westoria FX
>   index" chart but the "FX vs Westoria" cross-rate lines don't budge. NOT a correctness bug (the
>   economic effect still lands via index → net-exports), just a chart/model inconsistency.
> - **Fix sketch:** route home's intervention through the bilateral rates — when home sells, multiply
>   every peer's `fxVsHome` by `exp(homeInterventionEffect)` (clamped to [0.2,5.0]) in the world loop
>   *after* the peer step, and drop the separate `exp(−effect)` multiplier from `computeHomeTrade`.
>   The math is identical for the index (`exp(−e)` factors out of `avg(1/peerFx)`), but it now also
>   moves the cross-rates — both charts react consistently.
> - **Bonus dynamic this unlocks: currency war.** Once home's intervention pushes peers' `fxVsHome`
>   up, a managed-float peer sees its currency "appreciate" and its own `cbFxIntervention` leans
>   against it (sells its currency, accumulates reserves). Design this coherently with the full
>   multilateral matrix rather than bolting it on — it's the reason to do this here, not piecemeal.

- Per-archetype **policy personalities** (hawkish/dovish, interventionist, macropru-active,
  inflation-tolerant) + structural calibration so nations feel distinct and realistic. Because
  home is now just an archetype nation, this calibration is what makes *every* nation — home
  included — feel like a believable, distinct country. **Mechanism (decided 2026-06-02):** every
  behavioural knob is a `CentralBankParams` value (founder.ts), so the three rules the brain already
  runs (policy rate, QE, macroprudential) are *pure param tuning* per archetype. **Two levers still
  need their reaction RULE written first, then parameterising** (the brain holds both at default for
  everyone today): **FX intervention** (managed-float — turn on for the EM + petrostate archetypes)
  and **reserve ratio** (an active EM tool — PBoC-style RRR steering; advanced economies kept it
  mothballed by 2000, so home/financial-hub/manufacturer leave it dormant — realistic). Decided to
  KEEP the reserve-ratio lever (it's a real, distinct credit-tightening channel and the natural way
  to make EM nations feel EM). Forward-guidance/rate-path stays OFF for the AI (a player strategic
  tool, not a reaction-function need).
- **Foreign central-bank governors (new, agreed 2026-06-02):** give each foreign nation its own
  procedural CB governor — a name, term, reappointment cycle, and **traits that ARE its
  `CentralBankParams` personality** (a hawkish governor = higher inflation coef, etc.), so when a
  nation's governor rotates its temperament shifts. This unifies the chairman system with the
  archetype-personality system and makes the **Chairman tab meaningful inside a nation POV** (today
  it's hidden there because peers have no chairman; News/Events already shows world-events-only in a
  POV with a note pointing here). Requires: per-nation chairman state (a `chairmen`/governor field on
  each nation or a parallel store map), a per-nation reappointment cycle, and surfacing it in the POV
  Chairman + News tabs (incl. a peer's own event log).
- Re-tune the FX/trade coupling now that peers no longer run chronically over-tight (this also
  clears the long-pending FX/trade item in `recessionary-bias-plan.md` / ARCHITECTURE weak
  spots, and lets us revisit the `fxAnchor`/PPP band).
- Multi-decade, multi-seed sweeps across all 6 economies; tighten anything that drifts.
- **Deferred / future:** a **nation-picker** at startup ("play as the energy exporter") — now
  cheap, since generation is already uniform and the player flag is the only special-casing.
  Just a setup-screen control that flags a different archetype as the player's.

**Cross-cutting:** determinism tests for the world loop; SCHEMA bump; perf/memory measurement;
keep ARCHITECTURE.md updated as each phase lands.

---

## 5. Key risks & mitigations

| Risk | Mitigation |
|---|---|
| **Denting the working home sim during the extraction** (Phase 1) | Minimal-churn state split (home stays top-level); isolate Phase 1; gate on the scenario + recessionary-bias + step.test harnesses; no bit-identical requirement, just behavioral sanity. |
| **Save/memory bloat** | Home-weekly / peers-quarterly snapshots (~1.4×, not 6×); measure on a long run in Phase 4. |
| **Peer AI looks one-dimensional** (only ever moves the rate, unlike the player's 7 levers) | Phase 0 builds out all-lever reaction rules *before* peers exist, tested on the home warmup. |
| **Peer economies inheriting the home spiral's near-instability** | Reuse home's anti-spiral machinery (expectations anchor floor, fiscal cushion) per country; sweep peer floors like we did for home. |
| **Determinism regressions** | Per-country RNG sub-streams; world-loop determinism test (same seed+decisions → identical). |
| **Performance** | Measured non-issue (~5 ms/quarter for 6 economies); revisit only if Phase 2 proves otherwise. |

---

## 6. Open decisions (with recommended defaults)

1. **State structure** — **DECIDED: minimal-churn split** (home top-level, peers full
   `CountryEconomy[]`), with *uniform generation* so home is conceptually just the
   player-flagged archetype nation (§3). This keeps the working home sim low-risk while still
   delivering the "home is an archetype nation / choose your nation later" goal. The alternative
   uniform `countries[]` array is rejected: far more churn/risk for no benefit the accessors +
   uniform generation don't already give us.
2. **Peer history resolution** — **DECIDED: weekly snapshots for all six** (user has 128 GB RAM;
   save size is tens of MB — fine). No decimation.
3. **Peer AI: released vs. true stats** — *Recommended:* its own **released** stats (true
   parity). Phase 3, so it doesn't block the core.
4. **Routing** — *Recommended:* lightweight hash/search-param sync, no heavy dependency, unless
   we later want react-router's nesting.
5. **Time advance inside a peer POV** — *Recommended:* observer mode is fully read-only; advance
   time from the home view. (Simplest, clearest.)
6. **Symmetric trade coupling** — should peers feel home's cycle the way home feels theirs?
   *Recommended:* yes, once peers are full (multilateral), but start home-centric and add
   symmetry in Phase 2.

---

## 7. Appendix — primary file references

| Area | Files |
|---|---|
| Sim core | `src/sim/step.ts`, `types.ts`, `init.ts`, `config.ts`, `time.ts` |
| Peers (to rework) | `src/sim/peers.ts`, `peerStep.ts`, `archetypes.ts` (parked sector data) |
| CB AI seed | `src/sim/founder.ts` (+ `founder.test.ts`) |
| Subsystems to per-country | `sectors.ts`, `households.ts`, `markets.ts`, `publish.ts` |
| Events coupling | `src/sim/events.ts` (`aggregateCountryEffects`, `targets`) |
| Persistence | `src/state/persistence.ts` (SCHEMA_VERSION gate), `src/state/store.ts` (history append) |
| UI shell + tabs | `src/ui/App.tsx` (+ all `*Tab.tsx`, `TopBar.tsx`, `PolicyPanel.tsx`) |
| Verification | `step.test.ts`, `scenarios.test.ts`, `recessionary-bias.measure.test.ts`, `founder.test.ts` |
