"""Whisper as the listening check's ear on this machine. scripts/lib/whisper.ts starts this once and keeps it for a
whole run, so the model loads once and not for every line.

  <python of an environment with torch and transformers> whisper-listen.py <model> [--check | --download]

stdin, one JSON object per line:  {"wav": <clip>, "lang": ..., "prompt": <text the model takes as said before the clip>}
stdout, one JSON object per line: {"ok": true, "text": ..., "seconds": ..., "load_seconds": ..., "device": ...}
                                  or {"ok": false, "error": ...}

prompt is optional. The process ends when stdin closes, or when the process that started it is gone. --check answers
once without loading the model: {"ok": true, "missing": [packages], "cached": <model all in the Hugging Face cache>,
"device": ...}. --download fetches the model into that cache and ends.
"""
import importlib.util
import json
import os
import subprocess
import sys
import threading
import time

# The libraries print to stdout too, so the answers get a copy of it and everything else goes to stderr.
answers = os.fdopen(os.dup(1), "w", encoding="ascii")
os.dup2(2, 1)

MODEL = sys.argv[1] if len(sys.argv) > 1 and not sys.argv[1].startswith("-") else "openai/whisper-large-v3"
# The default model at a fixed revision and with only the files it loads: the repository also holds fp32, Flax and
# pickle copies of the weights, 19 GB more. Another model is taken as its main branch has it.
PINNED = {
    "openai/whisper-large-v3": (
        "06f233fe06e710322aca913c1bc4249a0d71fce1",
        [
            "added_tokens.json",
            "config.json",
            "generation_config.json",
            "merges.txt",
            "model.safetensors",
            "normalizer.json",
            "preprocessor_config.json",
            "special_tokens_map.json",
            "tokenizer.json",
            "tokenizer_config.json",
            "vocab.json",
        ],
    ),
}
REVISION, FILES = PINNED.get(MODEL, (None, None))
PATTERNS = FILES or ["*.json", "*.txt", "model.safetensors", "model-*-of-*.safetensors"]
RATE = 16000


def cached():
    """The model's folder in the Hugging Face cache, or None when a file is missing there."""
    from huggingface_hub import snapshot_download

    try:
        path = snapshot_download(repo_id=MODEL, revision=REVISION, allow_patterns=PATTERNS, local_files_only=True)
    except Exception:
        return None
    return path if all(os.path.exists(os.path.join(path, f)) for f in FILES or []) else None


def device():
    import torch

    if torch.cuda.is_available():
        return "cuda"
    return "mps" if torch.backends.mps.is_available() else "cpu"


if "--check" in sys.argv:
    missing = [m for m in ("torch", "transformers", "huggingface_hub", "numpy") if importlib.util.find_spec(m) is None]
    answer = {"ok": True, "missing": missing}
    if not missing:
        answer.update(cached=cached() is not None, device=device())
    answers.write(json.dumps(answer) + "\n")
    answers.flush()
    sys.exit(0)

if "--download" in sys.argv:
    from huggingface_hub import snapshot_download

    answers.write(json.dumps({"ok": True, "path": snapshot_download(repo_id=MODEL, revision=REVISION, allow_patterns=PATTERNS)}) + "\n")
    answers.flush()
    sys.exit(0)

PARENT = os.getppid()


def end_with_parent():
    """A parent that was killed closes no pipe in time: the model would stay in memory until the line was done."""
    while os.getppid() == PARENT:
        time.sleep(1)
    os._exit(1)


threading.Thread(target=end_with_parent, daemon=True).start()

import numpy as np  # noqa: E402
import torch  # noqa: E402
from huggingface_hub import snapshot_download  # noqa: E402
from transformers import pipeline  # noqa: E402


def audio(path):
    """The clip as 16 kHz mono floats, decoded by ffmpeg, which storyreel needs anyway."""
    raw = subprocess.run(
        ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-i", path, "-f", "f32le", "-ac", "1", "-ar", str(RATE), "-"],
        capture_output=True,
        check=True,
    ).stdout
    return np.frombuffer(raw, np.float32)


def main():
    t0 = time.perf_counter()
    where = device()
    path = cached() or snapshot_download(repo_id=MODEL, revision=REVISION, allow_patterns=PATTERNS)
    ear = pipeline(
        "automatic-speech-recognition",
        model=path,
        dtype=torch.float32 if where == "cpu" else torch.float16,
        device=where,
    )
    load_seconds = round(time.perf_counter() - t0, 2)

    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            req = json.loads(line)
            t = time.perf_counter()
            options = {"language": req["lang"], "task": "transcribe"}
            if req.get("prompt"):
                options["prompt_ids"] = ear.tokenizer.get_prompt_ids(req["prompt"], return_tensors="pt").to(where)
            heard = ear({"raw": audio(req["wav"]), "sampling_rate": RATE}, generate_kwargs=options)["text"]
            answer = {
                "ok": True,
                "text": heard.strip(),
                "seconds": round(time.perf_counter() - t, 2),
                "load_seconds": load_seconds,
                "device": where,
            }
        except Exception as e:
            answer = {"ok": False, "error": f"{type(e).__name__}: {e}"}
        answers.write(json.dumps(answer) + "\n")
        answers.flush()


if __name__ == "__main__":
    main()
