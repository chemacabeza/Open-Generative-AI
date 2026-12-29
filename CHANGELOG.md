# Changelog

## 0.5.0 (on `integration/open-generative-ai`, not released)

- A native Mac app for Apple silicon with Metal, profiles for 8 and 16 GB, an encrypted Remote Mode for the Ubuntu computer, and a migration tool. See [README-macOS.md](README-macOS.md).
- One interface with a sidebar: Dashboard, Image Generation, Image Editing, Video Generation, Audio Generation, the Model Library's views, Generation Queue and History. Each section has its own address.
- 662 MuAPI models from Open Generative AI, each with its own settings: images, editing, video, lip sync, motion control and sound.
- Local editing: change a picture, repaint a part or extend it, with LoRAs.
- LoRA Training Studio: imports your own Civitai or local pictures, checks and captions them, trains SDXL LoRAs on the NVIDIA card, compares each one at four strengths and installs it.
- Civitai images: imports the pictures of your published LoRAs, matches them to your files by SHA-256, and shows them on larger LoRA cards and in a full-size gallery. They work offline, and can become a prompt, a reference picture or a training dataset.
- Local LoRAs show the person’s photograph: LoRAs trained here inherit it, other files are matched by comparing their weights on this computer, and “Choose Cover” asks when it isn’t clear. Cards are portraits in three sizes, with Add to Mix, View Gallery and Change Cover, and “Use this look” takes a photograph’s look to Women Studio.
- LoRA Mixer: “Get more LoRAs” proposes 72 reviewed LoRAs for the five boxes on one screen, with pictures, size, license, trigger words and checksum. One approval installs them into a folder per category. Files from Civitai wait for your key and then start by themselves.
- “Read Again” lets the vision model describe a photograph once more.
- Choosing LoRAs by their pictures: “Add LoRAs…” opens a gallery with covers, compatibility, strengths, favorites, recently used ones and three picture sizes. The form shows the chosen ones with their pictures. The Model Library’s list is now under “Manage LoRAs…”.
- Covers: any published picture or one from this computer, kept through synchronizations, with a way back to the original. Galleries can fill the screen.
- Google Photos: keeps your shared album links with their titles and covers, imports pictures from files, ZIP downloads or Google’s official picker, and uses them as references, LoRA covers or training datasets. Everything stays on this computer.
- A dark appearance, chosen in Settings or taken from the system.
- Batches of up to 4, named presets, prompt help, reference files, and results with several files.
- Women Studio, at `/women-studio`: choose a portrait and press Generate Image. The LoRA, its strength and trigger words, the model, the prompt and all settings are filled in. With 18 styles, clothes, places, random looks, favorites and settings remembered for each woman, and new ones from a LoRA here, a file or Civitai.
- Prompt Gallery, inside Women Studio: your published photographs with a prompt for each. Original Civitai prompts stay as they are; for the others, a vision model in Ollama on this computer writes a suggested one, marked as such. “Use This Look” takes everything over to any woman, and shows the reference beside the result. With 20 professional presets, filters, favorites and your own templates.
- Local images wait for enough free graphics memory, and say what they are waiting for.
- The database is now version 8. See [MIGRATION.md](MIGRATION.md).
- Docker: `./run.sh`, on port 4311, with training in a separate optional container, and commands for models, backups and starting after sign-in. See [README-DOCKER.md](README-DOCKER.md).
- The desktop's web library import and the Docker backup include videos, sounds and chosen files.
