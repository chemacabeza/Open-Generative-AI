#!/usr/bin/env bash
# Installs the LoRA trainer on the shared drive: its own Python, PyTorch, Kohya's sd-scripts and three
# small helper models. Nothing outside that folder changes, and nothing needs administrator rights.
# Usage: setup.sh <LoRA-Training folder>
set -Eeuo pipefail
readonly VERSION=1
readonly UV_VERSION=0.14.0 UV_SHA=5ef099434875a9c9178db4c6d058b829f9b0619aaf9258ee38dec848acc216b9
readonly SCRIPTS=88ff6b5391e89822d0463df8769591273d0d28b1 # v0.13.1
readonly ZOO=48b10fa505aeb51fbd127fc60a5c660040e823b7
readonly BLIP=353689b859fcf0523410b1806dace5fb46ecdf41 CLIP_L=32bd64288804d66eefd0ccbe215aa642df71cc41 CLIP_G=743c27bd53dfe508a0ade0f50698f99b39d03bec
readonly NEEDED_GB=25

folder="${1:?Usage: setup.sh <LoRA-Training folder>}"
engine="$folder/.engine"
say() { printf '%s\n' "$*"; }
stop() { say "ERROR $*"; exit 1; }
trap 'say "ERROR The step on line $LINENO failed. Run it again to continue where it stopped."' ERR

[[ -d "$(dirname "$folder")" ]] || stop "$(dirname "$folder") doesn't exist. Is the drive connected?"
mkdir -p "$engine"
exec 9> "$engine/.lock"; flock -n 9 || stop "The trainer is already being installed."
[[ "$(cat "$engine/version" 2>/dev/null || true)" == "$VERSION" ]] && { say "READY"; exit 0; }
free=$(( $(df --output=avail -B1 "$engine" | tail -1) / 1000000000 ))
(( free >= NEEDED_GB )) || stop "The trainer needs $NEEDED_GB GB, and only $free GB are free on that drive."
say "Free on the drive: $free GB. The trainer uses about 12 GB."

export UV_CACHE_DIR="$engine/cache" UV_PYTHON_INSTALL_DIR="$engine/python" UV_LINK_MODE=hardlink HF_HOME="$engine/hf" UV_HTTP_TIMEOUT=600 UV_CONCURRENT_DOWNLOADS=2 HF_HUB_DOWNLOAD_TIMEOUT=120 TMPDIR="$engine/tmp" UV_NO_CONFIG=1
mkdir -p "$engine/tmp" "$engine/models"
# get <address> <file> <sha256>
get() {
  if [[ -f "$2" ]] && sha256sum -c --quiet <<<"$3  $2" 2>/dev/null; then return; fi
  curl -fsSL --retry 5 --retry-delay 3 -C - -o "$2.part" "$1"
  sha256sum -c --quiet <<<"$3  $2.part" || { rm -f "$2.part"; stop "A download isn't what was published: $1"; }
  mv "$2.part" "$2"
}

# Packages that arrived stay in the cache, so a slow or broken connection only repeats the one it interrupted.
again() { local attempt; for attempt in 1 2 3 4; do "$@" && return; say "The connection broke. Trying again."; sleep 5; done; return 1; }

say "STEP 1/5 Python"
get "https://github.com/astral-sh/uv/releases/download/$UV_VERSION/uv-x86_64-unknown-linux-gnu.tar.gz" "$engine/tmp/uv.tar.gz" "$UV_SHA"
tar -xzf "$engine/tmp/uv.tar.gz" -C "$engine/tmp"
uv="$engine/tmp/uv-x86_64-unknown-linux-gnu/uv"
again "$uv" python install --no-bin -q 3.10
[[ -x "$engine/venv/bin/python" ]] || "$uv" venv -q --managed-python --python 3.10 "$engine/venv"
python="$engine/venv/bin/python"

say "STEP 2/5 PyTorch (about 4 GB)"
again "$uv" pip install -q --python "$python" torch==2.8.0 torchvision==0.23.0 --index-url https://download.pytorch.org/whl/cu128

say "STEP 3/5 Kohya sd-scripts"
if [[ ! -f "$engine/sd-scripts/$SCRIPTS" ]]; then
  rm -rf "$engine/tmp/sd-scripts-$SCRIPTS" "$engine/sd-scripts"
  curl -fsSL --retry 5 "https://github.com/kohya-ss/sd-scripts/archive/$SCRIPTS.tar.gz" | tar -xz -C "$engine/tmp"
  touch "$engine/tmp/sd-scripts-$SCRIPTS/$SCRIPTS"
  mv "$engine/tmp/sd-scripts-$SCRIPTS" "$engine/sd-scripts"
fi
# The variant without windows does the same work and needs no graphical libraries.
sed 's/^opencv-python==[^;]*;.*/opencv-python-headless==4.10.0.84/; /^-e /d' "$engine/sd-scripts/requirements.txt" > "$engine/tmp/requirements.txt"
again "$uv" pip install -q --python "$python" -r "$engine/tmp/requirements.txt" "imagehash==4.3.2" "pillow"
"$uv" pip install -q --python "$python" --no-deps -e "$engine/sd-scripts"

say "STEP 4/5 Face finder and captions (about 2 GB)"
get "https://github.com/opencv/opencv_zoo/raw/$ZOO/models/face_detection_yunet/face_detection_yunet_2023mar.onnx" "$engine/models/yunet.onnx" 8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4
get "https://github.com/opencv/opencv_zoo/raw/$ZOO/models/face_recognition_sface/face_recognition_sface_2021dec.onnx" "$engine/models/sface.onnx" 0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79
cat > "$engine/tmp/fetch.py" <<'PY'
import sys
from pathlib import Path

from huggingface_hub import snapshot_download
small = ["*.json", "*.txt"]

def fetch(name, revision, **choice):
    folder = snapshot_download(name, revision=revision, **choice)
    # The programs that use it ask for "main". Without this they would look on the internet for what that is.
    main = Path(folder).parents[1] / "refs" / "main"
    main.parent.mkdir(exist_ok=True)
    main.write_text(revision)

fetch("Salesforce/blip-image-captioning-large", sys.argv[1], allow_patterns=[*small, "model.safetensors"])
# Only the word lists. The text models themselves are part of the SDXL checkpoint.
fetch("openai/clip-vit-large-patch14", sys.argv[2], allow_patterns=small)
fetch("laion/CLIP-ViT-bigG-14-laion2B-39B-b160k", sys.argv[3], allow_patterns=small, ignore_patterns=["*.bin*"])
PY
again "$python" "$engine/tmp/fetch.py" "$BLIP" "$CLIP_L" "$CLIP_G"

say "STEP 5/5 Checking"
( cd "$engine/sd-scripts" && HF_HUB_OFFLINE=1 "$python" -c "
import torch, bitsandbytes, cv2, imagehash
from library import strategy_sdxl
from transformers import BlipProcessor
strategy_sdxl.SdxlTokenizeStrategy(None)
BlipProcessor.from_pretrained('Salesforce/blip-image-captioning-large')
print('PyTorch', torch.__version__, '| CUDA', torch.cuda.is_available(), torch.cuda.get_device_name(0) if torch.cuda.is_available() else '')" )
rm -rf "$engine/tmp" "$engine/cache"
echo "$VERSION" > "$engine/version"
say "READY"
