#!/usr/bin/env python3
"""Prepares what you choose from the Ubuntu studio for a Mac.

  python3 azulejo-migrate.py                       asks what to bring
  python3 azulejo-migrate.py list                  shows models and LoRAs with their sizes
  python3 azulejo-migrate.py export --to FOLDER [--history] [--previews] [--photos]
                                    [--lora NAME]... [--all-loras] [--model NAME]...

It only reads the studio's files, and the studio may keep running. Nothing is sent anywhere: the result is a
folder named Azulejo-Migration, which you copy to the Mac yourself. There, choose File, Bring Over From Ubuntu.
It never takes API keys or passwords. Pictures you trained with stay where they are. Model weights are only
taken when you name them. An interrupted export continues where it stopped.
"""
import argparse
import hashlib
import json
import os
import shutil
import sqlite3
import sys
from pathlib import Path

TOKEN = "@azulejo-storage@"
NAME = "Azulejo-Migration"
PICTURES = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
SPARE = 1_000_000_000


def stop(text):
    sys.exit(f"[NO] {text}")


def size(count):
    return f"{count / 1e9:.1f} GB" if count >= 1e9 else f"{count / 1e6:.0f} MB"


def files_in(folder):
    """Regular files only. Links could lead anywhere."""
    for place, folders, names in os.walk(folder):
        folders[:] = sorted(each for each in folders if not each.startswith("."))
        for name in sorted(names):
            file = Path(place, name)
            if not name.startswith(".") and not file.is_symlink() and file.is_file():
                yield file


def weights(folder):
    found = {}
    for file in files_in(folder):
        if file.suffix == ".safetensors" and "Previews" not in file.relative_to(folder).parts:
            found[str(file.relative_to(folder))] = file.stat().st_size
    return found


def choose(wanted, found, what):
    """Files whose path or name is, or contains, what was asked for. An unclear name is never guessed."""
    chosen = []
    for name in wanted:
        exact = [each for each in found if name in (each, Path(each).name, Path(each).stem)]
        near = exact or [each for each in found if name.lower() in each.lower()]
        if len(near) != 1:
            stop(f"{'No' if not near else 'More than one'} {what} fits “{name}”." + ("" if not near else " Choose one of: " + ", ".join(near[:8])))
        chosen.append(near[0])
    return sorted(set(chosen))


