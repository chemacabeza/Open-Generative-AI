#!/usr/bin/env bash
# Run Open Generative AI on Ubuntu.
#
# Usage: ./run.sh <command> [options]
# Run `./run.sh help` for the list of commands.
#
# The script can be run from any directory; it always works from the repo root.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$REPO_ROOT"

MIN_NODE_MAJOR=18
# Port for `web` and `prod`. If it's taken, the next free port is used.
# Override with: PORT=4000 ./run.sh web
PORT="${PORT:-3000}"
DOCKER_PORT=3001   # fixed by docker-compose.yml
SUBMODULE_PACKAGES=(
  packages/Vibe-Workflow/packages/workflow-builder
  packages/Open-Poe-AI/packages/agents
  packages/Open-AI-Design-Agent/packages/design-agent
)

if [[ -t 1 ]]; then
  BOLD=$'\e[1m'; GREEN=$'\e[32m'; YELLOW=$'\e[33m'; RED=$'\e[31m'; RESET=$'\e[0m'
else
  BOLD=''; GREEN=''; YELLOW=''; RED=''; RESET=''
fi

info() { printf '%s==>%s %s\n' "$BOLD" "$RESET" "$*"; }
ok()   { printf '  %s✓%s %s\n' "$GREEN" "$RESET" "$*"; }
warn() { printf '  %s!%s %s\n' "$YELLOW" "$RESET" "$*" >&2; }
fail() { printf '%sError:%s %s\n' "$RED" "$RESET" "$*" >&2; exit 1; }

usage() {
  cat <<EOF
${BOLD}Open Generative AI on Ubuntu${RESET}

Usage: ./run.sh <command> [options]

First time:
  check                 Check that this machine has what the app needs
  setup                 Fetch submodules, install dependencies, build packages

Run the app:
  desktop               Desktop app (Electron) — recommended
  web                   Web version in development mode (port 3000, or the next free one)
  prod                  Web version in production mode  (port 3000, or the next free one)
                        Choose the starting port with: PORT=4000 ./run.sh web

Docker:
  docker [--host-network]   Build and start the container → http://localhost:3001
                            --host-network: build with the host's network, for
                            machines where containers can't reach npm (some VPNs)
  docker-logs           Follow the container logs
  docker-stop           Stop and remove the container

Maintenance:
  update                Pull the latest code, then run setup again
  test                  Run the test suite and the linter
  deb                   Build the Linux installers (AppImage + .deb) into release/
  install-deb           Install the .deb from release/ (uses sudo)
  help                  Show this help
EOF
}

# --- checks -----------------------------------------------------------------

node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }

require_node() {
  command -v node >/dev/null 2>&1 || fail "Node.js is not installed. Install Node.js ${MIN_NODE_MAJOR}+ (for example from https://nodejs.org or with nvm), then run this again."
  command -v npm >/dev/null 2>&1 || fail "npm is not installed. It normally comes with Node.js."
  local major; major="$(node_major)"
  (( major >= MIN_NODE_MAJOR )) || fail "Node.js $(node -v) is too old. Install Node.js ${MIN_NODE_MAJOR} or newer."
}

submodules_ready() {
  local dir
  for dir in "${SUBMODULE_PACKAGES[@]}"; do
    [[ -f "$dir/package.json" ]] || return 1
  done
}

packages_built() {
  [[ -f packages/studio/dist/index.js && -d node_modules ]]
}

require_setup() {
  require_node
  if ! submodules_ready || ! packages_built; then
    fail "The project isn't set up yet. Run: ./run.sh setup"
  fi
}

require_docker() {
  command -v docker >/dev/null 2>&1 || fail "Docker is not installed. See https://docs.docker.com/engine/install/ubuntu/"
  docker compose version >/dev/null 2>&1 || fail "The Docker Compose plugin is missing. Install it with: sudo apt install docker-compose-plugin"
  docker info >/dev/null 2>&1 || fail "Can't talk to the Docker daemon. Start it (sudo systemctl start docker) or add yourself to the docker group (sudo usermod -aG docker \$USER, then log out and back in)."
}

