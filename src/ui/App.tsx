import { useEffect, useState } from "react";
import { WEEKS_PER_QUARTER } from "../sim/time";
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
import { RunSetup } from "./RunSetup";
import { SavesPanel } from "./SavesPanel";
import { SectorsTab } from "./SectorsTab";
import { Tabs, type TabSpec } from "./Tabs";
import { TopBar } from "./TopBar";

type TabId =
  | "policy"
  | "dashboard"
  | "sectors"
  | "households"
  | "foreign"
  | "markets"
  | "history"
  | "events"
  | "chairman";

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

export function App() {
  const bootStatus = useGameStore((s) => s.bootStatus);
  const boot = useGameStore((s) => s.boot);
  const showSetup = useGameStore((s) => s.showSetup);
  const lastSavedAt = useGameStore((s) => s.lastSavedAt);
  const nextQuarter = useGameStore((s) => s.nextQuarter);
  const skipAnimation = useGameStore((s) => s.skipAnimation);
  const animating = useGameStore((s) => s.animating);
  const ticksRemaining = useGameStore((s) => s.ticksRemaining);

  const [tab, setTab] = useState<TabId>("policy");
  const [savesOpen, setSavesOpen] = useState(false);

  useEffect(() => {
    void boot();
  }, [boot]);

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
          {animating ? (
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
              style={HEADER_BTN_PRIMARY}
              onClick={nextQuarter}
              disabled={animating}
            >
              Next Quarter →
            </button>
          )}
        </div>
      </header>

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
      <Tabs<TabId> tabs={TABS} active={tab} onChange={setTab} />
      {tab === "policy" && <PolicyPanel />}
      {tab === "dashboard" && <Dashboard />}
      {tab === "sectors" && <SectorsTab />}
      {tab === "households" && <HouseholdsTab />}
      {tab === "foreign" && <ForeignTab />}
      {tab === "markets" && <MarketsTab />}
      {tab === "history" && <HistoryTab />}
      {tab === "events" && <EventsTab />}
      {tab === "chairman" && <ChairmanTab />}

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
