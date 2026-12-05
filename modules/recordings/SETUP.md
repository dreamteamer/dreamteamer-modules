# Setting up recordings

Recording records, inbox ingestion and matching work with no setup. Offline transcription needs this
machine prepared. The module declares each thing it needs as an **env item** (`dt list env`
lists them with their state, one record per id: `env/FILES_FOLDER`, `env/whisper-model`), and its **setup unit** (`dt status` lists it as `recordings`) provisions the
ones that are files on this machine. The engine drives both; these are the only commands to type:

```bash
dt install @dreamteamer/recordings --input FILES_FOLDER=<folder> --allow download --allow machine
dt setup recordings --verify --allow machine        # one CPU transcription of the shipped clip
dt doctor                                           # every requirement on its own row, with its state
```

- **Keys** (env items the engine probes and writes into `.env`, each named and given by its key):
  `FILES_FOLDER` (required, an existing folder: where recordings are archived), `INBOX_FOLDERS` (optional,
  one root or several separated by commas: where new audio arrives), `TRANSCRIPTION_HOME` (optional, default
  `~/.cache/dreamteamer/transcription`: the venv and the models, outside the workspace and outside
  `node_modules`, so neither compile nor npm touches them; a home inside the workspace given now is refused
  before anything is written, and one `.env` already holds blocks every recordings action, naming the key) and `TRANSCRIPTION_LANGUAGE` (optional, `auto`, `he` or `en`, default `auto`: the
  language a run assumes when it names none; `auto` detects it, and a run's own `--language` still wins).
- **Tools:** `ffmpeg`, `ffprobe` and `uv` on PATH (`brew install ffmpeg uv`); on Apple Silicon, optionally
  `whisper-cli` (`brew install whisper-cpp`) for the GPU pass.
- **Files, one item and one action each:** the Python environment (`provision-venv`, `uv sync`, machine);
  the CPU pass's model, the two speaker-diarization models and, on Apple Silicon, the GPU pass's weights
  (`download-whisper-model`, `download-diarization-segmentation`, `download-diarization-embedding`,
  `download-gpu-weights`, each a download). Each item states its source, size, revision or checksum and
  licence, printed at the consent prompt; each fetch takes exactly those bytes and refuses anything else,
  leaving nothing at the model path. `dt setup recordings --item <id>` runs one of them, by its item's id (`transcription-python-env`,
  `whisper-model`, `diarization-segmentation`, `diarization-embedding`, `transcription-gpu-weights`). The GPU weights
  wait for `whisper-cli`.
- **The proof:** `verify-cpu` transcribes `lib/clip.wav` (generated speech, nobody's voice) on the CPU and
  keeps a dated receipt (machine).
- **Reading `dt status`:** `configured` with "CPU run unverified" means the models are on disk and never ran;
  `ready · verified <date>` means they did, on this computer, that day. `INBOX_FOLDERS` unset (optional, no
  default) also keeps the line at `configured`. On Apple Silicon, `whisper-cli` and the GPU weights not there
  never hold the line back: their rows read `configured`, saying they are optional and that transcription takes
  the CPU pass without them, and each still names its fix.

Every command runs through `bin/transcribe.ts` (built to `dist/bin/transcribe.js`), which reads `.env` and
sets `UV_PROJECT_ENVIRONMENT` before spawning uv; the skill's commands go through the same entry.
