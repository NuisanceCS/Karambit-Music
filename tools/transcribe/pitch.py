"""Track the pitch of a vocals file with CREPE (torchcrepe, full model).

Usage: python pitch.py <dir with vocals.wav>
Writes <dir>/pitch.npz: t (s), f0 (Hz), periodicity (0-1), rms (dB), every 10 ms.
"""
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
import torchcrepe
from scipy.signal import resample_poly

SR = 16000
HOP = 160  # 10 ms


def main():
    d = Path(sys.argv[1])
    y, sr = sf.read(d / "vocals.wav", dtype="float32")
    if y.ndim > 1:
        y = y.mean(1)
    g = np.gcd(sr, SR)
    y = resample_poly(y, SR // g, sr // g).astype(np.float32)
    audio = torch.from_numpy(y)[None]
    torch.set_num_threads(8)
    f0, per = torchcrepe.predict(audio, SR, HOP, 50.0, 1100.0, model="full", batch_size=1024,
                                 device="cuda" if torch.cuda.is_available() else "cpu", return_periodicity=True, decoder=torchcrepe.decode.viterbi)
    f0, per = f0[0].numpy(), per[0].numpy()
    # loudness per frame
    n = len(f0)
    pad = np.pad(y, (HOP, HOP))
    rms = np.array([np.sqrt(np.mean(pad[i * HOP:i * HOP + 2 * HOP] ** 2) + 1e-12) for i in range(n)])
    rms_db = 20 * np.log10(rms + 1e-9)
    t = np.arange(n) * HOP / SR
    np.savez(d / "pitch.npz", t=t, f0=f0, periodicity=per, rms=rms_db)
    print("frames", n, "voiced(>0.5)", int((per > 0.5).sum()))


if __name__ == "__main__":
    main()
