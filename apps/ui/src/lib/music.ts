import { t as localize } from "./i18n";
// Synchronized client-side Music Player engine (Muse + JMusicBot + MusicBot architecture).
// Clock-syncs HTMLAudioElement to the server's authoritative `music.state` WebSocket broadcast,
// applies local per-user volume + mute, and supports Muse-style auto-ducking when peers speak.
import { useEffect, useSyncExternalStore } from "react";

import { api } from "./api";
import { on } from "./events";
import { getServer } from "./session";
import { useVoice, voice } from "./voice";

export type MusicSource = "youtube" | "ytmusic" | "soundcloud" | "spotify" | "url";
export type QueueMode = "linear" | "fair";
export type RepeatMode = "off" | "track" | "queue";
export type MusicRole = "admin" | "dj" | "member";

export interface MusicTrack {
  id: string;
  guild_id: string;
  position: number;
  title: string;
  artist: string;
  duration_ms: number;
  source: MusicSource;
  source_url: string;
  resolved_url?: string | null;
  resolved_query: string;
  thumbnail_url?: string | null;
  requested_by: string;
  requested_by_name: string;
  is_auto: number;
  status: "queued" | "resolving" | "ready" | "playing" | "error";
  error_message?: string | null;
  stream_url: string;
  created_at: number;
}

export interface ArtistProfile {
  id: string;
  name: string;
  subtitle: string;
  source: "ytmusic" | "soundcloud";
  thumbnail_url?: string | null;
}

export interface MusicTrackDraft {
  title: string;
  artist: string;
  duration_ms: number;
  source: MusicSource;
  source_url: string;
  resolved_query: string;
  thumbnail_url?: string | null;
}

export interface MusicPlaylistItem {
  id: string;
  playlist_id: string;
  position: number;
  title: string;
  artist: string;
  duration_ms: number;
  source: MusicSource;
  source_url: string;
  resolved_query: string;
  thumbnail_url?: string | null;
}

export interface MusicPlaylist {
  id: string;
  guild_id: string;
  name: string;
  description: string;
  source_url?: string | null;
  cover_url?: string | null;
  created_by: string;
  created_at: number;
  updated_at: number;
  item_count: number;
  items: MusicPlaylistItem[];
}

export interface MusicEngineStatus {
  engine: string;
  native_rust: boolean;
  youtube_innertube: boolean;
  youtube_cookie_configured?: boolean;
  soundcloud_v2: boolean;
  spotify_api_configured: boolean;
  invidious_fallbacks: number;
  piped_fallbacks: number;
  cache_dir: string;
  cache_limit_mb: number;
}

export interface MusicSettings {
  channel_id?: string | null;
  dj_role_id?: string | null;
  queue_mode: QueueMode;
  repeat_mode: RepeatMode;
  volume: number;
  max_queue_size: number;
  max_track_secs: number;
  vote_skip_ratio: number;
  auto_playlist_id?: string | null;
  auto_playlist_shuffle: boolean;
  auto_playlist_auto_skip: boolean;
}

export interface MusicController {
  user_id: string;
  username: string;
  remaining_ms: number;
}

export interface MusicPlayback {
  channel_id?: string | null;
  is_playing: boolean;
  position_ms: number;
  started_at_ms?: number | null;
  current_track_id?: string | null;
  current_track?: MusicTrack | null;
  vote_skips: string[];
  vote_skip_needed: number;
  listeners: number;
  controller?: MusicController | null;
}

export interface MusicState {
  guild_id: string;
  channel_id?: string | null;
  server_time_ms: number;
  my_role?: MusicRole | null;
  settings: MusicSettings;
  playback: MusicPlayback;
  queue: MusicTrack[];
  playlists: MusicPlaylist[];
  engine: MusicEngineStatus;
}

export interface BuiltInApp {
  id: string;
  name: string;
  tagline: string;
  category: string;
  ui_mode: string;
  available: boolean;
  enabled: boolean;
  capabilities: string[];
  engine?: MusicEngineStatus;
}

export interface GuildBotCommand {
  id: string;
  name: string;
  description: string;
  options: unknown[];
}

export interface GuildBotInfo {
  id: string;
  username: string;
  bio?: string | null;
  avatar_updated_at?: number | null;
  commands: GuildBotCommand[];
}

