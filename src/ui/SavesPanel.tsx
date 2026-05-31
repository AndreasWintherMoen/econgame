import { useEffect, useState } from "react";
import { quarterLabel, useGameStore } from "../state/store";
import {
  AUTOSAVE_ID,
  type SaveSlot,
  listSlots,
} from "../state/persistence";

const OVERLAY: React.CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(0, 0, 0, 0.6)",
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "center",
  zIndex: 100,
  paddingTop: 60,
};

const PANEL: React.CSSProperties = {
  background: "var(--bg-panel)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  padding: 20,
  width: 600,
  maxHeight: "80vh",
  display: "flex",
  flexDirection: "column",
};

const ROW: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "1fr auto",
  gap: 12,
  padding: "10px 12px",
  borderBottom: "1px solid #1a2026",
  alignItems: "center",
};

const BTN: React.CSSProperties = {
  background: "#1a2026",
  color: "var(--text)",
  border: "1px solid var(--border)",
  borderRadius: 4,
  padding: "5px 10px",
  cursor: "pointer",
  fontSize: 12,
};

const BTN_PRIMARY: React.CSSProperties = {
  ...BTN,
  background: "#1d3a5f",
  borderColor: "#2d5a8f",
  color: "#cde0ff",
};

const BTN_DANGER: React.CSSProperties = {
  ...BTN,
  color: "#ff8080",
  borderColor: "#5a2a2a",
};

const INPUT: React.CSSProperties = {
  background: "#0b0d10",
  color: "var(--text)",
  border: "1px solid var(--border)",
  borderRadius: 4,
  padding: "6px 8px",
  fontSize: 13,
  flex: 1,
};

function formatTime(epoch: number): string {
  const d = new Date(epoch);
  return d.toLocaleString();
}

export function SavesPanel({ onClose }: { onClose: () => void }) {
  const run = useGameStore((s) => s.run);
  const saveAs = useGameStore((s) => s.saveAs);
  const loadFromSlot = useGameStore((s) => s.loadFromSlot);
  const removeSavedSlot = useGameStore((s) => s.removeSavedSlot);

  const [slots, setSlots] = useState<SaveSlot[]>([]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = async () => {
    const list = await listSlots();
    setSlots(list);
  };

  useEffect(() => {
    void refresh();
  }, []);

  const onSaveAs = async () => {
    if (!run || !name.trim()) return;
    setBusy(true);
    try {
      await saveAs(name.trim());
      setName("");
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const onLoad = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      await loadFromSlot(id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load this save.");
    } finally {
      setBusy(false);
    }
  };

  const onDelete = async (id: string) => {
    setBusy(true);
    try {
      await removeSavedSlot(id);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const autosave = slots.find((s) => s.id === AUTOSAVE_ID);
  const manual = slots.filter((s) => s.id !== AUTOSAVE_ID);

  return (
    <div
      style={OVERLAY}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div style={PANEL}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 12,
          }}
        >
          <h2 style={{ margin: 0, fontSize: 16 }}>Saves</h2>
          <button type="button" style={BTN} onClick={onClose}>
            close
          </button>
        </div>

        {run && (
          <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
            <input
              style={INPUT}
              placeholder="name this save…"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={40}
              onKeyDown={(e) => {
                if (e.key === "Enter") onSaveAs();
              }}
            />
            <button
              type="button"
              style={BTN_PRIMARY}
              onClick={onSaveAs}
              disabled={busy || !name.trim()}
            >
              save current
            </button>
          </div>
        )}

        {error && (
          <div
            style={{
              background: "#3a1d1d",
              border: "1px solid #5a2a2a",
              color: "#ff8080",
              borderRadius: 4,
              padding: "8px 10px",
              fontSize: 12,
              marginBottom: 12,
            }}
          >
            {error}
          </div>
        )}

        <div style={{ overflowY: "auto", flex: 1 }}>
          {autosave && (
            <Row
              slot={autosave}
              isAutosave
              onLoad={() => onLoad(autosave.id)}
              busy={busy}
            />
          )}
          {manual.length === 0 && !autosave && (
            <div style={{ padding: 14, color: "var(--text-dim)", fontSize: 13 }}>
              No saves yet.
            </div>
          )}
          {manual.map((s) => (
            <Row
              key={s.id}
              slot={s}
              onLoad={() => onLoad(s.id)}
              onDelete={() => onDelete(s.id)}
              busy={busy}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

interface RowProps {
  slot: SaveSlot;
  isAutosave?: boolean;
  onLoad: () => void;
  onDelete?: () => void;
  busy: boolean;
}

function Row({ slot, isAutosave, onLoad, onDelete, busy }: RowProps) {
  return (
    <div style={ROW}>
      <div>
        <div
          style={{
            fontSize: 13,
            fontWeight: 500,
            display: "flex",
            gap: 8,
            alignItems: "baseline",
          }}
        >
          {isAutosave && (
            <span
              style={{
                fontSize: 10,
                color: "#7ee787",
                textTransform: "uppercase",
                letterSpacing: 0.6,
              }}
            >
              auto
            </span>
          )}
          {slot.name}
        </div>
        <div style={{ fontSize: 11, color: "var(--text-dim)" }}>
          {slot.run.countryName} · {slot.run.chairName} ·{" "}
          {quarterLabel(slot.week)} · {formatTime(slot.savedAt)}
        </div>
      </div>
      <div style={{ display: "flex", gap: 6 }}>
        <button type="button" style={BTN} onClick={onLoad} disabled={busy}>
          load
        </button>
        {onDelete && (
          <button
            type="button"
            style={BTN_DANGER}
            onClick={onDelete}
            disabled={busy}
          >
            delete
          </button>
        )}
      </div>
    </div>
  );
}
