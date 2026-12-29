#!/usr/bin/env bash
# Saves the history, pictures and settings. The same as ./run.sh backup.
exec "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)/run.sh" backup "$@"
