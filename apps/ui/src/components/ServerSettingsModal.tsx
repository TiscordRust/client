import { formatLocale } from "../lib/i18n";
import { t as uiText } from "../lib/i18n";
import { useStreamerMode } from "../lib/streamerMode";
import { useSort } from "../lib/sort";
import { inviteLink } from "../lib/nodes";
import { copyInvite } from "./InviteDialog";
// Unified 11-tab Discord-grade Server Settings Hub:
// Overview (Icon/Banner/Description/AFK), Roles (Hoist/Icon/Reorder), Members Management,
// AutoMod, Managed Invites, Custom Emojis, Custom Stickers, Soundboard, Server Templates, Bans, Audit Log.
import {
  ArrowDown,
  ArrowUp,
  Ban,
  Camera,
  Check,
  Clock,
  Copy,
  GripVertical,
  Image as ImageIcon,
  Layers,
  Link2,
  Lock,
  AudioLines,
  UserPen,
  Play,
  Plus,
  ScrollText,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Smile,
  Sticker,
  Trash2,
  Upload,
  UserMinus,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  api,
  type AuditLogEntry,
  type AutoModConfig,
  type BanEntry,
  type Channel,
  emojiUrl,
  type Guild,
  guildBannerUrl,
  type GuildEmoji,
  guildIconUrl,
  type GuildInvite,
  type GuildRole,
  type GuildSticker,
  type Member,
  type ServerTemplate,
  type SoundboardClip,
  stickerUrl,
  uploadGuildBanner,
  uploadGuildEmoji,
  uploadGuildIcon,
  uploadGuildSound,
  uploadGuildSticker,
} from "../lib/api";
import { hasPermBit, setPermBit, clearPermBit, hasPerm, PERM, PERMISSION_LIST, ROLE_COLORS } from "../lib/permissions";
import { playSoundboardClip } from "../lib/sound";
import { toast } from "../lib/toast";
import { Avatar } from "./Avatar";
import { AvatarCropModal } from "./AvatarCropModal";
import { ActionButton, Button, Input, LimitSlider, Modal, Segmented, Select, Spinner, Switch } from "./ui";

export type ServerSettingsTab =
  | "overview"
  | "roles"
  | "members"
  | "security"
  | "automod"
  | "invites"
  | "emojis"
  | "stickers"
  | "soundboard"
  | "templates"
  | "bans"
  | "audit";

const VERIFICATION_OPTS = [
  { value: "0", label: "None — Unrestricted chat" },
  { value: "1", label: "Low — Account must be 5+ minutes old" },
  { value: "2", label: "Medium — Member of server for 10+ minutes" },
];

const PERM_GROUPS = ["General", "Text", "Voice & Moderation"] as const;
const ROLE_ICON_PRESETS = ["👑", "🛡️", "⚔️", "⭐", "🎮", "🔥", "💎", "🎵", "🚀", "⚡"];

const AFK_TIMEOUTS = [
  { value: "0", label: "Disabled (No auto-move)" },
  { value: "60", label: "1 minute" },
  { value: "300", label: "5 minutes" },
  { value: "900", label: "15 minutes" },
  { value: "1800", label: "30 minutes" },
];

const INVITE_EXPIRY = [
  { value: "0", label: "Never expires" },
  { value: "1800", label: "30 minutes" },
  { value: "3600", label: "1 hour" },
  { value: "86400", label: "24 hours" },
  { value: "604800", label: "7 days" },
];

const INVITE_USES = [
  { value: "0", label: "Unlimited uses" },
  { value: "1", label: "1 use" },
  { value: "5", label: "5 uses" },
  { value: "10", label: "10 uses" },
  { value: "25", label: "25 uses" },
];

const AUTOMOD_TIMEOUTS = [
  { value: "60", label: "1 minute" },
  { value: "300", label: "5 minutes" },
  { value: "900", label: "15 minutes" },
  { value: "3600", label: "1 hour" },
  { value: "86400", label: "24 hours" },
];

