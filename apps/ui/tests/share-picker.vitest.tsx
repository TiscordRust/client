import React from "react";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SharePicker } from "../src/components/SharePicker";
import type { PreviewLayout } from "../src/lib/windowPreviews";

const app = { id: "window:12:34", label: "Editor", width: 1200, height: 800, audio: true };
const display = { ...app, id: "display-1", label: "Display 1" };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

it.each([false, true])("uses window previews for first share and source changes (changing=%s)", async changing => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("devicePixelRatio", 2);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function(this: HTMLElement) {
    return this.classList.contains("ui-dialog-actions") ? new DOMRect(0, 400, 500, 60) : new DOMRect(20, 40, 200, 100);
  });
  const point = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true, value: () => document.querySelector("[data-window]"),
  });
  try {
    const previews = vi.fn<PreviewLayout>(async tiles => tiles.map(t => t.id));
    const onStart = vi.fn();
    const ui = render(<SharePicker changing={changing} onClose={vi.fn()} onStart={onStart}
      loadSources={async () => [app, display]} previews={previews} />);
    expect(ui.getByRole("dialog").getAttribute("aria-label")).toBe(changing ? "Change app or screen" : "Share your screen");
    await ui.findByText("Editor");
    await waitFor(() => expect(previews).toHaveBeenCalledWith([
      { id: app.id, bounds: [40, 80, 400, 200], clip: [80, 280] },
    ]));
    expect(onStart).not.toHaveBeenCalled();
    fireEvent.click(ui.getByText("Screens"));
    expect(previews).toHaveBeenLastCalledWith([]);
    expect(ui.getByText("Display 1")).toBeTruthy();
    fireEvent.click(ui.getByText("Applications"));
    fireEvent.click(ui.getByText("Editor"));
    expect(onStart).not.toHaveBeenCalled();
    fireEvent.click(ui.getByText(changing ? "Switch & resume" : "Start stream"));
    expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ display: app.id, displaySurface: "window", audio: false }));
    expect(localStorage.getItem("tiscord.stream.prefs")).not.toContain(app.id);
    ui.unmount();
    expect(previews).toHaveBeenLastCalledWith([]);
  } finally {
    if (point) Object.defineProperty(document, "elementFromPoint", point);
    else Reflect.deleteProperty(document, "elementFromPoint");
  }
});

it("keeps the system dialog behind an explicit confirmation on the web", () => {
  const onStart = vi.fn();
  const ui = render(<SharePicker onClose={vi.fn()} onStart={onStart} />);
  fireEvent.click(ui.getByText("Screens"));
  expect(onStart).not.toHaveBeenCalled();
  fireEvent.click(ui.getByText("Continue"));
  expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ displaySurface: "monitor" }));
});
