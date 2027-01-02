// Run from apps/ui with node --test tests/protocol.test.mjs after cargo build -p tiscord-server.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer as tcpServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { createServer } from 'vite';

const storage = () => {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key,v) => values.set(key,v), removeItem: key => values.delete(key) };
};
const socket = tcpServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const bind = "127.0.0.1:" + socket.address().port;
socket.close();
await once(socket, "close");
const origin = "http://" + bind;
Object.defineProperty(globalThis, "localStorage", { value: storage(), configurable: true });
Object.defineProperty(globalThis, "sessionStorage", { value: storage(), configurable: true });
globalThis.location = { origin };
globalThis.window = { setTimeout, clearTimeout, setInterval, clearInterval };
const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: {noDiscovery: true}, appType: "custom" });
after(() => vite.close());
const { nodeManager: nodes, inviteLink, parseInviteInput } = await vite.ssrLoadModule("/src/lib/nodes.ts");
const { resolveDrop } = await vite.ssrLoadModule("/src/lib/sort.ts");
const { e2eeManager: keys } = await vite.ssrLoadModule("/src/lib/crypto/e2eeManager.ts");
nodes.connectSocket = () => {};
const nid = nodes.getActiveNodeId();
const request = (path, method, body) => nodes.request(nid, path, method, body);

test("invite URLs keep node, destination and optional E2EE ticket", () => {
  const link = inviteLink("abc123", nid, "voice-id");
  assert.deepEqual(parseInviteInput(link + "#ticket=abc%2Bdef"), {
    code: "abc123", nodeUrl: origin, ticket: "abc+def", channelId: "voice-id",
  });
  assert.equal(parseInviteInput(inviteLink("abc123", nid)).channelId, undefined);
  assert.equal(parseInviteInput("abc123@node.example").nodeUrl, "https://node.example");
  assert.equal(parseInviteInput("abc123").code, "abc123");
  assert.equal(parseInviteInput("tiscord://join?node=node.example&code=abc&channel=text").channelId, "text");
});

test("sort destinations respect channel buckets and voice moves", () => {
  const text = {kind: "channel", id: "general", chKind: "text", categoryId: null};
  assert.equal(resolveDrop(text, "channel", "general", true, "text"), null);
  assert.equal(resolveDrop(text, "channel", "lobby", true, "voice"), null);
  assert.equal(resolveDrop(text, "channel", "lobby", true, "voice", true).position, "after");
  assert.equal(resolveDrop(text, "uncat", "voice", false), null);
  assert.equal(resolveDrop(text, "category", "empty", false).position, "inside");
  const member = {kind: "vmember", userId: "user", fromChannelId: "lobby"};
  assert.equal(resolveDrop(member, "channel", "lobby", false, "voice"), null);
  assert.equal(resolveDrop(member, "channel", "general", false, "text"), null);
  assert.equal(resolveDrop(member, "channel", "other", false, "voice").position, "inside");
  for (const kind of ["role", "guild", "category"]) {
    const source = {kind, id: "a"};
    assert.equal(resolveDrop(source, kind, "b", false).position, "before");
    assert.equal(resolveDrop(source, kind, "b", true).position, "after");
    assert.equal(resolveDrop(source, kind, "a", true), null);
  }
});

test("failed writes are not replayed and an unrelated mirror receives no credentials", async () => {
  const original = globalThis.fetch;
  const calls = [];
  nodes.getNode(nid).fallbackUrls = ["https://other.invalid"];
  nodes.getNode(nid).serverNodeId = "pinned";
  nodes.getNode(nid).token = "test-token";
  globalThis.fetch = async (url, opts) => {
    calls.push({url, opts});
    if (url.startsWith(origin)) throw Error("offline");
    return Response.json({node_id: "other"});
  };
  try {
    await assert.rejects(request("/guilds","POST",{}));
    assert.equal(calls.length, 1);
    await assert.rejects(request("/guilds"));
    assert.equal(calls.length, 3);
    assert.equal(calls.at(-1).opts.headers?.authorization, undefined);
    assert.equal(nodes.getNode(nid).serverNodeId, "pinned");
  } finally {
    globalThis.fetch = original;
    nodes.getNode(nid).serverNodeId = null;
    nodes.getNode(nid).token = null;
    nodes.getNode(nid).fallbackUrls = [];
  }
});

