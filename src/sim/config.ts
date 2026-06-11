import type { ArchetypeId } from "./archetypes";

export interface SimConfig {
  isLagQuarters: number;
  /** Weight of long real rate in the IS transmission rate (rest is short). */
  isLongRateWeight: number;
  /** Effect of (discount − policy − defaultDiscountSpread) on transmission. */
  isDiscountSpreadSensitivity: number;
  /** Default spread of discount over policy. Spread effect is 0 at this value. */
  defaultDiscountSpread: number;
  /** Per-archetype STRUCTURAL reserve ratio: each nation's reserve-requirement
   * baseline, which is ALSO its neutral (the reservesEffect zero point) and its
   * starting value. Advanced economies sit near 0 — a vestigial requirement they
   * hold steady; the EM archetypes sit higher and their governors lean it against
   * the credit cycle. Reserve transmission measures deviation from THIS, per nation. */
  structuralReserveRatio: Record<ArchetypeId, number>;
  /** Reserve-ratio elasticity: each unit above the nation's structural baseline
   * dampens transmission. */
  reservesDampening: number;

  pcExpectationsBase: number;
  pcExpectationsCredibilityWeight: number;

  okunCoef: number;
  /** Per-quarter speed at which unemployment partially adjusts toward its
   * Okun-implied target. <1 means firms hoard labour in downturns and hire
   * back slowly in recoveries — empirically unemployment lags output by 1–2
   * quarters. Quarterly α ≈ 0.30 ⇒ ~2q half-life (mean lag ~2.3q). Weekly α is
   * derived via partialAlphaWeekly. */
  unemploymentAdjustSpeed: number;
  /** Asymptotic floor on unemployment ("frictional unemployment"). Real
   * unemployment never reaches 0% even at extreme overheating — there's
   * always job churn, transitions, mismatches. Combined with
   * unemploymentFloorScale via a softplus shift so the floor is invisible
   * at normal levels but smoothly catches the rare extreme. */
  unemploymentFrictionalFloor: number;
  /** Scale (transition width) of the soft floor. Smaller = sharper bend
   * near the floor; larger = smoother but more visible distortion above. */
  unemploymentFloorScale: number;

  credibilityAdjustSpeed: number;
  /** Extra adjust-speed per unit of |inflation deviation|. Big deviations decay credibility faster. */
  credibilityDecayDeviationCoef: number;
  credibilityDeviationScale: number;
  // --- Policy-error credibility erosion (difficulty rebalance, step 1). Credibility also
  // erodes when the STANCE is clearly wrong for conditions — how far the policy rate sits
  // from the Taylor-warranted rate, beyond a tolerance band. Breaks the catch-22 where a
  // too-tame inflation print kept credibility from ever reflecting reckless policy, so
  // deliberate extremes (0% into a boom / 7% into a slump) can finally lose the market's
  // faith. Sensible play (rate near warranted) erodes nothing. ---
  /** Tolerance: policy error within this band of the Taylor-warranted rate costs nothing
   * (normal smoothing/judgment is free). ~150 bp. */
  credibilityPolicyErrorDeadband: number;
  /** Drop in the credibility *target*, CONVEX (× policy-error SQUARED) so only EGREGIOUS
   * stances bite hard while moderate / transient divergence (normal smoothing, an AI
   * governor that can't move fast enough during a shock) slides — a "slow-then-sudden"
   * credibility collapse as a sustained error compounds. */
  credibilityPolicyErrorScale: number;
  /** Extra adjust-speed per unit of policy error — a big stance error erodes FAST, not just
   * to a lower level (the market reacts quickly to visibly reckless policy). */
  credibilityPolicyErrorSpeedCoef: number;

  neutralRealRate: number;
  potentialGrowthAnnual: number;

  // --- Downturn cushioning / automatic stabilizers (Fix 2). These give a deep
  // slump a plausible floor and a partial recovery WITHOUT making passivity
  // safe: every term is downside-biased and partial, so a recession still hurts
  // and still requires the player to act. ---
  /** Automatic fiscal stabilizers: per-quarter aggregate demand cushion per unit
   * of NEGATIVE output gap (transfers rising + tax drag falling in a slump).
   * Downside-only — booms are left uncushioned so cooling overheating stays the
   * player's job. Partial — it cushions, it does not cure. 0 disables. */
  fiscalStabilizerStrength: number;
  /** Residual structural anchor on inflation expectations: the weight on the
   * inflation target is floored at this value even at credibility 0, so a
   * fully-discredited regime still keeps SOME nominal anchor (inflation-target
   * mandate, indexation) and expectations never track realized 1:1. Caps the
   * self-reinforcing de-anchoring leg of a deflation spiral. Small by design. */
  expectationsAnchorFloor: number;

  // --- Near-term (~1y) inflation expectation (Phase 1: two horizons). The long
  // anchor above is what credibility pins to target; this SHORT series tracks the
  // cycle so the *displayed* real policy rate and the IS short leg breathe during
  // shocks the way a forward-looking ~1y expectation would. It feeds ONLY the
  // displayed real rate and the IS `shortReal` leg; the long anchor still drives
  // the Phillips curve, the long real rate, FX, equity, and peers. ---
  /** Fraction of the current realized-inflation gap-to-anchor that the near-term
   * expectation's target absorbs (backward/realized pass-through). ~0.6 ⇒ ~1y
   * expectations move ~60% of a realized shock short-run while the long anchor
   * (5–10y) stays ~pinned — the empirical horizon asymmetry. */
  expectationsShortPassthrough: number;
  /** Forward-looking gap channel: the current output gap pulls the near-term
   * expectation's target (a deep negative gap is disinflationary, lifting the
   * near-term *real* rate BEFORE realized inflation has fully moved). Modest. */
  expectationsShortGapSensitivity: number;
  /** Per-quarter partial-adjustment speed of the near-term expectation toward its
   * target (scaled to weekly via partialAlphaWeekly). Higher = jumpier. */
  expectationsShortAdjustSpeed: number;
  /** Spiral guard. The near-term series feeds IS `shortReal` (a primary deflation-
   * spiral channel), so BELOW the anchor it may sit at most this far under the long
   * anchor — and that allowance is scaled by credibility, so it shrinks toward 0 as
   * credibility collapses (the spiral regime). Net: the near-term real rate breathes
   * in a high-credibility shock (the visible win) but collapses back to the floored
   * long-anchor behavior once credibility craters, adding NO new responsiveness to
   * the spiral loop. ABOVE the anchor (overheating) it breathes freely. */
  expectationsShortDeflationBreathe: number;
  /** Soft/hard caps (in added real-rate spread) at which the financial-stress→
   * rate spread saturates, so the stress→real-rate→deeper-slump→stress feedback
   * loop can't run away. softClamp leaves the normal range linear. */
  stressSpreadSoftCap: number;
  stressSpreadHardCap: number;

