#!/bin/sh
# Prints the release notes for a version: its section of CHANGELOG.md, then how to install.
#
#   sh scripts/release-notes.sh 0.1.0
set -eu
cd "$(dirname "$0")/.."
V="$1"
SECTION=$(awk -v v="$V" '
  /^## / { if (found) exit; if (index($0, "## " v " ") == 1 || $0 == "## " v) { found = 1; next } }
  found' CHANGELOG.md)
[ -n "$SECTION" ] || { echo "CHANGELOG.md has no section for $V" >&2; exit 1; }
printf '%s\n' "$SECTION"
cat <<'NOTES'

## Install on the Mac

1. Download **MingChat-*-universal.dmg** below. One download for Apple silicon and Intel Macs, macOS 10.14 Mojave
   or later.
2. Open it and drag **MingChat** onto **Applications**.
3. Open MingChat from Applications. macOS will say it can't check MingChat for malicious software: it's signed
   with Four Ounces' own certificate, not through Apple's paid developer programme (yet).
   - **macOS 15 Sequoia and later:** click **Done**, then open **System Settings → Privacy & Security**, scroll to
     *"MingChat" was blocked*, click **Open Anyway** and confirm with your password.
   - **macOS 14 and earlier:** Control-click MingChat in Applications, choose **Open**, then **Open** again.
4. MingChat lives in the menu bar. Click its icon, or press **⌃⌥M**, for the panel. Allow notifications when asked.

## Set up your phone

MingChat for the phone is a web app you install from Chrome. Messages are end-to-end encrypted, so the phone needs
the key once.

1. On the computer, open MingChat's panel and click **⚙︎** → **Pair a phone** → **Show code**.
2. Scan the QR code with your phone's camera (or send yourself the **pairing link**) and open it in Chrome. Tap
   **Start**.
3. Chrome menu (⋮) → **Add to Home screen** → **Install**, then tap **Turn on notifications** in MingChat.
4. **Test it:** type a message in MingChat on the computer; your phone should buzz.

Sending from the phone: type in the app, tap **＋** for a photo, or on any screenshot tap **Share → MingChat**.

**Upgrading from 0.1:** the ntfy app can't read encrypted messages. Pair MingChat for the phone as above and
unsubscribe the ntfy app from your topic.

**Check the pairing:** the computer and the phone both show *🔒 End-to-end encrypted · safety code* under the
header. The same code on both means they share the key.

Keep the pairing code to yourself: it holds the key.
NOTES
