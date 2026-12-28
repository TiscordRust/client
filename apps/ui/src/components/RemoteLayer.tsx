import { t as uiText } from "../lib/i18n";
import { MonitorUp, Square } from "lucide-react";
import { useEffect } from "react";

import { captureInput, remote, useRemote } from "../lib/remote";
import { isDesktop } from "../lib/session";
import { toast } from "../lib/toast";
import { TrackView } from "./TrackView";
import { Button, ConfirmDialog } from "./ui";

export function RemoteLayer() {
  const r = useRemote();

  useEffect(() => {
    if (r.notice) {
      toast(r.notice, "error");
      remote.dismissNotice();
    }
  }, [r.notice]);

  return (
    <>
      <ConfirmDialog
        open={!!r.incoming}
        dismissible={false}
        title={r.incoming ? uiText("{0} wants to view your screen", { 0: r.incoming.from }) : ""}
        description={uiText("Nothing is shared unless you accept, and you can stop at any time{0}.", { 0: isDesktop ? uiText(" (or press Ctrl/Cmd + Alt + Shift + Q)") : "" })}
        actions={
          <>
            <Button variant="ghost" onClick={() => remote.respond(false)}>{uiText("Decline")}</Button>
            <Button onClick={() => remote.respond(true, "view")}>{uiText("View only")}</Button>
            {isDesktop && (
              <Button variant="primary" onClick={() => remote.respond(true, "control")}>{uiText("Allow control")}</Button>
            )}
          </>
        }
      />

      {r.outgoing && (
        <div className="remote-pill">
          <MonitorUp size={16} strokeWidth={1.8} />
          <span>{uiText("Waiting for")} <b>{r.outgoing.name}</b> {uiText("to accept…")}</span>
          <Button size="sm" onClick={() => remote.cancelOutgoing()}>{uiText("Cancel")}</Button>
        </div>
      )}

      {r.active?.role === "host" && (
        <div className="remote-pill live" role="alert">
          <span className="rec-dot" />
          <span>
            <b>{r.active.peerName}</b> {uiText("is")} {r.active.mode === "control" ? uiText("controlling") : uiText("viewing")} {uiText("your screen")}
          </span>
          <Button variant="danger" size="sm" icon={<Square size={12} fill="currentColor" />} onClick={() => remote.end()}>
            {uiText("Stop")}
          </Button>
        </div>
      )}

      {r.active?.role === "controller" && (
        <div className="remote-stage">
          <div className="remote-bar">
            <span>
              {uiText(r.active.mode === "control" ? "Controlling {0}'s computer" : "Viewing {0}'s computer", { 0: r.active.peerName })}
            </span>
            <Button variant="danger" size="sm" onClick={() => remote.end()}>{uiText("Disconnect")}</Button>
          </div>
          {r.active.video ? (
            <TrackView
              track={r.active.video}
              className={"remote-video" + (r.active.mode === "control" ? " live" : "")}
              onReady={r.active.mode === "control" ? captureInput : undefined}
            />
          ) : (
            <p className="muted-msg">{uiText("Waiting for {0}'s screen…", { 0: r.active.peerName })}</p>
          )}
        </div>
      )}
    </>
  );
}
