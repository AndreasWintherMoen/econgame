import { useEffect, useRef, useState } from "react";
import {
  QUARTERS_PER_YEAR,
  WEEKS_PER_QUARTER,
  quarterFromWeek,
} from "../sim/time";
import { isAdjustmentComplete } from "../sim/types";
import { useGameStore } from "../state/store";
import { ActiveEventsBar } from "./ActiveEventsBar";
import { ChairmanTab } from "./ChairmanTab";
import { Dashboard } from "./Dashboard";
import { UserInfo } from "./UserInfo";
import { EventsTab } from "./EventsTab";
import { ForeignTab } from "./ForeignTab";
import { HistoryTab } from "./HistoryTab";
import { HouseholdsTab } from "./HouseholdsTab";
import { MarketsTab } from "./MarketsTab";
import { PolicyPanel } from "./PolicyPanel";
import { ReappointmentTab } from "./ReappointmentTab";
import { RunSetup } from "./RunSetup";
import { SavesPanel } from "./SavesPanel";
import { SectorsTab } from "./SectorsTab";
import { Tabs, type TabSpec } from "./Tabs";
import { TopBar } from "./TopBar";
import { useViewedNation } from "./useViewed";

type TabId =
  | "policy"
  | "dashboard"
  | "sectors"
  | "households"
  | "foreign"
  | "markets"
  | "history"
  | "events"
  | "chairman"
  | "reappointment";

const TABS: ReadonlyArray<TabSpec<TabId>> = [
  { id: "policy", label: "Policy" },
  { id: "dashboard", label: "Economy" },
  { id: "sectors", label: "Sectors" },
  { id: "households", label: "Households" },
  { id: "foreign", label: "Foreign" },
  { id: "markets", label: "Markets" },
  { id: "history", label: "History" },
  { id: "events", label: "News & events" },
  { id: "chairman", label: "Chairman" },
];

const HEADER_BTN: React.CSSProperties = {
  background: "transparent",
  color: "var(--text-dim)",
  border: "1px solid var(--border)",
  borderRadius: 4,
  padding: "4px 10px",
  cursor: "pointer",
  fontSize: 12,
};

const HEADER_BTN_PRIMARY: React.CSSProperties = {
  background: "#1d3a5f",
  color: "#cde0ff",
  border: "1px solid #2d5a8f",
  borderRadius: 4,
  padding: "6px 14px",
  cursor: "pointer",
  fontSize: 13,
  fontWeight: 600,
};

// Amber variant for when the annual rate-path assessment is outstanding: pressing
// it redirects to the Rate Path rather than advancing the quarter.
const HEADER_BTN_DUE: React.CSSProperties = {
  ...HEADER_BTN_PRIMARY,
  background: "#5a3d12",
  color: "#ffd9a0",
  border: "1px solid #8a5e1f",
};

// Red variant for when a staged rate-path adjustment is incomplete (no quarter / 0 bp):
// advancing is blocked until it's fixed or removed.
const HEADER_BTN_INVALID: React.CSSProperties = {
  ...HEADER_BTN_PRIMARY,
  background: "#5a1f1f",
  color: "#ffb0a8",
  border: "1px solid #8a3a32",
};

// Observer-mode banner: a clear, persistent strip while viewing a foreign nation.
const OBSERVER_BANNER: React.CSSProperties = {
  background: "#3a2d12",
  color: "#ffd9a0",
  border: "1px solid #8a6a1f",
  borderRadius: 6,
  padding: "8px 14px",
  marginBottom: 12,
  fontSize: 13,
};

