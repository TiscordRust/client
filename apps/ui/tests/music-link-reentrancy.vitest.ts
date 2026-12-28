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

  musicClient.attachGuild("guild-3");
  const now = Date.now();
  musicClient.applyState({
    guild_id: "guild-3",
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
