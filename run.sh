#!/usr/bin/env bash
# Open Generative AI in Docker: ./run.sh starts everything. ./run.sh help lists the rest.
set -Eeuo pipefail

if [[ "$(uname -s)" == Darwin ]]; then exec /bin/bash "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/scripts/macos/run.sh" "$@"; fi

ROOT="$(cd -- "$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")" && pwd -P)"
readonly ROOT SERVICE=studio CONTAINER=open-generative-ai-app TRAINER=open-generative-ai-trainer IMAGE=open-generative-ai:local PREVIEW=open-generative-ai-preview PREVIEW_PORT=4322
readonly MIN_BUILD_GB=8 MIN_DATA_GB=5 HEALTH_SECONDS=180

STORAGE="${HOME:-}/Open-Generative-AI"
PORT=4321
EXTRA=auto
MEMORY=auto
KEEP=0
OPEN=1
GUI=0
MODE=
GPU_NAME=
GPU_PROBLEM=
TRAINING=0

# ---------- Output ----------
if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then G=$'\e[32m' R=$'\e[31m' Y=$'\e[33m' B=$'\e[1m' N=$'\e[0m'; else G='' R='' Y='' B='' N=''; fi
ok()   { printf '%s[OK]%s %s\n' "$G" "$N" "$*"; }
warn() { printf '%s[!!]%s %s\n' "$Y" "$N" "$*" >&2; }
bad()  { printf '%s[NO]%s %s\n' "$R" "$N" "$*" >&2; }
info() { printf '     %s\n' "$*"; }

# Says what went wrong and what to do about it. Without a terminal, in a window.
die() {
  local message="$1"; shift || true
  bad "$message"
  local line text="$message"
  for line in "$@"; do info "$line" >&2; text+=$'\n\n'"$line"; done
  if (( GUI )); then
    if command -v zenity >/dev/null; then zenity --error --no-markup --width=520 --title="Open Generative AI Docker" --text="$text" 2>/dev/null || true
    elif command -v notify-send >/dev/null; then notify-send -u critical "Open Generative AI Docker" "$text" || true
    fi
  fi
  trap - ERR
  exit 1
}
unexpected() { die "Something unexpected failed (line $1: ${2%%$'\n'*})." "Check the setup with: $ROOT/run.sh doctor"; }
trap 'unexpected "$LINENO" "$BASH_COMMAND"' ERR

# ---------- Settings ----------
# Read as text and never run, so the file can't execute anything.
load_settings() {
  local file
  for file in "$ROOT/.env.docker" "$ROOT/.env"; do read_settings "$file"; done # the first is the older name
  STORAGE="${OGA_STORAGE:-$STORAGE}" PORT="${OGA_PORT:-$PORT}" MEMORY="${OGA_MEMORY:-$MEMORY}" KEEP="${OGA_KEEP_MODEL:-$KEEP}" # for one command only
  [[ "$STORAGE" == /?* ]] || die "OGA_STORAGE must be a full path." "Change it in $ROOT/.env."
  if ! [[ "$PORT" =~ ^[0-9]{4,5}$ ]] || (( PORT < 1024 || PORT > 65535 )); then die "OGA_PORT must be a number from 1024 to 65535." "Change it in $ROOT/.env."; fi
  # Half of this computer's memory, and never less than an SDXL model needs.
  if [[ "$MEMORY" == auto ]]; then MEMORY="$(awk '/^MemTotal:/ { half = int($2 / 2097152); print (half < 6 ? 6 : half) }' /proc/meminfo)"; fi
  if ! [[ "$MEMORY" =~ ^[0-9]{1,4}$ ]] || (( 10#$MEMORY < 2 )); then die "OGA_MEMORY must be auto, or a number of gigabytes from 2." "Change it in $ROOT/.env."; fi
  [[ "$KEEP" =~ ^[0-9]{1,4}$ ]] || die "OGA_KEEP_MODEL must be a number of seconds. 0 turns it off." "Change it in $ROOT/.env."
}

read_settings() {
  local file="$1" line name value
  [[ -f "$file" ]] || return 0
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ "$line" =~ ^[[:space:]]*([A-Z_]+)=(.*)$ ]] || continue
    name="${BASH_REMATCH[1]}" value="${BASH_REMATCH[2]}"
    value="${value%"${value##*[![:space:]]}"}"
    [[ "$value" =~ ^\"(.*)\"$ || "$value" =~ ^\'(.*)\'$ ]] && value="${BASH_REMATCH[1]}"
    [[ -n "$value" ]] || continue
    value="${value/#\$HOME/$HOME}"; value="${value/#\~\//$HOME/}"
    case "$name" in
      OGA_STORAGE|AZULEJO_STORAGE) STORAGE="${value%/}" ;;
      OGA_PORT|AZULEJO_PORT) PORT="$value" ;;
      OGA_EXTRA_FOLDERS|AZULEJO_EXTRA_FOLDERS) EXTRA="$value" ;;
      OGA_MEMORY) MEMORY="$value" ;;
      OGA_KEEP_MODEL) KEEP="$value" ;;
      OGA_OPEN_BROWSER|AZULEJO_OPEN_BROWSER) OPEN="$value" ;;
      *KEY*|*TOKEN*|*SECRET*) warn "$name in ${file##*/} isn't used by Docker. Put it in $STORAGE/Docker/config/keys.env." ;;
    esac
  done < "$file"
}

compose() {
  local files=(-f "$ROOT/docker-compose.yml")
  [[ "$MODE" == gpu ]] && files+=(-f "$ROOT/compose.gpu.yaml")
  [[ -f "$STORAGE/Docker/config/folders.json" ]] && files+=(-f "$STORAGE/Docker/config/folders.json")
  (( TRAINING )) && files+=(--profile training)
  OGA_STORAGE="$STORAGE" OGA_PORT="$PORT" OGA_MEMORY="$MEMORY" OGA_KEEP_MODEL="$KEEP" OGA_UID="$(id -u)" OGA_GID="$(id -g)" \
    OGA_FINGERPRINT="${FINGERPRINT:-unknown}" TZ="${TZ:-$(cat /etc/timezone 2>/dev/null || echo UTC)}" \
    docker compose --project-directory "$ROOT" --env-file /dev/null "${files[@]}" "$@"
}

# The mode of the last start, so that every command talks about the same setup.
remember_mode() { printf '%s\n' "$MODE" > "$STORAGE/Docker/config/mode"; }
recall_mode() { MODE="$(cat "$STORAGE/Docker/config/mode" 2>/dev/null || true)"; [[ "$MODE" == gpu || "$MODE" == cpu ]] || MODE=cpu; }

# ---------- Checks ----------
check_docker() {
  command -v docker >/dev/null || die "Docker isn't installed." "Install Docker Engine: https://docs.docker.com/engine/install/ubuntu/"
  local answer
  if ! answer="$(docker info --format '{{.ServerVersion}}' 2>&1)"; then
    if [[ "$answer" == *"permission denied"* ]]; then die "Your account may not use Docker." "Ask an administrator to run: sudo usermod -aG docker $(id -un)" "Then sign out and in again."; fi
    die "Docker isn't running." "Start it with: sudo systemctl start docker" "Docker said: ${answer##*$'\n'}"
  fi
  ok "Docker available ($answer)"
  answer="$(docker compose version --short 2>/dev/null)" || die "Docker Compose isn't installed." "Install it with: sudo apt install docker-compose-plugin"
  local major="${answer#v}"; major="${major%%.*}"
  (( major >= 2 )) || die "Docker Compose $answer is too old." "Version 2.30 or newer is needed."
  ok "Docker Compose available ($answer)"
}

free_gb() { df --output=avail -B1000000000 -- "$1" | tail -n 1 | tr -d ' '; }

