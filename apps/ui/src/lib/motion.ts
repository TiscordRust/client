import { getSettings, subscribeSettings } from "./settings";

// Update once per preference change, without re-rendering the app or polling during animations.
export function bindMotionPreference() {
  const system = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const root = document.documentElement;
  const sync = () => {
    root.toggleAttribute("data-reduce-motion", getSettings().reduceMotion || !!system?.matches);
  };
  sync();
  system?.addEventListener("change", sync);
  const unsubscribe = subscribeSettings(previous => {
    if (previous.reduceMotion !== getSettings().reduceMotion) sync();
  });
  return () => {
    unsubscribe();
    system?.removeEventListener("change", sync);
    root.removeAttribute("data-reduce-motion");
  };
}

export function scrollBehavior(): ScrollBehavior {
  return document.documentElement.hasAttribute("data-reduce-motion") ? "instant" : "smooth";
}
