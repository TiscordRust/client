import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  invoke: vi.fn(),
  source: "auto",
  server: "https://primary.test:8443",
}));
vi.mock("../src/lib/session", () => ({
  isDesktop: true,
  getServer: () => mock.server,
  tauri: () => ({ core: { invoke: mock.invoke } }),
}));
vi.mock("../src/lib/settings", () => ({
  getSettings: () => ({ updateSource: mock.source, updateIncludePrerelease: false }),
}));
vi.mock("../src/lib/toast", () => ({ toast: vi.fn() }));
vi.mock("../src/lib/voice", () => ({
  voice: { prepareForUpdate: vi.fn(), cancelUpdatePrep: vi.fn() },
}));

import { desktopUpdater } from "../src/lib/updater";

describe("desktop update sources", () => {
  beforeEach(() => {
    mock.invoke.mockReset();
    mock.source = "auto";
    mock.server = "https://primary.test:8443";
  });

  it("uses the active server first and rechecks after switching nodes", async () => {
    mock.invoke.mockResolvedValue({ version: "2.0.0" });
    await desktopUpdater.check(false);
    expect(mock.invoke).toHaveBeenCalledExactlyOnceWith("updater_check", {
      includePrerelease: false, server: mock.server,
    });
    expect(desktopUpdater.getSnapshot().source).toBe("primary.test:8443");
    mock.server = "https://second.test";
    await desktopUpdater.install();
    expect(mock.invoke).toHaveBeenLastCalledWith("updater_check", {
      includePrerelease: false, server: mock.server,
    });
    expect(mock.invoke).toHaveBeenCalledTimes(2);
  });

  it("falls back to GitHub when a node lacks a catalog", async () => {
    mock.invoke.mockRejectedValueOnce("404").mockResolvedValueOnce(null);
    await desktopUpdater.check(false);
    expect(mock.invoke).toHaveBeenCalledTimes(2);
    expect(mock.invoke).toHaveBeenLastCalledWith("updater_check", { includePrerelease: false, server: null });
    expect(desktopUpdater.getSnapshot()).toMatchObject({ status: "up-to-date", source: "GitHub Releases" });
  });

  it("never contacts GitHub in server-only mode, even on failure", async () => {
    mock.source = "server";
    mock.invoke.mockRejectedValueOnce("unavailable");
    await desktopUpdater.check(false);
    expect(mock.invoke).toHaveBeenCalledExactlyOnceWith("updater_check", {
      includePrerelease: false, server: mock.server,
    });
    expect(desktopUpdater.getSnapshot().status).toBe("error");
    mock.server = "";
    await desktopUpdater.check(false);
    expect(mock.invoke).toHaveBeenCalledTimes(1);
  });

  it("can bypass the mirror explicitly", async () => {
    mock.source = "github";
    mock.invoke.mockResolvedValue(null);
    await desktopUpdater.check(false);
    expect(mock.invoke).toHaveBeenCalledExactlyOnceWith("updater_check", { includePrerelease: false, server: null });
  });
});
