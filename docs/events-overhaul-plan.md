# Events-system overhaul — planning notes

**Status:** wanted / not started. This is the umbrella doc for a broader rework of the
world-event system (`src/sim/events.ts`). It collects observed problems and design
directions as they come up — a seed to grow, not a committed design yet.

The narrower, already-written **`event-envelopes-plan.md`** (give event *flow* effects
phase-in/phase-out ramps instead of rectangular pulses) is one sub-item of this overhaul;
it's a different axis (the *time shape* of an event's effects) from the structural issues
below (which *nations* an event can happen to). Keep both; cross-reference.

---

## Issue 1 — events are home-centric: peers have a thin "domestic-event life"

**Found 2026-06-02 during playtesting.** The event system was built before the peers became
full economies, and it still treats **home as the locus** of almost everything. Each event
has a *host* (where it happens, getting the full rich effects) plus optional *spillover* to
other nations (a thinner aggregate demand/supply + equity/FX nudge). But the host is almost
always home:

- **Home-only (a peer can NEVER host these — 8 of 16 templates):** `oilShock`,
  `fiscalStimulus`, `productivityBoom`, `naturalDisaster`, `creditBoom`, `currencyCrisis`,
  `fiscalAusterity`, `cyberAttack`. These only ever happen to the player's nation.
- **Peer-hostable (50%, GDP-weighted — 2 templates):** `bankFailure`, `bubblePop` (via
  `peerCanHost`). When peer-hosted, home is skipped and the single peer is the locus.
- **Peer-targeting (home-hosted, spills to specific peers — 4 templates):** `peerWar`
  (2 peers), `peerCoup` (1), `sovereignCrisis` (1–2), `tradeWar` (1–2).
- **Globally scoped (all nations):** `pandemic` (both tiers), `tradeWar` T3, `cropFailure`
  T3. Plus the **global commodity channel**: commodity-price events (`oilShock`,
  `cropFailure`, …) push the world-global `commodityShock`, which ripples to every nation via
  its signed `profile.commodityExposure` (the commodity-cycle channel — exporters benefit,
  importers get stagflation) — a genuine global spillover layered on top of the per-event
  targeting. **But every commodity event pushes prices UP — see Issue 4.**

**Net effect:** a foreign nation only ever experiences a bank failure / bubble pop (if
peer-hosted), being *targeted* by an international event (war/coup/default/trade), or a truly
global shock. It will **never** get its own natural disaster, fiscal stimulus/austerity,
productivity boom, credit boom, currency crisis, or cyberattack. So peers feel "thinner" than
home — their booms and busts are mostly limited to crises that *involve* them. (Mild irony:
`currencyCrisis` is home-only even though peers now actively manage their float and *can*
hit a reserve-depletion crisis via the Phase-6 FX-intervention mechanic — but not as an
*event*.)

### The fix (direction, not yet decided)

Make events **symmetric**: every nation (home + each peer) rolls its own domestic events from
the full palette, scaled to its archetype, so a peer can have its own storm / boom / bust.

The aggregation half is *already* general — `aggregateCountryEffects(events, newEvent,
nationId, isHome, week)` computes rich effects for *any* host nation and thin spillover for
targets. The home-centric part is the **gating in `rollEvent`**: for every non-`peerCanHost`
template it forces `hostKind: "home"`. So the overhaul is mostly about *where/how events are
rolled*, less about how their effects apply.

Open questions to settle when this is picked up:
- **One world roll vs. per-nation rolls.** Today `rollEvent` fires once per tick on the world
  RNG stream. Symmetric events probably want a per-nation roll (each nation can independently
  have a disaster). Watch determinism — the per-nation governor sub-stream pattern
  (`governors.ts` / `"gov:"+id` salt) is the model: roll each nation's events on its own
  salted sub-stream so adding/removing nations doesn't shift others. **Confirmed during the
  multilateral-FX rework:** the current peer event-HOST selection IS peer-order-dependent
  (reversing the peer array changes which peer an event hits — see the order-independence test
  in `multilateral.test.ts`, which has to switch events OFF to pass). The whole multilateral
  trade/FX/commodity coupling is order-independent; events are the one thing that isn't yet.
  Per-nation id-salted rolls fix this.
- **Archetype-appropriate likelihoods.** A petrostate should see more commodity events, an EM
  more currency/sovereign crises, a financial hub more bank failures / bubble pops, a
  manufacturer more trade disputes. Probably a per-archetype weight table (cf.
  `ARCHETYPE_PERSONALITY` / `ARCHETYPE_CB_PARAMS`).
- **Home↔peer spillover once events are symmetric.** A peer's own crisis should still ripple
  to home (and vice-versa) through trade/FX — some of that exists; revisit it alongside the
  multilateral-trade thread of the foreign-nations rework.
