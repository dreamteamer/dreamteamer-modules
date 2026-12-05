
"""Local meeting transcription: ffmpeg → sherpa-onnx diarize → whisper (Metal or CPU) → render.

The heavy stack (soundfile, sherpa-onnx, faster-whisper, PyYAML) is imported where it is used, so the
module loads under a bare python3 and its plumbing is testable without the venv.
"""
import datetime
import json
import os
import shutil
import sys
import subprocess
import tempfile
import time

from render import align_words_to_speakers, render_transcript_body, fmt_ts
from meeting_io import read_meeting, write_meeting, count_attendees, asr_cache_path_for, replace_transcript_section
from text_source import parse_labeled, log as log_text_source
import downloads
import engines
import locations

HERE = os.path.dirname(os.path.abspath(__file__))
# Everything under $TRANSCRIPTION_HOME/models (locations.py).
MODELS_DIR = locations.models_dir()
DIARIZATION_DIR = locations.diarization_dir()
SEG_MODEL = os.path.join(DIARIZATION_DIR, "segmentation.onnx")
EMB_MODEL = os.path.join(DIARIZATION_DIR, "embedding.onnx")
WHISPER_DIR = locations.whisper_ct2_dir()
GGML_MODEL = engines.ggml_path(MODELS_DIR)

DIARIZATION = "sherpa-onnx · pyannote-seg-3.0 + cam++"

# The four downloads, by the id of the env item that pins each (pins.json, written by the package's build from the
# items). `setup <item>` fetches one; `setup` alone fetches the CPU pass's three, and the GPU pass's weights
# where the GPU pass can run.
CPU_PASS = ("whisper-model", "diarization-segmentation", "diarization-embedding")
DOWNLOADS = CPU_PASS + (engines.GPU_ITEM,)


def whisper_model_dir(whisper_dir=None, pins=None):
    """The CPU pass's weights at their pinned revision: a snapshot folder of the hub cache, loaded by path."""
    return downloads.hf_snapshot_dir(whisper_dir or WHISPER_DIR, downloads.pin(engines.CPU_ITEM, pins))


def warn_if_venv_in_skill(prefix=None):
    """Without the SKILL.md export, uv builds a `.venv` beside the skill, which the next `npm install`
    deletes. It still runs; say how to put it where it belongs. Returns whether it warned."""
    prefix = prefix or sys.prefix
    if not locations.inside(prefix, HERE):
        return False
    print(
        f"  note: this venv is inside the skill folder ({prefix}), which `npm install` and compile replace.\n"
        f"    Export UV_PROJECT_ENVIRONMENT=\"${{TRANSCRIPTION_HOME:-$HOME/.cache/dreamteamer/transcription}}/venv\"\n"
        f"    before `uv sync` / `uv run` (SKILL.md, \"paths\") and the venv lives at {locations.venv_dir()}.",
        file=sys.stderr,
    )
    return True


def ct2_ready(whisper_dir=None, pins=None):
    """The faster-whisper weights are on disk at their pinned revision (weights at another revision are not)."""
    return downloads.hf_ready(whisper_dir or WHISPER_DIR, downloads.pin(engines.CPU_ITEM, pins))


def missing_models(engine, num_speakers, seg=None, emb=None, whisper_dir=None, pins=None):
    """What a run needs and does not have. Diarization needs both onnx files unless the run is solo; the
    cpu engine needs the ct2 weights (metal's ggml file is checked by engine selection). A run that went
    ahead without them would diarize nothing and fall back to one speaker, or pull 1.5 GB mid-run."""
    seg, emb = seg or SEG_MODEL, emb or EMB_MODEL
    missing = []
    if num_speakers != 1:
        missing += [p for p in (seg, emb) if not (os.path.isfile(p) and os.path.getsize(p) > 0)]
    if engine == "cpu" and not ct2_ready(whisper_dir, pins):
        missing.append(whisper_model_dir(whisper_dir, pins))
    return missing


