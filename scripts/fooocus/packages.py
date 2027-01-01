"""Checks that every installed package has what it asks for, like `pip check`.

pip and uv give up on torchsde 0.2.5, which writes `numpy (>=1.19.*)`. That isn't valid, and means >=1.19."""
import re
import sys
from importlib.metadata import PackageNotFoundError, distributions, version

from packaging.requirements import Requirement

problems, checked = [], 0
for package in distributions():
    checked += 1
    for text in package.requires or []:
        need = Requirement(re.sub(r"(>=\s*[\d.]*\d)\.\*", r"\1", text))
        if need.marker and not need.marker.evaluate({"extra": ""}):
            continue
        try:
            have = version(need.name)
        except PackageNotFoundError:
            problems.append(f"{package.name} needs {need.name}, which is missing")
            continue
        if not need.specifier.contains(have, prereleases=True):
            problems.append(f"{package.name} needs {need}, but {have} is installed")
print(f"{checked} packages checked")
sys.exit("\n".join(problems) or None)
