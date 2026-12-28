import { t as uiText } from "../lib/i18n";
import {
  Maximize2,
  Minimize2,
  ArrowRightLeft,
  Eye,
  HeadphoneOff,
  Menu,
  MessageSquare,
  MicOff,
  Monitor,
  Pause,
  AudioLines,
  Music,
  PhoneOff,
  Radio,
  ShieldAlert,
  Star,
  UserPlus,
  User as UserIcon,
  Video,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ExpandedPreview, type PreviewKind } from "./SelfPreview";
import { TrackView } from "./TrackView";
import { ScreenShareView } from "./ScreenShareView";
import { StreamControlsPopover } from "./MediaPopovers";

import { type Channel, type Member, type VoiceMember } from "../lib/api";
import { onAnyNode } from "../lib/events";
import { hasPerm, PERM } from "../lib/permissions";
import {
  fetchVoiceChannelStatus,
  isSafeThumbnailDataUrl,
  updateVoiceChannelStatus,
  type VoiceChannelStatusSnapshot,
} from "../lib/streamWatch";
import { toast } from "../lib/toast";
import { type Peer, useUserVolume, useVoice, voice } from "../lib/voice";
import { LiveBadge } from "./LiveBadge";
import { Avatar } from "./Avatar";
import { type CtxItem, openContextMenu } from "./ContextMenu";
import { PeerVolume } from "./PeerVolume";
import { Button, Spinner } from "./ui";

export interface VoiceModPayload {
  server_muted?: boolean;
  server_deafened?: boolean;
  disconnect?: boolean;
  move_channel_id?: string;
}

