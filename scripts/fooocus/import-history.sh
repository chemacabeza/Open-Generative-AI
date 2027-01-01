#!/usr/bin/env bash
# Brings Fooocus with its whole Git history into the folder Fooocus/ of this repository, or a newer version of it later.
# Usage: scripts/fooocus/import-history.sh <Fooocus repository or address> [branch]
#
# Every commit keeps its author, date, message and place. Three things change, so the commits get new ids:
#   - paths start with Fooocus/, so that `git log` and `git blame` work on the files where they are now;
#   - model weights (*.pth) and two developers' test pictures (a.png, img.png) are left out. Upstream removed them long ago;
#   - each message ends with the id that the commit has upstream ("Fooocus-commit: …").
# The same commits always get the same ids. So running this again with a newer Fooocus is an ordinary merge.
# The repository that is read isn't changed. Needs git-filter-repo: https://github.com/newren/git-filter-repo
set -Eeuo pipefail

from="${1:?Usage: import-history.sh <Fooocus repository or address> [branch]}" branch="${2:-main}"
root="$(git -C "$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")" rev-parse --show-toplevel)"
git filter-repo --version >/dev/null 2>&1 || { echo "git-filter-repo is missing: pipx install git-filter-repo" >&2; exit 1; }
[[ -z "$(git -C "$root" status --porcelain)" ]] || { echo "Commit or put away your changes first." >&2; exit 1; }
[[ ! -d "$from" ]] || from="$(cd -- "$from" && pwd -P)"

work="$(mktemp -d)"; trap 'rm -rf -- "${work:?}"' EXIT
git clone --quiet --no-local --single-branch --no-tags --branch "$branch" -- "$from" "$work/fooocus"
cd "$work/fooocus"
upstream="$(git rev-parse HEAD)"
keep=(--force --quiet --prune-empty never --prune-degenerate never --preserve-commit-hashes)
git filter-repo "${keep[@]}" --invert-paths --path-glob '*.pth' --path a.png --path img.png \
  --commit-callback 'commit.message = commit.message.rstrip(b"\n") + b"\n\nFooocus-commit: " + commit.original_id + b"\n"'
git filter-repo "${keep[@]}" --to-subdirectory-filter Fooocus

cd "$root"
git fetch --quiet --no-tags "$work/fooocus" "$branch"
first=(); [[ -e Fooocus/launch.py ]] || first=(--allow-unrelated-histories)
git merge --no-ff "${first[@]}" -m "Bring Fooocus with its history into Fooocus/

Source: https://github.com/lllyasviel/Fooocus
Upstream commit: $upstream
License: GPL-3.0, see Fooocus/LICENSE" FETCH_HEAD
echo "Fooocus ${upstream:0:7} is in Fooocus/."
