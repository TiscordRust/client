import { afterEach, describe, expect, it } from "vitest";
import { CallReconnectController } from "../src/lib/callReconnect";
import { actions, defaults } from "../src/lib/keybinds";
import { PushToMuteController } from "../src/lib/pushToMute";
import { getSettings, updateSettings } from "../src/lib/settings";
import { setStreamerModeEnabled, streamerMode } from "../src/lib/streamerMode";

afterEach(() => {
  setStreamerModeEnabled(false);
});

describe("Voice & privacy wiring", () => {
  it("enters and exits Streamer Mode while preserving exact prior notification settings", () => {
    updateSettings({ soundsEnabled: true, desktopNotifications: true, hidePreviews: false });
    setStreamerModeEnabled(true);
    expect(streamerMode.isActive()).toBe(true);
    expect(getSettings().soundsEnabled).toBe(true);
    expect(getSettings().desktopNotifications).toBe(true);
    expect(getSettings().hidePreviews).toBe(false);
    expect(streamerMode.maskSensitive("https://chat.test/?invite=abcd")).not.toContain("abcd");
    expect(streamerMode.maskSensitive("Invite: tiscord://join?code=abc")).toContain("hidden in Streamer Mode");

    setStreamerModeEnabled(false);
    expect(streamerMode.isActive()).toBe(false);
    expect(getSettings().soundsEnabled).toBe(true);
    expect(getSettings().desktopNotifications).toBe(true);
    expect(getSettings().hidePreviews).toBe(false);
  });

  it("exposes pushToMute in keybinds and restores exact prior mic state", () => {
    expect(actions.pushToMute).toBe("Push to mute");
    expect(defaults.pushToMute).toBe("");
    const ptm = new PushToMuteController();
    expect(ptm.onKeyDown(false)).toEqual({ nextMuted: true, changed: true });
    expect(ptm.onKeyUp()).toEqual({ nextMuted: false, changed: true });
    expect(ptm.onKeyDown(true)).toEqual({ nextMuted: true, changed: false });
    expect(ptm.onKeyUp()).toEqual({ nextMuted: true, changed: false });
  });

  it("cancels CallReconnectController cleanly on manual leave", async () => {
    let calls = 0;
    const ctrl = new CallReconnectController(4, 15);
    ctrl.start(async () => {
      calls++;
      return false;
    });
    ctrl.cancel();
    await new Promise((r) => setTimeout(r, 50));
    expect(calls).toBe(0);
    expect(ctrl.getSnapshot().reconnecting).toBe(false);
  });
});
