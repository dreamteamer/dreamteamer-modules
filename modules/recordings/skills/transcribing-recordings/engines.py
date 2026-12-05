"""Which recognizer runs, and the GPU pass's own plumbing: whisper.cpp (`whisper-cli`) on Metal.

Standard library only, so engine selection, the whisper.cpp output parser and the verified download
are testable without the venv, the weights or a GPU.

Two engines, one set of weights. `cpu` is faster-whisper on CTranslate2 with the ivrit turbo weights
in int8 — CTranslate2 has no Metal backend, so on Apple Silicon it never leaves the CPU. `metal` is
whisper.cpp with the SAME ivrit fine-tune converted to ggml, which runs on the Apple GPU. `auto`
(the default) picks `metal` only where it is genuinely faster: Apple Silicon, `whisper-cli` on PATH
and the ggml file present. whisper.cpp on a CPU is slower than CTranslate2 on the same CPU (measured
on an M3: more than 580 s for a 12:47 recording, against an RTF of ~0.69 for faster-whisper), so a
Linux machine that happens to have `whisper-cli` keeps the CPU pass.
"""
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request

import downloads  # stdlib only, beside this file

ENGINES = ("auto", "metal", "cpu")

# The ivrit-ai turbo fine-tune in ggml. Its pin (repository, commit, byte count, sha256) is the env item
# `transcription-gpu-weights`, read back through pins.json (downloads.py), so a re-upload never changes the weights under a
# running workspace and this file holds no pin of its own. Only where it lands is decided here.
GGML_SUBDIR = "whisper-ggml"
GGML_FILE = "ggml-ivrit-large-v3-turbo.bin"
GPU_ITEM = "transcription-gpu-weights"
CPU_ITEM = "whisper-model"


def gpu_pin(pins=None):
    return downloads.pin(GPU_ITEM, pins)


def label(engine, pins=None):
    """The engine a transcript records: the recognizer, and the repository and commit its weights were pinned at."""
    p = downloads.pin(CPU_ITEM if engine == "cpu" else GPU_ITEM, pins)
    pinned = f"{downloads.hf_repo(p)}@{p['revision'][:8]}"
    return f"faster-whisper · {pinned} (int8)" if engine == "cpu" else f"whisper.cpp · {pinned} (metal)"


class EngineUnavailable(Exception):
    """An engine was asked for by name and this machine cannot run it."""


def ggml_path(models_dir):
    return os.path.join(models_dir, GGML_SUBDIR, GGML_FILE)


def ggml_url(pin=None, endpoint=downloads.HF_ENDPOINT):
    pin = pin or gpu_pin()
    return downloads.hf_file_url(pin, pin["files"][0], endpoint)


def ggml_ready(models_dir, pin=None):
    """The weights are there AND whole — a half-copied or cloud-evicted file exists at the wrong size. Without a
    pins file (a bare checkout) nothing is ready."""
    p = ggml_path(models_dir)
    if not os.path.isfile(p):
        return False
    try:
        pin = pin or gpu_pin()
    except SystemExit:
        return False
    return os.path.getsize(p) == pin["size"]


def download_gpu_weights(models_dir, pin=None, endpoint=downloads.HF_ENDPOINT):
    """The GPU pass's weights at the item's revision, checked against its byte count and sha256."""
    pin = pin or gpu_pin()
    download_verified(ggml_url(pin, endpoint), ggml_path(models_dir), pin["size"], downloads.checksum_hex(pin))


def apple_silicon(system=None, machine=None):
    return (system or platform.system()) == "Darwin" and (machine or platform.machine()) == "arm64"


def find_whisper_cli():
    return shutil.which("whisper-cli")


def _metal_missing(whisper_cli, ggml_present, apple_gpu):
    missing = []
    if not apple_gpu:
        missing.append("an Apple Silicon GPU (Metal)")
    if not whisper_cli:
        missing.append("whisper-cli on PATH (macOS: brew install whisper-cpp)")
    if not ggml_present:
        missing.append(f"the ggml weights ({GGML_SUBDIR}/{GGML_FILE}; `transcribe_meeting.py setup transcription-gpu-weights` fetches them)")
    return missing


