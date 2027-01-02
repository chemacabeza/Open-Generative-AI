# When something doesn't work

Start with `./run.sh doctor`. It checks Docker, the storage, the card and the app, and says what to do. `./run.sh logs` shows the log.

For Fooocus, see [FOOOCUS.md](FOOOCUS.md#when-something-doesnt-work).

## Starting

| What you see | What to do |
|---|---|
| Docker isn't running | `sudo systemctl start docker` |
| Your account may not use Docker | `sudo usermod -aG docker $USER`, then sign out and in again |
| The shared drive isn't connected | Open the drive in Files, and try again. Nothing is created on the system disk instead |
| The port is used by another program | Set another `OGA_PORT` in `.env` |
| Not enough space | The storage needs 5 GB free, and building needs 8 GB where Docker keeps its images |
| `./run.sh: Permission denied` | `chmod +x *.sh` |
| The page shows an older version | `./run.sh update`, then reload the page with Ctrl+Shift+R |

## Pictures

| What you see | What to do |
|---|---|
| The card isn't used | `./run.sh gpu` stops with the exact reason. After a driver update, see [GPU-SETUP.md](GPU-SETUP.md) |
| Waiting for graphics memory | Another program uses the card. `nvidia-smi` shows which. The picture starts by itself afterwards |
| A picture failed after a crash or restart | It is marked in History. Press **Generate again**. It is never repeated by itself |
| A LoRA can't be chosen | It is for another kind of model. SDXL LoRAs need an SDXL model |
| A picture says the graphics memory ran out | It is made again by itself, more slowly, with about 4 GB. Closing other programs that use the card makes it fast again |
| Waiting for memory | Less than 6 GB of the computer's memory (RAM) is free. Close other programs. The picture starts by itself afterwards |
| A picture says there wasn't enough memory | The engine was stopped to protect the computer. `./run.sh logs` says how much was used. Close other programs, or choose a smaller model |
| The computer freezes or restarts while pictures are made | Update to 3.1.0. Keep `OGA_KEEP_MODEL=0`: with it the engine's server keeps the model loaded, but it grew to 54 GB once. It has limits now, but it stays an experiment |
| A picture of several people “needs a look” | The model drew too many or too few people in every try. The closest picture is shown: keep it, discard it, or generate again with a new seed. Under **Advanced Settings** in the LoRA Mixer, **Number of people** sets how many scenes are tried |
| An image shows another model than the form | The form is for the next image. An image keeps the name of the model that made it. **Generate with …** under a failed image makes it with the form’s model |
| Women Studio or the LoRA Mixer asks which person you mean | Two characters have the same name. Click the photograph. The app doesn't guess |
| A model is missing | Its folder has to be in the storage folder or in `OGA_EXTRA_FOLDERS`. Then run `./run.sh restart` |

## Cloud

| What you see | What to do |
|---|---|
| A MuAPI key is needed | Put `MUAPI_API_KEY` into `Docker/config/keys.env` in the storage folder, and run `./run.sh restart`. Without it, cloud studios can only be looked at |
| Submission unconfirmed | The connection broke before MuAPI answered. Check your usage there before you try again. The app never repeats it |
| Example pictures in a cloud studio are missing | They come from MuAPI's servers, so they need internet |
| Civitai refuses a download | It needs a `CIVITAI_API_KEY`, and some files need to be bought or unlocked there |

## Video

| What you see | What to do |
|---|---|
| Wan2GP isn't set up | It is a separate program, see [GPU-SETUP.md](GPU-SETUP.md#local-video-with-wan2gp) |
| Wan2GP's server can't be reached from Docker | Use `host.docker.internal` instead of `localhost`, and let the server listen on Docker's network |
| A video model isn't installed | Download it in Wan2GP |

## Your data

`./run.sh restore` lists the backups, and `./run.sh restore NAME` puts one back. The present state is saved first. An older version of the app refuses to open a newer database. Use a backup from that time.

On a Mac, see [MACOS-SETUP.md](MACOS-SETUP.md#if-something-goes-wrong).
