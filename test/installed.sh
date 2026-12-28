#!/usr/bin/env bash
# Installs what people download from release/, then runs the desktop checks on the
# installed copy. For CI: on Windows and Linux it installs GhostCAD.
set -euo pipefail
release="${1:-release}"
work="$(mktemp -d)"
# Playwright always starts an app without its sandbox on Linux. Start it as people do
# as well: without a working sandbox it would quit at once.
stays_open() {
  local code=0
  GHOSTCAD_HIDDEN=1 xvfb-run -a timeout 15 "$1" --user-data-dir="$work/data" || code=$?
  [ "$code" -eq 124 ] || { echo "$1 quit with code $code."; exit 1; }
}
case "$(uname -s)" in
  Darwin)
    trap 'hdiutil detach -quiet "$work/disk" || true' EXIT
    hdiutil attach -quiet -nobrowse -readonly -mountpoint "$work/disk" "$release"/*.dmg
    cp -R "$work/disk/GhostCAD.app" "$work/"
    node test/desktop-app.mjs "$work/GhostCAD.app/Contents/MacOS/GhostCAD"
    ;;
  Linux)
    # Ubuntu limits the sandbox of apps by default. People do not turn that off, so
    # neither does this check.
    sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=1
    sudo apt-get install -y "$(realpath "$release"/*.deb)"
    stays_open /opt/GhostCAD/ghostcad
    xvfb-run -a node test/desktop-app.mjs /opt/GhostCAD/ghostcad
    echo 'The .deb passed.'
    cp "$release"/*.AppImage "$work/GhostCAD.AppImage"
    chmod +x "$work/GhostCAD.AppImage"
    stays_open "$work/GhostCAD.AppImage"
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
