import { t as uiText } from "../lib/i18n";
import { ArrowRightLeft, Check, Globe, KeyRound, LogIn, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { type AuthResult, nodeApi } from "../lib/api";
import { e2eeManager } from "../lib/crypto/e2eeManager";
import { hostLabelOf, type NodeConnStatus, nodeManager, type NodeState, useNodes } from "../lib/nodes";
import { toast } from "../lib/toast";
import { Avatar } from "./Avatar";
import { Button, Input, Modal, Segmented } from "./ui";

const STATUS_META: Record<NodeConnStatus, { label: string; cls: string }> = {
  online: { get label() { return uiText("Online"); }, cls: "online" },
  connecting: { get label() { return uiText("Connecting…"); }, cls: "connecting" },
  auth_required: { get label() { return uiText("Sign in required"); }, cls: "warn" },
  offline: { get label() { return uiText("Offline"); }, cls: "offline" },
  idle: { get label() { return uiText("Idle"); }, cls: "offline" },
};

export function NodeManagerModal({
  open,
  onClose,
  onNodesChanged,
  onKeyAuthNode,
  hasKeyIdentity,
}: {
  open: boolean;
  onClose: () => void;
  onNodesChanged: () => void;
  /** Optional hook wired in Step 3 for 1-click Cryptographic Identity authentication on a node. */
  onKeyAuthNode?: (nodeId: string, preferredUsername: string | undefined, loginOnly: boolean) => Promise<void>;
  hasKeyIdentity?: boolean;
}) {
  const { nodes, activeNodeId } = useNodes();
  const [urlInput, setUrlInput] = useState("");
  const [authNodeId, setAuthNodeId] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authErr, setAuthErr] = useState("");

  const authNode = nodes.find(n => n.id === authNodeId);

  async function connect() {
    if (!urlInput.trim() || authBusy) return;
    setAuthBusy(true);
    try {
      const account = await nodeManager.addNode(urlInput, { activate: false });
      setUrlInput("");
      setAuthErr("");
      setPassword("");
      setAuthNodeId(account.token ? null : account.id);
      onNodesChanged();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally { setAuthBusy(false); }
  }

  async function submitPasswordAuth() {
    if (!authNode || !username.trim() || !password || authBusy) return;
    setAuthBusy(true);
    setAuthErr("");
    try {
      const res = await nodeApi<AuthResult>(authNode.id, `/auth/${authMode}`, "POST", {
        username: username.trim(),
        password,
      });
      await e2eeManager.startPasswordSession(authNode.id, res, password).catch(err => toast(String(err), "error"));
      if (nodeManager.getNode(authNode.id)?.token !== res.token) return;
      setUsername("");
      setPassword("");
      setAuthNodeId(null);
      toast(uiText("Connected to {0} as {1}", { 0: nodeManager.nodeDisplayName(authNode), 1: res.user.username }));
      onNodesChanged();
    } catch (e) {
      setAuthErr(e instanceof Error ? e.message : uiText("Authentication failed"));
    } finally {
      setAuthBusy(false);
    }
  }

  async function submitKeyAuth(node: NodeState) {
    if (!onKeyAuthNode || authBusy) return;
    setAuthBusy(true);
    setAuthErr("");
    try {
      await onKeyAuthNode(node.id, username.trim() || node.user?.username || undefined, authMode === "login");
      setAuthNodeId(null);
      toast(uiText("Signed into {0} with your Cryptographic Identity", { 0: nodeManager.nodeDisplayName(node) }));
      onNodesChanged();
    } catch (e) {
      setAuthErr(e instanceof Error ? e.message : uiText("Key authentication failed"));
    } finally {
      setAuthBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={() => { setPassword(""); setAuthNodeId(null); onClose(); }} title={uiText("Connected accounts")} size="md">
      <div className="acct-modal">
        <form className="acct-add-box" onSubmit={e => { e.preventDefault(); void connect(); }}>
          <div className="acct-add-head">
            <span className="acct-add-label">{uiText("Add a community")}</span>
            <small className="acct-add-hint">{uiText("Enter the URL of another self-hosted Tiscord installation.")}</small>
          </div>
          <div className="acct-add-row">
            <Input
              aria-label={uiText("Community URL")}
              dir="ltr" placeholder="https://chat.example.com"
              value={urlInput}
              onValueChange={setUrlInput}
            />
            <Button
              type="submit"
              variant="primary"
              loading={authBusy && !authNodeId}
              disabled={!urlInput.trim() || authBusy}
              icon={<Plus size={15} strokeWidth={2.2} />}
            >
              {uiText("Add")}
            </Button>
          </div>
        </form>

        <div className="acct-section-head">
          <span>{uiText("Your accounts")}</span>
          <span className="acct-count">{nodes.length}</span>
        </div>

        <div className="acct-list">
          {nodes.map(n => {
            const isActive = n.id === activeNodeId;
            const needsAuth = !n.token || n.status === "auth_required";
            const isAuthing = authNodeId === n.id;
            const supportsKeyAuth = n.capabilities.includes("key-auth-v1");
            const st = STATUS_META[n.status] ?? STATUS_META.offline;
            const displayName = nodeManager.nodeDisplayName(n);
            const guildCount = n.cachedGuilds.length;
            const hasActions = (!isActive && Boolean(n.token)) || needsAuth || nodes.length > 1;

            return (
              <div
                key={n.id}
                className={
                  "acct-card" +
                  (isActive ? " active" : "") +
                  (n.status === "offline" ? " offline" : "")
                }
              >
                <div className="acct-card-main">
                  <div className="acct-avatar-wrap">
                    {n.user ? (
                      <Avatar
                        name={n.user.username}
                        userId={n.user.id}
                        avatarUpdatedAt={n.user.avatar_updated_at}
                        nodeId={n.id}
                        guildAvatarKey={null}
                        size={40}
                      />
                    ) : (
                      <div className="acct-avatar-fallback" aria-hidden="true">
                        <Globe size={18} strokeWidth={1.8} />
                      </div>
                    )}
                    <span className={`acct-dot ${st.cls}`} data-tooltip={st.label} />
                  </div>

                  <div className="acct-card-info">
                    <div className="acct-card-title">
                      <strong className="acct-user">{n.user?.username ?? uiText("Not signed in")}</strong>
                      <span className="acct-sep" aria-hidden="true">·</span>
                      <span className="acct-node-name">{displayName}</span>
                      {n.countryCode && <span className="node-cc-pill">{n.countryCode}</span>}
                      {isActive && (
                        <span className="acct-active-pill">
                          <Check size={11} strokeWidth={2.6} /> {uiText("Active")}
                        </span>
                      )}
                    </div>

                    <div className="acct-card-meta">
                      <span className="acct-host">{hostLabelOf(n.url)}</span>
                      <span className="acct-sep" aria-hidden="true">·</span>
                      <span className={`acct-status-txt ${st.cls}`}>{st.label}</span>
                      {n.status === "online" && n.latencyMs != null && (
                        <>
                          <span className="acct-sep" aria-hidden="true">·</span>
                          <span>{n.latencyMs} {uiText("ms")}</span>
                        </>
                      )}
                      {guildCount > 0 && (
                        <>
                          <span className="acct-sep" aria-hidden="true">·</span>
                          <span>{guildCount} {guildCount === 1 ? uiText("server") : uiText("servers")}</span>
                        </>
                      )}
                    </div>
                  </div>

                  {hasActions && (
                    <div className="acct-card-actions">
                      {!isActive && n.token && (
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={<ArrowRightLeft size={13} />}
                          onClick={() => {
                            nodeManager.setActiveNode(n.id);
                            onNodesChanged();
                          }}
                        >
                          {uiText("Switch")}
                        </Button>
                      )}
                      {needsAuth && (
                        <Button
                          size="sm"
                          variant="primary"
                          icon={<LogIn size={13} />}
                          onClick={() => {
                            setPassword("");
                            setAuthNodeId(isAuthing ? null : n.id);
                            setAuthErr("");
                          }}
                        >
                          {uiText("Sign in")}
                        </Button>
                      )}
                      {nodes.length > 1 && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="acct-remove-btn"
                          icon={<Trash2 size={14} />}
                          aria-label={uiText("Disconnect {0}", { 0: displayName })}
                          data-tooltip={uiText("Disconnect {0}", { 0: displayName })}
                          onClick={() => {
                            nodeManager.removeNode(n.id);
                            toast(uiText("Disconnected \"{0}\"", { 0: displayName }));
                            onNodesChanged();
                          }}
                        />
                      )}
                    </div>
                  )}
                </div>

                {n.lastError && n.status !== "online" && (
                  <p className="acct-err-banner">{n.lastError}</p>
                )}

                {isAuthing && (
                  <div className="node-subform">
                    <Segmented
                      block
                      aria-label={uiText("Log in or register")}
                      items={[
                        { value: "login", label: uiText("Log in") },
                        { value: "register", label: uiText("Create Account") },
                      ]}
                      value={authMode}
                      onValueChange={(v) => {
                        setAuthMode(v as "login" | "register");
                        setAuthErr("");
                      }}
                    />
                    {hasKeyIdentity && supportsKeyAuth && onKeyAuthNode && (
                      <div className="node-keyauth-box">
                        <div className="node-keyauth-info">
                          <KeyRound size={15} strokeWidth={2} />
                          <div>
                            <strong>{uiText("1-Click Unified Identity Sign-In")}</strong>
                            <small>{uiText("Authenticate with your local cryptographic key — no password shared with this node.")}</small>
                          </div>
                        </div>
                        <div className="srv-upload-row">
                          {authMode === "register" && <Input
                            placeholder={uiText("Preferred username")}
                            value={username}
                            onValueChange={setUsername}
                          />}
                          <Button
                            size="sm"
                            variant="primary"
                            loading={authBusy}
                            onClick={() => void submitKeyAuth(n)}
                          >
                            {authMode === "register" ? uiText("Register with key") : uiText("Sign in with saved key")}
                          </Button>
                        </div>
                      </div>
                    )}

                    <form
                      className="modal-stack"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void submitPasswordAuth();
                      }}
                    >
                      <Input placeholder={uiText("Username")} value={username} onValueChange={setUsername} />
                      <Input
                        type="password"
                        placeholder={authMode === "register" ? uiText("Password (8+ chars)") : uiText("Password")}
                        value={password}
                        onValueChange={setPassword}
                      />
                      {authErr && <p className="err-msg">{authErr}</p>}
                      <div className="ui-dialog-actions">
                        <Button size="sm" variant="ghost" onClick={() => setAuthNodeId(null)}>{uiText("Cancel")}</Button>
                        <Button type="submit" size="sm" variant="primary" loading={authBusy} disabled={!username.trim() || !password}>
                          {authMode === "login" ? uiText("Log in") : uiText("Register")}
                        </Button>
                      </div>
                    </form>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