function PeerTile({
  enlarged, onExpand,
  peer,
  member,
  vstate,
  thumbnail,
  voiceChannels,
  currentChannelId,
  myPerms,
  onModerate,
  onOpenProfile,
}: {
  enlarged: boolean;
  onExpand: () => void;
  peer: Peer;
  member?: Member;
  vstate?: VoiceMember;
  thumbnail?: string;
  voiceChannels: Channel[];
  currentChannelId: string;
  myPerms: number;
  onModerate: (userId: string, body: VoiceModPayload) => void;
  onOpenProfile: (userId: string, username: string, anchor: { x: number; y: number }) => void;
}) {
  const v = useVoice();
  const localMuted = voice.isUserMuted(peer.identity);
  const vol = useUserVolume(peer.identity);
  const serverMuted = Boolean(vstate?.server_muted ?? member?.server_muted);
  const serverDeafened = Boolean(vstate?.server_deafened ?? member?.server_deafened);
  const selfDeafened = Boolean(vstate?.self_deafened);
  const priority = Boolean(vstate?.priority);

  const canMute = hasPerm(myPerms, PERM.VOICE_MUTE_MEMBERS);
  const canDeafen = hasPerm(myPerms, PERM.VOICE_DEAFEN_MEMBERS);
  const canMove = hasPerm(myPerms, PERM.VOICE_MOVE_MEMBERS);
  const otherVoice = voiceChannels.filter((c) => c.id !== currentChannelId);

  function openMenu(e: React.MouseEvent) {
    const items: CtxItem[] = [{ kind: "header", label: peer.name }];
    items.push({
      label: uiText("View Profile"),
      icon: <UserIcon size={14} strokeWidth={1.8} />,
      onSelect: () => onOpenProfile(peer.identity, peer.name, { x: e.clientX, y: e.clientY }),
    });
    if (!peer.isLocal) {
      items.push(
        "separator",
        {
          label: localMuted ? uiText("Unmute for Me") : uiText("Mute for Me (Local)"),
          icon: localMuted ? <Volume2 size={14} strokeWidth={1.8} /> : <VolumeX size={14} strokeWidth={1.8} />,
          onSelect: () => voice.setUserMuted(peer.identity, !localMuted),
        },
        {
          label: uiText("Volume: 50%{0}", { 0: vol === 50 && !localMuted ? " ✓" : "" }),
          icon: <Volume2 size={14} strokeWidth={1.8} />,
          onSelect: () => { voice.setUserMuted(peer.identity, false); voice.setUserVolume(peer.identity, 50); },
        },
        {
          label: uiText("Volume: 100%{0}", { 0: vol === 100 && !localMuted ? " ✓" : "" }),
          icon: <Volume2 size={14} strokeWidth={1.8} />,
          onSelect: () => { voice.setUserMuted(peer.identity, false); voice.setUserVolume(peer.identity, 100); },
        },
        {
          label: uiText("Volume: 150%{0}", { 0: vol === 150 && !localMuted ? " ✓" : "" }),
          icon: <Volume2 size={14} strokeWidth={1.8} />,
          onSelect: () => { voice.setUserMuted(peer.identity, false); voice.setUserVolume(peer.identity, 150); },
        },
        {
          label: uiText("Volume: 200% (Boost){0}", { 0: vol === 200 && !localMuted ? " ✓" : "" }),
          icon: <Volume2 size={14} strokeWidth={1.8} />,
          onSelect: () => { voice.setUserMuted(peer.identity, false); voice.setUserVolume(peer.identity, 200); },
        },
      );
      if (canMute || canDeafen || canMove) {
        items.push("separator");
        if (canMute) {
          items.push({
            label: serverMuted ? uiText("Remove Server Mute") : uiText("Server Mute"),
            icon: <MicOff size={14} strokeWidth={1.8} />,
            destructive: !serverMuted,
            onSelect: () => onModerate(peer.identity, { server_muted: !serverMuted }),
          });
        }
        if (canDeafen) {
          items.push({
            label: serverDeafened ? uiText("Remove Server Deafen") : uiText("Server Deafen"),
            icon: <HeadphoneOff size={14} strokeWidth={1.8} />,
            destructive: !serverDeafened,
            onSelect: () => onModerate(peer.identity, { server_deafened: !serverDeafened }),
          });
        }
        if (canMove) {
          for (const ch of otherVoice) {
            items.push({
              label: uiText("Move to {0}", { 0: ch.name }),
              icon: <ArrowRightLeft size={14} strokeWidth={1.8} />,
              onSelect: () => onModerate(peer.identity, { move_channel_id: ch.id }),
            });
          }
          items.push({
            label: uiText("Disconnect from Voice"),
            icon: <PhoneOff size={14} strokeWidth={1.8} />,
            destructive: true,
            onSelect: () => onModerate(peer.identity, { disconnect: true }),
          });
        }
      }
    }
    openContextMenu(e, items);
  }

  return (
    <div
      className={"v-tile" + (enlarged ? " enlarged" : "") + (peer.speaking ? " speaking" : "") + (peer.camera ? " has-cam" : "")}
      onContextMenu={openMenu}
    >
      {peer.camera ? (
        <TrackView track={peer.camera} className="v-tile-video" />
      ) : peer.sharing && !peer.watching && isSafeThumbnailDataUrl(thumbnail) ? (
        <div
          style={{
            position: "relative",
            width: "100%",
            height: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            overflow: "hidden",
          }}
        >
          <img
            src={thumbnail}
            alt={uiText("{0}'s stream preview", { 0: peer.name })}
            style={{ width: "100%", height: "100%", objectFit: "cover", opacity: 0.85 }}
          />
          {!peer.isLocal && (
            <Button
              size="sm"
              variant="primary"
              style={{ position: "absolute" }}
              onClick={() => voice.watch(peer.identity)}
            >
              {uiText("Watch Stream")}
            </Button>
          )}
        </div>
      ) : (
        <Avatar
          name={peer.name}
          userId={peer.identity}
          avatarUpdatedAt={member?.avatar_updated_at}
          size={76}
          speaking={peer.speaking}
        />
      )}
      <button type="button" className="v-expand" aria-pressed={enlarged}
        aria-label={(enlarged ? uiText("Restore grid for ") : uiText("Enlarge ")) + peer.name} onClick={onExpand}>
        {enlarged ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
      </button>
      <div className="v-tile-footer">
        <div className="v-tile-name">
          {priority && (
            <span className="v-badge-prio" data-tooltip={uiText("Priority Speaker")}>
              <Star size={12} strokeWidth={2} fill="currentColor" />
            </span>
          )}
          {serverMuted ? (
            <span className="v-flag danger" data-tooltip={uiText("Server Muted")}><MicOff size={13} strokeWidth={2} /></span>
          ) : peer.micMuted ? (
            <span className="v-flag" data-tooltip={uiText("Muted")}><MicOff size={13} strokeWidth={2} /></span>
          ) : null}
          {serverDeafened ? (
            <span className="v-flag danger" data-tooltip={uiText("Server Deafened")}><HeadphoneOff size={13} strokeWidth={2} /></span>
          ) : selfDeafened ? (
            <span className="v-flag" data-tooltip={uiText("Deafened")}><HeadphoneOff size={13} strokeWidth={2} /></span>
          ) : null}
          <span className="nav-label">{member?.nickname || peer.name}</span>
          {peer.cameraOn && <Video size={14} aria-label={uiText("Camera on")} />}
          {peer.sharing && <LiveBadge name={peer.name} watching={peer.watching}
            target={{ nodeId: v.nodeId, channelId: currentChannelId, userId: peer.identity, encrypted: v.e2eeActive }}
            onWatch={peer.isLocal ? undefined : enabled => voice.watch(enabled ? peer.identity : null)} />}
          {peer.sharing && peer.viewers.length > 0 && (
            <span
              className="stream-viewers-chip"
              data-tooltip={uiText("Watching: {0}", { 0: peer.viewers.map((w) => w.name).join(", ") })}
              aria-label={uiText("{0} watching: {1}", { 0: peer.viewers.length, 1: peer.viewers.map((w) => w.name).join(", ") })}
            >
              <Eye size={12} strokeWidth={2} />
              <span>{peer.viewers.length}</span>
            </span>
          )}
          {peer.isLocal && <span className="you-tag">{uiText("You")}</span>}
          {!peer.isLocal && localMuted && <span className="v-flag danger" data-tooltip={uiText("Muted for you")}><VolumeX size={13} strokeWidth={2} /></span>}
        </div>
        {!peer.isLocal && (
          <div className="v-tile-vol">
            <button
              type="button"
              className={"v-mute-btn" + (localMuted ? " on" : "")}
              data-tooltip={localMuted ? uiText("Unmute for me") : uiText("Mute for me (local)")}
              aria-label={localMuted ? uiText("Unmute {0} for me", { 0: peer.name }) : uiText("Mute {0} for me", { 0: peer.name })}
              onClick={() => voice.setUserMuted(peer.identity, !localMuted)}
            >
              {localMuted ? <VolumeX size={14} strokeWidth={1.8} /> : <Volume2 size={14} strokeWidth={1.8} />}
            </button>
            <PeerVolume id={peer.identity} name={peer.name} value={localMuted ? 0 : vol} />
          </div>
        )}
      </div>
    </div>
  );
}

export function StreamViewersBadge({ viewers }: { viewers: { identity: string; name: string }[] }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [open]);

  const title = viewers.length
    ? uiText("Watching ({0}): {1}", { 0: viewers.length, 1: viewers.map((v) => v.name).join(", ") })
    : uiText("No viewers yet");

  return (
    <div
      ref={wrapRef}
      className="stream-viewers-wrap"
      onMouseEnter={() => { if (viewers.length) setOpen(true); }}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        className={"stream-viewers-btn" + (viewers.length ? " has-viewers" : "")}
        data-tooltip={title}
        aria-label={title}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <Eye size={13} strokeWidth={2} />
        <span>{viewers.length}</span>
      </button>
      {open && (
        <div className="stream-viewers-pop" role="tooltip">
          <div className="stream-viewers-head">
            {uiText("Watching (")}{viewers.length})
          </div>
          {viewers.length ? (
            <ul className="stream-viewers-list">
              {viewers.map((v) => (
                <li key={v.identity}>{v.name}</li>
              ))}
            </ul>
          ) : (
            <div className="stream-viewers-empty">{uiText("Nobody is watching yet.")}</div>
          )}
        </div>
      )}
    </div>
  );
}

