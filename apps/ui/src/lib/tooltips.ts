// Delegate to the document so portals and disabled controls share the same layer.
export function installTooltips() {
  const tip = document.createElement("div");
  tip.id = "app-tooltip";
  tip.role = "tooltip";
  tip.dir = "auto";
  tip.hidden = true;
  document.body.append(tip);
  let owner: HTMLElement | null = null;
  let timer: number | undefined;
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  const observer = new MutationObserver(() => {
    if (!owner?.isConnected || !owner.dataset.tooltip) hide();
    else if (!tip.hidden && tip.textContent !== owner.dataset.tooltip) show();
  });

  function hide() {
    window.clearTimeout(timer);
    observer.disconnect();
    tip.hidden = true;
    if (owner?.getAttribute("aria-describedby") === tip.id) owner.removeAttribute("aria-describedby");
    owner = null;
  }

  function show() {
    if (!owner?.isConnected || !owner.dataset.tooltip) return hide();
    tip.textContent = owner.dataset.tooltip;
    tip.hidden = false;
    if (!owner.hasAttribute("aria-describedby")) owner.setAttribute("aria-describedby", tip.id);
    const rect = owner.getBoundingClientRect();
    const x = rect.left + (rect.width - tip.offsetWidth) / 2;
    const y = rect.top - tip.offsetHeight - 8;
    tip.style.left = Math.max(6, Math.min(x, innerWidth - tip.offsetWidth - 6)) + "px";
    tip.style.top = Math.max(6, Math.min(y >= 6 ? y : rect.bottom + 8, innerHeight - tip.offsetHeight - 6)) + "px";
    observer.observe(document.body, { childList: true, subtree: true });
    observer.observe(owner, { attributes: true, attributeFilter: ["data-tooltip"] });
  }

  function enter(event: Event) {
    if (event instanceof PointerEvent && event.pointerType === "touch") return;
    const next = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-tooltip]") : null;
    if (owner === next) return;
    hide();
    if (!next?.dataset.tooltip || (event.type === "focusin" && !next.matches(":focus-visible"))) return;
    owner = next;
    timer = window.setTimeout(show, event.type === "focusin" ? 0 : 350);
  }
  function leave(event: MouseEvent | FocusEvent) {
    if (!(event.relatedTarget instanceof Node && owner?.contains(event.relatedTarget))) hide();
  }
  document.addEventListener("pointerover", enter, options);
  document.addEventListener("pointerout", leave, options);
  document.addEventListener("focusin", enter, options);
  document.addEventListener("focusout", leave, options);
  document.addEventListener("pointerdown", hide, options);
  document.addEventListener("keydown", e => { if (e.key === "Escape") hide(); }, options);
  for (const event of ["scroll", "resize", "blur"]) window.addEventListener(event, hide, options);
  return () => { controller.abort(); hide(); tip.remove(); };
}
