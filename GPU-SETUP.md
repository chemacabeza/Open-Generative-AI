# Graphics card

## What uses it

| Work | Through | Needs |
|---|---|---|
| Pictures | stable-diffusion.cpp with Vulkan, in the main container | About 2 GB for Stable Diffusion 1.5, and up to 10 GB for SDXL with a LoRA |
| LoRA training | PyTorch 2.8 with CUDA 12.8, in the training container | An NVIDIA card with 12 GB or more is recommended |
| Local video | Wan2GP, with its own Python | Depends on the video model |
| Suggested prompts | Ollama on this computer, optional | Depends on the vision model |

One heavy job runs at a time. The others wait until enough memory is free, and say so.

## Set up an NVIDIA card on Ubuntu

1. The driver must answer: `nvidia-smi`. If it doesn't, install it with Ubuntu's **Additional Drivers**.
2. Install [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html).
3. Describe the card to Docker. Do this again after a driver update if the card isn't found:

   ```bash
   sudo nvidia-ctk cdi generate --output=/etc/cdi/nvidia.yaml
   ```

4. Check it with `./run.sh doctor`, then start with `./run.sh gpu`. That command stops with the exact reason if the card can't be used. Plain `./run.sh` would go on with the processor, and say so.

The container needs no privileged mode, and Docker's own settings don't change. The image has only NVIDIA's Vulkan driver, so built-in graphics can't be used by accident.

## Check that it really works

`./run.sh test` makes real pictures without internet, one of them with a LoRA, and measures time, memory and load. Measured on a laptop with an RTX 4090 (16 GB):

| Picture | Time | Highest memory |
|---|---|---|
| Stable Diffusion 1.5, 512 × 512 | 11 s | 1.9 GB |
| SDXL with one LoRA, 1024 × 1024 | 16 s | 9.8 GB |
| SDXL portrait in Women Studio, 832 × 1216, 30 steps | 20 s | 9.7 GB |
| Two characters with their own LoRAs in the LoRA Mixer, 1216 × 832 | 92 s | 9.8 GB |
| Local editing of that picture | 13 s | |

Times include loading the model.

## Training

`./run.sh training` installs the training service once, about 12 GB. It never uses the processor for training, and never starts by itself. `./run.sh training-status` shows progress, temperature and memory.

## Local video with Wan2GP

There is no video engine in this app. It works with [Wan2GP](https://github.com/deepbeepmeep/Wan2GP), which you install yourself with its own models. Then open **Video Generation**, choose **Wan2GP (your computer)**, and open **Set up Wan2GP**:

- **Without Docker**, or with the desktop app, give the folder where Wan2GP is. The app starts it when it is needed.
- **With Docker**, start Wan2GP as a server on this computer and give its MCP address. Inside the container this computer is called `host.docker.internal`, such as `http://host.docker.internal:7867/mcp`. Fooocus already uses port 7866, so start Wan2GP with another one, such as `--mcp-port 7867`. For Docker to reach it, that server has to listen on Docker's network and not only on `127.0.0.1`. Your firewall decides who else can reach it, so don't open it to the internet. A server at `localhost`, `127.…` or `host.docker.internal` uses this card, so it takes turns with pictures, training and Fooocus.

Addresses without encryption are accepted only in your own network. The app doesn't download video models unless you switch that on. A model whose files are missing is shown as not installed.
