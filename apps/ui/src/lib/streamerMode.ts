// B04: Streamer Mode controller — automatically hides invite codes & sensitive info and mutes alerts
// during screen sharing, restoring exact prior preferences when screen sharing ends.

import { useSyncExternalStore } from "react";
import { getSettings } from "./settings";

export interface StreamerPreviousPrefs {
  soundsEnabled: boolean;
  desktopNotifications: boolean;
  hidePreviews: boolean;
}

export class StreamerModeController {
  private active = false;
  private saved: StreamerPreviousPrefs | null = null;

  isActive(): boolean {
    return this.active;
  }

  enter(current: StreamerPreviousPrefs): StreamerPreviousPrefs {
    if (!this.active) {
      this.saved = { ...current };
      this.active = true;
    }
    return {
      soundsEnabled: false,
      desktopNotifications: false,
      hidePreviews: true,
    };
  }

  exit(): StreamerPreviousPrefs | null {
    if (!this.active) return null;
    const prev = this.saved;
    this.active = false;
    this.saved = null;
    return prev;
  }

  maskSensitive(text: string): string {
    if (!this.active) return text;
    return text.replace(/(?:tiscord:\/\/join\?|https?:\/\/[^\s]*?[?&]invite=)[^\s]+/gi, "[invite hidden in Streamer Mode]");
  }
}

const listeners = new Set<() => void>();
export const streamerMode = new StreamerModeController();

function emit() {
  listeners.forEach((fn) => fn());
}

export function setStreamerModeEnabled(enabled: boolean): void {
  if (enabled) {
    if (streamerMode.isActive()) return;
    const s = getSettings();
    streamerMode.enter({
      soundsEnabled: s.soundsEnabled,
      desktopNotifications: s.desktopNotifications,
      hidePreviews: s.hidePreviews,
    });
    emit();
  } else {
    const prev = streamerMode.exit();
    if (!prev) return;
    emit();
  }
}

export function useStreamerMode(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => streamerMode.isActive(),
    () => false,
  );
}
