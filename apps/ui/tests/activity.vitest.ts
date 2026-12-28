import { afterEach, expect, it, vi } from "vitest";
import { activityLabel, activityTracker } from "../src/lib/activity";
import { updateSettings } from "../src/lib/settings";

const { invoke, broadcast, send, listeners } = vi.hoisted(() => ({
  invoke: vi.fn(), broadcast: vi.fn(), send: vi.fn(), listeners: new Map(),
}));
vi.mock("../src/lib/session", () => ({ isDesktop: true, tauri: () => ({ core: { invoke } }) }));
vi.mock("../src/lib/events", () => ({
  broadcastAllNodes: broadcast, sendToNode: send,
  onAnyNode: (event: string, handler: unknown) => listeners.set(event, handler),
}));
vi.mock("../src/lib/api", () => ({
  api: async () => [
    { id: "vscode", name: "Visual Studio Code", category: "Dev", exe_names: ["code.exe"] },
    { id: "lol", name: "League of Legends", category: "MOBA", exe_names: ["leagueclientux.exe", "league of legends.exe"] },
  ],
}));

afterEach(() => {
  activityTracker.stop();
  updateSettings({ gameDetectionEnabled: true, shareActivityDetails: false });
  vi.clearAllMocks();
});

it("uses opt-in labels, preserves start time and removes details before a pending scan or reconnect", async () => {
  invoke.mockResolvedValue(["code.exe"]);
  await activityTracker.start();
  expect(invoke).toHaveBeenCalledWith("list_running_processes");
  const started = activityTracker.getSnapshot().current!.started_at;
  const scan = { processes: ["code.exe", "leagueclientux.exe"], foreground: "code.exe", detail: "TypeScript" };
  invoke.mockResolvedValue(scan);
  updateSettings({ shareActivityDetails: true });
  await activityTracker.syncNow();
  expect(activityLabel(activityTracker.getSnapshot().current!)).toBe("Editing TypeScript in Visual Studio Code");
  expect(broadcast).toHaveBeenLastCalledWith("activity.update", {game_id: "vscode", detail: "TypeScript"});
  invoke.mockResolvedValue({ ...scan, detail: "Rust" });
  await activityTracker.syncNow();
  expect(activityTracker.getSnapshot().current?.started_at).toBe(started);
  expect(broadcast).toHaveBeenLastCalledWith("activity.update", {game_id: "vscode", detail: "Rust"});
  const pending = Promise.withResolvers<typeof scan>();
  invoke.mockReturnValueOnce(pending.promise).mockResolvedValue(["code.exe"]);
  const before = activityTracker.syncNow();
  updateSettings({ shareActivityDetails: false });
  listeners.get("open")({}, "node-b");
  expect(send).toHaveBeenLastCalledWith("node-b", "activity.update", { game_id: "vscode" });
  pending.resolve(scan);
  await before;
  expect(activityTracker.getSnapshot().current?.detail).toBeUndefined();
  expect(broadcast).toHaveBeenLastCalledWith("activity.update", {game_id: "vscode"});
});

it("distinguishes the game client from a match and clears the manual status on exit", async () => {
  updateSettings({ shareActivityDetails: true });
  invoke.mockResolvedValue({ processes: ["leagueclientux.exe"] });
  await activityTracker.start();
  expect(activityTracker.getSnapshot().current?.detail).toBe("In client");
  activityTracker.setGameState("In lobby");
  expect(activityTracker.getSnapshot().current?.detail).toBe("In lobby");
  activityTracker.setGameState("");
  invoke.mockResolvedValue({ processes: ["leagueclientux.exe", "league of legends.exe"] });
  await activityTracker.syncNow();
  expect(activityTracker.getSnapshot().current?.detail).toBe("In a match");
  activityTracker.setGameState("Spectating");
  updateSettings({gameDetectionEnabled: false});
  expect(activityTracker.getSnapshot().override).toBeUndefined();
  expect(broadcast).toHaveBeenLastCalledWith("activity.update", {game_id: null});
});
