import { t as localize } from "./i18n";
// Desktop signed auto-updater bridge (Tauri 2 `tauri-plugin-updater`).
import { useSyncExternalStore } from "react";

import { getServer, isDesktop, tauri } from "./session";
import { getSettings } from "./settings";
import { toast } from "./toast";
import { voice } from "./voice";

export interface UpdateInfo {
  version: string;
  current_version: string;
  body: string | null;
  date: string | null;
}

export type UpdaterStatus = "idle" | "checking" | "available" | "up-to-date" | "downloading" | "error";

export interface UpdaterSnapshot {
  currentVersion: string | null;
  source: string | null;
  status: UpdaterStatus;
  available: UpdateInfo | null;
  downloaded: number;
  total: number | null;
  error: string | null;
  dismissed: boolean;
}

class DesktopUpdater {
  private snap: UpdaterSnapshot = {
    currentVersion: null,
    source: null,
    status: "idle",
    available: null,
    downloaded: 0,
    total: null,
    error: null,
    dismissed: false,
  };
  private listeners = new Set<() => void>();
  private started = false;
  private checkedServer: string | null = null;

  subscribe = (l: () => void) => (this.listeners.add(l), () => this.listeners.delete(l));
  getSnapshot = () => this.snap;
  private set(patch: Partial<UpdaterSnapshot>) {
    this.snap = { ...this.snap, ...patch };
    for (const l of [...this.listeners]) {
      if (this.listeners.has(l)) l();
    }
  }

  start() {
    if (!isDesktop || this.started) return;
    this.started = true;
    const bridge = tauri();
    if (!bridge) return;

    void bridge.core
      .invoke<string>("updater_current_version")
      .then((v) => this.set({ currentVersion: v }))
      .catch(() => {});

    void bridge.event.listen("updater-progress", (e) => {
      const p = e.payload as { downloaded?: number; total?: number | null } | null;
      if (!p) return;
      this.set({ downloaded: p.downloaded ?? 0, total: p.total ?? null });
    });

    void bridge.event.listen("tray-check-updates", () => {
      void this.check(true);
    });

    if (getSettings().autoCheckUpdates) {
      window.setTimeout(() => void this.check(false), 4000);
    }
  }

  dismiss() {
    this.set({ dismissed: true });
  }

  resetChannel() {
    if (this.snap.status !== "checking" && this.snap.status !== "downloading") {
      this.checkedServer = null;
      this.set({ status: "idle", available: null, source: null, error: null });
    }
  }

  async check(interactive = true) {
    const bridge = tauri();
    if (!bridge) return;
    if (this.snap.status === "checking" || this.snap.status === "downloading") return;
    this.set({ status: "checking", available: null, source: null, error: null });
    this.checkedServer = null;
    try {
      const { updateSource, updateIncludePrerelease: includePrerelease } = getSettings();
      const server = getServer();
      const check = (url: string | null) =>
        bridge.core.invoke<UpdateInfo | null>("updater_check", { includePrerelease, server: url });
      let info: UpdateInfo | null;
      let source = "GitHub Releases";
      if (updateSource === "github") {
        info = await check(null);
      } else {
        try {
          if (!server) throw new Error(localize("Connect to a server to check for updates."));
          info = await check(server);
          source = new URL(server).host;
          this.checkedServer = server;
        } catch (error) {
          if (updateSource === "server") throw error;
          info = await check(null);
        }
      }
      if (includePrerelease !== getSettings().updateIncludePrerelease || updateSource !== getSettings().updateSource) {
        this.checkedServer = null;
        this.set({ status: "idle", available: null, source: null });
        return;
      }
      this.set({ source });
      if (info) {
        this.set({ status: "available", available: info, dismissed: false, error: null });
        if (interactive) toast(localize("Update available: v{0}", { 0: info.version }), "info");
      } else {
        this.set({ status: "up-to-date", available: null, error: null });
        if (interactive) toast(localize("No newer version on {0}", { 0: source }), "info");
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.set({ status: "error", error: msg });
      if (interactive) toast(localize("Update check failed: {0}", { 0: msg }), "error");
    }
  }

  async install() {
    const bridge = tauri();
    if (!bridge || this.snap.status !== "available" || !this.snap.available) return;
    if (this.checkedServer && this.checkedServer !== getServer()) {
      await this.check(true);
      return;
    }
    this.set({ status: "downloading", downloaded: 0, total: null, error: null, dismissed: false });
    voice.prepareForUpdate();
    try {
      await bridge.core.invoke("updater_install");
    } catch (e) {
      voice.cancelUpdatePrep();
      const msg = e instanceof Error ? e.message : String(e);
      this.set({ status: "error", error: msg });
      toast(localize("Update install failed: {0}", { 0: msg }), "error");
    }
  }
}

export const desktopUpdater = new DesktopUpdater();
export const useUpdater = () => useSyncExternalStore(desktopUpdater.subscribe, desktopUpdater.getSnapshot);
