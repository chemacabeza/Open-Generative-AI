# Azulejo Studio

A single-user image studio that runs on your computer. Type a prompt, generate an image, and close or reload the page whenever you like: the result still arrives in your history, and the same request is never paid for twice.

## Start

Needs Node.js 20.19 or newer.

```bash
npm install
npm run dev
```

Open <http://localhost:4310>. The app only accepts connections from this computer.

For the faster production version, run `npm run build` and then `npm start` (same address, so stop `npm run dev` first).

## Demo mode

Demo is the default. It needs no account or network and costs nothing. Artwork is drawn by a small local program from the colors and landscape words in your prompt. It is **not AI output**, and is always labeled Demo.

Try: `A cobalt sun above terracotta hills, ivory sky, hand-printed texture.`

To see a failure, put `[demo:fail]` anywhere in the prompt.

## Live mode (MuAPI)

1. Copy `.env.example` to `.env.local` and set `MUAPI_API_KEY`.
2. Restart the app and choose **Live**.

Each live image uses your MuAPI credits. The app always opens in Demo, only submits when you select Generate, and never swaps in demo art if a live image fails. The key stays on the server.

| Model | Endpoint | Ratios |
|---|---|---|
| Nano Banana | `POST /api/v1/nano-banana` | 1:1, 4:3, 3:4, 3:2, 2:3, 5:4, 4:5, 16:9, 9:16, 21:9 |
| Imagen 4 Fast | `POST /api/v1/google-imagen4-fast` | 1:1, 4:3, 3:4, 16:9, 9:16 |

These come from MuAPI's [API reference](https://muapi.ai/docs/api-reference) and [OpenAPI file](https://api.muapi.ai/openapi.json), checked on 2026-12-26. To add a model, edit `src/lib/models.ts`; it must take `prompt` and `aspect_ratio`.

**Test live mode for free:** MuAPI's docs describe sandbox keys (`is_test`), which use no credits and return sample images. Use one as `MUAPI_API_KEY` to try the real connection.

## Your data

Everything is in `data/`, which Git ignores: `azulejo.db` (history) and `images/` (original files). Back up or move that folder while the app is stopped. To use another location, set `AZULEJO_DATA_DIR`.

Deleting an image removes its file and prompt. The request's ID is kept so that it can never be submitted again.

## How recovery works

- The browser saves a request ID before sending. The server stores it in the database before contacting the provider, and only the call that created the row may submit. The database itself allows at most one submission per request.
- The provider's job ID is saved as soon as it arrives. From then on the server only checks status, on its own timer, so images are saved even with no page open and after a restart.
- After a reload, the page asks the server what happened to any request it never got an answer for. It doesn't send it again.
- Failed status checks are retried with growing delays, up to a minute apart, for 24 hours. They cost nothing.
- An image counts as completed only after its file is safely on disk.

**Submission unconfirmed** means the connection broke before MuAPI answered, so the image may or may not have been started and charged. MuAPI documents no idempotency key or lookup by our ID for image generation, so the app can't find out and will never resend it. Check your usage history at MuAPI before generating again; the app warns you if you do.

## Tests

```bash
npm test            # validation, jobs, recovery, provider client against a local fake
npm run test:e2e    # builds the app, then drives it in a browser
npm run lint
npm run typecheck
npm run build
```

Run `npx playwright install chromium` once before the browser tests. Tests use temporary data folders and a fake MuAPI on this computer. They ignore any real key and can't spend credits.
