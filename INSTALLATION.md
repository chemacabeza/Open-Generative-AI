# Installation

**English** | [Español](#instalación-en-español)

For a Mac with Apple silicon, see [MACOS-SETUP.md](MACOS-SETUP.md).

## What you need

| | |
|---|---|
| System | Linux on a 64-bit Intel or AMD computer. Tested on Ubuntu 24.04 |
| Docker | Docker Engine, with Docker Compose 2.30 or newer |
| Graphics card | Optional. An NVIDIA card with 8 GB or more for SDXL, see [GPU-SETUP.md](GPU-SETUP.md). Without one the processor is used, which is much slower |
| Space | 8 GB to build. Models are 2 to 7 GB each. The training service takes about 12 GB more |
| Internet | For the first build and for downloads. Local pictures work offline |

Node.js and Python packages aren't needed on the computer. They are inside the image.

## Install and start

```bash
cd Open-Generative-AI.git        # the folder with this file
cp .env.example .env             # optional: choose the storage folder and the port
./run.sh
```

The first start builds the image, which takes some minutes. After that it starts in seconds. The page opens at <http://localhost:4321>, and only this computer can reach it.

**Choose the storage folder first** if your home folder has little room. Set `OGA_STORAGE` in `.env` to a full path, such as `/media/yourdrive/Open-Generative-AI`. Everything large and private goes there: models, LoRAs, pictures, the database and backups.

## Add models

Nothing is downloaded by itself. You can:

- copy `.safetensors` files into `Models/` and `LoRAs/` in the storage folder, and press **Scan local models** in Local Models;
- name other folders in `OGA_EXTRA_FOLDERS`. They are read where they are, and never changed;
- choose models under **Hugging Face** or **Civitai**. You see the size and license before anything is downloaded.

If an `Azulejo-Studio` folder is on this computer, its models and LoRAs appear by themselves. `./run.sh adopt` copies its albums, people, favorites and combinations. See [DOCKER.md](DOCKER.md#next-to-azulejo-studio).

## Keys

All keys are optional. They belong in `Docker/config/keys.env` in the storage folder, which `run.sh` makes and only you can read.

| Key | What it is for |
|---|---|
| `MUAPI_API_KEY` | Cloud pictures, video, sound and the cloud studios. Uses your MuAPI credits |
| `CIVITAI_API_KEY` | Downloads from Civitai. Looking around needs no key |
| `HF_TOKEN` | Hugging Face models that ask for permission |

Save the file, then run `./run.sh restart`.

## Training and local video

- `./run.sh training` adds the LoRA training service. It installs PyTorch once, about 12 GB, and trains nothing by itself.
- Local video needs [Wan2GP](https://github.com/deepbeepmeep/Wan2GP), which you install yourself. See [GPU-SETUP.md](GPU-SETUP.md#local-video-with-wan2gp).

## Every day

| | |
|---|---|
| Start | `./run.sh`, or `./run.sh start` |
| Stop | `./run.sh stop` |
| Stop and start again | `./run.sh restart` |
| What is running | `./run.sh status` |
| The log | `./run.sh logs` |
| Update after the source changed | `./update.sh` |
| Save history, pictures and settings | `./backup.sh` |
| Check everything | `./run.sh doctor`, `./run.sh test` |
| Go back to a backup | `./run.sh restore`, see [MIGRATION.md](MIGRATION.md#roll-back) |

Pictures wait while less than 6 GB of memory (RAM) is free, so that the computer doesn't freeze. `OGA_MEMORY` in `.env` sets how much the app may use, see [DOCKER.md](DOCKER.md#memory).

## Remove

Run `./run.sh stop`, then `docker rm open-generative-ai-app open-generative-ai-trainer` and `docker rmi open-generative-ai:local`. Your files stay in the storage folder until you delete it yourself.

---

# Instalación en español

Para un Mac con chip de Apple, consulta [MACOS-SETUP.md](MACOS-SETUP.md) (en inglés).

## Qué necesitas

| | |
|---|---|
| Sistema | Linux en un ordenador Intel o AMD de 64 bits. Probado en Ubuntu 24.04 |
| Docker | Docker Engine, con Docker Compose 2.30 o posterior |
| Tarjeta gráfica | Opcional. Una NVIDIA con 8 GB o más para SDXL, consulta [GPU-SETUP.md](GPU-SETUP.md). Sin ella se usa el procesador, que es mucho más lento |
| Espacio | 8 GB para construir la aplicación. Cada modelo ocupa entre 2 y 7 GB. El servicio de entrenamiento necesita unos 12 GB más |
| Internet | Para la primera construcción y las descargas. Las imágenes locales funcionan sin conexión |

No hace falta instalar Node.js ni paquetes de Python en el ordenador. Van dentro de la imagen de Docker.

## Instalar e iniciar

```bash
cd Open-Generative-AI.git        # la carpeta que contiene este archivo
cp .env.example .env             # opcional: elige la carpeta de datos y el puerto
./run.sh
```

La primera vez se construye la imagen, lo que tarda unos minutos. Después arranca en segundos. La página se abre en <http://localhost:4321> y solo es accesible desde este ordenador.

**Elige antes la carpeta de datos** si tu carpeta personal tiene poco espacio. Pon en `OGA_STORAGE`, dentro de `.env`, una ruta completa como `/media/tudisco/Open-Generative-AI`. Allí se guarda todo lo grande y lo privado: modelos, LoRAs, imágenes, la base de datos y las copias de seguridad.

## Añadir modelos

Nada se descarga por sí solo. Puedes:

- copiar archivos `.safetensors` en `Models/` y `LoRAs/`, dentro de la carpeta de datos, y pulsar **Scan local models** en Local Models;
- indicar otras carpetas en `OGA_EXTRA_FOLDERS`. Se leen donde están y nunca se modifican;
- elegir modelos en **Hugging Face** o **Civitai**. Verás el tamaño y la licencia antes de cualquier descarga.

Si en este ordenador hay una carpeta `Azulejo-Studio`, sus modelos y LoRAs aparecen automáticamente. `./run.sh adopt` copia sus álbumes, personas, favoritos y combinaciones. El original solo se lee.

## Claves

Todas las claves son opcionales. Van en `Docker/config/keys.env`, dentro de la carpeta de datos. `run.sh` crea ese archivo y solo tú puedes leerlo.

| Clave | Para qué sirve |
|---|---|
| `MUAPI_API_KEY` | Imágenes en la nube, vídeo, sonido y los estudios en la nube. Consume tus créditos de MuAPI |
| `CIVITAI_API_KEY` | Descargas de Civitai. Para explorar no hace falta |
| `HF_TOKEN` | Modelos de Hugging Face que piden permiso |

Guarda el archivo y ejecuta `./run.sh restart`.

## Entrenamiento y vídeo local

- `./run.sh training` añade el servicio de entrenamiento de LoRAs. Instala PyTorch una sola vez, unos 12 GB, y no entrena nada por sí solo.
- El vídeo local necesita [Wan2GP](https://github.com/deepbeepmeep/Wan2GP), que instalas tú. Consulta [GPU-SETUP.md](GPU-SETUP.md#local-video-with-wan2gp).

## Uso diario

| | |
|---|---|
| Iniciar | `./run.sh` o `./run.sh start` |
| Parar | `./run.sh stop` |
| Parar y volver a iniciar | `./run.sh restart` |
| Ver qué está funcionando | `./run.sh status` |
| Ver el registro | `./run.sh logs` |
| Actualizar cuando cambia el código | `./update.sh` |
| Guardar historial, imágenes y ajustes | `./backup.sh` |
| Comprobarlo todo | `./run.sh doctor`, `./run.sh test` |
| Volver a una copia de seguridad | `./run.sh restore`, consulta [MIGRATION.md](MIGRATION.md#roll-back) |

Las imágenes esperan mientras haya menos de 6 GB de memoria (RAM) libres, para que el ordenador no se bloquee. `OGA_MEMORY`, en `.env`, fija cuánta puede usar la aplicación; consulta [DOCKER.md](DOCKER.md#memory).

## Desinstalar

Ejecuta `./run.sh stop`, y luego `docker rm open-generative-ai-app open-generative-ai-trainer` y `docker rmi open-generative-ai:local`. Tus archivos siguen en la carpeta de datos hasta que la borres tú.