test("startup returns the refreshed node while a saved endpoint stalls", async () => {
  const original = globalThis.fetch;
  const before = nodes.getSnapshot();
  const originalNode = before.nodes[0];
  const stalled = { ...originalNode, token: "cached", user: {id:"old"} };
  const host = "https://ready.invalid";
  const ready = { ...originalNode, id:"ready", url:host, activeUrl:host, token:"ready-token" };
  let release;
  const held = new Promise(resolve => { release = resolve; });
  globalThis.fetch = async (url, opts) => {
    if (url.startsWith(origin)) await held;
    if (url.endsWith("/node/info")) return Response.json({node_id:"server", capabilities:[]});
    assert.ok(opts.signal, "authenticated refresh should have a deadline");
    return Response.json({token:"renewed",user:{id:"fresh"}});
  };
  before.nodes.splice(0,1,stalled,ready);
  try {
    assert.equal(await Promise.race([nodes.bootAllAuthenticatedNodes(), sleep(500,"timed out")]),"ready");
    assert.equal(nodes.getNode("ready").user.id,"fresh");
  } finally {
    release();
    await sleep(20);
    nodes.stopHealthLoop();
    nodes.removeNode("ready");
    nodes.setNodeAuth(nid,null,null);
    nodes.getNode(nid).serverNodeId = null;
    globalThis.fetch = original;
  }
});

async function startTestServer(t) {
  keys.clearSession(nid);
  nodes.setNodeAuth(nid, null, null);
  nodes.getNode(nid).serverNodeId = null;
  nodes.getNode(nid).communityId = undefined;
  const dir = await mkdtemp(join(tmpdir(), "tiscord-protocol-"));
  const exe = process.env.TISCORD_BIN || resolve("../../../server/target/debug/tiscord-server" + (process.platform === "win32" ? ".exe" : ""));
  const child = spawn(exe, [], {cwd: dir, windowsHide:true, stdio: ["ignore","ignore","inherit"], env: {
    ...process.env, TISCORD_BIND: bind, TISCORD_PUBLIC_URL: origin, TISCORD_SEED_DEFAULT_GUILD: "false",
    DATABASE_URL: "sqlite://test.db?mode=rwc", TISCORD_JWT_SECRET: crypto.randomUUID(), TISCORD_UPLOAD_DIR:"uploads",
  }});
  t.after(async () => {
    if (child.exitCode === null && child.pid) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
    await rm(dir, {recursive:true, force:true});
  });
  await once(child, "spawn");
  const startupDeadline = Date.now() + 20000;
  while (!nodes.getNode(nid).serverNodeId && Date.now() < startupDeadline) {
    assert.equal(child.exitCode, null, "test server exited before startup");
    await sleep(100);
    await nodes.refreshNodeInfo(nid);
  }
  assert.ok(nodes.getNode(nid).serverNodeId, "test server did not start within 20 seconds");
}