  demandShockSigma: number;
  supplyShockSigma: number;
  /** Multiplier on sector-idiosyncratic shock sigmas (1 default, 0 to silence). */
  sectorShockMultiplier: number;
  /** Multiplier on event trigger probability (1 default, 0 to disable events for tests). */
  eventTriggerMultiplier: number;
  /** Events overhaul Phase 2 — total per-quarter probability of a DOMESTIC event across
   * ALL nations. Split among them (see homeDomesticBudgetShare) so adding a nation never
   * inflates total world load. Gated by eventTriggerMultiplier. Aim LOW — the sim is
   * near-unstable. */
  domesticEventBudgetPerQuarter: number;
  /** Share of the domestic budget given to the PLAYER's nation (the POV — home today);
   * the remainder is split evenly across the other nations. Keeps the player's perceived
   * event rate from collapsing as the world gains independent event lives — a livelier
   * feed where the camera sits, NOT an economic edge. (Field name is historical; the
   * nation-picker will key this to whichever nation the player runs.) */
  homeDomesticBudgetShare: number;
  /** Per-quarter probability of an INTERNATIONAL or GLOBAL event — one roll on the world
   * stream (wars, coups, sovereign cascades, pandemics, global trade wars). Rare + big. */
  intlEventPerQuarterProb: number;
  /** Event chaining (Phase 6) — max chain depth: a naturally-rolled ORIGIN event is depth 0
   * and can spawn a successor (depth 1), which can spawn one more (depth 2); depth 2 is
   * terminal. So a cascade is bounded at `maxChainDepth` chained events after the origin. */
  maxChainDepth: number;
  /** Global multiplier on every chain's spawn probability (Phase 6). 1.0 = the declared
   * per-successor probabilities (× the parent-tier weight). The single knob to dial all
   * boom→bust chaining up or down; kept conservative so cascades don't fatten the tail. */
  chainProbabilityScale: number;
  // Vulnerability gate (Phase 3) — endogenous crisis odds (currencyCrisis, sovereignCrisis)
  // scale with a nation's OWN fragility: P(crisis) ∝ vulnerabilityFactor(state), the SAME
  // function for every nation (home included, no special case). Continuous (no cliff): a
  // healthy economy sits at the floor (a small non-zero chance — tail risk is never zero),
  // fragility raises it smoothly, capped. Inputs: credibility (low → fragile) and average
  // sector leverage build vs the nation's own baseline (high → fragile).
  /** Credibility reference: below this, low credibility starts raising crisis odds. */
  crisisCredRef: number;
  /** Steepness of the credibility → vulnerability response (per unit of credibility gap). */
  crisisCredGain: number;
  /** Leverage-deviation reference (fractional build vs baseline) above which leverage
   * starts raising crisis odds. */
  crisisLevRef: number;
  /** Steepness of the leverage → vulnerability response. */
  crisisLevGain: number;
  /** Floor on the vulnerability multiplier — a pristine economy keeps this fraction of the
   * baseline crisis odds (never zero). */
  crisisVulnFloor: number;
  /** Cap on the vulnerability multiplier — a basket-case economy's crisis odds top out here. */
  crisisVulnCap: number;

  cpiNoiseSigma: number;
  gdpNoiseSigma: number;
  unemploymentNoiseSigma: number;
  /** Measurement noise on the monthly household releases. Both small — these are
   * cleaner series than CPI. Default rate: additive on the annualized rate.
   * Growth: additive on the trailing-1y income/consumption growth. */
  householdDefaultNoiseSigma: number;
  householdGrowthNoiseSigma: number;
  /** Measurement noise on the released household-distribution figures: the income
   * Gini, per-tier income shares (renormalized after noising), per-tier DTI, and
   * per-tier stress index. All small — these are cleaner administrative series. */
  householdGiniNoiseSigma: number;
  householdShareNoiseSigma: number;
  householdDtiNoiseSigma: number;
  householdStressNoiseSigma: number;
  householdSavingNoiseSigma: number;
  householdDsrNoiseSigma: number;
  /** Measurement noise on each sector's quarterly GDP-growth contribution (a
   * small pp figure; industry-level estimates are noisy and don't perfectly
   * reconcile with headline GDP in reality). */
  sectorContributionNoiseSigma: number;

  /** Term-premium model. */
  termPremiumPerYear: number; // premium per year of tenor (10y baseline ≈ 80 bp)
  cbBalanceSheetNeutral: number; // baseline (level)
  qeTermPremiumElasticity: number; // bp compression per unit excess balance sheet
  /** Inflation risk premium (Strand C / legibility). Extra long-yield premium investors
   * demand for inflation UNCERTAINTY as credibility erodes — on top of the structural/QE
   * term premium, so the reported term premium + long yields finally respond to
   * credibility. ZERO at/above the credibility reference (credible steady states are
   * unshifted — nothing to recalibrate), widening below it. Gated by UPSIDE-inflation risk
   * (∝ expected inflation toward target), so it vanishes in a deflation — both realistic
   * and what keeps it OFF the deflation spiral's long-rate leg. Per year of tenor. */
  inflationRiskPremiumScale: number;
  /** Credibility at/above which the inflation risk premium is zero. */
  inflationRiskPremiumCredRef: number;
  /** AR(1) persistence for the slope (term-premium) shock. */
  tpShockPersistence: number;
  /** Innovation stddev for the slope shock (10y reference; 0.0008 = 8 bp). */
  tpShockSigma: number;
  /** AR(1) persistence for the level (money-market) shock. */
  levelShockPersistence: number;
  /** Innovation stddev for the level shock (parallel shift; 0.0003 = 3 bp). */
  levelShockSigma: number;
  /** Time constant (in years) for mean-reversion of expected short rates
   * toward the neutral nominal rate. Markets believe policy will drift back
   * to neutral over this horizon — without this, slope = term premium. */
  expectationsMeanReversionYears: number;

  // --- Curve-follows-path (forward-guidance redesign, MVP Stage 2). The yield
  // curve mean-reverts toward the published rate path WITHIN the path's horizon,
  // and toward neutral only for the bond-life past it — so guidance moves long
  // rates and horizon genuinely matters. Spiral safety lives in the easing-side
  // cap + slump-gate, validated by the ≥1000-seed sweep (NOT the credibility
  // stock, which decouples from the spiral regime). See docs/ARCHITECTURE.md. ---
  /** How much of the published path the market prices in (0..1). <1 = markets only
   * partially believe a forecast; the tightening direction uses this fully, the
   * easing direction is additionally capped + slump-gated below. */
  pathBelievabilityWeight: number;
  /** Hard cap (in rate space) on how far the path may pull the expected-rate path
   * BELOW the neutral-reverting baseline — the "no long-rate remote control" bound
   * on the spiral-relevant easing direction. */
  pathMaxEasingPull: number;
  /** Output gap (negative) at which easing-direction path transmission fully
   * attenuates. The easing pull is scaled by clamp01(1 + gap/floor), so a credible
   * easing path adds ~no demand injection once a slump is deep — keeping the
   * near-unstable deflation loop from gaining a free lever. */
  pathEasingSlumpFloor: number;

  // --- Surprise → stress / credibility (forward-guidance redesign, MVP Stage 3).
  // Deviating from your published path costs stress + a little credibility; the
  // stress magnitude reuses financialStressPolicyRateSensitivity/SmallMoveThreshold
  // (so an un-telegraphed move ≡ the old raw-move pulse). ---
  /** Permanent floor on the market's weight on the inertial (prior-rate) component
   * of its expectation: the path's weight is capped at (1 − this), so a move can
   * never be fully telegraphed away. The anti-farming keystone — surprise on a move
   * has a hard residual no matter how credibly you pre-announced it. */
  surpriseFloorWeight: number;
  /** Credibility nick from a guidance surprise — CONVEX (quadratic) in the raw surprise
   * magnitude, with NO dead-band on this channel: nick = surpriseCredScale · rawSurprise².
   * So even a ~25bp un-telegraphed surprise registers, while a big surprise is
   * disproportionately worse than a small one (a 25bp costs ~¼ of a 50bp). Still a nudge,
   * not the old 10pp guidance-miss hammer. Capped by surpriseCredMaxNick. */
  surpriseCredScale: number;
  /** Hard cap on a single quarter's surprise credibility nick. The quadratic would
   * otherwise explode for a huge surprise (a 650bp emergency jump ⇒ ~63pp), cratering
   * credibility for a decisive move — but a "whatever it takes" action shouldn't be a
   * reputational disaster. Saturates the convex curve: it stays quadratic through the
   * normal range (~≤260bp) then flattens, so big moves are punished but not nuked. */
  surpriseCredMaxNick: number;

