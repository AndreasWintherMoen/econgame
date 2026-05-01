# econgame — Economic Model

This is a working spec, not academic macro. The goal is a model that:

- produces familiar dynamics (Phillips curve trade-off, transmission lags, business cycles, banking distress, FX feedback);
- reacts plausibly to all eight player tools;
- generates emergent crises from sectoral imbalances + stochastic shocks;
- runs fast enough for a quarterly tick to feel instant.

We borrow ideas from textbook macro (Phillips curve, Taylor rule, IS-LM, Mundell-Fleming) but stay computational rather than analytic.

## Architecture overview

The simulation is a pure function:

```ts
step(state: WorldState, decisions: PolicyDecisions, rng: RNG) -> WorldState
```

`WorldState` contains:

- **HomeCountry** — the player's country, with macro, sectoral, agent, banking, and balance-sheet sub-states.
- **PeerCountries** — array of foreign countries, each with a slimmer state.
- **GlobalState** — commodity prices (oil), global risk appetite, world demand index.
- **Markets** — yields by maturity, equity index, FX rates vs. each peer.
- **PublishedStats** — the lagged, noisy, revisable view shown to the player. Separate from truth.
- **History** — append-only log of past states (or sampled snapshots) for graphs.
- **Events** — log of what happened this tick (decisions, shocks, releases, news).

Each tick proceeds in **phases**, in order, so feedback edges are explicit:

1. **Apply decisions** — player's tools modify policy variables and announce forecasts.
2. **Foreign step** — peers move their own rates and update their states.
3. **Shock roll** — sample stochastic shocks (oil, sentiment, geopolitics, productivity).
4. **Sector step** — each sector updates output, employment, prices, leverage, credit demand.
5. **Banking step** — banks update balance sheets, lending capacity, capital, distress.
6. **Aggregate step** — roll up sectoral output to GDP, inflation, unemployment.
7. **Markets step** — re-price yield curve, equities, FX given new state and announcements.
8. **Publish step** — emit lagged, noisy official statistics; revise prior estimates.
9. **Reappointment / mandate step** — every N quarters, evaluate mandate proximity & political pressure.

Each phase is its own module with a clean signature; this keeps testing tractable.

## State variables (high level)

### HomeCountry — macro
- Real GDP, potential GDP (slow-moving), output gap.
- Headline & core CPI inflation, expected inflation (adaptive + anchored mix).
- Unemployment rate, natural rate (slow-moving).
- Policy rate (FFR), discount rate, reserve ratio.
- Central-bank balance sheet (assets by class, liabilities, reserves).
- Credibility (0–1).
- Government variables exposed but not player-controlled: deficit, debt/GDP, tax pressure (treated as exogenous AR(1) processes with occasional regime shifts).

### HomeCountry — sectoral (~10 sectors)
Initial sector list (calibrated names; configurable):
1. Housing/construction
2. Financial services
3. Manufacturing (durable goods)
4. Manufacturing (nondurable)
5. Energy
6. Tech
7. Retail/consumer services
8. Healthcare
9. Government services
10. Agriculture

Per sector: real output, employment share, price level (sector CPI), leverage, credit growth, inventories, capacity utilization, sector-specific sentiment.

### HomeCountry — agents (~5 income tiers)
Tiers from lowest to highest income share. Per tier: income, consumption, savings rate, debt level, debt service ratio, default rate, sectoral consumption mix.

Heterogeneity matters because rate moves hit tiers asymmetrically (high LTV households hurt by hikes; savers helped).

### HomeCountry — banks (10–20 named entities)
Per bank: total assets, loan book by sector, securities portfolio, deposits, capital, capital ratio, NIM, NPL ratio, distress flag, interbank exposures (sparse adjacency among banks). Banks have idiosyncratic risk appetite.

### Markets
- Yield curve (key maturities: 3m, 1y, 2y, 5y, 10y, 30y).
- Equity index (overall + per sector).
- Corporate spreads (IG / HY).
- FX rates vs. each peer.
- Commodity prices (oil at minimum; can extend).

### Foreign peers (3–5 + ROW)
Per peer: GDP growth, inflation, policy rate, output gap, FX vs. home currency, openness coefficient, trade flow with home (share of home exports/imports). Each peer has a Taylor-rule reaction function.

## Mechanisms

### Aggregate demand (IS-style)
Real output growth this quarter is a function of:
- lagged real rate (policy rate − expected inflation), with 2–4 quarter transmission lag,
- credit growth (driven by banking system capacity),
- household consumption (depends on income, debt service, sentiment),
- net exports (depends on FX, foreign demand, relative prices),
- fiscal impulse (exogenous).

Output gap = (Y − Y\*) / Y\*. Potential output Y\* drifts with productivity (slow AR(1)).

### Phillips curve (expectations-augmented)
```
π_t = α · π^e_t + (1−α) · π_{t-1} + β · output_gap_{t-1} + γ · supply_shock_t + ε
```
- π^e = inflation expectations, anchored toward target by **credibility**.
- High credibility → α high → inflation pulled toward target faster.
- β tunes Phillips slope.
- Supply shocks come from oil, FX pass-through, sectoral capacity.

### Unemployment (Okun's-law style)
Unemployment moves inversely with output gap, around the natural rate (slow-moving). Sectoral employment shifts are layered on so a sector-specific bust raises unemployment even if aggregate gap is mild.

