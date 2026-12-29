# Prompt for Claude Code on the MacBook Air

1. Unpack `Open-Generative-AI-M1.zip` on the MacBook.
2. Open Terminal, type `cd ` with a space, drag the new folder into the window, and press Return.
3. Start `claude` and paste everything below the line.

You don't need Claude for the installation: double-clicking `Install-Open-Generative-AI.command` does the same. Claude helps to test it, and to fix what only shows on a real Mac.

---

Install and test Open Generative AI on this Mac. The current folder is the unpacked Open-Generative-AI-M1.zip. The package was written and checked on Ubuntu, but it has never been built or run on a Mac. Read MACOS-SETUP.md and MACOS-PROGRESS.md first, then work through this and continue until it is finished:

1. Inspect the package. Check the files with `shasum -a 256 -c SHA256SUMS`. Run `./run.sh doctor` and tell me the chip, macOS version, memory, free space, Metal support and whether the Command Line Tools are installed.
2. Run `./install-macos.sh`. It takes the ARM64 app from prebuilt/, gives it a Metal engine that runs on this macOS, signs and verifies it here, makes the DMG, installs the app, starts it and checks that it answers. On macOS 13 to 15 it builds the engine from source: Apple's window for the Command Line Tools then needs my click, so tell me. The build can take longer than one command may run, so start it in the background and follow its output.
3. If something fails, read the logs that the message names, find the cause, fix it in this folder, and run it again. It continues with what is finished. After a change in src/ or desktop/, use `./install-macos.sh --app-from-source`, because prebuilt/ holds the app as it was. Don't work around a failed check by removing it.
4. Verify the result:
   - `codesign --verify --deep --strict` passes, `file` says arm64 for the app and `sd-cli`, and `hdiutil verify release/Open-Generative-AI-arm64.dmg` passes.
   - `sd-cli --list-devices` inside the installed app lists a Metal device (its name starts with MTL).
   - http://localhost:4321/ and http://localhost:4321/lora-mixer answer.
   - Quit the app with ⌘Q. Nothing of it may be left running (`pgrep -fl "Open Generative AI"` and `pgrep -fl sd-cli`). Open it again: settings and history are still there.
   - Force-quit the app during a picture. `sd-cli` must end within about two seconds.
   - Database: `sqlite3 "$HOME/Library/Application Support/Open Generative AI/Library/azulejo.db" "PRAGMA integrity_check; PRAGMA user_version;"` says ok and 11. In the app, make a picture in Demo Mode, mark something as a favorite, restart, and check that both are still there. File, Back Up Library writes a backup.
   - LoRA Mixer: the page opens, its example pictures load, and choices change the prompt. With no LoRA installed it says so.
   - If I agree to about 1 GB of downloads: run `./build-macos.sh --app-from-source`, which also proves that the source builds here, then `npm test` with the Node.js in ~/Library/Caches/open-generative-ai-build. Some tests use Linux programs. Say which ones fail for that reason, and look into every other failure.
5. Test a real picture with Metal, if a compatible model is on this Mac. Look in ~/Open-Generative-AI/Models and in folders I name. Don't download a model without asking me: tell me its name and size first. A Stable Diffusion 1.5 model of about 2 GB is the lightest choice.
   - Measure the time and the highest memory use (`/usr/bin/time -l`, `memory_pressure`, `vm_stat`), and look at the picture itself.
   - If a matching LoRA is there, make the same picture with and without it, then one in the LoRA Mixer.
   - On 8 GB, try SDXL only after 1.5 works. Stop if the memory pressure becomes critical. If the profiles in src/lib/server/local/mac.ts are too high or too careful, correct them from your measurements.
   - Turn the network off and make one more picture.
6. Update MACOS-PROGRESS.md after every step, so that work can continue after an interruption.
7. Report: app version, macOS version and chip, where the app and the DMG are, what was tested with its result, times and memory you measured, which models and LoRAs suit this Mac, and what doesn't work.

Rules:
- Only say that something works after you have seen it work on this Mac.
- Don't use sudo, and don't turn off Gatekeeper, SIP or any other protection. If macOS asks for approval, tell me what to click.
- If Open Generative AI is installed already, ask me before replacing it. Never delete anything in ~/Open-Generative-AI or ~/Library/Application Support/Open Generative AI.
- Don't ask me for passwords or API keys in this chat, don't use credits, don't upload my files, and don't push to GitHub.
- Leave Remote Mode off until I say that I want it. At the end, offer to set up the encrypted connection to my Ubuntu computer with the RTX 4090, following "Set up Remote Mode" in MACOS-SETUP.md: I do the steps on Ubuntu myself. Then check that Test connection names the card, that a small picture I ask for shows its progress, arrives and can be saved here, and that switching back to Local works. Don't change anything on Ubuntu or in any firewall, and don't open ports in a router.
