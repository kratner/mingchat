# MingChat

Short messages and screenshots between your Mac and your phone, from the menu bar. A Four Ounces tool: free, MIT.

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
Mac (Apple silicon and Intel, macOS 10.14+), and a Windows installer that hasn't been tested on a PC yet. The
release notes walk through opening it the first time.

## Set up your phone

Until the MingChat phone app exists (PLAN.md M3), the free **ntfy** app is the phone side.

1. Install ntfy: [Google Play](https://play.google.com/store/apps/details?id=io.heckel.ntfy) / F-Droid on Android,
   or the [App Store](https://apps.apple.com/app/ntfy/id1625396347) on iPhone (text only: ntfy for iPhone can't
   send pictures).
2. On the Mac, open MingChat's panel and click **⚙︎**: it shows your private topic name.
3. In ntfy, tap **+**, type the topic name exactly, keep the server as ntfy.sh, and tap **Subscribe**.
4. Android, to see pictures in the app: ntfy → Settings → **Auto download attachments** → on.
5. Type a message in MingChat; your phone should buzz.

**From the phone:** open the topic in ntfy and type. For a picture or screenshot (Android), tap **Share** on it,
choose **ntfy** and pick the topic.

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
