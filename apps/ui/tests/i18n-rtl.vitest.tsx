import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthScreen } from "../src/components/AuthScreens";
import { applyLocaleToDocument, getLocale, setLocale, t, translationKeys } from "../src/lib/i18n";

beforeEach(() => {
  applyLocaleToDocument("en");
});

afterEach(() => {
  cleanup();
  setLocale("en");
  applyLocaleToDocument("en");
});

describe("i18n and RTL support", () => {
  it("provides non-empty EN and FA translations for every translation key", () => {
    expect(translationKeys.length).toBeGreaterThanOrEqual(50);
    for (const key of translationKeys) {
      const enVal = t(key, undefined, "en");
      const faVal = t(key, undefined, "fa");
      expect(enVal.trim().length).toBeGreaterThan(0);
      expect(faVal.trim().length).toBeGreaterThan(0);
    }
  });

  it("updates document dir/lang and AuthScreen labels when switching between EN and FA", () => {
    render(<AuthScreen onAuthed={vi.fn()} onChangeServer={vi.fn()} canChangeServer={false} />);
    expect(getLocale()).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
    expect(screen.getByText("Username")).toBeTruthy();

    fireEvent.click(screen.getByText("فارسی"));
    expect(getLocale()).toBe("fa");
    expect(document.documentElement.dir).toBe("rtl");
    expect(document.documentElement.lang).toBe("fa");
    expect(screen.getByText("نام کاربری")).toBeTruthy();

    fireEvent.click(screen.getByText("English"));
    expect(getLocale()).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
  });
});
