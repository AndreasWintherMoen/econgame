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
  `cropFailure`, …) push the world-global `commodityShock`, which ripples to every nation in
  proportion to its `profile.commoditySensitivity` — a genuine global spillover layered on
  top of the per-event targeting.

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
  salted sub-stream so adding/removing nations doesn't shift others.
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

## Code map (where the work lands)

- **`src/sim/events.ts`** — `EVENT_TEMPLATES` (the catalog), `rollEvent` (host/target
  selection — the home-centric gate), `aggregateCountryEffects` (per-nation effect
  application — already general).
- **`src/sim/step.ts`** — the world loop rolls one event (`rollEvent` on `worldRng`) and
  aggregates per nation (`evHome` for home, `evPeer` per peer in `stepPeerNation`).
- **UI:** `ActiveEventsBar` (home's tagged active-events list), `EventsTab` (per-nation feed,
  currently unfiltered for peers).
