import { Ban, Check, Crown, Lock, Shield } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import {
  api,
  type ChannelCategory,
  type DmGroup,
  type FriendsResponse,
  type Guild,
  type GuildRole,
  type InstancePolicyResponse,
  type Member,
  nodeApi,
  type ServerTemplate,
  type UserServerQuota,
} from "../lib/api";
import { nodeManager, parseInviteInput, useNodes } from "../lib/nodes";
import { toast } from "../lib/toast";
import { Avatar } from "./Avatar";
import { AccessPicker, type Target } from "./ChannelAccess";
import { Button, Input, Modal, Segmented, Select, Switch } from "./ui";

export type RenameState = {
  allowReset?: boolean;
  maxLength?: number;
  title: string;
  initial: string;
  save: (name: string) => Promise<void>;
} | null;
export function CreateGroupDmModal({
  open,
  friends,
  onClose,
  onCreated,
}: {
  open: boolean;
  friends: FriendsResponse["friends"];
  onClose: () => void;
  onCreated: (g: DmGroup) => void;
}) {
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const encrypted = true;
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setName("");
      setPicked(new Set());
    }
  }, [open]);

  async function submit() {
    if (picked.size === 0 || busy) return;
    setBusy(true);
    try {
      const grp = await api<DmGroup>("/groups", "POST", {
        name: name.trim() || undefined,
        member_ids: [...picked],
        is_encrypted: encrypted,
      });
      toast(`Created group "${grp.name}"`);
      onCreated(grp);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="New Group DM" size="sm">
      <form className="modal-stack" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="field">
          <label htmlFor="gdm-name-in">Group Name (optional)</label>
          <Input
            id="gdm-name-in"
            placeholder="Defaults to member names…"
            maxLength={64}
            value={name}
            onValueChange={setName}
            autoFocus
          />
        </div>
        <div className="field">
          <label>Select Friends ({picked.size} selected)</label>
          {friends.length === 0 ? (
            <p className="set-hint">Add friends first to create a group DM.</p>
          ) : (
            <div className="gdm-friend-pick">
              {friends.map((f) => {
                const on = picked.has(f.id);
                return (
                  <button
                    key={f.id}
                    type="button"
                    className={"assign-role-row" + (on ? " active" : "")}
                    onClick={() =>
                      setPicked((prev) => {
                        const next = new Set(prev);
                        if (next.has(f.id)) next.delete(f.id);
                        else if (next.size < 24) next.add(f.id);
                        return next;
                      })
                    }
                  >
                    <Avatar name={f.username} userId={f.id} avatarUpdatedAt={f.avatar_updated_at} size={24} online={f.online} />
                    <span className="nav-label">{f.username}</span>
                    <span className={"role-check" + (on ? " on" : "")}>
                      {on && <Check size={12} strokeWidth={2.6} />}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <div className="ui-dialog-actions">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={busy} disabled={picked.size === 0}>
            Create Group ({picked.size + 1})
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function AddGroupMemberModal({
  open,
  group,
  friends,
  onClose,
  onUpdated,
}: {
  open: boolean;
  group: DmGroup | null;
  friends: FriendsResponse["friends"];
  onClose: () => void;
  onUpdated: (g: DmGroup) => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const existingIds = new Set((group?.members ?? []).map((m) => m.id));
  const candidates = friends.filter((f) => !existingIds.has(f.id));

  async function add(friendId: string) {
    if (!group || busyId) return;
    setBusyId(friendId);
    try {
      const updated = await api<DmGroup>(`/groups/${group.id}/members`, "POST", { user_id: friendId });
      toast("Friend added to group");
      onUpdated(updated);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Modal open={open && !!group} onClose={onClose} title={group ? `Add Friend to ${group.name}` : "Add Friend"} size="sm">
      <div className="modal-stack">
        {candidates.length === 0 ? (
          <p className="set-hint">All of your friends are already in this group.</p>
        ) : (
          <div className="gdm-friend-pick">
            {candidates.map((f) => (
              <div key={f.id} className="assign-role-row" style={{ justifyContent: "space-between" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Avatar name={f.username} userId={f.id} avatarUpdatedAt={f.avatar_updated_at} size={24} online={f.online} />
                  <span>{f.username}</span>
                </div>
                <Button size="sm" variant="primary" loading={busyId === f.id} onClick={() => void add(f.id)}>
                  Add
                </Button>
              </div>
            ))}
          </div>
        )}
        <div className="ui-dialog-actions">
          <Button variant="ghost" onClick={onClose}>Close</Button>
        </div>
      </div>
    </Modal>
  );
}

export function RenameDialog({ state, onClose }: { state: RenameState; onClose: () => void }) {
  const [name, setName] = useState("");
  useEffect(() => {
    if (state) setName(state.initial);
  }, [state]);
  async function submit() {
    if (!state || (!state.allowReset && !name.trim())) return;
    try {
      await state.save(name.trim());
      onClose();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }
  return (
    <Modal open={!!state} onClose={onClose} title={state?.title ?? "Rename"} size="sm">
      <form className="modal-stack" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <Input aria-label="New name" placeholder={state?.allowReset ? "Use account name" : "Name"} maxLength={state?.maxLength} value={name} onValueChange={setName} autoFocus />
        <div className="ui-dialog-actions">
          {state?.allowReset && <Button variant="ghost" onClick={() => setName("")}>Reset</Button>}
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!state?.allowReset && !name.trim()}>Save</Button>
        </div>
      </form>
    </Modal>
  );
}

const BAN_DELETE_RANGES = [
  { value: "0", label: "Don't delete any messages" },
  { value: "3600", label: "Previous 1 hour" },
  { value: "86400", label: "Previous 24 hours" },
  { value: "604800", label: "Previous 7 days" },
];

export function BanMemberModal({
  target,
  guild,
  onDone,
  onClose,
}: {
  target: Member | null;
  guild: Guild | null;
  onDone: () => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [delSecs, setDelSecs] = useState("0");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (target) {
      setReason("");
      setDelSecs("0");
    }
  }, [target]);

  async function submit() {
    if (!target || !guild || busy) return;
    setBusy(true);
    try {
      const qs = new URLSearchParams({ ban: "true" });
      if (reason.trim()) qs.set("reason", reason.trim());
      if (delSecs !== "0") qs.set("delete_message_secs", delSecs);
      const res = await api<{ deleted_messages?: number }>(`/guilds/${guild.id}/members/${target.id}?${qs.toString()}`, "DELETE");
      const n = res.deleted_messages ?? 0;
      toast(n > 0 ? `Banned ${target.username} and removed ${n} message(s)` : `Banned ${target.username}`);
      onDone();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={!!target && !!guild} onClose={onClose} title={target ? `Ban ${target.username}` : "Ban Member"} size="sm">
      <form className="modal-stack" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <p className="set-hint">They will be removed and prevented from rejoining this server until unbanned.</p>
        <div className="field">
          <label htmlFor="ban-reason-in">Reason (optional)</label>
          <Input
            id="ban-reason-in"
            placeholder="e.g. Repeated spam or rule violation"
            maxLength={200}
            value={reason}
            onValueChange={setReason}
            autoFocus
          />
        </div>
        <div className="field">
          <label>Delete Message History</label>
          <Select aria-label="Delete message history" value={delSecs} onValueChange={setDelSecs} items={BAN_DELETE_RANGES} />
        </div>
        <div className="ui-dialog-actions">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="danger" loading={busy} icon={<Ban size={14} />}>
            Ban Member
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function GuildDialog({
  inviteInput,
  open,
  quota,
  onOpenNodes,
  onClose,
  onDone,
}: {
  open: boolean;
  inviteInput: string;
  quota: UserServerQuota | null;
  onOpenNodes: (code?: string) => void;
  onClose: () => void;
  onDone: (g: Guild, nodeId?: string, channelId?: string) => void;
}) {
  const { nodes, activeNodeId } = useNodes();
  const authedNodes = useMemo(() => nodes.filter((n) => Boolean(n.token)), [nodes]);
  const [targetNodeId, setTargetNodeId] = useState<string>(activeNodeId ?? "");
  const [targetQuota, setTargetQuota] = useState<UserServerQuota | null>(quota);

  const [tab, setTab] = useState("create");
  const [name, setName] = useState("");
  const encrypted = true;
  const [admissionMode, setAdmissionMode] = useState<"auto" | "admin_approve" | "signed_ticket">("auto");
  const [code, setCode] = useState("");
  const [tplCode, setTplCode] = useState("");
  const [tplPreview, setTplPreview] = useState<ServerTemplate | null>(null);
  const [tplServerName, setTplServerName] = useState("");
  const [loadingTpl, setLoadingTpl] = useState(false);
  const [busy, setBusy] = useState(false);

  const effectiveNodeId =
    targetNodeId && authedNodes.some((n) => n.id === targetNodeId)
      ? targetNodeId
      : (activeNodeId && authedNodes.some((n) => n.id === activeNodeId) ? activeNodeId : authedNodes[0]?.id ?? "");
  const effectiveNode = authedNodes.find((n) => n.id === effectiveNodeId) ?? null;
  const activeQuota = effectiveNodeId === activeNodeId ? (targetQuota ?? quota) : targetQuota;
  const canCreate = activeQuota ? activeQuota.can_create_servers : true;
  const hubName = activeQuota?.primary_guild_name || "the main server";
  const supportsPqE2ee = effectiveNode ? effectiveNode.capabilities.includes("pq-e2ee-v1") : true;

  useEffect(() => {
    if (!open) return;
    const defId = activeNodeId || authedNodes[0]?.id || "";
    setTargetNodeId(defId);
    setCode(inviteInput);
    setTargetQuota(quota);
    setAdmissionMode("auto");
  }, [open]); // Initialize only when opened. effectiveNodeId handles a removed node.

  useEffect(() => {
    if (!open || !effectiveNodeId) return;
    let live = true;
    nodeApi<InstancePolicyResponse>(effectiveNodeId, "/instance/policy")
      .then((res) => {
        if (live) setTargetQuota(res.quota);
      })
      .catch(() => {
        if (live) setTargetQuota(null);
      });
    return () => { live = false; };
  }, [open, effectiveNodeId]);

  useEffect(() => {
    if (open) {
      setTab(inviteInput || (activeQuota && !activeQuota.can_create_servers) ? "join" : "create");
    }
  }, [open, inviteInput, activeQuota?.can_create_servers]);

  async function run(p: Promise<Guild>, nid?: string) {
    setBusy(true);
    try {
      const g = await p;
      onDone(g, nid ?? (effectiveNodeId || undefined));
      setName("");
      setCode("");
      setTplCode("");
      setTplPreview(null);
      setTplServerName("");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function joinWithCode() {
    const parsed = parseInviteInput(code);
    if (!parsed.code) return;
    setBusy(true);
    try {
      let joinNodeId = effectiveNodeId;
      if (parsed.nodeUrl) {
        const existing = nodeManager.findNodeByUrl(parsed.nodeUrl);
        if (existing) {
          if (!existing.token) {
            toast(`Please sign in to "${nodeManager.nodeDisplayName(existing)}" first`, "error");
            onOpenNodes(code);
            return;
          }
          joinNodeId = existing.id;
        } else {
          const added = await nodeManager.addNode(parsed.nodeUrl, { activate: false });
          toast(`Sign in to "${nodeManager.nodeDisplayName(added)}" to complete joining "${parsed.code}"`);
          onOpenNodes(code);
          return;
        }
      }
      const g = await (joinNodeId
        ? nodeApi<Guild>(joinNodeId, "/guilds/join", "POST", { code: parsed.code })
        : api<Guild>("/guilds/join", "POST", { code: parsed.code }));
      // Preserve optional out-of-band E2EE invite ticket in sessionStorage so E2EE handshake can present proof.
      if (parsed.ticket) {
        try {
          sessionStorage.setItem(`tiscord.e2ee_ticket.${g.id}`, parsed.ticket);
        } catch { /* ignore */ }
      }
      onDone(g, joinNodeId || undefined, parsed.channelId);
      setCode("");
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function previewTemplate() {
    if (!tplCode.trim() || loadingTpl) return;
    setLoadingTpl(true);
    setTplPreview(null);
    try {
      const t = await (effectiveNodeId
        ? nodeApi<ServerTemplate>(effectiveNodeId, `/templates/${encodeURIComponent(tplCode.trim())}`)
        : api<ServerTemplate>(`/templates/${encodeURIComponent(tplCode.trim())}`));
      setTplPreview(t);
      if (!tplServerName.trim()) setTplServerName(t.name);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setLoadingTpl(false);
    }
  }

  const nodeSelector = authedNodes.length > 1 && (
    <div className="field">
      <label>Account</label>
      <Select
        aria-label="Account"
        value={effectiveNodeId}
        onValueChange={setTargetNodeId}
        items={authedNodes.map((n) => ({
          value: n.id,
          label: `${n.user?.username ?? "Account"} · ${nodeManager.nodeDisplayName(n)}`,
        }))}
      />
    </div>
  );

  const quotaBanner = activeQuota ? (
    activeQuota.max_owned_servers < 0 ? (
      <div className="quota-banner">
        <Crown size={14} strokeWidth={2} />
        <span>
          {activeQuota.is_instance_admin ? "Main Server Admin" : `Role in ${hubName}`} · Unlimited servers ({activeQuota.owned_servers_count} owned)
        </span>
      </div>
    ) : activeQuota.can_create_servers ? (
      <div className="quota-banner">
        <Shield size={14} strokeWidth={2} />
        <span>
          Server Quota: <b>{activeQuota.owned_servers_count} / {activeQuota.max_owned_servers}</b> owned (via {hubName})
        </span>
      </div>
    ) : (
      <div className="quota-banner blocked">
        <Lock size={14} strokeWidth={2} />
        <span>
          {activeQuota.max_owned_servers === 0
            ? `Creating servers is restricted by roles in ${hubName}. You can still join servers using an invite code.`
            : `Server creation limit reached (${activeQuota.owned_servers_count}/${activeQuota.max_owned_servers}). Ask an admin in ${hubName} for a higher role.`}
        </span>
      </div>
    )
  ) : null;

  return (
    <Modal open={open} onClose={onClose} title="Add a Server" size="sm">
      <div className="modal-stack">
        <Segmented
          block
          aria-label="Create, join, or use template"
          items={[
            { value: "create", label: "Create" },
            { value: "join", label: "Join Code" },
            { value: "template", label: "Use Template" },
          ]}
          value={tab}
          onValueChange={setTab}
        />
        {tab === "create" ? (
          <form
            className="modal-stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (canCreate && name.trim()) {
                const body = {
                  name: name.trim(),
                  is_encrypted: encrypted,
                  e2ee_admission_mode: encrypted ? admissionMode : undefined,
                };
                void run(
                  effectiveNodeId
                    ? nodeApi<Guild>(effectiveNodeId, "/guilds", "POST", body)
                    : api<Guild>("/guilds", "POST", body),
                  effectiveNodeId || undefined,
                );
              }
            }}
          >
            {nodeSelector}
            {quotaBanner}
            <div className="field">
              <label htmlFor="gname">Server name</label>
              <Input id="gname" placeholder="e.g. Squad IR, EU Gaming, Private" value={name} onValueChange={setName} disabled={!canCreate} autoFocus />
            </div>

            {encrypted && (
              <div className="field">
                <label>New device approval</label>
                <Select
                  aria-label="Key admission policy"
                  value={admissionMode}
                  onValueChange={(v) => setAdmissionMode(v as "auto" | "admin_approve" | "signed_ticket")}
                  items={[
                    { value: "auto", label: "Automatic (default — no approval needed)" },
                    { value: "admin_approve", label: "Signed owner approval" },
                    { value: "signed_ticket", label: "Owner approval or single-use device ticket" },
                  ]}
                />
              </div>
            )}

            <Button type="submit" variant="primary" loading={busy} disabled={!canCreate || !supportsPqE2ee || !name.trim() || effectiveNode?.status === "offline"} block>
              {effectiveNode?.status === "offline"
                ? "Selected Node Offline"
                : canCreate
                  ? "Create Server"
                  : "Creation Restricted"}
            </Button>
          </form>
        ) : tab === "join" ? (
          <form className="modal-stack" onSubmit={(e) => { e.preventDefault(); if (code.trim()) void joinWithCode(); }}>
            {nodeSelector}
            <div className="field">
              <label htmlFor="gcode">Invite link or code</label>
              <Input
                id="gcode"
                placeholder="a1b2c3d4 or a1b2c3d4@de.example.com"
                value={code}
                onValueChange={setCode}
                autoFocus
              />
              <small className="set-hint">
                {parseInviteInput(code).nodeUrl
                  ? `Join on ${parseInviteInput(code).nodeUrl}. Voice connections require confirmation.`
                  : "Paste a server, text channel or voice invite link, or enter a code."}
              </small>
            </div>
            <Button type="submit" variant="primary" loading={busy} disabled={!code.trim()} block>Join Server</Button>
          </form>
        ) : (
          <form
            className="modal-stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (tplPreview && tplServerName.trim()) {
                if (canCreate) {
                  void run(
                    effectiveNodeId
                      ? nodeApi<Guild>(effectiveNodeId, `/templates/${encodeURIComponent(tplPreview.code)}/apply`, "POST", {
                          name: tplServerName.trim(),
                        })
                      : api<Guild>(`/templates/${encodeURIComponent(tplPreview.code)}/apply`, "POST", {
                          name: tplServerName.trim(),
                        }),
                    effectiveNodeId || undefined,
                  );
                }
              } else {
                void previewTemplate();
              }
            }}
          >
            {nodeSelector}
            {quotaBanner}
            <div className="field">
              <label htmlFor="tpl-code-in">Template code</label>
              <div className="srv-upload-row">
                <Input id="tpl-code-in" placeholder="e.g. tpl_ab12cd34ef" value={tplCode} onValueChange={setTplCode} autoFocus />
                <Button type="button" size="md" variant="secondary" loading={loadingTpl} disabled={!tplCode.trim()} onClick={() => void previewTemplate()}>
                  Load
                </Button>
              </div>
            </div>
            {tplPreview && (
              <>
                <div className="tpl-preview-box">
                  <b>{tplPreview.name}</b>
                  {tplPreview.description && <small>{tplPreview.description}</small>}
                  <small>
                    {tplPreview.summary.categories} categories · {tplPreview.summary.channels} channels · {tplPreview.summary.roles} roles
                  </small>
                  {tplPreview.summary.channel_names.length > 0 && (
                    <div className="tpl-chips">
                      {tplPreview.summary.channel_names.map((cn, idx) => (
                        <span key={idx} className="tpl-chip">{cn}</span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="field">
                  <label htmlFor="tpl-srv-name">New Server Name</label>
                  <Input id="tpl-srv-name" placeholder="Name for your new server" maxLength={64} value={tplServerName} onValueChange={setTplServerName} disabled={!canCreate} />
                </div>
                <Button type="submit" variant="primary" loading={busy} disabled={!canCreate || !tplServerName.trim()} block>
                  {canCreate ? "Create Server from Template" : "Creation Restricted"}
                </Button>
              </>
            )}
          </form>
        )}
      </div>
    </Modal>
  );
}

export function ChannelDialog({
  open, roles, members, selfId, supportsPrivate,
  guild,
  categories,
  defaultKind,
  defaultCategoryId,
  onClose,
  onDone,
}: {
  open: boolean;
  roles: GuildRole[];
  members: Member[];
  selfId: string;
  supportsPrivate: boolean;
  guild: Guild | null;
  categories: ChannelCategory[];
  defaultKind: "text" | "voice";
  defaultCategoryId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [privateChannel, setPrivateChannel] = useState(false);
  const [access, setAccess] = useState<Target[]>([]);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<string>(defaultKind);
  const [catId, setCatId] = useState<string>(defaultCategoryId);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setPrivateChannel(false);
      setAccess([]);
      setKind(defaultKind);
      setCatId(defaultCategoryId);
    }
  }, [defaultCategoryId, defaultKind, open, guild?.id]);

  async function create() {
    if (!guild || !name.trim() || busy || (privateChannel && !supportsPrivate)) return;
    setBusy(true);
    try {
      const route = privateChannel ? "private-channels" : "channels";
      await api(`/guilds/${guild.id}/${route}`, "POST", {
        role_ids: privateChannel ? access.filter(t => t.type === "role").map(t => t.id) : undefined,
        user_ids: privateChannel ? access.filter(t => t.type === "member").map(t => t.id) : undefined,
        name: name.trim(),
        kind,
        category_id: catId || undefined,
      });
      setName("");
      onDone();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Create Channel" size="md">
      <form className="modal-stack" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <Segmented
          block
          aria-label="Channel type"
          items={[{ value: "text", label: "# Text" }, { value: "voice", label: "Voice" }]}
          value={kind}
          onValueChange={setKind}
        />
        <div className="field">
          <label htmlFor="cname">Channel name</label>
          <Input id="cname" placeholder={kind === "text" ? "general-chat" : "Voice Lounge"} value={name} onValueChange={setName} autoFocus />
        </div>
        {categories.length > 0 && (
          <div className="field">
            <label>Category</label>
            <Select
              aria-label="Channel category"
              value={catId || "__none__"}
              onValueChange={(v) => setCatId(v === "__none__" ? "" : v)}
              items={[
                { value: "__none__", label: "Uncategorized" },
                ...categories.map((c) => ({ value: c.id, label: c.name })),
              ]}
            />
          </div>
        )}
        {supportsPrivate && <div className="set-toggle access-privacy">
          <div>
            <div className="set-title"><Lock size={15}/> Private Channel</div>
            <div className="set-hint">Only you, administrators and the roles or members you select can see this channel.</div>
          </div>
          <Switch aria-label="Private Channel" disabled={busy} checked={privateChannel} onCheckedChange={setPrivateChannel}/>
        </div>}
        {privateChannel && <AccessPicker roles={roles} members={members.filter(m => m.id !== selfId)}
          selected={access} disabled={busy} onPick={t => setAccess(prev => {
            const rest = prev.filter(item => item.id !== t.id || item.type !== t.type);
            return rest.length === prev.length ? [...prev, t] : rest;
          })}/>}
        <Button type="submit" variant="primary" loading={busy} disabled={!name.trim()} block>Create Channel</Button>
      </form>
    </Modal>
  );
}
