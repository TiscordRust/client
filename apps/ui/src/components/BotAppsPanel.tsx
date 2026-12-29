import { t as uiText } from "../lib/i18n";
// Interactive Bot Apps & First-Class Music Player UI.
// Unlike command-only bots in other chat apps, Tiscord Bots ship with rich embedded UI panels:
// - Music Player (YouTube, YouTube Music, SoundCloud, Spotify playlist→YouTube auto-matching via yt-dlp)
// - Collaborative Queue (JMusicBot FairQueue interleaving, Move, Remove, Shuffle, Repeat, Vote-Skip)
// - Persistent Playlists & Auto-Playlist Fallback (Just-Some-Bots/MusicBot)
// - Dedicated DJ Role & Server Engine Diagnostics (Muse local cache & speaking auto-ducking)
// - My Bots & Installed Server Bots Hub (wired directly to /api/bots & /api/guilds/:id/apps)

import {
  Activity,
  ArrowDown,
  ArrowUp,
  Bot,
  Check,
  CheckCircle2,
  Copy,
  Disc3,
  Headphones,
  KeyRound,
  Link2,
  ListMusic,
  Lock,
  Music,
  Pause,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Repeat,
  Repeat1,
  Save,
  Search,
  Shield,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserCheck,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { api, type GuildRole } from "../lib/api";
import {
  type ArtistProfile,
  type BotAccount,
  DUCK_THRESHOLD_MAX_DB,
  DUCK_THRESHOLD_MIN_DB,
  formatDuration,
  type GuildAppsPayload,
  isLikelyUrl,
  musicClient,
  type MusicState,
  type MusicTrackDraft,
  sourceLabel,
  useMusic,
} from "../lib/music";
import { toast } from "../lib/toast";
import { useVoice, voice } from "../lib/voice";
import { ActionButton, Button, Input, Modal, Segmented, Select, Spinner, Switch } from "./ui";

export type BotAppsTab = "player" | "artists" | "playlists" | "dj" | "bots";

function DuckThresholdButton({ thresholdDb, ducking }: { thresholdDb: number; ducking: boolean }) {
  const [open, setOpen] = useState(false);
  const [liveDb, setLiveDb] = useState<number | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const tick = () => setLiveDb(voice.getRemoteSpeechDb());
    tick();
    const id = window.setInterval(tick, 80);
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const span = DUCK_THRESHOLD_MAX_DB - DUCK_THRESHOLD_MIN_DB;
  const toPct = (db: number) => Math.max(0, Math.min(100, ((db - DUCK_THRESHOLD_MIN_DB) / span) * 100));
  const meterPct = liveDb === null ? 0 : toPct(liveDb);
  const markerPct = toPct(thresholdDb);
  const hot = liveDb !== null && liveDb >= thresholdDb;

  return (
    <div className="m-duck-pop-wrap" ref={wrapRef}>
      <button
        type="button"
        className={"m-icon-btn m-duck-tune" + (open ? " active" : "")}
        data-tooltip={uiText("Ducking sensitivity threshold ({0} dB)", { 0: thresholdDb })}
        aria-label={uiText("Ducking sensitivity threshold")}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <SlidersHorizontal size={13} />
      </button>
      {open && (
        <div className="m-duck-pop" role="dialog" aria-label={uiText("Ducking threshold")}>
          <div className="m-duck-pop-head">
            <span>{uiText("Duck threshold")}</span>
            <strong>{thresholdDb} {uiText("dB")}</strong>
          </div>
          <div className="m-duck-meter" aria-hidden="true">
            <div className={"m-duck-meter-fill" + (hot ? " hot" : "")} style={{ width: `${meterPct}%` }} />
            <div className="m-duck-meter-mark" style={{ left: `${markerPct}%` }} />
          </div>
          <input
            type="range"
            min={DUCK_THRESHOLD_MIN_DB}
            max={DUCK_THRESHOLD_MAX_DB}
            step={1}
            value={thresholdDb}
            aria-label={uiText("Ducking threshold in dB")}
            className="ui-slider m-duck-slider" style={{ "--pct": markerPct + "%" } as React.CSSProperties}
            onChange={(e) => musicClient.setDuckThresholdDb(Number(e.target.value))}
          />
          <div className="m-duck-scale">
            <span>{uiText("Sensitive")}</span>
            <span>{ducking ? uiText("Ducking") : liveDb === null ? uiText("No meter") : uiText("{0} dB", { 0: Math.round(liveDb) })}</span>
            <span>{uiText("Loud only")}</span>
          </div>
          <p className="m-duck-hint">{uiText("Ignores sounds shorter than ~0.3s or quieter than")} {thresholdDb} {uiText("dB (0.5s fade, 3s hold).")}</p>
        </div>
      )}
    </div>
  );
}

function sourceBadgeClass(src: string): string {
  switch (src) {
    case "spotify":
      return "m-src spotify";
    case "soundcloud":
      return "m-src soundcloud";
    case "ytmusic":
      return "m-src ytmusic";
    default:
      return "m-src youtube";
  }
}

function roleLabel(role: string): { text: string; cls: string } {
  if (role === "admin") return { text: uiText("Server Admin"), cls: "m-role admin" };
  if (role === "dj") return { text: "DJ", cls: "m-role dj" };
  return { text: uiText("Listener"), cls: "m-role member" };
}

/** Resilient artwork image with `no-referrer` (fixes Google/YT CDN 403s) and clean icon fallback. */
function TrackArt({
  src,
  fallback,
}: {
  src?: string | null;
  fallback: React.ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  if (!src || failed) return <>{fallback}</>;
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

/** Compact live Now-Playing dock displayed in the guild sidebar whenever a track is active. */
export function MusicMiniDock({
  guildId,
  selfId,
  onOpenPlayer,
}: {
  guildId: string;
  selfId?: string;
  onOpenPlayer: () => void;
}) {
  const m = useMusic();
  const v = useVoice();
  const [nowTick, setNowTick] = useState(() => Date.now());
  const inThisGuildVoice = Boolean(
    v.status === "connected" && v.channel && v.channel.guild_id === guildId && m.voiceChannelId === v.channel.id,
  );
  const controller = inThisGuildVoice && m.state?.guild_id === guildId ? m.state.playback.controller ?? null : null;
  useEffect(() => {
    if (!controller || m.controllerExpiresAtMs <= Date.now()) return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [controller?.user_id, m.controllerExpiresAtMs]);
  const track = inThisGuildVoice && m.state?.guild_id === guildId ? m.state.playback.current_track : null;
  if (!inThisGuildVoice || !track || !m.state) return null;

  const isDj = m.myRole === "admin" || m.myRole === "dj";
  const lockedByOther = Boolean(
    isDj && controller && selfId && controller.user_id !== selfId && m.controllerExpiresAtMs > nowTick,
  );
  const isError = track.status === "error";
  const isPlaying = m.state.playback.is_playing && !isError;
  const dur = track.duration_ms > 0 ? track.duration_ms : m.audioDurationMs;
  const pct = !isError && dur > 0 ? Math.min(100, (m.currentPosMs / dur) * 100) : 0;

  async function ctrl(action: string) {
    try {
      const next = await api<MusicState>(`/guilds/${guildId}/music/control`, "POST", { action });
      musicClient.applyState(next);
    } catch (e) {
      toast(e instanceof Error ? e.message : uiText("Music control failed"), "error");
    }
  }

  return (
    <div className={"music-mini-dock" + (isPlaying ? " is-playing" : "")} role="region" aria-label={uiText("Now playing")}>
      <button type="button" className="m-mini-open" onClick={onOpenPlayer}>
        <div className="m-mini-art">
          <TrackArt src={track.thumbnail_url} fallback={<Disc3 size={18} className={isPlaying ? "spin-slow" : ""} />} />
        </div>
        <div className="m-mini-meta">
          <b dir="auto" data-tooltip={track.title}>{track.title}</b>
          <small dir="auto">
            {isError ? uiText("Unavailable · Click to fix") : `${m.ducking && m.autoDuck ? uiText("Ducking · ") : ""}${track.artist || sourceLabel(track.source)}`}
          </small>
        </div>
      </button>
      <div className="m-mini-actions">
        <button
          type="button"
          className="m-icon-btn"
          data-tooltip={m.localMuted ? uiText("Unmute for me") : uiText("Mute for me")}
          aria-label={m.localMuted ? uiText("Unmute music for me") : uiText("Mute music for me")}
          onClick={() => musicClient.toggleLocalMute()}
        >
          {m.localMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
        </button>
        {isDj ? (
          <>
            <ActionButton
              type="button"
              className="m-icon-btn"
              disabled={lockedByOther}
              data-tooltip={lockedByOther && controller ? uiText("Controlled by {0}", { 0: controller.username }) : isPlaying ? uiText("Pause") : uiText("Play")}
              aria-label={isPlaying ? uiText("Pause music") : uiText("Play music")}
              onClick={() => ctrl(isPlaying ? "pause" : "resume")}
            >
              {isPlaying ? <Pause size={14} /> : <Play size={14} />}
            </ActionButton>
            <ActionButton
              type="button"
              className="m-icon-btn"
              disabled={lockedByOther}
              data-tooltip={lockedByOther && controller ? uiText("Controlled by {0}", { 0: controller.username }) : uiText("Skip track")}
              aria-label={uiText("Skip track")}
              onClick={() => ctrl("skip")}
            >
              <SkipForward size={14} />
            </ActionButton>
          </>
        ) : (
          <ActionButton
            type="button"
            className="m-icon-btn"
            data-tooltip={uiText("Vote skip")}
            aria-label={uiText("Vote skip")}
            onClick={() => ctrl("vote_skip")}
          >
            <SkipForward size={14} />
          </ActionButton>
        )}
      </div>
      <div className="m-mini-bar">
        <div style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function BotAppsPanel({
  open,
  initialTab = "player",
  guildId,
  guildName,
  isEncrypted,
  roles,
  selfId,
  onClose,
}: {
  open: boolean;
  initialTab?: BotAppsTab;
  guildId: string;
  guildName: string;
  isEncrypted: boolean;
  roles: GuildRole[];
  selfId: string;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<BotAppsTab>(initialTab);
  const m = useMusic();
  const v = useVoice();

  // Search & add state
  const [query, setQuery] = useState("");
  const [searchSource, setSearchSource] = useState<"auto" | "soundcloud" | "ytmusic" | "youtube">(() => {
    try {
      const saved = localStorage.getItem("tiscord.music.search_source");
      if (saved === "soundcloud" || saved === "ytmusic" || saved === "youtube" || saved === "auto") return saved;
    } catch { /* ignore */ }
    return "auto";
  });
  const [searching, setSearching] = useState(false);
  const [adding, setAdding] = useState(false);
  const [results, setResults] = useState<MusicTrackDraft[]>([]);
  const [resultPlaylistName, setResultPlaylistName] = useState<string | null>(null);

  // Artist Radio state
  const [artistQuery, setArtistQuery] = useState("");
  const [artistResults, setArtistResults] = useState<ArtistProfile[]>([]);
  const [artistSearching, setArtistSearching] = useState(false);
  const [selectedArtists, setSelectedArtists] = useState<ArtistProfile[]>([]);
  const [radioCount, setRadioCount] = useState("20");
  const [radioShuffle, setRadioShuffle] = useState(true);
  const [radioStarting, setRadioStarting] = useState(false);

  // Playlists state
  const [plName, setPlName] = useState("");
  const [plUrl, setPlUrl] = useState("");
  const [savingPl, setSavingPl] = useState(false);

  // DJ settings draft
  const [djSaving, setDjSaving] = useState(false);
  const [seekDraftMs, setSeekDraftMs] = useState<number | null>(null);
  const seekDraftRef = useRef<number | null>(null);
  const seekDragCleanupRef = useRef<(() => void) | null>(null);
  const controlSeqRef = useRef(0);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Bots & Apps Hub state
  const [appsData, setAppsData] = useState<GuildAppsPayload | null>(null);
  const [otherGuildState, setOtherGuildState] = useState<MusicState | null>(null);
  const [otherGuildError, setOtherGuildError] = useState<string | null>(null);
  const [myBots, setMyBots] = useState<BotAccount[]>([]);
  const [newBotName, setNewBotName] = useState("");
  const [newBotBio, setNewBotBio] = useState("");
  const [creatingBot, setCreatingBot] = useState(false);
  const [revealedToken, setRevealedToken] = useState<{ name: string; token: string } | null>(null);

  const inThisGuildVoice = Boolean(
    v.status === "connected" && v.channel && v.channel.guild_id === guildId,
  );
  const activeVoiceChannel = inThisGuildVoice ? v.channel : null;

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open || !guildId) return;
    if (m.guildId === guildId) {
      setOtherGuildState(null);
      setOtherGuildError(null);
      void musicClient.refresh();
      return;
    }
    let cancelled = false;
    setOtherGuildError(null);
    void api<MusicState>(`/guilds/${guildId}/music/state`)
      .then((res) => {
        if (!cancelled) setOtherGuildState(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setOtherGuildState(null);
          setOtherGuildError(err instanceof Error ? err.message : uiText("Could not load Music Player"));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, guildId, m.guildId, activeVoiceChannel?.id]);

  const loadAppsAndBots = useCallback(async () => {
    try {
      const [apps, bots] = await Promise.all([
        api<GuildAppsPayload>(`/guilds/${guildId}/apps`),
        api<BotAccount[]>("/bots").catch(() => [] as BotAccount[]),
      ]);
      setAppsData(apps);
      setMyBots(bots);
    } catch (e) {
      toast(e instanceof Error ? e.message : uiText("Could not load Bot Apps"), "error");
    }
  }, [guildId]);

  useEffect(() => {
    if (open && tab === "bots") {
      void loadAppsAndBots();
    }
  }, [open, tab, loadAppsAndBots]);

  const st =
    m.state?.guild_id === guildId
      ? m.state
      : otherGuildState?.guild_id === guildId
        ? otherGuildState
        : null;
  const effectiveError = m.guildId === guildId ? m.error : otherGuildError;
  const effectiveRole = m.guildId === guildId ? m.myRole : (st?.my_role ?? "member");
  const isAdmin = effectiveRole === "admin";
  const isDj = effectiveRole === "admin" || effectiveRole === "dj";
  const controller = inThisGuildVoice ? (st?.playback.controller ?? null) : null;
  useEffect(() => {
    if (!controller || m.controllerExpiresAtMs <= Date.now()) return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [controller?.user_id, m.controllerExpiresAtMs]);
  const controllerActive = Boolean(controller && m.controllerExpiresAtMs > nowTick);
  const isControlling = Boolean(isDj && controllerActive && controller?.user_id === selfId);
  const lockedByOther = Boolean(isDj && controllerActive && controller && controller.user_id !== selfId);
  const canDjControl = inThisGuildVoice && isDj && !lockedByOther;
  const current = inThisGuildVoice ? (st?.playback.current_track ?? null) : null;
  const currentError = current?.status === "error";
  const isPlaying = inThisGuildVoice && Boolean(st?.playback.is_playing) && !currentError;
  const durMs = current?.duration_ms && current.duration_ms > 0 ? current.duration_ms : m.audioDurationMs;
  useEffect(() => {
    seekDraftRef.current = null;
    setSeekDraftMs(null);
  }, [current?.id, currentError]);
  const displayPosMs = seekDraftMs ?? m.currentPosMs;
  const pct = !currentError && durMs > 0 ? Math.min(100, (displayPosMs / durMs) * 100) : 0;
  const myVoteCast = Boolean(inThisGuildVoice && st?.playback.vote_skips.includes(selfId));
  const roleBadge = roleLabel(effectiveRole);
  const voiceGateTooltip = uiText("Join a voice channel in this server first");

  function commitSeek(explicitTarget?: number) {
    const target = explicitTarget ?? seekDraftRef.current;
    seekDraftRef.current = null;
    setSeekDraftMs(null);
    if (target === null) return;
    if (!canDjControl || !current || currentError || durMs <= 0) return;
    void control("seek", { position_ms: target });
  }

  useEffect(() => {
    return () => {
      seekDragCleanupRef.current?.();
      seekDragCleanupRef.current = null;
    };
  }, []);

  function startSeekDrag() {
    seekDragCleanupRef.current?.();
    const finish = () => {
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      seekDragCleanupRef.current = null;
      if (seekDraftRef.current !== null) {
        commitSeek(seekDraftRef.current);
      }
    };
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
    seekDragCleanupRef.current = () => {
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
  }

  async function runSearch(e?: React.FormEvent) {
    e?.preventDefault();
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    setResultPlaylistName(null);
    try {
      const res = await api<{ results: MusicTrackDraft[]; playlist_name?: string | null }>(
        `/guilds/${guildId}/music/search?q=${encodeURIComponent(q)}&source=${encodeURIComponent(searchSource)}`,
      );
      setResults(res.results ?? []);
      setResultPlaylistName(res.playlist_name ?? null);
      if ((res.results ?? []).length === 0) toast(uiText("No tracks found"), "info");
    } catch (err) {
      toast(err instanceof Error ? err.message : uiText("Search failed"), "error");
    } finally {
      setSearching(false);
    }
  }

  async function enqueueInput(payload: { query?: string; track?: MusicTrackDraft; play_next?: boolean }) {
    setAdding(true);
    try {
      const res = await api<{ added_count: number; playlist_name?: string | null; skipped_long?: number; state: MusicState }>(
        `/guilds/${guildId}/music/queue`,
        "POST",
        {
          ...payload,
          source: searchSource,
          channel_id: v.channel?.guild_id === guildId ? v.channel.id : undefined,
        },
      );
      musicClient.applyState(res.state);
      const label = res.playlist_name
        ? uiText("Added {0} tracks from \"{1}\"", { 0: res.added_count, 1: res.playlist_name })
        : res.added_count === 1
          ? uiText("Added track to queue")
          : uiText("Added {0} tracks to queue", { 0: res.added_count });
      toast(
        res.skipped_long ? uiText("{0} ({1} skipped: too long)", { 0: label, 1: res.skipped_long }) : label,
        "info",
      );
      if (payload.query) {
        setQuery("");
        setResults([]);
        setResultPlaylistName(null);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : uiText("Could not add to queue"), "error");
    } finally {
      setAdding(false);
    }
  }

  async function control(action: string, extra?: Record<string, unknown>) {
    const seq = ++controlSeqRef.current;
    try {
      const next = await api<MusicState>(`/guilds/${guildId}/music/control`, "POST", {
        action,
        ...extra,
      });
      if (seq === controlSeqRef.current) {
        musicClient.applyState(next);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : uiText("Action failed"), "error");
    }
  }

  async function moveTrack(trackId: string, direction: "up" | "down" | "top") {
    try {
      const next = await api<MusicState>(`/guilds/${guildId}/music/queue/${trackId}/move`, "POST", {
        direction,
      });
      musicClient.applyState(next);
    } catch (err) {
      toast(err instanceof Error ? err.message : uiText("Could not move track"), "error");
    }
  }

  async function removeTrack(trackId: string) {
    try {
      const next = await api<MusicState>(`/guilds/${guildId}/music/queue/${trackId}`, "DELETE");
      musicClient.applyState(next);
    } catch (err) {
      toast(err instanceof Error ? err.message : uiText("Could not remove track"), "error");
    }
  }

  async function clearQueue() {
    try {
      const next = await api<MusicState>(`/guilds/${guildId}/music/queue`, "DELETE");
      musicClient.applyState(next);
      toast(uiText("Queue cleared"));
    } catch (err) {
      toast(err instanceof Error ? err.message : uiText("Could not clear queue"), "error");
    }
  }

  async function updateSettings(patch: Record<string, unknown>) {
    setDjSaving(true);
    try {
      const next = await api<MusicState>(`/guilds/${guildId}/music/settings`, "PATCH", patch);
      if (m.guildId === guildId) {
        musicClient.applyState(next);
      } else {
        setOtherGuildState(next);
      }
      toast(uiText("Music settings updated"), "info");
    } catch (err) {
      toast(err instanceof Error ? err.message : uiText("Could not save settings"), "error");
    } finally {
      setDjSaving(false);
    }
  }

  async function runArtistSearch(e?: React.FormEvent) {
    e?.preventDefault();
    const q = artistQuery.trim();
    if (!q) return;
    setArtistSearching(true);
    try {
      const res = await api<{ artists: ArtistProfile[] }>(
        `/guilds/${guildId}/music/artists?q=${encodeURIComponent(q)}`,
      );
      setArtistResults(res.artists ?? []);
      if ((res.artists ?? []).length === 0) toast(uiText("No matching artists found"), "info");
    } catch (err) {
      toast(err instanceof Error ? err.message : uiText("Artist search failed"), "error");
    } finally {
      setArtistSearching(false);
    }
  }

  function toggleArtistSelection(artist: ArtistProfile) {
    setSelectedArtists((prev) => {
      if (prev.some((a) => a.id === artist.id && a.source === artist.source)) {
        return prev.filter((a) => !(a.id === artist.id && a.source === artist.source));
      }
      if (prev.length >= 10) {
        toast(uiText("You can mix up to 10 artists at once"), "error");
        return prev;
      }
      return [...prev, artist];
    });
  }

  async function launchArtistRadio() {
    if (selectedArtists.length === 0) return;
    setRadioStarting(true);
    try {
      const res = await api<{ added_count: number; artists_used: number; state: MusicState }>(
        `/guilds/${guildId}/music/artist-radio`,
        "POST",
        {
          artists: selectedArtists,
          count: Number(radioCount) || 20,
          shuffle: radioShuffle,
          channel_id: v.channel?.guild_id === guildId ? v.channel.id : undefined,
        },
      );
      musicClient.applyState(res.state);
      toast(
        res.artists_used === 1
          ? uiText("Queued {0} songs from {1}", { 0: res.added_count, 1: selectedArtists[0].name })
          : uiText("Shuffled {0} songs from {1} artists", { 0: res.added_count, 1: res.artists_used }),
        "info",
      );
      setTab("player");
    } catch (err) {
      toast(err instanceof Error ? err.message : uiText("Could not start Artist Radio"), "error");
    } finally {
      setRadioStarting(false);
    }
  }

  async function createPlaylist(saveCurrentQueue: boolean) {
    const name = plName.trim();
    if (!name) {
      toast(uiText("Enter a playlist name"), "error");
      return;
    }
    setSavingPl(true);
    try {
      const res = await api<{ id: string; item_count: number }>(`/guilds/${guildId}/music/playlists`, "POST", {
        name,
        source_url: saveCurrentQueue ? undefined : plUrl.trim() || undefined,
        save_current_queue: saveCurrentQueue,
      });
      setPlName("");
      setPlUrl("");
      toast(uiText("Saved playlist \"{0}\" ({1} tracks)", { 0: name, 1: res.item_count }), "info");
      await musicClient.refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : uiText("Could not create playlist"), "error");
    } finally {
      setSavingPl(false);
    }
  }

  async function queuePlaylist(pid: string) {
    try {
      const next = await api<MusicState>(`/guilds/${guildId}/music/playlists/${pid}/queue`, "POST");
      musicClient.applyState(next);
      toast(uiText("Playlist queued"), "info");
      setTab("player");
    } catch (err) {
      toast(err instanceof Error ? err.message : uiText("Could not queue playlist"), "error");
    }
  }

  async function deletePlaylist(pid: string) {
    try {
      await api(`/guilds/${guildId}/music/playlists/${pid}`, "DELETE");
      toast(uiText("Playlist deleted"));
      await musicClient.refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : uiText("Could not delete playlist"), "error");
    }
  }

  async function createBotAccount(e: React.FormEvent) {
    e.preventDefault();
    const u = newBotName.trim();
    if (!u) return;
    setCreatingBot(true);
    try {
      const res = await api<{ bot: BotAccount; token: string }>("/bots", "POST", {
        username: u,
        bio: newBotBio.trim() || undefined,
      });
      setRevealedToken({ name: res.bot.username, token: res.token });
      setNewBotName("");
      setNewBotBio("");
      toast(uiText("Created bot \"{0}\"", { 0: res.bot.username }), "info");
      await loadAppsAndBots();
    } catch (err) {
      toast(err instanceof Error ? err.message : uiText("Could not create bot"), "error");
    } finally {
      setCreatingBot(false);
    }
  }

  async function linkPlayer(botId: string) {
    try {
      await api("/guilds/" + guildId + "/music/bot", "PUT", { bot_id: botId });
      toast(botId ? uiText("Music player linked") : uiText("Player disconnected"), "info");
      await loadAppsAndBots();
      await musicClient.refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : uiText("Could not update music player"), "error");
    }
  }

  async function inviteBot(botId: string) {
    try {
      await api(`/bots/${botId}/invite`, "POST", { guild_id: guildId });
      toast(uiText("Bot added to server"), "info");
      await loadAppsAndBots();
    } catch (err) {
      toast(err instanceof Error ? err.message : uiText("Could not invite bot"), "error");
    }
  }

  async function regenBotToken(bot: BotAccount) {
    try {
      const res = await api<{ token: string }>(`/bots/${bot.id}/regenerate-token`, "POST");
      setRevealedToken({ name: bot.username, token: res.token });
      toast(uiText("Token regenerated"), "info");
    } catch (err) {
      toast(err instanceof Error ? err.message : uiText("Could not regenerate token"), "error");
    }
  }

  async function removeBot(bot: BotAccount) {
    try {
      await api(`/bots/${bot.id}`, "DELETE");
      toast(uiText("Deleted bot \"{0}\"", { 0: bot.username }));
      await loadAppsAndBots();
    } catch (err) {
      toast(err instanceof Error ? err.message : uiText("Could not delete bot"), "error");
    }
  }

  function cycleRepeat() {
    const cur = st?.settings.repeat_mode ?? "off";
    const next = cur === "off" ? "queue" : cur === "queue" ? "track" : "off";
    void control("set_repeat", { repeat_mode: next });
  }

  const selectableRoles = roles.filter((r) => !r.is_default);
  const navTabs: { value: BotAppsTab; label: string; icon: React.ReactNode; count?: number }[] = [
    { value: "player", label: uiText("Music Player"), icon: <Music size={14} /> },
    { value: "artists", label: uiText("Artists{0}", { 0: "" }).trim(), icon: <Radio size={14} />, count: selectedArtists.length || undefined },
    { value: "playlists", label: uiText("Playlists{0}", { 0: "" }).trim(), icon: <ListMusic size={14} />, count: st?.playlists.length || undefined },
    { value: "dj", label: uiText("DJ & Roles"), icon: <Shield size={14} /> },
    { value: "bots", label: uiText("Bots & Apps"), icon: <Bot size={14} /> },
  ];

  return (
    <Modal open={open} onClose={onClose} title={uiText("Bot Apps · {0}", { 0: guildName })} size="lg">
      <div className="botapps-shell">
        <div className="botapps-nav">
          <div className="m-tabs" role="tablist" aria-label={uiText("Bot Apps navigation")}>
            {navTabs.map((item) => {
              const active = tab === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={"m-tab" + (active ? " active" : "")}
                  onClick={() => setTab(item.value)}
                >
                  {item.icon}
                  <span>{item.label}</span>
                  {item.count !== undefined && <span className="m-tab-count">{item.count}</span>}
                </button>
              );
            })}
          </div>
          <span className={roleBadge.cls} data-tooltip={uiText("Your effective Music Bot role in this server")}>
            <Shield size={12} />
            {roleBadge.text}
          </span>
        </div>

        {tab !== "bots" && effectiveError && !st ? (
          <div className="m-empty-box m-card">
            <div className="m-empty-ico"><Music size={24} /></div>
            <b>{uiText("Music player unavailable")}</b>
            <p>{uiText(effectiveError)}</p>
            <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
              <Button size="sm" variant="primary" onClick={() => musicClient.refresh()}>{uiText("Retry")}</Button>
              <Button size="sm" variant="secondary" onClick={() => setTab("bots")}>{uiText("Open Bots & Apps")}</Button>
            </div>
          </div>
        ) : tab === "player" ? (
          <div className="m-panel">
            {!inThisGuildVoice && (
              <div className="m-voice-gate" role="status">
                <Headphones size={18} />
                <div>
                  <b>{uiText("Join a voice channel to listen or play music")}</b>
                  <p>{uiText("Music plays per voice channel. Join any voice room in this server to listen with the DJ or play a separate queue for your room.")}</p>
                </div>
              </div>
            )}

            {inThisGuildVoice && m.autoplayBlocked && isPlaying && (
              <div className="m-autoplay-banner">
                <Headphones size={16} />
                <span>{uiText("Your browser paused automatic playback.")}</span>
                <Button size="sm" variant="primary" onClick={() => musicClient.retryAutoplay()}>
                  {uiText("Click to Listen")}
                </Button>
              </div>
            )}

            {/* Now Playing Hero Deck */}
            <div className={"m-hero" + (isPlaying ? " is-playing" : "") + (current ? " has-track" : "")}>
              <div className="m-hero-main">
                <div className="m-hero-art">
                  <TrackArt src={current?.thumbnail_url} fallback={<Disc3 size={38} className={isPlaying ? "spin-slow" : ""} />} />
                </div>
                <div className="m-hero-info">
                  <div className="m-hero-eyebrow">
                    <span className={"m-live-state" + (isPlaying ? " live" : current ? " paused" : "")}>
                      {isPlaying ? (
                        <span className="m-eq" aria-hidden="true"><i /><i /><i /></span>
                      ) : (
                        <i className="m-state-dot" />
                      )}
                      {isPlaying ? uiText("Now playing") : current ? uiText("Paused") : uiText("Idle")}
                    </span>
                    <div className="m-hero-badges">
                      {activeVoiceChannel && (
                        <span className="m-room-pill" data-tooltip={uiText("Active voice room for this music player")}>
                          <Volume2 size={11} />
                          <span dir="auto">{activeVoiceChannel.name}</span>
                        </span>
                      )}
                      {current && (
                        <>
                          <span className={sourceBadgeClass(current.source)}>{sourceLabel(current.source)}</span>
                          {currentError && <span className="m-status error">{uiText("Unavailable")}</span>}
                          {current.status === "resolving" && <span className="m-status resolving" role="status" aria-label={uiText("Loading track")}><Spinner size={11} /></span>}
                          {current.is_auto !== 0 && <span className="m-src auto">{uiText("Auto")}</span>}
                        </>
                      )}
                    </div>
                  </div>

                  <div className="m-hero-titles">
                    <b dir="auto" data-tooltip={current ? current.title : undefined}>
                      {current ? current.title : uiText("Nothing playing right now")}
                    </b>
                    <small dir="auto">
                      {current
                        ? uiText("{0} · Requested by {1}", { 0: current.artist || uiText("Unknown artist"), 1: current.requested_by_name })
                        : uiText("Search below or paste a YouTube Music, SoundCloud, or Spotify link / playlist")}
                    </small>
                  </div>

                  {currentError && current?.error_message && (
                    <div className="m-err-strip">{current.error_message}</div>
                  )}

                  {isDj && controllerActive && controller && (
                    <div className={"m-dj-lock" + (isControlling ? " mine" : " other")}>
                      <Lock size={12} />
                      <span>
                        {isControlling
                          ? uiText("You have DJ control")
                          : uiText("Controlled by {0}", { 0: controller.username })}
                      </span>
                      {isControlling ? (
                        <Button size="sm" variant="ghost" onClick={() => control("release_control")}>
                          {uiText("Release Control")}
                        </Button>
                      ) : isAdmin ? (
                        <Button size="sm" variant="secondary" onClick={() => control("take_control")}>
                          {uiText("Take Control")}
                        </Button>
                      ) : null}
                    </div>
                  )}
                </div>
              </div>

              {/* Progress & Seek */}
              <div className="m-progress-row" dir="ltr">
                <span>{currentError ? "0:00" : formatDuration(displayPosMs)}</span>
                <input
                  type="range"
                  className="ui-slider m-seek"
                  min={0}
                  max={durMs > 0 ? durMs : 1}
                  value={!currentError && durMs > 0 ? Math.min(displayPosMs, durMs) : 0}
                  disabled={!current || currentError || !canDjControl || durMs <= 0}
                  aria-label={uiText("Seek track")}
                  style={{ "--pct": `${pct}%` } as React.CSSProperties}
                  onPointerDown={startSeekDrag}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    seekDraftRef.current = val;
                    setSeekDraftMs(val);
                  }}
                  onTouchEnd={() => commitSeek()}
                  onKeyUp={(e) => {
                    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(e.key)) {
                      commitSeek();
                    }
                  }}
                  onBlur={() => {
                    seekDraftRef.current = null;
                    setSeekDraftMs(null);
                  }}
                />
                <span>{!currentError && durMs > 0 ? formatDuration(durMs) : "–:––"}</span>
              </div>

              {/* Transport Controls & Personal Audio Capsule */}
              <div className="m-controls-row">
                <div className="m-transport">
                  <button
                    type="button"
                    className="m-ctrl-btn"
                    data-tooltip={lockedByOther && controller ? uiText("Controlled by {0}", { 0: controller.username }) : uiText("Shuffle queue (DJ)")}
                    aria-label={uiText("Shuffle queue")}
                    disabled={!canDjControl || (st?.queue.length ?? 0) < 2}
                    onClick={() => control("shuffle")}
                  >
                    <Shuffle size={15} />
                  </button>
                  <button
                    type="button"
                    className="m-ctrl-btn"
                    data-tooltip={lockedByOther && controller ? uiText("Controlled by {0}", { 0: controller.username }) : uiText("Previous track (DJ)")}
                    aria-label={uiText("Previous track")}
                    disabled={!canDjControl || !current}
                    onClick={() => control("prev")}
                  >
                    <SkipBack size={16} />
                  </button>
                  {currentError && current ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={<RefreshCw size={14} />}
                      disabled={lockedByOther}
                      onClick={() => control("retry", { track_id: current.id })}
                    >
                      {uiText("Retry")}
                    </Button>
                  ) : (
                    <ActionButton
                      type="button"
                      className="m-play-btn"
                      data-tooltip={!inThisGuildVoice ? voiceGateTooltip : isPlaying ? uiText("Pause") : uiText("Play")}
                      aria-label={isPlaying ? uiText("Pause") : uiText("Play")}
                      disabled={!inThisGuildVoice || (!isDj && Boolean(current)) || lockedByOther}
                      onClick={() => control(isPlaying ? "pause" : "resume")}
                    >
                      {isPlaying ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" style={{ marginInlineStart: 2 }} />}
                    </ActionButton>
                  )}
                  {isDj ? (
                    <button
                      type="button"
                      className="m-ctrl-btn"
                      data-tooltip={!inThisGuildVoice ? voiceGateTooltip : lockedByOther && controller ? uiText("Controlled by {0}", { 0: controller.username }) : uiText("Skip")}
                      aria-label={uiText("Skip")}
                      disabled={!inThisGuildVoice || !current || lockedByOther}
                      onClick={() => control("skip")}
                    >
                      <SkipForward size={16} />
                    </button>
                  ) : (
                    <Button
                      size="sm"
                      variant={myVoteCast ? "primary" : "secondary"}
                      icon={<SkipForward size={14} />}
                      disabled={!inThisGuildVoice || !current}
                      onClick={() => control("vote_skip")}
                    >
                      {uiText("Vote Skip (")}{st?.playback.vote_skips.length ?? 0}/{st?.playback.vote_skip_needed ?? 1})
                    </Button>
                  )}
                  <button
                    type="button"
                    className={"m-ctrl-btn" + (st?.settings.repeat_mode && st.settings.repeat_mode !== "off" ? " active" : "")}
                    data-tooltip={lockedByOther && controller ? uiText("Controlled by {0}", { 0: controller.username }) : uiText("Repeat: {0}", { 0: uiText(st?.settings.repeat_mode ?? "off") })}
                    aria-label={uiText("Cycle repeat mode")}
                    disabled={!canDjControl}
                    onClick={cycleRepeat}
                  >
                    {st?.settings.repeat_mode === "track" ? <Repeat1 size={15} /> : <Repeat size={15} />}
                  </button>
                </div>

                {/* Personal volume + auto-ducking capsule */}
                <div className="m-local-vol">
                  <button
                    type="button"
                    className={"m-icon-btn" + (m.localMuted ? " danger" : "")}
                    data-tooltip={m.localMuted ? uiText("Unmute for me") : uiText("Mute for me")}
                    aria-label={uiText("Toggle local music mute")}
                    onClick={() => musicClient.toggleLocalMute()}
                  >
                    {m.localMuted || m.localVolume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={m.localMuted ? 0 : m.localVolume}
                    aria-label={uiText("My music volume")}
                    data-tooltip={uiText("My volume: {0}%", { 0: m.localVolume })}
                    className="ui-slider m-vol-slider" style={{ "--pct": (m.localMuted ? 0 : m.localVolume) + "%" } as React.CSSProperties}
                    onChange={(e) => musicClient.setLocalVolume(Number(e.target.value))}
                  />
                  <span className="m-vol-sep" aria-hidden="true" />
                  <button
                    type="button"
                    className={"m-duck-chip" + (m.autoDuck ? " on" : "")}
                    data-tooltip={uiText("Smart auto-ducking: ignores short/quiet sounds, 0.5s fade, 3s hold")}
                    onClick={() => musicClient.toggleAutoDuck()}
                  >
                    {uiText("Duck")}
                  </button>
                  {m.autoDuck && <DuckThresholdButton thresholdDb={m.duckThresholdDb} ducking={m.ducking} />}
                </div>
              </div>
            </div>

            {/* Universal Search & Smart URL Paste */}
            <form className="m-search-card" onSubmit={(e) => void runSearch(e)}>
              <div className="m-search-sources">
                <Segmented
                  aria-label={uiText("Music search source")}
                  value={searchSource}
                  onValueChange={(val) => {
                    const next = val as "auto" | "soundcloud" | "ytmusic" | "youtube";
                    setSearchSource(next);
                    try { localStorage.setItem("tiscord.music.search_source", next); } catch { /* ignore */ }
                  }}
                  items={[
                    { value: "auto", label: uiText("Auto") },
                    { value: "ytmusic", label: "YT Music" },
                    { value: "youtube", label: "YouTube" },
                    { value: "soundcloud", label: "SoundCloud" },
                  ]}
                />
                <span className={"m-mode-pill" + (isLikelyUrl(query) ? " detected" : "")}>
                  {isLikelyUrl(query)
                    ? uiText("Link auto-detected")
                    : searchSource === "soundcloud"
                      ? uiText("Direct SoundCloud search")
                      : searchSource === "ytmusic"
                        ? uiText("YouTube Music search")
                        : searchSource === "youtube"
                          ? uiText("YouTube search")
                          : uiText("YT Music → YouTube → SoundCloud")}
                </span>
              </div>
              <div className="m-search-row">
                <Input
                  icon={<Search size={15} />}
                  placeholder={uiText("Search songs or paste YouTube / YT Music / SoundCloud / Spotify link…")}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  dir="auto"
                />
                <Button
                  type="submit"
                  variant="secondary"
                  icon={<Search size={14} />}
                  loading={searching}
                  disabled={!query.trim()}
                >
                  {isLikelyUrl(query) ? uiText("Preview") : uiText("Search")}
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  icon={<Plus size={14} />}
                  loading={adding}
                  disabled={!query.trim() || !inThisGuildVoice || lockedByOther}
                  onClick={() => void enqueueInput({ query: query.trim() })}
                >
                  {isLikelyUrl(query) ? uiText("Add Link") : uiText("Quick Play")}
                </Button>
              </div>
            </form>

            {/* Search / URL Preview Results */}
            {results.length > 0 && (
              <div className="m-results-box">
                <div className="m-section-head">
                  <b>{resultPlaylistName ? uiText("Spotify Playlist: {0}", { 0: resultPlaylistName }) : uiText("Search Results ({0})", { 0: results.length })}</b>
                  <div style={{ display: "flex", gap: 6 }}>
                    {resultPlaylistName && (
                      <Button
                        size="sm"
                        variant="primary"
                        loading={adding}
                        disabled={!inThisGuildVoice || lockedByOther}
                        onClick={() => void enqueueInput({ query: query.trim() })}
                      >
                        {uiText("Queue All (")}{results.length})
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => { setResults([]); setResultPlaylistName(null); }}>
                      {uiText("Close")}
                    </Button>
                  </div>
                </div>
                <div className="m-track-list compact">
                  {results.map((r, i) => (
                    <div key={`${r.source_url}-${i}`} className="m-track-row">
                      <div className="m-track-thumb">
                        <TrackArt src={r.thumbnail_url} fallback={<Music size={15} />} />
                      </div>
                      <div className="m-track-meta">
                        <b dir="auto">{r.title}</b>
                        <small dir="auto">{r.artist || sourceLabel(r.source)}</small>
                      </div>
                      {r.duration_ms > 0 && <span className="m-track-dur" dir="ltr">{formatDuration(r.duration_ms)}</span>}
                      <span className={sourceBadgeClass(r.source)}>{sourceLabel(r.source)}</span>
                      <div className="m-track-actions">
                        {isDj && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={adding || !inThisGuildVoice || lockedByOther}
                            onClick={() => enqueueInput({ track: r, play_next: true })}
                          >
                            {uiText("Next")}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={<Plus size={13} />}
                          disabled={adding || !inThisGuildVoice || lockedByOther}
                          onClick={() => enqueueInput({ track: r })}
                        >
                          {uiText("Add")}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Collaborative Queue */}
            <div className="m-queue-box">
              <div className="m-section-head">
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <ListMusic size={16} />
                  <b>{uiText("Queue (")}{st?.queue.length ?? 0})</b>
                  <span className="m-mode-pill" data-tooltip={uiText("Queue fairness mode (JMusicBot FairQueue)")}>
                    {st?.settings.queue_mode === "fair" ? uiText("FairQueue") : uiText("Linear Queue")}
                  </span>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  {(st?.queue.length ?? 0) > 0 && (
                    <Button size="sm" variant="ghost" icon={<Save size={13} />} onClick={() => setTab("playlists")}>
                      {uiText("Save List")}
                    </Button>
                  )}
                  {isDj && (st?.queue.length ?? 0) > 0 && (
                    <Button size="sm" variant="danger" icon={<Trash2 size={13} />} disabled={lockedByOther} onClick={() => clearQueue()}>
                      {uiText("Clear")}
                    </Button>
                  )}
                </div>
              </div>

              {m.loading && !st ? (
                <div className="m-empty-box"><Spinner /></div>
              ) : !st || st.queue.length === 0 ? (
                <div className="m-empty-box small">
                  <Music size={22} />
                  <span>{uiText("Queue is empty. Search a song or paste a Spotify / YouTube Music / SoundCloud link!")}</span>
                </div>
              ) : (
                <div className="m-track-list">
                  {st.queue.map((t, idx) => {
                    const isCur = t.id === st.playback.current_track_id;
                    const canRemove = canDjControl || (!isDj && t.requested_by === selfId);
                    return (
                      <div key={t.id} className={"m-track-row" + (isCur ? " active" : "")}>
                        <span className="m-idx">
                          {isCur ? (
                            isPlaying ? <span className="m-eq" aria-hidden="true"><i /><i /><i /></span> : "▶"
                          ) : (
                            idx + 1
                          )}
                        </span>
                        <div className="m-track-thumb">
                          <TrackArt src={t.thumbnail_url} fallback={<Music size={15} />} />
                        </div>
                        <div className="m-track-meta">
                          <b dir="auto">{t.title}</b>
                          <small dir="auto">{t.artist || "—"} · {t.requested_by_name}</small>
                          {t.status === "error" && t.error_message && (
                            <small className="m-err-note" data-tooltip={t.error_message}>{t.error_message}</small>
                          )}
                        </div>
                        {t.duration_ms > 0 && <span className="m-track-dur" dir="ltr">{formatDuration(t.duration_ms)}</span>}
                        <span className={sourceBadgeClass(t.source)}>{sourceLabel(t.source)}</span>
                        {t.status === "resolving" && <span className="m-status resolving" role="status" aria-label={uiText("Loading track")}><Spinner size={12} /></span>}
                        {t.status === "ready" && (
                          <span className="m-cached-dot" data-tooltip={uiText("Cached")} aria-label={uiText("Cached")}>
                            <CheckCircle2 size={13} />
                          </span>
                        )}
                        {t.status === "error" && <span className="m-status error">{uiText("Failed")}</span>}
                        <div className="m-track-actions">
                          {t.status === "error" ? (
                            <>
                              {(isDj || t.requested_by === selfId) && (
                                <ActionButton
                                  type="button"
                                  className="m-icon-btn"
                                  data-tooltip={uiText("Retry loading this track")}
                                  aria-label={uiText("Retry track")}
                                  onClick={() => control("retry", { track_id: t.id })}
                                >
                                  <RefreshCw size={13} />
                                </ActionButton>
                              )}
                              <button
                                type="button"
                                className="m-icon-btn"
                                data-tooltip={uiText("Search an alternative version")}
                                aria-label={uiText("Search alternative")}
                                onClick={() => {
                                  const q = [t.artist, t.title].filter(Boolean).join(" ");
                                  setQuery(q);
                                }}
                              >
                                <Search size={13} />
                              </button>
                            </>
                          ) : canDjControl && !isCur ? (
                            <>
                              <ActionButton type="button" className="m-icon-btn" aria-label={uiText("Play now")} data-tooltip={uiText("Play now")} onClick={() => control("play_track", { track_id: t.id })}>
                                <Play size={13} />
                              </ActionButton>
                              <ActionButton type="button" className="m-icon-btn" aria-label={uiText("Move up")} data-tooltip={uiText("Move up")} disabled={idx === 0} onClick={() => moveTrack(t.id, "up")}>
                                <ArrowUp size={13} />
                              </ActionButton>
                              <ActionButton type="button" className="m-icon-btn" aria-label={uiText("Move down")} data-tooltip={uiText("Move down")} disabled={idx === st.queue.length - 1} onClick={() => moveTrack(t.id, "down")}>
                                <ArrowDown size={13} />
                              </ActionButton>
                            </>
                          ) : null}
                          {canRemove && (
                            <ActionButton type="button" className="m-icon-btn danger" aria-label={uiText("Remove track")} data-tooltip={uiText("Remove track")} onClick={() => removeTrack(t.id)}>
                              <Trash2 size={13} />
                            </ActionButton>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : tab === "artists" ? (
          <div className="m-panel">
            {!inThisGuildVoice && (
              <div className="m-voice-gate" role="status">
                <Headphones size={18} />
                <div>
                  <b>{uiText("Join a voice channel to listen or play music")}</b>
                  <p>{uiText("Music plays per voice channel. Join any voice room in this server to listen with the DJ or play a separate queue for your room.")}</p>
                </div>
              </div>
            )}
            <div className="m-card m-accent-card">
              <div className="m-card-head">
                <div className="m-card-ico accent"><Radio size={17} /></div>
                <div className="m-card-head-text">
                  <b>{uiText("Artist Radio & Multi-Artist Shuffle")}</b>
                  <p className="set-hint">
                    {uiText("Search and verify the exact artist or singer first — pick one to play their top songs, or select multiple artists to shuffle fairly between them.")}
                  </p>
                </div>
              </div>
              <form className="m-search-row" onSubmit={(e) => void runArtistSearch(e)}>
                <Input
                  icon={<Search size={15} />}
                  placeholder={uiText("Search artist or singer (e.g. Daft Punk, Hayedeh, Shadmehr)…")}
                  value={artistQuery}
                  onChange={(e) => setArtistQuery(e.target.value)}
                  dir="auto"
                />
                <Button
                  type="submit"
                  variant="primary"
                  icon={<Search size={14} />}
                  loading={artistSearching}
                  disabled={!artistQuery.trim()}
                >
                  {uiText("Find Artist")}
                </Button>
              </form>
            </div>

            {selectedArtists.length > 0 && (
              <div className="m-card m-radio-tray">
                <div className="m-section-head">
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <Sparkles size={15} style={{ color: "var(--acc)" }} />
                    <b>{uiText("Selected Artists (")}{selectedArtists.length}/10)</b>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => setSelectedArtists([])}>
                    {uiText("Clear")}
                  </Button>
                </div>
                <div className="m-artist-chips">
                  {selectedArtists.map((a) => (
                    <span key={`${a.source}:${a.id}`} className="m-artist-chip">
                      <TrackArt src={a.thumbnail_url} fallback={<UserCheck size={12} />} />
                      <span dir="auto">{a.name}</span>
                      <button
                        type="button"
                        aria-label={uiText("Remove {0}", { 0: a.name })}
                        onClick={() => toggleArtistSelection(a)}
                      >
                        <X size={12} />
                      </button>
                    </span>
                  ))}
                </div>
                <div className="m-radio-actions">
                  <div className="m-radio-opts">
                    <Select
                      aria-label={uiText("Number of tracks")}
                      value={radioCount}
                      onValueChange={setRadioCount}
                      items={[
                        { value: "10", label: uiText("10 tracks") },
                        { value: "20", label: uiText("20 tracks") },
                        { value: "30", label: uiText("30 tracks") },
                        { value: "50", label: uiText("50 tracks") },
                      ]}
                    />
                    <div className="m-inline-switch">
                      <Switch
                        checked={radioShuffle}
                        onCheckedChange={setRadioShuffle}
                        aria-label={uiText("Shuffle between artists")}
                      />
                      <span>{uiText("Shuffle mix")}</span>
                    </div>
                  </div>
                  <Button
                    variant="primary"
                    icon={<Shuffle size={14} />}
                    loading={radioStarting}
                    disabled={!inThisGuildVoice || lockedByOther}
                    onClick={() => void launchArtistRadio()}
                  >
                    {selectedArtists.length === 1
                      ? uiText("Play {0}", { 0: selectedArtists[0].name })
                      : uiText("Shuffle {0} Artists", { 0: selectedArtists.length })}
                  </Button>
                </div>
              </div>
            )}

            <div className="m-queue-box">
              <div className="m-section-head">
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <UserCheck size={15} style={{ color: "var(--ok)" }} />
                  <b>{artistResults.length > 0 ? uiText("Verify Artist ({0})", { 0: artistResults.length }) : uiText("Verified Artist Results")}</b>
                </div>
              </div>
              {artistSearching ? (
                <div className="m-empty-box"><Spinner /></div>
              ) : artistResults.length === 0 ? (
                <div className="m-empty-box small">
                  <div className="m-empty-ico"><UserCheck size={20} /></div>
                  <span>{uiText("Search an artist above to verify their official profile before queuing songs.")}</span>
                </div>
              ) : (
                <div className="m-artist-grid">
                  {artistResults.map((a) => {
                    const selected = selectedArtists.some((x) => x.id === a.id && x.source === a.source);
                    return (
                      <div key={`${a.source}:${a.id}`} className={"m-artist-card" + (selected ? " active" : "")}>
                        <div className="m-artist-avatar">
                          <TrackArt src={a.thumbnail_url} fallback={<UserCheck size={18} />} />
                        </div>
                        <div className="m-track-meta">
                          <b dir="auto" className="m-artist-name">
                            <span>{a.name}</span>
                            <UserCheck size={13} className="m-verified-ico" />
                          </b>
                          <small dir="auto">{a.subtitle || (a.source === "ytmusic" ? uiText("YouTube Music Artist") : uiText("SoundCloud Artist"))}</small>
                          <div className="m-artist-card-foot">
                            <span className={sourceBadgeClass(a.source)}>{sourceLabel(a.source)}</span>
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant={selected ? "primary" : "secondary"}
                          icon={selected ? <Check size={13} /> : <Plus size={13} />}
                          onClick={() => toggleArtistSelection(a)}
                        >
                          {selected ? uiText("Selected") : uiText("Select")}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : tab === "playlists" ? (
          <div className="m-panel">
            <div className="m-card m-accent-card">
              <div className="m-card-head">
                <div className="m-card-ico accent"><ListMusic size={17} /></div>
                <div className="m-card-head-text">
                  <b>{uiText("Save Queue or Import Playlist")}</b>
                  <p className="set-hint">
                    {uiText("Create reusable server playlists from the current queue or import directly from Spotify, YouTube Music, YouTube, or SoundCloud.")}
                  </p>
                </div>
              </div>
              <div className="m-pl-form">
                <div className="m-pl-inputs">
                  <Input
                    icon={<Music size={14} />}
                    placeholder={uiText("Playlist name (e.g. Late Night Chill)")}
                    value={plName}
                    onChange={(e) => setPlName(e.target.value)}
                    dir="auto"
                  />
                  <Input
                    icon={<Link2 size={14} />}
                    placeholder={uiText("Optional Spotify / YT / SoundCloud playlist URL")}
                    value={plUrl}
                    onChange={(e) => setPlUrl(e.target.value)}
                    dir="auto"
                  />
                </div>
                <div className="m-pl-actions">
                  <Button
                    size="sm"
                    variant="primary"
                    icon={<Plus size={14} />}
                    loading={savingPl}
                    disabled={!plName.trim() || !plUrl.trim()}
                    onClick={() => void createPlaylist(false)}
                  >
                    {uiText("Import from URL")}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Save size={14} />}
                    loading={savingPl}
                    disabled={!inThisGuildVoice || !plName.trim() || (st?.queue.length ?? 0) === 0}
                    onClick={() => void createPlaylist(true)}
                  >
                    {uiText("Save Current Queue (")}{st?.queue.length ?? 0})
                  </Button>
                </div>
              </div>
            </div>

            <div className="m-queue-box">
              <div className="m-section-head">
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Disc3 size={15} style={{ color: "var(--acc)" }} />
                  <b>{uiText("Server Playlists (")}{st?.playlists.length ?? 0})</b>
                </div>
              </div>
              {!st || st.playlists.length === 0 ? (
                <div className="m-empty-box small">
                  <div className="m-empty-ico"><ListMusic size={20} /></div>
                  <span>{uiText("No saved playlists yet. Save the queue or import a Spotify playlist link above.")}</span>
                </div>
              ) : (
                <div className="m-track-list">
                  {st.playlists.map((pl) => {
                    const isAuto = st.settings.auto_playlist_id === pl.id;
                    return (
                      <div key={pl.id} className={"m-track-row m-pl-row" + (isAuto ? " active" : "")}>
                        <div className="m-track-thumb m-pl-thumb">
                          <TrackArt src={pl.cover_url} fallback={<ListMusic size={17} />} />
                        </div>
                        <div className="m-track-meta">
                          <b dir="auto" className="m-pl-title">
                            <span>{pl.name}</span>
                            {isAuto && <span className="m-src auto">{uiText("Auto-Playlist")}</span>}
                          </b>
                          <small>{pl.item_count} {uiText("tracks")}{pl.source_url ? uiText(" · Imported") : uiText(" · Saved queue")}</small>
                        </div>
                        <div className="m-track-actions always-visible">
                          <Button size="sm" variant="primary" icon={<Play size={13} />} disabled={!inThisGuildVoice || lockedByOther} onClick={() => queuePlaylist(pl.id)}>
                            {uiText("Queue")}
                          </Button>
                          {isAdmin && (
                            <Button
                              size="sm"
                              variant={isAuto ? "secondary" : "ghost"}
                              disabled={lockedByOther}
                              onClick={() => updateSettings({ auto_playlist_id: isAuto ? null : pl.id })}
                            >
                              {isAuto ? uiText("Unset Auto") : uiText("Set Auto")}
                            </Button>
                          )}
                          {(canDjControl || (!isDj && pl.created_by === selfId)) && (
                            <ActionButton type="button" className="m-icon-btn danger" aria-label={uiText("Delete playlist")} data-tooltip={uiText("Delete playlist")} onClick={() => deletePlaylist(pl.id)}>
                              <Trash2 size={14} />
                            </ActionButton>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : tab === "dj" ? (
          <div className="m-panel">
            <div className="m-card m-accent-card">
              <div className="m-card-head">
                <div className="m-card-ico accent"><Shield size={17} /></div>
                <div className="m-card-head-text">
                  <div className="m-card-title-row">
                    <b>{uiText("Your Music Role:")}</b>
                    <span className={roleBadge.cls}>{roleBadge.text}</span>
                  </div>
                  <p className="set-hint">
                    <b>{uiText("Listeners")}</b> {uiText("can search, queue tracks, import playlists, remove their own tracks, and vote-skip.")}{" "}
                    <b>{uiText("DJs")}</b> {uiText("can force-skip, pause, seek, reorder, play next, clear queue, shuffle, and adjust server volume.")}
                  </p>
                </div>
              </div>
            </div>

            <div className="m-card">
              <div className="m-card-head compact">
                <div className="m-card-ico"><SlidersHorizontal size={16} /></div>
                <div className="m-card-head-text">
                  <div className="m-card-title-row">
                    <b>{uiText("Server DJ Configuration")}</b>
                    {!isAdmin && <span className="m-mode-pill">{uiText("(Server Admin only)")}</span>}
                  </div>
                </div>
              </div>
              <div className="m-dj-grid">
                <div className="field m-setting-tile">
                  <label>{uiText("Dedicated DJ Role (JMusicBot-style)")}</label>
                  <Select
                    aria-label={uiText("DJ Role")}
                    value={st?.settings.dj_role_id ?? ""}
                    disabled={!isAdmin || djSaving}
                    onValueChange={(val) => void updateSettings({ dj_role_id: val || null })}
                    items={[
                      { value: "", label: uiText("Admins & Manage Music perm only") },
                      ...selectableRoles.map((r) => ({ value: r.id, label: `${r.icon ? r.icon + " " : ""}${r.name}` })),
                    ]}
                  />
                </div>
                <div className="field m-setting-tile">
                  <label>{uiText("Queue Algorithm")}</label>
                  <Select
                    aria-label={uiText("Queue algorithm")}
                    value={st?.settings.queue_mode ?? "fair"}
                    disabled={!isAdmin || djSaving}
                    onValueChange={(val) => void updateSettings({ queue_mode: val })}
                    items={[
                      { value: "fair", label: uiText("FairQueue — Interleave by requester (JMusicBot)") },
                      { value: "linear", label: uiText("Linear — First-In, First-Out") },
                    ]}
                  />
                </div>
                <div className="field m-setting-tile">
                  <label>{uiText("Server Master Volume (")}{st?.settings.volume ?? 80}%)</label>
                  <input
                    aria-label={uiText("Server master volume")}
                    type="range"
                    className="ui-slider"
                    min={0}
                    max={200}
                    disabled={!isDj || !inThisGuildVoice}
                    value={st?.settings.volume ?? 80}
                    style={{ "--pct": `${((st?.settings.volume ?? 80) / 200) * 100}%` } as React.CSSProperties}
                    onChange={(e) => void control("set_volume", { volume: Number(e.target.value) })}
                  />
                </div>
                <div className="field m-setting-tile">
                  <label>{uiText("Vote-Skip Threshold (")}{st?.settings.vote_skip_ratio ?? 50}%)</label>
                  <input
                    aria-label={uiText("Vote-skip threshold")}
                    type="range"
                    className="ui-slider"
                    min={10}
                    max={100}
                    step={5}
                    disabled={!isAdmin || djSaving}
                    value={st?.settings.vote_skip_ratio ?? 50}
                    style={{ "--pct": `${((st?.settings.vote_skip_ratio ?? 50) - 10) * 100 / 90}%` } as React.CSSProperties}
                    onChange={(e) => void updateSettings({ vote_skip_ratio: Number(e.target.value) })}
                  />
                </div>
                <div className="m-toggle-row">
                  <label>{uiText("Auto-Playlist Shuffle (MusicBot)")}</label>
                  <Switch
                    checked={Boolean(st?.settings.auto_playlist_shuffle)}
                    disabled={!isAdmin || djSaving}
                    onCheckedChange={(val) => void updateSettings({ auto_playlist_shuffle: val })}
                    aria-label={uiText("Shuffle fallback tracks")}
                  />
                </div>
                <div className="m-toggle-row">
                  <label>{uiText("Auto-Yield on Request")}</label>
                  <Switch
                    checked={Boolean(st?.settings.auto_playlist_auto_skip)}
                    disabled={!isAdmin || djSaving}
                    onCheckedChange={(val) => void updateSettings({ auto_playlist_auto_skip: val })}
                    aria-label={uiText("Skip auto-playlist when user queues")}
                  />
                </div>
              </div>
            </div>

            {st && (
              <div className="m-card">
                <div className="m-card-head compact">
                  <div className="m-card-ico ok"><Activity size={16} /></div>
                  <div className="m-card-head-text">
                    <b>{uiText("Media Engine Diagnostics")}</b>
                  </div>
                </div>
                <div className="m-diag-grid">
                  <div className="m-diag-item">
                    <span>{uiText("Resolver Engine")}</span>
                    <b className="ok">{uiText("Standalone Music Bot")}</b>
                  </div>
                  <div className="m-diag-item">
                    <span>YouTube / YT Music</span>
                    <b className="ok">
                      InnerTube{st.engine.youtube_cookie_configured ? uiText(" + Cookie") : uiText(" (No Cookie)")}
                    </b>
                  </div>
                  <div className="m-diag-item">
                    <span>SoundCloud</span>
                    <b className="ok">{uiText("API v2 (Auto client_id)")}</b>
                  </div>
                  <div className="m-diag-item">
                    <span>{uiText("Spotify Mode")}</span>
                    <b className="ok">
                      {st.engine.spotify_api_configured ? uiText("Official API") : uiText("Key-free Embed")}
                    </b>
                  </div>
                  <div className="m-diag-item">
                    <span>{uiText("Audio Cache")}</span>
                    <b>{st.engine.cache_limit_mb} {uiText("MB LRU")}</b>
                  </div>
                  <div className="m-diag-item">
                    <span>{uiText("Fallback Instances")}</span>
                    <b>{st.engine.invidious_fallbacks} Invidious · {st.engine.piped_fallbacks} Piped</b>
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="m-panel">
            {/* Built-in Interactive Apps Showcase */}
            <div className="m-card m-accent-card">
              <div className="m-card-head">
                <div className="m-card-ico accent"><Sparkles size={17} /></div>
                <div className="m-card-head-text">
                  <b>{uiText("Interactive Bot Apps")}</b>
                  <p className="set-hint">
                    {uiText("Run tiscord-music-bot with your server URL and bot token, then link it below.")}
                    {isEncrypted && uiText(" Chat stays encrypted. The server and bot can see music searches, queue, requester details and audio. Linking grants no chat membership or call keys.")}
                  </p>
                </div>
              </div>
              {appsData?.music_bot && (
                <div className="m-linked-bot">
                  <span className="m-linked-dot" aria-hidden="true" />
                  <b>{uiText("Music player ·")} {appsData.music_bot.username}</b>
                  {appsData.can_manage_server && (
                    <Button size="sm" variant="secondary" onClick={() => linkPlayer("")}>
                      {uiText("Disconnect player")}
                    </Button>
                  )}
                </div>
              )}
              <div className="m-app-grid">
                {(appsData?.built_in_apps ?? []).map((app) => (
                  <div key={app.id} className="m-app-card">
                    <div className="m-app-icon"><Music size={22} /></div>
                    <div className="m-app-body">
                      <div className="m-card-title-row">
                        <b>{app.name}</b>
                        <span className="m-src auto">{app.category}</span>
                      </div>
                      <p>{app.tagline}</p>
                      <div className="m-cap-list">
                        {app.capabilities.map((c) => (
                          <span key={c}><Check size={12} /> {c}</span>
                        ))}
                      </div>
                    </div>
                    <Button size="sm" variant="primary" disabled={!app.available} onClick={() => { setTab("player"); void musicClient.refresh(); }}>
                      {app.available ? uiText("Launch UI") : uiText("Bot offline or disabled")}
                    </Button>
                  </div>
                ))}
              </div>
            </div>

            {/* Bots installed in this server */}
            {appsData && appsData.guild_bots.length > 0 && (
              <div className="m-card">
                <div className="m-card-head compact">
                  <div className="m-card-ico"><Bot size={16} /></div>
                  <div className="m-card-head-text">
                    <b>{uiText("Installed Server Bots (")}{appsData.guild_bots.length})</b>
                  </div>
                </div>
                <div className="m-track-list compact">
                  {appsData.guild_bots.map((b) => (
                    <div key={b.id} className="m-track-row">
                      <div className="m-track-thumb"><Bot size={17} /></div>
                      <div className="m-track-meta">
                        <b className="m-pl-title">
                          <span>{b.username}</span>
                          <span className="bot-tag">{uiText("BOT")}</span>
                        </b>
                        <small>{b.bio || uiText("{0} slash commands registered", { 0: b.commands.length })}</small>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Personal Bot Accounts Manager (/api/bots) */}
            <div className="m-card">
              <div className="m-card-head">
                <div className="m-card-ico"><KeyRound size={16} /></div>
                <div className="m-card-head-text">
                  <b>{uiText("Developer · My Bot Accounts")}</b>
                  <p className="set-hint">{uiText("Use a dedicated bot token for the standalone music service.")}</p>
                </div>
              </div>

              {revealedToken && (
                <div className="m-token-box">
                  <KeyRound size={15} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b>{uiText("One-time token for")} {revealedToken.name}</b>
                    <code>{revealedToken.token}</code>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Copy size={13} />}
                    onClick={() => {
                      void navigator.clipboard.writeText(revealedToken.token);
                      toast(uiText("Bot token copied"), "info");
                    }}
                  >
                    {uiText("Copy")}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setRevealedToken(null)}>{uiText("Hide")}</Button>
                </div>
              )}

              <form className="m-bot-create" onSubmit={(e) => void createBotAccount(e)}>
                <Input icon={<Bot size={14} />} placeholder={uiText("Bot username (dj-helper)")} value={newBotName} onChange={(e) => setNewBotName(e.target.value)} />
                <Input placeholder={uiText("Short description (optional)")} value={newBotBio} onChange={(e) => setNewBotBio(e.target.value)} />
                <Button type="submit" size="sm" variant="primary" loading={creatingBot} disabled={!newBotName.trim()} icon={<Plus size={14} />}>
                  {uiText("Create Bot")}
                </Button>
              </form>

              {myBots.length > 0 && (
                <div className="m-track-list compact">
                  {myBots.map((bot) => (
                    <div key={bot.id} className="m-track-row">
                      <div className="m-track-thumb"><Bot size={17} /></div>
                      <div className="m-track-meta">
                        <b>{bot.username}</b>
                        <small>{bot.bio || uiText("Bot account")}</small>
                      </div>
                      <div className="m-track-actions always-visible">
                        {appsData?.can_manage_server && isEncrypted && !appsData.music_bot && (
                          <Button size="sm" variant="secondary" onClick={() => linkPlayer(bot.id)}>{uiText("Link music only")}</Button>
                        )}
                        {appsData?.can_manage_server && !isEncrypted && (
                          <Button size="sm" variant="secondary" onClick={() => inviteBot(bot.id)}>
                            {uiText("Add to Server")}
                          </Button>
                        )}
                        <ActionButton type="button" className="m-icon-btn" aria-label={uiText("Regenerate token")} data-tooltip={uiText("Regenerate token")} onClick={() => regenBotToken(bot)}>
                          <RefreshCw size={13} />
                        </ActionButton>
                        <ActionButton type="button" className="m-icon-btn danger" aria-label={uiText("Delete bot")} data-tooltip={uiText("Delete bot")} onClick={() => removeBot(bot)}>
                          <Trash2 size={13} />
                        </ActionButton>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