def fetch(item, pins=None):
    """One download, exactly as its item pins it; a file already verified against that pin is left alone."""
    pins = downloads.load() if pins is None else pins
    p = downloads.pin(item, pins)
    if item == "whisper-model":
        downloads.fetch_hf_snapshot(p, WHISPER_DIR)
    elif item == "diarization-segmentation":
        if not downloads.pin_matches(SEG_MODEL, p):
            downloads.fetch_segmentation(p, SEG_MODEL)
    elif item == "diarization-embedding":
        if not downloads.pin_matches(EMB_MODEL, p):
            downloads.fetch_pinned_file(p, EMB_MODEL)
    elif item == engines.GPU_ITEM:
        if not engines.ggml_ready(MODELS_DIR, p):
            engines.download_gpu_weights(MODELS_DIR, p)
    else:
        raise SystemExit(f"✖ setup takes one of {' | '.join(DOWNLOADS)}, got {item!r}")


def setup(item=None):
    warn_if_venv_in_skill()
    if item:
        fetch(item)
    else:
        pins = downloads.load()
        for name in CPU_PASS:
            fetch(name, pins)
        # The GPU pass's weights, only where the GPU pass can run: 1.6 GB is not worth fetching for a
        # machine whose `auto` would never pick it.
        if engines.apple_silicon() and engines.find_whisper_cli():
            fetch(engines.GPU_ITEM, pins)
        else:
            print("setup: no whisper-cli on Apple Silicon — skipping the ggml weights; the CPU pass runs",
                  file=sys.stderr)
    print("setup: models ready in", MODELS_DIR, file=sys.stderr)
    print("setup: venv", sys.prefix, "· ASR cache", locations.asr_cache_dir(), file=sys.stderr)


def choose_engine(requested):
    """auto | metal | cpu → (engine, fallback): the engine this run uses, decided from this machine, and
    why `auto` ended on the CPU (None when it did not)."""
    return engines.select_engine_why(
        requested,
        whisper_cli=engines.find_whisper_cli(),
        ggml_present=engines.ggml_ready(MODELS_DIR),
        apple_gpu=engines.apple_silicon(),
    )


def decode_audio(src, dst_wav):
    """Decode anything ffmpeg can read to 16 kHz mono WAV.

    Both guards below print ffmpeg's own reason: `check=True, capture_output=True` alone raises
    CalledProcessError with ffmpeg's stderr captured into the exception and never shown.
    """
    if shutil.which("ffmpeg") is None:
        raise SystemExit(
            "✖ ffmpeg is not on PATH — it is the only external binary this skill needs.\n"
            "  macOS: brew install ffmpeg · Debian/Ubuntu: apt-get install -y ffmpeg"
        )
    if not os.path.exists(src):
        raise SystemExit(f"✖ audio not found: {src}")
    p = subprocess.run(
        ["ffmpeg", "-nostdin", "-i", src, "-ar", "16000", "-ac", "1", "-f", "wav", dst_wav, "-y"],
        capture_output=True,
    )
    if p.returncode != 0:
        tail = p.stderr.decode("utf-8", "replace").strip().splitlines()[-3:]
        raise SystemExit(f"✖ ffmpeg failed on {src} (exit {p.returncode}):\n  " + "\n  ".join(tail))


def diarize_safe(wav, num_speakers=None):
    """Diarize without letting a native crash take the whole run down.

    sherpa-onnx 1.10.46 raises SIGBUS (a bus error, not an exception) whenever clustering
    resolves to a single speaker: `num_clusters=1`, a strict threshold, or one dominant voice
    under the default threshold all do it. A voice memo or any solo recording produces exactly
    that outcome, so pass `--speakers N` whenever the count is known.

    A SIGBUS cannot be caught in-process, so the only robust guard is a child process: if it dies,
    we still have a transcript, just an undiarized one. Two layers:
      · num_speakers == 1 → skip sherpa entirely. Correct for a solo recording AND crash-free.
      · otherwise → diarize in a child; on any abnormal exit fall back to one speaker.
    """
    if num_speakers == 1:
        return []  # one speaker for the whole file; align_words_to_speakers handles the empty case

    import subprocess as _sp
    proc = _sp.run(
        [sys.executable, os.path.abspath(__file__), "_diarize-worker", wav,
         str(num_speakers if num_speakers else 0)],
        capture_output=True,
    )
    if proc.returncode == 0:
        try:
            return json.loads(proc.stdout)
        except json.JSONDecodeError:
            pass
    # -10 is SIGBUS on macOS, -7 on Linux; any abnormal exit gets the same treatment.
    print(
        f"  diarization failed (exit {proc.returncode}) — falling back to a single speaker.\n"
        f"    This is the known sherpa-onnx one-cluster crash if the audio has one dominant voice.\n"
        f"    Pass --speakers N to force a count, or --speakers 1 to skip diarization cleanly.",
        file=sys.stderr,
    )
    if proc.stderr:
        print("    " + proc.stderr.decode("utf-8", "replace").strip().splitlines()[-1], file=sys.stderr)
    return []


