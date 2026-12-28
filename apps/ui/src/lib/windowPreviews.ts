import { useLayoutEffect, useRef } from "react";
import type { ShareDisplay } from "./nativeScreen";

type Tile = { id: string; bounds: number[]; clip: number[] };
export type PreviewLayout = (tiles: Tile[]) => Promise<string[]>;

// Windows draws directly over the webview. Keep physical positions
// synchronized with scrolling, keyboard navigation, DPI and modal resizing.
export function useWindowPreviews(items: ShareDisplay[], layout?: PreviewLayout) {
  const grid = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = grid.current;
    if (!list || !layout || !items.some(d => d.id.startsWith("window:"))) return;
    const cards = [...list.querySelectorAll<HTMLElement>("[data-window]")];
    const body = list.closest(".ui-modal-body")!;
    const actions = body.querySelector(".ui-dialog-actions")!;
    let frame = 0, version = 0;
    function draw() {
      frame = 0;
      const scale = window.devicePixelRatio || 1;
      const area = list!.getBoundingClientRect();
      const viewport = body.getBoundingClientRect();
      const top = Math.ceil(Math.max(0, area.top, viewport.top) * scale);
      const bottom = Math.floor(Math.min(innerHeight, area.bottom, viewport.bottom, actions.getBoundingClientRect().top) * scale);
      const tiles: Tile[] = [];
      if (!document.hidden && bottom > top) {
        for (const card of cards) {
          const box = card.getBoundingClientRect();
          if (box.bottom * scale <= top || box.top * scale >= bottom || !box.width) continue;
          const hit = document.elementFromPoint(box.left + box.width / 2,
            (Math.max(box.top, top / scale) + Math.min(box.bottom, bottom / scale)) / 2);
          if (!card.contains(hit)) continue;
          const bounds = [box.left, box.top, box.width, box.height].map(n => Math.round(n * scale));
          tiles.push({ id: card.dataset.window!, bounds, clip: [top, bottom] });
        }
      }
      const request = ++version;
      void layout!(tiles).then(visible => {
        if (version !== request) return;
        for (const card of cards) card.classList.toggle("showing", visible.includes(card.dataset.window!));
      }).catch(() => {
        if (version === request) for (const card of cards) card.classList.remove("showing");
      });
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(draw);
    }
    const observer = new ResizeObserver(schedule);
    for (const el of [body, list, actions, ...cards]) observer.observe(el);
    document.addEventListener("scroll", schedule, true);
    document.addEventListener("visibilitychange", draw);
    window.addEventListener("resize", schedule);
    window.addEventListener("pagehide", clear);
    function clear() {
      version++;
      cancelAnimationFrame(frame);
      frame = 0;
      void layout!([]).catch(() => {});
    }
    draw();
    return () => {
      observer.disconnect();
      document.removeEventListener("scroll", schedule, true);
      document.removeEventListener("visibilitychange", draw);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("pagehide", clear);
      clear();
    };
  }, [items, layout]);
  return grid;
}
