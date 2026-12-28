import { t as uiText } from "../lib/i18n";
import type { Room } from "livekit-client";
import { Signal, SignalLow, SignalMedium, SignalZero, WifiOff } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { nodeManager, useNodes } from "../lib/nodes";
import { Modal } from "./ui";

async function sample(room: Room) {
  const pc = room.engine.pcManager;
  const reports = await Promise.all([pc?.publisher.getStats(), pc?.subscriber?.getStats()]);
  let rtt: number | undefined, jitter: number | undefined;
  let received = 0, lost = 0, down = 0, up = 0;
  for (const report of reports) {
    if (!report) continue;
    const selected = new Set<string>();
    report.forEach(row => {
      if (row.type === "transport" && row.selectedCandidatePairId) selected.add(row.selectedCandidatePairId);
    });
    report.forEach(row => {
      if (row.type === "candidate-pair" && (selected.size ? selected.has(row.id) : row.nominated && row.state === "succeeded")) {
        if (typeof row.currentRoundTripTime === "number") rtt = Math.max(rtt ?? 0, Math.round(row.currentRoundTripTime * 1000));
      }
      if (row.type === "inbound-rtp") {
        received += row.packetsReceived ?? 0;
        lost += Math.max(0, row.packetsLost ?? 0);
        down += row.bytesReceived ?? 0;
        if (typeof row.jitter === "number") jitter = Math.max(jitter ?? 0, Math.round(row.jitter * 1000));
      }
      if (row.type === "outbound-rtp") up += row.bytesSent ?? 0;
    });
  }
  return { rtt, jitter, received, lost, up, down, time: performance.now(), quality: room.localParticipant.connectionQuality, state: room.state };
}

type Reading = Awaited<ReturnType<typeof sample>>;
const ms = (n?: number | null) => n == null ? "—" : n + " " + uiText("ms");

export function NetworkStatus({ room, nodeId }: { room?: Room | null; nodeId?: string | null }) {
  const { nodes, activeNodeId } = useNodes();
  const node = nodes.find(n => n.id === (nodeId ?? activeNodeId));
  const gateway = node?.status === "auth_required" ? uiText("Sign in required") : node?.status ?? uiText("Offline");
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<Reading[]>([]);
  useEffect(() => {
    setHistory([]);
    if (!room) return;
    let cancelled = false;
    let timer: number;
    async function poll() {
      if (!room) return;
      const reading = await sample(room).catch(() => undefined);
      if (cancelled) return;
      setHistory(prev => reading ? [...prev.slice(-29), reading] : []);
      timer = window.setTimeout(poll, 2000);
    }
    void poll();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [room]);

  const last = history.at(-1), prev = history.at(-2);
  const ping = last?.rtt ?? node?.latencyMs;
  const offline = room ? last?.state === "disconnected" || last?.quality === "lost" : node?.status === "offline";
  const waiting = room ? last?.state !== "connected" : node?.status !== "online";
  const poor = last?.quality === "poor" || (ping ?? 0) >= 250;
  const fair = (ping ?? 0) >= 120;
  const Icon = offline ? WifiOff : waiting ? SignalZero : poor ? SignalLow : fair ? SignalMedium : Signal;
  const color = offline || poor ? "var(--bad)" : waiting || fair ? "var(--warn)" : "var(--ok)";
  const points = history.flatMap(h => h.rtt === undefined ? [] : [h.rtt]);
  const peak = Math.max(100, ...points);
  const rate = (key: "up" | "down") => last && prev && last[key] >= prev[key] && last.time > prev.time
    ? Math.round((last[key] - prev[key]) * 8 / (last.time - prev.time)) + " " + uiText("kbps") : "—";

  return <>
    <button className="ico-btn network-btn" type="button" style={{ color }} aria-label={uiText("Network status")}
      data-tooltip={uiText("Network status · {0} {1}", { 0: uiText(last?.rtt == null ? "Server" : "Media"), 1: ms(ping) })} onClick={() => setOpen(true)}>
      <Icon size={20} strokeWidth={2.5} />
    </button>
    {open && createPortal(<Modal open title={uiText("Network status")} size="sm" onClose={() => setOpen(false)}>
      <div className="modal-stack">
        <div className="network-title" style={{ color }}>
          <Icon size={22} /> {uiText(room ? last?.state ?? "Connecting" : gateway)}
          {last && <span> · {uiText(last.quality)} {uiText("quality")}</span>}
        </div>
        {points.length > 1 && <svg viewBox="0 0 300 55" role="img" aria-label={uiText("Recent media round-trip time")} className="network-chart">
          <polyline fill="none" stroke={color} strokeWidth="2" points={points.map((v, i) => `${i * 300 / (points.length - 1)},${51 - 47 * v / peak}`).join(" ")} />
        </svg>}
        <dl className="network-details">
          {node && <>
            <dt>{uiText("Server")}</dt><dd>{nodeManager.nodeDisplayName(node)}</dd>
            <dt>{uiText("Version")}</dt><dd>{nodeManager.nodeVersionLabel(node)}</dd>
            {node.region && <><dt>{uiText("Region")}</dt><dd>{node.region}</dd></>}
            <dt>{uiText("Gateway")}</dt><dd>{uiText(gateway)}</dd>
            <dt>{uiText("Server latency")}</dt><dd>{ms(node.latencyMs)}</dd>
          </>}
          {room && <>
            <dt>{uiText("Media round trip")}</dt><dd>{ms(last?.rtt)}</dd>
            <dt>{uiText("Recent average")}</dt><dd>{ms(points.length ? Math.round(points.reduce((sum, n) => sum + n, 0) / points.length) : null)}</dd>
            <dt>{uiText("Incoming jitter")}</dt><dd>{ms(last?.jitter)}</dd>
            <dt>{uiText("Incoming packet loss")}</dt><dd>{last && last.received + last.lost ? (100 * last.lost / (last.received + last.lost)).toFixed(2) + "%" : "—"}</dd>
            <dt>{uiText("Upload / download")}</dt><dd>{rate("up")} / {rate("down")}</dd>
          </>}
        </dl>
        <p className="set-hint">{room ? uiText("Media updates every 2 seconds. A dash means no sample is available.") : uiText("Server latency is measured by periodic connection checks.")}</p>
      </div>
    </Modal>, document.body)}
  </>;
}
