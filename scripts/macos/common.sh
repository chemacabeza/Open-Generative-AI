# Shared by the macOS scripts. Works with the Bash 3.2 that macOS has. Nothing here needs administrator rights.
# shellcheck shell=bash disable=SC2034
# Metal and engine settings of the build are in this file and in desktop/engine.json.
readonly APP_NAME="Open Generative AI"
readonly MACOS_MINIMUM=13          # what the pinned Electron needs
readonly ENGINE_MACOS=26           # what the published engine needs; older versions get it built from source
readonly NODE_VERSION=22.24.0
readonly NODE_SHA=3c50870c74752340f1413be9b5005f1b1d71dbbe8e1a890a9425568614a75b5b
readonly CMAKE_VERSION=4.5.2
readonly CMAKE_SHA=55d0cc30ab949dfa074a84cce5b90b45554ed035e032cd6470bc8dae09e86778
readonly WEB_PORT=4321
# Downloads and the engine's build stay here, so an interrupted installation continues where it stopped.
BUILD_CACHE="${AZULEJO_BUILD_CACHE:-$HOME/Library/Caches/open-generative-ai-build}"
RELEASE="$ROOT/release"
APP="$RELEASE/mac-arm64/$APP_NAME.app"
DMG="$RELEASE/Open-Generative-AI-arm64.dmg"

if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then G=$'\033[32m' Y=$'\033[33m' R=$'\033[31m' B=$'\033[1m' N=$'\033[0m'; else G='' Y='' R='' B='' N=''; fi
step() { printf '\n%s%s%s\n' "$B" "$*" "$N"; }
ok()   { printf '%s[OK]%s %s\n' "$G" "$N" "$*"; }
warn() { printf '%s[!!]%s %s\n' "$Y" "$N" "$*" >&2; }
info() { printf '     %s\n' "$*"; }
die()  { printf '%s[NO]%s %s\n' "$R" "$N" "$1" >&2; shift; local line; for line in "$@"; do info "$line" >&2; done; trap - ERR; exit 1; }

# Asks a yes or no question. Without a keyboard the answer is no.
confirm() { local answer=""; [[ -t 0 ]] || return 1; printf '%s [y/N] ' "$1"; read -r answer || return 1; [[ "$answer" == [yY] || "$answer" == [yY][eE][sS] ]]; }

# try <times> <command...>
try() {
  local times="$1" at=1; shift
  while :; do
    if "$@"; then return 0; fi
    if (( at >= times )); then return 1; fi
    warn "That didn't work (try $at of $times). Trying again in $(( at * 5 )) seconds."
    sleep $(( at * 5 )); at=$(( at + 1 ))
  done
}

checksum() { shasum -a 256 "$1" | cut -d ' ' -f 1; }
# download <address> <file> <sha256>: continues a partial file, and only keeps one that is complete and right.
download() {
  local url="$1" file="$2" sha="$3" at
  if [[ -f "$file" && "$(checksum "$file")" == "$sha" ]]; then return 0; fi
  mkdir -p "$(dirname "$file")"
  for at in 1 2 3 4 5; do
    if curl -fL --progress-bar --connect-timeout 20 --speed-limit 1000 --speed-time 60 -C - -o "$file.part" "$url"; then
      if [[ "$(checksum "$file.part")" == "$sha" ]]; then mv "$file.part" "$file"; return 0; fi
      warn "The download isn't the published file. It starts again."
      rm -f "$file.part"
    elif (( at < 5 )); then
      warn "The connection was interrupted (try $at of 5). It continues in $(( at * 5 )) seconds."
    fi
    if (( at < 5 )); then sleep $(( at * 5 )); fi
  done
  die "This couldn't be downloaded: $url" "Check the internet connection and start again. What arrived is kept."
}

free_gb() { df -k "$1" | awk 'NR==2 {printf "%d", $4 / 1000000}'; }

# Sets MACOS, MACOS_MAJOR, CHIP, MEMORY_GB, PROFILE, FREE_GB, METAL and TOOLS.
detect() {
  [[ "$(uname -s)" == Darwin ]] || die "This is for macOS. On Ubuntu, use ./run.sh."
  # A Terminal that runs under Rosetta says x86_64 on Apple silicon too.
  [[ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" == 1 ]] || die "This Mac has an Intel processor. Open Generative AI for Mac needs Apple silicon, such as an M1."
  MACOS="$(sw_vers -productVersion)"
  MACOS_MAJOR="${MACOS%%.*}"
  CHIP="$(sysctl -n machdep.cpu.brand_string)"
  MEMORY_GB=$(( $(sysctl -n hw.memsize) / 1073741824 ))
  if (( MEMORY_GB < 12 )); then PROFILE="8 GB: SDXL at 768 pixels with 8-bit weights, one picture at a time"
  elif (( MEMORY_GB < 20 )); then PROFILE="16 GB: SDXL at full size, one picture at a time"
  else PROFILE="24 GB or more: SDXL at full size, one picture at a time"; fi
  FREE_GB="$(free_gb "$HOME")"
  METAL="$(system_profiler SPDisplaysDataType 2>/dev/null | awk -F ': ' '/Metal/ {print $2; exit}')"
  [[ -n "$METAL" ]] || METAL="not reported"
  if xcode-select -p >/dev/null 2>&1; then TOOLS=installed; else TOOLS="not installed"; fi
  ok "macOS $MACOS"
  ok "$CHIP, arm64"
  ok "$MEMORY_GB GB of unified memory. Profile: $PROFILE"
  ok "Metal: $METAL"
  ok "$FREE_GB GB free"
  info "Command Line Tools: $TOOLS"
  (( MACOS_MAJOR >= MACOS_MINIMUM )) || die "Open Generative AI needs macOS $MACOS_MINIMUM (Ventura) or newer, and this is macOS $MACOS." "Every Mac with an M1 can run it. The update is under System Settings, General, Software Update."
}
