import { t as uiText } from "../lib/i18n";
import { t as translate } from "../lib/i18n";
import {
  HeadphoneOff,
  Headphones,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Monitor,
  Pause,
  Phone,
  PhoneIncoming,
  PhoneOff,
  Video,
} from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";

import { ExpandedPreview, SelfPreview, type PreviewKind } from "./SelfPreview";
import { formatElapsed } from "../lib/activity";
import { callEngine, useCall } from "../lib/call";
import { toast } from "../lib/toast";
import { LiveBadge } from "./LiveBadge";
import { NetworkStatus } from "./NetworkStatus";
import { StreamPickerModal } from "./VoiceExtras";
import { CameraControlsPopover, StreamControlsPopover } from "./MediaPopovers";
import { Avatar } from "./Avatar";
import { TrackView } from "./TrackView";
import { ScreenShareView } from "./ScreenShareView";
import { PeerVolume } from "./PeerVolume";
import { useUserVolume, voice } from "../lib/voice";
import { Button, Spinner } from "./ui";

const stopCamera = async () => { if (callEngine.getSnapshot().active?.cameraOn) await callEngine.toggleCamera(); };
const stopShare = async () => { if (callEngine.getSnapshot().active?.sharing) await callEngine.toggleShare(); };

export function CallLayer() {
  const c = useCall();
  const [picker, setPicker] = useState(false);
  const [camMenuAnchor, setCamMenuAnchor] = useState<HTMLElement | null>(null);
  const [streamMenuAnchor, setStreamMenuAnchor] = useState<HTMLElement | null>(null);
  useEffect(() => { setPicker(false); setCamMenuAnchor(null); setStreamMenuAnchor(null); }, [c.active?.id, c.active?.sharing]);
  useEffect(() => { if (!c.active?.cameraOn) setCamMenuAnchor(null); }, [c.active?.cameraOn]);
  useEffect(() => { if (!c.active?.sharing) setStreamMenuAnchor(null); }, [c.active?.sharing]);
  const [, setTick] = useState(0);
  const volume = useUserVolume(c.active?.peerId ?? "");
  const localMuted = useSyncExternalStore(voice.subscribe, () => voice.isUserMuted(c.active?.peerId ?? ""));
  const [expanded, setExpanded] = useState(false);
  useEffect(() => setExpanded(false), [c.active?.id, c.active?.minimized]);

  useEffect(() => {
    if (c.notice) {
      toast(c.notice);
      callEngine.dismissNotice();
    }
  }, [c.notice]);

  useEffect(() => {
    if (!c.active) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [c.active?.id]);

  const [previewKind, setPreviewKind] = useState<PreviewKind | null>(null);
  const localTrack = previewKind === "camera" ? c.active?.localVideo : c.active?.localScreen;
  useEffect(() => {
    if (!localTrack || c.active?.minimized) setPreviewKind(null);
  }, [localTrack, c.active?.minimized]);
  const selfPreview = c.active && <SelfPreview camera={c.active.localVideo} screen={c.active.localScreen}
    cameraBusy={c.active.cameraBusy} shareBusy={c.active.shareBusy} viewers={c.active.myViewers} cameraViewers={c.active.cameraViewers}
    inCall={!c.active.minimized} stopCamera={stopCamera} stopShare={stopShare}
    onOpen={kind => { callEngine.setMinimized(false); setPreviewKind(kind); }}
    onSettings={(kind, anchor) => kind === "camera" ? setCamMenuAnchor(anchor) : setStreamMenuAnchor(anchor)} />;

  const elapsed = c.active ? formatElapsed(c.active.startedAt) : "";

  return (
    <>
      {/* Incoming Call Banner */}
      {c.incoming && (
        <div className="call-ring-card" role="alertdialog" aria-label={uiText("Incoming call from {0}", { 0: c.incoming.from })}>
          <div className="call-ring-head">
            <Avatar
              name={c.incoming.from}
              userId={c.incoming.from_id}
              avatarUpdatedAt={c.incoming.from_avatar_updated_at}
              size={48}
              online
            />
            <div className="call-ring-meta">
              <b>{c.incoming.from}</b>
              <small>
                <PhoneIncoming size={12} strokeWidth={2} />
                <span>{c.incoming.video ? uiText("Incoming video call…") : uiText("Incoming voice call…")}</span>
              </small>
            </div>
          </div>
          <div className="call-ring-actions">
            <Button size="sm" variant="danger" icon={<PhoneOff size={15} strokeWidth={2} />} onClick={() => callEngine.respond(false)}>
              {uiText("Decline")}
            </Button>
            <Button size="sm" variant="primary" icon={<Phone size={15} strokeWidth={2} />} onClick={() => callEngine.respond(true)}>
              {uiText("Accept")}
            </Button>
          </div>
        </div>
      )}

      {/* Outgoing Ringing Pill */}
      {c.outgoing && (
        <div className="remote-pill" role="status">
          <Avatar
            name={c.outgoing.peerName}
            userId={c.outgoing.peerId}
            avatarUpdatedAt={c.outgoing.peerAvatarUpdatedAt}
            size={24}
          />
          <span>
            <Spinner size={13} /> {uiText("Calling")} <b>{c.outgoing.peerName}</b>…
          </span>
          <Button size="sm" variant="danger" icon={<PhoneOff size={14} strokeWidth={2} />} onClick={() => callEngine.cancelOutgoing()}>
            {uiText("Cancel")}
          </Button>
        </div>
      )}

      {c.active?.cameraOn && camMenuAnchor && (
        <CameraControlsPopover
          anchor={camMenuAnchor}
          onClose={() => setCamMenuAnchor(null)}
          onChange={(patch) => callEngine.applyCameraSettings(patch)}
          onStop={() => callEngine.toggleCamera()}
        />
      )}
      {c.active?.sharing && streamMenuAnchor && (
        <StreamControlsPopover
          anchor={streamMenuAnchor}
          options={callEngine.getShareOptions()}
          paused={callEngine.sharePaused} switching={callEngine.changingSource}
          onPause={paused => callEngine.setSharePaused(paused)}
          viewerCount={c.active.myViewers.length}
          onClose={() => setStreamMenuAnchor(null)}
          onChange={(patch) => callEngine.updateShareOptions(patch)}
          onChangeSource={() => { callEngine.setMinimized(false); setPicker(true); }}
          onStop={() => callEngine.toggleShare()}
        />
      )}
      {c.active?.minimized && selfPreview}
      {/* Active Call — Compact Floating Bar (Minimized) */}
      {c.active && c.active.minimized && (
        <div className="call-mini-bar" role="region" aria-label={uiText("Active call with {0}", { 0: c.active.peerName })}>
          <Avatar
            name={c.active.peerName}
            userId={c.active.peerId}
            avatarUpdatedAt={c.active.peerAvatarUpdatedAt}
            size={28}
            speaking={c.active.remoteSpeaking}
          />
          <div className="call-mini-meta">
            <b>{c.active.peerName}</b>
            <small>{c.reconnecting ? uiText("Reconnecting…") : elapsed}</small>
          </div>
          <button
            type="button"
            className={"ico-btn" + (c.active.muted ? " danger" : "")}
            data-tooltip={c.active.muted ? uiText("Unmute") : uiText("Mute")}
            aria-label={c.active.muted ? uiText("Unmute") : uiText("Mute")}
            onClick={() => void callEngine.toggleMute()}
          >
            {c.active.muted ? <MicOff size={15} strokeWidth={1.8} /> : <Mic size={15} strokeWidth={1.8} />}
          </button>
          <button
            type="button"
            className="ico-btn"
            data-tooltip={uiText("Expand call")}
            aria-label={uiText("Expand call")}
            onClick={() => callEngine.setMinimized(false)}
          >
            <Maximize2 size={15} strokeWidth={1.8} />
          </button>
          <Button
            size="sm"
            variant="danger"
            icon={<PhoneOff size={14} strokeWidth={2} />}
            aria-label={uiText("End call")}
            onClick={() => callEngine.end()}
          />
        </div>
      )}

      {/* Active Call — Full Overlay */}
      {c.active && !c.active.minimized && (
        <div className="call-overlay" role="dialog" aria-label={uiText("Call with {0}", { 0: c.active.peerName })}>
          <StreamPickerModal open={picker} changing={c.active.sharing} onClose={() => setPicker(false)} onStart={opts => void callEngine.toggleShare(opts)} />
          <div className={"call-card" + (expanded ? " expanded" : "")}>
            <div className="call-top">
              <div className="call-top-title">
                <NetworkStatus nodeId={c.active.nodeId} room={callEngine.getRoom()} />
                {c.active.connecting && <span role="status" aria-label={uiText("Connecting")}><Spinner size={14} /></span>}
                <b>{c.active.peerName}</b>
                {c.active.remoteVideo && <Video size={14} aria-label={uiText("Camera on")} />}
                {c.active.remoteSharing && <LiveBadge name={c.active.peerName} watching={c.active.watching} onWatch={enabled => callEngine.watch(enabled)} />}
                {callEngine.sharePaused && <span className="media-pop-badge">{uiText("Stream paused")}</span>}
                {c.active.sharing && c.active.myViewers.length > 0 && (
                  <span className="stream-viewers-chip" data-tooltip={uiText("Watching: {0}", { 0: c.active.myViewers.join(", ") })}>
                    {c.active.myViewers.length} {uiText("watching")}
                  </span>
                )}
                <span className="head-meta">{elapsed}</span>
              </div>
              <button type="button" className="ui-close" aria-label={expanded ? uiText("Restore call size") : uiText("Enlarge call")}
                data-tooltip={expanded ? uiText("Restore call size") : uiText("Enlarge call")} onClick={() => setExpanded(!expanded)}>
                {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
              </button>
              <button
                type="button"
                className="ui-close"
                data-tooltip={uiText("Minimize call")}
                aria-label={uiText("Minimize call")}
                onClick={() => callEngine.setMinimized(true)}
              >
                <Minimize2 size={16} strokeWidth={1.8} />
              </button>
            </div>

            {c.reconnecting && (
              <div className="call-reconnect-banner" role="status" aria-live="polite">
                {translate("chat.reconnecting")}
              </div>
            )}

            <div className="call-stage">
              {previewKind && localTrack ? (
                <ExpandedPreview kind={previewKind} track={localTrack} onClose={() => setPreviewKind(null)} />
              ) : c.active.remoteScreen ? (
                <ScreenShareView key={c.active.id} track={c.active.remoteScreen} />
              ) : c.active.remoteVideo ? (
                <TrackView track={c.active.remoteVideo} className="call-video" />
              ) : (
                <div className="call-avatar-center">
                  <Avatar
                    name={c.active.peerName}
                    userId={c.active.peerId}
                    avatarUpdatedAt={c.active.peerAvatarUpdatedAt}
                    size={96}
                    speaking={c.active.remoteSpeaking}
                  />
                  <h3>{c.active.peerName}</h3>
                  <small>
                    {c.active.watching && !c.active.remoteScreen
                      ? <><Spinner size={14} /> {uiText("Connecting to stream")}</>
                      : c.active.connecting ? uiText("Connecting")
                      : c.active.remoteSpeaking
                        ? uiText("Speaking…")
                        : uiText("Connected")}
                  </small>
                </div>
              )}

              {!(previewKind && localTrack) && selfPreview}
            </div>

            <div className="call-controls">
              <PeerVolume id={c.active.peerId} name={c.active.peerName}
                value={localMuted ? 0 : volume} />
              <Button
                variant={c.active.muted ? "danger" : "secondary"}
                icon={c.active.muted ? <MicOff size={17} strokeWidth={1.8} /> : <Mic size={17} strokeWidth={1.8} />}
                aria-label={c.active.muted ? uiText("Unmute") : uiText("Mute")}
                data-tooltip={c.active.muted ? uiText("Unmute") : uiText("Mute")}
                onClick={() => callEngine.toggleMute()}
              />
              <Button
                variant={c.active.deafened ? "danger" : "secondary"}
                icon={c.active.deafened ? <HeadphoneOff size={17} strokeWidth={1.8} /> : <Headphones size={17} strokeWidth={1.8} />}
                aria-label={c.active.deafened ? uiText("Undeafen") : uiText("Deafen")}
                data-tooltip={c.active.deafened ? uiText("Undeafen") : uiText("Deafen")}
                onClick={() => callEngine.toggleDeafen()}
              />
              <Button
                disabled={c.active.connecting}
                loading={c.active.cameraBusy}
                variant={c.active.cameraOn ? "primary" : "secondary"}
                icon={<Video size={17} strokeWidth={1.8} />}
                aria-label={c.active.cameraOn ? uiText("Camera settings") : uiText("Turn on camera")}
                data-tooltip={c.active.cameraOn ? uiText("Camera settings") : uiText("Turn on camera")}
                aria-expanded={c.active.cameraOn ? !!camMenuAnchor : undefined}
                onClick={(e) => {
                  if (c.active?.cameraOn) setCamMenuAnchor((cur) => (cur ? null : e.currentTarget));
                  else void callEngine.toggleCamera();
                }}
              />
              <Button
                disabled={c.active.connecting}
                loading={c.active.shareBusy || picker}
                variant={c.active.sharing ? "primary" : "secondary"}
                icon={callEngine.sharePaused ? <Pause size={17} /> : <Monitor size={17} strokeWidth={1.8} />}
                aria-label={c.active.sharing ? uiText("Stream settings") : uiText("Share screen")}
                data-tooltip={c.active.sharing ? uiText("Stream settings") : uiText("Share screen")}
                aria-expanded={c.active.sharing ? !!streamMenuAnchor : undefined}
                onClick={(e) => {
                  if (c.active?.sharing) setStreamMenuAnchor((cur) => (cur ? null : e.currentTarget));
                  else setPicker(true);
                }}
              />
              <Button
                variant="danger"
                icon={<PhoneOff size={17} strokeWidth={2} />}
                aria-label={uiText("Hang up")}
                data-tooltip={uiText("Hang up")}
                onClick={() => callEngine.end()}
              >
                {uiText("End Call")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