  // --- A3: shock-forgiveness. A guidance surprise FORCED by an extreme exogenous shock
  // (a pandemic-class demand collapse / cost-push) shouldn't wreck credibility the way a
  // capricious one does — real guidance is conditional, and a decisive crisis response is
  // understood. Forgiveness scales the surprise credibility nick DOWN, but only for
  // systemic-scale adverse-event hits, and only partially (a forced deviation still
  // stings). The hit measured is the per-quarter adverse demand+supply impact of active
  // events on the nation. The stress pulse is NOT forgiven — a surprise emergency move
  // still jolts markets. (Same exogenous-shock signal Strand D's "defended under
  // pressure" bonus will reuse.) ---
  /** Per-quarter adverse-event hit below which NO forgiveness applies. Set high so ONLY
   * systemic, pandemic-class shocks (a far bigger hit than moderate events) qualify. */
  shockForgivenessThreshold: number;
  /** Width over which forgiveness ramps from 0 (at the threshold) to full. */
  shockForgivenessRamp: number;
  /** Cap on the forgiven fraction (<1): even a pandemic-forced deviation keeps some bite. */
  shockForgivenessMax: number;

  /** Equity model. */
  equityGapBeta: number;
  equityRateBeta: number;
  equityNoiseSigma: number;
  /** Annual equity risk premium baked into long-run drift (above expected
   * nominal earnings growth ≈ realGrowth + expectedInflation). */
  equityRiskPremium: number;
  /** Event-drag compensation added to the annual equity drift — the equity twin of
   * commodityEventMeanOffset. World events apply NET-NEGATIVE one-shot equity
   * multipliers by design (rare crashes far outweigh modest booms), and multiplicative
   * compounding turns that into a permanent haircut on realized long-run returns
   * (~1.4pp/yr world-average at the post-originate-at-any-nation catalog). Economically
   * this is the crash-risk compensation a risk premium IS: without it the model pays
   * the premium in drift AND charges the crashes on top, double-counting the downside.
   * Like the commodity offset, this is an EMERGENT constant (event load × equity
   * multipliers × frequencies), not a free knob — RE-MEASURE with
   * equity-returns.measure.test.ts whenever the catalog changes. Sized to the LOW end
   * (~80% of the common drag) so the event system stays slightly net-negative. */
  equityEventDragOffset: number;

  initialInflation: number;
  initialInflationTarget: number;
  initialUnemployment: number;
  initialNaturalU: number;
  initialCredibility: number;
  initialPotentialGDP: number;
  initialPolicyRate: number;
  /** Effective lower bound on the nominal policy (and discount) rate — the floor
   * both the player and the AI central banks can cut to. Slightly negative because
   * banks/households can hold physical cash at 0%, but only down to where cash-
   * hoarding costs bite (~−0.5% to −1% in practice; cf. SNB −0.75%, ECB/BOJ/
   * Riksbank negative-rate episodes). Shared so player and AI always share a bound. */
  nominalRateFloor: number;
  initialCbBalanceSheet: number;
  /** Starting stock of FX reserves — the ammunition for buying home currency to
   * defend against depreciation. A standing −N/q defense burns N units/quarter, so
   * this sets how many quarters an aggressive defense lasts before running dry. */
  initialFxReserves: number;
  initialEquityIndex: number;
  /** Default housing LTV cap (1.0 = no cap; 0.80 baseline). */
  defaultHousingLtvCap: number;
  /** Default minimum bank capital ratio (10% baseline). */
  defaultCapitalRatioMin: number;
  /** Reference LTV against which housing credit growth is scaled. */
  housingLtvReference: number;
  /** Reference capital ratio against which credit growth is scaled. Also the
   * countercyclical-buffer neutral: a realised buffer at this level cushions nothing. */
  capitalRatioReference: number;
  // --- Capital ratio as a slow countercyclical BUFFER ----------------------------
  // The capital ratio is distinct from the reserve ratio: beyond its (instant,
  // symmetric) credit-growth effect, the ACCUMULATED buffer cushions a downturn.
  /** EMA speed (per quarter) at which the realised capital buffer tracks the
   * capitalRatioMin requirement — banks rebuild/run-down capital over years, so a
   * buffer must be raised BEFORE a bust to help (the CCyB-timing realism). */
  capitalBufferAdjustSpeed: number;
  /** Stress-spread cushion per unit of buffer ABOVE the reference: the stress→real-
   * rate spread (the spiral feedback) is scaled by (1 − gain × bufferHeadroom),
   * floored. A well-capitalised system amplifies a crisis less. 0 disables. */
  capitalBufferCushionGain: number;
  /** Floor on the buffer cushion factor — the strongest a buffer can damp the stress
   * spread (e.g. 0.5 ⇒ at most halve it), so resilience can't switch off downturns. */
  capitalBufferCushionFloor: number;
  /** Default household DTI cap — the macroprudential ceiling on household
   * debt-to-income (3.0 = 300% of annual income). Set well above every tier's
   * structural anchor so it is NON-BINDING by default (the lever only bites once the
   * player tightens it against a credit boom); 1.0 = a hard ceiling at one year of
   * income. See dtiCapGateBand for how it throttles leverage build-up. */
  defaultHouseholdDtiCap: number;

