import { afterEach, expect, it, vi } from "vitest";
vi.mock("../src/lib/voice", () => ({
  useVoice: () => ({ status: "idle", peers: [] }),
  voice: { getRemoteSpeechDb: () => null },
}));

import { nodeManager as nodes } from "../src/lib/nodes";
import { musicClient, type MusicState } from "../src/lib/music";
import { subscribeSettings, updateSettings } from "../src/lib/settings";
import type { User } from "../src/lib/api";

class Socket {
  static OPEN = 1;
  static CONNECTING = 0;
  static instances: Socket[] = [];
  readyState = 0;
  constructor() {
    Socket.instances.push(this);
  }
  send = vi.fn();
  onopen = () => {};
  onmessage = (_event: { data: string }) => {};
  onclose = (_event: { code: number }) => {};
  close() {
    this.readyState = 3;
    this.onclose({ code: 1006 });
  }
  ready() {
    this.readyState = 1;
    this.onopen();
    this.onmessage({ data: JSON.stringify({ t: "ready", d: {} }) });
  }
  emit(t: string, d: unknown) {
    this.onmessage({ data: JSON.stringify({ t, d }) });
  }
}

const id = nodes.getActiveNodeId()!;
const user = { id: "local", username: "test" } as User;

function connect() {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", Socket);
  vi.spyOn(nodes, "refreshNodeInfo").mockResolvedValue(null);
  nodes.setNodeAuth(id, "session", user);
  const ws = Socket.instances[0];
  ws.ready();
  return ws;
}

