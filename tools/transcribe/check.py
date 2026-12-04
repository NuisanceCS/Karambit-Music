"""Make a listening check: the separated vocals with the melody MIDI played on top at the sung pitch.

Usage: python check.py <dir> [name]
Writes <dir>/<name or "melody"> check.wav. If the notes are right, the tones follow the voice.
"""
import json
import sys
from pathlib import Path

import mido
import numpy as np
import soundfile as sf


def tone(f, dur, sr):
    n = int((dur + 0.25) * sr)
    t = np.arange(n) / sr
    env = np.minimum(1, t / 0.008) * np.exp(-t / max(0.35, dur * 0.8))
    env[int(dur * sr):] *= np.exp(-(t[int(dur * sr):] - dur) / 0.05)  # let go at the note's end
    w = sum(a * np.sin(2 * np.pi * f * h * t) for h, a in ((1, 1.0), (2, 0.45), (3, 0.2), (4, 0.1)))
    return (w * env).astype(np.float32)


def main():
    d = Path(sys.argv[1])
    name = sys.argv[2] if len(sys.argv) > 2 else "melody"
    timing = json.loads((d / "timing.json").read_text())
    voc, sr = sf.read(d / "vocals.wav", dtype="float32")
    if voc.ndim > 1:
        voc = voc.mean(1)
    mid = mido.MidiFile(str(d / "melody.mid"))
    out = np.zeros(len(voc) + sr, dtype=np.float32)
    on = {}
    t = 0.0
    for msg in mid:  # iterating a MidiFile gives times in seconds, tempo map included
        t += msg.time
        if msg.type == "note_on" and msg.velocity:
            on[msg.note] = t
        elif msg.type in ("note_off", "note_on") and msg.note in on:
            s = on.pop(msg.note)
            a = s + timing["offset"]
            if a < 0:
                continue
            f = 440 * 2 ** ((msg.note - timing["transpose"] - 69) / 12)  # at the pitch he sings
            w = tone(f, t - s, sr)
            i = int(a * sr)
            out[i:i + len(w)] += w[: len(out) - i]
    out /= np.max(np.abs(out)) + 1e-9
    voc /= np.max(np.abs(voc)) + 1e-9
    # vocals a little to the left, melody a little to the right, so both are easy to pick out
    stereo = np.stack([0.75 * 0.55 * voc + 0.35 * out[: len(voc)], 0.45 * 0.55 * voc + 0.6 * out[: len(voc)]], 1)
    stereo /= np.max(np.abs(stereo)) + 1e-9
    dest = d / f"{name} check.wav"
    sf.write(dest, (stereo * 0.9).astype(np.float32), sr, subtype="PCM_16")
    print("wrote", dest)


if __name__ == "__main__":
    main()
