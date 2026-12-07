# Changelog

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
