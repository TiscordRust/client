import { afterEach, expect, it, vi } from "vitest";
import { captureInput, remote, videoPoint } from "../src/lib/remote";

function screenVideo() {
  const video = document.createElement("video");
  Object.defineProperties(video, { videoWidth: { value: 1600 }, videoHeight: { value: 900 } });
  video.getBoundingClientRect = () => new DOMRect(10, 50, 800, 600);
  video.setPointerCapture = vi.fn();
  video.hasPointerCapture = () => true;
  video.releasePointerCapture = vi.fn();
  return video;
}
afterEach(() => vi.restoreAllMocks());

it("maps only the visible picture, including the offset below the toolbar", () => {
  const video = screenVideo();
  const point = (clientX: number, clientY: number) => videoPoint(video, new MouseEvent("click", { clientX, clientY }));
  expect(point(10, 124)).toBeNull();
  expect(point(10, 125)).toEqual([0, 0]);
  expect(point(410, 350)).toEqual([0.5, 0.5]);
  expect(point(810, 575)).toEqual([1, 1]);
  video.getBoundingClientRect = () => new DOMRect(0, 0, 1000, 450);
  expect(point(99, 50)).toBeNull();
  expect(point(500, 225)).toEqual([0.5, 0.5]);
});

it("sends a positioned press and release, clamps drags and releases all input on blur", () => {
  const video = screenVideo();
  const send = vi.spyOn(remote, "sendInput").mockImplementation(() => {});
  const cleanup = captureInput(video);
  const pointer = (type: string, clientY: number) => video.dispatchEvent(new PointerEvent(type, {
    pointerId: 7, isPrimary: true, clientX: 410, clientY, button: 0,
  }));
  pointer("pointerdown", 80);
  expect(send).not.toHaveBeenCalled();
  pointer("pointermove", 300);
  pointer("pointerdown", 350);
  expect(send).toHaveBeenCalledWith({type: "mouse_button", down: true, button: "left", position: [0.5, 0.5]}, false);
  pointer("pointerup", 700);
  expect(send).toHaveBeenLastCalledWith({type: "mouse_button", down: false, button: "left", position: [0.5, 1]}, false);
  pointer("pointerdown", 350);
  video.dispatchEvent(new KeyboardEvent("keydown", { code: "ControlLeft", key: "Control" }));
  window.dispatchEvent(new Event("blur"));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "mouse_button", down: false, position: undefined }), false);
  expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ type: "key", key: "Control", down: false }), false);
  cleanup();
  expect(send).toHaveBeenCalledTimes(6);
});
