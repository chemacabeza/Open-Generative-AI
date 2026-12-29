#!/usr/bin/env python3
"""Makes Open-Generative-AI-M1.zip on Ubuntu: the committed source, the ARM64 app and checksums of everything.

  python3 -I scripts/package-mac-zip.py <folder for the ZIP>

Only files that Git knows are taken, so data, keys, models and build leftovers can't slip in. It then unpacks the
ZIP into a new folder and checks that copy: contents, permissions, links, programs and private information.
"""
import getpass
import hashlib
import io
import os
import re
import stat
import struct
import subprocess
import sys
import tarfile
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NAME = "Open-Generative-AI-M1"
APP = ROOT / "release/mac-arm64/Open Generative AI.app"
REQUIRED = """Install-Open-Generative-AI.command install-macos.sh build-macos.sh run.sh scripts/macos/common.sh scripts/macos/build-engine.sh scripts/macos/make-dmg.sh
 scripts/macos/run.sh scripts/desktop-build.mjs desktop/engine.json desktop/main.ts src/lib/server/local/mac.ts training/setup-macos.sh migration/azulejo-migrate.py package.json
 package-lock.json Dockerfile.arm64 compose.arm64.yaml MACOS-SETUP.md CLAUDE-MACBOOK-SETUP.md MACOS-PROGRESS.md SHA256SUMS prebuilt/Open-Generative-AI-app-arm64.tar.gz""".split()
PROGRAMS = ["Install-Open-Generative-AI.command", "install-macos.sh", "build-macos.sh", "run.sh", "scripts/macos/build-engine.sh", "scripts/macos/make-dmg.sh", "scripts/macos/run.sh", "training/setup-macos.sh"]
FORBIDDEN = re.compile(r"(^|/)(node_modules|\.git|\.next[^/]*|\.stage|\.cache|__pycache__)(/|$)|\.(db|db-wal|db-shm|sqlite|safetensors|ckpt|gguf|pt|pem|key|log|heic|jpe?g)$|(^|/)\.env(?!\.(docker\.)?example$)", re.I)
SECRET = re.compile(rb"\bhf_[A-Za-z0-9]{30,}|(?<![A-Za-z0-9-])sk-(?=[A-Za-z0-9_-]{0,60}\d)[A-Za-z0-9_-]{32,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|(?<![A-Za-z0-9+/])AKIA[0-9A-Z]{16}(?![A-Za-z0-9+/])|-----BEGIN (?:OPENSSH |RSA |EC )?PRIVATE KEY-----\s+[A-Za-z0-9+/=]{40}|photos\.app\.goo\.gl/(?!AbCdEf)[A-Za-z0-9]{15,}")
digest = lambda data: hashlib.sha256(data).hexdigest()
git = lambda *args: subprocess.run(["git", "-C", str(ROOT), *args], check=True, capture_output=True).stdout


def private_words():
    """Of whoever makes the package. They are only compared, never printed or stored."""
    words = {getpass.getuser(), str(Path.home()), str(ROOT)}
    for name in ("user.email", "user.name"):
        found = subprocess.run(["git", "config", name], capture_output=True, text=True).stdout.strip()
        words.add(found)
    return [word.encode() for word in words if len(word) >= 5]


def pack_app():
    """Without names or times of this computer. A folder's links are kept as links."""
    def clean(entry):
        entry.uid = entry.gid = 0
        entry.uname = entry.gname = ""
        entry.mtime = 1767000000
        return entry
    made = io.BytesIO()
    with tarfile.open(fileobj=made, mode="w:gz", compresslevel=6, format=tarfile.GNU_FORMAT) as tar:
        tar.add(APP, APP.name, filter=clean)
    return made.getvalue()


