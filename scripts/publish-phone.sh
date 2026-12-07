#!/usr/bin/env bash
# Copies the phone app (phone/) into the Four Ounces site, where it's served at fourounces.live/mingchat/app/.
# Then publish the site from four-ounces-brand: scripts/deploy-site.sh
# Usage: scripts/publish-phone.sh [path to four-ounces-brand]   (default ~/Projects/four-ounces-brand)
set -euo pipefail
cd "$(dirname "$0")/.."
SITE="${1:-$HOME/Projects/four-ounces-brand}/site/mingchat/app"
cp src/tokens.css phone/tokens.css   # one source for the tokens
mkdir -p "$SITE"
rsync -a --delete --exclude '.DS_Store' phone/ "$SITE/"
# The worker must not be cached by the server, or updates take a day to reach phones.
cat > "$SITE/.htaccess" <<'HT'
<Files "sw.js">
  Header set Cache-Control "no-cache"
</Files>
AddType application/manifest+json .webmanifest
HT
echo "Copied phone/ to $SITE. Next: (cd $(dirname "$(dirname "$SITE")")/.. && scripts/deploy-site.sh)"
