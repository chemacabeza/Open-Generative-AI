#!/bin/bash
# Makes "Open Generative AI.app" and Open-Generative-AI-arm64.dmg on a Mac with Apple silicon. Installs nothing.
# Usage: ./build-macos.sh [--app-from-source] [--engine-from-source]
#   Without options it takes the ARM64 app from prebuilt/, gives it an engine that runs on this macOS, and signs it here.
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=scripts/macos/common.sh
source "$ROOT/scripts/macos/common.sh"
trap 'die "Something failed on line $LINENO." "Run it again. Finished downloads and builds are used again."' ERR
app_from_source=0 engine_from_source=0
for argument in "$@"; do
  case "$argument" in
    --app-from-source) app_from_source=1 ;;
    --engine-from-source) engine_from_source=1 ;;
    *) die "Usage: ./build-macos.sh [--app-from-source] [--engine-from-source]" ;;
  esac
done
prebuilt="$ROOT/prebuilt/Open-Generative-AI-app-arm64.tar.gz"
[[ -f "$prebuilt" ]] || app_from_source=1

step "1/5 This Mac"
detect
needed=5; if (( app_from_source )); then needed=12; fi
(( FREE_GB >= needed )) || die "This needs $needed GB of free space, and $FREE_GB GB are free." "Most of it is free again afterwards."
mkdir -p "$BUILD_CACHE" "$RELEASE"
rm -rf "$RELEASE/mac-arm64"

step "2/5 The app"
if (( ! app_from_source )); then
  [[ "$(checksum "$prebuilt")" == "$(cut -d ' ' -f 1 "$prebuilt.sha256")" ]] || die "The app in this folder is damaged." "Unpack the ZIP again, or run: ./build-macos.sh --app-from-source"
  mkdir -p "$RELEASE/mac-arm64"
  tar -xzf "$prebuilt" -C "$RELEASE/mac-arm64"
  ok "ARM64 app unpacked, checksum right"
else
  download "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-darwin-arm64.tar.gz" "$BUILD_CACHE/node.tar.gz" "$NODE_SHA"
  node="$BUILD_CACHE/node-v$NODE_VERSION-darwin-arm64/bin"
  [[ -x "$node/node" ]] || tar -xzf "$BUILD_CACHE/node.tar.gz" -C "$BUILD_CACHE"
  export PATH="$node:/usr/bin:/bin:/usr/sbin:/sbin"
  [[ "$(node -p process.arch)" == arm64 ]] || die "Node.js doesn't run natively here."
  ok "Node.js $(node --version), only for this build"
  cd "$ROOT"
  lock="$(checksum package-lock.json)"
  if [[ "$(cat node_modules/.azulejo-lock 2>/dev/null || true)" != "$lock" ]]; then
    # The packaging tool fetches the right Electron itself.
    ELECTRON_SKIP_BINARY_DOWNLOAD=1 try 3 npm ci --no-audit --no-fund --loglevel=error --fetch-retries=5
    echo "$lock" > node_modules/.azulejo-lock
  fi
  ok "Packages from package-lock.json"
  try 3 npm run --silent desktop:mac
  ok "App built from source"
fi
[[ -d "$APP" ]] || die "The app wasn't made."
grep -q arm64 <<< "$(file "$APP/Contents/MacOS/$APP_NAME")" || die "The app isn't an ARM64 program."

step "3/5 AI engine with Metal"
engine="$APP/Contents/Resources/engine"
minimum="$ENGINE_MACOS.0"
if (( ! engine_from_source && MACOS_MAJOR >= ENGINE_MACOS )); then
  # It says what it can use here.
  if devices="$("$engine/sd-cli" --list-devices 2>/dev/null)" && grep -q '^MTL' <<< "$devices"; then
    ok "The published engine works here: $(grep '^MTL' <<< "$devices" | head -n 1 | cut -f 2) with Metal"
  else
    warn "The published engine finds no Metal here, so it is built from source."
    engine_from_source=1
  fi
else
  (( MACOS_MAJOR >= ENGINE_MACOS )) || info "The published engine needs macOS $ENGINE_MACOS. The same version is built from its source for macOS $MACOS_MAJOR."
  engine_from_source=1
fi
if (( engine_from_source )); then
  own="$(/bin/bash "$ROOT/scripts/macos/build-engine.sh" "$MACOS_MAJOR" | tail -n 1)"
  [[ -x "$own/sd-cli" ]] || die "The engine wasn't built." "The details are in $BUILD_CACHE/engine.log"
  rm -rf "$engine"; mkdir -p "$engine"
  cp "$own/sd-cli" "$engine/sd-cli"
  minimum="$MACOS_MAJOR.0"
  ok "Engine built from source for macOS $MACOS_MAJOR"
fi
plutil -replace LSMinimumSystemVersion -string "$minimum" "$APP/Contents/Info.plist"

step "4/5 Signing on this Mac"
# From the inside out, without an Apple account. macOS asks before it opens such an app that came from elsewhere.
sign() { codesign --force --sign - "$1" 2>> "$BUILD_CACHE/sign.log" || die "This couldn't be signed: $1" "The details are in $BUILD_CACHE/sign.log"; }
: > "$BUILD_CACHE/sign.log"
frameworks="$APP/Contents/Frameworks"
while IFS= read -r file; do sign "$file"; done < <(
  find "$APP/Contents/Resources" -type f \( -name '*.node' -o -name '*.dylib' -o -name sd-cli \)
  find "$frameworks" -type f \( -name '*.dylib' -o -path '*/Helpers/*' -o -name ShipIt \)
  find "$frameworks" -maxdepth 1 -name '*.framework'
  find "$frameworks" -maxdepth 1 -name '*.app'
  echo "$APP"
)
codesign --verify --deep --strict "$APP" || die "The app's signature isn't complete." "The details are in $BUILD_CACHE/sign.log"
"$engine/sd-cli" --list-devices >/dev/null || die "The engine inside the app doesn't start."
ok "Signed and verified: $APP"

step "5/5 Disk image"
/bin/bash "$ROOT/scripts/macos/make-dmg.sh"
