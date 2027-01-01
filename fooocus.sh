#!/usr/bin/env bash
# Fooocus, a separate program for SDXL pictures in Fooocus/. ./fooocus.sh help lists everything. The guide is FOOOCUS.md.
set -Eeuo pipefail
ROOT="$(cd -- "$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")" && pwd -P)"
HERE="$ROOT/scripts/fooocus"
manager() { python3 -I -B "$HERE/manager.py" "$@"; }

(( EUID != 0 )) || { echo "Don't run this as root. Your own account is enough." >&2; exit 1; }
[[ "$(uname -s)" == Linux ]] || { echo "This starts Fooocus on Linux. For other systems see Fooocus/readme.md." >&2; exit 1; }
command -v python3 >/dev/null || { echo "python3 is missing. Install it with: sudo apt install python3" >&2; exit 1; }

command="${1:-help}"; shift || true
case "$command" in
  install) "$HERE/setup.sh"; manager models >/dev/null; echo "Start it with: ./fooocus.sh start" ;;
  start|stop|restart|status|models|check) manager "$command" ;;
  open) url="$(manager url 2>/dev/null)" || { manager start; url="$(manager url)"; }; xdg-open "$url" >/dev/null 2>&1 || echo "Open $url" ;;
  logs) exec tail -n 60 -F "$ROOT/Fooocus/.service/fooocus.log" ;;
  test) url="$(manager url)"; PYTHONDONTWRITEBYTECODE=1 "$ROOT/Fooocus/fooocus_env/bin/python" "$HERE/picture.py" "$url" "$@" ;;
  docker) exec "$HERE/docker.sh" "$@" ;;
  help|-h|--help) cat <<'TEXT'
Fooocus in Open Generative AI

  ./fooocus.sh install   give Fooocus its own Python, PyTorch with CUDA, and packages (about 3 GB, once)
  ./fooocus.sh start     find the models and a free port, start it, and say its address
  ./fooocus.sh stop      stop it; pictures are kept
  ./fooocus.sh restart   stop and start again, for example after adding models
  ./fooocus.sh status    whether it runs, the graphics card, and the models
  ./fooocus.sh open      open it in the browser, and start it first if needed
  ./fooocus.sh models    look for models and LoRAs again, and list them
  ./fooocus.sh check     try Python, the packages, CUDA, the card, the folders and the port
  ./fooocus.sh test      make one real picture with the running Fooocus
                         options: --model NAME, --lora NAME, --prompt TEXT, --seed NUMBER
  ./fooocus.sh docker    build, start, test or stop it in a container instead (optional)
  ./fooocus.sh logs      follow the log (Ctrl+C to leave)

Settings: OGA_FOOOCUS_… in .env, see .env.example
TEXT
  ;;
  *) echo "Unknown command: $command. See ./fooocus.sh help" >&2; exit 1 ;;
esac
