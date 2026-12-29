# macOS version: progress

Branch `macos-apple-silicon`, in its own copy. The Ubuntu studio on port 4311 isn't touched by this work.

## Next step

On the MacBook: unpack the ZIP, double-click `Install-Open-Generative-AI.command`, then work through "Open: only possible on the MacBook". `CLAUDE-MACBOOK-SETUP.md` has the prompt for Claude Code.

## Done

| Milestone | Result |
| --- | --- |
| Engine | The official Metal build of the pinned stable-diffusion.cpp has the right checksum, holds ARM64 code and uses Metal. It needs macOS 26. For macOS 13 to 15 the same commit is built on the Mac. |
| Platform layer | Folders in `~/Open-Generative-AI`, memory profiles for 8, 16 and 24 GB, unified memory and pressure, programs end with the app without Linux's tools, drives that Windows also reads |
| Desktop app | Mac menu, Dock, Keychain, storage folder on another drive, backup, browser address on port 4311 |
| Modes | Local, Remote (SSH tunnel, own key, confirmed fingerprint), Demo |
| Installer | Double-click, hardware check, engine choice, signing, DMG, installation, first start |
| Migration | Export on Ubuntu, import in the Mac app, SHA-256, no duplicates, nothing replaced |
| ZIP | `scripts/package-mac-zip.py` makes and checks it |

## Tested on Ubuntu

| Test | Result |
| --- | --- |
| Unit tests | 488 passed, 19 of them for the Mac version |
| Browser tests of the whole studio | 101 passed |
| Types, code rules, ShellCheck | clean |
| ARM64 app, assembled on Ubuntu | every program is ARM64, no Linux program, no broken or absolute link |
| Oldest macOS of the app | 13.0, read from Electron's own program |
| Mac code path in a real Electron window on Ubuntu | first start, folders, Settings, all three modes, port 4311's replacement, clean quit, second start |
| Remote Mode | real SSH tunnel to the studio on Ubuntu, which was only read; wrong key and wrong computer refused; no commands possible |
| Memory options with SDXL and a LoRA, same engine version, RTX 4090 | 8 GB profile 3.4 GB of graphics memory at most, 16 GB profile 5.6 GB. A first hint only: Metal can differ. |
| Engine source with the options for older macOS | builds on Linux for the processor. The Metal part can only be built on a Mac. |
| Installer with stand-ins for Apple's programs, in Bash 3.2, in a folder with spaces | macOS 26, 14, 15 and 12, broken downloads, failed Metal build, replacing, no right to /Applications, app that doesn't stay open |

## Open: only possible on the MacBook

- [ ] The installer with Apple's real programs, and what macOS asks
- [ ] Signing, `codesign --verify`, the disk image
- [ ] The app starts natively, from Launchpad too, and quits completely
- [ ] The engine lists Metal; on macOS 13 to 15 it builds with Metal
- [ ] A real picture: time, highest memory, on 8 or 16 GB
- [ ] A LoRA, the LoRA Mixer, the face finder
- [ ] Database after a restart, offline use, storage on an external drive
- [ ] Keychain, Remote Mode over the home network
- [ ] The migration with real files
- [ ] `./run.sh docker` on ARM64 (the files were only checked, never built)

## Files

New: `Install-Open-Generative-AI.command`, `install-macos.sh`, `build-macos.sh`, `scripts/macos/`, `scripts/package-mac-zip.py`, `desktop/{remote,storage,web,migrate}.ts`, `src/lib/server/platform.ts`, `src/lib/server/local/mac.ts`, `src/components/Execution.tsx`, `migration/`, `training/setup-macos.sh`, `Dockerfile.arm64`, `compose.arm64.yaml`, `tests/unit/macos.test.ts`, the Mac documents.
Changed most: `desktop/main.ts`, `desktop/backend.ts`, `desktop/profile.ts`, `desktop/library.ts`, `scripts/desktop-build.mjs`, `src/lib/server/local/engine.ts`, `src/lib/server/runtime.ts`, `run.sh`.
