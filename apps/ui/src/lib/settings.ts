import { defaults, type Bindings } from "./keybinds";
import { defaultPalette, type MessageDensity, type ThemeFont, type ThemePalette } from "./appearance";
import { useSyncExternalStore } from "react";

export type NoiseMode = "off" | "standard" | "strong" | "sonora";
export type AudioEffectMode = "off" | "built-in" | "sonora";
export type ThemeMode = "dark" | "light" | "custom";
export type CameraQuality = "480p" | "720p" | "1080p";
export type CameraBackgroundMode = "none" | "blur" | "virtual";

export const alertLabels = {
  dm: "Direct messages", group: "Group messages", mention: "Mentions",
  channel: "Channel messages", friend: "Friend requests", call: "Calls", poke: "Pokes",
  join: "Someone joins voice", leave: "Someone leaves voice", stream: "Screen shares",
  connection: "Your voice connection", mute: "Mute and unmute",
};
export type AlertKind = keyof typeof alertLabels;
export type DesktopKind = Exclude<AlertKind, "connection" | "mute">;
export const defaultDesktopAlerts: Partial<Record<DesktopKind, boolean>> = {
  channel: false, join: false, leave: false, stream: false,
};

export interface Settings {
  theme: ThemeMode;
  reduceMotion: boolean;
  palette: ThemePalette;
  font: ThemeFont;
  avatarRadius: number;
  fontScale: number;
  messageDensity: MessageDensity;
  highContrast: boolean;
  inputDeviceId: string;
  outputDeviceId: string;
  cameraDeviceId: string;
  cameraQuality: CameraQuality;
  cameraFps: 15 | 30;
  cameraBackground: CameraBackgroundMode;
  cameraBackgroundColor: string;
  inputVolume: number; // 0..200 (%)
  outputVolume: number; // 0..100 (%)
  noiseSuppression: NoiseMode;
  echoCancellation: AudioEffectMode;
  autoGainControl: AudioEffectMode;
  /** Voice gate: mic is silent below this level. 0 = off. */
  sensitivity: number; // 0..100
  pttEnabled: boolean;
  pttKey: string;
  hotkeys: Bindings;
  soundsEnabled: boolean;
  alertVolume: number;
  soundAlerts: Partial<Record<AlertKind, boolean>>;
  desktopAlerts: Partial<Record<DesktopKind, boolean>>;
  hidePreviews: boolean;
  desktopNotifications: boolean;
  streamerModeAuto: boolean;
  gameDetectionEnabled: boolean;
  shareActivityDetails: boolean;
  manualGameId: string | null;
  updateSource: "auto" | "server" | "github";
  autoCheckUpdates: boolean;
  updateIncludePrerelease: boolean;
}

const DEFAULTS: Settings = {
  theme: "dark",
  reduceMotion: false,
  palette: defaultPalette,
  font: "default",
  avatarRadius: 50,
  fontScale: 14,
  messageDensity: "cozy",
  highContrast: false,
  inputDeviceId: "default",
  outputDeviceId: "default",
  cameraDeviceId: "default",
  cameraQuality: "720p",
  cameraFps: 30,
  cameraBackground: "none",
  cameraBackgroundColor: "#1e293b",
  inputVolume: 100,
  outputVolume: 100,
  noiseSuppression: "strong",
  echoCancellation: "built-in",
  autoGainControl: "sonora",
  sensitivity: 0,
  pttEnabled: false,
  pttKey: "KeyV",
  hotkeys: defaults,
  soundsEnabled: true,
  alertVolume: 100,
  soundAlerts: {},
  desktopAlerts: defaultDesktopAlerts,
  hidePreviews: false,
  desktopNotifications: typeof window !== "undefined" && "__TAURI__" in window,
  streamerModeAuto: true,
  gameDetectionEnabled: true,
  shareActivityDetails: false,
  manualGameId: null,
  updateSource: "auto",
  autoCheckUpdates: true,
  updateIncludePrerelease: false,
};

const KEY = "tiscord.settings";
let current: Settings = { ...DEFAULTS, ...safeParse(localStorage.getItem(KEY)) };
type Listener = (previous: Settings) => void;
const listeners = new Set<Listener>();
let pendingSave: ReturnType<typeof setTimeout> | undefined;
function save() {
  clearTimeout(pendingSave);
  pendingSave = undefined;
  try { localStorage.setItem(KEY, JSON.stringify({ ...current, devUpdatesConfirmed: current.updateIncludePrerelease })); } catch { /* storage unavailable */ }
}
if (typeof window !== "undefined") window.addEventListener("pagehide", () => { if (pendingSave) save(); });

function safeParse(s: string | null): Partial<Settings> {
  try {
    if (!s) return {};
    const { autoGainControl, echoCancellation, devUpdatesConfirmed, ...rest } = JSON.parse(s);
    return {
      ...rest,
      hotkeys: { ...defaults, ...rest.hotkeys },
      reduceMotion: rest.reduceMotion === true,
      fontScale: typeof rest.fontScale === "number" && Number.isFinite(rest.fontScale)
        ? Math.max(12, Math.min(20, Math.round(rest.fontScale)))
        : DEFAULTS.fontScale,
      messageDensity: rest.messageDensity === "compact" ? "compact" : "cozy",
      highContrast: rest.highContrast === true,
      streamerModeAuto: rest.streamerModeAuto !== false,
      updateSource: rest.updateSource === "server" || rest.updateSource === "github" ? rest.updateSource : "auto",
      // Older versions saved true by default, without an explicit opt-in.
      updateIncludePrerelease: devUpdatesConfirmed === true && rest.updateIncludePrerelease === true,
      autoGainControl: audioEffectMode(autoGainControl) ?? DEFAULTS.autoGainControl,
      echoCancellation: audioEffectMode(echoCancellation) ?? DEFAULTS.echoCancellation,
    };
  } catch { return {}; }
}

function audioEffectMode(value: unknown): AudioEffectMode | undefined {
  if (typeof value === "boolean") return value ? "built-in" : "off";
  if (value === "off" || value === "built-in" || value === "sonora") return value;
}

export const getSettings = () => current;
export function updateSettings(patch: Partial<Settings>) {
  const keys = Object.keys(patch) as (keyof Settings)[];
  const previous = current;
  if (!keys.some(key => previous[key] !== patch[key])) return;
  current = { ...previous, ...patch };
  if (keys.every(key => key === "alertVolume" || key === "inputVolume" || key === "outputVolume" || key === "sensitivity")) {
    clearTimeout(pendingSave);
    pendingSave = setTimeout(save, 180);
  } else save();
  for (const l of [...listeners]) {
    if (listeners.has(l)) l(previous);
  }
}
export const subscribeSettings = (l: Listener) => (listeners.add(l), () => listeners.delete(l));
export const useHotkeys = () => useSyncExternalStore(subscribeSettings, () => current.hotkeys);
export const useTheme = () => useSyncExternalStore(subscribeSettings, () => current.theme);
export const useSettings = () => useSyncExternalStore(subscribeSettings, getSettings);
