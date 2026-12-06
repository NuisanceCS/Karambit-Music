"""Song -> one MIDI with a part per instrument, each found by a detector made for it (what "Song to parts.bat" runs).

Usage: python song_to_parts.py [song files...] [--more 0.5] [--piano transkun|bytedance]   (no files: a window opens to pick them)

1. Demucs (htdemucs_6s) splits the song into vocals, drums, bass, guitar, piano and the rest (organ, synths...).
2. Each part goes to its specialist:
     vocals  -> CREPE pitch tracking, then the melody steps of notes.py (one note per sung syllable)
     piano   -> Transkun (pip install transkun), or ByteDance's piano transcription (models/piano_transcription.pth)
                when Transkun isn't installed or --piano bytedance asks for it
     bass, guitar, other -> Basic Pitch (the one in Karambit, run by Node: basic_pitch.mjs)
     drums   -> left out (no pitches)
   A part with next to nothing in it is skipped.
3. Writes "Song parts/<song> - parts.mid" in the piano app folder, a track per part named "Found: ...", at
   120 BPM with the notes where they sound (open it with Create > Edit a MIDI file, then Find the beat), and
   "<song> - vocals.wav" next to it, to load as the Voice.

The parts open in Karambit's note editor as ghost notes to draw over. See docs/better-note-detection.md.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP = HERE.parent.parent
OUT = HERE / "out"
RESULTS = APP / "Song parts"
os.environ.setdefault("TORCH_HOME", str(HERE / "models"))

import numpy as np
import soundfile as sf
import torch

DEV = "cuda" if torch.cuda.is_available() else "cpu"
AUDIO = {".mp3", ".wav", ".m4a", ".flac", ".ogg", ".aac", ".wma", ".aiff", ".aif"}
# (track name, General MIDI program, channel)
TRACKS = {"vocals": ("Found: Vocals", 53, 0), "piano": ("Found: Piano", 0, 1), "bass": ("Found: Bass", 33, 2),
          "guitar": ("Found: Guitar", 25, 3), "other": ("Found: Other", 16, 4)}


def nice_name(stem):
    name = re.sub(r"\s*[\[(][^\])]*(official|audio|video|lyric|visuali[sz]er|hd|hq|4k|remaster)[^\])]*[\])]", "", stem, flags=re.I)
    return re.sub(r"\s+", " ", name).strip(" -_") or stem


def timed(label):
    class T:
        def __enter__(self):
            print(f"  {label}...", flush=True)
            self.t = time.time()

        def __exit__(self, *a):
            if a[0] is None:
                print(f"  {label}: done in {time.time() - self.t:.0f} s", flush=True)
    return T()


# ---------------------------------------------------------------- 1. the six parts
def split(src, parts):
    names = ["vocals", "drums", "bass", "guitar", "piano", "other"]
    if all((parts / f"{n}.wav").exists() for n in names):
        print("  (split before: using those parts)")
        return
    import librosa
    from demucs.apply import apply_model
    from demucs.pretrained import get_model
    model = get_model("htdemucs_6s")
    model.eval()
    y, _ = librosa.load(str(src), sr=model.samplerate, mono=False)
    if y.ndim == 1:
        y = np.stack([y, y])
    wav = torch.from_numpy(y.astype(np.float32))
    ref = wav.mean(0)
    mean, std = ref.mean(), ref.std()
    with torch.no_grad():
        out = apply_model(model, ((wav - mean) / std)[None], device=DEV, shifts=1, split=True, overlap=0.25, progress=True)[0]
    out = out * std + mean
    parts.mkdir(parents=True, exist_ok=True)
    for i, n in enumerate(model.sources):
        sf.write(parts / f"{n}.wav", out[i].T.cpu().numpy(), model.samplerate)


def loudness(path):
    """How much is in a part: the loudness (dBFS) of its loudest tenth, so a part that plays only now and then counts."""
    y, sr = sf.read(path, dtype="float32")
    if y.ndim > 1:
        y = y.mean(1)
    hop = sr // 2
    rms = [np.sqrt(np.mean(y[i:i + hop] ** 2) + 1e-12) for i in range(0, len(y) - hop, hop)]
    return 20 * np.log10(np.percentile(rms, 90) + 1e-9) if rms else -120


# ---------------------------------------------------------------- 2. each part's notes, as (start s, end s, midi, velocity)
def vocals(parts):
    sys.path.insert(0, str(HERE))
    subprocess.run([sys.executable, str(HERE / "pitch.py"), str(parts)], check=True, cwd=HERE)
    import notes as N
    found, tune, key = N.find_notes(parts)
    print(f"    key {key}, tuning {tune * 100:+.0f} cents")
    return [(s, e, int(round(p)), 90) for s, e, p in found]


def has_transkun():
    import importlib.util
    return importlib.util.find_spec("transkun") is not None


def has_bytedance():
    import importlib.util
    return importlib.util.find_spec("piano_transcription_inference") is not None and (HERE / "models" / "piano_transcription.pth").exists()


def piano_transkun(parts):
    """Transkun (Yujia Yan, MIT): its own transcribe step, minus its command line (which needs pkg_resources)."""
    import warnings
    import moduleconf
    import soxr
    import transkun
    from transkun.Data import writeMidi
    warnings.filterwarnings("ignore")
    pre = Path(transkun.__file__).parent / "pretrained"
    cm = moduleconf.parseFromFile(str(pre / "2.0.conf"))
    model = cm["Model"].module.TransKun(conf=cm["Model"].config).to(DEV)
    ck = torch.load(pre / "2.0.pt", map_location=DEV)
    model.load_state_dict(ck.get("best_state_dict", ck.get("state_dict")), strict=False)
    model.eval()
    y, fs = sf.read(parts / "piano.wav", dtype="float32", always_2d=True)
    if fs != model.fs:
        y = soxr.resample(y, fs, model.fs)
    with torch.no_grad():
        notes = model.transcribe(torch.from_numpy(np.ascontiguousarray(y)).to(DEV), discardSecondHalf=False)
    writeMidi(notes).write(str(parts / "piano.mid"))
    return [(n.start, n.end, int(n.pitch), int(n.velocity)) for n in notes if n.pitch > 0]  # (the rest are pedal marks)


def piano_bytedance(parts):
    import types
    import librosa
    # (only its own file loader wants audioread, which isn't needed: librosa reads the file)
    if "audioread" not in sys.modules:
        ar = types.ModuleType("audioread")
        ar.ffdec = types.SimpleNamespace(FFmpegAudioFile=None)
        sys.modules["audioread"] = ar
    from piano_transcription_inference import PianoTranscription, sample_rate
    audio, _ = librosa.load(str(parts / "piano.wav"), sr=sample_rate, mono=True)
    import contextlib
    import io
    with contextlib.redirect_stdout(io.StringIO()):  # (it prints a line for every few seconds of music)
        pt = PianoTranscription(device=DEV, checkpoint_path=str(HERE / "models" / "piano_transcription.pth"))
        r = pt.transcribe(audio, str(parts / "piano.mid"))
    return [(e["onset_time"], e["offset_time"], int(e["midi_note"]), int(e["velocity"])) for e in r["est_note_events"]]


def basic_pitch_all(parts, names, more):
    """Basic Pitch on several parts at once (each its own Node process: it runs on the processor)."""
    import librosa
    procs = {}
    for n in names:
        y, _ = librosa.load(str(parts / f"{n}.wav"), sr=22050, mono=True)
        y.astype(np.float32).tofile(parts / f"{n}.f32")
        procs[n] = subprocess.Popen(["node", str(HERE / "basic_pitch.mjs"), str(parts / f"{n}.f32"), str(parts / f"{n}.json"), str(more)],
                                    stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    out = {}
    for n, p in procs.items():
        log = p.communicate()[0]
        if p.returncode:
            print(f"    {n}: Basic Pitch failed\n{log}")
            continue
        ns = json.loads((parts / f"{n}.json").read_text())
        out[n] = [(x["a"], x["b"], int(x["p"]), int(max(25, min(120, 30 + x["amp"] * 100)))) for x in ns]
        (parts / f"{n}.f32").unlink(missing_ok=True)
    return out


# ---------------------------------------------------------------- 3. the MIDI
def write_midi(found, path, title):
    import mido
    tpq, bpm = 480, 120
    tick = lambda s: int(round(s * tpq * bpm / 60))
    mid = mido.MidiFile(ticks_per_beat=tpq)
    head = mido.MidiTrack()
    head.append(mido.MetaMessage("track_name", name=title, time=0))
    head.append(mido.MetaMessage("set_tempo", tempo=mido.bpm2tempo(bpm), time=0))
    head.append(mido.MetaMessage("time_signature", numerator=4, denominator=4, time=0))
    mid.tracks.append(head)
    for part, notes in found.items():
        if not notes:
            continue
        name, program, ch = TRACKS[part]
        tr = mido.MidiTrack()
        tr.append(mido.MetaMessage("track_name", name=name, time=0))
        tr.append(mido.Message("program_change", program=program, channel=ch, time=0))
        ev = []
        for s, e, p, v in notes:
            if not 0 <= p <= 127:
                continue
            a, b = tick(s), max(tick(s) + 1, tick(e))
            ev.append((a, 1, mido.Message("note_on", note=p, velocity=max(1, min(127, v)), channel=ch)))
            ev.append((b, 0, mido.Message("note_off", note=p, velocity=0, channel=ch)))
        ev.sort(key=lambda x: (x[0], x[1]))
        last = 0
        for t, _, m in ev:
            tr.append(m.copy(time=t - last))
            last = t
        mid.tracks.append(tr)
    mid.save(path)


def run(src, more, piano_how):
    name = nice_name(src.stem)
    print(f"\n{name}  (on the {'graphics card' if DEV == 'cuda' else 'processor: slower'})")
    parts = OUT / src.stem / "parts"
    with timed("splitting into vocals, drums, bass, guitar, piano and the rest"):
        split(src, parts)
    level = {n: loudness(parts / f"{n}.wav") for n in TRACKS}
    use = {n: level[n] > -42 for n in TRACKS}
    print("  in it: " + ", ".join(f"{n} {'yes' if use[n] else 'hardly'} ({level[n]:.0f} dB)" for n in TRACKS))
    found = {}
    if use["vocals"]:
        with timed("the vocal melody (CREPE)"):
            found["vocals"] = vocals(parts)
    if use["piano"]:
        if piano_how == "transkun":
            with timed("the piano (Transkun)"):
                found["piano"] = piano_transkun(parts)
        else:
            with timed("the piano (ByteDance piano transcription)"):
                found["piano"] = piano_bytedance(parts)
    rest = [n for n in ("bass", "guitar", "other") if use[n]]
    if rest:
        with timed(f"the {', '.join(rest)} (Basic Pitch)"):
            found.update(basic_pitch_all(parts, rest, more))
    RESULTS.mkdir(exist_ok=True)
    mid = RESULTS / f"{name} - parts.mid"
    write_midi(found, mid, name)
    if use["vocals"]:
        shutil.copyfile(parts / "vocals.wav", RESULTS / f"{name} - vocals.wav")
    print("  notes: " + ", ".join(f"{n} {len(v)}" for n, v in found.items()))
    print(f"  wrote {mid}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("songs", nargs="*")
    ap.add_argument("--more", type=float, default=0.5, help="Basic Pitch: fewer (0) to more (1) notes, as the editor's slider")
    ap.add_argument("--piano", choices=["transkun", "bytedance"], help="the piano model (default: Transkun if it's installed)")
    a = ap.parse_args()
    how = a.piano or ("transkun" if has_transkun() else "bytedance")
    if how == "transkun" and not has_transkun() or how == "bytedance" and not has_bytedance():
        print("No piano model installed: see docs/better-note-detection.md, step 3 (Transkun) or the older ByteDance model.")
        return
    files = [Path(f) for f in a.songs]
    if not files:
        import tkinter as tk
        from tkinter import filedialog
        root = tk.Tk()
        root.withdraw()
        files = [Path(f) for f in filedialog.askopenfilenames(title="Songs to split into parts", filetypes=[("Audio", " ".join("*" + x for x in sorted(AUDIO)))])]
    for f in files:
        if f.suffix.lower() not in AUDIO:
            print(f"skipped (not audio): {f}")
            continue
        try:
            run(f, a.more, how)
        except Exception as e:  # (one song failing doesn't stop the rest)
            print(f"  failed: {e}")
    print(f"\nDone. The results are in {RESULTS}")


if __name__ == "__main__":
    main()
