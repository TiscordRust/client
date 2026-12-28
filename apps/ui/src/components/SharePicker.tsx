import { t as uiText } from "../lib/i18n";
import { AppWindow, Check, Monitor, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { ShareDisplay } from "../lib/nativeScreen";
import type { StreamShareOptions } from "../lib/streams";
import { type PreviewLayout, useWindowPreviews } from "../lib/windowPreviews";
import { Button, Modal, Segmented, Switch } from "./ui";

const STREAM_PREF_KEY = "tiscord.stream.prefs";

function loadStreamPref(): StreamShareOptions {
  try {
    const raw = localStorage.getItem(STREAM_PREF_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<StreamShareOptions>;
      return {
        resolution: p.resolution === "720p" || p.resolution === "source" || p.resolution === "4k" ? p.resolution : "1080p",
        fps: p.fps === 5 || p.fps === 15 || p.fps === 60 ? p.fps : 30,
        audio: p.audio !== false,
        suppressLocalAudioPlayback: true,
      };
    }
  } catch {
    /* ignore */
  }
  return { resolution: "1080p", fps: 30, audio: true, suppressLocalAudioPlayback: true };
}

export interface PickerProps {
  changing?: boolean;
  onClose: () => void;
  onStart: (options: StreamShareOptions) => void;
  loadSources?: (refresh: boolean) => Promise<ShareDisplay[]>;
  previews?: PreviewLayout;
  monitorOnly?: boolean;
  dedicated?: boolean;
  error?: string;
}

export function SharePicker({ changing, onClose, onStart, loadSources, previews, monitorOnly, dedicated, error }: PickerProps) {
  const [opts, setOpts] = useState(loadStreamPref);
  const [apps, setApps] = useState(!monitorOnly);
  const [items, setItems] = useState<ShareDisplay[]>([]);
  const [selection, select] = useState<string>();
  const [nativeAudio, setNativeAudio] = useState(false);
  const [revision, refresh] = useState(0);
  const [loading, setLoading] = useState(!!loadSources);
  const [failed, setFailed] = useState(false);
  const sources = useMemo(() => loadSources ? items.filter(d => d.id.startsWith("window:") === apps) : [], [items, apps, loadSources]);
  const grid = useWindowPreviews(sources, previews);
  const chosen = sources.find(item => item.id === selection);
  const system = !monitorOnly && (apps || !dedicated);
  const useSystem = system && (selection === "" || !sources.length);
  const Icon = apps ? AppWindow : Monitor;

  function choose(id?: string) {
    select(id);
    setNativeAudio(false);
  }

  useEffect(() => {
    if (!loadSources) { setLoading(false); return; }
    let active = true;
    setLoading(true);
    setFailed(false);
    setItems([]);
    choose();
    void loadSources(revision > 0).then(list => {
      if (!active) return;
      setItems(list);
      if (!revision && list.length && !list.some(d => d.id.startsWith("window:"))) setApps(false);
    }).catch(() => { if (active) setFailed(true); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [loadSources, revision]);

  const audio = chosen ? chosen.audio && nativeAudio : opts.audio;
  function go() {
    if (loading || (!chosen && !useSystem)) return;
    const { resolution, fps } = opts;
    try { localStorage.setItem(STREAM_PREF_KEY, JSON.stringify({ resolution, fps, audio: opts.audio })); } catch { /* optional */ }
    onStart({ ...opts, audio, displaySurface: apps ? "window" : "monitor", ...(chosen && { display: chosen.id }) });
  }

  return (
    <Modal open onClose={onClose} title={changing ? uiText("Change app or screen") : uiText("Share your screen")} size="md">
      <div className="modal-stack share-picker">
        {changing && <div className="share-notice" role="status">{uiText("Video and shared audio are paused. Cancel keeps them paused.")}</div>}
        <div className="share-tabs">
          {!monitorOnly && <button type="button" aria-pressed={apps} onClick={() => { if (!apps) { choose(); setApps(true); } }}>
            <AppWindow size={17} />{uiText("Applications")}
            {items.some(d => d.id.startsWith("window:")) && <small className="share-count" aria-hidden="true">{items.filter(d => d.id.startsWith("window:")).length}</small>}
          </button>}
          <button type="button" aria-pressed={!apps} onClick={() => { if (apps) { choose(); setApps(false); } }}>
            <Monitor size={17} />{uiText("Screens")}
          </button>
          {loadSources && <button type="button" aria-label={uiText("Refresh sources")} data-tooltip={uiText("Refresh sources")} disabled={loading}
            onClick={() => refresh(n => n + 1)}><RefreshCw size={15} /></button>}
        </div>
        <div className="share-sources" key={String(apps)} ref={grid} role="group"
          aria-label={apps ? uiText("Application windows") : uiText("Entire screens")} aria-busy={loading}>
          {sources.map(item => (
            <button type="button" key={item.id} data-tooltip={item.label} aria-pressed={chosen === item}
              onClick={() => choose(item.id)}>
              <span className="share-thumbnail" data-window={apps ? item.id : undefined} aria-hidden="true"><Icon size={28} /></span>
              <span className="share-caption">
                <strong dir="auto">{item.label}</strong>
                <small>{item.width} × {item.height}</small>
                {chosen === item && <Check size={16} />}
              </span>
            </button>
          ))}
          {!loading && system && <button type="button" className="share-system" aria-pressed={useSystem} onClick={() => choose("")}>
            <Icon size={24} /><strong>{uiText("Use system picker")}</strong>
            <small>{apps ? uiText("Choose a window or tab") : uiText("Choose a display")}</small>
          </button>}
          {(loading || (!system && !sources.length)) && <div className="set-hint">{loading ? uiText("Looking for sources…") : uiText("No available displays. Refresh to try again.")}</div>}
        </div>
        <div className="set-hint" role={error || failed ? "alert" : undefined}>{(error && uiText(error)) || (failed ? uiText("Could not load sources. Refresh to try again.")
          : chosen ? apps ? uiText("Only the selected window will be shown.") : uiText("Everything on this display will be visible, including notifications.")
          : useSystem ? uiText("Confirm your selection in the system dialog that opens next.")
          : apps ? uiText("Select an application window to share.") : uiText("Select an entire screen to share."))}</div>
        <div className="field">
          <label>{uiText("Resolution")}</label>
          <Segmented
            block
            aria-label={uiText("Stream resolution")}
            value={opts.resolution}
            onValueChange={(v) => setOpts((o) => ({ ...o, resolution: v as StreamShareOptions["resolution"] }))}
            items={[
              { value: "720p", label: "720p HD" },
              { value: "1080p", label: "1080p FHD" },
              { value: "source", label: "1440p" },
              { value: "4k", label: "4K" },
            ]}
          />
        </div>
        <div className="field">
          <label>{uiText("Frame Rate")}</label>
          <Segmented
            block
            aria-label={uiText("Stream frame rate")}
            value={String(opts.fps)}
            onValueChange={(v) => setOpts((o) => ({ ...o, fps: Number(v) as StreamShareOptions["fps"] }))}
            items={[
              { value: "5", label: uiText("5 FPS") },
              { value: "15", label: uiText("15 FPS") },
              { value: "30", label: uiText("30 FPS") },
              { value: "60", label: uiText("60 FPS") },
            ]}
          />
        </div>
        <div className="set-toggle">
          <div>
            <div className="set-title">{chosen && apps ? uiText("Share app audio") : uiText("Share audio")}</div>
            <div className="set-hint">{chosen ? !chosen.audio ? uiText("Audio is unavailable for this source.")
              : apps ? uiText("Includes sound from this app and its child processes.") : uiText("Includes other apps, excluding Tiscord.")
              : useSystem ? uiText("Available sources depend on your system picker.") : uiText("Select a source to see its audio options.")}</div>
          </div>
          <Switch aria-label={uiText("Share system audio")} disabled={loading || (chosen ? !chosen.audio : !useSystem)}
            checked={!!(chosen || useSystem) && audio}
            onCheckedChange={chosen ? setNativeAudio : audio => setOpts(o => ({ ...o, audio }))} />
        </div>
        <div className="ui-dialog-actions">
          <Button variant="ghost" onClick={onClose}>{uiText("Cancel")}</Button>
          <Button variant="primary" icon={<Icon size={16} />} disabled={loading || (!chosen && !useSystem)}
            onClick={event => { if (!dedicated || event.isTrusted) go(); }}>
            {changing ? uiText("Switch & resume") : useSystem ? uiText("Continue") : uiText("Start stream")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