export function VoiceView({
  preview,
  onClosePreview,
  onOpenMenu,
  voiceChannels,
  presence,
  members,
  myPerms,
  onInvite,
  securityButton,
  chatOpen,
  chatUnread = 0,
  onToggleChat,
  onModerate,
  onOpenProfile,
  onOpenSoundboard,
  onOpenMusic,
  onOpenWhisper,
  pickingStream,
  onOpenStreamPicker,
}: {
  voiceChannels: Channel[];
  onOpenMenu: () => void;
  presence: VoiceMember[];
  members: Member[];
  myPerms: number;
  onInvite?: () => void;
  securityButton?: React.ReactNode;
  preview?: { kind: PreviewKind; track: NonNullable<Peer["screen"]> };
  onClosePreview: () => void;
  chatOpen?: boolean;
  chatUnread?: number;
  onToggleChat?: () => void;
  onModerate: (userId: string, body: VoiceModPayload) => void;
  onOpenProfile: (userId: string, username: string, anchor: { x: number; y: number }) => void;
  onOpenSoundboard: () => void;
  onOpenMusic?: () => void;
  onOpenWhisper: () => void;
  pickingStream?: boolean;
  onOpenStreamPicker: () => void;
}) {
  const v = useVoice();
  const [focus, setFocus] = useState<string | null>(null);
  const [channelStatus, setChannelStatus] = useState<VoiceChannelStatusSnapshot | null>(null);
  const [statusDraft, setStatusDraft] = useState("");
  const [editingStatus, setEditingStatus] = useState(false);
  const [streamMenuAnchor, setStreamMenuAnchor] = useState<HTMLElement | null>(null);
  useEffect(() => { if (!v.sharing) setStreamMenuAnchor(null); }, [v.sharing]);
  const watchingId = v.peers.find(p => p.watching)?.identity;
  useEffect(() => setFocus(watchingId ?? null), [watchingId]);

  // V07: Load and subscribe to voice channel status + pre-Watch stream thumbnails.
  useEffect(() => {
    const channelId = v.channel?.id;
    setChannelStatus(null);
    if (!channelId) return;
    let alive = true;
    void fetchVoiceChannelStatus(channelId, v.nodeId).then((snap) => {
      if (alive && snap) {
        setChannelStatus(snap);
        setStatusDraft(snap.status ?? "");
      }
    });
    const unsub = onAnyNode("voice.channel_status", (d, id) => {
      const snap = d as VoiceChannelStatusSnapshot;
      if (id === v.nodeId && snap?.channel_id === channelId) {
        alive = false; // A push supersedes the initial request.
        setChannelStatus(snap);
      }
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [v.channel?.id, v.nodeId]);

  const [expanded, setExpanded] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const selected = v.peers.find(p => p.identity === expanded);
  const expandedCamera = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (expanded && bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [expanded]);
  useEffect(() => setExpanded(null), [watchingId, v.channel?.id]);
  useEffect(() => {
    if (!selected || (expandedCamera.current === selected.identity && !selected.cameraOn)) setExpanded(null);
    expandedCamera.current = selected?.cameraOn ? selected.identity : null;
  }, [selected]);
  useEffect(() => {
    if (!expanded) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector('[role="dialog"], [role="menu"], .thread-pane, .search-bar, .reply-bar')) setExpanded(null);
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [expanded]);
  const screens = v.peers.filter((p) => p.screen);
  const focused = screens.find((p) => p.identity === focus) ?? screens[0];

  if (!v.channel) return null;
  const bitrateKbps = Math.round((v.channel.bitrate ?? 64000) / 1000);

  return (
    <section className="voice-view">
      <header className="view-head">
        <div className="head-title">
          <button type="button" className="ico-btn mobile-only" aria-label={uiText("Menu")} onClick={onOpenMenu}>
            <Menu size={18} />
          </button>
          <Volume2 size={18} strokeWidth={1.8} />
          <h2>{v.channel.name}</h2>
          {v.region && <span className="region-badge">{v.region}{v.audioOnly && uiText(" · Audio only")}</span>}
          <span className="head-meta">
            {v.status === "connecting"
              ? <Spinner size={15} />
              : uiText("{0}{1} connected · {2} kbps", { 0: v.peers.length, 1: v.channel.user_limit ? ` / ${v.channel.user_limit}` : "", 2: bitrateKbps })}
          </span>
          {editingStatus ? (
            <form
              style={{ display: "inline-flex", alignItems: "center", gap: 4, marginInlineStart: 8 }}
              onSubmit={(e) => {
                e.preventDefault();
                if (!v.channel) return;
                void updateVoiceChannelStatus(v.channel.id, { status: statusDraft }, v.nodeId)
                  .then((snap) => {
                    setChannelStatus(snap);
                    setEditingStatus(false);
                  })
                  .catch((err) => {
                    toast(err instanceof Error ? err.message : uiText("Could not update voice status"), "error");
                  });
              }}
            >
              <input
                aria-label={uiText("Voice channel status")}
                value={statusDraft}
                maxLength={120}
                placeholder={uiText("Set voice status…")}
                onChange={(e) => setStatusDraft(e.target.value)}
                style={{
                  fontSize: 12,
                  padding: "2px 8px",
                  borderRadius: 6,
                  border: "1px solid var(--border)",
                  background: "var(--bg-input)",
                  color: "var(--txt)",
                }}
              />
              <Button type="submit" size="sm" variant="primary">{uiText("Save")}</Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setEditingStatus(false)}>{uiText("Cancel")}</Button>
            </form>
          ) : (hasPerm(myPerms, PERM.VOICE_CONNECT) || hasPerm(myPerms, PERM.MANAGE_CHANNELS)) ? (
            <button
              type="button"
              className="link-btn"
              style={{ fontSize: 12, marginInlineStart: 8, color: "var(--mut)" }}
              onClick={() => {
                setStatusDraft(channelStatus?.status ?? "");
                setEditingStatus(true);
              }}
            >
              {channelStatus?.status ? `• ${channelStatus.status}` : uiText("+ Set status")}
            </button>
          ) : channelStatus?.status ? (
            <span style={{ fontSize: 12, marginInlineStart: 8, color: "var(--mut)" }}>
              • {channelStatus.status}
            </span>
          ) : null}
        </div>
        <div className="head-actions">
          {!chatOpen && securityButton}
          {onInvite && (
            <Button size="sm" variant="ghost" icon={<UserPlus size={16} />} onClick={onInvite}
              data-tooltip={uiText("Invite friends to voice")} aria-label={uiText("Invite friends to voice")}>
              {uiText("Invite")}
            </Button>
          )}
          {(v.serverMuted || v.serverDeafened || !v.canSpeak) && (
            <div className="v-enforced-pill">
              <ShieldAlert size={14} strokeWidth={2} />
              <span>
                {v.serverDeafened
                  ? uiText("Server Deafened")
                  : v.serverMuted
                    ? uiText("Server Muted")
                    : uiText("Listen-only")}
              </span>
            </div>
          )}
          <Button
            size="sm"
            variant={v.whispering ? "danger" : "ghost"}
            icon={<Radio size={14} strokeWidth={1.8} />}
            aria-label={v.whispering ? uiText("Stop Whisper") : uiText("Whisper")}
            data-tooltip={uiText("TeamSpeak Whisper Lists")}
            onClick={() => (v.whispering ? void voice.stopWhisper() : onOpenWhisper())}
          >
            {v.whispering ? uiText("Stop Whisper") : uiText("Whisper")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={<AudioLines size={14} strokeWidth={1.8} />}
            aria-label={uiText("Soundboard")}
            data-tooltip={uiText("Server Soundboard")}
            onClick={onOpenSoundboard}
          >
            {uiText("Soundboard")}
          </Button>
          {onOpenMusic && (
            <Button
              size="sm"
              variant="secondary"
              icon={<Music size={14} strokeWidth={1.8} />}
              aria-label={uiText("Music Player")}
              data-tooltip={uiText("Open Interactive Music Player Bot UI")}
              onClick={onOpenMusic}
            >
              {uiText("Music")}
            </Button>
          )}
          <Button
            size="sm"
            loading={v.shareBusy || pickingStream}
            variant={v.sharing ? "primary" : "secondary"}
            data-tooltip={v.sharing ? uiText("Stream settings") : uiText("Stream")}
            aria-label={v.sharing ? uiText("Stream settings") : uiText("Stream")}
            aria-expanded={v.sharing ? !!streamMenuAnchor : undefined}
            icon={<Monitor size={14} strokeWidth={1.8} />}
            disabled={v.status !== "connected" || v.audioOnly || (!v.sharing && !v.canSpeak)}
            onClick={(e) => {
              if (v.sharing) setStreamMenuAnchor((cur) => (cur ? null : e.currentTarget));
              else onOpenStreamPicker();
            }}
          >
            {voice.sharePaused ? uiText("Paused") : v.sharing ? uiText("Streaming") : uiText("Stream")}
          </Button>
          {v.sharing && streamMenuAnchor && (
            <StreamControlsPopover
              anchor={streamMenuAnchor}
              options={voice.getShareOptions()}
              paused={voice.sharePaused} switching={voice.changingSource}
              onPause={paused => voice.setSharePaused(paused)}
              viewerCount={v.peers.find((p) => p.isLocal)?.viewers.length ?? 0}
              onClose={() => setStreamMenuAnchor(null)}
              onChange={(patch) => voice.updateShareOptions(patch)}
              onChangeSource={onOpenStreamPicker}
              onStop={() => voice.toggleShare()}
            />
          )}
          {onToggleChat && (
            <Button
              size="sm"
              variant={chatOpen ? "primary" : "ghost"}
              icon={<MessageSquare size={14} strokeWidth={1.8} />}
              data-tooltip={chatOpen ? uiText("Hide Voice Text Chat") : uiText("Open Voice Text Chat")}
              aria-label={chatOpen ? uiText("Hide Voice Text Chat") : uiText("Open Voice Text Chat")}
              onClick={onToggleChat}
            >
              {uiText("Chat")}{!chatOpen && chatUnread > 0 ? ` (${chatUnread > 99 ? "99+" : chatUnread})` : ""}
            </Button>
          )}
        </div>
      </header>

      {preview ? <ExpandedPreview {...preview} onClose={onClosePreview} /> : (
      <div ref={bodyRef} className="voice-body">
        {v.incomingWhisper && (
          <div className="voice-live-banner whisper">
            <Radio size={15} strokeWidth={2} />
            <span>{uiText("Incoming whisper from")} <b>{v.incomingWhisper.fromUsername}</b></span>
          </div>
        )}
        {v.lastSound && (
          <div className="voice-live-banner sound">
            <span>{v.lastSound.emoji}</span>
            <span><b>{v.lastSound.byUsername}</b> {uiText("played")} <b>{v.lastSound.name}</b></span>
          </div>
        )}
        {watchingId && !screens.some(p => p.identity === watchingId) && <div className="strip">
          <Spinner size={16} /><span>{uiText("Connecting to stream")}</span>
          <Button size="sm" variant="secondary" onClick={() => voice.watch(null)}>{uiText("Cancel")}</Button>
        </div>}
        {!selected && focused?.screen && (
          <div className="stage" data-local-share={focused.isLocal ? "true" : "false"}>
            {focused.isLocal && voice.sharePaused ? (
              <div className="stage-paused">
                <Pause size={28} />
                <strong>{voice.changingSource ? uiText("Switching source…") : uiText("Screen sharing paused")}</strong>
                <Button size="sm" disabled={voice.changingSource} onClick={() => voice.setSharePaused(false)}>{uiText("Resume stream")}</Button>
              </div>
            ) : <ScreenShareView key={focused.identity} track={focused.screen}>
              <div className="stage-label">
                <Monitor size={14} strokeWidth={1.8} />
                <span>{focused.name}{uiText("'s screen")}</span>
                <StreamViewersBadge viewers={focused.viewers} />
                {focused.isLocal && <Button size="sm" variant="secondary" onClick={() => voice.setSharePaused(true)}>{uiText("Pause")}</Button>}
                {focused.watching && <Button size="sm" variant="secondary" onClick={() => voice.watch(null)}>{uiText("Stop watching")}</Button>}
              </div>
            </ScreenShareView>}
          </div>
        )}
        {!selected && screens.length > 1 && (
          <div className="strip">
            {screens.map((p) => (
              <Button key={p.identity} size="sm" variant={p === focused ? "primary" : "secondary"} onClick={() => setFocus(p.identity)}>
                {p.name}{uiText("'s screen")}
              </Button>
            ))}
          </div>
        )}
        <div className={"v-grid" + (selected ? " expanded" : focused ? " compact" : "")}>
          {v.peers.map((p) => (
            <PeerTile
              key={p.identity}
              enlarged={selected === p}
              onExpand={() => setExpanded(selected === p ? null : p.identity)}
              peer={p}
              member={members.find((m) => m.id === p.identity)}
              vstate={presence.find((x) => x.user_id === p.identity)}
              thumbnail={v.e2eeActive ? undefined : channelStatus?.thumbnails?.[p.identity]?.data_url}
              voiceChannels={voiceChannels}
              currentChannelId={v.channel!.id}
              myPerms={myPerms}
              onModerate={onModerate}
              onOpenProfile={onOpenProfile}
            />
          ))}
        </div>
      </div>
      )}
    </section>
  );
}
