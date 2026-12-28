import { t as uiText } from "../lib/i18n";
import { ActionButton } from "./ui";
import { Check, Download, Mic, Music, Pause, Play, Square, Trash2, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { mp3Cover } from "../lib/mp3Cover";
import { getSettings } from "../lib/settings";
import { toast } from "../lib/toast";

function time(seconds: number) {
  return Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
}

export function ChatAudio({ url, name, size, download }: {
  url: string; name: string; size: string; download: () => void;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [position, setPosition] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const volumeButton = useRef<HTMLButtonElement>(null);
  const volumeRange = useRef<HTMLInputElement>(null);
  const level = muted ? 0 : Math.round(volume * 100);
  function changeLevel(percent: number) {
    audio.current!.muted = false;
    audio.current!.volume = percent / 100;
    setVolume(percent / 100);
    setMuted(false);
  }
  useEffect(() => {
    if (adjusting) volumeRange.current?.focus({ preventScroll: true });
  }, [adjusting]);
  const [cover, setCover] = useState("");
  const message = /^voice-\d+\.(webm|ogg|mp4)$/i.test(name);
  useEffect(() => {
    if (!/\.mp3$/i.test(name)) return;
    let art = "";
    const abort = new AbortController();
    fetch(url, { signal: abort.signal, headers: { Range: "bytes=0-5242879" } })
      .then(r => r.arrayBuffer()).then(buffer => {
        if (abort.signal.aborted) return;
        const picture = mp3Cover(new Uint8Array(buffer));
        if (picture) {
          art = URL.createObjectURL(picture);
          setCover(art);
        }
      }).catch(() => {});
    return () => { abort.abort(); if (art) URL.revokeObjectURL(art); };
  }, [name, url]);

  return <div className="att-audio-card">
    <audio ref={audio} src={url} preload="metadata"
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
      onDurationChange={e => {
        const d = e.currentTarget.duration;
        if (Number.isFinite(d)) setDuration(d);
      }}
      onTimeUpdate={e => setPosition(e.currentTarget.currentTime)}
      onEnded={e => { if (!duration) setDuration(e.currentTarget.currentTime); }}
    />
    <div className="audio-art">{cover ? <img src={cover} alt="" /> : message ? <Mic /> : <Music />}</div>
    <div className="audio-details">
      <b dir="auto" data-tooltip={name}>{message ? uiText("Voice message") : name.replace(/\.[^.]+$/, "")}</b>
      <small>{time(position)} / {duration ? time(duration) : "–:––"} · {size}</small>
    </div>
    <button type="button" aria-label={uiText("Download audio")} onClick={download}><Download size={16} /></button>
    <button type="button" className="audio-play" aria-label={playing ? uiText("Pause") : uiText("Play")}
      onClick={() => playing ? audio.current?.pause() : void audio.current?.play().catch(() => toast(uiText("Cannot play this audio"), "error"))}>
      {playing ? <Pause size={17} /> : <Play size={17} fill="currentColor" />}
    </button>
    <div className="audio-track" onBlur={e => {
      if (!e.currentTarget.contains(e.relatedTarget)) setAdjusting(false);
    }} onKeyDown={e => {
      if (adjusting && e.key === "Escape") {
        e.stopPropagation();
        setAdjusting(false);
        volumeButton.current?.focus();
      }
    }}>
      {adjusting ? <>
        <button type="button" aria-label={muted || !volume ? uiText("Unmute audio") : uiText("Mute audio")}
          onClick={() => {
            if (!volume) { setVolume(1); audio.current!.volume = 1; }
            const next = !muted && volume > 0;
            audio.current!.muted = next;
            setMuted(next);
          }}>
          {muted || !volume ? <VolumeX size={16} /> : <Volume2 size={16} />}
        </button>
        <input ref={volumeRange} type="range" className="ui-slider" min={0} max={100}
          value={level} aria-label={uiText("Audio volume")} aria-valuetext={level + "%"}
          style={{ "--pct": level + "%" } as React.CSSProperties}
          onChange={e => changeLevel(e.currentTarget.valueAsNumber)}
          onDoubleClick={() => changeLevel(100)} />
        <output dir="ltr">{level}%</output>
      </> : (
        <input type="range" min={0} max={duration || position || 1} step="any" value={position}
          aria-label={uiText("Seek")} className="ui-slider" disabled={!duration}
          style={{ "--pct": (duration ? position / duration * 100 : 0) + "%" } as React.CSSProperties}
          onChange={e => { audio.current!.currentTime = e.currentTarget.valueAsNumber; }} />
      )}
      <button type="button" ref={volumeButton} aria-label={adjusting ? uiText("Done") : uiText("Audio volume")} aria-expanded={adjusting}
        data-tooltip={adjusting ? uiText("Done") : uiText("Audio volume")}
        onClick={() => setAdjusting(open => !open)}>
        {adjusting ? <Check size={16} /> : !level ? <VolumeX size={16} /> : <Volume2 size={16} />}
      </button>
    </div>
  </div>;
}

export function VoiceRecorder({ onFile, disabled }: { onFile: (file: File) => void; disabled: boolean }) {
  const current = useRef<MediaRecorder | null>(null);
  const [state, setState] = useState<"idle" | "starting" | "recording">("idle");
  const [elapsed, setElapsed] = useState(0);
  const live = useRef(false);
  function release() {
    const recorder = current.current;
    current.current = null;
    if (recorder?.state === "recording") recorder.stop();
    recorder?.stream.getTracks().forEach(t => t.stop());
  }
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; release(); };
  }, []);
  useEffect(() => {
    if (state !== "recording") return;
    const start = Date.now();
    const timer = setInterval(() => setElapsed((Date.now() - start) / 1000), 250);
    return () => clearInterval(timer);
  }, [state]);

  async function record() {
    setState("starting");
    let stream: MediaStream | undefined;
    try {
      const mime = ["audio/webm", "audio/ogg", "audio/mp4"].find(m => MediaRecorder.isTypeSupported(m));
      if (!mime) throw new Error(uiText("Audio recording is unavailable"));
      const deviceId = getSettings().inputDeviceId;
      stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { deviceId } : true });
      if (!live.current) { stream.getTracks().forEach(t => t.stop()); return; }
      const recorder = new MediaRecorder(stream, { mimeType: mime });
      current.current = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      recorder.onstop = () => {
        if (current.current !== recorder) return;
        release();
        setState("idle");
        if (chunks.length) onFile(new File(chunks, "voice-" + Date.now() + "." + mime.split("/")[1], { type: mime }));
        else toast(uiText("No audio recorded"), "error");
      };
      recorder.onerror = () => {
        release(); setState("idle"); toast(uiText("Recording failed"), "error");
      };
      recorder.start();
      setElapsed(0);
      setState("recording");
    } catch (e) {
      stream?.getTracks().forEach(t => t.stop());
      if (live.current) {
        setState("idle");
        toast(e instanceof Error ? e.message : uiText("Cannot access microphone"), "error");
      }
    }
  }

  return state === "recording" ? <div className="voice-recording">
    <button type="button" aria-label={uiText("Discard recording")} onClick={() => { release(); setState("idle"); }}><Trash2 size={16} /></button>
    <span>{time(elapsed)}</span>
    <button type="button" aria-label={uiText("Stop and preview")} data-tooltip={uiText("Stop and preview")} onClick={() => current.current?.stop()}><Square size={15} fill="currentColor" /></button>
  </div> : <ActionButton type="button" className="ico-btn" data-tooltip={uiText("Record voice message")} aria-label={uiText("Record voice message")}
    disabled={disabled || state === "starting"} onClick={() => record()}><Mic size={17} /></ActionButton>;
}