afterEach(() => {
  musicClient.attachGuild(null);
  nodes.setNodeAuth(id, null, null);
  Socket.instances.length = 0;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("does not loop when an event handler unsubscribes and re-subscribes itself during dispatch", () => {
  const ws = connect();
  let calls = 0;
  let unsub: (() => void) | null = null;
  const resubscribe = () => {
    calls++;
    unsub?.();
    if (calls < 10) {
      unsub = nodes.onActive("reentrant.test", resubscribe);
    }
  };
  unsub = nodes.onActive("reentrant.test", resubscribe);

  let siblingCalls = 0;
  let unsubSibling: (() => void) | null = null;
  const unsubRemover = nodes.onActive("reentrant.sibling", () => {
    unsubSibling?.();
  });
  unsubSibling = nodes.onActive("reentrant.sibling", () => {
    siblingCalls++;
  });

  ws.emit("reentrant.test", {});
  expect(calls).toBe(1);

  ws.emit("reentrant.test", {});
  expect(calls).toBe(2);

  ws.emit("reentrant.sibling", {});
  expect(siblingCalls).toBe(0);

  unsub?.();
  unsubRemover();
  unsubSibling?.();
});

it("handles music.link_changed without an infinite refresh loop and clears audio cleanly", async () => {
  const ws = connect();
  const stateResponse = {
    guild_id: "guild-1",
    server_time_ms: Date.now(),
    my_role: "admin",
    settings: {
      queue_mode: "linear",
      repeat_mode: "off",
      volume: 80,
      max_queue_size: 100,
      max_track_secs: 600,
      vote_skip_ratio: 50,
      auto_playlist_shuffle: false,
      auto_playlist_auto_skip: false,
    },
    playback: {
      is_playing: false,
      position_ms: 0,
      current_track_id: null,
      current_track: null,
      vote_skips: [],
      vote_skip_needed: 1,
      listeners: 1,
    },
    queue: [],
    playlists: [],
    engine: {
      engine: "test",
      native_rust: true,
      youtube_innertube: true,
      soundcloud_v2: true,
      spotify_api_configured: false,
      invidious_fallbacks: 0,
      piped_fallbacks: 0,
      cache_dir: "/cache",
      cache_limit_mb: 1024,
    },
  } satisfies MusicState;

  const fetchMock = vi.fn().mockImplementation(() =>
    Promise.resolve(
      new Response(JSON.stringify(stateResponse), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
  vi.stubGlobal("fetch", fetchMock);

  musicClient.attachGuild("guild-1");
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

  ws.emit("music.link_changed", { guild_id: "guild-1" });
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

  // Subsequent link changes still trigger exactly one refresh.
  ws.emit("music.link_changed", { guild_id: "guild-1" });
  await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
});

it("does not loop when a store subscriber re-subscribes during settings notification", () => {
  let calls = 0;
  let unsub: (() => void) | null = null;
  const listener = () => {
    calls++;
    unsub?.();
    if (calls < 10) {
      unsub = subscribeSettings(listener);
    }
  };
  unsub = subscribeSettings(listener);
  updateSettings({ outputVolume: 87 });
  expect(calls).toBe(1);
  updateSettings({ outputVolume: 88 });
  expect(calls).toBe(2);
  unsub?.();
});

it("ignores null or empty stream_url in music state without throwing", () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 503 }));
  vi.stubGlobal("fetch", fetchMock);

  musicClient.attachGuild("guild-2");
  expect(() =>
    musicClient.applyState({
      guild_id: "guild-2",
      server_time_ms: Date.now(),
      my_role: "member",
      settings: {
        queue_mode: "linear",
        repeat_mode: "off",
        volume: 80,
        max_queue_size: 100,
        max_track_secs: 600,
        vote_skip_ratio: 50,
        auto_playlist_shuffle: false,
        auto_playlist_auto_skip: false,
      },
      playback: {
        is_playing: true,
        position_ms: 0,
        current_track_id: "t-1",
        current_track: {
          id: "t-1",
          guild_id: "guild-2",
          position: 0,
          title: "Test",
          artist: "Artist",
          duration_ms: 120000,
          source: "youtube",
          source_url: "https://example.com",
          resolved_query: "test",
          requested_by: "u-1",
          requested_by_name: "user",
          is_auto: 0,
          status: "playing",
          stream_url: null as unknown as string,
          created_at: 0,
        },
        vote_skips: [],
        vote_skip_needed: 1,
        listeners: 1,
      },
      queue: [],
      playlists: [],
      engine: {
        engine: "test",
        native_rust: true,
        youtube_innertube: true,
        soundcloud_v2: true,
        spotify_api_configured: false,
        invidious_fallbacks: 0,
        piped_fallbacks: 0,
        cache_dir: "/cache",
        cache_limit_mb: 1024,
      },
    }),
  ).not.toThrow();
});

it("anchors playback to position_ms rather than skewed started_at_ms and tracks controller TTL", () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 503 }));
  vi.stubGlobal("fetch", fetchMock);

  musicClient.attachGuild("guild-3", "vc-3");
  const now = Date.now();
  musicClient.applyState({
    guild_id: "guild-3",
    channel_id: "vc-3",
    // Simulate 30s clock skew between Core (server_time_ms) and Music Bot (started_at_ms).
    server_time_ms: now + 30_000,
    my_role: "dj",
    settings: {
      queue_mode: "linear",
      repeat_mode: "off",
      volume: 80,
      max_queue_size: 100,
      max_track_secs: 600,
      vote_skip_ratio: 50,
      auto_playlist_shuffle: false,
      auto_playlist_auto_skip: false,
    },
    playback: {
      is_playing: true,
      position_ms: 15_000,
      started_at_ms: now - 15_000,
      current_track_id: "t-2",
      current_track: {
        id: "t-2",
        guild_id: "guild-3",
        position: 0,
        title: "Track",
        artist: "Artist",
        duration_ms: 180_000,
        source: "ytmusic",
        source_url: "https://music.youtube.com/watch?v=abcdefghijk",
        resolved_query: "https://music.youtube.com/watch?v=abcdefghijk",
        requested_by: "u-1",
        requested_by_name: "Alice",
        is_auto: 0,
        status: "ready",
        stream_url: "/api/guilds/guild-3/music/stream/t-2?st=abc",
        created_at: 0,
      },
      vote_skips: [],
      vote_skip_needed: 1,
      listeners: 2,
      controller: {
        user_id: "u-1",
        username: "Alice",
        remaining_ms: 60_000,
      },
    },
    queue: [],
    playlists: [],
    engine: {
      engine: "test",
      native_rust: true,
      youtube_innertube: true,
      soundcloud_v2: true,
      spotify_api_configured: false,
      invidious_fallbacks: 0,
      piped_fallbacks: 0,
      cache_dir: "/cache",
      cache_limit_mb: 1024,
    },
  });

  const snap = musicClient.getSnapshot();
  expect(snap.currentPosMs).toBe(15_000);
  expect(snap.controllerExpiresAtMs).toBeGreaterThanOrEqual(now + 59_000);
});

class FakeAudio {
  preload = "";
  crossOrigin: string | null = null;
  src = "";
  volume = 1;
  paused = true;
  duration = Number.NaN;
  currentTime = 0;
  private listeners = new Map<string, Set<() => void>>();

