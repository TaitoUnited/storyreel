"""VoxCPM2 as a narration voice. scripts/lib/voxcpm.ts starts this once and keeps it for a whole run,
so the model loads once and not for every line.

  <python of an environment with the voxcpm package> voxcpm-speak.py

stdin, one JSON object per line:  {"text": ..., "lang": ..., "out": <wav to write>, "ref": <reference wav>, "seed": N}
stdout, one JSON object per line: {"ok": true, "out": ..., "sample_rate": ..., "seconds": ..., "load_seconds": ..., "device": ...}
                                  or {"ok": false, "error": ...}

ref and seed are optional. lang is not passed on: VoxCPM2 takes no language setting and reads the language
from the text. It has no speed setting either. The process ends when stdin closes, or when the process
that started it is gone.
"""
import json
import os
import sys
import threading
import time
import wave

# The libraries print to stdout too, so the answers get a copy of it and everything else goes to stderr.
answers = os.fdopen(os.dup(1), "w", encoding="ascii")
os.dup2(2, 1)

PARENT = os.getppid()


def end_with_parent():
    """A parent that was killed closes no pipe in time: a line in the making would hold the model for its whole length."""
    while os.getppid() == PARENT:
        time.sleep(1)
    os._exit(1)


threading.Thread(target=end_with_parent, daemon=True).start()

from voxcpm import VoxCPM  # noqa: E402
import numpy as np  # noqa: E402
import torch  # noqa: E402
from huggingface_hub import snapshot_download  # noqa: E402

REPO = "openbmb/VoxCPM2"
REVISION = "7936080b41163874f38610f46f438e2c0757f9fd"
# The weights, their config and the tokenizer's data. The repository's Python files are left out.
FILES = [
    "config.json",
    "model.safetensors",
    "audiovae.pth",
    "tokenizer.json",
    "tokenizer_config.json",
    "special_tokens_map.json",
]
PARAMS = dict(
    cfg_value=2.0,
    inference_timesteps=10,
    normalize=False,
    denoise=False,
    retry_badcase=True,
    retry_badcase_max_times=3,
    retry_badcase_ratio_threshold=6.0,
)

_torch_load = torch.load


def _weights_only_load(*args, **kwargs):
    kwargs["weights_only"] = True
    return _torch_load(*args, **kwargs)


# audiovae.pth is a pickle file: it is loaded as weights only, whatever this version of voxcpm asks for.
torch.load = _weights_only_load


def weights():
    """The pinned revision from the Hugging Face cache, downloaded first when it is not all there."""
    wanted = dict(repo_id=REPO, revision=REVISION, allow_patterns=FILES)
    try:
        path = snapshot_download(local_files_only=True, **wanted)
        if all(os.path.exists(os.path.join(path, f)) for f in FILES):
            return path
    except Exception:
        pass
    return snapshot_download(**wanted)


def write_wav(path, samples, rate):
    pcm = (np.clip(samples, -1.0, 1.0) * 32767).astype("<i2")
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm.tobytes())


def main():
    t0 = time.perf_counter()
    # No denoiser (it would fetch another model) and no torch.compile.
    engine = VoxCPM.from_pretrained(weights(), load_denoiser=False, optimize=False, device="auto")
    model = engine.tts_model
    load_seconds = round(time.perf_counter() - t0, 2)

    for line in sys.stdin:
        if not line.strip():
            continue
        try:
            req = json.loads(line)
            t = time.perf_counter()
            torch.manual_seed(int(req.get("seed", 42)))
            voice = {"reference_wav_path": req["ref"]} if req.get("ref") else {}
            samples = engine.generate(text=req["text"], **voice, **PARAMS)
            write_wav(req["out"], samples, model.sample_rate)
            answer = {
                "ok": True,
                "out": req["out"],
                "sample_rate": model.sample_rate,
                "seconds": round(time.perf_counter() - t, 2),
                "load_seconds": load_seconds,
                "device": str(model.device),
            }
        except Exception as e:
            answer = {"ok": False, "error": f"{type(e).__name__}: {e}"}
        answers.write(json.dumps(answer) + "\n")
        answers.flush()


if __name__ == "__main__":
    main()
