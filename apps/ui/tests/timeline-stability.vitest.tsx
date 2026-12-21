import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { ChatView, DmView, GroupDmView } from "../src/components/ChatView";

const { api, group, sync, decode } = vi.hoisted(() => ({
  api: vi.fn(), group: vi.fn(), sync: vi.fn(), decode: vi.fn(),
}));
vi.mock("../src/lib/api", () => ({ api }));
vi.mock("../src/lib/events", () => ({ on: () => () => {} }));
vi.mock("../src/lib/nodes", () => ({ nodeManager: { getActiveNodeId: () => "n" } }));
vi.mock("../src/lib/crypto/e2eeManager", () => ({
  useE2ee: () => {}, dmGroupIdFor: () => "dm",
  e2eeManager: { getGroupState: group, syncGroup: sync, getDowngradeAlert: () => null, decryptMessageContent: decode },
}));
vi.mock("../src/components/Avatar", () => ({ Avatar: () => null }));
vi.mock("../src/components/ChatAudio", () => ({ VoiceRecorder: () => null }));
vi.mock("../src/components/EmojiPicker", () => ({ EmojiPicker: () => null }));
vi.mock("../src/lib/markdown", () => ({ RichMessage: ({content}: {content: string}) => <span>{content}</span>, mentionsUser: () => false }));

const common = {
  selfId: "a", selfName: "Alex", searchOpen: false, onSetSearchOpen: vi.fn(),
  avatarVersions: {}, onOpenProfile: vi.fn(),
};
const page = [{ id: "m", channel_id: "ch", author_id: "b", author: "Bob", sender_id: "b",
  sender: "Bob", created_at: 1700000000, encryption_version: 1, content: "wrapped" }];

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  api.mockResolvedValue(page);
  sync.mockResolvedValue({});
  group.mockReturnValue(null);
  decode.mockResolvedValue({ ok: true, payload: { text: "Visible message" } });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

const props = {
  channel: { id: "ch", guild_id: "guild", name: "general", kind: "text" },
  peer: { id: "b", username: "Bob" },
  group: { id: "group", name: "Team", members: [] },
  canModerate: false, mentionUsers: [], ...common,
};
for (const View of [ChatView, DmView, GroupDmView]) {
  it(View.name + " preserves the same message node through key synchronization", async () => {
    const view = render(<View {...props as React.ComponentProps<typeof View>} />);
    const original = await view.findByText("Visible message");
    group.mockReturnValue({ currentEpoch: 1, verificationCode: "changed" });
    view.rerender(<View {...props as React.ComponentProps<typeof View>} />);
    expect(view.getByText("Visible message")).toBe(original);
    expect(api).toHaveBeenCalledTimes(1);
    expect(view.queryByLabelText("Loading messages")).toBeNull();
  });
}

it("retries unavailable messages without clearing the conversation", async () => {
  decode.mockResolvedValueOnce({ ok: false, reason: "Pending approval" });
  const view = render(<ChatView {...props as React.ComponentProps<typeof ChatView>} />);
  await waitFor(() => expect(view.container.textContent).toContain("Pending approval"));
  group.mockReturnValue({ currentEpoch: 1 });
  view.rerender(<ChatView {...props as React.ComponentProps<typeof ChatView>} />);
  expect(view.container.textContent).toContain("Pending approval");
  expect(await view.findByText("Visible message")).toBeTruthy();
  expect(api).toHaveBeenCalledTimes(2);
});
