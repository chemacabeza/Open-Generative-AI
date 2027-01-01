#!/usr/bin/env bash
# Fooocus in its own Docker image, as another way to run it. ./fooocus.sh docker build|start|test|logs|stop
# The image is made from Fooocus/Dockerfile, unchanged, with a repair before and one after. It uses the same models,
# which it can only read.
set -Eeuo pipefail
ROOT="$(cd -- "$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")/../.." && pwd -P)"
readonly ROOT IMAGE=open-generative-ai-fooocus:local NAME=open-generative-ai-fooocus
# In NVIDIA's image only root may write to /tmp. Then apt can't check signatures, and the build stops.
readonly NVIDIA=nvidia/cuda:12.4.1-base-ubuntu22.04 REPAIRED=open-generative-ai-fooocus-base:local PLAIN=open-generative-ai-fooocus:upstream
stop() { echo "[NO] $*" >&2; exit 1; }
docker info >/dev/null 2>&1 || stop "Docker isn't running, or your account may not use it. See ./run.sh doctor"
address() { docker port "$NAME" 7865/tcp 2>/dev/null | head -n 1; }

case "${1:-}" in
  build)
    printf 'FROM %s\nRUN chmod 1777 /tmp\n' "$NVIDIA" | docker build --quiet --tag "$REPAIRED" - >/dev/null
    work="$(mktemp -d)"; trap 'rm -rf -- "${work:?}"' EXIT
    # Fooocus' own list, and what ./fooocus.sh keeps there: its Python, links and a log that can contain prompts.
    cp "$ROOT/Fooocus/Dockerfile" "$work/Dockerfile"
    { cat "$ROOT/Fooocus/.dockerignore"; printf '\n/.service\n**/__pycache__\n'; } > "$work/Dockerfile.dockerignore"
    docker build --build-context "$NVIDIA=docker-image://$REPAIRED" --file "$work/Dockerfile" --tag "$PLAIN" "$ROOT/Fooocus"
    # Fooocus names only its main packages. The newest versions of the others don't work with its Gradio, and its page
    # stays empty. So they get the versions of ./fooocus.sh install. PyTorch stays as it is,
    # and gets the xFormers that was made for it: 0.0.23 is for PyTorch 2.1.1. The image's Python 3.10 needs async-timeout.
    mkdir "$work/last"; cp -r "$ROOT/scripts/fooocus/python" "$work/last/python"
    grep -vE '^(#|torch==|torchvision==|nvidia-|triton==|setuptools==)' "$ROOT/scripts/fooocus/requirements.lock" > "$work/last/packages.txt"
    printf '%s\n' xformers==0.0.22.post7 async-timeout==4.0.3 >> "$work/last/packages.txt"
    printf 'FROM %s\nUSER root\nCOPY packages.txt /content/packages.txt\nRUN pip install --no-cache-dir --no-deps -r /content/packages.txt && pip uninstall --yes typing-inspection\nCOPY python/sitecustomize.py /content/python/\nENV PYTHONPATH=/content/python\nUSER user\n' "$PLAIN" > "$work/last/Dockerfile"
    docker build --tag "$IMAGE" "$work/last"
    echo "[OK] Image built. Start it with: ./fooocus.sh docker start" ;;
  start)
    docker image inspect "$IMAGE" >/dev/null 2>&1 || stop "The image isn't built yet. Run: ./fooocus.sh docker build"
    if [[ -n "$(address)" ]]; then echo "Fooocus runs in Docker already: http://$(address)"; exit 0; fi
    [[ "$(id -u)" == 1000 ]] || stop "The image works as user 1000, and you are $(id -u). It couldn't save pictures in your folder. Use ./fooocus.sh install instead."
    options="$(python3 -I -B "$ROOT/scripts/fooocus/manager.py" container)"
    mapfile -t options <<<"$options"
    mkdir -p "$ROOT/Fooocus/outputs"
    docker run --detach --rm --name "$NAME" --device nvidia.com/gpu=all --cap-drop ALL --security-opt no-new-privileges --oom-score-adj 500 \
      "${options[@]}" --mount "type=bind,source=$ROOT/Fooocus/outputs,target=/content/data/outputs" \
      --env "CMDARGS=--listen --disable-analytics --disable-preset-download" "$IMAGE" >/dev/null
    for _ in $(seq 240); do
      place="$(address)"; [[ -n "$place" ]] || stop "The container stopped. Run it without --detach and --rm to see why, or look at: docker events"
      if curl --silent --fail --max-time 2 --output /dev/null "http://$place/"; then echo "[OK] Fooocus runs in Docker: http://$place"; exit 0; fi
      sleep 1
    done
    docker logs --tail 30 "$NAME" >&2; stop "Fooocus didn't answer within four minutes." ;;
  test)
    [[ -n "$(address)" ]] || stop "Start it first: ./fooocus.sh docker start"
    shift
    docker exec --interactive "$NAME" python -I - < "$ROOT/scripts/fooocus/packages.py"
    docker exec "$NAME" python -c 'import torch, torchvision, xformers, xformers.ops as ops
x = torch.rand(1, 4096, 64, device="cuda")
import http.client, ssl
assert http.client.HTTPSConnection("localhost")._context.verify_mode == ssl.CERT_REQUIRED
assert ops.memory_efficient_attention(x, x, x).isfinite().all()
print("[OK] PyTorch", torch.__version__, "| CUDA", torch.version.cuda, "| xFormers", xformers.__version__, "| calculated on", torch.cuda.get_device_name(0))'
    docker run --rm --interactive --network host --user "$(id -u):$(id -g)" --mount "type=bind,source=$ROOT,target=$ROOT" --env HOME=/tmp --env PYTHONDONTWRITEBYTECODE=1 --entrypoint python "$IMAGE" "$ROOT/scripts/fooocus/picture.py" "http://$(address)" --outputs "$ROOT/Fooocus/outputs" "$@" ;;
  logs) exec docker logs --follow --tail 60 "$NAME" ;;
  stop) if [[ -n "$(address)" ]]; then docker stop "$NAME" >/dev/null; fi; echo "[OK] Fooocus doesn't run in Docker. Pictures are kept in Fooocus/outputs." ;;
  *) echo "Usage: ./fooocus.sh docker build|start|test|logs|stop"; [[ -z "${1:-}" ]] ;;
esac
