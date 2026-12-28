// Optional local smoke test. Both senders use synthetic pixels and a 440 Hz tone.
// Only the capture boundary is stubbed. Uses the real API and LiveKit for all four sources.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer as tcpServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { createServer } from "vite";

const { chromium, webkit } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const key = randomBytes(32).toString("hex");
const port = 18780;
function startNode(port) {
  return spawn(process.env.LIVEKIT_BIN || "livekit-server", [
  "--bind", "127.0.0.1", "--node-ip", "127.0.0.1", "--config-body",
  `port: ${port}
rtc:
  tcp_port: ${port + 1}
  udp_port: ${port + 2}
  use_external_ip: false
  enable_loopback_candidate: true
keys:
  localtest: ${key}
`,
], { stdio: "ignore" });
}
const livekit = startNode(port);
await once(livekit, "spawn");
const exited = once(livekit, "exit");

const root = fileURLToPath(new URL("..", import.meta.url));
const listener = tcpServer().listen(0, "127.0.0.1");
await once(listener, "listening");
const bind = "127.0.0.1:" + listener.address().port;
listener.close();
await once(listener, "close");
const origin = "http://" + bind;
const directory = await mkdtemp(join(tmpdir(), "tiscord-screen-"));
const binary = process.env.TISCORD_BIN || resolve(root, "../../../server/target/debug/tiscord-server");
const primary = spawn(binary, [], {
  cwd: directory, stdio: "ignore",
  env: {
    ...process.env, TISCORD_BIND: bind, TISCORD_PUBLIC_URL: origin,
    TISCORD_SEED_DEFAULT_GUILD: "false", DATABASE_URL: "sqlite://screen.db?mode=rwc",
    TISCORD_JWT_SECRET: randomBytes(32).toString("hex"), TISCORD_UPLOAD_DIR: "uploads",
    LIVEKIT_API_KEY: "localtest", LIVEKIT_API_SECRET: key,
    LIVEKIT_URL: "ws://127.0.0.1:" + port, LIVEKIT_HTTP_URL: "http://127.0.0.1:" + port,
  },
});

async function api(path, account, body, status = 200) {
  const response = await fetch(origin + "/api" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(account && { Authorization: "Bearer " + account.token }),
    },
    body: body && JSON.stringify(body),
  });
  assert.equal(response.status, status, path + " returned " + response.status);
  return response.json();
}

// Enroll each ephemeral account through the client. The owner signs the
// three viewer admissions before the server will issue voice tokens.
async function enroll(users, guild, channel) {
  function storage() {
    const data = new Map();
    return {getItem: k => data.get(k) ?? null, setItem: (k,v) => data.set(k,v), removeItem: k => data.delete(k)};
  }
  for (const name of ["localStorage","sessionStorage"]) Object.defineProperty(globalThis, name, {value: storage(), configurable:true});
  globalThis.location = { origin };
  globalThis.window = { setTimeout, clearTimeout, setInterval, clearInterval };
  const vite = await createServer({root, configFile:false, server:{middlewareMode:true,hmr:false,watch:null},
    optimizeDeps:{noDiscovery:true}, appType:"custom"});
  try {
    const {nodeManager:nodes} = await vite.ssrLoadModule("/src/lib/nodes.ts");
    const {e2eeManager:keys} = await vite.ssrLoadModule("/src/lib/crypto/e2eeManager.ts");
    nodes.connectSocket = () => {};
    const id = nodes.getActiveNodeId();
    await nodes.refreshNodeInfo(id);
    async function login(account) {
      keys.clearSession(id);
      nodes.setNodeAuth(id,account.token,account.user);
      nodes.setCachedGuilds(id,[guild]);
      await keys.ensureDeviceRegistered(id);
      account.device_id = (await keys.ensureIdentity(id)).deviceId;
    }
    for (const user of users) {
      await login(user);
      await keys.requestGuildAdmission(id,guild.id);
    }
    await login(users[0]);
    for (const peer of users.slice(1)) await keys.admitDeviceAndRotate(id,guild.id,peer.device_id,[]);
    const media = await keys.deriveVoiceKeysForChannel(id,channel.id,guild.id,users.map(u=>u.user.id));
    assert.equal(media.keys.size,users.length);
    return Array.from(media.keys, ([uid, bytes]) => [uid,[...bytes]]);
  } finally { await vite.close(); }
}

