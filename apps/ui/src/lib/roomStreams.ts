import { t as localize } from "./i18n";
import { Room, RoomEvent, Track, type Participant } from "livekit-client";
import { NativeScreen } from "./nativeScreen";
import { captureBrowser, screenSize, type StreamShareOptions } from "./streams";
import { notifyDesktop, playActionSound, playStreamSound, playStreamViewerSound } from "./sound";

const topic = "tiscord.watch.v1";
const video = Track.Source.ScreenShare;
const audio = Track.Source.ScreenShareAudio;
type Capture = Awaited<ReturnType<typeof captureBrowser>> & { session?: string };
type Share = { paused?: boolean; opts: StreamShareOptions; capture?: Capture; stop?: () => void; published?: boolean };

// All media uses the already authenticated room. Data messages are advisory
// viewer indicators only. A packet never causes a subscription or a capture.
export class RoomStreams {
  private host?: Share;
  private pending?: Share;
  private selected?: string;
  private retries: number[] = [];
  private waiting?: number;
  private ready = false;
  private seen = new Map<string, string>();

  constructor(private room: Room, private refresh: () => void, private deafened: () => boolean,
              private report: (message: string) => void) {
    room.on(RoomEvent.TrackPublished, (pub, peer) => {
      if (pub.source === video) {
        if (this.ready && !this.deafened()) {
          playStreamSound();
          notifyDesktop(peer.name || peer.identity, localize("Started sharing their screen"), undefined, "stream");
        }
        if (this.waiting && this.watching(peer)) this.watch(peer.identity);
      }
      this.sync();
    }).on(RoomEvent.TrackUnpublished, (pub, peer) => {
      if (pub.source === video) {
        this.forget(peer.identity);
        if (this.ready && !this.deafened()) playStreamSound("end");
      }
      this.sync();
    }).on(RoomEvent.TrackSubscribed, () => this.sync())
      .on(RoomEvent.TrackUnsubscribed, () => this.sync())
      .on(RoomEvent.ParticipantDisconnected, peer => {
        this.seen.delete(peer.identity);
        this.forget(peer.identity);
        this.sync();
      }).on(RoomEvent.ParticipantConnected, () => { if (this.selected) this.announce(); })
      .on(RoomEvent.ParticipantPermissionsChanged, (_, peer) => {
        if (peer !== room.localParticipant) return;
        if (!this.allowed()) void this.stopShare();
        if (!peer.permissions?.canSubscribe) this.watch(null);
      }).on(RoomEvent.Disconnected, () => this.dispose())
      .on(RoomEvent.Reconnected, () => { this.seen.clear(); this.connected(); })
      .on(RoomEvent.DataReceived, (data, peer, _, channel) => {
        if (!this.ready || channel !== topic || !peer || data.length > 256 ||
            room.remoteParticipants.get(peer.identity) !== peer) return;
        const id = new TextDecoder().decode(data);
        const me = room.localParticipant.identity;
        const old = this.seen.get(peer.identity);
        if (id === old) return;
        if (id && !this.sharing(id === me ? room.localParticipant : room.remoteParticipants.get(id))) return;
        if (id) this.seen.set(peer.identity, id);
        else this.seen.delete(peer.identity);
        if (!this.deafened() && (old === me || id === me)) playStreamViewerSound(id === me ? "join" : "leave");
        this.refresh();
      });
  }

  private allowed() {
    const p = this.room.localParticipant.permissions;
    return p?.canPublish && (!p.canPublishSources.length || p.canPublishSources.includes(3));
  }

  private forget(id: string) {
    if (this.selected === id) this.watch(null);
    for (const [viewer, host] of this.seen) if (host === id) this.seen.delete(viewer);
  }

  private announce() {
    if (!this.ready || this.waiting) return;
    void this.room.localParticipant.publishData(new TextEncoder().encode(this.selected ?? ""),
      { topic, reliable: true }).catch(() => {});
  }

  // A reliable packet can arrive before LiveKit resolves a newly joined
  // sender. Repeat the current state without trusting anonymous packets.
  private notifySelection() {
    this.retries.forEach(clearTimeout);
    this.announce();
    this.retries = [3000, 6500].map(ms => window.setTimeout(() => this.announce(), ms));
  }

  connected() {
    this.ready = true;
    if (this.selected && !this.sharing(this.room.remoteParticipants.get(this.selected))) this.watch(null);
    this.sync();
    if (this.selected) this.notifySelection();
  }

  dispose() {
    this.ready = false;
    this.retries.forEach(clearTimeout);
    clearTimeout(this.waiting);
    this.selected = undefined;
    this.seen.clear();
    void this.stopShare();
  }