# True if something is listening on TCP port $1.
port_in_use() {
  if command -v ss >/dev/null 2>&1; then
    [[ -n "$(ss -ltnH "sport = :$1" 2>/dev/null)" ]]
  else
    (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null
  fi
}

# Prints the first free port starting at $1 (tries 20 ports).
free_port_from() {
  local port=$1 last=$(( $1 + 19 ))
  while (( port <= last )); do
    if ! port_in_use "$port"; then echo "$port"; return 0; fi
    port=$(( port + 1 ))
  done
  fail "Ports $1-$last are all in use. Free one, or pick another range with: PORT=<port> ./run.sh ..."
}

pick_port() {
  if ! [[ "$PORT" =~ ^[0-9]+$ ]] || (( 10#$PORT < 1 || 10#$PORT > 65535 )); then
    fail "PORT must be a number between 1 and 65535 (got: $PORT)"
  fi
  PORT=$(( 10#$PORT ))
  if (( PORT < 1024 && EUID != 0 )); then
    fail "Ports below 1024 need root. Pick a higher one, e.g. PORT=3000."
  fi
  local port; port="$(free_port_from "$PORT")"
  if [[ "$port" != "$PORT" ]]; then
    warn "Port $PORT is already in use by another program; using port $port instead."
  fi
  echo "$port"
}

# Ubuntu 24.04+ blocks the user-namespace sandbox that Electron (Chromium) uses.
userns_restricted() {
  [[ "$(sysctl -n kernel.apparmor_restrict_unprivileged_userns 2>/dev/null || echo 0)" == "1" ]]
}

warn_userns() {
  warn "Ubuntu is blocking the sandbox Electron needs (kernel.apparmor_restrict_unprivileged_userns=1)."
  warn "If the desktop app exits straight away, either install the .deb (./run.sh deb, then install-deb),"
  warn "which ships an AppArmor profile, or lift the restriction until the next reboot with:"
  warn "  sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0"
}

cmd_check() {
  local problems=0
  info "Checking this machine"

  if [[ -r /etc/os-release ]]; then
    # shellcheck disable=SC1091
    . /etc/os-release
    if [[ "${ID:-}" == "ubuntu" || "${ID_LIKE:-}" == *ubuntu* ]]; then ok "${PRETTY_NAME:-Ubuntu}"
    else warn "${PRETTY_NAME:-This system} is not Ubuntu; the script may still work."; fi
  fi

  if command -v node >/dev/null 2>&1 && (( $(node_major) >= MIN_NODE_MAJOR )); then ok "Node.js $(node -v), npm $(npm -v)"
  else warn "Node.js ${MIN_NODE_MAJOR}+ not found (have: $(node -v 2>/dev/null || echo none))"; problems=1; fi

  if command -v git >/dev/null 2>&1; then ok "git $(git --version | awk '{print $3}')"
  else warn "git not found: sudo apt install git"; problems=1; fi

  if submodules_ready; then ok "Submodules checked out"
  else warn "Submodules missing: run ./run.sh setup"; problems=1; fi

  if packages_built; then ok "Dependencies installed and packages built"
  else warn "Dependencies or packages not built yet: run ./run.sh setup"; problems=1; fi

  if userns_restricted; then warn_userns
  else ok "Electron sandbox allowed by AppArmor"; fi

  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then ok "Docker $(docker version --format '{{.Server.Version}}' 2>/dev/null) (optional)"
  else warn "Docker not available (optional: only needed for the docker commands)"; fi

  if (( problems )); then
    printf '\nSome required pieces are missing; see the warnings above.\n'
    return 1
  fi
  printf '\nAll set. Start the app with: ./run.sh desktop\n'
}

# --- commands ---------------------------------------------------------------

cmd_setup() {
  require_node
  command -v git >/dev/null 2>&1 || fail "git is not installed: sudo apt install git"
  info "Fetching submodules"
  git submodule update --init --recursive
  info "Installing dependencies"
  npm install
  info "Building workspace packages"
  npm run build:packages
  printf '\n%sSetup complete.%s Start the app with: ./run.sh desktop\n' "$GREEN" "$RESET"
}

cmd_update() {
  if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
    fail "You have uncommitted changes. Commit or stash them first, so the update can't overwrite them."
  fi
  info "Pulling the latest code"
  git pull --ff-only || fail "git pull couldn't fast-forward (your branch has diverged). Merge or rebase it yourself, then run setup."
  cmd_setup
}

cmd_desktop() {
  require_setup
  if userns_restricted; then warn_userns; fi
  info "Starting the desktop app (builds the UI first)"
  npm run electron:dev
}

cmd_web() {
  require_setup
  local port; port="$(pick_port)"
  info "Starting the web version → http://localhost:$port (Ctrl+C to stop)"
  npm run dev -- --port "$port"
}

cmd_prod() {
  require_setup
  info "Building the web version for production"
  npm run build
  local port; port="$(pick_port)"
  info "Serving → http://localhost:$port (Ctrl+C to stop)"
  npm run start -- --port "$port"
}

cmd_docker() {
  local network=default
  case "${1:-}" in
    --host-network) network=host ;;
    "") ;;
    *) fail "Unknown option for docker: $1 (did you mean --host-network?)" ;;
  esac
  require_docker
  submodules_ready || fail "Submodules are missing and the image needs them. Run: git submodule update --init --recursive"
  if port_in_use "$DOCKER_PORT" && [[ -z "$(docker compose ps --quiet 2>/dev/null)" ]]; then
    fail "Port $DOCKER_PORT is in use by another program, and docker-compose.yml always publishes the app there. Stop that program first."
  fi
  info "Building and starting the container (build network: $network)"
  if [[ "$network" == default ]]; then
    printf '  If the build hangs at "npm install", stop it (Ctrl+C) and run: ./run.sh docker --host-network\n'
  fi
  DOCKER_NETWORK="$network" docker compose up --build -d
  printf '\n%sRunning%s → http://localhost:3001\n' "$GREEN" "$RESET"
  printf 'Logs: ./run.sh docker-logs    Stop: ./run.sh docker-stop\n'
}

cmd_docker_logs() { require_docker; docker compose logs -f; }
cmd_docker_stop() { require_docker; docker compose down; }

cmd_test() {
  require_setup
  info "Running tests"
  npm test
  info "Running the linter"
  npm run lint
}

cmd_deb() {
  require_setup
  info "Building the Linux installers"
  npm run electron:build:linux
  printf '\n%sDone.%s Installers in release/:\n' "$GREEN" "$RESET"
  local file
  for file in release/*.deb release/*.AppImage; do
    [[ -e "$file" ]] && printf '  %s\n' "$file"
  done
  printf 'Install the .deb with: ./run.sh install-deb\n'
}

cmd_install_deb() {
  local debs=()
  shopt -s nullglob
  debs=(release/*.deb)
  shopt -u nullglob
  (( ${#debs[@]} )) || fail "No .deb found in release/. Build one first: ./run.sh deb"
  (( ${#debs[@]} == 1 )) || fail "Several .deb files in release/; install the one you want with: sudo apt install ./release/<file>.deb"
  info "Installing ${debs[0]} (sudo will ask for your password)"
  sudo apt install -y "./${debs[0]}"
  printf '\n%sInstalled.%s Open "Open Generative AI" from your applications menu.\n' "$GREEN" "$RESET"
}

# --- main -------------------------------------------------------------------

command="${1:-help}"
shift || true

case "$command" in
  check)        cmd_check ;;
  setup)        cmd_setup ;;
  update)       cmd_update ;;
  desktop)      cmd_desktop ;;
  web)          cmd_web ;;
  prod)         cmd_prod ;;
  docker)       cmd_docker "$@" ;;
  docker-logs)  cmd_docker_logs ;;
  docker-stop)  cmd_docker_stop ;;
  test)         cmd_test ;;
  deb)          cmd_deb ;;
  install-deb)  cmd_install_deb ;;
  help|-h|--help) usage ;;
  *) printf 'Unknown command: %s\n\n' "$command" >&2; usage >&2; exit 2 ;;
esac
