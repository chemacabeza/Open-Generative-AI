"""Starts, stops and looks after Fooocus, a separate program in Fooocus/. ./fooocus.sh is the way to use it.

The studio uses it too. In Docker, the studio can't start programs on this computer, so `serve` answers six kinds of
requests through a socket file that only this account can use. Nothing that is asked there can choose a program, a
path or an option: everything comes from the settings in .env. Only Python's own library is needed."""
import contextlib
import fcntl
import filecmp
import hashlib
import http.client
import json
import os
import re
import select
import signal
import socket
import socketserver
import struct
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
APP = ROOT / "Fooocus"
OWN = APP / ".service"
PYTHON = APP / "fooocus_env/bin/python"
LIBRARY = OWN / "library"
LOG = OWN / "fooocus.log"
CARD = OWN / "card"  # the locks for the graphics card, see python/oga_card.py
HOST = "127.0.0.1"
PORTS = 20  # how many after the wanted one are tried
START_SECONDS = 240
NEEDED_MEMORY = 6_000_000_000  # the same as for the studio's own engine
WEIGHTS = {".safetensors", ".ckpt", ".pt", ".pth", ".bin"}
# Folders of Fooocus that it may also download small helpers to. They are found by name in the central folder.
FOLDERS = {"vae_approx": "path_vae_approx", "upscale_models": "path_upscale_models", "inpaint": "path_inpaint",
           "controlnet": "path_controlnet", "clip_vision": "path_clip_vision", "safety_checker": "path_safety_checker"}


class Problem(Exception):
    """Something that the user can read and act on."""


# ---------- Settings ----------
def settings():
    """What .env says, read as text and never run. The environment goes first, for one command only."""
    found = {}
    with contextlib.suppress(OSError):
        for line in (ROOT / ".env").read_text().splitlines():
            match = re.match(r"\s*(OGA_[A-Z_]+)=(.*?)\s*$", line)
            if match:
                found[match[1]] = re.sub(r"""^(["'])(.*)\1$""", r"\2", match[2])
    found.update({name: value for name, value in os.environ.items() if name.startswith("OGA_")})
    home = str(Path.home())

    def folder(text):
        return ROOT / re.sub(r"^(\$HOME|~)(?=/|$)", lambda _: home, text)

    storage = folder(found.get("OGA_STORAGE") or "~/Open-Generative-AI")
    wanted = found.get("OGA_FOOOCUS_MODELS")
    roots = [folder(part) for part in wanted.split(":") if part] if wanted else [storage / "Models", storage / "LoRAs"]
    port = found.get("OGA_FOOOCUS_PORT") or "7865"
    if not port.isdigit() or not 1024 <= int(port) <= 65535 - PORTS:
        raise Problem("OGA_FOOOCUS_PORT in .env must be a number from 1024 to 65515.")
    return {"roots": roots, "port": int(port), "downloads": found.get("OGA_FOOOCUS_DOWNLOADS") == "1"}


def read(file, otherwise=None):
    try:
        return json.loads(Path(file).read_text())
    except (OSError, ValueError):
        return otherwise


