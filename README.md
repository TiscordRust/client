<div align="center">
  <img src="apps/ui/public/icon-512.png" alt="Tiscord" width="92" />
  <h1>Tiscord Client</h1>
  <p>Voice, video, messaging and screen sharing for self-hosted communities.</p>
  <p><a href="https://tiscordrust.github.io/#/en/join"><strong>Download desktop app</strong></a> · <a href="https://tiscordrust.github.io/#/en/host">Host a server</a> · <a href="https://github.com/TiscordRust/docs">Read the docs</a></p>
</div>

Serve the browser client on a different domain with the [independent web deployment](deploy/README.md). The API origin is set when publishing the bundle.

![Tiscord workspace](https://raw.githubusercontent.com/TiscordRust/docs/main/screenshots/dark-workspace.png)

## Download Tiscord

<p align="center">
  <a href="https://tiscordrust.github.io/#/en/join"><img src="https://img.shields.io/badge/Find_my_download-5948EC?style=for-the-badge&logo=github&logoColor=white" alt="Find my download"></a>
  <a href="https://tiscordrust.github.io/#/fa/join"><strong>دانلود پیشنهادی برای دستگاه من</strong></a>
</p>

The download page checks your browser for the operating system and processor. Choose manually if you are downloading for another machine.

| Platform | Processor | Packages |
| :--- | :--- | :--- |
| 🪟 [Windows](https://tiscordrust.github.io/#/en/join/windows) | x64 · ARM64 | EXE · MSI where available |
| 🍎 [macOS](https://tiscordrust.github.io/#/en/join/macos) | Apple silicon · Intel | DMG |
| 🐧 [Linux](https://tiscordrust.github.io/#/en/join/linux) | x64 · ARM64 | AppImage · DEB · RPM |
| 🌐 [Web & mobile](https://tiscordrust.github.io/#/en/join/web) | Android · iOS · desktop | Open your community’s HTTPS address |

Package availability varies by release. [Browse all releases](https://github.com/TiscordRust/client/releases) or [verify a download with SHA256SUMS](https://github.com/TiscordRust/client/releases/latest/download/SHA256SUMS).

**Choosing a build.** On Windows, check Settings → System → About. On macOS, check About This Mac. On Linux, run `uname -m`. Pick x64 for `x86_64` and ARM64 for `aarch64`. For AppImage, make the downloaded file executable before opening it. If a target is missing from this release, you can still join in a browser.

<details>
<summary>Preview the download picker</summary>

![Example with Windows selected](https://raw.githubusercontent.com/TiscordRust/docs/main/screenshots/downloads-en.png)

</details>

## Join a community

[English guide](https://tiscordrust.github.io/#/en/join) · [راهنمای فارسی](https://tiscordrust.github.io/#/fa/join) · [All projects](https://github.com/TiscordRust)

1. Open the community web address or enter the Core HTTPS address in the desktop app. These addresses can differ.
2. Sign in, open your invitation and join a voice channel. Select your microphone and output in settings.
3. Choose the camera button or share a tab, window or display. Choose **Watch** on a live stream to receive its video and shared audio.

![Choose a microphone and playback device in voice settings](https://raw.githubusercontent.com/TiscordRust/docs/main/screenshots/settings-voice-audio.png)

**Screen compatibility.** Use the current web build or a desktop version containing [the LiveKit migration](https://github.com/TiscordRust/client/pull/50). Desktop v0.4.14 predates it. See [capture permissions and privacy](https://github.com/TiscordRust/docs/blob/main/SCREEN_SHARE.md).

## Check a connection

| Symptom | First check |
| --- | --- |
| The browser works but desktop cannot sign in | Enter the Core HTTPS address without `/api`. Ask the owner if the web app has a separate domain. |
| No microphone signal | Allow access in the OS and browser, then select an input in Voice & Audio. |
| Messages work but calls fail | Ask the owner to check the [media node](https://github.com/TiscordRust/media-node) and its firewall from a second network. |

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
