import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { LivePreviewBadge } from "../src/components/LivePreviewBadge";
import { useStreamThumbnailPublisher } from "../src/lib/livePreview";
import type { VoiceSnapshot } from "../src/lib/voice";

const { api, handlers } = vi.hoisted(() => ({
  api: vi.fn(),
  handlers: new Set<(status: unknown, node: string) => void>(),
}));
vi.mock("../src/lib/api", () => ({ nodeApi: api }));
vi.mock("../src/lib/events", () => ({
  onAnyNode: (_: string, handler: (data: unknown, id: string) => void) => {
    handlers.add(handler);
    return () => handlers.delete(handler);
  },
}));

const image = "data:image/jpeg;base64,YQ==";
const status = () => ({ channel_id: "c", thumbnails: { u: { data_url: image, updated_at: Date.now() / 1000 } } });
function push(data: unknown, node = "n") {
  act(() => handlers.forEach(handler => handler(data, node)));
}

function mount(encrypted = false) {
  vi.useFakeTimers();
  const watch = vi.fn();
  const profile = vi.fn();
  render(<div className="vmember" onClick={profile}>
    <span>Member</span>
    <LivePreviewBadge name="Member" onWatch={watch}
      target={{ nodeId: "n", channelId: "c", userId: "u", encrypted }} />
  </div>);
  const row = screen.getByText("Member").parentElement!;
  return { row, watch, profile };
}
async function hover(row: HTMLElement) {
  fireEvent.pointerEnter(row, { pointerType: "mouse" });
  await act(() => vi.advanceTimersByTimeAsync(155));
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  api.mockReset();
});

it("uses the pushed still on row hover and watches only after crossing to the button", async () => {
  const { row, watch, profile } = mount();
  push(status());
  await hover(row);
  expect(api).not.toHaveBeenCalled();
  expect(screen.getByRole("img").getAttribute("src")).toBe(image);
  fireEvent.pointerLeave(row);
  fireEvent.pointerEnter(screen.getByRole("dialog"));
  act(() => vi.advanceTimersByTime(300));
  expect(watch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Watch"));
  expect(watch).toHaveBeenCalledExactlyOnceWith(true);
  expect(profile).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("reuses a fetched still on repeat hovers and expires it while closed", async () => {
  const { row } = mount();
  api.mockResolvedValueOnce(status()).mockResolvedValue(null);
  await hover(row);
  expect(screen.getByRole("img").getAttribute("src")).toBe(image);
  fireEvent.pointerLeave(row);
  act(() => vi.advanceTimersByTime(250));
  await hover(row);
  expect(api).toHaveBeenCalledOnce();
  expect(screen.getByRole("img")).toBeTruthy();
  fireEvent.pointerLeave(row);
  act(() => vi.advanceTimersByTime(250));
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => vi.advanceTimersByTime(31_000));
  await hover(row);
  expect(api).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByText("Watch")).toBeTruthy();
});

it("ignores other nodes, unsafe stills and late requests after pause", async () => {
  let finish!: (value: unknown) => void;
  api.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  const { row } = mount();
  push(status(), "other");
  await hover(row);
  expect(api).toHaveBeenCalledWith("n", "/channels/c/voice-status");
  expect(screen.queryByRole("img")).toBeNull();
  push(status());
  expect(screen.getByRole("img")).toBeTruthy();
  push({ channel_id: "c", thumbnails: {} });
  await act(async () => finish(status()));
  expect(screen.queryByRole("img")).toBeNull();
  const bad = status();
  bad.thumbnails.u.data_url = "https://example.invalid/";
  push(bad);
  expect(screen.queryByRole("img")).toBeNull();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("skips quick flyovers and keeps encrypted streams watchable without a thumbnail", async () => {
  const { row, watch } = mount(true);
  fireEvent.pointerEnter(row);
  fireEvent.pointerLeave(row);
  act(() => vi.advanceTimersByTime(300));
  expect(screen.queryByRole("dialog")).toBeNull();
  push(status());
  await hover(row);
  expect(api).not.toHaveBeenCalled();
  expect(screen.queryByRole("img")).toBeNull();
  fireEvent.click(screen.getByText("Watch"));
  expect(watch).toHaveBeenCalledOnce();
});

it("publishes only the local share outside the stage and clears on pause without stopping it", async () => {
  const track = { enabled: true, readyState: "live", stop: vi.fn() };
  const voice = { channel: { id: "c" }, nodeId: "n", sharing: true,
    peers: [{ isLocal: false, screen: {} }, { isLocal: true, screen: track }] } as unknown as VoiceSnapshot;
  vi.stubGlobal("MediaStream", class { constructor(public tracks: unknown[]) {} });
  let video!: HTMLVideoElement;
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async function(this: HTMLVideoElement) { video = this; });
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn() } as any);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(image);
  const { rerender } = renderHook(({ paused, encrypted }) =>
    useStreamThumbnailPublisher({ ...voice, e2eeActive: encrypted }, paused),
    { initialProps: { paused: false, encrypted: true } });
  expect(video).toBeUndefined();
  rerender({ paused: false, encrypted: false });
  expect(video.srcObject).toMatchObject({ tracks: [track] });
  Object.defineProperties(video, { videoWidth: { value: 1280 }, videoHeight: { value: 720 } });
  await act(async () => { fireEvent.loadedData(video); });
  expect(api).toHaveBeenCalledWith("n", "/channels/c/voice-status", "PUT", { thumbnail: image });
  await act(async () => rerender({ paused: true, encrypted: false }));
  expect(api).toHaveBeenLastCalledWith("n", "/channels/c/voice-status", "PUT", { clear_thumbnail: true });
  expect(track.stop).not.toHaveBeenCalled();
  expect(video.srcObject).toBeNull();
});
