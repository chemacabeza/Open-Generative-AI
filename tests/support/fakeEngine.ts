import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { encodePng } from "../../src/lib/server/png";

/** Stands in for sd-cli in browser tests: instant blank pictures (none while there is a file called "hold"; with one called "fail", its words and an error), and the real engine's words about LoRAs. */
export function fakeEngine(folder: string) {
  mkdirSync(folder, { recursive: true });
  for (const [width, height] of [[1024, 1024], [896, 1152], [832, 1216], [1216, 832], [1344, 768], [768, 1344]]) writeFileSync(path.join(folder, `blank-${width}.png`), encodePng(width, height, new Uint8Array(width * height * 3).fill(200)));
  writeFileSync(
    path.join(folder, "sd-cli"),
    `#!/bin/bash
if [ "$1" = --list-devices ]; then printf 'CPU\\tTest CPU\\n'; exit; fi
printf '%s|' "$@" >> '${folder}/calls'; echo >> '${folder}/calls'
case "|$(printf '%s|' "$@")" in *'|-W|896|'*) blank=896;; *'|-W|832|'*) blank=832;; *'|-W|1216|'*) blank=1216;; *'|-W|1344|'*) blank=1344;; *'|-W|768|'*) blank=768;; *) blank=1024;; esac
while [ "$1" != -p ]; do [ "$1" = --lora-model-dir ] && dir=$2; shift; done
[ -n "$dir" ] && for file in "$dir"/*.safetensors; do echo "[I] diffusion: (7 / 9) LoRA tensors have been applied, lora_file_path = $(readlink -f "$file") --- lora.hpp:1"; done
if [ -e '${folder}/fail' ]; then cat '${folder}/fail'; exit 1; fi
printf '  |=>  | 15/30 - 2.16it/s\\r'
sleep 0.2; while [ -e '${folder}/hold' ]; do sleep 0.1; done; cp '${folder}/blank-'$blank.png output.png`,
    { mode: 0o755 },
  );
  return folder;
}