- **Effect coverage on peers.** A handful of trigger effects are still home-flavoured
  (e.g. `credibilityDelta`, `termPremiumDelta` only land on the host today). Confirm each
  applies sensibly to a peer host.
- **Save/schema impact** if rolls become per-nation (likely fine — events live in
  `activeEvents`, already per-`MacroState`).

### Related UI gap (smaller, separable)

The per-nation **news feed isn't filtered**: `EventsTab`'s peer feed shows
`run.events.filter(isWorldShock)` — i.e. the broad world-shock headlines — so the same shock
can appear in two nations' feeds even though the economic effect was targeted at one. Once
events are per-nation this should show each nation's *own* event log. (Today home's
`ActiveEventsBar` does correctly tag each event with its locus, e.g. "· Joglat".)

---

## Issue 2 — rectangular-pulse effect shape → see `event-envelopes-plan.md`

Event *flow* effects switch on/off instantly (a housing boom's credit-growth flow jumps and
then falls off a cliff). Give curated events phase-in/phase-out ramps. Full write-up in
**`docs/event-envelopes-plan.md`**. Independent of Issue 1, but both should land in the
shared aggregation path so home and peers behave consistently.

## Issue 3 — no chained / triggered events (boom → bust)

Flagged in the envelopes doc as out-of-scope there: a bubble that *pops* (a sharp reversal
overshooting into a credit crunch) is better modelled as a **separate "bust" event that can
fire after a boom** than as an envelope shape. A general events overhaul is the place to add
event *chaining* (one event raising the odds of, or directly spawning, a follow-on event) —
booms that end in busts, a bank failure that triggers a sovereign crisis, etc.

---

## Issue 4 — commodity events are one-sided (upward-only) → a permanent inflationary tilt

**Found 2026-06-02 while building the commodity-cycle channel.** Every event that touches the
world commodity price pushes it **up**, and there is no downside. The four templates with a
`commodityShock` effect are all scarcity/disruption events:

| Template | Mechanism | Direction |
|---|---|---|
| `oilShock` (Oil supply shock) | supply disruption | ▲ |
| `peerWar` (Peer war) | conflict disrupts supply/shipping | ▲ |
| `cropFailure` (Crop failure) | bad harvest | ▲ |
| `currencyCrisis` (Currency crisis) | flight to hard assets / import-cost spike | ▲ |

There is **no glut, no demand-collapse, no efficiency-shock** event — i.e. nothing that *cuts*
the price. The catalog was written as a list of bad-news disruptions, and disruptions reduce
supply, which raises prices.

**Why it matters — the price process picks up a permanent positive mean.** The commodity gap is
`gold = grey + fast`, where `grey` is the slow supercycle (a clean mean-zero AR(1)) and `fast`
is a mean-zero AR(1) **plus the event term**. Because the event term is one-sided ▲, `fast`
acquires a permanent positive mean, so the actual price sits above its own supercycle most of
the time. Measured over **40 seeds × 150y** (passive hold, `DEFAULT_CONFIG`):

- mean `fast` (gold − grey) ≈ **+1.7pp** (a permanent tilt; should be ~0)
- `gold > grey` ≈ **67.5%** of the time (should be ~50%)
- `grey` mean ≈ 0 (✓ — confirms the supercycle itself is unbiased; the tilt is *all* events)

So `E[gold] > 0`: commodities carry a small but permanent **inflationary drift** with no
economic justification. Macro impact today is minor (home, exposure −0.3, gets ~+0.03pp of
permanent inflation from it; the big importer Wernholt ~+0.07pp), but it's a visible chart
artifact and conceptually wrong — real commodity prices are roughly trendless in the long run,
crashing as violently as they spike (1986, 2008, 2014, 2020).

**A deeper, related gap:** commodity prices here are **exogenous to the business cycle**. In
reality a global recession drags commodities down automatically (no demand → cheap oil); here,
even a worldwide slump leaves the price untouched, because the demand→price channel isn't
modelled. So commodities lack downward pressure from *both* missing sources: no price-crash
events **and** no pull-down from the cycle.

### The fix (direction) — two complementary pieces

Adding offsetting downside events is **necessary but not the primary mechanism.** Hand-balancing
event frequencies/magnitudes to net to zero is finicky, and it's the wrong model for the biggest
real declines, which are **demand-driven** (recessions) — continuous and cycle-linked, not
discrete shocks. Recommended:

