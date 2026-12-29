#!/bin/bash
# Double-click this in Finder. It opens Terminal and installs Open Generative AI.
# If macOS says that it can't be opened: System Settings, Privacy & Security, Open Anyway.
cd "$(dirname "${BASH_SOURCE[0]}")" || exit 1
mkdir -p "$HOME/Library/Logs/Open Generative AI"
log="$HOME/Library/Logs/Open Generative AI/install.log"
echo "Open Generative AI is being installed. You can follow it here. Keep this window open."
set -o pipefail
if /bin/bash ./install-macos.sh "$@" 2>&1 | tee "$log"; then
  echo; echo "You can close this window."
else
  echo; echo "The installation didn't finish. Double-click the installer again to continue."
  echo "A log is here: $log"
fi