test("signed device admission, epoch binding, encrypted edits and offline recovery", async t => {
  await startTestServer(t);
  const realRequest = nodes.request.bind(nodes);
  nodes.request = async (id, path, ...args) => {
    const result = await realRequest(id, path, ...args);
    if (path === "/auth/key/challenge") result.host = "https://wrong.invalid";
    return result;
  };
  await assert.rejects(keys.authenticateNodeWithKey(nid, "alice_crypto"), /challenge does not match/);
  nodes.request = realRequest;
  await assert.rejects(keys.authenticateNodeWithKey(nid, "alice_crypto", true), /not linked/);
  const alice = await keys.authenticateNodeWithKey(nid, "alice_crypto");
  const a = await keys.ensureIdentity(nid);
  const stored = localStorage.getItem("tiscord.e2ee.identity.v1");
  assert.equal(JSON.parse(stored).deviceId, a.deviceId);
  assert.ok(Buffer.byteLength(stored,"utf16le") < 2560);
  const guild = await request("/guilds","POST",{name:"Crypto test",is_encrypted:true,e2ee_admission_mode:"signed_ticket"});
  const gid = guild.id;
  nodes.setCachedGuilds(nid,[guild]);
  keys.observeGuilds(nid,[guild]);
  const channels = await request("/guilds/"+gid+"/channels");
  const cid = channels.find(ch => ch.kind === "text").id;
  const voice = channels.find(ch => ch.kind === "voice").id;
  await assert.rejects(keys.encryptFileForUpload(new File(["broken"],"photo.jpg",{type:"image/jpeg"})),/metadata/);
  const sync = () => keys.syncGroup(nid,cid,"text",gid);
  const encrypt = text => keys.encryptPayloadForGroup(nid,cid,"text",{v:1,text},gid);
  const decrypt = (m, author = alice.user.id) => keys.decryptMessageContent(nid,cid,m.id,m.content,author,m.sender_device_id,m.e2ee_epoch,"text",gid);
  const url = "/channels/"+cid+"/messages";
  const first = await request(url,"POST",await encrypt("first"));
  assert.equal((await decrypt(first)).payload.text,"first");
  const edited = await request(url+"/"+first.id,"PATCH",await encrypt("other"));
  assert.equal(edited.content.length, first.content.length);
  assert.equal((await decrypt(edited)).payload.text,"other");
  assert.equal((await decrypt(edited,"wrong-user")).ok,false);
  const forged = await encrypt("forged");
  forged.content = JSON.stringify({...JSON.parse(forged.content),sig:"invalid"});
  await assert.rejects(request(url,"POST",forged));
  const login = async account => {
    keys.clearSession(nid);
    nodes.setNodeAuth(nid,account.token,account.user);
    nodes.setCachedGuilds(nid,[guild]);
    await keys.ensureDeviceRegistered(nid);
  };
  const bob = await request("/auth/register","POST",{username:"bob_crypto",password:crypto.randomUUID()});
  await login(bob);
  const b = await keys.ensureIdentity(nid);
  assert.notEqual(a.deviceId,b.deviceId);
  assert.equal(keys.getCachedDecrypted(nid,cid,edited.id),null);
  await request("/guilds/join","POST",{code:guild.invite_code});
  assert.equal((await sync()).pendingAdmission,true);
  await assert.rejects(encrypt("pending"));
  assert.equal(await keys.deriveVoiceKeysForChannel(nid,voice,gid,[bob.user.id]),null);
  await assert.rejects(keys.redeemTicket(nid,gid,"fake"));
  await login(alice);
  nodes.request = async (id,path,...args) => {
    const result = await realRequest(id,path,...args);
    if (path.endsWith("/e2ee/devices")) result.find(d => d.device_id === b.deviceId).identity_sig = "bad";
    return result;
  };
  await assert.rejects(keys.signAdmission(nid,gid,b.deviceId),/Invalid device binding/);
  nodes.request = realRequest;
  const ticket = await keys.signAdmission(nid,gid,b.deviceId);
  await login(bob);
  await keys.redeemTicket(nid,gid,ticket);
  await assert.rejects(keys.redeemTicket(nid,gid,ticket));
  await login(alice);
  const voiceKeys = await keys.deriveVoiceKeysForChannel(nid,voice,gid,[alice.user.id]);
  assert.ok(voiceKeys.keys.has(bob.user.id));
  const next = await request(url,"POST",await encrypt("hello"));
  assert.equal(next.e2ee_epoch,2);
  const stale = await encrypt("stale");
  await login(bob);
  for (const [field, reason] of [["prev_epoch_hash",/epoch chain/], ["signature",/signer/], ["wrapped_secret",/device wrap/]]) {
    nodes.request = async (id,path,...args) => {
      const result = await realRequest(id,path,...args);
      if (path.includes("/state?")) result.commits.at(-1)[field] = "invalid";
      return result;
    };
    await assert.rejects(sync(),reason);
  }
  nodes.request = realRequest;
  // Simulate a pre-fix signed roster that omitted Bob's proof. Only the exact
  // owner-signed admission from the directory can complete that record.
  const engine = await vite.ssrLoadModule("/src/lib/crypto/pqEngine.ts");
  let badProof = true;
  nodes.request = async (id,path,...args) => {
    const result = await realRequest(id,path,...args);
    if (path.includes("/state?")) {
      const c = result.commits.at(-1);
      const roster = JSON.parse(c.roster_json);
      const member = roster.find(r => r.device_id === b.deviceId);
      delete member.ticket_id;
      delete member.ticket_proof;
      c.roster_json = JSON.stringify(roster);
      c.roster_hash = engine.sha256Hex(c.roster_json);
      c.signature = engine.ed25519Sign(a.deviceSignSecretB64, engine.commitHeaderMessage(
        cid,c.epoch,c.prev_epoch_hash,c.roster_hash,c.wraps_hash,c.committer_user_id,c.committer_device_id));
    } else if (badProof && path.endsWith("/e2ee/devices")) {
      result.find(r => r.device_id === b.deviceId).ticket_proof = "invalid";
    }
    return result;
  };
  await assert.rejects(sync(), /Cannot verify a device approval/);
  badProof = false;
  assert.equal((await decrypt(next)).payload.text,"hello");
  nodes.request = realRequest;
  const receiver = await keys.deriveVoiceKeysForChannel(nid,voice,gid,[bob.user.id]);
  assert.deepEqual(receiver.keys.get(alice.user.id),voiceKeys.keys.get(alice.user.id));
  assert.equal((await decrypt(edited)).ok,false);
  const version = keys.getSnapshot().version;
  await sync();
  assert.equal(keys.getSnapshot().version,version);
  const state = await request("/e2ee/groups/"+cid+"/state?device_id="+b.deviceId);
  assert.ok(state.commits.at(-1).package_id);
  assert.equal(localStorage.getItem("tiscord.prekey."+state.commits.at(-1).package_id),null);
  await request("/e2ee/devices/"+b.deviceId,"DELETE");
  await assert.rejects(login(bob), /revoked/);
  assert.match(keys.recoveryReason(nid), /revoked/);
  await login(alice);
  await assert.rejects(request(url,"POST",stale));
  assert.equal((await encrypt("after revocation")).e2ee_epoch,3);
  const rotated = await keys.deriveVoiceKeysForChannel(nid,voice,gid,[alice.user.id]);
  assert.equal(rotated.keys.has(bob.user.id),false);
  assert.notDeepEqual(rotated.keys.get(alice.user.id),voiceKeys.keys.get(alice.user.id));
  keys.observeGuilds(nid,[{...guild,is_encrypted:false}]);
  await assert.rejects(encrypt("downgrade"),/downgrade/);
  keys.observeGuilds(nid,[guild]);
  const vault = await keys.exportVault(nid);
  keys.clearSession(nid);
  nodes.setNodeAuth(nid,null,null);
  await keys.importVault(nid,vault,a.recoveryKey);
  const recovered = await keys.authenticateNodeWithKey(nid);
  assert.equal(recovered.user.id,alice.user.id);
  assert.notEqual((await keys.ensureIdentity(nid)).deviceId,a.deviceId);
  nodes.setCachedGuilds(nid,[guild]);
  await request(url,"POST",await encrypt("new owner device"));
  await keys.backupVaultToNode(nid);

  // A fresh profile with an authenticated session must restore, never relink
  // a random identity or overwrite the owner's existing backup.
  keys.clearSession(nid);
  nodes.setNodeAuth(nid,null,null);
  Object.defineProperty(globalThis, "localStorage", { value: storage(), configurable: true });
  await assert.rejects(keys.authenticateNodeWithKey(nid, undefined, true), /No saved identity/);
  await assert.rejects(login(recovered), /Restore your existing identity/);
  await assert.rejects(keys.backupVaultToNode(nid), /Restore/);
  assert.equal(localStorage.getItem("tiscord.e2ee.identity.v1"),null);
  await keys.restoreVaultFromNode(nid,a.recoveryKey);
  const restored = await keys.ensureIdentity(nid);
  assert.equal(restored.identityPublicB64,a.identityPublicB64);
  assert.notEqual(restored.deviceId,a.deviceId);
  assert.equal(keys.recoveryReason(nid),undefined);
  await request(url,"POST",await encrypt("owner restored"));
  assert.equal((await keys.deriveVoiceKeysForChannel(nid,voice,gid,[alice.user.id])).keys.has(alice.user.id),true);

  const credentials = {username:"carol_crypto",password:crypto.randomUUID()};
  const carol = await request("/auth/register","POST",credentials);
  await keys.startPasswordSession(nid,carol,credentials.password);
  nodes.setCachedGuilds(nid,[guild]);
  await request("/guilds/join","POST",{code:guild.invite_code});
  await keys.prepareGuilds(nid,[guild]);
  const carolDevice = (await keys.ensureIdentity(nid)).deviceId;
  const voiceToken = () => request("/channels/"+voice+"/voice-token","POST",{device_id:carolDevice});
  await assert.rejects(voiceToken(), /admission/);
  await login(recovered);
  await keys.prepareGuilds(nid,[guild]);
  assert.equal((await keys.listGuildDevices(nid,gid)).find(d => d.device_id === carolDevice).admission_status,"pending");
  assert.equal((await keys.admissionAuthority(nid,gid)).enabled,false);
  await assert.rejects(request("/guilds/"+gid+"/e2ee/authority","PUT",{enabled:true,signature:"fake"}),/authorization/);
  await keys.setAutoAdmission(nid,gid,true);
  await login(carol);
  await assert.rejects(keys.setAutoAdmission(nid,gid,false),/owner/);
  await keys.prepareGuilds(nid,[guild]);
  assert.equal((await voiceToken()).can_speak,true);
  const newcomerVoice = await keys.deriveVoiceKeysForChannel(nid,voice,gid,[alice.user.id, carol.user.id]);
  // An otherwise valid signed commit without the admission must not get
  // persisted, or every fresh installation would fail to replay this group.
  const carolIdentity = await keys.ensureIdentity(nid);
  nodes.request = async (id,path,method,body,...rest) => {
    if (path.endsWith("/commit")) {
      const roster = JSON.parse(body.roster_json);
      delete roster.find(d => d.device_id === carolDevice).ticket_proof;
      const roster_json = JSON.stringify(roster);
      const roster_hash = engine.sha256Hex(roster_json);
      const signature = engine.ed25519Sign(carolIdentity.deviceSignSecretB64, engine.commitHeaderMessage(
        cid,body.epoch,body.prev_epoch_hash,roster_hash,body.wraps_hash,carol.user.id,carolDevice));
      await assert.rejects(realRequest(id,path,method,{...body,roster_json,roster_hash,signature}), /signed device admission/);
    }
    return realRequest(id,path,method,body,...rest);
  };
  const hello = await request(url,"POST",await encrypt("new member"));
  nodes.request = realRequest;
  assert.equal((await request("/me/vault")).exists,false);
  await login(recovered);
  assert.equal((await decrypt(hello,carol.user.id)).payload.text,"new member");
  const ownerVoice = await keys.deriveVoiceKeysForChannel(nid,voice,gid,[carol.user.id]);
  assert.deepEqual(ownerVoice.keys.get(carol.user.id),newcomerVoice.keys.get(carol.user.id));

  // No owner client, recovery file or recovery key is available here.
  keys.clearSession(nid);
  nodes.setNodeAuth(nid,null,null);
  Object.defineProperty(globalThis, "localStorage", { value: storage(), configurable: true });
  const signedIn = await request("/auth/login","POST",credentials);
  await keys.startPasswordSession(nid,signedIn,credentials.password);
  nodes.setCachedGuilds(nid,[guild]);
  await assert.rejects(keys.importVault(nid,vault,a.recoveryKey), /different account/);
  const other = await keys.ensureIdentity(nid);
  assert.notEqual(other.deviceId,carolDevice);
  assert.equal(other.identityPublicB64,carolIdentity.identityPublicB64);
  assert.equal(await keys.requestGuildAdmission(nid,gid),"admitted");
  await request(url,"POST",await encrypt("second device"));
});

