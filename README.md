# Open Generative AI

One studio for pictures, video and sound, made on your own computer where that is possible. It brings together what used to be separate programs: local pictures with Stable Diffusion, LoRAs and characters, LoRA training, private photo albums, and the cloud studios of the original Open Generative AI.

```bash
./run.sh
```

That checks the computer, builds the app the first time, starts it and opens <http://localhost:4321>. It needs Docker, and uses an NVIDIA card if there is one. See [INSTALLATION.md](INSTALLATION.md) ([en español](INSTALLATION.md#instalación-en-español)).

| Command | |
|---|---|
| `./run.sh`, `./run.sh start` | Start |
| `./run.sh stop` | Stop. Everything is kept |
| `./run.sh restart` | Stop and start again |
| `./run.sh status` | What is running |
| `./run.sh logs` | Follow the log |
| `./run.sh test` | Check the app and its container |

| Guide | About |
|---|---|
| [INSTALLATION.md](INSTALLATION.md) | First installation, in English and Spanish |
| [DOCKER.md](DOCKER.md) | Commands, folders, keys, backups, security |
| [GPU-SETUP.md](GPU-SETUP.md) | NVIDIA cards, memory, training, local video |
| [FOOOCUS.md](FOOOCUS.md) | Fooocus: installation, models, commands, problems |
| [MACOS-SETUP.md](MACOS-SETUP.md) | The Mac app for Apple silicon |
| [TROUBLESHOOTING.md](TROUBLESHOOTING.md) | When something doesn't work |
| [ARCHITECTURE.md](ARCHITECTURE.md) | How it is built |
| [MAIN-BRANCH-MERGE-REPORT.md](MAIN-BRANCH-MERGE-REPORT.md) | Version 3.1.0 on `main`: what was checked, memory protection, how to go back |
| [MERGE-REPORT.md](MERGE-REPORT.md), [MIGRATION.md](MIGRATION.md), [CHANGELOG.md](CHANGELOG.md) | Where the parts came from, the database, and what changed |

## Where things are made

You always choose, and one is never swapped for another:

- **Local** uses a Stable Diffusion model on this computer. Nothing leaves it.
- **Wan2GP** makes videos on your own graphics card, if you have installed that program.
- **MuAPI Cloud** sends your prompt and files to MuAPI, and uses your MuAPI credits.
- **Demo** draws simple artwork with a small program. It is free, and it isn't AI.

## Sections

| Section | What it does | Where it runs |
|---|---|---|
| Dashboard | What is running, the graphics card, free space and the latest results | |
| Women Studio | Photographs of the characters in your LoRAs, with one click, and a prompt gallery | Local |
| LoRA Mixer | One or several characters with clothing, style, place, light, poses and accessories, chosen by pictures. Presets, recommendations and warnings | Local |
| Image Generation | Text to image with LoRAs, presets, prompt help and batches of up to 4 | Local, MuAPI, Demo |
| Image Editing | Changes a whole picture, a painted part, or extends it. Cloud models also upscale, remove backgrounds and combine references | Local, MuAPI |
| Video Generation | From text, pictures or video, recasting, motion control and lip sync | Wan2GP, MuAPI |
| Audio Generation | Music, speech and sound | MuAPI |
| Fooocus | Starts and stops [Fooocus](FOOOCUS.md), a separate program for SDXL pictures with its own page | Local, NVIDIA |
| Local Models, Hugging Face, Civitai, LoRA Manager, Downloads | The Model Library | Local |
| Layers, Cinema, Marketing, AI Influencer, AI Clipping, Vibe Motion, Design Agent, Agents, Workflows, Explore Apps, MCP and CLI | The cloud studios of the original Open Generative AI | MuAPI |
| Google Photos | A private library for your shared albums and pictures | Local |
| LoRA Training Studio | Imports your pictures, prepares datasets, trains SDXL LoRAs, tests and installs them | Local, NVIDIA |
| Generation Queue, History, Settings | What waits, everything you made, and your choices | |

Things to know:

