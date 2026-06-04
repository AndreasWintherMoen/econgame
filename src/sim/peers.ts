import type { CountryEconomy } from "./types";

// The foreign peers are now full home-parity economies (foreign-nations rework
// Phase 2). Their structural specs + generator live in `nations.ts`; their
// economy is advanced by the shared `stepCountry`; their bilateral FX + home's
// trade coupling live in `peerStep.ts`. This module keeps only the semantic alias
// below.

/** Semantic alias — a peer is just a CountryEconomy. Used by the foreign-nation UI
 * to read as "this is a peer" at call sites; nothing distinguishes it structurally. */
export type PeerCountry = CountryEconomy;
