# Merge report: Open Generative AI into Azulejo Studio

| | |
|---|---|
| Branch | `integration/open-generative-ai` |
| Azulejo Studio before | `7b17a82`, plus uncommitted work kept in checkpoint `82b5a8a` (tag `checkpoint/before-open-generative-ai`) |
| Open Generative AI | `abce36e5663cfc0953c69c047bda51fe014e135d`, a parent of merge commit `d6a1eb0`, so its history is included |

Its model lists and payload builders were imported unchanged. Its interface, API client, settings and storage were not: Azulejo Studio already had one of each, and keeps the API key on the server.

## Features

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

## Not integrated

- Agents, workflows, design agent, apps, AI influencer, marketing, clipping, vibe motion and the MCP/CLI pages. They are clients of hosted MuAPI services.
- Layers and the drawing canvas.
- Local video through Wan2GP, which needs a separate server.
- Models that continue an earlier cloud result, and those that need a second provider's key.
- Cost estimates before a request.
- Local upscaling. The engine can do it, but needs an ESRGAN model.
- Translations. Azulejo Studio is in English only.

## Conflicts

| Conflict | Decision |
|---|---|
| API key in the browser | On the server only |
| Two histories | SQLite, with new columns |
| Polling in the page | On the server, so closing the page loses nothing |
| Files sent to MuAPI when chosen | Sent only when a job starts |
| Two Dockerfiles, launchers and Electron shells | Azulejo Studio's |

No package was added or removed.