- Sound, and all cloud studios, need a MuAPI key and use credits. Without a key you can look around. The example pictures in those studios come from MuAPI's servers.
- Local editing re-encodes the whole picture, so unpainted parts can change very slightly, and seams can show where new meets old.
- A file that you choose in Image Editing, Video or Audio stays here until you start a cloud model with it. The cloud studios send a file as soon as you add it.

## Ubuntu desktop app

For Ubuntu 24.04 on 64-bit Intel or AMD (`amd64`). The installed app needs no terminal, Node.js or browser. Demo and Local AI need no internet.

```bash
npm install
npm run desktop:deb                                             # writes release/open-generative-ai_3.0.0_amd64.deb
sudo apt install ./release/open-generative-ai_3.0.0_amd64.deb       # install or upgrade
sudo apt remove open-generative-ai                                  # uninstall; your images stay
```

Open **Open Generative AI** from the application menu (press the Super key and type "generative"), or run `open-generative-ai`. **Download** opens a normal Save dialog.

Installing also adds an AppArmor profile, `/etc/apparmor.d/open-generative-ai`, which Ubuntu 24.04 needs before Chromium's sandbox can work. Uninstalling removes it.

### Local AI

Choose **Local AI**, then **Model Library**. It has five views:

- **Installed** lists checkpoints and LoRAs on this computer. **Scan local models** looks in the app's own folder, `~/Fooocus/models`, `~/Fooocus/LoRAs`, and the checkpoint and LoRA folders of ComfyUI, Stable Diffusion WebUI and Forge. Add other places with **Add a folder**, or type the path if the file window gives trouble. Files are used where they are. Nothing is copied, a file that appears twice is listed once, and removing one from a list never deletes it.
- **Hugging Face** lists models that can run on this computer. It starts with a few suggested ones and the most used of each family, and **Discover more models** looks further, for whatever the filters ask for. Nothing is taken for granted from a name: one file per model is chosen, and its first bytes decide whether it can run here. Stable Diffusion 2.x, Playground v2.5, SSD-1B, v-prediction models and models in parts are listed as incompatible, with the reason. **Download all compatible models** asks once, for one file per distinct model that the filters show, with the total size, the free space, the estimated time and the licenses. More can be added while others download, and nothing is downloaded twice. If one fails, the others go on, and after a restart they continue where they stopped. You choose how many run at the same time, from 1 to 4. A model that is already on this computer is used from where it is.
- **Hugging Face account** is optional. Connect one for models that need access. The token is checked first, kept encrypted with your desktop's keyring, and only sent to Hugging Face. Models without access are left out of every batch.
  It also searches the Hub by name or author, or opens a repository from `author/name` or its address. Every file says whether it can run here and why. Before a download you see the revision, license, size, destination and free space. If the same file is already on this computer, you can use that one. **Download to Local Models** opens one review, and nothing is transferred before **Confirm download**. Checkpoints go to `~/Open-Generative-AI/Models` unless you choose another folder with **Change folder**. If the drive isn't connected, the app says so and never saves somewhere else instead. Checkpoints are kept out of LoRAs folders. A file that has the same name but other content stays, and the new one gets a different place. **Copy download link** and **Download in browser** (under **More** for files that can run) are for the exact revision shown and separate from the app's installer. If you downloaded a checkpoint that way, **Import downloaded file** in the review checks it and uses it where it is or copies it. The original always stays. For models that need access, **Sign in** and **Request access** open Hugging Face in your browser. The app never sees your password.
