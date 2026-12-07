#!/bin/bash
# Installs the `phone` command (cli/phone.mjs, encrypted) as ~/.local/bin/phone, pointing at this clone.
set -e
here=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p ~/.local/bin
cat > ~/.local/bin/phone <<SH
#!/bin/bash
# phone: send a message or file to your phone's MingChat, end-to-end encrypted. Source: $here/cli/phone.mjs
exec node "$here/cli/phone.mjs" "\$@"
SH
chmod +x ~/.local/bin/phone
echo "installed ~/.local/bin/phone → $here/cli/phone.mjs"
