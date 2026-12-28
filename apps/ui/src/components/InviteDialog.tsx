import { t as uiText } from "../lib/i18n";
import { streamerMode, useStreamerMode } from "../lib/streamerMode";
import { Check, Copy, Hash, Volume2 } from "lucide-react";
import { useState } from "react";
import { nodeApi, type Guild, type Friend, type Channel } from "../lib/api";
import { dmGroupIdFor, e2eeManager } from "../lib/crypto/e2eeManager";
import { inviteLink, nodeManager } from "../lib/nodes";
import { serverLink, showCopyLink } from "../lib/internalLinks";
import { toast } from "../lib/toast";
import { Avatar } from "./Avatar";
import { Button, Input, Modal } from "./ui";

export async function copyInvite(link: string) {
  try {
    await navigator.clipboard.writeText(link);
    toast(uiText("Invite link copied"));
  } catch {
    if (streamerMode.isActive()) return toast(uiText("Unable to copy invite"), "error");
    showCopyLink(link);
  }
}

export function InviteDialog({ guild, channel, friends, onClose, membersOnly }: {
  membersOnly?: boolean;
  guild: Guild;
  channel?: Channel;
  friends: Friend[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Record<string, "sending" | "sent" | undefined>>({});
  const nodeId = guild._nodeId ?? nodeManager.getActiveNodeId();
  const hidden = useStreamerMode();
  const link = membersOnly ? serverLink(guild.id, guild._nodeId, channel?.id) : inviteLink(guild.invite_code, guild._nodeId, channel?.id);
  const matches = friends.filter(f => f.username.toLowerCase().includes(query.trim().toLowerCase()));

  async function send(peer: Friend) {
    if (!nodeId || status[peer.id]) return;
    const self = nodeManager.getNode(nodeId)?.user;
    if (!self || nodeId !== nodeManager.getActiveNodeId()) return;
    setStatus(prev => ({ ...prev, [peer.id]: "sending" }));
    try {
      const group = dmGroupIdFor(self.id, peer.id);
      const body = await e2eeManager.encryptPayloadForGroup(nodeId, group, "dm", { v: 1, text: link });
      await nodeApi(nodeId, `/dms/${peer.id}/messages`, "POST", body);
      setStatus(prev => ({ ...prev, [peer.id]: "sent" }));
    } catch (e) {
      setStatus(prev => ({ ...prev, [peer.id]: undefined }));
      toast((e as Error).message, "error");
    }
  }

  return (
    <Modal open onClose={onClose} title={uiText("Invite friends to {server}", { server: guild.name })} size="sm">
      <div className="modal-stack">
        {channel && <div className="invite-target">
          {channel.kind === "voice" ? <Volume2 size={17} /> : <Hash size={17} />}
          <b>{channel.name}</b>
        </div>}
        {friends.length > 0 && <>
          <Input aria-label={uiText("Search friends")} placeholder={uiText("Search friends")} value={query} onValueChange={setQuery} />
          <div className="invite-list">
            {!matches.length && <small className="set-hint">{uiText("No matching friends")}</small>}
            {matches.map(f => (
              <div key={f.id}>
                <Avatar name={f.username} userId={f.id} avatarUpdatedAt={f.avatar_updated_at} online={f.online} size={30} />
                <span className="nav-label">{f.username}</span>
                <Button size="sm" loading={status[f.id] === "sending"} disabled={!!status[f.id]}
                  icon={status[f.id] === "sent" ? <Check size={14} /> : undefined}
                  onClick={() => void send(f)}>
                  {status[f.id] === "sent" ? uiText("Sent") : uiText("Invite")}
                </Button>
              </div>
            ))}
          </div>
        </>}
        <div className="invite-copy">
          <input aria-label={uiText("Invite link")} readOnly value={hidden ? "••••" : link} onFocus={e => e.currentTarget.select()} />
          <Button variant="primary" icon={<Copy size={15} />} onClick={() => copyInvite(link)}>{uiText("Copy")}</Button>
        </div>
        <small className="set-hint">{membersOnly ? uiText("Only server members with access can join this channel.") : uiText("Anyone with this permanent link can join the server. Channel permissions still apply.")}</small>
      </div>
    </Modal>
  );
}
