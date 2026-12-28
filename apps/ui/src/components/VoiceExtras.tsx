import { t as uiText } from "../lib/i18n";
// TeamSpeak/Discord voice & alert modals:
// Stream Quality Picker, Soundboard Popover, Whisper Lists Manager, Poke Alert & Sender, Channel Password Prompt.
import {
  BellRing,
  Check,
  Lock,
  MessageSquare,
  Music,
  Plus,
  Radio,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  api,
  type Channel,
  type Member,
  type PokeEvent,
  type SoundboardClip,
} from "../lib/api";
import { on } from "../lib/events";
import { SharePicker } from "./SharePicker";
import { tauri } from "../lib/session";
import { notifyDesktop, playPokeSound, playSoundboardClip } from "../lib/sound";
import { toast } from "../lib/toast";
import { type StreamShareOptions, useVoice, voice } from "../lib/voice";
import { Avatar } from "./Avatar";
import { ActionButton, Button, Input, Modal } from "./ui";

const STREAM_PREF_KEY = "tiscord.stream.prefs";

export function StreamPickerModal({
  open,
  onClose,
  onStart,
  allowNative = true,
  changing = false,
}: {
  open: boolean;
  onClose: () => void;
  onStart: (opts: StreamShareOptions) => void;
  allowNative?: boolean;
  changing?: boolean;
}) {
  const [standard, setStandard] = useState(false);
  const callbacks = useRef({ onStart, onClose });
  callbacks.current = { onStart, onClose };

  useEffect(() => {
    setStandard(false);
    if (!open) return;
    const bridge = tauri()?.core;
    if (!allowNative || !bridge) { setStandard(true); return; }
    let active = true;
    let pending = false;
    const session = crypto.randomUUID();
    void Promise.resolve().then(async () => {
      if (!active) return;
      pending = true;
      const selection = await bridge.invoke<StreamShareOptions | null>("screen_pick", { session, changing, allowWindows: true });
      pending = false;
      if (!active) return;
      callbacks.current.onClose();
      if (!selection) return;
      const { resolution, fps, audio, display } = selection;
      try { localStorage.setItem(STREAM_PREF_KEY, JSON.stringify({resolution, fps, audio})); } catch { /* optional */ }
      callbacks.current.onStart({ resolution, fps, audio, suppressLocalAudioPlayback: true,
        ...(display ? {display, captureSession:session} : { displaySurface: "window" as const }) });
    }).catch(() => { if (active) setStandard(true); });
    return () => {
      active = false;
      if (pending) void bridge.invoke("screen_cancel_pick", { session }).catch(() => {});
    };
  }, [open, allowNative, changing]);

  if (!open || !standard) return null;
  return <SharePicker changing={changing} onClose={onClose} onStart={opts => { onClose(); onStart(opts); }} />;
}

// ---------- 2. Soundboard Modal / Pad Grid ----------

