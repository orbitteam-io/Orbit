"""On-device recognition of bounded mono PCM provided by the local Lens window."""
import json
from pathlib import Path
import sys
import native

MODEL = "ggml-small-q5_1.bin"


def recognize(language, samples, folder):
    if language not in ("pt", "en") or not 0 < len(samples) <= 1920000 or len(samples) % 2:
        raise ValueError("Invalid recording")
    import numpy as np
    from pywhispercpp.model import Model
    model_file = folder / MODEL
    if not model_file.is_file():
        raise FileNotFoundError("Missing bundled dictation model")
    audio = np.frombuffer(samples, dtype="<i2").astype(np.float32) / 32768
    if np.max(np.abs(audio)) < 0.003:
        return ""
    decoder = Model(str(model_file), n_threads=4, language=language, print_progress=False,
                    print_realtime=False, no_context=True)
    return " ".join(segment.text.strip() for segment in decoder.transcribe(audio)).strip()[:2000]


def transcribe(language):
    try:
        data = bytearray()
        for chunk in native._pipe_chunks():
            if len(data) + len(chunk) > 1920000:
                return 1
            data.extend(chunk)
        models = Path(getattr(sys, "_MEIPASS", Path(__file__).parent / "build")) / "speech"
        text = recognize(language, bytes(data), models)
        native.emit_selection(json.dumps({"text": text}).encode("ascii"))
        return 0
    except Exception:
        return 1
