"""Split a song into its vocals and the rest, with Demucs (htdemucs_ft).

Usage: python separate.py "song.mp3" [out_dir]
Writes <out_dir>/<name>/vocals.wav and accompaniment.wav (out_dir defaults to ./out).
The model is downloaded once into ./models.
"""
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
os.environ.setdefault("TORCH_HOME", str(HERE / "models"))

import numpy as np
import soundfile as sf
import torch
from demucs.apply import apply_model
from demucs.pretrained import get_model


def load(path, sr):
    import librosa  # decodes mp3/m4a/etc. and resamples
    y, _ = librosa.load(str(path), sr=sr, mono=False)
    if y.ndim == 1:
        y = np.stack([y, y])
    return torch.from_numpy(y.astype(np.float32))


def main():
    src = Path(sys.argv[1])
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else HERE / "out"
    dest = out / src.stem
    dest.mkdir(parents=True, exist_ok=True)

    model = get_model("htdemucs_ft")
    model.eval()
    wav = load(src, model.samplerate)
    ref = wav.mean(0)
    mean, std = ref.mean(), ref.std()
    with torch.no_grad():
        sources = apply_model(model, ((wav - mean) / std)[None], device="cuda" if torch.cuda.is_available() else "cpu", shifts=1, split=True, overlap=0.25, progress=True)[0]
    sources = sources * std + mean
    names = model.sources
    vocals = sources[names.index("vocals")]
    rest = sum(sources[i] for i, n in enumerate(names) if n != "vocals")
    sf.write(dest / "vocals.wav", vocals.T.numpy(), model.samplerate)
    sf.write(dest / "accompaniment.wav", rest.T.numpy(), model.samplerate)
    print("wrote", dest)


if __name__ == "__main__":
    main()
