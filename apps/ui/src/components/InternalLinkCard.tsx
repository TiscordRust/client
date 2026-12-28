import { t as uiText } from "../lib/i18n";
import { ArrowUpRight, HeadphoneOff, MicOff, Monitor, Star, Hash, MessageSquare, Server, UserRound, UserPlus, Volume2 } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { nodeApi, type Guild, type Member, type VoiceMember, type VoicePolicy, type Channel, type Message, type User } from "../lib/api";
import { Avatar } from "./Avatar";
import { nodeManager } from "../lib/nodes";
import { onAnyNode } from "../lib/events";
import { linkKind, serverLink, type InternalLink } from "../lib/internalLinks";

export const LinkDirectory = createContext<{ guilds: Guild[]; channels: Channel[];
  directory?: { guild: string; node: string; byChannel: ReadonlyMap<string, VoiceMember[]>; members: ReadonlyMap<string, Member> };
  profiles?: ReadonlyMap<string, User> }>({ guilds: [], channels: [] });

// Share concurrent requests only. A later preview must recheck access after role changes.
const pending = new Map<string, Promise<unknown>>();
function lookup<T>(nodeId: string, path: string): Promise<T> {
  const key = JSON.stringify([nodeId, nodeManager.getNode(nodeId)?.user?.id, path]);
  const existing = pending.get(key);
  if (existing) return existing as Promise<T>;
  const request = nodeApi<T>(nodeId, path).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

export function lookupProfile(nodeId: string, userId: string) {
  return lookup<User>(nodeId, `/users/${encodeURIComponent(userId)}/profile`).then(p => {
    if (p.id !== userId || !p.username) throw new Error(uiText("Profile unavailable"));
    return p;
  });
}

type VoicePreview = { guild: string; name: string; participants: string[] | null; user_limit?: number; members?: VoiceMember[] | null };

// Older nodes expose these checks separately. A channel visible in the sidebar
// is not sufficient evidence that the viewer can connect to it.
async function voiceCard(node: string, path: string, channel: string, guild: string | undefined,
  invite: string | undefined, guilds: Guild[]): Promise<VoicePreview> {
  try {
    const card = await lookup<VoicePreview>(node, path);
    if (card?.guild && card.name && (card.participants === null || Array.isArray(card.participants))) return card;
    // Some nodes serve the web shell (parsed as {}) for unknown routes.
    if (!card || Object.keys(card).length) throw new Error(uiText("Invalid preview"));
  } catch (error) {
    const status = (error as { status?: number })?.status;
    if (status !== 404 && status !== 405) throw error;
  }

  const cid = encodeURIComponent(channel);
  const policy = await lookup<VoicePolicy>(node, "/channels/" + cid + "/voice-policy");
  if (!Array.isArray(policy?.options)) throw new Error(uiText("Voice unavailable"));
  if (invite && !guild) {
    // Regular members may not receive the server's invite code. Use the
    // invite name only to narrow the search, then verify the exact channel.
    const info = await lookup<{ name: string }>(node, "/guilds/invite-preview?code=" + encodeURIComponent(invite));
    const matches = guilds.filter(g => (g._nodeId ?? nodeManager.getActiveNodeId()) === node && g.name === info.name);
    if (matches.length === 1) guild = matches[0].id;
  }
  if (!guild) throw new Error(uiText("Unknown server"));
  const base = "/guilds/" + encodeURIComponent(guild);
  const channels = await lookup<Channel[]>(node, base + "/channels");
  const room = channels.find(c => c.id === channel && c.guild_id === guild && c.kind === "voice");
  if (!room) throw new Error(uiText("Channel unavailable"));
  if (room.has_password !== false) return { guild, name: room.name, participants: null };
  const members = await lookup<VoiceMember[]>(node, base + "/voice");
  const participants = members.filter(m => m.guild_id === guild && m.channel_id === channel).map(m => m.username);
  return { guild, name: room.name, participants, members, user_limit: room.user_limit };
}

type Detail = { person?: User; channel?: Channel; excerpt?: string; invite?: { name: string; members: number } };

export function InternalLinkCard({ url, link, localOnly }: { url: string; link: InternalLink; localOnly: boolean }) {
  const { guilds, channels, profiles, directory } = useContext(LinkDirectory);
  const node = nodeManager.findNodeByUrl(link.nodeUrl);
  const guild = node && guilds.find(g => (g._nodeId ?? nodeManager.getActiveNodeId()) === node.id &&
    (link.invite ? g.invite_code === link.invite : g.id === link.guild));
  const local = guild && channels.find(c => c.guild_id === guild.id && c.id === link.channel);
  const ref = useRef<HTMLAnchorElement>(null);
  const [detail, setDetail] = useState<Detail>({});
  const { channel, message, invite, profile } = link;
  const known = profile && node?.id === nodeManager.getActiveNodeId() ? profiles?.get(profile) : undefined;
  const nodeId = node?.token && node.status !== "offline" ? node.id : undefined;
  const guildId = guild?.id;
  const encrypted = guild?.is_encrypted;
  const [voice, setVoice] = useState<VoicePreview>();
  // Only query the authenticated destination node. No message text or external URL is sent.
  useEffect(() => {
    setVoice(undefined);
    if (!nodeId || !channel || message || local?.kind === "text" || (!invite && !guildId)) return;
    const query = invite ? "invite=" + encodeURIComponent(invite) : "guild=" + encodeURIComponent(guildId!);
    const path = "/channels/" + encodeURIComponent(channel) + "/voice-preview?" + query;
    let visible = false;
    let version = 0;
    let timer: ReturnType<typeof setTimeout>;
    function refresh() {
      if (!visible || !nodeId) return;
      const request = ++version;
      void voiceCard(nodeId, path, channel!, guildId, invite, guilds).then(card => {
        if (version === request) setVoice(card);
      }).catch(() => { if (version === request) setVoice(undefined); });
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) refresh();
      else { version++; setVoice(undefined); }
    });
    observer.observe(ref.current!);
    const off = ["voice.state", "guild.channels_updated", "guild.channel_updated", "guild.channel_deleted",
      "guild.member_role", "guild.roles_updated", "guild.member_left", "open"].map(event =>
      onAnyNode(event, (data, id) => {
        if (!visible || id !== nodeId || (guildId && data?.guild_id && data.guild_id !== guildId)) return;
        if (event !== "voice.state") { version++; setVoice(undefined); }
        clearTimeout(timer);
        timer = setTimeout(refresh, 150);
      }));
    return () => {
      version++;
      visible = false;
      clearTimeout(timer);
      observer.disconnect();
      off.forEach(unsubscribe => unsubscribe());
    };
  }, [nodeId, node?.user?.id, channel, message, invite, guildId, local?.kind, guilds]);
  useEffect(() => {
    setDetail({});
    if (localOnly || !nodeId) return;
    if (known) return;
    if (!profile && !invite && (!guildId || !channel || (local && !message))) return;
    let live = true;
    async function load(id: string, gid: string, cid: string) {
      const room = local ?? (await lookup<Channel[]>(id, `/guilds/${gid}/channels`))
        .find(c => c.id === cid && c.guild_id === gid);
      if (!live || !room) return;
      setDetail({ channel: room });
      if (!message || encrypted) return;
      const rows = await lookup<Message[]>(id, `/channels/${cid}/messages?nearby=${message}&limit=3`);
      const m = rows.find(row => row.id === message && row.channel_id === cid);
      if (!live || !m || m.encryption_version) return;
      const body = m.content.replace(/\|\|[\s\S]*?\|\|/g, "[Spoiler]").replace(/\s+/g, " ").trim();
      setDetail({ channel: room, excerpt: `${m.author} · ${body.slice(0, 180) || uiText("Attachment")}` });
    }
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return;
      observer.disconnect();
      if (profile) {
        void lookupProfile(nodeId, profile).then(person => { if (live) setDetail({ person }); })
          .catch(() => { /* Keep a generic card when the profile is unavailable. */ });
      } else if (invite) {
        void lookup<{ name: string; members: number }>(nodeId, `/guilds/invite-preview?code=${encodeURIComponent(invite)}`)
          .then(info => { if (live) setDetail({ invite: info }); })
          .catch(() => { /* Older nodes still support joining via the invite dialog. */ });
      } else if (guildId && channel) {
        void load(nodeId, guildId, channel).catch(() => { /* Keep the destination card. */ });
      }
    });
    observer.observe(ref.current!);
    return () => { live = false; observer.disconnect(); };
  }, [nodeId, node?.user?.id, guildId, channel, message, invite, profile, known, encrypted, localOnly, local]);

  const server = voice && nodeId && guilds.find(g => g.id === voice.guild &&
    (g._nodeId ?? nodeManager.getActiveNodeId()) === nodeId);
  if (voice && server && channel && nodeId) {
    const count = voice.participants?.length;
    const capacity = voice.user_limit ?? local?.user_limit ?? 0;
    const current = directory?.guild === server.id && directory.node === nodeId ? directory : undefined;
    const roster = voice.members ?? current?.byChannel.get(channel);
    return (
      <a ref={ref} className="link-card internal-card voice-invite" href={serverLink(server.id, nodeId, channel)}
        aria-label={uiText("Join ") + voice.name + uiText(" in ") + server.name}>
        <span className="voice-invite-head">
          <Volume2 size={17} />
          <span className="voice-invite-title">
            <small dir="auto">{server.name}</small>
            <strong dir="auto">{voice.name}</strong>
          </span>
          {count !== undefined && <span className="chan-limit-tag">{capacity > 0 ? count + "/" + capacity : count + uiText(" in voice")}</span>}
          <span className="voice-invite-join">{uiText("Join")}</span>
        </span>
        {voice.participants?.length ? voice.participants.slice(0, 6).map((name, i) => {
          const peer = roster?.find(p => p.username === name && p.channel_id === channel && p.guild_id === server.id);
          const member = peer && current?.members.get(peer.user_id);
          return (
            <span className="voice-invite-member" key={peer?.user_id || i}>
              <Avatar size={23} name={name} nodeId={nodeId} userId={peer?.user_id}
                guildAvatarKey={member?.guild_avatar_key ?? null}
                avatarUpdatedAt={member ? member.avatar_updated_at : peer?.user_id ? "unknown" : null} />
              <span dir="auto" style={{ color: member?.roles?.[0]?.color }}>{member?.nickname || name}</span>
              {peer?.priority && <Star size={12} className="v-badge-prio" aria-label={uiText("Priority speaker")} fill="currentColor" />}
              {peer?.sharing && <Monitor size={14} aria-label={uiText("Sharing screen")} />}
              {(peer?.self_muted || peer?.server_muted) && <MicOff size={13} aria-label={uiText("Muted")} />}
              {(peer?.self_deafened || peer?.server_deafened) && <HeadphoneOff size={13} aria-label={uiText("Deafened")} />}
            </span>
          );
        }) : <span className="voice-invite-status">{voice.participants === null ? uiText("Password required") : uiText("No one in voice yet")}</span>}
        {count !== undefined && count > 6 && <span className="voice-invite-status">+{count - 6} {uiText("more")}</span>}
      </a>
    );
  }
  const room = local ?? detail.channel;
  const person = known ?? (!localOnly && nodeId ? detail.person : undefined);
  const Icon = profile ? UserRound : link.invite ? UserPlus : message ? MessageSquare : room?.kind === "voice" ? Volume2 : channel ? Hash : Server;
  const kind = linkKind(link);
  const name = [detail.invite?.name ?? guild?.name, room && (room.kind === "text" ? "#" : "") + room.name].filter(Boolean).join(" · ");
  return (
    <a ref={ref} className="link-card internal-card" href={url} target="_blank" rel="noopener noreferrer">
      {person ? <Avatar size={40} nodeId={nodeId} userId={person.id} name={person.username}
        guildAvatarKey={null} avatarUpdatedAt={person.avatar_updated_at} /> :
        <span className="internal-icon"><Icon size={20} /></span>}
      <span className="link-card-body">
        <span className="link-site"><span>{kind} · {new URL(link.nodeUrl).host}</span></span>
        <span className="link-title">{person ? "@" + person.username : name || (link.invite ? uiText("Review invitation") : uiText("Open in Tiscord"))}</span>
        {detail.invite && <span className="link-desc">{detail.invite.members} {uiText("members · Review invitation")}</span>}
        {guild && !localOnly && !encrypted && detail.excerpt && <span className="link-desc" dir="auto">{detail.excerpt}</span>}
      </span>
      <ArrowUpRight size={16} />
    </a>
  );
}
