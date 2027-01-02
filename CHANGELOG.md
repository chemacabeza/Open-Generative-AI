# Changelog

## Unreleased

- **Create a Woman.** “+ Add Another Woman” makes a fictional adult woman without a LoRA. Her nationality is enough: it suggests her names, a real place and her native language, and every other field is filled in as well. How she looks is chosen by chance, and never by where she is from. All of it can be changed, locked and made up again, one part at a time or everything.
- New in her profile: native language, first and last name, body proportions, posture, eye shape, nose, cheekbones, jawline, freckles, dimples, beauty marks, hair texture, volume, highlights, parting, skin tone, undertone, skin texture, complexion and natural skin details. There are 16 expressions, a gaze direction and a head position. What doesn’t go together is avoided, or said.
- The prompt is shown while it is written from the choices. It can be edited, improved, copied and restored, with a negative prompt and instructions of your own. Later choices are still worked into your own text.
- Portrait, full body, four variations, a comparison side by side, and the picture that becomes her profile picture. New pictures keep that face. A seed repeats suggestions.
- The skin, hair and eye colors that are chosen now count more than her nationality, in portraits, full-body pictures and when a picture is regenerated. Before, models often painted what they associate with a country. Regenerating also keeps her skin color, finer points and what she always wears, such as glasses.
- Full-body pictures of created women show them from head to shoes, and are 9:16 unless you choose a size. Very dark, olive and beige skin, black hair and many freckles are closer to what was chosen, whatever her nationality.
- Created women get the skin you choose more reliably when it isn't typical of their nationality, in close-ups, portraits, half-body and full-body pictures and when a picture is regenerated. Her skin is now said before her nationality, and new pictures say it once more at the end. Her nationality counts for less, and what a model would paint instead is avoided with weights. Because of that, other features that are typical of a country show less too. Amber eyes are no longer green on light skin, and hazel eyes are closer to hazel. Gray eyes can still come out brown, above all in full-body pictures. Nothing is avoided twice.
- Later choices are worked into a text of your own whatever weights it has, also when you changed or removed them.
- **Regenerate Woman** makes another photograph of the same woman from one that is there, and compares both. Earlier profile pictures can come back.
- **Saved Characters** lists, filters and copies created women. **Create a LoRA of Her** puts her pictures into a new dataset in the Training Studio.
- **Pictures of several people.** When a scene shows too many or too few people, it isn’t made again in the same way anymore. The next try starts from a drawn layout with the right number of people, as far away as they were. “Generate again” takes a new seed. If no try is right, the closest picture is kept: you see what is wrong with it, and keep it or discard it. Small faces are looked for more closely, and passers-by in the background no longer count.
- The LoRA Mixer has “Number of people” under Advanced Settings: up to 3 scenes (the usual), up to 5, or one scene whatever it shows.
- **The chosen model.** An image says which model made it, and when the form is set to another one. “Generate again” names its model, and the form’s model is one click away. Turning Local AI on again keeps the chosen model instead of the first in the list, models whose file is gone can’t be chosen, and no studio takes another model without saying so. “Open in LoRA Mixer” takes the model along.
- Errors of local pictures say what it was: the model, a LoRA, memory or the engine.
- The library is now version 14. It is updated when it is opened, and nothing in it is changed. An older version can’t open it afterwards.
- Fooocus is included in `Fooocus/`, with its history and its own license (GPL-3.0). `./fooocus.sh` installs, starts, stops and checks it, and **Fooocus** in the sidebar does so from the studio. It has its own Python and PyTorch, finds a free port, and links models and LoRAs that are already on the computer instead of copying them. See [FOOOCUS.md](FOOOCUS.md).
- Fooocus and the studio take turns on the graphics card. Whoever comes second waits, says why, and starts by itself. Fooocus also waits while other programs leave it too little graphics memory, and gives its own back when it has nothing to do. Loading models at its start takes a turn too.
- Wan2GP as a server on this computer takes turns like one in a folder, also from Docker. Describing pictures for a training does too. The app now suggests port 7867 for it, because Fooocus uses 7866.
- The separate copy of the studio (`./run.sh preview`) no longer starts Fooocus, because it can't see what the main studio does with the card.

