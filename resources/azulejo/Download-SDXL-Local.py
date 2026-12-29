"""Embedded SDXL helper for Open Generative AI on Ubuntu. Private JSON-lines protocol.

The Studio backend owns approval, the queue, compatibility checks and registration.
This worker accepts one fixed public checkpoint. No interactive or terminal UI.
"""
import ctypes
import fcntl
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import signal
import stat
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

# Only tests set this. Otherwise it is the connected drive that the chosen folder is on.
DRIVE = None
DEFAULT = Path.home() / "Open-Generative-AI" / "Models"
REPO = "stabilityai/stable-diffusion-xl-base-1.0"
NAME = "sd_xl_base_1.0.safetensors"
# https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/raw/main/sd_xl_base_1.0.safetensors
SIZE = 6938078334
DIGEST = "31e35c80fc4829d14f90153f4c74cd59c90b779f6afe05a74cd6120b893f7e5b"
TEMP = "." + NAME + "." + DIGEST[:12] + ".part"
RESERVE = 1024**3
BLOCK = 4 * 1024**2
READ = os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW
DIR = READ | os.O_DIRECTORY


class Problem(Exception):
    pass


def require(condition, code):
    if not condition:
        raise Problem(code)


def emit(kind, **fields):
    print(json.dumps({"type": kind, **fields}, separators=(",", ":")), flush=True)


def command():
    raw = sys.stdin.buffer.readline(32769)
    require(0 < len(raw) <= 32768 and raw.endswith(b"\n"), "PROTOCOL")
    obj = json.loads(raw)
    require(isinstance(obj, dict), "PROTOCOL")
    return obj


class Progress:
    def __init__(self):
        self.last = 0.0
        self.phase = None

    def __call__(self, phase, count):
        now = time.monotonic()
        if phase != self.phase or count == SIZE or now - self.last >= 0.12:
            self.phase, self.last = phase, now
            emit("progress", phase=phase, bytes=count, total=SIZE)


def absolute(value):
    require(isinstance(value, str) and value.startswith("/") and "\x00" not in value,
            "INVALID_PATH")
    p = Path(value)
    require(p.anchor == "/" and p != Path("/") and ".." not in p.parts, "INVALID_PATH")
    return p


def drive_of(folder):
    """What has to be connected for this folder, or None when it is on the system's own disk."""
    if DRIVE is not None:
        return DRIVE if folder == DRIVE or DRIVE in folder.parents else None
    if folder.parts[1] != "media":
        return None
    for count in range(3, len(folder.parts) + 1):
        if os.path.ismount(Path(*folder.parts[:count])):
            return Path(*folder.parts[:count])
    raise Problem("DRIVE_UNAVAILABLE")


def check_folder(folder):
    require(all(x.casefold() not in ("lora", "loras") for x in folder.parts), "LORA_DIRECTORY")
    drive = drive_of(folder)
    require(drive is None or os.path.ismount(drive), "DRIVE_UNAVAILABLE")


def open_folder(folder, create=False):
    """Walk relative to held directory descriptors. Never follow symlinks."""
    check_folder(folder)
    drive = drive_of(folder)
    above = len((drive or Path.home()).parts) - 1  # never created here
    mount = drive.stat() if drive else None
    fd = os.open("/", DIR)
    try:
        for i, part in enumerate(folder.parts[1:], 1):
            try:
                child = os.open(part, DIR, dir_fd=fd)
            except FileNotFoundError:
                # The default may have two missing levels below the mount point.
                if folder != DEFAULT or i <= above:
                    raise Problem("DIRECTORY_UNAVAILABLE")
                check_folder(folder)
                if not create:
                    return fd, False
                try:
                    os.mkdir(part, 0o755, dir_fd=fd)
                except FileExistsError:
                    pass
                child = os.open(part, DIR, dir_fd=fd)
            os.close(fd)
            fd = child
            if drive and i == above:
                check_folder(folder)
                require(os.path.samestat(mount, os.fstat(fd)) and
                        os.path.samestat(drive.stat(), os.fstat(fd)), "DRIVE_CHANGED")
        return fd, True
    except BaseException:
        os.close(fd)
        raise


def free_bytes(fd):
    usage = os.fstatvfs(fd)
    return usage.f_bavail * usage.f_frsize