def diarize(wav, num_speakers=None):
    import sherpa_onnx
    import soundfile as sf
    if num_speakers and num_speakers >= 1:
        # Known speaker count (from meeting attendees / --speakers): force exactly
        # that many clusters. Robust — avoids the threshold path's over-splitting.
        clustering = sherpa_onnx.FastClusteringConfig(num_clusters=int(num_speakers))
    else:
        # Unknown count: threshold-based. CAM++ embeddings on noisy/phone audio
        # over-split at low thresholds (0.5 → dozens of speakers), so use a
        # conservative 0.8. Prefer passing a known count over this fallback.
        clustering = sherpa_onnx.FastClusteringConfig(num_clusters=-1, threshold=0.8)
    config = sherpa_onnx.OfflineSpeakerDiarizationConfig(
        segmentation=sherpa_onnx.OfflineSpeakerSegmentationModelConfig(
            pyannote=sherpa_onnx.OfflineSpeakerSegmentationPyannoteModelConfig(model=SEG_MODEL),
        ),
        embedding=sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=EMB_MODEL),
        clustering=clustering,
        min_duration_on=0.3,
        min_duration_off=0.5,
    )
    sd = sherpa_onnx.OfflineSpeakerDiarization(config)
    samples, sr = sf.read(wav, dtype="float32")
    if samples.ndim > 1:
        samples = samples[:, 0]
    result = sd.process(samples).sort_by_start_time()
    return [{"speaker": f"speaker_{r.speaker}", "start": r.start, "end": r.end} for r in result]


def transcribe(wav, language=None, engine="cpu"):
    if engine == "metal":
        asr = engines.run_whisper_cli(engines.find_whisper_cli(), GGML_MODEL, wav, language=language)
        return {
            "words": asr["words"],
            "language": [language or asr["language"] or "und"],
            "duration": asr["duration"],
            "language_forced": language,
        }
    from faster_whisper import WhisperModel
    # the pinned snapshot, by path: a run never asks the network which revision is current
    model = WhisperModel(whisper_model_dir(), device="cpu", compute_type="int8")
    segments, info = model.transcribe(
        wav,
        word_timestamps=True,
        vad_filter=True,
        # Explicit when we know the call's language. Otherwise faster-whisper detects it
        # from ONE window (language_detection_segments=1) and applies that to the whole
        # file — so an English call that opens with a Hebrew greeting gets pinned to `he`
        # by its own first sentence.
        language=language,
        # Whisper feeds each window's decoded text as the next window's prompt. When the
        # opening language differs from the rest of the call, that prompt keeps dragging
        # the decoder back, and English comes out transliterated into Hebrew script.
        # Measured on a 39-minute English call with a Hebrew intro, first 6 min,
        # as a ratio of Hebrew to Latin characters:
        #   conditioning on, no language          → 0.980  (unusable)
        #   conditioning OFF, no language         → 0.439
        #   conditioning OFF + language="en"      → 0.131
        # Off is the safe default in every language: it costs a little cross-window
        # coherence and removes the failure mode entirely.
        condition_on_previous_text=False,
    )
    words, duration = [], 0.0
    langs = {info.language} if info.language else set()
    for seg in segments:
        duration = max(duration, seg.end or 0.0)
        for w in (seg.words or []):
            words.append({"start": w.start, "end": w.end, "text": w.word})
    return {
        "words": words,
        "language": sorted(langs) or ["und"],
        "duration": duration,
        "language_forced": language,
    }


