import { useMemo } from "react";
import type { NationId } from "../sim/nations";
import { currentMacro, type RunState } from "../sim/types";
import { useGameStore } from "../state/store";

/** The RunState the read-only tabs should render. When viewing home it's the real
 * run; when viewing a foreign nation it's a SYNTHETIC run whose `history` and
 * `releases` are swapped to that nation's — so every tab's existing
 * `currentMacro(run)` / `run.history` / `run.releases` code renders the viewed
 * nation with a one-line change (`s.run` → `useViewedRun()`) and nothing else.
 *
 * A peer's history snapshot is rebuilt as a MacroState-shaped view: the peer's
 * economy for that week + the world globals (week, commodity/level shocks, the
 * peer list, active events) so any tab that reads those still works. The peer's
 * own released-stats stream replaces `run.releases`. */
export function useViewedRun(): RunState | null {
  const run = useGameStore((s) => s.run);
  const viewedId = useGameStore((s) => s.viewedCountryId);
  return useMemo(() => {
    if (!run || viewedId === "home") return run;
    const home = currentMacro(run);
    if (!home.peers.some((p) => p.id === viewedId)) return run; // unknown → home
    const history = run.history.map((s) => {
      const p = s.peers.find((q) => q.id === viewedId);
      if (!p) return s;
      return {
        ...p,
        week: s.week,
        commodityShock: s.commodityShock,
        commodityCycle: s.commodityCycle,
        worldDemandGap: s.worldDemandGap,
        levelShock: s.levelShock,
        peers: s.peers,
        activeEvents: s.activeEvents,
      };
    });
    const releases = run.peerReleases[viewedId] ?? [];
    return { ...run, history, releases };
  }, [run, viewedId]);
}

/** The viewed nation's id / name / whether it's home — for banners and titles. */
export function useViewedNation(): { id: NationId; isHome: boolean; name: string } {
  const run = useGameStore((s) => s.run);
  const id = useGameStore((s) => s.viewedCountryId);
  const isHome = id === "home";
  let name = "Westoria";
  if (run) {
    const home = currentMacro(run);
    name = isHome
      ? home.name
      : (home.peers.find((p) => p.id === id)?.name ?? home.name);
  }
  return { id, isHome, name };
}