## 3.1.0

- LoRA Mixer: eight categories, each with pictures, search, favorites, a strength slider and one-click choice and removal. Poses and Accessories are new, for each person separately.
- 24 presets with pictures, from “Professional business portrait” to “Two women together”. Saved combinations are presets too: their look can be put on whoever is selected.
- “Recommend Combination” fills in what is still open. “Do these go together?” explains combinations that would spoil the picture, with a button that solves each one.
- File names, prompts, versions and engine settings are hidden until “Show technical details” is on. The expected time is shown before you start.
- Strengths of the additional LoRAs come from their pages, or are the usual one. No test results are included yet.
- “Black and white” is now free of every trace of color.
- Protection against running out of memory (RAM): no engine starts with less than 6 GB free, and one that is running is stopped before the computer freezes. The picture waits or says why. Containers have a limit, `OGA_MEMORY`.
- Built-in Intel graphics are no longer offered next to a dedicated card. They draw the desktop, which could freeze.
- Experimental and off: the engine can keep a model loaded between pictures (`OGA_KEEP_MODEL`). Its server never gives back all of its memory, so it is limited and replaced when it grows.
- When the graphics memory runs out or stays nearly full, the picture is made in a slower way that needs 4 GB instead of failing or waiting forever.
- The characters’ cards in the LoRA Mixer no longer cut off buttons and strengths on narrow columns.
- When a LoRA training fails, the page always gives the real reason, such as too little graphics memory.
- From the original Open Generative AI: Vidu Q4, Q3 Pro and Q3 Turbo Spicy, Seedance 2.6 Spicy and HappyWan Spicy, the right durations for Seedance 1.0 Lite, and a place for prices on the cloud studios’ buttons.
- On phones: Layers no longer covers its canvas, and the prompts of Vibe Motion, Marketing, Cinema and AI Clipping no longer cover the text. AI Influencer fits the screen.

## 3.0.0

One application from Open Generative AI 2.1, Azulejo Studio 0.5, its Mac version, and its helpers for LoRAs and SDXL. [MERGE-REPORT.md](MERGE-REPORT.md) has the details.

- The local studio is now the main page, with Women Studio, LoRA Mixer, image editing, the Model Library, Google Photos, LoRA training, the queue and history.
- The cloud studios have a group of their own in the sidebar: Layers, Cinema, Marketing, AI Influencer, AI Clipping, Vibe Motion, Design Agent, Agents, Workflows, Explore Apps, MCP and CLI. In English, and most of them in Chinese and Arabic.
- The MuAPI key moved from the browser to the server.
- Local video through Wan2GP is part of Video Generation, with the same queue and history.
- One `docker-compose.yml`, one `./run.sh`, and short scripts to stop, restart, update and back up.
- Its own containers, port 4321, storage and database, next to an Azulejo Studio whose models and LoRAs it can read. `./run.sh adopt` copies albums, people, favorites and combinations.
- No fonts, styles or scripts from other servers.
- No folder of one particular computer is built in anymore. Storage is in the home folder unless you choose another place.

## Azulejo Studio 0.5.0 (not released by itself)

- A native Mac app for Apple silicon with Metal, profiles for 8 and 16 GB, an encrypted Remote Mode for the Ubuntu computer, and a migration tool. See [MACOS-SETUP.md](MACOS-SETUP.md).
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
- The database became version 8. See [MIGRATION.md](MIGRATION.md).
- Docker: `./run.sh`, on port 4311, with training in a separate optional container, and commands for models, backups and starting after sign-in. See [DOCKER.md](DOCKER.md).
- The desktop's web library import and the Docker backup include videos, sounds and chosen files.