class Export:
    def __init__(self, storage, target):
        self.storage, self.target = storage, target
        self.manifest = {"format": 1, "files": [], "settings": [], "library": None}
        self.known = target / ".checksums.json"
        try:
            self.sums = json.loads(self.known.read_text())
        except (OSError, ValueError):
            self.sums = {}

    def copy(self, source, target, name):
        """Copies while it reads, and compares what arrived. A complete copy from before is used again."""
        now = source.stat()
        mark = f"{now.st_size}:{now.st_mtime_ns}"
        before = self.sums.get(name)
        if before and before[0] == mark and target.is_file() and target.stat().st_size == now.st_size:
            return {"size": now.st_size, "sha256": before[1]}
        target.parent.mkdir(parents=True, exist_ok=True)
        part = target.with_name(target.name + ".part")
        digest = hashlib.sha256()
        with open(source, "rb") as reading, open(part, "wb") as writing:
            while block := reading.read(8 << 20):
                digest.update(block)
                writing.write(block)
            writing.flush()
            os.fsync(writing.fileno())
        after = source.stat()
        if (after.st_size, after.st_mtime_ns) != (now.st_size, now.st_mtime_ns):
            part.unlink()
            stop(f"{source.name} changed while it was read. Run this again.")
        check = hashlib.sha256()
        with open(part, "rb") as reading:
            while block := reading.read(8 << 20):
                check.update(block)
        if check.digest() != digest.digest():
            part.unlink()
            stop(f"{source.name} didn't arrive intact. Check the target drive, then run this again.")
        os.replace(part, target)
        self.sums[name] = [mark, digest.hexdigest()]
        self.known.write_text(json.dumps(self.sums))
        return {"size": now.st_size, "sha256": digest.hexdigest()}

    def add(self, source, name):
        if any(each["path"] == name for each in self.manifest["files"]):
            return
        self.manifest["files"].append({"path": name, **self.copy(source, self.target / "files" / name, name)})

    def tree(self, folder, name, only=None):
        if folder.is_dir():
            for file in files_in(folder):
                if only is None or file.suffix.lower() in only:
                    self.add(file, f"{name}/{file.relative_to(folder).as_posix()}")

    def history(self, data, images, lists):
        """The database as of one moment, without where things are on this computer."""
        library = self.target / "library"
        library.mkdir(parents=True, exist_ok=True)
        copy = library / "azulejo.db"
        part = library / "azulejo.db.part"
        part.unlink(missing_ok=True)
        source = sqlite3.connect(f"file:{data / 'azulejo.db'}?mode=ro", uri=True)
        made = sqlite3.connect(part)
        source.backup(made)
        source.close()
        made.execute("PRAGMA journal_mode = DELETE")
        # A picture that is being made belongs to the studio that makes it.
        made.execute("DELETE FROM jobs WHERE status NOT IN ('completed', 'failed') AND deleted_at IS NULL")
        made.execute("UPDATE jobs SET provenance = replace(provenance, ?, ?) WHERE provenance IS NOT NULL", (str(self.storage), TOKEN))
        rows = made.execute("SELECT image_file, extra_files FROM jobs WHERE image_file IS NOT NULL AND deleted_at IS NULL").fetchall()
        entries = made.execute("SELECT count(*) FROM jobs WHERE deleted_at IS NULL").fetchone()[0]
        made.commit()
        made.execute("VACUUM")
        fine = made.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        made.close()
        if not fine:
            stop("The copied history isn't intact. Run this again.")
        os.replace(part, copy)
        names = [name for file, extra in rows for name in [file, *(each["file"] for each in json.loads(extra or "[]"))]]
        for name in names:
            if Path(name).name != name or not (images / name).is_file():
                stop(f"The picture {name} is in the history, but not in {images}.")
            self.copy(images / name, library / "images" / name, f"library/images/{name}")
        for name in ("uploads",):
            if (data / name).is_dir():
                for file in files_in(data / name):
                    self.copy(file, library / name / file.name, f"library/{name}/{file.name}")
        self.manifest["library"] = {"entries": entries, "size": copy.stat().st_size, "sha256": hashlib.sha256(copy.read_bytes()).hexdigest()}
        # Lists that name no folder of this computer. Everything else is found again by the Mac's own scan.
        for source_file, name in ((lists / "civitai.json", "models/civitai.json"), (lists / "lora-prefs.json", "models/lora-prefs.json"), (data / "lora-weights.json", "lora-weights.json")):
            if source_file.is_file():
                self.manifest["settings"].append({"path": name, **self.copy(source_file, self.target / "settings" / name, f"settings/{name}")})
        return entries, len(names)

    def trainings(self, taken):
        """What is known about LoRAs that were trained here: names, trigger words and tested strengths. No pictures."""
        folder = self.storage / "LoRA-Training"
        try:
            jobs = json.loads((folder / ".studio/jobs.json").read_text())
        except (OSError, ValueError):
            return
        kept = [job for job in jobs if isinstance(job, dict) and (job.get("output") or {}).get("sha256") in taken]
        if not kept:
            return
        for job in kept:
            job.update({key: None for key in ("pid",) if key in job})
        text = json.dumps(kept, indent=2).replace(str(folder), f"{TOKEN}/Training").replace(str(self.storage), TOKEN)
        made = self.target / "work/jobs.json"
        made.parent.mkdir(parents=True, exist_ok=True)
        if not made.is_file() or made.read_text() != text:
            made.write_text(text)
        self.add(made, "Training/.studio/jobs.json")
        for name in sorted({job["dataset"] for job in kept}):
            for file in ("dataset.json", "scenes.json"):
                if (folder / name / file).is_file():
                    self.add(folder / name / file, f"Training/{name}/{file}")

    def finish(self):
        text = json.dumps(self.manifest, indent=1)
        if str(self.storage) in text or str(Path.home()) in text:
            stop("The list would contain a path of this computer, so it wasn't written.")
        (self.target / "manifest.json.part").write_text(text)
        os.replace(self.target / "manifest.json.part", self.target / "manifest.json")


def ask(question):
    return input(f"{question} [y/N] ").strip().lower() in ("y", "yes")


