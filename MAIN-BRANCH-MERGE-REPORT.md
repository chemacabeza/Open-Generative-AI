# Version 3.1.0 on `main`

| | |
|---|---|
| Version | 3.1.0 |
| `main` before | `abce36e` (2.1.0) |
| `integration/unified-generative-ai` before | `e723db4` (3.0.0) |
| Joined from the original project | `7ab5bc6`, with 11 commits that were new there |
| History | Complete. Everything was joined with fast-forwards and normal merges |

`integration/unified-generative-ai` is kept for its history. [MERGE-REPORT.md](MERGE-REPORT.md) is about 3.0.0, where the separate programs became one.

## New in 3.1.0

- LoRA Mixer: characters by photograph, and clothing, photography style, background, lighting, poses, accessories and additional LoRAs by pictures
- 24 presets, saved looks, recommended combinations, and explanations with a button for what doesn't go together
- Prompt, model, strengths and settings chosen by themselves. Technical details are hidden until asked for
- Several people in one picture, each with only her own LoRA
- Pages that fit phones and narrow columns
- Protection of the computer's memory

[CHANGELOG.md](CHANGELOG.md) has the whole list.

### From the original project

| There | Here |
|---|---|
| Vidu Q4, Q3 Pro and Q3 Turbo Spicy, Seedance 2.6 Spicy, HappyWan Spicy, and the right durations for Seedance 1.0 Lite | In the common list of models |
| Prices on the Generate buttons, for hosts that provide them | In the cloud studios. The app itself gives no prices |
| No width and height next to an aspect ratio | The forms here worked like that already. The test was taken over |
| Changes to its image, video, audio, lip sync and recast pages | Not needed. One form replaced those pages in 3.0.0 |

## Memory

Two faults froze the computer that 3.1.0 was developed on:

- The experimental engine that keeps a model loaded (`sd-server`) never gives back all of its memory. After about 40 pictures with LoRAs it held 54 GB, and the system ran out. Most of that was the graphics driver's shared memory, which Docker's limits may not count.
- Outside Docker, the first graphics card can be the built-in Intel one that draws the desktop. Keeping it busy froze the screen.

| | |
|---|---|
| Keeping models loaded | Off. `OGA_KEEP_MODEL` turns it on as an experiment. Its server is then replaced above 8 GB, and stopped above 12 GB |
| Memory (RAM) | No engine starts with less than 6 GB free; the picture waits and says so. A running one is stopped below 3 GB. Less on small computers |
| Graphics memory | A picture waits for free memory, then uses a slower way that needs about 4 GB. If memory runs out on the way, it is made again like that |
| Graphics cards | Built-in Intel graphics aren't offered next to a dedicated card |
| Docker | The studio and the training service may each use half of the computer's memory, without swap (`OGA_MEMORY`) |
| Several requests | One picture at a time, in a queue. Pictures and training never use the card together |

Six real pictures in a row, with changing LoRAs: 40.4 GB free before, 38.9 at the lowest, 40.4 afterwards.

## Tests

| Check | 3.0.0 | 3.1.0 |
|---|---|---|
| Types, lint, production build | Clean | Clean |
| Unit tests | 569 | 598 passed |
| Browser tests | 119 | 134 passed |
| SDXL packaging | 7 | 7 passed |
| Launcher (`./run.sh test`) | 21, with the closing line | 21 passed, one of them new |
| Database | | Copies of real ones opened: schema 11, intact, no row lost |
| Real pictures on an RTX 4090 Laptop | | One woman in 40 s, two together in 132 s |
| History after a restart | | The same entries and the same picture |

The launcher's checks, with two pictures of their own, passed again after the original project's 11 commits were joined. The database copies and the LoRA Mixer pictures were checked just before. Those commits change only the cloud studios and their models.

## Limits

- Keeping a model loaded was only tested with stand-ins since its limits were added. Leave it off.
- Strengths of additional LoRAs come from their pages, or are the usual value. They weren't measured.
- Not tested: a real cloud request, a real Wan2GP, a full LoRA training, the `.deb` of this version, and a real Mac. The new cloud models are in the lists, but no credits were spent on trying them.

## Going back

To 3.0.0, without changing any branch. The database is the same in both:

```bash
./run.sh backup
git switch --detach e723db4
./run.sh update
```

`git switch main` and `./run.sh update` bring 3.1.0 back. Pictures, history and models stay where they are.
