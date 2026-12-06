#!/bin/sh
# Renders the wallpaper the agents' desktops show (apps/server/runner/desktop-look.ts):
#   desktop-wallpaper.png  wall.ts bundled with the sky engine, one headless Chromium screenshot of wall.html at
#                          1280×900 (DESKTOP_SIZE), scale 1, sRGB
# into apps/server/runner/assets/, with its base64 text (`.png.b64`), which the runner embeds. The dock's mark
# (desktop-mark.png) comes from packages/ui/scripts/app-icons.mjs. Needs bun and chromium (CHROMIUM=path). Two
# runs give byte-identical images.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
assets="$repo/apps/server/runner/assets"
out="$here/out"
mkdir -p "$out"
"${BUN:-bun}" build "$here/wall.ts" --outfile "$out/wall.js" --format iife --target browser >/dev/null
rm -rf "$out/profile" "$assets/desktop-wallpaper.png"
"${CHROMIUM:-chromium}" --headless --no-sandbox --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
  --force-color-profile=srgb --allow-file-access-from-files --window-size=1280,900 --virtual-time-budget=5000 \
  --user-data-dir="$out/profile" --screenshot="$assets/desktop-wallpaper.png" "file://$here/wall.html" >/dev/null 2>&1
[ -s "$assets/desktop-wallpaper.png" ] || { echo "no wallpaper" >&2; exit 1; }
rm -rf "$out/profile"
base64 < "$assets/desktop-wallpaper.png" | tr -d '\n' > "$assets/desktop-wallpaper.png.b64"
