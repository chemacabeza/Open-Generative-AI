# Azulejo Studio in Docker

```bash
./run.sh
```

That checks Docker, the shared drive and the graphics card, builds the image if
the source changed, starts the studio, waits until it answers, and opens
<http://localhost:4311>. The desktop app is separate and keeps working.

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
| `./run.sh backup` | Saves history, images and settings, and checks the copy |
| `./run.sh test` | Checks the container, makes a real image offline, runs the unit tests |
| `./run.sh doctor` | Looks for problems and says how to solve them |
| `./run.sh training` | Installs the LoRA trainer if needed, starts with the NVIDIA card and opens the LoRA Training Studio |
| `./run.sh training-status` | What is being trained, how far it is, and the state of the card |
| `./run.sh training-logs` | Follows the log of the current training |
| `./run.sh training-stop` | Saves and stops the current training. It can be resumed |
| `./run.sh images NAME` | Imports the pictures that a Civitai profile posted with its LoRAs. Without the name, it synchronizes the profile again |
| `./run.sh launcher` | Adds "Azulejo Studio Docker" to the applications menu |

Only one command runs at a time. Starting twice reuses the same container.
Automatic mode may fall back to the CPU, and says so. `gpu` never does.

## What is stored where

Everything is under `/media/Shared/Azulejo-Studio` (`AZULEJO_STORAGE`):

| Folder | Contents |
|---|---|
| `Models/`, `LoRAs/` | Shared with the desktop app, at the same path in the container |
| `LoRA-Training/` | Datasets, checkpoints and the trainer. Shared with the desktop app |
| `LoRAs/Previews/` | Pictures from Civitai, a folder per LoRA with `cover`, `preview-01`… and `metadata.json`. Shared with the desktop app and kept when the container is replaced |
| `Docker/data/` | The database. Separate from the desktop app's |
| `Docker/images/` | Images you make here |
| `Docker/downloads/` | The lists of models, LoRAs and downloads |
| `Docker/config/` | Keys, the last mode, extra folders |
| `Docker/cache/` | Shader cache; can be deleted while stopped |
| `Docker/backups/` | Made by `./run.sh backup` |

If the drive isn't connected, `run.sh` stops before it creates anything.

**Unfinished downloads** stay next to their final place, in `Models/` or
`LoRAs/`, because only a file on the same drive can be put in place in one step.
Each has a unique hidden name, and a finished file never replaces another, so
the desktop app and the container can't damage each other's files. Don't start
the same download in both: it would be fetched twice.

**LoRA training** is not part of the image. `./run.sh training` installs PyTorch
and Kohya's sd-scripts in `LoRA-Training/.engine` on the shared drive (about
12 GB, once), where the desktop app finds them too. Only one of the two apps can
change that folder at a time; the other one can look. Training never runs on the
processor, and local images wait until it has finished.

**Other model folders** that the desktop app uses are mounted read-only
(`AZULEJO_EXTRA_FOLDERS=auto`). Add your own in `.env.docker`.

## Settings and keys

Copy `.env.docker.example` to `.env.docker` for the port, drive and folders.

Keys go in `Docker/config/keys.env` on the shared drive, which only your account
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

## Security

- Runs as your own user, with a read-only system, no Linux capabilities and no
  way to gain any. It has no access to Docker itself.
- Reachable only from this computer (`127.0.0.1`), and it refuses requests that
  come from other sites.
- `.dockerignore` starts from nothing and lists what may go in. `./run.sh test`
  checks that no keys, databases or model weights ended up in the image.

## Backup and restore

`./run.sh backup` copies the database while it is in use, without stopping. To
go back to a backup:

```bash
./run.sh stop
cd /media/Shared/Azulejo-Studio/Docker
mv data/azulejo.db data/azulejo.db.old && rm -f data/azulejo.db-wal data/azulejo.db-shm
cp backups/<name>/azulejo.db data/
cp -n backups/<name>/images/* images/
./run.sh          # from the project folder
```

## Limits

- "Open folder" buttons and file pickers need the desktop app. Type a folder's
  path in the Model Library instead; it has to be mounted.
- The container and the desktop app share the graphics card's memory. Two large
  images at once can run out of it.