check_storage() {
  # The part of the path that has to be a connected drive: /media/<drive>, or /media/<user>/<drive>.
  local probe="$STORAGE" mount=/
  while [[ ! -e "$probe" && "$probe" != / ]]; do probe="$(dirname -- "$probe")"; done
  mount="$(findmnt -no TARGET --target "$probe" 2>/dev/null || echo /)"
  case "$STORAGE/" in
    /media/*|/mnt/*|/run/media/*)
      [[ "$mount" != / && ( "$mount" == /media/* || "$mount" == /mnt/* || "$mount" == /run/media/* ) ]] ||
        die "The shared drive isn't connected: $STORAGE" "Open the drive in Files, or connect it, and try again." "Nothing was created on the system disk." ;;
  esac
  local folder
  for folder in Models LoRAs; do
    if [[ ! -d "$STORAGE/$folder" ]]; then mkdir -p -- "$STORAGE/$folder" || die "$STORAGE/$folder couldn't be created." "Choose another folder with OGA_STORAGE in $ROOT/.env."; info "Created $STORAGE/$folder"; fi
    [[ -r "$STORAGE/$folder" && -w "$STORAGE/$folder" ]] || die "You may not write to $STORAGE/$folder." "Check who owns it: ls -ld '$STORAGE/$folder'"
  done
  [[ -w "$STORAGE" || -w "$STORAGE/Docker" ]] || die "You may not write to $STORAGE." "Check who owns it: ls -ld '$STORAGE'"
  local options; options="$(findmnt -no OPTIONS --target "$STORAGE" || true)"
  [[ ",$options," != *,ro,* ]] || die "The shared drive is read-only." "Connect it again, or check it for errors in Disks."
  ok "Shared storage mounted ($mount)"
  local free; free="$(free_gb "$STORAGE")"
  (( free >= MIN_DATA_GB )) || die "Only $free GB is free on $mount." "Free some space first. The studio needs at least $MIN_DATA_GB GB."
}

make_folders() {
  local name
  for name in data images config cache downloads backups run vision fooocus; do mkdir -p -- "$STORAGE/Docker/$name"; done
  mkdir -p -- "$STORAGE/LoRA-Training"
  # Private pictures and links: nobody else on this computer may look.
  mkdir -p -m 700 -- "$STORAGE/Google-Photos"
  chmod 700 -- "$STORAGE/Docker/config" "$STORAGE/Docker/data" "$STORAGE/Docker/backups" "$STORAGE/Docker/run" "$STORAGE/Docker/vision" "$STORAGE/Docker/fooocus"
  local keys="$STORAGE/Docker/config/keys.env"
  if [[ ! -e "$keys" ]]; then
    ( umask 077; cat > "$keys" <<'KEYS'
# Optional keys for Open Generative AI in Docker. Only you can read this file.
# Fill in what you use, save, and run: ./run.sh restart
HF_TOKEN=
CIVITAI_API_KEY=
MUAPI_API_KEY=
KEYS
    )
  fi
  [[ -O "$keys" ]] && chmod 600 -- "$keys"
  # File checksums the desktop app already worked out. They are tied to the exact
  # file and its time, so a changed file is read again. Nothing else is shared.
  local known data="${XDG_DATA_HOME:-$HOME/.local/share}"
  while read -r known; do
    if [[ ! -e "$STORAGE/Docker/downloads/hashes.json" && -r "$known" ]]; then cp -- "$known" "$STORAGE/Docker/downloads/hashes.json"; fi
  done < <(library | sed 's|$|/Docker/downloads/hashes.json|'; printf '%s\n' "$data/open-generative-ai/models/hashes.json" "$data/azulejo-studio/models/hashes.json")
  # The pictures of LoRAs in an Azulejo Studio library. A copy, because covers are chosen in it.
  while read -r known; do
    if [[ ! -e "$STORAGE/LoRAs/Previews" && -d "$known/LoRAs/Previews" ]]; then
      cp -r -- "$known/LoRAs/Previews" "$STORAGE/LoRAs/.Previews.part"; rm -f -- "$STORAGE/LoRAs/.Previews.part/.owner.json"
      mv -- "$STORAGE/LoRAs/.Previews.part" "$STORAGE/LoRAs/Previews"; ok "LoRA pictures copied from $known"
    fi
  done < <(library)
}

# Where an Azulejo Studio library is, on a connected drive or in the home folder. It is only ever read.
library() {
  [[ "$EXTRA" != none ]] || return 0
  local place
  for place in /media/*/Azulejo-Studio /media/*/*/Azulejo-Studio /mnt/*/Azulejo-Studio "$HOME/Azulejo-Studio"; do
    if [[ -d "$place/Models" && "$place" != "$STORAGE" ]]; then printf '%s\n' "$place"; fi
  done
}

# Writes the read-only mounts for other model folders. Compose reads JSON too.
write_folders() {
  python3 -I - "$EXTRA" "$STORAGE" "${XDG_DATA_HOME:-$HOME/.local/share}" "$HOME" "$(library)" <<'PY' || die "The list of model folders couldn't be made." "Set OGA_EXTRA_FOLDERS=none in .env to go without."
import json, os, sys
choice, storage, data, home, libraries = sys.argv[1:]
wanted = []
if choice == "auto":
    wanted = [folder for library in libraries.splitlines() for folder in (library + "/Models", library + "/LoRAs") if os.path.isdir(folder)]
    for app in ("open-generative-ai", "azulejo-studio"):
        try:
            with open(os.path.join(data, app, "models/models.json")) as file:
                saved = json.load(file)
            wanted += list(saved.get("folders", [])) + [os.path.dirname(model["path"]) for model in saved.get("models", [])]
        except FileNotFoundError:
            pass
        except (ValueError, KeyError, TypeError, OSError) as error:
            print(f"     The desktop app's list of folders can't be read ({type(error).__name__}).", file=sys.stderr)
elif choice != "none":
    wanted = [part for part in choice.split(":") if part]
folders = []
for folder in wanted:
    real = os.path.realpath(folder)
    if not os.path.isdir(real) or not os.access(real, os.R_OK | os.X_OK):
        print(f"     Skipped, because it isn't there: {folder}", file=sys.stderr)
        continue
    too_wide = real == "/" or os.path.realpath(home) == real or os.path.realpath(home).startswith(real + "/")
    if too_wide:
        print(f"     Skipped, because it holds much more than models: {folder}", file=sys.stderr)
        continue
    if (real + "/").startswith(os.path.realpath(storage) + "/"):
        continue  # mounted already
    if real not in folders:
        folders.append(real)
folders = [each for each in folders if not any(each != other and each.startswith(other + "/") for other in folders)]
safe = lambda text: text.replace("$", "$$")
service = {"environment": {"AZULEJO_FOLDERS": safe(json.dumps(folders))}}
if folders:
    mount = lambda each: {"type": "bind", "source": safe(each), "target": safe(each), "read_only": True, "bind": {"create_host_path": False}}
    service["volumes"] = [mount(each) for each in folders]
# What an Azulejo Studio trained is shown as trained, with its dataset's name. Nothing is changed there.
trained = next((library + "/LoRA-Training" for library in libraries.splitlines() if os.path.isdir(library + "/LoRA-Training")), None)
if choice == "auto" and trained:
    service["environment"]["AZULEJO_TRAINED_FOLDER"] = safe(trained)
    service.setdefault("volumes", []).append({"type": "bind", "source": safe(trained), "target": safe(trained), "read_only": True, "bind": {"create_host_path": False}})
# Training starts from SDXL Base, which may be in one of them.
base = [each for each in folders if os.path.isfile(os.path.join(each, "sd_xl_base_1.0.safetensors"))]
services = {"studio": service, **({"trainer": {"volumes": [mount(each) for each in base]}} if base else {})}
target = os.path.join(storage, "Docker/config/folders.json")
text = json.dumps({"services": services}, indent=2) + "\n"
try:
    with open(target) as file:
        same = file.read() == text
except FileNotFoundError:
    same = False
if not same:
    with open(target + ".new", "w") as file:
        file.write(text)
    os.replace(target + ".new", target)
PY
}

# ---------- Vision model ----------
# The Prompt Gallery asks a model in Ollama. Ollama stays closed to the network: a small program passes on what
# the container asks through a socket file. Without Ollama the gallery works too, only without suggested prompts.
vision_pid() { local pid; pid="$(cat "$STORAGE/Docker/vision/bridge.pid" 2>/dev/null)" || return 1; [[ "$pid" =~ ^[0-9]+$ ]] && tr '\0' ' ' 2>/dev/null < "/proc/$pid/cmdline" | grep -qF "docker/vision-bridge.py $STORAGE/Docker/vision/ollama.sock" && echo "$pid"; }
vision() {
  if vision_pid >/dev/null; then return 0; fi
  curl --silent --fail --max-time 3 http://127.0.0.1:11434/api/version >/dev/null || { info "Ollama isn't running, so the Prompt Gallery can't suggest prompts. Everything else works."; return 0; }
  setsid python3 -I "$ROOT/docker/vision-bridge.py" "$STORAGE/Docker/vision/ollama.sock" </dev/null >/dev/null 2>&1 9>&- &
  echo $! > "$STORAGE/Docker/vision/bridge.pid"
  for _ in $(seq 20); do [[ -S "$STORAGE/Docker/vision/ollama.sock" ]] && break; sleep 0.1; done
  if vision_pid >/dev/null; then ok "Vision models of this computer connected"; else warn "The vision model couldn't be connected. Everything else works."; fi
}
vision_stop() { local pid; if pid="$(vision_pid)"; then kill "$pid" 2>/dev/null || true; fi; rm -f -- "$STORAGE/Docker/vision/bridge.pid"; }

# ---------- Fooocus ----------
# A program of its own in Fooocus/, see FOOOCUS.md. The container can't start programs here. A small program does it, and
# only takes the requests to start, stop or look. It ends with the studio, and Fooocus itself goes on until it is stopped.
fooocus_pid() { local pid; pid="$(cat "$STORAGE/Docker/fooocus/manager.pid" 2>/dev/null)" || return 1; [[ "$pid" =~ ^[0-9]+$ ]] && tr '\0' ' ' 2>/dev/null < "/proc/$pid/cmdline" | grep -qF "scripts/fooocus/manager.py serve $STORAGE/Docker/fooocus/manager.sock" && echo "$pid"; }
fooocus() {
  fooocus_stop # so that a new version of it takes over after an update
  setsid python3 -I -B "$ROOT/scripts/fooocus/manager.py" serve "$STORAGE/Docker/fooocus/manager.sock" </dev/null >/dev/null 2>&1 9>&- &
  echo $! > "$STORAGE/Docker/fooocus/manager.pid"
  for _ in $(seq 20); do [[ -S "$STORAGE/Docker/fooocus/manager.sock" ]] && break; sleep 0.1; done
  if fooocus_pid >/dev/null; then ok "Fooocus can be started from the studio"; else warn "Fooocus couldn't be connected. Everything else works."; fi
}
fooocus_stop() { local pid; if pid="$(fooocus_pid)"; then kill "$pid" 2>/dev/null || true; fi; rm -f -- "$STORAGE/Docker/fooocus/manager.pid" "$STORAGE/Docker/fooocus/manager.sock"; }

# Sets GPU_NAME, or GPU_PROBLEM with the exact reason.
detect_gpu() {
  GPU_NAME='' GPU_PROBLEM=''
  local answer
  if ! command -v nvidia-smi >/dev/null; then GPU_PROBLEM="NVIDIA's driver isn't installed (nvidia-smi is missing)."; return 1; fi
  if ! answer="$(nvidia-smi --query-gpu=name --format=csv,noheader 2>&1)"; then GPU_PROBLEM="NVIDIA's driver doesn't answer: ${answer%%$'\n'*}"; return 1; fi
  GPU_NAME="$(grep -m1 'RTX 4090' <<<"$answer" || head -n1 <<<"$answer")"
  [[ -n "$GPU_NAME" ]] || { GPU_PROBLEM="No NVIDIA card was found."; return 1; }
  if ! docker info --format '{{json .}}' 2>/dev/null | python3 -I -c '
import glob, json, sys
folders = json.load(sys.stdin).get("CDISpecDirs") or ["/etc/cdi", "/var/run/cdi"]
sys.exit(0 if any("nvidia.com/gpu" in open(file).read() for folder in folders for file in glob.glob(folder + "/*")) else 1)' 2>/dev/null; then
    GPU_PROBLEM="Docker has no description of the NVIDIA card (CDI)."; return 1
  fi
}

gpu_help=(
  "Install NVIDIA Container Toolkit if it is missing: https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/"
  "Describe the card to Docker again: sudo nvidia-ctk cdi generate --output=/etc/cdi/nvidia.yaml"
  "This is also needed after a driver update without a restart."
  "To go without the card for now: $ROOT/run.sh cpu"
)

# Asks the real engine, in a container that is gone afterwards.
gpu_in_container() {
  local answer
  if ! answer="$(docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp \
      --user "$(id -u):$(id -g)" --device nvidia.com/gpu=all --entrypoint /app/engine/sd-cli "$IMAGE" --list-devices 2>&1)" ||
     ! grep -qi '^Vulkan[0-9]*.*nvidia' <<<"$answer"; then
    GPU_PROBLEM="A container can't use the card. The exact answer was: $(tail -n 3 <<<"$answer" | tr '\n' ' ')"
    return 1
  fi
}

choose_mode() {
  local wanted="$1"
  if [[ "$wanted" == cpu ]]; then MODE=cpu; info "CPU mode was chosen. Images take much longer."; return; fi
  if detect_gpu; then
    ok "NVIDIA ${GPU_NAME#NVIDIA } detected"
    MODE=gpu
  elif [[ "$wanted" == gpu ]]; then
    die "GPU mode isn't possible. $GPU_PROBLEM" "${gpu_help[@]}"
  else
    MODE=cpu
    warn "Starting on the CPU, which is much slower. $GPU_PROBLEM"
  fi
}

confirm_gpu() {
  local wanted="$1"
  [[ "$MODE" == gpu ]] || return 0
  if gpu_in_container; then ok "GPU inference available"; return; fi
  [[ "$wanted" != gpu ]] || die "GPU mode isn't possible. $GPU_PROBLEM" "${gpu_help[@]}"
  warn "Starting on the CPU, which is much slower. $GPU_PROBLEM"
  MODE=cpu
}

# ---------- Image ----------
# Changes whenever a file that goes into the image does.
fingerprint() {
  ( cd "$ROOT" && { find src public resources scripts desktop docker training -type f -not -path 'desktop/.*' -not -name '*.env*' -print0
      printf '%s\0' Dockerfile .dockerignore package.json package-lock.json next.config.ts postcss.config.mjs tsconfig.json; } |
      LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -c1-16 )
}
image_fingerprint() { docker image inspect --format '{{index .Config.Labels "studio.azulejo.source"}}' "$IMAGE" 2>/dev/null || true; }

build() {
  local docker_root free
  docker_root="$(docker info --format '{{.DockerRootDir}}')"
  free="$(df --output=avail -B1000000000 -- "$(dirname -- "$docker_root")" | tail -n 1 | tr -d ' ')"
  (( free >= MIN_BUILD_GB )) || die "Only $free GB is free for Docker images in $docker_root." "At least $MIN_BUILD_GB GB is needed."
  FINGERPRINT="$(fingerprint)"
  info "Building the image. The first time takes several minutes."
  compose build "$@" "$SERVICE" || die "The image couldn't be built." "The reason is in the output above. Your data and models weren't touched."
  ok "Image built"
}
build_if_needed() {
  FINGERPRINT="$(fingerprint)"
  local have; have="$(image_fingerprint)"
  if [[ -z "$have" ]]; then build; elif [[ "$have" != "$FINGERPRINT" ]]; then
    if is_running && [[ "$(training_job active)" ]]; then die "The source changed, but a LoRA is being trained, and a new version would interrupt it." "Wait for it, or save and stop it with: $ROOT/run.sh training-stop"; fi
    info "The source changed since the last build."; build; else ok "Image up to date"; fi
}

# ---------- Running ----------
state() {
  local now
  local which="${1:-$CONTAINER}"
  if now="$(docker inspect --type container --format '{{.State.Status}}{{if .State.Health}}/{{.State.Health.Status}}{{end}}' "$which" 2>/dev/null)"; then echo "$now"; else echo missing; fi
}
is_running() { [[ "$(state)" == running* ]]; }

show_logs() { info "The last lines of the log:" >&2; docker logs --tail 25 "$CONTAINER" 2>&1 | sed 's/^/     | /' >&2 || true; }

port_is_free() {
  is_running && return 0
  local holder; holder="$(ss -Hltn "sport = :$PORT" 2>/dev/null || true)"
  [[ -z "$holder" ]] || die "Port $PORT is already used by another program." "See which one: ss -ltnp 'sport = :$PORT'" "Or choose another OGA_PORT in $ROOT/.env."
}

wait_healthy() {
  local waited=0 now
  while :; do
    now="$(state)"
    case "$now" in
      running/healthy) return 0 ;;
      running/starting|running/unhealthy|created*) ;;
      *) show_logs; die "The studio stopped while starting ($now)." "The reason is usually in the log above." "Check the setup with: $ROOT/run.sh doctor" ;;
    esac
    if (( waited >= HEALTH_SECONDS )); then show_logs; die "The studio didn't become healthy within $HEALTH_SECONDS seconds." "Check the setup with: $ROOT/run.sh doctor"; fi
    sleep 1; waited=$((waited + 1))
  done
}

fetch() { curl --silent --show-error --fail --max-time 15 "http://localhost:$PORT$1"; }
json() { python3 -I -c 'import json,sys; d=json.load(sys.stdin); print(eval(sys.argv[1], {"d": d, "len": len, "sum": sum, "min": min}))' "$1"; }

open_browser() {
  local place="${1:-}"
  [[ "$OPEN" == 1 && ( -n "${DISPLAY:-}" || -n "${WAYLAND_DISPLAY:-}" ) ]] && command -v xdg-open >/dev/null || return 0
  echo "Opening browser automatically..."
  # Without the lock, or a browser that stays open would keep other commands waiting.
  ( setsid xdg-open "http://localhost:$PORT$place" >/dev/null 2>&1 9>&- & )
}

summary() {
  local local_ai found
  local_ai="$(fetch /api/local)"
  if (( $# )); then found="$1"; else found=''; fi
  echo
  echo "Installed models:  $(json 'sum(1 for m in d["models"] if m["available"])' <<<"$local_ai")"
  echo "Available LoRAs:   $(json 'len(d["loras"])' <<<"$local_ai")"
  echo "Available storage: $(free_gb "$STORAGE") GB"
  if [[ "$MODE" == gpu ]]; then
    echo "GPU memory:        $(docker exec "$CONTAINER" nvidia-smi --query-gpu=memory.free,memory.total --format=csv,noheader,nounits | awk -F', ' 'NR==1{printf "%d MiB free of %d MiB", $1, $2}')"
  else echo "GPU memory:        not used (CPU mode)"; fi
  if [[ -n "$found" ]]; then json '"\n".join("Note: " + p for p in d["problems"])' <<<"$found" | grep . || true; fi
}

start() {
  local wanted="$1" answer
  printf '%sOpen Generative AI — Docker Launcher%s\n\n' "$B" "$N"
  check_docker
  check_storage
  make_folders
  lock
  choose_mode "$wanted"
  write_folders
  port_is_free
  build_if_needed
  confirm_gpu "$wanted"
  # The training service was asked for now, or was there before.
  if [[ "$(state "$TRAINER")" != missing ]]; then TRAINING=1; fi
  if (( TRAINING )) && [[ "$MODE" != gpu ]]; then warn "The training service needs the NVIDIA card, so it stays off."; quiet docker stop "$TRAINER" 2>/dev/null || true; TRAINING=0; fi
  local services=("$SERVICE"); if (( TRAINING )); then services+=(trainer); fi
  retire_preview
  vision
  fooocus
  # One fixed project and container name: starting again changes nothing, or replaces it.
  compose up -d --no-build --remove-orphans "${services[@]}" || { show_logs; die "The container couldn't start." "The reason is in the output above." "Check the setup with: $ROOT/run.sh doctor"; }
  remember_mode
  info "Waiting for the studio..."
  wait_healthy
  if [[ "$MODE" == gpu ]]; then
    answer="$(fetch /api/local | json 'd["automatic"]')"
    [[ "$answer" == *NVIDIA* ]] || { show_logs; die "GPU mode is on, but the studio would use: $answer." "${gpu_help[@]}"; }
  fi
  answer="$(docker exec "$CONTAINER" node -e 'const D=require("/app/server/node_modules/better-sqlite3");const d=new D("/data/azulejo.db",{readonly:true});console.log(d.pragma("quick_check",{simple:true}))')" || answer=failed
  [[ "$answer" == ok ]] || die "The database has a problem: $answer." "Your latest backups are in $STORAGE/Docker/backups."
  ok "Database ready"
  local found
  found="$(docker exec "$CONTAINER" node /app/docker/discover.cjs)" || { show_logs; die "The model folders couldn't be searched." "Check the setup with: $ROOT/run.sh doctor"; }
  ok "Model library ready ($(json 'd["models"]' <<<"$found") models)"
  ok "LoRA library ready ($(json 'd["loras"]' <<<"$found") LoRAs)"
  [[ "$(fetch '/api/jobs?limit=1' | json '"total" in d')" == True ]] || die "The backend's answer isn't what was expected." "See the log: $ROOT/run.sh logs"
  ok "Backend healthy"
  [[ "$(fetch /)" == *"Open Generative AI"* ]] || die "The page isn't what was expected." "See the log: $ROOT/run.sh logs"
  ok "Frontend healthy"
  if (( TRAINING )); then
    for _ in $(seq 30); do [[ "$(state "$TRAINER")" != running/healthy ]] || break; sleep 1; done
    [[ "$(state "$TRAINER")" == running/healthy ]] || { docker logs --tail 15 "$TRAINER" >&2 || true; die "The training service didn't start." "The studio itself works. Check the setup with: $ROOT/run.sh doctor"; }
    ok "Training service ready. It trains only what you start in the studio"
  fi
  printf '\n%sOpen Generative AI is ready.%s\n\nApplication URL:\nhttp://localhost:%s\n\n' "$B" "$N" "$PORT"
  open_browser "${OPEN_AT:-}"
  summary "$found"
}

lock() {
  # One start, stop or build at a time, also from the desktop launcher.
  exec 9> "$STORAGE/Docker/config/.lock"
  flock -n 9 && return 0
  info "Another run.sh is busy. Waiting for it..."
  flock -w 900 9 || die "Another run.sh has been busy for 15 minutes." "Look for it with: pgrep -af run.sh"
}

quiet() { "$@" >/dev/null; }
need_running() { is_running || die "The studio isn't running." "Start it with: $ROOT/run.sh"; }
# For commands on a setup that exists already.
prepare() { quiet check_docker; quiet check_storage; make_folders; recall_mode; [[ -f "$STORAGE/Docker/config/folders.json" ]] || write_folders; }

stop() {
  prepare; lock
  [[ "$(state)" != missing ]] || { ok "The studio isn't running"; return; }
  info "Stopping. Unfinished downloads and trainings are kept. Resume them in the studio."
  compose stop "$SERVICE" # first, because it has a running training saved
  if [[ "$(state "$TRAINER")" == running* ]]; then quiet docker stop --time 100 "$TRAINER"; fi
  [[ "$(state "$PREVIEW")" == running* ]] || { vision_stop; fooocus_stop; }
  ok "Stopped. Your images, history and models are kept."
}

status() {
  quiet check_docker
  recall_mode
  local now; now="$(state)"
  echo "Container: $now"
  [[ "$now" == running* ]] || { echo "Start it with: $ROOT/run.sh"; return 1; }
  echo "Training:  $(state "$TRAINER" | sed "s/^missing$/not added (optional: .\/run.sh training)/")"
  echo "Mode:      $MODE"
  echo "URL:       http://localhost:$PORT"
  docker stats --no-stream --format 'CPU:       {{.CPUPerc}}'$'\n''Memory:    {{.MemUsage}}' "$CONTAINER"
  local local_ai; local_ai="$(fetch /api/local)" || { show_logs; return 1; }
  echo "Engine:    $(json 'd["automatic"]' <<<"$local_ai")"
  echo "Downloads: $(json 'str(sum(1 for x in d["downloads"] if x["status"] in ("queued","downloading"))) + " active, " + str(sum(1 for x in d["downloads"] if x["status"] in ("paused","failed"))) + " paused or failed"' <<<"$local_ai" 2>/dev/null || echo unknown)"
  summary
}

backup() {
  prepare; lock
  local result
  if is_running; then result="$(docker exec "$CONTAINER" node /app/docker/backup.cjs)" || die "The backup failed." "The studio's data wasn't changed."
  else result="$(compose run --rm --no-deps -T --entrypoint node "$SERVICE" /app/docker/backup.cjs)" || die "The backup failed." "The studio's data wasn't changed."; fi
  ok "Backup checked: $(json 'str(d["jobs"]) + " history entries, " + str(d["images"]) + " images"' <<<"$result")"
  info "$STORAGE/Docker/backups/$(json 'd["name"]' <<<"$result")"
  info "Models, LoRAs and keys aren't in it."
}

FAILED=0
check() { local what="$1"; shift; local answer; if answer="$("$@" 2>&1)"; then ok "$what"; else bad "$what"; [[ -z "$answer" ]] || tail -n 6 <<<"$answer" | sed 's/^/     | /' >&2; FAILED=$((FAILED + 1)); fi; }

t_config()    { export OGA_STORAGE="$STORAGE"; docker compose --project-directory "$ROOT" -f "$ROOT/docker-compose.yml" config -q && docker compose --project-directory "$ROOT" -f "$ROOT/docker-compose.yml" -f "$ROOT/compose.gpu.yaml" config -q && compose config -q; }
t_single()    { [[ "$(docker ps -aq --filter label=com.docker.compose.project=open-generative-ai --filter label=com.docker.compose.service="$SERVICE" --filter label=com.docker.compose.oneoff=False | wc -l)" == 1 ]]; }
t_user()      { local id; id="$(docker exec "$CONTAINER" id -u)"; [[ "$id" != 0 && "$id" == "$(id -u)" ]]; }
t_locked()    { [[ "$(docker inspect --format '{{.HostConfig.Privileged}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}} {{.HostConfig.SecurityOpt}}' "$CONTAINER")" == "false true [ALL] [no-new-privileges:true]" ]]; }
t_memory()    { [[ "$(docker inspect --format '{{.HostConfig.Memory}} {{.HostConfig.MemorySwap}} {{.HostConfig.OomScoreAdj}}' "$CONTAINER")" == "$((10#$MEMORY * 1073741824)) $((10#$MEMORY * 1073741824)) 500" ]]; }
t_socket()    { ! docker inspect --format '{{range .Mounts}}{{.Source}}{{"\n"}}{{end}}' "$CONTAINER" | grep -q docker.sock; }
t_localhost() { [[ "$(docker port "$CONTAINER" 4321/tcp)" == "127.0.0.1:$PORT" ]]; }
t_foreign()   { [[ "$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: example.com' "http://127.0.0.1:$PORT/api/jobs")" == 403 && "$(curl -s -o /dev/null -w '%{http_code}' -H 'Origin: https://example.com' "http://localhost:$PORT/api/jobs")" == 403 ]]; }
t_health()    { docker exec "$CONTAINER" /app/docker/healthcheck.sh; }
t_page()      { [[ "$(fetch /)" == *"Open Generative AI"* ]]; }
t_database()  { [[ "$(docker exec "$CONTAINER" node -e 'const D=require("/app/server/node_modules/better-sqlite3");console.log(new D("/data/azulejo.db",{readonly:true}).pragma("integrity_check",{simple:true}))')" == ok ]]; }
t_trainer()   { [[ "$(docker inspect --format '{{.HostConfig.Privileged}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.CapDrop}} {{.HostConfig.SecurityOpt}} {{.HostConfig.NetworkMode}}' "$TRAINER")" == "false true [ALL] [no-new-privileges:true] none" && "$(docker exec "$TRAINER" id -u)" == "$(id -u)" ]] && ! docker inspect "$TRAINER" | grep -Eq 'docker.sock|azulejo_keys'; }
t_cuda()      { docker exec -e HF_HUB_OFFLINE=1 "$TRAINER" "$STORAGE/LoRA-Training/.engine/venv/bin/python" -c 'import torch; assert torch.cuda.is_available(); x = torch.rand(2048, 2048, device="cuda"); assert (x @ x).isfinite().all(); print(torch.__version__, torch.version.cuda, torch.cuda.get_device_name(0))' > "$STORAGE/Docker/run/cuda" && [[ "$(fetch /api/training | json 'd["engine"]["state"]')" == ready ]]; }
t_separate()  { ! docker inspect --format '{{range .Mounts}}{{.Source}}{{"\n"}}{{end}}' "$CONTAINER" | grep -q '\.local/share/open-generative-ai'; }
t_secrets()   { ! docker inspect "$CONTAINER" "$IMAGE" | grep -Eq '"(HF_TOKEN|CIVITAI_API_KEY|MUAPI_API_KEY)='; }
t_weights()   { [[ -z "$(docker run --rm --network none --entrypoint find "$IMAGE" /app -name '*.safetensors' -o -name '*.ckpt' -o -name '*.gguf' -o -name '.env*' -o -name '*.db')" ]]; }
t_models()    { [[ "$(fetch /api/local | json 'sum(1 for m in d["models"] if m["available"]) > 0')" == True ]]; }
t_loras()     { [[ "$(fetch /api/local | json 'len(d["loras"]) > 0')" == True ]]; }
t_gpu()       { [[ "$(fetch /api/local | json '"NVIDIA" in d["automatic"] and not any("Intel(R) UHD" in x["name"] or "Graphics (" in x["name"] for x in d["devices"])')" == True ]]; }
t_unit()      { docker build --quiet --target test -t open-generative-ai:test "$ROOT" >/dev/null && docker run --rm --init --network none open-generative-ai:test; }

t_image() {
  # A temporary container with an empty library in memory. Models are read-only, and there is no network.
  local name="azulejo-selftest-$$" args=() result models="$STORAGE/Models" place
  # Without models of its own, the ones of an Azulejo Studio library.
  if [[ -z "$(find "$models" -name '*.safetensors' -print -quit)" ]]; then while read -r place; do models="$place/Models"; done < <(library); fi
  [[ "$MODE" == gpu ]] && args+=(--device nvidia.com/gpu=all -e AZULEJO_REQUIRE_GPU=1)
  # A LoRA of yours, if there is one for SDXL that isn't large. It is only read.
  local lora; lora="$(fetch /api/local | json 'min(((x["size"], x["path"]) for x in d["loras"] if x["family"] == "sdxl" and x["size"] > 1e8), default=(0, ""))[1]' 2>/dev/null || true)"
  [[ -f "$lora" && "$MODE" == gpu ]] && args+=(--mount "type=bind,source=$lora,target=/extra/$(basename -- "$lora"),readonly")
  docker run -d --rm --name "$name" --network none --cap-drop ALL --security-opt no-new-privileges --read-only --user "$(id -u):$(id -g)" \
    --tmpfs "/tmp:mode=1777" --tmpfs "/data:mode=1777" --tmpfs "/data/images:mode=1777" --tmpfs "/data/models:mode=1777" --tmpfs "/cache:mode=1777" --tmpfs "/loras:mode=1777" \
    -v "$models:$models:ro" -e "AZULEJO_MODEL_FOLDER=/data/models" -e AZULEJO_LORA_FOLDER=/loras "${args[@]}" "$IMAGE" >/dev/null || return 1
  result="$(docker exec "$name" sh -c "curl -V >/dev/null 2>&1; node -e 'fetch(\"http://127.0.0.1:4321/\")' 2>/dev/null; for i in \$(seq 60); do /app/docker/healthcheck.sh 2>/dev/null && break; sleep 1; done; node -e '
    fetch(\"http://127.0.0.1:4321/api/local/folders\",{method:\"POST\",headers:{\"Content-Type\":\"application/json\"},body:JSON.stringify({path:process.argv[1]})}).then((r)=>process.exit(r.ok?0:1))' '$models' && node /app/docker/selftest.cjs" 2>&1)" || { echo "$result"; docker logs --tail 5 "$name" 2>&1; docker stop -t 5 "$name" >/dev/null; return 1; }
  docker stop -t 10 "$name" >/dev/null
  grep '^{' <<<"$result" > "$STORAGE/Docker/config/selftest.json"
}

tests() {
  prepare; need_running
  echo "Docker"
  check "Compose files are valid" t_config
  check "There is exactly one studio container" t_single
  check "It runs as you, not as root" t_user
  check "It is unprivileged, with a read-only system" t_locked
  check "It can't use up this computer's memory" t_memory
  check "It has no access to Docker itself" t_socket
  check "Only this computer can reach it" t_localhost
  check "Requests from other sites are refused" t_foreign
  check "No keys in its configuration or image" t_secrets
  check "No model weights, databases or .env files in the image" t_weights
  echo "Application"
  check "Health check passes" t_health
  check "The page loads" t_page
  check "The database is intact" t_database
  check "The desktop app's library isn't shared" t_separate
  check "Local models are listed" t_models
  check "LoRAs are listed" t_loras
  [[ "$MODE" != gpu ]] || check "The engine uses the NVIDIA card" t_gpu
  if [[ "$(state "$TRAINER")" == running* ]]; then
    check "The training service has no network, keys or privileges" t_trainer
    check "PyTorch uses the NVIDIA card (CUDA) in it, and the studio reaches it" t_cuda
    info "PyTorch, CUDA, card: $(cat "$STORAGE/Docker/run/cuda" 2>/dev/null)"
  fi
  check "A real image, made offline in a temporary library" t_image
  [[ -f "$STORAGE/Docker/config/selftest.json" ]] && { while read -r line; do info "$(json '"{model}{with_lora} on {device}: {size} in {seconds} s, card up to {busy}% busy, {memoryMb} MiB used".format(with_lora=" with the LoRA " + d["lora"] if d["lora"] else "", **d)' <<<"$line")"; done < "$STORAGE/Docker/config/selftest.json"; rm -f -- "$STORAGE/Docker/config/selftest.json"; }
  check "Unit tests" t_unit
  echo
  if (( FAILED )); then die "$FAILED checks failed."; fi
  ok "All checks passed. No download was started and no credits were spent."
}

doctor() {
  echo "Docker"; check_docker
  info "Images are kept in $(docker info --format '{{.DockerRootDir}}'), with $(free_gb "$(dirname -- "$(docker info --format '{{.DockerRootDir}}')")") GB free"
  echo "Storage"; check_storage
  info "$(free_gb "$STORAGE") GB free. Files belong to $(stat -c %U -- "$STORAGE"), and you are $(id -un)"
  local name
  for name in data images config cache downloads backups; do
    if [[ ! -d "$STORAGE/Docker/$name" ]]; then info "Docker/$name will be made at the first start"
    elif [[ -w "$STORAGE/Docker/$name" ]]; then ok "Docker/$name is writable"
    else bad "Docker/$name can't be written to"; FAILED=$((FAILED + 1)); fi
  done
  local keys="$STORAGE/Docker/config/keys.env"
  if [[ -f "$keys" ]]; then
    if [[ "$(stat -c %a -- "$keys")" == 600 ]]; then ok "Only you can read the key file"; else bad "Others can read the key file. Fix it with: chmod 600 '$keys'"; FAILED=$((FAILED + 1)); fi
    for name in HF_TOKEN CIVITAI_API_KEY MUAPI_API_KEY; do if grep -Eq "^$name=.+" "$keys"; then info "$name is set"; else info "$name isn't set (optional)"; fi; done
  fi
  echo "GPU"
  if detect_gpu; then
    ok "NVIDIA ${GPU_NAME#NVIDIA } detected, driver $(nvidia-smi --query-gpu=driver_version --format=csv,noheader | head -n1)"
    if [[ -z "$(image_fingerprint)" ]]; then info "The image isn't built yet, so the engine can't be tried in a container"
    elif gpu_in_container; then ok "The AI engine can use it in a container (Vulkan)"
    else bad "$GPU_PROBLEM"; printf '     %s\n' "${gpu_help[@]}" >&2; FAILED=$((FAILED + 1)); fi
  else bad "$GPU_PROBLEM"; printf '     %s\n' "${gpu_help[@]}" >&2; FAILED=$((FAILED + 1)); fi
  echo "Network"
  if is_running; then
    if fetch / >/dev/null; then ok "http://localhost:$PORT answers"; else bad "http://localhost:$PORT doesn't answer"; FAILED=$((FAILED + 1)); fi
  elif [[ -z "$(ss -Hltn "sport = :$PORT")" ]]; then ok "Port $PORT is free"
  else bad "Port $PORT is used by another program"; FAILED=$((FAILED + 1)); fi
  echo "Studio"; info "Container: $(state)"
  if [[ "$(image_fingerprint)" == "$(fingerprint)" ]]; then ok "The image matches the source"; else info "The image will be built at the next start"; fi
  echo
  if (( FAILED )); then die "$FAILED problems found."; fi
  ok "No problems found"
}

# Asks a running studio, and changes nothing.
models() {
  need_running
  fetch /api/local | python3 -I -c '
import json, sys
state = json.load(sys.stdin)
size = lambda each: "{:6.1f} GB".format(each["size"] / 1e9)
print("Models")
for each in sorted(state["models"], key=lambda each: each["name"].lower()):
    print(" ", size(each), " {:<7}{}{}".format(each["family"], each["name"], "" if each["available"] else "  (the file is gone)"))
print("LoRAs:", len(state["loras"]), "files,", size({"size": sum(each["size"] for each in state["loras"])}).strip())
active = [each for each in state["downloads"] if each["status"] not in ("done", "completed", "canceled")]
print("Downloads:", len(active) or "none")
for each in active: print("  {}  {}".format(each["status"], each.get("name") or each.get("file") or ""))'
  info "Add more in the studio, under Hugging Face or Civitai. This command downloads nothing."
}

# Brings the album links, people, names, favorites and saved combinations of an Azulejo Studio on this computer.
# It is only read. What is here already stays as it is, and the history and keys are left out.
adopt() {
  local from was=0
  prepare
  from="$(library | while read -r place; do if [[ -f "$place/Docker/data/azulejo.db" ]]; then echo "$place"; fi; done | head -n 1)"
  [[ -n "$from" ]] || die "No Azulejo Studio library with a database was found." "Nothing was changed."
  [[ -f "$STORAGE/Docker/data/azulejo.db" ]] || die "Start the studio once first." "Run: $ROOT/run.sh"
  if is_running; then was=1; [[ -z "$(training_job active)" ]] || die "A LoRA is being trained." "Save and stop it first with: $ROOT/run.sh training-stop"; fi
  backup
  if (( was )); then quiet compose stop "$SERVICE"; fi
  python3 -I "$ROOT/docker/adopt.py" "$from" "$STORAGE" || { if (( was )); then quiet compose start "$SERVICE"; fi; die "Nothing was brought over." "The reason is above."; }
  if (( was )); then quiet compose start "$SERVICE"; wait_healthy; ok "The studio is running again"; fi
}

# Puts a backup back. What is there now is backed up first, so this can be undone too.
restore() {
  local name="$1" was=0
  prepare
  if [[ -z "$name" ]]; then
    echo "Backups in $STORAGE/Docker/backups:"
    find "$STORAGE/Docker/backups" -mindepth 1 -maxdepth 1 -name 'azulejo-*' -printf '  %f\n' | sort
    echo "Put one back with: ./run.sh restore NAME"
    return
  fi
  [[ "$name" =~ ^azulejo-[0-9]{8}-[0-9]{6}$ && -f "$STORAGE/Docker/backups/$name/azulejo.db" ]] || die "There is no backup called $name." "See which there are: $ROOT/run.sh restore"
  if is_running; then
    was=1
    [[ -z "$(training_job active)" ]] || die "A LoRA is being trained." "Save and stop it first with: $ROOT/run.sh training-stop"
  fi
  info "Saving the present state first."
  backup
  if (( was )); then compose stop "$SERVICE"; fi
  local result
  result="$(compose run --rm --no-deps -T --entrypoint node "$SERVICE" /app/docker/restore.cjs "$name")" || { if (( was )); then compose start "$SERVICE"; fi; die "The backup wasn't restored." "The reason is above."; }
  ok "Restored $name: $(json 'str(d["jobs"]) + " history entries, " + str(d["images"]) + " missing files put back"' <<<"$result")"
  if (( was )); then compose start "$SERVICE"; wait_healthy; ok "The studio is running again"; else info "Start it with: $ROOT/run.sh"; fi
}

# Only for this account, and only when asked. Without it, Docker itself brings back a studio that was running.
autostart() {
  local file="${XDG_CONFIG_HOME:-$HOME/.config}/autostart/open-generative-ai-docker.desktop"
  case "$1" in
    on) launcher "$file" "Open Generative AI opens after you sign in. Undo it with: $ROOT/run.sh autostart off" ;;
    off) rm -f -- "$file"; ok "Open Generative AI no longer opens after you sign in" ;;
    *) if [[ -f "$file" ]]; then echo "On: it opens after you sign in."; else echo "Off. Turn it on with: ./run.sh autostart on"; fi ;;
  esac
}

launcher() {
  local file="${1:-${XDG_DATA_HOME:-$HOME/.local/share}/applications/open-generative-ai-docker.desktop}" icon="$ROOT/desktop/icon.svg" run="$ROOT/run.sh"
  [[ "$run" != *[\"\`\$\\%]* ]] || die "The project's path has characters that a launcher can't use."
  mkdir -p -- "$(dirname -- "$file")"
  cat > "$file" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Open Generative AI Docker
Comment=Start Open Generative AI in Docker and open it in the browser
Exec="$run" --gui start
Icon=$icon
Terminal=false
Categories=Graphics;
Keywords=image;art;AI;docker;
StartupNotify=false
DESKTOP
  if (( $# > 1 )); then ok "$2"; return; fi
  ok "Launcher added: Open Generative AI Docker"
  info "Remove it with: rm '$file'"
}

usage() {
  cat <<TEXT
Open Generative AI in Docker

  ./run.sh            find the GPU, start everything and open the browser
  ./run.sh start      the same
  ./run.sh gpu        start with the NVIDIA card, or stop with an error
  ./run.sh cpu        start without a graphics card
  ./run.sh stop       stop safely; everything is kept
  ./run.sh restart    stop and start again in the same mode
  ./run.sh status     what is running, and with what
  ./run.sh logs       follow the log (Ctrl+C to leave)
  ./run.sh build      build the image if the source changed
  ./run.sh rebuild    build it again from nothing; no data is deleted
  ./run.sh update     build from the source here, and restart
  ./run.sh models     list the installed models, LoRAs and downloads
  ./run.sh backup     save the history, images and settings
  ./run.sh restore    list the backups; with a name, put that one back
  ./run.sh adopt      copy albums, people, favorites and combinations from an Azulejo Studio here
  ./run.sh test       test the application and its container
  ./run.sh doctor     look for problems

  ./run.sh training         add the training service (it is installed once), and open the LoRA Training Studio
  ./run.sh training-off     remove that service; datasets and LoRAs are kept
  ./run.sh training-status  what is being trained, and how far it is
  ./run.sh training-logs    follow the log of the current training
  ./run.sh training-stop    save and stop the current training; it can go on later

  ./run.sh images           download what is new in your Civitai profile, once it was imported
  ./run.sh images NAME      import the LoRA images of this Civitai profile, such as your own

  ./run.sh photos           open your Google Photos library
  ./run.sh photos FILE      add the Google Photos links in a text file, and open it
  ./run.sh photos-status    what is in that library, without showing the links

  ./run.sh vision           connect the vision models of Ollama, for the Prompt Gallery

  ./run.sh fooocus          connect Fooocus to the studio; ./fooocus.sh help has its own commands

  ./run.sh preview          run this version separately on port 4322, without touching the main studio
  ./run.sh preview-stop     stop that copy; the next update of the main studio takes over its library

  ./run.sh launcher   add "Open Generative AI Docker" to the applications menu
  ./run.sh autostart on|off open the studio after you sign in, or not
  ./run.sh help       this text

Settings: copy .env.example to .env
Keys:     $STORAGE/Docker/config/keys.env
TEXT
}

# ---------- LoRA training ----------
trainer_version() { sed -n 's/^readonly VERSION=//p' "$ROOT/training/setup.sh"; }

# An Azulejo Studio library may have the same trainer already. Then it is copied, so nothing is downloaded.
copy_trainer() {
  local from to="$STORAGE/LoRA-Training/.engine" part="$STORAGE/LoRA-Training/.engine.part"
  [[ ! -e "$to" ]] || return 0
  while read -r from; do
    from+=/LoRA-Training/.engine
    [[ "$(cat "$from/version" 2>/dev/null)" == "$(trainer_version)" ]] || continue
    info "Copying the trainer from $from (about 9 GB)."
    rm -rf -- "$part"
    cp -a --reflink=auto -- "$from" "$part" || die "The trainer couldn't be copied." "Nothing was changed in $from."
    # A Python environment knows its own place.
    python3 -I - "$from" "$to" "$part" <<'PY' || die "The copied trainer couldn't be set up."
import os, sys
old, new, part = sys.argv[1:]
for base in ("venv", "home", "python"):
    for folder, folders, names in os.walk(os.path.join(part, base)):
        for name in names + folders:
            file = os.path.join(folder, name)
            if os.path.islink(file):
                target = os.readlink(file)
                if target.startswith(old + "/"): os.unlink(file); os.symlink(new + target[len(old):], file)
            elif os.path.isdir(file): continue
            elif folder.endswith("/bin") or name == "pyvenv.cfg" or name.endswith((".pth", ".egg-link")) or name == "direct_url.json" or name.startswith("__editable__"):
                with open(file, "rb") as source: data = source.read()
                if old.encode() in data:
                    with open(file, "wb") as target: target.write(data.replace(old.encode(), new.encode()))
PY
    mv -- "$part" "$to"
    ok "Trainer copied"
    return
  done < <(library)
}

training() {
  check_docker
  check_storage
  make_folders
  detect_gpu || die "LoRA training needs the NVIDIA card. $GPU_PROBLEM" "It never runs on the processor."
  ok "$GPU_NAME detected"
  copy_trainer
  if [[ "$(cat "$STORAGE/LoRA-Training/.engine/version" 2>/dev/null)" != "$(trainer_version)" ]]; then
    info "Installing the trainer on the shared drive. This happens once and downloads about 6 GB."
    "$ROOT/training/setup.sh" "$STORAGE/LoRA-Training" || die "The trainer couldn't be installed." "The reason is above. Run this again to continue where it stopped."
  fi
  ok "LoRA trainer ready"
  TRAINING=1 OPEN_AT="/#/training" start gpu
}

training_off() {
  prepare; lock
  if [[ "$(state "$TRAINER")" == missing ]]; then ok "The training service isn't there"; return; fi
  if is_running && [[ "$(training_job active)" ]]; then die "A LoRA is being trained." "Save and stop it first with: $ROOT/run.sh training-stop"; fi
  quiet docker stop --time 100 "$TRAINER" # so that it says goodbye to the studio
  quiet docker rm "$TRAINER"
  ok "Training service removed. Your datasets, checkpoints and LoRAs are kept."
}

need_studio() { is_running || die "The studio isn't running." "Start it with: $ROOT/run.sh training"; }

training_status() {
  if ! is_running; then echo "The studio isn't running. Start it with: $ROOT/run.sh training"; return 1; fi
  fetch /api/training | python3 -I -c '
import json, sys
state = json.load(sys.stdin)
if state["problem"]: print("Problem:", state["problem"])
print("Trainer:", state["engine"]["state"])
gpu = state["gpu"]
print("GPU:    ", "{name}, {busy}% busy, {usedMb} of {totalMb} MiB, {temperature} C".format(**gpu) if gpu else "not found")
print("Datasets:", len(state["datasets"]), "of which approved:", sum(each["approved"] for each in state["datasets"]))
if state["task"]: print("Working: ", state["task"]["label"], state["task"]["done"], "of", state["task"]["total"])
for job in state["jobs"]:
    line = "  {status:<12}{name}  step {step} of {steps}".format(**job)
    if job["status"] == "training" and job["secondsLeft"] is not None: line += ", about {} min left".format(round(job["secondsLeft"] / 60))
    if job["status"] == "training" and job["loss"] is not None: line += ", loss {:.4f}".format(job["loss"])
    print(line)
    if job["message"]: print("             ", job["message"])
if not state["jobs"]: print("Nothing has been queued yet.")'
}

# The job that is running, or else the last one that did.
training_job() {
  fetch /api/training | python3 -I -c '
import json, sys
jobs = json.load(sys.stdin)["jobs"]
over = {"done", "failed", "canceled", "interrupted", "waiting"}
active = [job for job in jobs if job["status"] not in over]
if sys.argv[1] == "active": jobs = active
chosen = (active or [job for job in jobs if job["startedAt"]])[-1:]
print(*(job["dataset"] + " " + job["id"] for job in chosen))' "$1"
}

training_logs() {
  need_studio
  local found dataset job; found="$(training_job any)" || die "The studio didn't answer." "See: $ROOT/run.sh logs"
  read -r dataset job <<<"$found" || true
  [[ -n "$job" ]] || die "Nothing has been trained yet."
  exec tail -n 60 -F "$STORAGE/LoRA-Training/$dataset/logs/$job.log"
}

training_stop() {
  need_studio
  local found dataset job; found="$(training_job active)" || die "The studio didn't answer." "See: $ROOT/run.sh logs"
  read -r dataset job <<<"$found" || true
  if [[ -z "$job" ]]; then ok "Nothing is being trained."; return; fi
  curl --silent --show-error --fail --max-time 15 -H 'Content-Type: application/json' -d "{\"action\":\"cancel\",\"job\":\"$job\"}" "http://localhost:$PORT/api/training" >/dev/null || die "The training couldn't be stopped." "See: $ROOT/run.sh training-logs"
  ok "Saving and stopping $dataset. Resume it later under Training Queue."
}

# ---------- Civitai images ----------
# Shows how far the import is until it ends, and what it brought.
images() {
  is_running || die "The studio isn't running." "Start it with: $ROOT/run.sh"
  python3 -I - "http://localhost:$PORT/api/previews" "$1" <<'PY' || die "Not every picture was downloaded." "The reasons are above. Run this again to try once more."
import json, sys, time, urllib.error, urllib.request

def ask(body=None):
    request = urllib.request.Request(sys.argv[1], json.dumps(body).encode() if body else None, {"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=30) as answer: return json.load(answer)
    except urllib.error.HTTPError as problem:
        sys.exit(json.load(problem).get("error", str(problem)))
    except OSError as problem:
        sys.exit(f"The studio didn't answer: {problem}")

state = ask()
name = sys.argv[2] or state["creator"]
if not name: sys.exit("Say whose images: ./run.sh images YOUR_CIVITAI_NAME")
state = ask({"action": "import", "creator": name})
last = ""
while state["task"] or state["waiting"]:
    task = state["task"]
    if task:
        line = "  {label}: {done}".format(**task) + (" of {}".format(task["total"]) if task["total"] else "")
        if line != last: print(line, flush=True)
        last = line
    time.sleep(2)
    state = ask()
models = state["models"]
print("Models:  ", len(models))
print("Images:  ", sum(each["here"] for each in models), "of", sum(each["images"] for each in models))
print("Storage: ", round(sum(each["bytes"] for each in models) / 1e6), "MB in", state["folder"])
print("Matched: ", len({each["model"] for each in state["matches"].values()}), "models with", len(state["matches"]), "LoRA files here")
for problem in state["problems"]: print("Problem: ", problem)
sys.exit(1 if state["problems"] else 0)
PY
}

# ---------- A separate copy, for a new version while the main studio is busy ----------
preview_compose() {
  local files=(-f "$ROOT/compose.preview.yaml")
  [[ -f "$STORAGE/Docker/preview/folders.json" ]] && files+=(-f "$STORAGE/Docker/preview/folders.json")
  OGA_STORAGE="$STORAGE" OGA_PREVIEW_PORT="$PREVIEW_PORT" OGA_UID="$(id -u)" OGA_GID="$(id -g)" TZ="${TZ:-$(cat /etc/timezone 2>/dev/null || echo UTC)}" \
    docker compose --project-directory "$ROOT" --env-file /dev/null "${files[@]}" "$@"
}

preview() {
  prepare; lock
  local home="$STORAGE/Docker/preview" waited=0
  mkdir -p -m 700 -- "$home"
  mkdir -p -- "$home/data/images" "$home/data/models" "$home/data/training" "$home/cache"
  # Second names of the same files, so this takes no space. New pictures get files of their own.
  if [[ ! -d "$home/Previews" ]]; then
    if [[ -d "$STORAGE/LoRAs/Previews" ]]; then cp -al -- "$STORAGE/LoRAs/Previews" "$home/Previews"; else mkdir -- "$home/Previews"; fi
  fi
  [[ -d "$STORAGE/LoRAs/Previews" ]] || mkdir -- "$STORAGE/LoRAs/Previews"
  [[ -e "$home/data/models/hashes.json" || ! -r "$STORAGE/Docker/downloads/hashes.json" ]] || cp -- "$STORAGE/Docker/downloads/hashes.json" "$home/data/models/hashes.json"
  python3 -I -c 'import json,sys; d=json.load(open(sys.argv[1])); json.dump({"services": {"preview": d["services"]["studio"]}}, open(sys.argv[2], "w"))' "$STORAGE/Docker/config/folders.json" "$home/folders.json"
  if [[ "$(state "$PREVIEW")" != running* ]]; then
    [[ -z "$(ss -Hltn "sport = :$PREVIEW_PORT")" ]] || die "Port $PREVIEW_PORT is already used by another program." "See which one: ss -ltnp 'sport = :$PREVIEW_PORT'"
  fi
  vision
  fooocus_pid >/dev/null || fooocus
  info "Building the separate copy. The main studio keeps running."
  preview_compose build --quiet || die "The copy couldn't be built." "The reason is in the output above. The main studio wasn't touched."
  preview_compose up -d --no-build || die "The copy couldn't start." "The main studio wasn't touched."
  until [[ "$(state "$PREVIEW")" == running/healthy ]]; do
    if (( waited++ >= HEALTH_SECONDS )); then docker logs --tail 25 "$PREVIEW" >&2 || true; die "The copy didn't become healthy." "The main studio wasn't touched."; fi
    sleep 1
  done
  quiet docker exec "$PREVIEW" node /app/docker/discover.cjs
  ok "The separate copy is ready: http://localhost:$PREVIEW_PORT"
  info "It can't make images or train. Stop it with: $ROOT/run.sh preview-stop"
}

preview_stop() {
  quiet check_docker
  if [[ "$(state "$PREVIEW")" == missing ]]; then ok "There is no separate copy"; return; fi
  preview_compose down
  ok "Separate copy stopped. Your Google Photos library is kept."
}

# The main studio has the new version now. It gets what was made in the copy, and nothing is overwritten.
retire_preview() {
  local home="$STORAGE/Docker/preview" folder
  [[ "$(state "$PREVIEW")" != missing ]] || return 0
  quiet docker stop --time 20 "$PREVIEW"; quiet docker rm "$PREVIEW"
  if [[ -f "$home/data/google-photos.json" && ! -e "$STORAGE/Docker/data/google-photos.json" ]]; then cp -p -- "$home/data/google-photos.json" "$STORAGE/Docker/data/google-photos.json"; fi
  # Favorites, names and settings from Women Studio. The main studio reads them once, and keeps its own where it has some.
  if [[ -f "$home/data/azulejo.db" && ! -e "$STORAGE/Docker/data/women.json" ]]; then
    python3 -I - "$home/data/azulejo.db" "$STORAGE/Docker/data/women.json" <<'PY' || info "The settings made in the copy's Women Studio couldn't be read. They stay in $home/data"
import json, os, sqlite3, sys
db = sqlite3.connect(sys.argv[1]); db.row_factory = sqlite3.Row
rows = [dict(row) for row in db.execute("SELECT * FROM women")] if db.execute("SELECT 1 FROM sqlite_master WHERE name = 'women'").fetchone() else []
if rows:
    with open(os.open(sys.argv[2], os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as file: json.dump(rows, file)
PY
  fi
  # Its Prompt Gallery: what the vision model saw, and the user's own prompts, hearts and templates.
  if [[ -f "$home/data/azulejo.db" && ! -e "$STORAGE/Docker/data/prompts.json" ]]; then
    python3 -I - "$home/data/azulejo.db" "$STORAGE/Docker/data/prompts.json" <<'PY' || info "The prompts made in the copy couldn't be read. They stay in $home/data"
import json, os, sqlite3, sys
db = sqlite3.connect(sys.argv[1]); db.row_factory = sqlite3.Row
if db.execute("SELECT 1 FROM sqlite_master WHERE name = 'image_prompts'").fetchone():
    found = {table: [dict(row) for row in db.execute(f"SELECT * FROM {table}")] for table in ("image_prompts", "prompt_notes", "prompt_templates", "prompt_presets") if db.execute("SELECT 1 FROM sqlite_master WHERE name = ?", (table,)).fetchone()}
    found["running"] = db.execute("SELECT 1 FROM prompt_settings WHERE key = 'running' AND value = '1'").fetchone() is not None
    if any(found.values()):
        with open(os.open(sys.argv[2], os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as file: json.dump(found, file)
PY
  fi
  if [[ -d "$home/Previews/_covers" ]]; then mkdir -p -- "$STORAGE/LoRAs/Previews/_covers"; cp -rn -- "$home/Previews/_covers/." "$STORAGE/LoRAs/Previews/_covers/"; fi
  for folder in "$home/data/training"/*/; do
    [[ -f "$folder/dataset.json" && ! -e "$STORAGE/LoRA-Training/$(basename -- "$folder")" ]] || continue
    cp -r -- "$folder" "$STORAGE/LoRA-Training/$(basename -- "$folder")"
  done
  ok "The separate copy is gone, and the main studio has its Google Photos library"
}

