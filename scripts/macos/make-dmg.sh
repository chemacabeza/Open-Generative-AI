#!/bin/bash
# Puts the finished app in a disk image that shows where to drag it.
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
# shellcheck source=scripts/macos/common.sh
source "$ROOT/scripts/macos/common.sh"
[[ -d "$APP" ]] || die "The app isn't built yet." "Run ./build-macos.sh"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
ditto "$APP" "$work/$APP_NAME.app"
ln -s /Applications "$work/Applications"
rm -f "$DMG"
hdiutil create -quiet -volname "$APP_NAME" -srcfolder "$work" -fs HFS+ -format UDZO "$DMG"
hdiutil verify -quiet "$DMG" || die "The disk image is damaged. Build it again."
ok "Disk image: $DMG"
info "SHA-256: $(checksum "$DMG")"