def entry(fd, name):
    try:
        return os.stat(name, dir_fd=fd, follow_symlinks=False)
    except FileNotFoundError:
        return None


def stamp(info):
    return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def verify(handle, progress):
    before = os.fstat(handle.fileno())
    if not stat.S_ISREG(before.st_mode) or before.st_size != SIZE:
        return False
    digest = hashlib.sha256()
    handle.seek(0)
    progress("checking", 0)
    for block in iter(lambda: handle.read(BLOCK), b""):
        digest.update(block)
        progress("checking", handle.tell())
    require(stamp(before) == stamp(os.fstat(handle.fileno())), "FILE_CHANGED")
    return digest.hexdigest() == DIGEST


def match(fd, progress):
    # Avoid hashing files of a different size. Studio also checks its registry.
    names = [NAME] if entry(fd, NAME) else []
    names.extend(sorted(n for n in os.listdir(fd) if n != NAME and not n.startswith(".")
                        and n.lower().endswith(".safetensors")))
    for name in names:
        st = entry(fd, name)
        if st and stat.S_ISREG(st.st_mode) and st.st_size == SIZE:
            with os.fdopen(os.open(name, READ, dir_fd=fd), "rb") as model:
                if verify(model, progress):
                    return name, stamp(os.fstat(model.fileno()))
        if name == NAME:
            raise Problem("DESTINATION_CONFLICT")
    return None, None


def partial_size(st):
    if st is None:
        return 0
    require(stat.S_ISREG(st.st_mode) and st.st_nlink == 1 and
            st.st_uid == os.getuid() and st.st_size <= SIZE, "UNSAFE_PARTIAL")
    return st.st_size


class HubRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        dest = urllib.parse.urlsplit(newurl)
        host = dest.hostname or ""
        require(dest.scheme == "https" and dest.username is None and dest.password is None
                and dest.port in (None, 443) and any(host == h or host.endswith("." + h)
                for h in ("huggingface.co", "hf.co")), "UNTRUSTED_REDIRECT")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def remote(revision, offset):
    require(re.fullmatch(r"main|[0-9a-f]{40}", revision), "INVALID_REVISION")
    url = f"https://huggingface.co/{REPO}/resolve/{revision}/{NAME}"
    headers = {"Accept-Encoding": "identity", "User-Agent": "Open-Generative-AI-SDXL/1"}
    if offset:
        headers["Range"] = f"bytes={offset}-"
    r = urllib.request.build_opener(HubRedirects()).open(
        urllib.request.Request(url, headers=headers), timeout=60)
    try:
        if offset:
            require(r.status == 206 and r.headers.get("Content-Range") ==
                    f"bytes {offset}-{SIZE-1}/{SIZE}", "RANGE_MISMATCH")
        else:
            require(r.status == 200, "HTTP_RESPONSE")
        require(r.headers.get("Content-Length") in (None, str(SIZE - offset)), "SIZE_MISMATCH")
        require(r.headers.get("Content-Encoding", "identity") == "identity", "HTTP_RESPONSE")
        require(r.headers.get_content_type() not in
                ("text/html", "application/json", "text/plain"), "HTTP_RESPONSE")
        return r
    except BaseException:
        r.close()
        raise


def rename_exclusive(fd, source, target):
    libc = ctypes.CDLL(None, use_errno=True)
    require(hasattr(libc, "renameat2"), "ATOMIC_RENAME_UNAVAILABLE")
    fn = libc.renameat2
    fn.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    fn.restype = ctypes.c_int
    if fn(fd, os.fsencode(source), fd, os.fsencode(target), 1):
        err = ctypes.get_errno()
        raise OSError(err, os.strerror(err))


def still_here(fd, folder, name, reference):
    check_folder(folder)
    require(os.path.samestat(os.fstat(fd), folder.stat()), "DRIVE_CHANGED")
    current = entry(fd, name)
    require(current is not None and stamp(current) == reference, "FILE_CHANGED")


