import { t as localize } from "./i18n";
import { tauri } from "./session";
import type { StreamShareOptions } from "./streams";

export interface ShareDisplay {
  id: string;
  label: string;
  width: number;
  height: number;
  audio: boolean;
}

export async function shareDisplays(): Promise<ShareDisplay[]> {
  const bridge = tauri();
  if (!bridge || typeof createImageBitmap !== "function" ||
      typeof HTMLCanvasElement === "undefined" || !HTMLCanvasElement.prototype.captureStream) return [];
  // Older desktop shells and unsupported targets retain the standard picker.
  return bridge.core.invoke<ShareDisplay[]>("screen_displays").catch(() => []);
}

// Audio-enabled native packets carry a little-endian PCM byte count,
// mono 48 kHz float samples and an optional JPEG (static screen).
class SharedAudio {
  private readonly context = new AudioContext({ sampleRate: 48000 });
  private readonly output = this.context.createMediaStreamDestination();
  readonly track = this.output.stream.getAudioTracks()[0];
  private next = 0;

  async start() {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.context.resume(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Error("System audio did not start. Retry sharing or turn off sound.")), 5000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  consume(packet: ArrayBuffer) {
    if (packet.byteLength < 4) {
      throw new Error("Invalid screen audio packet");
    }
    const count = new DataView(packet).getUint32(0, true);
    if (count % 4 || count > 96000 || count + 4 > packet.byteLength) {
      throw new Error("Invalid screen audio packet");
    }
    if (count > 0) {
      this.enqueuePcm(packet, 4, count);
    }
    return new Uint8Array(packet, 4 + count);
  }

  enqueuePcm(bufferData: ArrayBuffer, byteOffset: number, byteLength: number) {
    if (this.track.enabled === false || byteLength <= 0 || byteLength % 4 !== 0 || byteOffset + byteLength > bufferData.byteLength) return;
    const { context } = this;
    // Avoid building an unbounded audio delay or leaking unstarted nodes when rendering stalls.
    if (this.next < context.currentTime + 0.5) {
      const buffer = context.createBuffer(1, byteLength / 4, 48000);
      buffer.copyToChannel(new Float32Array(bufferData, byteOffset, byteLength / 4), 0);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(this.output);
      this.next = Math.max(this.next, context.currentTime + 0.015);
      source.start(this.next);
      this.next += buffer.duration;
    }
  }

  stop() {
    this.track?.stop();
    void this.context.close().catch(() => {});
  }
}

/**
 * Standalone native system-audio loopback (Windows WASAPI excluding Tiscord's WebView2 process tree)
 * used when sharing an individual window via the system picker on Windows Desktop.
 */
export class NativeSystemAudio {
  private readonly session = crypto.randomUUID();
  private readonly bridge = tauri()?.core;
  private audio?: SharedAudio;
  private stopped = false;

  get track(): MediaStreamTrack | undefined {
    return this.audio?.track;
  }

  private readonly onExit = () => this.stop();

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    window.removeEventListener("pagehide", this.onExit);
    this.audio?.stop();
    void this.bridge?.invoke("screen_audio_stop", { session: this.session }).catch(() => {});
  }

  async start(): Promise<MediaStreamTrack> {
    if (!this.bridge) throw new Error("Native system audio is unavailable.");
    window.addEventListener("pagehide", this.onExit);
    try {
      this.audio = new SharedAudio();
      await this.audio.start();
      if (!this.audio.track || this.audio.track.readyState === "ended") {
        throw new Error("System audio could not start.");
      }
      await this.bridge.invoke("screen_audio_start", { session: this.session });
      if (this.stopped) throw new Error("System audio cancelled.");
      const track = this.audio.track;
      const pump = async () => {
        while (!this.stopped && track.readyState === "live") {
          const data = await this.bridge!.invoke<ArrayBuffer | number[]>("screen_audio_read", {
            session: this.session,
          });
          if (this.stopped) break;
          const buf = Array.isArray(data) ? Uint8Array.from(data).buffer : data;
          if (buf.byteLength >= 4) {
            this.audio?.enqueuePcm(buf, 0, buf.byteLength - (buf.byteLength % 4));
          }
          await new Promise(resolve => setTimeout(resolve, 15));
        }
        this.stop();
      };
      void pump().catch(() => this.stop());
      return track;
    } catch (error) {
      this.stop();
      throw error instanceof Error ? error : new Error(String(error));
    }
  }
}

// The native JPEG and PCM packets never leave the local WebView.
export class NativeScreen {
  private session: string = crypto.randomUUID();
  private readonly bridge = tauri()?.core;
  private track?: MediaStreamTrack;
  private audio?: SharedAudio;
  private stopped = false;
  private lastFrame?: ImageBitmap;
  private hostPointer?: { point: [number, number] | null };
  private redraw = false;
  constructor(private onFailure: (message: string) => void) {}

