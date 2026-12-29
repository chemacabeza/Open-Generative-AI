# Open Generative AI on a Mac with Apple silicon

The same studio as on Ubuntu, as a native Mac app. Pictures are made on the Mac with Metal.

**State of this package:** everything that can be checked on Ubuntu was checked there. The app was never built, installed or started on a Mac before this package reached one. What still has to be proven on the MacBook is listed in `MACOS-PROGRESS.md`.

## What you need

| | |
| --- | --- |
| Mac | Apple silicon: M1 or newer. Intel Macs don't work. |
| macOS | 13 (Ventura) or newer. That is what the app (Electron) needs. The published Metal engine needs macOS 26, so for 13 to 15 the installer builds the engine on your Mac. |
| Free space | 5 GB for the installation, most of it free again afterwards. The app itself takes about 0.5 GB. Models come on top: Stable Diffusion 1.5 about 2 GB each, SDXL about 7 GB each. |
| Internet | macOS 26: not needed to install. macOS 13 to 15: about 0.3 GB, and Apple's Command Line Tools if they are missing. Afterwards the studio works offline. |

## Install

1. Unpack `Open-Generative-AI-M1.zip` by double-clicking it.
2. Double-click `Install-Open-Generative-AI.command` in the new folder.
3. If macOS says that it can't be opened, open System Settings, Privacy & Security, scroll down and press **Open Anyway**. Then double-click it again. This is macOS's normal question for programs without an Apple developer account. Please don't turn Gatekeeper off.
4. Terminal shows the progress. If the connection breaks, double-click again: it continues with what is finished.

The ZIP holds the finished ARM64 app. The installer gives it an engine that runs on your macOS, signs it on your Mac, makes the disk image, installs the app and starts it. On macOS 13 to 15 it first builds the engine from its source. For that, macOS asks once to install Apple's Command Line Tools: press Install. This may need your password in Apple's own window. The installer itself never asks for one.

The same from Terminal:

```
cd ~/Downloads/Open-Generative-AI-M1
chmod +x install-macos.sh
./install-macos.sh
```

The app is installed in `/Applications`, or in `Applications` in your home folder if you may not write to the first one. The disk image is `release/Open-Generative-AI-arm64.dmg`. It is made for the macOS version that built it, and newer ones. On another Mac, macOS asks before it opens the app for the first time.

## Use

Open **Open Generative AI** from Launchpad or Applications. In a browser on the same Mac it is at <http://localhost:4321/> and <http://localhost:4321/lora-mixer> while the app is open.

Closing the window keeps the app in the Dock, so that pictures and downloads continue. Quit with ⌘Q: that stops everything it started.

### Your files

| What | Where |
| --- | --- |
| Models, LoRAs, Previews, Images, Training, Google-Photos, Downloads, Backups | `~/Open-Generative-AI` |
| History, characters, favorites, settings | `~/Library/Application Support/Open Generative AI` |
| Logs | `~/Library/Logs/Open Generative AI` |

**File, Choose Storage Folder…** moves the storage to an external drive. Your pictures are copied there. Models stay where they are until you move them with Finder. If the drive isn't connected, the app says so and waits, instead of starting an empty library.

### Memory

The Mac's memory is shared by everything, so the app chooses a profile from its size:

| | 8 GB | 16 GB |
| --- | --- | --- |
| Stable Diffusion 1.5 | full size | full size |
| SDXL | 768 pixels instead of 1024, 8-bit weights | full size |
| Several LoRAs | possible; start with one or two | yes |
| FLUX | refused if the file is too large for the memory | refused if the file is too large for the memory |

In both, pictures are made one after another, parts of a model leave the memory when their turn is over, and pictures are decoded in tiles. Set `AZULEJO_MEMORY_PROFILE=8` in `config.env` to be more careful on 16 GB. Close large programs before using SDXL on 8 GB.

