import { toast } from "./lib/toast";
import { Input, Modal } from "./components/ui";
import { t } from "./lib/i18n";
import { installTooltips } from "./lib/tooltips";
import "@fontsource-variable/inter";
import "@fontsource-variable/vazirmatn";
import "./styles.css";

import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { initPwa } from "./lib/pwa";

initPwa();
const disposeTooltips = installTooltips();
// Keep native constraint checking while presenting a single localized error per submission.
let invalidShown = false;
function showValidation(event: Event) {
  const field = event.target;
  if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
  event.preventDefault();
  if (invalidShown) return;
  invalidShown = true;
  queueMicrotask(() => { invalidShown = false; });
  field.focus();
  const validity = field.validity;
  toast(validity.valueMissing ? t("Enter a value for this field.")
    : validity.tooShort ? t("Enter at least {min} characters.", { min: field.minLength })
    : validity.typeMismatch ? t("Enter a valid address.") : t("Enter a valid value."), "error");
}
document.addEventListener("invalid", showValidation, true);
if (import.meta.hot) import.meta.hot.dispose(() => {
  disposeTooltips();
  document.removeEventListener("invalid", showValidation, true);
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary
      title={t("Tiscord ran into an unexpected error")}
      description={t("A rendering error interrupted the interface. Try recovering the view or reloading the app.")}
      showReload
    >
      <App />
      <CopyLinkDialog />
    </ErrorBoundary>
  </StrictMode>,
);

function CopyLinkDialog() {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const open = (event: Event) => setUrl((event as CustomEvent<string>).detail);
    window.addEventListener("tiscord:copy-link", open);
    return () => window.removeEventListener("tiscord:copy-link", open);
  }, []);
  return <Modal open={!!url} title={t("Copy this link")} size="sm" onClose={() => setUrl("")}>
    <Input dir="ltr" readOnly autoFocus aria-label={t("Copy this link")}
      value={url} onFocus={e => e.currentTarget.select()} />
  </Modal>;
}
