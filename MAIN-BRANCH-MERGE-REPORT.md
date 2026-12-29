# Version 3.1.0 on `main`

| | |
|---|---|
| Repository | `/home/chemacabeza/Repositories/Open-Generative-AI.git` |
| Active branch | `main` |
| Version | 3.1.0 |
| `main` before | `abce36e5663cfc0953c69c047bda51fe014e135d` (2.1.0) |
| `integration/unified-generative-ai` before | `e723db4f312ae65cbf97e6d07a7f3e7d81952ebf` (3.0.0) |
| Tested commit | `e19bc17f132f99917e2a061556744d92d6542f9c` |
| `main` now | The tested commit, plus the one that adds this report and changes nothing else. `git rev-parse main` shows it |
| Merge | Fast-forward, without conflicts: `main` had no commits of its own since the integration began. Both histories are complete |
| GitHub | Unchanged. Nothing was pushed |

## In `main`, and running

**These are two different versions.** The merge restarted nothing.

| | Version |
|---|---|
| `main` in this folder | 3.1.0 |
| Container on <http://localhost:4321> | 3.0.0, from the image `b0f292c36f11` |
| Azulejo Studio on <http://localhost:4311> | Its own version, untouched |

To run 3.1.0 on port 4321:

```bash
cd /home/chemacabeza/Repositories/Open-Generative-AI.git
./run.sh backup
./run.sh update
```

It builds the image and replaces the container. The database has the same version (11) in both, so nothing is converted.

## Why the computer restarted

On 29 December 2026, from the system's journal:

| Time | What happened | Certainty |
|---|---|---|
| 17:18 to 17:19 | The memory (RAM) ran out. `sd-server`, the experimental engine that keeps a model loaded, held 54 GB of 62 after about 40 pictures with LoRAs. The kernel ended the desktop's programs, and then the power button was pressed | Proven |
| 17:24 | The computer went off about a minute into another engine test. That test ran outside Docker on `Vulkan0`, which there is the **Intel graphics that draw the desktop**, not the RTX 4090 | Very likely. The test's log names the Intel card, but the journal has no error |
| 17:30 | The same mistake in a third test. The journal has timeouts of the Intel driver (`i915`) caused by `sd-server` until just before the end | Very likely |

The 54 GB were shared memory of the graphics driver, not ordinary memory of the program. Docker's limits may not count that, so they aren't the only protection.

Neither affected the containers on 4311 and 4321. They use 3.0.0 or older, without `sd-server`, and see only the NVIDIA card.

## Protection

| | |
|---|---|
| Keeping models loaded | Off. `OGA_KEEP_MODEL` turns it on as an experiment. Its server is then replaced above 8 GB, and stopped above 12 GB |
| Memory (RAM) | No engine starts with less than 6 GB free; the picture waits and says so. A running one is stopped below 3 GB. Less on small computers |
| Graphics memory | A picture waits for free memory, then uses a slower way that needs about 4 GB. If memory runs out on the way, it is made again like that |
| Graphics cards | Built-in Intel graphics aren't offered next to a dedicated card, not even if they were chosen before |
| Docker | The studio and the training service may each use half of the computer's memory, without swap (`OGA_MEMORY`). They end before programs of the desktop |
| Several requests | One picture at a time, in a queue. Pictures and training never use the card together |

No setting of the computer itself was changed.

Measured with real pictures in an isolated copy:

| | |
|---|---|
| Six pictures in a row, with changing LoRAs | 40.4 GB free before, 38.9 at the lowest, 40.4 afterwards. Never more than one at a time |
| Two LoRA Mixer pictures | Never less than 34 GB free, and at most 9.9 GB of graphics memory |

## Finished in 3.1.0

- LoRA Mixer: characters by photograph, and clothing, photography style, background, lighting, poses, accessories and additional LoRAs by pictures
- 24 presets, saved looks, recommended combinations, and explanations with a button for what doesn't go together
- Prompt, model, strengths and settings chosen by themselves. Technical details are hidden until asked for
- Several people in one picture, each with only her own LoRA
- Pages that fit phones and narrow columns
- Recovery when graphics memory runs out, and the protection above
- Limits, settings and one more check in Docker and `run.sh`

Everything from 3.0.0 is still there. [CHANGELOG.md](CHANGELOG.md) has the list.

## Tests

| Check | Before | Now |
|---|---|---|
| Types, lint, production build | Clean | Clean |
| Unit tests | 569 | 596 passed |
| Browser tests | 119 | 134 passed |
| SDXL packaging | 7 | 7 passed |
| Launcher (`./run.sh test`) | 21, with the closing line | 21 passed, one of them new |
| `run.sh`: start, stop, restart, status, logs, test, backup | | Worked |
| Database | | Copies of both real databases opened: schema 11, intact, no row lost (240 pictures in Azulejo Studio's) |
| Real pictures on the RTX 4090 | | One woman in 40 s, two together in 132 s, six quick ones, and the two of the launcher's test |
| History after a restart | | The same eight entries, and an identical picture file |

The launcher, GPU and history checks ran in a separate copy with its own containers, port and storage. Models and LoRAs were only read. Nothing was downloaded, trained or paid for.

## Limits

- **Keeping a model loaded** was only tested with stand-ins since its limits were added. Leave it off.
- **Strengths of additional LoRAs** weren't measured here: that test caused the first crash. They come from the LoRA's page, or are the usual value.
- **Not tested:** a real cloud request, a real Wan2GP, a full LoRA training, the `.deb`, and a real Mac.
- The Mac package `Open-Generative-AI-M1.zip` is unchanged and its checksum is right, but it holds the version from before 3.1.0.
- Azulejo Studio on 4311 doesn't have the new protection. Pictures in both at once share the card.

## Backups

In `/media/Shared/Open-Generative-AI-Integration/backup/pre-merge-20261229-173616`, with checksums:

| File | What it holds |
|---|---|
| `repository-all.bundle` | Every branch, tag and saved state, with the whole history |
| `uncommitted-3.1.0.patch`, `uncommitted-files.tar.gz` | The work that wasn't committed yet, in two forms |
| `refs.txt`, `worktrees.txt`, `*-status.txt` | What was where |

They were tried: the bundle was cloned and checked, every changed file compared, and the patch gave exactly the same files. The repository also keeps `refs/backup/main-20261229-173616` and `refs/backup/integration-20261229-173616`. The backup from before 3.0.0 is one folder up.

To get everything back from the bundle:

```bash
git clone /media/Shared/Open-Generative-AI-Integration/backup/pre-merge-20261229-173616/repository-all.bundle recovered
```

## Going back

To 3.0.0, without changing any branch:

```bash
cd /home/chemacabeza/Repositories/Open-Generative-AI.git
git switch --detach e723db4
./run.sh update
```

`git switch main` and `./run.sh update` bring 3.1.0 back. Pictures, history and models stay where they are. `./run.sh restore` puts back a backup of the history.

## Starting

```bash
./run.sh            # or ./run.sh start
./run.sh stop
./run.sh restart
./run.sh status
./run.sh logs
./run.sh test
```

The app needs only this folder and its storage folder (`OGA_STORAGE` in `.env`). It uses nothing from the folders of the integration.
