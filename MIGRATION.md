# Migration to database version 8

Version 0.5.0 updates a version 3 library (0.4.x) the first time it opens it, in one transaction:

- `jobs` gets three columns: `cloud`, `media` (default `image`) and `extra_files`.
- A new table `presets`.
- A new folder `uploads` next to `images`.

No existing column, row or image is changed. Version 5 only adds four empty tables for the Google Photos library (`photo_albums`, `photo_images`, `photo_items` and `photo_datasets`). Version 6 adds two empty columns to `jobs` (`woman` and `look`) and the empty table `women`, for Women Studio. **An older version refuses to open a newer library**, so make a backup first. Version 7 adds one more empty column to `jobs` (`reference`) and four empty tables for the Prompt Gallery (`image_prompts`, `prompt_notes`, `prompt_templates` and `prompt_settings`). Version 8 adds one more empty table, `prompt_presets`, for looks from a table.

## Back up

Quit the app first. The desktop app's library is in `~/.local/share/azulejo-studio`.

```bash
B=/media/Shared/Azulejo-Studio/Backups/desktop-$(date +%Y%m%d-%H%M%S)
mkdir -p "$B" && cp -a ~/.local/share/azulejo-studio/{azulejo.db*,images} "$B"/
python3 -c "import sqlite3,sys; print(sqlite3.connect('file:'+sys.argv[1]+'?mode=ro&immutable=1',uri=True).execute('pragma integrity_check').fetchone())" "$B/azulejo.db"
```

In Docker, use `./run.sh backup`.

## Roll back

Quit the app. Move the newer `azulejo.db`, `azulejo.db-wal` and `azulejo.db-shm` somewhere else, copy the ones from the backup in their place, and start 0.4.x. Things made since the backup are missing from the history, but their files stay in `images`.

## What was tested

- A copy of a real version 3 library: every row and column identical afterwards, integrity check passed, and the restored backup identical and at version 3 again. The original file's checksum didn't change.
- `tests/unit/cloud.test.ts`: finished and pending entries, LoRA settings and images.
- `tests/unit/local.test.ts`: a version 1 library.
- `tests/unit/women.test.ts`: a new library and a version 5 one, which end up with the same columns, keep every entry, and can be opened repeatedly.
- The Docker library, after a backup.