async function accounts() {
  for (let i = 0; i < 100; i++) {
    if (primary.exitCode !== null) throw new Error("Local Tiscord exited");
    if (await fetch(origin + "/api/node/info").then(r => r.ok, () => false)) break;
    await sleep(50);
  }
  const users = [];
  for (const username of ["host", "watch_a", "watch_b", "watch_c"]) {
    users.push(await api("/auth/register", null, { username, password: randomBytes(16).toString("hex") }));
  }
  const [host, ...others] = users;
  const guild = await api("/guilds", host, { name: "Test", e2ee_admission_mode: "admin_approve" });
  const channels = await api("/guilds/" + guild.id + "/channels", host);
  const channel = channels.find(ch => ch.kind === "voice");
  const path = "/channels/" + channel.id + "/voice-token";
  const request = { media_registry: 1, backend_id: "default" };
  await api(path, others[0], request, 403);
  for (const user of others) await api("/guilds/join", user, { code: guild.invite_code });
  const fixtureKeys = guild.is_encrypted ? await enroll(users,guild,channel) : undefined;
  const grants = await Promise.all(users.map(user => api(path, user, {...request,device_id:user.device_id})));
  assert(grants.every(g => g.room === grants[0].room && !g.audio_only && g.can_speak));
  return { users, grants, fixtureKeys };
}

async function directCall([host, peer, outsider], socket) {
  const signal = AbortSignal.timeout(5000);
  await once(socket, "open", { signal });
  socket.send(JSON.stringify({ t: "auth", d: { token: peer.token } }));
  await once(socket, "message", { signal });
  await api("/friends", host, { username: peer.user.username });
  await api("/friends/" + host.user.id + "/accept", peer, {});
  const offer = await api("/calls", host, { peer_id: peer.user.id });
  const path = "/calls/" + offer.id;
  await api(path + "/respond", peer, { accept: true });
  await api(path + "/token", outsider, {}, 403);
  return Promise.all([host, peer].map(user => api(path + "/token", user, {})));
}

