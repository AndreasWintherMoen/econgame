export interface TabSpec<T extends string> {
  id: T;
  label: string;
}

interface TabsProps<T extends string> {
  tabs: ReadonlyArray<TabSpec<T>>;
  active: T;
  onChange: (id: T) => void;
}

export function Tabs<T extends string>({
  tabs,
  active,
  onChange,
}: TabsProps<T>) {
  return (
    <div
      style={{
        display: "flex",
        gap: 0,
        marginBottom: 12,
        borderBottom: "1px solid var(--border)",
      }}
    >
      {tabs.map((t) => {
        const selected = t.id === active;
        return (
          <button
            type="button"
            key={t.id}
            onClick={() => onChange(t.id)}
            style={{
              background: "transparent",
              color: selected ? "var(--text)" : "var(--text-dim)",
              border: "none",
              borderBottom: selected
                ? "2px solid var(--accent)"
                : "2px solid transparent",
              padding: "8px 14px",
              cursor: "pointer",
              fontSize: 13,
              fontWeight: selected ? 600 : 400,
              marginBottom: -1,
            }}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}
