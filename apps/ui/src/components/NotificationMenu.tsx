import { t as localize } from "../lib/i18n";
import { Bell, BellOff, Check } from "lucide-react";
import { useState } from "react";

import { type NotificationMode, type NotificationScope, useNotificationMode, saveNotificationMode } from "../lib/notificationPreferences";
import { toast } from "../lib/toast";
import { Button, DropdownMenu } from "./ui";

const modes: { mode: NotificationMode; label: string }[] = [
  { mode: "inherit", get label() { return localize("Use default"); } },
  { mode: "all", get label() { return localize("All messages"); } },
  { mode: "mentions", get label() { return localize("Mentions only"); } },
  { mode: "mute", get label() { return localize("Mute notifications"); } },
];

export function NotificationMenu({ nodeId, scope, target }: { nodeId: string; scope: NotificationScope; target: string }) {
  const mode = useNotificationMode(nodeId, scope, target);
  const [busy, setBusy] = useState(false);
  return <DropdownMenu
    trigger={<Button size="sm" variant="ghost" disabled={busy}
      icon={mode === "mute" ? <BellOff size={16} /> : <Bell size={16} />}
      aria-label={localize("Notification settings")} data-tooltip={localize("Notification settings")} />}
    items={modes.filter(item => scope !== "dm" || item.mode !== "mentions").map(item => ({
      label: scope === "channel" && item.mode === "inherit" ? localize("Use server setting") : item.label,
      icon: mode === item.mode ? <Check size={15} /> : undefined,
      onSelect: () => {
        setBusy(true);
        void saveNotificationMode(nodeId, scope, target, item.mode)
          .catch(error => toast(error.message, "error")).finally(() => setBusy(false));
      },
    }))}
  />;
}
