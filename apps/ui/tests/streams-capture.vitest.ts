import { describe, expect, it, vi } from "vitest";
import type { LocalParticipant } from "livekit-client";
import { buildScreenCaptureOptions, captureBrowser, classifyScreenShareError, stopScreenShare } from "../src/lib/streams";

describe("V03/V05 screen capture & Wayland/portal cleanup", () => {
  it("builds window capture and app-audio suppression options", () => {
    const opts = buildScreenCaptureOptions({
      resolution: "1080p",
      fps: 30,
      audio: true,
      displaySurface: "window",
      suppressLocalAudioPlayback: true,
    });
    expect(opts.resolution).toEqual({ width: 1920, height: 1080, frameRate: 30 });
    expect(opts.audio).toBe(true);
    expect(opts.surfaceSwitching).toBe("include");
    expect(opts.preferCurrentTab).toBe(false);
    expect(opts.suppressLocalAudioPlayback).toBe(true);
  });

  it("classifies Wayland/portal cancellation separately from hardware errors", () => {
    const cancelled = classifyScreenShareError(Object.assign(new Error("Permission denied by user"), { name: "NotAllowedError" }));
    expect(cancelled.cancelled).toBe(true);

    const portalCancel = classifyScreenShareError(new Error("xdg-desktop-portal ScreenCast cancelled"));
    expect(portalCancel.cancelled).toBe(true);

    const hwErr = classifyScreenShareError(Object.assign(new Error("PipeWire node failed"), { name: "NotReadableError" }));
    expect(hwErr.cancelled).toBe(false);
    expect(hwErr.message).toMatch(/PipeWire/);
  });

  it("releases video and audio MediaStreamTracks on stop and on portal cancellation", async () => {
    let videoStopped = 0;
    let audioStopped = 0;
    let disableCalls = 0;

    const makeParticipant = (failStart: boolean) =>
      ({
        async setScreenShareEnabled(enabled: boolean) {
          if (enabled && failStart) {
            const err = new Error("User cancelled portal picker");
            err.name = "AbortError";
            throw err;
          }
          if (!enabled) disableCalls += 1;
          return undefined;
        },
        getTrackPublication(source: unknown) {
          if (String(source).includes("audio")) {
            return { track: { mediaStreamTrack: { stop: () => { audioStopped += 1; } } } };
          }
          return { track: { mediaStreamTrack: { stop: () => { videoStopped += 1; } } } };
        },
      }) as unknown as LocalParticipant;

    await stopScreenShare(makeParticipant(false));
    expect(disableCalls).toBe(1);
    expect(videoStopped).toBe(1);
    expect(audioStopped).toBe(1);

    // Also verify v0.4.0 captureBrowser passes V05 constraints and stops tracks on empty video.
    let stoppedOnEmpty = 0;
    let capturedConstraints: Record<string, unknown> | undefined;
    const prevNav = globalThis.navigator;
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        mediaDevices: {
          async getDisplayMedia(opts: Record<string, unknown>) {
            capturedConstraints = opts;
            return {
              getVideoTracks: () => [],
              getAudioTracks: () => [],
              getTracks: () => [{ stop: () => { stoppedOnEmpty += 1; } }],
            };
          },
        },
      },
    });
    try {
      await expect(
        captureBrowser({
          resolution: "720p",
          fps: 15,
          audio: true,
          displaySurface: "window",
          suppressLocalAudioPlayback: true,
        }),
      ).rejects.toThrow(/No display selected/);
      expect(stoppedOnEmpty).toBe(1);
      expect(capturedConstraints?.suppressLocalAudioPlayback).toBe(true);
      expect(capturedConstraints?.selfBrowserSurface).toBe("exclude");
      expect((capturedConstraints?.audio as Record<string, unknown>)?.restrictOwnAudio).toBe(true);
      expect((capturedConstraints?.video as Record<string, unknown>)?.displaySurface).toBe("window");

      // Also verify fallback when an older browser throws TypeError on restrictOwnAudio / selfBrowserSurface.
      let calls = 0;
      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: {
          mediaDevices: {
            async getDisplayMedia(opts: Record<string, unknown>) {
              calls += 1;
              if (calls === 1 && opts.selfBrowserSurface) {
                throw Object.assign(new Error("unsupported constraint"), { name: "TypeError" });
              }
              return {
                getVideoTracks: () => [{ id: "v1" }],
                getAudioTracks: () => [{ id: "a1" }],
                getTracks: () => [],
              };
            },
          },
        },
      });
      const fb = await captureBrowser({ resolution: "1080p", fps: 30, audio: true });
      expect(calls).toBe(2);
      expect(fb.video).toBeTruthy();
      expect(fb.audio).toBeTruthy();
    } finally {
      Object.defineProperty(globalThis, "navigator", { configurable: true, value: prevNav });
    }
  });

  it("uses native Tiscord-excluded WASAPI loopback instead of leaky WebView2 audio on Windows desktop", async () => {
    const prevNav = globalThis.navigator;
    const prevTauri = (globalThis as Record<string, unknown>).__TAURI__;
    const prevAudioCtx = globalThis.AudioContext;

    let displayOptsSeen: Record<string, unknown> | undefined;
    const invokes: string[] = [];
    const mockAudioTrack = { readyState: "live", stop: () => { mockAudioTrack.readyState = "ended"; } };
    const mockVideoTrack = {
      readyState: "live",
      stop: () => { mockVideoTrack.readyState = "ended"; },
      addEventListener: () => {},
    };

    class FakeAudioContext {
      currentTime = 0;
      async resume() {}
      createMediaStreamDestination() {
        return { stream: { getAudioTracks: () => [mockAudioTrack] } };
      }
      createBuffer() {
        return { duration: 0.01, copyToChannel: () => {} };
      }
      createBufferSource() {
        return { buffer: null, connect: () => {}, start: () => {} };
      }
      async close() {}
    }

    Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: FakeAudioContext });
    Object.defineProperty(globalThis, "__TAURI__", {
      configurable: true,
      value: {
        core: {
          invoke: async (cmd: string) => {
            invokes.push(cmd);
            if (cmd === "screen_audio_read") return new ArrayBuffer(0);
            return undefined;
          },
        },
      },
    });
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        mediaDevices: {
          async getDisplayMedia(opts: Record<string, unknown>) {
            displayOptsSeen = opts;
            return {
              getVideoTracks: () => [mockVideoTrack],
              getAudioTracks: () => [],
              getTracks: () => [mockVideoTrack],
            };
          },
        },
      },
    });

    try {
      vi.resetModules();
      const { captureBrowser: desktopCaptureBrowser } = await import("../src/lib/streams");
      const cap = await desktopCaptureBrowser({
        resolution: "1080p",
        fps: 30,
        audio: true,
        suppressLocalAudioPlayback: true,
      });
      expect(displayOptsSeen?.audio).toBe(false);
      expect(cap.audio).toBe(mockAudioTrack);
      expect(invokes).toContain("screen_audio_start");
      cap.stop();
      expect(invokes).toContain("screen_audio_stop");
    } finally {
      Object.defineProperty(globalThis, "navigator", { configurable: true, value: prevNav });
      Object.defineProperty(globalThis, "__TAURI__", { configurable: true, value: prevTauri });
      Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: prevAudioCtx });
      vi.resetModules();
    }
  });
});
