#!/bin/sh
#
# stamp-built-plist.sh — Xcode build phase. Writes the version (VERSION file)
# and the build number (git commit count) into the BUILT bundle's Info.plist,
# so every build (device, simulator, archive) carries both, whatever the
# build settings say.
#
# Both numbers come from the house tool, vendor/factory/version.mjs, the only
# code that reads VERSION or counts commits (standards/versioning.md). The
# script edits only the copy in the build folder ($TARGET_BUILD_DIR), never a
# tracked file, so parallel sessions get no stamp commits and no conflicts.
# Every bundle target runs it (project.yml postBuildScripts), so the app and
# its extensions always carry the same numbers. Code signing runs after it.
#
# A source snapshot without .git keeps the values from the build settings.
# A shallow clone fails the build: its commit count would be wrong.
set -eu

plist="${TARGET_BUILD_DIR}/${INFOPLIST_PATH}"
[ -f "$plist" ] || exit 0

[ -e "${SRCROOT}/.git" ] || exit 0

# Xcode's script phase has a short PATH; node comes from Homebrew or nodejs.org.
PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
command -v node >/dev/null 2>&1 || { echo "error: stamp-built-plist: node is required (vendor/factory/version.mjs)" >&2; exit 1; }

eval "$(node "${SRCROOT}/vendor/factory/version.mjs" --env)"
[ -n "${VERSION:-}" ] && [ -n "${BUILD_NUMBER:-}" ] || { echo "error: stamp-built-plist: version.mjs gave no version" >&2; exit 1; }

# A build that passes MARKETING_VERSION on the command line (the device build's
# 0.999.N, testflight-ios.yml) keeps it; Xcode already put it in the plist.
# Set the key, or add it when the plist has none (a target whose Info.plist
# does not declare it, or a build with no Config/Version.xcconfig).
put() {
  /usr/libexec/PlistBuddy -c "Set :$1 $2" "$plist" 2>/dev/null \
    || /usr/libexec/PlistBuddy -c "Add :$1 string $2" "$plist"
}
if [ -z "${MARKETING_VERSION:-}" ]; then
  put CFBundleShortVersionString "${VERSION}"
fi
put CFBundleVersion "${BUILD_NUMBER}"
echo "stamp-built-plist: ${PRODUCT_NAME} ${MARKETING_VERSION:-$VERSION} (${BUILD_NUMBER})"
