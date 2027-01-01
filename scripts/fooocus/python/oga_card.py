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
# After a picture Fooocus keeps the card with its models, which makes the next one faster. It gives up both after some
# seconds, or as soon as somebody waits. Before the first of these, Fooocus is still loading something.
KEEP, IDLE = 2, 30
STUDIO = "Waiting for the graphics card: the studio is using it. This starts by itself afterwards."
MODELS = "ldm_patched.modules.model_management"


def memory():
    """What Fooocus could use on the card, with what it has already, and all there is. None without a card."""
    torch = sys.modules.get("torch")
    if torch is None or not torch.cuda.is_available():
        return None
    free, total = torch.cuda.mem_get_info()
    return free + torch.cuda.memory_reserved(), total


def short():
    """What to say while other programs leave too little memory, or None."""
    found = memory()
    if not found or found[0] >= min(NEEDED, found[1] * 0.6):
        return None
    return f"Waiting for graphics memory: {found[0] / 1e9:.1f} GB are free, and about {min(NEEDED, found[1] * 0.6) / 1e9:.1f} GB are needed. Another program is using the rest."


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

    def __init__(self, tasks, card, turn):
        super().__init__(tasks)
        self.card, self.turn = card, turn
        self.working, self.loaded = False, True  # Fooocus loads a part at its start, see Finder
        self.ended, self.next, self.asked = time.monotonic(), 0, 0
        self.said, self.others = None, False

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
        if self.card.open and self.wanted(now):
            if now - self.ended <= KEEP:
                return 0
            self.rest()
        if not waiting:
            self.turn.give()
            if (self.loaded or self.card.open) and now - self.ended > IDLE:
                self.rest()
            return 0
        task = self[0]
        if self.stopped(task):
            self.turn.give()
            return 0
        task.last_stop = False  # there is nothing to skip yet
        if now < self.next:
            return 0
        self.next = now + LOOK
        if not self.card.open and not (self.turn.take() and self.card.take()):
            return self.wait(task, STUDIO)
        self.turn.give()
        text = short()
        if text:
            self.rest()
            self.next = now + LOOK_MEMORY
            return self.wait(task, text)
        return waiting

    def stopped(self, task):
        if task.last_stop != "stop":
            return False
        super().pop(0)
        self.said = None
        task.yields.append(["finish", task.results])
        return True

    def starting(self, text):
        """While Fooocus still waits to load its models. Its worker doesn't ask for anything yet."""
        if super().__len__() and not self.stopped(self[0]):
            self.wait(self[0], text)

    def wanted(self, now):
        """Whether the studio waits. It is looked up a few times a second, and the answer holds until the card is given."""
        if now >= self.asked:
            self.asked = now + LOOK
            self.others = not self.turn.take()
            self.turn.give()
        return self.others

    def rest(self):
        self.loaded = self.others = False
        try:
            unload()
        finally:
            self.card.give()

    def wait(self, task, text):
        if text != self.said:
            self.said = text
            task.yields.append(["preview", (1, text, None)])
        return 0


class Finder:
    """Puts the list in place as soon as Fooocus has loaded its worker. That worker first loads a part of the models to
    the card, when it imports the pipeline. So it waits for the card there too, and then has it like after a picture."""

    def __init__(self, folder):
        self.card, self.turn = (Lock(os.path.join(folder, name)) for name in ("card", "turn"))
        self.busy = False

    def find_spec(self, name, path=None, target=None):
        around = {"modules.async_worker": self.worker, "modules.default_pipeline": self.pipeline}.get(name)
        if around is None or self.busy:
            return None
        self.busy = True  # only to ask the usual finders
        try:
            spec = importlib.util.find_spec(name)
        finally:
            self.busy = False
        run = spec.loader.exec_module
        spec.loader.exec_module = lambda module: around(run, module)
        return spec

    def short(self):
        try:
            import torch  # Fooocus needs it next
            return short()
        except Exception as problem:  # without a card, for example
            print(f"[Studio] The graphics memory can't be read: {problem}", flush=True)
            return None

    def worker(self, run, module):
        run(module)
        module.async_tasks = Tasks(module.async_tasks, self.card, self.turn)

    def pipeline(self, run, module):
        said = None
        while True:
            text = STUDIO
            if self.turn.take() and self.card.take():
                self.turn.give()
                text = self.short()
                if not text:
                    break
                self.card.give()  # nobody else has to wait for that
            if said is None or said.split(":")[0] != text.split(":")[0]:
                print(f"[Studio] {text}", flush=True)
                said = text
            tasks = getattr(sys.modules.get("modules.async_worker"), "async_tasks", None)
            if isinstance(tasks, Tasks):
                tasks.starting(text)
            time.sleep(LOOK if text is STUDIO else LOOK_MEMORY)
        try:
            run(module)
        except BaseException:  # the worker ends with it, and would never give the card back
            try:
                unload()
            finally:
                self.card.give()
            raise


def install(folder):
    with contextlib.suppress(OSError):
        for name in ("card", "turn"):
            open(os.path.join(folder, name)).close()
        sys.meta_path.insert(0, Finder(folder))