- **Local LoRAs** is described [below](#loras).
- **My Civitai LoRAs** is described [below](#my-civitai-loras).
- **Downloads** shows progress, and can pause, resume, retry and cancel. Files only become usable after their size, published SHA-256 and structure are checked. `sd_xl_base_1.0.safetensors` from Stability AI is transferred by a small Python program inside the app's package. It runs in the background with Ubuntu's own Python, and only knows that one file.

What works: complete, single-file `.safetensors` checkpoints for Stable Diffusion 1.x and SDXL, including LCM, Lightning and Turbo versions, which get their own steps, guidance and sampler. All-in-one FLUX.1 schnell and dev files pass the checks but haven't been tried with real weights. Not supported: `.ckpt` and other older formats, which can contain programs, GGUF, split models, Diffusers folders, inpainting models, refiners, and FLUX installed from separate parts.

The model you used last is selected the next time you open the app. The panel under it shows whether its file is ready, where it runs and, for NVIDIA cards, how busy the card is.

### LoRAs

**Add LoRAs…** opens a gallery of the LoRAs that fit the chosen model. Click a picture to select it, set its strength on the card, and open its other pictures with **Preview gallery**. A LoRA without a picture has **Add cover image**. The app keeps its own copy in `LoRAs/Previews/_covers/`, and synchronizing with Civitai never changes it.

**Manage LoRAs…** opens **Local LoRAs**, which shows the LoRAs of every scanned folder as a grid or a list. Until you choose a folder, that includes `~/Open-Generative-AI/LoRAs`. Search by name or trigger word, filter by family, folder or favorites, and sort by name, date or size. New, changed, renamed and removed files show up by themselves a few seconds after they are finished, also when a drive is connected again. The app only looks while the library is open. **Refresh** looks right away. A picture with the same name as the LoRA, such as `blue.preview.png` or `blue.jpg`, is shown with it. Trigger words also come from `blue.civitai.info` or `blue.json` next to the file.

Add LoRAs to the **Mix**, set their strengths, and save it under a name if you want to use it again. Saved mixes can be renamed. **Copy mix** copies names, file paths, trigger words or LoRA tags for other programs. **Apply to image** checks every file once more and puts the mix into the image settings. It doesn't start an image. In this view, Ctrl+K goes to the search, F5 refreshes the list and Ctrl+S saves the mix. Favorites and mixes are saved for your user and refer to a file's content, so they survive moved files and disconnected drives.

Add up to 8 to an image. Each can be switched off, has a strength from 0.05 to 2, and offers its trigger words, which are only inserted when you ask. A LoRA for another kind of model is blocked. The engine ignores LoRAs that it can't find or that only partly fit, so the app checks what it reports and discards the image if anything was skipped. LoRA tags typed in a prompt (`<lora:…>`) are refused.

History keeps the exact files: the checkpoint, each LoRA's Civitai model and version, SHA-256, strength and order. **Reuse settings** finds them by content, also offline, or says exactly what is missing.

### My Civitai LoRAs

The first time you open this view, it imports `~/Downloads/*civitai-loras.json` if there is one. You can also import a file or just enter a Civitai user name:

```json
{ "creator": "your-name", "models": [{ "modelId": 12345, "name": "example", "url": "https://civitai.com/models/12345" }] }
```

It then compares your files with Civitai by SHA-256 and reads what is published. If it finds other folders named "LoRAs", it asks whether to scan them. None of this downloads a model.

**Install missing LoRAs** opens one review with every file, its size and license, the destination and the space left. **Approve and install** covers exactly that list. The first file is downloaded and checked alone. If the key or the service doesn’t work, the others wait. Otherwise they finish by themselves, two at a time, also after a restart. A download folder that doesn’t exist yet is created, but never in place of a drive that isn’t connected. Files you pause or cancel don't start again by themselves, a refresh never starts a download, and newer versions of LoRAs you have are listed but not selected.

Civitai needs an API key for downloads. Create one in your [Civitai account](https://civitai.com/user/account/security). The install button asks for it the first time, in a masked field. **Save and validate** checks it with Civitai, and starts no download. The app keeps it encrypted with your desktop's keyring, or in the private settings file if there is no keyring. Change or remove it under **My Civitai LoRAs**. A `CIVITAI_API_KEY` that you write in the settings file yourself is used instead. Browsing and matching work without a key.

### Images and devices

**Run on** picks the graphics card or the processor. Automatic uses a dedicated graphics card if its Vulkan driver works, otherwise the processor, which works everywhere but is much slower. SDXL needs about 8 GB of graphics memory or plenty of RAM; memory figures in the Model Library are estimates. Stable Diffusion 1.5 needs far less.

Images are made one at a time. You can cancel one, and queue more while you wait. Closing the app stops the engine: an unfinished image is marked as failed, with **Generate again** to start a new one. History keeps the model, size, steps, guidance, sampler, seed and device, so you can make the same image again. **Open image folder** shows the saved files.

The engine is [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp), pinned with its checksum in `desktop/engine.json`.

### MuAPI Cloud on the desktop

Choose **Settings > Open settings file**. It opens `~/.config/open-generative-ai/config.env`, which only your user account can read. Put your key after `MUAPI_API_KEY=`, save, then quit and reopen the app. The same file can hold `HF_TOKEN` and `CIVITAI_API_KEY`, but the app asks for those itself, in Model Library. Each is only sent to its own service. Keys set in a terminal are ignored on purpose, so the app behaves the same however you open it.

### Bring in images from the web version

This works only while the desktop history is still empty, before you make the first image. Models you added are kept. Choose **File > Import Web Library** and pick this project's `data` folder, or quit the app and run:

```bash
open-generative-ai --import-library="$PWD/data"
```

Everything is copied and checked before it is used. If anything is wrong, the partial copy is discarded. The web version's library is never changed, and it can keep running.

### Where the desktop app keeps things

| What | Where | Setting it follows |
|---|---|---|
| Images, history, model list, LoRA catalog and downloads | `~/.local/share/open-generative-ai/` | `XDG_DATA_HOME` |
| Settings and API key | `~/.config/open-generative-ai/` | `XDG_CONFIG_HOME` |
| Log (`studio.log`) and window state | `~/.local/state/open-generative-ai/` | `XDG_STATE_HOME` |
| Cache | `~/.cache/open-generative-ai/` | `XDG_CACHE_HOME` |

Restarting, upgrading and uninstalling keep all of these. To erase everything, uninstall and then delete the folders yourself.

### How the desktop app works

Electron starts the bundled Next.js server on a free port that only this computer can reach. Each launch has a new secret that every request must carry, so other programs and websites can't use the server. The window has no access to Node.js, the port or the secret. If you quit while a cloud request is being sent, the app hides its window and waits up to about a minute for MuAPI's answer, so that a paid image isn't lost.

### Work on the desktop app

```bash
npm run desktop:dev                                             # builds and opens it, with a separate profile in .desktop-dev/
npm run desktop:smoke -- release/open-generative-ai_3.0.0_amd64.deb              # tests the extracted package offline
npm run desktop:smoke -- release/open-generative-ai_3.0.0_amd64.deb --installed  # really installs it, in a disposable Ubuntu container
npm run desktop:smoke -- release/open-generative-ai_3.0.0_amd64.deb --model /path/to/sdxl.safetensors --lora /path/to/lora.safetensors  # also makes real local images
```

The build needs `unzip` and, the first time, internet. The smoke tests need `bubblewrap` and `xvfb`, or Docker for `--installed`. `--model` takes an SDXL checkpoint, which is only read. Neither installs anything on this computer or opens your library. For a new release, raise `version` in `package.json` first. The code is in `desktop/`, and the build scripts are in `scripts/`.

## Fooocus

[Fooocus](https://github.com/lllyasviel/Fooocus) is included in `Fooocus/`. It is a program of its own with its own Python, and it is installed only if you ask for it:

```bash
./fooocus.sh install   # once, about 3 GB; nothing outside Fooocus/ changes
./fooocus.sh start     # finds models, LoRAs and a free port, usually http://127.0.0.1:7865
./fooocus.sh check     # tries Python, the packages, CUDA, the card and the folders
```

To use models that are already on this computer, put their folder into `.env`. They are linked, never copied:

```bash
OGA_FOOOCUS_MODELS=/path/to/AI-Models
```

**Fooocus** in the studio's sidebar starts, stops and restarts it, opens its page, and shows its models and problems. Everything else is in [FOOOCUS.md](FOOOCUS.md).

## Women Studio

**Women Studio** in the sidebar, or `/women-studio`, makes photographs of the characters in your LoRAs. Choose a portrait and press **Generate Image**. Nothing else has to be filled in.

- **Who is there.** Everyone whose Civitai page describes a fictional adult woman and whose LoRA is on this computer. That is decided by the content of the file, not by its name. **+ Add Another Woman** adds others, from a LoRA here, a `.safetensors` file or a Civitai address. A finished training from your own pictures is offered by itself.
- **What is chosen for you.** The LoRA (one that was trained here and passed its test comes first), its tested or recommended strength or else 0.70, a photographic model that fits it, 832 × 1216, 30 steps, guidance 6.5 and a random seed. Trigger words come only from the training, the file or its page. If none are published, none are used.
- **What you can change.** Style, clothing, location, expression, pose, camera and light rewrite the prompt. Everything technical is under **Advanced Settings**. Each woman remembers her own settings, favorites and photographs. The drawings on the style cards are replaced by your own newest photograph in each style.
- **When the card is busy.** Photographs wait while a LoRA is trained or another program uses the graphics memory, and then start by themselves. They are never sent to a paid service.

### Create a Woman

The quickest way is **+ Add Another Woman**. Choose a nationality and press **Save and Generate**: everything else is filled in. She needs no LoRA.

- **What a nationality suggests.** First and last name, a real country, region and city, and a native language, for 203 nationalities. All of it comes from lists in the app, without the internet. Her looks are chosen by chance, and never by her nationality. What you choose comes first in the prompt, so a model’s idea of a country doesn’t replace it. Nobody is younger than 18.
- **Changing it.** Every field can be changed. What you change stays when you press a random button, and a lock keeps the rest too. *Generate Complete Profile* makes somebody new with the same nationality, *Randomize All* and *Surprise Me* anybody, and the small buttons only one part. *Reset Form* begins again.
- **What goes together.** Hair that is very short can’t be tied, and nobody of 20 has silver strands. Suggestions avoid that. When you choose it yourself, the form says what the picture leaves out.
- **The prompt** is written while you choose, and can be edited, improved, copied and restored. Later choices are still worked into your own text. **Custom instructions** are always added at the end. While Fooocus runs, **Use in Fooocus** copies the prompt and opens it.
- **Pictures.** *Generate Portrait*, *Generate Full Body*, *Generate 4 Variations* and *Regenerate Image* use the local engine and wait for their turn on the graphics card. *Compare Variations* shows the newest four, and *Select Profile Image* decides which one is her. Later pictures keep that face as well as the model can.
- **Advanced Settings** has the model, size, quality, seed, clothes, place and light. **Seed for suggestions** makes each button suggest the same woman every time.
- **A LoRA of her.** *Create a LoRA of Her*, below *Generate Another Photo*, copies her pictures into a new dataset in the Training Studio. When the training is finished, add the LoRA to her under **Saved Characters**.

![The form, filled in from a nationality](docs/create-a-woman/desktop-identity.webp)

The **Create a Woman** tab has the same woman with a picture for every choice.

In the tab, choose her **nationality**, **where she is from**, her **age** and her **height**, then press **Generate Preview**. Everything else is filled in, and nothing is made before you press a button.

- **How she looks.** Skin, eyes, hair, face, body, makeup, accessories and expression each have cards with pictures. “Automatic” is decided once for each character and stays the same. It never depends on her nationality or origin. Height is an approximate instruction, because a model measures nobody.
- **Buttons.** *Random Woman* invents everybody anew, *Randomize Appearance* only her looks, and *Generate Character* fills in what is still open. A lock keeps a choice. These three make no picture. *Generate Preview* takes 20 steps, *Generate Image* 30, and *Generate Another Version* repeats the last one with other chances.
- **The prompt** is written from your choices. Change it as you like: later choices are still worked into your own text.
- **Saved Characters** keeps her with her own number, photograph, pictures and settings. She also appears once under **My Women**. Whoever you remove can be brought back there.
- **Women with a LoRA** get the same profile, under **Edit** and **Age, origin, looks and more…**. Only what you choose is added to their pictures. Ages and countries on their Civitai pages are used by the filters alone.
- **Her face** can differ from picture to picture, because only words describe it. A LoRA that shows her makes it constant. If you train one, choose it in her profile.

### Regenerate Woman

**Regenerate Woman**, below **Generate Another**, makes another photograph of the same woman. It begins with the picture you are looking at, or with her profile picture, and works for everybody who has one.

- **What is new.** *Improve Quality*, *New Portrait*, *Full Body*, *New Pose*, *New Hairstyle*, *New Outfit*, *New Environment* or your own words under *Custom Prompt*.
- **How she stays the same.** Her LoRA, its strength and her trigger words are used. A woman without a LoRA is described by her profile. Most modes begin with the photograph itself, and **Denoising strength** says how far they may move away from it. With an SDXL model, her face is also taken from the photograph, laid into the new one where it fits, and painted into the new light. A model can still change details, so compare before you keep one. Nothing said about clothes never means none: the pictures are asked for with clothes, unless your own words say otherwise.
- **What the model is asked** shows the complete prompt. Both prompts can be changed. **Advanced Settings** only shows what the chosen model can do: FLUX can’t begin with a photograph here, and fast models take no negative prompt.
- **MuAPI Cloud** can be chosen under *Made with*. Her photograph is then sent to MuAPI, which charges your account, so the studio asks every time. Her LoRA stays on this computer and isn’t used there.
- **Comparing.** Both pictures are shown side by side. Nothing replaces her profile picture before you confirm it, and **Restore Previous Version** brings back any earlier one. Every new picture stays in the history with its settings and a copy of the original, also when the original is deleted. **Save to Gallery** marks the ones you like, and **Her gallery** below the large picture shows only those.

## Google Photos

**Google Photos** in the sidebar is a private library on this computer, kept in `Google-Photos` on your storage folder.

- **Links.** Paste one link, or many at once. The studio opens each one like any visitor and keeps its title and cover. A card says whether the link opens, asks for a sign-in or has expired. Repeated links are ignored.
- **Pictures.** Google lets no app read a shared album, not even your own. Open the album, choose **Download all**, and drop the ZIP file on the album here. You can also drop single pictures. Each picture is stored once, as the unchanged original.
- **Your Google account (optional).** **Connect Google Photos** explains how to make your own free Google client. You then choose photos on Google's page, and the studio sees only those. The client and the permission stay in a file that only you can read.
- **Using them.** Use a picture as a reference, make it an album's or a LoRA's cover, or collect pictures into a training dataset. Nothing generates or trains by itself: you review and approve each dataset first.
- **Google's rules.** Pictures from the picker may only train a model that stays personal to you, so the studio asks you to confirm that.

Removing an album here never changes Google Photos, and its imported pictures stay until you delete them.

## Web version

Needs Node.js 22.12 or newer.

```bash
npm install
npm run dev
```

Open <http://localhost:4320>. The app only accepts connections from this computer.

For the faster production version, run `npm run build` and then `npm start` (same address, so stop `npm run dev` first).

## Demo mode

Demo is the default. It needs no account or network and costs nothing. Artwork is drawn by a small local program from the colors and landscape words in your prompt. It is **not AI output**, and is always labeled Demo.

Try: `A cobalt sun above terracotta hills, ivory sky, hand-printed texture.`

To see a failure, put `[demo:fail]` anywhere in the prompt.

## MuAPI Cloud

For the desktop app, see [above](#muapi-cloud-on-the-desktop). For the web version:

1. Copy `.env.example` to `.env.local` and set `MUAPI_API_KEY`.
2. Restart the app and choose **MuAPI Cloud**.

Each cloud image uses your MuAPI credits. The studio never opens on MuAPI Cloud, only submits when you select Generate, and never swaps in demo art if an image fails. The key stays on the server.

| Model | Endpoint | Ratios |
|---|---|---|
| Nano Banana | `POST /api/v1/nano-banana` | 1:1, 4:3, 3:4, 3:2, 2:3, 5:4, 4:5, 16:9, 9:16, 21:9 |
| Imagen 4 Fast | `POST /api/v1/google-imagen4-fast` | 1:1, 4:3, 3:4, 16:9, 9:16 |

These come from MuAPI's [API reference](https://muapi.ai/docs/api-reference) and [OpenAPI file](https://api.muapi.ai/openapi.json), checked on 2026-12-26. To add a model, edit `src/lib/models.ts`; it must take `prompt` and `aspect_ratio`.

**Test it for free:** MuAPI's docs describe sandbox keys (`is_test`), which use no credits and return sample images. Use one as `MUAPI_API_KEY` to try the real connection.

## Your data

The web version keeps everything in `data/`, which Git ignores: `azulejo.db` (history) and `images/` (original files). Back up or move that folder while the app is stopped. To use another location, set `AZULEJO_DATA_DIR`.

Deleting an image removes its file and prompt. The request's ID is kept so that it can never be submitted again.

## How recovery works

- The browser saves a request ID before sending. The server stores it in the database before contacting the provider, and only the call that created the row may submit. The database itself allows at most one submission per request.
- The provider's job ID is saved as soon as it arrives. From then on the server only checks status, on its own timer, so images are saved even with no page open and after a restart.
- After a reload, the page asks the server what happened to any request it never got an answer for. It doesn't send it again.
- Failed status checks are retried with growing delays, up to a minute apart, for 24 hours. They cost nothing.
- An image counts as completed only after its file is safely on disk.

**Submission unconfirmed** means the connection broke before MuAPI answered, so the image may or may not have been started and charged. MuAPI documents no idempotency key or lookup by our ID for image generation, so the app can't find out and will never resend it. Check your usage history at MuAPI before generating again; the app warns you if you do.

## Branches

`main` is the stable version, and everything needed is in this folder. `integration/unified-generative-ai` is where 3.0.0 and 3.1.0 were made. It is kept for its history.

## Tests

```bash
npm test            # validation, jobs, recovery, model library, and clients against local fakes
npm run test:e2e    # builds the app, then drives it in a browser
npm run lint
npm run typecheck
npm run build
```

`npm run test:sdxl` tests the bundled SDXL worker and `scripts/check_deb.py`, which compares the worker in a finished `.deb` with the one in `resources/`. Run `npx playwright install chromium` once before the browser tests. Tests use temporary data folders and a fake MuAPI on this computer. They also use fake Hugging Face and Civitai servers. They ignore any real key, download no models and can't spend credits.

## Prompt Gallery

The second tab of Women Studio shows your published photographs, imported from Civitai, as starting points for new ones, with 20 professional presets above them.

- Prompts published on Civitai are shown as **Civitai original** and never changed. For photographs without one, a vision model writes one marked **Suggested from image**. Your own changes are marked **Edited by you**, and the earlier one can be brought back.
- The vision model runs in [Ollama](https://ollama.com) on this computer. Any installed model that can see works; `AZULEJO_VISION_MODEL` prefers one. Cloud models are refused, and photographs are never sent anywhere.
- Press **Start** once. Every different picture is read once, also after a restart. While a LoRA trains or a photograph is made, only the processor is used, with at most eight threads. Otherwise the graphics card is, and it is given back as soon as it is needed.
- **Use This Look** fills in the prompt, the size and every setting for the woman in the photograph, or for the one you choose under “Who to photograph”. Nothing is made until you press Generate Image.
- **Import looks…** adds looks from a table with a Civitai model ID, a profile, a title, a shape and a prompt in each row. They are matched by ID, stay in your own library, and the same table adds nothing twice.
- `AZULEJO_VISION=off` turns reading off. Everything else keeps working.

## License

[MIT](LICENSE), except for `Fooocus/`. That is a separate program under the [GNU General Public License 3.0](Fooocus/LICENSE), see [FOOOCUS.md](FOOOCUS.md#where-it-came-from-and-its-license). The studios in `src/cloud-studios/` have their licenses next to them. Models aren't included and have their own.