### Monetary transmission
- **Policy rate** moves the short end of the yield curve immediately, the long end via term-premium + expectations of future short rates (so forward guidance changes the long end even without a current rate move).
- **Discount rate** affects bank funding costs at the margin and signals tightness.
- **Reserve requirements** scale bank lending capacity directly.
- **OMO (QE/QT)** changes the central-bank balance sheet, which compresses/widens term premium and moves long yields, equity, and FX. Modelled as a shock to term premium and a credit-easing channel.
- **Forward guidance** moves expected rate path and hence long yields and inflation expectations. Effect size scales with credibility.
- **Macroprudential** caps directly limit credit growth in target sector(s); also raise effective lending rate in that sector.
- **FX intervention** buys/sells foreign currency, moving FX rate; effect persistence depends on sterilization and reserves.
- **Emergency liquidity** activates conditional on banking stress: lowers bank distress probability, restores interbank lending, but costs credibility if used pre-crisis.

### Credibility dynamics
Credibility ∈ [0, 1]. Updates from:
- forecast hits/misses (forward guidance accuracy);
- inflation deviation from target;
- volatility of policy moves (zig-zagging hurts);
- emergency tool use (large balance-sheet expansions slowly erode it; well-timed crisis use restores it).

Credibility multiplies effectiveness of forward guidance and anchors inflation expectations.

### Banking system
Each quarter, each bank:
- updates loan book (new originations driven by sectoral credit demand and bank risk appetite, repayments, charge-offs).
- accrues interest (NIM = lending rate − funding rate).
- marks securities to market.
- recomputes capital ratio.
- if capital ratio < threshold, flagged distressed.
- if distressed and interbank exposures large, contagion spreads.
- defaults are stochastic with probability rising in distress.
- emergency facilities can intervene.

Sectoral leverage matters: a sector with rapidly rising leverage (housing during a boom, e.g.) becomes the natural fault line for the next crisis. Banks heavy in that sector go first.

### Foreign peers
Each peer runs a slim version of the same machinery:
- Aggregate output, inflation, unemployment via Phillips + IS.
- Policy rate set by Taylor rule with peer-specific weights.
- Currency moves via interest-rate parity + FX flows + risk appetite.

Trade with home: home net exports = f(FX, peer demand, relative prices). Capital flows: rate differentials + risk appetite drive flows that affect home FX and bond yields.

### Markets
- **Yield curve:** short rate = policy rate + small noise; longer rates = expected average future short rate + term premium. Term premium responds to QE/QT, risk appetite, supply (debt issuance).
- **Equities:** index returns driven by output growth, rate level (discount-rate effect), risk appetite, sector mix. Sector indices reflect their own sectoral state.
- **FX:** float regime; UIP-ish drift + risk-on/risk-off + intervention.
- **Spreads:** IG/HY widen with banking distress and risk-off; tighten with QE.

## Shock model

Shocks layered on top of the simulation. Each quarter, roll independent draws:

| Shock | Distribution | Effect |
|---|---|---|
| Oil price | AR(1) with rare jumps (Bernoulli × Normal) | Cost-push shock; flows into supply-shock term γ in Phillips, sectoral costs |
| Productivity | AR(1) | Slowly moves Y\* |
| Risk appetite | OU process | Spreads, equities, FX, capital flows |
| Geopolitical event | rare Poisson, severity drawn from heavy-tailed dist | Risk-off, sector-specific (energy, defense), FX |
| Pandemic / catastrophe | very rare Poisson | Multi-quarter hit to multiple sectors, demand & supply |
| Tech-sector productivity bursts | rare Poisson | Tech sector boom; can seed bubble dynamics |
| Foreign event | per peer | Hits peer state; transmits via trade and risk |
| Domestic political | rare | Affects fiscal stance and credibility |

Tuning: aim for ~1 mild recession every 6–10 years on average without policy errors, with significant variance. Banking crises ~1 every 15–25 years. Severe shock years rarer.

All shocks sampled from the seeded RNG so runs are reproducible.

## Calibration philosophy

- Calibrate to plausible orders of magnitude, not real-world parameter estimates.
- Sanity tests: a rate hike of 100 bp should reduce output gap by roughly X over Y quarters; inflation should respond with the right sign and lag; QE should compress term premium by Z bp per trillion.
- Calibration done via test scenarios (impulse-response) not analytic solving.
- Numbers should be tunable via a single config file (`calibration.ts`) — zero magic numbers buried in modules.

## Determinism, seeding, save/load

- One run seed at startup; all stochasticity drawn from a single seeded PRNG threaded through `step`.
- Saving is `JSON.stringify(WorldState) + seed + tickCount` — deterministic resume.
- Replay-from-save: serialize all decisions; replay = apply same decisions to same starting state with same seed → same trajectory. Useful for debugging and "what if I had hiked in Q12 instead" experiments.

## Performance budget

- 120-quarter campaign, ~10 sectors, ~5 tiers, ~15 banks, 5 peers → state is small (kBs).
- Per-tick compute is ~O(sectors × banks) for banking + linear for everything else. Should be sub-millisecond on modern hardware.
- Histories are append-only arrays. After 120 quarters they're tiny. No worker needed for v1.

## What we deliberately don't model

- Heterogeneous-agents in the academic HANK sense — we use tiers, not micro agents.
- Rational-expectations equilibrium — expectations are adaptive with anchoring.
- Endogenous fiscal policy — it's exogenous AR(1) + occasional regime shifts.
- Detailed firm dynamics — sector aggregates only.
- Currency unions / pegs — floating only in v1.
- Cryptocurrencies / shadow banking — not in v1.
