# Architecture

```
page (React) ── /api ──> Next.js server ──> JobService ──> demo | local | live
                              │                 │            │       └─ MuAPI over HTTPS
                              │                 │            ├─ stable-diffusion.cpp, one picture at a time
                              │                 │            └─ Wan2GP: a folder, or an MCP server
                              │                 └─ SQLite, images/, uploads/
                              └─ Model Library: scans, Hugging Face, Civitai, downloads
```

The cloud studios take a second way: their pages call `/api/v1`, `/api/app`, `/api/agents` or `/api/workflow` on this server, which adds the key and passes the request on to MuAPI.

The same server runs in the browser version, inside Electron (`desktop/`) and in Docker (`docker/`).

| Path | Contents |
|---|---|
| `src/lib/cloud/catalog/` | Model lists and payload builders from Open Generative AI, unchanged, with its licence. `payloads.js` is ours: it turns them into forms and requests |
| `src/lib/server/cloud.ts` | Accepts only models, settings, values and files that the catalogue allows |
| `src/lib/server/jobService.ts` | Every job, whatever made it |
| `src/lib/server/local/engine.ts` | Local pictures: one pass, or several for several people. Uses `sd-cli`, once per pass. `sd-server` (`resident.ts`) can keep the model loaded, but is experimental and off |
| `src/lib/server/local/ram.ts` | Watches the computer's memory: no engine starts without enough of it, and a running one is stopped before it runs out |
| `src/lib/mixer.ts`, `src/lib/looks.ts`, `src/lib/tested.ts` | The LoRA Mixer without its page: choices, presets, prompts, advice, recommendations, and what was tested |
| `src/lib/server/uploads.ts`, `media.ts` | Chosen files, recognized by content and never by name |
| `src/lib/server/local/` | The local engine, models and LoRAs |
| `src/lib/server/training/` | LoRA training: import, datasets, the queue, and the lock that keeps two apps from working in one folder |
| `src/lib/server/wan2gp/` | Wan2GP: its models, whether their files are there, and one run at a time |
| `src/cloud-studios/` | The studios of the original Open Generative AI, with their licences. `studio-css.mjs` in `scripts/` keeps their styles inside their own frame |
| `src/lib/server/cloudProxy.ts` | The only way from those studios to MuAPI. It allows the paths that they use |
| `src/app/studio`, `workflow`, `agents`, `canvas`, `assistant` | Their pages, in the shared frame `src/components/cloud/CloudStudio.tsx` |
| `docker/adopt.py` | Copies albums, people, favorites and combinations from an Azulejo Studio, which it only reads |
| `src/lib/women.ts` | Women Studio's choices, prompt and automatic settings, shared by page and server |
| `src/lib/profile.ts`, `countries.ts`, `people.ts` (names), `draft.ts` | "Create a Woman": who a character is, what "Automatic" stands for, the random buttons and the words for the prompt |
| `src/lib/details.ts`, `languages.ts` | The finer points of her looks with what contradicts what, and the native languages. "auto" adds nothing to a prompt, so characters from before stay the same |
| `src/lib/regenerate.ts` | Regenerate Woman: its modes, prompts and requests for Local AI and MuAPI, shared by page and server |
| `src/lib/womenFilter.ts` | The filters for women, from what the user entered and then from their own pages |
| `public/women/` | One picture per option. All were made with RealVisXL on this computer, of the same invented person |
| `src/lib/server/women/` | Finds the women in the LoRA library, and remembers names, favorites and settings |
| `src/lib/server/photos/` | Google Photos links, imported pictures stored once by SHA-256, and the official Photos Picker |
| `src/lib/server/previews/` | Pictures of published LoRAs: synchronization, one folder per model, matching by SHA-256 |
| `Fooocus/` | The program Fooocus, unchanged, with its own license. Nothing in the studio imports from it |
| `scripts/fooocus/` | `manager.py` starts, stops and watches it and finds its models, `setup.sh` installs it, `import-history.sh` brings newer versions |
| `scripts/fooocus/python/` | Loaded by Fooocus' Python before Fooocus. Keeps HTTPS checks on, and has its worker wait for the graphics card |
| `src/lib/server/card.ts` | Takes the graphics card for pictures, videos and training, and leaves it. The manager holds a lock on a file while the connection is open |
| `src/lib/server/fooocus.ts` | Asks the manager: through a socket file in Docker, or directly without it |
| `docker/trainer.cjs` | The training service in Docker. The studio runs `tool.py` and `run.py` in it through a socket file, and nothing else |
| `training/` | What runs in the trainer's own Python: `setup.sh` installs it, `tool.py` prepares and measures pictures, `run.py` starts sd-scripts |
| `src/components/Studio.tsx` | The main page. `useRoute.ts` keeps the section in the address |

## Rules that hold everywhere

- A job is stored before the provider hears of it, and the database refuses a second submission. After that the server only asks how it is going. An uncertain request is shown as unconfirmed and never sent again by itself.
- A key stays on the server. It goes to MuAPI only, not to the page, logs or file hosts.
- A failed job never becomes a job of another kind: no silent change to Demo, cloud or processor.
- One heavy job at a time on the card: local images wait while a LoRA is being trained, and training waits for them.
- A finished training file is not a success by itself. The LoRA is installed, used by the local engine at four strengths, and measured against the training pictures.
- Original training pictures are never changed or deleted, and stay on this computer.
- A LoRA gets pictures from Civitai only if its SHA-256 is the one that Civitai publishes, or if its weights are the same. Names are never compared. Only pictures that the profile itself posted are stored.
- Files are named by the server. A request can only name an ID.
- The server answers `localhost` and `127.0.0.1` only, and refuses other sites.
- Electron runs with the sandbox, context isolation and no Node.js in the page.

## Names from before

The app was called Azulejo Studio. These names stay, so that existing data, settings and scripts go on working: variables that start with `AZULEJO_`, the database file `azulejo.db`, backups called `azulejo-…`, and the secret `azulejo_keys`. Settings for Docker start with `OGA_`, and the older names are still read.
