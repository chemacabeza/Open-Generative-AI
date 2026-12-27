#!/bin/sh
# Checks what the studio needs, then hands over to it.
set -eu
fail() { echo "[azulejo] can't start: $*" >&2; exit 1; }

[ "$(id -u)" -ne 0 ] || fail "it must not run as root."
for folder in /data /data/images /data/models /cache "$AZULEJO_MODEL_FOLDER" "$AZULEJO_LORA_FOLDER"; do
  [ -d "$folder" ] || fail "$folder isn't mounted. Start it with ./run.sh."
  [ -w "$folder" ] || fail "$folder can't be written to by user $(id -u)."
done
mkdir -p "$HOME"

if [ "${AZULEJO_REQUIRE_GPU:-0}" = 1 ]; then
  devices="$("$AZULEJO_ENGINE_DIR/sd-cli" --list-devices 2>&1)" || fail "the AI engine can't list devices: $devices"
  echo "$devices" | grep -qi '^Vulkan[0-9]*.*nvidia' || fail "GPU mode was asked for, but the AI engine can't use an NVIDIA card: $devices"
fi
exec node /app/docker/server.cjs
