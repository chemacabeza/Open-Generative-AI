# Docker

```bash
./run.sh
```

That checks Docker, the storage folder and the graphics card, builds the image if
the source changed, starts the studio, waits until it answers, and opens
<http://localhost:4321>. The desktop app is separate and keeps working.

```mermaid
flowchart LR
  browser["Browser<br/>localhost:4321"] --> studio
  subgraph docker["Docker, project open-generative-ai, image open-generative-ai:local"]
    studio["<b>open-generative-ai-app</b><br/>page, server, SQLite, queue, downloads<br/>images: stable-diffusion.cpp, Vulkan"]
    trainer["<b>open-generative-ai-trainer</b> (optional)<br/>datasets, captions, training: PyTorch, CUDA<br/>no network, no keys, no port"]
    studio <-->|"socket file<br/>Docker/run/trainer.sock"| trainer
  end
  studio --> net["Hugging Face, Civitai, MuAPI<br/>only when you use them"]
  studio --- gpu(["NVIDIA card, one heavy job at a time"])
  trainer --- gpu
  studio --- drive[("your storage folder<br/>Models, LoRAs, LoRA-Training, Docker")]
  trainer --- drive
```

Page, server, database and local images are one program, so they are one
container. Training is another one, because it is optional and much heavier.

## Commands

| Command | What it does |
|---|---|
| `./run.sh`, `./run.sh start` | Finds the GPU and starts everything |
| `./run.sh gpu` | Starts with the NVIDIA card, or stops and says exactly why it can't |
| `./run.sh cpu` | Starts without a graphics card |
| `./run.sh stop` | Stops safely: a request that was just sent still gets its answer |
| `./run.sh restart` | Stops and starts in the same mode |
| `./run.sh status` | Container, mode, models, LoRAs, downloads, memory |
| `./run.sh logs` | Follows the log |
| `./run.sh build` | Builds the image if the source changed |
| `./run.sh rebuild` | Builds it again from nothing. No data is deleted |
| `./run.sh update` | Builds from the source here and restarts |
| `./run.sh models` | Lists installed models, LoRAs and downloads. Downloads nothing |
| `./run.sh backup` | Saves history, images and settings, and checks the copy |
| `./run.sh restore` | Lists the backups. With a name, puts that one back |
| `./run.sh adopt` | Copies albums, people, favorites and combinations from an Azulejo Studio library on this computer. That library is only read |
| `./run.sh test` | Checks the containers, makes real images offline, also with one of your LoRAs, measures the card, runs the unit tests |
| `./run.sh doctor` | Looks for problems and says how to solve them |
| `./run.sh training` | Adds the training service, installs PyTorch on the drive the first time, and opens the LoRA Training Studio. Trains nothing by itself |
| `./run.sh training-off` | Removes the training service. Datasets, checkpoints and LoRAs are kept |
| `./run.sh training-status` | What is being trained, how far it is, and the state of the card |
| `./run.sh training-logs` | Follows the log of the current training |
| `./run.sh training-stop` | Saves and stops the current training. It can be resumed |
| `./run.sh images NAME` | Imports the pictures that a Civitai profile posted with its LoRAs. Without the name, it synchronizes the profile again |
| `./run.sh launcher` | Adds "Open Generative AI Docker" to the applications menu |
| `./run.sh autostart on` | Opens the studio after you sign in, for your account only. `off` undoes it |

`start`, `stop`, `restart`, `update` and `backup` also have short scripts of their own: `./stop.sh`, `./restart.sh`, `./update.sh`, `./backup.sh`.

Only one command runs at a time. Starting twice reuses the same container.
Automatic mode may fall back to the CPU, and says so. `gpu` never does.

## What is stored where

Everything is under one folder, `~/Open-Generative-AI` unless you set `OGA_STORAGE` in `.env`:

| Folder | Contents |
|---|---|
| `Models/`, `LoRAs/` | Weights, at the same path in the container |
| `LoRA-Training/` | Datasets, checkpoints and the trainer. |
| `LoRAs/Previews/` | Pictures from Civitai, a folder per LoRA with `cover`, `preview-01`… and `metadata.json`. Kept when the container is replaced |
| `Google-Photos/` | Your Google Photos links and imported pictures. Private: only your account can open it. `Originals` has each picture once; the other folders hold second names of the same files |
| `Docker/data/` | The database. Separate from the desktop app's |
| `Docker/images/` | Images you make here |
| `Docker/downloads/` | The lists of models, LoRAs and downloads |
| `Docker/config/` | Keys, the last mode, extra folders |
| `Docker/cache/` | Shader cache; can be deleted while stopped |
| `Docker/run/` | The socket file between the two containers |
| `Docker/backups/` | Made by `./run.sh backup` |

If the drive isn't connected, `run.sh` stops before it creates anything.

**Unfinished downloads** stay next to their final place, in `Models/` or
`LoRAs/`, because only a file on the same drive can be put in place in one step.
Each has a unique hidden name, and a finished file never replaces another, so
the desktop app and the container can't damage each other's files. Don't start
the same download in both: it would be fetched twice.

**LoRA training** has a container of its own, `open-generative-ai-trainer`. Once added
with `./run.sh training`, it starts and stops with the studio and waits, without
using the card, until you approve a dataset and start it. If a container stops
during training, the last saved state is kept, and "Resume" goes on from there.

