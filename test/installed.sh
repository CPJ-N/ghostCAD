#!/usr/bin/env bash
# Installs what people download from release/, then runs the desktop checks on the
# installed copy. For CI: on Windows it installs GhostCAD for the current user.
set -euo pipefail
release="${1:-release}"
work="$(mktemp -d)"
case "$(uname -s)" in
  Darwin)
    trap 'hdiutil detach -quiet "$work/disk" || true' EXIT
    hdiutil attach -quiet -nobrowse -readonly -mountpoint "$work/disk" "$release"/*.dmg
    cp -R "$work/disk/GhostCAD.app" "$work/"
    node test/desktop-app.mjs "$work/GhostCAD.app/Contents/MacOS/GhostCAD"
    ;;
  Linux)
    cp "$release"/*.AppImage "$work/GhostCAD.AppImage"
    chmod +x "$work/GhostCAD.AppImage"
    xvfb-run -a node test/desktop-app.mjs "$work/GhostCAD.AppImage"
    ;;
  *)
    # Keep Git Bash from turning the silent option into a path.
    MSYS_NO_PATHCONV=1 "$release"/GhostCAD-*.exe /S
    programs="$(cygpath "$LOCALAPPDATA")/Programs"
    for _ in $(seq 60); do
      app="$(find "$programs" -maxdepth 2 -iname GhostCAD.exe 2>/dev/null | head -1)"
      [ -n "$app" ] && break
      sleep 1
    done
    [ -n "$app" ] || { echo 'The installer did not install GhostCAD.'; exit 1; }
    sleep 5
    node test/desktop-app.mjs "$(cygpath -w "$app")"
    ;;
esac
echo 'Installed app checks passed.'
