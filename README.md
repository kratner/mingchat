# MingChat

Short messages and screenshots between your Mac or PC and your phone, from the menu bar or tray. A Four Ounces tool: free, MIT.

明 (*míng*), "bright, clear": the family's character (MingTab, MingDesk, MingShot). Say it once, clearly, and it's
on the other screen.

## What it does (v0.1, Mac)

- **Menu-bar icon** (no Dock icon). Click it, or press **⌃⌥M** anywhere, for a small panel under the icon.
- **The thread with your phone**: your messages on the right, the phone's on the left, links clickable, pictures
  inline (click one to open it).
- **Send**: type and press Enter (Shift+Enter for a new line). Paste a screenshot, drop a file on the panel, or use
  ＋. Text typed first becomes the picture's caption.
- **Receive**: anything the phone sends shows in the thread and as a Mac notification; the unread count sits next to
  the menu-bar icon until you open the panel.
- **Esc** or clicking elsewhere puts the panel away. Right-click the icon for Quit.

## Install

Download the latest release from [Releases](https://github.com/kratner/mingchat/releases/latest): a .dmg for the
Mac (Apple silicon and Intel, macOS 10.14+), and an installer for Windows 10 and 11 (64-bit). The
release notes walk through opening it the first time.

## Set up your phone

**MingChat for the phone** is a web app you install from Chrome: open
**[fourounces.live/mingchat/app](https://fourounces.live/mingchat/app/)** on your phone.

1. On the computer: MingChat → **⚙︎** → **Copy topic**. Get it to the phone (or open the app from a link of the form
   `https://fourounces.live/mingchat/app/#t=<your topic>`, which fills it in).
2. On the phone, paste the topic and tap **Start**.
3. Chrome menu (⋮) → **Add to Home screen** → **Install**. Installed, MingChat shows in Android's **Share** sheet.
4. Tap **Turn on notifications** and allow them. Messages from the computer then arrive even with the app closed;
   tapping one with a link opens the link.

**From the phone:** type in the app, tap **＋** for a photo or file, or on any screenshot or page tap **Share →
MingChat**: it goes straight to the computer.

It works on Android (Chrome, Edge, Samsung Internet). On iPhone it needs iOS 16.4+ and Add to Home Screen from
Safari for notifications, and iOS has no share target for web apps.

The app is in `phone/` (plain HTML/JS, no build). `scripts/publish-phone.sh` copies it into the Four Ounces site,
then `scripts/deploy-site.sh` in four-ounces-brand publishes it.

**Or the ntfy app** (the earlier way, still works): install ntfy ([Google Play](https://play.google.com/store/apps/details?id=io.heckel.ntfy)
/ [App Store](https://apps.apple.com/app/ntfy/id1625396347)), tap **+**, type the topic exactly, keep ntfy.sh, Subscribe.
Use one or the other on a phone, or you'll get every notification twice.

The topic is the only key: anyone who knows it can read and post. MingChat makes a random one on first run, or
reuses `~/.config/phone/topic` if this Mac has one (the `phone` command).

## Releases

Bump the version in package.json, src-tauri/Cargo.toml and src-tauri/tauri.conf.json, add a CHANGELOG.md section
("preview" in the heading makes a pre-release), commit, tag `vX.Y.Z` and push the tag. `.github/workflows/release.yml`
builds the signed universal .dmg and the Windows installer and publishes the release. It signs with the same
"MingDesk Dev" certificate as MingDesk: set the `MINGDESK_DEV_P12` / `MINGDESK_DEV_P12_PASSWORD` secrets on this
repo once (MingDesk's `scripts/set-release-secrets.sh`, with the repo name changed).

## Build

    npm install
    npm run app            # build/MingChat.app (universal, macOS 10.14+), signed with "MingDesk Dev" if present
    npm run app -- --open  # build and open
    npm test               # Rust unit tests
    npm run icons          # regenerate icons from branding/mingchat.svg

Data lives in `~/Library/Application Support/live.fourounces.mingchat/` (config.json, history.json, media/).

## Detach into a window

The button beside ⚙︎ turns the panel into an ordinary window: a title bar, resizable, a Dock icon, and it stays
open when you click elsewhere. The same button, or the window's close button, puts MingChat back in the menu bar.
It remembers which you chose and where the window was (`window.json` in the data folder). Keith, 2026-12-06.