def transfer(fd, folder, source, revision, progress):
    # The digest and total length identify the resumable bytes across restarts.
    descriptor = os.open(TEMP, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK,
                         0o600, dir_fd=fd)
    with os.fdopen(descriptor, "r+b") as output:
        fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
        pos = partial_size(os.fstat(descriptor))
        output.seek(pos)
        require(free_bytes(fd) >= SIZE-pos+RESERVE, "DISK_SPACE")
        if pos < SIZE:
            if source:
                source.seek(pos)
            incoming = source if source else remote(revision, pos)
            phase = "copying" if source else "downloading"
            progress(phase, pos)
            try:
                while pos < SIZE:
                    data = incoming.read(min(BLOCK, SIZE-pos))
                    require(data, "INTERRUPTED")
                    require(free_bytes(fd) >= RESERVE + len(data), "DISK_SPACE")
                    output.write(data)
                    pos += len(data)
                    progress(phase, pos)
                require(not incoming.read(1), "SIZE_MISMATCH")
            finally:
                if not source:
                    incoming.close()
        output.flush()
        os.fsync(descriptor)
        good = verify(output, progress)
        identity = stamp(os.fstat(descriptor))
        still_here(fd, folder, TEMP, identity)
        if not good:
            # Keep the mismatched data outside the model index. Retry starts fresh.
            rename_exclusive(fd, TEMP, TEMP + ".invalid-" + str(time.time_ns()))
            raise Problem("HASH_MISMATCH")
        emit("prepared", name=TEMP, reused=False)
        require(command() == {"action":"publish"}, "VALIDATION_DECLINED")
        still_here(fd, folder, TEMP, identity)
        rename_exclusive(fd, TEMP, NAME)
        os.fsync(fd)
        emit("done", name=NAME, reused=False)


def run(job):
    require(set(job) <= {"action", "folder", "source", "revision"}, "PROTOCOL")
    require(job.get("action") in ("review", "install"), "PROTOCOL")
    review = job["action"] == "review"
    revision = job.get("revision")
    require(isinstance(revision,str) and re.fullmatch(r"main|[a-f0-9]{40}",revision),
            "INVALID_REVISION")
    folder = absolute(job.get("folder"))
    local = absolute(job["source"]) if job.get("source") is not None else None
    if local:
        require(local.suffix.casefold()==".safetensors", "INVALID_SOURCE")
    fd, exists = open_folder(folder, create=not review)
    source = None
    try:
        if not review:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        progress = Progress()
        name, identity = match(fd, progress) if exists else (None, None)
        if name is None and local:
            source = os.fdopen(os.open(local, READ), "rb")
            require(verify(source, progress), "INVALID_SOURCE")
        if review:
            partial = partial_size(entry(fd, TEMP)) if exists and not name else 0
            emit("review", existing=name, partialBytes=partial, freeBytes=free_bytes(fd),
                 requiredBytes=0 if name else SIZE - partial + RESERVE)
            return
        if name:
            still_here(fd, folder, name, identity)
            emit("prepared", name=name, reused=True)
            require(command() == {"action":"publish"}, "VALIDATION_DECLINED")
            still_here(fd, folder, name, identity)
            emit("done", name=name, reused=True)
            return
        transfer(fd, folder, source, revision, progress)
    finally:
        if source:
            source.close()
        os.close(fd)


def main():
    try:
        require(os.geteuid() != 0, "REGULAR_USER_REQUIRED")
        # Ubuntu terminates a transfer when its parent application exits.
        parent = os.getppid()
        libc = ctypes.CDLL(None, use_errno=True)
        require(parent != 1 and libc.prctl(1, signal.SIGTERM, 0, 0, 0)==0
                and os.getppid()==parent, "PARENT_UNAVAILABLE")
        run(command())
        return 0
    except Problem as exc:
        code = str(exc)
    except urllib.error.HTTPError as exc:
        code = "ACCESS_DENIED" if exc.code in (401,403) else "HTTP_RESPONSE"
    except (urllib.error.URLError, http.client.HTTPException, TimeoutError, ConnectionError):
        code = "NETWORK"
    except BlockingIOError:
        code = "BUSY"
    except FileExistsError:
        code = "DESTINATION_CONFLICT"
    except PermissionError:
        code = "PERMISSION"
    except OSError:
        code = "FILE_IO"
    except (ValueError,TypeError,RecursionError):
        code = "PROTOCOL"
    emit("error",code=code)
    return 1


if __name__ == "__main__":
    sys.exit(main())