export interface GuildAppsPayload {
  guild_id: string;
  is_encrypted: boolean;
  can_manage_server: boolean;
  can_manage_music: boolean;
  built_in_apps: BuiltInApp[];
  music_bot?: { id: string; username: string } | null;
  guild_bots: GuildBotInfo[];
}

export interface BotAccount {
  id: string;
  username: string;
  owner_id: string;
  avatar_updated_at?: number | null;
  bio?: string | null;
  created_at: number;
}

export const DUCK_THRESHOLD_MIN_DB = -60;
export const DUCK_THRESHOLD_MAX_DB = -15;
export const DUCK_THRESHOLD_DEFAULT_DB = -38;
const DUCK_HYSTERESIS_DB = 4;
const DUCK_ATTACK_MS = 280;
const DUCK_RELEASE_DELAY_MS = 3000;
const DUCK_FADE_MS = 500;
const DUCK_FADE_STEP_MS = 20;

export interface MusicClientSnapshot {
  guildId: string | null;
  voiceChannelId: string | null;
  state: MusicState | null;
  myRole: MusicRole;
  localVolume: number; // 0..100
  localMuted: boolean;
  autoDuck: boolean;
  duckThresholdDb: number; // -60..-15 dB
  ducking: boolean;
  listening: boolean;
  autoplayBlocked: boolean;
  currentPosMs: number;
  audioDurationMs: number;
  controllerExpiresAtMs: number;
  loading: boolean;
  error: string | null;
}

const PREF_KEY = "tiscord.music.local_prefs";

interface LocalMusicPrefs {
  localVolume: number;
  localMuted: boolean;
  autoDuck: boolean;
  duckThresholdDb: number;
  listening: boolean;
}

function clampDuckThresholdDb(db: number): number {
  return Math.max(DUCK_THRESHOLD_MIN_DB, Math.min(DUCK_THRESHOLD_MAX_DB, Math.round(db)));
}

function loadLocalPrefs(): LocalMusicPrefs {
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<LocalMusicPrefs>;
      return {
        localVolume: typeof p.localVolume === "number" ? Math.max(0, Math.min(100, p.localVolume)) : 75,
        localMuted: Boolean(p.localMuted),
        autoDuck: p.autoDuck !== false,
        duckThresholdDb:
          typeof p.duckThresholdDb === "number" && Number.isFinite(p.duckThresholdDb)
            ? clampDuckThresholdDb(p.duckThresholdDb)
            : DUCK_THRESHOLD_DEFAULT_DB,
        listening: p.listening !== false,
      };
    }
  } catch {
    /* ignore */
  }
  return {
    localVolume: 75,
    localMuted: false,
    autoDuck: true,
    duckThresholdDb: DUCK_THRESHOLD_DEFAULT_DB,
    listening: true,
  };
}

function saveLocalPrefs(p: LocalMusicPrefs) {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify({
      localVolume: p.localVolume,
      localMuted: p.localMuted,
      autoDuck: p.autoDuck,
      duckThresholdDb: p.duckThresholdDb,
      listening: p.listening,
    }));
  } catch {
    /* ignore */
  }
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0:00";
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function sourceLabel(source: MusicSource | string): string {
  switch (source) {
    case "ytmusic":
      return "YT Music";
    case "soundcloud":
      return "SoundCloud";
    case "spotify":
      return "Spotify → YT";
    case "url":
      return localize("Direct URL");
    default:
      return "YouTube";
  }
}

export function isLikelyUrl(q: string): boolean {
  const s = q.trim().toLowerCase();
  return s.startsWith("http://") || s.startsWith("https://") || s.startsWith("spotify:");
}

class MusicClient {
  private snap: MusicClientSnapshot;
  private listeners = new Set<() => void>();
  private audio: HTMLAudioElement | null = null;
  private generation = 0;
  private stateVersion = 0;
  private unsubWs: (() => void) | null = null;
  private tickTimer: number | null = null;
  private duckAttackTimer: number | null = null;
  private duckReleaseTimer: number | null = null;
  private volumeFadeTimer: number | null = null;
  private queuedFallbackTimer: number | null = null;
  private allowQueuedStreamForId: string | null = null;
  private activeTrackId: string | null = null;
  private activeStartedAtMs: number | null | undefined = undefined;
  private activeWasPlaying = false;
  private needsInitialSeek = false;
  private isExplicitSeek = false;
  private stateAnchorPosMs = 0;
  private stateAnchorLocalMs = 0;

