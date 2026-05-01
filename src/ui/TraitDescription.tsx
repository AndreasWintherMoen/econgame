import {
  type DescriptionLine,
  type DescriptionTone,
  TIER_FACTORS,
  type Tier,
  renderDescriptionLine,
} from "../sim/traits";

const COLOR_BY_TONE: Record<DescriptionTone, string> = {
  positive: "#7ee787",
  neutral: "var(--text-dim)",
  negative: "#ff8080",
};

const BULLET_BY_TONE: Record<DescriptionTone, string> = {
  positive: "+",
  neutral: "·",
  negative: "−",
};

interface TraitDescriptionProps {
  lines: readonly DescriptionLine[];
  tier?: Tier;
  /** Smaller font for compact contexts (run-setup card). */
  compact?: boolean;
}

export function TraitDescription({
  lines,
  tier = 2,
  compact = false,
}: TraitDescriptionProps) {
  const factor = TIER_FACTORS[tier];
  return (
    <ul
      style={{
        margin: 0,
        padding: 0,
        listStyle: "none",
        display: "flex",
        flexDirection: "column",
        gap: 3,
      }}
    >
      {lines.map((line, i) => (
        <li
          key={i}
          style={{
            display: "grid",
            gridTemplateColumns: "12px 1fr",
            gap: 6,
            color: COLOR_BY_TONE[line.tone],
            fontSize: compact ? 11.5 : 12,
            lineHeight: 1.4,
          }}
        >
          <span
            style={{
              textAlign: "center",
              fontFamily: "ui-monospace, monospace",
              opacity: line.tone === "neutral" ? 0.6 : 1,
            }}
          >
            {BULLET_BY_TONE[line.tone]}
          </span>
          <span>{renderDescriptionLine(line, factor)}</span>
        </li>
      ))}
    </ul>
  );
}