1. **(Primary, structural) Couple the commodity price to world demand.** Add a term to the
   commodity-price process proportional to a **world-demand proxy** — the GDP-weighted average
   output gap across all nations (home + peers), which is already in state. World running hot →
   price up; world in recession → price crashes (the missing 2008/2020 dynamic). This
   endogenises the downside, ties commodities to the cycle, and is **self-stabilising** (a price
   spike that cools world demand eases the price back). It's mean-zero over the cycle, so it
   removes most of the artificial tilt on its own. **Caveat:** this closes a feedback loop
   (commodity price → each nation's gap via the commodity-cycle channel → world gap → commodity
   price). It's net-stabilising, but use the **lagged** world gap + a conservative gain and
   verify with a multi-seed sweep (the same discipline as the credibility/recessionary-bias
   loops).

2. **(Secondary, flavour) Add symmetric/downside supply events.** Introduce glut / supply-boom /
   demand-collapse templates with **negative** `commodityShock` so discrete shocks go both ways
   (a new field comes online, OPEC overproduces, a bumper harvest, a demand bust). A *mild*
   upward skew in supply *disruptions* is actually realistic ("spike up fast, grind down slow"),
   so these needn't be perfectly balanced — the demand coupling (#1) + a mean-zero generator
   carry the no-permanent-drift requirement; the events just add two-sided drama on top.

3. **(Guardrail) Keep the generator mean-zero by construction.** The AR(1)s already are; ensure
   no term injects a permanent drift. If a secular real trend is ever wanted (depletion → slow
   rise, tech → slow fall), make it an **explicit, named** trend, not an accidental byproduct of
   one-sided events.

**Cross-links:** the world-demand proxy is the same world-aggregate machinery the
**multilateral-trade thread** of the foreign-nations rework needs (`docs/foreign-nations-rework-plan.md`),
so #1 is natural to build alongside it. And the downside events (#2) slot into the symmetric-event
palette of **Issue 1**.

### Cheap stopgap (optional): re-center with a constant mean-offset

Rather than wait for the demand coupling, subtract a constant **level offset** from the price so
it mean-reverts to the supercycle at *normal* event activity:

```
commodityShock = grey + fast − commodityEventMeanOffset
```

applied to **both** the chart and the economic channel (grey stays untouched), with the offset set
to the measured average event load — **currently ≈ +1.7pp** (the mean `fast` measured above:
40 seeds × 150y, passive hold, `DEFAULT_CONFIG`).

This isn't merely a fudge — it gives commodities a **disruption-barometer** feel that's arguably
*more* realistic than today: calm stretches → below-trend (well-supplied ⇒ cheap), crisis clusters
→ above-trend, normal → on trend (matches the turbulent-1970s-dear vs calm-1990s-cheap pattern).
Behaviour the player would see: few/low-tier events ⇒ gold dips below grey; a pile-up of severe
events ⇒ gold spikes above grey; status-quo event load ⇒ gold sits on grey.

Precision: it's a constant **level offset, not an accumulating drift** (a true drift would run the
price to −∞); the AR(1) simply mean-reverts to a shifted centre.

**Caveats / discipline:**
- **Brittle — it's a calibration constant coupled to the event config.** The 1.7pp is *emergent*
  from current trigger rates × commodity-shock magnitudes × durations; change
  `eventTriggerMultiplier`, add/remove a commodity event, or retune severities and the true mean
  moves, silently re-introducing a bias. So make it a **named config constant**
  (`commodityEventMeanOffset`) with a comment: "= measured mean event load; RE-MEASURE if event
  rates/severities change."
- **Recalibrate after the overhaul.** Once Issue 1 (symmetric/per-nation events) and the downside
  commodity events (#2) land, the average event load changes — **re-measure** the offset with a
  long multi-seed run, or derive it analytically from the event spec (≈ Σ over commodity events of
  P(trigger) × E[shock contribution] × E[duration], net of any downside events). The current
  value is a snapshot of *today's* catalog, not a constant of nature.
- **Don't double-correct.** If the demand-coupling fix (#1) is built, it *also* re-centres the mean
  (busts pull the price down), so the offset should be **reduced or removed entirely** — keeping
  both would push the mean negative. The offset is explicitly a stand-in for "we have no downside
  dynamics yet"; as real downside dynamics arrive, it shrinks toward 0.

---

## Code map (where the work lands)

- **`src/sim/events.ts`** — `EVENT_TEMPLATES` (the catalog), `rollEvent` (host/target
  selection — the home-centric gate), `aggregateCountryEffects` (per-nation effect
  application — already general).
- **`src/sim/step.ts`** — the world loop rolls one event (`rollEvent` on `worldRng`) and
  aggregates per nation (`evHome` for home, `evPeer` per peer in `stepPeerNation`).
- **UI:** `ActiveEventsBar` (home's tagged active-events list), `EventsTab` (per-nation feed,
  currently unfiltered for peers).
