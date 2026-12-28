import { formatLocale } from "../lib/i18n";
import { t as uiText } from "../lib/i18n";
import { useEffect, useRef, useState } from "react";
import { Room, RoomEvent, Track } from "livekit-client";
import { CloudOff, Paperclip, Phone, PhoneOff, Send } from "lucide-react";
import { cached, discover, identity, Regional, saveRoute, scope,
  type HybridMessage, type Timeline, validRoute } from "../lib/hybrid";
import { nodeManager, type NodeState } from "../lib/nodes";
import { callEngine, useCall } from "../lib/call";
import { voice, useVoice } from "../lib/voice";
import { isWebRtcSupported, notifyWebRtcUnavailable, WEBRTC_UNAVAILABLE_BROWSER_MESSAGE, WEBRTC_UNAVAILABLE_MESSAGE } from "../lib/webrtc";
import { isDesktop } from "../lib/session";
import { ActionButton, Button } from "./ui";

export function HybridSetup({ node }: { node: NodeState }) {
  const [key, setKey] = useState("");
  const [message, setMessage] = useState("");
  const [region, setRegion] = useState("");
  useEffect(() => {
    let closed = false;
    const update = () => {
      void identity(node).then(({publicKey}) => {
        if (closed) return;
        setKey(publicKey);
        setRegion(cached(node, publicKey)?.region || "");
      }).catch(() => setMessage(uiText("This client needs Ed25519 and local device storage.")));
    };
    update();
    window.addEventListener("tiscord-route", update);
    return () => { closed = true; window.removeEventListener("tiscord-route", update); };
  }, [node.id, node.user?.id, node.url, node.serverNodeId]);
  return <div className="hy-setup">
    <strong>{uiText("Automatic regional access")}</strong>
    <p>{region ? uiText("Ready · ") + region : uiText("Share this public device key with your server operator to enable automatic switching during outages.")}</p>
    {key && <><code>{key}</code>
      <div className="node-card-actions">
        <Button size="sm" variant="secondary" onClick={() => navigator.clipboard.writeText(key)
          .then(() => setMessage(uiText("Public key copied.")), () => setMessage(uiText("Select the key above to copy it.")))}>{uiText("Copy device key")}</Button>
        <Button size="sm" variant="secondary" onClick={() => {
          window.dispatchEvent(new Event("tiscord-check-region"));
          setMessage(uiText("Checking this device. Ready will appear here once the server confirms access."));
        }}>{uiText("Check approval")}</Button>
      </div></>}
    {!region && message && <p role="status">{message}</p>}
  </div>;
}

type Active = { client: Regional; page: Timeline; messages: HybridMessage[]; stale?: boolean };

