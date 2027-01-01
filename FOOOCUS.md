# Fooocus

[Fooocus](https://github.com/lllyasviel/Fooocus) is a separate program for SDXL pictures with its own page, styles, presets, inpainting and outpainting. Its source code is in `Fooocus/`, with its whole Git history. It has its own Python and runs beside the studio. The studio can start it, stop it and show how it is doing, and it works without the studio too.

## Install and start

It needs Linux on a 64-bit Intel or AMD processor, an NVIDIA card with a driver from version 530, about 12 GB of free space while it is installed (6 GB afterwards), and at least one SDXL model.

```bash
./fooocus.sh install   # once; its own Python 3.11, PyTorch with CUDA and packages, about 3 GB
./fooocus.sh check     # tries Python, packages, CUDA, the card, the model folders and the port
./fooocus.sh start     # says the address, usually http://127.0.0.1:7865
```

| Command | |
|---|---|
| `./fooocus.sh start`, `stop`, `restart` | Stopping loses only a picture that is being made |
| `./fooocus.sh status` | Whether it runs, its address, the card and the models |
| `./fooocus.sh open` | Open it in the browser, and start it first if needed |
| `./fooocus.sh models` | Look for models and LoRAs again, and list them |
| `./fooocus.sh test` | Make one real picture. `--model NAME` and `--lora NAME` choose the files |
| `./fooocus.sh docker` | Run it [in a container](#in-its-own-docker-container) instead |
| `./fooocus.sh logs` | Follow the log |

Nothing outside `Fooocus/` is installed. The system's Python, the driver and other programs aren't changed, and no administrator rights are needed.

### In the studio

**Fooocus** in the sidebar has Start, Stop, Restart and **Open Fooocus**, the graphics card, the models that were found, and the reason if it stopped by itself. With Docker, `./run.sh` connects it. After updating from a version without Fooocus, run `./run.sh update` once.

A container can't start programs on the computer. So `./run.sh` starts a small program, `scripts/fooocus/manager.py`, that waits at a socket file in `Docker/fooocus` of the storage folder. Only your account can use it. It knows five requests (status, start, stop, restart, look for models), and none can choose a program, a path or an option. `./run.sh stop` ends it with the studio. Fooocus itself goes on until you stop it.

## Models and LoRAs

Say in `.env` where they are. Several folders are separated by colons:

```bash
OGA_FOOOCUS_MODELS=/path/to/AI-Models
OGA_FOOOCUS_PORT=7865
OGA_FOOOCUS_DOWNLOADS=0
```

Without `OGA_FOOOCUS_MODELS`, the studio's own `Models` and `LoRAs` folders are used.

- At every start, all folders inside are searched, except hidden ones and those called `cache` or `caches`. The first bytes of each `.safetensors` file say whether it is an SDXL or Stable Diffusion 1.5 checkpoint, a LoRA, an SDXL refiner, a VAE, an embedding or a ControlNet model. Names don't matter.
- Files are **linked, not copied**, in `Fooocus/.service/library`. A file that appears under several names or in several folders is listed once. The originals are only read.
- Only `.safetensors` files are linked. Older formats such as `.ckpt`, `.pt` and `.bin` can contain programs, which Fooocus would run. The exception are Fooocus' own helpers and the prompt expansion model, which only exist like that. So only use helper folders whose files came from Fooocus itself.
- Fooocus makes pictures with SDXL models. Stable Diffusion 1.5 models can only be its refiner.
- Fooocus knows only its own ControlNet, inpainting, upscaling, CLIP vision and safety models, and downloads the one that a function needs when you first use it. If your model folder has folders called `controlnet`, `inpaint`, `upscale_models`, `clip_vision`, `safety_checker` or `vae_approx`, they are used and downloads go there. Otherwise they go to `Fooocus/models`.
- The prompt expansion model (350 MB) is linked if a `fooocus_expansion` folder has it. Otherwise it is downloaded once.
- The models of presets have about 7 GB each. They are only downloaded with `OGA_FOOOCUS_DOWNLOADS=1`. A preset whose model is missing needs another model chosen on the **Models** tab.

The folders are written into `Fooocus/config.txt`. Other settings in that file are yours and stay. `Fooocus/config_modification_tutorial.txt`, which Fooocus writes at its first start, explains them.

Pictures are in `Fooocus/outputs`.

Fooocus itself turns off the check of HTTPS certificates for its downloads. `scripts/fooocus/python/sitecustomize.py` keeps it on, also in the container. That isn't so if you start `launch.py` by hand.

## Graphics card

`./fooocus.sh check` multiplies two matrices on the card, so a good answer means that CUDA really works. PyTorch brings its own CUDA 12.1. Only the driver comes from the computer.

Fooocus and the studio share the card. They take turns on it: while one makes a picture, a video or a LoRA, the other waits, says so, and starts by itself afterwards. A paused training lets Fooocus work. Fooocus also waits until about 8.5 GB of the card's memory are free, whatever program uses the rest, and **Stop** ends the waiting. Fooocus keeps its models on the card for half a minute after a picture, and gives their memory back earlier if the studio waits. While the studio is working, it doesn't start Fooocus.

This works for the Fooocus that `./fooocus.sh` or the studio started, also in its own container, and for one studio or several that use this folder. A Fooocus that is installed elsewhere takes no turns. After an update, restart Fooocus once.

## When something doesn't work

| What you see | What to do |
|---|---|
| Not connected, in the studio | `./run.sh fooocus`. If the page doesn't exist, `./run.sh update` |
| Not installed | `./fooocus.sh install`. It continues where it stopped |
| No SDXL model was found | Set `OGA_FOOOCUS_MODELS`, then `./fooocus.sh models` shows what is found |
| This folder isn't there | Connect the drive, or correct `OGA_FOOOCUS_MODELS` |
| PyTorch can't use the card | `nvidia-smi` must work. After a driver update, restart the computer |
| The graphics card has too little free memory | Close what `nvidia-smi` lists, or wait for the training or picture to end |
| Less than 6 GB of memory is free | Close other programs. Without this check the computer could freeze |
| The address has another number than 7865 | That port was in use, so the next free one was taken |
| A new model isn't listed | `./fooocus.sh models` or **Look again**, and then **Refresh All Files** on Fooocus' **Models** tab |
| `No module named '_bz2'` or `'_lzma'` | That comes from another Python on the computer that was built without them. `./fooocus.sh` never uses it |
| Building its Docker image stops with *is not signed* | Use `./fooocus.sh docker build`, see [below](#in-its-own-docker-container) |
| “Waiting for the graphics card” or “graphics memory” | The studio or another program is using it. Fooocus starts by itself afterwards. `nvidia-smi` shows who uses the memory |
| A container can't use the card | `./run.sh doctor` checks it, and [GPU-SETUP.md](GPU-SETUP.md) says what to do |
| It stopped by itself | `./fooocus.sh logs`. The log stays on this computer and can contain your prompts |

## On its own

`Fooocus/` is the unchanged program: [its guide](Fooocus/readme.md) is valid, and after `./fooocus.sh install` so is

```bash
cd Fooocus && ./fooocus_env/bin/python launch.py
```

Started like this, the studio doesn't see it, and presets download their models.

## In its own Docker container

This is optional. `./fooocus.sh start` needs no Docker, and only it can be used from the studio. The container needs the [NVIDIA Container Toolkit](GPU-SETUP.md) and a user with the number 1000, which `id -u` shows.

```bash
./fooocus.sh docker build   # once; downloads about 3.5 GB, and the image takes about 8 GB where Docker keeps them
./fooocus.sh docker start   # the same models, a free port, and its address
./fooocus.sh docker test    # tries CUDA and xFormers, and makes one real picture
./fooocus.sh docker stop
```

- The image comes from `Fooocus/Dockerfile`, unchanged, with PyTorch 2.1.0 and CUDA 12.1. Models aren't copied into it. It can only read them, except for the folders of Fooocus' own helpers. Pictures go to `Fooocus/outputs` as always.
- **Why not `docker build Fooocus`?** Three things are wrong with it today, and `./fooocus.sh docker build` repairs them without changing the files of Fooocus:
  - In NVIDIA's image `cuda:12.4.1-base-ubuntu22.04`, only root may write to `/tmp`. So `apt-get` stops with *Couldn't create temporary file /tmp/apt.conf…* and *is not signed*. The build starts from a copy of that image with the usual permissions (`chmod 1777 /tmp`).
  - Fooocus names only its main packages. With the newest versions of the others, its page shows only an error. They get the versions in `scripts/fooocus/requirements.lock`.
  - It installs xFormers 0.0.23, which is for PyTorch 2.1.1, next to PyTorch 2.1.0. It gets 0.0.22.post7, which is for 2.1.0.
- The container has no extra privileges, and only this computer can open its page.
- `Fooocus/docker-compose.yml` is for Fooocus alone. It opens its page to your network and downloads its own models. `Fooocus/` isn't part of the studio's image.

## Where it came from, and its license

Fooocus is by lllyasviel, mashb1t and [others](https://github.com/lllyasviel/Fooocus/graphs/contributors), and contains parts of ComfyUI and other projects. Its license is the **GNU General Public License 3.0** ([Fooocus/LICENSE](Fooocus/LICENSE)), and that of some parts is in their own folders. The rest of this repository has the MIT license. The two are separate programs that share a repository. The studio only starts Fooocus and links to its page, and none of its code is copied into the studio. Whoever passes on `Fooocus/`, changed or not, has to follow the GPL. Models have licenses of their own and aren't included.

`scripts/fooocus/import-history.sh` made the import. Every commit kept its author, date and message, and ends with the id that it has upstream. Commit ids changed for two reasons: paths start with `Fooocus/`, so `git log` and `git blame` work, and three files that upstream had removed long ago are left out (a 5 MB model weight and two test pictures). The same commits always get the same ids, so a newer version can be merged like this:

```bash
scripts/fooocus/import-history.sh https://github.com/lllyasviel/Fooocus.git main
```

Please change nothing inside `Fooocus/` if it can be done from outside. Then such a merge has no conflicts.
