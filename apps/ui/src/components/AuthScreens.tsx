import { Globe, KeyRound, Lock, User as UserIcon } from "lucide-react";
import { useRef, useState } from "react";

import { api, type AuthResult } from "../lib/api";
import { e2eeManager } from "../lib/crypto/e2eeManager";
import { type Locale, setLocale, t, useLocale } from "../lib/i18n";
import { nodeManager } from "../lib/nodes";
import { getServer, normalizeServer, setServer } from "../lib/session";
import { toast } from "../lib/toast";
import { TiscordLogo } from "./TiscordLogo";
import { Button, Input, Segmented, Spinner } from "./ui";

function LocaleSwitch() {
  const locale = useLocale();
  const next: Locale = locale === "en" ? "fa" : "en";
  return (
    <div className="auth-locale-row">
      <button
        type="button"
        className="link-btn auth-locale-btn"
        aria-label={t("settings.language", undefined, locale)}
        onClick={() => setLocale(next)}
      >
        {next === "fa" ? "فارسی" : "English"}
      </button>
    </div>
  );
}

function Brand() {
  const locale = useLocale();
  return (
    <div className="brand">
      <LocaleSwitch />
      <div className="brand-mark" aria-hidden="true">
        <TiscordLogo size={54} badge />
      </div>
      <h1>Tiscord</h1>
      <p>{t("app.tagline", undefined, locale)}</p>
    </div>
  );
}