# ---------- Google Photos ----------
# The main studio's port, or the separate copy's while the main one still runs a version without the library.
photos_port() {
  local port
  for port in "$PORT" "$PREVIEW_PORT"; do
    if curl --silent --fail --max-time 15 -o /dev/null "http://localhost:$port/api/photos"; then echo "$port"; return; fi
  done
}

# Links go from the file to the studio on this computer. They are never printed.
photos() {
  local port
  quiet check_docker
  port="$(photos_port)"
  if [[ -z "$port" ]]; then
    if is_running; then
      info "The running version has no Google Photos library yet, and updating it now could interrupt a training or a download."
      preview; port="$PREVIEW_PORT"
    else OPEN=0 start auto; port="$PORT"; fi
  fi
  PORT="$port"
  if [[ -n "$1" ]]; then
    [[ -f "$1" && -r "$1" ]] || die "The file can't be read: $1"
  python3 -I - "http://localhost:$PORT/api/photos" "$1" <<'PY' || die "The links weren't added." "The reason is above."
import json, sys, urllib.error, urllib.request
with open(sys.argv[2], encoding="utf-8", errors="replace") as file: text = file.read(1_000_000)
request = urllib.request.Request(sys.argv[1], json.dumps({"action": "add-links", "text": text}).encode(), {"Content-Type": "application/json"})
try:
    with urllib.request.urlopen(request, timeout=30) as answer: said = json.load(answer)["said"]
except urllib.error.HTTPError as problem:
    sys.exit(json.load(problem).get("error", str(problem)))
except OSError as problem:
    sys.exit(f"The studio didn't answer: {problem}")
print("Links added:", said["added"], "  already there:", said["known"])
PY
  fi
  photos_status || exit 1
  echo; echo "Google Photos: http://localhost:$PORT/#/photos"
  open_browser "/#/photos"
}