async function connect({ jwt, port, host, native, hostId, fixtureKeys }) {
  window.hostId = hostId;
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const c = canvas.getContext("2d");
  let count = 0;
  window.stops = 0;
  function paint() {
    c.fillStyle = "#07c959";
    c.fillRect(0, 0, 1280, 720);
    c.fillStyle = "#31313b";
    c.fillRect((count++ * 43) % 950, 250, 300, 120);
  }
  if (host && native) {
    let withAudio;
    window.__TAURI__ = { core: { invoke: async (cmd, args) => {
      if (cmd === "screen_start") withAudio = args.audio;
      if (cmd === "screen_stop") window.stops++;
      if (cmd !== "screen_frame") return;
      await new Promise(resolve => setTimeout(resolve, 200));
      paint();
      const jpeg = await (await new Promise(r => canvas.toBlob(r, "image/jpeg", .85))).arrayBuffer();
      if (!withAudio) return jpeg;
      const pcm = Float32Array.from({ length: 9600 }, (_, i) => .35 * Math.sin(2 * Math.PI * 440 * i / 48000));
      const data = new Uint8Array(4 + pcm.byteLength + jpeg.byteLength);
      new DataView(data.buffer).setUint32(0, pcm.byteLength, true);
      data.set(new Uint8Array(pcm.buffer), 4);
      data.set(new Uint8Array(jpeg), 4 + pcm.byteLength);
      return data.buffer;
    } } };
  }
  navigator.mediaDevices.getDisplayMedia = async () => {
    if (native || !host) throw new Error("Unexpected browser capture");
    paint();
    const media = canvas.captureStream(5);
    const audio = new AudioContext();
    const destination = audio.createMediaStreamDestination();
    const tone = audio.createOscillator();
    tone.connect(destination);
    tone.start();
    media.addTrack(destination.stream.getAudioTracks()[0]);
    const timer = setInterval(() => {
      if (media.active) return paint();
      clearInterval(timer);
      void audio.close();
    }, 200);
    return media;
  };
  const { RoomStreams } = await import("/src/lib/roomStreams.ts");
  const { Room, RoomEvent, Track } = await import("/screen-sdk.js");
  let encryption;
  if (fixtureKeys) {
    const { PqVoiceKeyProvider, createLiveKitE2eeWorker } = await import("/src/lib/crypto/voiceE2ee.ts");
    encryption = { keyProvider: new PqVoiceKeyProvider(), worker: createLiveKitE2eeWorker() };
    if (!encryption.worker) throw Error("No encryption worker");
  }
  const room = window.room = new Room({ adaptiveStream: true, dynacast: true, encryption });
  if (encryption) {
    await encryption.keyProvider.applyParticipantKeys(0, new Map(fixtureKeys.map(([id, bytes]) => [id, new Uint8Array(bytes)])));
    await room.setE2EEEnabled(true);
  }
  window.errors = [];
  window.source = Track.Source.ScreenShare;
  window.streams = new RoomStreams(room, () => {}, () => true, message => errors.push(message));
  room.on(RoomEvent.TrackSubscribed, track => {
    if (track.source === source) track.attach(document.querySelector("video"));
  });
  room.on(RoomEvent.TrackUnsubscribed, track => track.detach());
  await room.connect("ws://127.0.0.1:" + port, jwt, { autoSubscribe: false });
  streams.connected();
  // Independent synthetic mic. Screen cleanup must leave this publication live.
  if (host) {
    paint();
    setInterval(paint, 200);
    await room.localParticipant.publishTrack(canvas.captureStream(5).getVideoTracks()[0], {source: Track.Source.Camera});
    const mic = window.mic = new AudioContext();
    await mic.resume();
    const output = mic.createMediaStreamDestination();
    const oscillator = mic.createOscillator();
    oscillator.frequency.value = 240;
    oscillator.connect(output);
    oscillator.start();
    await room.localParticipant.publishTrack(output.stream.getAudioTracks()[0], {
      source: Track.Source.Microphone,
    });
  }
  window.micEnergy = async () => {
    const track = room.remoteParticipants.get(hostId)?.getTrackPublication(Track.Source.Microphone)?.track;
    if (!track?.mediaStreamTrack.enabled) return 0;
    const stats = await track.receiver.getStats();
    return [...stats.values()].find(s => s.type === "inbound-rtp")?.totalAudioEnergy ?? 0;
  };
  window.toggle = (audio = true) => streams.toggleShare(streams.sharing(room.localParticipant) ? undefined : {
    display: native ? "test" : undefined, fps: 5, audio, resolution: "720p",
  }, message => { console.error(message); errors.push(message); });
  window.videoPub = () => {
    const peer = room.remoteParticipants.get(hostId);
    return peer && streams.sharing(peer) ? { track: streams.screen(peer) } : undefined;
  };
  window.sound = () => room.remoteParticipants.get(hostId)?.getTrackPublication(Track.Source.ScreenShareAudio);
}

