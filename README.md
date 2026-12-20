<div align="center">
  <img src="apps/ui/public/icon-512.png" alt="Tiscord" width="92" />
  <h1>Tiscord Client</h1>
  <p>Voice, video, messaging and screen sharing for self-hosted communities.</p>
  <p><a href="https://github.com/TiscordRust/client/releases/latest"><strong>Download desktop app</strong></a> · <a href="https://tiscordrust.github.io/#/en/host">Host a server</a> · <a href="https://github.com/TiscordRust/docs">Read the docs</a></p>
</div>

Serve the browser client on a different domain with the [independent web deployment](deploy/README.md). The API origin is set when publishing the bundle.

![Tiscord workspace](https://raw.githubusercontent.com/TiscordRust/docs/main/screenshots/dark-workspace.png)

## Join a community

[English guide](https://tiscordrust.github.io/#/en/join) · [راهنمای فارسی](https://tiscordrust.github.io/#/fa/join) · [All projects](https://github.com/TiscordRust)

1. Open the community web address or enter the Core HTTPS address in the desktop app. These addresses can differ.
2. Sign in, open your invitation and join a voice channel. Select your microphone and output in settings.
3. Choose the camera button or share a tab, window or display. Choose **Watch** on a live stream to receive its video and shared audio.

![Choose a microphone and playback device in voice settings](https://raw.githubusercontent.com/TiscordRust/docs/main/screenshots/settings-voice-audio.png)

**Screen compatibility.** Use the current web build or a desktop version containing [the LiveKit migration](https://github.com/TiscordRust/client/pull/50). Desktop v0.4.14 predates it. See [capture permissions and privacy](https://github.com/TiscordRust/docs/blob/main/SCREEN_SHARE.md).

## Start the web client

Use Node.js 22 or newer. From this checkout run the following commands.

```sh
npm --prefix apps/ui ci
npm --prefix apps/ui run dev
```

Open http://localhost:5173. Vite proxies API and WebSocket requests to a [Tiscord server](https://github.com/TiscordRust/server) on port 8080. Use `npm --prefix apps/ui run build` to produce the static site in `apps/ui/dist`.

## Desktop

Install Rust stable and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). Install the UI dependencies above, stop the Vite dev server and run the following commands.

```sh
npm --prefix apps/desktop ci
npm --prefix apps/desktop run dev
```

The Tauri shell starts Vite. Enter your server URL on the login screen. The web and desktop clients ship together under `client-v*` tags. Existing releases and signed update metadata remain in this repository.

## Repository layout

- `apps/ui` contains the React frontend, PWA and web image.
- `apps/desktop` contains Tauri, platform integrations and remote desktop controls.
- `crates/crypto` contains the client copy of the shared Rust library.
- `packaging` contains desktop distribution manifests.
- `install.sh` forwards older server installation links to the server installer.

[Development and release checks](https://github.com/TiscordRust/docs/blob/main/DEVELOPMENT.md) · [More screenshots](https://github.com/TiscordRust/docs/tree/main/screenshots) · [Support development](https://nowpayments.io/donation/MattDev) · [License](LICENSE)
