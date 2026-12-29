#!/bin/bash
# Prepares and installs Open Generative AI on a Mac with Apple silicon, starts it, and checks that it answers.
# Usage: ./install-macos.sh [--replace] [--app-from-source] [--engine-from-source]
#   --replace   replaces an installed version without asking. Your library, models and settings always stay.
# It never asks for an administrator's password and changes no security setting.
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
# shellcheck source=scripts/macos/common.sh
source "$ROOT/scripts/macos/common.sh"
trap 'die "Something failed on line $LINENO." "Run it again. It continues with what is finished."' ERR
replace=0; build=()
for argument in "$@"; do
  case "$argument" in
    --replace) replace=1 ;;
    --app-from-source|--engine-from-source) build+=("$argument") ;;
    *) die "Usage: ./install-macos.sh [--replace] [--app-from-source] [--engine-from-source]" ;;
  esac
done
[[ "$(id -u)" != 0 ]] || die "Start this without sudo. It doesn't need an administrator."

/bin/bash "$ROOT/build-macos.sh" ${build[@]+"${build[@]}"} || exit 1 # it said why

step "Installing"
if [[ -w /Applications ]]; then place=/Applications; else place="$HOME/Applications"; mkdir -p "$place"; fi
target="$place/$APP_NAME.app"
if [[ -e "$target" ]]; then
  have="$(defaults read "$target/Contents/Info" CFBundleShortVersionString 2>/dev/null || echo unknown)"
  if (( ! replace )) && ! confirm "Open Generative AI $have is installed in $place. Replace the app? Your library, models and settings stay."; then
    info "Nothing was replaced. The new version is ready: $DMG"
    exit 0
  fi
fi
is_open() { pgrep -qf "/$APP_NAME.app/Contents/MacOS/"; }
if is_open; then
  info "Open Generative AI is open. It is asked to quit, and finishes what it is doing."
  osascript -e "tell application \"$APP_NAME\" to quit" >/dev/null 2>&1 || true
  for _ in $(seq 90); do if ! is_open; then break; fi; sleep 1; done
  if is_open; then die "Open Generative AI is still open." "Quit it, then run this again."; fi
fi

# From the disk image, exactly as somebody else would install it.
mount="$(mktemp -d)"
finish() { hdiutil detach -quiet "$mount" 2>/dev/null || true; rmdir "$mount" 2>/dev/null || true; }
trap finish EXIT
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$mount" "$DMG"
new="$place/.$APP_NAME.new.app"
rm -rf "$new"
ditto "$mount/$APP_NAME.app" "$new"
codesign --verify --deep --strict "$new" || die "The copied app isn't complete. The installed version wasn't changed."
if [[ -e "$target" ]]; then
  # Only the app, and only the last one. It can be put back from there.
  before="$HOME/Library/Application Support/$APP_NAME/Previous version"
  rm -rf "$before"; mkdir -p "$before"
  mv "$target" "$before/$APP_NAME.app"
fi
mv "$new" "$target"
ok "Installed: $target"

step "First start"
since="$(date +%s)"
open "$target"
answers=0
for _ in $(seq 60); do
  if curl -fsS --max-time 3 "http://localhost:$WEB_PORT/api/jobs?limit=1" >/dev/null 2>&1; then answers=1; break; fi
  sleep 1
done
if (( ! answers )); then
  log="$HOME/Library/Logs/$APP_NAME/studio.log"
  if is_open; then warn "The app is open, but nothing answers at http://localhost:$WEB_PORT/. Another program may use that port."; else warn "The app didn't stay open."; fi
  if [[ -f "$log" ]]; then info "The end of its log ($log):"; tail -n 15 "$log"; fi
  exit 1
fi
ok "Started in $(( $(date +%s) - since )) seconds"
if grep -q '"id":"MTL' <<< "$(curl -fsS --max-time 60 "http://localhost:$WEB_PORT/api/local" || true)"; then ok "Metal is available to the studio"; else warn "The studio found no Metal device. Pictures would be made by the processor."; fi
curl -fsS --max-time 30 -o /dev/null "http://localhost:$WEB_PORT/lora-mixer" && ok "LoRA Mixer: http://localhost:$WEB_PORT/lora-mixer"

step "Ready"
info "Open it from Launchpad or Applications. Terminal isn't needed again."
info "Your files: $HOME/Open-Generative-AI"
info "Disk image: $DMG"
info "Free space again: rm -rf '$BUILD_CACHE' '$ROOT/node_modules'"
