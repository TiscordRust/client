import { t as localize } from "./i18n";
// "Ask to Remote Desktop" client. The server enforces Close Friends + consent + token scope;
// this file drives the sessions (LiveKit room, screen share, input channel).
import { Room, RoomEvent, Track } from "livekit-client";
import { useSyncExternalStore } from "react";

import { api, nodeApi, type RemoteToken } from "./api";
import { onAnyNode } from "./events";
import { NativeScreen, shareDisplays } from "./nativeScreen";
import { nodeManager } from "./nodes";
import { tauri } from "./session";
import { classifyScreenShareError, type StreamShareOptions } from "./streams";
import { isWebRtcSupported, notifyWebRtcUnavailable } from "./webrtc";

export interface Incoming { id: string; from: string; from_id: string; nodeId?: string }
export interface Active {
  id: string;
  role: "host" | "controller";
  mode: "view" | "control";
  peerName: string;
  peerId: string;
  nodeId?: string;
  video?: Track;
}
export interface RemoteSnapshot {
  incoming: Incoming | null;
  outgoing: { id: string; name: string; nodeId?: string } | null;
  active: Active | null;
  notice: string | null;
}

interface HostCapture {
  native?: NativeScreen;
  video: MediaStreamTrack;
  displayId?: string;
  displaySurface?: string;
  width?: number;
  height?: number;
  fps?: number;
  stop: () => void;
}

class RemoteEngine {
  private snap: RemoteSnapshot = { incoming: null, outgoing: null, active: null, notice: null };
  private incomingQueue: Incoming[] = [];
  private pendingAccepted = new Map<string, { mode: "view" | "control"; nodeId: string }>();
  private listeners = new Set<() => void>();
  private room: Room | null = null;
  private inputSequence = 0;
  private hostCapture: HostCapture | null = null;

  constructor() {
    onAnyNode("remote.request", (d: Incoming, nodeId: string) => {
      const inc: Incoming = { ...d, nodeId };
      if (!this.snap.incoming) {
        this.set({ incoming: inc });
      } else if (this.snap.incoming.id !== inc.id && !this.incomingQueue.some((q) => q.id === inc.id)) {
        this.incomingQueue.push(inc);
      }
    });
    onAnyNode("remote.accepted", (d: { id: string; mode: "view" | "control" }, nodeId: string) => {
      const out = this.snap.outgoing;
      if (out?.id === d.id) {
        void this.start(d.id, "controller", out.name, "", out.nodeId ?? nodeId);
      } else if (d?.id) {
        this.pendingAccepted.set(d.id, { mode: d.mode, nodeId });
      }
    });
    onAnyNode("remote.denied", (d: { id?: string }) => {
      if (d?.id) this.pendingAccepted.delete(d.id);
      if (!d?.id || this.snap.outgoing?.id === d.id) {
        this.set({ outgoing: null, notice: localize("Your remote request was declined") });
      }
    });
    onAnyNode("remote.ended", (d: { id: string }) => {
      this.pendingAccepted.delete(d.id);
      this.incomingQueue = this.incomingQueue.filter((q) => q.id !== d.id);
      if (this.snap.incoming?.id === d.id) {
        this.set({ incoming: this.incomingQueue.shift() ?? null });
      }
      if (this.snap.active?.id === d.id || this.snap.outgoing?.id === d.id) {
        void this.teardown(localize("The remote session ended"));
      }
    });
    // Panic hotkey from the desktop shell
    void tauri()?.event.listen("remote-revoked", () => void this.end());
    void tauri()?.event.listen("remote-host-pointer", ({ payload }) => {
      const [id, paused, point] = payload as [string, boolean, [number, number] | null];
      if (this.snap.active?.id === id) this.hostCapture?.native?.showHostPointer(paused, point);
    });
  }

  private remoteApi<T = unknown>(nodeId: string | undefined, path: string, method = "GET", body?: unknown): Promise<T> {
    return nodeId ? nodeApi<T>(nodeId, path, method, body) : api<T>(path, method, body);
  }