  watch(id: string | null, joining = false) {
    clearTimeout(this.waiting);
    this.waiting = undefined;
    this.selected = undefined;
    if (this.ready && id && this.room.localParticipant.permissions?.canSubscribe !== false) {
      if (this.sharing(this.room.remoteParticipants.get(id))) this.selected = id;
      else if (joining) {
        this.selected = id;
        this.waiting = window.setTimeout(() => {
          this.watch(null);
          this.report(localize("This stream has ended."));
        }, 5000);
      }
    }
    this.notifySelection();
    this.sync();
    return !!this.selected;
  }

  watching(peer: Participant) { return this.selected === peer.identity; }
  sharing(peer?: Participant) {
    return peer === this.room.localParticipant ? !!this.host?.published : !!peer?.getTrackPublication(video);
  }

  screen(peer: Participant) {
    if (peer === this.room.localParticipant) return this.host?.capture?.video;
    return this.watching(peer) ? peer.getTrackPublication(video)?.track : undefined;
  }

  viewers(peer: Participant | string) {
    const id = typeof peer === "string" ? peer : peer.identity;
    const viewers = [...this.seen].filter(([, host]) => host === id).map(([v]) => v);
    if (this.selected === id && !this.waiting) viewers.push(this.room.localParticipant.identity);
    return viewers;
  }

  private sync() {
    if (!this.ready) return;
    for (const peer of this.room.remoteParticipants.values()) {
      const share = peer.getTrackPublication(video);
      for (const pub of peer.trackPublications.values()) {
        const screen = pub.source === audio || pub.source === video;
        const want = screen ? this.watching(peer) && !!share && share.trackName === pub.trackName :
          pub.source === Track.Source.Camera || pub.source === Track.Source.Microphone;
        if (pub.isDesired !== want) pub.setSubscribed(want);
        if (screen && pub.track) pub.track.mediaStreamTrack.enabled = want;
      }
    }
    this.refresh();
  }

  private async stopShare() {
    const host = this.host;
    if (!host) return;
    this.host = undefined;
    this.pending?.stop?.();
    this.pending = undefined;
    host.stop?.();
    this.forget(this.room.localParticipant.identity);
    if (host.published && this.ready && !this.deafened()) playStreamSound("end");
    if (this.ready) this.refresh();
    if (host.capture) {
      await Promise.all([host.capture.video, host.capture.audio].map(track =>
        track && this.room.localParticipant.unpublishTrack(track).catch(() => {})));
    }
  }

  get paused() { return !!this.host?.paused; }
  get switching() { return !!this.pending; }

  setPaused(paused: boolean) {
    const host = this.host;
    if (!host?.published || !host.capture || this.pending || this.paused === paused) return;
    host.paused = paused;
    host.capture.video.enabled = !paused;
    if (host.capture.audio) host.capture.audio.enabled = !paused;
    const pub = this.room.localParticipant.getTrackPublication(video);
    // Mute the screen publication only. The shared audio track is silenced above.
    if (pub) void (paused ? pub.mute() : pub.unmute()).catch(() => {
      if (this.host === host) this.report(localize("Could not update the screen share status."));
    });
    if (!this.deafened()) playActionSound(paused ? "pause" : "resume");
    this.refresh();
  }

  async changeSource(opts: StreamShareOptions, report: (message: string) => void) {
    const old = this.host;
    const lp = this.room.localParticipant;
    const pub = lp.getTrackPublication(video);
    if (!old?.published || !old.capture || !pub?.track || this.pending || !this.ready || !this.allowed()) return;
    this.setPaused(true);
    if (this.room.isE2EEEnabled && !lp.isE2EEEnabled) throw Error("Encrypted media is not ready.");
    const next: Share = { opts, paused: true };
    this.pending = next;
    this.refresh();
    const fail = (message: string) => {
      if (this.host === next) void this.stopShare();
      else if (this.pending === next) {
        this.pending = undefined;
        next.stop?.();
        this.refresh();
      } else return;
      report(message);
    };
    try {
      const native = opts.display ? new NativeScreen(fail) : undefined;
      next.stop = () => native?.stop();
      const capture = native ? await native.capture(opts, old.capture.session) : await captureBrowser(opts);
      if (!capture || this.pending !== next) { capture?.stop(); return; }
      next.stop = capture.stop;
      next.capture = capture;
      capture.video.addEventListener("ended", () => fail(localize("Screen sharing ended.")), { once: true });
      if (capture.video.readyState === "ended") throw Error("The new source closed.");
      capture.video.enabled = false;
      if (capture.audio) capture.audio.enabled = false;
      // Preserve the video publication and watch subscriptions across the swap.
      await pub.track.replaceTrack(capture.video, true);
      if (this.pending !== next) {
        await lp.unpublishTrack(capture.video).catch(() => {});
        return;
      }
      this.host = next;
      next.published = true;
      old.stop?.();
      if (old.capture.audio) await lp.unpublishTrack(old.capture.audio).catch(() => {});
      if (this.host !== next) return;
      if (capture.audio && capture.audio.readyState !== "ended") {
        try {
          await lp.publishTrack(capture.audio, { name: pub.trackName, source: audio });
          if (this.host !== next) { await lp.unpublishTrack(capture.audio); return; }
          capture.audio.addEventListener("ended", () => {
            if (this.host !== next) return;
            next.opts = { ...next.opts, audio: false };
            report(localize("Screen audio stopped. Choose another source to reconnect it."));
            this.refresh();
          }, { once: true });
        } catch { capture.audio.stop(); }
      }
      if (opts.audio && (!capture.audio || capture.audio.readyState === "ended")) {
        next.opts = { ...opts, audio: false };
        report(localize("Sharing video only. Audio is unavailable for this source."));
      }
      this.pending = undefined;
      if (this.host === next) this.setPaused(false);
    } finally {
      if (this.pending === next) {
        this.pending = undefined;
        if (this.host !== next) next.stop?.();
        this.refresh();
      }
    }
  }