  /** Trade contribution to home output gap per unit of (peer gap × openness). */
  tradePeerGapElasticity: number;
  /** Penalty on home output gap from home FX-index appreciation (export drag). */
  tradeFxElasticity: number;
  /** Per-unit FX intervention effect, fractionally. Used by the PEERS' managed-float
   * CB intervention (closed-loop: leans against their own deviation from anchor,
   * deadbanded + capped, so it self-limits to a small tracking error). Home's
   * OPEN-LOOP routing uses fxRoutingElasticity instead (see below). */
  fxInterventionElasticity: number;
  /** Per-unit effect of HOME's intervention routing onto the peer cross-rates. Kept
   * SEPARATE from (and smaller than) fxInterventionElasticity because home's
   * intervention is open-loop (a fixed player flow that doesn't self-limit), so it
   * parks the rate at a deviation set by gain ÷ PPP-reversion — at the peer gain it
   * would be ~1.6× stronger once the spring was slowed. This holds the player lever's
   * magnitude steady independent of the PPP-reversion tuning. */
  fxRoutingElasticity: number;
  /** Long-run PPP mean-reversion of each peer's FX rate toward its fair-value anchor,
   * per quarter. The carry/UIP drift pushes the rate away from PPP; this pulls it
   * back, so a persistent real-rate gap parks the rate at a bounded deviation instead
   * of an unbounded slide. ~0.05/q ⇒ a ~3.4y half-life — in the empirical 3–5y range
   * (the "PPP puzzle": real-exchange-rate misalignments are stubbornly persistent). */
  fxPppReversion: number;
  /** Common global commodity-price shock σ (per quarter). This is the FAST,
   * transitory component of the commodity price gap (event spikes + short-lived
   * swings); the slow multi-year supercycle is a separate component below. */
  commodityShockSigma: number;
  /** Persistence of the FAST global commodity shock (AR(1), per quarter). */
  commodityShockPersistence: number;
  /** Persistence of the SLOW commodity supercycle (AR(1), per quarter). Near 1 ⇒
   * multi-year boom/bust swings the player can read off the chart and trade around.
   * ~0.97/q ⇒ a ~6-year half-life. */
  commodityCyclePersistence: number;
  /** Innovation σ of the slow supercycle (per quarter). With the persistence above
   * this sets the cycle's amplitude (stationary std ≈ σ / √(1−ρ²)). */
  commodityCycleSigma: number;
  /** Terms-of-trade → output-gap elasticity. The signed commodityExposure × the
   * commodity price gap shifts a nation's output gap by this much (a LEVEL effect,
   * not × DT — a standing income windfall/squeeze present at every tick). Exporters
   * (exposure > 0) boom when prices are high; importers (exposure < 0) slump. */
  commodityOutputElasticity: number;
  /** Cost-push → inflation elasticity for net IMPORTERS. A commodity price rise
   * raises importers' input costs → inflation; scaled by max(0, −exposure) so only
   * importers get the direct cost-push (exporters' inflation comes via the boom →
   * Phillips curve instead). × DT (a per-week flow into the persistent inflation
   * process), so a sustained price gap accumulates into an inflation plateau. */
  commodityCostPushElasticity: number;
  /** Petrocurrency FX drift. A commodity price rise appreciates a net exporter's
   * currency and depreciates a net importer's, by (peerExposure − homeExposure) ×
   * the price gap × this × DT, added to the bilateral-FX drift (leans against the
   * PPP reversion to park at a bounded deviation). */
  commodityFxElasticity: number;
  /** World-demand → commodity-price coupling. The (lagged) GDP-weighted world output
   * gap × this is added DIRECTLY to the commodity price gap, so a global boom lifts
   * commodity prices and a global slump crashes them. Not in any AR(1) (cannot
   * amplify); the loop it closes is heavily damped (the world's net commodity
   * exposure is ≈0). Deliberately conservative — it feeds home's near-unstable
   * deflation spiral (importer + cheap-commodity disinflation), so kept on the low end. */
  commodityWorldDemandGain: number;
  /** Commodity-event mean offset (Phase 5). World commodity EVENTS are overwhelmingly
   * one-sided UP (oil shocks, crop failures, wars, currency crises all spike prices),
   * so summing them into the fast AR(1) forcing each tick gives that component a positive
   * MEAN — the long-run commodity price drifts above its supercycle trend ("gold > grey"
   * far more than half the time). This constant is subtracted from the fast forcing every
   * tick, shifting the AR(1)'s effective reversion CENTRE down by ≈ the mean event
   * injection — a LEVEL re-centring, NOT an accumulating drift (it's the same constant each
   * tick, inside the mean-reverting AR(1), so it cannot march the price to −∞). Because
   * `commodityShock` is the single field the chart and every economic channel read, one
   * subtraction corrects both with no per-site changes. Deliberately UNDER-corrects (leaves
   * a small positive residual, target gold>grey ~52–55%): the realistic supply-disruption
   * asymmetry survives, and we stay on the safe side of the sim's deflation fragility
   * (over-correcting → mean-negative commodities → broadly disinflationary via cheaper
   * imports for net-importer nations, pushing the deflation-fragile sim toward its
   * unstable side). RE-MEASURE when event rates/severities/durations change —
   * this is an emergent constant (event load × magnitudes × durations), not a free knob. */
  commodityEventMeanOffset: number;
  /** σ for peer initial output-gap noise. */
  peerInitGapSigma: number;
  /** σ for peer initial inflation deviation from target. */
  peerInitInflationSigma: number;
  /** σ for peer initial FX dispersion around parity. */
  peerInitFxSigma: number;
  /** σ for peer initial GDP-size dispersion (multiplicative). */
  peerInitSizeSigma: number;