export function App() {
  const bootStatus = useGameStore((s) => s.bootStatus);
  const boot = useGameStore((s) => s.boot);
  const showSetup = useGameStore((s) => s.showSetup);
  const lastSavedAt = useGameStore((s) => s.lastSavedAt);
  const nextQuarter = useGameStore((s) => s.nextQuarter);
  const skipAnimation = useGameStore((s) => s.skipAnimation);
  const animating = useGameStore((s) => s.animating);
  const ticksRemaining = useGameStore((s) => s.ticksRemaining);
  const promptRatePath = useGameStore((s) => s.promptRatePath);
  // What (if anything) blocks advancing on the rate path, in Q1 only:
  //  "due"     — no revision queued yet (must revise or confirm/keep)
  //  "invalid" — a staged adjustment is incomplete (no quarter / 0 bp)
  const ratePathBlock = useGameStore((s): "due" | "invalid" | null => {
    if (s.run === null) return null;
    const isQ1 = quarterFromWeek(s.current()!.week) % QUARTERS_PER_YEAR === 0;
    if (!isQ1) return null;
    const g = s.pending.guidance;
    if (g === null) return "due";
    if (g.adjustments.some((a) => !isAdjustmentComplete(a))) return "invalid";
    return null;
  });
  const electionPending = useGameStore((s) => s.run?.election != null);

  const [tab, setTab] = useState<TabId>("policy");
  const [savesOpen, setSavesOpen] = useState(false);

  // Nation-POV observer mode: when viewing a foreign nation, the read-only tabs
  // render that nation, time advance is disabled, and home-only tabs are hidden.
  const viewed = useViewedNation();
  const observing = !viewed.isHome;
  const setViewedCountry = useGameStore((s) => s.setViewedCountry);
  const homeName = useGameStore((s) => s.run?.history.at(-1)?.name ?? "home");
  const baseTabs = observing ? TABS.filter((t) => t.id !== "policy") : TABS;
  // A pending confirmation adds a flagged Reappointment tab (home view only). The
  // forced-nav button points here, but the player can browse the other tabs first to
  // inform their stand/step-aside and card choices.
  const visibleTabs: ReadonlyArray<TabSpec<TabId>> =
    electionPending && !observing
      ? [...baseTabs, { id: "reappointment", label: "⚠ Reappointment" }]
      : baseTabs;
  // Policy + Reappointment are home-only; fall back to Economy if we're on one while
  // observing. The Chairman tab stays visible — it shows the viewed nation's own CB.
  const activeTab: TabId =
    observing && (tab === "policy" || tab === "reappointment")
      ? "dashboard"
      : tab;

  // Intercept Next Quarter while the rate path is unresolved: send the player to the
  // Policy tab and flash the Rate Path instead of advancing.
  const handleNextQuarter = () => {
    if (electionPending) {
      setTab("reappointment");
      return;
    }
    if (ratePathBlock) {
      setTab("policy");
      promptRatePath();
      return;
    }
    nextQuarter();
  };

  useEffect(() => {
    void boot();
  }, [boot]);

  // Forced-nav for the confirmation beat: jump to the Reappointment tab the moment a
  // term ends, and bounce back to Policy once it's resolved.
  const prevElection = useRef(false);
  useEffect(() => {
    const was = prevElection.current;
    prevElection.current = electionPending;
    if (electionPending && !was && !observing) setTab("reappointment");
    else if (!electionPending && tab === "reappointment") setTab("policy");
  }, [electionPending, observing, tab]);

  if (bootStatus === "loading") {
    return (
      <div style={{ padding: 60, textAlign: "center", color: "var(--text-dim)" }}>
        loading…
      </div>
    );
  }

  if (bootStatus === "setup") return <RunSetup />;

  return (
    <div style={{ padding: 16, maxWidth: 1400, margin: "0 auto" }}>
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: 12,
        }}
      >
        <h1 style={{ margin: 0, fontSize: 18 }}>econgame</h1>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <SaveStatus savedAt={lastSavedAt} />
          <button
            type="button"
            style={HEADER_BTN}
            onClick={() => setSavesOpen(true)}
          >
            saves
          </button>
          <button type="button" style={HEADER_BTN} onClick={showSetup}>
            new run
          </button>
          {observing ? (
            <button
              type="button"
              style={HEADER_BTN_PRIMARY}
              onClick={() => setViewedCountry("home")}
            >
              ← Back to {homeName}
            </button>
          ) : animating ? (
            <button
              type="button"
              style={HEADER_BTN_PRIMARY}
              onClick={skipAnimation}
            >
              Skip · week {WEEKS_PER_QUARTER - ticksRemaining + 1}/
              {WEEKS_PER_QUARTER}
            </button>
          ) : (
            <button
              type="button"
              style={
                electionPending
                  ? HEADER_BTN_DUE
                  : ratePathBlock === "invalid"
                    ? HEADER_BTN_INVALID
                    : ratePathBlock === "due"
                      ? HEADER_BTN_DUE
                      : HEADER_BTN_PRIMARY
              }
              onClick={handleNextQuarter}
              disabled={animating}
              title={
                electionPending
                  ? "Your term has ended — resolve the confirmation first"
                  : ratePathBlock === "due"
                    ? "Annual rate-path assessment due — review the Rate Path first"
                    : ratePathBlock === "invalid"
                      ? "A rate-path adjustment is incomplete — pick a quarter and amount, or remove it"
                      : undefined
              }
            >
              {electionPending
                ? "⚠ Confirmation due →"
                : ratePathBlock === "invalid"
                  ? "Fix rate path →"
                  : ratePathBlock === "due"
                    ? "Rate path due →"
                    : "Next Quarter →"}
            </button>
          )}
        </div>
      </header>

      {observing && (
        <div style={OBSERVER_BANNER}>
          👁 Observing <strong>{viewed.name}</strong> — read-only nation view.
          You're seeing this country's economy and its own released statistics;
          your policy levers and time advance stay with your own nation.
        </div>
      )}
      <TopBar />
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(280px, 360px) 1fr",
          gap: 12,
          marginBottom: 12,
          alignItems: "stretch",
        }}
      >
        <UserInfo />
        <ActiveEventsBar />
      </div>
      <Tabs<TabId> tabs={visibleTabs} active={activeTab} onChange={setTab} />
      {activeTab === "policy" && <PolicyPanel />}
      {activeTab === "dashboard" && <Dashboard />}
      {activeTab === "sectors" && <SectorsTab />}
      {activeTab === "households" && <HouseholdsTab />}
      {activeTab === "foreign" && <ForeignTab />}
      {activeTab === "markets" && <MarketsTab />}
      {activeTab === "history" && <HistoryTab />}
      {activeTab === "events" && <EventsTab />}
      {activeTab === "chairman" && <ChairmanTab />}
      {activeTab === "reappointment" && <ReappointmentTab />}

      {savesOpen && <SavesPanel onClose={() => setSavesOpen(false)} />}
    </div>
  );
}

function SaveStatus({ savedAt }: { savedAt: number | null }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(id);
  }, []);
  if (!savedAt) return null;
  const seconds = Math.max(0, Math.floor((now - savedAt) / 1000));
  const text =
    seconds < 5
      ? "saved just now"
      : seconds < 60
        ? `saved ${seconds}s ago`
        : `saved ${Math.floor(seconds / 60)}m ago`;
  return (
    <span style={{ fontSize: 11, color: "var(--text-dim)" }}>{text}</span>
  );
}
