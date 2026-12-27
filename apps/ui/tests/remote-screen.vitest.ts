import { afterEach, expect, it, vi } from "vitest";
import { NativeScreen } from "../src/lib/nativeScreen";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/session", () => ({ tauri: () => ({ core: { invoke } }) }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("renders and clears the host cursor even if DXGI sends no new desktop pixels", async () => {
  const track = { readyState: "live", stop: vi.fn() };
  const ctx = {
    canvas: { width: 1280, height: 720 },
    drawImage: vi.fn(), translate: vi.fn(), fillText: vi.fn(),
    save() {}, restore() {}, scale() {}, beginPath() {}, roundRect() {}, fill() {}, stroke() {},
  };
  vi.spyOn(document, "createElement").mockReturnValue({
    getContext: () => ctx,
    captureStream: () => ({ getVideoTracks: () => [track] }),
  } as unknown as HTMLCanvasElement);
  vi.stubGlobal("Path2D", class {});
  const bitmap = { width: 1280, height: 720, close: vi.fn() };
  vi.stubGlobal("createImageBitmap", async () => bitmap);
  const frames = Array.from({ length: 4 }, () => Promise.withResolvers<ArrayBuffer>());
  let index = 0;
  invoke.mockImplementation(async (name: string) => {
    if (name === "screen_frame") return frames[index++].promise;
  });
  const screen = new NativeScreen(message => { throw Error(message); });
  frames[0].resolve(new ArrayBuffer(16));
  await screen.capture({ display: "display2", resolution: "source", fps: 30, audio: false }, undefined, true);
  expect(invoke).toHaveBeenCalledWith("screen_start", expect.objectContaining({ display: "display2" }));
  screen.showHostPointer(true, [0.25, 0.5]);
  frames[1].resolve(new ArrayBuffer(0));
  await vi.waitFor(() => expect(ctx.translate).toHaveBeenCalledWith(320, 360));
  screen.showHostPointer(false, null);
  frames[2].resolve(new ArrayBuffer(0));
  await vi.waitFor(() => expect(ctx.drawImage).toHaveBeenCalledTimes(3));
  expect(ctx.fillText).toHaveBeenCalledTimes(1);
  screen.stop();
  frames[3].resolve(new ArrayBuffer(0));
  expect(bitmap.close).toHaveBeenCalledOnce();
  expect(track.stop).toHaveBeenCalledOnce();
});