test("password-only owner, offline admission, password changes and policy retirement", async t => {
  await startTestServer(t);
  const fresh = () => {
    keys.clearSession(nid);
    nodes.setNodeAuth(nid,null,null);
    Object.defineProperty(globalThis,"localStorage",{value:storage(),configurable:true});
  };
  const signIn = async (credentials, mode = "login") => {
    const result = await request("/auth/"+mode,"POST",credentials);
    await keys.startPasswordSession(nid,result,credentials.password);
    return result;
  };
  fresh();
  const credentials = {username:"offline_owner", password:" "+crypto.randomUUID()+" "};
  const owner = await signIn(credentials,"register");
  const original = await keys.ensureIdentity(nid);
  const guild = await request("/guilds","POST",{name:"Offline",is_encrypted:true,e2ee_admission_mode:"admin_approve"});
  const gid = guild.id;
  const channels = await request("/guilds/"+gid+"/channels");
  const text = channels.find(ch => ch.kind === "text").id;
  const voice = channels.find(ch => ch.kind === "voice").id;
  const send = async value => request("/channels/"+text+"/messages","POST",
    await keys.encryptPayloadForGroup(nid,text,"text",{v:1,text:value},gid));
  await keys.setAutoAdmission(nid,gid,true);
  nodes.setCachedGuilds(nid,[guild]);
  await send("before");
  await request("/auth/logout","POST");
  fresh();

  const member = await signIn({username:"offline_member",password:crypto.randomUUID()},"register");
  await request("/guilds/join","POST",{code:guild.invite_code});
  nodes.setCachedGuilds(nid,[guild]);
  await keys.prepareGuilds(nid,[guild]);
  const device = (await keys.ensureIdentity(nid)).deviceId;
  assert.equal((await request("/channels/"+voice+"/voice-token","POST",{device_id:device})).can_speak,true);
  const memberVoice = await keys.deriveVoiceKeysForChannel(nid,voice,gid,[member.user.id]);
  const first = await send("owner offline");
  const proof = (await keys.listGuildDevices(nid,gid)).find(d => d.device_id === device);
  assert.match(proof.ticket_proof,/^auto1[.]/);
  const authority = {uid:owner.user.id,master:original.identityPublicB64};
  assert.equal(keys.validAdmission(gid,authority,proof),true);
  assert.equal(keys.validAdmission("different",authority,proof),false);
  assert.equal(keys.validAdmission(gid,authority,{...proof,ticket_id:"other"}),false);
  fresh();

  const restored = await signIn(credentials);
  assert.equal(restored.user.id,owner.user.id);
  const second = await keys.ensureIdentity(nid);
  assert.equal(second.identityPublicB64,original.identityPublicB64);
  assert.notEqual(second.deviceId,original.deviceId);
  assert.notEqual(second.recoveryKey,credentials.password);
  nodes.setCachedGuilds(nid,[guild]);
  await keys.setAutoAdmission(nid,gid,false);
  await send("owner returned");
  const ownerVoice = await keys.deriveVoiceKeysForChannel(nid,voice,gid,[member.user.id]);
  assert.ok(ownerVoice.keys.has(owner.user.id) && memberVoice.keys.has(owner.user.id));
  assert.ok(first.e2ee_epoch);
  const next = crypto.randomUUID();
  const pwRes = await request("/me/password","POST",{current_password:credentials.password,new_password:next,
    password_identity:await keys.sealPasswordIdentity(nid,next)});
  if (pwRes.token) nodes.setNodeAuth(nid,pwRes.token,restored.user);
  fresh();
  await assert.rejects(request("/auth/login","POST",credentials));
  await signIn({...credentials,password:next});
  nodes.setCachedGuilds(nid,[guild]);
  assert.equal((await keys.ensureIdentity(nid)).identityPublicB64,original.identityPublicB64);
  await send("new password");
  const retired = (await keys.ensureIdentity(nid)).deviceId;
  await request("/e2ee/devices/"+retired,"DELETE");
  const updated = {...credentials,password:next};
  await signIn(updated);
  const replacement = await keys.ensureIdentity(nid);
  assert.notEqual(replacement.deviceId,retired);
  assert.equal(replacement.identityPublicB64,original.identityPublicB64);
  assert.ok((await request("/e2ee/devices")).find(d => d.id === retired).revoked_at);
  await signIn(updated);
  assert.equal((await keys.ensureIdentity(nid)).deviceId,replacement.deviceId);
  fresh();
  await signIn({username:"requires_review",password:crypto.randomUUID()},"register");
  await request("/guilds/join","POST",{code:guild.invite_code});
  assert.equal(await keys.requestGuildAdmission(nid,gid),"pending");
});

