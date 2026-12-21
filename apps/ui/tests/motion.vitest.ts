import { afterEach, expect, it, vi } from "vitest";
import { bindMotionPreference, scrollBehavior } from "../src/lib/motion";
import { getSettings, updateSettings } from "../src/lib/settings";

let unbind: (() => void) | undefined;

afterEach(() => {
  unbind?.();
  updateSettings({ reduceMotion: false });
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("persists the app preference, applies it immediately, and restores normal scrolling", () => {
  unbind = bindMotionPreference();
  expect(scrollBehavior()).toBe("smooth");
  updateSettings({ reduceMotion: true });
  expect(scrollBehavior()).toBe("instant");
  expect(JSON.parse(localStorage.getItem("tiscord.settings")!).reduceMotion).toBe(true);
  unbind();
  unbind = bindMotionPreference();
  expect(scrollBehavior()).toBe("instant");
  updateSettings({ reduceMotion: false });
  expect(scrollBehavior()).toBe("smooth");
});

it("tracks OS changes without overwriting the user's preference", () => {
  const system = Object.assign(new EventTarget(), { matches: true });
  const match = vi.fn(() => system);
  vi.stubGlobal("matchMedia", match);
  unbind = bindMotionPreference();
  expect(match).toHaveBeenCalledWith("(prefers-reduced-motion: reduce)");
  expect(scrollBehavior()).toBe("instant");
  expect(getSettings().reduceMotion).toBe(false);
  system.matches = false;
  system.dispatchEvent(new Event("change"));
  expect(scrollBehavior()).toBe("smooth");
  updateSettings({ reduceMotion: true });
  system.dispatchEvent(new Event("change"));
  expect(scrollBehavior()).toBe("instant");
  unbind();
  system.matches = true;
  system.dispatchEvent(new Event("change"));
  expect(document.documentElement.hasAttribute("data-reduce-motion")).toBe(false);
});
