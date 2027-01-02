import { formatLocale } from "../lib/i18n";
import { Bell, Bot, Camera, Copy, Download, ExternalLink, Gamepad2, Heart, HelpCircle, Image as ImageIcon, Keyboard, KeyRound, Laptop, LogOut, Mic, Power, Monitor, Palette, Plus, RefreshCw, Server, ShieldCheck, Star, Trash2, User as UserIcon, Volume2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { activityLabel, activityTracker, formatElapsed, gameStates, useActivity } from "../lib/activity";
import { api, type BotAccount, gameIconUrl, type Guild, nodeApi, uploadAvatar, uploadUserBanner, type User, userBannerUrl } from "../lib/api";
import { type MessageDensity, readTheme, type ThemeFont, themePresets } from "../lib/appearance";
import { e2eeManager } from "../lib/crypto/e2eeManager";
import { type Locale, localeNames, setLocale, t, useLocale } from "../lib/i18n";
import { nodeManager, useNodes } from "../lib/nodes";
import { disablePush, enablePush, installWebApp, isInstalled, pushEnabled, supportsPush } from "../lib/pwa";
import { getServer, isDesktop, tauri } from "../lib/session";
import { openValidatedLink } from "../lib/links";
import { alertLabels, defaultDesktopAlerts, type AlertKind, type AudioEffectMode, type CameraBackgroundMode, type CameraQuality, type NoiseMode, type ThemeMode, updateSettings, useSettings } from "../lib/settings";
import { CAMERA_PRESETS, CameraPipeline, cameraConfigFromSettings, classifyCameraError } from "../lib/camera";
import { previewAlert, requestNotificationPermission, showNotification } from "../lib/sound";
import { startMicTest } from "../lib/micTest";
import { toast } from "../lib/toast";
import { formatWebRtcDiagnostics, getBrowserFallbackUrl, getWebRtcDiagnostics } from "../lib/webrtc";
import { setStreamerModeEnabled, useStreamerMode } from "../lib/streamerMode";
import { desktopUpdater, useUpdater } from "../lib/updater";
import { HybridSetup } from "./Hybrid";
import { KeybindSettings } from "./KeybindSettings";
import { Avatar } from "./Avatar";
import { AvatarCropModal } from "./AvatarCropModal";
import { ActionButton, Button, ConfirmDialog, Input, Modal, Progress, Segmented, Select, Slider, Spinner, Switch } from "./ui";

function useDevices(open: boolean) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    if (!open) return;
    const load = () => navigator.mediaDevices?.enumerateDevices().then(setDevices).catch(() => {});
    load();
    navigator.mediaDevices?.addEventListener("devicechange", load);
    return () => navigator.mediaDevices?.removeEventListener("devicechange", load);
  }, [open]);
  const items = (kind: MediaDeviceKind, fallback: string) => {
    const list = devices.filter((d) => d.kind === kind && d.deviceId !== "default" && d.deviceId !== "communications");
    return [{ value: "default", label: t("System default") }, ...list.map((d, i) => ({ value: d.deviceId, label: d.label || `${fallback} ${i + 1}` }))];
  };
  return {
    inputs: items("audioinput", t("Microphone")),
    outputs: items("audiooutput", t("Speakers")),
    cameras: items("videoinput", t("Camera")),
  };
}

function openHelpUrl(kind: "donate" | "github" | "issues", url: string) {
  const bridge = isDesktop ? tauri() : null;
  if (bridge) {
    void bridge.core.invoke("open_help_link", { kind }).catch(() => {
      openValidatedLink(url);
    });
  } else {
    openValidatedLink(url);
  }
}

function MicMeter() {
  const [testing, setTesting] = useState(false);
  const [level, setLevel] = useState(0);
  const [err, setErr] = useState("");
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  function toggle() {
    setErr("");
    setLevel(0);
    if (stop.current) {
      stop.current();
      stop.current = null;
      setTesting(false);
      return;
    }
    setTesting(true);
    stop.current = startMicTest(setLevel, message => {
      stop.current = null;
      setTesting(false);
      setLevel(0);
      setErr(message);
    });
  }

  return (
    <div className="mic-test">
      <Button size="sm" variant={testing ? "primary" : "secondary"} onClick={toggle}>
        {testing ? t("Stop test") : t("Test mic")}
      </Button>
      <Progress aria-label={t("Processed microphone level")} value={Math.round(level * 100)} max={100} />
      {err && <small role="alert" className="err-msg">{t(err)}</small>}
    </div>
  );
}

function SettingRow({ title, hint, value, children }: { title: string; hint?: string; value?: string; children: React.ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-head">
        <div>
          <div className="set-title">{title}</div>
          {hint && <div className="set-hint">{hint}</div>}
        </div>
        {value && <span className="set-val">{value}</span>}
      </div>
      <div className="set-ctl">{children}</div>
    </div>
  );
}

function ToggleRow({ title, hint, checked, onChange, disabled }: { title: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div className="set-toggle">
      <div>
        <div className="set-title">{title}</div>
        {hint && <div className="set-hint">{hint}</div>}
      </div>
      <Switch aria-label={title} checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </div>
  );
}

function DirectContactSetting({ nodeId }: { nodeId: string }) {
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void nodeApi<{ allow_guild_non_friend_dms: boolean }>(nodeId, "/me/privacy")
      .then(data => { if (live) setAllowed(data.allow_guild_non_friend_dms); })
      .catch(err => { if (live) toast(String(err), "error"); });
    return () => { live = false; };
  }, [nodeId]);
  return (
    <ToggleRow
      title={t("Messages and calls from server members")}
      hint={t("Allow people who share a server with you to contact you without a friend request.")}
      checked={!!allowed}
      disabled={allowed === null || busy}
      onChange={value => {
        setBusy(true);
        void nodeApi(nodeId, "/me/privacy", "PUT", { allow_guild_non_friend_dms: value })
          .then(() => setAllowed(value))
          .catch(err => toast(String(err), "error"))
          .finally(() => setBusy(false));
      }}
    />
  );
}

