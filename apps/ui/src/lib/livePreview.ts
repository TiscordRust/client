import { useEffect, useRef, useState } from "react";
import { onAnyNode } from "./events";
import {
  captureVideoThumbnail, fetchVoiceChannelStatus, isSafeThumbnailDataUrl,
  updateVoiceChannelStatus, type VoiceChannelStatusSnapshot,
} from "./streamWatch";
import type { VoiceSnapshot } from "./voice";

const INTERVAL = 12_000;
const MAX_AGE = 30_000;

export interface LiveTarget {
  nodeId: string | null;
  channelId: string;
  userId: string;
  encrypted?: boolean;
}

// One in-flight snapshot per room, even when moving between two live members.
const requests = new Map<string, ReturnType<typeof fetchVoiceChannelStatus>>();
function snapshot(nodeId: string, channelId: string) {
  const key = JSON.stringify([nodeId, channelId]);
  let pending = requests.get(key);
  if (!pending) {
    pending = fetchVoiceChannelStatus(channelId, nodeId).finally(() => requests.delete(key));
    requests.set(key, pending);
  }
  return pending;
}

export function useLiveThumbnail({ nodeId, channelId, userId, encrypted }: LiveTarget, open: boolean) {
  const [image, setImage] = useState<string>();
  const [loading, setLoading] = useState(false);
  const expiry = useRef<number | undefined>(undefined);
  const revision = useRef(0);
  const lastUpdate = useRef(0);

  // The badge is keyed by source. Keep just its latest still while the row exists.
  function receive(status: VoiceChannelStatusSnapshot) {
    if (status.channel_id !== channelId) return;
    revision.current++;
    lastUpdate.current = Date.now();
    const entry = status.thumbnails?.[userId];
    const remaining = Math.min(MAX_AGE, (entry?.updated_at ?? 0) * 1000 + MAX_AGE - Date.now());
    window.clearTimeout(expiry.current);
    setLoading(false);
    if (remaining > 0 && isSafeThumbnailDataUrl(entry?.data_url)) {
      setImage(entry.data_url);
      expiry.current = window.setTimeout(() => setImage(undefined), remaining);
    } else {
      setImage(undefined);
    }
  }

  useEffect(() => {
    if (!nodeId || encrypted) return;
    const unsubscribe = onAnyNode("voice.channel_status", (status, id) => {
      if (id === nodeId) receive(status);
    });
    return () => {
      window.clearTimeout(expiry.current);
      unsubscribe();
    };
  }, [nodeId, channelId, userId, encrypted]);

  useEffect(() => {
    if (!open || !nodeId || encrypted) return;
    let active = true;
    const refresh = () => {
      const elapsed = Date.now() - lastUpdate.current;
      if (elapsed < INTERVAL) return;
      if (!lastUpdate.current) setLoading(true);
      const before = revision.current;
      void snapshot(nodeId, channelId).then(status => {
        if (!active || revision.current !== before) return;
        setLoading(false);
        if (status) receive(status);
      });
    };
    refresh();
    const timeout = window.setTimeout(() => setLoading(false), 900);
    const timer = window.setInterval(refresh, INTERVAL);
    return () => {
      active = false;
      window.clearTimeout(timeout);
      window.clearInterval(timer);
    };
  }, [open, nodeId, channelId, userId, encrypted]);
  return { image: encrypted ? undefined : image, loading };
}

// Use the local share track directly so switching to text chat doesn't stop previews.
export function useStreamThumbnailPublisher(v: VoiceSnapshot, paused: boolean) {
  const channelId = v.channel?.id;
  const { sharing, e2eeActive, nodeId } = v;
  const screen = v.peers.find(p => p.isLocal)?.screen;
  const track = screen && "mediaStreamTrack" in screen ? screen.mediaStreamTrack as MediaStreamTrack : screen;
  const queue = useRef(Promise.resolve());

  useEffect(() => {
    if (!channelId || !nodeId || !sharing || paused || e2eeActive || !track) return;
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    let active = true;
    let pending = false;
    const publish = () => {
      if (!active || pending || !track?.enabled || track.readyState !== "live" || track.muted) return;
      pending = true;
      queue.current = queue.current.then(async () => {
        if (!active || !track.enabled || track.readyState !== "live" || track.muted) return;
        const thumbnail = captureVideoThumbnail(video);
        if (thumbnail) await updateVoiceChannelStatus(channelId, { thumbnail }, nodeId);
      }).catch(() => {}).finally(() => { pending = false; });
    };
    video.onloadeddata = publish;
    video.srcObject = new MediaStream([track]);
    void video.play().catch(() => {});
    const timer = window.setInterval(publish, INTERVAL);
    return () => {
      active = false;
      window.clearInterval(timer);
      video.onloadeddata = null;
      video.pause();
      video.srcObject = null;
      // Clear after any in-flight PUT and before the next source's first frame.
      queue.current = queue.current.then(async () => {
        await updateVoiceChannelStatus(channelId, { clear_thumbnail: true }, nodeId);
      }).catch(() => {});
    };
  }, [channelId, nodeId, sharing, paused, e2eeActive, track]);
}
