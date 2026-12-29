# Merge report: one Open Generative AI

This is about version 3.0.0. For 3.1.0 and the merge into `main`, see [MAIN-BRANCH-MERGE-REPORT.md](MAIN-BRANCH-MERGE-REPORT.md).

| | |
|---|---|
| Branch | `integration/unified-generative-ai` |
| Before | `abce36e5663cfc0953c69c047bda51fe014e135d` on `main`, version 2.1.0. `main` is unchanged |
| After | Version 3.0.0 |
| History | Everything is kept. The other branches were joined with normal merges |

## Sources

| Found | Decision |
|---|---|
| Open Generative AI 2.1, this repository | Base. Its three submodules (Design Agent, Agents, Workflow builder) are now normal folders in `src/cloud-studios`, with their licences |
| Azulejo Studio, with Docker and training | Merged with its history (`a8d67e0`). It became the shell of the app |
| Azulejo Studio for Apple silicon | Merged with its history (`d596d33`) |
| Azulejo Studio M1 ZIP | The packaged form of the branch above. Only compared |
| Azulejo LoRA Manager, source ZIP and `.deb` | Not copied. A separate Python program whose functions are all in LoRA Manager: scan, search, favorites, mixes, trigger words, previews and checks |
| Azulejo Studio SDXL Integration ZIP, twice the same | In the app already, as `resources/` and `tests/sdxl/` |
| Google Photos plugin ZIP | Excluded. It connects to a vault on a hosted website, needs that site's sign-in, and has no licence. The app's Google Photos section does the same on this computer |
| Other programs in the same folder (editors, browsers, compilers and the like) | Unrelated installers. Not opened |

## What came from where

| Part | Source |
|---|---|
| Women Studio, LoRA Mixer, image editing, Model Library, Google Photos, training, queue, history, Docker, desktop and Mac apps | Azulejo Studio |
| Layers, Cinema, Marketing, AI Influencer, AI Clipping, Vibe Motion, Design Agent, Agents, Workflows, Explore Apps, MCP and CLI | Open Generative AI |
| Video and sound catalogue | Open Generative AI, in Azulejo Studio's forms and queue |
| Local video through Wan2GP | Open Generative AI, moved to the server, with the common queue and history |

## Duplicates and conflicts

