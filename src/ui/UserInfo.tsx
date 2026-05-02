import { useGameStore } from "../state/store";
import { currentMacro } from "../sim/types";
import { TONE_COLOR, credibilityTone } from "./tone";

const PANEL: React.CSSProperties = {
  background: "var(--bg-panel)",
  border: "1px solid var(--border)",
  borderRadius: 6,
  padding: "10px 14px",
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  gap: "4px 16px",
  alignItems: "center",
};

const LABEL: React.CSSProperties = {
  fontSize: 11,
  color: "var(--text-dim)",
  textTransform: "uppercase",
  letterSpacing: 0.6,
};

const VALUE: React.CSSProperties = {
  fontSize: 14,
  fontVariantNumeric: "tabular-nums",
  color: "var(--text)",
};

export function UserInfo() {
  const run = useGameStore((s) => s.run);
  if (!run) return null;
  const cur = currentMacro(run);
  const credTone = credibilityTone(cur.credibility);

  return (
    <div style={PANEL}>
      <div>
        <div style={LABEL}>Country</div>
        <div style={VALUE}>{run.countryName}</div>
      </div>
      <div>
        <div style={LABEL}>Chair</div>
        <div style={VALUE}>{run.chairName}</div>
      </div>
      <div>
        <div style={LABEL}>Seed</div>
        <div style={{ ...VALUE, color: "var(--text-dim)" }}>{run.seed}</div>
      </div>
      <div>
        <div style={LABEL}>Credibility</div>
        <div style={{ ...VALUE, color: TONE_COLOR[credTone] }}>
          {(cur.credibility * 100).toFixed(0)}%
        </div>
      </div>
    </div>
  );
}
