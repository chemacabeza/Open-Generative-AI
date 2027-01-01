"""Makes one real picture with a Fooocus that is running, through its own page's interface. ./fooocus.sh test runs it."""
import argparse
import json
import sys
import time
from pathlib import Path

from gradio_client import Client

asked = argparse.ArgumentParser(prog="./fooocus.sh test")
asked.add_argument("url")
asked.add_argument("--model", help="file name of a checkpoint, as in ./fooocus.sh models")
asked.add_argument("--lora", help="file name of a LoRA")
asked.add_argument("--weight", type=float, default=0.8)
asked.add_argument("--prompt", default="a small white lighthouse on a rocky coast at sunset, waves, photograph")
asked.add_argument("--seed", default="2027")
asked.add_argument("--outputs", type=Path, help="where this Fooocus saves pictures; otherwise its config.txt says so")
asked = asked.parse_args()

client = Client(asked.url, verbose=False)
parts = {each["id"]: each for each in client.config["components"]}
steps = client.config["dependencies"]
# Generate is the step with the most inputs that only hands over the collected settings. The one after it does the work.
collect = max((at for at, step in enumerate(steps) if step["outputs"] and [parts[each]["type"] for each in step["outputs"]] == ["state"]), key=lambda at: len(steps[at]["inputs"]))
work = next(at for at, step in enumerate(steps) if step.get("trigger_after") == collect)
inputs = [parts[each] for each in steps[collect]["inputs"] if parts[each]["type"] != "state"]
values = [each["props"].get("value") for each in inputs]
labels = [each["props"].get("label") for each in inputs]


def choose(label, name):
    at = labels.index(label)
    choices = [each[0] if isinstance(each, (list, tuple)) else each for each in inputs[at]["props"]["choices"]]
    if name not in choices:
        sys.exit(f"[NO] Fooocus doesn't list {name}.")
    values[at] = name
    return at


values[labels.index("Image Number")] = 1
values[labels.index("Seed")] = asked.seed
values[labels.index("Output Format")] = "png"
values[next(at for at, each in enumerate(inputs) if each["props"].get("elem_id") == "positive_prompt")] = asked.prompt
if asked.model:
    choose("Base Model (SDXL only)", asked.model)
if asked.lora:
    at = choose("LoRA 2", asked.lora)
    values[at - 1], values[at + 1] = True, asked.weight

app = Path(__file__).resolve().parents[2] / "Fooocus"
outputs = asked.outputs or app / json.loads((app / "config.txt").read_text())["path_outputs"]
before = set(outputs.rglob("*.png"))
began = time.time()
client.predict(*values, fn_index=collect)
try:
    client.predict(fn_index=work)
except AttributeError:
    pass  # this old client can't read the gallery in the answer, but the picture is made
new = sorted(set(outputs.rglob("*.png")) - before)
if not new:
    sys.exit("[NO] No picture was made. See ./fooocus.sh logs")
print(f"[OK] Made in {time.time() - began:.0f} s: {new[-1]}")
