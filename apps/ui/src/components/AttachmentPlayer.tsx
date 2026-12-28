import { Maximize, Minimize, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { t } from "../lib/i18n";
import { toast } from "../lib/toast";

const clock = (s: number) => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");

// Use the same transport for an audio draft and an opened video attachment.
export function AttachmentPlayer({ src, video = false }: { src: string; video?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const media = useRef<HTMLMediaElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [volume, setVolume] = useState(1);
  const lastVolume = useRef(1);
  const [full, setFull] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!video) return;
    const sync = () => setFull(document.fullscreenElement === box.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, [video]);

  function toggle() {
    const el = media.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => toast(t("Cannot play this file"), "error"));
    else el.pause();
  }
  async function fullscreen() {
    try {
      if (full) await document.exitFullscreen();
      else await box.current?.requestFullscreen();
    } catch { toast(t("Fullscreen unavailable"), "error"); }
  }
  const props = {
    src, preload: "metadata",
    ref: (el: HTMLMediaElement | null) => { media.current = el; },
    onPlay: () => setPlaying(true),
    onPause: () => setPlaying(false),
    onError: () => setFailed(true),
    onTimeUpdate: () => setTime(media.current?.currentTime ?? 0),
    onDurationChange: () => {
      const d = media.current?.duration;
      if (d && Number.isFinite(d)) setDuration(d);
    },
  };
  const playLabel = t(playing ? "Pause" : "Play");
  const expandLabel = t(full ? "Exit fullscreen" : "Fullscreen");
  return <div ref={box} className={video ? "attachment-player video-player" : "attachment-player audio-draft"}>
    {video ? <video {...props} playsInline onClick={toggle} /> : <audio {...props} />}
    {failed ? <span role="alert">{t("Cannot play this file")}</span> :
      <div className="transport" dir="ltr">
        <button type="button" onClick={toggle} aria-label={playLabel} data-tooltip={playLabel}>
          {playing ? <Pause size={16}/> : <Play size={16}/>}
        </button>
        <input type="range" className="ui-slider" step="any" min={0} max={duration || 1}
          aria-label={t("Seek")} disabled={!duration} value={time}
          style={{ "--pct": (duration ? time / duration * 100 : 0) + "%" } as React.CSSProperties}
          onChange={e => { if (media.current) media.current.currentTime = e.currentTarget.valueAsNumber; }} />
        <small>{clock(time)}{video && duration > 0 && " / " + clock(duration)}</small>
        {video && <>
          <button type="button" data-tooltip={t("Playback speed")} aria-label={t("Playback speed")}
            onClick={() => {
              const next = speed >= 2 ? 0.5 : speed + 0.25;
              if (media.current) media.current.playbackRate = next;
              setSpeed(next);
            }}>{speed}×</button>
          <button type="button" aria-label={t(volume ? "Mute audio" : "Unmute audio")}
            onClick={() => {
              if (volume) lastVolume.current = volume;
              const next = volume ? 0 : lastVolume.current;
              if (media.current) media.current.volume = next;
              setVolume(next);
            }}>{volume ? <Volume2 size={16}/> : <VolumeX size={16}/>}</button>
          <input type="range" className="ui-slider player-volume" min={0} max={1} step={0.01} value={volume} aria-valuetext={Math.round(volume * 100) + "%"}
            aria-label={t("Audio volume")} style={{ "--pct": volume * 100 + "%" } as React.CSSProperties}
            onChange={e => {
              if (volume) lastVolume.current = volume;
              if (media.current) media.current.volume = e.target.valueAsNumber;
              setVolume(e.target.valueAsNumber);
            }}/>
          <button type="button" onClick={fullscreen} aria-label={expandLabel} data-tooltip={expandLabel}>
            {full ? <Minimize size={16}/> : <Maximize size={16}/>}
          </button>
        </>}
      </div>}
  </div>;
}