  async toggleShare(options: StreamShareOptions | undefined, report: (message: string) => void) {
    if (this.host) {
      if (!this.host.published && options) return;
      await this.stopShare();
      if (!options) return;
    }
    if (!this.ready || !this.allowed()) throw Error("Screen sharing is unavailable in this room.");
    const lp = this.room.localParticipant;
    const opts = options ?? { resolution: "1080p", fps: 30, audio: true };
    if (this.room.isE2EEEnabled && !lp.isE2EEEnabled) throw Error("Encrypted media is not ready.");
    const host: Share = { opts };
    this.host = host;
    const stop = () => { if (this.host === host) void this.stopShare(); };
    try {
      let capture: Capture | undefined;
      if (opts.display !== undefined) {
        const native = new NativeScreen(message => {
          if (this.host === host) { stop(); report(message); }
        });
        host.stop = () => native.stop();
        capture = await native.capture(opts);
      } else capture = await captureBrowser(opts);
      if (!capture || this.host !== host) { capture?.stop(); stop(); return; }
      host.capture = capture;
      host.stop = capture.stop;
      capture.video.addEventListener("ended", stop, { once: true });
      if (capture.video.readyState === "ended") { stop(); return; }
      const name = crypto.randomUUID();
      const maxBitrate = { "720p": 2500000, "1080p": 5000000, source: 9000000, "4k": 18000000 }[opts.resolution];
      await lp.publishTrack(capture.video, { name, source: video, simulcast: true,
        screenShareEncoding: { maxBitrate, maxFramerate: opts.fps } });
      if (this.host !== host) { await lp.unpublishTrack(capture.video); return; }
      if (capture.audio && capture.audio.readyState !== "ended") {
        await lp.publishTrack(capture.audio, { name, source: audio });
        if (this.host !== host) { await lp.unpublishTrack(capture.audio); return; }
      }
      if (opts.audio && (!capture.audio || capture.audio.readyState === "ended")) {
        host.opts = { ...host.opts, audio: false };
        report(localize("Sharing video only. Select a source with audio and enable sound in the system picker."));
      } else if (capture.audio) {
        capture.audio.addEventListener("ended", () => {
          if (this.host !== host) return;
          host.opts = { ...host.opts, audio: false };
          report(localize("Screen audio stopped. Choose Change Source to reconnect it."));
          this.refresh();
        }, { once: true });
      }
      host.published = true;
      if (!this.deafened()) playStreamSound();
      this.sync();
    } catch (error) {
      if (this.host !== host) return;
      await this.stopShare();
      throw error;
    }
  }

  getShareOptions() { return this.host?.published ? { ...this.host.opts } : null; }

  async updateShareOptions(patch: Partial<Pick<StreamShareOptions, "resolution" | "fps">>) {
    const host = this.host;
    if (!host?.published || !host.capture) return;
    const next = { ...host.opts, ...patch };
    if (next.display || next.fps > host.opts.fps || screenSize(next.resolution)[0] > screenSize(host.opts.resolution)[0]) {
      throw Error("Restart sharing to increase quality or change desktop capture settings.");
    }
    const [width, height] = screenSize(next.resolution);
    await host.capture.video.applyConstraints({ width: { max: width }, height: { max: height }, frameRate: { max: next.fps } });
    host.opts = next;
    this.sync();
  }
}
