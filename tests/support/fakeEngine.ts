import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { encodePng } from "../../src/lib/server/png";

/** Stands in for sd-cli in browser tests: instant blank pictures, and the real engine's words about LoRAs. */
export function fakeEngine(folder: string) {
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "blank.png"), encodePng(1024, 1024, new Uint8Array(1024 * 1024 * 3).fill(200)));
  writeFileSync(
    path.join(folder, "sd-cli"),
    `#!/bin/bash
if [ "$1" = --list-devices ]; then printf 'CPU\\tTest CPU\\n'; exit; fi
printf '%s|' "$@" >> '${folder}/calls'; echo >> '${folder}/calls'
while [ "$1" != -p ]; do [ "$1" = --lora-model-dir ] && dir=$2; shift; done
[ -n "$dir" ] && for file in "$dir"/*.safetensors; do echo "[I] diffusion: (7 / 9) LoRA tensors have been applied, lora_file_path = $(readlink -f "$file") --- lora.hpp:1"; done
sleep 0.2; cp '${folder}/blank.png' output.png`,
    { mode: 0o755 },
  );
  return folder;
}
