#!/usr/bin/env bash
# Builds Septena-x86_64.AppImage from the Compose app image (#1342). CI only: it downloads the tools.
# Usage: build-appimage.sh <app image dir (.../app/Septena)> <icon png> <output dir>
# Both tools are pinned and checked by SHA-256. A different checksum stops the job.
# FUSE is not available on the runner: appimagetool runs in extract-and-run mode.
set -euo pipefail

APPIMAGETOOL_VERSION="1.9.1"
APPIMAGETOOL_SHA256="ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0"
RUNTIME_VERSION="20251108"
RUNTIME_SHA256="2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d"

image="${1:?app image dir}"
icon="${2:?icon png}"
out="${3:?output dir}"
here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

test -x "$image/bin/Septena" || { echo "Launcher missing in $image"; exit 1; }
test -f "$icon" || { echo "Icon missing: $icon"; exit 1; }

fetch() { # url sha256 file
  curl -fsSL --retry 3 -o "$3" "$1"
  echo "$2  $3" | sha256sum -c - || { echo "Checksum differs for $1"; exit 1; }
}

fetch "https://github.com/AppImage/appimagetool/releases/download/${APPIMAGETOOL_VERSION}/appimagetool-x86_64.AppImage" \
  "$APPIMAGETOOL_SHA256" "$work/appimagetool"
fetch "https://github.com/AppImage/type2-runtime/releases/download/${RUNTIME_VERSION}/runtime-x86_64" \
  "$RUNTIME_SHA256" "$work/runtime"
chmod +x "$work/appimagetool"

appdir="$work/Septena.AppDir"
mkdir -p "$appdir/usr"
cp -a "$image" "$appdir/usr/Septena"
cp "$icon" "$appdir/septena.png"
cp "$icon" "$appdir/.DirIcon"

# Same entry as the .deb and .rpm: the template tokens are the ones jpackage fills.
sed -e 's/^Name=.*/Name=Septena/' \
    -e 's/^Comment=.*/Comment=Septena, the task app/' \
    -e 's/^Exec=.*/Exec=Septena/' \
    -e 's/^Icon=.*/Icon=septena/' \
    "$here/resources/Septena.desktop" > "$appdir/Septena.desktop"
grep -qx 'StartupWMClass=Septena' "$appdir/Septena.desktop"
grep -qx 'Categories=Office;' "$appdir/Septena.desktop"

cat > "$appdir/AppRun" <<'RUN'
#!/bin/sh
HERE="$(dirname "$(readlink -f "$0")")"
exec "$HERE/usr/Septena/bin/Septena" "$@"
RUN
chmod +x "$appdir/AppRun"

mkdir -p "$out"
rm -f "$out"/*.AppImage
ARCH=x86_64 APPIMAGE_EXTRACT_AND_RUN=1 "$work/appimagetool" \
  --runtime-file "$work/runtime" "$appdir" "$out/Septena-x86_64.AppImage"
chmod +x "$out/Septena-x86_64.AppImage"
echo "Built $out/Septena-x86_64.AppImage"