test("existing password accounts enroll once on the original device without a recovery key", async t => {
  await startTestServer(t);
  const credentials = {username:"legacy_password",password:crypto.randomUUID()};
  const old = await request("/auth/register","POST",credentials);
  nodes.setNodeAuth(nid,old.token,old.user);
  await keys.ensureDeviceRegistered(nid);
  const initial = await keys.ensureIdentity(nid);
  const originalStorage = localStorage;
  const switchDevice = value => {
    keys.clearSession(nid);
    nodes.setNodeAuth(nid,null,null);
    Object.defineProperty(globalThis,"localStorage",{value,configurable:true});
  };
  const login = async () => keys.startPasswordSession(nid,await request("/auth/login","POST",credentials),credentials.password);
  const secondStorage = storage();
  switchDevice(secondStorage);
  await assert.rejects(login(),/Sign in once/);
  assert.equal((await request("/e2ee/devices")).length,1);
  switchDevice(originalStorage);
  await login();
  assert.equal((await keys.ensureIdentity(nid)).deviceId,initial.deviceId);
  switchDevice(secondStorage);
  await login();
  const second = await keys.ensureIdentity(nid);
  assert.equal(second.identityPublicB64,initial.identityPublicB64);
  assert.notEqual(second.deviceId,initial.deviceId);
  assert.equal((await request("/me/vault")).exists,false);
});

