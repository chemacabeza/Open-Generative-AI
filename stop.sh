#!/usr/bin/env bash
# Stops Open Generative AI safely. Everything is kept. The same as ./run.sh stop.
exec "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)/run.sh" stop "$@"
