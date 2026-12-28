import { useEffect, useMemo, useRef } from "react";
import { api, type PresenceStatus } from "./api";
import { tauri } from "./session";

const idleAfter = 5 * 60_000;

// The server persists "idle" without distinguishing a manual choice from inactivity.
export function usePresence(node: string | null | undefined, user: string, status: PresenceStatus,
  update: (patch: { presence_status: PresenceStatus }) => void) {
  const apply = useRef(update);
  apply.current = update;
  const controller = useMemo(() => {
    const key = "tiscord.manualIdle:" + JSON.stringify([node, user]);
    let manual = false;
    try { manual = localStorage.getItem(key) === "1"; } catch { /* session only */ }
    let pending = 0;
    let queue = Promise.resolve();
    let lastInput = Date.now();
    let revision = 0;
    const state = {
      current: "online" as PresenceStatus,
      live: false,
      set(next: PresenceStatus, automatic = false) {
        revision++;
        pending++;
        // Serialize writes so an in-flight automatic update cannot win over a manual one.
        const request = queue.then(async () => {
          if (!state.live) return;
          const result = await api<{ presence_status: PresenceStatus }>("/me", "PATCH", { presence_status: next });
          if (!automatic || next === "idle") {
            manual = !automatic && result.presence_status === "idle";
            try {
              if (manual) localStorage.setItem(key, "1");
              else localStorage.removeItem(key);
            } catch { /* session only */ }
          }
          if (!state.live) return;
          state.current = result.presence_status;
          apply.current({ presence_status: state.current });
        }).finally(() => {
          pending--;
          if (!pending && state.live && automatic && next === "idle" && Date.now() - lastInput < idleAfter) {
            reconcile(false);
          }
        });
        queue = request.catch(() => {});
        return request;
      },
      active() {
        lastInput = Date.now();
        revision++;
        reconcile(false);
      },
      async check() {
        if (pending || (state.current !== "online" && state.current !== "idle")) return;
        const before = revision;
        const os = await tauri()?.core.invoke<number | null>("system_idle_ms").catch(() => null);
        if (!state.live || before !== revision) return;
        const elapsed = os ?? Date.now() - lastInput;
        if (elapsed >= idleAfter) lastInput = Date.now() - elapsed;
        reconcile(elapsed >= idleAfter);
      },
    };
    function reconcile(away: boolean) {
      if (pending || !state.live) return;
      if (away && state.current === "online") void state.set("idle", true);
      if (!away && state.current === "idle" && !manual) void state.set("online", true);
    }
    return state;
  }, [node, user]);

  useEffect(() => {
    controller.current = status;
    if (controller.live) void controller.check();
  }, [controller, status]);
  useEffect(() => {
    controller.live = true;
    void controller.check();
    const events = ["pointermove", "pointerdown", "keydown", "wheel", "focus"];
    for (const event of events) window.addEventListener(event, controller.active, { passive: true });
    window.addEventListener("online", controller.check);
    const timer = window.setInterval(controller.check, 10_000);
    return () => {
      controller.live = false;
      window.clearInterval(timer);
      for (const event of events) window.removeEventListener(event, controller.active);
      window.removeEventListener("online", controller.check);
    };
  }, [controller]);
  return controller.set;
}