def run(meeting_md, audio, generated, num_speakers=None, language=None, engine="auto"):
    try:
        engine, fallback = choose_engine(engine)
    except engines.EngineUnavailable as e:
        raise SystemExit(f"✖ {e}")
    if fallback:
        print(f"  engine: cpu — {fallback}", file=sys.stderr)
    fm, body = read_meeting(meeting_md)
    if num_speakers is None:
        num_speakers = count_attendees(fm)
    missing = missing_models(engine, num_speakers)
    if missing:
        raise SystemExit("✖ models missing — run `uv run python transcribe_meeting.py setup` first:\n    "
                         + "\n    ".join(missing))
    warn_if_venv_in_skill()
    # The decoded WAV is a full copy of the call. Its folder goes when the decode, diarization and
    # recognition are done — on success and on any failure alike, ^C included.
    tmp = tempfile.mkdtemp(prefix="transcribe-")
    try:
        wav = os.path.join(tmp, "audio.wav")
        decode_audio(audio, wav)
        segments = diarize_safe(wav, num_speakers=num_speakers)
        t0 = time.monotonic()
        asr = transcribe(wav, language=language, engine=engine)
        asr_seconds = round(time.monotonic() - t0, 1)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    turns = align_words_to_speakers(asr["words"], segments)

    asr_json = asr_cache_path_for(meeting_md)
    with open(asr_json, "w", encoding="utf-8") as f:
        json.dump({"asr": asr, "segments": segments}, f, ensure_ascii=False)

    # Read the record AGAIN: the one read above is minutes old, and the workspace writes this record
    # meanwhile (matching it to its meeting sets `meeting:` while it transcribes). Writing that stale copy
    # back silently dropped whatever was set during the run. Only `transcription` and the
    # `## Transcript` section are this run's to change.
    fm, body = read_meeting(meeting_md)
    fm["transcription"] = {
        "generated": generated,
        "engine": engines.label(engine),
        **({"engine_fallback": fallback} if fallback else {}),
        "diarization": DIARIZATION,
        "language": asr["language"],
        # Whether the language was forced or detected — a detected one on a code-switched
        # call is what produces a transliterated transcript.
        "language_source": "forced" if language else "detected",
        "duration": fmt_ts(asr["duration"]),
        "speaker_count": len({t["speaker"] for t in turns}),
        "speakers": {},
    }
    body = replace_transcript_section(body, render_transcript_body(turns, timestamps=True))
    write_meeting(meeting_md, fm, body)

    summary = {
        "language": asr["language"],
        "duration": fmt_ts(asr["duration"]),
        "speaker_count": fm["transcription"]["speaker_count"],
        "speakers_hint": num_speakers,
        "engine": engine,
        "engine_fallback": fallback,
        "asr_seconds": asr_seconds,
        "meeting": meeting_md,
        "asr_cache": asr_json,
    }
    print(json.dumps(summary, ensure_ascii=False))
    return summary


def main(args, env=None):
    if args and args[0] == "setup":
        setup(args[1] if len(args) > 1 else None)
    elif len(args) == 3 and args[0] == "_diarize-worker":
        # Internal. Runs in a child so a sherpa-onnx SIGBUS is an exit code, not a dead pipeline.
        n = int(args[2]) or None
        print(json.dumps(diarize(args[1], num_speakers=n), ensure_ascii=False))
    elif len(args) >= 3 and args[0] == "run":
        date = datetime.date.today().isoformat()
        if "--date" in args:
            date = args[args.index("--date") + 1]
        spk = None
        if "--speakers" in args:
            spk = int(args[args.index("--speakers") + 1])
        # a run that names no language uses TRANSCRIPTION_LANGUAGE, and detects (auto) when that is unset
        lang = locations.run_language(args[args.index("--language") + 1] if "--language" in args else None, env)
        try:
            eng = engines.parse_engine_arg(args)
        except ValueError as e:
            sys.exit(f"✖ {e}")
        run(args[1], args[2], date, num_speakers=spk, language=lang, engine=eng)
    elif len(args) >= 3 and args[0] == "log":
        date = datetime.date.today().isoformat()
        if "--date" in args:
            date = args[args.index("--date") + 1]
        summary = log_text_source(args[1], args[2], date)
        print(json.dumps(summary, ensure_ascii=False))
    elif len(args) >= 2 and args[0] == "parse-labeled":
        with open(args[1], encoding="utf-8") as _f:
            _text = _f.read()
        print(json.dumps(parse_labeled(_text), ensure_ascii=False, indent=2))
    else:
        sys.exit(
            "usage: transcribe_meeting.py setup [whisper-model | diarization-segmentation | diarization-embedding"
            " | transcription-gpu-weights]"
            " | run <meeting.md> <audio> [--date YYYY-MM-DD] [--speakers N] [--language auto|he|en|<code>]"
            " [--engine auto|metal|cpu]"
            " | log <meeting.md> <turns.json> [--date YYYY-MM-DD]"
            " | parse-labeled <text-file>"
        )


if __name__ == "__main__":
    main(sys.argv[1:])
