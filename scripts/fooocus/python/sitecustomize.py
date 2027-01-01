"""Python reads this before Fooocus starts. Fooocus turns off the check of HTTPS certificates for its downloads, and
opens some of them in a format that can contain programs. This keeps the check on, without changing Fooocus."""
import http.client
import os
import ssl

_start = http.client.HTTPSConnection.__init__


def _verified(self, *args, context=None, **kwargs):
    _start(self, *args, context=context or ssl.create_default_context(), **kwargs)


http.client.HTTPSConnection.__init__ = _verified

if os.environ.get("OGA_CARD"):  # the folder with the locks
    import oga_card

    oga_card.install(os.environ["OGA_CARD"])
