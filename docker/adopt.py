"""Copies what the user arranged in an Azulejo Studio library into this one. Reads the first, adds to the second."""
import os
import shutil
import sqlite3
import sys
import tempfile

TABLES = ("photo_albums", "photo_images", "photo_items", "lora_people", "women", "combinations",
          "image_prompts", "prompt_notes", "prompt_templates", "prompt_presets", "picture_quality")
source, storage = sys.argv[1:]
data = os.path.join(storage, "Docker/data")

with tempfile.TemporaryDirectory(dir=data) as work:
    # The other studio may be running. A copy leaves its files alone, even their locks.
    for end in ("", "-wal"):
        file = os.path.join(source, "Docker/data/azulejo.db" + end)
        if os.path.exists(file):
            shutil.copyfile(file, os.path.join(work, "copy.db" + end))
    old = sqlite3.connect(os.path.join(work, "copy.db"))
    new = sqlite3.connect(os.path.join(data, "azulejo.db"))
    if old.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
        sys.exit("The copy was made while something was being saved. Run this again.")
    versions = [each.execute("PRAGMA user_version").fetchone()[0] for each in (old, new)]
    if versions[0] != versions[1]:
        sys.exit(f"The databases have different versions, {versions[0]} and {versions[1]}.")
    # Files first, so that nothing in the database points to one that isn't there.
    for folder, _, names in os.walk(os.path.join(source, "Google-Photos")):
        target = os.path.join(storage, "Google-Photos", os.path.relpath(folder, os.path.join(source, "Google-Photos")))
        os.makedirs(target, mode=0o700, exist_ok=True)
        for name in names:
            if not name.startswith(".") and not os.path.exists(os.path.join(target, name)):
                shutil.copy2(os.path.join(folder, name), os.path.join(target, name))
    with new:
        for table in TABLES:
            columns = [row[1] for row in old.execute(f"PRAGMA table_info({table})")]
            before = new.total_changes
            new.executemany(f"INSERT OR IGNORE INTO {table} ({','.join(columns)}) VALUES ({','.join('?' * len(columns))})", old.execute(f"SELECT {','.join(columns)} FROM {table}"))
            print(f"     {table.replace('_', ' ')}: {new.total_changes - before} added")
    if new.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
        sys.exit("The database needs its backup back: ./run.sh restore")
    old.close()
    new.close()
