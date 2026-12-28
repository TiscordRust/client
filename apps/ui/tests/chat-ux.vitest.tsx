import { describe, expect, it, vi } from "vitest";
import { uploadWithProgress } from "../src/lib/uploadProgress";
import {
  enqueueOptimisticSend,
  markOptimisticFailed,
  reconcileIncomingMessage,
} from "../src/lib/optimisticMessages";
import { resolveUnreadBoundary } from "../src/lib/unreadBoundary";

describe("Chat UX wiring helpers", () => {
  it("reports upload progress and supports cancellation", async () => {
    const progressEvents: number[] = [];
    let aborted = false;

    class MockXHR {
      status = 200;
      responseText = JSON.stringify({ id: "att-1" });
      upload: { onprogress?: (ev: { lengthComputable: boolean; loaded: number; total: number }) => void } = {};
      onabort?: () => void;
      onerror?: () => void;
      onload?: () => void;
      open = vi.fn();
      setRequestHeader = vi.fn();
      send = vi.fn(() => {
        this.upload.onprogress?.({ lengthComputable: true, loaded: 50, total: 100 });
        this.onload?.();
      });
      abort = vi.fn(() => {
        aborted = true;
        this.onabort?.();
      });
    }

    vi.stubGlobal("XMLHttpRequest", MockXHR);
    try {
      const task = uploadWithProgress<{ id: string }>(
        "https://example.test/api/uploads",
        new FormData(),
        { authorization: "Bearer tok" },
        (pct) => progressEvents.push(pct),
      );
      const result = await task.promise;
      expect(result.id).toBe("att-1");
      expect(progressEvents).toEqual([50, 100]);
      expect(aborted).toBe(false);
      class PendingXHR extends MockXHR { send = vi.fn(); }
      vi.stubGlobal("XMLHttpRequest", PendingXHR);
      const pending = uploadWithProgress("/api/uploads", new FormData(), {}, vi.fn());
      pending.cancel();
      await expect(pending.promise).rejects.toMatchObject({ name: "AbortError" });
      expect(aborted).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("handles optimistic send failure and retry reconciliation without duplicates", () => {
    let queue = enqueueOptimisticSend([], "nonce-1", "hello world");
    expect(queue).toHaveLength(1);
    expect(queue[0].status).toBe("pending");

    queue = markOptimisticFailed(queue, "nonce-1", "network down");
    expect(queue[0].status).toBe("failed");
    expect(queue[0].error).toBe("network down");

    queue = reconcileIncomingMessage(queue, { id: "msg-42", content: "hello world", clientNonce: "nonce-1" });
    queue = reconcileIncomingMessage(queue, { id: "msg-42", content: "hello world" });
    expect(queue).toHaveLength(1);
    expect(queue[0].id).toBe("msg-42");
    expect(queue[0].status).toBe("confirmed");
  });

  it("computes unread boundary anchor and detects unloaded history", () => {
    const msgs = [
      { id: "m1", created_at: 100 },
      { id: "m2", created_at: 200 },
      { id: "m3", created_at: 300 },
    ];
    expect(resolveUnreadBoundary(msgs, "m1", 100)).toEqual({
      firstUnreadId: "m2",
      firstUnreadIndex: 1,
      needsHistoryFetch: false,
    });
    expect(resolveUnreadBoundary(msgs, "older", 50).needsHistoryFetch).toBe(true);
    expect(resolveUnreadBoundary(msgs, "m3", 300).firstUnreadId).toBeNull();
  });
});