export function SoundboardModal({
  open,
  guildId,
  sounds,
  canUse,
  onClose,
}: {
  open: boolean;
  guildId: string | null;
  sounds: SoundboardClip[];
  canUse: boolean;
  onClose: () => void;
}) {
  const v = useVoice();
  const [playingId, setPlayingId] = useState<string | null>(null);

  async function trigger(clip: SoundboardClip) {
    if (!guildId) return;
    setPlayingId(clip.id);
    window.setTimeout(() => setPlayingId((cur) => (cur === clip.id ? null : cur)), 700);
    if (v.status === "connected" && v.channel?.guild_id === guildId && canUse) {
      try {
        await api(`/guilds/${guildId}/soundboard/play`, "POST", { sound_id: clip.id });
      } catch (e) {
        toast((e as Error).message, "error");
      }
    } else {
      // Local preview if not currently in voice
      playSoundboardClip(clip.id, clip.builtin);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={uiText("Server Soundboard")} size="md">
      <div className="modal-stack">
        <p className="ui-dialog-desc">
          {v.status === "connected" && v.channel?.guild_id === guildId
            ? uiText("Click any pad to play it live to everyone in your voice channel.")
            : uiText("Join a voice channel to broadcast clips to others. Clicking now plays a local preview.")}
        </p>
        <div className="soundboard-grid">
          {sounds.map((s) => (
            <ActionButton
              key={s.id}
              type="button"
              className={"sound-pad" + (playingId === s.id ? " active" : "")}
              aria-label={s.name}
              onClick={() => trigger(s)}
            >
              <span className="sound-pad-ico">{s.emoji}</span>
              <span className="sound-pad-name">{s.name}</span>
              {!s.builtin && <small className="sound-pad-tag">{uiText("Custom")}</small>}
            </ActionButton>
          ))}
        </div>
      </div>
    </Modal>
  );
}

// ---------- 3. TeamSpeak-style Whisper Lists Modal ----------

export interface WhisperPreset {
  id: string;
  name: string;
  userIds: string[];
  channelIds: string[];
}

function whisperKey(guildId: string) {
  return `tiscord.whispers.${guildId}`;
}

function loadWhispers(guildId: string): WhisperPreset[] {
  try {
    const raw = localStorage.getItem(whisperKey(guildId));
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function WhisperModal({
  open,
  guildId,
  selfId,
  members,
  voiceChannels,
  onClose,
}: {
  open: boolean;
  guildId: string | null;
  selfId: string;
  members: Member[];
  voiceChannels: Channel[];
  onClose: () => void;
}) {
  const v = useVoice();
  const [presets, setPresets] = useState<WhisperPreset[]>([]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [pickedUsers, setPickedUsers] = useState<Set<string>>(new Set());
  const [pickedChans, setPickedChans] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (open && guildId) {
      setPresets(loadWhispers(guildId));
      setCreating(false);
    }
  }, [open, guildId]);

  function persist(next: WhisperPreset[]) {
    setPresets(next);
    if (guildId) {
      try {
        localStorage.setItem(whisperKey(guildId), JSON.stringify(next));
      } catch {
        /* ignore */
      }
    }
  }

  function savePreset() {
    if (!name.trim() || (pickedUsers.size === 0 && pickedChans.size === 0)) return;
    const next: WhisperPreset[] = [
      ...presets,
      {
        id: crypto.randomUUID?.() ?? String(Date.now()),
        name: name.trim(),
        userIds: [...pickedUsers],
        channelIds: [...pickedChans],
      },
    ];
    persist(next);
    setName("");
    setPickedUsers(new Set());
    setPickedChans(new Set());
    setCreating(false);
    toast(uiText("Whisper list saved"));
  }

  function removePreset(id: string) {
    persist(presets.filter((p) => p.id !== id));
  }

  const otherMembers = members.filter((m) => m.id !== selfId);

  return (
    <Modal open={open && !!guildId} onClose={onClose} title={uiText("Whisper Lists (TeamSpeak)")} size="md">
      <div className="modal-stack">
        <p className="ui-dialog-desc">
          {uiText("Talk directly to specific members or other voice channels without leaving your current room. While whispering, your main channel mic pauses automatically.")}
        </p>

        {v.whispering && (
          <div className="whisper-active-bar">
            <Radio size={15} strokeWidth={2} />
            <span>{uiText("Whispering to")} <b>{v.whisperLabel}</b></span>
            <Button size="sm" variant="danger" onClick={() => voice.stopWhisper()}>
              {uiText("Stop Whisper")}
            </Button>
          </div>
        )}

        {!creating ? (
          <>
            <div className="whisper-list">
              {presets.length === 0 ? (
                <p className="side-empty">{uiText("No whisper lists yet. Create one to target specific users or channels.")}</p>
              ) : (
                presets.map((p) => (
                  <div className="whisper-row" key={p.id}>
                    <div className="whisper-meta">
                      <b>{p.name}</b>
                      <small>
                        {p.channelIds.length > 0 ? uiText("{0} channel(s)", { 0: p.channelIds.length }) : ""}
                        {p.channelIds.length > 0 && p.userIds.length > 0 ? " · " : ""}
                        {p.userIds.length > 0 ? uiText("{0} member(s)", { 0: p.userIds.length }) : ""}
                      </small>
                    </div>
                    <Button
                      size="sm"
                      variant={v.whispering ? "secondary" : "primary"}
                      icon={<Radio size={13} strokeWidth={2} />}
                      onClick={() => {
                        if (!guildId) return;
                        if (v.whispering) void voice.stopWhisper();
                        else void voice.startWhisper(guildId, p.name, p.userIds, p.channelIds);
                      }}
                    >
                      {v.whispering ? uiText("Stop") : uiText("Whisper")}
                    </Button>
                    <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} aria-label={uiText("Delete {0}", { 0: p.name })} onClick={() => removePreset(p.id)} />
                  </div>
                ))
              )}
            </div>
            <div className="ui-dialog-actions">
              <Button variant="ghost" onClick={onClose}>{uiText("Close")}</Button>
              <Button variant="primary" icon={<Plus size={14} />} onClick={() => setCreating(true)}>
                {uiText("New Whisper List")}
              </Button>
            </div>
          </>
        ) : (
          <div className="modal-stack">
            <div className="field">
              <label htmlFor="whisper-name">{uiText("List name")}</label>
              <Input id="whisper-name" placeholder={uiText("e.g. Squad Leaders, Raid Team")} value={name} onValueChange={setName} autoFocus />
            </div>

            {voiceChannels.length > 0 && (
              <div className="field">
                <label>{uiText("Target Voice Channels")}</label>
                <div className="whisper-pick-grid">
                  {voiceChannels.map((c) => {
                    const on = pickedChans.has(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className={"assign-role-row" + (on ? " active" : "")}
                        onClick={() =>
                          setPickedChans((prev) => {
                            const next = new Set(prev);
                            if (next.has(c.id)) next.delete(c.id);
                            else next.add(c.id);
                            return next;
                          })
                        }
                      >
                        <Volume2 size={14} strokeWidth={1.8} />
                        <span className="nav-label">{c.name}</span>
                        <span className={"role-check" + (on ? " on" : "")}>{on && <Check size={12} strokeWidth={2.5} />}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {otherMembers.length > 0 && (
              <div className="field">
                <label>{uiText("Target Members")}</label>
                <div className="whisper-pick-grid">
                  {otherMembers.map((m) => {
                    const on = pickedUsers.has(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        className={"assign-role-row" + (on ? " active" : "")}
                        onClick={() =>
                          setPickedUsers((prev) => {
                            const next = new Set(prev);
                            if (next.has(m.id)) next.delete(m.id);
                            else next.add(m.id);
                            return next;
                          })
                        }
                      >
                        <Avatar name={m.username} userId={m.id} avatarUpdatedAt={m.avatar_updated_at} size={20} online={m.online} />
                        <span className="nav-label">{m.username}</span>
                        <span className={"role-check" + (on ? " on" : "")}>{on && <Check size={12} strokeWidth={2.5} />}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="ui-dialog-actions">
              <Button variant="ghost" onClick={() => setCreating(false)}>{uiText("Back")}</Button>
              <Button
                variant="primary"
                disabled={!name.trim() || (pickedUsers.size === 0 && pickedChans.size === 0)}
                onClick={savePreset}
              >
                {uiText("Save Whisper List")}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

// ---------- 4. TeamSpeak-style Poke Alert Layer & Send Modal ----------

export function PokeLayer({
  onPokeBack,
  onOpenDm,
}: {
  onPokeBack: (targetId: string, username: string, guildId?: string | null) => void;
  onOpenDm: (targetId: string, username: string, avatarUpdatedAt?: number | null) => void;
}) {
  const [pokes, setPokes] = useState<PokeEvent[]>([]);

  useEffect(() => {
    return on("user.poke", (d: PokeEvent) => {
      playPokeSound();
      notifyDesktop(uiText("Poke from {0}", { 0: d.from_username }), d.message, undefined, "poke");
      setPokes((prev) => [...prev.slice(-4), d]);
    });
  }, []);

  if (pokes.length === 0) return null;
  const active = pokes[0];

  const dismiss = () => setPokes((prev) => prev.slice(1));

  return (
    <div className="poke-toast-stack" role="alertdialog" aria-label={uiText("Poke from {0}", { 0: active.from_username })}>
      <div className="poke-card">
        <div className="poke-head">
          <div className="poke-badge">
            <BellRing size={14} strokeWidth={2} />
            <span>{uiText("You were poked!")}</span>
          </div>
          <button type="button" className="toast-x" aria-label={uiText("Dismiss poke")} onClick={dismiss}>
            <X size={14} strokeWidth={2} />
          </button>
        </div>
        <div className="poke-body">
          <Avatar name={active.from_username} userId={active.from_id} avatarUpdatedAt={active.from_avatar_updated_at} size={40} online />
          <div className="poke-meta">
            <b>{active.from_username}</b>
            <p dir="auto">{active.message}</p>
          </div>
        </div>
        <div className="poke-actions">
          <Button
            size="sm"
            variant="primary"
            icon={<BellRing size={13} strokeWidth={1.8} />}
            onClick={() => {
              dismiss();
              onPokeBack(active.from_id, active.from_username, active.guild_id);
            }}
          >
            {uiText("Poke Back")}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            icon={<MessageSquare size={13} strokeWidth={1.8} />}
            onClick={() => {
              dismiss();
              onOpenDm(active.from_id, active.from_username, active.from_avatar_updated_at);
            }}
          >
            {uiText("Message")}
          </Button>
          <Button size="sm" variant="ghost" onClick={dismiss}>{uiText("OK")}</Button>
        </div>
      </div>
    </div>
  );
}

export function PokeSendModal({
  target,
  onClose,
}: {
  target: { id: string; username: string; guildId?: string | null } | null;
  onClose: () => void;
}) {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (target) setMsg("");
  }, [target]);

  async function sendPoke() {
    if (!target || busy) return;
    setBusy(true);
    try {
      await api(`/poke/${target.id}`, "POST", {
        message: msg.trim() || uiText("Hey! Check Tiscord."),
        guild_id: target.guildId ?? undefined,
      });
      toast(uiText("Poked {0}", { 0: target.username }));
      onClose();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={!!target} onClose={onClose} title={target ? uiText("Poke {0}", { 0: target.username }) : uiText("Poke")} size="sm">
      <form className="modal-stack" onSubmit={(e) => { e.preventDefault(); void sendPoke(); }}>
        <p className="ui-dialog-desc">{uiText("Send an instant attention alert and chime to")} {target?.username}.</p>
        <Input
          aria-label={uiText("Poke message")}
          placeholder={uiText("Hey! Jump into voice?")}
          maxLength={140}
          value={msg}
          onValueChange={setMsg}
          autoFocus
        />
        <div className="ui-dialog-actions">
          <Button variant="ghost" onClick={onClose}>{uiText("Cancel")}</Button>
          <Button type="submit" variant="primary" loading={busy} icon={<BellRing size={14} strokeWidth={1.8} />}>
            {uiText("Send Poke")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

// ---------- 5. Voice Channel Password Prompt ----------

export function ChannelPasswordModal({
  channel,
  onClose,
  onSubmit,
}: {
  channel: Channel | null;
  onClose: () => void;
  onSubmit: (channel: Channel, password: string) => void;
}) {
  const [pw, setPw] = useState("");
  useEffect(() => {
    if (channel) setPw("");
  }, [channel]);

  return (
    <Modal open={!!channel} onClose={onClose} title={channel ? uiText("Join {0}", { 0: channel.name }) : uiText("Channel Password")} size="sm">
      <form
        className="modal-stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (!channel || !pw.trim()) return;
          onSubmit(channel, pw.trim());
          onClose();
        }}
      >
        <p className="ui-dialog-desc">{uiText("This voice channel is protected by a password.")}</p>
        <Input
          type="password"
          aria-label={uiText("Channel password")}
          placeholder={uiText("Enter channel password")}
          value={pw}
          onValueChange={setPw}
          autoFocus
        />
        <div className="ui-dialog-actions">
          <Button variant="ghost" onClick={onClose}>{uiText("Cancel")}</Button>
          <Button type="submit" variant="primary" disabled={!pw.trim()} icon={<Lock size={14} />}>
            {uiText("Join Voice")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export { Music };