async function watch(page, audio = true) {
  const before = Date.now();
  assert(await page.evaluate(() => streams.watch(hostId)));
  await page.waitForFunction(() => {
    const v = document.querySelector("video");
    if (v.readyState < 2) return false;
    const ctx = document.createElement("canvas").getContext("2d");
    ctx.drawImage(v, 0, 0);
    const [r, g, b] = ctx.getImageData(20, 20, 1, 1).data;
    return g > 140 && r < 60 && b < 140;
  });
  console.log("Watch to decoded frame (ms)", Date.now() - before);
  if (!audio) return;
  await page.waitForFunction(async () => {
    const track = sound()?.track;
    if (!track?.mediaStreamTrack.enabled) return false;
    const stats = await track.receiver.getStats();
    return [...stats.values()].some(s => s.type === "inbound-rtp" && s.totalAudioEnergy > .001);
  });
}

async function probe(browser, url, native, grants, users, fixtureKeys) {
  const hostId = users[0].user.id;
  const name = grants.length === 2 ? "direct" : native ? "native" : "standard";
  const pages = await Promise.all(grants.map(async ({ token, screen_ticket, screen_transport }, index) => {
    const page = await (native && index === 0 && webkitHost ? webkitHost : browser).newPage();
    page.setDefaultTimeout(30000);
    assert(!screen_ticket && screen_transport === "livekit");
    page.on("websocket", ws => assert(!ws.url().includes("/ws/screen")));
    page.on("pageerror", e => console.error("page", index, e.message));
    page.on("console", msg => { if (msg.type() === "error" || (process.env.DEBUG_SCREEN && /^(relay|received first|sent first)/.test(msg.text()))) console.error(Date.now(), index, msg.text().slice(0, 100)); });
    await page.goto(url + "probe" + (process.env.DEBUG_SCREEN ? "?debug" : ""));
    await page.evaluate(connect, { jwt: token, port, host: index === 0, native, hostId, fixtureKeys });
    return page;
  }));
  const [host, ...others] = pages;
  await Promise.all(others.map(p => p.waitForFunction(() =>
    !!room.remoteParticipants.get(hostId)?.getTrackPublication("camera")?.track)));
  await Promise.all(others.map(p => p.waitForFunction(async () => await micEnergy() > 0)));
  const start = Date.now();
  await host.evaluate(() => toggle());
  for (const p of others) {
    await p.waitForFunction(() => !!videoPub() && !!sound());
    assert.equal(await p.evaluate(() => !!videoPub().track || !!sound().track), false);
  }

  console.log(name, "LIVE without auto subscription (ms)", Date.now() - start);
  for (const viewers of [[others[0]], others.slice(1)]) {
    if (!viewers.length) break;
    await Promise.all(viewers.map(page => watch(page)));
  }
  await host.waitForFunction(n => streams.viewers(room.localParticipant).length === n, others.length);
  await others[0].evaluate(() => streams.watch(null));
  await others[0].waitForFunction(() => !videoPub().track && !sound()?.track);
  if (others[1]) assert(await others[1].evaluate(() => !!videoPub().track && !!sound().track));
  await host.evaluate(() => toggle());
  for (const p of others) await p.waitForFunction(() => !videoPub() && !sound());
  for (const p of others) {
    const before = await p.evaluate(() => micEnergy());
    await p.waitForFunction(async value => await micEnergy() > value, before);
  }
  if (native) assert.equal(await host.evaluate(() => stops), 1);
  await host.evaluate(() => toggle(false));
  for (const p of others) {
    await p.waitForFunction(() => !!videoPub());
    assert.equal(await p.evaluate(() => !!videoPub().track || !!sound() ||
      streams.watching(room.remoteParticipants.get(hostId))), false);
  }
  await watch(others[0], false);
  await host.evaluate(async () => { await room.disconnect(); await mic.close(); });
  await others[0].waitForFunction(() => !videoPub() && !sound());
  if (native) await host.waitForFunction(() => stops === 2);
  for (const p of pages) {
    assert.deepEqual(await p.evaluate(() => errors), []);
  }
  await Promise.all(others.map(p => p.evaluate(() => room.disconnect())));
  await Promise.all(pages.map(p => p.close()));
  console.log(name, "passed mic continuity, audio, independent stop, fresh Watch on restart and disconnect");
}

