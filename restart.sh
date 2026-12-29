#!/usr/bin/env bash
# Stops and starts Open Generative AI in the same mode. The same as ./run.sh restart.
exec "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)/run.sh" restart "$@"