  // --- Debt-service ratio (DSR), unified realistic version (Phase D) ---------
  // A single DSR that is BOTH what the player sees (~5–15% of income, like the
  // real BIS series) AND what drives stress/defaults/consumption — replacing the
  // old "deliberately reduced proxy" that was ~10× smaller and never shown.
  //   DSR = dti·amortizationRate                          (principal — a rate-independent floor)
  //       + dti·(effectiveRate + spread)·interestScaler   (interest on the slow-repricing debt stock)
  //       − savingsRate·policyRate·savingsIncomeScaler    (interest income — deposits float fast)
  // The principal floor means leverage costs something even at the ZLB (realistic,
  // and gives the DTI cycle real bite); the slow effectiveRate stock (see
  // dsrReprice*) gives the fixed-rate "lock-in" lag.
  /** Principal repayment as a fraction of the debt stock per year (≈ 1/avg
   * remaining maturity). The bulk of the DSR level; rate-independent. */
  dsrAmortizationRate: number;
  /** Spread of the household borrowing rate over the policy rate (≈ 200 bp). */
  dsrMortgageSpread: number;
  /** Scales the rate-sensitive interest term — i.e. how much a change in the
   * effective debt rate moves DSR. Small: amortization + partial pass-through
   * damp it (real DSR moves ~0.4–0.6 pp per 100 bp). */
  dsrInterestScaler: number;
  /** Interest income a tier earns on savings, per unit savingsRate per unit policy
   * rate. Sized so the net-saver top tier's DSR doesn't rise on hikes. */
  dsrSavingsIncomeScaler: number;
  /** Per-quarter repricing of a tier's effective debt rate toward the policy rate
   * for a FULLY fixed-rate book (the floor) plus the part that scales with the
   * tier's variable-rate exposure. High variable-exposure ⇒ fast pass-through;
   * fixed ⇒ a multi-year lock-in lag. */
  dsrRepriceFloor: number;
  dsrRepriceVarSlope: number;
  /** Default-rate response per pp of debt service ratio above the steady-state level. */
  tierDefaultStress: number;
  /** Default-rate response per pp of negative output gap (recession channel),
   * scaled by tier cyclicality. People lose jobs in recessions even if rates
   * are low — this captures that empirical regularity. */
  tierDefaultRecessionSensitivity: number;
  /** Asymptotic floor (as fraction of initialDefaultRate) that defaults can
   * approach in deep booms / sustained easy money but never reach. 0.2 = "in
   * the best of times, defaults are still 20% of long-run baseline." */
  tierDefaultMinRatio: number;
  /** How strongly accumulated housing-sector leverage amplifies the *worsening*
   * of household defaults. A high-LTV (thinly-capitalised) housing book defaults
   * harder when a rate shock or recession hits, but adds no extra defaults in
   * calm times — the "double trigger": thin equity only bites when a cash-flow
   * or cycle shock is also firing. Multiplier on positive default stress is
   * 1 + gain × max(0, housing leverage deviation from baseline). 0 disables it. */
  leverageFragilityGain: number;
  // --- Household DTI credit cycle (Phase B) ---------------------------------
  // Per-tier debt-to-income evolves as a SLOW, bounded, mean-reverting stock
  // coupled to the housing sector's credit cycle, instead of being frozen. The
  // coupling signal is the housing sector's net leverage growth (creditGrowth −
  // trendWeekly, ≈0 in calm), so household leverage builds in low-real-rate
  // housing booms and deleverages in busts — and the player's LTV cap, which
  // already throttles housing credit, flows through to households. Deliberately
  // GENTLE: this is a colour-the-distribution channel, not a macro driver, and
  // is tuned to the LOW end of the realistic range so it can't destabilise the
  // (near-unstable) deflation spiral. DTI affects the economy ONLY through the
  // existing internal debt-service path (no separate DTI→default term — that
  // would double-count the housing-leverage "double trigger").
  /** Build-up strength: per-week ΔDTI = gain × tier credit-appetite × housing
   * net credit growth. Appetite = initialDTI / mean-initialDTI (the
   * housing-leveraged middle tiers lever up most, net-saver top tier least). */
  householdDtiCreditGain: number;
  /** Mean-reversion of DTI toward its structural anchor (initialDebtToIncome),
   * per quarter (×DT weekly). The primary stabiliser; sized for a multi-year
   * (~5yr) half-life so the credit cycle is slow. */
  householdDtiReversion: number;
  /** Soft and hard half-width of the DTI band, as a FRACTION of the anchor: DTI
   * deviates linearly up to soft×anchor, then softly asymptotes to hard×anchor.
   * Keeps a sustained boom/bust bounded without a hard clamp. */
  householdDtiSoftBand: number;
  householdDtiHardBand: number;
  /** DTI-cap gate band: the DTI range (in income-multiples) over which the
   * macroprudential DTI cap throttles new leverage build-up to zero. The build-up
   * impulse is scaled by clamp01((dtiCap − DTI) / dtiCapGateBand): full at ≥band
   * below the cap, tapering to zero AT the cap. Only the build-up (boom) side is
   * gated — deleveraging and the reversion to anchor are never blocked, so a cap
   * never forces households below their structural baseline. */
  dtiCapGateBand: number;
  // --- Countercyclical precautionary saving (Phase C) -----------------------
  // In a downturn households save more (precautionary motive — fear of job loss),
  // which mechanically cuts consumption and, via the existing consumption→gap
  // channel, deepens the slump — the "paradox of thrift". This is a genuine
  // contractionary amplifier (unlike the DTI channel), so it's bounded hard:
  // one-sided (only fires when the gap is negative), credit-constrained at the
  // bottom (params.liquidityCap), capped per tier, slow-adjusting, and
  // mean-reverting to baseline as the gap closes (paradox-of-thrift WITH a
  // symmetric recovery, not a ratchet).
  /** Desired precautionary saving bump per unit of negative output gap, before
   * the per-tier cyclicality × liquidityCap scaling. Tuned for a believable
   * +2–4pp aggregate saving swing in a moderate recession. */
  precautionarySavingGain: number;
  /** Hard cap on any single tier's precautionary saving bump (fraction of income). */
  precautionarySavingMaxBump: number;
  /** Speed (per quarter, ×DT weekly) the actual saving rate adjusts toward its
   * desired level — slow, so saving lags the gap and unwinds over 1–2 years. */
  precautionarySavingAdjustSpeed: number;
  /** Consumption-growth response per unit rise in the saving rate (≈1: a +1pp
   * rise in saving is ~−1pp of consumption that period). Drives the displayed
   * consumption INDEX down when saving rises. */
  precautionarySavingConsumptionBeta: number;
  /** Direct output-gap drag per unit of income-share-weighted EXCESS saving
   * (saving above the structural baseline). This is the paradox-of-thrift
   * amplifier: while households hold saving elevated, that demand is withdrawn
   * from the economy and the gap is persistently depressed (a LEVEL effect — the
   * growth-based consumption→gap channel only feels the transition). Uses the
   * one-tick-lagged saving (computed from the provisional gap) so there's no
   * same-tick circularity. The most powerful — and most destabilising — knob
   * here; swept against the spiral floor. */
  precautionarySavingGapElasticity: number;
  // --- Evolving income shares + K-shaped asset tilt (Phase E) ----------------
  // Income shares stop being frozen: each tier's share drifts around its anchor
  // with (a) how its real income diverges from the mean (the labour-market /
  // cyclicality channel) and (b) an equity-driven tilt (capital income accrues to
  // the asset-owning top). So measured income inequality (the Gini) breathes with
  // the cycle and with asset prices. A bounded simplex — purely redistributive,
  // no runaway. Read-out + a mild stabilising feedback via the consumption channel.
  /** Gain (<1) on the relative income-deviation term — keeps the cyclical share
   * wobble bounded (the real-world wobble is only ~±0.3–0.8pp). */
  shareDivergenceGain: number;
  /** Strength of the K-shaped equity tilt: how strongly an asset boom/bust shifts
   * income share toward/away from the equity-owning top tier. */
  shareAssetTilt: number;
  /** Per-quarter speed the actual shares partial-adjust toward target (slow). */
  shareAdjustSpeedQuarterly: number;
  /** Clamp on the equity gap fed into the tilt (bounds transient asset swings). */
  shareEquityGapCap: number;
  /** Steady-state value of (equityIndex / equityEMA − 1): an EMA chases a
   * trending series with a constant lag, so this bias is subtracted to centre the
   * equity gap at ~0 in calm growth (only booms/busts deviate). */
  shareEquityGapBias: number;
  /** Per-quarter adjust speed of the slow equity-trend EMA the gap is measured
   * against (≈2yr half-life). */
  equityEmaAdjustSpeed: number;
  /** Tier consumption response per UNIT rise in the debt-service ratio (which is
   * a fraction of income — NOT per 100 bp; 1.0 here = response to a full +1.0 DSR). */
  tierConsumptionDebtServiceBeta: number;
  /** Tier consumption response to its own income growth. */
  tierConsumptionIncomeBeta: number;
  /** Aggregate output-gap contribution per unit deviation in tier-weighted consumption from baseline. */
  tierConsumptionGapElasticity: number;

  /** Quarters per chairman term (default 20 = 5 years). */
  termLengthQuarters: number;
  /** Base reappointment probability before performance adjustments. */
  reappointmentBaseProb: number;
  /** How strongly final-tenure credibility moves the reappointment probability. */
  reappointmentCredibilityWeight: number;
  /** Weight of mandate-proximity score in the reappointment decision. */
  reappointmentMandateWeight: number;
  /** Inflation-deviation scale that maps to "fully missed mandate" (mandateScore=0). */
  reappointmentMandateScale: number;
  /** Per-unit crisis penalty for sustained negative output gap. */
  reappointmentCrisisPenalty: number;
  /** Per-completed-term decay in reappointment probability. Captures aging /
   * desire-for-change pressure that builds with tenure. */
  reappointmentTenureDecay: number;
  /** Penalty applied per unit of average financialStress over tenure. Captures
   * "did you blow up the financial system on the way to hitting your mandate." */
  reappointmentStressPenalty: number;
  /** Floor on a chair's PER-BALLOT confirmation win probability (see election.ts).
   * Each of the 13 board ballots is an independent draw at this probability; the
   * ≥7-majority binomial sharpens it, so the floor keeps even a poor record from a
   * guaranteed loss while still mapping to a near-certain rejection. */
  electionWinProbFloor: number;
  /** Ceiling on a chair's per-ballot confirmation win probability. <1 so a great
   * record isn't a guaranteed per-ballot win, yet the binomial still makes overall
   * confirmation near-certain (removing the old "unlucky great-record loss"). */
  electionWinProbCeil: number;

