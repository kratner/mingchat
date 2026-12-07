# MingChat — Plan

Created 2026-12-06 (Keith: "a quick method of sending messages such as a URL to my phone from my laptop/desktop …
two-way, including images … very lightweight … an icon in the menu bar"). Name chosen 2026-12-06 (planning #59).
Planning: kratner/planning #58.

## Milestones

- **M1 Mac menu-bar app (v0.1, built 2026-12-06).** Tauri 2 + React + Rust, tray-only, panel under the icon, ⌃⌥M,
  thread with history (500 messages, local copies of pictures), send text / paste / drop / pick files, Mac
  notifications and unread count for incoming messages. Relay: ntfy.sh topic; phone side is the ntfy Android app.
- **M2 Open at login + polish.** Login item toggle in settings; "send clipboard" hotkey; copy a message; delete one;
  clear history; dark/light follow the OS (done through tokens).
- **M3 MingChat for the phone (built 2026-12-07).** An installable web app (phone/, served at
  fourounces.live/mingchat/app/), not Tauri mobile: no Android toolchain or Play Store needed, and Android Chrome
  gives it everything M3 asked for. Thread (kept on the phone, 500 messages), notifications through ntfy.sh Web
  Push even when closed (tap opens the link), share target (Share → MingChat sends at once), camera/gallery/file
  attach, pictures cached past ntfy.sh's few-hour attachment expiry. Setup link `…/app/#t=<topic>`.
- **M4 Private relay + encryption.** End-to-end encrypt payloads (a shared key paired by QR code) so the relay
  can't read them; self-hosted ntfy or a Cloudflare Worker + Durable Object instead of ntfy.sh; pair devices by QR.
- **M5 Windows.** Same app in the tray.

## Decisions

- Relay through ntfy for v0.1 so it works today with an existing Android app; replace in M3/M4.
- Direction: messages from the Mac carry the `computer` tag (or the title "From Mac", as the `phone` command sends).
- Icon: two speech bubbles, cream on ochre `#7A4E12` (6.0:1). Provisional; Keith may change the ground.
- Joins the Four Ounces menu-bar hub when that exists (planning #60).