  subscribe = (l: () => void) => (this.listeners.add(l), () => this.listeners.delete(l));
  getSnapshot = () => this.snap;
  private set(p: Partial<RemoteSnapshot>) {
    this.snap = { ...this.snap, ...p };
    for (const l of [...this.listeners]) {
      if (this.listeners.has(l)) l();
    }
  }
  dismissNotice() {
    this.set({ notice: null });
  }

  async request(hostId: string, name: string, nodeId?: string) {
    if (this.snap.active || this.snap.outgoing) return;
    const targetNodeId = nodeId ?? nodeManager.getActiveNodeId() ?? undefined;
    if (!isWebRtcSupported()) {
      notifyWebRtcUnavailable(targetNodeId);
      return;
    }
    try {
      const r = await this.remoteApi<{ id: string }>(targetNodeId, "/remote/request", "POST", { host_id: hostId });
      const early = this.pendingAccepted.get(r.id);
      if (early) {
        this.pendingAccepted.delete(r.id);
        this.set({ outgoing: { id: r.id, name, nodeId: targetNodeId }, notice: null });
        void this.start(r.id, "controller", name, hostId, targetNodeId ?? early.nodeId);
      } else {
        this.set({ outgoing: { id: r.id, name, nodeId: targetNodeId }, notice: null });
      }
    } catch (e) {
      this.set({ notice: e instanceof Error ? e.message : "Request failed" });
    }
  }

  async dismissNode(nodeId: string) {
    this.incomingQueue = this.incomingQueue.filter((inc) => inc.nodeId !== nodeId);
    if (this.snap.incoming?.nodeId === nodeId) await this.respond(false);
  }

  async cancelOutgoing() {
    const o = this.snap.outgoing;
    if (!o) return;
    this.pendingAccepted.delete(o.id);
    this.set({ outgoing: null });
    await this.remoteApi(o.nodeId, `/remote/${o.id}/end`, "POST").catch(() => {});
  }

