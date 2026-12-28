import { t as localize } from "../lib/i18n";
import { ArrowLeft, Eye, GripHorizontal, Monitor, MonitorOff, Settings, Video, VideoOff } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useRef, type PointerEvent } from "react";
import type { Track } from "livekit-client";
import { TrackView } from "./TrackView";
import { Button, Spinner } from "./ui";

export type PreviewKind = "camera" | "screen";
type Props = {
  camera?: Track;
  screen?: Track | MediaStreamTrack;
  cameraBusy: boolean;
  shareBusy: boolean;
  stopCamera: () => Promise<void>;
  stopShare: () => Promise<void>;
  viewers: string[];
  cameraViewers: string[];
  onOpen: (kind: PreviewKind) => void;
  onSettings: (kind: PreviewKind, anchor: HTMLButtonElement) => void;
  inCall?: boolean;
};

type Point = { x: number; y: number };
function bounds(panel: HTMLElement, inCall: boolean) {
  const parent = inCall ? panel.parentElement : null;
  const width = parent?.clientWidth ?? window.innerWidth;
  const height = parent?.clientHeight ?? window.innerHeight;
  const margin = 12;
  return {
    x: Math.max(0, width - panel.offsetWidth - 2 * margin),
    y: Math.max(0, height - panel.offsetHeight - margin - (inCall ? margin : Math.min(106, height * .16))),
  };
}

// Coordinates 0, 1 and 2 represent the leading edge, center and trailing edge.
export function nearestDock(point: Point, limit: Point): Point {
  const axis = (value: number, max: number) => max ? Math.round(2 * Math.max(0, Math.min(max, value)) / max) : 0;
  return { x: axis(point.x, limit.x), y: axis(point.y, limit.y) };
}

function move(panel: HTMLElement, point: Point) {
  panel.style.transform = "translate3d(" + point.x + "px," + point.y + "px,0)";
}

export const SelfPreview = memo(function SelfPreview({
  camera, screen, cameraBusy, shareBusy, stopCamera, stopShare, viewers, cameraViewers, onOpen, onSettings, inCall = false,
}: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const dock = useRef<Point>({ x: 2, y: 2 });
  const drag = useRef<{ id: number; start: Point; origin: Point; limit: Point } | null>(null);
  const moved = useRef(false);
  const visible = !!(camera || screen || cameraBusy || shareBusy);

  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    function place() {
      if (!el || drag.current) return;
      const limit = bounds(el, inCall);
      move(el, { x: limit.x * dock.current.x / 2, y: limit.y * dock.current.y / 2 });
    }
    place();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(place) : null;
    observer?.observe(el);
    if (inCall && el.parentElement) observer?.observe(el.parentElement);
    window.addEventListener("resize", place);
    return () => {
      drag.current = null;
      observer?.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [visible, inCall]);

  function begin(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || drag.current || (e.target as Element).closest(".self-caption button")) return;
    const el = e.currentTarget;
    const matrix = new DOMMatrixReadOnly(getComputedStyle(el).transform);
    const origin = { x: matrix.m41, y: matrix.m42 };
    moved.current = false;
    drag.current = { id: e.pointerId, start: { x: e.clientX, y: e.clientY }, origin, limit: bounds(el, inCall) };
    delete el.dataset.snap;
    el.dataset.dragging = "true";
    move(el, origin);
    ((e.target as Element).closest("button") ?? el).setPointerCapture(e.pointerId);
  }

  function update(e: PointerEvent<HTMLDivElement>, release = false) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.start.x;
    const dy = e.clientY - d.start.y;
    if (dx * dx + dy * dy > 25) moved.current = true;
    const el = e.currentTarget;
    const point = {
      x: Math.max(0, Math.min(d.limit.x, d.origin.x + dx)),
      y: Math.max(0, Math.min(d.limit.y, d.origin.y + dy)),
    };
    if (!release) {
      if (moved.current) move(el, point);
      return;
    }
    drag.current = null;
    delete el.dataset.dragging;
    el.dataset.snap = "true";
    const limit = bounds(el, inCall);
    if (moved.current && e.type === "pointerup") dock.current = nearestDock(point, limit);
    move(el, { x: limit.x * dock.current.x / 2, y: limit.y * dock.current.y / 2 });
  }

  if (!visible) return null;
  function tile(kind: PreviewKind, track: Props["screen"], busy: boolean) {
    if (!track && !busy) return null;
    const isCamera = kind === "camera";
    const audience = isCamera ? cameraViewers : viewers;
    const Icon = isCamera ? Video : Monitor;
    const Stop = isCamera ? VideoOff : MonitorOff;
    const label = isCamera ? localize("Camera") : localize("Screen");
    return (
      <div className="self-tile" key={kind} aria-busy={busy}>
        {track && <button type="button" className="self-open" aria-label={localize("Expand ") + localize(kind)}
          disabled={busy} onClick={e => {
            if (!e.detail || !moved.current) onOpen(kind);
          }}>
          <TrackView track={track} className={"self-video " + kind} />
        </button>}
        {busy && <div role="status" aria-label={localize("Updating ") + localize(kind)} className="self-wait"><Spinner size={22} /></div>}
        <div className="self-caption">
          <Icon size={13} />
          <span className="self-name">{label}</span>
          <span className="self-count" data-tooltip={audience.join(", ") || localize("No reported viewers")}
            aria-label={audience.length + (audience.length === 1 ? localize(" viewer") : localize(" viewers"))}><Eye size={13} />{audience.length}</span>
          {track && <>
            <Button size="sm" variant="ghost" icon={<Settings size={14} />}
              disabled={busy} data-tooltip={label + localize(" settings")} aria-label={label + localize(" settings")}
              onClick={e => onSettings(kind, e.currentTarget)} />
            <Button size="sm" variant="danger" icon={<Stop size={14} />}
              disabled={busy} data-tooltip={localize("Stop ") + localize(kind)} aria-label={localize("Stop ") + localize(kind)}
              onClick={isCamera ? stopCamera : stopShare} />
          </>}
        </div>
      </div>
    );
  }

  return (
    <div ref={panel} role="region" aria-label={localize("Your video preview")}
      className={"self-preview" + (inCall ? " in-call" : "")}
      onPointerDown={begin} onPointerMove={e => update(e)}
      onPointerUp={e => update(e, true)} onPointerCancel={e => update(e, true)}
      onLostPointerCapture={e => update(e, true)}>
      <div className="self-grip" data-tooltip={localize("Drag to move preview")}><GripHorizontal size={16} /></div>
      {tile("screen", screen, shareBusy)}
      {tile("camera", camera, cameraBusy)}
    </div>
  );
});

export function ExpandedPreview({ track, kind, onClose }: {
  track: NonNullable<Props["screen"]>; kind: PreviewKind; onClose: () => void;
}) {
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector(".ui-backdrop, [role=menu]")) onClose();
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [onClose]);
  return <div className="expanded-preview">
    <TrackView track={track} className="stage-video" />
    <Button size="sm" icon={<ArrowLeft size={15} />} onClick={onClose}>{localize("Back")}</Button>
    <span>{localize("Your")} {kind}</span>
  </div>;
}
