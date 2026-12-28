import React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { ChatView, DmView, GroupDmView } from "../src/components/ChatView";

const { api, group, sync, decode } = vi.hoisted(() => ({
  api: vi.fn(), group: vi.fn(), sync: vi.fn(), decode: vi.fn(),
}));
vi.mock("../src/lib/api", () => ({ api }));
vi.mock("../src/lib/events", () => ({ on: () => () => {}, send: vi.fn() }));
vi.mock("../src/lib/nodes", () => ({ nodeManager: { getActiveNodeId: () => "n" } }));
vi.mock("../src/lib/crypto/e2eeManager", () => ({
  useE2ee: () => {}, dmGroupIdFor: () => "dm",
  e2eeManager: { encryptPayloadForGroup: async () => ({content: "cipher", encryption_version: 1}), getGroupState: group, syncGroup: sync, getDowngradeAlert: () => null, decryptMessageContent: decode },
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

it("reuses the send key on retry and confirms the right row without a socket echo", async () => {
  const view = render(<ChatView {...props as React.ComponentProps<typeof ChatView>} />);
  await view.findByText("Visible message");
  api.mockRejectedValueOnce(new Error("Temporary failure"))
    .mockResolvedValueOnce({ ...page[0], id: "sent", author_id: "a", author: "Alex" });
  const input = view.getByLabelText("Message #general");
  fireEvent.change(input, { target: { value: "Hello from Alex" } });
  fireEvent.submit(input.closest("form")!);
  fireEvent.click(await view.findByText("Try again"));
  await waitFor(() => expect(view.container.querySelector('[data-msg-id="sent"]')).toBeTruthy());
  const posts = api.mock.calls.filter(([, method]) => method === "POST");
  expect(posts).toHaveLength(2);
  expect(posts[0][3]).toBeTruthy();
  expect(posts[1][3]).toBe(posts[0][3]);
  expect(view.getAllByText("Hello from Alex")).toHaveLength(1);
  expect(view.container.querySelector("[data-optimistic-id]")).toBeNull();
});
