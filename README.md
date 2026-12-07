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

## The phone side (for now)

v0.1 relays through [ntfy](https://ntfy.sh) on one private topic. On Android, install the **ntfy** app and
subscribe to the topic shown in MingChat's settings (⚙︎). Messages from the Mac arrive as notifications; tap one to
open its link. To send from the phone, publish to the same topic from the ntfy app (text or a picture). MingChat
for Android, with a share-sheet target for screenshots, is the next milestone (PLAN.md).

The topic is the only key: anyone who knows it can read and post. MingChat makes a random one on first run, or
reuses `~/.config/phone/topic` if this Mac has one (the `phone` command).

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