export function SettingsModal({
  editProfile,
  open,
  onClose,
  user,
  onUserUpdate,
  onLogout,
  onChangeServer,
  onOpenSecurity,
  nodeId,
}: {
  editProfile: boolean;
  open: boolean;
  onClose: () => void;
  user: User;
  onUserUpdate: (patch: Partial<User>) => void;
  onLogout: () => void;
  onChangeServer: () => void;
  onOpenSecurity: () => void;
  nodeId: string | null;
}) {
  const s = useSettings();
  const locale = useLocale();
  const streamerActive = useStreamerMode();
  const act = useActivity();
  const upd = useUpdater();
  const { nodes, activeNodeId } = useNodes();
  const activeNode = nodes.find(n => n.id === activeNodeId) ?? null;
  const [devWarning, setDevWarning] = useState(false);
  useEffect(() => { if (!open) setDevWarning(false); }, [open]);
  function setDevUpdates(enabled: boolean) {
    updateSettings({ updateIncludePrerelease: enabled });
    desktopUpdater.resetChannel();
    setDevWarning(false);
    void desktopUpdater.check(true);
  }
  const [settingsTab, setTab] = useState<"account" | "devices" | "server" | "password" | "startup" | "appearance" | "notifications" | "activity" | "voice" | "keybinds" | "remote" | "bots" | "updates" | "help">("account");

  const tab = editProfile ? "account" : settingsTab;

  // Developer Bots state
  const [bots, setBots] = useState<BotAccount[]>([]);
  const [myGuilds, setMyGuilds] = useState<Guild[]>([]);
  const [newBotName, setNewBotName] = useState("");
  const [newBotBio, setNewBotBio] = useState("");
  const [latestBotToken, setLatestBotToken] = useState<{ botName: string; token: string } | null>(null);
  const [inviteGuildByBot, setInviteGuildByBot] = useState<Record<string, string>>({});
  const [botBusy, setBotBusy] = useState(false);
  const [statusDraft, setStatusDraft] = useState(user.status_text ?? "");
  const [savingStatus, setSavingStatus] = useState(false);
  const [bioDraft, setBioDraft] = useState(user.bio ?? "");
  const [savingBio, setSavingBio] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [cropTarget, setCropTarget] = useState<"avatar" | "banner">("avatar");
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const avatarFileRef = useRef<HTMLInputElement>(null);
  const bannerFileRef = useRef<HTMLInputElement>(null);
  const { inputs, outputs, cameras } = useDevices(open && tab === "voice");

  useEffect(() => {
    if (open) setStatusDraft(user.status_text ?? "");
  }, [open, user.status_text]);
  useEffect(() => {
    if (open) setBioDraft(user.bio ?? "");
  }, [open, user.bio]);

  useEffect(() => {
    if (!open || tab !== "bots") return;
    api<BotAccount[]>("/bots").then(setBots).catch(() => setBots([]));
    api<Guild[]>("/guilds")
      .then((gs) => setMyGuilds(gs.filter((g) => !g.is_encrypted)))
      .catch(() => setMyGuilds([]));
  }, [open, tab]);

  async function createBotAccount() {
    if (!newBotName.trim() || botBusy) return;
    setBotBusy(true);
    try {
      const res = await api<{ bot: BotAccount; token: string }>("/bots", "POST", {
        username: newBotName.trim(),
        bio: newBotBio.trim() || undefined,
      });
      setBots((prev) => [res.bot, ...prev]);
      setLatestBotToken({ botName: res.bot.username, token: res.token });
      setNewBotName("");
      setNewBotBio("");
      toast(t("Created bot @{0}", { 0: res.bot.username }));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBotBusy(false);
    }
  }

  async function rotateBotToken(bot: BotAccount) {
    if (botBusy) return;
    setBotBusy(true);
    try {
      const res = await api<{ token: string }>(`/bots/${bot.id}/regenerate-token`, "POST", {});
      setLatestBotToken({ botName: bot.username, token: res.token });
      toast(t("Regenerated token for @{0}", { 0: bot.username }));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBotBusy(false);
    }
  }

  async function removeBot(bot: BotAccount) {
    if (botBusy) return;
    setBotBusy(true);
    try {
      await api(`/bots/${bot.id}`, "DELETE");
      setBots((prev) => prev.filter((b) => b.id !== bot.id));
      toast(t("Deleted bot @{0}", { 0: bot.username }));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBotBusy(false);
    }
  }

  async function addBotToGuild(bot: BotAccount) {
    const gid = inviteGuildByBot[bot.id] ?? myGuilds[0]?.id;
    if (!gid || botBusy) return;
    setBotBusy(true);
    try {
      await api(`/bots/${bot.id}/invite`, "POST", { guild_id: gid });
      toast(t("Added @{0} to server", { 0: bot.username }));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBotBusy(false);
    }
  }

  async function saveStatus(nextText: string) {
    setSavingStatus(true);
    try {
      const res = await api<User>("/me", "PATCH", { status_text: nextText.trim() });
      setStatusDraft(res.status_text ?? "");
      onUserUpdate({ status_text: res.status_text ?? null });
      toast(res.status_text ? t("Status updated") : t("Status cleared"));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setSavingStatus(false);
    }
  }

  async function saveBio(nextBio: string) {
    setSavingBio(true);
    try {
      const res = await api<User>("/me", "PATCH", { bio: nextBio.trim() });
      setBioDraft(res.bio ?? "");
      onUserUpdate({ bio: res.bio ?? null });
      toast(res.bio ? t("About Me updated") : t("About Me cleared"));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setSavingBio(false);
    }
  }

  function handleMediaPick(target: "avatar" | "banner", file: File | undefined | null) {
    if (!file) return;
    if (avatarFileRef.current) avatarFileRef.current.value = "";
    if (bannerFileRef.current) bannerFileRef.current.value = "";
    if (!file.type.startsWith("image/")) {
      toast(t("Please select an image file"), "error");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast(t("Source image exceeds the 10 MB limit"), "error");
      return;
    }
    setCropTarget(target);
    setCropFile(file);
  }

  async function uploadCroppedMedia(cropped: File) {
    setUploadingMedia(true);
    try {
      if (cropTarget === "banner") {
        const res = await uploadUserBanner(cropped);
        onUserUpdate({ banner_updated_at: res.banner_updated_at });
        setCropFile(null);
        toast(t("Profile banner updated"));
      } else {
        const res = await uploadAvatar(cropped);
        onUserUpdate({ avatar_updated_at: res.avatar_updated_at });
        setCropFile(null);
        toast(t("Avatar updated"));
      }
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setUploadingMedia(false);
    }
  }

  async function removeAvatar() {
    setUploadingMedia(true);
    try {
      await api("/me/avatar", "DELETE");
      onUserUpdate({ avatar_updated_at: null });
      toast(t("Avatar removed"));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setUploadingMedia(false);
    }
  }

  async function removeBanner() {
    setUploadingMedia(true);
    try {
      await api("/me/banner", "DELETE");
      onUserUpdate({ banner_updated_at: null });
      toast(t("Profile banner removed"));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setUploadingMedia(false);
    }
  }


  return (
    <Modal open={open} onClose={onClose} title={editProfile ? t("settings.editProfileTitle", undefined, locale) : t("settings.title", undefined, locale)} size={editProfile ? "md" : "lg"}>
      <div className={editProfile ? "profile-layout" : "set-layout"}>
        {!editProfile && <nav className="set-nav" aria-label={t("Settings categories")}>
          <button type="button" className={"set-nav-item" + (tab === "account" ? " active" : "")} onClick={() => setTab("account")}>
            <UserIcon size={16} strokeWidth={1.8} /> {t("settings.tab.account", undefined, locale)}
          </button>
          <button type="button" className={"set-nav-item" + (tab === "devices" ? " active" : "")} onClick={() => setTab("devices")}>
            <Laptop size={16} strokeWidth={1.8} /> {t("settings.tab.devices", undefined, locale)}
          </button>
          <button type="button" className={"set-nav-item" + (tab === "password" ? " active" : "")} onClick={() => setTab("password")}>
            <KeyRound size={16} strokeWidth={1.8} /> {t("settings.tab.password", undefined, locale)}
          </button>
          {isDesktop && <button type="button" className={"set-nav-item" + (tab === "startup" ? " active" : "")} onClick={() => setTab("startup")}>
            <Power size={16} strokeWidth={1.8} /> {t("settings.tab.startup", undefined, locale)}
          </button>}
          <button type="button" className={"set-nav-item" + (tab === "appearance" ? " active" : "")} onClick={() => setTab("appearance")}>
            <Palette size={16} strokeWidth={1.8} /> {t("settings.tab.appearance", undefined, locale)}
          </button>
          <button type="button" className={"set-nav-item" + (tab === "notifications" ? " active" : "")} onClick={() => setTab("notifications")}>
            <Bell size={16} strokeWidth={1.8} /> {t("settings.tab.notifications", undefined, locale)}
          </button>
          <button type="button" className={"set-nav-item" + (tab === "activity" ? " active" : "")} onClick={() => setTab("activity")}>
            <Gamepad2 size={16} strokeWidth={1.8} /> {t("settings.tab.activity", undefined, locale)}
          </button>
          <button type="button" className={"set-nav-item" + (tab === "voice" ? " active" : "")} onClick={() => setTab("voice")}>
            <Mic size={16} strokeWidth={1.8} /> {t("settings.tab.voice", undefined, locale)}
          </button>
          <button type="button" className={"set-nav-item" + (tab === "keybinds" ? " active" : "")} onClick={() => setTab("keybinds")}>
            <Keyboard size={16} strokeWidth={1.8} /> {t("settings.tab.keybinds", undefined, locale)}
          </button>
          <button type="button" className={"set-nav-item" + (tab === "remote" ? " active" : "")} onClick={() => setTab("remote")}>
            <Monitor size={16} strokeWidth={1.8} /> {t("settings.tab.remote", undefined, locale)}
          </button>
          <button type="button" className={"set-nav-item" + (tab === "bots" ? " active" : "")} onClick={() => setTab("bots")}>
            <Bot size={16} strokeWidth={1.8} /> {t("settings.tab.bots", undefined, locale)}
          </button>
          {isDesktop && (
            <button type="button" className={"set-nav-item" + (tab === "updates" ? " active" : "")} onClick={() => setTab("updates")}>
              <Download size={16} strokeWidth={1.8} /> {t("settings.tab.updates", undefined, locale)}
            </button>
          )}
          <button type="button" className={"set-nav-item" + (tab === "help" ? " active" : "")} onClick={() => setTab("help")}>
            <HelpCircle size={16} strokeWidth={1.8} /> {t("settings.tab.help", undefined, locale)}
          </button>
          <div className="set-nav-sep" />
          {isDesktop && <button type="button" className={"set-nav-item" + (tab === "server" ? " active" : "")} onClick={() => setTab("server")}>
            <Server size={16} strokeWidth={1.8} /> {t("settings.tab.server", undefined, locale)}
          </button>}
          <button type="button" className="set-nav-item danger" onClick={onLogout}>
            <LogOut size={16} strokeWidth={1.8} /> {t("auth.logout", undefined, locale)}
          </button>
        </nav>}

        <div className="set-pane" key={editProfile ? "profile" : tab}>
          {tab === "account" && (
            <div className="set-section">
              <div className="profile-banner-card">
                <div
                  className={"profile-banner-preview" + (user.banner_updated_at ? " has-img" : "")}
                  style={
                    user.banner_updated_at
                      ? { backgroundImage: `url(${userBannerUrl(user.id, user.banner_updated_at)})` }
                      : undefined
                  }
                >
                  <input
                    ref={bannerFileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/gif,image/webp"
                    hidden
                    onChange={(e) => handleMediaPick("banner", e.target.files?.[0])}
                  />
                  <div className="profile-banner-btns">
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={uploadingMedia}
                      icon={<ImageIcon size={13} strokeWidth={1.8} />}
                      onClick={() => bannerFileRef.current?.click()}
                    >
                      {user.banner_updated_at ? t("Change Banner") : t("Upload Banner")}
                    </Button>
                    {user.banner_updated_at && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={uploadingMedia}
                        icon={<Trash2 size={13} strokeWidth={1.8} />}
                        aria-label={t("Remove profile banner")}
                        data-tooltip={t("Remove profile banner")}
                        onClick={() => removeBanner()}
                      />
                    )}
                  </div>
                </div>
                <div className="profile-card">
                  <Avatar name={user.username} userId={user.id} avatarUpdatedAt={user.avatar_updated_at} guildAvatarKey={null} size={56} />
                  <div>
                    <h4>{user.username}</h4>
                    <small>{user.status_text || t("Connected to {0}", { 0: getServer().replace(/^https?:\/\//, "") })}</small>
                  </div>
                  <div className="profile-avatar-actions">
                    <input
                      ref={avatarFileRef}
                      type="file"
                      accept="image/png,image/jpeg,image/gif,image/webp"
                      hidden
                      onChange={(e) => handleMediaPick("avatar", e.target.files?.[0])}
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={uploadingMedia}
                      icon={<Camera size={14} strokeWidth={1.8} />}
                      onClick={() => avatarFileRef.current?.click()}
                    >
                      {t("Avatar")}
                    </Button>
                    {user.avatar_updated_at && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={uploadingMedia}
                        icon={<Trash2 size={14} strokeWidth={1.8} />}
                        aria-label={t("Remove avatar")}
                        data-tooltip={t("Remove avatar")}
                        onClick={() => removeAvatar()}
                      />
                    )}
                  </div>
                </div>
              </div>

              <SettingRow title={t("Custom status")} hint={t("Shown to your friends and server members (up to 100 characters).")}>
                <form className="status-form" onSubmit={(e) => { e.preventDefault(); void saveStatus(statusDraft); }}>
                  <Input
                    aria-label={t("Custom status")}
                    placeholder={t("What are you up to?")}
                    maxLength={100}
                    disabled={savingStatus}
                    value={statusDraft}
                    onValueChange={setStatusDraft}
                  />
                  <Button type="submit" size="md" variant="primary" loading={savingStatus}>
                    {t("Save")}
                  </Button>
                  {user.status_text && (
                    <Button type="button" size="md" variant="ghost" disabled={savingStatus} onClick={() => saveStatus("")}>
                      {t("Clear")}
                    </Button>
                  )}
                </form>
              </SettingRow>

              <SettingRow title={t("About Me (Bio)")} hint={t("Displayed on your Mini Profile card (up to 300 characters).")}>
                <form className="bio-form" onSubmit={(e) => { e.preventDefault(); void saveBio(bioDraft); }}>
                  <textarea
                    className="ui-textarea"
                    aria-label={t("About Me")}
                    placeholder={t("Tell people about yourself, favorite games, links…")}
                    maxLength={300}
                    rows={3}
                    disabled={savingBio}
                    value={bioDraft}
                    onChange={(e) => setBioDraft(e.target.value)}
                  />
                  <div className="bio-form-actions">
                    <small className="set-hint">{bioDraft.length}/300</small>
                    <div>
                      {user.bio && (
                        <Button type="button" size="sm" variant="ghost" disabled={savingBio} onClick={() => saveBio("")}>
                          {t("Clear")}
                        </Button>
                      )}
                      <Button type="submit" size="sm" variant="primary" loading={savingBio}>
                        {t("Save Bio")}
                      </Button>
                    </div>
                  </div>
                </form>
              </SettingRow>
              {open && !editProfile && nodeId && <DirectContactSetting nodeId={nodeId} key={nodeId + user.id} />}
              {!editProfile && <div className="settings-inline">
                <Button variant="secondary" onClick={onOpenSecurity}>{t("Encryption keys & identity backup")}</Button>
                <Button variant="secondary" onClick={() => setTab("password")}>{t("Password & recovery")}</Button>
                <Button variant="secondary" onClick={() => setTab("devices")}>{t("Devices")}</Button>
              </div>}
            </div>
          )}

          {open && tab === "devices" && (
            <div className="set-section">
              <SettingRow
                title={t("This device")}
                hint={t("Your private device key stays on this device. Regional outage grants and revocations are managed in the installation admin panel.")}
              >
                {activeNode && activeNode.token && activeNode.user && activeNode.serverNodeId &&
                activeNode.capabilities.includes("hybrid-discovery-v1") ? (
                  <HybridSetup node={activeNode} />
                ) : (
                  <p className="set-hint">
                    {t("Automatic regional outage switching is not enabled on this installation.")}
                  </p>
                )}
              </SettingRow>
            </div>
          )}

          {open && tab === "password" && <PasswordSettings key={user.id} nodeId={nodeId} onLogout={onLogout} />}
          {isDesktop && tab === "server" && <div className="set-section">
            <SettingRow title={t("Connected server")} hint={t("Changing servers signs you out and opens the server address screen.")}>
              <strong style={{overflowWrap: "anywhere"}}>{getServer()}</strong>
              <div><Button variant="primary" icon={<Server size={15} />} onClick={onChangeServer}>{t("Sign out and change server")}</Button></div>
            </SettingRow>
          </div>}
          {open && isDesktop && tab === "startup" && <StartupSettings />}
          {tab === "appearance" && (
            <AppearanceSettings />
          )}

          {tab === "notifications" && (
            <div className="set-section">
              <ToggleRow
                title={t("Streamer Mode")}
                hint={t("Mutes local alerts and masks invite codes in server settings and chat text. Does not disable web push.")}
                checked={streamerActive}
                onChange={(v) => setStreamerModeEnabled(v)}
              />
              <ToggleRow
                title={t("Auto-enable Streamer Mode while screen sharing")}
                hint={t("Automatically activates Streamer Mode when sharing your screen and restores prior preferences afterward.")}
                checked={s.streamerModeAuto}
                onChange={(v) => updateSettings({ streamerModeAuto: v })}
              />
              {!isDesktop && <WebAppSettings key={`${nodeId}:${user.id}`} nodeId={nodeId} userId={user.id} />}
              <p className="set-hint">{t("Use the bell in a server, channel, or conversation to save its notification settings to your account.")}</p>
              <ToggleRow
                title={t("Notification sounds")}
                hint={t("Do Not Disturb silences automatic sounds and desktop alerts.")}
                checked={s.soundsEnabled}
                onChange={(v) => updateSettings({ soundsEnabled: v })}
              />
              {s.soundsEnabled && <SettingRow title={t("Alert volume")} value={s.alertVolume + "%"}>
                <Slider aria-label={t("Alert volume")} min={0} max={100} value={s.alertVolume} onValueChange={alertVolume => updateSettings({ alertVolume })} />
                <div className="alert-previews">
                  {(["dm", "join", "leave", "mute", "deafen", "stream", "accept", "decline", "cancel", "missed", "end", "pause", "resume"] as const).map(kind =>
                    <Button key={kind} size="sm" variant="secondary" disabled={!s.alertVolume}
                      icon={<Volume2 size={14} />} onClick={() => previewAlert(kind)}>
                      {{dm: t("Message"), join: t("Join"), leave: t("Leave"), mute: t("Mute"), deafen: t("Deafen"), stream: t("Stream"),
                        accept: t("Accept"), decline: t("Decline"), cancel: t("Cancel call"), missed: t("Missed call"),
                        end: t("Hang up"), pause: t("Pause stream"), resume: t("Resume stream")}[kind]}
                    </Button>)}
                </div>
              </SettingRow>}
              <ToggleRow
                title={t("Desktop notifications")}
                hint={t("Show system alerts when Tiscord is in the background.")}
                checked={s.desktopNotifications}
                onChange={async (v) => {
                  if (!v) {
                    updateSettings({ desktopNotifications: false });
                    return;
                  }
                  const ok = await requestNotificationPermission();
                  if (ok) {
                    updateSettings({ desktopNotifications: true });
                    toast(t("Desktop notifications enabled"));
                  } else {
                    toast(t("Notification permission was blocked by the browser/OS"), "error");
                  }
                }}
              />
              {s.desktopNotifications && <ToggleRow title={t("Hide notification previews")}
                hint={t("Keep names and message contents out of system alerts.")}
                checked={s.hidePreviews} onChange={hidePreviews => updateSettings({ hidePreviews })} />}
              {s.desktopNotifications && <div>
                <Button size="sm" variant="secondary" onClick={() => {
                  void showNotification("Tiscord", t("Desktop notifications are working.")).catch(() =>
                    toast(t("Could not send notification. Check system permissions."), "error"));
                }}>{t("Send test notification")}</Button>
              </div>}
              <div className="alert-list">
                <div className="alert-row alert-header"><span>{t("Event")}</span><span>{t("Sound")}</span><span>{t("Desktop")}</span></div>
                {(Object.keys(alertLabels) as AlertKind[]).map(kind => (
                  <div className="alert-row" key={kind}>
                    <span>{t(alertLabels[kind])}</span>
                    <Switch aria-label={t(alertLabels[kind]) + t(" sound")} disabled={!s.soundsEnabled}
                      checked={s.soundAlerts[kind] !== false}
                      onCheckedChange={v => updateSettings({soundAlerts: {...s.soundAlerts, [kind]: v}})} />
                    {kind === "connection" || kind === "mute" ? <span aria-label={t("Unavailable")}>—</span> :
                      <Switch aria-label={t(alertLabels[kind]) + t(" desktop notification")} disabled={!s.desktopNotifications}
                        checked={s.desktopAlerts[kind] ?? defaultDesktopAlerts[kind] ?? true}
                        onCheckedChange={v => updateSettings({desktopAlerts: {...s.desktopAlerts, [kind]: v}})} />}
                  </div>
                ))}
              </div>
              <div><Button variant="ghost" size="sm" onClick={() => updateSettings({
                soundAlerts: {}, desktopAlerts: defaultDesktopAlerts, alertVolume: 100,
              })}>{t("Reset events and volume")}</Button></div>
            </div>
          )}

          {(editProfile || tab === "activity") && (
            <div className="set-section">
              {editProfile && <h3>{t("Game Activity")}</h3>}
              <ToggleRow
                title={t("Share running game activity")}
                hint={
                  isDesktop
                    ? t("Automatically detects popular PC games using the server's game catalog and displays what you're playing.")
                    : t("Automatic process detection runs in the Tiscord desktop app; on the web you can select a game manually below.")
                }
                checked={s.gameDetectionEnabled}
                onChange={(v) => updateSettings({ gameDetectionEnabled: v })}
              />
              <ToggleRow
                title={t("Share activity details")}
                hint={t("Show game status or the language open in VS Code. Windows checks supported foreground windows locally. File names and window titles stay on this device.")}
                checked={s.gameDetectionEnabled && s.shareActivityDetails}
                disabled={!s.gameDetectionEnabled}
                onChange={(v) => updateSettings({ shareActivityDetails: v })}
              />
              {s.shareActivityDetails && act.current && act.current.game_id !== "vscode" && (
                <SettingRow title={t("Game status")} hint={t("If detection is unavailable, choose a status for this session. It resets when the game changes.")}>
                  <Select aria-label={t("Game status")} value={act.override ?? ""}
                    items={[{ value: "", label: t("Automatic") }, ...gameStates.map(value => ({ value, label: t(value) }))]}
                    onValueChange={state => activityTracker.setGameState(state)} />
                </SettingRow>
              )}

              <div className="act-preview-box">
                {act.current ? (
                  <div className="mp-act-row">
                    <img className="mp-game-ico" src={gameIconUrl(act.current.game_id)} alt="" />
                    <div className="mp-act-meta">
                      <b>{activityLabel(act.current)}</b>
                      <small>{act.detected ? t("Detected automatically") : t("Selected manually")} · {formatElapsed(act.current.started_at)} {t("elapsed")}</small>
                    </div>
                  </div>
                ) : (
                  <div className="act-none">
                    <Gamepad2 size={18} strokeWidth={1.7} />
                    <span>{t("No game currently active")}</span>
                  </div>
                )}
              </div>

              <SettingRow
                title={t("Manual game override")}
                hint={s.gameDetectionEnabled ? t("Used when no game is auto-detected.") : t("Activity sharing is off. Your selection stays private.")}
              >
                <Select
                  aria-label={t("Manual game activity")}
                  value={s.manualGameId ?? ""}
                  items={[
                    { value: "", label: t("None (auto-detect only)") },
                    ...act.catalog.map((g) => ({ value: g.id, label: `${g.name} (${g.category})` })),
                  ]}
                  onValueChange={(v) => updateSettings({ manualGameId: v || null })}
                />
              </SettingRow>
            </div>
          )}

          {tab === "keybinds" && <KeybindSettings />}
          {tab === "voice" && (
            <div className="set-section">
              <div className="set-grid-2">
                <SettingRow title={t("Input device")}>
                  <Select aria-label={t("Input device")} items={inputs} value={s.inputDeviceId} onValueChange={(v) => updateSettings({ inputDeviceId: v })} />
                </SettingRow>
                <SettingRow title={t("Output device")}>
                  <Select aria-label={t("Output device")} items={outputs} value={s.outputDeviceId} onValueChange={(v) => updateSettings({ outputDeviceId: v })} />
                </SettingRow>
              </div>
              <SettingRow title={t("Input volume")} value={`${s.inputVolume}%`}>
                <Slider aria-label={t("Input volume")} min={0} max={200} value={s.inputVolume} onValueChange={(v) => updateSettings({ inputVolume: v })} />
              </SettingRow>
              <SettingRow title={t("Output volume")} value={`${s.outputVolume}%`}>
                <Slider aria-label={t("Output volume")} min={0} max={100} value={s.outputVolume} onValueChange={(v) => updateSettings({ outputVolume: v })} />
              </SettingRow>
              <SettingRow title={t("Microphone test")} hint={t("Hear your processed voice locally. Calls are muted and deafened during the test. Use headphones to avoid feedback.")}>
                <MicMeter />
              </SettingRow>
              <div className="mic-effects">
                <SettingRow title={t("Noise suppression")} hint={t("Reduces keyboard clicks and fan noise. Recommended: RNNoise.")}>
                  <Segmented
                    block
                    aria-label={t("Noise suppression")}
                    items={[
                      { value: "off", label: t("Off") },
                      { value: "standard", label: t("Built-in") },
                      { value: "strong", label: "RNNoise" },
                      { value: "sonora", label: "Sonora" },
                    ]}
                    value={s.noiseSuppression}
                    onValueChange={(v) => updateSettings({ noiseSuppression: v as NoiseMode })}
                  />
                </SettingRow>
                <SettingRow title={t("Echo cancellation")} hint={t("Reduces echo when you use speakers. Recommended: Built-in.")}>
                  <Segmented
                    block
                    aria-label={t("Echo cancellation")}
                    items={[
                      { value: "off", label: t("Off") },
                      { value: "built-in", label: t("Built-in") },
                      { value: "sonora", label: "Sonora (AEC3)" },
                    ]}
                    value={s.echoCancellation}
                    onValueChange={(v) => updateSettings({ echoCancellation: v as AudioEffectMode })}
                  />
                </SettingRow>
                <SettingRow title={t("Automatic gain control")} hint={t("Keeps your voice at a steady volume. Recommended: Sonora (AGC2).")}>
                  <Segmented
                    block
                    aria-label={t("Automatic gain control")}
                    items={[
                      { value: "off", label: t("Off") },
                      { value: "built-in", label: t("Built-in") },
                      { value: "sonora", label: "Sonora (AGC2)" },
                    ]}
                    value={s.autoGainControl}
                    onValueChange={(v) => updateSettings({ autoGainControl: v as AudioEffectMode })}
                  />
                </SettingRow>
              </div>
              <SettingRow title={t("Voice gate sensitivity")} hint={s.sensitivity === 0 ? t("Off — mic stays open") : t("Mic opens only above this threshold")} value={s.sensitivity === 0 ? t("Off") : `${s.sensitivity}%`}>
                <Slider aria-label={t("Input sensitivity")} min={0} max={100} value={s.sensitivity} onValueChange={(v) => updateSettings({ sensitivity: v })} />
              </SettingRow>
              <KeybindSettings pttOnly />
              <div><Button size="sm" variant="secondary" icon={<Keyboard size={15}/>} onClick={() => setTab("keybinds")}>{t("Manage all shortcuts")}</Button></div>
              <CameraSettingsPanel cameras={cameras} />
            </div>
          )}

          {tab === "remote" && (
            <div className="set-section">
              <div className="info-banner">
                <ShieldCheck size={20} strokeWidth={1.8} />
                <div>
                  <b>{t("Safe by default")}</b>
                  <p>{t("Ask to Remote Desktop only works between mutual Close Friends with explicit per-session approval.")}</p>
                </div>
              </div>
              <ul className="rules-list">
                <li>{t("Send a")} <b>{t("Close Friend (★)")}</b> {t("request. Your friend can accept or decline it in Friends → Pending.")}</li>
                <li>{t("Every session requires explicit approval: choose")} <b>{t("View only")}</b> {t("or")} <b>{t("Allow control")}</b> {t("each time.")}</li>
                <li>{isDesktop ? t("Control requires a second native OS dialog and can be revoked instantly with Ctrl/Cmd + Alt + Shift + Q.") : t("Hosting remote control requires the Tiscord desktop app.")}</li>
                <li>{t("Removing Close Friend or disconnecting ends the session and evicts the LiveKit room immediately.")}</li>
              </ul>
            </div>
          )}

          {tab === "bots" && (
            <div className="set-section">
              <div className="info-banner">
                <Bot size={20} strokeWidth={1.8} />
                <div>
                  <b>{t("Developer Bot Accounts")}</b>
                  <p>
                    {t("Authenticate REST requests with")} <code>Authorization: Bot &lt;token&gt;</code> {t("and connect to")} <code>/ws?format=json|msgpack</code>{t(". Grant the")} <b>{t("Masquerade")}</b> {t("role permission to let bridges override display names & avatars.")}
                  </p>
                </div>
              </div>

              {latestBotToken && (
                <div className="info-banner" style={{ borderColor: "var(--accent)" }}>
                  <ShieldCheck size={18} strokeWidth={2} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b>{t("One-time Bot Token for @")}{latestBotToken.botName}</b>
                    <p style={{ wordBreak: "break-all", fontFamily: "monospace", fontSize: 12 }}>
                      {latestBotToken.token}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="primary"
                    icon={<Copy size={13} />}
                    onClick={() => {
                      void navigator.clipboard?.writeText(latestBotToken.token);
                      toast(t("Bot token copied"));
                    }}
                  >
                    {t("Copy")}
                  </Button>
                </div>
              )}

              <form className="modal-stack" onSubmit={(e) => { e.preventDefault(); void createBotAccount(); }}>
                <div className="set-grid-2">
                  <div className="field">
                    <label htmlFor="bot-uname-in">{t("Bot Username")}</label>
                    <Input id="bot-uname-in" placeholder={t("e.g. bridge_bot")} maxLength={32} value={newBotName} onValueChange={setNewBotName} />
                  </div>
                  <div className="field">
                    <label htmlFor="bot-bio-in">{t("Description (optional)")}</label>
                    <Input id="bot-bio-in" placeholder={t("Matrix/Telegram bridge or moderation bot")} maxLength={160} value={newBotBio} onValueChange={setNewBotBio} />
                  </div>
                </div>
                <div>
                  <Button type="submit" size="sm" variant="primary" loading={botBusy} disabled={newBotName.trim().length < 2} icon={<Plus size={14} />}>
                    {t("Create Bot Account")}
                  </Button>
                </div>
              </form>

              <div className="modal-stack" style={{ marginTop: 8 }}>
                {bots.length === 0 ? (
                  <p className="side-empty">{t("You haven't created any bots yet.")}</p>
                ) : (
                  bots.map((b) => (
                    <div key={b.id} className="assign-role-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 8, cursor: "default" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <Avatar name={b.username} userId={b.id} avatarUpdatedAt={b.avatar_updated_at} size={28} />
                          <div>
                            <div className="set-title">
                              @{b.username} <span className="bot-tag">{t("BOT")}</span>
                            </div>
                            {b.bio && <div className="set-hint">{b.bio}</div>}
                          </div>
                        </div>
                        <div style={{ display: "flex", gap: 6 }}>
                          <Button size="sm" variant="secondary" disabled={botBusy} icon={<RefreshCw size={13} />} onClick={() => rotateBotToken(b)}>
                            {t("Reset Token")}
                          </Button>
                          <Button size="sm" variant="ghost" disabled={botBusy} icon={<Trash2 size={13} />} onClick={() => removeBot(b)} />
                        </div>
                      </div>
                      {myGuilds.length > 0 && (
                        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                          <div style={{ flex: 1 }}>
                            <Select
                              aria-label={t("Select server for {0}", { 0: b.username })}
                              value={inviteGuildByBot[b.id] ?? myGuilds[0].id}
                              onValueChange={(v) => setInviteGuildByBot((prev) => ({ ...prev, [b.id]: v }))}
                              items={myGuilds.map((g) => ({ value: g.id, label: g.name }))}
                            />
                          </div>
                          <Button size="sm" variant="primary" disabled={botBusy} onClick={() => addBotToGuild(b)}>
                            {t("Add to Server")}
                          </Button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === "updates" && isDesktop && (
            <div className="set-section">
              <SettingRow
                title={t("Update source")}
                hint={t("Server first checks the active server and falls back to GitHub if the server can't provide a release.")}
              >
                <fieldset disabled={upd.status === "checking" || upd.status === "downloading"} style={{ margin: 0, border: 0, padding: 0 }}>
                  <Segmented
                    aria-label={t("Update source")}
                    items={[
                      { value: "auto", label: t("Server first") },
                      { value: "server", label: t("Server only") },
                      { value: "github", label: t("GitHub") },
                    ]}
                    value={s.updateSource}
                    onValueChange={(v) => {
                      updateSettings({ updateSource: v as typeof s.updateSource });
                      void desktopUpdater.check(true);
                    }}
                  />
                </fieldset>
              </SettingRow>
              <SettingRow
                title={t("Tiscord Desktop")}
                hint={
                  upd.status === "available" && upd.available
                    ? t("Version v{0} is available from {1}.", { 0: upd.available.version, 1: upd.source ?? "GitHub Releases" })
                    : upd.status === "up-to-date"
                      ? t("No newer version on {0}.", { 0: upd.source ?? "GitHub Releases" })
                      : upd.status === "checking"
                        ? t("Checking for signed updates…")
                        : upd.status === "downloading"
                          ? t("Downloading and verifying signature…")
                          : t("The signature is verified before installation.")
                }
                value={upd.currentVersion ? `v${upd.currentVersion}` : undefined}
              >
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={upd.status === "checking"}
                    disabled={upd.status === "downloading"}
                    icon={<RefreshCw size={14} />}
                    onClick={() => void desktopUpdater.check(true)}
                  >
                    {t("Check for Updates")}
                  </Button>
                  {upd.status === "available" && upd.available && (
                    <Button
                      size="sm"
                      variant="primary"
                      icon={<Download size={14} />}
                      onClick={() => desktopUpdater.install()}
                    >
                      {t("Install v")}{upd.available.version} {t("& Restart")}
                    </Button>
                  )}
                </div>
              </SettingRow>

              {upd.status === "downloading" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <Progress
                    aria-label={t("Update download progress")}
                    value={upd.total && upd.total > 0 ? Math.min(100, Math.round((upd.downloaded / upd.total) * 100)) : 0}
                    max={100}
                  />
                  <small className="set-hint">
                    {upd.total && upd.total > 0
                      ? t("{0}% downloaded", { 0: Math.min(100, Math.round((upd.downloaded / upd.total) * 100)) })
                      : t("Downloading…")}
                  </small>
                </div>
              )}

              {upd.error && <small className="err-msg">{t(upd.error)}</small>}

              <ToggleRow
                title={t("Check for updates automatically")}
                hint={t("Checks in the background shortly after Tiscord starts.")}
                checked={s.autoCheckUpdates}
                onChange={(v) => updateSettings({ autoCheckUpdates: v })}
              />
              <ToggleRow
                title={t("Include dev pre-releases")}
                hint={t("Receive preview builds (e.g. v0.4.0-dev.x) in addition to stable releases.")}
                checked={s.updateIncludePrerelease}
                disabled={upd.status === "checking" || upd.status === "downloading"}
                onChange={(v) => v ? setDevWarning(true) : setDevUpdates(false)}
              />
            </div>
          )}

          {tab === "help" && (
            <div className="set-section">
              <div className="info-banner">
                <Star size={20} strokeWidth={1.8} />
                <div>
                  <b>{t("Love Tiscord? Star us on GitHub!")}</b>
                  <p>
                    {t("Tiscord is 100% free, open-source (AGPL-3.0), and self-hosted with zero ads or tracking. Leaving a star on GitHub helps more communities discover private voice & chat and directly motivates new releases.")}
                  </p>
                </div>
              </div>
              <SettingRow
                title={t("GitHub repository")}
                hint={t("Star the project, explore releases, report bugs, or request new features.")}
              >
                <div className="settings-inline">
                  <Button
                    size="sm"
                    variant="primary"
                    icon={<Star size={14} />}
                    onClick={() => openHelpUrl("github", "https://github.com/TiscordRust/client")}
                  >
                    {t("Star on GitHub")}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<ExternalLink size={14} />}
                    onClick={() => openHelpUrl("issues", "https://github.com/TiscordRust/client/issues")}
                  >
                    {t("Report a Bug / Issues")}
                  </Button>
                </div>
              </SettingRow>

              <div className="info-banner">
                <Heart size={20} strokeWidth={1.8} />
                <div>
                  <b>{t("Support Tiscord Development")}</b>
                  <p>
                    {t("Your donation helps cover testing servers, build infrastructure, and ongoing work on Post-Quantum E2EE, regional nodes, and desktop apps.")}
                  </p>
                </div>
              </div>
              <SettingRow
                title={t("Donate (NOWPayments)")}
                hint="https://nowpayments.io/donation/MattDev"
              >
                <div className="settings-inline">
                  <Button
                    size="sm"
                    variant="primary"
                    icon={<Heart size={14} />}
                    onClick={() => openHelpUrl("donate", "https://nowpayments.io/donation/MattDev")}
                  >
                    {t("Donate Now")}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Copy size={14} />}
                    onClick={() => {
                      const clip = navigator.clipboard?.writeText("https://nowpayments.io/donation/MattDev");
                      if (!clip) {
                        toast(t("Could not copy link"), "error");
                        return;
                      }
                      void clip
                        .then(() => toast(t("Donation link copied")))
                        .catch(() => toast(t("Could not copy link"), "error"));
                    }}
                  >
                    {t("Copy link")}
                  </Button>
                </div>
              </SettingRow>

              <SettingRow
                title={t("Quick tips")}
                hint={upd.currentVersion ? t("Tiscord Desktop v{0}", { 0: upd.currentVersion }) : t("Tiscord Client")}
              >
                <ul className="rules-list">
                  <li>{t("Press")} <b>Ctrl/Cmd + Alt + Shift + Q</b> {t("anytime to immediately stop Remote Desktop control or native screen capture.")}</li>
                  <li>{t("Installation owners and delegated admins can manage the instance, Primary Hub, voice routing, and hosts at")} <code>/admin/</code>.</li>
                </ul>
              </SettingRow>

              <SettingRow
                title={t("Local diagnostics report")}
                hint={t("Exports redacted desktop logs and runtime metadata for troubleshooting. Tokens, keys, and message text are stripped automatically.")}
              >
                <Button
                  variant="secondary"
                  icon={<Download size={15} />}
                  onClick={async () => {
                    try {
                      const bridge = tauri();
                      const base = bridge
                        ? await bridge.core.invoke<string>("diagnostics_export")
                        : `Tiscord Web Diagnostics\nTimestamp: ${new Date().toISOString()}\nUserAgent: ${navigator.userAgent}\nPlatform: ${navigator.platform}\n`;
                      const content = `${base.trimEnd()}\n\n${formatWebRtcDiagnostics()}\n`;
                      const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = "tiscord-diagnostics.txt";
                      a.click();
                      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
                      toast(t("Diagnostics report exported (redacted)"));
                    } catch (e) {
                      toast((e as Error).message || t("Failed to export diagnostics"), "error");
                    }
                  }}
                >
                  {t("Export diagnostics report")}
                </Button>
              </SettingRow>

              <SystemPermissionsPanel />
            </div>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={open && devWarning}
        onClose={() => setDevWarning(false)}
        title={t("Enable dev pre-releases?")}
        description={t("Development builds are unstable. They may crash or break features you rely on. Keep stable updates for everyday use.")}
        actions={<>
          <Button variant="secondary" onClick={() => setDevWarning(false)}>{t("Keep stable")}</Button>
          <Button variant="danger" onClick={() => setDevUpdates(true)}>{t("Enable dev builds")}</Button>
        </>}
      />
      <AvatarCropModal
        file={cropFile}
        busy={uploadingMedia}
        aspect={cropTarget === "banner" ? 16 / 9 : 1}
        shape={cropTarget === "banner" ? "rect" : "circle"}
        title={cropTarget === "banner" ? t("Adjust & Crop Profile Banner") : t("Adjust & Crop Avatar")}
        saveLabel={cropTarget === "banner" ? t("Save Banner") : t("Save Avatar")}
        onClose={() => setCropFile(null)}
        onApply={uploadCroppedMedia}
      />
    </Modal>
  );
}

function AppearanceSettings() {
  const { theme, palette, font, avatarRadius, reduceMotion, fontScale, messageDensity, highContrast } = useSettings();
  const locale = useLocale();
  const [share, setShare] = useState("");
  function exportTheme() {
    const activePalette = theme === "custom" ? palette : theme === "light"
      ? { base: "light", accent: "#4f5be5", background: "#ffffff", text: "#181a24" }
      : { base: "dark", accent: "#5865f2", background: "#1e2028", text: "#eef0f6" };
    const code = JSON.stringify({ version: 1, palette: activePalette, font, avatarRadius });
    setShare(code);
    void navigator.clipboard?.writeText(code).then(() => toast(t("Theme code copied"))).catch(() => {});
  }
  const colorFields = [["background", "Background"], ["accent", "Accent"], ["text", "Text"]] as const;
  return <div className="set-section">
    <SettingRow title={t("settings.language", undefined, locale)} hint={t("settings.languageHint", undefined, locale)}>
      <Segmented aria-label={t("settings.language", undefined, locale)} items={[
        { value: "en", label: localeNames.en }, { value: "fa", label: localeNames.fa },
      ]} value={locale} onValueChange={v => setLocale(v as Locale)} />
    </SettingRow>
    <SettingRow title={t("settings.theme", undefined, locale)}>
      <Segmented aria-label={t("settings.theme", undefined, locale)} items={[
        { value: "dark", label: t("settings.themeDark", undefined, locale) },
        { value: "light", label: t("settings.themeLight", undefined, locale) },
        { value: "custom", label: t("settings.themeCustom", undefined, locale) },
      ]} value={theme} onValueChange={v => updateSettings({ theme: v as ThemeMode })} />
    </SettingRow>
    <SettingRow title={t("Reduce Motion")} hint={t("Turn off animations and smooth scrolling. Your system’s reduced motion setting also applies.")}>
      <Switch aria-label={t("Reduce Motion")} checked={reduceMotion} onCheckedChange={value => updateSettings({ reduceMotion: value })} />
    </SettingRow>
    <SettingRow title={t("Quick presets")} hint={t("Apply a curated palette with one click.")}>
      <div className="theme-presets">
        {themePresets.map((preset) => {
          const active = theme === "custom" && palette.background === preset.palette.background && palette.accent === preset.palette.accent;
          return (
            <button
              key={preset.id}
              type="button"
              className={"theme-preset-btn" + (active ? " active" : "")}
              onClick={() => updateSettings({ theme: "custom", palette: preset.palette })}
            >
              <span className="theme-preset-swatch" style={{ background: preset.palette.background, borderColor: preset.palette.accent }} />
              <span>{t(preset.name)}</span>
            </button>
          );
        })}
      </div>
    </SettingRow>
    {theme === "custom" && <SettingRow title={t("Custom colors")}>
      <div className="settings-inline">
        <Select aria-label={t("Color scheme")} value={palette.base} onValueChange={base => updateSettings({
          palette: { ...palette, base: base as "dark" | "light" },
        })} items={[{ value: "dark", label: t("Dark controls") }, { value: "light", label: t("Light controls") }]} />
        {colorFields.map(([key, label]) => <ThemeColor key={key} label={t(label)} value={palette[key]}
          onChange={color => updateSettings({ palette: { ...palette, [key]: color } })}/> )}
      </div>
    </SettingRow>}
    <SettingRow title={t("settings.interfaceFont", undefined, locale)}>
      <Select aria-label={t("settings.interfaceFont", undefined, locale)} value={font} onValueChange={value => updateSettings({ font: value as ThemeFont })}
        items={[{ value: "default", label: "Inter" }, { value: "vazirmatn", label: t("Vazirmatn") },
          { value: "system", label: t("System") }, { value: "serif", label: t("Serif") }, { value: "mono", label: t("Monospace") }]} />
    </SettingRow>
    <SettingRow title={t("settings.fontScale", undefined, locale)} value={`${fontScale}px`}>
      <Slider min={12} max={20} aria-label={t("settings.fontScale", undefined, locale)} value={fontScale} onValueChange={value => updateSettings({ fontScale: value })} />
    </SettingRow>
    <SettingRow title={t("settings.density", undefined, locale)} hint={t("Compact reduces vertical spacing between messages.")}>
      <Segmented aria-label={t("settings.density", undefined, locale)} items={[
        { value: "cozy", label: t("Cozy") }, { value: "compact", label: t("Compact") },
      ]} value={messageDensity} onValueChange={v => updateSettings({ messageDensity: v as MessageDensity })} />
    </SettingRow>
    <ToggleRow
      title={t("settings.highContrast", undefined, locale)}
      hint={t("Increases border and secondary text contrast for better legibility.")}
      checked={highContrast}
      onChange={value => updateSettings({ highContrast: value })}
    />
    <SettingRow title={t("settings.avatarRoundness", undefined, locale)} value={`${avatarRadius}%`}>
      <div className="settings-inline">
        <Avatar name="Tiscord" size={40} />
        <Slider min={0} max={50} aria-label={t("settings.avatarRoundness", undefined, locale)} value={avatarRadius} onValueChange={value => updateSettings({ avatarRadius: value })} />
      </div>
    </SettingRow>
    <SettingRow title={t("Share or import a theme")} hint={t("Copy your theme code, or paste a Tiscord theme code to apply it.")}>
      <textarea className="ui-textarea theme-code" aria-label={t("Theme code")} value={share} maxLength={2000}
        rows={3} onChange={e => setShare(e.target.value)} />
      <div className="settings-inline">
        <Button size="sm" variant="secondary" onClick={exportTheme}>{t("Copy theme code")}</Button>
        <Button size="sm" variant="secondary" disabled={!share.trim()} onClick={() => {
          try { updateSettings(readTheme(share)); toast(t("Theme applied")); }
          catch { toast(t("Paste a valid Tiscord theme code"), "error"); }
        }}>{t("Apply theme code")}</Button>
      </div>
    </SettingRow>
  </div>;
}

function WebAppSettings({ nodeId, userId }: { nodeId: string | null; userId: string }) {
  const [enabled, setEnabled] = useState(() => pushEnabled(nodeId, userId));
  const [busy, setBusy] = useState(false);
  const [installHelp, setInstallHelp] = useState(false);
  const canPush = supportsPush(nodeId);
  return <>
    {!isInstalled() && <SettingRow title={t("Install Tiscord")}>
      <Button size="sm" variant="secondary" onClick={() => installWebApp().then(shown => setInstallHelp(!shown))}>{t("Install web app")}</Button>
      {installHelp && <p className="set-hint">{t("Open your browser menu and choose Install or Add to Home Screen. On iPhone and iPad, use Safari’s Share menu.")}</p>}
    </SettingRow>}
    <ToggleRow title={t("Background push")}
      hint={canPush ? t("Receive new-message and call alerts on this device when the app is closed.")
        : t("Open this server over HTTPS in a supported browser. On iPhone and iPad, open Tiscord from the Home Screen first.")}
      checked={enabled} disabled={!nodeId || !canPush || busy}
      onChange={value => {
        if (!nodeId) return;
        setBusy(true);
        const change = value ? enablePush(nodeId, userId, true) : disablePush(nodeId, userId);
        void change.then(() => setEnabled(value)).catch(error => toast(error.message, "error")).finally(() => setBusy(false));
      }} />
  </>;
}

function StartupSettings() {
  const [tray, setTray] = useState(false);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function sync(value?: boolean, minimize?: boolean) {
    const bridge = tauri();
    if (!bridge) return;
    setBusy(true);
    setError(false);
    try {
      // Re-register existing startup entries so upgrades also receive --autostart.
      if (minimize === true) await bridge.core.invoke("plugin:autostart|enable");
      setTray(await bridge.core.invoke<boolean>("startup_tray", { enabled: minimize ?? null }));
      if (value !== undefined) await bridge.core.invoke(value ? "plugin:autostart|enable" : "plugin:autostart|disable");
      setEnabled(await bridge.core.invoke<boolean>("plugin:autostart|is_enabled"));
    } catch {
      setError(true);
    } finally { setBusy(false); }
  }

  useEffect(() => { void sync(); }, []);
  return <div className="set-section">
    <div className="set-toggle">
      <div>
        <div className="set-title">{t("Launch Tiscord at startup")}</div>
        <div className="set-hint">{t("Open Tiscord when you sign in to this computer.")}</div>
      </div>
      <Switch aria-label={t("Launch Tiscord at startup")} checked={enabled ?? false} disabled={busy || enabled === null}
        onCheckedChange={v => void sync(v)} />
    </div>
    <div className="set-toggle">
      <div>
        <div className="set-title">{t("Minimize to tray on startup")}</div>
        <div className="set-hint">{enabled ? t("Start in the background at sign-in. Opening Tiscord manually still shows the window.") : t("Enable launch at startup to use this option.")}</div>
      </div>
      <Switch aria-label={t("Minimize to tray on startup")} checked={!!enabled && tray} disabled={busy || !enabled}
        onCheckedChange={v => void sync(undefined, v)} />
    </div>
    {error && <p role="alert" className="err-msg">{t("Could not access startup settings.")} <ActionButton className="link-btn" onClick={() => sync()}>{t("Retry")}</ActionButton></p>}
  </div>;
}

function CameraSettingsPanel({ cameras }: { cameras: { value: string; label: string }[] }) {
  const s = useSettings();
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const pipelineRef = useRef<CameraPipeline | null>(null);

  const stopPreview = useCallback(() => {
    pipelineRef.current?.stop();
    pipelineRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setPreviewing(false);
  }, []);

  const startPreview = useCallback(async () => {
    stopPreview();
    setError(null);
    const cfg = cameraConfigFromSettings(s);
    const pipe = new CameraPipeline(cfg, (info) => {
      pipelineRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
      setPreviewing(false);
      setError(info.message);
    });
    pipelineRef.current = pipe;
    try {
      const track = await pipe.start();
      if (pipelineRef.current !== pipe) {
        pipe.stop();
        return;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = new MediaStream([track]);
        await videoRef.current.play().catch(() => {});
      }
      setPreviewing(true);
    } catch (e) {
      pipe.stop();
      pipelineRef.current = null;
      setError(classifyCameraError(e).message);
    }
  }, [s, stopPreview]);

  useEffect(() => {
    if (!previewing) return;
    void startPreview();
  }, [s.cameraDeviceId, s.cameraQuality, s.cameraFps, s.cameraBackground]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!previewing || !pipelineRef.current) return;
    pipelineRef.current.updateBackground(s.cameraBackground, s.cameraBackgroundColor);
  }, [previewing, s.cameraBackground, s.cameraBackgroundColor]);

  useEffect(() => stopPreview, [stopPreview]);

  return (
    <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
      <div className="set-grid-2">
        <SettingRow title={t("Camera device")}>
          <Select
            aria-label={t("Camera device")}
            items={cameras}
            value={s.cameraDeviceId}
            onValueChange={(v) => updateSettings({ cameraDeviceId: v })}
          />
        </SettingRow>
        <SettingRow title={t("Camera quality")}>
          <Select
            aria-label={t("Camera quality")}
            items={Object.entries(CAMERA_PRESETS).map(([value, p]) => ({ value, label: p.label }))}
            value={s.cameraQuality}
            onValueChange={(v) => updateSettings({ cameraQuality: v as CameraQuality })}
          />
        </SettingRow>
      </div>
      <div className="set-grid-2" style={{ marginTop: 8 }}>
        <SettingRow title={t("Background effect")} hint={t("Applies identically in preview and live calls.")}>
          <Segmented
            aria-label={t("Camera background effect")}
            items={[
              { value: "none", label: t("Off") },
              { value: "blur", label: t("Blur") },
              { value: "virtual", label: t("Virtual") },
            ]}
            value={s.cameraBackground}
            onValueChange={(v) => updateSettings({ cameraBackground: v as CameraBackgroundMode })}
          />
        </SettingRow>
        {s.cameraBackground === "virtual" && (
          <SettingRow title={t("Virtual backdrop color")}>
            <div style={{ display: "flex", gap: 6 }}>
              {["#1e293b", "#1e3a8a", "#312e81", "#064e3b", "#4c1d95"].map((color) => (
                <button
                  key={color}
                  type="button"
                  aria-label={t("Backdrop {0}", { 0: color })}
                  onClick={() => updateSettings({ cameraBackgroundColor: color })}
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: 6,
                    background: color,
                    border: s.cameraBackgroundColor === color ? "2px solid var(--acc)" : "1px solid var(--border)",
                    cursor: "pointer",
                  }}
                />
              ))}
            </div>
          </SettingRow>
        )}
      </div>
      <SettingRow title={t("Camera preview")} hint={t("Tests your selected camera, quality, and background effect.")}>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", gap: 8 }}>
            <Button
              size="sm"
              variant={previewing ? "secondary" : "primary"}
              icon={<Camera size={14} />}
              onClick={() => (previewing ? stopPreview() : void startPreview())}
            >
              {previewing ? t("Stop preview") : t("Test camera")}
            </Button>
          </div>
          {error && (
            <p role="alert" className="err-msg">
              {t(error)}{" "}
              <ActionButton type="button" className="link-btn" onClick={() => startPreview()}>
                {t("Retry")}
              </ActionButton>
            </p>
          )}
          <video
            ref={videoRef}
            muted
            playsInline
            style={{
              display: previewing ? "block" : "none",
              width: "100%",
              maxWidth: 320,
              aspectRatio: "16 / 9",
              borderRadius: 8,
              background: "#0b0f17",
              objectFit: "cover",
            }}
          />
        </div>
      </SettingRow>
    </div>
  );
}

interface ActiveSession {
  id: string;
  user_agent: string | null;
  created_at: number;
  last_seen_at: number;
  is_current: boolean;
}

function SystemPermissionsPanel() {
  const [mic, setMic] = useState<string>("unknown");
  const [cam, setCam] = useState<string>("unknown");

  useEffect(() => {
    const perms = navigator.permissions;
    if (!perms?.query) return;
    let cancelled = false;
    const cleanups: (() => void)[] = [];
    const watch = async (name: "microphone" | "camera", set: (v: string) => void) => {
      try {
        const status = await perms.query({ name: name as PermissionName });
        if (cancelled) return;
        set(status.state);
        const onChange = () => {
          if (!cancelled) set(status.state);
        };
        status.addEventListener("change", onChange);
        cleanups.push(() => status.removeEventListener("change", onChange));
      } catch {
        if (!cancelled) set("prompt");
      }
    };
    void watch("microphone", setMic);
    void watch("camera", setCam);
    return () => {
      cancelled = true;
      cleanups.forEach((fn) => fn());
    };
  }, []);

  const openOs = (kind: "microphone" | "camera" | "screen" | "accessibility") => {
    const bridge = tauri();
    if (!bridge) {
      toast(t("Open your browser site settings to manage permissions."));
      return;
    }
    void bridge.core.invoke("open_system_permission_settings", { kind }).catch((e) => {
      toast((e as Error).message || t("Could not open system settings"), "error");
    });
  };

  const rows: { kind: "microphone" | "camera" | "screen" | "accessibility"; label: string; state: string }[] = [
    { kind: "microphone", label: t("Microphone"), state: mic },
    { kind: "camera", label: t("Camera"), state: cam },
    { kind: "screen", label: t("Screen Recording"), state: isDesktop ? "OS managed" : t("prompt on share") },
    { kind: "accessibility", label: t("Accessibility (Global PTT / Remote)"), state: isDesktop ? "OS managed" : t("desktop only") },
  ];

  const webrtc = getWebRtcDiagnostics();
  const browserUrl = getBrowserFallbackUrl(nodeManager.getActiveNodeId());

  return (
    <SettingRow
      title={t("System permissions")}
      hint={t("Check media and accessibility permissions. Changes made in OS settings reflect automatically.")}
    >
      <div className="pw-form" style={{ gap: "8px" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "8px",
            padding: "8px 10px",
            borderRadius: "8px",
            background: "var(--bg-elev)",
            border: "1px solid var(--border)",
          }}
        >
          <div>
            <div style={{ fontSize: "13px", fontWeight: 500 }}>{t("WebRTC (Voice & Video)")}</div>
            <small style={{ color: webrtc.supported ? "var(--mut)" : "var(--bad, #f87171)" }}>
              {t("Status:")} {webrtc.supported ? t("available") : t("unavailable in this WebView")}
            </small>
          </div>
          {!webrtc.supported && isDesktop && browserUrl && (
            <Button size="sm" variant="secondary" onClick={() => void openValidatedLink(browserUrl)}>
              {t("Open in Browser")}
            </Button>
          )}
        </div>
        {rows.map((r) => (
          <div
            key={r.kind}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "8px",
              padding: "8px 10px",
              borderRadius: "8px",
              background: "var(--bg-elev)",
              border: "1px solid var(--border)",
            }}
          >
            <div>
              <div style={{ fontSize: "13px", fontWeight: 500 }}>{r.label}</div>
              <small style={{ color: r.state === "denied" ? "var(--bad, #f87171)" : "var(--mut)" }}>
                {t("Status:")} {t(r.state)}
              </small>
            </div>
            <Button size="sm" variant="secondary" onClick={() => openOs(r.kind)}>
              {t("Open settings")}
            </Button>
          </div>
        ))}
      </div>
    </SettingRow>
  );
}

function PasswordSettings({ onLogout, nodeId }: { onLogout: () => void; nodeId: string | null }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [verify, setVerify] = useState("");
  const [code, setCode] = useState("");
  const [savingAction, setSavingAction] = useState<"password" | "recovery" | null>(null);
  const busy = savingAction !== null;
  const [sessions, setSessions] = useState<ActiveSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const loadSessions = useCallback(async () => {
    setSessionsLoading(true);
    try {
      const list = await api<ActiveSession[]>("/auth/sessions");
      setSessions(Array.isArray(list) ? list : []);
    } catch {
      setSessions([]);
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  async function revokeSession(s: ActiveSession) {
    if (revokingId) return;
    setRevokingId(s.id);
    try {
      await api(`/auth/sessions/${encodeURIComponent(s.id)}`, "DELETE");
      if (s.is_current) {
        onLogout();
        return;
      }
      setSessions((prev) => prev.filter((item) => item.id !== s.id));
      toast(t("Session revoked"));
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setRevokingId(null);
    }
  }

  async function save(generate: boolean) {
    if (busy) return;
    setSavingAction(generate ? "recovery" : "password");
    try {
      if (generate) {
        const r = await api<{ code: string }>("/me/recovery-code", "POST", { current_password: verify });
        setVerify("");
        setCode(r.code);
      } else {
        if (!nodeId) throw new Error(t("Sign in first"));
        const password_identity = await e2eeManager.sealPasswordIdentity(nodeId, next);
        const res = await nodeApi<{ ok: boolean; token?: string }>(nodeId, "/me/password", "POST", {
          current_password: current,
          new_password: next,
          password_identity,
        });
        if (res.token) {
          const active = nodeManager.getNode(nodeId);
          if (active) nodeManager.setNodeAuth(active.id, res.token, active.user);
        }
        setCurrent("");
        setNext("");
        setConfirm("");
        toast(t("Password updated. Other sessions signed out."));
      }
    } catch (e) {
      toast((e as Error).message, "error");
    } finally { setSavingAction(null); }
  }

  return <div className="set-section">
    <SettingRow title={t("Change password")} hint={t("Use at least 8 characters. This changes your password on this server.")}>
      <form className="pw-form" onSubmit={e => { e.preventDefault(); void save(false); }}>
        <Input type="password" aria-label={t("Current password")} placeholder={t("Current password")} value={current} onValueChange={setCurrent} autoComplete="current-password" />
        <Input type="password" aria-label={t("New password")} placeholder={t("New password")} value={next} onValueChange={setNext} autoComplete="new-password" />
        <Input type="password" aria-label={t("Confirm new password")} placeholder={t("Confirm new password")} value={confirm} onValueChange={setConfirm} autoComplete="new-password" />
        {confirm && next !== confirm && <small className="err-msg">{t("Passwords do not match")}</small>}
        <Button type="submit" variant="primary" loading={savingAction === "password"} disabled={busy || !current || next.length < 8 || next !== confirm}>{t("Update password")}</Button>
      </form>
    </SettingRow>
    <SettingRow title={t("Password recovery")} hint={t("Create a single-use code for Forgot password. It lasts one year and replaces your previous code. Key-only accounts use their encrypted backup instead.")}>
      {code ? <div className="pw-form">
        <p role="status">{t("Save this code in a password manager. It is shown only once.")}</p>
        <code style={{ userSelect: "all", overflowWrap: "anywhere" }}>{code}</code>
        <Button variant="secondary" onClick={() => setCode("")}>{t("I saved my code")}</Button>
      </div> : <form className="pw-form" onSubmit={e => { e.preventDefault(); void save(true); }}>
        <Input type="password" aria-label={t("Verify password for recovery")} placeholder={t("Current password")} value={verify} onValueChange={setVerify} autoComplete="current-password" />
        <Button type="submit" variant="secondary" loading={savingAction === "recovery"} disabled={busy || !verify}>{t("Generate recovery code")}</Button>
      </form>}
    </SettingRow>
    <SettingRow title={t("Active sessions")} hint={t("Signed-in devices on this server. Revoking a session immediately invalidates its token.")}>
      <div className="pw-form" style={{ gap: "8px" }}>
        {sessionsLoading && sessions.length === 0 ? (
          <span role="status" aria-label={t("Loading sessions")}><Spinner /></span>
        ) : sessions.length === 0 ? (
          <small style={{ color: "var(--mut)" }}>{t("No tracked sessions found.")}</small>
        ) : (
          sessions.map((s) => (
            <div
              key={s.id}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "8px",
                padding: "8px 10px",
                borderRadius: "8px",
                background: "var(--bg-elev)",
                border: "1px solid var(--border)",
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: "13px", fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {s.user_agent || t("Unknown device")} {s.is_current ? t("(This device)") : ""}
                </div>
                <small style={{ color: "var(--mut)" }}>
                  {t("ID:")} {s.id.slice(0, 8)} {t("· Active")} {new Date(s.last_seen_at * 1000).toLocaleDateString(formatLocale())}
                </small>
              </div>
              <Button
                size="sm"
                variant="danger"
                disabled={revokingId === s.id}
                onClick={() => revokeSession(s)}
              >
                {s.is_current ? t("Log out") : t("Revoke")}
              </Button>
            </div>
          ))
        )}
      </div>
    </SettingRow>
  </div>;
}

function ThemeColor({ label, value, onChange }: { label: string; value: string; onChange: (color: string) => void }) {
  const [draft, setDraft] = useState<string>();
  const valid = !!draft && /^#[0-9a-f]{6}$/i.test(draft);
  const color = valid ? draft : value;
  return <>
    <Button size="sm" onClick={() => setDraft(value)} icon={<span className="theme-chip" style={{ backgroundColor: value }}/>}>{label}</Button>
    <Modal open={draft !== undefined} title={label} size="sm" onClose={() => setDraft(undefined)}>
      <div className="modal-stack">
        <div className="theme-sample" style={{ backgroundColor: color }}/>
        <Input aria-label={t("Color code")} dir="ltr" maxLength={7} value={draft ?? value} onValueChange={setDraft}/>
        {["Red", "Green", "Blue"].map((channel, i) => {
          const start = 1 + 2 * i;
          const part = parseInt(color.slice(start, start + 2), 16);
          return <SettingRow key={channel} title={t(channel)} value={String(part)}>
            <Slider aria-label={t(channel)} max={255} value={part} onValueChange={n =>
              setDraft(color.slice(0, start) + n.toString(16).padStart(2, "0") + color.slice(start + 2))}/>
          </SettingRow>;
        })}
        <div className="ui-dialog-actions">
          <Button onClick={() => setDraft(undefined)}>{t("Cancel")}</Button>
          <Button variant="primary" disabled={!valid} onClick={() => { onChange(color); setDraft(undefined); }}>{t("Save")}</Button>
        </div>
      </div>
    </Modal>
  </>;
}
