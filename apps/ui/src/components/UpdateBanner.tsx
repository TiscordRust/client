import { t as localize } from "../lib/i18n";
import { Download, X } from "lucide-react";
import { useEffect } from "react";

import { isDesktop } from "../lib/session";
import { desktopUpdater, useUpdater } from "../lib/updater";
import { Button, Progress } from "./ui";

export function UpdateBanner() {
  const u = useUpdater();

  useEffect(() => {
    if (isDesktop) desktopUpdater.start();
  }, []);

  if (!isDesktop || u.dismissed) return null;
  if (u.status !== "available" && u.status !== "downloading") return null;

  const pct = u.total && u.total > 0 ? Math.min(100, Math.round((u.downloaded / u.total) * 100)) : null;

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: "fixed",
        insetInlineEnd: 16,
        bottom: 16,
        zIndex: 900,
        width: 320,
        padding: "12px 14px",
        borderRadius: 12,
        background: "var(--bg-elevated, #1e2028)",
        border: "1px solid var(--border, rgba(255,255,255,0.12))",
        boxShadow: "0 12px 32px rgba(0,0,0,0.45)",
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, fontSize: 13 }}>
          <Download size={15} />
          <span>
            {u.status === "downloading"
              ? localize("Downloading v{0}…", { 0: u.available?.version ?? "" })
              : localize("Tiscord v{0} is available", { 0: u.available?.version ?? "" })}
          </span>
        </div>
        {u.status !== "downloading" && (
          <button
            type="button"
            aria-label={localize("Dismiss update notification")}
            onClick={() => desktopUpdater.dismiss()}
            style={{
              background: "transparent",
              border: "none",
              color: "var(--text-muted, #9aa0ae)",
              cursor: "pointer",
              padding: 2,
              display: "flex",
            }}
          >
            <X size={15} />
          </button>
        )}
      </div>

      {u.source && <small style={{ overflowWrap: "anywhere" }}>{localize("Source: {0}", { 0: u.source })}</small>}
      {u.status === "downloading" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <Progress aria-label={localize("Update download progress")} value={pct ?? 0} max={100} />
          <div style={{ fontSize: 11, color: "var(--text-muted, #9aa0ae)" }}>
            {pct !== null ? localize("{0}% — installing automatically when ready…", { 0: pct }) : localize("Downloading signed update…")}
          </div>
        </div>
      ) : (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <span style={{ fontSize: 12, color: "var(--text-muted, #9aa0ae)" }}>
            {localize("Current: v")}{u.available?.current_version ?? u.currentVersion ?? "?"}
          </span>
          <Button size="sm" variant="primary" onClick={() => desktopUpdater.install()}>
            {localize("Update & Restart")}
          </Button>
        </div>
      )}
    </div>
  );
}
