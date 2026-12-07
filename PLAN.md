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
  - **M4a End-to-end encryption, v0.2.0 (started 2026-12-07).** Split from the relay half: encryption first, on
    ntfy.sh. Format "mc1" (README → Encryption): AES-256-GCM, one random 256-bit key per pair, shared by the
    pairing link `…/app/#t=<topic>&k=<key>` or its QR code. The `phone` command encrypts too (`cli/phone.mjs`,
    key in `~/.config/phone/key`).
  - **v0.3.0 (2026-12-07): plain text refused.** As decided for v0.2: anything unencrypted is dropped on the
    computer and the phone (not shown, no notification). Both show "🔒 End-to-end encrypted · safety code" with
    eight digits from the key, so you can see they're encrypted and paired with each other (README → Encryption).
  - **M4b Private relay.** Our own relay (Cloudflare Worker + Durable Object, or self-hosted ntfy) so ntfy.sh doesn't
    see the topic and timing either. Not started.
- **M5 Windows.** Same app in the tray.

## Decisions

- Relay through ntfy for v0.1 so it works today with an existing Android app; replace in M3/M4.
- Direction: messages from the Mac carry the `computer` tag (or the title "From Mac", as the `phone` command sends).
- Icon: two speech bubbles, cream on ochre `#7A4E12` (6.0:1). Provisional; Keith may change the ground.
- Joins the Four Ounces menu-bar hub when that exists (planning #60).
- **The phone side stays a web app (Keith, 2026-12-07):** "keep mingchat as a web app for mobile so we don't have
  to go through any elaborate android and iphone publishing." No native apps or store listings; the installable web
  app (phone/, fourounces.live/mingchat/app/) is MingChat on the phone.
- **Encryption (Keith, 2026-12-07, "yes to both, build it as v0.2.0"):** (1) the ntfy Android app is dropped as a
  phone side: it can't read encrypted messages, so the MingChat phone app is the only one. (2) During the switch,
  plain-text messages still show, marked "not encrypted", for one release (v0.2.x); the release after refuses them.