| Conflict | Decision |
|---|---|
| Two image, video and audio studios | One of each, with a server-side queue. Nothing is lost when the page is closed |
| Key in the browser, or on the server | On the server only. The cloud studios reach MuAPI through a proxy that adds it |
| History in the browser, or in SQLite | SQLite. Browser history can't be taken over, see [MIGRATION.md](MIGRATION.md) |
| Two local engines | Azulejo Studio's. It checks every file, and refuses LoRAs that don't fit |
| Two Dockerfiles, Compose files, launchers and Electron shells | One of each |
| Tailwind 3 in the old studios, 4 in the app | The old styles are compiled once into a frame of their own (`npm run studio-css`) |
| Fonts from Google | Removed. The app's own fonts are used |
| Two names and ports | Open Generative AI on 4321. Older internal names stay, see [ARCHITECTURE.md](ARCHITECTURE.md#names-from-before) |
| Folders of one computer in the code | Replaced by the home folder and settings |

`git diff --stat abce36e` lists every file. In short:

- **Added:** `src/app`, `src/components`, `src/lib`, `src/cloud-studios`, `desktop/`, `docker/`, `training/`, `migration/`, `resources/`, `tests/unit`, `tests/e2e`, `tests/desktop`, the Compose files, the scripts and the guides.
- **Removed:** `packages/`, `electron/`, `app/`, `components/`, the Vite pages, `middleware.js`, `Makefile`, `models_dump.json` and the marketing pictures. They are still in `main`.

## Tests of the original

| | |
|---|---|
| Taken over | Wan2GP catalogue, local runs, MCP, files and output; polling; upload proxy; text encoding; languages |
| Not taken over, because the code they test is gone | Key in the browser, pending jobs and history in the browser, provider logos, the old local engine and its installer, the Korean interface, the error page of the old shell |

New tests cover the same subjects in their new form.

## Checked for this version

| Check | Result |
|---|---|
| Types, code rules | Clean |
| Unit tests | 569 passed, on the computer and in Docker |
| Browser tests | 119 passed, with stand-ins for MuAPI, Civitai, Hugging Face and Wan2GP |
| SDXL packaging | 7 passed |
| Docker | Security, health, database, card, CUDA in the training service |
| Real pictures on an RTX 4090 | Stable Diffusion 1.5, SDXL with a LoRA, Women Studio, two characters in the LoRA Mixer, local editing |
| Restart and a killed container | History and settings kept. The unfinished picture is marked as failed and not repeated |

## Not tested, and limits

- **Cloud:** no real MuAPI request was made, so that no credits were spent.
- **Local video:** Wan2GP wasn't installed. Tested with a stand-in program and server only.
- **Mac:** never run on a Mac in this form. See [MACOS-PROGRESS.md](MACOS-PROGRESS.md).
- **Desktop package:** the `.deb` of version 3.0.0 wasn't built or installed.
- Training was started and checked up to CUDA, but no LoRA was trained in this version.
- On a phone, Layers shows its settings over the canvas, as the original does.
- The local studio is in English only. The cloud studios also have Chinese and Arabic.

## Going back

```bash
./run.sh stop
git switch --detach abce36e
```

`abce36e` is version 2.1.0, which `main` was before 3.1.0. Its submodules are still in `packages/`. The storage folder isn't touched by this. To return, run `git switch main` and `./run.sh`.

## The earlier merge

Before version 3, Azulejo Studio had already taken over the model catalogue of Open Generative AI. This is that merge's report. What it lists as not integrated has been added since, except where the table above says otherwise.

| | |
|---|---|
| Branch | `integration/open-generative-ai` |
| Azulejo Studio before | `7b17a82`, plus uncommitted work kept in checkpoint `82b5a8a` (tag `checkpoint/before-open-generative-ai`) |
| Open Generative AI | `abce36e5663cfc0953c69c047bda51fe014e135d`, a parent of merge commit `d6a1eb0`, so its history is included |

Its model lists and payload builders were imported unchanged. Its interface, API client, settings and storage were not: Azulejo Studio already had one of each, and keeps the API key on the server.

### Features

"Simulated" means tested in a browser against a local stand-in for MuAPI. No real cloud request was made and no credits were spent.

| Feature | Azulejo Studio 0.4.9 | Open Generative AI | Merged | Tested |
|---|---|---|---|---|
| Text to image | Local, 2 cloud models | Cloud | Both | Local: real. Cloud: simulated |
| Image to image, inpainting, outpainting | – | Cloud | Local and cloud | Local: real, RTX 4090. Cloud: simulated |
| Upscaling, background removal | – | Cloud | Cloud | Request only |
| Video from text or pictures | – | Cloud | Cloud | Simulated |
| Video editing, recasting, motion control, lip sync | – | Cloud | Cloud | Request only |
| Audio | – | Cloud | Cloud | Simulated |
| Reference files | – | Yes | Yes | Simulated |
| Prompt help, camera settings | – | Yes | Yes, offline | Browser |
| Batches | – | Yes | Up to 4 | Browser |
| Presets | LoRA mixes | Yes | Both | Browser |
| History | SQLite | Browser storage | SQLite | Browser |
| Recovery of pending work | Yes | Partly | Yes, all kinds | Browser, with a killed server |
| Models, LoRAs, Hugging Face, Civitai, downloads, SHA-256 | Yes | Fixed list | Azulejo Studio's | Browser and packaged app |
| LoRA training | – | – | New: Kohya sd-scripts, installed separately | Real: a 150-step SDXL run on an RTX 4090 in the container, with pause, stop, resume, installation and comparison. The interface: browser, with a stand-in trainer |
| Desktop app, Docker | Yes | Yes | Azulejo Studio's | Packaged app, container |

"Request only": for 658 of 662 models the request is identical to the one the original client builds. The other 4 (Gemini speech) leave out empty optional fields.

### Not integrated at that time

- Agents, workflows, design agent, apps, AI influencer, marketing, clipping, vibe motion and the MCP/CLI pages. They are clients of hosted MuAPI services.
- Layers and the drawing canvas.
- Local video through Wan2GP, which needs a separate server.
- Models that continue an earlier cloud result, and those that need a second provider's key.
- Cost estimates before a request.
- Local upscaling. The engine can do it, but needs an ESRGAN model.
- Translations. Azulejo Studio is in English only.

### Conflicts at that time

| Conflict | Decision |
|---|---|
| API key in the browser | On the server only |
| Two histories | SQLite, with new columns |
| Polling in the page | On the server, so closing the page loses nothing |
| Files sent to MuAPI when chosen | Sent only when a job starts |
| Two Dockerfiles, launchers and Electron shells | Azulejo Studio's |

No package was added or removed.
