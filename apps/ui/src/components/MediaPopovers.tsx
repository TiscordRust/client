import { t as uiText } from "../lib/i18n";
import { Eye, Pause, Play, Monitor, MonitorOff, RefreshCw, Video, VideoOff } from "lucide-react";
import { useEffect, useState } from "react";
import { AnchoredPopup } from "./AnchoredPopup";
import { Button, Segmented, Select } from "./ui";
import { listVideoInputs } from "../lib/camera";
import type { StreamShareOptions } from "../lib/streams";
import {
  useSettings,
  type CameraBackgroundMode,
  type CameraQuality,
  type Settings,
} from "../lib/settings";

const BG_COLORS = ["#1e293b", "#0f172a", "#312e81", "#14532d", "#7c2d12", "#4c1d95"];

export function StreamControlsPopover({
  anchor,
  options,
  viewerCount,
  paused, switching, onPause,
  onClose,
  onChange,
  onChangeSource,
  onStop,
}: {
  anchor: HTMLElement;
  options: StreamShareOptions | null;
  viewerCount?: number;
  paused: boolean;
  switching: boolean;
  onPause: (paused: boolean) => void;
  onClose: () => void;
  onChange: (patch: Partial<Pick<StreamShareOptions, "resolution" | "fps">>) => void | Promise<void>;
  onChangeSource?: () => void;
  onStop: () => void | Promise<void>;
}) {
  const res = options?.resolution ?? "1080p";
  const fps = String(options?.fps ?? 30);

  return (
    <AnchoredPopup
      anchor={anchor}
      className="media-ctrl-pop"
      label={uiText("Active stream settings")}
      dismiss={onClose}
    >
      <div className="media-pop-head">
        <div className="media-pop-title">
          <Monitor size={15} strokeWidth={2} />
          <span>{switching ? uiText("Switching…") : paused ? uiText("Stream paused") : uiText("Live stream")}</span>
        </div>
        {typeof viewerCount === "number" && (
          <span className="media-pop-badge">
            <Eye size={12} strokeWidth={2} />
            {viewerCount} {uiText("watching")}
          </span>
        )}
      </div>

      <div className="media-pop-section">
        <label className="media-pop-label">{uiText("Resolution")}</label>
        <Segmented
          block
          aria-label={uiText("Live stream resolution")}
          value={res}
          onValueChange={(v) => void onChange({ resolution: v as StreamShareOptions["resolution"] })}
          items={[
            { value: "720p", label: "720p" },
            { value: "1080p", label: "1080p" },
            { value: "source", label: "1440p" },
            { value: "4k", label: "4K" },
          ]}
        />
      </div>

      <div className="media-pop-section">
        <label className="media-pop-label">{uiText("Frame Rate")}</label>
        <Segmented
          block
          aria-label={uiText("Live stream frame rate")}
          value={fps}
          onValueChange={(v) => void onChange({ fps: Number(v) as StreamShareOptions["fps"] })}
          items={[
            { value: "5", label: "5" },
            { value: "15", label: "15" },
            { value: "30", label: "30" },
            { value: "60", label: "60" },
          ]}
        />
      </div>

      <div className="media-pop-actions">
        <Button size="sm" variant="primary" block disabled={switching}
          icon={paused ? <Play size={14} /> : <Pause size={14} />}
          onClick={() => { onPause(!paused); onClose(); }}>
          {paused ? uiText("Resume stream") : uiText("Pause stream")}
        </Button>
        {onChangeSource && (
          <Button
            size="sm"
            variant="secondary"
            block
            disabled={switching}
            icon={<RefreshCw size={13} strokeWidth={2} />}
            onClick={() => {
              onPause(true);
              onClose();
              onChangeSource();
            }}
          >
            {uiText("Change app or screen")}
          </Button>
        )}
        <Button
          size="sm"
          variant="danger"
          block
          icon={<MonitorOff size={14} strokeWidth={2} />}
          onClick={() => {
            onClose();
            void onStop();
          }}
        >
          {uiText("Stop Stream")}
        </Button>
      </div>
    </AnchoredPopup>
  );
}