  // --- New-chair "fresh start". Credibility is largely INSTITUTIONAL, so it carries over
  // on succession (not reset). But an unproven successor earns partial benefit-of-the-doubt
  // after a discredited predecessor — a regime-change hope. Modelled as a one-directional
  // mean-reversion UP toward a moderate baseline, applied ONLY when inherited credibility is
  // below it: a discredited bank gets some slack from a fresh face, a trusted one is
  // unchanged (no jolt just because the nameplate changed), and nobody gets a clean reset. ---
  /** The benefit-of-the-doubt floor a new chair reverts credibility toward (only pulls UP). */
  newChairCredBaseline: number;
  /** Fraction of the gap (baseline − inherited credibility) recovered on succession. */
  newChairCredRecovery: number;

  /** Weekly decay applied to financialStress carry-over. 0.92 ⇒ ~8w half-life. */
  financialStressDecay: number;
  /** Per-week contribution from output-weighted average sector stress. */
  financialStressSectorWeight: number;
  /** Per-week contribution from income-share-weighted tier stress. */
  financialStressHouseholdWeight: number;
  /** |Δ| in reserve ratio (or discount-spread) below which moves don't bite.
   * Above this, the excess is squared so big jumps disproportionately hurt. */
  financialStressSmallMoveThreshold: number;
  /** Stress impulse per (excess reserve-ratio move)². */
  financialStressReserveSensitivity: number;
  /** Stress impulse per (excess discount-spread move)². */
  financialStressDiscountSensitivity: number;
  /** Stress impulse per (excess policy-rate move)². Reuses the small-move
   * threshold so 25 bp adjustments stay free. */
  financialStressPolicyRateSensitivity: number;
  /** Spread (added to effectiveRealRate) per unit of financialStress. */
  financialStressToSpread: number;

  // --- Stress composition (weights that build the sector/tier stress indices
  // fed into the aggregate financialStress) ---
  /** Annual structural credit-growth trend (financial deepening). Defaults to
   * potentialGrowthAnnual so sector leverage is stationary in steady state. */
  structuralCreditTrendAnnual: number;
  /** Procyclical credit feedback: how strongly a sector's own output gap pulls
   * its credit growth (financial accelerator). Multiplied by the sector's
   * creditElasticityToRate, so collateral-heavy sectors (housing, finance) get a
   * strong credit cycle while healthcare/government get almost none. Booming
   * sectors attract credit (overshoot) — leaning against this is what the stress
   * channel and the player's macropru levers are for. */
  creditProcyclicality: number;
  /** Sector stress per unit of negative output gap. */
  sectorStressGapWeight: number;
  /** Sector stress per unit of positive leverage build (deviation from baseline). */
  sectorStressLeverageWeight: number;
  /** Sector stress per unit of annualized credit growth above the threshold. */
  sectorStressCreditWeight: number;
  /** Annualized credit-growth level above which it contributes to sector stress. */
  sectorStressCreditThreshold: number;
  /** Tier stress per unit rise in debt-service ratio above its steady state. */
  tierStressDebtServiceWeight: number;
  /** Tier stress per unit rise in default rate above baseline. */
  tierStressDefaultWeight: number;
  /** Tier stress per unit fall in real consumption below its run-start level. */
  tierStressConsumptionWeight: number;
}

