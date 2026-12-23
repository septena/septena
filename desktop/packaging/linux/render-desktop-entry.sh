#!/usr/bin/env bash
# Prints the Septena desktop entry with the jpackage template tokens filled in, for the packages that jpackage
# does not build: the AppImage (build-appimage.sh) and the portable tar.gz that the AUR package installs.
# Usage: render-desktop-entry.sh <Exec command> <Icon name>
# One template for every package: resources/Septena.desktop.
set -euo pipefail

exec_cmd="${1:?Exec command}"
icon="${2:?Icon name}"
here="$(cd "$(dirname "$0")" && pwd)"

entry="$(sed -e 's/^Name=.*/Name=Septena/' \
  -e 's/^Comment=.*/Comment=Septena, the task app/' \
  -e "s|^Exec=.*|Exec=${exec_cmd}|" \
  -e "s|^Icon=.*|Icon=${icon}|" \
  "$here/resources/Septena.desktop")"
printf '%s\n' "$entry" | grep -qx 'StartupWMClass=Septena' || { echo "StartupWMClass missing" >&2; exit 1; }
printf '%s\n' "$entry" | grep -qx 'Categories=Office;' || { echo "Categories missing" >&2; exit 1; }
if printf '%s\n' "$entry" | grep -qE '[A-Z]{3,}_[A-Z_]+'; then echo "Unreplaced template token" >&2; exit 1; fi
printf '%s\n' "$entry"
