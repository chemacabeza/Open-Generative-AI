#!/bin/bash
# Builds "Azulejo Studio.app" and Azulejo-Studio-arm64.dmg on a Mac with Apple silicon. Installs nothing.
# Usage: ./build-macos.sh [--engine-from-source]
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=scripts/macos/common.sh
source "$ROOT/scripts/macos/common.sh"
trap 'die "Something failed on line $LINENO." "Run it again. Finished downloads and builds are used again."' ERR
from_source=0
case "${1:-}" in "") ;; --engine-from-source) from_source=1 ;; *) die "Usage: ./build-macos.sh [--engine-from-source]" ;; esac

step "1/5 This Mac"
detect
(( FREE_GB >= 12 )) || die "The build needs 12 GB of free space, and $FREE_GB GB are free." "Most of it is free again afterwards."
mkdir -p "$BUILD_CACHE"

step "2/5 Node.js $NODE_VERSION, only for this build"
download "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-darwin-arm64.tar.gz" "$BUILD_CACHE/node.tar.gz" "$NODE_SHA"
node="$BUILD_CACHE/node-v$NODE_VERSION-darwin-arm64/bin"
[[ -x "$node/node" ]] || tar -xzf "$BUILD_CACHE/node.tar.gz" -C "$BUILD_CACHE"
export PATH="$node:/usr/bin:/bin:/usr/sbin:/sbin"
[[ "$(node -p process.arch)" == arm64 ]] || die "Node.js doesn't run natively here."
ok "$(node --version), arm64"

step "3/5 AI engine with Metal"
engine_dir=
if (( ! from_source && MACOS_MAJOR >= ENGINE_MACOS )); then
  url="$(node -p 'require(process.argv[1])["darwin-arm64"].url' "$ROOT/desktop/engine.json")"
  sha="$(node -p 'require(process.argv[1])["darwin-arm64"].sha256' "$ROOT/desktop/engine.json")"
  release="$(node -p 'require(process.argv[1]).release' "$ROOT/desktop/engine.json")"
  archive="$ROOT/desktop/.cache/$release-darwin-arm64.zip"
  download "$url" "$archive" "$sha"
  try_dir="$BUILD_CACHE/engine-official"
  rm -rf "$try_dir"; mkdir -p "$try_dir"
  unzip -q "$archive" sd-cli libstable-diffusion.dylib -d "$try_dir"
  chmod +x "$try_dir/sd-cli"
  # It says what it can use here, before it goes into the app.
  if devices="$("$try_dir/sd-cli" --list-devices 2>/dev/null)" && grep -q '^MTL' <<< "$devices"; then
    ok "The published engine works here: $(grep '^MTL' <<< "$devices" | head -n 1 | cut -f 2) with Metal"
  else
    warn "The published engine finds no Metal here, so it is built from source."
    from_source=1
  fi
else
  from_source=1
fi
if (( from_source )); then
  engine_dir="$(/bin/bash "$ROOT/scripts/macos/build-engine.sh" "$MACOS_MAJOR" | tail -n 1)"
  [[ -x "$engine_dir/sd-cli" ]] || die "The engine wasn't built." "The details are in $BUILD_CACHE/engine.log"
  ok "Engine built from source for macOS $MACOS_MAJOR"
fi

step "4/5 The app"
cd "$ROOT"
lock="$(checksum package-lock.json)"
if [[ "$(cat node_modules/.azulejo-lock 2>/dev/null || true)" != "$lock" ]]; then
  # The packaging tool fetches the right Electron itself.
  ELECTRON_SKIP_BINARY_DOWNLOAD=1 try 3 npm ci --no-audit --no-fund --loglevel=error --fetch-retries=5
  echo "$lock" > node_modules/.azulejo-lock
fi
ok "Packages from package-lock.json"
rm -rf "$RELEASE/mac-arm64"
if [[ -n "$engine_dir" ]]; then export AZULEJO_ENGINE_BUILD="$engine_dir" AZULEJO_MACOS_MINIMUM="$MACOS_MAJOR.0"; fi
try 3 npm run --silent desktop:mac
[[ -d "$APP" ]] || die "The app wasn't made."
grep -q arm64 <<< "$(file "$APP/Contents/MacOS/$APP_NAME")" || die "The app isn't an ARM64 program."
# Signed for this Mac, without an Apple account. macOS asks before it opens such an app that came from elsewhere.
while IFS= read -r file; do codesign --force --sign - "$file" 2>/dev/null; done < <(find "$APP/Contents/Resources" -type f \( -name '*.node' -o -name '*.dylib' -o -name sd-cli \))
codesign --force --deep --sign - "$APP" 2>/dev/null
codesign --verify --deep --strict "$APP" || die "The app's signature isn't complete."
"$APP/Contents/Resources/engine/sd-cli" --list-devices >/dev/null || die "The engine inside the app doesn't start."
ok "$APP"

step "5/5 Disk image"
/bin/bash "$ROOT/scripts/macos/make-dmg.sh"
