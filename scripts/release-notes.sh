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

Until the MingChat phone app exists, the free **ntfy** app is the phone side.

1. **Android:** install [ntfy from Google Play](https://play.google.com/store/apps/details?id=io.heckel.ntfy) (or
   F-Droid). **iPhone:** [ntfy from the App Store](https://apps.apple.com/app/ntfy/id1625396347) (text only; it
   can't send pictures).
2. On the Mac, open MingChat's panel and click **⚙︎**. It shows your private topic name.
3. In ntfy, tap **+**, type that topic name exactly, leave the server as ntfy.sh, and tap **Subscribe**.
4. **Android, to see pictures in the app:** ntfy → Settings → **Auto download attachments** → on.
5. **Test it:** type a message in MingChat on the Mac; your phone should buzz.

Sending from the phone: open the topic in ntfy and type a message. **Android, for a picture or screenshot:** tap
**Share** on it, choose **ntfy**, pick your topic.

Keep the topic name private: anyone who knows it can read and post.
NOTES
