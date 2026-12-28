import { t as localize } from "./lib/i18n";
import { installTooltips } from "./lib/tooltips";
import { applyLocaleToDocument, getLocale } from "./lib/i18n";
// Separate consent window. Keep this entry independent of chat, session and media engines.
import "@fontsource-variable/inter";
import "@fontsource-variable/vazirmatn";
import "./styles.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { SharePicker } from "./components/SharePicker";
import type { ShareDisplay } from "./lib/nativeScreen";
import type { StreamShareOptions } from "./lib/streams";
import type { PreviewLayout } from "./lib/windowPreviews";

applyLocaleToDocument(getLocale());
document.title = localize("Share your screen");
installTooltips();

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
type Choices = [ShareDisplay[], boolean, boolean];
const { invoke } = (window as unknown as { __TAURI__: { core: { invoke: Invoke } } }).__TAURI__.core;
const previews: PreviewLayout = tiles => invoke("screen_previews", { tiles });

function Consent({ initial }: { initial: Choices }) {
  const [sources, changing, allowWindows] = initial;
  const [error, setError] = useState("");
  const [loadSources] = useState(() => async (refresh: boolean) => refresh
    ? (await invoke<Choices>("screen_choices", { refresh }))[0] : sources);

  function finish(opts?: StreamShareOptions) {
    const choice = opts ? {
      display: opts.display ?? "", resolution: opts.resolution, fps: opts.fps, audio: opts.audio,
    } : null;
    void invoke("screen_choose", { choice }).catch(reason => setError(String(reason)));
  }

  return <SharePicker dedicated changing={changing} monitorOnly={!allowWindows}
    loadSources={loadSources} previews={previews} error={error}
    onClose={() => finish()} onStart={finish} />;
}

const root = createRoot(document.getElementById("root")!);
void invoke<Choices>("screen_choices").then(initial => root.render(<Consent initial={initial} />))
  .catch(() => root.render(<p role="alert">{localize("This picker is no longer active. Close it and try again.")}</p>));