export function CameraControlsPopover({
  anchor,
  onClose,
  onChange,
  onStop,
}: {
  anchor: HTMLElement;
  onClose: () => void;
  onChange: (
    patch: Partial<
      Pick<
        Settings,
        "cameraDeviceId" | "cameraQuality" | "cameraFps" | "cameraBackground" | "cameraBackgroundColor"
      >
    >,
  ) => void | Promise<void>;
  onStop: () => void | Promise<void>;
}) {
  const s = useSettings();
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);

  useEffect(() => {
    let active = true;
    void listVideoInputs().then((list) => {
      if (active) setDevices(list);
    });
    return () => {
      active = false;
    };
  }, []);

  const deviceItems = [
    { value: "default", label: uiText("System Default Camera") },
    ...devices.map((d, i) => ({
      value: d.deviceId,
      label: d.label || uiText("Camera {0}", { 0: i + 1 }),
    })),
  ];

  return (
    <AnchoredPopup
      anchor={anchor}
      className="media-ctrl-pop"
      label={uiText("Active camera settings")}
      dismiss={onClose}
    >
      <div className="media-pop-head">
        <div className="media-pop-title">
          <Video size={15} strokeWidth={2} />
          <span>{uiText("Camera Settings")}</span>
        </div>
      </div>

      {devices.length > 0 && (
        <div className="media-pop-section">
          <label className="media-pop-label">{uiText("Device")}</label>
          <Select
            aria-label={uiText("Camera device")}
            value={s.cameraDeviceId || "default"}
            onValueChange={(v) => void onChange({ cameraDeviceId: v })}
            items={deviceItems}
          />
        </div>
      )}

      <div className="media-pop-section">
        <label className="media-pop-label">{uiText("Quality")}</label>
        <Segmented
          block
          aria-label={uiText("Camera quality")}
          value={s.cameraQuality}
          onValueChange={(v) => void onChange({ cameraQuality: v as CameraQuality })}
          items={[
            { value: "480p", label: "480p" },
            { value: "720p", label: "720p" },
            { value: "1080p", label: "1080p" },
          ]}
        />
      </div>

      <div className="media-pop-section">
        <label className="media-pop-label">{uiText("Frame Rate")}</label>
        <Segmented
          block
          aria-label={uiText("Camera frame rate")}
          value={String(s.cameraFps)}
          onValueChange={(v) => void onChange({ cameraFps: (Number(v) === 15 ? 15 : 30) as 15 | 30 })}
          items={[
            { value: "15", label: uiText("15 FPS") },
            { value: "30", label: uiText("30 FPS") },
          ]}
        />
      </div>

      <div className="media-pop-section">
        <label className="media-pop-label">{uiText("Background")}</label>
        <Segmented
          block
          aria-label={uiText("Camera background")}
          value={s.cameraBackground}
          onValueChange={(v) => void onChange({ cameraBackground: v as CameraBackgroundMode })}
          items={[
            { value: "none", label: uiText("Off") },
            { value: "blur", label: uiText("Blur") },
            { value: "virtual", label: uiText("Color") },
          ]}
        />
        {s.cameraBackground === "virtual" && (
          <div className="media-pop-swatches">
            {BG_COLORS.map((hex) => (
              <button
                key={hex}
                type="button"
                className={"media-pop-swatch" + (s.cameraBackgroundColor === hex ? " active" : "")}
                style={{ backgroundColor: hex }}
                aria-label={uiText("Background color {0}", { 0: hex })}
                onClick={() => void onChange({ cameraBackgroundColor: hex })}
              />
            ))}
          </div>
        )}
      </div>

      <div className="media-pop-actions">
        <Button
          size="sm"
          variant="danger"
          block
          icon={<VideoOff size={14} strokeWidth={2} />}
          onClick={() => {
            onClose();
            void onStop();
          }}
        >
          {uiText("Turn Off Camera")}
        </Button>
      </div>
    </AnchoredPopup>
  );
}
