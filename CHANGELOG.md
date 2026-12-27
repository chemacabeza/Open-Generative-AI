# Changelog

## 0.5.0 (on `integration/open-generative-ai`, not released)

- One interface with a sidebar: Dashboard, Image Generation, Image Editing, Video Generation, Audio Generation, the Model Library's views, Generation Queue and History. Each section has its own address.
- 662 MuAPI models from Open Generative AI, each with its own settings: images, editing, video, lip sync, motion control and sound.
- Local editing: change a picture, repaint a part or extend it, with LoRAs.
- Batches of up to 4, named presets, prompt help, reference files, and results with several files.
- The database is now version 4. See [MIGRATION.md](MIGRATION.md).
- Docker: `./run.sh`, on port 4311. See [README-DOCKER.md](README-DOCKER.md).
- The desktop's web library import and the Docker backup include videos, sounds and chosen files.
