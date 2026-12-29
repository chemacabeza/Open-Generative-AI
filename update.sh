#!/usr/bin/env bash
# Builds this version of the source, and restarts with it. The same as ./run.sh update.
exec "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)/run.sh" update "$@"
