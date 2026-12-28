import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { EmojiPicker } from "../src/components/EmojiPicker";
import { recordRecentEmoji, suggestedEmojis } from "../src/lib/emojiHelper";
import { setLocale, t } from "../src/lib/i18n";
import { installTooltips } from "../src/lib/tooltips";

afterEach(() => {
  cleanup();
  setLocale("en");
  localStorage.clear();
  vi.useRealTimers();
});

it("keeps the most recent picks first and ages out old favorites", () => {
  vi.useFakeTimers();
  localStorage.setItem("tiscord.emoji.recents.v1", '["🚀"]');
  for (let i = 0; i < 10; i++) recordRecentEmoji("🔥");
  for (const char of ["💎","😀","😭","🪐","⭐"]) recordRecentEmoji(char);
  expect(suggestedEmojis()).toEqual(["⭐","🪐","😭","😀","🔥","💎","🚀"]);
  vi.advanceTimersByTime(8 * 7 * 86400000);
  for (const char of ["💎","😀","😭","🪐","⭐"]) recordRecentEmoji(char);
  expect(suggestedEmojis()[4]).toBe("💎");
});

it("searches Persian annotations and preserves skin tones in history", () => {
  setLocale("fa");
  expect(t("Server Icon")).toBe("نماد سرور");
  recordRecentEmoji("👋🏽");
  const pick = vi.fn();
  render(<EmojiPicker mode="reaction" onPick={pick} />);
  expect(screen.getByText("اخیر و پراستفاده")).toBeTruthy();
  fireEvent.click(screen.getByText("👋🏽"));
  expect(pick).toHaveBeenCalledWith("👋🏽");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "خنده" } });
  fireEvent.click(screen.getByText("😂"));
  expect(pick).toHaveBeenLastCalledWith("😂");
});

it("shows a custom tooltip, updates it, and dismisses it on Escape", async () => {
  vi.useFakeTimers();
  const dispose = installTooltips();
  try {
    const { rerender } = render(<button data-tooltip="First">Test</button>);
    const button = screen.getByRole("button");
    fireEvent.pointerOver(button);
    vi.advanceTimersByTime(400);
    expect(screen.getByRole("tooltip").textContent).toBe("First");
    rerender(<button data-tooltip="Second">Test</button>);
    await Promise.resolve();
    expect(screen.getByRole("tooltip").textContent).toBe("Second");
    fireEvent.keyDown(button, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(button.hasAttribute("aria-describedby")).toBe(false);
  } finally { dispose(); }
});