photos_status() {
  local answer port; port="$(photos_port)"
  if [[ -z "$port" ]]; then echo "No studio with a Google Photos library is running. Start it with: $ROOT/run.sh photos"; return 1; fi
  answer="$(curl --silent --fail --max-time 15 "http://localhost:$port/api/photos")" || return 1
  echo "Page:      http://localhost:$port/#/photos$([[ "$port" == "$PREVIEW_PORT" ]] && echo "  (separate copy)")"
  python3 -I -c '
import collections, json, sys
state = json.load(sys.stdin)
albums, images = state["albums"], state["images"]
words = {"open": "open for anyone with the link", "sign-in": "ask for a Google sign-in", "gone": "expired or no longer shared", "unreachable": "could not be reached", "waiting": "not checked yet"}
print("Links:    ", len(albums))
for name, count in collections.Counter(each["state"] for each in albums).most_common(): print("           ", count, words[name])
print("With imported pictures:", sum(bool(each["images"]) for each in albums), " linked to a LoRA:", sum(bool(each["lora"]) for each in albums))
print("Pictures: ", len(images), "favorites:", sum(each["favorite"] for each in images), " reference:", sum(each["reference"] for each in images))
print("Storage:  ", round(state["bytes"] / 1e6, 1), "MB in", state["folder"])
print("Datasets: ", len(state["datasets"]), "of which approved:", sum(each["approved"] for each in state["datasets"]))
google = state["google"]
print("Google:   ", {"connected": "connected", "reconnect": "needs you to connect again", "off": "not connected"}[google["state"]] + ("" if google["configured"] else " (no Google client entered yet; it is optional)"))
if state["task"]: print("Working:  ", state["task"]["label"], state["task"]["done"], "of", state["task"]["total"])
if state["problem"]: print("Problem:  ", state["problem"])
for problem in state["problems"]: print("Problem:  ", problem)' <<<"$answer"
}

