import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { InternalLinkCard, LinkDirectory } from "../src/components/InternalLinkCard";
import type { Guild } from "../src/lib/api";

const { api, handlers } = vi.hoisted(() => ({
  api: vi.fn(),
  handlers: new Map<string, (event: unknown, node: string) => void>(),
}));
vi.mock("../src/lib/api", () => ({ nodeApi: api }));
vi.mock("../src/components/Avatar", () => ({ Avatar: () => null }));
vi.mock("../src/lib/nodes", () => ({
  nodeManager: {
    findNodeByUrl: () => ({ id: "n", token: "token", user: { id: "u" } }),
    getNode: () => ({ url: "https://node.example/" }),
  },
}));
vi.mock("../src/lib/events", () => ({
  onAnyNode: (event: string, handler: (data: unknown, id: string) => void) => {
    handlers.set(event, handler);
    return () => handlers.delete(event);
  },
}));

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private callback: Function) {}
    observe() { this.callback([{ isIntersecting: true }]); }
    disconnect() {}
  });
});
afterEach(() => { cleanup(); api.mockReset(); vi.unstubAllGlobals(); });

function preview(direct = false) {
  const guilds = [{ id: "g", name: "Squad", _nodeId: "n" } as Guild];
  return render(
    <LinkDirectory.Provider value={{ guilds, channels: [] }}>
      <InternalLinkCard url="https://node.example/?invite=code&channel=c#ticket=secret"
        link={{ nodeUrl: "https://node.example", ...(direct ? { guild: "g" } : { invite: "code" }), channel: "c" }} localOnly />
    </LinkDirectory.Provider>,
  );
}

it("shows authorized participants and drops the Join link when access changes", async () => {
  api.mockResolvedValueOnce({ guild: "g", name: "Lobby", participants: ["Alex", "Sam"] })
    .mockRejectedValueOnce(new Error("Forbidden"));
  const card = preview();
  const join = await card.findByRole("link", { name: "Join Lobby in Squad" });
  expect(join.getAttribute("href")).toBe("https://node.example/?tiscord=g&channel=c");
  expect([...join.querySelectorAll(".voice-invite-member")].map(row => row.textContent)).toEqual(["Alex", "Sam"]);
  expect(api).toHaveBeenCalledWith("n", "/channels/c/voice-preview?invite=code");
  act(() => handlers.get("guild.channels_updated")!({ guild_id: "g" }, "n"));
  await waitFor(() => expect(api).toHaveBeenCalledTimes(2));
  expect(card.queryByText("Join")).toBeNull();
  expect(card.container.textContent).not.toContain("Alex");
});

it("does not display names or a Join link on denied access", async () => {
  api.mockRejectedValueOnce(new Error("Forbidden"));
  const card = preview();
  await act(async () => {});
  expect(card.queryByText("Join")).toBeNull();
  expect(card.container.textContent).not.toContain("Lobby");
});

it("keeps a password-protected room joinable without exposing its occupants", async () => {
  api.mockResolvedValueOnce({ guild: "g", name: "Lobby", participants: null });
  const card = preview();
  expect(await card.findByText("Join")).toBeTruthy();
  expect(card.getByText("Password required")).toBeTruthy();
});

it.each([true, false])("checks access on older servers for channel and invite links (direct=%s)", async direct => {
  api.mockRejectedValueOnce({ status: 404 }).mockResolvedValueOnce({ options: [] });
  if (!direct) api.mockResolvedValueOnce({ name: "Squad" });
  api.mockResolvedValueOnce([{ id: "c", guild_id: "g", name: "Lobby", kind: "voice", has_password: false }])
    .mockResolvedValueOnce([
      { guild_id: "g", channel_id: "c", username: "Alex" },
      { guild_id: "g", channel_id: "other", username: "Sam" },
    ]);
  const card = preview(direct);
  const join = await card.findByRole("link", { name: "Join Lobby in Squad" });
  expect(join.querySelector(".voice-invite-member")?.textContent).toBe("Alex");
  expect(join.textContent).not.toContain("Sam");
  expect(api).toHaveBeenCalledWith("n", "/channels/c/voice-policy");
});

it("never falls back after a permission denial", async () => {
  api.mockRejectedValueOnce({ status: 403 });
  const card = preview(true);
  await act(async () => {});
  expect(api).toHaveBeenCalledTimes(1);
  expect(card.queryByText("Join")).toBeNull();
});

it("never requests occupants if legacy connect permission is denied", async () => {
  api.mockRejectedValueOnce({ status: 404 }).mockRejectedValueOnce({ status: 403 });
  const card = preview(true);
  await act(async () => {});
  expect(api).toHaveBeenCalledTimes(2);
  expect(card.queryByText("Join")).toBeNull();
});

it("keeps locked legacy room participants private", async () => {
  api.mockRejectedValueOnce({ status: 404 }).mockResolvedValueOnce({ options: [] })
    .mockResolvedValueOnce([{ id: "c", guild_id: "g", name: "Lobby", kind: "voice", has_password: true }]);
  const card = preview(true);
  expect(await card.findByText("Password required")).toBeTruthy();
  expect(api).toHaveBeenCalledTimes(3);
  expect(card.getByText("Join")).toBeTruthy();
});

it("shows capacity and participant flags in the voice channel layout", async () => {
  api.mockResolvedValueOnce({ guild: "g", name: "Lobby", user_limit: 5, participants: ["Alex"],
    members: [{ guild_id: "g", channel_id: "c", username: "Alex", user_id: "a", priority: true, self_muted: true }] });
  const card = preview();
  expect(await card.findByText("1/5")).toBeTruthy();
  expect(card.getByLabelText("Priority speaker")).toBeTruthy();
  expect(card.getByLabelText("Muted")).toBeTruthy();
});
