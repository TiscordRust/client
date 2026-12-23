import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Linux WebKitGTK WebRTC fallback, diagnostics, and pre-join guards", () => {
  it("reports WebRTC diagnostics accurately and formats them without secrets", async () => {
    const prevRpc = (window as unknown as Record<string, unknown>).RTCPeerConnection;
    const prevSdp = (window as unknown as Record<string, unknown>).RTCSessionDescription;
    const prevNav = globalThis.navigator;
    try {
      delete (window as unknown as Record<string, unknown>).RTCPeerConnection;
      delete (window as unknown as Record<string, unknown>).RTCSessionDescription;
      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: { mediaDevices: { getUserMedia: () => Promise.resolve(null) } },
      });

      const { formatWebRtcDiagnostics, getWebRtcDiagnostics, isWebRtcSupported } = await import("../src/lib/webrtc");
      expect(isWebRtcSupported()).toBe(false);
      const diag = getWebRtcDiagnostics();
      expect(diag.supported).toBe(false);
      expect(diag.rtcPeerConnection).toBe(false);
      expect(diag.rtcSessionDescription).toBe(false);
      expect(diag.mediaDevices).toBe(true);
      expect(diag.getUserMedia).toBe(true);

      const text = formatWebRtcDiagnostics(diag);
      expect(text).toContain("WebRTC Capabilities:");
      expect(text).toContain("supported: false");
      expect(text).toContain("RTCPeerConnection: undefined");
      expect(text).toContain("RTCSessionDescription: undefined");
      expect(text).toContain("getUserMedia: available");

      (window as unknown as Record<string, unknown>).RTCPeerConnection = function FakePeer() {};
      (window as unknown as Record<string, unknown>).RTCSessionDescription = function FakeSdp() {};
      expect(isWebRtcSupported()).toBe(true);
      expect(getWebRtcDiagnostics().supported).toBe(true);
    } finally {
      (window as unknown as Record<string, unknown>).RTCPeerConnection = prevRpc;
      (window as unknown as Record<string, unknown>).RTCSessionDescription = prevSdp;
      Object.defineProperty(globalThis, "navigator", { configurable: true, value: prevNav });
    }
  });

  it("strips path, query, fragment, and tokens from browser fallback URL and renders actionable Open in Browser toast", async () => {
    const prevTauri = (window as unknown as Record<string, unknown>).__TAURI__;
    const prevFetch = globalThis.fetch;
    const invokes: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    try {
      (window as unknown as Record<string, unknown>).__TAURI__ = {
        core: {
          invoke: async (cmd: string, args?: Record<string, unknown>) => {
            invokes.push({ cmd, args });
            return undefined;
          },
        },
        event: { listen: async () => () => {} },
      };
      vi.resetModules();

      const { nodeManager } = await import("../src/lib/nodes");
      const { getBrowserFallbackUrl, notifyWebRtcUnavailable, WEBRTC_UNAVAILABLE_MESSAGE } = await import("../src/lib/webrtc");
      const { Toasts } = await import("../src/components/Toasts");

      nodeManager.setPrimaryServerUrl("https://chat.example.com/invite/abc?token=secret#frag");
      const nid = nodeManager.getActiveNodeId();
      expect(getBrowserFallbackUrl(nid)).toBe("https://chat.example.com");

      render(<Toasts />);
      notifyWebRtcUnavailable(nid);

      expect(await screen.findByText(WEBRTC_UNAVAILABLE_MESSAGE)).toBeTruthy();
      const btn = screen.getByRole("button", { name: "Open in Browser" });
      fireEvent.click(btn);

      expect(invokes).toContainEqual({
        cmd: "open_external_url",
        args: { url: "https://chat.example.com/" },
      });
      // Clicking the toast action also dismisses the toast.
      expect(screen.queryByRole("button", { name: "Open in Browser" })).toBeNull();
    } finally {
      (window as unknown as Record<string, unknown>).__TAURI__ = prevTauri;
      globalThis.fetch = prevFetch;
      vi.resetModules();
    }
  });

  it("blocks CallEngine.respond(true) before sending accept when WebRTC is unavailable, while respond(false) still declines", async () => {
    const prevRpc = (window as unknown as Record<string, unknown>).RTCPeerConnection;
    const prevSdp = (window as unknown as Record<string, unknown>).RTCSessionDescription;
    const prevWorklet = (globalThis as Record<string, unknown>).AudioWorkletNode;
    try {
      delete (window as unknown as Record<string, unknown>).RTCPeerConnection;
      delete (window as unknown as Record<string, unknown>).RTCSessionDescription;
      (globalThis as Record<string, unknown>).AudioWorkletNode = class {};
      vi.resetModules();

      const { callEngine } = await import("../src/lib/call");
      const calls: Array<{ path: string; method: string; body: unknown }> = [];
      const engine = callEngine as unknown as {
        callApi: (nodeId: string | undefined, path: string, method?: string, body?: unknown) => Promise<unknown>;
        set: (patch: Record<string, unknown>) => void;
      };
      engine.callApi = async (_nodeId, path, method = "GET", body?: unknown) => {
        calls.push({ path, method, body });
        return {};
      };

      engine.set({
        incoming: { id: "call-42", from_id: "u1", from: "Alice", video: false, nodeId: "n1" },
      });

      // Accepting on a WebRTC-less WebView must NOT send { accept: true } to the server.
      await callEngine.respond(true);
      expect(calls).toEqual([]);
      expect(callEngine.getSnapshot().incoming?.id).toBe("call-42");

      // Declining must still work cleanly so the caller is notified.
      await callEngine.respond(false);
      expect(calls).toEqual([
        { path: "/calls/call-42/respond", method: "POST", body: { accept: false } },
      ]);
      expect(callEngine.getSnapshot().incoming).toBeNull();
    } finally {
      (window as unknown as Record<string, unknown>).RTCPeerConnection = prevRpc;
      (window as unknown as Record<string, unknown>).RTCSessionDescription = prevSdp;
      (globalThis as Record<string, unknown>).AudioWorkletNode = prevWorklet;
      vi.resetModules();
    }
  });

  it("blocks RemoteEngine.request() and RemoteEngine.respond(true) when WebRTC is unavailable", async () => {
    const prevRpc = (window as unknown as Record<string, unknown>).RTCPeerConnection;
    const prevSdp = (window as unknown as Record<string, unknown>).RTCSessionDescription;
    try {
      delete (window as unknown as Record<string, unknown>).RTCPeerConnection;
      delete (window as unknown as Record<string, unknown>).RTCSessionDescription;
      vi.resetModules();

      const { remote } = await import("../src/lib/remote");
      const calls: Array<{ path: string; method: string; body: unknown }> = [];
      const engine = remote as unknown as {
        remoteApi: (nodeId: string | undefined, path: string, method?: string, body?: unknown) => Promise<unknown>;
        set: (patch: Record<string, unknown>) => void;
      };
      engine.remoteApi = async (_nodeId, path, method = "GET", body?: unknown) => {
        calls.push({ path, method, body });
        return {};
      };

      // Outgoing request must not hit /remote/request when WebRTC is missing.
      await remote.request("host-1", "Bob", "n1");
      expect(calls).toEqual([]);
      expect(remote.getSnapshot().outgoing).toBeNull();

      // Incoming accept must not send { accept: true }; it declines cleanly instead.
      engine.set({
        incoming: { id: "rem-9", from_id: "u2", from: "Bob", nodeId: "n1" },
      });
      await remote.respond(true, "view");
      expect(calls).toEqual([
        { path: "/remote/rem-9/respond", method: "POST", body: { accept: false } },
      ]);
      expect(remote.getSnapshot().active).toBeNull();
    } finally {
      (window as unknown as Record<string, unknown>).RTCPeerConnection = prevRpc;
      (window as unknown as Record<string, unknown>).RTCSessionDescription = prevSdp;
      vi.resetModules();
    }
  });
});
