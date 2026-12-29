"""Starts a sd-scripts trainer, but only on an NVIDIA card. Training on the processor would take weeks, so it never falls back."""
import runpy
import sys
from pathlib import Path

import torch

if not torch.cuda.is_available():
    sys.exit("AZULEJO: PyTorch can't use the NVIDIA card, so nothing was trained.")
free, total = torch.cuda.mem_get_info(0)
print(f"AZULEJO: training on {torch.cuda.get_device_name(0)}, {free >> 20} of {total >> 20} MiB free, bf16 {torch.cuda.is_bf16_supported()}", flush=True)
script = Path(sys.argv[1])
sys.path.insert(0, str(script.parent))
sys.argv = sys.argv[1:]
runpy.run_path(str(script), run_name="__main__")