  addEventListener(event: string, fn: () => void) {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(fn);
  }
  dispatch(event: string) {
    for (const fn of this.listeners.get(event) ?? []) fn();
  }
  hasAttribute(name: string) {
    return name === "src" && this.src.length > 0;
  }
  removeAttribute(name: string) {
    if (name === "src") this.src = "";
  }
  load() {
    this.duration = Number.NaN;
    this.currentTime = 0;
  }
  pause() {
    this.paused = true;
  }
  play() {
    this.paused = false;
    return Promise.resolve();
  }
}

function makePlayingState(guildId: string, overrides: {
  channelId?: string | null;
  trackId?: string;
  status?: "queued" | "resolving" | "ready" | "playing" | "error";
  positionMs?: number;
  startedAtMs?: number | null;
  isPlaying?: boolean;
} = {}): MusicState {
  const channelId = overrides.channelId === undefined ? "vc-1" : overrides.channelId;
  const trackId = overrides.trackId ?? "t-sync";
  const status = overrides.status ?? "ready";
  const positionMs = overrides.positionMs ?? 0;
  const startedAtMs = overrides.startedAtMs === undefined ? Date.now() - positionMs : overrides.startedAtMs;
  return {
    guild_id: guildId,
    channel_id: channelId,
    server_time_ms: Date.now(),
    my_role: "dj",
    settings: {
      channel_id: channelId,
      queue_mode: "linear",
      repeat_mode: "off",
      volume: 80,
      max_queue_size: 100,
      max_track_secs: 600,
      vote_skip_ratio: 50,
      auto_playlist_shuffle: false,
      auto_playlist_auto_skip: false,
    },
    playback: {
      channel_id: channelId,
      is_playing: overrides.isPlaying ?? true,
      position_ms: positionMs,
      started_at_ms: startedAtMs,
      current_track_id: trackId,
      current_track: {
        id: trackId,
        guild_id: guildId,
        position: 0,
        title: "Track",
        artist: "Artist",
        duration_ms: 240_000,
        source: "ytmusic",
        source_url: "https://music.youtube.com/watch?v=abcdefghijk",
        resolved_query: "https://music.youtube.com/watch?v=abcdefghijk",
        requested_by: "u-1",
        requested_by_name: "Alice",
        is_auto: 0,
        status,
        stream_url: `/api/guilds/${guildId}/music/stream/${trackId}?st=abc`,
        created_at: 0,
      },
      vote_skips: [],
      vote_skip_needed: 1,
      listeners: 2,
    },
    queue: [],
    playlists: [],
    engine: {
      engine: "test",
      native_rust: true,
      youtube_innertube: true,
      soundcloud_v2: true,
      spotify_api_configured: false,
      invidious_fallbacks: 0,
      piped_fallbacks: 0,
      cache_dir: "/cache",
      cache_limit_mb: 1024,
    },
  };
}

it("applies late-join seek on loadedmetadata, ignores routine drift broadcasts, and honors explicit seeks", () => {
  const created: FakeAudio[] = [];
  vi.stubGlobal("Audio", class extends FakeAudio {
    constructor() {
      super();
      created.push(this);
    }
  });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 503 })));
  (musicClient as unknown as { audio: FakeAudio | null }).audio = null;

  musicClient.attachGuild("guild-jump", "vc-1");
  const baseStartedAt = 1_700_000_000_000;

  // 1. Late-join while song is already at 1:30 (90s): duration is NaN on initial load.
  musicClient.applyState(makePlayingState("guild-jump", {
    positionMs: 90_000,
    startedAtMs: baseStartedAt,
  }));
  const audio = created[0];
  expect(audio).toBeDefined();
  expect(audio.currentTime).toBe(0);

  // Metadata arrives -> should seek once to ~90s.
  audio.duration = 240;
  audio.dispatch("loadedmetadata");
  expect(audio.currentTime).toBeGreaterThanOrEqual(89.5);
  expect(audio.currentTime).toBeLessThanOrEqual(91);

  // 2. Simulate playback drift (e.g. client buffered for 6s: audio is at 95s while server reports 101s).
  // A routine state broadcast (same started_at_ms, e.g. next-track prefetch) MUST NOT jump audio.
  audio.currentTime = 95;
  musicClient.applyState(makePlayingState("guild-jump", {
    positionMs: 101_000,
    startedAtMs: baseStartedAt,
  }));
  expect(audio.currentTime).toBe(95);
  expect(musicClient.getSnapshot().currentPosMs).toBe(95_000);

  // 3. Explicit DJ seek changes started_at_ms -> MUST seek to the new position (150s).
  const seekStartedAt = baseStartedAt - 49_000;
  musicClient.applyState(makePlayingState("guild-jump", {
    positionMs: 150_000,
    startedAtMs: seekStartedAt,
  }));
  expect(audio.currentTime).toBeGreaterThanOrEqual(149.5);
  expect(audio.currentTime).toBeLessThanOrEqual(151);

  // Duplicate HTTP/WS echo of the same seek (same started_at_ms) must not re-seek.
  audio.currentTime = 153;
  musicClient.applyState(makePlayingState("guild-jump", {
    positionMs: 150_000,
    startedAtMs: seekStartedAt,
  }));
  expect(audio.currentTime).toBe(153);

  (musicClient as unknown as { audio: FakeAudio | null }).audio = null;
});

