import { formatLocale } from "../lib/i18n";
import { t as uiText } from "../lib/i18n";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Lock,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UploadCloud,
  UserCheck,
  UserX,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { type Channel, type Guild, nodeApi } from "../lib/api";
import { e2eeManager, type GuildDeviceEntry, useE2ee } from "../lib/crypto/e2eeManager";
import { onAnyNode } from "../lib/events";
import { nodeManager } from "../lib/nodes";
import { isDesktop } from "../lib/session";
import { toast } from "../lib/toast";
import { Button, Input, Modal, Segmented, Spinner } from "./ui";

interface MyE2eeDevice {
  id: string;
  user_id: string;
  label: string;
  created_at: number;
  last_seen_at: number;
  revoked_at: number | null;
}

export function E2eeSecurityModal({
  open,
  onClose,
  nodeId,
  guild,
  channel,
  privateChat,
  voiceEpoch,
  allTextChannelIds,
  canManage,
  selfUserId,
  voiceEpochCode,
}: {
  open: boolean;
  onClose: () => void;
  nodeId: string;
  guild: Guild | null;
  privateChat?: { id: string; name: string } | null;
  voiceEpoch?: number | null;
  channel: Channel | null;
  allTextChannelIds: string[];
  canManage: boolean;
  selfUserId: string;
  voiceEpochCode?: string | null;
}) {
  const e2ee = useE2ee();
  const [tab, setTab] = useState<"overview" | "members" | "vault">("overview");
  const [devices, setDevices] = useState<GuildDeviceEntry[]>([]);
  const [myDevices, setMyDevices] = useState<MyE2eeDevice[]>([]);
  const [myDevicesLoading, setMyDevicesLoading] = useState(false);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rotating, setRotating] = useState(false);
  const [automatic, setAutomatic] = useState<boolean | null>(null);
  const [changingPolicy, setChangingPolicy] = useState(false);

  useEffect(() => {
    setAutomatic(null);
    if (!open || !canManage || !guild?.is_encrypted) return;
    let live = true;
    void e2eeManager.admissionAuthority(nodeId, guild.id)
      .then(data => { if (live) setAutomatic(data.enabled); })
      .catch(err => { if (live) toast(String(err), "error"); });
    return () => { live = false; };
  }, [open, canManage, nodeId, guild?.id, guild?.is_encrypted]);

  // Recovery vault state
  const [showRecovery, setShowRecovery] = useState(false);
  const recoveryReason = e2eeManager.recoveryReason(nodeId);
  const backupInput = useRef<HTMLInputElement>(null);
  const [backupFile, setBackupFile] = useState<File | null>(null);
  const [restoreInput, setRestoreInput] = useState("");
  const [ticket, setTicket] = useState("");
  const [vaultBusy, setVaultBusy] = useState(false);
  const [confirmResetIdentity, setConfirmResetIdentity] = useState(false);

  const groupId = privateChat?.id ?? channel?.id;
  const groupState = groupId ? e2eeManager.getGroupState(nodeId, groupId) : null;
  const downgradeAlert = guild ? e2eeManager.getDowngradeAlert(nodeId, guild.id) : null;
  const recoveryKey = e2eeManager.getRecoveryKey();

  const loadDirectory = useCallback(async () => {
    if (!guild || !guild.is_encrypted || !nodeId) return;
    setLoading(true);
    try {
      const list = await e2eeManager.listGuildDevices(nodeId, guild.id);
      setDevices(list);
    } catch (err) {
      setDevices([]);
      toast(String(err), "error");
    } finally {
      setLoading(false);
    }
  }, [guild, nodeId]);

  const loadMyDevices = useCallback(async () => {
    if (!nodeId) return;
    setMyDevicesLoading(true);
    try {
      const list = await nodeApi<MyE2eeDevice[]>(nodeId, "/e2ee/devices");
      setMyDevices(Array.isArray(list) ? list : []);
    } catch (err) {
      setMyDevices([]);
      toast(String(err), "error");
    } finally {
      setMyDevicesLoading(false);
    }
  }, [nodeId]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setConfirmRevokeId(null);
    void e2eeManager
      .ensureDeviceRegistered(nodeId)
      .catch(err => {
        if (!e2eeManager.recoveryReason(nodeId)) toast(String(err), "error");
      })
      .finally(() => {
        if (cancelled) return;
        void loadDirectory();
        void loadMyDevices();
      });
    return () => { cancelled = true; };
  }, [open, loadDirectory, loadMyDevices, nodeId]);

  useEffect(() => {
    if (!open) {
      setRestoreInput("");
      setBackupFile(null);
      if (backupInput.current) backupInput.current.value = "";
      setShowRecovery(false);
    } else if (recoveryReason) setTab("vault");
  }, [open, recoveryReason]);

  useEffect(() => {
    if (!open || !guild?.is_encrypted) return;
    const refresh = (data: { guild_id: string; automatic?: boolean }, node: string) => {
      if (node !== nodeId || data.guild_id !== guild.id) return;
      if (typeof data.automatic === "boolean") setAutomatic(data.automatic);
      void loadDirectory();
    };
    const requested = onAnyNode("e2ee.admission_requested", refresh);
    const updated = onAnyNode("e2ee.admission_updated", refresh);
    return () => { requested(); updated(); };
  }, [open, guild, nodeId, loadDirectory]);

  async function revokeMyDevice(d: MyE2eeDevice) {
    setBusyId(d.id);
    try {
      const revokingCurrent = d.id === e2ee.deviceId;
      await nodeApi(nodeId, `/e2ee/devices/${encodeURIComponent(d.id)}`, "DELETE");
      setConfirmRevokeId(null);
      if (revokingCurrent) {
        e2eeManager.clearSession(nodeId);
        toast(uiText("Revoked this device (\"{0}\"). Sign back in or re-initialize E2EE to register a new device.", { 0: d.label }));
      } else {
        toast(uiText("Revoked E2EE device \"{0}\"", { 0: d.label }));
      }
      await loadMyDevices();
      if (guild?.is_encrypted) {
        await loadDirectory();
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : uiText("Failed to revoke device"), "error");
    } finally {
      setBusyId(null);
    }
  }

  const pendingDevices = devices.filter((d) => d.admission_status === "pending");
  const uniqueUsers = Array.from(
    new Map(devices.map((d) => [d.user_id, d])).values(),
  );

  async function approveDevice(d: GuildDeviceEntry) {
    if (!guild) return;
    setBusyId(d.device_id);
    try {
      await e2eeManager.admitDeviceAndRotate(nodeId, guild.id, d.device_id, allTextChannelIds);
      toast(uiText("Admitted {0}'s device & rotated Post-Quantum keys", { 0: d.username }));
      await loadDirectory();
    } catch (e) {
      toast(e instanceof Error ? e.message : uiText("Failed to admit device"), "error");
    } finally {
      setBusyId(null);
    }
  }

  async function rejectDevice(d: GuildDeviceEntry) {
    if (!guild) return;
    setBusyId(d.device_id);
    try {
      await nodeApi(nodeId, `/guilds/${guild.id}/e2ee/admissions/${encodeURIComponent(d.device_id)}`, "POST", {
        approve: false,
      });
      toast(uiText("Rejected {0}'s device request", { 0: d.username }));
      await loadDirectory();
    } catch (e) {
      toast(e instanceof Error ? e.message : uiText("Failed to reject device"), "error");
    } finally {
      setBusyId(null);
    }
  }

  async function rotateNow() {
    if (!guild || !channel || rotating) return;
    setRotating(true);
    try {
      await e2eeManager.commitNewEpoch(nodeId, channel.id, "text", guild.id, true);
      toast(uiText("Post-Quantum X-Wing epoch rotated (fresh ML-KEM-768 + X25519 keys)"));
    } catch (e) {
      toast(e instanceof Error ? e.message : uiText("Key rotation failed"), "error");
    } finally {
      setRotating(false);
    }
  }

  async function backupVault() {
    setVaultBusy(true);
    try {
      await e2eeManager.backupVaultToNode(nodeId);
      toast(uiText("Encrypted Recovery Vault backed up (Zero-Knowledge Argon2id + AES-256-GCM)"));
    } catch (e) {
      toast(e instanceof Error ? e.message : uiText("Backup failed"), "error");
    } finally {
      setVaultBusy(false);
    }
  }

  async function restoreVault() {
    if (!restoreInput.trim()) return;
    setVaultBusy(true);
    try {
      if (backupFile) {
        if (backupFile.size > 65536) throw new Error(uiText("Select a Tiscord encrypted backup file."));
        await e2eeManager.importVault(nodeId, JSON.parse(await backupFile.text()), restoreInput.trim());
      } else {
        await e2eeManager.restoreVaultFromNode(nodeId, restoreInput.trim());
      }
      setRestoreInput("");
      setBackupFile(null);
      if (backupInput.current) backupInput.current.value = "";
      void loadMyDevices();
      void e2eeManager.prepareGuilds(nodeId, nodeManager.getNode(nodeId)?.cachedGuilds ?? [])
        .then(loadDirectory).catch(err => toast(String(err), "error"));
      toast(uiText("Identity restored. This device has its own new keys."));
    } catch (e) {
      toast(e instanceof Error ? e.message : uiText("Restore failed — check your Recovery Key"), "error");
    } finally {
      setVaultBusy(false);
    }
  }

  async function resetIdentity() {
    setVaultBusy(true);
    try {
      await e2eeManager.resetIdentityOnNode(nodeId);
      setConfirmResetIdentity(false);
      toast(uiText("Cryptographic identity reset and linked to this device!"));
      await loadMyDevices();
      if (guild?.is_encrypted) {
        await loadDirectory();
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : uiText("Failed to reset identity"), "error");
    } finally {
      setVaultBusy(false);
    }
  }

  const node = nodeManager.getNode(nodeId);

  return (
    <Modal open={open} onClose={onClose} title={uiText("Post-Quantum E2EE Security Center")} size="md">
      <div className="modal-stack">
        {downgradeAlert && (
          <div className="e2ee-banner danger">
            <ShieldAlert size={16} strokeWidth={2} />
            <span>{downgradeAlert}</span>
          </div>
        )}

        {!isDesktop && (
          <div className="e2ee-banner warn">
            <AlertTriangle size={15} strokeWidth={2} />
            <span>
              {uiText("Your browser stores identity secrets locally. Scripts served by this node can access them. Use a trusted desktop build for OS key storage.")}
            </span>
          </div>
        )}

        <Segmented
          block
          aria-label={uiText("Security tabs")}
          items={[
            {
              value: "overview",
              label: pendingDevices.length > 0 ? uiText("Overview ({0} Pending)", { 0: pendingDevices.length }) : uiText("Overview & Epochs"),
            },
            ...(guild ? [{ value: "members", label: uiText("Safety Numbers") }] : []),
            { value: "vault", label: uiText("Identity & Vault") },
          ]}
          value={tab}
          onValueChange={(v) => setTab(v as "overview" | "members" | "vault")}
        />

        {tab === "overview" && (
          <div className="modal-stack">
            <div className="node-card">
              <div className="node-card-top">
                <div className="node-card-title">
                  <ShieldCheck size={16} style={{ color: "#23a55a" }} />
                  <strong>{uiText("End-to-end encryption · X-Wing")}</strong>
                </div>
                <span className="node-tag pq">FIPS 203</span>
              </div>
              <div className="node-card-sub">
                {uiText("New messages and files are protected. Older messages sent before encryption was enabled remain unencrypted.")}
              </div>
              <div className="node-card-sub">
                {uiText("KEM:")} <b>ML-KEM-768 + X25519 (X-Wing)</b> {uiText("· AEAD:")} <b>AES-256-GCM</b> {uiText("· Signatures:")} <b>Ed25519</b> {uiText("· Voice:")} <b>{uiText("LiveKit SFrame 256-bit")}</b>
              </div>
              <div className="node-card-sub">
                {uiText("Engine:")} <b>{e2ee.nativeCrypto ? uiText("Native signing and WebCrypto") : "WebCrypto + @noble/post-quantum"}</b>{" "}
                {uiText("· Key Storage:")} <b>{e2ee.keychainBacked ? uiText("OS Native Keychain") : isDesktop ? uiText("Unavailable") : uiText("Browser Local Storage")}</b>
              </div>
            </div>

            {(channel || privateChat) && !groupState && <p className="set-hint">{uiText("Preparing keys…")}</p>}
            {groupState && (channel || privateChat) && (
              <div className="node-card">
                <div className="node-card-top">
                  <div className="node-card-title">
                    <Lock size={14} style={{ color: "#23a55a" }} />
                    <strong>
                      {privateChat?.name ?? "#" + channel?.name} {uiText("· Epoch #")}{groupState.currentEpoch}
                    </strong>
                  </div>
                  {channel && guild && (
                    <Button size="sm" variant="secondary" loading={rotating} icon={<RefreshCw size={13} />} onClick={() => void rotateNow()}>
                      {uiText("Rotate PQ Keys")}
                    </Button>
                  )}
                </div>
                <div className="node-card-sub">
                  {uiText("Admitted devices in epoch:")} <b>{groupState.roster.length}</b> {uiText("· Auto-ratchets via X-Wing every 50 messages")}
                </div>
                {groupState.verificationCode && (
                  <>
                    <small className="set-hint">{uiText("Epoch Verification Code (compare out-of-band with peers):")}</small>
                    <div className="e2ee-safety-grid">
                      {groupState.verificationCode.split(" ").map((grp, i) => (
                        <span key={i}>{grp}</span>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {voiceEpochCode && (
              <div className="node-card">
                <div className="node-card-title">
                  <Shield size={14} style={{ color: "#23a55a" }} />
                  <strong>{uiText("Voice verification code")}{voiceEpoch ? uiText(" · Epoch #{0}", { 0: voiceEpoch }) : ""}</strong>
                </div>
                <div className="e2ee-safety-grid">
                  {voiceEpochCode.split(" ").map((grp, i) => (
                    <span key={i}>{grp}</span>
                  ))}
                </div>
              </div>
            )}

            {guild?.is_encrypted && (
              <div className="node-card">
                <div className="node-card-top">
                  <strong>{uiText("Pending devices (")}{pendingDevices.length})</strong>
                  <Button size="sm" variant="ghost" loading={loading} icon={<RefreshCw size={13} />} onClick={() => void loadDirectory()}>
                    {uiText("Refresh")}
                  </Button>
                </div>
                {canManage && <>
                  <label>
                    <input
                      type="checkbox"
                      checked={!!automatic}
                      disabled={changingPolicy || automatic === null || !!recoveryReason}
                      onChange={event => {
                        const enabled = event.target.checked;
                        setChangingPolicy(true);
                        void e2eeManager.setAutoAdmission(nodeId, guild.id, enabled)
                          .then(() => { setAutomatic(enabled); void loadDirectory(); })
                          .catch(err => toast(String(err), "error"))
                          .finally(() => setChangingPolicy(false));
                      }}
                    />{" "}
                    {uiText("Automatically admit member devices even when I’m offline")}
                  </label>
                  <p className="set-hint">
                    {uiText("This authorizes the server to approve new and pending devices for its members. Turning it off keeps existing approvals.")}
                  </p>
                </>}
                {!automatic && canManage && <p className="set-hint">
                  {uiText("Verify the device fingerprint with its owner before approving it.")}
                </p>}
                {guild.e2ee_admission_mode === "signed_ticket" && !canManage && (
                  <div className="srv-upload-row">
                    <Input placeholder={uiText("Single-use ticket from the server owner")} value={ticket} onValueChange={setTicket} />
                    <Button disabled={!ticket.trim()} onClick={() => e2eeManager.redeemTicket(nodeId, guild.id, ticket.trim())
                      .then(() => { setTicket(""); void loadDirectory(); }).catch(err => toast(String(err), "error"))}>{uiText("Redeem")}</Button>
                  </div>
                )}
                {pendingDevices.length === 0 ? (
                  <p className="set-hint">{uiText("No pending device admission requests.")}</p>
                ) : (
                  pendingDevices.map((d) => (
                    <div key={d.device_id} className="node-subform">
                      <div className="node-card-top">
                        <div>
                          <strong>{d.username}</strong> · <small>{d.device_label}</small>
                          <div className="node-card-sub">
                            {uiText("Fingerprint:")} <code>{d.fingerprint ?? uiText("unlinked")}</code>
                            <div>{uiText("Device")} {d.device_id}</div>
                          </div>
                        </div>
                        {canManage && (
                          <div className="node-card-actions">
                            {guild.e2ee_admission_mode === "signed_ticket" && (
                              <Button size="sm" onClick={() => e2eeManager.signAdmission(nodeId, guild.id, d.device_id)
                                .then(proof => navigator.clipboard.writeText(proof)).then(() => toast(uiText("Device ticket copied")))
                                .catch(err => toast(String(err), "error"))}>{uiText("Copy signed ticket")}</Button>
                            )}
                            <Button
                              size="sm"
                              variant="primary"
                              loading={busyId === d.device_id}
                              icon={<UserCheck size={13} />}
                              onClick={() => void approveDevice(d)}
                            >
                              {uiText("Approve & Grant Keys")}
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              loading={busyId === d.device_id}
                              icon={<UserX size={13} />}
                              onClick={() => void rejectDevice(d)}
                            >
                              {uiText("Reject")}
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        )}

        {tab === "members" && (
          <div className="node-list">
            {uniqueUsers.length === 0 ? (
              <p className="set-hint">{uiText("Open an encrypted server to verify member Safety Numbers.")}</p>
            ) : (
              uniqueUsers.map((u) => {
                const isSelf = u.user_id === selfUserId;
                const trust = e2eeManager.getPeerTrust(nodeId, u.user_id);
                const sn = !isSelf && u.identity_pubkey ? e2eeManager.getSafetyNumberWith(u.identity_pubkey) : null;
                const userDevices = devices.filter((d) => d.user_id === u.user_id);
                return (
                  <div key={u.user_id} className="node-card">
                    <div className="node-card-top">
                      <div className="node-card-title">
                        <strong>{u.username}</strong>
                        {isSelf && <span className="node-tag primary">{uiText("You")}</span>}
                        {trust?.verified && (
                          <span className="node-tag pq">
                            <CheckCircle2 size={11} /> {uiText("Verified")}
                          </span>
                        )}
                        {trust?.changedWarning && (
                          <span className="node-tag" style={{ background: "var(--bad-soft)", color: "var(--bad)" }}>
                            {uiText("Key Changed!")}
                          </span>
                        )}
                      </div>
                      {!isSelf && u.identity_pubkey && !trust?.verified && (
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={<Check size={13} />}
                          onClick={() => {
                            e2eeManager.markPeerVerified(nodeId, u.user_id);
                            toast(uiText("Marked {0} as cryptographically verified", { 0: u.username }));
                          }}
                        >
                          {uiText("Mark Verified")}
                        </Button>
                      )}
                    </div>
                    <div className="node-card-sub">
                      {uiText("Devices:")} {userDevices.map((d) => `${d.device_label} (${uiText(d.admission_status ?? "none")})`).join(", ")}
                    </div>
                    {sn && (
                      <div className="e2ee-safety-grid">
                        {sn.split(" ").map((g, idx) => (
                          <span key={idx}>{g}</span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {tab === "vault" && (
          <div className="modal-stack">
            <div className="node-card">
              <strong>{uiText("Optional backup restore")}</strong>
              {recoveryReason && <p role="alert">{recoveryReason}</p>}
              <p className="set-hint">
                {uiText("Password accounts sync their identity at sign-in. Use this only for an older or key-only account. Leave the file empty to use a saved recovery vault.")}
              </p>
              <label>
                {uiText("Encrypted backup (optional)")}{" "}
                <input ref={backupInput} type="file" accept=".json" onChange={e => setBackupFile(e.target.files?.[0] ?? null)} />
              </label>
              <div className="srv-upload-row">
                <Input type="password" autoComplete="off" placeholder={uiText("Recovery key")} value={restoreInput} onValueChange={setRestoreInput} />
                <Button size="sm" variant="primary" loading={vaultBusy} disabled={!restoreInput.trim()} onClick={() => void restoreVault()}>
                  {backupFile ? uiText("Restore from file") : uiText("Restore from server")}
                </Button>
              </div>
            </div>
            {!recoveryReason && <>
            <div className="node-card">
              <div className="node-card-title">
                <KeyRound size={15} />
                <strong>{uiText("Unified Cryptographic Identity")}</strong>
              </div>
              <div className="node-card-sub">
                {uiText("Fingerprint:")} <code>{e2ee.fingerprint ?? uiText("Initializing...")}</code>
              </div>
              <div className="node-card-sub">
                {uiText("Device ID:")} <code>{e2ee.deviceId ?? "—"}</code>
              </div>
              <div className="node-card-sub">
                {uiText("Active Node:")} <b>{node ? nodeManager.nodeDisplayName(node) : uiText("Current")}</b>
              </div>
            </div>

            <div className="node-card">
              <div className="node-card-top">
                <strong>{uiText("My Registered E2EE Devices (")}{myDevices.filter((d) => !d.revoked_at).length})</strong>
                <Button size="sm" variant="ghost" loading={myDevicesLoading} icon={<RefreshCw size={13} />} onClick={() => void loadMyDevices()}>
                  {uiText("Refresh")}
                </Button>
              </div>
              <p className="set-hint">
                {uiText("Revoking a device permanently removes it from future Post-Quantum key rotations.")}
              </p>
              {myDevices.filter((d) => !d.revoked_at).length === 0 ? (
                <p className="set-hint">{myDevicesLoading ? <span role="status" aria-label={uiText("Loading devices")}><Spinner /></span> : uiText("No active E2EE devices registered on this node.")}</p>
              ) : (
                myDevices
                  .filter((d) => !d.revoked_at)
                  .map((d) => {
                    const isCurrent = d.id === e2ee.deviceId;
                    const confirming = confirmRevokeId === d.id;
                    return (
                      <div key={d.id} className="node-subform">
                        <div className="node-card-top">
                          <div>
                            <strong>{d.label}</strong>{" "}
                            {isCurrent && <span className="node-tag primary">{uiText("This device")}</span>}
                            <div className="node-card-sub">
                              {uiText("Device")} <code>{d.id}</code> {uiText("· Added")} {new Date(d.created_at * 1000).toLocaleDateString(formatLocale())}
                            </div>
                          </div>
                          <div className="node-card-actions">
                            {confirming ? (
                              <>
                                <Button
                                  size="sm"
                                  variant="danger"
                                  loading={busyId === d.id}
                                  icon={<Trash2 size={13} />}
                                  onClick={() => void revokeMyDevice(d)}
                                >
                                  {uiText("Confirm revoke")}
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => setConfirmRevokeId(null)}>
                                  {uiText("Cancel")}
                                </Button>
                              </>
                            ) : (
                              <Button
                                size="sm"
                                variant="danger"
                                icon={<Trash2 size={13} />}
                                onClick={() => setConfirmRevokeId(d.id)}
                              >
                                {uiText("Revoke")}
                              </Button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
              )}
            </div>

            <div className="node-card">
              <strong>{uiText("Master Recovery Key (Keep Offline!)")}</strong>
              <p className="set-hint">
                {uiText("This key protects optional recovery exports. Password sign-in syncs your identity separately and requires a trusted authentication server.")}
              </p>
              <div className="srv-upload-row">
                <Input
                  readOnly
                  value={showRecovery ? (recoveryKey ?? "") : "••••••-••••••-••••••-••••••-••••••-••••••-••••••-••••••"}
                />
                <Button size="sm" variant="secondary" onClick={() => setShowRecovery((s) => !s)}>
                  {showRecovery ? uiText("Hide") : uiText("Reveal")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Copy size={13} />}
                  onClick={() => {
                    if (recoveryKey) {
                      void navigator.clipboard?.writeText(recoveryKey);
                      toast(uiText("Recovery Key copied — store it offline safely!"));
                    }
                  }}
                >
                  {uiText("Copy")}
                </Button>
              </div>
              <div className="node-card-actions">
                <Button size="sm" variant="primary" loading={vaultBusy} icon={<UploadCloud size={14} />} onClick={() => void backupVault()}>
                  {uiText("Backup Encrypted Vault to Node")}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => e2eeManager.exportVault(nodeId).then(vault => {
                  const link = document.createElement("a");
                  link.href = URL.createObjectURL(new Blob([JSON.stringify(vault)], {type:"application/json"}));
                  link.download = "tiscord-recovery.json";
                  link.click();
                  window.setTimeout(() => URL.revokeObjectURL(link.href), 5000);
                }).catch(err => toast(String(err), "error"))}>{uiText("Download encrypted backup")}</Button>
                <p className="set-hint">{uiText("For key-only sign-in, save this file and the recovery key separately. The backup restores your identity. Message history keys stay on this device.")}</p>
              </div>
            </div>

            </>}
            <div className="node-card">
              <strong>{uiText("Reset Identity on This Device")}</strong>
              <p className="set-hint">
                {uiText("Lost access to your old device or Recovery Key? Resetting replaces the cryptographic identity linked to your account with this device's key and revokes older devices so you can send messages and join voice again.")}
              </p>
              <div className="node-card-actions">
                {confirmResetIdentity ? (
                  <>
                    <Button size="sm" variant="danger" loading={vaultBusy} onClick={() => void resetIdentity()}>
                      {uiText("Confirm Identity Reset")}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirmResetIdentity(false)}>
                      {uiText("Cancel")}
                    </Button>
                  </>
                ) : (
                  <Button size="sm" variant="danger" onClick={() => setConfirmResetIdentity(true)}>
                    {uiText("Reset Cryptographic Identity")}
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