def select_engine_why(requested, *, whisper_cli, ggml_present, apple_gpu):
    """(engine, fallback) — the engine a run uses, and why `auto` did not get the GPU.

    `fallback` is None unless `auto` ended on the CPU; then it is the one line a run prints and records,
    so a slow transcription is never a silent one. Off Apple Silicon it says only that this machine has
    no GPU engine — whisper-cli or the weights would not change that.
    """
    if requested not in ENGINES:
        raise ValueError(f"--engine takes {' | '.join(ENGINES)}, got {requested!r}")
    if requested == "cpu":
        return "cpu", None
    missing = _metal_missing(whisper_cli, ggml_present, apple_gpu)
    if not missing:
        return "metal", None
    if requested == "metal":
        raise EngineUnavailable("--engine metal needs " + ", ".join(missing))
    if not apple_gpu:
        return "cpu", "no GPU engine on this machine (metal needs Apple Silicon)"
    return "cpu", "metal unavailable — needs " + ", ".join(missing)


def select_engine(requested, *, whisper_cli, ggml_present, apple_gpu):
    """The engine a run uses. `requested` is auto | metal | cpu.

    `auto` is metal when all three hold and cpu otherwise — never an error, so a machine without the
    binary transcribes exactly as before. `metal` asked for by name refuses rather than silently
    running the slow path, naming what is missing.
    """
    return select_engine_why(requested, whisper_cli=whisper_cli, ggml_present=ggml_present,
                             apple_gpu=apple_gpu)[0]


def parse_engine_arg(args, default="auto"):
    """`--engine X` from an argv list; the default when absent."""
    if "--engine" not in args:
        return default
    i = args.index("--engine")
    if i + 1 >= len(args):
        raise ValueError(f"--engine takes {' | '.join(ENGINES)}")
    value = args[i + 1]
    if value not in ENGINES:
        raise ValueError(f"--engine takes {' | '.join(ENGINES)}, got {value!r}")
    return value


# Directional formatting characters. whisper.cpp's Hebrew output carries them around punctuation and
# Latin runs; they are invisible in a viewer, break a grep, and faster-whisper never emits them.
_BIDI = re.compile("[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]")
# whisper.cpp's own non-speech markers, emitted as a segment of their own: [BLANK_AUDIO], [MUSIC].
_MARKER = re.compile(r"^\s*\[[A-Z_ ]+\]\s*$")


def strip_bidi(text):
    return _BIDI.sub("", text)


# C0 control characters and DEL. whisper.cpp 1.9.5 can decode a token to one and writes it into its
# JSON unescaped — measured on a 42-minute English call, a raw newline inside a word's text
# (cr-modules-027). Tab, newline and carriage return become a space, so two tokens are never glued;
# the rest go. None of them belongs in a transcript.
_CONTROL_SPACE = re.compile("[\t\n\r]")
_CONTROL = re.compile("[\x00-\x1f\x7f]")


def strip_controls(text):
    return _CONTROL.sub("", _CONTROL_SPACE.sub(" ", text))


def words_from_whisper_json(doc):
    """whisper.cpp's `-oj` output, run with `-ml 1 -sow`, as the words faster-whisper would have given.

    Each segment is then one word, timed by whisper.cpp's segment offsets (milliseconds). Word
    timing comes from the segments and not from token timestamps because whisper.cpp's DTW token
    timestamps do not work for this fine-tune — every one comes back -1.

    A segment whose text does not open with a space continues the previous word (a word longer than
    one split), so it is glued onto it and extends its end. Words keep the leading space, as
    faster-whisper's do — `align_words_to_speakers` concatenates them as they are.

    Returns {"words": [{start, end, text}], "language": <code or None>, "duration": seconds}.
    """
    words = []
    for seg in doc.get("transcription") or []:
        text = strip_controls(strip_bidi(seg.get("text") or ""))
        if not text.strip() or _MARKER.match(text):
            continue
        off = seg.get("offsets") or {}
        start = (off.get("from") or 0) / 1000.0
        end = (off.get("to") or 0) / 1000.0
        if words and not text[:1].isspace():
            words[-1]["text"] += text.rstrip()
            words[-1]["end"] = max(words[-1]["end"], end)
            continue
        words.append({"start": start, "end": max(start, end), "text": " " + text.strip()})
    language = ((doc.get("result") or {}).get("language")) or None
    duration = max((w["end"] for w in words), default=0.0)
    return {"words": words, "language": language, "duration": duration}