function fmtDate(ts: number): string {
  return new Date(ts * 1000).toLocaleString(formatLocale(), {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fmtShortDate(ts?: number): string {
  if (!ts) return "—";
  return new Date(ts * 1000).toLocaleDateString(formatLocale(), {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function ServerSettingsModal({
  open,
  initialTab = "overview",
  guild,
  selfId,
  voiceChannels,
  members,
  roles,
  emojis,
  stickers,
  sounds,
  myPerms,
  canActOnMember,
  onSetNickname,
  onAssignRoles,
  onTimeoutMember,
  onKickMember,
  onBanMember,
  onReloadAll,
  onOpenE2ee,
  onClose,
}: {
  open: boolean;
  initialTab?: ServerSettingsTab;
  guild: Guild | null;
  selfId: string;
  voiceChannels: Channel[];
  members: Member[];
  roles: GuildRole[];
  emojis: GuildEmoji[];
  stickers: GuildSticker[];
  sounds: SoundboardClip[];
  myPerms: number;
  canActOnMember: (m: Member) => boolean;
  onSetNickname: (m: Member) => void;
  onAssignRoles: (m: Member) => void;
  onTimeoutMember: (m: Member, secs: number) => void;
  onKickMember: (m: Member) => void;
  onBanMember: (m: Member) => void;
  onReloadAll: () => void;
  onOpenE2ee?: () => void;
  onClose: () => void;
}) {
  const hideCodes = useStreamerMode();
  const canServer = hasPerm(myPerms, PERM.MANAGE_SERVER);
  const canRoles = hasPerm(myPerms, PERM.MANAGE_ROLES);
  const canInvites = canServer || hasPerm(myPerms, PERM.CREATE_INVITES);
  const canExpressions = canServer || hasPerm(myPerms, PERM.MANAGE_EXPRESSIONS);
  const canKick = hasPerm(myPerms, PERM.KICK_MEMBERS);
  const canBans = hasPerm(myPerms, PERM.BAN_MEMBERS);
  const canNickname = hasPerm(myPerms, PERM.MANAGE_NICKNAMES);
  const canMembers = canServer || (!guild?.hide_members && (canNickname || canRoles || canKick || canBans));
  const canAudit = canServer || hasPerm(myPerms, PERM.VIEW_AUDIT_LOG);
  const isOwner = guild?.owner_id === selfId;
  const canSecurity = canServer || isOwner;

  const [tab, setTab] = useState<ServerSettingsTab>(initialTab);

  useEffect(() => {
    if (!open) return;
    const allowed: ServerSettingsTab[] = [
      ...(canServer ? (["overview", "automod", "templates"] as ServerSettingsTab[]) : []),
      ...(canRoles ? (["roles"] as ServerSettingsTab[]) : []),
      ...(canMembers ? (["members"] as ServerSettingsTab[]) : []),
      ...(canSecurity ? (["security"] as ServerSettingsTab[]) : []),
      ...(canInvites ? (["invites"] as ServerSettingsTab[]) : []),
      ...(canExpressions ? (["emojis", "stickers", "soundboard"] as ServerSettingsTab[]) : []),
      ...(canBans ? (["bans"] as ServerSettingsTab[]) : []),
      ...(canAudit ? (["audit"] as ServerSettingsTab[]) : []),
    ];
    if (!allowed.includes(tab)) {
      if (allowed.length > 0) setTab(allowed[0]);
      else onClose();
    }
  }, [open, tab, canServer, canRoles, canMembers, canSecurity, canInvites, canExpressions, canBans, canAudit, onClose]);

  // Overview state
  const [serverName, setServerName] = useState("");
  const [serverDesc, setServerDesc] = useState("");
  const [afkChanId, setAfkChanId] = useState("__none__");
  const [afkSecs, setAfkSecs] = useState("300");
  const [busy, setBusy] = useState(false);

  // Guild Icon & Banner cropper state
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [cropTarget, setCropTarget] = useState<"icon" | "banner">("icon");
  const iconFileRef = useRef<HTMLInputElement>(null);
  const bannerFileRef = useRef<HTMLInputElement>(null);

  // Roles editor state
  const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null);
  const [roleName, setRoleName] = useState("");
  const [roleColor, setRoleColor] = useState("#5865f2");
  const [rolePerms, setRolePerms] = useState(0);
  const [roleHoist, setRoleHoist] = useState(false);
  const [roleIcon, setRoleIcon] = useState("");

  const { dragging, dropHint, startDrag } = useSort((source, hint) => {
    if (source.kind === "role" && hint.position !== "inside") handleRoleDrop(source.id, hint.targetId, hint.position);
  });

  // Security state
  const [verLevel, setVerLevel] = useState("0");
  const [hideMembers, setHideMembers] = useState(false);
  const [invitesPaused, setInvitesPaused] = useState(false);
  const [e2eeAdmissionMode, setE2eeAdmissionMode] = useState<"auto" | "admin_approve" | "signed_ticket">("auto");
  const [transferTarget, setTransferTarget] = useState("");
  const [transferPw, setTransferPw] = useState("");

  // Members tab state
  const [memberSearch, setMemberSearch] = useState("");
  const [memberRoleFilter, setMemberRoleFilter] = useState("__all__");

  // AutoMod state
  const [automod, setAutomod] = useState<AutoModConfig>({
    enabled: false,
    blocked_words: [],
    block_links: false,
    max_mentions: 0,
    action: "block",
    timeout_secs: 300,
  });
  const [automodWordsText, setAutomodWordsText] = useState("");

  // Invites state
  const [invites, setInvites] = useState<GuildInvite[]>([]);
  const [invExp, setInvExp] = useState("86400");
  const [invUses, setInvUses] = useState("0");

  // Emojis upload state
  const [emojiName, setEmojiName] = useState("");
  const emojiFileRef = useRef<HTMLInputElement>(null);

  // Stickers upload state
  const [stickerName, setStickerName] = useState("");
  const [stickerDesc, setStickerDesc] = useState("");
  const stickerFileRef = useRef<HTMLInputElement>(null);

  // Soundboard upload state
  const [soundName, setSoundName] = useState("");
  const [soundEmoji, setSoundEmoji] = useState("🔊");
  const soundFileRef = useRef<HTMLInputElement>(null);

  // Templates state
  const [templates, setTemplates] = useState<ServerTemplate[]>([]);
  const [tplName, setTplName] = useState("");
  const [tplDesc, setTplDesc] = useState("");

  // Bans & Audit Log state
  const [bans, setBans] = useState<BanEntry[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loadingSub, setLoadingSub] = useState(false);

  useEffect(() => {
    if (!open || !guild) return;
    setTab(initialTab);
    setServerName(guild.name);
    setServerDesc(guild.description ?? "");
    setAfkChanId(guild.afk_channel_id || "__none__");
    setAfkSecs(String(guild.afk_timeout_secs ?? 300));
    setVerLevel(String(guild.verification_level ?? 0));
    setInvitesPaused(Boolean(guild.invites_paused));
    setHideMembers(Boolean(guild.hide_members));
    setE2eeAdmissionMode(guild.e2ee_admission_mode ?? "auto");
    setMemberSearch("");
    setMemberRoleFilter("__all__");
    setTransferTarget("");
    setTransferPw("");
  }, [open, guild?.id, initialTab]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open || !guild) return;
    setServerName(guild.name);
    setServerDesc(guild.description ?? "");
    setAfkChanId(guild.afk_channel_id || "__none__");
    setAfkSecs(String(guild.afk_timeout_secs ?? 300));
    setVerLevel(String(guild.verification_level ?? 0));
    setInvitesPaused(Boolean(guild.invites_paused));
    setHideMembers(Boolean(guild.hide_members));
    setE2eeAdmissionMode(guild.e2ee_admission_mode ?? "auto");
  }, [guild?.name, guild?.description, guild?.afk_channel_id, guild?.afk_timeout_secs, guild?.verification_level, guild?.invites_paused, guild?.hide_members]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedRole = roles.find((r) => r.id === selectedRoleId) ?? roles[0] ?? null;

  useEffect(() => {
    if (!selectedRole) return;
    setSelectedRoleId(selectedRole.id);
    setRoleName(selectedRole.name);
    setRoleColor(selectedRole.color);
    setRolePerms(selectedRole.permissions);
    setRoleHoist(Boolean(selectedRole.hoist));
    setRoleIcon(selectedRole.icon ?? "");
  }, [selectedRole?.id, selectedRole?.name, selectedRole?.color, selectedRole?.permissions, selectedRole?.hoist, selectedRole?.icon]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadTabData = useCallback(async () => {
    if (!open || !guild) return;
    if (tab === "invites" && canInvites) {
      setLoadingSub(true);
      api<GuildInvite[]>(`/guilds/${guild.id}/invites`).then(setInvites).catch(() => {}).finally(() => setLoadingSub(false));
    } else if (tab === "automod" && canServer) {
      setLoadingSub(true);
      api<AutoModConfig>(`/guilds/${guild.id}/automod`)
        .then((cfg) => {
          setAutomod(cfg);
          setAutomodWordsText(cfg.blocked_words.join(", "));
        })
        .catch(() => {})
        .finally(() => setLoadingSub(false));
    } else if (tab === "templates" && canServer) {
      setLoadingSub(true);
      api<ServerTemplate[]>(`/guilds/${guild.id}/templates`).then(setTemplates).catch(() => {}).finally(() => setLoadingSub(false));
    } else if (tab === "bans" && canBans) {
      setLoadingSub(true);
      api<BanEntry[]>(`/guilds/${guild.id}/bans`).then(setBans).catch(() => {}).finally(() => setLoadingSub(false));
    } else if (tab === "audit" && canAudit) {
      setLoadingSub(true);
      api<AuditLogEntry[]>(`/guilds/${guild.id}/audit-logs`).then(setAuditLogs).catch(() => {}).finally(() => setLoadingSub(false));
    }
  }, [canAudit, canBans, canInvites, canServer, guild, open, tab]);

  useEffect(() => {
    void loadTabData();
  }, [loadTabData]);

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return members.filter((m) => {
      if (q && !m.username.toLowerCase().includes(q) && !m.nickname?.toLowerCase().includes(q)) return false;
      if (memberRoleFilter === "__staff__") return m.role === "owner" || m.role === "admin";
      if (memberRoleFilter !== "__all__") return Boolean(m.roles?.some((r) => r.id === memberRoleFilter));
      return true;
    });
  }, [memberRoleFilter, memberSearch, members]);

  if (!guild) return null;

  const customRolesOrdered = roles.filter((r) => !r.is_default);
  const ownRoles = members.find(m => m.id === selfId)?.roles ?? [];
  const rank = hasPerm(myPerms, PERM.ADMINISTRATOR) ? Infinity : Math.max(0, ...ownRoles.map(r => r.position));
  const firstMovable = customRolesOrdered.findIndex(r => r.position < rank);
  const selectedCustomIdx = selectedRole && !selectedRole.is_default
    ? customRolesOrdered.findIndex((r) => r.id === selectedRole.id)
    : -1;

  // ---- Handlers ----
  async function saveOverview() {
    if (!guild || !serverName.trim() || busy) return;
    setBusy(true);
    try {
      await api(`/guilds/${guild.id}`, "PATCH", {
        name: serverName.trim(),
        description: serverDesc.trim(),
        afk_channel_id: afkChanId === "__none__" ? "" : afkChanId,
        afk_timeout_secs: Number.parseInt(afkSecs, 10) || 0,
      });
      toast(uiText("Server settings saved"));
      onReloadAll();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  function handleBrandPick(target: "icon" | "banner", file: File | undefined | null) {
    if (!file) return;
    if (iconFileRef.current) iconFileRef.current.value = "";
    if (bannerFileRef.current) bannerFileRef.current.value = "";
    if (!file.type.startsWith("image/")) {
      toast(uiText("Please choose an image file"), "error");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast(uiText("Source image exceeds the 10 MB limit"), "error");
      return;
    }
    setCropTarget(target);
    setCropFile(file);
  }

  async function uploadCroppedBrand(cropped: File) {
    if (!guild) return;
    setBusy(true);
    try {
      if (cropTarget === "icon") {
        await uploadGuildIcon(guild.id, cropped);
        toast(uiText("Server icon updated"));
      } else {
        await uploadGuildBanner(guild.id, cropped);
        toast(uiText("Server banner updated"));
      }
      setCropFile(null);
      onReloadAll();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function removeBrand(target: "icon" | "banner") {
    if (!guild || busy) return;
    setBusy(true);
    try {
      await api(`/guilds/${guild.id}/${target}`, "DELETE");
      toast(target === "icon" ? uiText("Server icon removed") : uiText("Server banner removed"));
      onReloadAll();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function createRole() {
    if (!guild || busy) return;
    setBusy(true);
    try {
      const created = await api<GuildRole>(`/guilds/${guild.id}/roles`, "POST", {
        name: uiText("New Role"),
        color: ROLE_COLORS[roles.length % ROLE_COLORS.length],
        permissions: 0,
        hoist: false,
        icon: "",
      });
      setSelectedRoleId(created.id);
      onReloadAll();
      toast(uiText("Role created"));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function saveRole() {
    if (!guild || !selectedRole || busy) return;
    setBusy(true);
    try {
      const body: Record<string, unknown> = {
        name: selectedRole.is_default ? undefined : roleName.trim(),
        color: roleColor,
        permissions: rolePerms,
        hoist: selectedRole.is_default ? false : roleHoist,
        icon: selectedRole.is_default ? "" : roleIcon.trim(),
      };
      await api(`/guilds/${guild.id}/roles/${selectedRole.id}`, "PATCH", body);
      onReloadAll();
      toast(uiText("Role saved"));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function saveServerSecurity() {
    if (!guild || busy) return;
    setBusy(true);
    try {
      await api(`/guilds/${guild.id}`, "PATCH", {
        verification_level: Number.parseInt(verLevel, 10) || 0,
        invites_paused: invitesPaused,
        hide_members: hideMembers,
        ...(isOwner ? { e2ee_admission_mode: e2eeAdmissionMode } : {}),
      });
      onReloadAll();
      toast(uiText("Server security settings saved"));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function transferServerOwnership() {
    if (!guild || !transferTarget || !transferPw || busy) return;
    setBusy(true);
    try {
      await api(`/guilds/${guild.id}/transfer`, "POST", {
        target_user_id: transferTarget,
        password: transferPw,
      });
      setTransferTarget("");
      setTransferPw("");
      onReloadAll();
      toast(uiText("Server ownership transferred"));
      onClose();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function reorderRolesByIds(nextIds: string[]) {
    if (!guild || busy || nextIds.length === 0) return;
    setBusy(true);
    try {
      await api(`/guilds/${guild.id}/roles/reorder`, "PUT", { ids: nextIds });
      onReloadAll();
      toast(uiText("Role order updated"));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function reorderSelectedRole(dir: -1 | 1) {
    if (!guild || !selectedRole || selectedCustomIdx < 0 || busy) return;
    const swapIdx = selectedCustomIdx + dir;
    if (swapIdx < 0 || swapIdx >= customRolesOrdered.length) return;
    const ids = customRolesOrdered.map((r) => r.id);
    const [moved] = ids.splice(selectedCustomIdx, 1);
    ids.splice(swapIdx, 0, moved);
    await reorderRolesByIds(ids);
  }

  function handleRoleDrop(draggedId: string, targetId: string, pos: "before" | "after") {
    if (draggedId === targetId) return;
    const ids = customRolesOrdered.map((r) => r.id).filter((id) => id !== draggedId);
    const idx = ids.indexOf(targetId);
    if (idx < 0) return;
    ids.splice(pos === "after" ? idx + 1 : idx, 0, draggedId);
    if (ids.some((id, i) => customRolesOrdered[i].id !== id)) void reorderRolesByIds(ids);
  }

  async function deleteRole() {
    if (!guild || !selectedRole || selectedRole.is_default || busy) return;
    setBusy(true);
    try {
      await api(`/guilds/${guild.id}/roles/${selectedRole.id}`, "DELETE");
      setSelectedRoleId(null);
      onReloadAll();
      toast(uiText("Role deleted"));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function saveAutoMod() {
    if (!guild || busy) return;
    setBusy(true);
    try {
      const words = automodWordsText
        .split(/[,\n]/)
        .map((w) => w.trim())
        .filter(Boolean);
      const updated = await api<AutoModConfig>(`/guilds/${guild.id}/automod`, "PUT", {
        ...automod,
        blocked_words: words,
      });
      setAutomod(updated);
      setAutomodWordsText(updated.blocked_words.join(", "));
      toast(uiText("AutoMod settings saved"));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function createInvite() {
    if (!guild || busy) return;
    setBusy(true);
    try {
      const created = await api<GuildInvite>(`/guilds/${guild.id}/invites`, "POST", {
        max_uses: Number.parseInt(invUses, 10) || 0,
        expires_in_secs: Number.parseInt(invExp, 10) || 0,
      });
      setInvites((prev) => [created, ...prev]);
      await copyInvite(inviteLink(created.code, guild._nodeId));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function revokeInvite(code: string) {
    if (!guild) return;
    try {
      await api(`/guilds/${guild.id}/invites/${encodeURIComponent(code)}`, "DELETE");
      setInvites((prev) => prev.filter((x) => x.code !== code));
      toast(uiText("Invite revoked"));
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  async function handleEmojiFile(file: File | undefined) {
    if (!guild || !file) return;
    const base = (emojiName.trim() || file.name.replace(/\.[^.]+$/, "")).replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 32);
    if (base.length < 2) {
      toast(uiText("Enter an emoji name (2-32 letters/numbers/_)"), "error");
      return;
    }
    setBusy(true);
    try {
      await uploadGuildEmoji(guild.id, base, file);
      setEmojiName("");
      onReloadAll();
      toast(uiText("Uploaded :{0}:", { 0: base }));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
      if (emojiFileRef.current) emojiFileRef.current.value = "";
    }
  }

  async function removeEmoji(id: string) {
    if (!guild) return;
    try {
      await api(`/guilds/${guild.id}/emojis/${id}`, "DELETE");
      onReloadAll();
      toast(uiText("Emoji removed"));
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  async function handleStickerFile(file: File | undefined) {
    if (!guild || !file) return;
    const cleanName = (stickerName.trim() || file.name.replace(/\.[^.]+$/, "")).slice(0, 32);
    if (!cleanName) {
      toast(uiText("Enter a sticker name"), "error");
      return;
    }
    setBusy(true);
    try {
      await uploadGuildSticker(guild.id, cleanName, stickerDesc.trim(), file);
      setStickerName("");
      setStickerDesc("");
      onReloadAll();
      toast(uiText("Uploaded sticker \"{0}\"", { 0: cleanName }));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
      if (stickerFileRef.current) stickerFileRef.current.value = "";
    }
  }

  async function removeSticker(id: string) {
    if (!guild) return;
    try {
      await api(`/guilds/${guild.id}/stickers/${id}`, "DELETE");
      onReloadAll();
      toast(uiText("Sticker removed"));
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  async function handleSoundFile(file: File | undefined) {
    if (!guild || !file) return;
    const cleanName = (soundName.trim() || file.name.replace(/\.[^.]+$/, "")).slice(0, 32);
    if (!cleanName) {
      toast(uiText("Enter a name for the sound clip"), "error");
      return;
    }
    setBusy(true);
    try {
      await uploadGuildSound(guild.id, cleanName, soundEmoji.trim() || "🔊", file);
      setSoundName("");
      onReloadAll();
      toast(uiText("Added sound \"{0}\"", { 0: cleanName }));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
      if (soundFileRef.current) soundFileRef.current.value = "";
    }
  }

  async function removeSound(id: string) {
    if (!guild) return;
    try {
      await api(`/guilds/${guild.id}/soundboard/${id}`, "DELETE");
      onReloadAll();
      toast(uiText("Sound deleted"));
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  async function createTemplate() {
    if (!guild || !tplName.trim() || busy) return;
    setBusy(true);
    try {
      const created = await api<ServerTemplate>(`/guilds/${guild.id}/templates`, "POST", {
        name: tplName.trim(),
        description: tplDesc.trim(),
      });
      setTemplates((prev) => [created, ...prev]);
      setTplName("");
      setTplDesc("");
      void navigator.clipboard?.writeText(created.code);
      toast(uiText("Template {0} created & copied", { 0: created.code }));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function deleteTemplate(code: string) {
    if (!guild) return;
    try {
      await api(`/guilds/${guild.id}/templates/${encodeURIComponent(code)}`, "DELETE");
      setTemplates((prev) => prev.filter((t) => t.code !== code));
      toast(uiText("Template deleted"));
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  async function unban(uid: string, username: string) {
    if (!guild) return;
    try {
      await api(`/guilds/${guild.id}/bans/${uid}`, "DELETE");
      setBans((prev) => prev.filter((b) => b.user_id !== uid));
      toast(uiText("Unbanned {0}", { 0: username }));
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  const roleDirty =
    !!selectedRole &&
    (roleName.trim() !== selectedRole.name ||
      roleColor !== selectedRole.color ||
      rolePerms !== selectedRole.permissions ||
      roleHoist !== Boolean(selectedRole.hoist) ||
      roleIcon.trim() !== (selectedRole.icon ?? ""));
  const customSounds = sounds.filter((s) => !s.builtin);
  const otherMembers = members.filter((m) => m.id !== selfId);
  const iconSrc = guildIconUrl(guild.id, guild.icon_updated_at);
  const bannerSrc = guildBannerUrl(guild.id, guild.banner_updated_at);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`${guild.name}${guild.is_primary ? " (" + uiText("Main Server") + ")" : ""} — ${uiText("Server Settings")}`}
      size="lg"
    >
      <div className="set-layout srv-set-layout">
        <nav className="set-nav">
          {canServer && (
            <button type="button" className={"set-nav-item" + (tab === "overview" ? " active" : "")} onClick={() => setTab("overview")}>
              <Settings size={15} strokeWidth={1.8} />
              <span>{uiText("Overview")}</span>
            </button>
          )}
          {canRoles && (
            <button type="button" className={"set-nav-item" + (tab === "roles" ? " active" : "")} onClick={() => setTab("roles")}>
              <Shield size={15} strokeWidth={1.8} />
              <span>{uiText("Roles")}</span>
            </button>
          )}
          {canMembers && (
            <button type="button" className={"set-nav-item" + (tab === "members" ? " active" : "")} onClick={() => setTab("members")}>
              <Users size={15} strokeWidth={1.8} />
              <span>{uiText("Members")} ({members.length})</span>
            </button>
          )}
          {canSecurity && (
            <button type="button" className={"set-nav-item" + (tab === "security" ? " active" : "")} onClick={() => setTab("security")}>
              <Lock size={15} strokeWidth={1.8} />
              <span>{uiText("Security")}</span>
            </button>
          )}
          {(canServer || canInvites || canExpressions) && <div className="set-nav-sep" />}
          {canServer && (
            <button type="button" className={"set-nav-item" + (tab === "automod" ? " active" : "")} onClick={() => setTab("automod")}>
              <ShieldAlert size={15} strokeWidth={1.8} />
              <span>{uiText("AutoMod")}</span>
            </button>
          )}
          {canInvites && (
            <button type="button" className={"set-nav-item" + (tab === "invites" ? " active" : "")} onClick={() => setTab("invites")}>
              <Link2 size={15} strokeWidth={1.8} />
              <span>{uiText("Invites")}</span>
            </button>
          )}
          {canExpressions && (
            <>
              <button type="button" className={"set-nav-item" + (tab === "emojis" ? " active" : "")} onClick={() => setTab("emojis")}>
                <Smile size={15} strokeWidth={1.8} />
                <span>{uiText("Emojis")}</span>
              </button>
              <button type="button" className={"set-nav-item" + (tab === "stickers" ? " active" : "")} onClick={() => setTab("stickers")}>
                <Sticker size={15} strokeWidth={1.8} />
                <span>{uiText("Stickers")}</span>
              </button>
              <button type="button" className={"set-nav-item" + (tab === "soundboard" ? " active" : "")} onClick={() => setTab("soundboard")}>
                <AudioLines size={15} strokeWidth={1.8} />
                <span>{uiText("Soundboard")}</span>
              </button>
            </>
          )}
          {canServer && (
            <button type="button" className={"set-nav-item" + (tab === "templates" ? " active" : "")} onClick={() => setTab("templates")}>
              <Layers size={15} strokeWidth={1.8} />
              <span>{uiText("Templates")}</span>
            </button>
          )}
          {(canBans || canAudit) && <div className="set-nav-sep" />}
          {canBans && (
            <button type="button" className={"set-nav-item" + (tab === "bans" ? " active" : "")} onClick={() => setTab("bans")}>
              <Ban size={15} strokeWidth={1.8} />
              <span>{uiText("Bans")}</span>
            </button>
          )}
          {canAudit && (
            <button type="button" className={"set-nav-item" + (tab === "audit" ? " active" : "")} onClick={() => setTab("audit")}>
              <ScrollText size={15} strokeWidth={1.8} />
              <span>{uiText("Audit Log")}</span>
            </button>
          )}
        </nav>

        <div className="set-pane srv-set-pane" key={tab}>
          {tab === "overview" && canServer && (
            <div className="set-section">
              <div className="srv-brand-grid">
                <div className="srv-icon-box">
                  <div className="srv-icon-preview">
                    {iconSrc ? (
                      <img src={iconSrc} alt={guild.name} />
                    ) : (
                      <span>{guild.name.slice(0, 2).toUpperCase()}</span>
                    )}
                  </div>
                  <div className="srv-brand-acts">
                    <div className="set-title">{uiText("Server Icon")}</div>
                    <div className="set-hint">{uiText("Square image (1:1)")}</div>
                    <input
                      ref={iconFileRef}
                      type="file"
                      accept="image/png,image/jpeg,image/gif,image/webp"
                      hidden
                      onChange={(e) => handleBrandPick("icon", e.target.files?.[0])}
                    />
                    <div className="srv-brand-btns">
                      <Button size="sm" variant="secondary" loading={busy} icon={<Camera size={13} />} onClick={() => iconFileRef.current?.click()}>
                        {iconSrc ? uiText("Change") : uiText("Upload")}
                      </Button>
                      {iconSrc && (
                        <Button size="sm" variant="ghost" disabled={busy} icon={<Trash2 size={13} />} data-tooltip={uiText("Remove server icon")} aria-label={uiText("Remove server icon")} onClick={() => removeBrand("icon")} />
                      )}
                    </div>
                  </div>
                </div>

                <div className="srv-banner-box">
                  <div
                    className={"srv-banner-preview" + (bannerSrc ? " has-img" : "")}
                    style={bannerSrc ? { backgroundImage: `url(${bannerSrc})` } : undefined}
                  >
                    {!bannerSrc && <span>{uiText("16:9 Server Banner")}</span>}
                  </div>
                  <input
                    ref={bannerFileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/gif,image/webp"
                    hidden
                    onChange={(e) => handleBrandPick("banner", e.target.files?.[0])}
                  />
                  <div className="srv-brand-btns">
                    <Button size="sm" variant="secondary" loading={busy} icon={<ImageIcon size={13} />} onClick={() => bannerFileRef.current?.click()}>
                      {bannerSrc ? uiText("Change Banner") : uiText("Upload Banner")}
                    </Button>
                    {bannerSrc && (
                      <Button size="sm" variant="ghost" disabled={busy} icon={<Trash2 size={13} />} data-tooltip={uiText("Remove server banner")} aria-label={uiText("Remove server banner")} onClick={() => removeBrand("banner")} />
                    )}
                  </div>
                </div>
              </div>

              <div className="field">
                <label htmlFor="srv-name-in">{uiText("Server Name")}</label>
                <Input id="srv-name-in" maxLength={64} value={serverName} onValueChange={setServerName} />
              </div>

              <div className="field">
                <label htmlFor="srv-desc-in">{uiText("Server Description")}</label>
                <textarea
                  id="srv-desc-in"
                  className="ui-textarea"
                  placeholder={uiText("Describe your community, rules, or games you play…")}
                  maxLength={300}
                  rows={2}
                  value={serverDesc}
                  onChange={(e) => setServerDesc(e.target.value)}
                />
                <div className="set-hint"><bdi>{serverDesc.length}/300</bdi></div>
              </div>

              <div className="perm-group">
                <div className="perm-group-title">{uiText("AFK Voice Channel (TeamSpeak / Discord Style)")}</div>
                <div className="set-grid-2">
                  <div className="field">
                    <label>{uiText("Inactive Channel")}</label>
                    <Select
                      aria-label={uiText("AFK voice channel")}
                      value={afkChanId}
                      onValueChange={setAfkChanId}
                      items={[
                        { value: "__none__", label: uiText("No AFK Channel") },
                        ...voiceChannels.map((c) => ({ value: c.id, label: c.name })),
                      ]}
                    />
                  </div>
                  <div className="field">
                    <label>{uiText("Move After Silence")}</label>
                    <Select aria-label={uiText("AFK timeout")} value={afkSecs} onValueChange={setAfkSecs} items={AFK_TIMEOUTS.map(item => ({ ...item, label: uiText(item.label) }))} />
                  </div>
                </div>
                <div className="set-hint">{uiText("After the timeout, inactive participants are moved to AFK and muted. On Windows, input in other apps also counts as activity.")}</div>
              </div>

              <div className="ui-dialog-actions">
                <Button variant="primary" loading={busy} disabled={!serverName.trim()} onClick={() => void saveOverview()}>
                  {uiText("Save Overview")}
                </Button>
              </div>
            </div>
          )}

          {tab === "roles" && canRoles && (
            <div className="roles-layout roles-embedded">
              <div className="roles-sidebar">
                <Button size="sm" variant="primary" icon={<Plus size={14} strokeWidth={2} />} loading={busy} block onClick={() => void createRole()}>
                  {uiText("Create Role")}
                </Button>
                <div className="roles-list">
                  {roles.map((r) => {
                    const draggable = !r.is_default && r.position < rank && !busy;
                    const isDraggingThis = dragging?.kind === "role" && dragging.id === r.id;
                    const rHint = dropHint?.targetId === r.id ? dropHint.position : null;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        data-sort={draggable ? "role" : undefined}
                        data-sort-id={r.id}
                        onPointerDown={draggable ? e => startDrag(e, { kind: "role", id: r.id }, r.name) : undefined}
                        className={
                          "role-nav-item" +
                          (selectedRole?.id === r.id ? " active" : "") +
                          (draggable ? " draggable" : "") +
                          (isDraggingThis ? " dragging" : "") +
                          (rHint ? ` drop-${rHint}` : "")
                        }
                        onClick={() => setSelectedRoleId(r.id)}
                      >
                        {draggable && <GripVertical size={12} className="drag-grip" aria-hidden="true" />}
                        <span className="role-dot" style={{ background: r.color }} />
                        {r.icon && <span className="role-ico-inline">{r.icon}</span>}
                        <span className="nav-label">{r.name}</span>
                        {r.hoist && <span className="role-hoist-tag" data-tooltip={uiText("Displayed separately")}>↑</span>}
                      </button>
                    );
                  })}
                </div>
                <div className="set-hint roles-drag-hint">{uiText("Drag roles to reorder hierarchy")}</div>
              </div>
              <div className="roles-editor">
                {selectedRole ? (
                  <>
                    <div className="role-head-bar">
                      <div className="role-preview-chip" style={{ borderColor: roleColor, color: roleColor }}>
                        {roleIcon.trim() ? <span>{roleIcon.trim()}</span> : <Shield size={13} strokeWidth={2} />}
                        <bdi>{roleName.trim() || selectedRole.name}</bdi>
                      </div>
                      <div className="role-head-acts">
                        {!selectedRole.is_default && (
                          <>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy || firstMovable < 0 || selectedCustomIdx <= firstMovable}
                              icon={<ArrowUp size={13} />}
                              data-tooltip={uiText("Move role higher")}
                              aria-label={uiText("Move role higher")}
                              onClick={() => reorderSelectedRole(-1)}
                            />
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy || firstMovable < 0 || selectedCustomIdx < firstMovable || selectedCustomIdx >= customRolesOrdered.length - 1}
                              icon={<ArrowDown size={13} />}
                              data-tooltip={uiText("Move role lower")}
                              aria-label={uiText("Move role lower")}
                              onClick={() => reorderSelectedRole(1)}
                            />
                            <Button size="sm" variant="ghost" disabled={busy} icon={<Trash2 size={14} />} onClick={() => deleteRole()}>
                              {uiText("Delete")}
                            </Button>
                          </>
                        )}
                        <Button
                          size="sm"
                          variant="primary"
                          loading={busy}
                          disabled={!roleDirty || (!selectedRole.is_default && !roleName.trim())}
                          onClick={() => void saveRole()}
                        >
                          {uiText("Save Role")}
                        </Button>
                      </div>
                    </div>
                    {!selectedRole.is_default && (
                      <>
                        <div className="set-grid-2">
                          <div className="field">
                            <label htmlFor="srv-role-name">{uiText("Role Name")}</label>
                            <Input id="srv-role-name" maxLength={32} value={roleName} onValueChange={setRoleName} />
                          </div>
                          <div className="field">
                            <label htmlFor="srv-role-icon">{uiText("Role Icon")}</label>
                            <Input id="srv-role-icon" placeholder={uiText("e.g. 👑 or 🛡️")} maxLength={8} value={roleIcon} onValueChange={setRoleIcon} />
                          </div>
                        </div>

                        <div className="role-icon-presets">
                          {ROLE_ICON_PRESETS.map((ic) => (
                            <button
                              key={ic}
                              type="button"
                              className={"role-icon-btn" + (roleIcon === ic ? " active" : "")}
                              aria-pressed={roleIcon === ic}
                              onClick={() => setRoleIcon(ic)}
                            >
                              {ic}
                            </button>
                          ))}
                          {roleIcon && (
                            <button type="button" className="role-icon-btn clear" onClick={() => setRoleIcon("")}>
                              {uiText("Clear")}
                            </button>
                          )}
                        </div>

                        <div className="set-toggle">
                          <div>
                            <div className="set-title">{uiText("Display role members separately (Hoist)")}</div>
                            <div className="set-hint">{uiText("Groups online members with this role under their own section in the Members list.")}</div>
                          </div>
                          <Switch aria-label={uiText("Display role members separately")} checked={roleHoist} onCheckedChange={setRoleHoist} />
                        </div>
                      </>
                    )}
                    <div className="field">
                      <label>{uiText("Role Color")}</label>
                      <div className="color-swatches">
                        {ROLE_COLORS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            className={"swatch" + (roleColor.toLowerCase() === c ? " active" : "")}
                            style={{ background: c }}
                            aria-label={uiText("Color {0}", { 0: c })}
                            onClick={() => setRoleColor(c)}
                          >
                            {roleColor.toLowerCase() === c && <Check size={13} strokeWidth={2.6} />}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="perm-groups">
                      {PERM_GROUPS.map((grp) => (
                        <div key={grp} className="perm-group">
                          <div className="perm-group-title">{uiText(grp)}</div>
                          {PERMISSION_LIST.filter((p) => p.group === grp).map((p) => (
                            <div className="set-toggle" key={p.bit}>
                              <div>
                                <div className="set-title">{uiText(p.label)}</div>
                                <div className="set-hint">{uiText(p.desc)}</div>
                              </div>
                              <Switch
                                aria-label={uiText(p.label)}
                                checked={hasPermBit(rolePerms, p.bit)}
                                onCheckedChange={(on) => setRolePerms((cur) => (on ? setPermBit(cur, p.bit) : clearPermBit(cur, p.bit)))}
                              />
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="side-empty">{uiText("No roles yet.")}</p>
                )}
              </div>
            </div>
          )}

          {tab === "members" && canMembers && (
            <div className="set-section">
              <div className="members-toolbar">
                <div className="ep-search members-search-box">
                  <Search size={14} strokeWidth={2} />
                  <input
                    type="text"
                    aria-label={uiText("Search members")}
                    placeholder={uiText("Search members by username…")}
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                  />
                </div>
                <Select
                  aria-label={uiText("Filter members by role")}
                  value={memberRoleFilter}
                  onValueChange={setMemberRoleFilter}
                  items={[
                    { value: "__all__", label: uiText("All Members ({0})", { 0: members.length }) },
                    { value: "__staff__", label: uiText("Owner & Admins") },
                    ...customRolesOrdered.map((r) => ({ value: r.id, label: `${r.icon ? `${r.icon} ` : ""}${r.name}` })),
                  ]}
                />
              </div>

              <div className="set-hint">{uiText("Showing")} {filteredMembers.length} {uiText("of")} {members.length} {uiText("members")}</div>

              <div className="srv-table">
                {filteredMembers.map((m) => {
                  const canAct = canActOnMember(m) && m.id !== selfId;
                  const topRole = m.roles?.[0];
                  const isTimedOut = Boolean(m.timed_out_until && m.timed_out_until > Date.now() / 1000);
                  return (
                    <div className="srv-list-row members-admin-row" key={m.id}>
                      <Avatar
                        name={m.username}
                        userId={m.id}
                        avatarUpdatedAt={m.avatar_updated_at}
                        guildAvatarKey={m.guild_avatar_key}
                        size={32}
                        online={m.online}
                        presenceStatus={m.presence_status}
                      />
                      <div className="srv-list-meta">
                        <div className="audit-line">
                          <b style={topRole ? { color: topRole.color } : undefined}>
                            {topRole?.icon && <span className="role-ico-inline">{topRole.icon}</span>}
                            {m.nickname ? `${m.nickname} (@${m.username})` : m.username}
                          </b>
                          {m.role !== "member" && (
                            <span className={"role-pill " + m.role}>{m.role === "owner" ? uiText("Owner") : uiText("Admin")}</span>
                          )}
                          {(m.roles ?? []).map((r) => (
                            <span key={r.id} className="role-pill custom" style={{ borderColor: r.color, color: r.color }}>
                              {r.icon ? `${r.icon} ` : ""}{r.name}
                            </span>
                          ))}
                          {isTimedOut && <span className="audit-pill">{uiText("Timed out")}</span>}
                        </div>
                        <small>{uiText("Joined")} {fmtShortDate(m.joined_at)} · {m.online ? uiText("Online") : uiText("Offline")}</small>
                      </div>
                      <div className="members-admin-acts">
                        {canNickname && canActOnMember(m) && (
                          <Button size="sm" variant="secondary" icon={<UserPen size={14} />} onClick={() => onSetNickname(m)}>{uiText("Set Nickname")}</Button>
                        )}
                        {canRoles && canActOnMember(m) && (
                          <Button size="sm" variant="secondary" icon={<Shield size={13} />} onClick={() => onAssignRoles(m)}>
                            {uiText("Roles")}
                          </Button>
                        )}
                        {canKick && canAct && (
                          <>
                            <Button
                              size="sm"
                              variant={isTimedOut ? "primary" : "ghost"}
                              icon={<Clock size={13} />}
                              data-tooltip={isTimedOut ? uiText("Remove timeout") : uiText("Timeout for 5 minutes")}
                              onClick={() => onTimeoutMember(m, isTimedOut ? 0 : 300)}
                            />
                            <Button
                              size="sm"
                              variant="ghost"
                              icon={<UserMinus size={13} />}
                              data-tooltip={uiText("Kick {0}", { 0: m.username })}
                              onClick={() => onKickMember(m)}
                            />
                          </>
                        )}
                        {canBans && canAct && (
                          <Button
                            size="sm"
                            variant="danger"
                            icon={<Ban size={13} />}
                            data-tooltip={uiText("Ban {0}", { 0: m.username })}
                            onClick={() => onBanMember(m)}
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
                {filteredMembers.length === 0 && <p className="side-empty">{uiText("No members match your filter.")}</p>}
              </div>
            </div>
          )}

          {tab === "security" && canSecurity && (
            <div className="set-section">
              {canServer && (
                <div className="perm-group">
                  <div className="perm-group-title">{uiText("Server Safety & Anti-Raid Protection")}</div>
                  <div className="field">
                    <label>{uiText("Chat Verification Level")}</label>
                    <Select
                      aria-label={uiText("Chat verification level")}
                      value={verLevel}
                      onValueChange={setVerLevel}
                      items={VERIFICATION_OPTS.map(item => ({ ...item, label: uiText(item.label) }))}
                    />
                    <div className="set-hint">{uiText("Blocks brand-new raid accounts from posting in channels or threads. Moderators bypass.")}</div>
                  </div>
                  {guild.hide_members !== undefined && (
                    <div className="set-toggle">
                      <div>
                        <div className="set-title">{uiText("Hide Members")}</div>
                        <div className="set-hint">{uiText("Only people with Manage Server can browse the member list. Message authors and voice participants remain visible.")}</div>
                      </div>
                      <Switch aria-label={uiText("Hide Members")} checked={hideMembers} onCheckedChange={setHideMembers} />
                    </div>
                  )}
                  <div className="set-toggle">
                    <div>
                      <div className="set-title">{uiText("Pause All Invites (Emergency Lockdown)")}</div>
                      <div className="set-hint">{uiText("Temporarily prevents any new users from joining via permanent or managed invite codes.")}</div>
                    </div>
                    <Switch aria-label={uiText("Pause all invites")} checked={invitesPaused} onCheckedChange={setInvitesPaused} />
                  </div>
                  {guild.is_encrypted && isOwner && (
                    <div className="field">
                      <label>{uiText("New Device Approval (E2EE)")}</label>
                      <Select
                        aria-label={uiText("New device approval mode")}
                        value={e2eeAdmissionMode}
                        onValueChange={(v) => setE2eeAdmissionMode(v as "auto" | "admin_approve" | "signed_ticket")}
                        items={[
                          { value: "auto", label: uiText("Automatic (default — no approval needed)") },
                          { value: "admin_approve", label: uiText("Require owner approval") },
                          { value: "signed_ticket", label: uiText("Owner approval or single-use ticket") },
                        ]}
                      />
                      <div className="set-hint">{uiText("When set to Automatic, members can send messages and join voice on any new device without waiting for approval.")}</div>
                    </div>
                  )}
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <Button size="sm" variant="primary" loading={busy} onClick={() => void saveServerSecurity()}>
                      {uiText("Save Server Security")}
                    </Button>
                    {guild.is_encrypted && onOpenE2ee && (
                      <Button size="sm" variant="secondary" onClick={onOpenE2ee}>
                        {uiText("Manage Device Approvals & Keys")}
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {isOwner && otherMembers.length > 0 && (
                <div className="danger-zone">
                  <div className="perm-group-title">{uiText("Transfer Server Ownership")}</div>
                  <div className="set-hint">
                    {uiText("Hand full ownership of")} <b>{guild.name}</b> {uiText("to another member. You will remain an Admin. Password confirmation is required.")}
                  </div>
                  <div className="set-grid-2">
                    <div className="field">
                      <label>{uiText("New Owner")}</label>
                      <Select
                        aria-label={uiText("New server owner")}
                        value={transferTarget}
                        onValueChange={setTransferTarget}
                        placeholder={uiText("Choose a member…")}
                        items={otherMembers.map((m) => ({ value: m.id, label: m.username }))}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="tr-pw">{uiText("Your Password")}</label>
                      <Input
                        id="tr-pw"
                        type="password"
                        placeholder={uiText("Confirm your password")}
                        value={transferPw}
                        onValueChange={setTransferPw}
                      />
                    </div>
                  </div>
                  <div>
                    <Button
                      size="sm"
                      variant="danger"
                      loading={busy}
                      disabled={!transferTarget || !transferPw}
                      onClick={() => void transferServerOwnership()}
                    >
                      {uiText("Transfer Ownership")}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === "automod" && canServer && (
            <div className="set-section">
              {guild.is_encrypted && (
                <div className="e2ee-banner warn" style={{ borderRadius: 8, marginBottom: 8 }}>
                  <span>{uiText("Server-side AutoMod is disabled because the server cannot read messages.")}</span>
                </div>
              )}
              {loadingSub ? (
                <div className="search-empty"><Spinner size={18} /></div>
              ) : (
                <>
                  <div className="set-toggle">
                    <div>
                      <div className="set-title">{uiText("Enable AutoMod")}</div>
                      <div className="set-hint">{uiText("Automatically screens channel & thread messages before posting. Moderators bypass AutoMod.")}</div>
                    </div>
                    <Switch
                      aria-label={uiText("Enable AutoMod")}
                      checked={automod.enabled}
                      onCheckedChange={(enabled) => setAutomod((a) => ({ ...a, enabled }))}
                    />
                  </div>

                  <div className="field">
                    <label htmlFor="am-words">{uiText("Blocked Words / Phrases")}</label>
                    <textarea
                      id="am-words"
                      className="ui-textarea"
                      placeholder={uiText("Separate words with commas or new lines (e.g. scam, spamlink, badword)")}
                      rows={3}
                      value={automodWordsText}
                      onChange={(e) => setAutomodWordsText(e.target.value)}
                    />
                    <div className="set-hint">{uiText("Case-insensitive substring matching (up to 200 entries).")}</div>
                  </div>

                  <div className="set-toggle">
                    <div>
                      <div className="set-title">{uiText("Block External Links")}</div>
                      <div className="set-hint">{uiText("Prevents regular members from posting URLs or bare domains (e.g. site.com).")}</div>
                    </div>
                    <Switch
                      aria-label={uiText("Block external links")}
                      checked={automod.block_links}
                      onCheckedChange={(block_links) => setAutomod((a) => ({ ...a, block_links }))}
                    />
                  </div>

                  <div className="set-grid-2">
                    <div className="field">
                      <label htmlFor="am-mentions">{uiText("Max @Mentions per Message (0 = off)")}</label>
                      <LimitSlider
                        id="am-mentions"
                        zeroLabel={uiText("Off")}
                        min={0}
                        max={50}
                        value={String(automod.max_mentions)}
                        onValueChange={(v) => setAutomod((a) => ({ ...a, max_mentions: Math.max(0, Math.min(50, Number.parseInt(v, 10) || 0)) }))}
                      />
                    </div>
                    <div className="field">
                      <label>{uiText("Action on Violation")}</label>
                      <Segmented
                        block
                        aria-label={uiText("AutoMod action")}
                        value={automod.action}
                        onValueChange={(v) => setAutomod((a) => ({ ...a, action: v === "timeout" ? "timeout" : "block" }))}
                        items={[
                          { value: "block", label: uiText("Block Only") },
                          { value: "timeout", label: uiText("Block & Timeout") },
                        ]}
                      />
                    </div>
                  </div>

                  {automod.action === "timeout" && (
                    <div className="field">
                      <label>{uiText("Auto-Timeout Duration")}</label>
                      <Select
                        aria-label={uiText("AutoMod timeout duration")}
                        value={String(automod.timeout_secs)}
                        onValueChange={(v) => setAutomod((a) => ({ ...a, timeout_secs: Number.parseInt(v, 10) || 300 }))}
                        items={AUTOMOD_TIMEOUTS.map(item => ({ ...item, label: uiText(item.label) }))}
                      />
                    </div>
                  )}

                  <div className="ui-dialog-actions">
                    <Button variant="primary" loading={busy} onClick={() => void saveAutoMod()}>
                      {uiText("Save AutoMod Policy")}
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}

          {tab === "invites" && canInvites && (
            <div className="set-section">
              <div className="perm-group">
                <div className="perm-group-title">{uiText("Create Managed Invite Link")}</div>
                <div className="set-grid-2">
                  <div className="field">
                    <label>{uiText("Expiration")}</label>
                    <Select aria-label={uiText("Invite expiration")} value={invExp} onValueChange={setInvExp} items={INVITE_EXPIRY.map(item => ({ ...item, label: uiText(item.label) }))} />
                  </div>
                  <div className="field">
                    <label>{uiText("Max Uses")}</label>
                    <Select aria-label={uiText("Invite max uses")} value={invUses} onValueChange={setInvUses} items={INVITE_USES.map(item => ({ ...item, label: uiText(item.label) }))} />
                  </div>
                </div>
                <Button size="sm" variant="primary" loading={busy} icon={<Plus size={14} />} onClick={() => void createInvite()}>
                  {uiText("Generate Invite Link")}
                </Button>
              </div>

              {loadingSub ? (
                <div className="search-empty"><Spinner size={18} /></div>
              ) : invites.length === 0 ? (
                <p className="side-empty">{uiText("No custom invites created yet. Your default permanent invite code is")} <code>{hideCodes ? "••••" : guild.invite_code}</code>.</p>
              ) : (
                <div className="srv-table">
                  {invites.map((inv) => {
                    const expired = !!inv.expires_at && inv.expires_at <= Date.now() / 1000;
                    const maxed = inv.max_uses > 0 && inv.uses >= inv.max_uses;
                    return (
                      <div className="srv-list-row" key={inv.code}>
                        <div className="srv-list-meta">
                          <code>{hideCodes ? "••••" : inv.code}</code>
                          <small>
                            {uiText("By")} {inv.creator_name} · {inv.uses}/{inv.max_uses === 0 ? "∞" : inv.max_uses} {uiText("uses ·")}{" "}
                            {expired ? uiText("Expired") : maxed ? uiText("Limit reached") : inv.expires_at ? uiText("Expires {0}", { 0: fmtDate(inv.expires_at) }) : uiText("Never expires")}
                          </small>
                        </div>
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={<Copy size={13} />}
                          aria-label={uiText("Copy {0}", { 0: inv.code })}
                          onClick={() => copyInvite(inviteLink(inv.code, guild._nodeId))}
                        />
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={<Trash2 size={13} />}
                          aria-label={uiText("Revoke {0}", { 0: inv.code })}
                          onClick={() => revokeInvite(inv.code)}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === "emojis" && canExpressions && (
            <div className="set-section">
              <div className="perm-group">
                <div className="perm-group-title">{uiText("Upload Custom Emoji (PNG, JPEG, GIF, WebP — max 512 KB)")}</div>
                <div className="srv-upload-row">
                  <Input placeholder={uiText("emoji_name (e.g. pepe_gg)")} maxLength={32} value={emojiName} onValueChange={setEmojiName} />
                  <input ref={emojiFileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={(e) => void handleEmojiFile(e.target.files?.[0])} />
                  <Button variant="primary" loading={busy} icon={<Upload size={14} />} onClick={() => emojiFileRef.current?.click()}>
                    {uiText("Upload Image")}
                  </Button>
                </div>
                <div className="set-hint">{uiText("Type")} <code>:emoji_name:</code> {uiText("in chat or pick it from the Emoji Picker and reactions.")}</div>
              </div>

              {emojis.length === 0 ? (
                <p className="side-empty">{uiText("No custom emojis uploaded yet.")}</p>
              ) : (
                <div className="emoji-admin-grid">
                  {emojis.map((e) => (
                    <div className="emoji-admin-card" key={e.id}>
                      <img src={emojiUrl(e.id)} alt={`:${e.name}:`} />
                      <span>:{e.name}:</span>
                      <ActionButton type="button" className="toast-x" aria-label={uiText("Delete emoji")} data-tooltip={uiText("Delete emoji")} onClick={() => removeEmoji(e.id)}>
                        <Trash2 size={13} />
                      </ActionButton>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === "stickers" && canExpressions && (
            <div className="set-section">
              <div className="perm-group">
                <div className="perm-group-title">{uiText("Upload Custom Sticker (PNG, JPEG, GIF, WebP — max 1 MB)")}</div>
                <div className="srv-upload-row">
                  <Input placeholder={uiText("Sticker name (e.g. GG Wave)")} maxLength={32} value={stickerName} onValueChange={setStickerName} />
                  <Input placeholder={uiText("Optional tag / description")} maxLength={120} value={stickerDesc} onValueChange={setStickerDesc} />
                  <input ref={stickerFileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={(e) => void handleStickerFile(e.target.files?.[0])} />
                  <Button variant="primary" loading={busy} icon={<Upload size={14} />} onClick={() => stickerFileRef.current?.click()}>
                    {uiText("Upload Sticker")}
                  </Button>
                </div>
                <div className="set-hint">{uiText("Members can send server stickers directly from the Stickers tab in the chat emoji picker.")}</div>
              </div>

              {stickers.length === 0 ? (
                <p className="side-empty">{uiText("No server stickers uploaded yet.")}</p>
              ) : (
                <div className="sticker-admin-grid">
                  {stickers.map((st) => (
                    <div className="sticker-admin-card" key={st.id}>
                      <ActionButton type="button" className="sticker-del-btn" aria-label={uiText("Delete sticker")} data-tooltip={uiText("Delete sticker")} onClick={() => removeSticker(st.id)}>
                        <Trash2 size={13} />
                      </ActionButton>
                      <img src={stickerUrl(st.id)} alt={st.name} />
                      <b>{st.name}</b>
                      {st.description && <small>{st.description}</small>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === "soundboard" && canExpressions && (
            <div className="set-section">
              <div className="perm-group">
                <div className="perm-group-title">{uiText("Add Custom Soundboard Clip (MP3, WAV, OGG, WebM — max 2 MB)")}</div>
                <div className="srv-upload-row">
                  <Input placeholder={uiText("Emoji")} maxLength={4} value={soundEmoji} onValueChange={setSoundEmoji} style={{ width: 64, flex: "none" }} />
                  <Input placeholder={uiText("Sound name (e.g. Bruh, GG)")} maxLength={32} value={soundName} onValueChange={setSoundName} />
                  <input ref={soundFileRef} type="file" accept="audio/mpeg,audio/wav,audio/ogg,audio/webm,.mp3,.wav,.ogg,.webm" hidden onChange={(e) => void handleSoundFile(e.target.files?.[0])} />
                  <Button variant="primary" loading={busy} icon={<Upload size={14} />} onClick={() => soundFileRef.current?.click()}>
                    {uiText("Upload Audio")}
                  </Button>
                </div>
              </div>

              <div className="srv-table">
                {customSounds.length === 0 ? (
                  <p className="side-empty">{uiText("No custom sound clips yet. 6 built-in TeamSpeak/Discord sounds are always available in voice rooms!")}</p>
                ) : (
                  customSounds.map((s) => (
                    <div className="srv-list-row" key={s.id}>
                      <div className="srv-list-meta">
                        <b>{s.emoji} {s.name}</b>
                        <small>{uiText("Custom server sound")}</small>
                      </div>
                      <Button size="sm" variant="ghost" icon={<Play size={13} />} onClick={() => playSoundboardClip(s.id, false)} />
                      <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} onClick={() => removeSound(s.id)} />
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === "templates" && canServer && (
            <div className="set-section">
              <div className="perm-group">
                <div className="perm-group-title">{uiText("Create Reusable Server Template")}</div>
                <div className="set-grid-2">
                  <div className="field">
                    <label htmlFor="tpl-name">{uiText("Template Name")}</label>
                    <Input id="tpl-name" placeholder={uiText("e.g. Gaming Clan Layout")} maxLength={64} value={tplName} onValueChange={setTplName} />
                  </div>
                  <div className="field">
                    <label htmlFor="tpl-desc">{uiText("Short Description")}</label>
                    <Input id="tpl-desc" placeholder={uiText("Categories, channels, slowmode & roles")} maxLength={200} value={tplDesc} onValueChange={setTplDesc} />
                  </div>
                </div>
                <div>
                  <Button size="sm" variant="primary" loading={busy} disabled={!tplName.trim()} icon={<Layers size={14} />} onClick={() => void createTemplate()}>
                    {uiText("Snapshot & Generate Template Code")}
                  </Button>
                </div>
                <div className="set-hint">{uiText("Anyone with a template code can clone this server's categories, channels, and roles from \"+ Add a Server → Use Template\".")}</div>
              </div>

              {loadingSub ? (
                <div className="search-empty"><Spinner size={18} /></div>
              ) : templates.length === 0 ? (
                <p className="side-empty">{uiText("No server templates created yet.")}</p>
              ) : (
                <div className="srv-table">
                  {templates.map((t) => (
                    <div className="tpl-card" key={t.code}>
                      <div className="tpl-card-head">
                        <div className="srv-list-meta">
                          <div className="audit-line">
                            <b>{t.name}</b>
                            <code>{t.code}</code>
                          </div>
                          <small>
                            {t.description ? `${t.description} · ` : ""}
                            {t.summary.categories} {uiText("categories ·")} {t.summary.channels} {uiText("channels ·")} {t.summary.roles} {uiText("roles · Used")} {t.uses}×
                          </small>
                        </div>
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={<Copy size={13} />}
                          onClick={() => { void navigator.clipboard?.writeText(t.code); toast(uiText("Template code copied")); }}
                        >
                          {uiText("Copy Code")}
                        </Button>
                        <Button size="sm" variant="ghost" icon={<Trash2 size={13} />} aria-label={uiText("Delete template {0}", { 0: t.name })} onClick={() => deleteTemplate(t.code)} />
                      </div>
                      {t.summary.channel_names.length > 0 && (
                        <div className="tpl-chips">
                          {t.summary.channel_names.map((cn, idx) => (
                            <span key={`${t.code}-${idx}`} className="tpl-chip">{cn}</span>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === "bans" && canBans && (
            <div className="set-section">
              {loadingSub ? (
                <div className="search-empty"><Spinner size={18} /></div>
              ) : bans.length === 0 ? (
                <p className="side-empty">{uiText("No banned users in this server.")}</p>
              ) : (
                <div className="srv-table">
                  {bans.map((b) => (
                    <div className="srv-list-row" key={b.user_id}>
                      <Avatar name={b.username} userId={b.user_id} avatarUpdatedAt={b.avatar_updated_at} size={30} />
                      <div className="srv-list-meta">
                        <b>{b.username}</b>
                        <small>
                          {b.reason ? uiText("Reason: {0} · ", { 0: b.reason }) : uiText("No reason provided · ")}
                          {b.banned_by_name ? uiText("By {0} · ", { 0: b.banned_by_name }) : ""}
                          {fmtDate(b.created_at)}
                        </small>
                      </div>
                      <Button size="sm" variant="secondary" onClick={() => unban(b.user_id, b.username)}>
                        {uiText("Unban")}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === "audit" && canAudit && (
            <div className="set-section">
              {loadingSub ? (
                <div className="search-empty"><Spinner size={18} /></div>
              ) : auditLogs.length === 0 ? (
                <p className="side-empty">{uiText("No server audit events recorded yet.")}</p>
              ) : (
                <div className="srv-table">
                  {auditLogs.map((l) => (
                    <div className="srv-list-row audit-row" key={l.id}>
                      <div className="srv-list-meta">
                        <div className="audit-line">
                          <b>{l.actor_name}</b>
                          <span className="audit-pill">{uiText(l.action)}</span>
                          {l.target_name && <span>→ <b>{l.target_name}</b></span>}
                        </div>
                        <small>
                          {l.details ? `${l.details} · ` : ""}
                          {fmtDate(l.created_at)}
                        </small>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <AvatarCropModal
        file={cropFile}
        busy={busy}
        aspect={cropTarget === "banner" ? 16 / 9 : 1}
        shape={cropTarget === "banner" ? "rect" : "rounded"}
        title={cropTarget === "banner" ? uiText("Adjust & Crop Server Banner") : uiText("Adjust & Crop Server Icon")}
        saveLabel={cropTarget === "banner" ? uiText("Save Banner") : uiText("Save Icon")}
        onClose={() => setCropFile(null)}
        onApply={uploadCroppedBrand}
      />
    </Modal>
  );
}
