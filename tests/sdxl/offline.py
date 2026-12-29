"""Only appended to a temporary worker copy in the tests. Never ship this file."""
from email.message import Message
import io


def network_guard(event, args):
    if event in ("socket.connect", "socket.getaddrinfo"):
        raise RuntimeError("The test suite prohibits network traffic.")


sys.addaudithook(network_guard)
TEST_HOME = Path(__file__).parent.parent.parent
DATA = (TEST_HOME / "bytes").read_bytes()
MODE = (TEST_HOME / "mode").read_text()
assert len(DATA) == SIZE and hashlib.sha256(DATA).hexdigest() == DIGEST
RESERVE = 12
BLOCK = 128

if MODE == "low":
    free_bytes = lambda fd: SIZE-1


class Response(io.BytesIO):
    def __init__(self, data, offset):
        super().__init__(data)
        self.headers = Message()
        self.status = 206 if offset and MODE != "ignore-range" else 200
        self.headers["Content-Type"] = "text/html" if MODE=="html" else "application/octet-stream"
        self.headers["Content-Length"] = str(SIZE-offset)
        if offset:
            self.headers["Content-Range"] = f"bytes {offset}-{SIZE-1}/{SIZE}"

    def read(self, n=-1):
        if MODE=="slow":
            time.sleep(.025)
        return super().read(n)


class OfflineHub:
    def open(self, request, timeout):
        assert request.full_url == f"https://huggingface.co/{REPO}/resolve/main/{NAME}"
        assert not request.has_header("Authorization")
        assert not request.has_header("Cookie")
        offset = int(request.get_header("Range","bytes=0-")[6:-1])
        with (TEST_HOME / "requests").open("a") as log:
            log.write(f"{offset}\n")
        if MODE == "denied":
            raise urllib.error.HTTPError(request.full_url, 401, "restricted", {}, None)
        data = DATA[offset:]
        if MODE == "interrupt":
            data = data[:256]
        elif MODE == "bad":
            data = bytes([data[0] ^ 1]) + data[1:]
        return Response(data, offset)


urllib.request.build_opener = lambda *args: OfflineHub()
sys.exit(main())
