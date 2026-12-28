import { t as uiText } from "../lib/i18n";
import type { LiveTarget } from "../lib/livePreview";
import { LivePreviewBadge } from "./LivePreviewBadge";
import { useState } from "react";
import { createPortal } from "react-dom";
import { Monitor } from "lucide-react";
import { Button, Modal } from "./ui";

export function LiveBadge({ name, watching, onWatch, join, target }: {
  name: string;
  watching?: boolean;
  onWatch?: (enabled: boolean) => void;
  join?: string;
  target?: LiveTarget;
}) {
  const [open, setOpen] = useState(false);
  if (!onWatch) return <span className="live-badge">{uiText("LIVE")}</span>;
  if (target) return <LivePreviewBadge key={JSON.stringify(target)} target={target}
    name={name} onWatch={onWatch} watching={watching} join={join} />;
  return <span onClick={e => e.stopPropagation()}>
    <button className="live-badge" type="button" aria-label={uiText("Live stream by {0}", { 0: name })} onClick={() => setOpen(true)}>{uiText("LIVE")}</button>
    {open && createPortal(<Modal open size="sm" title={uiText("Live screen share")} onClose={() => setOpen(false)}>
      <div className="modal-stack live-dialog">
        <p><b>{name}</b> {uiText("is sharing their screen.")}</p>
        {join && <p className="set-hint">{uiText("Watching will connect you to")} {join} {uiText("and leave your current voice channel.")}</p>}
        <div className="ui-dialog-actions">
          <Button variant="ghost" onClick={() => setOpen(false)}>{uiText("Cancel")}</Button>
          <Button variant="primary" icon={<Monitor size={16} />} onClick={() => {
            setOpen(false);
            onWatch(!watching);
          }}>{watching ? uiText("Stop watching") : uiText("Watch")}</Button>
        </div>
      </div>
    </Modal>, document.body)}
  </span>;
}
