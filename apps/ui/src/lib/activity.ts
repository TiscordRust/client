import { t as localize } from "./i18n";
// Server-driven game catalog + desktop process detection & rich presence updates.
import { useSyncExternalStore } from "react";

import { api, type GameActivity, type GameInfo } from "./api";
import { broadcastAllNodes, onAnyNode, sendToNode } from "./events";
import { isDesktop, tauri } from "./session";
import { getSettings, subscribeSettings } from "./settings";

export interface ActivitySnapshot {
  catalog: GameInfo[];
  detected: GameInfo | null;
  current: GameActivity | null;
  override?: string;
}

export const gameStates = ["In lobby", "Matchmaking", "In a match", "Practicing", "Spectating", "In the menu", "Singleplayer", "Multiplayer"];

export function activityLabel(activity: GameActivity, compact = false) {
  const { game_id, name, detail } = activity;
  if (compact && game_id === "vscode") return detail ? `VS Code · ${localize(detail)}` : "VS Code";
  if (game_id === "vscode") return detail ? localize("Editing {0} in {1}", { 0: detail, 1: name }) : localize("Using {0}", { 0: name });
  return detail ? `${name} · ${localize(detail)}` : localize("Playing {0}", { 0: name });
}

interface ActivityScan {
  processes: string[];
  foreground?: string | null;
  detail?: string | null;
}

type Update = { game_id: string | null; detail?: string };

class ActivityTracker {
  private snap: ActivitySnapshot = { catalog: [], detected: null, current: null };
  private listeners = new Set<() => void>();
  private exeMap = new Map<string, GameInfo>();
  private lastSent?: Update;
  private scanId = 0;
  private detectedDetail?: string;
  private pollTimer: number | null = null;
  private running = false;
  private revision = 0;

  constructor() {
    subscribeSettings(previous => {
      const current = getSettings();
      if (previous.shareActivityDetails !== current.shareActivityDetails && !current.shareActivityDetails && this.running) {
        this.detectedDetail = undefined;
        this.publish(this.snap.detected, this.snap.current, undefined);
      }
      if (previous.gameDetectionEnabled !== current.gameDetectionEnabled || previous.manualGameId !== current.manualGameId ||
          previous.shareActivityDetails !== current.shareActivityDetails) {
        void this.syncNow();
      }
    });
    onAnyNode("open", (_d, nodeId) => {
      if (this.running && this.lastSent) {
        sendToNode(nodeId, "activity.update", this.lastSent);
      }
    });
  }

  subscribe = (l: () => void) => (this.listeners.add(l), () => this.listeners.delete(l));
  getSnapshot = () => this.snap;
  private set(patch: Partial<ActivitySnapshot>) {
    this.snap = { ...this.snap, ...patch };
    for (const l of [...this.listeners]) {
      if (this.listeners.has(l)) l();
    }
  }

  async start() {
    if (this.running) return;
    this.running = true;
    const revision = ++this.revision;
    try {
      const catalog = await api<GameInfo[]>("/games");
      if (!this.running || revision !== this.revision) return;
      this.exeMap.clear();
      for (const g of catalog) {
        for (const exe of g.exe_names) {
          this.exeMap.set(exe.toLowerCase(), g);
        }
      }
      this.set({ catalog });
    } catch {
      /* server might not support /games yet */
    }
    if (!this.running || revision !== this.revision) return;
    await this.syncNow();
    if (!this.running) return;
    if (isDesktop && this.pollTimer === null) {
      this.pollTimer = window.setInterval(() => void this.syncNow(), 8000);
    }
  }

  stop() {
    this.running = false;
    this.revision++;
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.lastSent = undefined;
    this.detectedDetail = undefined;
    this.set({ detected: null, current: null, override: undefined });
  }

  setGameState(state: string) {
    const { current, detected } = this.snap;
    if (!current || current.game_id === "vscode" || !getSettings().shareActivityDetails) return;
    if (!state || gameStates.includes(state)) this.publish(detected, current, state || undefined);
  }

  private publish(detected: GameInfo | null, base: GameActivity | null, override?: string) {
    const detail = base && getSettings().shareActivityDetails ? override ?? this.detectedDetail : undefined;
    const current = base ? { ...base, detail } : null;
    const game_id = current?.game_id ?? null;
    this.set({ detected, current, override });
    if (game_id !== this.lastSent?.game_id || detail !== this.lastSent?.detail) {
      this.lastSent = detail ? { game_id, detail } : { game_id };
      broadcastAllNodes("activity.update", this.lastSent);
    }
  }

  async syncNow() {
    if (!this.running) return;
    const scanId = ++this.scanId;
    const revision = this.revision;
    const s = getSettings();
    let detected: GameInfo | null = null;
    let detail: string | undefined;

    if (s.gameDetectionEnabled && isDesktop && this.exeMap.size > 0) {
      try {
        const scan = s.shareActivityDetails
          ? await tauri()?.core.invoke<ActivityScan>("scan_activity").catch(() => undefined)
          : undefined;
        const procs = scan?.processes ?? await tauri()?.core.invoke<string[]>("list_running_processes");
        if (procs) {
          const running = procs.map(p => this.exeMap.get(p.toLowerCase())).filter((g): g is GameInfo => !!g);
          const focus = scan?.foreground ? this.exeMap.get(scan.foreground) : undefined;
          detected = focus ?? running.find(g => g.id === this.snap.detected?.id && g.category !== "Dev")
            ?? running.find(g => g.category !== "Dev") ?? running[0] ?? null;
          if (focus) detail = scan?.detail ?? undefined;
          if (s.shareActivityDetails && detected?.id === "lol") {
            if (procs.includes("league of legends.exe")) detail = "In a match";
            else if (!detail && procs.includes("leagueclientux.exe")) detail = "In client";
          }
        }
      } catch {
        /* ignore */
      }
    }

    const latest = getSettings();
    if (scanId !== this.scanId || revision !== this.revision || latest.gameDetectionEnabled !== s.gameDetectionEnabled ||
        latest.shareActivityDetails !== s.shareActivityDetails ||
        latest.manualGameId !== s.manualGameId) return;
    const manual = s.manualGameId ? this.snap.catalog.find((g) => g.id === s.manualGameId) ?? null : null;
    const chosen = s.gameDetectionEnabled ? (detected ?? manual) : null;

    const current: GameActivity | null = chosen
      ? this.snap.current?.game_id === chosen.id
        ? this.snap.current
        : { game_id: chosen.id, name: chosen.name, started_at: Math.floor(Date.now() / 1000) }
      : null;

    this.detectedDetail = detail;
    this.publish(detected, current, current && current.game_id === this.snap.current?.game_id ? this.snap.override : undefined);
  }
}

export const activityTracker = new ActivityTracker();
export const useActivity = () => useSyncExternalStore(activityTracker.subscribe, activityTracker.getSnapshot);

export function formatElapsed(startedAtSec: number, nowMs = Date.now()): string {
  const total = Math.max(0, Math.floor(nowMs / 1000) - startedAtSec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