def write(file, value):
    new = Path(f"{file}.new")
    with open(os.open(new, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as out:
        json.dump(value, out, indent=4)
    new.replace(file)


held = threading.local()


@contextlib.contextmanager
def alone():
    """One start, stop or search at a time, whoever asks. A restart holds it for both of its steps."""
    if getattr(held, "here", False):
        yield
        return
    OWN.mkdir(mode=0o700, exist_ok=True)
    with open(OWN / "lock", "w") as file:
        fcntl.flock(file, fcntl.LOCK_EX)
        held.here = True
        try:
            yield
        finally:
            held.here = False


# ---------- The graphics card ----------
def card_locks():
    for folder in (OWN, CARD):
        folder.mkdir(mode=0o700, exist_ok=True)
        folder.chmod(0o700)  # an earlier version let others look inside
    for name in ("card", "turn"):
        (CARD / name).touch(mode=0o600)
    return CARD


def ended(channel):
    """Whether the other side of a connection is gone. Nothing else ever arrives there."""
    return bool(select.select([channel], [], [], 0)[0])


def borrow(channel):
    """The card for the studio, as an open file that holds it until it is closed. It waits while Fooocus uses the card.
    None if nobody is there anymore."""
    folder, got = card_locks(), []
    try:
        for name in ("turn", "card"):  # whoever waits keeps the turn, so the other one can't be faster again
            got.append(open(folder / name))
            while True:
                try:
                    fcntl.flock(got[-1], fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError:
                    if ended(channel):
                        return None
                    time.sleep(0.05)
        return got.pop()
    finally:
        for file in got:
            file.close()


# ---------- Models ----------
def kind_of(file):
    """What a .safetensors file holds, from the names of its parts: (kind, family). The weights aren't read."""
    try:
        with open(file, "rb") as source:
            size = struct.unpack("<Q", source.read(8))[0]
            if not 2 <= size <= 100_000_000:
                return None, None
            names = json.loads(source.read(size))
    except (OSError, ValueError, struct.error):
        return None, None
    if not isinstance(names, dict):
        return None, None
    names.pop("__metadata__", None)
    has = lambda *starts: any(name.startswith(starts) for name in names)
    inside = lambda *parts: any(part in name for name in names for part in parts)
    if has("model.diffusion_model."):
        if inside("time_stack", "time_mixer") or not has("first_stage_model."):
            return None, None  # for video, or only one part of a model
        if has("conditioner.embedders.1."):
            return "checkpoint", "sdxl"
        if has("conditioner.embedders.0.model."):
            return "checkpoint", "refiner"
        return ("checkpoint", "sd15") if has("cond_stage_model.transformer.") else (None, None)
    if inside("lora_up", "lora_down", ".lora_A.", ".lora_B.", "hada_w1", "lokr_w"):
        return "lora", "sdxl" if has("lora_te1_", "lora_te2_") or inside("input_blocks_7_1", "input_blocks_8_1", "down_blocks_2_attentions_1_transformer_blocks_9") else None
    if has("control_model.", "input_hint_block", "controlnet_"):
        return "controlnet", None
    if has("decoder.conv_in.") and has("encoder.conv_in.") and inside("mid.block_1"):
        return "vae", None
    if names and set(names) <= {"clip_l", "clip_g", "emb_params"}:
        return "embedding", "sdxl" if "clip_g" in names else "sd15"
    return None, None


def files(roots):
    """Every weight file under the folders. Hidden folders, caches and the same folder twice are left out."""
    seen = set()
    for root in roots:
        for place, folders, names in os.walk(root, followlinks=True):
            real = os.path.realpath(place)
            if real in seen:
                folders[:] = []
                continue
            seen.add(real)
            folders[:] = sorted(name for name in folders if not name.startswith(".") and name not in {"caches", "cache"})
            for name in sorted(names):
                file = Path(place, name)
                if file.suffix.lower() in WEIGHTS or name.endswith(".fooocus.patch"):
                    yield file


def same(one, other, known):
    """Whether two files of the same size are copies. They are read completely once, and the answer is remembered."""
    key = " ".join("{0.st_dev}:{0.st_ino}:{0.st_size}:{0.st_mtime_ns}".format(file.stat()) for file in (one, other))
    if key not in known:
        known[key] = filecmp.cmp(one, other, shallow=False)
    return known[key]


def discover(roots):
    """Finds the models once each: several names of one file, or copies with the same name, count as one."""
    kinds = {"checkpoint": [], "lora": [], "vae": [], "embedding": [], "controlnet": []}
    places, expansion, seen, named = {}, None, set(), {}
    known = read(OWN / "copies.json", {})
    for file in files(roots):
        try:
            about = file.stat()
        except OSError:
            continue  # a link to a drive that isn't connected
        parent = file.parent.name.lower()
        if parent in FOLDERS:
            places.setdefault(parent, {}).setdefault(file.parent, 0)
            places[parent][file.parent] += 1
        if parent == "fooocus_expansion" and file.name == "pytorch_model.bin":
            expansion = expansion or file
            continue
        # The older formats can contain programs, which Fooocus would run. So they aren't offered to it.
        kind, family = kind_of(file) if file.suffix.lower() == ".safetensors" else (None, None)
        if kind is None or (about.st_dev, about.st_ino) in seen:
            continue
        seen.add((about.st_dev, about.st_ino))
        twins = named.setdefault((file.name, about.st_size), [])
        if any(same(file, twin, known) for twin in twins):
            continue
        twins.append(file)
        kinds[kind].append({"name": file.name, "path": str(file), "bytes": about.st_size, "family": family})
    write(OWN / "copies.json", known)
    return kinds, places, expansion


def empty_places(roots):
    """Folders such as controlnet/ that exist but are still empty. A download belongs there, and not in Fooocus/."""
    for root in roots:
        for place, folders, _ in os.walk(root):
            folders[:] = sorted(name for name in folders if not name.startswith(".") and name not in {"caches", "cache"})
            if len(Path(place).relative_to(root).parts) >= 3:
                folders[:] = []
            for name in folders:
                if name in FOLDERS:
                    yield name, Path(place, name)


def link_all(folder, found):
    """Makes the folder hold one link for each file. Real files in it, such as Fooocus' own downloads, stay."""
    folder.mkdir(parents=True, exist_ok=True)
    wanted = {}
    for each in found:
        name, stem, suffix = each["name"], Path(each["name"]).stem, Path(each["name"]).suffix
        if name in wanted:  # other content under the same name
            name = f"{stem} ({Path(each['path']).parent.name}){suffix}"
        if name in wanted:
            name = f"{stem} ({hashlib.sha256(each['path'].encode()).hexdigest()[:6]}){suffix}"
        wanted[name] = each["path"]
        each["name"] = name
    for entry in folder.iterdir():
        if entry.is_symlink() and wanted.get(entry.name) != os.readlink(entry):
            entry.unlink()
    for name, target in wanted.items():
        if not os.path.lexists(folder / name):
            (folder / name).symlink_to(target)


def configure():
    """Looks for models and writes Fooocus' own config.txt. Settings that aren't about folders are kept."""
    wanted = settings()
    roots = [root for root in wanted["roots"] if root.is_dir()]
    missing = [str(root) for root in wanted["roots"] if not root.is_dir()]
    kinds, places, expansion = discover(roots)
    for kind, found in kinds.items():
        found.sort(key=lambda each: (each["family"] != "sdxl", each["name"].lower()))
        if kind != "controlnet":
            link_all(LIBRARY / kind, found)

    config = read(APP / "config.txt")
    if config is None:
        if (APP / "config.txt").exists():
            raise Problem("Fooocus/config.txt isn't valid JSON. Repair it, or move it away so that a new one is made.")
        config = {}
    config.update(path_checkpoints=[str(LIBRARY / "checkpoint")], path_loras=[str(LIBRARY / "lora")],
                  path_vae=str(LIBRARY / "vae"), path_embeddings=str(LIBRARY / "embedding"))
    for name, place in empty_places(roots):
        places.setdefault(name, {}).setdefault(place, 0)
    for name, key in FOLDERS.items():
        choices = [place for place in places.get(name, {}) if os.access(place, os.W_OK)]
        config[key] = str(max(choices, key=lambda place: places[name][place]) if choices else APP / "models" / name)
    config["path_fooocus_expansion"] = str(APP / "models/prompt_expansion/fooocus_expansion")
    config.setdefault("path_outputs", str(APP / "outputs"))

    weights = APP / "models/prompt_expansion/fooocus_expansion/pytorch_model.bin"
    if weights.is_symlink() and not weights.exists():
        weights.unlink()
    if expansion and not os.path.lexists(weights):
        weights.symlink_to(expansion)

    # Without this, Fooocus would start with a model that isn't here.
    here = [entry.name for entry in (LIBRARY / "checkpoint").iterdir() if entry.exists()]
    usable = [each["name"] for each in kinds["checkpoint"] if each["family"] == "sdxl"] or [name for name in here if name not in {each["name"] for each in kinds["checkpoint"]}]
    if config.get("default_model") not in here:
        preset = read(APP / "presets/default.json", {})
        liked = [preset.get("default_model"), *preset.get("previous_default_models", [])]
        choice = next((name for name in liked if name in usable), usable[0] if usable else None)
        config.pop("default_model", None)
        if choice:
            config["default_model"] = choice
    write(APP / "config.txt", config)
    small = lambda found: [{"name": each["name"], "family": each["family"], "bytes": each["bytes"]} for each in found]
    result = {"roots": [str(root) for root in roots], "missing": missing, "usable": len(usable), "default": config.get("default_model"),
              "expansion": weights.exists(), "helpers": {name: config[key] for name, key in FOLDERS.items()}, **{kind: small(found) for kind, found in kinds.items()}}
    write(OWN / "models.json", result)
    return result


# ---------- The running program ----------
def born(pid):
    """When a process started, which tells it from a later one with the same number. None if it is gone."""
    try:
        state, *rest = Path(f"/proc/{pid}/stat").read_text().rpartition(")")[2].split()
    except (OSError, ValueError):
        return None
    return None if state in "ZX" else rest[18]


def alive(run):
    return bool(run) and run["born"] is not None and born(run["pid"]) == run["born"]


def answers(port):
    link = http.client.HTTPConnection(HOST, port, timeout=2)
    try:
        link.request("GET", "/config")
        return link.getresponse().status < 500
    except (OSError, http.client.HTTPException):
        return False
    finally:
        link.close()


REASONS = [
    (r"CUDA out of memory|OutOfMemoryError", "The graphics card has too little free memory. Close what else uses it, and start again."),
    (r"Found no NVIDIA driver|Torch not compiled with CUDA|No CUDA GPUs are available|CUDA driver version is insufficient", "PyTorch can't use the NVIDIA card. Run ./fooocus.sh check."),
    (r"Cannot find empty port|[Aa]ddress already in use", "The port was taken by another program. Start it again."),
    (r"ModuleNotFoundError|ImportError", "A Python package is missing. Run ./fooocus.sh install."),
    (r"No space left on device", "The disk is full."),
    (r"URLError|HTTPError|ConnectionError|Temporary failure in name resolution", "A small helper file couldn't be downloaded. Check the internet connection."),
]


def why():
    """The reason in the log, without prompts: only known sentences and the last line of an error are passed on."""
    try:
        text = LOG.read_bytes()[-20_000:].decode(errors="replace")
    except OSError:
        return "Fooocus stopped, and there is no log."
    for pattern, reason in REASONS:
        if re.search(pattern, text):
            return reason
    last = re.findall(r"^(\w*(?:Error|Exception)\b.{0,200})", text, re.M)
    return f"Fooocus stopped by itself. {last[-1] if last else 'See ./fooocus.sh logs.'}"


def graphics_card():
    try:
        answer = subprocess.run(["nvidia-smi", "--query-gpu=name,memory.used,memory.total,driver_version", "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=10)
        name, used, total, driver = answer.stdout.strip().splitlines()[0].split(", ")
        return {"name": name, "usedMb": int(used), "totalMb": int(total), "driver": driver}
    except (OSError, subprocess.SubprocessError, IndexError, ValueError):
        return None


def installed():
    return PYTHON.exists() and (APP / "fooocus_env/.complete").exists()


def status():
    run = read(OWN / "run.json")
    state, problem = "stopped", None
    if alive(run):
        state = "running" if answers(run["port"]) else "starting"
        if state == "starting" and run.get("ready"):
            problem = "Fooocus is running, but doesn't answer at the moment."
        elif state == "running" and not run.get("ready"):
            with contextlib.suppress(OSError), alone():
                if read(OWN / "run.json") == run:  # it wasn't restarted in the meantime
                    write(OWN / "run.json", {**run, "ready": True})
    elif run:
        state, problem = "failed", why()
    elif not installed():
        state = "missing"
    here = state in ("running", "starting")
    version = re.search(r"'([^']+)'", (APP / "fooocus_version.py").read_text()) if (APP / "fooocus_version.py").exists() else None
    return {"state": state, "problem": problem, "version": version and version[1],
            "url": f"http://{HOST}:{run['port']}" if here else None, "port": run["port"] if here else None,
            "startedAt": run["at"] if here else None, "gpu": graphics_card(), "models": read(OWN / "models.json")}


def free_port(wanted):
    for port in range(wanted, wanted + PORTS):
        with socket.socket() as probe:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            with contextlib.suppress(OSError):
                probe.bind((HOST, port))
                return port
    raise Problem(f"The ports {wanted} to {wanted + PORTS - 1} are all in use. Choose another OGA_FOOOCUS_PORT in .env.")


def start():
    with alone():
        if alive(read(OWN / "run.json")):
            return
        if not installed():
            raise Problem("Fooocus isn't installed yet. Run ./fooocus.sh install in a terminal. It downloads about 3 GB.")
        memory = re.search(r"MemAvailable:\s+(\d+)", Path("/proc/meminfo").read_text())
        if memory and int(memory[1]) * 1024 < NEEDED_MEMORY:
            raise Problem("Less than 6 GB of this computer's memory (RAM) is free. Close other programs first.")
        wanted, models = settings(), configure()
        if models["missing"]:
            raise Problem(f"This folder isn't there: {models['missing'][0]}. Is its drive connected? OGA_FOOOCUS_MODELS in .env says where models are.")
        if not models["usable"] and not wanted["downloads"]:
            raise Problem("No SDXL model was found. Set OGA_FOOOCUS_MODELS in .env, or OGA_FOOOCUS_DOWNLOADS=1 to let Fooocus download one (about 7 GB).")
        port = free_port(wanted["port"])
        options = ["--port", str(port), "--disable-in-browser", "--disable-analytics"] + ([] if wanted["downloads"] else ["--disable-preset-download"])
        # Keys of other services are none of its business.
        env = {name: value for name, value in os.environ.items() if not re.search(r"KEY|TOKEN|SECRET|PASSWORD|^(GRADIO_|PYTHON|path_|default_)", name)}
        env.update(PYTHONNOUSERSITE="1", PYTHONUNBUFFERED="1", PYTHONPATH=str(ROOT / "scripts/fooocus/python"), GRADIO_ANALYTICS_ENABLED="False", TORCH_CUDNN_V8_API_LRU_CACHE_LIMIT="1", OGA_CARD=str(card_locks()))
        with contextlib.suppress(OSError):
            LOG.replace(f"{LOG}.1")
        with open(os.open(LOG, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600), "ab") as log:
            child = subprocess.Popen([str(PYTHON), "launch.py", *options], cwd=APP, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)
        with contextlib.suppress(OSError):  # if memory runs out, this ends before the desktop does
            Path(f"/proc/{child.pid}/oom_score_adj").write_text("500")
        write(OWN / "run.json", {"pid": child.pid, "born": born(child.pid), "port": port, "at": int(time.time() * 1000)})


def stop():
    with alone():
        run = read(OWN / "run.json")
        if alive(run):
            os.killpg(run["pid"], signal.SIGTERM)  # it leads its own group, see start_new_session
            for _ in range(100):
                if not alive(run):
                    break
                time.sleep(0.1)
            else:
                with contextlib.suppress(ProcessLookupError):
                    os.killpg(run["pid"], signal.SIGKILL)
                time.sleep(0.5)
        (OWN / "run.json").unlink(missing_ok=True)


def restart():
    with alone():
        stop()
        start()


def look():
    if not APP.is_dir():
        raise Problem("The folder Fooocus/ is missing.")
    with alone():
        configure()


# ---------- For the studio ----------
ACTIONS = {"start": start, "stop": stop, "restart": restart, "models": look}


def perform(action):
    """(HTTP status, answer)"""
    try:
        if action != "status":
            ACTIONS[action]()
        return 200, status()
    except Problem as problem:
        return 409, {"error": str(problem)}
    except OSError as problem:
        return 500, {"error": f"{problem.strerror or type(problem).__name__}: {problem.filename or 'Fooocus'}"}


# Holds the card until the studio closes the connection. Only this says that it is lent, so that is never said in vain.
# The answer has no length, so that it, and with it the connection, doesn't end.
HOLD = r"import socket, sys; studio = socket.socket(fileno=int(sys.argv[1])); studio.sendall(b'HTTP/1.0 200 OK\r\n\r\n'); studio.recv(1)"


class Answer(BaseHTTPRequestHandler):
    def handle_request(self):
        action = self.path.removeprefix("/")
        if (self.command, action) == ("POST", "card"):
            return self.lend()
        if (self.command, action) != ("GET", "status") and not (self.command == "POST" and action in ACTIONS):
            code, answer = 404, {"error": "This isn't offered."}
        else:
            code, answer = perform(action)
        self.say(code, answer)

    def say(self, code, answer):
        body = json.dumps(answer).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def lend(self):
        """The studio has the card for as long as it keeps this connection open."""
        card = borrow(self.connection)
        if card is None:
            return
        with card:
            # A program of its own holds both, so the studio keeps the card when this one ends, as in an update.
            keep = [self.connection.fileno(), card.fileno()]
            try:
                holder = subprocess.Popen([sys.executable, "-I", "-c", HOLD, str(keep[0])], pass_fds=keep, start_new_session=True,
                                          stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except OSError as problem:
                return self.say(409, {"error": f"The card can't be lent now: {problem.strerror}."})  # the studio asks again
            holder.wait()

    do_GET = do_POST = handle_request

    def address_string(self):
        return "studio"

    def log_message(self, *_):
        pass


class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True
    request_queue_size = 128  # with the usual 5, requests that come together are refused


def serve(file):
    with contextlib.suppress(FileNotFoundError):
        os.unlink(file)
    os.umask(0o177)
    server = Server(file, Answer)
    os.umask(0o022)
    server.serve_forever()


# ---------- For the terminal ----------
def show(now):
    print({"running": f"Fooocus {now['version']} is running: {now['url']}", "starting": "Fooocus is starting.", "stopped": "Fooocus is stopped. Start it with: ./fooocus.sh start",
           "missing": "Fooocus isn't installed. Install it with: ./fooocus.sh install", "failed": "Fooocus isn't running."}[now["state"]])
    if now["problem"]:
        print("Problem:   ", now["problem"])
    gpu = now["gpu"]
    print("Card:      ", f"{gpu['name']}, {gpu['usedMb']} of {gpu['totalMb']} MiB used, driver {gpu['driver']}" if gpu else "no NVIDIA card was found")
    found = now["models"]
    if found:
        sizes = lambda kind: sum(each["bytes"] for each in found[kind]) / 1e9
        print("Models:    ", ", ".join(f"{len(found[kind])} {name}" for kind, name in (("checkpoint", "checkpoints"), ("lora", "LoRAs"), ("vae", "VAE"), ("embedding", "embeddings"), ("controlnet", "ControlNet"))), f"({sizes('checkpoint') + sizes('lora'):.0f} GB, linked and not copied)")
        print("From:      ", ", ".join(found["roots"]) or "nowhere")
        print("Default:   ", found["default"] or "none")


def wait():
    last = time.time() + START_SECONDS
    while time.time() < last:
        now = status()
        if now["state"] != "starting":
            return now
        time.sleep(1)
    raise Problem("Fooocus hasn't answered for four minutes. See ./fooocus.sh logs.")


def models():
    look()
    found = read(OWN / "models.json")
    for kind, title in (("checkpoint", "Checkpoints"), ("lora", "LoRAs"), ("vae", "VAE"), ("embedding", "Embeddings"), ("controlnet", "ControlNet")):
        print(f"{title}: {len(found[kind])}")
        for each in found[kind]:
            print(f"  {each['bytes'] / 1e9:6.2f} GB  {each['family'] or '':<5} {each['name']}")
    print("Prompt expansion:", "ready" if found["expansion"] else "downloaded at the first start (350 MB)")
    print("Folders for Fooocus' own helpers:")
    for name, place in found["helpers"].items():
        print(f"  {name:<15} {place}")
    for place in found["missing"]:
        print("Not there:", place)


def check():
    """Tries everything that a start needs."""
    failed = 0

    def say(good, text):
        nonlocal failed
        failed += not good
        print("[OK]" if good else "[NO]", text)

    say((APP / "launch.py").exists(), "Source code in Fooocus/")
    say(installed(), "Python environment" + ("" if installed() else ": run ./fooocus.sh install"))
    if installed():
        run = lambda code: subprocess.run([str(PYTHON), "-c", code], cwd=APP, capture_output=True, text=True, env={**os.environ, "PYTHONNOUSERSITE": "1"})
        answer = run("import sys, bz2, ctypes, lzma, sqlite3, ssl, zlib; print(sys.version.split()[0])")
        say(answer.returncode == 0, f"Python {answer.stdout.strip() or answer.stderr.strip()[-200:]} with all its modules")
        answer = run("import sys; from modules.launch_util import requirements_met; sys.exit(not requirements_met('requirements_versions.txt'))")
        say(answer.returncode == 0, "Packages have the versions that Fooocus asks for" + ("" if answer.returncode == 0 else f": {answer.stdout.strip()[-200:]}"))
        answer = run("import torch, torchvision, cv2, gradio, onnxruntime, transformers, pytorch_lightning; assert torch.cuda.is_available(), 'CUDA is not available'; x = torch.rand(2048, 2048, device='cuda'); assert (x @ x).isfinite().all(); print('PyTorch', torch.__version__, 'calculates on', torch.cuda.get_device_name(0), 'with CUDA', torch.version.cuda)")
        say(answer.returncode == 0, answer.stdout.strip() or "PyTorch can't use the card: " + (answer.stderr.strip().splitlines() or ["?"])[-1])
    gpu = graphics_card()
    say(gpu is not None, f"{gpu['name']}, driver {gpu['driver']}, {gpu['totalMb'] - gpu['usedMb']} MiB free" if gpu else "No answer from nvidia-smi. Is NVIDIA's driver installed?")
    look()
    found = read(OWN / "models.json")
    for place in found["missing"]:
        say(False, f"Model folder {place} isn't there")
    say(found["usable"] > 0, f"{found['usable']} SDXL models, {len(found['lora'])} LoRAs")
    now = status()
    if now["state"] in ("running", "starting"):
        say(now["state"] == "running", f"Fooocus at {now['url']}")
    else:
        wanted = settings()["port"]
        port = free_port(wanted)
        say(True, f"Port {port} is free" + ("" if port == wanted else f" ({wanted} is in use)"))
    if failed:
        raise Problem(f"{failed} problems found. FOOOCUS.md explains them.")


def container():
    """What `docker run` needs so that Fooocus' own image uses the same models, one option in each line."""
    look()
    found, config, port = read(OWN / "models.json"), read(APP / "config.txt"), free_port(settings()["port"])
    if not found["usable"]:
        raise Problem("No SDXL model was found. Set OGA_FOOOCUS_MODELS in .env.")
    expansion = APP / "models/prompt_expansion/fooocus_expansion"
    options = [f"--publish={HOST}:{port}:7865"]
    # The same paths inside as outside, because the library is made of links. Models can only be read there.
    mounted = [*found["roots"], str(LIBRARY)]
    options += [f"--mount=type=bind,source={place},target={place},readonly" for place in mounted]
    options += [f"--mount=type=bind,source={card_locks()},target={CARD},readonly", f"--env=OGA_CARD={CARD}"]
    for name, key in FOLDERS.items():  # what Fooocus downloads for itself
        Path(config[key]).mkdir(parents=True, exist_ok=True)
        options += [f"--mount=type=bind,source={config[key]},target={config[key]}", f"--env={key}={config[key]}"]
    options += [f"--mount=type=bind,source={expansion},target={expansion}"]  # it is downloaded there if it is missing
    options += [f"--env=path_{name}={LIBRARY / kind}" for name, kind in (("checkpoints", "checkpoint"), ("loras", "lora"), ("vae", "vae"), ("embeddings", "embedding"))]
    options += [f"--env=path_fooocus_expansion={expansion}", f"--env=default_model={config['default_model']}"]
    print(*options, sep="\n")


def main(arguments):
    command = arguments[0] if arguments else "status"
    if command == "serve" and len(arguments) == 2:
        return serve(arguments[1])
    if command == "json" and len(arguments) == 2 and (arguments[1] in ACTIONS or arguments[1] == "status"):
        code, answer = perform(arguments[1])  # for the studio without Docker
        print(json.dumps({"code": code, "answer": answer}))
        return 0
    if command == "card":  # the same as Answer.lend, until the input ends
        card = borrow(sys.stdin)
        if card:
            print(json.dumps({"held": True}), flush=True)
            sys.stdin.read()
        return 0
    if command in ("start", "restart"):
        ACTIONS[command]()
        print("Starting Fooocus…", flush=True)
        now = wait()
        show(now)
        return 0 if now["state"] == "running" else 1
    if command == "stop":
        stop()
        print("Fooocus is stopped. Your pictures are kept in Fooocus/outputs.")
    elif command == "status":
        now = status()
        show(now)
        return 0 if now["state"] == "running" else 1
    elif command == "models":
        models()
    elif command == "container":
        container()
    elif command == "check":
        check()
    elif command == "url":
        now = status()
        if now["state"] != "running":
            raise Problem("Fooocus isn't running.")
        print(now["url"])
    else:
        raise Problem(f"Unknown command: {command}")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except Problem as problem:
        sys.exit(f"[NO] {problem}")
