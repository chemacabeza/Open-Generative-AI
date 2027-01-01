# Migration

## From other versions

| You have | What to do |
|---|---|
| Open Generative AI 2.x | Its history was kept in the browser and can't be taken over. Download what you want to keep first. The key moves from the browser to `keys.env`, see [DOCKER.md](DOCKER.md#settings-and-keys). |
| Azulejo Studio in Docker | Leave it as it is. Models and LoRAs are used where they are. `./run.sh adopt` copies albums, people, favorites and combinations. |
| Azulejo Studio for the desktop | The Open Generative AI app keeps its own library. **Bring in images from the web version** in the README describes how to import one. |

The database is now version 11. Every step is made at the first start, in one transaction, and only adds. The steps up to 8 are described below. Versions 9 to 11 add tables for people, saved combinations and picture quality.

## Database versions up to 8

Version 0.5.0 updates a version 3 library (0.4.x) the first time it opens it, in one transaction:

- `jobs` gets three columns: `cloud`, `media` (default `image`) and `extra_files`.
- A new table `presets`.
- A new folder `uploads` next to `images`.

No existing column, row or image is changed. Version 5 only adds four empty tables for the Google Photos library (`photo_albums`, `photo_images`, `photo_items` and `photo_datasets`). Version 6 adds two empty columns to `jobs` (`woman` and `look`) and the empty table `women`, for Women Studio. **An older version refuses to open a newer library**, so make a backup first. Version 7 adds one more empty column to `jobs` (`reference`) and four empty tables for the Prompt Gallery (`image_prompts`, `prompt_notes`, `prompt_templates` and `prompt_settings`). Version 8 adds one more empty table, `prompt_presets`, for looks from a table. Versions 9 to 11 add tables for whom each LoRA shows, the quality of pictures and the LoRA Mixer’s combinations. Version 12 adds one empty column to `women` (`profile`) and the empty table `women_photos`, for “Create a Woman”. Version 13 adds two empty columns to `jobs` (`regenerated` and `saved_at`) and the empty table `women_covers` for earlier profile pictures, for “Regenerate Woman”.

## Back up

Quit the app first. The desktop app's library is in `~/.local/share/open-generative-ai`.

```bash
B=~/Open-Generative-AI/Backups/desktop-$(date +%Y%m%d-%H%M%S)
mkdir -p "$B" && cp -a ~/.local/share/open-generative-ai/{azulejo.db*,images} "$B"/
python3 -c "import sqlite3,sys; print(sqlite3.connect('file:'+sys.argv[1]+'?mode=ro&immutable=1',uri=True).execute('pragma integrity_check').fetchone())" "$B/azulejo.db"
```

In Docker, use `./run.sh backup`.

## Roll back

In Docker, `./run.sh restore` lists the backups, and `./run.sh restore NAME` puts one back. The present state is saved first. To return to 3.0.0, see [MAIN-BRANCH-MERGE-REPORT.md](MAIN-BRANCH-MERGE-REPORT.md#going-back): the database is the same in both.

In the desktop app:

Quit the app. Move the newer `azulejo.db`, `azulejo.db-wal` and `azulejo.db-shm` somewhere else, copy the ones from the backup in their place, and start 0.4.x. Things made since the backup are missing from the history, but their files stay in `images`.

## What was tested

- A copy of a real version 3 library: every row and column identical afterwards, integrity check passed, and the restored backup identical and at version 3 again. The original file's checksum didn't change.
- `tests/unit/cloud.test.ts`: finished and pending entries, LoRA settings and images.
- `tests/unit/local.test.ts`: a version 1 library.
- `tests/unit/women.test.ts`: a new library and a version 5 one, which end up with the same columns, keep every entry, and can be opened repeatedly.
- The Docker library, after a backup.