  private async acquireBrowserScreen(): Promise<HostCapture | null> {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error("Screen sharing is unavailable in this browser.");
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30, max: 60 } },
        audio: false,
      });
      const [video] = stream.getVideoTracks();
      if (!video) {
        stream.getTracks().forEach((t) => t.stop());
        return null;
      }
      const settings = video.getSettings() as { displaySurface?: string; width?: number; height?: number };
      return {
        video,
        displaySurface: settings.displaySurface,
        width: settings.width,
        height: settings.height,
        fps: 30,
        stop: () => stream.getTracks().forEach((t) => t.stop()),
      };
    } catch (err) {
      const info = classifyScreenShareError(err);
      if (info.cancelled) return null;
      throw new Error(info.message);
    }
  }

  private async acquireDesktopScreen(control: boolean): Promise<HostCapture | null> {
    const bridge = tauri()?.core;
    if (!bridge) return this.acquireBrowserScreen();
    const displays = await shareDisplays();
    if (!displays.length) {
      if (control) throw new Error("Remote control requires an available desktop display.");
      return this.acquireBrowserScreen();
    }
    const session = crypto.randomUUID();
    const selection = await bridge
      .invoke<StreamShareOptions | null>("screen_pick", { session, allowWindows: !control })
      .catch(() => null);
    if (!selection) return null;
    if (control && !displays.some(d => d.id === selection.display)) return null;
    if (!selection.display) {
      return this.acquireBrowserScreen();
    }
    const native = new NativeScreen((message) => {
      if (this.snap.active?.role === "host") {
        void this.end(message);
      }
    });
    const cap = await native.capture({
      resolution: selection.resolution,
      fps: selection.fps,
      audio: Boolean(selection.audio),
      display: selection.display,
      captureSession: session,
    }, undefined, control);
    if (!cap) return null;
    return {
      native,
      video: cap.video,
      displayId: selection.display,
      displaySurface: selection.display.startsWith("window:") ? "window" : "monitor",
      width: cap.width,
      height: cap.height,
      fps: selection.fps,
      stop: cap.stop,
    };
  }

  /** Host answers a request. Control needs a second, native confirmation in the desktop app. */
  async respond(accept: boolean, mode: "view" | "control" = "view") {
    const inc = this.snap.incoming;
    if (!inc) return;
    this.set({ incoming: this.incomingQueue.shift() ?? null });
    let granted = false;
    let capture: HostCapture | null = null;
    try {
      if (accept && !isWebRtcSupported()) {
        notifyWebRtcUnavailable(inc.nodeId);
        await this.remoteApi(inc.nodeId, `/remote/${inc.id}/respond`, "POST", { accept: false }).catch(() => {});
        return;
      }
      if (accept) {
        if (tauri()?.core) {
          if (mode === "control") {
            const ok = await tauri()?.core.invoke<boolean>("remote_grant", {
              sessionId: inc.id,
              controller: inc.from,
              mode,
            });
            if (!ok) accept = false;
            else granted = true;
          }
          if (accept) {
            capture = await this.acquireDesktopScreen(mode === "control");
            if (!capture) accept = false;
          }
        } else {
          // On Web, acquire getDisplayMedia immediately inside the click gesture before any network await
          // so Chromium/Firefox transient user activation never expires.
          capture = await this.acquireBrowserScreen();
          if (!capture) accept = false;
        }
      }
      if (!accept && granted) {
        void tauri()?.core.invoke("remote_revoke");
        granted = false;
      }
      await this.remoteApi(
        inc.nodeId,
        `/remote/${inc.id}/respond`,
        "POST",
        accept ? { accept: true, mode } : { accept: false },
      );
      if (accept && capture) {
        await this.start(inc.id, "host", inc.from, inc.from_id, inc.nodeId, capture);
      } else {
        capture?.stop();
      }
    } catch (e) {
      capture?.stop();
      if (granted) void tauri()?.core.invoke("remote_revoke");
      await this.remoteApi(inc.nodeId, `/remote/${inc.id}/respond`, "POST", { accept: false }).catch(() => {});
      this.set({ notice: e instanceof Error ? e.message : localize("Could not answer the request") });
    }
  }

  private async start(
    id: string,
    role: "host" | "controller",
    peerName: string,
    peerId: string,
    nodeId?: string,
    preCaptured?: HostCapture,
  ) {
    let localCapture = preCaptured ?? null;
    if (!isWebRtcSupported()) {
      localCapture?.stop();
      await this.remoteApi(nodeId, `/remote/${id}/end`, "POST").catch(() => {});
      await this.teardown();
      notifyWebRtcUnavailable(nodeId);
      return;
    }
    try {
      const t = await this.remoteApi<RemoteToken>(nodeId, `/remote/${id}/token`, "POST");
      const room = new Room({ adaptiveStream: false, dynacast: false });
      this.room = room;
      const active: Active = { id, role, mode: t.mode, peerName, peerId, nodeId };
      this.set({ outgoing: null, active });
      let ready = false;
      if (role === "host" && t.mode === "control") {
        let lastPointer = 0;
        room.on(RoomEvent.DataReceived, (payload, participant, _k, topic) => {
          // Only the session peer's input on the input topic ever reaches the OS, bound to sessionId.
          if (!ready || this.room !== room || topic !== "input" || participant?.identity !== peerId) return;
          try {
            const event = JSON.parse(new TextDecoder().decode(payload));
            // Lossy moves can arrive after a newer reliable click or release.
            if (Number.isSafeInteger(event.seq) && event.type !== "key") {
              if (event.type === "mouse_move" && event.seq <= lastPointer) return;
              lastPointer = Math.max(lastPointer, event.seq);
            }
            void tauri()?.core.invoke("remote_input", { sessionId: id, event, position: event.position }).catch(() => {});
          } catch { /* ignore */ }
        });
      }
      room.on(RoomEvent.ParticipantConnected, (p) => {
        if (role === "host" && this.snap.active?.id === id && !this.snap.active.peerId) {
          this.set({ active: { ...this.snap.active, peerId: p.identity } });
        }
      });
      room.on(RoomEvent.ParticipantDisconnected, () => {
        if (this.room === room && this.snap.active?.id === id) {
          void this.teardown(localize("The remote session ended"));
        }
      });
      room.on(RoomEvent.TrackSubscribed, (track) => {
        if (track.kind === Track.Kind.Video && this.snap.active?.id === id) {
          this.set({ active: { ...this.snap.active, video: track } });
        }
      });
      room.on(RoomEvent.TrackUnsubscribed, (track) => {
        if (track.kind === Track.Kind.Video && this.snap.active?.id === id && this.snap.active.video === track) {
          this.set({ active: { ...this.snap.active, video: undefined } });
        }
      });
      if (role === "host") {
        // If the host stops screen sharing via the OS/browser native banner, end the session & disarm control.
        room.on(RoomEvent.LocalTrackUnpublished, (pub) => {
          if (pub.source === Track.Source.ScreenShare && this.snap.active?.id === id) {
            void this.end();
          }
        });
      }
      room.on(RoomEvent.Disconnected, () => {
        if (this.room === room) void this.teardown();
      });
      await room.connect(t.url, t.token);
      if (this.room !== room) {
        localCapture?.stop();
        await room.disconnect().catch(() => {});
        return;
      }
      if (role === "controller") {
        // Pick up any video track already subscribed during room.connect().
        for (const p of room.remoteParticipants.values()) {
          for (const pub of p.trackPublications.values()) {
            if (pub.track?.kind === Track.Kind.Video && this.snap.active?.id === id) {
              this.set({ active: { ...this.snap.active, video: pub.track } });
              break;
            }
          }
        }
      }
      if (role === "host") {
        if (this.snap.active && !this.snap.active.peerId) {
          const peer = [...room.remoteParticipants.values()][0];
          if (peer) this.set({ active: { ...this.snap.active, peerId: peer.identity } });
        }
        if (!localCapture) {
          localCapture = await this.acquireBrowserScreen();
        }
        if (!localCapture || localCapture.video.readyState === "ended") {
          throw new Error("Screen sharing was cancelled.");
        }
        this.hostCapture = localCapture;
        localCapture.video.addEventListener(
          "ended",
          () => {
            if (this.snap.active?.id === id) void this.end();
          },
          { once: true },
        );
        const pub = await room.localParticipant.publishTrack(localCapture.video, {
          source: Track.Source.ScreenShare,
          simulcast: false,
          screenShareEncoding: {
            maxBitrate: 5_000_000,
            maxFramerate: localCapture.fps ?? 30,
          },
        });
        if (!pub?.track) {
          throw new Error("Could not publish shared screen.");
        }
        if (t.mode === "control") {
          if (!localCapture.displayId || localCapture.displaySurface !== "monitor" || !tauri()?.core) {
            throw new Error("Remote control requires an entire monitor.");
          }
          await tauri()!.core.invoke("remote_set_display", {
            sessionId: id, display: localCapture.displayId, width: localCapture.width, height: localCapture.height,
          });
          ready = this.room === room;
        }
      }
    } catch (e) {
      localCapture?.stop();
      // Notify server/peer if startup failed (e.g. host cancelled screen picker) so peer doesn't hang.
      await this.remoteApi(nodeId, `/remote/${id}/end`, "POST").catch(() => {});
      await this.teardown(e instanceof Error ? e.message : localize("Could not start the remote session"));
    }
  }

  sendInput(ev: Record<string, unknown>, lossy: boolean) {
    const a = this.snap.active;
    if (!this.room || a?.role !== "controller" || a.mode !== "control") return;
    const packet = { ...ev, seq: ++this.inputSequence };
    void this.room.localParticipant.publishData(new TextEncoder().encode(JSON.stringify(packet)), { reliable: !lossy, topic: "input" }).catch(() => {});
  }

  async end(notice?: string) {
    const a = this.snap.active;
    const notify = a ? this.remoteApi(a.nodeId, `/remote/${a.id}/end`, "POST").catch(() => {}) : undefined;
    await this.teardown(notice);
    await notify;
  }

  private async teardown(notice?: string) {
    const room = this.room;
    const cap = this.hostCapture;
    this.room = null;
    this.hostCapture = null;
    cap?.stop();
    void tauri()?.core.invoke("remote_revoke");
    this.set({ active: null, outgoing: null, notice: notice ?? this.snap.notice });
    await room?.disconnect().catch(() => {});
  }
}