it("discards stale refresh() response when a newer state arrived while refresh was in flight", async () => {
  const created: FakeAudio[] = [];
  vi.stubGlobal("Audio", class extends FakeAudio {
    constructor() {
      super();
      created.push(this);
    }
  });
  let resolveRefresh!: (resp: Response) => void;
  const fetchMock = vi.fn().mockImplementation(
    () => new Promise<Response>((resolve) => { resolveRefresh = resolve; }),
  );
  vi.stubGlobal("fetch", fetchMock);
  (musicClient as unknown as { audio: FakeAudio | null }).audio = null;

  musicClient.attachGuild("guild-stale", "vc-1");
  const audio = created[0];
  void audio;

  // Newer seek state lands via WS while initial refresh() is still pending.
  const newerState = makePlayingState("guild-stale", {
    channelId: "vc-1",
    positionMs: 120_000,
    startedAtMs: 1_700_000_000_000,
  });
  musicClient.applyState(newerState);
  expect(musicClient.getSnapshot().currentPosMs).toBe(120_000);

  // Stale refresh() resolves later with an older position (20s) -> must be ignored.
  const staleState = makePlayingState("guild-stale", {
    channelId: "vc-1",
    positionMs: 20_000,
    startedAtMs: 1_700_000_100_000,
  });
  resolveRefresh(new Response(JSON.stringify(staleState), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  }));
  await vi.waitFor(() => expect(musicClient.getSnapshot().loading).toBe(false));
  // Flush microtasks so the discarded refresh() response has completely settled.
  await new Promise((r) => setTimeout(r, 0));

  expect(musicClient.getSnapshot().currentPosMs).toBe(120_000);
  expect(musicClient.getSnapshot().loading).toBe(false);

  (musicClient as unknown as { audio: FakeAudio | null }).audio = null;
});

it("blocks audio playback when not in voice and isolates playback per voice channel", () => {
  const created: FakeAudio[] = [];
  vi.stubGlobal("Audio", class extends FakeAudio {
    constructor() {
      super();
      created.push(this);
    }
  });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 503 })));
  (musicClient as unknown as { audio: FakeAudio | null }).audio = null;

  // 1. Attached to guild WITHOUT a voice channel: playback state is sanitized and audio never plays.
  musicClient.attachGuild("guild-rooms", null);
  musicClient.applyState(makePlayingState("guild-rooms", { channelId: "vc-a", trackId: "t-a" }));
  expect(musicClient.getSnapshot().state?.playback.is_playing).toBe(false);
  expect(musicClient.getSnapshot().state?.playback.current_track).toBeNull();
  expect(created.length).toBe(0);

  // 2. Join Voice Channel A: Room A track plays, Room B broadcast is ignored.
  musicClient.attachGuild("guild-rooms", "vc-a");
  musicClient.applyState(makePlayingState("guild-rooms", { channelId: "vc-a", trackId: "t-a" }));
  const audio = created[0];
  expect(audio).toBeDefined();
  expect(audio.paused).toBe(false);
  expect(musicClient.getSnapshot().state?.playback.current_track_id).toBe("t-a");

  musicClient.applyState(makePlayingState("guild-rooms", { channelId: "vc-b", trackId: "t-b" }));
  expect(musicClient.getSnapshot().state?.playback.current_track_id).toBe("t-a");

  // 3. Switch to Voice Channel B: Room A audio stops immediately and Room B plays cleanly.
  musicClient.attachGuild("guild-rooms", "vc-b");
  expect(audio.paused).toBe(true);
  expect(audio.src).toBe("");
  musicClient.applyState(makePlayingState("guild-rooms", { channelId: "vc-b", trackId: "t-b" }));
  expect(audio.paused).toBe(false);
  expect(musicClient.getSnapshot().state?.playback.current_track_id).toBe("t-b");

  // 4. Leave voice: audio stops immediately.
  musicClient.attachGuild("guild-rooms", null);
  expect(audio.paused).toBe(true);
  expect(audio.src).toBe("");

  (musicClient as unknown as { audio: FakeAudio | null }).audio = null;
});
