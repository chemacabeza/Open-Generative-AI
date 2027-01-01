#!/usr/bin/env bash
# Gives Fooocus its own complete Python 3.11, PyTorch with CUDA, and its packages, all inside Fooocus/.
# Nothing else on the computer changes: no system Python, no driver, no administrator rights. It can be run again.
# Downloads about 3 GB the first time and needs about 7 GB.
set -Eeuo pipefail
readonly UV_VERSION=0.14.0 UV_SHA=5ef099434875a9c9178db4c6d058b829f9b0619aaf9258ee38dec848acc216b9 # as in training/setup.sh
readonly PYTHON=3.11 NEEDED_GB=12

here="$(cd -- "$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")" && pwd -P)"
app="$(cd -- "$here/../../Fooocus" && pwd -P)"
own="$app/.service" env="$app/fooocus_env"
say() { printf '%s\n' "$*"; }
stop() { say "ERROR $*" >&2; exit 1; }
trap 'say "ERROR The step on line $LINENO failed. Run it again to continue where it stopped." >&2' ERR

[[ "$(uname -s)-$(uname -m)" == Linux-x86_64 ]] || stop "This installs Fooocus on Linux with a 64-bit Intel or AMD processor. For other systems see Fooocus/readme.md."
mkdir -p -m 700 "$own"
exec 9> "$own/setup.lock"; flock -n 9 || stop "Fooocus is already being installed."
lock="$(cat "$here/requirements.lock" "$here/setup.sh" | sha256sum | cut -c1-16)"
if [[ "$(cat "$env/.complete" 2>/dev/null || true)" == "$lock" ]]; then say "READY Fooocus is installed already."; exit 0; fi
free=$(( $(df --output=avail -B1 "$app" | tail -1) / 1000000000 ))
(( free >= NEEDED_GB )) || stop "Fooocus needs $NEEDED_GB GB while it is installed, and only $free GB are free."

export UV_CACHE_DIR="$own/cache" UV_PYTHON_INSTALL_DIR="$own/python" UV_LINK_MODE=hardlink UV_HTTP_TIMEOUT=600 UV_NO_CONFIG=1
mkdir -p "$own/tmp"
# What arrived stays in the cache, so a broken connection only repeats the package that it interrupted.
again() { local attempt; for attempt in 1 2 3 4; do "$@" && return; say "That didn't work. Trying again."; sleep 5; done; return 1; }

say "STEP 1/4 Python $PYTHON"
archive="$own/tmp/uv.tar.gz"
if ! sha256sum -c --status <<<"$UV_SHA  $archive" 2>/dev/null; then
  curl -fsSL --retry 5 --retry-delay 3 -o "$archive" "https://github.com/astral-sh/uv/releases/download/$UV_VERSION/uv-x86_64-unknown-linux-gnu.tar.gz"
  sha256sum -c --status <<<"$UV_SHA  $archive" || { rm -f "$archive"; stop "The download of uv isn't what was published."; }
fi
tar -xzf "$archive" -C "$own/tmp"
uv="$own/tmp/uv-x86_64-unknown-linux-gnu/uv"
again "$uv" python install --no-bin -q "$PYTHON"
if [[ -e "$env" && ! -e "$env/.managed" ]]; then stop "$env exists and wasn't made by this program. Move it away first."; fi
if [[ ! -x "$env/bin/python" ]]; then "$uv" venv -q --seed --managed-python --python "$PYTHON" "$env"; touch "$env/.managed"; fi
# A Python that was built without these is why Fooocus couldn't start before.
"$env/bin/python" -c 'import bz2, ctypes, lzma, readline, sqlite3, ssl, zlib' || stop "This Python is incomplete."

say "STEP 2/4 PyTorch with CUDA and the packages of Fooocus (about 3 GB)"
# The list is complete, and the description of torchsde 0.2.5 has a mistake that stops a search for dependencies.
again "$uv" pip install -q --no-deps --python "$env/bin/python" --index-strategy unsafe-best-match \
  --extra-index-url https://download.pytorch.org/whl/cu121 -r "$here/requirements.lock"

say "STEP 3/4 Checking the packages"
"$uv" pip check -q --python "$env/bin/python"
(cd "$app" && "$env/bin/python" -c '
import sys
from modules.launch_util import requirements_met
sys.exit(0 if requirements_met("requirements_versions.txt") else "These packages do not fit Fooocus.")')

say "STEP 4/4 Checking the graphics card"
"$env/bin/python" -c '
import torch
card = torch.cuda.is_available()
print("PyTorch", torch.__version__, "| CUDA", torch.version.cuda, "|", torch.cuda.get_device_name(0) if card else "no NVIDIA card can be used: see FOOOCUS.md")'
rm -rf -- "${own:?}/tmp" "${own:?}/cache"
echo "$lock" > "$env/.complete"
say "READY"