// Isolate SFU failure from routing policy tests. Both loopback test processes
// accept the same disposable fixture grants so each can host the same room.
async function isolate(browser, url, grants, users) {
  const edge = startNode(port + 10);
  await once(edge, "spawn");
  const stopped = once(edge, "exit");
  const pages = [];
  const keys = users.map(u => [u.user.id, [...randomBytes(32)]]);
  try {
    for (let i = 0; i < 4; i++) {
      const page = await browser.newPage();
      pages.push(page);
      await page.goto(url + "probe");
      await page.evaluate(connect, { jwt: grants[i].token, port: i < 2 ? port + 10 : port,
        host: i % 2 === 0, native: false, fixtureKeys: i >= 2 ? keys : undefined, hostId: users[i - i % 2].user.id });
    }
    await Promise.all([0, 2].map(async i => {
      await pages[i].evaluate(() => toggle());
      const viewer = pages[i + 1];
      await viewer.waitForFunction(() => !!videoPub() && !!sound());
      await watch(viewer);
      assert.equal(await viewer.evaluate(() => room.remoteParticipants.size), 1);
    }));
    assert(await pages[3].evaluate(() => room.isE2EEEnabled &&
      room.remoteParticipants.get(hostId).getTrackPublication(source).isEncrypted && sound().isEncrypted));
    edge.kill();
    await stopped;
    const viewer = pages[3];
    const sample = await viewer.evaluate(async () => [document.querySelector("video").currentTime, await micEnergy()]);
    await viewer.waitForFunction(async ([t, energy]) =>
      document.querySelector("video").currentTime > t + 2 && await micEnergy() > energy &&
      sound()?.track?.mediaStreamTrack.enabled && room.state === "connected", sample);
    console.log("The second SFU continued forwarding screen and audio after the first stopped");
  } finally {
    if (edge.exitCode === null && !edge.killed) edge.kill();
    await stopped;
    await Promise.all(pages.map(page => page.close()));
  }
}

let browser, webkitHost, server, socket;
try {
  await once(primary, "spawn");
  const { users, grants, fixtureKeys } = await accounts();
  server = await createServer({
    root, configFile: false,
    server: { host: "127.0.0.1", port: 0, hmr: false },
    plugins: [{
      name: "test-screen",
      resolveId: id => id === "/screen-sdk.js" ? id : null,
      load: id => id === "/screen-sdk.js" ? 'export {Room, RoomEvent, Track} from "livekit-client"' : null,
      configureServer(s) {
        s.middlewares.use("/probe", (_, res) => {
          res.setHeader("Content-Type", "text/html");
          res.end("<body><video autoplay muted playsinline></video></body>");
        });
      },
    }],
  });
  await server.listen();
  browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN,
    args: ["--disable-background-timer-throttling", "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows", "--autoplay-policy=no-user-gesture-required"],
  });
  if (process.env.WEBKIT_BIN) webkitHost = await webkit.launch({ executablePath: process.env.WEBKIT_BIN });
  assert.equal(livekit.exitCode, null, "Local LiveKit exited. Check ports 18780–18782.");
  const url = server.resolvedUrls.local[0];
  for (const native of [true, false]) await probe(browser, url, native, grants, users, fixtureKeys);
  socket = new WebSocket("ws://" + bind + "/ws");
  await probe(browser, url, true, await directCall(users, socket), users);
  await isolate(browser, url, grants, users);
} finally {
  socket?.close();
  if (primary.pid && primary.exitCode === null) {
    const stopped = once(primary, "exit");
    primary.kill();
    await stopped;
  }
  await rm(directory, { recursive: true, force: true });
  await webkitHost?.close();
  await browser?.close();
  await server?.close();
  livekit.kill("SIGTERM");
  await exited;
}

