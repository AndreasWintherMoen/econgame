# Forward Guidance — Modeling Gap (SUPERSEDED)

> **This document is superseded by [`forward-guidance-redesign.md`](./forward-guidance-redesign.md).**
> It was the original gap analysis of the MVP single-announcement guidance: mean-reversion-to-neutral
> dominates long-tenor expected rates, so guidance barely moved long yields exactly where it should
> matter most (the ZLB). Its two improvement options are now folded into the redesign:
>
> - **Option A** (suppress mean reversion ∝ credibility × remaining horizon) → the **curve-follows-path**
>   engine (redesign §4.1): the curve reverts toward the player's *published path*, with neutral
>   reversion applying only to the bond-life that extends past the path's horizon. The per-tenor
>   "how much of guidance survives" table lives there now.
> - **Option B** (credible "low-for-long" lifts inflation expectations) → the **ZLB commitment
>   expectations channel** (redesign §4.2), gated on a *tested* commitment and deferred until two-sided
>   `credCommitment` exists (redesign §0.2.4).
>
> The redesign also corrects a stale formula this doc carried: the long anchor is
> `w·target + (1−w)·realized` with `w = expectationsAnchorFloor + (1−expectationsAnchorFloor)·credibility`
> — the floor is the deflation-spiral guardrail and must never be dropped.
>
> Kept only as a pointer; see the redesign for the live design.