export function ConnectScreen({ onDone }: { onDone: () => void }) {
  const locale = useLocale();
  const [url, setUrl] = useState(getServer() || "localhost:8080");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function connect() {
    const norm = normalizeServer(url);
    if (!norm) return setError(t("Enter your server address"));
    setBusy(true);
    setError("");
    try {
      await nodeManager.probeUrl(norm);
      setServer(norm);
      const active = nodeManager.getActiveNode();
      if (active) await nodeManager.refreshNodeInfo(active.id);
      onDone();
    } catch {
      setError(t("Couldn't reach a Tiscord server at that address"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <Brand />
        <form className="auth-form" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
          <div className="field">
            <label htmlFor="server">{t("auth.serverAddress", undefined, locale)}</label>
            <Input
              id="server"
              size="lg"
              icon={<Globe size={16} strokeWidth={1.8} />}
              dir="ltr" placeholder={t("localhost:8080 or chat.example.com")}
              value={url}
              onValueChange={setUrl}
              autoFocus
            />
          </div>
          {error && <p className="err-msg" role="alert">{t(error)}</p>}
          <Button type="submit" variant="primary" size="lg" loading={busy} block>
            {t("auth.continue", undefined, locale)}
          </Button>
        </form>
        <p className="auth-foot">{t("auth.serverRemember", undefined, locale)}</p>
      </div>
    </div>
  );
}

export function AuthScreen({
  onAuthed,
  onChangeServer,
  canChangeServer,
}: {
  onAuthed: (r: AuthResult) => void;
  onChangeServer: () => void;
  canChangeServer: boolean;
}) {
  const locale = useLocale();
  const [mode, setMode] = useState("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState("");
  const [recoverOpen, setRecoverOpen] = useState(false);
  const backupInput = useRef<HTMLInputElement>(null);
  const [backup, setBackup] = useState<File | null>(null);
  const [code, setCode] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [resetDone, setResetDone] = useState(false);
  function switchMode(next: string) {
    setMode(next);
    setPassword("");
    setCode("");
    setConfirmation("");
    setError("");
    setResetDone(false);
  }
  const [keyBusy, setKeyBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    if (busy || keyBusy || !username.trim() || !password) return;
    setBusy(true);
    setError("");
    try {
      if (mode === "reset") {
        if (password !== confirmation) throw new Error(t("Passwords do not match"));
        await api("/auth/reset-password", "POST", { username: username.trim(), code: code.trim(), new_password: password });
        switchMode("login");
        setResetDone(true);
        return;
      }
      const activeId = nodeManager.getActiveNodeId();
      const r = await api<AuthResult>(`/auth/${mode}`, "POST", { username: username.trim(), password });
      if (activeId) {
        await e2eeManager.startPasswordSession(activeId, r, password).catch(err => toast(String(err), "error"));
        if (nodeManager.getActiveNodeId() !== activeId || nodeManager.getNode(activeId)?.token !== r.token) return;
      }
      onAuthed(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Something went wrong"));
    } finally {
      setBusy(false);
    }
  }

  async function submitKeyAuth() {
    const activeId = nodeManager.getActiveNodeId();
    if (!activeId || keyBusy || busy) return;
    setKeyBusy(true);
    setError("");
    try {
      if (backup) {
        if (!recovery.trim() || backup.size > 65536) throw new Error(t("Select an encrypted backup and enter the recovery key"));
        await e2eeManager.importVault(activeId, JSON.parse(await backup.text()), recovery.trim());
      }
      const r = await e2eeManager.authenticateNodeWithKey(activeId, username.trim() || undefined, mode === "login" || !!backup);
      onAuthed(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Cryptographic key login failed"));
    } finally {
      setKeyBusy(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <Brand />
        {mode === "reset" ? <h3>{t("auth.resetPassword", undefined, locale)}</h3> : <Segmented
          block
          aria-label={t("Log in or create account")}
          items={[
            { value: "login", label: t("auth.loginTab", undefined, locale) },
            { value: "register", label: t("auth.register", undefined, locale) },
          ]}
          value={mode}
          onValueChange={switchMode}
        />}
        <form className="auth-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <div className="field">
            <label htmlFor="u-input">{t("auth.username", undefined, locale)}</label>
            <Input
              id="u-input"
              size="lg"
              icon={<UserIcon size={16} strokeWidth={1.8} />}
              placeholder={t("auth.usernamePlaceholder", undefined, locale)}
              value={username}
              onValueChange={setUsername}
              autoComplete="username"
              autoFocus
            />
          </div>
          {mode === "reset" && <div className="field">
            <label htmlFor="recovery-code">{t("auth.recoveryCode", undefined, locale)}</label>
            <Input id="recovery-code" type="password" autoComplete="off" value={code} onValueChange={setCode} required />
            <p className="set-hint">{t("Use the code you saved from Settings → Password on this server. Key-only accounts can restore a backup from Log in.")}</p>
          </div>}
          <div className="field">
            <label htmlFor="p-input">{mode === "reset" ? t("auth.newPassword", undefined, locale) : t("auth.password", undefined, locale)}</label>
            <Input
              id="p-input"
              size="lg"
              icon={<Lock size={16} strokeWidth={1.8} />}
              type="password"
              placeholder={mode !== "login" ? t("auth.passwordNewPlaceholder", undefined, locale) : t("auth.passwordPlaceholder", undefined, locale)}
              value={password}
              onValueChange={setPassword}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
            />
          </div>
          {mode === "reset" && <Input type="password" required autoComplete="new-password" placeholder={t("auth.confirmPassword", undefined, locale)} aria-label={t("auth.confirmPassword", undefined, locale)} value={confirmation} onValueChange={setConfirmation} />}
          {mode !== "reset" && <p className="set-hint">{t("Your password also unlocks your identity on new devices. Sign in only on a server you trust.")}</p>}
          {resetDone && <p role="status">{t("Password reset. Sign in on a device with your existing identity first, then create a fresh recovery code.")}</p>}
          {error && <p className="err-msg" role="alert">{t(error)}</p>}
          <Button type="submit" variant="primary" size="lg" loading={busy} disabled={keyBusy} block>
            {mode === "reset" ? t("auth.resetPassword", undefined, locale) : mode === "login" ? t("auth.loginTab", undefined, locale) : t("auth.register", undefined, locale)}
          </Button>
          {mode !== "register" && <button className="link-btn" type="button" disabled={busy} onClick={() => switchMode(mode === "login" ? "reset" : "login")}>
            {mode === "login" ? t("auth.forgotPassword", undefined, locale) : t("auth.backToLogin", undefined, locale)}
          </button>}
          {mode !== "reset" && <>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              loading={keyBusy}
              disabled={busy}
              icon={<KeyRound size={15} strokeWidth={1.9} />}
              onClick={() => void submitKeyAuth()}
              block
            >
              {backup ? t("auth.restoreAndSignIn", undefined, locale) : mode === "login" ? t("Sign in with saved key") : t("auth.continueWithKey", undefined, locale)}
            </Button>
            <Button variant="ghost" aria-expanded={recoverOpen} onClick={() => setRecoverOpen(!recoverOpen)}>
              {t("auth.recoverKeyAccount", undefined, locale)}
            </Button>
            <div className="recovery-fields" hidden={!recoverOpen}>
              <input ref={backupInput} hidden type="file" accept=".json" onChange={e => setBackup(e.target.files?.[0] ?? null)} />
              <Button onClick={() => backupInput.current?.click()}>{t("Choose encrypted backup")}</Button>
              {backup && <bdi>{backup.name}</bdi>}
              <Input type="password" autoComplete="off" placeholder={t("Recovery key")} value={recovery} onChange={e => setRecovery(e.target.value)} />
              <p className="set-hint">{t("Select your backup, enter the recovery key, then choose Restore and sign in.")}</p>
            </div>
          </>}
        </form>
        {canChangeServer && (
          <p className="auth-foot">
            {t("auth.server", undefined, locale)}: <b>{getServer().replace(/^https?:\/\//, "")}</b> ·{" "}
            <button type="button" className="link-btn" onClick={onChangeServer}>{t("auth.change", undefined, locale)}</button>
          </p>
        )}
      </div>
    </div>
  );
}

export function Splash({ text }: { text?: string }) {
  const locale = useLocale();
  return (
    <div className="auth-page">
      <div className="splash-box">
        <Spinner size={24} />
        <p>{text ?? t("app.connecting", undefined, locale)}</p>
      </div>
    </div>
  );
}

export function Offline({
  onRetry,
  onChangeServer,
  canChangeServer,
}: {
  onRetry: () => void;
  onChangeServer: () => void;
  canChangeServer: boolean;
}) {
  const locale = useLocale();
  return (
    <div className="auth-page">
      <div className="auth-card">
        <LocaleSwitch />
        <h2>{t("auth.cantReachServer", undefined, locale)}</h2>
        <p className="auth-foot">{t("auth.offlineHint", undefined, locale)}</p>
        <div className="auth-form">
          <Button variant="primary" size="lg" onClick={onRetry} block>{t("chat.retry", undefined, locale)}</Button>
          {canChangeServer && <Button size="lg" onClick={onChangeServer} block>{t("auth.changeServer", undefined, locale)}</Button>}
        </div>
      </div>
    </div>
  );
}
