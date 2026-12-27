import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Monitor, Play, Square } from "lucide-react";
import { useLiveThumbnail, type LiveTarget } from "../lib/livePreview";

export function LivePreviewBadge({ name, watching, onWatch, join, target }: {
  name: string;
  watching?: boolean;
  onWatch: (enabled: boolean) => void;
  join?: string;
  target: LiveTarget;
}) {
  const badge = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const pointerX = useRef(0);
  const [open, setOpen] = useState(false);
  const { image, loading } = useLiveThumbnail(target, open);

  function cancel() { window.clearTimeout(timer.current); }
  function close() { cancel(); setOpen(false); }
  function leave() {
    cancel();
    timer.current = window.setTimeout(close, 220);
  }
  function anchor() {
    return badge.current?.closest<HTMLElement>(".vmember, .mem-row, .f-row, .v-tile") ?? badge.current;
  }

  useEffect(() => {
    const row = anchor();
    if (!row) return;
    function enter(e: PointerEvent) {
      if (e.pointerType === "touch" || e.buttons) return;
      cancel();
      pointerX.current = e.clientX;
      timer.current = window.setTimeout(() => setOpen(true), 150);
    }
    function dismiss(e: Event) {
      if (!badge.current?.contains(e.target as Node)) close();
    }
    row.addEventListener("pointerenter", enter);
    row.addEventListener("pointerleave", leave);
    row.addEventListener("pointerdown", dismiss);
    row.addEventListener("contextmenu", close);
    return () => {
      cancel();
      row.removeEventListener("pointerenter", enter);
      row.removeEventListener("pointerleave", leave);
      row.removeEventListener("pointerdown", dismiss);
      row.removeEventListener("contextmenu", close);
    };
  }, []);

  useLayoutEffect(() => {
    const row = anchor();
    const panel = card.current;
    if (!open || !row || !panel) return;
    const rect = row.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = panel;
    const gap = 8;
    let x = rect.right + gap;
    let y = rect.top + (rect.height - h) / 2;
    if (x + w > innerWidth - gap) {
      x = rect.left - gap - w;
      if (x < gap) {
        x = (pointerX.current || rect.left + rect.width / 2) - w / 2;
        y = rect.bottom + h + gap * 2 <= innerHeight ? rect.bottom + gap : rect.top - h - gap;
      }
    }
    panel.style.left = Math.max(gap, Math.min(x, innerWidth - w - gap)) + "px";
    panel.style.top = Math.max(gap, Math.min(y, innerHeight - h - gap)) + "px";
    function outside(e: Event) {
      const el = e.target as Node;
      if (!card.current?.contains(el) && !badge.current?.contains(el)) close();
    }
    function escape(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (panel?.contains(document.activeElement)) badge.current?.focus();
      close();
    }
    // Crossing several live rows should never leave overlapping cards.
    document.dispatchEvent(new Event("tiscord:live-preview-open"));
    document.addEventListener("tiscord:live-preview-open", close);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    document.addEventListener("scroll", outside, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("tiscord:live-preview-open", close);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
      document.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [open]);

  return <>
    <button ref={badge} type="button" className="live-badge" aria-expanded={open}
      aria-label={`Live stream by ${name}`} aria-haspopup="dialog"
      onPointerDown={e => e.stopPropagation()}
      onClick={e => {
        e.stopPropagation();
        cancel();
        setOpen(true);
        requestAnimationFrame(() => card.current?.querySelector("button")?.focus({ preventScroll: true }));
      }}>LIVE</button>
    {open && createPortal(
      <div className="live-preview" ref={card} role="dialog" aria-label={`${name}’s stream`}
        onPointerEnter={cancel} onPointerLeave={leave} onPointerDown={e => e.stopPropagation()}
        onClick={e => e.stopPropagation()} onContextMenu={e => e.stopPropagation()}>
        <div className="live-preview-frame">
          {image ? <img src={image} alt={`${name}’s screen`} draggable={false} /> :
            <><Monitor size={26} /><span>{target.encrypted ? "Encrypted stream" : loading ? "Loading preview…" : "Preview unavailable"}</span></>}
          <span className="live-badge">LIVE</span>
        </div>
        <div className="live-preview-caption">
          <strong title={name}>{name}</strong>
          {join && <span title={join}>Join {join} to watch</span>}
        </div>
        <button type="button" className="live-preview-watch" onClick={() => {
          close();
          onWatch(!watching);
        }}>
          {watching ? <Square size={14} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
          {watching ? "Stop watching" : "Watch"}
        </button>
      </div>, document.body)}
  </>;
}
