#!/bin/bash
# Builds the AI engine with Metal from the pinned source, for macOS versions that the published one doesn't run on.
# Prints the folder with the finished engine as its last line.
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
# shellcheck source=scripts/macos/common.sh
source "$ROOT/scripts/macos/common.sh"
trap 'die "Building the engine failed on line $LINENO." "The details are in $BUILD_CACHE/engine.log"' ERR

value() { sed -n "s/^ *\"$1\": \"\([^\"]*\)\".*/\1/p" "$ROOT/desktop/engine.json" | head -n 1; }
commit="$(value commit)" ggml="$(value ggml)" repository="$(value repository)"
major="${1:?Usage: build-engine.sh <macOS version, such as 14>}"
source="$BUILD_CACHE/engine-source" out="$BUILD_CACHE/engine-$commit-macos$major" log="$BUILD_CACHE/engine.log"
# A finished engine is used again.
if [[ -f "$out/.complete" ]]; then echo "$out"; exit 0; fi
mkdir -p "$BUILD_CACHE"

{
  if ! xcode-select -p >/dev/null 2>&1; then
    warn "macOS $major needs Apple's Command Line Tools to build the engine. macOS asks for your permission now."
    xcode-select --install || true
    info "Press Install in Apple's window. This continues by itself afterwards."
    waited=0
    until xcode-select -p >/dev/null 2>&1; do
      sleep 10; waited=$(( waited + 10 ))
      (( waited < 3600 )) || die "The Command Line Tools weren't installed." "Run this again after installing them: xcode-select --install"
    done
  fi
  download "https://github.com/Kitware/CMake/releases/download/v$CMAKE_VERSION/cmake-$CMAKE_VERSION-macos-universal.tar.gz" "$BUILD_CACHE/cmake.tar.gz" "$CMAKE_SHA"
  cmake="$BUILD_CACHE/cmake-$CMAKE_VERSION-macos-universal/CMake.app/Contents/bin/cmake"
  [[ -x "$cmake" ]] || tar -xzf "$BUILD_CACHE/cmake.tar.gz" -C "$BUILD_CACHE"

  # Git names a commit by its content, so exactly the pinned source can arrive.
  fetch() { # <address> <commit> <folder>
    [[ -d "$3/.git" ]] || git init -q "$3"
    if [[ "$(git -C "$3" rev-parse HEAD 2>/dev/null || true)" != "$2" ]]; then
      try 4 git -C "$3" fetch -q --depth 1 "$1" "$2"
      git -C "$3" checkout -q --force FETCH_HEAD
    fi
    [[ "$(git -C "$3" rev-parse HEAD)" == "$2" ]] || die "The engine's source isn't the pinned one."
  }
  fetch "$repository.git" "$commit" "$source"
  fetch https://github.com/leejet/ggml.git "$ggml" "$source/ggml"

  jobs="$(sysctl -n hw.perflevel0.logicalcpu 2>/dev/null || echo 4)"
  # On 8 GB, four compilers at once would push everything else out of the memory.
  (( $(sysctl -n hw.memsize) > 12884901888 )) || jobs=2
  build() { # <ON or OFF for Metal>
    "$cmake" -S "$source" -B "$source/build-$1" -DCMAKE_BUILD_TYPE=Release -DCMAKE_OSX_ARCHITECTURES=arm64 -DCMAKE_OSX_DEPLOYMENT_TARGET="$major.0" \
      -DSD_METAL="$1" -DGGML_METAL="$1" -DGGML_METAL_EMBED_LIBRARY="$1" -DGGML_NATIVE=OFF -DSD_BUILD_SHARED_LIBS=OFF -DSD_WEBP=OFF -DSD_WEBM=OFF -DSD_OPENSSL=OFF >> "$log" 2>&1 &&
      "$cmake" --build "$source/build-$1" --target sd-cli -j "$jobs" >> "$log" 2>&1
  }
  info "Building the engine with Metal. On an M1 this takes a while. Details: $log"
  : > "$log"
  metal=ON
  if ! build ON; then
    warn "The engine couldn't be built with Metal, so it is built for the processor. Pictures will take much longer."
    metal=OFF
    build OFF || die "The engine couldn't be built." "The details are in $log"
  fi
  rm -rf "$out"; mkdir -p "$out"
  cp "$source/build-$metal/bin/sd-cli" "$out/sd-cli"
  cp "$source/LICENSE" "$out/stable-diffusion.cpp.txt"
  cp "$source/ggml/LICENSE" "$out/ggml.txt"
  codesign --force --sign - "$out/sd-cli"
  "$out/sd-cli" --list-devices > "$out/devices" 2>> "$log" || die "The new engine doesn't start." "The details are in $log"
  if [[ "$metal" == ON ]]; then grep -q '^MTL' "$out/devices" || warn "The engine was built with Metal, but finds no graphics device."; fi
  rm "$out/devices"
  : > "$out/.complete"
} >&2
echo "$out"
