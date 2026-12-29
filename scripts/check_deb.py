#!/usr/bin/env python3
"""Read Ubuntu package metadata and compare the external helper without installing."""
import argparse
import hashlib
from pathlib import Path, PurePosixPath
import re
import subprocess
import tarfile

EXPECTED = Path(__file__).resolve().parents[1] / "resources/azulejo/Download-SDXL-Local.py"
SUFFIX = ("resources", "azulejo", EXPECTED.name)


def check(deb, worker=EXPECTED):
    deb = str(Path(deb).resolve(strict=True))
    def field(name):
        return subprocess.check_output(["dpkg-deb", "-f", deb, name], text=True).strip()
    if field("Package") != "open-generative-ai":
        raise ValueError("Choose the Open Generative AI package.")
    depends = field("Depends")
    if not re.search(r"(?:^|,)\s*python3(?:\s*\([^)]+\))?\s*(?:,|$)", depends):
        raise ValueError("Declare the python3 system dependency.")
    blob = Path(worker).read_bytes()
    matches = []
    with subprocess.Popen(["dpkg-deb","--fsys-tarfile",deb],stdout=subprocess.PIPE) as proc:
        with tarfile.open(fileobj=proc.stdout,mode="r|") as archive:
            for item in archive:
                path = PurePosixPath(item.name)
                if path.name != EXPECTED.name:
                    continue
                correct = (path.parts[-3:] == SUFFIX and ".." not in path.parts and
                           item.isfile() and item.uid == 0 and not item.mode & 0o022 and
                           item.mode & 0o004 and item.size == len(blob))
                if not correct or archive.extractfile(item).read() != blob:
                    raise ValueError("Worker path, ownership, permissions or bytes differ from the expected worker.")
                matches.append(str(path))
        proc.stdout.read()
        if proc.wait():
            raise ValueError("Reading the package failed.")
    if len(matches) != 1:
        raise ValueError("Expected one copy of the external worker under resources/azulejo.")
    return (field("Version"), matches[0], hashlib.sha256(blob).hexdigest())


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("deb",type=Path)
    parser.add_argument("--worker",type=Path,default=EXPECTED,
                        help="Path to the reviewed production worker if locally adapted.")
    args=parser.parse_args()
    version,path,digest=check(args.deb,args.worker)
    print(f"Open Generative AI {version}\n{path}\nWorker SHA-256 {digest}")
    print("Resource check passed. Run the packaged UI smoke test separately.")
