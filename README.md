# MingChat

Short messages and screenshots between your Mac or PC and your phone, from the menu bar or tray, end-to-end
encrypted. A Four Ounces tool: free, MIT.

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

1. On the computer: MingChat → **⚙︎** → **Pair a phone** → **Show code**.
2. Scan the QR code with the phone's camera (or send yourself the **pairing link**) and open it in Chrome. It fills
   in the topic and the key; tap **Start**.
3. Chrome menu (⋮) → **Add to Home screen** → **Install**. Installed, MingChat shows in Android's **Share** sheet.
4. Tap **Turn on notifications** and allow them. Messages from the computer then arrive even with the app closed;
   tapping one with a link opens the link.

**From the phone:** type in the app, tap **＋** for a photo or file, or on any screenshot or page tap **Share →
MingChat**: it goes straight to the computer.

It works on Android (Chrome, Edge, Samsung Internet). On iPhone it needs iOS 16.4+ and Add to Home Screen from
Safari for notifications, and iOS has no share target for web apps.

The app is in `phone/` (plain HTML/JS, no build). `scripts/publish-phone.sh` copies it into the Four Ounces site,
then `scripts/deploy-site.sh` in four-ounces-brand publishes it.

**The ntfy app no longer works as the phone side** (since 0.2): it can't read encrypted messages. If you used it,
unsubscribe it from the topic and use MingChat for the phone instead.

## Encryption

Since 0.2 every message and file is end-to-end encrypted: the relay (ntfy.sh) carries only scrambled text and
scrambled files. The computer and the phone share one random 256-bit key, made by MingChat on the computer and
handed to the phone by the pairing link or its QR code. The key sits after the `#` in the link, which browsers
never send to a server, and the phone app takes it out of the address once it has read it.

Format "mc1" (`phone/seal.js` and `src-tauri/src/seal.rs`, kept in step by a shared test vector):

- ntfy's message field is `mc1:` + base64url(12-byte nonce ‖ AES-256-GCM ciphertext), additional data `mingchat1`.
  Inside is `{ "v": 1, "from": "computer" | "phone", "text": …, "name"?: …, "mime"?: … }`.
- A file is uploaded as `mc1.bin`: nonce ‖ AES-256-GCM(file bytes), additional data `mingchat1-file`. Its real name
  and type are in the message's envelope.
- Links ride inside the message: no `Click` header, so the relay never sees them.

**What the relay still sees:** the topic, when each message was sent, its size, and the `computer` / `phone` tag.
Anyone with the topic can still post to it, but without the key they can't read anything, and what they post shows
is refused: since 0.3 MingChat drops any message that isn't encrypted, without showing it or notifying. (Messages
kept from before 0.2 still show, marked **not encrypted**.) A private relay that hides the rest is planned
(PLAN.md, M4b).

**Seeing that it's encrypted:** both apps show **🔒 End-to-end encrypted · safety code 1234 5678** under the
header. The eight digits come from the key (SHA-256 of `mingchat-safety1` + the key's 32 bytes; the first four
bytes as a number, mod 10⁸). When the computer and the phone show the same code, they share the same key; a
different code means they aren't paired with each other, and pairing again fixes it. The computer also shows the
code in ⚙︎ → Pair a phone, the phone in its Settings.

**Keep both the topic and the key to yourself.** ⚙︎ → **New key** makes a fresh key (then pair the phone again);
**New random topic** a fresh topic. MingChat makes a random topic on first run, or reuses `~/.config/phone/topic`
if this Mac has one.

## The `phone` command

`phone "text"`, `phone -f shot.png [caption]`, `echo text | phone`, or `phone` alone for the clipboard: sends to the
phone from a terminal, encrypted like everything else. `scripts/install-phone-command.sh` installs it as
`~/.local/bin/phone` (it runs `cli/phone.mjs` from this clone with Node). It reads the topic from
`~/.config/phone/topic` and the key from `~/.config/phone/key`, which MingChat writes when the two topics match.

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
    npm test               # Rust unit tests + the mc1 format check (phone-tests/seal.test.mjs)
    npm run test:phone     # the phone app and the phone command end to end, on ntfy.sh with a throwaway topic
    npm run icons          # regenerate icons from branding/mingchat.svg

Data lives in `~/Library/Application Support/live.fourounces.mingchat/` (config.json with the topic and key,
history.json, media/).

## Detach into a window

The button beside ⚙︎ turns the panel into an ordinary window: a title bar, resizable, a Dock icon, and it stays
open when you click elsewhere. The same button, or the window's close button, puts MingChat back in the menu bar.
It remembers which you chose and where the window was (`window.json` in the data folder). Keith, 2026-12-06.
