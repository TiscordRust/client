import { t as uiText } from "../lib/i18n";
import {
  ArrowRightLeft,
  Ban,
  BellRing,
  Bookmark,
  Bot,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Eye,
  EyeOff,
  FolderPlus,
  Globe,
  Hash,
  HeadphoneOff,
  Headphones,
  Lock,
  LogOut,
  Menu as MenuIcon,
  MessageSquare,
  Mic,
  MicOff,
  Monitor,
  Pause,
  MonitorUp,
  MoreHorizontal,
  AudioLines,
  UserPen,
  Pencil,
  Phone,
  PhoneOff,
  Pin,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Settings,
  Shield,
  SlidersHorizontal,
  Star,
  SunMoon,
  Trash2,
  User as UserIcon,
  UserMinus,
  UserPlus,
  Users,
  Video,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { useSort } from "../lib/sort";
import { activityLabel, useActivity } from "../lib/activity";
import {
  ackChannel,
  ackDm,
  ackGroup,
  ackGuild,
  api,
  type Channel,
  type ChannelCategory,
  type DmGroup,
  type DmMessage,
  fetchUnreads,
  type FriendsResponse,
  type GameActivity,
  gameIconUrl,
  type GroupMessage,
  type Guild,
  guildBannerUrl,
  type GuildEmoji,
  guildIconUrl,
  type GuildRole,
  type GuildSticker,
  type InstancePolicyResponse,
  type Member,
  type Message,
  nodeApi,
  type PresenceStatus,
  type SoundboardClip,
  type ThreadInfo,
  type User,
  type VoiceMember,
  type VoicePolicy,
} from "../lib/api";
import { callEngine, useCall } from "../lib/call";
import { dmGroupIdFor, e2eeManager } from "../lib/crypto/e2eeManager";
import { connectionStatus, on, onAnyNode, onStatus } from "../lib/events";
import { DEEP_LINK_EVENT, openValidatedLink, parseDeepLinkInvite } from "../lib/links";
import { mentionsUser } from "../lib/markdown";
import { inviteLink, nodeManager, useNodes } from "../lib/nodes";
import { loadNotificationPreferences, notificationMode, updateNotificationPreference, type NotificationPreference } from "../lib/notificationPreferences";
import { parseNotificationLink, pushEnabled, type NotificationLink } from "../lib/pwa";
import { hasPerm, PERM, PERM_ALL } from "../lib/permissions";
import { remote } from "../lib/remote";
import { actionIds, chord, describe, type Action } from "../lib/keybinds";
import { getSettings, updateSettings, useHotkeys, subscribeSettings } from "../lib/settings";
import { streamerMode, setStreamerModeEnabled, useStreamerMode } from "../lib/streamerMode";
import { usePresence } from "../lib/usePresence";
import { isDesktop, tauri } from "../lib/session";
import { notifyDesktop, playMessageSound, setDndMode, syncUnreadTitleAndBadge } from "../lib/sound";
import { toast } from "../lib/toast";
import { useVoice, voice } from "../lib/voice";
import { Avatar, GuildAvatars } from "./Avatar";
import { SelfPreview, type PreviewKind } from "./SelfPreview";
import { CallLayer } from "./CallLayer";
import { ThreadPanel } from "./ChatPanels";
import { ChatView, DmView, GroupDmView, type MessageDestination, NotificationMessage, UploadLimit } from "./ChatView";
import { ErrorBoundary } from "./ErrorBoundary";
import { type CtxItem, openContextMenu, setContextMenuFallback } from "./ContextMenu";
import { joinRegions } from "../lib/voicePolicy";
import { InviteDialog, copyInvite } from "./InviteDialog";
import { LinkDirectory, lookupProfile } from "./InternalLinkCard";
import { copyInternalLink, parseInternalLink, profileLink, serverLink, type InternalLink } from "../lib/internalLinks";
import { MessageReferences } from "./MessageReferences";
import { ServerPreview } from "./ServerPreview";
import { FriendsPanel } from "./FriendsPanel";
import { MiniProfile, type MiniProfileData } from "./MiniProfile";
import { NotificationMenu } from "./NotificationMenu";
import { RemoteLayer } from "./RemoteLayer";
import { type ServerSettingsTab } from "./ServerSettingsModal";
import { BotAppsPanel, type BotAppsTab, MusicMiniDock } from "./BotAppsPanel";
import { musicClient, useMusicDuckingSync } from "../lib/music";
import {
  AddGroupMemberModal,
  BanMemberModal,
  ChannelDialog,
  CreateGroupDmModal,
  GuildDialog,
  RenameDialog,
  type RenameState,
} from "./ShellDialogs";
import { TiscordLogo } from "./TiscordLogo";

const CategoryDialog = lazy(() => import("./ChannelSettingsModal").then((m) => ({ default: m.CategoryDialog })));
const ChannelSettingsModal = lazy(() => import("./ChannelSettingsModal").then((m) => ({ default: m.ChannelSettingsModal })));
const E2eeSecurityModal = lazy(() => import("./E2eeSecurityModal").then((m) => ({ default: m.E2eeSecurityModal })));
const NodeManagerModal = lazy(() => import("./NodeManagerModal").then((m) => ({ default: m.NodeManagerModal })));
const MemberRolesModal = lazy(() => import("./RolesModal").then((m) => ({ default: m.MemberRolesModal })));
const ServerSettingsModal = lazy(() => import("./ServerSettingsModal").then((m) => ({ default: m.ServerSettingsModal })));
const SettingsModal = lazy(() => import("./SettingsModal").then((m) => ({ default: m.SettingsModal })));
import {
  ChannelPasswordModal,
  PokeLayer,
  PokeSendModal,
  SoundboardModal,
  StreamPickerModal,
  WhisperModal,
} from "./VoiceExtras";
import { useStreamThumbnailPublisher } from "../lib/livePreview";
import { LiveBadge } from "./LiveBadge";
import { CameraControlsPopover, StreamControlsPopover } from "./MediaPopovers";
import { NetworkStatus } from "./NetworkStatus";
import { QuickSwitcher, type QuickSwitchItem } from "./QuickSwitcher";
import { type VoiceModPayload, VoiceView } from "./VoiceView";
import { Button, ConfirmDialog, DropdownMenu, type MenuItem, Modal, Spinner } from "./ui";

const stopCamera = async () => { if (voice.getSnapshot().cameraOn) await voice.toggleCamera(); };
const stopShare = async () => { if (voice.getSnapshot().sharing) await voice.toggleShare(); };

const EMPTY_FRIENDS: FriendsResponse = { friends: [], incoming: [], outgoing: [], blocked: [] };

function mentionsAccount(message: Message, user: User) {
  if (message.encryption_version === 1) return false;
  return message.mentions_everyone || (message.mentioned_user_ids?.includes(user.id) ?? mentionsUser(message.content, user.username));
}

type ConfirmState = {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  run: () => Promise<void>;
} | null;

export function Shell({
  user,
  onUserUpdate,
  onLogout,
  onChangeServer,
}: {
  user: User;
  onUserUpdate: (patch: Partial<User>) => void;
  onLogout: () => void;
  onChangeServer: () => void;
}) {
  const [guilds, setGuilds] = useState<Guild[]>([]);
  const [guildsReady, setGuildsReady] = useState(false);
  const [preview, setPreview] = useState<{ guild: Guild; anchor: HTMLElement } | null>(null);
  const previewTimer = useRef<number | undefined>(undefined);
  const hidePreview = useCallback(() => {
    window.clearTimeout(previewTimer.current);
    setPreview(null);
  }, []);
  const showPreview = (guild: Guild, anchor: HTMLElement) => {
    hidePreview();
    previewTimer.current = window.setTimeout(() => setPreview({ guild, anchor }), 260);
  };
  useEffect(() => {
    window.addEventListener("blur", hidePreview);
    return () => {
      window.clearTimeout(previewTimer.current);
      window.removeEventListener("blur", hidePreview);
    };
  }, [hidePreview]);
  const [guildOrder, setGuildOrder] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(`tiscord.guild_order.${user.id}`);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  });
  const [section, setSection] = useState<"home" | "guild">(localStorage.getItem("tiscord.guild") ? "guild" : "home");
  const [guildId, setGuildId] = useState<string | null>(localStorage.getItem("tiscord.guild"));
  const [channels, setChannels] = useState<Channel[]>([]);
  const [categories, setCategories] = useState<ChannelCategory[]>([]);
  const [collapsedCats, setCollapsedCats] = useState<Record<string, boolean>>({});
  const [roster, setMembers] = useState<Member[]>([]);
  const [roles, setRoles] = useState<GuildRole[]>([]);
  const [emojis, setEmojis] = useState<GuildEmoji[]>([]);
  const [stickers, setStickers] = useState<GuildSticker[]>([]);
  const [sounds, setSounds] = useState<SoundboardClip[]>([]);
  const [textId, setTextId] = useState<string | null>(null);
  const [dmPeer, setDmPeer] = useState<User | null>(null);
  const [dmGroups, setDmGroups] = useState<DmGroup[]>([]);
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const [homeTab, setHomeTab] = useState<"friends" | "dm" | "group">("friends");
  const [previewKind, setPreviewKind] = useState<PreviewKind | null>(null);
  const [guildView, setGuildView] = useState<"chat" | "voice">("chat");
  const [voiceChatOpen, setVoiceChatOpen] = useState(false);
  const [showMembers, setShowMembers] = useState(() => !window.matchMedia("(max-width: 960px)").matches);
  useEffect(() => {
    const narrow = window.matchMedia("(max-width: 960px)");
    const change = () => setShowMembers(!narrow.matches);
    narrow.addEventListener("change", change);
    return () => narrow.removeEventListener("change", change);
  }, []);
  useEffect(() => {
    if (window.matchMedia("(max-width: 960px)").matches) setShowMembers(false);
  }, [textId, guildId]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [quickSwitcherOpen, setQuickSwitcherOpen] = useState(false);
  useEffect(() => {
    const onQuickSwitchKey = (e: KeyboardEvent) => {
      if (!e.repeat && !e.isComposing && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.code === "KeyK" || e.key.toLowerCase() === "k")) {
        e.preventDefault();
        setQuickSwitcherOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onQuickSwitchKey);
    return () => window.removeEventListener("keydown", onQuickSwitchKey);
  }, []);
  const [pinsOpen, setPinsOpen] = useState(false);
  const [activeThread, setActiveThread] = useState<ThreadInfo | null>(null);
  const [mobileNav, setMobileNav] = useState(false);
  useEffect(() => {
    if (!mobileNav) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) setMobileNav(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [mobileNav]);

  const [presence, setPresence] = useState<VoiceMember[]>([]);
  const [friends, setFriends] = useState<FriendsResponse>(EMPTY_FRIENDS);
  const [scopedPolicy, setScopedPolicy] = useState<{ nodeId: string | null; policy: InstancePolicyResponse } | null>(null);
  const [unreadChannels, setUnreadChannels] = useState<Record<string, number>>({});
  const [mentionChannels, setMentionChannels] = useState<Record<string, number>>({});
  const [unreadDms, setUnreadDms] = useState<Record<string, number>>({});
  const [unreadGroups, setUnreadGroups] = useState<Record<string, number>>({});

  const [inviteTarget, setInviteTarget] = useState<{ channel?: Channel } | null>(null);
  const [inviteInput, setInviteInput] = useState("");
  const [destination, setDestination] = useState<{ guildId: string; channelId: string; asText?: boolean; message?: string; watch?: string } | null>(null);
  const [notification, setNotification] = useState<NotificationLink | null>(() => parseNotificationLink(new URL(location.href)));
  const [notificationMessage, setNotificationMessage] = useState<MessageDestination | null>(null);
  const [loadedGuild, setLoadedGuild] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | "guild" | "channel" | "category" | "settings" | "editProfile" | "nodes" | "security" | "createGroup" | "addGroupMember">(null);
  const { nodes, activeNodeId } = useNodes();
  const instancePolicy = scopedPolicy?.nodeId === activeNodeId ? scopedPolicy.policy : null;

  useEffect(() => {
    for (const node of nodeManager.getSnapshot().nodes) {
      if (node.token) void loadNotificationPreferences(node.id).catch(() => {});
    }
    return onAnyNode("open", (_, nodeId) => { void loadNotificationPreferences(nodeId).catch(() => {}); });
  }, []);

  useEffect(() => onAnyNode("notifications.updated", (data: NotificationPreference, nodeId) => {
    updateNotificationPreference(nodeId, data);
  }), []);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const receive = (event: MessageEvent) => {
      if (event.data?.type !== "notification-open" || typeof event.data.url !== "string") return;
      try { setNotification(parseNotificationLink(new URL(event.data.url))); } catch { /* Invalid URL */ }
    };
    navigator.serviceWorker.addEventListener("message", receive);
    return () => navigator.serviceWorker.removeEventListener("message", receive);
  }, []);
  const activeNode = nodes.find((n) => n.id === activeNodeId) ?? nodes[0] ?? null;

  useEffect(() => {
    if (!activeNodeId || nodeManager.getNode(activeNodeId)?.user?.id !== user.id) return;
    let live = true;
    void e2eeManager.ensureDeviceRegistered(activeNodeId, user.id).catch(err => {
      if (!live) return;
      if (!e2eeManager.recoveryReason(activeNodeId)) toast(String(err), "error");
    });
    return () => { live = false; };
  }, [activeNodeId, user.id]);
  useEffect(() => {
    const url = new URL(location.href);
    if (!url.searchParams.get("invite")) return;
    setInviteInput(url.href);
    setDialog("guild");
    url.searchParams.delete("invite");
    url.searchParams.delete("channel");
    url.hash = "";
    history.replaceState(history.state, "", url);
  }, []);

  // D02: Handle cold-start and warm tiscord://join?code=... deep links with deduplication.
  useEffect(() => {
    let lastHandled = "";
    let lastAt = 0;
    const handleDeepLink = (raw: string) => {
      const parsed = parseDeepLinkInvite(raw);
      if (!parsed) return;
      const nowMs = Date.now();
      if (parsed.raw === lastHandled && nowMs - lastAt < 2000) return;
      lastHandled = parsed.raw;
      lastAt = nowMs;
      setInviteInput(parsed.raw);
      setDialog("guild");
    };
    const onDom = (ev: Event) => {
      const detail = (ev as CustomEvent<string>).detail;
      if (typeof detail === "string") handleDeepLink(detail);
    };
    window.addEventListener(DEEP_LINK_EVENT, onDom);
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    const bridge = tauri();
    if (bridge) {
      void bridge.core.invoke<string | null>("take_pending_deep_link").then((link) => {
        if (!cancelled && link) handleDeepLink(link);
      }).catch(() => {});
      void bridge.event.listen("deep-link", (e) => {
        if (!cancelled && typeof e.payload === "string") handleDeepLink(e.payload);
      }).then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      }).catch(() => {});
    }
    return () => {
      cancelled = true;
      window.removeEventListener(DEEP_LINK_EVENT, onDom);
      unlisten?.();
    };
  }, []);

  const [serverSettingsTab, setServerSettingsTab] = useState<ServerSettingsTab | null>(null);
  const [editingChannel, setEditingChannel] = useState<Channel | null>(null);
  const [assignRolesFor, setAssignRolesFor] = useState<Member | null>(null);
  const [banTarget, setBanTarget] = useState<Member | null>(null);
  const [channelDefaultKind, setChannelDefaultKind] = useState<"text" | "voice">("text");
  const [channelDefaultCat, setChannelDefaultCat] = useState<string>("");
  const [confirm, setConfirm] = useState<ConfirmState>(null);
  const [rename, setRename] = useState<RenameState>(null);
  useEffect(() => setRename(null), [guildId]);
  const [miniProfile, setMiniProfile] = useState<MiniProfileData | null>(null);
  const [pokeTarget, setPokeTarget] = useState<{ id: string; username: string; guildId?: string | null } | null>(null);
  const regionRequest = useRef(0);
  const [joiningChannel, setJoiningChannel] = useState<string | null>(null);
  const [regionPicker, setRegionPicker] = useState<{
    channel: Channel; password?: string; watch?: string; policy: VoicePolicy; node: string;
  } | null>(null);
  const [pwChannel, setPwChannel] = useState<{ channel: Channel; watch?: string } | null>(null);
  const [soundboardOpen, setSoundboardOpen] = useState(false);
  const [botAppsTab, setBotAppsTab] = useState<BotAppsTab | null>(null);
  const [whisperOpen, setWhisperOpen] = useState(false);
  const [streamPickerOpen, setStreamPickerOpen] = useState(false);
  const [camMenuAnchor, setCamMenuAnchor] = useState<HTMLElement | null>(null);
  const [streamMenuAnchor, setStreamMenuAnchor] = useState<HTMLElement | null>(null);
  useMusicDuckingSync();

  const v = useVoice();
  useStreamThumbnailPublisher(v, voice.sharePaused);
  useEffect(() => { setStreamPickerOpen(false); setStreamMenuAnchor(null); }, [v.channel?.id, v.nodeId, v.sharing]);
  useEffect(() => {
    if (v.status !== "connected" || !v.canSpeak || v.audioOnly) setStreamPickerOpen(false);
  }, [v.status, v.canSpeak, v.audioOnly]);
  useEffect(() => { if (!v.cameraOn) setCamMenuAnchor(null); }, [v.cameraOn]);
  useEffect(() => { if (!v.sharing) setStreamMenuAnchor(null); }, [v.sharing]);
  useEffect(() => {
    if (section !== "guild" || guildView !== "voice" || v.status !== "connected" ||
        (previewKind === "screen" && !v.sharing && !v.shareBusy) ||
        (previewKind === "camera" && !v.cameraOn && !v.cameraBusy)) setPreviewKind(null);
  }, [section, guildView, previewKind, v.status, v.sharing, v.cameraOn, v.cameraBusy, v.shareBusy]);
  const callSnap = useCall();
  const streamerActive = useStreamerMode();
  const autoStreamerRef = useRef(false);
  const autoEnabled = useSyncExternalStore(subscribeSettings, () => getSettings().streamerModeAuto);
  const autoSharing = autoEnabled && Boolean(v.sharing || callSnap.active?.sharing);
  useEffect(() => {
    if (!autoSharing || streamerMode.isActive()) return;
    autoStreamerRef.current = true;
    setStreamerModeEnabled(true);
    return () => {
      if (autoStreamerRef.current) setStreamerModeEnabled(false);
      autoStreamerRef.current = false;
    };
  }, [autoSharing]);
  useEffect(() => {
    if (!streamerActive) autoStreamerRef.current = false;
  }, [streamerActive]);
  const hotkeys = useHotkeys();
  const shortcutHint = (action: Action) => hotkeys[action] ? " (" + describe(hotkeys[action]) + ")" : "";
  // OS-registered actions arrive via global-action even in the foreground.
  // Polled actions only arrive in the background, so keep their DOM handler.
  const registeredActions = useRef(new Set<string>());
  // D07: Register configured global shortcuts at desktop startup and whenever hotkeys change.
  useEffect(() => {
    const bridge = tauri();
    if (!bridge) return;
    let cancelled = false;
    void bridge.core
      .invoke<{ registered: string[]; failed: string[] }>("global_hotkeys_sync", { bindings: { ...hotkeys, pushToMute: undefined } })
      .then(({ registered, failed }) => {
        if (cancelled) return;
        registeredActions.current = new Set(registered);
        if (failed.length) toast(uiText("Could not register global shortcuts: ") + failed.join(", "));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [hotkeys]);

  useEffect(() => {
    function hotkey(e: KeyboardEvent) {
      if (e.repeat || e.isComposing || e.defaultPrevented) return;
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.target instanceof HTMLElement &&
        (e.target.closest("input,textarea,select,[contenteditable=true]") ||
          (e.target.closest("button") && ["Space", "Enter"].includes(e.code)))) return;
      const keys = getSettings().hotkeys;
      const pressed = chord(e, e.code);
      const action = actionIds.find(id => keys[id] && keys[id] === pressed);
      if (!action) return;
      const direct = callEngine.getSnapshot().active;
      if ((!direct && !voice.getSnapshot().channel) || document.querySelector('.ui-backdrop, .lightbox, .mini-profile, [role="menu"]')) return;
      e.preventDefault();
      if (registeredActions.current.has(action)) return;
      switch (action) {
        case "mute": void (direct ? callEngine.toggleMute() : voice.toggleMute()); break;
        case "deafen": void (direct ? callEngine.toggleDeafen() : voice.toggleDeafen()); break;
        case "camera": void (direct ? callEngine.toggleCamera() : voice.toggleCamera()); break;
        case "leave": void (direct ? callEngine.end() : voice.leave()); break;
        default: return;
      }
    }
    window.addEventListener("keydown", hotkey);
    return () => window.removeEventListener("keydown", hotkey);
  }, []);
  const act = useActivity();
  const conn = useSyncExternalStore(onStatus, connectionStatus);

  const guild = guilds.find((g) => g.id === guildId) ?? null;
  const activeVoiceChannel = v.status === "connected" ? v.channel : null;
  const musicGuildId = activeVoiceChannel?.guild_id ?? guild?.id ?? null;
  const musicVoiceChannelId = activeVoiceChannel?.id ?? null;
  useEffect(() => {
    musicClient.attachGuild(musicGuildId, musicVoiceChannelId);
  }, [musicGuildId, musicVoiceChannelId, guild?.is_encrypted]);
  useEffect(() => {
    regionRequest.current++;
    setJoiningChannel(null);
    setRegionPicker(null);
  }, [guildId, guild?._nodeId]);
  const textChannels = channels.filter((c) => c.kind === "text");
  const voiceChannels = channels.filter((c) => c.kind === "voice");
  const textChannel = channels.find((c) => c.id === textId) ?? textChannels[0] ?? null;
  const myMember = roster.find((m) => m.id === user.id);
  const myRole = myMember?.role ?? (guild?.owner_id === user.id ? "owner" : "member");
  const myPerms = myMember?.permissions ?? (guild?.owner_id === user.id ? PERM_ALL : 0);
  const editableGuild = !!guild;
  const canManageServer = editableGuild && hasPerm(myPerms, PERM.MANAGE_SERVER);
  const canListMembers = !guild?.hide_members || hasPerm(myPerms, PERM.MANAGE_SERVER);
  // Drop cached names from mentions and search immediately, even during a slow refresh.
  const members = useMemo(() => canListMembers ? roster : myMember ? [myMember] : [],
    [canListMembers, roster, myMember]);
  const guildAvatars = useMemo(() => new Map(members.flatMap(member => member.guild_avatar_key
    ? [[member.id, member.guild_avatar_key] as const] : [])), [members]);
  function applyGuildAvatar(id: string, userId: string, key: string | null) {
    if (loadedGuild !== id) return;
    setMembers(prev => prev.map(member => member.id === userId ? { ...member, guild_avatar_key: key } : member));
  }
  const receiveGuildAvatar = useEffectEvent((event: { guild_id: string; user_id: string; guild_avatar_key: string | null }) => {
    applyGuildAvatar(event.guild_id, event.user_id, event.guild_avatar_key);
  });
  useEffect(() => on("guild.avatar", event => receiveGuildAvatar(event)), []);
  const canManageRoles = editableGuild && hasPerm(myPerms, PERM.MANAGE_ROLES);
  const canManageChannels = editableGuild && hasPerm(myPerms, PERM.MANAGE_CHANNELS);
  const canManageMessages = hasPerm(myPerms, PERM.MANAGE_MESSAGES);
  const canKickPerm = editableGuild && hasPerm(myPerms, PERM.KICK_MEMBERS);
  const canBanPerm = editableGuild && hasPerm(myPerms, PERM.BAN_MEMBERS);
  const canVoiceMute = editableGuild && hasPerm(myPerms, PERM.VOICE_MUTE_MEMBERS);
  const canVoiceDeafen = editableGuild && hasPerm(myPerms, PERM.VOICE_DEAFEN_MEMBERS);
  const canVoiceMove = editableGuild && hasPerm(myPerms, PERM.VOICE_MOVE_MEMBERS);
  const canUseSoundboard = hasPerm(myPerms, PERM.USE_SOUNDBOARD);
  const canPokeGuild = hasPerm(myPerms, PERM.POKE_MEMBERS);
  const canCreateInvites = editableGuild && hasPerm(myPerms, PERM.CREATE_INVITES);
  const canManageExpressions = editableGuild && hasPerm(myPerms, PERM.MANAGE_EXPRESSIONS);
  const canViewAudit = editableGuild && hasPerm(myPerms, PERM.VIEW_AUDIT_LOG);
  const canOpenSecurity = editableGuild && (canManageServer || guild.owner_id === user.id);
  const canNickname = editableGuild && hasPerm(myPerms, PERM.MANAGE_NICKNAMES);
  const canOpenServerSettings =
    (canListMembers && (canNickname || canBanPerm || canKickPerm)) ||
    canManageServer ||
    canManageRoles ||
    canCreateInvites ||
    canManageExpressions ||
    canViewAudit ||
    canOpenSecurity;

  const memberRank = (m: Member) =>
    m.role === "owner" ? Number.MAX_SAFE_INTEGER : m.role === "admin" ? 1_000_000 : Math.max(0, ...(m.roles ?? []).map((r) => r.position));
  const myRank = myMember ? memberRank(myMember) : guild?.owner_id === user.id ? Number.MAX_SAFE_INTEGER : 0;
  const canActOn = (m: Member) => !!guild && (m.id === user.id || myRank === Number.MAX_SAFE_INTEGER || memberRank(m) < myRank);

  const loadGuilds = useCallback(async () => {
    const allNodes = nodeManager.getSnapshot().nodes.filter((n) => Boolean(n.token));
    if (allNodes.length === 0) {
      const gs = await api<Guild[]>("/guilds");
      setGuilds(gs);
      setGuildsReady(true);
      if (gs.length === 0) {
        setGuildId(null);
        setSection("home");
      } else {
        setGuildId((cur) => (gs.some((g) => g.id === cur) ? cur : gs[0].id));
      }
      return;
    }

    const perNode = await Promise.all(
      allNodes.map(async (n) => {
        if (n.status === "offline" || n.status === "idle") return n.cachedGuilds.map(g => ({ ...g, _nodeId: n.id }));
        try {
          const gs = await nodeApi<Guild[]>(n.id, "/guilds");
          nodeManager.setCachedGuilds(n.id, gs);
          e2eeManager.observeGuilds(n.id, gs);
          void e2eeManager.prepareGuilds(n.id, gs).catch(err => {
            if (n.id !== nodeManager.getActiveNodeId() || nodeManager.getNode(n.id)?.user?.id !== n.user?.id) return;
            if (!e2eeManager.recoveryReason(n.id)) toast(String(err), "error");
          });
          return gs.map((g) => ({ ...g, _nodeId: n.id }));
        } catch {
          // Keep cached guilds visible (dimmed) when this node is offline during a blackout!
          return n.cachedGuilds.map((g) => ({ ...g, _nodeId: n.id }));
        }
      }),
    );

    const combined = perNode.flat();
    setGuilds(combined);
    setGuildsReady(true);
    if (combined.length === 0) {
      setGuildId(null);
      setSection("home");
    } else {
      const curNodeId = nodeManager.getActiveNodeId();
      setGuildId((cur) => {
        if (cur && combined.some((g) => g.id === cur)) {
          const found = combined.find((g) => g.id === cur)!;
          const foundNode = nodeManager.getNode(found._nodeId);
          if (foundNode && foundNode.status !== "offline") return cur;
        }
        const preferred =
          combined.find((g) => g._nodeId === curNodeId && nodeManager.getNode(g._nodeId)?.status !== "offline") ??
          combined.find((g) => nodeManager.getNode(g._nodeId)?.status !== "offline") ??
          combined[0];
        if (preferred?._nodeId && preferred._nodeId !== curNodeId) {
          nodeManager.setActiveNode(preferred._nodeId);
        }
        return preferred?.id ?? null;
      });
    }
  }, []);

  const friendsRequest = useRef(0);
  const loadFriends = useCallback(() => {
    const request = ++friendsRequest.current;
    const nodeId = nodeManager.getActiveNodeId();
    api<FriendsResponse>("/friends").then(data => {
      if (request === friendsRequest.current && nodeId === nodeManager.getActiveNodeId()) setFriends(data);
    }).catch(() => {});
  }, []);

  const getFriend = useEffectEvent((id: string) => friends.friends.find(f => f.id === id));
  useEffect(() => {
    let timer: number | undefined;
    const refresh = () => {
      timer ??= window.setTimeout(() => { timer = undefined; loadFriends(); }, 180);
    };
    const off = [
      on("voice.state", (d: VoiceMember & { joined: boolean }) => {
        const f = getFriend(d.user_id);
        if (!f?.online) return;
        if (!d.joined || f.voice?.channel_id !== d.channel_id || f.voice?.sharing !== d.sharing) refresh();
      }),
      on("presence.update", d => {
        const f = getFriend(d.user_id);
        if (d.online && f && !f.online) refresh();
      }),
      ...["guild.updated", "guild.roles_updated", "guild.member_role", "guild.channel_updated",
        "guild.channel_deleted", "guild.member_left", "guild.deleted", "guild.channels_updated"].map(t => on(t, refresh)),
    ];
    return () => {
      window.clearTimeout(timer);
      off.forEach(unsubscribe => unsubscribe());
    };
  }, [activeNodeId, loadFriends]);

  const loadGroups = useCallback(() => {
    api<DmGroup[]>("/groups").then(setDmGroups).catch(() => {});
  }, []);

  const loadInstancePolicy = useCallback(() => {
    const nodeId = nodeManager.getActiveNodeId();
    api<InstancePolicyResponse>("/instance/policy").then(policy => {
      // An interrupted response must not replace the last usable policy.
      if (policy?.settings && policy.quota && nodeId === nodeManager.getActiveNodeId()) {
        setScopedPolicy({ nodeId, policy });
      }
    }).catch(() => {});
  }, []);

  const loadUnreads = useCallback(() => {
    fetchUnreads()
      .then((snap) => {
        const chU: Record<string, number> = {};
        const chM: Record<string, number> = {};
        for (const [cid, ent] of Object.entries(snap.channels ?? {})) {
          if (ent.unread > 0) chU[cid] = ent.unread;
          if (ent.mentions > 0) chM[cid] = ent.mentions;
        }
        const dmU: Record<string, number> = {};
        for (const [pid, ent] of Object.entries(snap.dms ?? {})) {
          if (ent.unread > 0) dmU[pid] = ent.unread;
        }
        const grpU: Record<string, number> = {};
        for (const [gid, ent] of Object.entries(snap.groups ?? {})) {
          if (ent.unread > 0) grpU[gid] = ent.unread;
        }
        setUnreadChannels(chU);
        setMentionChannels(chM);
        setUnreadDms(dmU);
        setUnreadGroups(grpU);
      })
      .catch(() => {});
  }, []);

  const channelRequest = useRef(0);
  const loadChannels = useCallback(async (id: string) => {
    const request = ++channelRequest.current;
    const [ch, mem, vs, rl, cats, ems, stks, snds] = await Promise.all([
      api<Channel[]>(`/guilds/${id}/channels`),
      api<Member[]>(`/guilds/${id}/members`),
      api<VoiceMember[]>(`/guilds/${id}/voice`),
      api<GuildRole[]>(`/guilds/${id}/roles`).catch(() => [] as GuildRole[]),
      api<ChannelCategory[]>(`/guilds/${id}/categories`).catch(() => [] as ChannelCategory[]),
      api<GuildEmoji[]>(`/guilds/${id}/emojis`).catch(() => [] as GuildEmoji[]),
      api<GuildSticker[]>(`/guilds/${id}/stickers`).catch(() => [] as GuildSticker[]),
      api<SoundboardClip[]>(`/guilds/${id}/soundboard`).catch(() => [] as SoundboardClip[]),
    ]);
    if (request !== channelRequest.current) return;
    setLoadedGuild(id);
    setChannels(ch);
    setMembers(mem);
    setPresence(vs);
    setRoles(rl);
    setCategories(cats);
    setEmojis(ems);
    setStickers(stks);
    setSounds(snds);
  }, []);

  useEffect(() => {
    loadGuilds().catch((e) => toast(e.message, "error"));
    loadFriends();
    loadGroups();
    loadInstancePolicy();
    loadUnreads();
  }, [loadGuilds, loadFriends, loadGroups, loadInstancePolicy, loadUnreads]);

  useEffect(() => {
    setDndMode(user.presence_status === "dnd");
  }, [user.presence_status]);

  useEffect(() => {
    if (guild) {
      voice.configureAfk(guild.id, guild.afk_channel_id ?? null, guild.afk_timeout_secs ?? 300);
    }
  }, [guild?.id, guild?.afk_channel_id, guild?.afk_timeout_secs]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    ++channelRequest.current;
    setLoadedGuild(null);
    setInviteTarget(null);
    setChannels([]);
    setMembers([]);
    setCategories([]);
    setPresence([]);
    if (guildId && guild) {
      localStorage.setItem("tiscord.guild", guildId);
      setTextId(null);
      setPinsOpen(false);
      setActiveThread(null);
      loadChannels(guildId).catch((e) => toast(e.message, "error"));
    } else if (!guildId) {
      localStorage.removeItem("tiscord.guild");
      setRoles([]);
      setEmojis([]);
      setStickers([]);
      setSounds([]);
      setPinsOpen(false);
      setActiveThread(null);
    }
  }, [guildId, guild?.id, loadChannels]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reload node-scoped Home data (friends, group DMs & instance policy) when user switches active node.
  useEffect(() => {
    setFriends(EMPTY_FRIENDS);
    loadFriends();
    loadGroups();
    loadInstancePolicy();
    loadUnreads();
  }, [activeNodeId, loadFriends, loadGroups, loadInstancePolicy, loadUnreads]);

  useEffect(
    () =>
      onAnyNode("open", (_d, openedNodeId) => {
        void loadGuilds().catch(() => {});
        if (openedNodeId === nodeManager.getActiveNodeId()) {
          loadFriends();
          loadGroups();
          loadInstancePolicy();
          loadUnreads();
          if (guildId) loadChannels(guildId).catch(() => {});
        }
      }),
    [guildId, loadFriends, loadGroups, loadInstancePolicy, loadGuilds, loadChannels, loadUnreads],
  );

  // Inactive nodes stay connected, but their events never reach the active view's handlers.
  useEffect(() => {
    function notifyOtherNode(kind: "friend" | "group" | "dm" | "mention" | "channel", nodeId: string, from: string | null, title: string, body: string, scopeEnabled = false) {
      if (nodeId === nodeManager.getActiveNodeId()) return;
      const node = nodeManager.getNode(nodeId);
      if (!node?.user || node.user.id === from || node.user.presence_status === "dnd") return;
      if (!voice.getSnapshot().deafened) playMessageSound(kind);
      if (kind === "friend" || !pushEnabled(nodeId, node.user.id)) {
        notifyDesktop(nodeManager.nodeDisplayName(node) + " · " + title, body, undefined, kind, scopeEnabled);
      }
    }
    const off = [
      onAnyNode("friend.request", (_, id) => notifyOtherNode("friend", id, null, uiText("Friend request"), uiText("You received a new friend request"))),
      onAnyNode("dm.message", (m: DmMessage, id) => {
        if (notificationMode(id, "dm", m.sender_id) === "mute") return;
        notifyOtherNode("dm", id, m.sender_id, uiText("Message from ") + m.sender,
          m.encryption_version === 1 ? uiText("New message") : m.content || uiText("Sent an attachment"));
      }),
      onAnyNode("group.message", (m: GroupMessage, id) => {
        const mode = notificationMode(id, "group", m.group_id);
        const me = nodeManager.getNode(id)?.user;
        if (mode === "mute" || (mode === "mentions" && (!me || m.encryption_version === 1 || !mentionsUser(m.content, me.username)))) return;
        notifyOtherNode("group", id, m.author_id, uiText("Group message from ") + m.author,
          m.encryption_version === 1 ? uiText("New message") : m.content || uiText("Sent an attachment"), mode !== "inherit");
      }),
      onAnyNode("message", (m: Message, id) => {
        if (id === nodeManager.getActiveNodeId()) return;
        const me = nodeManager.getNode(id)?.user;
        if (!me) return;
        const mode = notificationMode(id, "channel", m.channel_id, m.guild_id);
        const mentioned = mentionsAccount(m, me);
        if (mode === "mute" || (!mentioned && mode !== "all")) return;
        notifyOtherNode(mentioned ? "mention" : "channel", id, m.author_id,
          mentioned ? m.author + uiText(" mentioned you") : uiText("Channel message from ") + m.author,
          m.encryption_version === 1 ? uiText("New message") : m.content || uiText("Sent an attachment"), mode !== "inherit");
      }),
    ];
    return () => off.forEach(unsubscribe => unsubscribe());
  }, []);

  useEffect(
    () =>
      on("unread.ack", () => { void loadUnreads(); }),
    [loadUnreads],
  );

  useEffect(
    () =>
      on("group.created", (g: DmGroup) => {
        setDmGroups((prev) => (prev.some((x) => x.id === g.id) ? prev.map((x) => (x.id === g.id ? g : x)) : [g, ...prev]));
      }),
    [],
  );
  useEffect(
    () =>
      on("group.updated", (g: DmGroup) => {
        setDmGroups((prev) => prev.map((x) => (x.id === g.id ? g : x)));
      }),
    [],
  );
  useEffect(
    () =>
      on("group.deleted", (d: { id: string; kicked?: boolean }) => {
        setDmGroups((prev) => prev.filter((x) => x.id !== d.id));
        if (activeGroupId === d.id) {
          setActiveGroupId(null);
          if (homeTab === "group") setHomeTab("friends");
        }
        if (d.kicked) toast(uiText("You were removed from a group DM"), "error");
      }),
    [activeGroupId, homeTab],
  );
  useEffect(
    () =>
      on("group.message", (m: GroupMessage) => {
        setDmGroups((prev) =>
          prev.map((g) => (g.id === m.group_id ? { ...g, last_message_at: Math.max(g.last_message_at, m.created_at) } : g)),
        );
        if (m.author_id === user.id) return;
        const viewing = !document.hidden && document.hasFocus() && section === "home" && homeTab === "group" && activeGroupId === m.group_id;
        if (viewing) {
          void ackGroup(m.group_id, m.id).catch(() => {});
          return;
        }
        setUnreadGroups((prev) => ({ ...prev, [m.group_id]: (prev[m.group_id] ?? 0) + 1 }));
        const mode = notificationMode(activeNodeId ?? "", "group", m.group_id);
        if (mode === "mute" || (mode === "mentions" && (m.encryption_version === 1 || !mentionsUser(m.content, user.username)))) return;
        if (!v.deafened) playMessageSound("group");
        const isEnc = (m.encryption_version ?? 0) === 1;
        if (!pushEnabled(activeNodeId, user.id)) notifyDesktop(
          uiText("Group message from {0}", { 0: m.author }),
          isEnc ? uiText("New message") : m.content || uiText("Sent an attachment"), undefined, "group", mode !== "inherit",
        );
      }),
    [activeGroupId, activeNodeId, homeTab, section, user.id, user.username, v.deafened],
  );

  useEffect(
    () =>
      on("friend.request", () => {
        loadFriends();
        if (!v.deafened) playMessageSound("friend");
        notifyDesktop(uiText("Tiscord — Friend Request"), uiText("You received a new friend request"), undefined, "friend");
      }),
    [loadFriends, v.deafened],
  );
  useEffect(() => on("friend.accepted", loadFriends), [loadFriends]);
  useEffect(() => on("friend.close_accepted", () => {
    notifyDesktop(uiText("Close Friends"), uiText("Your Close Friend request was accepted"), undefined, "friend");
  }), []);
  useEffect(() => on("friend.close_request", () => {
    notifyDesktop(uiText("Close Friend Request"), uiText("Review the request in Friends > Pending"), undefined, "friend");
  }), []);
  useEffect(() => on("friend.updated", loadFriends), [loadFriends]);

  useEffect(
    () =>
      on("user.updated", (d: { id: string; status_text?: string | null; avatar_updated_at?: number | null; bio?: string | null; banner_updated_at?: number | null }) => {
        if (d.id === user.id) {
          onUserUpdate({
            status_text: d.status_text ?? null,
            avatar_updated_at: d.avatar_updated_at ?? null,
            bio: d.bio ?? null,
            banner_updated_at: d.banner_updated_at ?? null,
          });
        }
        setMembers((prev) =>
          prev.map((m) =>
            m.id === d.id
              ? {
                  ...m,
                  status_text: d.status_text ?? null,
                  avatar_updated_at: d.avatar_updated_at ?? null,
                  bio: d.bio ?? null,
                  banner_updated_at: d.banner_updated_at ?? null,
                }
              : m,
          ),
        );
        setFriends((prev) => ({
          ...prev,
          friends: prev.friends.map((f) =>
            f.id === d.id
              ? {
                  ...f,
                  status_text: d.status_text ?? null,
                  avatar_updated_at: d.avatar_updated_at ?? null,
                  bio: d.bio ?? null,
                  banner_updated_at: d.banner_updated_at ?? null,
                }
              : f,
          ),
        }));
      }),
    [onUserUpdate, user.id],
  );

  useEffect(
    () =>
      on("activity.update", (d: { user_id: string; activity: GameActivity | null }) => {
        setMembers((prev) => prev.map((m) => (m.id === d.user_id && m.online ? { ...m, activity: d.activity } : m)));
        setFriends((prev) => ({
          ...prev,
          friends: prev.friends.map((f) => (f.id === d.user_id && f.online ? { ...f, activity: d.activity } : f)),
        }));
      }),
    [],
  );

  // Register app-wide fallback custom context menu for background / general right-clicks.
  useEffect(() => {
    setContextMenuFallback(() => {
      const theme = getSettings().theme;
      const items: CtxItem[] = [
        {
          label: uiText("Search Messages"),
          icon: <Search size={14} strokeWidth={1.8} />,
          shortcut: "Ctrl+F",
          onSelect: () => setSearchOpen(true),
        },
        ...(canListMembers && section === "guild" ? [{
          label: showMembers ? uiText("Hide Members List") : uiText("Show Members List"),
          icon: <Users size={14} strokeWidth={1.8} />,
          onSelect: () => setShowMembers((m) => !m),
        }] : []),
        "separator",
        {
          label: theme === "dark" ? uiText("Switch to Light Theme") : uiText("Switch to Dark Theme"),
          icon: <SunMoon size={14} strokeWidth={1.8} />,
          onSelect: () => updateSettings({ theme: theme === "dark" ? "light" : "dark" }),
        },
        {
          label: uiText("Settings"),
          icon: <Settings size={14} strokeWidth={1.8} />,
          onSelect: () => setDialog("settings"),
        },
        {
          label: uiText("Reload"),
          icon: <RefreshCw size={14} strokeWidth={1.8} />,
          onSelect: () => window.location.reload(),
        },
      ];
      return items;
    });
    return () => setContextMenuFallback(null);
  }, [showMembers, canListMembers, section]);

  useEffect(
    () =>
      on("presence.update", (d: { user_id: string; online: boolean; presence_status?: PresenceStatus }) => {
        if (d.user_id === user.id && d.presence_status) {
          onUserUpdate({ presence_status: d.presence_status });
        }
        setFriends((prev) => ({
          ...prev,
          friends: prev.friends.map((f) =>
            f.id === d.user_id ? { ...f, ...(!d.online && { voice: null, activity: null }), online: d.online, presence_status: d.presence_status ?? (d.online ? "online" : "offline") } : f,
          ),
        }));
        setMembers((prev) =>
          prev.map((m) =>
            m.id === d.user_id ? { ...m, ...(!d.online && { activity: null }), online: d.online, presence_status: d.presence_status ?? (d.online ? "online" : "offline") } : m,
          ),
        );
      }),
    [onUserUpdate, user.id],
  );

  useEffect(
    () =>
      on("guild.updated", (g: Guild) => {
        setGuilds((prev) => prev.map(x => x.id === g.id
          ? { ...x, ...g, invite_code: x.invite_code ? g.invite_code : "" }
          : x));
        if (g.id === guildId && g.hide_members !== guild?.hide_members) {
          loadChannels(g.id).catch(() => {});
        }
        loadInstancePolicy();
      }),
    [loadInstancePolicy, guildId, guild?.hide_members, loadChannels],
  );
  useEffect(
    () =>
      on("guild.deleted", (d: { id: string }) => {
        setGuilds((prev) => {
          const rest = prev.filter((x) => x.id !== d.id);
          if (guildId === d.id) {
            setGuildId(rest[0]?.id ?? null);
            if (rest.length === 0) setSection("home");
          }
          return rest;
        });
        loadInstancePolicy();
        toast(uiText("A server was deleted"));
      }),
    [guildId, loadInstancePolicy],
  );
  useEffect(
    () =>
      on("guild.channel_created", (ch: Channel) => {
        if (ch.guild_id === guildId) setChannels((prev) => (prev.some((x) => x.id === ch.id) ? prev : [...prev, ch]));
      }),
    [guildId],
  );
  useEffect(
    () =>
      on("guild.channel_updated", (ch: Channel) => {
        if (ch.guild_id === guildId) setChannels((prev) => prev.map((x) => (x.id === ch.id ? ch : x)));
      }),
    [guildId],
  );
  useEffect(
    () =>
      on("guild.channel_deleted", (d: { guild_id: string; id: string }) => {
        if (d.guild_id === guildId) {
          setChannels((prev) => prev.filter((x) => x.id !== d.id));
          setEditingChannel(prev => prev?.id === d.id ? null : prev);
          if (v.channel?.id === d.id) void voice.leave();
        }
      }),
    [guildId, v.channel?.id],
  );
  useEffect(
    () =>
      on("guild.channels_updated", (d: { guild_id: string }) => {
        if (d.guild_id === guildId) loadChannels(guildId).catch(() => {});
      }),
    [guildId, loadChannels],
  );
  useEffect(
    () =>
      on("guild.roster_changed", (d: { guild_id: string }) => {
        if (d.guild_id !== guildId) return;
        setMembers(prev => prev.filter(m => m.id === user.id));
        void loadChannels(guildId).catch(() => {});
      }),
    [guildId, loadChannels, user.id],
  );
  useEffect(
    () =>
      on("guild.member_joined", (d: { guild_id: string }) => {
        if (d.guild_id === guildId) loadChannels(guildId).catch(() => {});
      }),
    [guildId, loadChannels],
  );
  useEffect(
    () =>
      on("guild.nickname", (d: { guild_id: string; user_id: string; nickname: string | null }) => {
        if (d.guild_id === guildId) setMembers(prev => prev.map(m => m.id === d.user_id ? { ...m, nickname: d.nickname } : m));
      }),
    [guildId],
  );
  useEffect(
    () =>
      on("guild.member_role", (d: { guild_id: string; user_id: string; role: Member["role"] }) => {
        if (d.guild_id === guildId) {
          setMembers((prev) => prev.map((m) => (m.id === d.user_id ? { ...m, role: d.role } : m)));
          loadChannels(guildId).catch(() => {});
        }
      }),
    [guildId, loadChannels],
  );
  useEffect(
    () =>
      on("guild.roles_updated", (d: { guild_id: string; user_id?: string }) => {
        if (d.guild_id === guildId) loadChannels(guildId).catch(() => {});
        if (!d.user_id || d.user_id === user.id) void loadGuilds().catch(() => {});
        loadInstancePolicy();
      }),
    [guildId, loadChannels, loadGuilds, loadInstancePolicy, user.id],
  );
  useEffect(
    () =>
      on("guild.categories_updated", (d: { guild_id: string }) => {
        if (d.guild_id === guildId) loadChannels(guildId).catch(() => {});
      }),
    [guildId, loadChannels],
  );
  useEffect(
    () =>
      on("guild.emojis_updated", (d: { guild_id: string }) => {
        if (d.guild_id === guildId) loadChannels(guildId).catch(() => {});
      }),
    [guildId, loadChannels],
  );
  useEffect(
    () =>
      on("guild.stickers_updated", (d: { guild_id: string }) => {
        if (d.guild_id === guildId) loadChannels(guildId).catch(() => {});
      }),
    [guildId, loadChannels],
  );
  useEffect(
    () =>
      on("guild.sounds_updated", (d: { guild_id: string }) => {
        if (d.guild_id === guildId) loadChannels(guildId).catch(() => {});
      }),
    [guildId, loadChannels],
  );
  useEffect(
    () =>
      on("guild.member_timeout", (d: { guild_id: string; user_id: string; timed_out_until: number | null }) => {
        if (d.guild_id !== guildId) return;
        setMembers((prev) =>
          prev.map((m) => (m.id === d.user_id ? { ...m, timed_out_until: d.timed_out_until } : m)),
        );
      }),
    [guildId],
  );
  useEffect(
    () =>
      on("guild.voice_mod", (d: { guild_id: string; user_id: string; server_muted: boolean; server_deafened: boolean }) => {
        if (d.guild_id !== guildId) return;
        setMembers((prev) =>
          prev.map((m) =>
            m.id === d.user_id ? { ...m, server_muted: d.server_muted, server_deafened: d.server_deafened } : m,
          ),
        );
      }),
    [guildId],
  );
  useEffect(
    () =>
      on("guild.member_left", (d: { guild_id: string; user_id: string; kicked?: boolean; banned?: boolean }) => {
        if (d.user_id === user.id) {
          setGuilds((prev) => {
            const rest = prev.filter((g) => g.id !== d.guild_id);
            if (guildId === d.guild_id) {
              setGuildId(rest[0]?.id ?? null);
              if (rest.length === 0) setSection("home");
            }
            return rest;
          });
          loadInstancePolicy();
          if (d.banned) toast(uiText("You were banned from a server"), "error");
          else if (d.kicked) toast(uiText("You were kicked from a server"), "error");
          return;
        }
        if (d.guild_id === guildId) setMembers((prev) => prev.filter((m) => m.id !== d.user_id));
      }),
    [guildId, loadInstancePolicy, user.id],
  );

  useEffect(
    () =>
      on("voice.state", (d: VoiceMember & { joined: boolean }) => {
        if (d.guild_id !== guildId) return;
        setPresence((prev) => {
          const rest = prev.filter((p) => p.user_id !== d.user_id);
          return d.joined ? [...rest, d] : rest;
        });
      }),
    [guildId],
  );

  useEffect(
    () =>
      on("message", (m: Message) => {
        if (m.author_id === user.id) return;
        const isEnc = (m.encryption_version ?? 0) === 1;
        const mentioned = mentionsAccount(m, user);
        const viewing =
          section === "guild" &&
          ((guildView === "chat" && textChannel?.id === m.channel_id) ||
            (guildView === "voice" && voiceChatOpen && v.channel?.id === m.channel_id));
        if (viewing) {
          void ackChannel(m.channel_id, m.id).catch(() => {});
        } else {
          setUnreadChannels((prev) => ({ ...prev, [m.channel_id]: (prev[m.channel_id] ?? 0) + 1 }));
          if (mentioned) {
            setMentionChannels((prev) => ({ ...prev, [m.channel_id]: (prev[m.channel_id] ?? 0) + 1 }));
          }
        }
        const mode = notificationMode(activeNodeId ?? "", "channel", m.channel_id, m.guild_id ?? guildId ?? undefined);
        if (mode === "mute" || (mode === "mentions" && !mentioned)) return;
        const viaPush = pushEnabled(activeNodeId, user.id);
        if (mentioned) {
          if (!v.deafened) playMessageSound("mention");
          if (!viaPush) notifyDesktop(uiText("{0} mentioned you", { 0: m.author }), m.content || uiText("Sent an attachment"), undefined, "mention", mode !== "inherit");
        } else if ((mode === "all" && !viewing) || document.hidden || !document.hasFocus()) {
          if (!v.deafened) playMessageSound("channel");
          if (!viaPush) notifyDesktop(uiText("Channel message from {0}", { 0: m.author }), isEnc ? uiText("New message") : m.content || uiText("Sent an attachment"), undefined, "channel", mode === "all");
        }
      }),
    [activeNodeId, guildId, guildView, section, textChannel?.id, user.id, user.username, v.channel?.id, v.deafened, voiceChatOpen],
  );

  useEffect(
    () =>
      on("dm.message", (m: DmMessage) => {
        if (m.sender_id === user.id) return;
        const isEnc = (m.encryption_version ?? 0) === 1;
        const viewing = section === "home" && homeTab === "dm" && dmPeer?.id === m.sender_id;
        const mode = notificationMode(activeNodeId ?? "", "dm", m.sender_id);
        const muted = mode === "mute";
        if (!muted && !v.deafened && (!viewing || document.hidden || !document.hasFocus())) {
          playMessageSound();
        }
        if (!muted && !pushEnabled(activeNodeId, user.id)) notifyDesktop(
          uiText("Message from {0}", { 0: m.sender }),
          isEnc ? uiText("New message") : m.content || uiText("Sent an attachment"),
          () => {
            openDm({ id: m.sender_id, username: m.sender });
          },
          "dm", mode === "all",
        );
        if (viewing) {
          void ackDm(m.sender_id, m.id).catch(() => {});
          return;
        }
        setUnreadDms((prev) => ({ ...prev, [m.sender_id]: (prev[m.sender_id] ?? 0) + 1 }));
        if (!muted) toast(uiText("New message from {0}", { 0: m.sender }));
      }),
    [activeNodeId, dmPeer?.id, homeTab, section, user.id, v.deafened],
  );

  useEffect(() => {
    const activeCid =
      section === "guild"
        ? guildView === "chat"
          ? textChannel?.id
          : voiceChatOpen
            ? v.channel?.id
            : null
        : null;
    if (!activeCid) return;
    if (unreadChannels[activeCid] || mentionChannels[activeCid]) {
      setUnreadChannels((prev) => {
        if (!prev[activeCid]) return prev;
        const next = { ...prev };
        delete next[activeCid];
        return next;
      });
      setMentionChannels((prev) => {
        if (!prev[activeCid]) return prev;
        const next = { ...prev };
        delete next[activeCid];
        return next;
      });
      void ackChannel(activeCid).catch(() => {});
    }
  }, [guildView, mentionChannels, section, textChannel?.id, unreadChannels, v.channel?.id, voiceChatOpen]);

  useEffect(
    () =>
      on("voice.track_rejected", (d: { reason?: string }) => {
        toast(d.reason || uiText("Video stream exceeds maximum resolution"), "error");
      }),
    [],
  );

  useEffect(() => {
    if (v.error) {
      toast(v.error, "error");
      voice.clearError();
    }
  }, [v.error]);

  useEffect(() => {
    if (v.notice) {
      toast(v.notice);
      voice.clearNotice();
    }
  }, [v.notice]);

  useEffect(() => {
    voice.setPriorityUsers(presence.filter((p) => p.priority).map((p) => p.user_id));
  }, [presence]);

  useEffect(() => {
    voice.restoreSavedSession();
  }, []);

  useEffect(() => {
    if (v.status === "idle" && guildView === "voice") setGuildView("chat");
  }, [v.status, guildView]);

  const moderateVoice = useCallback(
    (targetId: string, body: VoiceModPayload) => {
      if (!guildId) return;
      api<{ server_muted?: boolean; server_deafened?: boolean }>(`/guilds/${guildId}/voice/${targetId}`, "POST", body)
        .then((res) => {
          if (body.disconnect) toast(uiText("Disconnected user from voice"));
          else if (body.move_channel_id) toast(uiText("Moved user to voice channel"));
          else if (typeof body.server_deafened === "boolean") {
            toast(res.server_deafened ? uiText("User server deafened") : uiText("User server undeafened"));
          } else if (typeof body.server_muted === "boolean") {
            toast(res.server_muted ? uiText("User server muted") : uiText("User server unmuted"));
          }
        })
        .catch((e) => toast((e as Error).message, "error"));
    },
    [guildId],
  );

  const setUserPresence = usePresence(activeNodeId, user.id, user.presence_status ?? "online", onUserUpdate);
  const changePresence = useCallback((st: PresenceStatus) => {
    setUserPresence(st)
      .then(() => toast(uiText("Status set to {0}", { 0: uiText(st === "dnd" ? "Do Not Disturb" : st) })))
      .catch((e) => toast((e as Error).message, "error"));
  }, [setUserPresence]);

  const updateCustomStatus = useCallback(
    async (statusText: string) => {
      try {
        const res = await api<User>("/me", "PATCH", { status_text: statusText });
        onUserUpdate({ status_text: res.status_text ?? null });
        toast(res.status_text ? uiText("Status updated") : uiText("Status cleared"));
        return true;
      } catch (e) {
        toast((e as Error).message, "error");
        return false;
      }
    },
    [onUserUpdate],
  );

  const timeoutMember = useCallback(
    (targetId: string, username: string, durationSecs: number) => {
      if (!guildId) return;
      api(`/guilds/${guildId}/members/${targetId}/timeout`, "PUT", { duration_secs: durationSecs })
        .then(() => {
          toast(durationSecs > 0 ? uiText("Timed out {0}", { 0: username }) : uiText("Removed timeout for {0}", { 0: username }));
        })
        .catch((e) => toast((e as Error).message, "error"));
    },
    [guildId],
  );

  const liveMembers = useMemo(() => new Map(
    presence.filter(p => p.sharing && p.guild_id === guildId).map(p => [p.user_id, p]),
  ), [presence, guildId]);
  const byChannel = useMemo(() => {
    const m = new Map<string, VoiceMember[]>();
    for (const p of presence) m.set(p.channel_id, [...(m.get(p.channel_id) ?? []), p]);
    return m;
  }, [presence]);

  function selectGuild(id: string, explicitNodeId?: string) {
    const target = guilds.find((g) => g.id === id);
    const targetNodeId = explicitNodeId ?? target?._nodeId;
    if (targetNodeId) {
      const targetNode = nodeManager.getNode(targetNodeId);
      if (targetNode && targetNode.status === "offline") {
        toast(uiText("Node \"{0}\" is currently offline — your other nodes remain active", { 0: nodeManager.nodeDisplayName(targetNode) }), "error");
        return;
      }
      if (targetNode && targetNode.id !== nodeManager.getActiveNodeId()) {
        nodeManager.setActiveNode(targetNode.id);
      }
    }
    setDestination(null);
    setGuildId(id);
    setSection("guild");
    setGuildView("chat");
    setSearchOpen(false);
    setPinsOpen(false);
    setActiveThread(null);
    setMobileNav(false);
  }

  function openText(c: Channel) {
    setTextId(c.id);
    setSection("guild");
    setGuildView("chat");
    setSearchOpen(false);
    setPinsOpen(false);
    setActiveThread(null);
    setMobileNav(false);
    setUnreadChannels((prev) => {
      if (!prev[c.id]) return prev;
      const next = { ...prev };
      delete next[c.id];
      return next;
    });
    setMentionChannels((prev) => {
      if (!prev[c.id]) return prev;
      const next = { ...prev };
      delete next[c.id];
      return next;
    });
    void ackChannel(c.id).catch(() => {});
  }

  function liveBadge(c: Channel, p: VoiceMember) {
    const nodeId = guild?._nodeId ?? activeNodeId;
    const here = v.channel?.id === c.id && v.nodeId === nodeId && v.status !== "idle";
    const peer = here ? v.peers.find(x => x.identity === p.user_id) : undefined;
    if (!(peer?.sharing ?? p.sharing)) return null;
    return <LiveBadge name={p.username} watching={peer?.watching} join={here ? undefined : c.name}
      target={{ nodeId, channelId: c.id, userId: p.user_id, encrypted: guild?.is_encrypted || (here && v.e2eeActive) }}
      onWatch={p.user_id === user.id ? undefined : enabled => {
        if (!here) return openVoice(c, undefined, p.user_id);
        voice.watch(enabled ? p.user_id : null);
        if (enabled) { setSection("guild"); setGuildView("voice"); setMobileNav(false); }
      }} />;
  }

  function openVoice(c: Channel, password?: string, watch?: string, backendId?: string) {
    if (!backendId && joiningChannel === c.id) return;
    const request = ++regionRequest.current;
    setJoiningChannel(null);
    if (c.has_password && !password && !hasPerm(myPerms, PERM.ADMINISTRATOR)) {
      setPwChannel({ channel: c, watch });
      return;
    }
    const nodeId = guild?._nodeId ?? nodeManager.getActiveNodeId() ?? undefined;
    if (!backendId && nodeId && nodeManager.getNode(nodeId)?.capabilities.includes("room-policy-v1")) {
      setJoiningChannel(c.id);
      void nodeApi<VoicePolicy>(nodeId, `/channels/${c.id}/voice-policy`).then(policy => {
        if (request !== regionRequest.current) return;
        setJoiningChannel(null);
        const options = joinRegions(policy);
        const selectable = options.filter(o => o.available);
        if (selectable.length === 1) {
          openVoice(c, password, watch, selectable[0].id);
          return;
        }
        setRegionPicker({ channel: c, password, watch, policy: { ...policy, options }, node: nodeId });
      }).catch(e => {
        if (request !== regionRequest.current) return;
        setJoiningChannel(null);
        toast((e as Error).message, "error");
      });
      return;
    }
    const currentCall = callEngine.getSnapshot().active;
    if (currentCall) {
      setConfirm({
        title: uiText("Switch to voice channel?"),
        description: uiText("End the call with {0} and join {1}?", { 0: currentCall.peerName, 1: c.name }),
        confirmLabel: uiText("End Call & Join"),
        run: async () => {
          if (callEngine.getSnapshot().active?.id === currentCall.id) await callEngine.end();
          openVoice(c, password, watch, backendId);
        },
      });
      return;
    }
    setActiveThread(null);
    setSection("guild");
    setGuildView("voice");
    setSearchOpen(false);
    setMobileNav(false);
    setJoiningChannel(c.id);
    void voice.join(c, password, nodeId, Boolean(guild?.is_encrypted), backendId, guild?.name).then(() => {
      const current = voice.getSnapshot();
      if (watch && current.status === "connected" && current.channel?.id === c.id && current.nodeId === nodeId) voice.watch(watch, true);
    }).catch(e => toast((e as Error).message, "error")).finally(() => {
      if (request === regionRequest.current) setJoiningChannel(null);
    });
  }

  useEffect(() => {
    if (!destination || destination.guildId !== guildId || loadedGuild !== guildId || !guild) return;
    setDestination(null);
    const c = channels.find(ch => ch.id === destination.channelId && ch.guild_id === guild.id);
    if (!c) {
      toast(uiText("Channel unavailable or you don't have access"), "error");
    } else if (c.kind === "text" || destination.asText) {
      openText(c);
      if (destination.message) requestMessageJump(c.id, destination.message);
    } else if (v.channel?.id === c.id && v.nodeId === (guild._nodeId ?? activeNodeId)) {
      if (destination.watch) voice.watch(destination.watch);
      setGuildView("voice");
    } else {
      setConfirm({
        title: uiText("Join {0}?", { 0: c.name }),
        description: uiText("Connect to voice in {0}{1}?", { 0: guild.name, 1: v.channel ? uiText(" and leave your current voice channel") : "" }),
        confirmLabel: uiText("Join Voice"),
        run: async () => openVoice(c, undefined, destination.watch),
      });
    }
  }, [destination, loadedGuild, guildId, channels, guild]);

  const profileRequest = useRef(0);
  function openInternalLink(link: InternalLink, href: string, rect?: DOMRect) {
    const request = ++profileRequest.current;
    if (link.invite) {
      setInviteInput(href);
      setDialog("guild");
      return;
    }
    const node = nodeManager.findNodeByUrl(link.nodeUrl);
    if (link.profile) {
      if (!node?.token) {
        toast(uiText("Sign in to this node to open the profile"), "error");
        return;
      }
      const anchor = rect ? { x: rect.left, y: rect.bottom + 6 } :
        { x: window.innerWidth / 2 - 150, y: window.innerHeight / 2 - 180 };
      const person = node.id === activeNodeId ? profiles.get(link.profile) : undefined;
      if (person) {
        openProfileFor(person.id, person.username, anchor, person);
        return;
      }
      void lookupProfile(node.id, link.profile).then(p => {
        if (request !== profileRequest.current || nodeManager.getActiveNodeId() !== activeNodeId ||
            nodeManager.getNode(node.id)?.user?.id !== node.user?.id) return;
        if (node.id !== activeNodeId) {
          nodeManager.setActiveNode(node.id);
          setSection("home");
          setHomeTab("friends");
          setGuildId(null);
        }
        setMiniProfile({ id: p.id, username: p.username, avatarUpdatedAt: p.avatar_updated_at,
          isSelf: p.id === node.user?.id, anchor });
      }).catch(() => {
        if (request === profileRequest.current) toast(uiText("Profile unavailable on this node"), "error");
      });
      return;
    }
    const target = node && guilds.find(g => g.id === link.guild && (g._nodeId ?? activeNodeId) === node.id);
    if (!node?.token || !target || node.status === "offline") {
      toast(node?.status === "offline" ? uiText("Server is offline") : uiText("Sign in and join this server to open the link"), "error");
      return;
    }
    setNotificationMessage(null);
    selectGuild(target.id, node.id);
    if (link.channel) setDestination({
      guildId: target.id, channelId: link.channel, message: link.message, asText: !!link.message,
    });
  }

  const openInitialLink = useEffectEvent(openInternalLink);
  useEffect(() => {
    if (!guildsReady) return;
    const url = new URL(location.href);
    const link = parseInternalLink(url.href);
    if (!link?.guild && !link?.profile) return;
    openInitialLink(link, url.href);
    for (const key of ["tiscord", "tiscord-user", "channel", "message"]) url.searchParams.delete(key);
    history.replaceState(history.state, "", url);
  }, [guildsReady]);

  function openDm(peer: User) {
    setDmPeer(peer);
    setSection("home");
    setHomeTab("dm");
    setSearchOpen(false);
    setMobileNav(false);
    setUnreadDms((prev) => {
      if (!prev[peer.id]) return prev;
      const next = { ...prev };
      delete next[peer.id];
      return next;
    });
    if (peer.id !== user.id) {
      void ackDm(peer.id).catch(() => {});
    }
  }

  function openGroup(grp: DmGroup) {
    setActiveGroupId(grp.id);
    setSection("home");
    setHomeTab("group");
    setSearchOpen(false);
    setMobileNav(false);
    setUnreadGroups((prev) => {
      if (!prev[grp.id]) return prev;
      const next = { ...prev };
      delete next[grp.id];
      return next;
    });
    void ackGroup(grp.id).catch(() => {});
  }

  function requestMessageJump(target: string, message: string) {
    const request: MessageDestination = {
      target, message,
      consume: () => setNotificationMessage(current => current === request ? null : current),
    };
    setNotificationMessage(request);
  }

  const openNotification = useEffectEvent((link: NotificationLink, nodeId: string) => {
    if (link.message) requestMessageJump(link.target, link.message);
    if (link.scope === "channel" && link.guild) {
      selectGuild(link.guild, nodeId);
      setDestination({ guildId: link.guild, channelId: link.target, asText: true });
    } else if (link.scope === "group") {
      void nodeApi<DmGroup>(nodeId, `/groups/${encodeURIComponent(link.target)}`).then(group => {
        if (nodeManager.getActiveNodeId() !== nodeId) return;
        setDmGroups(prev => prev.some(entry => entry.id === group.id) ? prev : [...prev, group]);
        openGroup(group);
      }).catch(() => toast(uiText("Group is no longer available"), "error"));
    } else if (link.scope === "dm") {
      if (link.call) void callEngine.openIncoming(nodeId, link.call).then(opened => {
        if (!opened) toast(uiText("This call has ended"));
      }).catch(() => {});
      void nodeApi<FriendsResponse>(nodeId, "/friends").then(data => {
        if (nodeManager.getActiveNodeId() !== nodeId) return;
        const friend = data.friends.find(entry => entry.id === link.target);
        if (friend) openDm(friend);
        else toast(uiText("Conversation is no longer available"), "error");
      }).catch(() => toast(uiText("Could not open conversation"), "error"));
    }
  });

  useEffect(() => {
    if (!notification) return;
    const node = nodes.find(entry => entry.serverNodeId === notification.node && entry.user?.id === notification.account);
    if (!node?.token || node.status === "offline") {
      if (!nodes.some(entry => entry.token && (entry.status === "connecting" || entry.status === "idle"))) {
        setNotification(null);
      }
      return;
    }
    if (node.id !== activeNodeId) {
      nodeManager.setActiveNode(node.id);
      return;
    }
    if (user.id !== node.user?.id) return;
    setNotification(null);
    const url = new URL(location.href);
    if (url.searchParams.has("notification")) history.replaceState(null, "", url.pathname + url.hash);
    openNotification(notification, node.id);
  }, [notification, nodes, activeNodeId, user.id]);

  function openCreateChannel(kind: "text" | "voice", categoryId = "") {
    setChannelDefaultKind(kind);
    setChannelDefaultCat(categoryId);
    setDialog("channel");
  }

  const totalUnreadDms = Object.values(unreadDms).reduce((a, b) => a + b, 0);
  const totalUnreadGroups = Object.values(unreadGroups).reduce((a, b) => a + b, 0);
  const pendingFriends = friends.incoming.length + friends.friends.filter(f => f.close_back && !f.close).length;
  const homeBadge = totalUnreadDms + totalUnreadGroups + pendingFriends;
  useEffect(() => {
    syncUnreadTitleAndBadge(homeBadge);
  }, [homeBadge]);

  // D07 + D09: Sync global shortcuts & tray state (two-way presence, mute, deafen, unread).
  const activeCall = callSnap.active;
  useEffect(() => {
    const bridge = tauri();
    if (!bridge) return;
    const inCall = v.status !== "idle" || Boolean(activeCall);
    const muted = activeCall ? activeCall.muted : v.muted;
    const deafened = activeCall ? activeCall.deafened : v.deafened;
    void bridge.core
      .invoke("tray_sync_state", {
        inCall,
        muted,
        deafened,
        unread: homeBadge,
        presence: user.presence_status ?? "online",
      })
      .catch(() => {});
  }, [v.status, v.muted, v.deafened, activeCall?.id, activeCall?.muted, activeCall?.deafened, homeBadge, user.presence_status]);

  useEffect(() => {
    const bridge = tauri();
    if (!bridge) return;
    let cancelled = false;
    const unsubs: (() => void)[] = [];
    void bridge.event
      .listen("tray-set-presence", (ev) => {
        if (cancelled) return;
        const next = ev.payload;
        if (next === "online" || next === "idle" || next === "dnd" || next === "invisible") {
          void setUserPresence(next).catch(() => {});
        }
      })
      .then((fn) => {
        if (cancelled) fn();
        else unsubs.push(fn);
      })
      .catch(() => {});
    void bridge.event
      .listen("global-action", (ev) => {
        if (cancelled) return;
        const act = ev.payload;
        if (typeof act !== "string" || (document.hasFocus() && document.querySelector('.ui-backdrop, .lightbox, .mini-profile, [role="menu"]'))) return;
        if (act === "mute") {
          if (callEngine.getSnapshot().active) void callEngine.toggleMute();
          else if (voice.getSnapshot().status !== "idle") void voice.toggleMute();
        } else if (act === "deafen") {
          if (callEngine.getSnapshot().active) void callEngine.toggleDeafen();
          else if (voice.getSnapshot().status !== "idle") void voice.toggleDeafen();
        } else if (act === "camera") {
          if (callEngine.getSnapshot().active) void callEngine.toggleCamera();
          else if (voice.getSnapshot().status !== "idle") void voice.toggleCamera();
        } else if (act === "leave") {
          if (callEngine.getSnapshot().active) void callEngine.end();
          else if (voice.getSnapshot().status !== "idle") void voice.leave();
        }
      })
      .then((fn) => {
        if (cancelled) fn();
        else unsubs.push(fn);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unsubs.forEach((fn) => fn());
    };
  }, [setUserPresence]);

  // D11: MediaSession integration during active voice channels and direct calls.
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    const inVoice = v.status !== "idle" && v.channel;
    const inDirect = Boolean(activeCall);
    if (!inVoice && !inDirect) {
      ms.metadata = null;
      ms.playbackState = "none";
      try {
        ms.setActionHandler("play", null);
        ms.setActionHandler("pause", null);
        ms.setActionHandler("stop", null);
      } catch { /* ignore */ }
      return;
    }
    const title = inDirect
      ? uiText("Call with {0}", { 0: activeCall?.peerName ?? uiText("Friend") })
      : uiText("Voice · {0}", { 0: v.channel?.name ?? uiText("Channel") });
    try {
      ms.metadata = new MediaMetadata({ title, artist: "Tiscord" });
      ms.playbackState = (inDirect ? activeCall?.muted : v.muted) ? "paused" : "playing";
      ms.setActionHandler("play", () => {
        const cur = callEngine.getSnapshot().active;
        if (cur && cur.muted) void callEngine.toggleMute();
        else if (voice.getSnapshot().status !== "idle" && voice.getSnapshot().muted) void voice.toggleMute();
      });
      ms.setActionHandler("pause", () => {
        const cur = callEngine.getSnapshot().active;
        if (cur && !cur.muted) void callEngine.toggleMute();
        else if (voice.getSnapshot().status !== "idle" && !voice.getSnapshot().muted) void voice.toggleMute();
      });
      ms.setActionHandler("stop", () => {
        if (callEngine.getSnapshot().active) void callEngine.end();
        else if (voice.getSnapshot().status !== "idle") void voice.leave();
      });
    } catch {
      /* browser may restrict optional MediaSession actions */
    }
  }, [v.status, v.channel?.name, v.muted, activeCall?.id, activeCall?.peerName, activeCall?.muted]);
  const activeGroup = dmGroups.find((g) => g.id === activeGroupId) ?? null;

  const profiles = useMemo(() => {
    const people = new Map<string, User>();
    if (homeTab === "group" && activeGroup) {
      for (const m of activeGroup.members) people.set(m.id, m);
    }
    if (homeTab === "dm" && dmPeer) people.set(dmPeer.id, dmPeer);
    for (const f of friends.friends) people.set(f.id, f);
    if (guild?._nodeId === activeNodeId && loadedGuild === guildId) {
      for (const m of members) people.set(m.id, m);
    }
    people.set(user.id, user);
    for (const blocked of friends.blocked) people.delete(blocked.id);
    return people;
  }, [homeTab, activeGroup?.members, dmPeer, friends.friends, friends.blocked, guild?._nodeId, activeNodeId, loadedGuild, guildId, members, user]);
  const memberDirectory = useMemo(() => new Map(members.map(m => [m.id, m])), [members]);
  const linkDirectory = useMemo(() => ({
    guilds, channels, profiles,
    directory: activeNodeId && loadedGuild && loadedGuild === guildId
      ? { guild: loadedGuild, node: activeNodeId, byChannel, members: memberDirectory } : undefined,
  }), [guilds, channels, profiles, activeNodeId, loadedGuild, guildId, byChannel, memberDirectory]);
  const inGuildChat = section === "guild" && loadedGuild === guildId && !!guildId;
  const audienceMembers = useMemo(
    () => inGuildChat && guild && !guild.hide_members && canListMembers
      ? members.filter(m => !m.hidden) : undefined,
    [inGuildChat, guild, canListMembers, members],
  );
  const referencePeople = useMemo(() => {
    if (inGuildChat) return members;
    if (homeTab === "group" && activeGroup) return [user, ...activeGroup.members];
    return homeTab === "dm" && dmPeer ? [user, dmPeer] : [user];
  }, [inGuildChat, members, homeTab, activeGroup, user, dmPeer]);

  const sortedFriends = useMemo(
    () => [...friends.friends].sort((a, b) => Number(b.online) - Number(a.online) || a.username.localeCompare(b.username)),
    [friends.friends],
  );

  const onlineMembers = members.filter((m) => m.online);
  const offlineMembers = members.filter((m) => !m.online);

  const { hoistedGroups, plainOnlineMembers } = useMemo(() => {
    const groups = new Map<string, { id: string; name: string; color: string; icon: string; position: number; members: Member[] }>();
    const plain: Member[] = [];
    for (const m of onlineMembers) {
      const hoistRole = (m.roles ?? []).find((r) => r.hoist);
      if (hoistRole) {
        let g = groups.get(hoistRole.id);
        if (!g) {
          g = {
            id: hoistRole.id,
            name: hoistRole.name,
            color: hoistRole.color,
            icon: hoistRole.icon ?? "",
            position: hoistRole.position,
            members: [],
          };
          groups.set(hoistRole.id, g);
        }
        g.members.push(m);
      } else {
        plain.push(m);
      }
    }
    const sortedGroups = [...groups.values()].sort((a, b) => b.position - a.position || a.name.localeCompare(b.name));
    return { hoistedGroups: sortedGroups, plainOnlineMembers: plain };
  }, [onlineMembers]);

  const serverMenuItems = useMemo<MenuItem[]>(() => {
    if (!guild) return [];
    const items: MenuItem[] = [
      {
        label: uiText("Copy Server Link"),
        icon: <Copy size={14} />,
        onSelect: () => void copyInternalLink(serverLink(guild.id, guild._nodeId)),
      },
      {
        label: uiText("Mark Server as Read"),
        icon: <CheckCheck size={14} strokeWidth={1.8} />,
        onSelect: () => {
          void ackGuild(guild.id)
            .then(() => toast(uiText("Marked \"{0}\" as read", { 0: guild.name })))
            .catch((e) => toast((e as Error).message, "error"));
        },
      },
    ];
    if (guild.invite_code && !guild.invites_paused && (canCreateInvites || canManageServer)) {
      items.push({
        label: uiText("Invite Friends"),
        icon: <UserPlus size={14} />,
        onSelect: () => setInviteTarget({}),
      }, {
        label: uiText("Copy Invite Link"),
        icon: <Copy size={14} />,
        onSelect: () => void copyInvite(inviteLink(guild.invite_code, guild._nodeId)),
      });
    }
    if (canOpenServerSettings) {
      items.push({
        label: uiText("Server Settings"),
        icon: <Settings size={14} strokeWidth={1.8} />,
        onSelect: () =>
          setServerSettingsTab(
            canManageServer
              ? "overview"
              : canManageRoles
                ? "roles"
                : canOpenSecurity
                  ? "security"
                  : canCreateInvites
                    ? "invites"
                    : canManageExpressions
                      ? "emojis"
                      : canBanPerm
                        ? "bans"
                        : canListMembers && (canKickPerm || canNickname) ? "members" : "audit",
          ),
      });
    }
    if (canManageRoles) {
      items.push({
        label: uiText("Roles & Permissions"),
        icon: <Shield size={14} strokeWidth={1.8} />,
        onSelect: () => setServerSettingsTab("roles"),
      });
    }
    if (canOpenSecurity) {
      items.push({
        label: uiText("Security"),
        icon: <Lock size={14} strokeWidth={1.8} />,
        onSelect: () => setServerSettingsTab("security"),
      });
    }
    if (canManageChannels) {
      items.push(
        {
          label: uiText("Create channel"),
          icon: <Plus size={14} strokeWidth={1.8} />,
          onSelect: () => openCreateChannel("text"),
        },
        {
          label: uiText("Create category"),
          icon: <FolderPlus size={14} strokeWidth={1.8} />,
          onSelect: () => setDialog("category"),
        },
      );
    }
    if (canManageServer) {
      items.push({
        label: uiText("Regenerate invite"),
        icon: <RefreshCw size={14} strokeWidth={1.8} />,
        onSelect: () => {
          api<Guild>(`/guilds/${guild.id}/invite`, "POST")
            .then((g) => {
              setGuilds((prev) => prev.map((x) => (x.id === g.id ? { ...x, ...g } : x)));
              toast(streamerMode.isActive() ? uiText("Invite code updated") : uiText("New invite code: {0}", { 0: g.invite_code }));
            })
            .catch((e) => toast((e as Error).message, "error"));
        },
      });
    }
    if (guild.is_primary && guild.owner_id === user.id) return items;
    if (items.length > 0) items.push("separator");
    if (guild.owner_id === user.id) {
      items.push({
        label: uiText("Delete server"),
        icon: <Trash2 size={14} strokeWidth={1.8} />,
        destructive: true,
        onSelect: () =>
          setConfirm({
            title: uiText("Delete \"{0}\"?", { 0: guild.name }),
            description: uiText("All channels and messages in this server will be permanently deleted."),
            confirmLabel: uiText("Delete server"),
            destructive: true,
            run: async () => {
              await api(`/guilds/${guild.id}`, "DELETE");
              toast(uiText("Server deleted"));
            },
          }),
      });
    } else {
      items.push({
        label: uiText("Leave server"),
        icon: <LogOut size={14} strokeWidth={1.8} />,
        destructive: true,
        onSelect: () =>
          setConfirm({
            title: uiText("Leave \"{0}\"?", { 0: guild.name }),
            description: uiText("You'll need an invite code to rejoin later."),
            confirmLabel: uiText("Leave server"),
            destructive: true,
            run: async () => {
              await api(`/guilds/${guild.id}/leave`, "POST");
              toast(uiText("Left {0}", { 0: guild.name }));
            },
          }),
      });
    }
    return items;
  }, [canListMembers, canBanPerm, canKickPerm, canNickname, canCreateInvites, canManageChannels, canManageExpressions, canManageRoles, canManageServer, canOpenSecurity, canOpenServerSettings, guild, user.id]);

  const activeDmFriend = dmPeer ? friends.friends.find((f) => f.id === dmPeer.id) : null;

  const avatarVersions = useMemo<Record<string, number | null>>(() => {
    const map: Record<string, number | null> = { [user.id]: user.avatar_updated_at ?? null };
    for (const m of members) map[m.id] = m.avatar_updated_at ?? null;
    for (const f of friends.friends) map[f.id] = f.avatar_updated_at ?? null;
    return map;
  }, [friends.friends, members, user.avatar_updated_at, user.id]);

  const openProfileFor = useCallback(
    (targetId: string, fallbackName: string, anchor: { x: number; y: number }, fallback?: User) => {
      ++profileRequest.current;
      const isSelf = targetId === user.id;
      const mem = members.find((m) => m.id === targetId);
      const fr = friends.friends.find((f) => f.id === targetId);
      const canTarget = Boolean(mem && !isSelf && canActOn(mem));
      setMiniProfile({
        id: targetId,
        username: isSelf ? user.username : (mem?.username ?? fr?.username ?? fallbackName),
        online: isSelf ? conn === "open" : (mem?.online ?? fr?.online ?? false),
        presenceStatus: isSelf
          ? (conn === "open" ? (user.presence_status ?? "online") : "offline")
          : (mem?.presence_status ?? fr?.presence_status),
        role: mem?.role,
        roles: mem?.roles,
        serverMuted: mem?.server_muted,
        serverDeafened: mem?.server_deafened,
        timedOutUntil: mem?.timed_out_until,
        canVoiceMute: canTarget && canVoiceMute,
        canVoiceDeafen: canTarget && canVoiceDeafen,
        canPoke: Boolean(!isSelf && (fr || (mem && canPokeGuild))),
        statusText: isSelf ? user.status_text : (mem?.status_text ?? fr?.status_text),
        avatarUpdatedAt: isSelf ? user.avatar_updated_at : (mem?.avatar_updated_at ?? fr?.avatar_updated_at ?? fallback?.avatar_updated_at),
        bio: isSelf ? user.bio : (mem?.bio ?? fr?.bio),
        bannerUpdatedAt: isSelf ? user.banner_updated_at : (mem?.banner_updated_at ?? fr?.banner_updated_at),
        activity: isSelf ? act.current : (mem ? mem.online && mem.activity || null : fr?.online ? fr.activity : null),
        isSelf,
        isFriend: Boolean(fr),
        canContact: Boolean(mem && !friends.blocked.some(b => b.id === mem.id)),
        hasCloseRequest: Boolean(fr?.close_back && !fr.close),
      isClose: Boolean(fr?.close),
        isMutualClose: Boolean(fr && fr.close && fr.close_back),
        anchor,
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [act.current, canPokeGuild, canVoiceDeafen, canVoiceMute, conn, friends.blocked, friends.friends, members, myRank, user.avatar_updated_at, user.banner_updated_at, user.bio, user.id, user.presence_status, user.status_text, user.username],
  );

  const resolvedMiniProfile = useMemo<MiniProfileData | null>(() => {
    if (!miniProfile) return null;
    const isSelf = miniProfile.id === user.id;
    const mem = members.find((m) => m.id === miniProfile.id);
    const fr = friends.friends.find((f) => f.id === miniProfile.id);
    const canTarget = Boolean(mem && !isSelf && canActOn(mem));
    const isAdminActor = myRole === "owner" || hasPerm(myPerms, PERM.ADMINISTRATOR);
    const canEditRolesHere = Boolean(
      section === "guild" &&
      guild &&
      mem &&
      canManageRoles &&
      (isSelf || canActOn(mem)),
    );
    const myPermsBig = BigInt(myPerms);
    const assignableRoles = canEditRolesHere
      ? roles
          .filter((r) => {
            if (r.is_default) return false;
            if (isAdminActor) return true;
            return r.position < myRank && (BigInt(r.permissions) & ~myPermsBig) === 0n;
          })
          .sort((a, b) => b.position - a.position)
      : [];
    return {
      ...miniProfile,
      online: isSelf ? conn === "open" : (mem?.online ?? fr?.online ?? miniProfile.online),
      presenceStatus: isSelf
        ? (conn === "open" ? (user.presence_status ?? "online") : "offline")
        : (mem?.presence_status ?? fr?.presence_status ?? miniProfile.presenceStatus),
      role: mem?.role ?? miniProfile.role,
      roles: mem?.roles ?? miniProfile.roles,
      assignableRoles,
      canManageRoles: canEditRolesHere,
      serverMuted: mem?.server_muted ?? false,
      serverDeafened: mem?.server_deafened ?? false,
      timedOutUntil: mem?.timed_out_until ?? null,
      canVoiceMute: canTarget && canVoiceMute,
      canVoiceDeafen: canTarget && canVoiceDeafen,
      canPoke: Boolean(!isSelf && (fr || (mem && canPokeGuild))),
      statusText: isSelf ? user.status_text : (mem?.status_text ?? fr?.status_text),
      avatarUpdatedAt: isSelf ? user.avatar_updated_at : (mem?.avatar_updated_at ?? fr?.avatar_updated_at ?? miniProfile.avatarUpdatedAt),
      guildAvatarKey: section === "guild" ? mem?.guild_avatar_key : null,
      bio: isSelf ? user.bio : (mem?.bio ?? fr?.bio),
      bannerUpdatedAt: isSelf ? user.banner_updated_at : (mem?.banner_updated_at ?? fr?.banner_updated_at),
      activity: isSelf ? act.current : (mem ? mem.online && mem.activity || null : fr?.online ? fr.activity : null),
      isFriend: Boolean(fr),
      canContact: Boolean(mem && !friends.blocked.some(b => b.id === mem.id)),
      hasCloseRequest: Boolean(fr?.close_back && !fr.close),
      isClose: Boolean(fr?.close),
      isMutualClose: Boolean(fr && fr.close && fr.close_back),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [act.current, canPokeGuild, canVoiceDeafen, canVoiceMute, conn, friends.blocked, friends.friends, members, miniProfile, myRank, section, user.avatar_updated_at, user.banner_updated_at, user.bio, user.id, user.presence_status, user.status_text]);

  function editNickname(m: Member) {
    if (!guild || !canNickname || !canActOn(m)) return;
    setRename({
      title: uiText("Set Nickname · @{0}", { 0: m.username }),
      initial: m.nickname ?? "",
      maxLength: 32,
      allowReset: true,
      save: async nickname => {
        const result = await api<{ nickname: string | null }>(`/guilds/${guild.id}/members/${m.id}/nickname`, "PUT", { nickname });
        setMembers(prev => prev.map(member => member.id === m.id ? { ...member, nickname: result.nickname } : member));
      },
    });
  }

  const renderMember = (m: Member, hideRoleBadge = false) => {
    const canTarget = canActOn(m);
    const canPromote = editableGuild && myRole === "owner" && m.id !== user.id && m.role !== "owner";
    const inVoice = presence.find((p) => p.user_id === m.id);
    const isTimedOut = Boolean(m.timed_out_until && m.timed_out_until > Date.now() / 1000);
    const items: MenuItem[] = [];
    if (guild && canManageServer && canTarget && typeof m.hidden === "boolean") {
      items.push({
        label: m.hidden ? uiText("Unhide member") : uiText("Hide a member"),
        icon: m.hidden ? <Eye size={14} strokeWidth={1.8} /> : <EyeOff size={14} strokeWidth={1.8} />,
        onSelect: () => {
          void api("/guilds/" + guild.id + "/members/" + m.id + "/visibility", "PUT", { hidden: !m.hidden })
            .then(() => toast(m.hidden ? uiText("Member visible in the list") : uiText("Member hidden from the list")))
            .catch(e => toast(String(e), "error"));
        },
      });
    }
    if (guild && canTarget && canNickname) {
      items.push({
        label: uiText("Set Nickname"),
        icon: <UserPen size={14} strokeWidth={1.8} />,
        onSelect: () => editNickname(m),
      });
    }
    if (guild && canManageRoles && canTarget) {
      items.push({
        label: uiText("Assign Roles"),
        icon: <Shield size={14} strokeWidth={1.8} />,
        onSelect: () => setAssignRolesFor(m),
      });
    }
    if (canPromote && guild) {
      const nextRole = m.role === "admin" ? "member" : "admin";
      items.push({
        label: nextRole === "admin" ? uiText("Make Admin") : uiText("Remove Admin"),
        icon: <Shield size={14} strokeWidth={1.8} />,
        onSelect: () => {
          api(`/guilds/${guild.id}/members/${m.id}/role`, "PUT", { role: nextRole })
            .then(() => toast(uiText("{0} is now {1}", { 0: m.username, 1: nextRole })))
            .catch((e) => toast((e as Error).message, "error"));
        },
      });
    }
    if (guild && m.id !== user.id && canTarget && (canVoiceMute || canVoiceDeafen || (canVoiceMove && inVoice))) {
      if (items.length) items.push("separator");
      if (canVoiceMute) {
        items.push({
          label: m.server_muted ? uiText("Remove Server Mute") : uiText("Server Mute"),
          icon: <MicOff size={14} strokeWidth={1.8} />,
          onSelect: () => moderateVoice(m.id, { server_muted: !m.server_muted }),
        });
      }
      if (canVoiceDeafen) {
        items.push({
          label: m.server_deafened ? uiText("Remove Server Deafen") : uiText("Server Deafen"),
          icon: <HeadphoneOff size={14} strokeWidth={1.8} />,
          onSelect: () => moderateVoice(m.id, { server_deafened: !m.server_deafened }),
        });
      }
      if (canVoiceMove && inVoice) {
        items.push({
          label: uiText("Disconnect from Voice"),
          icon: <PhoneOff size={14} strokeWidth={1.8} />,
          destructive: true,
          onSelect: () => moderateVoice(m.id, { disconnect: true }),
        });
      }
    }
    if (guild && m.id !== user.id && canTarget && (canKickPerm || canBanPerm)) {
      if (items.length) items.push("separator");
      if (canKickPerm) {
        if (isTimedOut) {
          items.push({
            label: uiText("Remove Timeout"),
            icon: <Clock size={14} strokeWidth={1.8} />,
            onSelect: () => timeoutMember(m.id, m.username, 0),
          });
        } else {
          items.push(
            {
              label: uiText("Timeout (5 minutes)"),
              icon: <Clock size={14} strokeWidth={1.8} />,
              onSelect: () => timeoutMember(m.id, m.username, 300),
            },
            {
              label: uiText("Timeout (1 hour)"),
              icon: <Clock size={14} strokeWidth={1.8} />,
              onSelect: () => timeoutMember(m.id, m.username, 3600),
            },
          );
        }
        items.push({
          label: uiText("Kick member"),
          icon: <UserMinus size={14} strokeWidth={1.8} />,
          destructive: true,
          onSelect: () =>
            setConfirm({
              title: uiText("Kick {0}?", { 0: m.username }),
              description: uiText("They can rejoin later with an invite code."),
              confirmLabel: uiText("Kick"),
              destructive: true,
              run: async () => {
                await api(`/guilds/${guild.id}/members/${m.id}`, "DELETE");
                toast(uiText("Kicked {0}", { 0: m.username }));
              },
            }),
        });
      }
      if (canBanPerm) {
        items.push({
          label: uiText("Ban member…"),
          icon: <Ban size={14} strokeWidth={1.8} />,
          destructive: true,
          onSelect: () => setBanTarget(m),
        });
      }
    }

    const fr = friends.friends.find((f) => f.id === m.id);
    const mutualClose = Boolean(fr && fr.close && fr.close_back);
    const topRole = m.roles?.[0];
    const localMuted = m.id !== user.id && voice.isUserMuted(m.id);
    const live = liveMembers.get(m.id);
    const room = live && voiceChannels.find(c => c.id === live.channel_id);

    return (
      <div
        className={"mem-row" + (m.online ? "" : " off")}
        key={m.id}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest(".ui-menu-root")) return;
          const r = e.currentTarget.getBoundingClientRect();
          openProfileFor(m.id, m.username, { x: r.left - 300, y: r.top });
        }}
        onContextMenu={(e) => {
          const ctx: CtxItem[] = [
            { kind: "header", label: m.username },
            {
              label: uiText("View Profile"),
              icon: <UserIcon size={14} strokeWidth={1.8} />,
              onSelect: () => openProfileFor(m.id, m.username, { x: e.clientX, y: e.clientY }),
            },
            ...(m.id !== user.id && m.online && (fr || canPokeGuild)
              ? [
                  {
                    label: uiText("Poke User"),
                    icon: <BellRing size={14} strokeWidth={1.8} />,
                    onSelect: () => setPokeTarget({ id: m.id, username: m.username, guildId }),
                  },
                ]
              : []),
            ...(m.id !== user.id
              ? [
                  {
                    label: localMuted ? uiText("Unmute for Me") : uiText("Mute for Me (Local)"),
                    icon: localMuted ? <Volume2 size={14} strokeWidth={1.8} /> : <VolumeX size={14} strokeWidth={1.8} />,
                    onSelect: () => voice.setUserMuted(m.id, !localMuted),
                  },
                ]
              : []),
            ...(m.id !== user.id && !friends.blocked.some(b => b.id === m.id)
              ? [
                  {
                    label: uiText("Send Message"),
                    icon: <MessageSquare size={14} strokeWidth={1.8} />,
                    onSelect: () => openDm({ id: m.id, username: m.username, avatar_updated_at: m.avatar_updated_at }),
                  },
                  {
                    label: uiText("Voice Call"),
                    icon: <Phone size={14} strokeWidth={1.8} />,
                    onSelect: () => void callEngine.start(m.id, m.username, m.avatar_updated_at, false),
                  },
                  ...(mutualClose && m.online
                    ? [
                        {
                          label: uiText("Ask to Remote Desktop"),
                          icon: <MonitorUp size={14} strokeWidth={1.8} />,
                          onSelect: () => void remote.request(m.id, m.username),
                        },
                      ]
                    : []),
                ]
              : []),
            profileLinkItem(m.id),
            {
              label: uiText("Copy Username"),
              icon: <Copy size={14} strokeWidth={1.8} />,
              onSelect: () => { void navigator.clipboard?.writeText(m.username); toast(uiText("Username copied")); },
            },
            ...(items.length > 0 ? (["separator", ...items] as CtxItem[]) : []),
          ];
          openContextMenu(e, ctx);
        }}
      >
        <Avatar
          name={m.username}
          userId={m.id}
          avatarUpdatedAt={m.avatar_updated_at}
          guildAvatarKey={m.guild_avatar_key}
          size={32}
          online={m.online}
          presenceStatus={m.presence_status}
        />
        <div className="mem-stack">
          <div className="mem-info">
            <b data-tooltip={m.nickname || m.username} style={topRole ? { color: topRole.color } : undefined}>
              {m.nickname || m.username}
            </b>
            {m.hidden && <span className="bot-tag" data-tooltip={uiText("Hidden from the public member list")}>{uiText("Hidden")}</span>}
            {live && room && liveBadge(room, live)}
            {m.is_bot && <span className="bot-tag">{uiText("BOT")}</span>}
            {m.role !== "member" && (
              <span className={"role-pill " + m.role}>{m.role === "owner" ? uiText("Owner") : uiText("Admin")}</span>
            )}
            {topRole && !hideRoleBadge && (
              <span className="role-pill custom" data-tooltip={topRole.name} style={{ borderColor: topRole.color, color: topRole.color }}>
                {topRole.icon ? `${topRole.icon} ` : ""}{topRole.name}
              </span>
            )}
            {isTimedOut && <span className="v-flag danger" data-tooltip={uiText("Timed out")}><Clock size={12} strokeWidth={2} /></span>}
            {m.server_muted && <span className="v-flag danger" data-tooltip={uiText("Server Muted")}><MicOff size={12} strokeWidth={2} /></span>}
            {m.server_deafened && <span className="v-flag danger" data-tooltip={uiText("Server Deafened")}><HeadphoneOff size={12} strokeWidth={2} /></span>}
          </div>
          {m.online && m.activity ? (
            <small className="game-line">
              <img className="game-mini-ico" src={gameIconUrl(m.activity.game_id)} alt={m.activity.detail ? m.activity.name : ""} />
              <span data-tooltip={activityLabel(m.activity)}>{m.activity.detail ?? activityLabel(m.activity, true)}</span>
            </small>
          ) : m.status_text ? (
            <small className="mem-status" dir="auto">{m.status_text}</small>
          ) : null}
        </div>
        {items.length > 0 && (
          <DropdownMenu
            trigger={
              <button type="button" className="row-more" aria-label={uiText("Manage {0}", { 0: m.username })}>
                <MoreHorizontal size={15} strokeWidth={1.8} />
              </button>
            }
            items={items}
          />
        )}
      </div>
    );
  };

  const validCatIds = useMemo(() => new Set(categories.map((cat) => cat.id)), [categories]);

  const orderedGuilds = useMemo(() => {
    if (guildOrder.length === 0) return guilds;
    const rank = new Map(guildOrder.map((id, idx) => [id, idx]));
    return [...guilds].sort((a, b) => {
      const ra = rank.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const rb = rank.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      return ra - rb;
    });
  }, [guildOrder, guilds]);

  const dropGuildOn = useCallback(
    (draggedId: string, targetId: string, pos: "before" | "after") => {
      if (draggedId === targetId) return;
      const ids = orderedGuilds.map((g) => g.id).filter((id) => id !== draggedId);
      const targetIdx = ids.indexOf(targetId);
      if (targetIdx < 0) return;
      ids.splice(pos === "after" ? targetIdx + 1 : targetIdx, 0, draggedId);
      setGuildOrder(ids);
      try {
        localStorage.setItem(`tiscord.guild_order.${user.id}`, JSON.stringify(ids));
      } catch {
        // ignore storage quota errors
      }
    },
    [orderedGuilds, user.id],
  );

  const dropCategoryOn = useCallback(
    (draggedId: string, targetId: string, pos: "before" | "after") => {
      if (!guild || draggedId === targetId) return;
      const list = categories.filter((c) => c.id !== draggedId);
      const draggedCat = categories.find((c) => c.id === draggedId);
      const targetIdx = list.findIndex((c) => c.id === targetId);
      if (!draggedCat || targetIdx < 0) return;
      list.splice(pos === "after" ? targetIdx + 1 : targetIdx, 0, draggedCat);
      if (list.every((c, idx) => categories[idx].id === c.id)) return;
      const reindexed = list.map((c, idx) => ({ ...c, position: idx }));
      setCategories(reindexed);
      api(`/guilds/${guild.id}/categories/reorder`, "PUT", { ids: reindexed.map((c) => c.id) }).catch((e) => {
        toast((e as Error).message, "error");
        void loadChannels(guild.id);
      });
    },
    [categories, guild, loadChannels],
  );

  const moveChannelTo = useCallback(
    (
      draggedId: string,
      targetCategoryId: string | null,
      targetChannelId: string | null,
      pos: "before" | "after" | "inside",
    ) => {
      if (!guild || draggedId === targetChannelId) return;
      const dragged = channels.find((c) => c.id === draggedId);
      if (!dragged) return;
      const catIdsSet = new Set(categories.map((cat) => cat.id));
      const normCat = (cid?: string | null) => (cid && catIdsSet.has(cid) ? cid : null);
      const oldCat = normCat(dragged.category_id);
      const newCat = normCat(targetCategoryId);

      // Build ordered list for destination bucket
      const bucketKey = (c: Channel) => {
        const nc = normCat(c.category_id);
        return nc ? `cat:${nc}` : `uncat:${c.kind}`;
      };
      const destKey = newCat ? `cat:${newCat}` : `uncat:${dragged.kind}`;
      const srcKey = oldCat ? `cat:${oldCat}` : `uncat:${dragged.kind}`;

      const destList = channels
        .filter((c) => c.id !== draggedId && bucketKey(c) === destKey)
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

      const movedChan: Channel = { ...dragged, category_id: newCat };
      if (targetChannelId && pos !== "inside") {
        const idx = destList.findIndex((c) => c.id === targetChannelId);
        if (idx >= 0) {
          destList.splice(pos === "after" ? idx + 1 : idx, 0, movedChan);
        } else {
          destList.push(movedChan);
        }
      } else {
        destList.push(movedChan);
      }

      const updates = new Map<string, { category_id: string | null; position: number }>();
      destList.forEach((c, idx) => updates.set(c.id, { category_id: newCat, position: idx }));

      if (srcKey !== destKey) {
        const srcList = channels
          .filter((c) => c.id !== draggedId && bucketKey(c) === srcKey)
          .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
        srcList.forEach((c, idx) => updates.set(c.id, { category_id: oldCat, position: idx }));
      }

      if (srcKey === destKey && destList.every((c, idx) => c.position === idx)) return;
      // Optimistically update local channel state sorted by position
      const nextChannels = channels
        .map((c) => {
          const u = updates.get(c.id);
          return u ? { ...c, category_id: u.category_id, position: u.position } : c;
        })
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
      setChannels(nextChannels);
      if (newCat && collapsedCats[newCat]) {
        setCollapsedCats((prev) => ({ ...prev, [newCat]: false }));
      }

      const items = [...updates.entries()].map(([id, u]) => ({
        id,
        category_id: u.category_id,
        position: u.position,
      }));
      api(`/guilds/${guild.id}/channels/reorder`, "PUT", { items }).catch((e) => {
        toast((e as Error).message, "error");
        void loadChannels(guild.id);
      });
    },
    [categories, channels, collapsedCats, guild, loadChannels],
  );

  const { dragging, dropHint, startDrag } = useSort((d, hint) => {
    const { targetId, targetType, position } = hint;
    if (d.kind === "guild" && position !== "inside") dropGuildOn(d.id, targetId, position);
    if (d.kind === "category" && canManageChannels && position !== "inside") dropCategoryOn(d.id, targetId, position);
    if (d.kind === "vmember" && canVoiceMove) moderateVoice(d.userId, { move_channel_id: targetId });
    if (d.kind === "channel" && canManageChannels) {
      const target = targetType === "channel" ? channels.find(c => c.id === targetId) : null;
      const categoryId = targetType === "category" ? targetId : target?.category_id ?? null;
      moveChannelTo(d.id, categoryId, target?.id ?? null, position);
    }
  });

  function channelSortProps(c: Channel) {
    const categoryId = c.category_id && validCatIds.has(c.category_id) ? c.category_id : null;
    return {
      "data-sort": "channel",
      "data-sort-id": c.id,
      "data-channel-kind": c.kind,
      "data-category": categoryId,
      onPointerDown: canManageChannels ? (e: React.PointerEvent<HTMLElement>) =>
        startDrag(e, { kind: "channel", id: c.id, chKind: c.kind, categoryId }, c.name) : undefined,
    };
  }

  const allowInvite = guild?.invite_code && !guild.invites_paused && (canCreateInvites || canManageServer);
  const profileLinkItem = (id: string) => ({
    label: uiText("Copy Profile Link"),
    icon: <Copy size={14} />,
    onSelect: () => void copyInternalLink(profileLink(id)),
  });
  const channelLinkItem = (c: Channel) => ({
    label: uiText("Copy Channel Link"),
    icon: <Copy size={14} />,
    onSelect: () => void copyInternalLink(serverLink(c.guild_id, guild?._nodeId, c.id)),
  });
  const channelInvites = (c: Channel) => allowInvite ? [{
    label: uiText("Invite Friends"),
    icon: <UserPlus size={14} />,
    onSelect: () => setInviteTarget({ channel: c }),
  }, {
    label: uiText("Copy Invite Link"),
    icon: <Copy size={14} />,
    onSelect: () => void copyInvite(inviteLink(guild.invite_code, guild._nodeId, c.id)),
  }] : [];
  const inviteButton = (c: Channel) => (
    <button type="button" className="invite-friend-btn" data-tooltip={uiText("Invite friends")} aria-label={uiText("Invite friends to {0}", { 0: c.name })}
      onClick={() => setInviteTarget({ channel: c })}>
      <UserPlus size={14} />
    </button>
  );

  const renderTextChannel = (c: Channel) => {
    const unread = unreadChannels[c.id] ?? 0;
    const active = guildView === "chat" && textChannel?.id === c.id;
    const isDraggingThis = dragging?.kind === "channel" && dragging.id === c.id;
    const hint = dropHint?.targetType === "channel" && dropHint.targetId === c.id ? dropHint.position : null;
    return (
      <div
        key={c.id}
        {...channelSortProps(c)}
        className={
          "chan-row" +
          (active ? " sel" : "") +
          (unread > 0 ? " unread" : "") +
          (canManageChannels ? " draggable" : "") +
          (isDraggingThis ? " dragging" : "") +
          (hint ? ` drop-${hint}` : "")
        }
        onContextMenu={(e) =>
          openContextMenu(e, [
            { kind: "header", label: `#${c.name}` },
            channelLinkItem(c),
            ...channelInvites(c),
            { label: uiText("Open Channel"), icon: <Hash size={14} strokeWidth={1.8} />, onSelect: () => openText(c) },
            ...(unread > 0 || (mentionChannels[c.id] ?? 0) > 0
              ? [
                  {
                    label: uiText("Mark as Read"),
                    icon: <CheckCheck size={14} strokeWidth={1.8} />,
                    onSelect: () => {
                      void ackChannel(c.id).catch(() => {});
                    },
                  },
                ]
              : []),
            {
              label: uiText("Copy Channel Name"),
              icon: <Copy size={14} strokeWidth={1.8} />,
              onSelect: () => { void navigator.clipboard?.writeText(`#${c.name}`); toast(uiText("Copied")); },
            },
            ...(canManageChannels && guild
              ? [
                  "separator" as const,
                  {
                    label: uiText("Channel Settings & Permissions"),
                    icon: <SlidersHorizontal size={14} strokeWidth={1.8} />,
                    onSelect: () => setEditingChannel(c),
                  },
                  {
                    label: uiText("Rename Channel"),
                    icon: <Pencil size={14} strokeWidth={1.8} />,
                    onSelect: () =>
                      setRename({
                        title: uiText("Rename channel"),
                        initial: c.name,
                        save: async (name) => {
                          await api(`/guilds/${guild.id}/channels/${c.id}`, "PATCH", { name });
                          toast(uiText("Channel renamed"));
                        },
                      }),
                  },
                  {
                    label: uiText("Delete Channel"),
                    icon: <Trash2 size={14} strokeWidth={1.8} />,
                    destructive: true,
                    onSelect: () =>
                      setConfirm({
                        title: uiText("Delete #{0}?", { 0: c.name }),
                        description: uiText("Messages in this channel will be permanently removed."),
                        confirmLabel: uiText("Delete channel"),
                        destructive: true,
                        run: async () => {
                          await api(`/guilds/${guild.id}/channels/${c.id}`, "DELETE");
                          toast(uiText("Channel deleted"));
                        },
                      }),
                  },
                ]
              : []),
          ])
        }
      >
        <button type="button" className="chan-btn" onClick={() => openText(c)}>
          {c.is_private ? <Lock size={15} aria-label={uiText("Private channel")}/> : <Hash size={16} strokeWidth={1.8} />}
          <span className="nav-label">{c.name}</span>
          {(mentionChannels[c.id] ?? 0) > 0 ? (
            <span className="badge" data-tooltip={uiText("{0} mention(s)", { 0: mentionChannels[c.id] })}>
              @{mentionChannels[c.id] > 99 ? "99+" : mentionChannels[c.id]}
            </span>
          ) : unread > 0 ? (
            <span className="badge">{unread > 99 ? "99+" : unread}</span>
          ) : null}
        </button>
        <div className="chan-acts">{inviteButton(c)}</div>
        {canManageChannels && guild && (
          <div className="chan-acts">
            <button
              type="button"
              data-tooltip={uiText("Channel settings & permissions")}
              aria-label={uiText("Settings for #{0}", { 0: c.name })}
              onClick={() => setEditingChannel(c)}
            >
              <SlidersHorizontal size={13} strokeWidth={1.8} />
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderVoiceChannel = (c: Channel) => {
    const inside = byChannel.get(c.id) ?? [];
    const joining = joiningChannel === c.id;
    const here = v.channel?.id === c.id && v.nodeId === (guild?._nodeId ?? activeNodeId) && v.status !== "idle";
    const isAfk = guild?.afk_channel_id === c.id;
    const unread = unreadChannels[c.id] ?? 0;
    const mentions = mentionChannels[c.id] ?? 0;
    const chatSel = guildView === "chat" && textChannel?.id === c.id;
    const isDraggingThis = dragging?.kind === "channel" && dragging.id === c.id;
    const hint = dropHint?.targetType === "channel" && dropHint.targetId === c.id ? dropHint.position : null;
    const openVoiceTextChat = () => {
      setActiveThread(null);
      setPinsOpen(false);
      setSearchOpen(false);
      if (here) {
        setGuildView("voice");
        setVoiceChatOpen(true);
      } else {
        setTextId(c.id);
        setGuildView("chat");
      }
      setMobileNav(false);
    };
    return (
      <div key={c.id}>
        <div
          {...channelSortProps(c)}
          className={
            "chan-row" +
            ((here && guildView === "voice") || chatSel ? " sel" : "") +
            (unread > 0 ? " unread" : "") +
            (canManageChannels ? " draggable" : "") +
            (isDraggingThis ? " dragging" : "") +
            (hint ? ` drop-${hint}` : "")
          }
          onContextMenu={(e) =>
            openContextMenu(e, [
              { kind: "header", label: c.name },
              channelLinkItem(c),
              ...channelInvites(c),
              {
                label: here ? uiText("View Voice Room") : uiText("Join Voice Channel"),
                icon: <Volume2 size={14} strokeWidth={1.8} />,
                onSelect: () => (here ? setGuildView("voice") : openVoice(c)),
              },
              {
                label: uiText("Open Voice Text Chat"),
                icon: <MessageSquare size={14} strokeWidth={1.8} />,
                onSelect: openVoiceTextChat,
              },
              ...(unread > 0 || mentions > 0
                ? [
                    {
                      label: uiText("Mark as Read"),
                      icon: <CheckCheck size={14} strokeWidth={1.8} />,
                      onSelect: () => {
                        setUnreadChannels((prev) => {
                          const next = { ...prev };
                          delete next[c.id];
                          return next;
                        });
                        setMentionChannels((prev) => {
                          const next = { ...prev };
                          delete next[c.id];
                          return next;
                        });
                        void ackChannel(c.id).catch(() => {});
                      },
                    },
                  ]
                : []),
              ...(canManageChannels && guild
                ? [
                    "separator" as const,
                    {
                      label: uiText("Voice Settings & Permissions"),
                      icon: <SlidersHorizontal size={14} strokeWidth={1.8} />,
                      onSelect: () => setEditingChannel(c),
                    },
                    {
                      label: uiText("Rename Voice Channel"),
                      icon: <Pencil size={14} strokeWidth={1.8} />,
                      onSelect: () =>
                        setRename({
                          title: uiText("Rename voice channel"),
                          initial: c.name,
                          save: async (name) => {
                            await api(`/guilds/${guild.id}/channels/${c.id}`, "PATCH", { name });
                            toast(uiText("Channel renamed"));
                          },
                        }),
                    },
                    {
                      label: uiText("Delete Voice Channel"),
                      icon: <Trash2 size={14} strokeWidth={1.8} />,
                      destructive: true,
                      onSelect: () =>
                        setConfirm({
                          title: uiText("Delete {0}?", { 0: c.name }),
                          description: uiText("This voice channel will be permanently removed."),
                          confirmLabel: uiText("Delete channel"),
                          destructive: true,
                          run: async () => {
                            await api(`/guilds/${guild.id}/channels/${c.id}`, "DELETE");
                            toast(uiText("Channel deleted"));
                          },
                        }),
                    },
                  ]
                : []),
            ])
          }
        >
          <button
            type="button"
            className="chan-btn"
            aria-busy={joining || undefined}
            disabled={joining && !here}
            onClick={() => (here ? (setGuildView("voice"), setMobileNav(false)) : openVoice(c))}
          >
            {joining ? <Spinner size={15} /> : c.is_private || c.has_password ? <Lock size={14} aria-label={c.is_private ? uiText("Private channel") : uiText("Password required")} /> : <Volume2 size={16} strokeWidth={1.8} />}
            <span className="nav-label">{c.name}</span>
            {isAfk && <span className="chan-mini-tag">{uiText("AFK")}</span>}
            {c.user_limit && c.user_limit > 0 ? (
              <span className="chan-limit-tag">{inside.length}/{c.user_limit}</span>
            ) : null}
            {mentions > 0 ? (
              <span className="badge">{mentions > 99 ? "99+" : mentions}</span>
            ) : unread > 0 ? (
              <span className="unread-dot" aria-label={uiText("{0} unread", { 0: unread })} />
            ) : null}
          </button>
          <div className="chan-acts">{inviteButton(c)}</div>
          <div className="chan-acts">
            <button
              type="button"
              data-tooltip={uiText("Open voice text chat")}
              aria-label={uiText("Open text chat for {0}", { 0: c.name })}
              onClick={openVoiceTextChat}
            >
              <MessageSquare size={13} strokeWidth={1.8} />
            </button>
            {canManageChannels && guild && (
              <button
                type="button"
                data-tooltip={uiText("Voice settings & permissions")}
                aria-label={uiText("Settings for {0}", { 0: c.name })}
                onClick={() => setEditingChannel(c)}
              >
                <SlidersHorizontal size={13} strokeWidth={1.8} />
              </button>
            )}
          </div>
        </div>
        {inside.map((p) => {
          const peer = here ? v.peers.find(x => x.identity === p.user_id) : undefined;
          const speaking = peer?.speaking;
          const mem = members.find((x) => x.id === p.user_id);
          const isSelf = p.user_id === user.id;
          const localMuted = !isSelf && voice.isUserMuted(p.user_id);
          const srvMuted = Boolean(p.server_muted ?? mem?.server_muted);
          const srvDeaf = Boolean(p.server_deafened ?? mem?.server_deafened);
          const otherVoice = voiceChannels.filter((vc) => vc.id !== c.id);
          const canTarget = Boolean(mem && !isSelf && canActOn(mem));
          const canDragVoiceUser = canVoiceMove && canTarget;
          const isDraggingUser = dragging?.kind === "vmember" && dragging.userId === p.user_id;
          return (
            <div
              className={
                "vmember" +
                (speaking ? " speaking" : "") +
                (canDragVoiceUser ? " draggable" : "") +
                (isDraggingUser ? " dragging" : "")
              }
              key={p.user_id}
              onPointerDown={canDragVoiceUser
                ? e => startDrag(e, { kind: "vmember", userId: p.user_id, fromChannelId: c.id }, p.username)
                : undefined}
              data-tooltip={canDragVoiceUser ? uiText("Drag onto another voice channel to move") : undefined}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                openProfileFor(p.user_id, p.username, { x: r.right + 8, y: r.top });
              }}
              onContextMenu={(e) => {
                const ctx: CtxItem[] = [
                  { kind: "header", label: p.username },
                  {
                    label: uiText("View Profile"),
                    icon: <UserIcon size={14} strokeWidth={1.8} />,
                    onSelect: () => openProfileFor(p.user_id, p.username, { x: e.clientX, y: e.clientY }),
                  },
                  profileLinkItem(p.user_id),
                ];
                if (mem && canNickname && canActOn(mem)) {
                  ctx.push({ label: uiText("Set Nickname"), icon: <UserPen size={14} strokeWidth={1.8} />, onSelect: () => editNickname(mem) });
                }
                if (!isSelf) {
                  if (canPokeGuild) {
                    ctx.push({
                      label: uiText("Poke User"),
                      icon: <BellRing size={14} strokeWidth={1.8} />,
                      onSelect: () => setPokeTarget({ id: p.user_id, username: p.username, guildId }),
                    });
                  }
                  ctx.push(
                    "separator",
                    {
                      label: localMuted ? uiText("Unmute for Me") : uiText("Mute for Me (Local)"),
                      icon: localMuted ? <Volume2 size={14} strokeWidth={1.8} /> : <VolumeX size={14} strokeWidth={1.8} />,
                      onSelect: () => voice.setUserMuted(p.user_id, !localMuted),
                    },
                  );
                }
                if (canTarget && (canVoiceMute || canVoiceDeafen || canVoiceMove)) {
                  ctx.push("separator", { kind: "header", label: uiText("Voice Moderation") });
                  if (canVoiceMute) {
                    ctx.push({
                      label: srvMuted ? uiText("Remove Server Mute") : uiText("Server Mute"),
                      icon: <MicOff size={14} strokeWidth={1.8} />,
                      onSelect: () => moderateVoice(p.user_id, { server_muted: !srvMuted }),
                    });
                  }
                  if (canVoiceDeafen) {
                    ctx.push({
                      label: srvDeaf ? uiText("Remove Server Deafen") : uiText("Server Deafen"),
                      icon: <HeadphoneOff size={14} strokeWidth={1.8} />,
                      onSelect: () => moderateVoice(p.user_id, { server_deafened: !srvDeaf }),
                    });
                  }
                  if (canVoiceMove) {
                    for (const dest of otherVoice) {
                      ctx.push({
                        label: uiText("Move to {0}", { 0: dest.name }),
                        icon: <ArrowRightLeft size={14} strokeWidth={1.8} />,
                        onSelect: () => moderateVoice(p.user_id, { move_channel_id: dest.id }),
                      });
                    }
                    ctx.push({
                      label: uiText("Disconnect from Voice"),
                      icon: <PhoneOff size={14} strokeWidth={1.8} />,
                      destructive: true,
                      onSelect: () => moderateVoice(p.user_id, { disconnect: true }),
                    });
                  }
                }
                openContextMenu(e, ctx);
              }}
            >
              <Avatar name={p.username} userId={p.user_id} avatarUpdatedAt={avatarVersions[p.user_id]} guildAvatarKey={mem?.guild_avatar_key} size={22} speaking={speaking} />
              <span className="nav-label" style={mem?.roles?.[0] ? { color: mem.roles[0].color } : undefined}>
                {mem?.nickname || p.username}
              </span>
              <span className="vmember-flags">
                {(peer?.cameraOn ?? p.camera_on) && <span className="v-flag" data-tooltip={uiText("Camera on")}><Video size={14} aria-label={uiText("Camera on")} /></span>}
                {liveBadge(c, p)}
                {p.priority && <Star size={11} className="v-badge-prio" fill="currentColor" />}
                {srvMuted ? (
                  <span className="v-flag danger" data-tooltip={uiText("Server Muted")}><MicOff size={12} strokeWidth={2} /></span>
                ) : p.self_muted ? (
                  <span className="v-flag" data-tooltip={uiText("Muted")}><MicOff size={12} strokeWidth={2} /></span>
                ) : null}
                {srvDeaf ? (
                  <span className="v-flag danger" data-tooltip={uiText("Server Deafened")}><HeadphoneOff size={12} strokeWidth={2} /></span>
                ) : p.self_deafened ? (
                  <span className="v-flag" data-tooltip={uiText("Deafened")}><HeadphoneOff size={12} strokeWidth={2} /></span>
                ) : null}
                {localMuted && (
                  <span className="v-flag danger" data-tooltip={uiText("Muted for you")}><VolumeX size={12} strokeWidth={2} /></span>
                )}
              </span>
            </div>
          );
        })}
      </div>
    );
  };

  const uncatText = textChannels.filter((c) => !c.category_id || !validCatIds.has(c.category_id));
  const uncatVoice = voiceChannels.filter((c) => !c.category_id || !validCatIds.has(c.category_id));

  const selfPeer = v.peers.find(peer => peer.isLocal);
  const expandedTrack = previewKind && selfPeer?.[previewKind];
  const showingPreview = section === "guild" && guildView === "voice" && !!expandedTrack;
  function expandPreview(kind: PreviewKind) {
    if (!v.channel || !selfPeer?.[kind]) return;
    selectGuild(v.channel.guild_id, v.nodeId ?? undefined);
    setGuildView("voice");
    setVoiceChatOpen(false);
    setPreviewKind(kind);
  }
  const securityButton = (
    <Button
      size="sm"
      variant="ghost"
      icon={<Lock size={15} strokeWidth={2} style={{ color: "#23a55a" }} />}
      data-tooltip={uiText("Encryption details and keys")}
      aria-label={uiText("Encryption details and keys")}
      onClick={() => setDialog("security")}
    />
  );
  const privateChat = section !== "home" ? null
    : homeTab === "group" && activeGroup ? { id: "gdm:" + activeGroup.id, name: activeGroup.name }
    : homeTab === "dm" && dmPeer ? dmPeer.id === user.id
      ? { id: "saved:" + user.id, name: uiText("Saved Messages") }
      : { id: dmGroupIdFor(user.id, dmPeer.id), name: "@" + dmPeer.username }
    : null;

  return (
    <div className={"shell" + (mobileNav ? " mobile-nav-open" : "")} onClickCapture={e => {
      if (!(e.target instanceof Element)) return;
      if (!isDesktop && (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) return;
      const anchor = e.target.closest<HTMLAnchorElement>("a.msg-link, a.internal-card, a.link-card");
      if (!anchor) return;
      const href = anchor.getAttribute("href") ?? anchor.href;
      if (!href) return;
      if (parseDeepLinkInvite(href)) {
        e.preventDefault();
        setInviteInput(href);
        setDialog("guild");
        return;
      }
      const link = parseInternalLink(anchor.href);
      if (link) {
        e.preventDefault();
        openInternalLink(link, anchor.href, anchor.getBoundingClientRect());
        return;
      }
      e.preventDefault();
      if (!openValidatedLink(href, (invite) => { setInviteInput(invite); setDialog("guild"); })) {
        toast(uiText("Blocked unsupported link scheme"), "error");
      }
    }}>
      {/* 1. Server Rail */}
      {streamerActive && (
        <div className="streamer-banner" role="status">
          <span>{uiText("Streamer Mode is enabled — local alerts muted")}</span>
          <Button size="sm" variant="secondary" onClick={() => { autoStreamerRef.current = false; setStreamerModeEnabled(false); }}>
            {uiText("Disable")}
          </Button>
        </div>
      )}
      <nav className="rail" aria-label={uiText("Navigation")}>
        <div className={"rail-item" + (section === "home" ? " active" : "")}>
          <button
            type="button"
            className="rail-btn home"
            data-tooltip={uiText("Home — Friends & Direct Messages")}
            aria-label={uiText("Home")}
            onClick={() => { setSection("home"); setHomeTab("friends"); setMobileNav(false); }}
          >
            <TiscordLogo size={24} />
            {homeBadge > 0 && <span className="rail-badge">{homeBadge > 99 ? "99+" : homeBadge}</span>}
          </button>
        </div>

        <div className="rail-sep" />

        {preview && !dragging && preview.anchor.isConnected &&
          <ServerPreview key={preview.guild.id} guild={preview.guild} anchor={preview.anchor}
            roster={preview.guild.id === guildId && loadedGuild === guildId &&
              (preview.guild._nodeId ?? activeNodeId) === activeNodeId ? presence : undefined}
            members={members} />}
        <div className="rail-guilds" onScroll={hidePreview}>
          {orderedGuilds.map((g) => {
            const gNode = g._nodeId ? nodes.find((n) => n.id === g._nodeId) : activeNode;
            const gOffline = gNode?.status === "offline";
            const gIcon = guildIconUrl(g.id, g.icon_updated_at, g._nodeId);
            const isDraggingGuild = dragging?.kind === "guild" && dragging.id === g.id;
            const gHint = dropHint?.targetType === "guild" && dropHint.targetId === g.id ? dropHint.position : null;
            const showNodeTag = nodes.length > 1 || Boolean(gNode?.countryCode);
            const nodeTag = gNode?.countryCode || (gNode ? nodeManager.nodeDisplayName(gNode).slice(0, 2).toUpperCase() : "");
            const copyableInvite = !!g.invite_code && !g.invites_paused;
            return (
              <div
                key={`${g._nodeId ?? "default"}:${g.id}`}
                data-sort="guild"
                data-sort-id={g.id}
                onPointerDown={e => startDrag(e, { kind: "guild", id: g.id }, g.name)}
                className={
                  "rail-item" +
                  (section === "guild" && guildId === g.id ? " active" : "") +
                  (isDraggingGuild ? " dragging" : "") +
                  (gOffline ? " node-offline" : "") +
                  (gHint ? ` drop-${gHint}` : "")
                }
              >
                <button
                  type="button"
                  className={"rail-btn" + (gIcon ? " has-icon" : "")}
                  onMouseEnter={e => { if (!e.buttons) showPreview(g, e.currentTarget); }}
                  onMouseLeave={hidePreview}
                  onFocus={e => { if (e.currentTarget.matches(":focus-visible")) showPreview(g, e.currentTarget); }}
                  onBlur={hidePreview}
                  onPointerDown={hidePreview}
                  onKeyDown={e => { if (e.key === "Escape") hidePreview(); }}
                  aria-describedby={preview?.guild.id === g.id ? "server-preview" : undefined}
                  aria-label={g.name}
                  onClick={() => { hidePreview(); selectGuild(g.id, g._nodeId); }}
                  onContextMenu={(e) => {
                    const nodeUserId = gNode?.user?.id ?? user.id;
                    const isOwner = g.owner_id === nodeUserId;
                    openContextMenu(e, [
                      {
                        kind: "header",
                        label:
                          (g.is_primary ? uiText("{0} (Main Hub)", { 0: g.name }) : g.name) +
                          (gNode && nodes.length > 1 ? ` · ${nodeManager.nodeDisplayName(gNode)}` : ""),
                      },
                      {
                        label: uiText("Copy Server Link"),
                        icon: <Copy size={14} />,
                        onSelect: () => void copyInternalLink(serverLink(g.id, g._nodeId)),
                      },
                      ...(copyableInvite
                        ? [
                            {
                              label: uiText("Copy Invite Link"),
                              icon: <Copy size={14} strokeWidth={1.8} />,
                              onSelect: () => void copyInvite(inviteLink(g.invite_code, g._nodeId)),
                            },
                          ]
                        : []),
                      ...(isOwner && !gOffline
                        ? [
                            {
                              label: uiText("Server Settings"),
                              icon: <Settings size={14} strokeWidth={1.8} />,
                              onSelect: () => {
                                selectGuild(g.id, g._nodeId);
                                setServerSettingsTab("overview");
                              },
                            },
                            {
                              label: uiText("Roles & Permissions"),
                              icon: <Shield size={14} strokeWidth={1.8} />,
                              onSelect: () => {
                                selectGuild(g.id, g._nodeId);
                                setServerSettingsTab("roles");
                              },
                            },
                            {
                              label: uiText("Security"),
                              icon: <Lock size={14} strokeWidth={1.8} />,
                              onSelect: () => {
                                selectGuild(g.id, g._nodeId);
                                setServerSettingsTab("security");
                              },
                            },
                          ]
                        : []),
                      "separator",
                      isOwner
                        ? {
                            label: g.is_primary ? uiText("Primary hub protected") : uiText("Delete Server"),
                            disabled: g.is_primary,
                            icon: <Trash2 size={14} strokeWidth={1.8} />,
                            destructive: true,
                            onSelect: () =>
                              setConfirm({
                                title: uiText("Delete \"{0}\"?", { 0: g.name }),
                                description: uiText("All channels and messages in this server will be permanently deleted."),
                                confirmLabel: uiText("Delete server"),
                                destructive: true,
                                run: async () => {
                                  await (g._nodeId ? nodeApi(g._nodeId, `/guilds/${g.id}`, "DELETE") : api(`/guilds/${g.id}`, "DELETE"));
                                  toast(uiText("Server deleted"));
                                  void loadGuilds();
                                },
                              }),
                          }
                        : {
                            label: uiText("Leave Server"),
                            icon: <LogOut size={14} strokeWidth={1.8} />,
                            destructive: true,
                            onSelect: () =>
                              setConfirm({
                                title: uiText("Leave \"{0}\"?", { 0: g.name }),
                                description: uiText("You'll need an invite code to rejoin later."),
                                confirmLabel: uiText("Leave server"),
                                destructive: true,
                                run: async () => {
                                  await (g._nodeId ? nodeApi(g._nodeId, `/guilds/${g.id}/leave`, "POST") : api(`/guilds/${g.id}/leave`, "POST"));
                                  toast(uiText("Left {0}", { 0: g.name }));
                                  void loadGuilds();
                                },
                              }),
                          },
                    ]);
                  }}
                >
                  {gIcon ? (
                    <img className="rail-icon" src={gIcon} alt={g.name} />
                  ) : (
                    g.name.slice(0, 2).toUpperCase()
                  )}
                  {showNodeTag && nodeTag && (
                    <span className={"rail-node-pill" + (gOffline ? " off" : "")}>{nodeTag}</span>
                  )}
                </button>
              </div>
            );
          })}
          <div className="rail-item">
            <button
              type="button"
              className="rail-btn add"
              data-tooltip={uiText("Create or join a server")}
              aria-label={uiText("Create or join a server")}
              onClick={() => {
                loadInstancePolicy();
                setDialog("guild");
              }}
            >
              <Plus size={20} strokeWidth={2} />
            </button>
          </div>
        </div>

        <div className="rail-foot">
          {v.status === "idle" && <NetworkStatus />}
          <div className="rail-sep" />
          <div className="rail-item">
            <button
              type="button"
              className={"rail-btn nodes-btn" + (nodes.some((n) => n.status === "offline") ? " has-offline" : "")}
              data-tooltip={uiText("Accounts ({0}/{1} online)", { 0: nodes.filter((n) => n.status === "online").length, 1: nodes.length })}
              aria-label={uiText("Connected accounts")}
              onClick={() => setDialog("nodes")}
            >
              <Globe size={19} strokeWidth={1.9} />
              <span className={"rail-nodes-count" + (nodes.some((n) => n.status === "offline") ? " warn" : "")}>
                {nodes.length}
              </span>
            </button>
          </div>
        </div>
      </nav>

      {/* 2. Context Sidebar (Home DMs or Server Channels) */}
      {mobileNav && <button type="button" className="scrim" onClick={() => setMobileNav(false)} aria-label={uiText("Close navigation")} />}
      <aside className={"sidebar" + (mobileNav ? " open" : "")}>
        {section === "home" || !guild ? (
          <>
            <div className="side-head">
              <span className="side-title">{uiText("Home")}</span>
              {activeNode && (
                <button
                  type="button"
                  className="node-head-chip"
                  aria-label={uiText("Switch account")} data-tooltip={uiText("Switch account")}
                  onClick={() => setDialog("nodes")}
                >
                  <span className={`node-dot ${activeNode.status}`} />
                  <span>{activeNode.countryCode || nodeManager.nodeDisplayName(activeNode)}</span>
                </button>
              )}
            </div>
            {nodes.filter((n) => Boolean(n.token)).length > 1 && (
              <div className="home-node-tabs" role="tablist" aria-label={uiText("Switch account")}>
                {nodes
                  .filter((n) => Boolean(n.token))
                  .map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      className={"home-node-tab" + (n.id === activeNodeId ? " active" : "") + (n.status === "offline" ? " off" : "")}
                      onClick={() => {
                        if (n.status === "offline") {
                          toast(uiText("Node \"{0}\" is offline", { 0: nodeManager.nodeDisplayName(n) }), "error");
                          return;
                        }
                        nodeManager.setActiveNode(n.id);
                        setDmPeer(null);
                      }}
                    >
                      <span className={`node-dot ${n.status}`} />
                      <span>{n.countryCode ? `${n.countryCode} · ` : ""}{nodeManager.nodeDisplayName(n)}</span>
                    </button>
                  ))}
              </div>
            )}
            <div className="side-scroll">
              <button
                type="button"
                className={"nav-row" + (section === "home" && homeTab === "friends" ? " sel" : "")}
                onClick={() => { setSection("home"); setHomeTab("friends"); setMobileNav(false); }}
              >
                <Users size={17} strokeWidth={1.8} />
                <span className="nav-label">{uiText("Friends")}</span>
                {pendingFriends > 0 && <span className="badge">{pendingFriends}</span>}
              </button>

              <button
                type="button"
                className={"nav-row" + (section === "home" && homeTab === "dm" && dmPeer?.id === user.id ? " sel" : "")}
                onClick={() => openDm({ id: user.id, username: user.username, avatar_updated_at: user.avatar_updated_at })}
              >
                <Bookmark size={17} strokeWidth={1.8} />
                <span className="nav-label">{uiText("Saved Messages")}</span>
              </button>

              <div className="sec-head">
                <span>{uiText("Group DMs")}</span>
                <button
                  type="button"
                  className="sec-add"
                  data-tooltip={uiText("New Group DM")}
                  aria-label={uiText("New Group DM")}
                  onClick={() => setDialog("createGroup")}
                >
                  <Plus size={14} strokeWidth={2} />
                </button>
              </div>
              {dmGroups.map((grp) => {
                const unread = unreadGroups[grp.id] ?? 0;
                const active = section === "home" && homeTab === "group" && activeGroupId === grp.id;
                return (
                  <button
                    type="button"
                    key={grp.id}
                    className={"dm-row" + (active ? " sel" : "") + (unread > 0 ? " unread" : "")}
                    onClick={() => openGroup(grp)}
                    onContextMenu={(e) =>
                      openContextMenu(e, [
                        { kind: "header", label: grp.name },
                        ...(unread > 0
                          ? [
                              {
                                label: uiText("Mark as Read"),
                                icon: <CheckCheck size={14} strokeWidth={1.8} />,
                                onSelect: () => {
                                  setUnreadGroups((prev) => {
                                    const next = { ...prev };
                                    delete next[grp.id];
                                    return next;
                                  });
                                  void ackGroup(grp.id).catch(() => {});
                                },
                              },
                            ]
                          : []),
                        {
                          label: uiText("Rename Group"),
                          icon: <Pencil size={14} strokeWidth={1.8} />,
                          onSelect: () =>
                            setRename({
                              title: uiText("Rename Group DM"),
                              initial: grp.name,
                              save: async (name) => {
                                const updated = await api<DmGroup>(`/groups/${grp.id}`, "PATCH", { name });
                                setDmGroups((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
                                toast(uiText("Group renamed"));
                              },
                            }),
                        },
                        "separator",
                        {
                          label: uiText("Leave Group"),
                          icon: <LogOut size={14} strokeWidth={1.8} />,
                          destructive: true,
                          onSelect: () =>
                            setConfirm({
                              title: uiText("Leave \"{0}\"?", { 0: grp.name }),
                              description: uiText("You can be re-added later by a friend in the group."),
                              confirmLabel: uiText("Leave group"),
                              destructive: true,
                              run: async () => {
                                await api(`/groups/${grp.id}/members/${user.id}`, "DELETE");
                                setDmGroups((prev) => prev.filter((x) => x.id !== grp.id));
                                if (activeGroupId === grp.id) {
                                  setActiveGroupId(null);
                                  setHomeTab("friends");
                                }
                                toast(uiText("Left {0}", { 0: grp.name }));
                              },
                            }),
                        },
                      ])
                    }
                  >
                    <span className="gdm-avatar-chip">{grp.name.slice(0, 2).toUpperCase()}</span>
                    <div className="dm-meta">
                      <span className="nav-label">{grp.name}</span>
                      <small className="dm-sub">
                        {grp.members.length} {uiText("members")}
                      </small>
                    </div>
                    {unread > 0 && <span className="badge">{unread > 99 ? "99+" : unread}</span>}
                  </button>
                );
              })}

              <div className="sec-head">
                <span>{uiText("Direct Messages")}</span>
              </div>

              {sortedFriends.length === 0 ? (
                <p className="side-empty">{uiText("Add friends to start messaging or share screens.")}</p>
              ) : (
                sortedFriends.map((f) => {
                  const unread = unreadDms[f.id] ?? 0;
                  const active = section === "home" && homeTab === "dm" && dmPeer?.id === f.id;
                  return (
                    <button
                      type="button"
                      key={f.id}
                      className={"dm-row" + (active ? " sel" : "") + (unread > 0 ? " unread" : "")}
                      onClick={() => openDm({ id: f.id, username: f.username, avatar_updated_at: f.avatar_updated_at })}
                      onContextMenu={(e) => {
                        const mutual = f.close && f.close_back;
                        openContextMenu(e, [
                          { kind: "header", label: f.username },
                          {
                            label: uiText("View Profile"),
                            icon: <UserIcon size={14} strokeWidth={1.8} />,
                            onSelect: () => openProfileFor(f.id, f.username, { x: e.clientX, y: e.clientY }),
                          },
                          ...(f.online
                            ? [
                                {
                                  label: uiText("Voice Call"),
                                  icon: <Phone size={14} strokeWidth={1.8} />,
                                  onSelect: () => void callEngine.start(f.id, f.username, f.avatar_updated_at, false),
                                },
                                {
                                  label: uiText("Video Call"),
                                  icon: <Video size={14} strokeWidth={1.8} />,
                                  onSelect: () => void callEngine.start(f.id, f.username, f.avatar_updated_at, true),
                                },
                              ]
                            : []),
                          ...(mutual && f.online
                            ? [
                                {
                                  label: uiText("Ask to Remote Desktop"),
                                  icon: <MonitorUp size={14} strokeWidth={1.8} />,
                                  onSelect: () => void remote.request(f.id, f.username),
                                },
                              ]
                            : []),
                          "separator",
                          {
                            label: f.close ? (f.close_back ? uiText("Remove Close Friend") : uiText("Cancel Close Friend Request")) : f.close_back ? uiText("Accept Close Friend Request") : uiText("Send Close Friend Request"),
                            icon: <Star size={14} strokeWidth={1.8} />,
                            onSelect: () => {
                              void api(`/friends/${f.id}/close`, "PUT", { close: !f.close })
                                .then(loadFriends)
                                .catch((err) => toast((err as Error).message, "error"));
                            },
                          },
                          profileLinkItem(f.id),
                          {
                            label: uiText("Copy Username"),
                            icon: <Copy size={14} strokeWidth={1.8} />,
                            onSelect: () => { void navigator.clipboard?.writeText(f.username); toast(uiText("Username copied")); },
                          },
                        ]);
                      }}
                    >
                      <Avatar
                        name={f.username}
                        userId={f.id}
                        avatarUpdatedAt={f.avatar_updated_at}
                        size={28}
                        online={f.online}
                        presenceStatus={f.presence_status}
                      />
                      <div className="dm-meta">
                        <span className="nav-label">{f.username}</span>
                        {f.activity && <small className="dm-sub" data-tooltip={activityLabel(f.activity)}>{activityLabel(f.activity, true)}</small>}
                      </div>
                      {f.close && f.close_back && <Star size={12} className="star-mini" fill="currentColor" />}
                      {unread > 0 && <span className="badge">{unread > 99 ? "99+" : unread}</span>}
                    </button>
                  );
                })
              )}
            </div>
          </>
        ) : (
          <>
            {(() => {
              const gBanner = guildBannerUrl(guild.id, guild.banner_updated_at);
              return (
                <>
                  <div
                    className={"side-head" + (gBanner ? " has-banner" : "")}
                    style={gBanner ? { backgroundImage: `url(${gBanner})` } : undefined}
                  >
                    <DropdownMenu
                      align="start"
                      trigger={
                        <button type="button" className="guild-trigger">
                          <span className="side-title-wrap">
                            <span className="side-title">{guild.name}</span>
                            {guild.is_primary && (
                              <span className="hub-badge" data-tooltip={uiText("Primary Hub Server — governs server creation quotas")}>
                                {uiText("HUB")}
                              </span>
                            )}
                            {guild.invites_paused && (
                              <span className="paused-ico" data-tooltip={uiText("Invites paused (lockdown active)")}>
                                <Lock size={12} strokeWidth={2.2} />
                              </span>
                            )}
                          </span>
                          <ChevronDown size={16} strokeWidth={2} />
                        </button>
                      }
                      items={serverMenuItems}
                    />
                    {activeNodeId && <div className="side-notifications"><NotificationMenu nodeId={activeNodeId} scope="guild" target={guild.id} /></div>}
                  </div>
                  {guild.description && (
                    <div className="side-desc" data-tooltip={guild.description} dir="auto">
                      {guild.description}
                    </div>
                  )}
                  <button
                    type="button"
                    className="side-botapps-btn"
                    onClick={() => setBotAppsTab("player")}
                  >
                    <Bot size={15} strokeWidth={2} />
                    <span>{uiText("Music & Bot Apps")}</span>
                    <span className="m-app-pill">{uiText("UI")}</span>
                  </button>
                </>
              );
            })()}

            <div className="side-scroll">
              {(uncatText.length > 0 || categories.length === 0) && (
                <>
                  <div
                    className={
                      "sec-head" +
                      (dropHint?.targetType === "uncat" && dropHint.targetId === "text" ? " drop-inside" : "")
                    }
                    data-sort="uncat"
                    data-sort-id="text"
                  >
                    <span>{uiText("Text Channels")}</span>
                    {canManageChannels && (
                      <button type="button" className="sec-add" data-tooltip={uiText("Create text channel")} aria-label={uiText("Create text channel")} onClick={() => openCreateChannel("text")}>
                        <Plus size={14} strokeWidth={2} />
                      </button>
                    )}
                  </div>
                  {uncatText.map(renderTextChannel)}
                </>
              )}

              {(uncatVoice.length > 0 || categories.length === 0) && (
                <>
                  <div
                    className={
                      "sec-head" +
                      (dropHint?.targetType === "uncat" && dropHint.targetId === "voice" ? " drop-inside" : "")
                    }
                    data-sort="uncat"
                    data-sort-id="voice"
                  >
                    <span>{uiText("Voice Channels")}</span>
                    {canManageChannels && (
                      <button type="button" className="sec-add" data-tooltip={uiText("Create voice channel")} aria-label={uiText("Create voice channel")} onClick={() => openCreateChannel("voice")}>
                        <Plus size={14} strokeWidth={2} />
                      </button>
                    )}
                  </div>
                  {uncatVoice.map(renderVoiceChannel)}
                </>
              )}

              {categories.map((cat) => {
                const collapsed = Boolean(collapsedCats[cat.id]);
                const catChans = channels.filter((c) => c.category_id === cat.id);
                const isDraggingCat = dragging?.kind === "category" && dragging.id === cat.id;
                const catHint = dropHint?.targetType === "category" && dropHint.targetId === cat.id ? dropHint.position : null;
                return (
                  <div
                    key={cat.id}
                    data-sort="category"
                    data-sort-id={cat.id}
                    className={
                      "cat-group" +
                      (isDraggingCat ? " dragging" : "") +
                      (catHint === "before" || catHint === "after" ? ` drop-${catHint}` : "")
                    }
                  >
                    <div
                      data-sort="category-head"
                      data-sort-id={cat.id}
                      onPointerDown={canManageChannels ? e => startDrag(e, { kind: "category", id: cat.id }, cat.name) : undefined}
                      className={
                        "sec-head cat-head" +
                        (canManageChannels ? " draggable" : "") +
                        (catHint === "inside" ? " drop-inside" : "")
                      }
                      onContextMenu={(e) => {
                        if (!canManageChannels) return;
                        openContextMenu(e, [
                          { kind: "header", label: cat.name },
                          {
                            label: uiText("Create Channel in Category"),
                            icon: <Plus size={14} strokeWidth={1.8} />,
                            onSelect: () => openCreateChannel("text", cat.id),
                          },
                          {
                            label: uiText("Rename Category"),
                            icon: <Pencil size={14} strokeWidth={1.8} />,
                            onSelect: () =>
                              setRename({
                                title: uiText("Rename category"),
                                initial: cat.name,
                                save: async (name) => {
                                  await api(`/guilds/${guild.id}/categories/${cat.id}`, "PATCH", { name });
                                  toast(uiText("Category renamed"));
                                },
                              }),
                          },
                          "separator",
                          {
                            label: uiText("Delete Category"),
                            icon: <Trash2 size={14} strokeWidth={1.8} />,
                            destructive: true,
                            onSelect: () =>
                              setConfirm({
                                title: uiText("Delete category \"{0}\"?", { 0: cat.name }),
                                description: uiText("Channels inside will be kept and moved to uncategorized."),
                                confirmLabel: uiText("Delete"),
                                destructive: true,
                                run: async () => {
                                  await api(`/guilds/${guild.id}/categories/${cat.id}`, "DELETE");
                                  toast(uiText("Category deleted"));
                                },
                              }),
                          },
                        ]);
                      }}
                    >
                      <button
                        type="button"
                        className="cat-toggle"
                        onClick={() => setCollapsedCats((prev) => ({ ...prev, [cat.id]: !prev[cat.id] }))}
                      >
                        {collapsed ? <ChevronRight size={12} strokeWidth={2.2} /> : <ChevronDown size={12} strokeWidth={2.2} />}
                        <span>{cat.name}</span>
                      </button>
                      {canManageChannels && (
                        <button
                          type="button"
                          className="sec-add"
                          data-tooltip={uiText("Add channel to {0}", { 0: cat.name })}
                          aria-label={uiText("Add channel to {0}", { 0: cat.name })}
                          onClick={() => openCreateChannel("text", cat.id)}
                        >
                          <Plus size={14} strokeWidth={2} />
                        </button>
                      )}
                    </div>
                    {!collapsed &&
                      catChans.map((c) => (c.kind === "voice" ? renderVoiceChannel(c) : renderTextChannel(c)))}
                  </div>
                );
              })}
              {dragging?.kind === "channel" && dragging.categoryId &&
                !(dragging.chKind === "text" ? uncatText : uncatVoice).length && (
                  <div data-sort="uncat" data-sort-id={dragging.chKind}
                    className={"sec-head ungroup-drop" + (dropHint?.targetType === "uncat" ? " drop-inside" : "")}>
                    {uiText("Move out of category")}
                  </div>
                )}
            </div>
          </>
        )}

        {v.status !== "idle" && v.channel && (
          <div className={"voice-dock" + (v.status === "reconnecting" ? " reconnecting" : "")}>
            <div className="dock-connection">
              <NetworkStatus nodeId={v.nodeId} room={voice.getRoom()} />
              <button type="button" className="dock-info" onClick={() => {
                if (v.channel) selectGuild(v.channel.guild_id, v.nodeId ?? undefined);
                setGuildView("voice");
              }}>
                <div className="dock-text">
                  <b>
                    {v.status === "reconnecting"
                      ? <><Spinner size={12} /> {uiText("Reconnecting…")}</>
                      : v.serverDeafened
                        ? uiText("Server Deafened")
                        : v.serverMuted
                          ? uiText("Server Muted")
                          : v.status === "connected"
                            ? uiText("Voice Connected")
                            : <><Spinner size={12} /> {uiText("Connecting")}</>}
                  </b>
                  <small>
                    {v.channel.name}
                  </small>
                </div>
              </button>
            </div>
            <div className="dock-btns">
              {v.status === "reconnecting" ? (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<RefreshCw size={14} strokeWidth={1.8} />}
                    onClick={() => voice.reconnectNow()}
                  >
                    {uiText("Retry now")}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    icon={<PhoneOff size={15} strokeWidth={1.8} />}
                    data-tooltip={uiText("Disconnect") + shortcutHint("leave")}
                    aria-label={uiText("Disconnect from voice")}
                    onClick={() => voice.leave()}
                  />
                </>
              ) : (
                <>
                  <Button
                    size="sm"
                    loading={v.cameraBusy}
                    variant={v.cameraOn ? "primary" : "ghost"}
                    icon={<Video size={15} strokeWidth={1.8} />}
                    data-tooltip={(v.cameraOn ? uiText("Camera settings") : uiText("Turn on camera")) + shortcutHint("camera")}
                    aria-label={v.cameraOn ? uiText("Camera settings") : uiText("Turn on camera")}
                    aria-expanded={v.cameraOn ? !!camMenuAnchor : undefined}
                    disabled={v.audioOnly || v.status !== "connected"}
                    onClick={(e) => {
                      if (v.cameraOn) setCamMenuAnchor((cur) => (cur ? null : e.currentTarget));
                      else void voice.toggleCamera();
                    }}
                  />
                  {v.cameraOn && camMenuAnchor && (
                    <CameraControlsPopover
                      anchor={camMenuAnchor}
                      onClose={() => setCamMenuAnchor(null)}
                      onChange={(patch) => voice.applyCameraSettings(patch)}
                      onStop={() => voice.toggleCamera()}
                    />
                  )}
                  <Button
                    size="sm"
                    loading={v.shareBusy || streamPickerOpen}
                    variant={v.sharing ? "primary" : "ghost"}
                    icon={voice.sharePaused ? <Pause size={15} /> : <Monitor size={15} strokeWidth={1.8} />}
                    data-tooltip={v.sharing ? uiText("Stream settings") : uiText("Share screen (choose quality & audio)")}
                    aria-label={v.sharing ? uiText("Stream settings") : uiText("Share screen")}
                    aria-expanded={v.sharing ? !!streamMenuAnchor : undefined}
                    disabled={v.status !== "connected" || v.audioOnly || (!v.sharing && !v.canSpeak)}
                    onClick={(e) => {
                      if (v.sharing) setStreamMenuAnchor((cur) => (cur ? null : e.currentTarget));
                      else setStreamPickerOpen(true);
                    }}
                  />
                  {v.sharing && streamMenuAnchor && (
                    <StreamControlsPopover
                      anchor={streamMenuAnchor}
                      options={voice.getShareOptions()}
                      paused={voice.sharePaused} switching={voice.changingSource}
                      onPause={paused => voice.setSharePaused(paused)}
                      viewerCount={v.peers.find((p) => p.isLocal)?.viewers.length ?? 0}
                      onClose={() => setStreamMenuAnchor(null)}
                      onChange={(patch) => voice.updateShareOptions(patch)}
                      onChangeSource={() => setStreamPickerOpen(true)}
                      onStop={() => voice.toggleShare()}
                    />
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<AudioLines size={15} strokeWidth={1.8} />}
                    data-tooltip={uiText("Soundboard")}
                    aria-label={uiText("Open soundboard")}
                    disabled={v.status !== "connected"}
                    onClick={() => setSoundboardOpen(true)}
                  />
                  <Button
                    size="sm"
                    variant={v.whispering ? "danger" : "ghost"}
                    icon={<Radio size={15} strokeWidth={1.8} />}
                    data-tooltip={v.whispering ? uiText("Stop Whisper") : uiText("Whisper Lists")}
                    aria-label={uiText("Whisper lists")}
                    disabled={v.status !== "connected"}
                    onClick={() => (v.whispering ? void voice.stopWhisper() : setWhisperOpen(true))}
                  />
                  <Button
                    size="sm"
                    variant="danger"
                    icon={<PhoneOff size={15} strokeWidth={1.8} />}
                    data-tooltip={uiText("Disconnect") + shortcutHint("leave")}
                    aria-label={uiText("Disconnect from voice")}
                    onClick={() => voice.leave()}
                  />
                </>
              )}
            </div>
          </div>
        )}

        {v.status === "idle" && v.reconnectOffer && (
          <div className="voice-dock reconnect-offer" role="region" aria-label={uiText("Voice Reconnect")}>
            <div className="dock-reconnect-head">
              <div className="dock-text">
                <b>{uiText("Voice Disconnected")}</b>
                <small title={v.reconnectOffer.guildName ? `${v.reconnectOffer.channel.name} · ${v.reconnectOffer.guildName}` : v.reconnectOffer.channel.name}>
                  {v.reconnectOffer.channel.name}
                  {v.reconnectOffer.guildName ? ` · ${v.reconnectOffer.guildName}` : ""}
                </small>
              </div>
              <button
                type="button"
                className="ico-btn dock-dismiss-btn"
                aria-label={uiText("Dismiss")}
                data-tooltip={uiText("Dismiss")}
                onClick={() => voice.dismissReconnect()}
              >
                <X size={14} strokeWidth={2} />
              </button>
            </div>
            <div className="dock-btns">
              <Button
                size="sm"
                variant="primary"
                icon={<RefreshCw size={14} strokeWidth={1.9} />}
                onClick={() => {
                  const offer = v.reconnectOffer;
                  if (!offer) return;
                  selectGuild(offer.channel.guild_id, offer.nodeId ?? undefined);
                  if (offer.hasPassword) {
                    voice.dismissReconnect();
                    setPwChannel({ channel: offer.channel });
                    return;
                  }
                  setSection("guild");
                  setGuildView("voice");
                  setMobileNav(false);
                  voice.reconnectNow();
                }}
              >
                {uiText("Reconnect")}
              </Button>
            </div>
          </div>
        )}

        {guild && (
          <MusicMiniDock
            guildId={guild.id}
            selfId={user.id}
            onOpenPlayer={() => setBotAppsTab("player")}
          />
        )}
        <div
          className="user-bar"
          onContextMenu={(e) =>
            openContextMenu(e, [
              { kind: "header", label: user.username },
              {
                label: uiText("View Profile"),
                icon: <UserIcon size={14} strokeWidth={1.8} />,
                onSelect: () => openProfileFor(user.id, user.username, { x: e.clientX, y: e.clientY - 220 }),
              },
              profileLinkItem(user.id),
              {
                label: uiText("Copy Username"),
                icon: <Copy size={14} strokeWidth={1.8} />,
                onSelect: () => { void navigator.clipboard?.writeText(user.username); toast(uiText("Username copied")); },
              },
              { kind: "header", label: uiText("Presence Status") },
              { label: uiText("Online{0}", { 0: (user.presence_status ?? "online") === "online" ? " ✓" : "" }), onSelect: () => changePresence("online") },
              { label: uiText("Idle (AFK){0}", { 0: user.presence_status === "idle" ? " ✓" : "" }), onSelect: () => changePresence("idle") },
              { label: uiText("Do Not Disturb{0}", { 0: user.presence_status === "dnd" ? " ✓" : "" }), onSelect: () => changePresence("dnd") },
              { label: uiText("Invisible{0}", { 0: user.presence_status === "invisible" ? " ✓" : "" }), onSelect: () => changePresence("invisible") },
              "separator",
              {
                label: v.muted ? uiText("Unmute Microphone") : uiText("Mute Microphone"),
                icon: v.muted ? <Mic size={14} strokeWidth={1.8} /> : <MicOff size={14} strokeWidth={1.8} />,
                onSelect: () => void voice.toggleMute(),
              },
              {
                label: v.deafened ? uiText("Undeafen") : uiText("Deafen"),
                icon: v.deafened ? <Headphones size={14} strokeWidth={1.8} /> : <HeadphoneOff size={14} strokeWidth={1.8} />,
                onSelect: () => void voice.toggleDeafen(),
              },
              {
                label: uiText("Settings"),
                icon: <Settings size={14} strokeWidth={1.8} />,
                onSelect: () => setDialog("settings"),
              },
            ])
          }
        >
          <button
            type="button"
            className="user-self-btn"
            aria-label={uiText("Open your profile")}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              openProfileFor(user.id, user.username, { x: r.left, y: r.top - 290 });
            }}
          >
            <Avatar
              name={user.username}
              userId={user.id}
              avatarUpdatedAt={user.avatar_updated_at}
              size={32}
              online={conn === "open"}
              presenceStatus={conn === "open" ? (user.presence_status ?? "online") : "offline"}
            />
            <div className="user-meta">
              <b>{user.username}</b>
              {conn !== "open" ? (
                <small data-tooltip={conn === "connecting" ? uiText("Reconnecting to server events") : uiText("Disconnected")}>
                  {conn === "connecting" ? uiText("Reconnecting…") : uiText("Offline")}
                </small>
              ) : act.current ? (
                <small className="game-line">
                  <img className="game-mini-ico" src={gameIconUrl(act.current.game_id)} alt="" />
                  <span data-tooltip={activityLabel(act.current)}>{act.current.detail ?? activityLabel(act.current, true)}</span>
                </small>
              ) : (
                <small dir="auto">
                  {user.status_text ||
                    (user.presence_status === "dnd"
                      ? uiText("Do Not Disturb")
                      : user.presence_status === "idle"
                        ? uiText("Idle")
                        : user.presence_status === "invisible"
                          ? uiText("Invisible")
                          : uiText("Online"))}
                </small>
              )}
            </div>
          </button>
          <div className="user-btns">
            <button
              type="button"
              className={"ico-btn" + (v.muted || v.serverMuted || v.serverDeafened ? " danger" : "")}
              data-tooltip={v.serverMuted || v.serverDeafened ? uiText("Server Muted (by moderator)") : (v.muted ? uiText("Unmute") : uiText("Mute")) + shortcutHint("mute")}
              aria-label={v.muted || v.serverMuted ? uiText("Unmute") : uiText("Mute")}
              onClick={() => void voice.toggleMute()}
            >
              {v.muted || v.serverMuted || v.serverDeafened ? <MicOff size={16} strokeWidth={1.8} /> : <Mic size={16} strokeWidth={1.8} />}
            </button>
            <button
              type="button"
              className={"ico-btn" + (v.deafened || v.serverDeafened ? " danger" : "")}
              data-tooltip={v.serverDeafened ? uiText("Server Deafened (by moderator)") : (v.deafened ? uiText("Undeafen") : uiText("Deafen")) + shortcutHint("deafen")}
              aria-label={v.deafened || v.serverDeafened ? uiText("Undeafen") : uiText("Deafen")}
              onClick={() => void voice.toggleDeafen()}
            >
              {v.deafened || v.serverDeafened ? <HeadphoneOff size={16} strokeWidth={1.8} /> : <Headphones size={16} strokeWidth={1.8} />}
            </button>
            <button
              type="button"
              className="ico-btn"
              data-tooltip={uiText("Settings")}
              aria-label={uiText("Settings")}
              onClick={() => setDialog("settings")}
            >
              <Settings size={16} strokeWidth={1.8} />
            </button>
          </div>
        </div>
      </aside>

      {/* 3. Main Workspace */}
      <main id="main-content" className="main">
        <NotificationMessage.Provider value={notificationMessage}>
        <UploadLimit.Provider value={instancePolicy?.settings.max_upload_mb ?? null}>
        <LinkDirectory.Provider value={linkDirectory}>
        <MessageReferences people={referencePeople} guildMembers={audienceMembers}
          channels={inGuildChat ? channels : undefined} roles={inGuildChat ? roles : undefined}
          onProfile={openProfileFor} onChannel={setDestination}>
        <GuildAvatars.Provider value={section === "guild" && loadedGuild === guildId ? guildAvatars : null}>
        {section === "home" ? (
          homeTab === "group" && activeGroup ? (
            <>
              <header className="view-head">
                <div className="head-title">
                  <button type="button" className="ico-btn mobile-only" aria-label={uiText("Menu")} onClick={() => setMobileNav(true)}>
                    <MenuIcon size={18} strokeWidth={1.8} />
                  </button>
                  <span className="gdm-avatar-chip" style={{ width: 24, height: 24, fontSize: 10.5 }}>
                    {activeGroup.name.slice(0, 2).toUpperCase()}
                  </span>
                  <h2>{activeGroup.name}</h2>
                  <span className="head-meta">
                    {activeGroup.members.length} {uiText("members ·")} {activeGroup.members.map((m) => m.username).join(", ")}
                  </span>
                </div>
                <div className="head-actions">
                  {activeNodeId && <NotificationMenu nodeId={activeNodeId} scope="group" target={activeGroup.id} />}
                  {securityButton}
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<UserPlus size={15} strokeWidth={1.8} />}
                    data-tooltip={uiText("Add friend to group")}
                    aria-label={uiText("Add friend to group")}
                    onClick={() => setDialog("addGroupMember")}
                  >
                    {uiText("Add")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<Pencil size={15} strokeWidth={1.8} />}
                    data-tooltip={uiText("Rename group")}
                    aria-label={uiText("Rename group")}
                    onClick={() =>
                      setRename({
                        title: uiText("Rename Group DM"),
                        initial: activeGroup.name,
                        save: async (name) => {
                          const updated = await api<DmGroup>(`/groups/${activeGroup.id}`, "PATCH", { name });
                          setDmGroups((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
                          toast(uiText("Group renamed"));
                        },
                      })
                    }
                  />
                  <Button
                    size="sm"
                    variant={searchOpen ? "secondary" : "ghost"}
                    icon={<Search size={15} strokeWidth={1.8} />}
                    data-tooltip={uiText("Search messages (Ctrl+F)")}
                    aria-label={uiText("Search messages")}
                    onClick={() => setSearchOpen((o) => !o)}
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<LogOut size={15} strokeWidth={1.8} />}
                    data-tooltip={uiText("Leave group")}
                    aria-label={uiText("Leave group")}
                    onClick={() =>
                      setConfirm({
                        title: uiText("Leave \"{0}\"?", { 0: activeGroup.name }),
                        description: uiText("You can be re-added later by a friend in the group."),
                        confirmLabel: uiText("Leave group"),
                        destructive: true,
                        run: async () => {
                          await api(`/groups/${activeGroup.id}/members/${user.id}`, "DELETE");
                          setDmGroups((prev) => prev.filter((x) => x.id !== activeGroup.id));
                          setActiveGroupId(null);
                          setHomeTab("friends");
                          toast(uiText("Left {0}", { 0: activeGroup.name }));
                        },
                      })
                    }
                  />
                </div>
              </header>
              <ErrorBoundary
                title={uiText("Unable to display group chat")}
                description={uiText("An unexpected error occurred while rendering this group conversation.")}
                resetKey={`group:${activeGroup.id}`}
              >
                <GroupDmView
                  group={activeGroup}
                  selfId={user.id}
                  selfName={user.username}
                  avatarVersions={avatarVersions}
                  searchOpen={searchOpen}
                  onSetSearchOpen={setSearchOpen}
                  onOpenProfile={openProfileFor}
                />
              </ErrorBoundary>
            </>
          ) : homeTab === "dm" && dmPeer ? (
            <>
              <header className="view-head">
                <div className="head-title">
                  <button type="button" className="ico-btn mobile-only" aria-label={uiText("Menu")} onClick={() => setMobileNav(true)}>
                    <MenuIcon size={18} strokeWidth={1.8} />
                  </button>
                  {dmPeer.id === user.id ? (
                    <>
                      <Bookmark size={18} strokeWidth={1.9} />
                      <h2>{uiText("Saved Messages")}</h2>
                      <span className="head-meta">{uiText("Personal notes, code, LaTeX math & files")}</span>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="head-profile-btn"
                        onClick={(e) => {
                          const r = e.currentTarget.getBoundingClientRect();
                          openProfileFor(dmPeer.id, dmPeer.username, { x: r.left, y: r.bottom + 8 });
                        }}
                      >
                        <Avatar name={dmPeer.username} userId={dmPeer.id} avatarUpdatedAt={activeDmFriend?.avatar_updated_at ?? dmPeer.avatar_updated_at} size={26} online={activeDmFriend?.online} />
                        <h2>{dmPeer.username}</h2>
                      </button>
                      <span className="head-meta" dir="auto">
                        {activeDmFriend?.activity
                          ? activityLabel(activeDmFriend.activity)
                          : activeDmFriend?.status_text || (activeDmFriend?.online ? uiText("Online") : uiText("Offline"))}
                      </span>
                    </>
                  )}
                </div>
                <div className="head-actions">
                  {activeNodeId && dmPeer.id !== user.id && activeDmFriend && <NotificationMenu nodeId={activeNodeId} scope="dm" target={dmPeer.id} />}
                  {securityButton}
                  {dmPeer.id !== user.id && !friends.blocked.some(b => b.id === dmPeer.id) && (
                    <>
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={<Phone size={15} strokeWidth={1.8} />}
                        data-tooltip={uiText("Voice call {0}", { 0: dmPeer.username })}
                        aria-label={uiText("Voice call {0}", { 0: dmPeer.username })}
                        onClick={() => void callEngine.start(dmPeer.id, dmPeer.username, activeDmFriend?.avatar_updated_at ?? dmPeer.avatar_updated_at, false)}
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={<Video size={15} strokeWidth={1.8} />}
                        data-tooltip={uiText("Video call {0}", { 0: dmPeer.username })}
                        aria-label={uiText("Video call {0}", { 0: dmPeer.username })}
                        onClick={() => void callEngine.start(dmPeer.id, dmPeer.username, activeDmFriend?.avatar_updated_at ?? dmPeer.avatar_updated_at, true)}
                      />
                    </>
                  )}
                  <Button
                    size="sm"
                    variant={searchOpen ? "secondary" : "ghost"}
                    icon={<Search size={15} strokeWidth={1.8} />}
                    data-tooltip={uiText("Search messages (Ctrl+F)")}
                    aria-label={uiText("Search messages")}
                    onClick={() => setSearchOpen((o) => !o)}
                  />
                  {dmPeer.id !== user.id && activeDmFriend && activeDmFriend.close && activeDmFriend.close_back && activeDmFriend.online && (
                    <Button
                      size="sm"
                      variant="primary"
                      icon={<MonitorUp size={15} strokeWidth={1.8} />}
                      onClick={() => remote.request(activeDmFriend.id, activeDmFriend.username)}
                    >
                      {uiText("Ask to Remote Desktop")}
                    </Button>
                  )}
                </div>
              </header>
              <ErrorBoundary
                title={uiText("Unable to display direct messages")}
                description={uiText("An unexpected error occurred while rendering this conversation.")}
                resetKey={`dm:${dmPeer.id}`}
              >
                <DmView
                  peer={dmPeer}
                  selfId={user.id}
                  selfName={user.username}
                  avatarVersions={avatarVersions}
                  searchOpen={searchOpen}
                  onSetSearchOpen={setSearchOpen}
                  onOpenProfile={openProfileFor}
                />
              </ErrorBoundary>
            </>
          ) : (
            <>
            <header className="mobile-only mobile-section-head">
              <button type="button" className="ico-btn" aria-label={uiText("Menu")} onClick={() => setMobileNav(true)}><MenuIcon size={20} /></button>
              <b>{uiText("Friends")}</b>
            </header>
            <FriendsPanel
              data={friends}
              nodeId={activeNodeId}
              onJoinVoice={(room, watch) => {
                selectGuild(room.guild_id);
                setDestination({ guildId: room.guild_id, channelId: room.channel_id, watch });
              }}
              reload={loadFriends}
              onOpenDm={openDm}
              onOpenProfile={(f, anchor) => openProfileFor(f.id, f.username, anchor)}
              unreadDms={unreadDms}
            />
            </>
          )
        ) : guildView === "voice" && v.channel ? (
          <div className="voice-split">
            <VoiceView
              preview={showingPreview && previewKind && expandedTrack ? { kind: previewKind, track: expandedTrack } : undefined}
              onClosePreview={() => setPreviewKind(null)}
              onOpenMenu={() => setMobileNav(true)}
              voiceChannels={voiceChannels}
              presence={presence}
              members={members}
              myPerms={editableGuild ? myPerms : 0}
              chatOpen={voiceChatOpen}
              securityButton={v.e2eeActive && securityButton}
              onInvite={guild && v.channel.guild_id === guild.id && v.nodeId === activeNodeId
                ? () => setInviteTarget({ channel: v.channel! }) : undefined}
              chatUnread={(mentionChannels[v.channel.id] ?? 0) || (unreadChannels[v.channel.id] ?? 0)}
              onToggleChat={() => { setVoiceChatOpen(o => !o); setSearchOpen(false); setActiveThread(null); }}
              onModerate={moderateVoice}
              onOpenProfile={openProfileFor}
              onOpenSoundboard={() => setSoundboardOpen(true)}
              onOpenMusic={() => setBotAppsTab("player")}
              onOpenWhisper={() => setWhisperOpen(true)}
              pickingStream={streamPickerOpen}
              onOpenStreamPicker={() => setStreamPickerOpen(true)}
            />
            {voiceChatOpen && (
              <aside className="voice-chat-pane" aria-label={uiText("Voice channel text chat")}>
                <header className="voice-chat-head">
                  {activeNodeId && <NotificationMenu nodeId={activeNodeId} scope="channel" target={v.channel.id} />}
                  {v.e2eeActive && securityButton}
                  <div className="voice-chat-title">
                    <MessageSquare size={15} strokeWidth={1.9} />
                    <b>{v.channel.name}</b>
                    <span>{uiText("Text-in-Voice")}</span>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    data-tooltip={uiText("Close Voice Chat")}
                    aria-label={uiText("Close Voice Chat")}
                    onClick={() => { setVoiceChatOpen(false); setSearchOpen(false); setActiveThread(null); }}
                  >
                    ✕
                  </Button>
                </header>
                {activeThread?.channel_id === v.channel.id ? (
                  <ThreadPanel key={activeThread.id} members={members} thread={activeThread} nodeId={v.nodeId ?? undefined}
                    isEncrypted={v.e2eeActive} selfName={user.username} avatarVersions={avatarVersions}
                    guildEmojis={emojis} onClose={() => setActiveThread(null)} />
                ) : <ErrorBoundary
                  title={uiText("Unable to display voice chat")}
                  description={uiText("An unexpected error occurred while rendering this voice channel's chat.")}
                  resetKey={`voice-chat:${v.channel.id}`}
                >
                  <ChatView
                    channel={v.channel}
                    guildId={v.channel.guild_id}
                    nodeId={v.nodeId ?? activeNodeId ?? undefined}
                    isEncrypted={v.e2eeActive || Boolean(guild?.is_encrypted)}
                    onOpenSecurity={() => setDialog("security")}
                    selfId={user.id}
                    selfName={user.username}
                    canModerate={canManageMessages}
                    mentionUsers={members}
                    avatarVersions={avatarVersions}
                    guildEmojis={emojis}
                    guildStickers={stickers}
                    pinsOpen={false}
                    onClosePins={() => {}}
                    onOpenThread={setActiveThread}
                    searchOpen={searchOpen}
                    onSetSearchOpen={setSearchOpen}
                    onOpenProfile={openProfileFor}
                  />
                </ErrorBoundary>}
              </aside>
            )}
          </div>
        ) : textChannel ? (
          <>
            <header className="view-head">
              <div className="head-title">
                <button type="button" className="ico-btn mobile-only" aria-label={uiText("Menu")} onClick={() => setMobileNav(true)}>
                  <MenuIcon size={18} strokeWidth={1.8} />
                </button>
                {textChannel.kind === "voice" ? <Volume2 size={18} strokeWidth={1.8} /> : <Hash size={18} strokeWidth={1.8} />}
                <h2>{textChannel.name}</h2>
                {textChannel.kind === "voice" && (
                  <span className="slowmode-pill" data-tooltip={uiText("Text chat attached to this voice channel")}>
                    <MessageSquare size={12} strokeWidth={2} />
                    <span>{uiText("Voice Chat")}</span>
                  </span>
                )}
                {textChannel.slowmode_secs && textChannel.slowmode_secs > 0 ? (
                  <span className="slowmode-pill" data-tooltip={uiText("Channel slowmode is active")}>
                    <Clock size={12} strokeWidth={2} />
                    <span>
                      {uiText("Slowmode")}{" "}
                      {textChannel.slowmode_secs >= 3600
                        ? uiText("{0}h", { 0: Math.round(textChannel.slowmode_secs / 3600) })
                        : textChannel.slowmode_secs >= 60
                          ? uiText("{0}m", { 0: Math.round(textChannel.slowmode_secs / 60) })
                          : uiText("{0}s", { 0: textChannel.slowmode_secs })}
                    </span>
                  </span>
                ) : null}
              </div>
              <div className="head-actions">
                {activeNodeId && <NotificationMenu nodeId={activeNodeId} scope="channel" target={textChannel.id} />}
                {guild?.is_encrypted && securityButton}
                {textChannel.kind === "voice" && (
                  <Button
                    size="sm"
                    loading={joiningChannel === textChannel.id}
                    variant={v.channel?.id === textChannel.id && v.status !== "idle" ? "secondary" : "primary"}
                    icon={<Volume2 size={14} strokeWidth={1.8} />}
                    onClick={() =>
                      v.channel?.id === textChannel.id && v.status !== "idle"
                        ? setGuildView("voice")
                        : openVoice(textChannel)
                    }
                  >
                    {v.channel?.id === textChannel.id && v.status !== "idle" ? uiText("Open Voice Room") : uiText("Join Voice")}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant={pinsOpen ? "secondary" : "ghost"}
                  icon={<Pin size={15} strokeWidth={1.8} />}
                  data-tooltip={uiText("Pinned messages")}
                  aria-label={uiText("Pinned messages")}
                  onClick={() => setPinsOpen((o) => !o)}
                />
                <Button
                  size="sm"
                  variant={searchOpen ? "secondary" : "ghost"}
                  icon={<Search size={15} strokeWidth={1.8} />}
                  data-tooltip={uiText("Search messages (Ctrl+F)")}
                  aria-label={uiText("Search messages")}
                  onClick={() => setSearchOpen((o) => !o)}
                />
                {canListMembers && <Button
                  size="sm"
                  variant={showMembers ? "secondary" : "ghost"}
                  icon={<Users size={15} strokeWidth={1.8} />}
                  aria-label={uiText("Server members")}
                  aria-expanded={showMembers && !activeThread}
                  onClick={() => { setActiveThread(null); setShowMembers(activeThread ? true : !showMembers); }}
                >
                  {members.length}
                </Button>}
              </div>
            </header>
            <div className="guild-split">
              <ErrorBoundary
                title={uiText("Unable to display chat")}
                description={uiText("An unexpected error occurred while rendering this channel.")}
                resetKey={`channel:${textChannel.id}`}
              >
                <ChatView
                  channel={textChannel}
                  guildId={guild?.id}
                  nodeId={guild?._nodeId ?? activeNodeId ?? undefined}
                  isEncrypted={Boolean(guild?.is_encrypted)}
                  onOpenSecurity={() => setDialog("security")}
                  selfId={user.id}
                  selfName={user.username}
                  canModerate={canManageMessages}
                  mentionUsers={members}
                  avatarVersions={avatarVersions}
                  guildEmojis={emojis}
                  guildStickers={stickers}
                  pinsOpen={pinsOpen}
                  onClosePins={() => setPinsOpen(false)}
                  onOpenThread={setActiveThread}
                  searchOpen={searchOpen}
                  onSetSearchOpen={setSearchOpen}
                  onOpenProfile={openProfileFor}
                />
              </ErrorBoundary>
              {activeThread?.channel_id === textChannel.id ? (
                <ThreadPanel
                  members={members}
                  key={activeThread.id}
                  thread={activeThread}
                  nodeId={guild?._nodeId ?? activeNodeId ?? undefined}
                  isEncrypted={Boolean(guild?.is_encrypted)}
                  selfName={user.username}
                  avatarVersions={avatarVersions}
                  guildEmojis={emojis}
                  onClose={() => setActiveThread(null)}
                />
              ) : (
                canListMembers && showMembers && (
                  <aside className="members-pane" aria-label={uiText("Server members")}>
                    <button type="button" className="ui-close members-dismiss" aria-label={uiText("Close members")}
                      onClick={() => setShowMembers(false)}>✕</button>
                    {hoistedGroups.map((grp) => (
                      <div key={grp.id}>
                        <div className="sec-head">
                          <span style={{ color: grp.color }}>
                            {grp.icon ? `${grp.icon} ` : ""}{grp.name} — {grp.members.length}
                          </span>
                        </div>
                        {grp.members.map((m) => renderMember(m, true))}
                      </div>
                    ))}
                    {plainOnlineMembers.length > 0 && <div className="sec-head"><span>{uiText("Online —")} {plainOnlineMembers.length}</span></div>}
                    {plainOnlineMembers.map((m) => renderMember(m, false))}
                    {offlineMembers.length > 0 && <div className="sec-head"><span>{uiText("Offline —")} {offlineMembers.length}</span></div>}
                    {offlineMembers.map((m) => renderMember(m, false))}
                  </aside>
                )
              )}
            </div>
          </>
        ) : (
          <>
          <header className="mobile-only mobile-section-head">
            <button type="button" className="ico-btn" aria-label={uiText("Menu")} onClick={() => setMobileNav(true)}><MenuIcon size={20} /></button>
            <b>{guild?.name ?? "Tiscord"}</b>
          </header>
          <div className="empty-state">
            <TiscordLogo size={54} badge />
            <h3>{uiText("Welcome to Tiscord")}</h3>
            <p>{uiText("Create your own server, join a friend's server with an invite code, or chat with friends.")}</p>
            <div className="empty-actions">
              <Button variant="primary" icon={<Plus size={16} />} onClick={() => setDialog("guild")}>{uiText("Create or Join Server")}</Button>
              <Button icon={<Users size={16} />} onClick={() => { setSection("home"); setHomeTab("friends"); }}>{uiText("Open Friends")}</Button>
            </div>
          </div>
          </>
        )}
        </GuildAvatars.Provider>
        </MessageReferences>
        </LinkDirectory.Provider>
        </UploadLimit.Provider>
        </NotificationMessage.Provider>
      </main>

      {inviteTarget && guild && (allowInvite || inviteTarget.channel) && (
        <InviteDialog membersOnly={!allowInvite} guild={guild} channel={inviteTarget.channel} friends={sortedFriends} onClose={() => setInviteTarget(null)} />
      )}
      <GuildDialog
        inviteInput={inviteInput}
        open={dialog === "guild"}
        quota={instancePolicy?.quota ?? null}
        onOpenNodes={code => {
          if (code) setInviteInput(code);
          setDialog("nodes");
        }}
        onClose={() => { setDialog(null); setInviteInput(""); }}
        onDone={(g, targetNodeId, channelId) => {
          setDialog(null);
          setInviteInput("");
          if (targetNodeId && targetNodeId !== nodeManager.getActiveNodeId()) {
            nodeManager.setActiveNode(targetNodeId);
          }
          loadInstancePolicy();
          loadFriends();
          void loadGuilds().then(() => {
            selectGuild(g.id, targetNodeId);
            if (channelId) setDestination({ guildId: g.id, channelId });
          }).catch(e => toast(e.message, "error"));
        }}
      />
      <Suspense fallback={null}>
        {dialog === "nodes" && (
          <NodeManagerModal
            open
            onClose={() => setDialog(inviteInput ? "guild" : null)}
            hasKeyIdentity
            onKeyAuthNode={async (nid, preferredUsername, loginOnly) => {
              await e2eeManager.authenticateNodeWithKey(nid, preferredUsername, loginOnly);
            }}
            onNodesChanged={() => {
              void loadGuilds();
              loadFriends();
              loadInstancePolicy();
            }}
          />
        )}
        {dialog === "security" && (
          <E2eeSecurityModal
            key={`${activeNodeId}:${user.id}:${privateChat?.id ?? guild?.id ?? ""}`}
            open={dialog === "security"}
            onClose={() => setDialog(null)}
            nodeId={(privateChat ? activeNodeId : guild?._nodeId ?? activeNodeId) ?? ""}
            guild={privateChat ? null : guild}
            channel={privateChat ? null : guildView === "voice" && v.channel ? v.channel : textChannel}
            privateChat={privateChat}
            voiceEpoch={v.e2eeActive ? v.e2eeEpoch : null}
            allTextChannelIds={channels.flatMap((c) => c.kind === "voice" ? [c.id, "voice:" + c.id] : [c.id])}
            canManage={guild?.owner_id === user.id}
            selfUserId={user.id}
            voiceEpochCode={v.e2eeActive ? v.e2eeCode : null}
          />
        )}
      </Suspense>
      <ChannelDialog
        roles={roles}
        members={canListMembers ? members : []}
        selfId={user.id}
        supportsPrivate={!!activeNode?.capabilities.includes("channel-members-v1")}
        open={editableGuild && dialog === "channel"}
        guild={guild}
        categories={categories}
        defaultKind={channelDefaultKind}
        defaultCategoryId={channelDefaultCat}
        onClose={() => setDialog(null)}
        onDone={() => {
          setDialog(null);
          if (guild) void loadChannels(guild.id);
        }}
      />
      <Suspense fallback={null}>
        {editableGuild && dialog === "category" && (
          <CategoryDialog
            open
            guild={guild}
            onDone={() => {
              if (guild) void loadChannels(guild.id);
            }}
            onClose={() => setDialog(null)}
          />
        )}
        {(dialog === "settings" || dialog === "editProfile") && (
          <SettingsModal editProfile={dialog === "editProfile"} open
            onClose={() => setDialog(null)} user={user} onUserUpdate={onUserUpdate} onLogout={onLogout}
            onChangeServer={onChangeServer} onOpenSecurity={() => setDialog("security")} nodeId={activeNodeId} />
        )}
        {editableGuild && !!serverSettingsTab && (
          <ServerSettingsModal
            open
            initialTab={serverSettingsTab}
            guild={guild}
            selfId={user.id}
            voiceChannels={voiceChannels}
            members={members}
            roles={roles}
            emojis={emojis}
            stickers={stickers}
            sounds={sounds}
            myPerms={myPerms}
            canActOnMember={canActOn}
            onSetNickname={editNickname}
            onAssignRoles={(m) => setAssignRolesFor(m)}
            onTimeoutMember={(m, secs) => timeoutMember(m.id, m.username, secs)}
            onKickMember={(m) => {
              if (!guild) return;
              setConfirm({
                title: uiText("Kick {0}?", { 0: m.username }),
                description: uiText("They can rejoin later with an invite code."),
                confirmLabel: uiText("Kick"),
                destructive: true,
                run: async () => {
                  await api(`/guilds/${guild.id}/members/${m.id}`, "DELETE");
                  if (guild.is_encrypted) {
                    const nid = guild._nodeId ?? activeNodeId;
                    if (nid) void e2eeManager.rotateGuildPcs(nid, guild.id, channels.map((c) => c.id)).catch(() => {});
                  }
                  toast(uiText("Kicked {0}", { 0: m.username }));
                },
              });
            }}
            onBanMember={(m) => setBanTarget(m)}
            onReloadAll={() => {
              void loadGuilds();
              loadInstancePolicy();
              if (guild) void loadChannels(guild.id);
            }}
            onOpenE2ee={() => { setServerSettingsTab(null); setDialog("security"); }}
            onClose={() => setServerSettingsTab(null)}
          />
        )}
      </Suspense>
      <BanMemberModal
        target={banTarget}
        guild={guild}
        onDone={() => {
          setBanTarget(null);
          if (guild) {
            if (guild.is_encrypted) {
              const nid = guild._nodeId ?? activeNodeId;
              if (nid) void e2eeManager.rotateGuildPcs(nid, guild.id, textChannels.map((c) => c.id)).catch(() => {});
            }
            void loadChannels(guild.id);
          }
        }}
        onClose={() => setBanTarget(null)}
      />
      <Suspense fallback={null}>
        {editingChannel && editingChannel.guild_id === guild?.id && canManageChannels && (
          <ChannelSettingsModal
            channel={editingChannel}
            members={canListMembers && activeNode?.capabilities.includes("channel-members-v1") ? members : []}
            guild={guild}
            categories={categories}
            roles={roles}
            onSaved={() => {
              if (guild) void loadChannels(guild.id);
            }}
            onClose={() => setEditingChannel(null)}
          />
        )}
        {editableGuild && assignRolesFor && (
          <MemberRolesModal
            member={assignRolesFor}
            guild={guild}
            roles={roles}
            onDone={() => {
              if (guild) void loadChannels(guild.id);
            }}
            onClose={() => setAssignRolesFor(null)}
          />
        )}
      </Suspense>
      <StreamPickerModal
        changing={v.sharing}
        open={streamPickerOpen && v.status === "connected" && v.canSpeak}
        allowNative={voice.canShareDesktop()}
        onClose={() => setStreamPickerOpen(false)}
        onStart={(opts) => void voice.toggleShare(opts)}
      />
      <SoundboardModal
        open={soundboardOpen}
        guildId={guildId}
        sounds={sounds}
        canUse={canUseSoundboard}
        onClose={() => setSoundboardOpen(false)}
      />
      <Suspense fallback={null}>
        {guild && botAppsTab !== null && (
          <BotAppsPanel
            open
            initialTab={botAppsTab}
            guildId={guild.id}
            guildName={guild.name}
            isEncrypted={Boolean(guild.is_encrypted)}
            roles={roles}
            selfId={user.id}
            onClose={() => setBotAppsTab(null)}
          />
        )}
      </Suspense>
      <WhisperModal
        open={whisperOpen}
        guildId={guildId}
        selfId={user.id}
        members={members}
        voiceChannels={voiceChannels}
        onClose={() => setWhisperOpen(false)}
      />
      <Modal open={!!regionPicker} onClose={() => setRegionPicker(null)} title={uiText("Voice region")} size="sm">
        {regionPicker && <div className="region-picker">
          <p>{regionPicker.channel.name} · {regionPicker.policy.current
            ? uiText("Everyone joins the active region.")
            : uiText("Your choice applies to everyone until this call ends.")}</p>
          {!regionPicker.policy.options.some(o => o.available) && <p role="status">
            {regionPicker.policy.current ? uiText("This call is pinned to a region that is unavailable. Retry when it recovers.") : uiText("No permitted voice region is available right now.")}
          </p>}
          {regionPicker.policy.options.map(o => (
            <button type="button" className="region-option" key={o.id}
              disabled={!o.available}
              onClick={() => {
                setRegionPicker(null);
                if (regionPicker.node === (guild?._nodeId ?? nodeManager.getActiveNodeId()))
                  openVoice(regionPicker.channel, regionPicker.password, regionPicker.watch, o.id);
              }}>
              <span><b>{o.country && o.country + " · "}{o.region}</b> · {o.id === "default" ? uiText("Primary") : o.id}
                <small>{!o.available && o.reason ? o.reason : o.audio_only ? uiText("Microphone only · No camera or screen sharing · Extra traffic costs may apply") : uiText("Standard traffic · Camera and screen sharing supported")}</small>
              </span>
              <strong>{!o.available ? uiText("Unavailable") : regionPicker.policy.current ? uiText("Join") : uiText("Select")}</strong>
            </button>
          ))}
          <button type="button" className="region-option" onClick={() => {
            setRegionPicker(null);
            if (regionPicker.node === (guild?._nodeId ?? nodeManager.getActiveNodeId()))
              openVoice(regionPicker.channel, regionPicker.password, regionPicker.watch);
          }}>{uiText("Refresh regions")}</button>
        </div>}
      </Modal>
      <ChannelPasswordModal
        channel={pwChannel?.channel ?? null}
        onClose={() => setPwChannel(null)}
        onSubmit={(ch, pw) => openVoice(ch, pw, pwChannel?.watch)}
      />
      <PokeSendModal target={pokeTarget} onClose={() => setPokeTarget(null)} />
      {quickSwitcherOpen && <QuickSwitcher
        open={quickSwitcherOpen}
        onClose={() => setQuickSwitcherOpen(false)}
        items={[
          ...channels
            .filter((c) => c.kind === "text" || c.kind === "voice")
            .map((c): QuickSwitchItem => ({
              id: c.id,
              kind: c.kind === "voice" ? "voice" : "text",
              label: c.name,
              sublabel: guild?.name ?? uiText("Channel"),
              unread: unreadChannels[c.id] ?? 0,
              onSelect: () => {
                if (c.kind === "voice") openVoice(c);
                else openText(c);
              },
            })),
          ...guilds.map((g): QuickSwitchItem => ({
            id: g.id,
            kind: "guild",
            label: g.name,
            sublabel: uiText("Server"),
            onSelect: () => selectGuild(g.id, g._nodeId),
          })),
          ...friends.friends.map((f): QuickSwitchItem => ({
            id: f.id,
            kind: "dm",
            label: f.username,
            sublabel: uiText("Direct Message"),
            unread: unreadDms[f.id] ?? 0,
            onSelect: () => openDm(f),
          })),
          ...dmGroups.map((grp): QuickSwitchItem => ({
            id: grp.id,
            kind: "group",
            label: grp.name || grp.members.map((m) => m.username).join(", "),
            sublabel: uiText("Group DM · {0} members", { 0: grp.members.length }),
            unread: unreadGroups[grp.id] ?? 0,
            onSelect: () => openGroup(grp),
          })),
        ]}
      />}
      <PokeLayer
        onPokeBack={(uid, uname, gid) => setPokeTarget({ id: uid, username: uname, guildId: gid })}
        onOpenDm={(uid, uname, av) => openDm({ id: uid, username: uname, avatar_updated_at: av })}
      />
      <RenameDialog state={rename} onClose={() => setRename(null)} />
      <ConfirmDialog
        open={!!confirm}
        onClose={() => setConfirm(null)}
        title={confirm?.title ?? ""}
        description={confirm?.description}
        actions={
          confirm && (
            <>
              <Button variant="ghost" onClick={() => setConfirm(null)}>{uiText("Cancel")}</Button>
              <Button
                variant={confirm.destructive ? "danger" : "primary"}
                onClick={() => {
                  const fn = confirm.run;
                  setConfirm(null);
                  void fn().catch((e) => toast((e as Error).message, "error"));
                }}
              >
                {confirm.confirmLabel}
              </Button>
            </>
          )
        }
      />
      <MiniProfile
        profile={resolvedMiniProfile}
        onClose={() => setMiniProfile(null)}
        onMessage={() => {
          if (resolvedMiniProfile) openDm({ id: resolvedMiniProfile.id, username: resolvedMiniProfile.username, avatar_updated_at: resolvedMiniProfile.avatarUpdatedAt });
        }}
        onVoiceCall={() => {
          if (resolvedMiniProfile) void callEngine.start(resolvedMiniProfile.id, resolvedMiniProfile.username, resolvedMiniProfile.avatarUpdatedAt, false);
        }}
        onVideoCall={() => {
          if (resolvedMiniProfile) void callEngine.start(resolvedMiniProfile.id, resolvedMiniProfile.username, resolvedMiniProfile.avatarUpdatedAt, true);
        }}
        onRemote={() => {
          if (resolvedMiniProfile) void remote.request(resolvedMiniProfile.id, resolvedMiniProfile.username);
        }}
        onAddFriend={() => {
          if (!resolvedMiniProfile) return;
          void api<{ status: string }>("/friends", "POST", { username: resolvedMiniProfile.username })
            .then((r) => {
              toast(r.status === "accepted" ? uiText("You and {0} are now friends", { 0: resolvedMiniProfile.username }) : uiText("Friend request sent to {0}", { 0: resolvedMiniProfile.username }));
              loadFriends();
            })
            .catch((e) => toast((e as Error).message, "error"));
        }}
        onToggleClose={() => {
          if (!resolvedMiniProfile) return;
          void api(`/friends/${resolvedMiniProfile.id}/close`, "PUT", { close: !resolvedMiniProfile.isClose })
            .then(loadFriends)
            .catch((e) => toast((e as Error).message, "error"));
        }}
        onToggleServerMute={() => {
          if (!resolvedMiniProfile) return;
          moderateVoice(resolvedMiniProfile.id, { server_muted: !resolvedMiniProfile.serverMuted });
        }}
        onToggleServerDeafen={() => {
          if (!resolvedMiniProfile) return;
          moderateVoice(resolvedMiniProfile.id, { server_deafened: !resolvedMiniProfile.serverDeafened });
        }}
        onSetRoles={async (roleIds) => {
          if (!resolvedMiniProfile || !guild) return;
          try {
            await api(`/guilds/${guild.id}/members/${resolvedMiniProfile.id}/roles`, "PUT", { role_ids: roleIds });
            await loadChannels(guild.id);
          } catch (e) {
            toast((e as Error).message, "error");
          }
        }}
        onPoke={() => {
          if (!resolvedMiniProfile) return;
          setPokeTarget({ id: resolvedMiniProfile.id, username: resolvedMiniProfile.username, guildId });
        }}
        onChangePresence={changePresence}
        onUpdateStatus={updateCustomStatus}
        onOpenSettings={() => setDialog("editProfile")}
      />
      <CreateGroupDmModal
        open={dialog === "createGroup"}
        friends={sortedFriends}
        onClose={() => setDialog(null)}
        onCreated={(grp) => {
          setDialog(null);
          setDmGroups((prev) => (prev.some((x) => x.id === grp.id) ? prev : [grp, ...prev]));
          openGroup(grp);
        }}
      />
      <AddGroupMemberModal
        open={dialog === "addGroupMember"}
        group={activeGroup}
        friends={sortedFriends}
        onClose={() => setDialog(null)}
        onUpdated={(grp) => {
          setDialog(null);
          setDmGroups((prev) => prev.map((x) => (x.id === grp.id ? grp : x)));
        }}
      />
      {v.status === "connected" && !showingPreview && <SelfPreview camera={selfPeer?.camera} screen={selfPeer?.screen}
        viewers={selfPeer?.viewers.map(viewer => viewer.name) ?? []} cameraViewers={v.cameraViewers}
        onOpen={expandPreview}
        onSettings={(kind, anchor) => kind === "camera" ? setCamMenuAnchor(anchor) : setStreamMenuAnchor(anchor)}
        cameraBusy={v.cameraBusy} shareBusy={v.shareBusy}
        stopCamera={stopCamera} stopShare={stopShare} />}
      <CallLayer />
      <RemoteLayer />
    </div>
  );
}