LoRAs only fit the kind of model they were made for: SDXL LoRAs need an SDXL model, and Stable Diffusion 1.5 LoRAs a 1.5 model. The app checks this.

### What needs other hardware

- **LoRA training** needs an NVIDIA card. Use Remote Mode, or train on the Ubuntu computer and bring the LoRA over.
- **High Quality in the LoRA Mixer** needs the face finder: LoRA Training Studio, Training Configuration, **Install the face finder** (about 200 MB). Fast Mode works without it.
- **Suggested prompts** from photographs need [Ollama](https://ollama.com) with a vision model. It is optional, and those models are large.
- **Video and audio** are cloud models, as on Ubuntu. They need your own MuAPI key and use credits.

## Where pictures are made

Choose in **Settings** or in the **Generation** menu:

- **Local Apple Silicon:** on this Mac.
- **Remote Ubuntu RTX 4090:** the window shows the studio of your Ubuntu computer, with its models, LoRAs, queue and progress. Pictures are made and kept there. Its Download button saves them on the Mac.
- **Demo Mode:** drawn sample pictures only.

### Set up Remote Mode

It is off until you do this. The connection is an SSH tunnel: encrypted, with a key of its own. The studio on Ubuntu keeps answering only to itself.

1. On Ubuntu, SSH has to run. **Starting it is your decision:** `sudo systemctl start ssh`. If Ubuntu's firewall blocks it, only you can allow your home network. Nothing in this package changes that. Never forward a port in your router for this.
2. On the Mac: Settings, Remote computer. Enter the Ubuntu computer's name or address and your user name there, and save.
3. Copy the line that appears, and add it to `~/.ssh/authorized_keys` on Ubuntu. It allows this one key to reach the studio, and no commands.
4. Press **Show its fingerprint**. Compare it on Ubuntu with `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`.
5. Press **Test connection**, then choose Remote.

macOS may ask whether the app may find devices in your local network. Remote Mode needs that.

## Bring things over from Ubuntu

Do this before you make pictures on the Mac: a history can only be brought into an empty one. Files can be added at any time.

1. On Ubuntu: `python3 migration/azulejo-migrate.py`. It shows models and LoRAs with their sizes and asks what to bring. Nothing large is taken unless you choose it, and keys never are.
2. Copy the folder `Azulejo-Migration` to the Mac, for example with an external drive.
3. In the Mac app: **File, Bring Over From Ubuntu…**

Every file is checked with SHA-256. What is there already isn't copied twice, and nothing is replaced. The folder can hold private pictures and album links, so delete it afterwards.

## Other commands

| | |
| --- | --- |
| `./run.sh` | starts the app and opens the browser page |
| `./run.sh mixer`, `stop`, `status`, `doctor` | what they say |
| `./run.sh docker` | the web version in Docker, with a library of its own. **Docker can't use Metal**, so pictures are made slowly by the processor. |
| `./build-macos.sh` | makes the app and the disk image without installing them |
| `./build-macos.sh --app-from-source` | builds the app from the source in this folder instead of using the finished one. Needs 12 GB and downloads Node.js and the packages. Use it after you changed something. |
| `./build-macos.sh --engine-from-source` | builds the engine from source on macOS 26 too |

`run.sh` on Ubuntu works as before.

## If something goes wrong

- **The app doesn't open:** look at the end of `~/Library/Logs/Open Generative AI/studio.log`.
- **The installation stopped:** `~/Library/Logs/Open Generative AI/install.log`. For the engine: `~/Library/Caches/open-generative-ai-build/engine.log`.
- **Port 4321 is used by another program:** the app works anyway. Put `AZULEJO_WEB_PORT=4322` in `~/Library/Application Support/Open Generative AI/config.env` for another address.
- **Not enough memory:** close other programs, or choose a Stable Diffusion 1.5 model.
- **Back to the version before:** it is in `~/Library/Application Support/Open Generative AI/Previous version`.

To remove the app, drag it to the Trash. Your files stay in `~/Open-Generative-AI`.
