import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { computeVisibleWindow, preserveAnchorOffset } from "../src/lib/virtualList";

describe("Message virtualization & SW chunk caching", () => {
  it("caps rendered rows for large channels and preserves scroll anchor on history prepend", () => {
    const win = computeVisibleWindow(2500, 12800, 640, 64, 15);
    expect(win.renderedCount).toBeLessThanOrEqual(45);
    expect(win.topSpacerPx).toBeGreaterThan(0);
    expect(win.bottomSpacerPx).toBeGreaterThan(0);
    expect(preserveAnchorOffset(80, 1400, 2900)).toBe(1580);
  });

  it("matches code-split JS/CSS asset chunks in public/sw.js without caching API paths", () => {
    const swText = readFileSync(resolve(process.cwd(), "public/sw.js"), "utf8");
    const match = swText.match(/const bundle = (\/.*\/);/);
    expect(match).not.toBeNull();
    const regex = new RegExp(match![1].slice(1, -1));

    expect(regex.test("/assets/index-Abc123.js")).toBe(true);
    expect(regex.test("/assets/vendor-livekit-XyZ9.js")).toBe(true);
    expect(regex.test("/assets/SettingsModal-9f8a.js")).toBe(true);
    expect(regex.test("/assets/index-1234.css")).toBe(true);
    expect(regex.test("/api/uploads/abc.js")).toBe(false);
    expect(regex.test("/assets/config.js")).toBe(false);
    expect(regex.test("/api/auth/login")).toBe(false);
  });
});