def build(target):
    if git("status", "--porcelain").strip():
        sys.exit("Commit the changes first: the package is made from what is committed.")
    if not APP.is_dir():
        sys.exit("Build the app first: npm run desktop:mac")
    files = {}
    for line in git("ls-files", "-s", "-z").split(b"\0"):
        if line:
            mode, name = line.split(b" ")[0], line.split(b"\t", 1)[1].decode()
            files[name] = ((ROOT / name).read_bytes(), 0o755 if mode == b"100755" else 0o644)
    app = pack_app()
    files["prebuilt/Open-Generative-AI-app-arm64.tar.gz"] = (app, 0o644)
    files["prebuilt/Open-Generative-AI-app-arm64.tar.gz.sha256"] = (f"{digest(app)}  Open-Generative-AI-app-arm64.tar.gz\n".encode(), 0o644)
    files["SHA256SUMS"] = ("".join(f"{digest(data)}  {name}\n" for name, (data, _) in sorted(files.items())).encode(), 0o644)
    part = target.with_name(target.name + ".part")
    with zipfile.ZipFile(part, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as out:
        for name, (data, mode) in sorted(files.items()):
            entry = zipfile.ZipInfo(f"{NAME}/{name}", (2025, 12, 29, 0, 0, 0))
            entry.create_system = 3  # Unix, so that the permissions count
            entry.external_attr = (stat.S_IFREG | mode) << 16
            entry.compress_type = zipfile.ZIP_STORED if name.endswith(".gz") else zipfile.ZIP_DEFLATED
            out.writestr(entry, data)
    os.replace(part, target)


def programs(data):
    """Processor types of a program, or its kind if it isn't a Mac's."""
    if data[:4] == b"\x7fELF":
        return ["linux"]
    if data[:2] == b"MZ":
        return ["windows"]
    if data[:4] == b"\xcf\xfa\xed\xfe":
        return [hex(struct.unpack("<I", data[4:8])[0])]
    if data[:4] == b"\xca\xfe\xba\xbe" and struct.unpack(">I", data[4:8])[0] < 10:
        return [hex(struct.unpack(">I", data[8 + 20 * at:12 + 20 * at])[0]) for at in range(struct.unpack(">I", data[4:8])[0])]
    return None


def check(target):
    problems, words = [], private_words()
    with tempfile.TemporaryDirectory(prefix="azulejo zip check ") as place:
        # The system's own unzip, because Python's would drop the permissions.
        subprocess.run(["unzip", "-tq", str(target)], check=True, stdout=subprocess.DEVNULL)
        subprocess.run(["unzip", "-q", str(target), "-d", place], check=True)
        root = Path(place, NAME)
        app = Path(place, "app")
        app.mkdir()
        subprocess.run(["tar", "-xzf", str(root / "prebuilt/Open-Generative-AI-app-arm64.tar.gz"), "-C", str(app)], check=True)
        problems += [f"missing: {name}" for name in REQUIRED if not (root / name).is_file()]
        problems += [f"not executable: {name}" for name in PROGRAMS if not os.access(root / name, os.X_OK)]
        if subprocess.run(["sha256sum", "-c", "--quiet", "SHA256SUMS"], cwd=root, capture_output=True).returncode:
            problems.append("SHA256SUMS doesn't fit")
        counts = {"files": 0, "links": 0, "ARM64 programs": 0}
        for base in (root, app):
            for path in base.rglob("*"):
                name = str(path.relative_to(base))
                if path.is_symlink():
                    counts["links"] += 1
                    if os.path.isabs(os.readlink(path)) or not path.exists() or not path.resolve().is_relative_to(base.resolve()):
                        problems.append(f"bad link: {name}")
                    continue
                if not path.is_file():
                    continue
                counts["files"] += 1
                if base == root and FORBIDDEN.search(name):
                    problems.append(f"doesn't belong here: {name}")
                data = path.read_bytes()
                kind = programs(data)
                if kind is not None:
                    if "0x100000c" not in kind:
                        problems.append(f"not an ARM64 Mac program: {name}")
                    counts["ARM64 programs"] += 1
                if SECRET.search(data):
                    problems.append(f"looks like a secret: {name}")
                if any(word in data for word in words):
                    problems.append(f"names this computer or its user: {name}")
        for script in [*root.glob("*.sh"), *root.glob("*.command"), *root.glob("scripts/macos/*.sh"), *root.glob("training/*.sh")]:
            if subprocess.run(["bash", "-n", str(script)], capture_output=True).returncode:
                problems.append(f"syntax: {script.name}")
            if b"\r\n" in script.read_bytes():
                problems.append(f"Windows line ends: {script.name}")
            if "macos" in str(script.relative_to(root)) and b"/media/" in script.read_bytes():
                problems.append(f"Ubuntu path: {script.name}")
    return counts, problems


if __name__ == "__main__":
    if len(sys.argv) != 2 or not Path(sys.argv[1]).is_dir():
        sys.exit(__doc__)
    goal = Path(sys.argv[1]).resolve() / f"{NAME}.zip"
    build(goal)
    seen, wrong = check(goal)
    print(", ".join(f"{count} {what}" for what, count in seen.items()))
    if wrong:
        goal.rename(goal.with_name(goal.name + ".rejected"))
        sys.exit("\n".join(["The package was rejected:", *wrong[:40]]))
    line = f"{digest(goal.read_bytes())}  {goal.name}\n"
    goal.with_name(goal.name + ".sha256").write_text(line)
    print(f"{goal}\n{goal.stat().st_size} bytes\nSHA-256 {line.split()[0]}")