def pick(found, what):
    names = list(found)
    for number, name in enumerate(names, 1):
        print(f"  {number:3}  {size(found[name]):>8}  {name}")
    answer = input(f"Numbers of the {what} to bring, such as 1 4 7, or Enter for none: ")
    try:
        return [names[int(number) - 1] for number in answer.replace(",", " ").split() if int(number) > 0]
    except (ValueError, IndexError):
        stop("That isn't a number from the list.")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("action", nargs="?", choices=["list", "export"])
    parser.add_argument("--storage", type=Path, default=Path("/media/Shared/Azulejo-Studio"), help="the studio's folder on Ubuntu")
    parser.add_argument("--to", type=Path, help="where the migration folder is made, such as an external drive")
    parser.add_argument("--history", action="store_true", help="history with its pictures, characters, albums, favorites, prompts and saved mixes")
    parser.add_argument("--previews", action="store_true", help="Civitai's example pictures and covers")
    parser.add_argument("--photos", action="store_true", help="photographs you saved from Google Photos (private)")
    parser.add_argument("--lora", action="append", default=[], metavar="NAME")
    parser.add_argument("--all-loras", action="store_true")
    parser.add_argument("--model", action="append", default=[], metavar="NAME")
    given = parser.parse_args()

    storage = given.storage.resolve()
    if not (storage / "Models").is_dir() or not (storage / "LoRAs").is_dir():
        stop(f"There is no studio in {storage}. Name its folder with --storage.")
    loras, models = weights(storage / "LoRAs"), weights(storage / "Models")
    if given.action == "list":
        for title, found in (("LoRAs", loras), ("Models", models)):
            print(f"\n{title}, {size(sum(found.values()))} together")
            for name, count in found.items():
                print(f"  {size(count):>8}  {name}")
        return
    if given.action is None:
        if not sys.stdin.isatty():
            stop("Say what to export. See --help.")
        given.to = Path(input("Folder to put the migration in, such as an external drive: ").strip()).expanduser()
        given.history = ask("Bring the history with its pictures, characters, album links, favorites, prompts and saved mixes?")
        given.previews = ask("Bring Civitai's example pictures?")
        given.photos = ask("Bring photographs saved from Google Photos? They are private.")
        print("\nLoRAs")
        chosen_loras = pick(loras, "LoRAs")
        print("\nModels. On a Mac with 8 or 16 GB, choose SDXL or Stable Diffusion 1.5.")
        chosen_models = pick(models, "models")
    else:
        chosen_loras = sorted(loras) if given.all_loras else choose(given.lora, loras, "LoRA")
        chosen_models = choose(given.model, models, "model")
    if given.to is None or not str(given.to):
        stop("Name a folder with --to.")
    if not given.to.is_dir():
        stop(f"{given.to} doesn't exist. Connect the drive or make the folder first.")
    if not (given.history or given.previews or given.photos or chosen_loras or chosen_models):
        stop("Nothing was chosen.")

    target = given.to.resolve() / NAME
    docker = storage / "Docker"
    needed = sum(loras[name] for name in chosen_loras) + sum(models[name] for name in chosen_models)
    for wanted, folder in ((given.history, docker / "images"), (given.previews, storage / "LoRAs/Previews"), (given.photos, storage / "Google-Photos")):
        if wanted and folder.is_dir():
            needed += sum(file.stat().st_size for file in files_in(folder))
    already = sum(file.stat().st_size for file in files_in(target)) if target.is_dir() else 0
    if needed - already + SPARE > shutil.disk_usage(given.to).free:
        stop(f"About {size(needed)} are needed, and {size(shutil.disk_usage(given.to).free)} are free in {given.to}.")
    os.umask(0o077)
    target.mkdir(exist_ok=True)
    (target / "manifest.json").unlink(missing_ok=True)  # an unfinished export can't be mistaken for a complete one
    print(f"About {size(needed)} to {target}")

    export = Export(storage, target)
    if given.history:
        entries, pictures = export.history(docker / "data", docker / "images", docker / "downloads")
        print(f"[OK] History: {entries} entries, {pictures} pictures")
    if given.previews:
        export.tree(storage / "LoRAs/Previews", "LoRAs/Previews")
        print("[OK] Example pictures")
    if given.photos:
        export.tree(storage / "Google-Photos", "Google-Photos")
        print("[OK] Google Photos")
    taken = set()
    for folder, names in (("LoRAs", chosen_loras), ("Models", chosen_models)):
        for name in names:
            print(f"     {name}", flush=True)
            export.add(storage / folder / name, f"{folder}/{name}")
            taken.add(export.manifest["files"][-1]["sha256"])
            # Notes and pictures that belong to the file.
            for file in sorted((storage / folder / name).parent.glob(f"{Path(name).stem}.*")) if folder == "LoRAs" else []:
                if file.is_file() and (file.suffix == ".json" or file.suffix == ".info" or file.suffix.lower() in PICTURES):
                    export.add(file, f"LoRAs/{file.relative_to(storage / 'LoRAs').as_posix()}")
    export.trainings(taken)
    export.finish()
    print(f"[OK] Complete, with a checksum for each of {len(export.manifest['files'])} files.")
    if given.history or given.photos:
        print("     The folder holds private pictures and album links. Keep it to yourself, and delete it after the migration.")
    print(f"     Copy {target} to the Mac. There, choose File, Bring Over From Ubuntu.")


if __name__ == "__main__":
    main()
