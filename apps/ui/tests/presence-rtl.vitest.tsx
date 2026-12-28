import { cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { usePresence } from "../src/lib/usePresence";
import { api, type PresenceStatus } from "../src/lib/api";
import { setLocale } from "../src/lib/i18n";
import { ChatAudio } from "../src/components/ChatAudio";
import { ContextMenuHost } from "../src/components/ContextMenu";
import { AttachmentPlayer } from "../src/components/AttachmentPlayer";
import fa from "../src/lib/faUI.json";

vi.mock("../src/lib/api", async importOriginal => ({
  ...await importOriginal<typeof import("../src/lib/api")>(),
  api: vi.fn(async (_url, _method, body) => body),
}));

afterEach(() => {
  cleanup();
  setLocale("en");
  localStorage.clear();
  vi.useRealTimers();
  vi.clearAllMocks();
});

function presence(status: PresenceStatus, node = "home") {
  return renderHook(() => usePresence(node, "a", status, vi.fn()));
}

it("returns from automatic idle immediately on mouse movement and on reopening", async () => {
  vi.useFakeTimers();
  const view = presence("online");
  await vi.advanceTimersByTimeAsync(300000);
  expect(api).toHaveBeenLastCalledWith("/me", "PATCH", { presence_status: "idle" });
  fireEvent.pointerMove(window);
  await vi.advanceTimersByTimeAsync(0);
  expect(api).toHaveBeenLastCalledWith("/me", "PATCH", { presence_status: "online" });
  view.unmount();
  presence("idle");
  await vi.advanceTimersByTimeAsync(0);
  expect(api).toHaveBeenCalledTimes(3);
});

it("persists manual idle across reconnects only for the matching account and node", async () => {
  vi.useFakeTimers();
  const view = presence("online");
  await view.result.current("idle");
  view.unmount();
  const again = presence("idle");
  fireEvent(window, new Event("online"));
  fireEvent.keyDown(window);
  await vi.advanceTimersByTimeAsync(10000);
  expect(api).toHaveBeenCalledTimes(1);
  again.unmount();
  presence("idle", "other");
  await vi.advanceTimersByTimeAsync(0);
  expect(api).toHaveBeenLastCalledWith("/me", "PATCH", { presence_status: "online" });
});

it("retries an interrupted return on reconnect and respects a later manual selection", async () => {
  vi.useFakeTimers();
  vi.mocked(api).mockRejectedValueOnce(new Error("offline"));
  const view = presence("idle");
  await vi.advanceTimersByTimeAsync(0);
  fireEvent(window, new Event("online"));
  await vi.advanceTimersByTimeAsync(0);
  expect(api).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(300000);
  await view.result.current("idle");
  fireEvent.pointerMove(window);
  await vi.advanceTimersByTimeAsync(0);
  expect(api).toHaveBeenLastCalledWith("/me", "PATCH", { presence_status: "idle" });
});

it.each(["dnd", "invisible"] as const)("preserves %s during inactivity and return", async status => {
  vi.useFakeTimers();
  presence(status);
  await vi.advanceTimersByTimeAsync(310000);
  fireEvent.pointerDown(window);
  await vi.advanceTimersByTimeAsync(0);
  expect(api).not.toHaveBeenCalled();
});

it("keeps all interpolation parameters when translating", () => {
  const slots = (text: string) => [...new Set(text.match(/\{\w+\}/g))].sort();
  for (const [key, value] of Object.entries(fa)) expect(slots(value), key).toEqual(slots(key));
});

it("provides inline volume, mute and keyboard dismissal in Persian", () => {
  setLocale("fa");
  const {container} = render(<ChatAudio name="voice-1.ogg" size="1 KB" url="/test" download={() => {}} />);
  const button = container.querySelector("button[aria-expanded]")!;
  fireEvent.click(button);
  const slider = screen.getByRole("slider");
  fireEvent.change(slider, {target:{value:"42"}});
  expect(container.querySelector("audio")!.volume).toBe(0.42);
  fireEvent.click(container.querySelector(".audio-track button")!);
  expect(container.querySelector("audio")!.muted).toBe(true);
  fireEvent.keyDown(slider, {key:"Escape"});
  expect(button.getAttribute("aria-expanded")).toBe("false");
});

it("uses custom playback and prevents copying a password from the app menu", async () => {
  setLocale("fa");
  const {container} = render(<><AttachmentPlayer src="/test" video/><input type="password" defaultValue="test"/><ContextMenuHost/></>);
  expect(container.querySelector("video")!.controls).toBe(false);
  const input = container.querySelector<HTMLInputElement>("input[type=password]")!;
  input.select();
  fireEvent.contextMenu(input);
  expect((await screen.findByRole<HTMLButtonElement>("menuitem", {name:/کپی/})).disabled).toBe(true);
  fireEvent.keyDown(window, {key:"Escape"});
});