export const remote = new RemoteEngine();
export const useRemote = () => useSyncExternalStore(remote.subscribe, remote.getSnapshot);

/** Map only the visible object-fit: contain image. Drags may end outside it. */
export function videoPoint(video: HTMLVideoElement, e: MouseEvent, clamp = false): [number, number] | null {
  const { videoWidth, videoHeight } = video;
  const r = video.getBoundingClientRect();
  if (!videoWidth || !videoHeight || !r.width || !r.height) return null;
  const scale = Math.min(r.width / videoWidth, r.height / videoHeight);
  const w = videoWidth * scale, h = videoHeight * scale;
  const x = (e.clientX - r.left - (r.width - w) / 2) / w;
  const y = (e.clientY - r.top - (r.height - h) / 2) / h;
  if (!clamp && (x < 0 || x > 1 || y < 0 || y > 1)) return null;
  return [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))];
}

export function captureInput(video: HTMLVideoElement): () => void {
  video.tabIndex = 0;
  video.focus();
  const send = (ev: Record<string, unknown>, lossy = false) => remote.sendInput(ev, lossy);
  const buttons = ["left", "middle", "right"];
  const keys = new Map<string, string>();
  let drag: { id: number; button: string } | undefined;
  let frame = 0;
  let pending: [number, number] | null = null;
  function cancelMove() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    pending = null;
  }
  function release(position?: [number, number] | null) {
    cancelMove();
    if (!drag) return;
    const { id, button } = drag;
    drag = undefined;
    send({ type: "mouse_button", button, down: false, position });
    if (video.hasPointerCapture(id)) video.releasePointerCapture(id);
  }
  function reset() {
    release();
    for (const [code, key] of keys) send({ type: "key", key, code, down: false });
    keys.clear();
    video.classList.remove("pointing");
  }
  const h = {
    pointermove: (e: PointerEvent) => {
      if (!e.isPrimary || (drag && drag.id !== e.pointerId)) return;
      pending = videoPoint(video, e, !!drag);
      video.classList.toggle("pointing", !!pending);
      if (frame || !pending) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (pending) send({ type: "mouse_move", x: pending[0], y: pending[1] }, true);
        pending = null;
      });
    },
    pointerdown: (e: PointerEvent) => {
      const position = videoPoint(video, e);
      const button = buttons[e.button];
      if (!e.isPrimary || drag || !position || !button) return;
      cancelMove();
      e.preventDefault();
      video.focus();
      video.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, button };
      send({ type: "mouse_button", button, down: true, position });
    },
    pointerup: (e: PointerEvent) => {
      if (drag?.id === e.pointerId) release(videoPoint(video, e, true));
    },
    pointercancel: reset,
    lostpointercapture: (e: PointerEvent) => { if (drag?.id === e.pointerId) release(); },
    pointerleave: () => { if (!drag) { cancelMove(); video.classList.remove("pointing"); } },
    blur: reset,
    contextmenu: (e: Event) => e.preventDefault(),
    wheel: (e: WheelEvent) => {
      const position = videoPoint(video, e);
      if (!position) return;
      cancelMove();
      send({ type: "scroll", dx: Math.sign(e.deltaX) || 0, dy: -Math.sign(e.deltaY) || 0, position });
      e.preventDefault();
    },
    keydown: (e: KeyboardEvent) => {
      e.preventDefault();
      if (e.repeat && ["Control", "Shift", "Alt", "Meta"].includes(e.key)) return;
      keys.set(e.code, e.key);
      send({ type: "key", key: e.key, code: e.code, down: true });
    },
    keyup: (e: KeyboardEvent) => {
      const key = keys.get(e.code);
      if (!key) return;
      keys.delete(e.code);
      send({ type: "key", key, code: e.code, down: false });
      e.preventDefault();
    },
  };
  window.addEventListener("pointerup", h.pointerup);
  window.addEventListener("blur", reset);
  for (const [k, f] of Object.entries(h)) video.addEventListener(k, f as EventListener, { passive: false });
  return () => {
    reset();
    window.removeEventListener("pointerup", h.pointerup);
    window.removeEventListener("blur", reset);
    for (const [k, f] of Object.entries(h)) video.removeEventListener(k, f as EventListener);
  };
}