main() {
  if [[ "${1:-}" == --gui ]]; then GUI=1; shift; fi
  local command="${1:-start}"
  (( $# <= 1 )) || [[ "$command" =~ ^(images|photos|restore|autostart)$ && $# == 2 ]] || die "One command at a time." "See: $ROOT/run.sh help"
  (( EUID != 0 )) || die "Don't run this as root." "Your own account is enough, and keeps your files yours."
  load_settings
  case "$command" in
    start|auto) start auto ;;
    gpu|cpu) start "$command" ;;
    stop) stop ;;
    restart) prepare; local mode="$MODE"; [[ "$(state)" == missing ]] && mode=auto; if is_running; then stop; fi; start "$mode" ;;
    status) status || exit 1 ;;
    logs) quiet check_docker; [[ "$(state)" != missing ]] || die "There is no container yet." "Start it with: $ROOT/run.sh"; exec docker logs --follow --tail 100 "$CONTAINER" ;;
    adopt) adopt ;;
    build) prepare; lock; build_if_needed ;;
    rebuild) prepare; lock; build --no-cache ;;
    update) prepare; local mode="$MODE"; [[ "$(state)" == missing ]] && mode=auto; start "$mode" ;;
    backup) backup ;;
    test) tests ;;
    doctor) doctor ;;
    training) training ;;
    training-status) training_status || exit 1 ;;
    training-logs) training_logs ;;
    training-stop) training_stop ;;
    training-off) training_off ;;
    models) models ;;
    restore) restore "${2:-}" ;;
    autostart) autostart "${2:-}" ;;
    images) images "${2:-}" ;;
    photos) photos "${2:-}" ;;
    photos-status) photos_status || exit 1 ;;
    vision) prepare; vision; if vision_pid >/dev/null; then ok "The Prompt Gallery can use the vision models in Ollama"; else exit 1; fi ;;
    fooocus) prepare; fooocus; fooocus_pid >/dev/null || exit 1 ;;
    preview) preview ;;
    preview-stop) preview_stop ;;
    launcher) launcher ;;
    help|-h|--help) usage ;;
    *) die "Unknown command: $command" "See: $ROOT/run.sh help" ;;
  esac
}
main "$@"