// Never change NodeManager's API URL or hand a primary session to a media peer.
export function HybridSwitch({node, onReturn}: {node: NodeState; onReturn: () => void}) {
  const [active, setActive] = useState<Active | null>(null);
  const returned = useRef(onReturn);
  returned.current = onReturn;
  const refresh = useRef(() => {});
  useEffect(() => {
    setActive(null);
    const controller = new AbortController();
    const {signal} = controller;
    let timer: number | undefined;
    let client: Regional | null = null;
    let version: number | undefined;
    let shown = false;
    let running = false;
    let again = false;
    let primaryAt = 0;
    let failures = 0;
    let lastVerified = 0;
    let lastPage = 0;
    let healthy = false;
    let prepared = false;
    const current = () => {
      const n = nodeManager.getActiveNode();
      return !signal.aborted && n?.id === node.id && n.token === node.token && scope(n) === scope(node);
    };
    function close() {
      if (!current()) return;
      setActive(null);
      version = undefined;
      shown = false;
      client = null;
    }
    function resume() {
      close();
      nodeManager.connectSocket(node.id);
      returned.current();
    }
    async function tick() {
      if (!current()) return;
      if (running) { again = true; return; }
      running = true;
      window.clearTimeout(timer);
      let delay = 10000;
      try {
        const device = await identity(node);
        let route = cached(node, device.publicKey);
        if (!current()) return;
        const t = Date.now();
        if (t >= primaryAt) {
          primaryAt = t + (route ? 10000 : 60000);
          try {
            const found = await discover(node, device.publicKey, signal);
            if (!current()) return;
            // A cold start can recover before the gateway ever enters isolation.
            const recovered = failures > 0;
            healthy = true;
            failures = 0;
            saveRoute(node, device.publicKey, found);
            if (recovered && !shown && found) returned.current();
            if (!found) {
              if (shown) resume();
              else close();
              return;
            }
            route = found;
            if (!prepared && location.origin === node.url && "serviceWorker" in navigator) {
              prepared = true;
              void navigator.serviceWorker.ready.then(r => r.active?.postMessage({type:"prepare-regional-shell"})).catch(() => {});
            }
            if (client && (client.route.peerKey !== found.peerKey || client.route.device !== found.device ||
                client.route.stream !== found.stream || client.route.endpoint !== found.endpoint)) close();
            if (client) client.route.expires = found.expires;
          } catch {
            if (!current()) return;
            healthy = false;
            failures++;
          }
        }
        if (!validRoute(route, node)) { close(); return; }
        // The gateway independently requires 5 failed peer probes. Never switch on a client-only outage.
        if (!shown && (healthy || failures < 2)) return;
        client ??= new Regional(route, device, signal);
        const mode = await client.status();
        if (!current()) return;
        lastVerified = Date.now();
        if (mode === "connected" && healthy && shown) { resume(); return; }
        if (mode !== "isolated" && !(shown && mode === "recovering")) { close(); return; }
        const session = client;
        const page = await session.read(version);
        if (!current()) return;
        if (!shown && page.status.mode !== "isolated") return;
        version = page.version;
        lastPage = Date.now();
        shown = true;
        setActive(old => ({client:session, page, messages:page.messages ?? old?.messages ?? []}));
        delay = 3000;
      } catch {
        if (!current()) return;
        if (shown && Date.now() - lastVerified < 15000 && Date.now() - lastPage < 15000) {
          setActive(old => old && {...old, stale:true});
          delay = 2000;
        } else close();
      } finally {
        running = false;
        if (current()) timer = window.setTimeout(tick, again ? 0 : delay);
        again = false;
      }
    }
    const check = () => { primaryAt = 0; void tick(); };
    const wake = () => {
      // WebKit can suspend timers while the desktop window is in the tray.
      if (!document.hidden && Date.now() >= primaryAt) void tick();
    };
    refresh.current = () => { version = undefined; void tick(); };
    window.addEventListener("tiscord-check-region", check);
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", wake);
    void tick();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.removeEventListener("tiscord-check-region", check);
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [node.id, node.token, node.url, node.serverNodeId, node.user?.id]);
  return active && <RegionalRoom {...active} refresh={() => refresh.current()} />;
}

function AudioControl({ calling, join }: { calling: boolean; join: () => Promise<void> }) {
  const { active } = useCall();
  const { status } = useVoice();
  // The modal covers the main call controls. Leave explicitly before enabling a new mic.
  if (!calling && (active || status !== "idle")) {
    return <Button variant="secondary" icon={<PhoneOff size={16}/>}
      onClick={() => active ? callEngine.end() : voice.leave()}>{uiText("Leave current call")}</Button>;
  }
  return <Button variant="secondary" onClick={() => join()}
    icon={calling ? <PhoneOff size={16}/> : <Phone size={16}/>}>{calling ? uiText("Leave audio") : uiText("Join local audio")}</Button>;
}

function RegionalRoom({client, page, messages, stale, refresh}: Active & {refresh: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const upload = useRef<HTMLInputElement>(null);
  const audio = useRef<Room | null>(null);
  const [calling,setCalling] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [file,setFile] = useState<File>();
  const [action, setAction] = useState<{ id: HybridMessage["id"]; kind: "edit" | "delete"; text: string }>();
  const [limit,setLimit] = useState(100);
  const draftKey = "tiscord.regional.draft." + client.route.device;
  const [draft,setDraft] = useState(() => sessionStorage.getItem(draftKey) || "");
  const pending = useRef<{key:string; id:string; file?:File} | null>(null);
  const writable = !stale && page.status.mode === "isolated";
  const leave = () => {
    const session = audio.current;
    audio.current = null;
    setCalling(false);
    setBlocked(false);
    void session?.disconnect();
    dialog.current?.querySelectorAll("audio").forEach(a => a.remove());
  };
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => { el.close(); leave(); };
  }, []);
  useEffect(() => { if (!writable || !page.grant.voice) leave(); }, [writable, page.grant.voice]);
  useEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.at(-1)?.id]);
  async function join() {
    if (audio.current) return leave();
    if (!isWebRtcSupported()) {
      notifyWebRtcUnavailable(nodeManager.getActiveNodeId());
      setError(isDesktop ? WEBRTC_UNAVAILABLE_MESSAGE : WEBRTC_UNAVAILABLE_BROWSER_MESSAGE);
      return;
    }
    if (voice.getSnapshot().status !== "idle" || callEngine.getSnapshot().active) {
      setError(uiText("Leave the current call before joining local audio."));
      return;
    }
    const room = new Room();
    audio.current = room;
    setError("");
    setCalling(true);
    room.on(RoomEvent.AudioPlaybackStatusChanged, () => {
      if (room === audio.current) setBlocked(!room.canPlaybackAudio);
    });
    room.on(RoomEvent.TrackSubscribed, track => {
      if (track.kind === Track.Kind.Audio && room === audio.current) dialog.current?.append(track.attach());
    });
    room.on(RoomEvent.TrackUnsubscribed, track => track.detach().forEach(el => el.remove()));
    room.on(RoomEvent.Disconnected, () => { if (room === audio.current) leave(); });
    try {
      const {url,token} = await client.audio();
      if (room !== audio.current) return;
      await room.connect(url,token);
      if (room !== audio.current) { void room.disconnect(); return; }
      await room.localParticipant.setMicrophoneEnabled(true);
    } catch { if (room === audio.current) { leave(); setError(uiText("Couldn't join local audio.")); } }
  }
  async function send(kind: string, text: string, target?: HybridMessage) {
    if (!writable || busy) return;
    const attachment = target ? undefined : file;
    const key = JSON.stringify([kind,text,target?.id,target?.base]);
    if (pending.current?.key !== key || pending.current.file !== attachment)
      pending.current = {key,id:crypto.randomUUID(),file:attachment};
    setBusy(true);
    setError("");
    try {
      await client.send(pending.current.id,kind,text,target,attachment);
      pending.current = null;
      if (!target) {
        setDraft("");
        sessionStorage.removeItem(draftKey);
        setFile(undefined);
        if (upload.current) upload.current.value = "";
      }
      refresh();
    } catch { setError(uiText("Delivery unconfirmed. Check access, message size and storage before retrying.")); }
    finally { setBusy(false); }
  }
  return <dialog ref={dialog} className="hy-room" aria-label={uiText("Regional chat")} onCancel={e => e.preventDefault()}>
    <header><CloudOff size={20}/><strong>#{page.title}</strong><span>{client.route.region}</span>
      {page.grant.voice && writable && <AudioControl calling={calling} join={join}/>}
      {blocked && calling && <Button variant="secondary" onClick={() =>
        audio.current?.startAudio().catch(() => setError(uiText("Audio playback is blocked.")))}>{uiText("Enable sound")}</Button>}
    </header>
    <p role="status">{stale ? uiText("Rechecking regional access…") : writable
      ? uiText("Regional mode · Changes stay here until the primary verifies them.")
      : uiText("Reconnecting · Delivering changes and waiting for a stable connection.")}</p>
    <div className="hy-feed" ref={list} role="log">
      {messages.length > limit && <button onClick={() => setLimit(limit+100)}>{uiText("Show earlier messages")}</button>}
      {messages.slice(-limit).map(m => <article key={m.id}>
        <strong>{m.name}</strong> <small>{new Date(m.at*1000).toLocaleTimeString(formatLocale())} · {m.status ? m.kind + " / " + m.status : uiText("Delivered")}</small>
        <div dir="auto">{m.text}</div>
        {m.file && (m.status ? <ActionButton onClick={() => client.download(m).catch(() => setError(uiText("File unavailable.")))}>{m.file}</ActionButton>
          : <small>{m.file} {uiText("· Available on primary")}</small>)}
        {writable && !m.status && m.user === page.grant.user && <>
          {action?.id === m.id ? <div className="hy-action">
            {action.kind === "edit" ? <textarea autoFocus dir="auto" aria-label={uiText("Edit")} value={action.text}
              onChange={e => setAction({ ...action, text: e.target.value })}/> : uiText("Queue deletion of this message?")}
            <Button size="sm" onClick={() => setAction(undefined)}>{uiText("Cancel")}</Button>
            <Button size="sm" variant={action.kind === "edit" ? "primary" : "danger"}
              disabled={busy || (action.kind === "edit" && !action.text.trim())}
              onClick={() => { setAction(undefined); return send(action.kind, action.text, m); }}>
              {action.kind === "edit" ? uiText("Save") : uiText("Delete")}
            </Button>
          </div> : <>
            <button disabled={busy} onClick={() => setAction({ id: m.id, kind: "edit", text: m.text })}>{uiText("Edit")}</button>
            <button disabled={busy} onClick={() => setAction({ id: m.id, kind: "delete", text: "" })}>{uiText("Delete")}</button>
          </>}
        </>}
      </article>)}
    </div>
    {error && <div role="alert">{uiText(error)}</div>}
    <footer>{page.status.queued} {uiText("queued ·")} {page.status.failed} {uiText("need review · Access until")} {new Date(page.status.until*1000).toLocaleString(formatLocale())}</footer>
    {file && <button onClick={() => {setFile(undefined); if(upload.current) upload.current.value="";}}>{file.name} ×</button>}
    {writable && <form onSubmit={e=>{ e.preventDefault(); void send("create",draft); }}>
      {page.grant.files && <><input type="file" hidden ref={upload} onChange={e=>setFile(e.target.files?.[0])}/>
        <button type="button" aria-label={uiText("Attach file")} disabled={busy} onClick={()=>upload.current?.click()}><Paperclip size={18}/></button></>}
      <textarea aria-label={uiText("Regional message")} placeholder={uiText("Message locally…")} rows={2} dir="auto" disabled={busy}
        value={draft} onChange={e=>{setDraft(e.target.value);sessionStorage.setItem(draftKey,e.target.value);}}
        onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.form?.requestSubmit();}}}/>
      <Button type="submit" disabled={busy || (!draft.trim() && !file)} icon={<Send size={16}/>}>{uiText("Queue")}</Button>
    </form>}
  </dialog>;
}
