import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyAppearance, defaultPalette, themePresets } from "../src/lib/appearance";
import { filterQuickSwitchItems, QuickSwitcher, type QuickSwitchItem } from "../src/components/QuickSwitcher";

afterEach(cleanup);

describe("QuickSwitcher", () => {
  it("ranks exact, prefix, substring, and fuzzy matches with unread boost", () => {
    const noop = () => {};
    const items: QuickSwitchItem[] = [
      { id: "1", kind: "text", label: "announcements", sublabel: "Main", onSelect: noop },
      { id: "2", kind: "text", label: "general", sublabel: "Main", unread: 3, onSelect: noop },
      { id: "3", kind: "voice", label: "Gaming Lounge", sublabel: "Main", onSelect: noop },
      { id: "4", kind: "dm", label: "george", sublabel: "Direct Message", onSelect: noop },
    ];
    const empty = filterQuickSwitchItems(items, "");
    expect(empty[0].id).toBe("2"); // unread floats to top

    const prefix = filterQuickSwitchItems(items, "gen");
    expect(prefix.map((i) => i.id)).toEqual(["2"]);

    const fuzzy = filterQuickSwitchItems(items, "glng");
    expect(fuzzy.map((i) => i.id)).toContain("3");
  });

  it("supports keyboard navigation and Enter selection", () => {
    const onSelectFirst = vi.fn();
    const onSelectSecond = vi.fn();
    const onClose = vi.fn();
    const items: QuickSwitchItem[] = [
      { id: "c1", kind: "text", label: "general", sublabel: "Server", onSelect: onSelectFirst },
      { id: "c2", kind: "voice", label: "voice-lobby", sublabel: "Server", onSelect: onSelectSecond },
    ];

    render(<QuickSwitcher open items={items} onClose={onClose} />);
    const input = screen.getByLabelText("Search servers, channels, and direct messages");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelectSecond).toHaveBeenCalledTimes(1);
    expect(onSelectFirst).not.toHaveBeenCalled();
  });
});

describe("Appearance presets and accessibility options", () => {
  it("applies fontScale, density, and highContrast attributes to documentElement", () => {
    applyAppearance("dark", defaultPalette, "default", 50, {
      fontScale: 16,
      density: "compact",
      highContrast: true,
    });
    expect(document.documentElement.style.getPropertyValue("--app-font-size")).toBe("16px");
    expect(document.documentElement.dataset.density).toBe("compact");
    expect(document.documentElement.dataset.contrast).toBe("high");
    expect(themePresets.length).toBeGreaterThanOrEqual(5);
  });
});
