#!/usr/bin/env bash
# Writes the PKGBUILD of the AUR package septena-bin for one Linux release (#1783).
# Usage: render.sh <version> <sha256 of septena-<version>-linux-x86_64.tar.gz> <output dir>
# linux-release.yml runs it, then builds the package with makepkg in an Arch container, writes .SRCINFO with
# makepkg --printsrcinfo there, and pushes both to the AUR.
set -euo pipefail

version="${1:?version}"
sha256="${2:?sha256}"
out="${3:?output dir}"
here="$(cd "$(dirname "$0")" && pwd)"

[[ "$version" =~ ^[0-9]+(\.[0-9]+)*$ ]] || { echo "Version '$version' is not numeric (pkgver allows no hyphen)" >&2; exit 1; }
[[ "$sha256" =~ ^[0-9a-f]{64}$ ]] || { echo "Not a SHA-256: $sha256" >&2; exit 1; }

mkdir -p "$out"
sed -e "s/@PKGVER@/$version/g" -e "s/@SHA256@/$sha256/g" "$here/PKGBUILD.in" > "$out/PKGBUILD"
if grep -q '@[A-Z0-9]*@' "$out/PKGBUILD"; then echo "Unreplaced token in PKGBUILD" >&2; exit 1; fi

echo "Wrote $out/PKGBUILD for septena-bin $version"
