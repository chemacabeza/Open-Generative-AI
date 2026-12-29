#!/bin/bash
# What ./run.sh does on a Mac.
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
# shellcheck source=scripts/macos/common.sh
source "$ROOT/scripts/macos/common.sh"
address="http://localhost:$WEB_PORT"
answers() { curl -fsS --max-time 3 "$address/api/jobs?limit=1" >/dev/null 2>&1; }
installed() { local place; for place in /Applications "$HOME/Applications"; do if [[ -d "$place/$APP_NAME.app" ]]; then echo "$place/$APP_NAME.app"; return 0; fi; done; return 1; }
in_docker() { OGA_STORAGE="${OGA_STORAGE:-${AZULEJO_STORAGE:-$HOME/Open-Generative-AI}}" docker compose --project-directory "$ROOT" --env-file /dev/null -f "$ROOT/compose.arm64.yaml" "$@"; }
start() {
  local app; app="$(installed)" || die "Open Generative AI isn't installed yet." "Run ./install-macos.sh, or double-click Install-Open-Generative-AI.command."
  if ! answers; then
    open "$app"
    for _ in $(seq 60); do if answers; then break; fi; sleep 1; done
    answers || die "The studio doesn't answer at $address." "See its log: $HOME/Library/Logs/$APP_NAME/studio.log"
  fi
  ok "Open Generative AI: $address/"
}
case "${1:-start}" in
  start) start; open "$address/" ;;
  mixer) start; open "$address/lora-mixer" ;;
  restart) "$0" stop; for _ in $(seq 60); do if ! answers; then break; fi; sleep 1; done; "$0" start ;;
  update|backup) die "On a Mac, $1 is part of the installer." "To update: ./install-macos.sh. Your library is in $HOME/Library/Application Support/open-generative-ai, and Time Machine backs it up." ;;
  stop) osascript -e "tell application \"$APP_NAME\" to quit" >/dev/null 2>&1 || true; ok "Open Generative AI was asked to quit. It finishes what it is doing." ;;
  status) if answers; then ok "Running at $address/"; else info "Not running."; fi ;;
  doctor) detect; if installed >/dev/null; then ok "Installed: $(installed)"; else info "Not installed."; fi; if answers; then ok "Running at $address/"; else info "Not running."; fi ;;
  docker)
    command -v docker >/dev/null || die "Docker isn't installed." "It is optional. The Mac app doesn't need it."
    if ! answers; then
      storage="${OGA_STORAGE:-${AZULEJO_STORAGE:-$HOME/Open-Generative-AI}}"
      for name in Models LoRAs Training Google-Photos Docker/data/images Docker/data/models Docker/cache; do mkdir -p "$storage/$name"; done
      warn "Docker can't use Metal on a Mac, so pictures are made by the processor there. For Metal, use the app."
      in_docker up -d --build
    fi
    ok "$address/" ;;
  docker-stop) in_docker down ;;
  help|-h|--help) printf '%s\n' "./run.sh              starts the app and opens $address/" "./run.sh mixer        opens $address/lora-mixer" "./run.sh stop         quits the app" "./run.sh status       says whether it runs" "./run.sh doctor       checks this Mac" "./run.sh docker       runs the web version in Docker instead, without Metal" "./run.sh docker-stop  stops that" ;;
  *) die "Unknown command: $1" "See ./run.sh help" ;;
esac
