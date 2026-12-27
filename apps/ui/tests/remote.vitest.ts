import { describe, expect, it, vi } from "vitest";
import { captureInput, remote } from "../src/lib/remote";

describe("Ask to Remote Desktop input capture & session safety", () => {
  it("releases held mouse buttons on window mouseup/blur and sends integer scroll deltas", () => {
    const sent: Array<{ ev: Record<string, unknown>; lossy: boolean }> = [];
    const spy = vi.spyOn(remote, "sendInput").mockImplementation((ev, lossy) => {
      sent.push({ ev, lossy });
    });

    const video = document.createElement("video");
    Object.defineProperty(video, "videoWidth", { value: 1920 });
    Object.defineProperty(video, "videoHeight", { value: 1080 });
    video.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 1920, height: 1080, right: 1920, bottom: 1080, x: 0, y: 0, toJSON: () => ({}) });

    video.setPointerCapture = vi.fn();
    video.hasPointerCapture = () => false;
    const cleanup = captureInput(video);
    try {
      // Press left button inside video, then release outside on window -> must release cleanly.
      video.dispatchEvent(new PointerEvent("pointerdown", { isPrimary: true, pointerId: 1, button: 0, clientX: 960, clientY: 540, bubbles: true }));
      window.dispatchEvent(new PointerEvent("pointerup", { isPrimary: true, pointerId: 1, button: 0 }));

      const downEv = sent.find((s) => s.ev.type === "mouse_button" && s.ev.down === true);
      const upEv = sent.find((s) => s.ev.type === "mouse_button" && s.ev.down === false);
      expect(downEv?.ev).toEqual({ type: "mouse_button", button: "left", down: true, position: [0.5, 0.5] });
      expect(upEv?.ev).toEqual({ type: "mouse_button", button: "left", down: false, position: [0, 0] });

      // Press right button, then blur window -> must release right button automatically.
      sent.length = 0;
      video.dispatchEvent(new PointerEvent("pointerdown", { isPrimary: true, pointerId: 2, button: 2, clientX: 100, clientY: 100, bubbles: true }));
      window.dispatchEvent(new Event("blur"));
      expect(sent.some((s) => s.ev.type === "mouse_button" && s.ev.button === "right" && s.ev.down === false)).toBe(true);

      // Wheel events send clean integers (never -0 or NaN).
      sent.length = 0;
      video.dispatchEvent(new WheelEvent("wheel", { deltaX: 0, deltaY: 120, bubbles: true }));
      expect(sent[0]?.ev).toEqual({ type: "scroll", dx: 0, dy: -1, position: [0, 0] });
      expect(Object.is((sent[0]?.ev as { dx: number }).dx, -0)).toBe(false);
    } finally {
      cleanup();
      spy.mockRestore();
    }
  });
});