  showHostPointer(paused: boolean, point: [number, number] | null) {
    this.hostPointer = paused ? { point } : undefined;
    this.redraw = true;
  }

  // The cyan controller cursor is local. Only draw the amber host cursor
  // while native input is paused, restoring clean pixels even on a still desktop.
  private drawRemoteFrame(context: CanvasRenderingContext2D) {
    if (!this.lastFrame) return;
    context.drawImage(this.lastFrame, 0, 0);
    this.redraw = false;
    if (!this.hostPointer) return;
    const { width, height } = context.canvas;
    const { point } = this.hostPointer;
    context.save();
    const scale = Math.max(1, width / 1440);
    context.scale(scale, scale);
    context.fillStyle = "#18191fee";
    context.beginPath();
    context.roundRect(width / scale / 2 - 95, 12, 190, 32, 16);
    context.fill();
    context.fillStyle = "#ffca62";
    context.font = "600 14px sans-serif";
    context.textAlign = "center";
    context.fillText(localize("Host has control"), width / scale / 2, 33);
    if (point) {
      context.translate(point[0] * width / scale, point[1] * height / scale);
      const arrow = new Path2D("M0 0 L21 14 L12 15 L16 24 L11 26 L7 17 L0 23 Z");
      context.lineWidth = 2;
      context.strokeStyle = "#241903";
      context.fill(arrow);
      context.stroke(arrow);
    }
    context.restore();
  }

  private readonly onExit = () => this.stop();

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.lastFrame?.close();
    this.lastFrame = undefined;
    window.removeEventListener("pagehide", this.onExit);
    this.track?.stop();
    this.audio?.stop();
    void this.bridge?.invoke("screen_stop", { session: this.session }).catch(() => {});
  }

  async capture(options: StreamShareOptions, replaces?: string, remoteControl = false) {
    if (!this.bridge || !options.display) throw new Error("Choose an available display.");
    const { display, resolution, fps, audio } = options;
    const session = this.session = options.captureSession ?? this.session;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("Screen capture is unavailable in this WebView.");
    const frame = async () => {
      const data = await this.bridge!.invoke<ArrayBuffer | number[]>("screen_frame", { session });
      // Tauri's WebView message fallback serializes raw responses as arrays.
      const packet = Array.isArray(data) ? Uint8Array.from(data).buffer : data;
      if (this.stopped) return false;
      if (packet.byteLength === 0) {
        if (this.redraw && this.lastFrame) {
          this.drawRemoteFrame(context);
          return true;
        }
        // Empty frames are common on static desktops. Yield even if IPC
        // resolves synchronously to avoid starving teardown and audio tasks.
        await new Promise(resolve => setTimeout(resolve, 8));
        return false;
      }
      const bytes = this.audio ? this.audio.consume(packet) : packet;
      if (bytes.byteLength === 0) return false;
      const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
      try {
        if (this.stopped) return false;
        if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
          canvas.width = bitmap.width;
          canvas.height = bitmap.height;
        }
        if (remoteControl) {
          this.lastFrame?.close();
          this.lastFrame = bitmap;
          this.drawRemoteFrame(context);
        } else {
          context.drawImage(bitmap, 0, 0);
        }
        return true;
      } finally {
        if (bitmap !== this.lastFrame) bitmap.close();
      }
    };
    window.addEventListener("pagehide", this.onExit);
    try {
      if (audio) {
        this.audio = new SharedAudio();
        await this.audio.start();
        if (!this.audio.track || this.audio.track.readyState === "ended") throw Error("System audio could not start.");
        if (this.stopped) return;
      }
      await this.bridge.invoke("screen_start", { session, display, resolution, fps, audio, ...(replaces ? { replaces } : {}) });
      const deadline = performance.now() + 15000;
      // Do not announce a LIVE stream before capture succeeds.
      while (!this.stopped && !await frame()) {
        if (performance.now() > deadline) throw new Error("No display frame received.");
      }
      if (this.stopped) return;
      const [track] = canvas.captureStream(fps).getVideoTracks();
      if (!track) throw new Error("Cannot create screen video track.");
      this.track = track;
      track.contentHint = "detail";
      // A still desktop may not trigger a new Quartz callback. Redraw it
      // periodically so late subscribers and reconnects get a keyframe.
      const pump = async () => {
        let last = 0;
        while (!this.stopped && track.readyState === "live") {
          if (await frame()) last = performance.now();
          else if (!this.stopped && performance.now() - last >= 1000) {
            context.drawImage(canvas, 0, 0);
            last = performance.now();
          }
        }
        this.stop();
      };
      void pump().catch(error => {
        if (this.stopped) return;
        this.stop();
        this.onFailure(error instanceof Error ? error.message : String(error));
      });
      return { session, video: track, audio: this.audio?.track, width: canvas.width, height: canvas.height, stop: () => this.stop() };
    } catch (error) {
      if (this.stopped) return;
      this.stop();
      throw error instanceof Error ? error : new Error(String(error));
    }
  }
}
