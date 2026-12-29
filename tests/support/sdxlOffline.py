# Appended to a temporary copy of the worker by sdxlWorker.ts. Never shipped.
# The copy knows a small test file and has no network. It reports sizes as if the file were the real one.
from email.message import Message
import io


def network_guard(event, args):
    if event in ("socket.connect", "socket.getaddrinfo"):
        raise RuntimeError("Tests have no network.")


sys.addaudithook(network_guard)
TEST_HOME = Path(__file__).parent.parent.parent
DATA = (TEST_HOME / "bytes").read_bytes()
MODE = (TEST_HOME / "mode").read_text()
assert len(DATA) == SIZE and hashlib.sha256(DATA).hexdigest() == DIGEST
BLOCK = SIZE // 40
RESERVE = 1000
if MODE == "low":
    free_bytes = lambda fd: SIZE - 1

real_emit = emit


def emit(kind, **fields):
    for name in ("bytes", "total", "partialBytes"):
        if name in fields:
            fields[name] = fields[name] * REPORTED // SIZE
    real_emit(kind, **fields)


class Response(io.BytesIO):
    def __init__(self, data, offset):
        super().__init__(data)
        self.headers = Message()
        self.status = 206 if offset and MODE != "ignore-range" else 200
        self.headers["Content-Type"] = "text/html" if MODE == "html" else "application/octet-stream"
        self.headers["Content-Length"] = str(SIZE - offset)
        if offset:
            self.headers["Content-Range"] = f"bytes {offset}-{SIZE-1}/{SIZE}"

    def read(self, n=-1):
        if MODE == "slow":
            time.sleep(0.2)
        return super().read(n)


class OfflineHub:
    def open(self, request, timeout):
        assert re.fullmatch(f"https://huggingface.co/{REPO}/resolve/[0-9a-f]{{40}}/{NAME}", request.full_url)
        assert not request.has_header("Authorization") and not request.has_header("Cookie")
        offset = int(request.get_header("Range", "bytes=0-")[6:-1])
        with (TEST_HOME / "requests").open("a") as log:
            log.write(f"{offset}\n")
        if MODE == "denied":
            raise urllib.error.HTTPError(request.full_url, 401, "restricted", {}, None)
        if MODE == "offline":
            raise urllib.error.URLError("offline")
        data = DATA[offset:]
        if MODE == "interrupt":
            data = data[: SIZE // 4]
        elif MODE == "bad":
            data = bytes([data[0] ^ 1]) + data[1:]
        return Response(data, offset)


urllib.request.build_opener = lambda *args: OfflineHub()
sys.exit(main())
