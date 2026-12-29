#!/bin/bash
# Installs the face finder on a Mac: its own Python, OpenCV and two small models. The LoRA Mixer's High Quality
# needs it. Training itself needs an NVIDIA card, so PyTorch and Kohya's trainer aren't installed here.
# Usage: setup-macos.sh <Training folder>. It works with the old Bash that macOS has.
set -Eeuo pipefail
VERSION=1
UV_VERSION=0.14.0
UV_SHA=9f29a3f22aff771cb5695eb5e3f77e359177e6d09ea0278b0aa3928ec6b63fb1
ZOO=48b10fa505aeb51fbd127fc60a5c660040e823b7

folder="${1:?Usage: setup-macos.sh <Training folder>}"
engine="$folder/.engine"
stop() { printf 'ERROR %s\n' "$*"; exit 1; }
trap 'echo "ERROR The step on line $LINENO failed. Run it again to continue where it stopped."' ERR

[[ -d "$(dirname "$folder")" ]] || stop "$(dirname "$folder") doesn't exist. Is the drive connected?"
mkdir -p "$engine/tmp" "$engine/models"
[[ "$(cat "$engine/version" 2>/dev/null || true)" == "$VERSION" ]] && { echo READY; exit 0; }
free=$(( $(df -k "$engine" | awk 'NR==2 {print $4}') / 1000000 ))
(( free >= 2 )) || stop "The face finder needs 2 GB, and only $free GB are free on that drive."

export UV_CACHE_DIR="$engine/cache" UV_PYTHON_INSTALL_DIR="$engine/python" UV_HTTP_TIMEOUT=600 UV_NO_CONFIG=1 TMPDIR="$engine/tmp"
same() { [[ -f "$2" && "$(shasum -a 256 "$2" | cut -d ' ' -f 1)" == "$1" ]]; }
# get <address> <file> <sha256>
get() {
  if same "$3" "$2"; then return 0; fi
  curl -fsSL --retry 5 --retry-delay 3 -C - -o "$2.part" "$1"
  same "$3" "$2.part" || { rm -f "$2.part"; stop "A download isn't what was published: $1"; }
  mv "$2.part" "$2"
}
again() { for _ in 1 2 3 4; do "$@" && return 0; echo "The connection broke. Trying again."; sleep 5; done; return 1; }

echo "STEP 1/3 Python"
get "https://github.com/astral-sh/uv/releases/download/$UV_VERSION/uv-aarch64-apple-darwin.tar.gz" "$engine/tmp/uv.tar.gz" "$UV_SHA"
tar -xzf "$engine/tmp/uv.tar.gz" -C "$engine/tmp"
uv="$engine/tmp/uv-aarch64-apple-darwin/uv"
again "$uv" python install --no-bin -q 3.10
[[ -x "$engine/venv/bin/python" ]] || "$uv" venv -q --managed-python --python 3.10 "$engine/venv"
python="$engine/venv/bin/python"

echo "STEP 2/3 Face finder"
again "$uv" pip install -q --python "$python" "opencv-python-headless==4.10.0.84" "numpy==1.26.4" "imagehash==4.3.2" "pillow==11.3.0"
get "https://github.com/opencv/opencv_zoo/raw/$ZOO/models/face_detection_yunet/face_detection_yunet_2023mar.onnx" "$engine/models/yunet.onnx" 8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4
get "https://github.com/opencv/opencv_zoo/raw/$ZOO/models/face_recognition_sface/face_recognition_sface_2021dec.onnx" "$engine/models/sface.onnx" 0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79

echo "STEP 3/3 Checking"
"$python" -c 'import cv2, imagehash, numpy, sys; cv2.FaceDetectorYN.create(sys.argv[1], "", (320, 320))' "$engine/models/yunet.onnx" >/dev/null
rm -rf "$engine/tmp" "$engine/cache"
echo "$VERSION" > "$engine/version"
echo READY