def whisper_cli_args(cli, model, wav, out_base, language=None):
    """The one whisper-cli invocation the GPU pass makes.

    -ml 1 -sow   one segment per word: the word timing (see words_from_whisper_json)
    -mc 0        no previous text as the next window's prompt — the same choice as the CPU pass's
                 condition_on_previous_text=False, for the same reason: a call that opens in one
                 language otherwise drags every later window back into it
    -l auto      detect when the language is not forced
    """
    return [
        cli, "-m", model, "-f", wav,
        "-l", language or "auto",
        "-ml", "1", "-sow",
        "-mc", "0",
        "-oj", "-of", out_base,
        "-np",
    ]


def parse_whisper_json(raw):
    """whisper-cli's `-oj` bytes as a document.

    whisper.cpp writes the bytes it decoded. A token boundary inside a multi-byte character must not
    abort a whole call, so an invalid byte becomes U+FFFD rather than an exception; and a token that
    decodes to a control character lands inside a JSON string unescaped, which strict JSON refuses
    (`Invalid control character`), so the parse is not strict (cr-modules-027). words_from_whisper_json
    drops the control characters from the words."""
    return json.loads(raw.decode("utf-8", "replace"), strict=False)


def keep_raw_output(src, keep_dir):
    """Copy whisper-cli's raw JSON into `keep_dir` (default: the transcription cache's `asr/`) and
    return the copy's path, so a pass that ran for hours is not lost with the temporary folder."""
    if keep_dir is None:
        import locations  # stdlib only, beside this file
        keep_dir = locations.asr_cache_dir()
    os.makedirs(keep_dir, exist_ok=True)
    fd, dst = tempfile.mkstemp(prefix="whisper-cli-unparsed-", suffix=".json", dir=keep_dir)
    os.close(fd)
    shutil.copyfile(src, dst)
    return dst


def run_whisper_cli(cli, model, wav, language=None, keep_dir=None):
    """Run whisper-cli and return words_from_whisper_json's result. Raises SystemExit with the tool's
    own last lines when it fails, and — when its JSON cannot be parsed — names the copy of that JSON
    kept in `keep_dir` (default: the transcription cache's `asr/`). A run that parses keeps nothing."""
    tmp = tempfile.mkdtemp(prefix="whisper-cpp-")
    out_base = os.path.join(tmp, "asr")
    leave_tmp = False
    try:
        p = subprocess.run(whisper_cli_args(cli, model, wav, out_base, language), capture_output=True)
        if p.returncode != 0 or not os.path.exists(out_base + ".json"):
            tail = p.stderr.decode("utf-8", "replace").strip().splitlines()[-5:]
            raise SystemExit(f"✖ whisper-cli failed (exit {p.returncode}):\n  " + "\n  ".join(tail))
        with open(out_base + ".json", "rb") as f:
            raw = f.read()
        try:
            doc = parse_whisper_json(raw)
        except ValueError as e:
            try:
                kept = keep_raw_output(out_base + ".json", keep_dir)
            except OSError as copy_error:
                # The copy failed too: the temporary folder stays, so the pass is still not lost.
                leave_tmp, kept = True, out_base + ".json"
                raise SystemExit(f"✖ whisper-cli's JSON could not be read ({e}), nor copied ({copy_error}); "
                                 f"its raw output is left at {kept}")
            raise SystemExit(f"✖ whisper-cli's JSON could not be read ({e}); its raw output is kept at {kept}")
    finally:
        if not leave_tmp:
            shutil.rmtree(tmp, ignore_errors=True)
    return words_from_whisper_json(doc)


def download_verified(url, dst, size, sha256):
    """Download to `<dst>.part`, check the byte count and sha256, then move into place.

    Nothing lands at `dst` unless it is the exact file, so a dropped connection leaves no file that
    the size check would later have to catch.
    """
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    part = dst + ".part"
    # the source only: the destination lies under TRANSCRIPTION_HOME, and no item value is printed (ESI)
    print(f"  downloading {url}", file=sys.stderr)
    h = hashlib.sha256()
    got = 0
    try:
        with urllib.request.urlopen(url) as r, open(part, "wb") as f:
            while True:
                chunk = r.read(1 << 20)
                if not chunk:
                    break
                f.write(chunk)
                h.update(chunk)
                got += len(chunk)
    except BaseException:
        # A dropped connection or a ^C mid-download leaves no half file behind either.
        if os.path.exists(part):
            os.remove(part)
        raise
    if got != size or h.hexdigest() != sha256:
        os.remove(part)
        raise SystemExit(
            f"✖ {url}: got {got} bytes sha256 {h.hexdigest()}, expected {size} bytes sha256 {sha256}"
        )
    os.replace(part, dst)