test("mirrors come only from the primary and must match both pinned identities", async () => {
  const original = globalThis.fetch;
  const before = {...nodes.getNode(nid)};
  const calls = [];
  let offline = false;
  const info = {node_id:"node", community_id:"home", capabilities:[],
    fallback_urls:["http://plain.invalid","https://mirror.invalid","https://invalid.test/path"]};
  Object.assign(nodes.getNode(nid), {serverNodeId:null, communityId:undefined, url:origin, activeUrl:origin, fallbackUrls:[]});
  globalThis.fetch = async (url, opts) => {
    calls.push({url, opts});
    if (url.startsWith(origin)) {
      if (offline) throw Error("offline");
      return Response.json(info);
    }
    return Response.json({...info, community_id:"wrong", fallback_urls:["https://other.invalid"]});
  };
  try {
    await nodes.refreshNodeInfo(nid);
    assert.deepEqual(nodes.getNode(nid).fallbackUrls, ["https://mirror.invalid"]);
    nodes.getNode(nid).token = "never-forward";
    offline = true;
    await assert.rejects(request("/guilds"));
    assert.equal(calls.at(-1).url,"https://mirror.invalid/api/node/info");
    assert.equal(calls.at(-1).opts.headers?.authorization,undefined);
    assert.deepEqual(nodes.getNode(nid).fallbackUrls, ["https://mirror.invalid"]);
  } finally {
    globalThis.fetch = original;
    Object.assign(nodes.getNode(nid), before);
  }
});