  constructor() {
    const prefs = loadLocalPrefs();
    this.snap = {
      guildId: null,
      voiceChannelId: null,
      state: null,
      myRole: "member",
      localVolume: prefs.localVolume,
      localMuted: prefs.localMuted,
      autoDuck: prefs.autoDuck,
      duckThresholdDb: prefs.duckThresholdDb,
      ducking: false,
      listening: prefs.listening,
      autoplayBlocked: false,
      currentPosMs: 0,
      audioDurationMs: 0,
      controllerExpiresAtMs: 0,
      loading: false,
      error: null,
    };
  }

  private emit() {
    for (const fn of [...this.listeners]) {
      if (this.listeners.has(fn)) fn();
    }
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  getSnapshot = (): MusicClientSnapshot => this.snap;

  private ensureAudio(): HTMLAudioElement | null {
    if (typeof window === "undefined" || typeof Audio === "undefined") return null;
    if (!this.audio) {
      this.audio = new Audio();
      this.audio.preload = "auto";
      this.audio.crossOrigin = "anonymous";
      this.audio.addEventListener("ended", () => {
        const gid = this.snap.guildId;
        const tid = this.activeTrackId;
        if (!gid || !tid) return;
        if (this.snap.state?.playback.current_track_id !== tid) return;
        // Ignore premature EOF caused by a dropped HTTP stream mid-track.
        if (
          this.audio &&
          Number.isFinite(this.audio.duration) &&
          this.audio.duration > 10 &&
          this.audio.currentTime < this.audio.duration - 3
        ) {
          return;
        }
        void api<MusicState>(`/guilds/${gid}/music/control`, "POST", {
          action: "ended",
          track_id: tid,
        })
          .then((st) => this.applyState(st))
          .catch(() => {});
      });
      const updateRealDur = () => {
        if (this.audio && Number.isFinite(this.audio.duration) && this.audio.duration > 0) {
          const ms = Math.round(this.audio.duration * 1000);
          if (Math.abs(ms - this.snap.audioDurationMs) > 500) {
            this.snap = { ...this.snap, audioDurationMs: ms };
            this.emit();
          }
          if (this.needsInitialSeek && this.snap.state?.playback.is_playing && this.snap.listening) {
            this.applyPendingSeek(this.audio);
          }
        }
      };
      this.audio.addEventListener("loadedmetadata", updateRealDur);
      this.audio.addEventListener("durationchange", updateRealDur);
      this.audio.addEventListener("timeupdate", () => {
        if (this.audio && this.snap.state?.playback.is_playing && this.snap.state.playback.current_track?.status !== "error") {
          this.snap = { ...this.snap, currentPosMs: Math.round(this.audio.currentTime * 1000) };
          this.emit();
        }
      });
    }
    return this.audio;
  }

  private computeTargetVolume(): number {
    if (this.snap.localMuted || !this.snap.listening) return 0;
    const serverVol = (this.snap.state?.settings.volume ?? 80) / 100;
    const localVol = this.snap.localVolume / 100;
    const duckFactor = this.snap.ducking && this.snap.autoDuck ? 0.3 : 1;
    return Math.max(0, Math.min(1, serverVol * localVol * duckFactor));
  }

  private clearDuckAttackTimer() {
    if (this.duckAttackTimer !== null) {
      window.clearTimeout(this.duckAttackTimer);
      this.duckAttackTimer = null;
    }
  }

  private clearDuckReleaseTimer() {
    if (this.duckReleaseTimer !== null) {
      window.clearTimeout(this.duckReleaseTimer);
      this.duckReleaseTimer = null;
    }
  }

  private clearVolumeFadeTimer() {
    if (this.volumeFadeTimer !== null) {
      window.clearInterval(this.volumeFadeTimer);
      this.volumeFadeTimer = null;
    }
  }

  private applyVolume(fadeMs = 0) {
    if (!this.audio) return;
    const target = this.computeTargetVolume();
    this.clearVolumeFadeTimer();
    const start = this.audio.volume;
    if (fadeMs <= 0 || Math.abs(target - start) < 0.002) {
      this.audio.volume = target;
      return;
    }
    const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.volumeFadeTimer = window.setInterval(() => {
      if (!this.audio) {
        this.clearVolumeFadeTimer();
        return;
      }
      const nowMs = typeof performance !== "undefined" ? performance.now() : Date.now();
      const progress = Math.min(1, (nowMs - startedAt) / fadeMs);
      // Smoothstep easing avoids abrupt gain jumps at the start/end of the fade.
      const eased = progress * progress * (3 - 2 * progress);
      this.audio.volume = Math.max(0, Math.min(1, start + (target - start) * eased));
      if (progress >= 1) {
        this.audio.volume = target;
        this.clearVolumeFadeTimer();
      }
    }, DUCK_FADE_STEP_MS);
  }

  setSpeakingDuck(someoneSpeaking: boolean) {
    if (someoneSpeaking) {
      this.clearDuckReleaseTimer();
      if (this.snap.ducking) return;
      // Ignore very short sounds (clicks, coughs, brief bumps) under DUCK_ATTACK_MS.
      if (this.duckAttackTimer !== null) return;
      this.duckAttackTimer = window.setTimeout(() => {
        this.duckAttackTimer = null;
        if (this.snap.ducking) return;
        this.snap = { ...this.snap, ducking: true };
        this.applyVolume(DUCK_FADE_MS);
        this.emit();
      }, DUCK_ATTACK_MS);
      return;
    }
    this.clearDuckAttackTimer();
    if (!this.snap.ducking) {
      this.clearDuckReleaseTimer();
      return;
    }
    if (this.duckReleaseTimer !== null) return;
    this.duckReleaseTimer = window.setTimeout(() => {
      this.duckReleaseTimer = null;
      if (!this.snap.ducking) return;
      this.snap = { ...this.snap, ducking: false };
      this.applyVolume(DUCK_FADE_MS);
      this.emit();
    }, DUCK_RELEASE_DELAY_MS);
  }

  setDuckThresholdDb(db: number) {
    const next = clampDuckThresholdDb(db);
    if (this.snap.duckThresholdDb === next) return;
    this.snap = { ...this.snap, duckThresholdDb: next };
    saveLocalPrefs(this.snap);
    this.emit();
  }

  setLocalVolume(vol: number) {
    const v = Math.max(0, Math.min(100, Math.round(vol)));
    this.snap = { ...this.snap, localVolume: v, localMuted: v === 0 ? true : this.snap.localMuted };
    saveLocalPrefs(this.snap);
    this.applyVolume();
    this.emit();
  }

  toggleLocalMute() {
    this.snap = { ...this.snap, localMuted: !this.snap.localMuted };
    saveLocalPrefs(this.snap);
    this.applyVolume();
    this.emit();
  }

  toggleAutoDuck() {
    this.snap = { ...this.snap, autoDuck: !this.snap.autoDuck };
    saveLocalPrefs(this.snap);
    this.applyVolume(DUCK_FADE_MS);
    this.emit();
  }

  private clearQueuedFallbackTimer() {
    if (this.queuedFallbackTimer !== null) {
      window.clearTimeout(this.queuedFallbackTimer);
      this.queuedFallbackTimer = null;
    }
  }

  private applyPendingSeek(audio: HTMLAudioElement) {
    if (!this.needsInitialSeek) return;
    if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
    const expectedSec =
      Math.max(0, this.stateAnchorPosMs + (Date.now() - this.stateAnchorLocalMs)) / 1000;
    const clamped = Math.min(expectedSec, Math.max(0, audio.duration - 0.5));
    const thresholdSec = this.isExplicitSeek ? 0.5 : 2.5;
    if (Math.abs(audio.currentTime - clamped) > thresholdSec) {
      try {
        audio.currentTime = clamped;
      } catch {
        // Metadata/seekable ranges not ready yet; retry on loadedmetadata/durationchange.
        return;
      }
    }
    this.needsInitialSeek = false;
    this.isExplicitSeek = false;
  }

  setListening(enabled: boolean) {
    this.snap = { ...this.snap, listening: enabled, autoplayBlocked: false };
    saveLocalPrefs(this.snap);
    if (!enabled) {
      this.audio?.pause();
    } else {
      this.needsInitialSeek = true;
      this.isExplicitSeek = true;
      this.syncAudioElement();
    }
    this.applyVolume();
    this.emit();
  }

  retryAutoplay() {
    this.snap = { ...this.snap, autoplayBlocked: false, listening: true };
    saveLocalPrefs(this.snap);
    this.needsInitialSeek = true;
    this.isExplicitSeek = true;
    this.syncAudioElement(true);
    this.emit();
  }

  private clearPlayback() {
    this.clearVolumeFadeTimer();
    this.clearQueuedFallbackTimer();
    this.allowQueuedStreamForId = null;
    this.activeTrackId = null;
    this.activeStartedAtMs = undefined;
    this.activeWasPlaying = false;
    this.needsInitialSeek = false;
    this.isExplicitSeek = false;
    if (this.audio) {
      this.audio.pause();
      this.audio.removeAttribute("src");
      this.audio.load();
    }
  }

  attachGuild(guildId: string | null, voiceChannelId: string | null = null) {
    const nextVoiceId = guildId ? (voiceChannelId ?? null) : null;
    if (this.snap.guildId === guildId && this.snap.voiceChannelId === nextVoiceId) return;
    this.generation++;
    this.stateVersion++;
    if (this.unsubWs) {
      this.unsubWs();
      this.unsubWs = null;
    }
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.clearPlayback();
    this.stateAnchorPosMs = 0;
    this.stateAnchorLocalMs = Date.now();
    this.snap = {
      ...this.snap,
      guildId,
      voiceChannelId: nextVoiceId,
      state: null,
      myRole: "member",
      autoplayBlocked: false,
      currentPosMs: 0,
      audioDurationMs: 0,
      controllerExpiresAtMs: 0,
      error: null,
      loading: Boolean(guildId),
    };
    this.emit();
    if (!guildId) return;

    const offState = on("music.state", (data: MusicState) => {
      if (data && data.guild_id === guildId) {
        this.applyState(data);
      }
    });

    const offLink = on("music.link_changed", (data: { guild_id: string }) => {
      if (data?.guild_id !== guildId || this.snap.guildId !== guildId) return;
      this.generation++;
      this.stateVersion++;
      this.clearPlayback();
      this.stateAnchorPosMs = 0;
      this.stateAnchorLocalMs = Date.now();
      this.snap = {
        ...this.snap,
        state: null,
        myRole: "member",
        autoplayBlocked: false,
        currentPosMs: 0,
        audioDurationMs: 0,
        controllerExpiresAtMs: 0,
        error: null,
        loading: true,
      };
      this.emit();
      void this.refresh();
    });
    this.unsubWs = () => { offState(); offLink(); };
    this.tickTimer = window.setInterval(() => {
      const st = this.snap.state;
      const track = st?.playback.current_track;
      // Never advance timer unless connected to a voice channel with an active ready track.
      if (
        !this.snap.voiceChannelId ||
        !st ||
        !track ||
        !st.playback.is_playing ||
        track.status === "error" ||
        track.status === "resolving" ||
        track.status === "queued"
      ) {
        return;
      }
      const estimated = Math.max(0, this.stateAnchorPosMs + (Date.now() - this.stateAnchorLocalMs));
      const dur = track.duration_ms > 0 ? track.duration_ms : this.snap.audioDurationMs;
      const clamped = dur > 0 ? Math.min(dur, estimated) : estimated;
      if (!this.audio || this.audio.paused) {
        this.snap = { ...this.snap, currentPosMs: Math.round(clamped) };
        this.emit();
      }
    }, 500);

    void this.refresh();
  }

  async refresh() {
    const generation = this.generation;
    const startVersion = this.stateVersion;
    const gid = this.snap.guildId;
    if (!gid) return;
    this.snap = { ...this.snap, loading: true, error: null };
    this.emit();
    try {
      const st = await api<MusicState>(`/guilds/${gid}/music/state`);
      if (this.generation !== generation) return;
      // Discard stale refresh responses if a newer WS/control state already landed.
      if (this.stateVersion !== startVersion) {
        if (this.snap.loading) {
          this.snap = { ...this.snap, loading: false };
          this.emit();
        }
        return;
      }
      this.applyState(st);
      this.snap = { ...this.snap, loading: false };
      this.emit();
    } catch (e) {
      if (this.generation !== generation) return;
      this.snap = {
        ...this.snap,
        loading: false,
        error: e instanceof Error ? e.message : "Could not load Music Player",
      };
      this.emit();
    }
  }

  applyState(next: MusicState) {
    if (next.guild_id !== this.snap.guildId) return;
    const stateChannelId =
      next.channel_id ?? next.playback.channel_id ?? next.settings.channel_id ?? null;
    if (this.snap.voiceChannelId !== null) {
      // Strictly isolate playback to the user's current voice channel; ignore states for other rooms.
      if (stateChannelId !== null && stateChannelId !== this.snap.voiceChannelId) return;
      // While connected to voice, ignore guild-only (channel_id: null) snapshots once room state is loaded
      // or if they carry no playback; refresh() right before voice.join completes may return channel_id: null.
      if (stateChannelId === null) {
        this.snap = {
          ...this.snap,
          myRole: next.my_role ?? this.snap.myRole,
          loading: false,
          error: null,
        };
        this.emit();
        return;
      }
    } else {
      // Not connected to a voice channel: never play audio or display another room's live playback.
      this.stateVersion++;
      this.clearPlayback();
      this.stateAnchorPosMs = 0;
      this.stateAnchorLocalMs = Date.now();
      const sanitized: MusicState = {
        ...next,
        channel_id: null,
        settings: { ...next.settings, channel_id: null },
        playback: {
          ...next.playback,
          channel_id: null,
          is_playing: false,
          position_ms: 0,
          started_at_ms: null,
          current_track_id: null,
          current_track: null,
          vote_skips: [],
          listeners: 0,
          controller: null,
        },
        queue: [],
      };
      this.snap = {
        ...this.snap,
        state: sanitized,
        myRole: next.my_role ?? this.snap.myRole,
        currentPosMs: 0,
        audioDurationMs: 0,
        controllerExpiresAtMs: 0,
        loading: false,
        error: null,
      };
      this.emit();
      return;
    }

    this.stateVersion++;
    const nowLocal = Date.now();
    const myRole = next.my_role ?? this.snap.myRole;
    const prevTid = this.snap.state?.playback.current_track_id ?? null;
    const nextTid = next.playback.current_track_id ?? null;
    const nextTrack = next.playback.current_track ?? null;
    const isErr = nextTrack?.status === "error";
    const isLoadingTrack = nextTrack?.status === "resolving" || nextTrack?.status === "queued";
    const trackChanged = prevTid !== nextTid;
    const nextPosMs = isErr ? 0 : Math.max(0, next.playback.position_ms ?? 0);
    const nextPlaying = Boolean(next.playback.is_playing) && !isErr;
    const nextStartedAt = next.playback.started_at_ms ?? null;

    // Anchor playback relative to local receipt time using the bot's own relative position_ms
    // so clock skew between Core, Music Bot, and Client never jumps audio forward or backward.
    this.stateAnchorPosMs = nextPosMs;
    this.stateAnchorLocalMs = nowLocal;

    const resumedFromPause = !trackChanged && !this.activeWasPlaying && nextPlaying;
    const startedAtChanged =
      !trackChanged &&
      nextPlaying &&
      this.activeWasPlaying &&
      nextStartedAt !== null &&
      this.activeStartedAtMs !== undefined &&
      this.activeStartedAtMs !== null &&
      nextStartedAt !== this.activeStartedAtMs;

    if (trackChanged) {
      this.clearQueuedFallbackTimer();
      this.allowQueuedStreamForId = null;
      this.needsInitialSeek = nextPlaying;
      this.isExplicitSeek = false;
    } else if (resumedFromPause || startedAtChanged) {
      // Explicit seek, repeat-track restart, retry, or resume from pause.
      this.needsInitialSeek = true;
      this.isExplicitSeek = true;
    }
    this.activeWasPlaying = nextPlaying;
    this.activeStartedAtMs = nextPlaying ? nextStartedAt : null;

    const controllerRemaining = next.playback.controller?.remaining_ms ?? 0;
    const controllerExpiresAtMs = controllerRemaining > 0 ? nowLocal + controllerRemaining : 0;

    // Never jump the displayed/playing position on routine state broadcasts (e.g. queue prefetch,
    // panel refresh, volume/repeat updates) while the same track is actively playing.
    const keepAudioPos =
      !trackChanged &&
      !isErr &&
      !isLoadingTrack &&
      !this.needsInitialSeek &&
      nextPlaying &&
      this.audio &&
      !this.audio.paused;

    this.snap = {
      ...this.snap,
      state: next,
      myRole,
      currentPosMs: keepAudioPos ? Math.round(this.audio!.currentTime * 1000) : nextPosMs,
      audioDurationMs: trackChanged ? 0 : this.snap.audioDurationMs,
      controllerExpiresAtMs,
      loading: false,
      error: null,
    };
    this.syncAudioElement();
    this.emit();
  }

  private syncAudioElement(forcePlay = false) {
    const st = this.snap.state;
    const track = st?.playback.current_track;
    const audio = this.ensureAudio();
    if (!audio) return;

    if (
      !this.snap.voiceChannelId ||
      !track ||
      !st?.playback.is_playing ||
      !this.snap.listening ||
      track.status === "error" ||
      !track.stream_url
    ) {
      this.clearQueuedFallbackTimer();
      if (!audio.paused) audio.pause();
      if (!track || track.status === "error" || !track.stream_url) {
        if (this.activeTrackId !== null || audio.hasAttribute("src")) {
          this.activeTrackId = null;
          audio.removeAttribute("src");
          audio.load();
        }
      }
      return;
    }

    // Wait for the bot to finish caching the track before opening the HTTP audio stream so
    // download latency does not race with prefetch or skew the initial playback clock.
    const waitingForDownload =
      track.status === "resolving" ||
      (track.status === "queued" && this.allowQueuedStreamForId !== track.id);
    if (waitingForDownload) {
      if (!audio.paused) audio.pause();
      if (this.activeTrackId !== null || audio.hasAttribute("src")) {
        this.activeTrackId = null;
        audio.removeAttribute("src");
        audio.load();
      }
      if (track.status === "queued" && this.queuedFallbackTimer === null) {
        const tid = track.id;
        this.queuedFallbackTimer = window.setTimeout(() => {
          this.queuedFallbackTimer = null;
          const cur = this.snap.state?.playback.current_track;
          if (cur?.id === tid && cur.status === "queued") {
            this.allowQueuedStreamForId = tid;
            this.syncAudioElement();
          }
        }, 2500);
      } else if (track.status === "resolving") {
        this.clearQueuedFallbackTimer();
      }
      return;
    }
    this.clearQueuedFallbackTimer();

    const absUrl = track.stream_url.startsWith("http")
      ? track.stream_url
      : getServer() + track.stream_url;
    if (this.activeTrackId !== track.id) {
      this.activeTrackId = track.id;
      this.needsInitialSeek = true;
      this.isExplicitSeek = false;
      audio.src = absUrl;
      audio.load();
    }

    this.applyVolume();
    if (this.needsInitialSeek) {
      this.applyPendingSeek(audio);
    }

    if (audio.paused || forcePlay) {
      void Promise.resolve(audio.play())
        .then(() => {
          if (this.snap.autoplayBlocked) {
            this.snap = { ...this.snap, autoplayBlocked: false };
            this.emit();
          }
        })
        .catch(() => {
          if (!this.snap.autoplayBlocked) {
            this.snap = { ...this.snap, autoplayBlocked: true };
            this.emit();
          }
        });
    }
  }
}

export const musicClient = new MusicClient();

export function useMusic(): MusicClientSnapshot {
  return useSyncExternalStore(musicClient.subscribe, musicClient.getSnapshot, musicClient.getSnapshot);
}

/** Hooks voice audio levels + speaking state into smart auto-ducking (attack debounce, dB threshold, 3s hold, 0.5s fade). */
export function useMusicDuckingSync() {
  const v = useVoice();
  const fallbackSpeaking = v.status === "connected" && v.peers.some((p) => !p.isLocal && p.speaking);
  const connected = v.status === "connected";
  useEffect(() => {
    if (!connected) {
      musicClient.setSpeakingDuck(false);
      return;
    }
    const evaluate = () => {
      const snap = musicClient.getSnapshot();
      const db = voice.getRemoteSpeechDb();
      if (db !== null) {
        const threshold = snap.ducking ? snap.duckThresholdDb - DUCK_HYSTERESIS_DB : snap.duckThresholdDb;
        musicClient.setSpeakingDuck(db >= threshold);
      } else {
        musicClient.setSpeakingDuck(fallbackSpeaking);
      }
    };
    evaluate();
    const id = window.setInterval(evaluate, 60);
    return () => window.clearInterval(id);
  }, [connected, fallbackSpeaking]);
}