export const DEFAULT_CONFIG: SimConfig = {
  isLagQuarters: 2,
  isLongRateWeight: 0.6,
  isDiscountSpreadSensitivity: 0.15,
  defaultDiscountSpread: 0.005,
  structuralReserveRatio: {
    // Advanced economies: a vestigial near-zero requirement, held steady (dormant).
    advancedServices: 0.0,
    financialHub: 0.0,
    mfgHeavyweight: 0.0,
    // Emerging markets: higher structural reserves, leaned against the credit cycle
    // by their governors. The spread tracks RRR activity (agrarian most active).
    energyExporter: 0.08,
    diversifiedEmerging: 0.1,
    emergingAgrarian: 0.12,
  },
  reservesDampening: 1.5,

  pcExpectationsBase: 0.3,
  pcExpectationsCredibilityWeight: 0.4,

  okunCoef: 0.4,
  unemploymentAdjustSpeed: 0.30, // ~2q half-life of labour-hoarding lag
  unemploymentFrictionalFloor: 0.02, // 2% — invisible above ~2.5%, asymptote below
  unemploymentFloorScale: 0.002, // 20 bp transition width

  credibilityAdjustSpeed: 0.05,
  credibilityDecayDeviationCoef: 2.0,
  credibilityDeviationScale: 15,
  credibilityPolicyErrorDeadband: 0.015, // ≤150 bp off the warranted rate is free
  credibilityPolicyErrorScale: 700, // CONVEX (×error²): 150bp-over→−0.16, 450bp-over→craters; moderate spared
  credibilityPolicyErrorSpeedCoef: 3, // erosion accelerates as the error compounds (slow→sudden)

  neutralRealRate: 0.0098,
  potentialGrowthAnnual: 0.02,

  // Calibrated jointly (1000-seed passive-hold floor sweep + a disinflation
  // probe). The two levers do DIFFERENT jobs and must be balanced against each
  // other:
  //  • The cushion fires on any negative gap, so it also cushions a downturn the
  //    chair DELIBERATELY engineers to fight inflation. Too strong and a rate
  //    hike barely disinflates — it guts the Phillips/disinflation lever that is
  //    core to the game. So keep it modest (a partial offset, like real
  //    automatic stabilizers that softened but never prevented the Volcker
  //    recession).
  //  • The anchor floor only bites at LOW credibility — exactly the deflation-
  //    spiral regime — and is irrelevant to a high-credibility disinflation. So
  //    it caps the spiral's real-rate runaway WITHOUT touching the disinflation
  //    lever, doing most of the anti-spiral work.
  // Net (1000 seeds): +6 pp tightening for a decade still drives inflation to
  // ~0.6% and decays credibility (lever intact), while the worst-case passive
  // spiral bottoms at ~−18% gap / ~−23% deflation — a catastrophic depression,
  // but bounded well below the old cartoon −38% / −40%. ~21% of passive runs
  // still hit a deep (>5%) recession: passivity stays costly.
  fiscalStabilizerStrength: 0.07, // demand cushion = 0.07 × |negative gap| per quarter
  expectationsAnchorFloor: 0.45, // ≥45% weight on target even at credibility 0

  // Near-term (~1y) expectation — Phase 1 two-horizon split. Feeds ONLY the
  // displayed real rate + IS shortReal; the long anchor still drives Phillips/
  // longReal/FX/equity/peers (so the deflation-spiral guardrail is untouched on
  // those legs). The deflation-side breathe allowance is credibility-scaled so the
  // short leg adds no new spiral gain at low credibility (validated by the
  // ≥1000-seed passive-hold sweep + disinflation probe).
  expectationsShortPassthrough: 0.6, // ~60% realized pass-through short-run
  expectationsShortGapSensitivity: 0.10, // forward-looking gap lead (e.g. −5% gap ⇒ −0.5 pp)
  expectationsShortAdjustSpeed: 0.5, // per-quarter; ~1q half-life of catch-up
  expectationsShortDeflationBreathe: 0.015, // ≤1.5 pp below anchor at full credibility
  stressSpreadSoftCap: 0.01, // spread linear to ~100 bp, then saturates
  stressSpreadHardCap: 0.02, // asymptote ~200 bp

  demandShockSigma: 0.005,
  supplyShockSigma: 0.003,
  sectorShockMultiplier: 1.0,
  eventTriggerMultiplier: 1.0,
  // Per-nation event budget. Total domestic load ~0.28/q across the world; home takes
  // ~45% (≈0.13/q) and the five peers split the rest (≈0.025/q each). With international/
  // global events (~0.06/q, home is the observer-owner of all of them), home sees ~7.5
  // events/decade — essentially unchanged from the pre-overhaul single roller (~7–8/dec),
  // so the player's own event rhythm is preserved while peers gain their own lives (world
  // total ~13.7/dec). Verified at 1000 seeds × 100q passive hold: the deflation-spiral
  // floor is INSENSITIVE to this budget (anchor-capped tail, 5th-pct ~−10.8%, mean-min
  // ~−4.7% stable across 0.16–0.28) — so the budget is a FEEL knob, not a safety one.
  // Re-measured + tuned alongside the rest in Phase 8.
  domesticEventBudgetPerQuarter: 0.28,
  homeDomesticBudgetShare: 0.45,
  intlEventPerQuarterProb: 0.06,
  maxChainDepth: 2,
  chainProbabilityScale: 0.35,
  // Vulnerability gate: healthy (cred ~0.9, leverage at baseline) → ~floor 0.3× crisis
  // odds; baseline (cred ~0.8, +20% leverage) → ~1×; fragile (cred 0.55, +50% leverage)
  // → ~2.5×; basket case capped at 4×. Same function for all nations. Re-measured Phase 8.
  crisisCredRef: 0.8,
  crisisCredGain: 5.0,
  crisisLevRef: 0.2,
  crisisLevGain: 2.5,
  crisisVulnFloor: 0.3,
  crisisVulnCap: 4.0,

  cpiNoiseSigma: 0.002,
  gdpNoiseSigma: 0.002, // ~0.2 pp on the YoY GDP print — kept comparable to the
  // aggregate sector-contribution noise so the headline and its sectoral
  // decomposition don't visibly diverge from measurement noise alone
  unemploymentNoiseSigma: 0.001,
  householdDefaultNoiseSigma: 0.0008, // ~8 bp on the annualized default rate
  householdGrowthNoiseSigma: 0.0012, // ~0.12 pp on trailing-1y growth
  householdGiniNoiseSigma: 0.002, // ~0.002 on a ~0.45 Gini
  householdShareNoiseSigma: 0.002, // ~0.2 pp on each tier's income share
  householdDtiNoiseSigma: 0.01, // ~0.01× on the DTI ratio
  householdStressNoiseSigma: 0.02, // small — stress is shown as a coarse bucket
  householdSavingNoiseSigma: 0.002, // ~0.2pp on the saving rate
  householdDsrNoiseSigma: 0.003, // ~0.3pp on the debt-service ratio
  sectorContributionNoiseSigma: 0.0005, // ~0.05 pp on a sector's GDP contribution

  termPremiumPerYear: 0.0008, // 8 bp per year (⇒ ~80 bp baseline at 10y)
  cbBalanceSheetNeutral: 100,
  qeTermPremiumElasticity: 0.000005, // ~50 bp 10y compression at 100 units excess
  inflationRiskPremiumScale: 0.003, // ~90bp 10y at cred 0.5 (infl≥target); ~240bp at cred 0
  inflationRiskPremiumCredRef: 0.8, // no premium while credibility ≥ 0.8
  tpShockPersistence: 0.85, // AR(1) — ~4q half-life (ln0.5/ln0.85)
  tpShockSigma: 0.0008, // ~8 bp/q innovations on 10y
  levelShockPersistence: 0.70, // less persistent — money-market noise mean-reverts faster
  levelShockSigma: 0.0003, // ~3 bp/q parallel shift
  expectationsMeanReversionYears: 4,

  // Curve-follows-path (MVP Stage 2). Defaults are starting points; the easing cap
  // + slump-floor are the spiral guard and get validated/tuned against the sweep.
  pathBelievabilityWeight: 0.7, // markets price ~70% of a credible path
  pathMaxEasingPull: 0.015, // ≤150 bp of downward long-rate pull from the path
  pathEasingSlumpFloor: -0.08, // easing transmission → 0 by an 8% output gap
  surpriseFloorWeight: 0.15, // telegraphing cuts surprise by ≤85%, never to zero
  surpriseCredScale: 150, // quadratic nick = 150·surprise²: 100bp→−1.5pp, 50bp→−0.38pp, 25bp→−0.09pp
  surpriseCredMaxNick: 0.10, // cap one quarter's nick at 10pp (quadratic saturates past ~260bp)
  shockForgivenessThreshold: 0.015, // only ~pandemic-scale hits (tier-3 pandemic ≈ 0.030; tier-2 ≈ 0.011 → none)
  shockForgivenessRamp: 0.020, // ramps to full over [0.015, 0.035]
  shockForgivenessMax: 0.6, // forgive at most 60% of the nick

  equityGapBeta: 8.0,
  equityRateBeta: 4.0,
  equityNoiseSigma: 0.04,
  equityRiskPremium: 0.04,
  // Measured 2026-06 (100 seeds × 30y, equity-returns.measure.test.ts): common event
  // drag ≈ 1.1–1.6pp/yr across nations (home carries ~1pp more on top from its larger
  // POV domestic-event budget — deliberately NOT compensated here). Low-end sizing.
  equityEventDragOffset: 0.012,

  initialInflation: 0.02,
  initialInflationTarget: 0.02,
  initialUnemployment: 0.045,
  initialNaturalU: 0.045,
  initialCredibility: 0.85,
  initialPotentialGDP: 100.0,
  initialPolicyRate: 0.025,
  nominalRateFloor: -0.01, // effective lower bound (~−1%), shared by player + AI
  initialCbBalanceSheet: 100,
  initialFxReserves: 100,
  initialEquityIndex: 100,
  defaultHousingLtvCap: 0.80,
  defaultCapitalRatioMin: 0.10,
  housingLtvReference: 0.80,
  capitalRatioReference: 0.10,
  capitalBufferAdjustSpeed: 0.08, // ~2yr half-life — must build the buffer in advance
  capitalBufferCushionGain: 5.0, // +5pp buffer ⇒ ~25% less stress spread; floor at +10pp
  capitalBufferCushionFloor: 0.5, // at most halve the stress spread
  // 300% of income: above the deepest boom DTI any tier reaches (t3 ≈ 2.3 at the
  // hard band), so the cap is inert at default and only bites once tightened.
  defaultHouseholdDtiCap: 3.0,

  tradePeerGapElasticity: 0.15,
  tradeFxElasticity: 0.05,
  fxInterventionElasticity: 0.002,
  // ~0.6× the peer gain so home's open-loop intervention holds roughly its prior
  // magnitude after the PPP spring was slowed (0.08→0.05). The dial for "is player
  // FX intervention too punchy."
  fxRoutingElasticity: 0.0012,
  fxPppReversion: 0.05,
  commodityShockSigma: 0.008,
  commodityShockPersistence: 0.85,
  // Slow supercycle: ρ=0.97/q (~6y half-life), σ=0.018/q ⇒ stationary std ≈ 7.4%,
  // so cycles typically swing ±7% and reach ±15-20% at extremes (conservative vs
  // real oil supercycles of ±50%+). Starts at 0 and the 10y warmup populates it.
  commodityCyclePersistence: 0.97,
  commodityCycleSigma: 0.018,
  // Transmission elasticities — deliberately conservative starting points, tuned
  // against a controlled commodity scenario + the 60-seed health sweep.
  commodityOutputElasticity: 0.06,
  commodityCostPushElasticity: 0.06,
  commodityFxElasticity: 0.02,
  // Conservative: a deep global recession (world gap ~ −10%) shaves ~5% off
  // commodity prices. Verified not to fatten home's deflation tail; the events
  // overhaul can tune it up alongside the downside commodity events.
  commodityWorldDemandGain: 0.5,
  // Centres the long-run commodity price near its supercycle trend, slightly above: gold>grey
  // ~53% (vs ~72% un-offset), leaving a small positive residual so the realistic supply-spike
  // asymmetry survives and net-importer nations keep a mild import-cost tailwind. RE-MEASURE if
  // event content changes (rates/severities/durations) — it's an emergent constant (event load ×
  // magnitudes × durations). Re-calibrated in Phase 8 (40 seeds × 150y sweep) 0.00018 → 0.00015
  // after the envelope-coverage ramps SPREAD each commodity event's injection over its build/
  // unwind (lower peak forcing → less mean drift → the old offset over-corrected to ~49%).
  // Phase 9 (content sprint) added genuine DOWNSIDE commodity events (oilGlut, bumperHarvest →
  // negative commodityShock), which now do most of the "keep the mean honest" work the offset
  // once did alone — so the offset SHRINKS 0.00015 → 0.00004 (40×150y: gold>grey 52.9%, mean
  // +0.013, in the ~52–55% target band, mean comfortably positive = deflation-safe).
  commodityEventMeanOffset: 0.00004,
  peerInitGapSigma: 0.005,
  peerInitInflationSigma: 0.005,
  peerInitFxSigma: 0.05,
  peerInitSizeSigma: 0.20,

  dsrAmortizationRate: 0.06, // ~17yr avg maturity ⇒ the bulk of a ~12% DSR
  dsrMortgageSpread: 0.02, // 200 bp over policy
  dsrInterestScaler: 0.4, // ⇒ ~0.4–0.6 pp DSR per 100 bp, after amortization damping
  dsrSavingsIncomeScaler: 1.0, // net-saver top tier ≈ flat DSR on hikes
  dsrRepriceFloor: 0.08, // fixed book reprices ~8%/qtr (~2yr half-life)
  dsrRepriceVarSlope: 0.6, // + up to 0.6/qtr more for a fully-variable book
  tierDefaultStress: 0.05, // Phase D: rescaled for the ~10x-larger realistic DSR
  tierDefaultRecessionSensitivity: 1.0,
  tierDefaultMinRatio: 0.2,
  leverageFragilityGain: 0.5,
  // Household DTI credit cycle — deliberately gentle (low end of the realistic
  // range). Calibrated so a sustained low-rate housing boom builds household
  // leverage only ~+0.04–0.05/yr on the ratio (vs the ~+0.06–0.08/yr real-world
  // figure) and a bust deleverages it, with a multi-year reversion half-life.
  householdDtiCreditGain: 0.3, // low end: a sustained −300bp boom builds the
  // middle tier's DTI only ~+0.045/yr (vs the ~+0.06–0.08/yr real-world figure)
  householdDtiReversion: 0.035, // per quarter ⇒ ~5yr DTI-gap half-life
  householdDtiSoftBand: 0.25, // linear within ±25% of the anchor
  householdDtiHardBand: 0.45, // asymptote at ±45% of the anchor
  dtiCapGateBand: 0.5, // build-up gate closes over the 0.5-DTI band below the cap
  // Precautionary saving — calibrated by sweep (Phase C). gain 1.2 gives a
  // realistic ~+2.5pp aggregate saving swing in a moderate recession (cf. the
  // IMF's +2.3pp in the GFC). gap-elasticity 0.2 makes it a clear paradox-of-thrift
  // amplifier (a −3.5% recession runs ~0.3–0.7pp deeper) while the 5th-pct spiral
  // floor worsens only ~0.7pp (−9.8% → −10.5% in the 500-seed sweep) — impactful
  // but with headroom left vs the near-unstable spiral. The per-tier maxBump (via
  // tanh saturation) caps the drag so it can't run away even in a deep slump.
  precautionarySavingGain: 1.2,
  precautionarySavingMaxBump: 0.06, // ≤ +6pp on any one tier
  precautionarySavingAdjustSpeed: 0.25, // per quarter ⇒ ~1.2yr half-life
  precautionarySavingConsumptionBeta: 1.0,
  precautionarySavingGapElasticity: 0.2,
  // Income-share dynamics (Phase E). Conservative starting points; the equity bias
  // is calibrated to the calm steady-state equity gap, the tilt to a believable
  // few-pp top-share swing on a big asset move.
  shareDivergenceGain: 0.6,
  shareAssetTilt: 0.7, // the asset channel is the dominant, visible one
  shareAdjustSpeedQuarterly: 0.15, // ~1yr half-life — responsive to asset swings
  shareEquityGapCap: 0.5,
  shareEquityGapBias: 0.24, // measured calm steady-state equity gap (probe)
  equityEmaAdjustSpeed: 0.08, // ~2yr half-life trend EMA
  tierConsumptionDebtServiceBeta: 0.15, // Phase D: rescaled for the realistic DSR
  tierConsumptionIncomeBeta: 0.7,
  tierConsumptionGapElasticity: 0.10,

  termLengthQuarters: 20,
  reappointmentBaseProb: 0.55,
  reappointmentCredibilityWeight: 0.50,
  reappointmentMandateWeight: 0.30,
  reappointmentMandateScale: 0.05,
  reappointmentCrisisPenalty: 5.0,
  // Per-term decay in the (per-ballot) confirmation probability — the natural cap that
  // ages chairs out. Loosened 0.20→0.10 for the progression rework: a strong record now
  // confirms reliably through ~3-4 terms, coin-flips around term 4-5, and ages out
  // by ~6-7 (≈30-35y), so a skilled chair can realistically stack ~4-6 traits over a
  // long run without reigning forever. (Was tuned for the old binary reappointment.)
  reappointmentTenureDecay: 0.10,
  reappointmentStressPenalty: 0.40,
  electionWinProbFloor: 0.2, // per-ballot floor → P(confirm) ≈ 2% (near-certain out)
  electionWinProbCeil: 0.97, // per-ballot ceil → P(confirm) ≈ 99.99% (near-certain in)
  newChairCredBaseline: 0.65, // a discredited bank reverts toward 65% under a new chair…
  newChairCredRecovery: 0.3, // …recovering 30% of the gap (e.g. 20% → ~33%, never a reset)

  financialStressDecay: 0.92,
  financialStressSectorWeight: 0.04,
  financialStressHouseholdWeight: 0.06,
  financialStressSmallMoveThreshold: 0.0025, // 25 bp
  financialStressReserveSensitivity: 1500,
  financialStressDiscountSensitivity: 1500,
  financialStressPolicyRateSensitivity: 3000,
  financialStressToSpread: 0.005, // stress=1.0 ⇒ +50 bp on effective real rate

  structuralCreditTrendAnnual: 0.02, // tracks potentialGrowthAnnual ⇒ stationary leverage
  creditProcyclicality: 0.25, // own-gap pull on credit, scaled by sector credit-elasticity
  sectorStressGapWeight: 12,
  sectorStressLeverageWeight: 3,
  sectorStressCreditWeight: 4,
  sectorStressCreditThreshold: 0.05,
  tierStressDebtServiceWeight: 15, // Phase D: rescaled for the realistic DSR
  tierStressDefaultWeight: 40,
  tierStressConsumptionWeight: 5,
};
