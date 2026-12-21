import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { Track } from "livekit-client";
import { Button, ActionButton } from "../src/components/ui";
import { SelfPreview, nearestDock } from "../src/components/SelfPreview";

afterEach(cleanup);

for (const Control of [Button, ActionButton]) {
  it(Control.name + " blocks repeated clicks and unlocks after completion", async () => {
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const run = vi.fn(() => pending);
    const ui = render(<Control onClick={run}>Save</Control>);
    const button = ui.getByRole("button") as HTMLButtonElement;
    for (let i = 0; i < 10; i++) fireEvent.click(button);
    expect(run).toHaveBeenCalledTimes(1);
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.querySelector(".ui-spin")).toBeTruthy();
    await act(async () => finish());
    expect(button.disabled).toBe(false);
    expect(button.querySelector(".ui-spin")).toBeNull();
  });
}

it("retains normal click behavior for synchronous controls", () => {
  const run = vi.fn();
  const ui = render(<Button onClick={run}>Mute</Button>);
  fireEvent.click(ui.getByText("Mute"));
  fireEvent.click(ui.getByText("Mute"));
  expect(run).toHaveBeenCalledTimes(2);
});

it("shows progress, then both local tracks, detaching without stopping capture", async () => {
  const camera = { attach: vi.fn(), detach: vi.fn() } as unknown as Track;
  const screen = { attach: vi.fn(), detach: vi.fn() } as unknown as Track;
  const stopCamera = vi.fn(async () => {});
  const stopShare = vi.fn(async () => {});
  const onOpen = vi.fn();
  const onSettings = vi.fn();
  const props = { stopCamera, stopShare, cameraBusy: false, shareBusy: false, viewers: ["Alex", "Sam"], cameraViewers: ["Sam"], onOpen, onSettings };
  const ui = render(<SelfPreview {...props} cameraBusy />);
  expect(ui.getByRole("status", { name: "Updating camera" })).toBeTruthy();
  ui.rerender(<SelfPreview {...props} camera={camera} screen={screen} />);
  const videos = ui.container.querySelectorAll("video");
  expect(videos.length).toBe(2);
  expect(ui.getByLabelText("2 viewers").textContent).toBe("2");
  const settings = ui.getByLabelText("Camera settings");
  fireEvent.click(settings);
  expect(onSettings).toHaveBeenCalledWith("camera", settings);
  expect(onOpen).not.toHaveBeenCalled();
  fireEvent.click(ui.getByLabelText("Expand camera"));
  fireEvent.click(ui.getByLabelText("Expand screen"));
  expect(onOpen.mock.calls).toEqual([["camera"], ["screen"]]);
  expect([...videos].every(v => v.muted && v.autoplay)).toBe(true);
  await act(async () => fireEvent.click(ui.getByLabelText("Stop screen")));
  expect(stopShare).toHaveBeenCalledTimes(1);
  expect(stopCamera).not.toHaveBeenCalled();
  ui.rerender(<SelfPreview {...props} camera={camera} />);
  expect(screen.detach).toHaveBeenCalledTimes(1);
  expect(camera.attach).toHaveBeenCalledTimes(1);
  ui.rerender(<SelfPreview {...props} />);
  expect(camera.detach).toHaveBeenCalledTimes(1);
  expect(ui.container.children.length).toBe(0);
});

it("snaps to the nearest of nine positions, including at the edges", () => {
  for (const [x, col] of [[-25, 0], [52, 1], [126, 2]]) {
    for (const [y, row] of [[12, 0], [72, 1], [175, 2]]) {
      expect(nearestDock({ x, y }, { x: 100, y: 180 })).toEqual({ x: col, y: row });
    }
  }
  expect(nearestDock({ x: 2, y: -3 }, { x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
});

it("dragging across the preview snaps on release without opening it", () => {
  const onOpen = vi.fn();
  const camera = { attach: vi.fn(), detach: vi.fn() } as unknown as Track;
  vi.stubGlobal("DOMMatrixReadOnly", class { m41 = 0; m42 = 0; });
  try {
    const ui = render(<SelfPreview camera={camera} cameraBusy={false} shareBusy={false}
      stopCamera={vi.fn()} stopShare={vi.fn()} viewers={[]} cameraViewers={["Sam"]}
      onOpen={onOpen} onSettings={vi.fn()} />);
    const panel = ui.getByRole("region");
    const target = ui.getByLabelText("Expand camera");
    target.setPointerCapture = vi.fn();
    const point = { pointerId: 1, clientX: 440, clientY: 310, button: 0 };
    fireEvent.pointerDown(target, { ...point, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(target, point);
    expect(panel.style.transform).toBe("translate3d(440px, 310px, 0px)");
    fireEvent.pointerUp(target, point);
    expect(panel.dataset.snap).toBe("true");
    expect(panel.style.transform).toBe("translate3d(500px, 325px, 0px)");
    fireEvent.click(target, { detail: 1 });
    expect(onOpen).not.toHaveBeenCalled();
    expect(ui.getByLabelText("1 viewer").textContent).toBe("1");
  } finally { vi.unstubAllGlobals(); }
});
