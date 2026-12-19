import { useState, useEffect, useRef } from "react";
import { useI18n } from "../i18n";
import { IconFolder } from "./Icons";

export interface SelectableTarget {
  key: string;
  label: string;
  projectId: string | null;
  folderUri?: string;
}

interface Props {
  targets: SelectableTarget[];
  selectedKey: string;
  onSelect: (target: SelectableTarget) => void;
}

export function WorkspaceSelector({ targets, selectedKey, onSelect }: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  const activeLabel =
    targets.find((item) => item.key === selectedKey)?.label ?? t.noWorkspace;

  return (
    <div className="model-selector" ref={ref}>
      <button
        className="model-selector-btn"
        onClick={() => setOpen((v) => !v)}
        title={t.selectWorkspace}
      >
        <span className="model-selector-label">
          <IconFolder size={12} /> {activeLabel}
        </span>
        <span className="model-selector-caret">▾</span>
      </button>
      {open && (
        <div
          className="model-selector-dropdown"
          style={{ bottom: "auto", top: "100%", marginTop: 4, marginBottom: 0 }}
        >
          {targets.map((item) => {
            const isActive = item.key === selectedKey;
            return (
              <button
                key={item.key}
                className={`model-option ${isActive ? "active" : ""}`}
                onClick={() => {
                  onSelect(item);
                  setOpen(false);
                }}
              >
                <span className="model-option-label">{item.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
