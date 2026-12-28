"""Lets the studio's container ask the vision model in Ollama on this computer, and nothing else.

Ollama only answers programs on this computer itself, and a container isn't one of them. Instead of opening Ollama to
the network, this passes on five kinds of questions from a socket file that only this account can use. Models that
Ollama would hand to another computer are refused, so pictures stay here. run.sh starts and stops it."""
import http.client
import json
import os
import re
import socketserver
import sys
from http.server import BaseHTTPRequestHandler

ALLOWED = {("GET", "/api/tags"), ("GET", "/api/ps"), ("GET", "/api/version"), ("POST", "/api/show"), ("POST", "/api/chat")}
LIMIT = 40_000_000
OLLAMA = ("127.0.0.1", int(os.environ.get("AZULEJO_OLLAMA_PORT", "11434")))


def ask(method, path, body=None, patience=20 * 60):
    link = http.client.HTTPConnection(*OLLAMA, timeout=patience)
    link.request(method, path, body, {"Content-Type": "application/json"} if body else {})
    return link


def stays_here(model):
    """True for a model whose files are on this computer."""
    if not isinstance(model, str) or re.search(r"[:-]cloud$", model, re.I):
        return False
    link = ask("POST", "/api/show", json.dumps({"model": model}), 20)
    try:
        answer = link.getresponse()
        about = json.loads(answer.read())
        return answer.status == 200 and not about.get("remote_host") and not about.get("remote_model")
    finally:
        link.close()


class Bridge(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def reply(self, status, body):
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(body)
        self.close_connection = True

    def refuse(self, status, why):
        self.reply(status, json.dumps({"error": why}).encode())

    def handle_question(self):
        if (self.command, self.path) not in ALLOWED:
            return self.refuse(403, "This isn't passed on.")
        size = int(self.headers.get("Content-Length") or 0)
        if not 0 <= size <= LIMIT:
            return self.refuse(413, "The question is too large.")
        body = self.rfile.read(size) if size else None
        link = None
        try:
            if self.path == "/api/chat" and not stays_here(json.loads(body or b"{}").get("model")):
                return self.refuse(403, "Only models on this computer may see pictures.")
            link = ask(self.command, self.path, body)
            # When the studio gives up, Ollama has to stop too.
            self.connection.settimeout(0.2)
            answer = self.wait(link)
            if answer is not None:
                self.connection.settimeout(60)
                self.reply(answer.status, answer.read())
        except (OSError, http.client.HTTPException, ValueError):
            try:
                self.refuse(503, "Ollama isn't answering.")
            except OSError:
                pass
        finally:
            if link:
                link.close()

    def wait(self, link):
        import select
        while True:
            ready, _, _ = select.select([link.sock, self.connection], [], [])
            if link.sock in ready:
                return link.getresponse()
            if not self.connection.recv(1):
                self.close_connection = True
                return None

    do_GET = do_POST = do_DELETE = do_PUT = handle_question

    def address_string(self):
        return "studio"

    def log_message(self, *_):
        pass  # questions hold private pictures


class Server(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True


if __name__ == "__main__":
    file = sys.argv[1]
    if os.path.exists(file):
        os.unlink(file)
    os.umask(0o177)
    with Server(file, Bridge) as server:
        server.serve_forever()
