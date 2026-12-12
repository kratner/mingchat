# Changelog

## 0.3.4 (2026-12-12): the window opens on Windows again

- **Windows: MingChat's own window could stop opening.** If it was minimized when MingChat saved where the window
  was, MingChat remembered Windows' "minimized" spot (far off screen, no size) and opened there from then on, out
  of sight. It no longer saves that, ignores a saved spot that isn't on a screen (an unplugged monitor too) and
  centers the window instead, and launching MingChat again brings a minimized window back.

## 0.3.3 (2026-12-12): Return to Chat

- **The way back to the chat is clear.** In Settings and About, the ⚙︎ at the top right turns into a chat icon,
  "Return to Chat". It leaves without saving, like Cancel.
- The `phone` command titles messages sent from Windows "From PC" instead of "From Mac".

## 0.3.2 (2026-12-09)

- **Rejoins the Four Ounces icon after the hub restarts.** If the Four Ounces hub quit and started again (an update, or sign-in), MingChat could stay attached to the old one, with its own tray icon showing beside the 4oz icon until MingChat itself was restarted. It now checks every 10 seconds and moves back under the 4oz icon on its own.

## 0.3.1 (2026-12-09): launching MingChat opens it

- **Opening MingChat while it's already running now opens its panel**, from the Start menu, Finder, Spotlight or
  Launchpad. Before, with the Four Ounces hub running (where MingChat has no icon of its own), launching it again
  on Windows started a second, invisible copy, so MingChat looked as if it wouldn't run.
- **Only one MingChat runs at a time** on Windows.
- **Right after installing**, MingChat opens its panel, so the first thing you see is MingChat (and ⚙︎ → Pair a
  phone).
- Uninstalling on Windows can delete MingChat's settings, topic and key included. After reinstalling, pair again:
  ⚙︎ → Pair a phone on the computer whose safety code you want to keep, then copy its pairing link to the other one.

## 0.3.0 (2026-12-07): only encrypted messages

- **You can see it's encrypted.** Under the header, MingChat on the computer and on the phone both show
  **🔒 End-to-end encrypted · safety code 1234 5678**. The eight digits come from the key: when the two show the
  same code, they share the key and nobody else can read what passes between them. A different code means they
  aren't paired with each other; pair the phone again (⚙︎ → Pair a phone). The code is also in ⚙︎ → Pair a phone on
  the computer and in Settings on the phone.
- **Plain-text messages are refused.** Anything posted to your topic without encryption (from an old app, the ntfy
  app, or someone who has the topic but not the key) is dropped on both sides: it isn't shown and doesn't notify.
  Messages kept from before 0.2 still show, marked *not encrypted*.

## 0.2.1 (2026-12-07): the Four Ounces icon on Windows

- **Windows:** when the Four Ounces hub is running, MingChat joins its tray icon as it already did on the Mac: one
  4oz icon in the tray with MingChat (and every other running Four Ounces app) under it, and MingChat's own icon
  hidden. Quit the hub and MingChat's icon comes back. Open MingChat from the hub and the panel opens by the 4oz
  icon.

## 0.2.0 (2026-12-07): end-to-end encryption

- **Every message and file is end-to-end encrypted** (AES-256-GCM, format "mc1"). The relay (ntfy.sh) carries only
  scrambled text and scrambled files: it no longer sees your words, your links, file names or pictures. It still
  sees the topic, when something was sent, roughly how big it is, and whether it came from the computer or the phone.
- **Pair your phone once:** ⚙︎ → **Pair a phone** → **Show code**. Scan the QR code with the phone's camera (or send
  yourself the pairing link) and tap Start in MingChat for the phone. The key travels after the `#` in the link,
  which browsers never send to a server.
- **New key** in Settings makes a fresh key; pair the phone again afterwards.
- **The ntfy Android app no longer works as the phone side:** it can't read encrypted messages. Use MingChat for
  the phone at fourounces.live/mingchat/app/, and unsubscribe the ntfy app from the topic.
- Plain-text messages (from before 0.2, or from something without the key) still show for this release, marked
  **not encrypted**. The next release refuses them.
- A message that won't unlock (sent with a different key) shows as locked instead of as gibberish.
- The `phone` command encrypts too (`cli/phone.mjs`; `scripts/install-phone-command.sh` installs it). MingChat puts
  the key in `~/.config/phone/key` when the `phone` command's topic is the same as its own.
- Text longer than about 3,000 characters goes as an encrypted `message.txt` file (ntfy turns long messages into
  files anyway).

## 0.1.4 (2026-12-07)

- **About MingChat** in the menu-bar / tray icon's menu (and Four Ounces' menu), and from Settings: shows the
  running version, with Check for updates and fourounces.live.
- On Windows, your own messages are labelled PC instead of Mac.
- The Windows installer is tested on a PC.

## 0.1.3 (2026-12-07)

- Changing the topic in Settings also updates the `phone` command's topic file (`~/.config/phone/topic`), so both
  keep reaching the phone. Only when that file exists and still held the old topic.

## 0.1.2 (2026-12-06): safer topics

- **New random topic** in Settings makes a fresh private topic (`ming-` + 20 random letters and digits).
- Settings refuses a topic that's easy to guess (under 16 characters, or too few different characters) and says
  why. The topic is the only key: anyone who knows it can read and post, and anyone who picks the same name shares
  the channel.
- Changing the topic reminds you to move the phone (and your other computers) to the new one.
- New topics come from the operating system's random source.

## 0.1.1 (2026-12-06): Windows fixes

- **Windows:** the panel opens above the tray icon instead of below it, where it ran off the bottom of the screen and
  hid the message box. It stays inside the screen's work area on any monitor, whichever edge the taskbar is on.
- **Windows:** the tray icon is gold instead of black, so it shows up on a dark taskbar.

## 0.1.0 (2026-12-06): Mac preview

- **MingChat for the Mac**: short messages and screenshots between your Mac and your phone, from the menu bar.
  - The thread with your phone: links clickable, pictures inline. Paste a screenshot, drop a file or use ＋.
  - Notifications and an unread count for anything the phone sends.
  - **⌃⌥M** opens the panel anywhere; the detach button turns it into an ordinary window you can move and resize.
  - Joins the Four Ounces menu-bar icon when that's running.
- The phone side is the free ntfy app for now (setup below). A Windows installer is included but hasn't been
  tested on a PC yet.
