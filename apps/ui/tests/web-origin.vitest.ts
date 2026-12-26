import { beforeEach, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  document.head.innerHTML = "";
});

function setApi(origin: string) {
  document.head.innerHTML = '<meta name="tiscord-api" content="' + origin + '">';
}

it("uses the hosting origin by default", async () => {
  expect((await import("../src/lib/session")).getServer()).toBe(location.origin);
});

it("routes REST and WS to the configured origin without moving tokens", async () => {
  setApi("https://api.example.org:8443/");
  const old = await import("../src/lib/session");
  expect(old.getServer()).toBe("https://api.example.org:8443");
  expect(old.wsUrl()).toBe("wss://api.example.org:8443/ws");
  old.setToken("old-secret");
  vi.resetModules();
  setApi("https://other.example.org");
  const current = await import("../src/lib/session");
  expect(current.getServer()).toBe("https://other.example.org");
  expect(current.getToken()).toBeNull();
});

it("rejects URLs containing user info", async () => {
  setApi("https://user@api.example.org");
  await expect(import("../src/lib/session")).rejects.toThrow("HTTPS origin");
});

it("maps redirected deep links to the API while retaining unrelated origins", async () => {
  setApi("https://api.example.org");
  const { parseInternalLink } = await import("../src/lib/internalLinks");
  expect(parseInternalLink(location.origin + "/?tiscord=abc")?.nodeUrl).toBe("https://api.example.org");
  expect(parseInternalLink(location.origin + "/?invite=abc123")?.nodeUrl).toBe("https://api.example.org");
  expect(parseInternalLink("https://other.example.org/?tiscord=abc")?.nodeUrl).toBe("https://other.example.org");
});
