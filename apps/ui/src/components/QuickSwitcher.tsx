import { t as localize } from "../lib/i18n";
import { Hash, MessageSquare, Search, Server, Users, Volume2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { handleTrapKeyDown } from "../lib/a11y";

export type QuickSwitchKind = "text" | "voice" | "guild" | "dm" | "group";

export interface QuickSwitchItem {
  id: string;
  kind: QuickSwitchKind;
  label: string;
  sublabel?: string;
  unread?: number;
  onSelect: () => void;
}

/** Scores and filters quick-switcher entries by prefix, substring, or subsequence match. */
export function filterQuickSwitchItems(items: QuickSwitchItem[], rawQuery: string): QuickSwitchItem[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) {
    return [...items].sort((a, b) => (b.unread ?? 0) - (a.unread ?? 0)).slice(0, 24);
  }
  const scored: Array<{ item: QuickSwitchItem; score: number }> = [];
  for (const item of items) {
    const label = item.label.toLowerCase();
    const sub = (item.sublabel ?? "").toLowerCase();
    let score = -1;
    if (label === q) score = 100;
    else if (label.startsWith(q)) score = 80;
    else if (label.includes(q)) score = 60;
    else if (sub.includes(q)) score = 40;
    else {
      // Subsequence fuzzy match
      let qi = 0;
      for (let i = 0; i < label.length && qi < q.length; i++) {
        if (label[i] === q[qi]) qi++;
      }
      if (qi === q.length) score = 20;
    }
    if (score > 0) {
      if ((item.unread ?? 0) > 0) score += 10;
      scored.push({ item, score });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label));
  return scored.slice(0, 24).map((entry) => entry.item);
}

function kindIcon(kind: QuickSwitchKind) {
  switch (kind) {
    case "text": return <Hash size={15} strokeWidth={2} />;
    case "voice": return <Volume2 size={15} strokeWidth={2} />;
    case "guild": return <Server size={15} strokeWidth={2} />;
    case "group": return <Users size={15} strokeWidth={2} />;
    case "dm": return <MessageSquare size={15} strokeWidth={2} />;
  }
}

export function QuickSwitcher({
  open,
  items,
  onClose,
}: {
  open: boolean;
  items: QuickSwitchItem[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const results = useMemo(() => filterQuickSwitchItems(items, query), [items, query]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveIdx(0);
      return;
    }
    const previous = document.activeElement;
    const id = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => {
      window.clearTimeout(id);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [open]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (dialogRef.current) handleTrapKeyDown(e, dialogRef.current, onClose);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (activeIdx >= results.length) setActiveIdx(0);
    dialogRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [activeIdx, results.length]);

  if (!open) return null;

  function pick(item: QuickSwitchItem) {
    onClose();
    item.onSelect();
  }

  return (
    <div
      className="ui-backdrop quick-switcher-backdrop"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={dialogRef}
        className="quick-switcher"
        role="dialog"
        aria-modal="true"
        aria-label={localize("Quick Switcher")}
      >
        <div className="quick-switcher-input-wrap">
          <Search size={16} strokeWidth={2} />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded="true"
            aria-controls="switch-results"
            aria-activedescendant={results[activeIdx] ? "switch-" + activeIdx : undefined}
            type="text"
            className="quick-switcher-input"
            placeholder={localize("Where would you like to go? (channels, servers, DMs…)")}
            aria-label={localize("Search servers, channels, and direct messages")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                if (results.length > 0) setActiveIdx((i) => (i + 1) % results.length);
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                if (results.length > 0) setActiveIdx((i) => (i - 1 + results.length) % results.length);
              } else if (e.key === "Enter" && results[activeIdx]) {
                e.preventDefault();
                pick(results[activeIdx]);
              }
            }}
          />
          <kbd className="quick-switcher-kbd">{localize("Esc")}</kbd>
        </div>
        <div id="switch-results" className="quick-switcher-list" role="listbox" aria-label={localize("Quick switcher results")}>
          {results.length === 0 ? (
            <div className="quick-switcher-empty">{localize("No matching channels, servers, or conversations.")}</div>
          ) : (
            results.map((item, idx) => (
              <button
                key={`${item.kind}:${item.id}`}
                type="button"
                id={"switch-" + idx}
                role="option"
                aria-selected={idx === activeIdx}
                className={"quick-switcher-item" + (idx === activeIdx ? " active" : "")}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => pick(item)}
              >
                <span className="quick-switcher-icon">{kindIcon(item.kind)}</span>
                <span className="quick-switcher-labels">
                  <strong>{item.label}</strong>
                  {item.sublabel && <small>{item.sublabel}</small>}
                </span>
                {(item.unread ?? 0) > 0 && <span className="quick-switcher-badge">{item.unread}</span>}
              </button>
            ))
          )}
        </div>
        <div className="quick-switcher-foot">
          <span>{localize("↑↓ Navigate")}</span>
          <span>{localize("↵ Jump")}</span>
          <span>{localize("Ctrl+K Toggle")}</span>
        </div>
      </div>
    </div>
  );
}
