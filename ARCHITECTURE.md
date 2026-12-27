# Architecture

```
page (React) ── /api ──> Next.js server ──> JobService ──> demo | local | live
                              │                 │            │       └─ MuAPI over HTTPS
                              │                 │            └─ sd-cli, one at a time
                              │                 └─ SQLite, images/, uploads/
                              └─ Model Library: scans, Hugging Face, Civitai, downloads
```

The same server runs in the browser version, inside Electron (`desktop/`) and in Docker (`docker/`).

| Path | Contents |
|---|---|
| `src/lib/cloud/catalog/` | Model lists and payload builders from Open Generative AI, unchanged, with its licence. `payloads.js` is ours: it turns them into forms and requests |
| `src/lib/server/cloud.ts` | Accepts only models, settings, values and files that the catalogue allows |
| `src/lib/server/jobService.ts` | Every job, whatever made it |
| `src/lib/server/uploads.ts`, `media.ts` | Chosen files, recognized by content and never by name |
| `src/lib/server/local/` | The local engine, models and LoRAs |
| `src/components/Studio.tsx` | The one page. `useRoute.ts` keeps the section in the address |

## Rules that hold everywhere

- A job is stored before the provider hears of it, and the database refuses a second submission. After that the server only asks how it is going. An uncertain request is shown as unconfirmed and never sent again by itself.
- A key stays on the server. It goes to MuAPI only, not to the page, logs or file hosts.
- A failed job never becomes a job of another kind: no silent change to Demo, cloud or processor.
- Files are named by the server. A request can only name an ID.
- The server answers `localhost` and `127.0.0.1` only, and refuses other sites.
- Electron runs with the sandbox, context isolation and no Node.js in the page.