PyTorch isn't part of the image. `./run.sh training` installs PyTorch
and Kohya's sd-scripts in `LoRA-Training/.engine` in the storage folder (about
12 GB, once), where the desktop app finds them too. Only one of the two apps can
change that folder at a time; the other one can look. Training never runs on the
processor, and local images wait until it has finished.

**Other model folders** that the desktop app uses are mounted read-only
(`OGA_EXTRA_FOLDERS=auto`). Add your own in `.env`.


### Next to Azulejo Studio

This app has its own containers, port, database, keys and folders, so both can run at once. If `run.sh` finds a folder called `Azulejo-Studio` on a connected drive or in your home folder, it uses the models and LoRAs in it without copying them. Docker mounts them read-only, so nothing there can be changed from here. New models, LoRAs, pictures and training go to this app's own storage. LoRAs that were trained there are shown as trained.

The first start copies the pictures of those LoRAs, because covers are chosen in them. `./run.sh adopt` copies the rest that you arranged: album links with their pictures, people, favorites, saved combinations and prompts. It makes a backup first, leaves everything that is already here alone, and doesn't bring the history or keys. Set `OGA_EXTRA_FOLDERS=none` to use none of this.

Both share the graphics card. Two large pictures at the same moment can run out of its memory, so the second one waits until enough is free.

### A separate copy while the studio is busy

`./run.sh photos` opens the Google Photos library. If the running studio is still an older version, it starts a separate copy of the new one on port 4322 instead of interrupting a training or a download. `./run.sh preview` does the same by hand.

The copy has its own history and settings, no graphics card and no keys, and it reads your models and LoRAs without changing them. The Google Photos library is the real one. The next `./run.sh update` of the main studio removes the copy and takes over its library, Google connection, LoRA covers, datasets and Women Studio settings.

## Settings and keys

Copy `.env.example` to `.env` for the port, the storage folder and other model folders. Git ignores `.env`.

Keys go in `Docker/config/keys.env` in the storage folder, which only your account
can read. Fill in what you use, then run `./run.sh restart`:

```
HF_TOKEN=
CIVITAI_API_KEY=
MUAPI_API_KEY=
```

They are mounted as a secret file. They aren't in the image, the Compose files
or `docker inspect`. The key dialogs in the page belong to the desktop app.

## The graphics card

The engine uses Vulkan. The card is handed over through the Container Device
Interface (CDI) of NVIDIA Container Toolkit, without a privileged container and
without changing Docker's settings. The image has no other Vulkan driver, so
built-in Intel graphics can't be picked by accident.

If `./run.sh doctor` says that Docker has no description of the card, or after a
driver update without a restart:

```bash
sudo nvidia-ctk cdi generate --output=/etc/cdi/nvidia.yaml
```

Training uses CUDA, through PyTorch 2.8. While a LoRA is being trained, local
images wait. They are made when you pause it or when it has finished. Training
also waits until the card has enough free memory, whatever is using it.

## Memory

The studio and the training service may each use half of this computer's memory (RAM), and no swap. `OGA_MEMORY` in `.env` changes that, in GB. A program that grows beyond it ends alone, and the page says so.

What the graphics driver holds for the engine may not count towards Docker's limit. That's why the studio also watches the whole computer: no picture starts with less than 6 GB free, and the engine is stopped below 3 GB. Smaller computers have lower limits.

## Starting by itself

If the studio was running, Docker brings it back after a crash or a restart of
the computer, without opening a browser. After `./run.sh stop` it stays off.

To have it open after you sign in, run `./run.sh autostart on`. It changes
nothing for other accounts and needs no administrator rights.

## Security

- Runs as your own user, with a read-only system, no Linux capabilities and no
  way to gain any. It has no access to Docker itself.
- Reachable only from this computer (`127.0.0.1`), and it refuses requests that
  come from other sites.
- `.dockerignore` starts from nothing and lists what may go in. `./run.sh test`
  checks that no keys, databases or model weights ended up in the image.

## Backup and restore

`./run.sh backup` copies the database while it is in use, without stopping.
Models, LoRAs, their pictures, datasets and keys aren't in it.

```bash
./run.sh restore                            # lists the backups
./run.sh restore azulejo-20261227-192147    # puts that one back
```

It saves the present state as another backup first, so you can go back again. It
puts back the history, settings and any image that is missing, and never deletes
or replaces an image.

## Limits

- "Open folder" buttons and file pickers need the desktop app. Type a folder's
  path in the Model Library instead; it has to be mounted.
- The container and the desktop app share the graphics card's memory. Two large
  images at once can run out of it.

## The vision model for the Prompt Gallery

Ollama only answers programs on this computer, and a container isn't one. `./run.sh` starts `docker/vision-bridge.py`, a small program on the host that passes on questions through a socket file only your account can use, in `Docker/vision`. It lets through reading pictures with models on this computer and nothing else: no downloads, no deleting, no cloud models. `./run.sh vision` starts it again if Ollama was started later, and `./run.sh stop` ends it.

## Fooocus

Fooocus runs on the computer itself and not in this container. `./run.sh` starts `scripts/fooocus/manager.py serve`, which lets the studio start, stop and look at it through a socket file in `Docker/fooocus`, and nothing else. See [FOOOCUS.md](FOOOCUS.md#in-the-studio).
