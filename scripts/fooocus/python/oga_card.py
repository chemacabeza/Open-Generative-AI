"""Lets Fooocus and the studio take turns on the graphics card, without changing Fooocus.

Fooocus' worker looks at a list for something to do. Here, that list seems empty until the card is free. Whoever uses
the card holds a lock on a file. The system gives it back when a program ends, however it ends. Whoever waits holds a
second lock, `turn`, so that nobody can take the card again and again while another waits."""
import contextlib
import fcntl
import importlib.util
import os
import sys
import time

NEEDED = 8_500_000_000  # the most that pictures with a LoRA used
LOOK, LOOK_MEMORY = 0.25, 2  # seconds between two tries
KEEP, UNLOAD = 2, 30  # seconds after the last picture: the card is given back, and then the memory too
STUDIO = "Waiting for the graphics card: the studio is using it. This starts by itself afterwards."
MODELS = "ldm_patched.modules.model_management"


def memory():
    """What Fooocus could use on the card, with what it has already, and all there is. None without a card."""
    torch = sys.modules.get("torch")
    if torch is None or not torch.cuda.is_available():
        return None
    free, total = torch.cuda.mem_get_info()
    return free + torch.cuda.memory_reserved(), total


def unload():
    models = sys.modules.get(MODELS)
    if models:
        models.unload_all_models()
        models.soft_empty_cache()


class Lock:
    def __init__(self, file):
        self.file, self.open = file, None

    def take(self):
        if self.open is None:
            opened = open(self.file)  # reading is enough, so a container can't change anything here
            try:
                fcntl.flock(opened, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                opened.close()
                return False
            self.open = opened
        return True

    def give(self):
        if self.open is not None:
            self.open.close()
            self.open = None


class Tasks(list):
    """Only Fooocus' worker asks for the length, a hundred times a second and never while it makes a picture."""

    def __init__(self, tasks, folder):
        super().__init__(tasks)
        self.card, self.turn = Lock(os.path.join(folder, "card")), Lock(os.path.join(folder, "turn"))
        self.working = self.loaded = False
        self.ended = self.next = 0
        self.said = None

    def __len__(self):
        try:
            return self.ready()
        except Exception as problem:  # the worker would end, and Fooocus with it
            print(f"[Studio] The graphics card can't be shared: {problem}")
            return super().__len__()

    def pop(self, *at):
        self.working = self.loaded = True
        self.said = None
        return super().pop(*at)

    def ready(self):
        now, waiting = time.monotonic(), super().__len__()
        if self.working:  # it asks again, so the picture is finished
            self.working, self.ended, self.next = False, now, 0
            if waiting:
                self.card.give()  # the studio may be next
        if not waiting:
            self.turn.give()
            if self.card.open and now - self.ended > KEEP:
                self.card.give()
            if self.loaded and now - self.ended > UNLOAD:
                self.loaded = False
                unload()
            return 0
        task = self[0]
        if task.last_stop == "stop":
            super().pop(0)
            self.turn.give()
            self.said = None
            task.yields.append(["finish", task.results])
            return 0
        task.last_stop = False  # there is nothing to skip yet
        if now < self.next:
            return 0
        self.next = now + LOOK
        if not (self.turn.take() and self.card.take()):
            return self.wait(task, STUDIO)
        self.turn.give()
        found = memory()
        if found and found[0] < min(NEEDED, found[1] * 0.6):
            self.card.give()
            self.next = now + LOOK_MEMORY
            return self.wait(task, f"Waiting for graphics memory: {found[0] / 1e9:.1f} GB are free, and about {min(NEEDED, found[1] * 0.6) / 1e9:.1f} GB are needed. Another program is using the rest.")
        return waiting

    def wait(self, task, text):
        if text != self.said:
            self.said = text
            task.yields.append(["preview", (1, text, None)])
        return 0


class Finder:
    """Puts the list in place as soon as Fooocus has loaded its worker."""

    def __init__(self, folder):
        self.folder = folder

    def find_spec(self, name, path=None, target=None):
        if name != "modules.async_worker":
            return None
        sys.meta_path.remove(self)
        spec = importlib.util.find_spec(name)
        run = spec.loader.exec_module

        def load(module):
            run(module)
            module.async_tasks = Tasks(module.async_tasks, self.folder)

        spec.loader.exec_module = load
        return spec


def install(folder):
    with contextlib.suppress(OSError):
        for name in ("card", "turn"):
            open(os.path.join(folder, name)).close()
        sys.meta_path.insert(0, Finder(folder))
