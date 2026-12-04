"""Turn a sung pitch track into a melody MIDI that lines up with the song's beat.

Usage: python notes.py <dir> [--bpm-hint 62] [--transpose 12] [--key Bb] [--name "Song - vocal melody"]
Needs <dir>/pitch.npz (pitch.py), <dir>/vocals.wav and <dir>/accompaniment.wav (separate.py).
Writes <dir>/melody.mid (and <dir>/<name>.mid when --name is given).

Steps
  1. notes from the pitch track: voiced frames (CREPE periodicity + loudness gate), tuning correction,
     median smoothing (so vibrato doesn't flip notes), note changes with hysteresis, splits at sung
     syllable onsets, short blips dropped
  2. the beat: librosa beat tracking on the accompaniment, at the --bpm-hint pulse; bar lines from
     where the low end (bass/kick/left hand) hits hardest
  3. notes snapped to a 16th-note grid of those beats; the tempo map follows the beats, so it plays
     back at the singer's own pace
"""
import argparse
from pathlib import Path

import librosa
import mido
import numpy as np
import soundfile as sf
from scipy.ndimage import median_filter
from scipy.signal import savgol_filter

HOP_S = 0.01  # pitch.npz frame step


# ---------------------------------------------------------------- 1. notes
def find_notes(d, key=None, gate_db=-38.0, min_per=0.5):
    z = np.load(d / "pitch.npz")
    t, f0, per, rms = z["t"], z["f0"], z["periodicity"], z["rms"]
    voiced = (per > min_per) & (rms > gate_db) & (f0 > 60)
    midi = 69 + 12 * np.log2(np.maximum(f0, 1) / 440.0)
    # tuning: the singer (or recording) may sit a little off A440
    c = (midi[voiced] - np.round(midi[voiced])) * 2 * np.pi
    tune = np.angle(np.mean(np.exp(1j * c))) / (2 * np.pi)
    midi = midi - tune

    # bridge tiny voicing gaps (<40 ms), then work per voiced stretch
    v = voiced.copy()
    gap = 0
    for i in range(len(v)):
        if v[i]:
            if 0 < gap <= 4 and i - gap - 1 >= 0 and v[i - gap - 1]:
                v[i - gap:i] = True
            gap = 0
        else:
            gap += 1

    # strong sung onsets (spectral flux on the vocal), to split repeated syllables on one pitch
    y, sr = librosa.load(str(d / "vocals.wav"), sr=22050, mono=True)
    on = librosa.onset.onset_detect(y=y, sr=sr, hop_length=220, backtrack=True, units="time", delta=0.3)
    onset_frames = set(np.round(on / HOP_S).astype(int))

    notes = []
    i, n = 0, len(v)
    while i < n:
        if not v[i]:
            i += 1
            continue
        j = i
        while j < n and v[j]:
            j += 1
        if j - i >= 6:
            seg = median_filter(midi[i:j], size=min(15, (j - i) | 1), mode="nearest")
            notes += segment(seg, i, onset_frames, median_filter(rms[i:j], size=5, mode="nearest"), per[i:j])
        i = j

    # tidy: drop blips, join touching pieces at the same pitch (a voicing glitch, not a new syllable)
    out = []
    for s, e, p in notes:
        if (e - s) * HOP_S < 0.1:
            continue
        if out and abs(out[-1][2] - p) < 0.5 and s - out[-1][1] <= 3 and not any(f in onset_frames for f in range(s - 3, s + 4)):
            w0, w1 = out[-1][1] - out[-1][0], e - s
            out[-1][2] = (out[-1][2] * w0 + p * w1) / (w0 + w1)
            out[-1][1] = e
            continue
        out.append([s, e, p])
    fix_octaves(out)
    out = drop_scoops(out)
    # steady stretches of singing (a quarter second holding one pitch) show the key best: the wavering
    # in between lands on notes outside it
    steady = np.zeros(12)
    ok = (per > 0.7) & (rms > gate_db + 6)
    k = 0
    while k < len(midi) - 25:
        w = midi[k:k + 25]
        if ok[k:k + 25].all() and w.std() < 0.18:
            steady[int(round(np.median(w))) % 12] += 1
            k += 25
        else:
            k += 5
    key = snap_to_key(out, key, steady if steady.sum() >= 20 else None)
    return [(s * HOP_S, e * HOP_S, p) for s, e, p in out], tune, key


def segment(seg, base, onset_frames, loud, conf, jump=1.4, hold=15, near_peak=6.0):
    """Split one voiced stretch (roughly a syllable: consonants break the voicing) into notes.

    Sung words glide: the voice lands on its note on the loud part of a syllable and slides off it as
    the syllable fades, and those slides aren't notes. So a stretch only splits where the singer
    clearly steps to a new note (> `jump` semitones from the current one, held for `hold` frames, while
    still singing out: within `near_peak` dB of the loudest part so far), or at a strong sung onset.
    Each note's pitch is the median over its loud, clearly pitched frames (within 4 dB of the loudest
    frame with periodicity > 0.85; breaths and consonants are loud but unpitched). Unrounded."""
    res = []
    start = 0
    k = 1
    peak = loud[0]
    while k < len(seg):
        peak = max(peak, loud[k])
        cur = np.median(seg[max(start, k - 30):k])
        if (abs(seg[k] - cur) > jump and k + hold <= len(seg)
                and np.all(np.abs(seg[k:k + hold] - cur) > jump)
                and np.median(loud[k:k + hold]) > peak - near_peak):
            res.append([start, k])
            start = k
            peak = loud[k]
            k += hold
            continue
        if (base + k) in onset_frames and k - start >= 15 and len(seg) - k >= 15:
            res.append([start, k])
            start = k
            peak = loud[k]
        k += 1
    res.append([start, len(seg)])
    out = []
    for a, b in res:
        lv, cf, sg = loud[a:b], conf[a:b], seg[a:b]
        if (cf > 0.85).sum() >= 3:
            lv, sg = lv[cf > 0.85], sg[cf > 0.85]
        core = float(np.median(sg[lv >= lv.max() - 4.0]))
        # a big slide is heard as the note it reaches (scoop up) or the note it leaves (fall off)
        q = max(2, len(sg) // 4)
        head, tail = float(np.median(sg[:q])), float(np.median(sg[-q:]))
        if tail - head > 2.5:
            core = tail
        elif head - tail > 2.5:
            core = head
        out.append([base + a, base + b, core])
    return out


def drop_scoops(notes, short=25, gap=6, below=1.5):
    """A short note just before a longer one and well below it is a scoop up into that note (or a
    breath/consonant read as a low pitch): fold it into the note. Same for a short drop off the end
    of a note. Frames: short = 250 ms, gap = 60 ms."""
    out = [list(n) for n in notes]
    changed = True
    while changed:
        changed = False
        for k, n in enumerate(out):
            dur = n[1] - n[0]
            if dur >= short:
                continue
            nxt = out[k + 1] if k + 1 < len(out) else None
            prv = out[k - 1] if k > 0 else None
            if nxt and nxt[0] - n[1] <= gap and nxt[1] - nxt[0] > dur and nxt[2] - n[2] > below:
                nxt[0] = n[0]
            elif prv and n[0] - prv[1] <= gap and prv[1] - prv[0] > dur and prv[2] - n[2] > below:
                prv[1] = n[1]
            else:
                continue
            del out[k]
            changed = True
            break
    return out


def fix_octaves(notes):
    """A note an octave away from everything around it is CREPE slipping an octave: move it back."""
    ps = [n[2] for n in notes]
    for k, n in enumerate(notes):
        around = ps[max(0, k - 3):k] + ps[k + 1:k + 4]
        if not around:
            continue
        med = float(np.median(around))
        for shift in (-12, 12):
            if abs(n[2] - med) > 8 and abs(n[2] + shift - med) < 5:
                n[2] += shift
                break


# Krumhansl-Kessler key profiles
MAJOR = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MINOR = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]
ASK = False  # set by --ask: ask for the key when the guess is unsure


def snap_to_key(notes, key=None, hist=None):
    """Find the key from the notes (or use `key`, e.g. "Bb" or "Gm"), then round each note to a whole pitch, preferring the key's notes
    when the sung pitch sits between two (the voice wavers by up to half a semitone)."""
    # long notes say most about the key (short ones are often passing or misheard): weight by length squared
    if hist is None:
        hist = np.zeros(12)
        for s, e, p in notes:
            hist[int(round(p)) % 12] += (e - s) ** 2
    # which seven notes: the major scale (or its relative minor, same notes) holding most of the singing
    total = hist.sum() or 1.0
    fits = sorted(((sum(hist[(t + x) % 12] for x in (0, 2, 4, 5, 7, 9, 11)) / total, t) for t in range(12)), reverse=True)
    (fit, major), (fit2, major2) = fits[0], fits[1]
    # major key or its relative minor: whichever the key profiles like better
    rel = (major + 9) % 12
    r_major = np.corrcoef(hist, np.roll(MAJOR, major))[0, 1]
    r_minor = np.corrcoef(hist, np.roll(MINOR, rel))[0, 1]
    tonic, minor = (rel, True) if r_minor > r_major + 0.05 else (major, False)
    snap_to_key.confidence = float(fit - fit2)  # share of the singing that sets the two best scales apart
    snap_to_key.guess = NAMES[tonic] + ("m" if minor else "")
    rival_name = NAMES[major2]
    if not key and ASK and snap_to_key.confidence < 0.08:
        try:
            ans = input(f"\n  The key isn't clear from the singing: best guess {snap_to_key.guess}, close behind {rival_name} major.\n"
                        f"  If you know the song's key, type it (e.g. Bb, F#m), or press Enter to keep the guess: ").strip()
        except EOFError:  # not run from a window someone can type into
            ans = ""
        key = ans or None
    if key:
        minor = key.endswith("m")
        tonic = NAMES.index(key.rstrip("m").replace("A#", "Bb").replace("D#", "Eb").replace("C#", "Db").replace("F#", "Gb").replace("G#", "Ab"))
    steps = [0, 2, 3, 5, 7, 8, 10] if minor else [0, 2, 4, 5, 7, 9, 11]
    scale = {(tonic + x) % 12 for x in steps}
    for n in notes:
        p = n[2]
        r = int(round(p))
        if r % 12 not in scale:
            alt = r + 1 if p > r else r - 1
            if alt % 12 in scale and abs(p - alt) < 0.8:
                r = alt
        n[2] = r
    return NAMES[tonic] + ("m" if minor else "")


# ---------------------------------------------------------------- 2. the beat
def find_beats(d, bpm_hint):
    y, sr = librosa.load(str(d / "accompaniment.wav"), sr=22050, mono=True)
    hop = 512
    oenv = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop)
    _, beats = librosa.beat.beat_track(onset_envelope=oenv, sr=sr, hop_length=hop, start_bpm=bpm_hint * 2 if bpm_hint else 120)
    bt = librosa.frames_to_time(beats, sr=sr, hop_length=hop)
    # the tracker locks to eighth notes or to quarters: work in eighths either way. With no hint, a fast
    # pulse (120+ a minute) is taken as eighths, so the song is written at 60-120 quarter notes a minute.
    ibi = np.median(np.diff(bt))
    per_quarter = 60.0 / bpm_hint if bpm_hint else (2 * ibi if 60 / ibi >= 120 else ibi)
    if abs(ibi - per_quarter) < abs(ibi - per_quarter / 2):
        bt = np.sort(np.concatenate([bt, (bt[:-1] + bt[1:]) / 2]))
    bt = savgol_filter(bt, 9, 1)  # smooth the jitter of the frame grid, without drifting
    # which eighth starts a bar (4/4 = 8 eighths): where the low end hits hardest
    S = np.abs(librosa.stft(y, hop_length=hop))
    low = librosa.onset.onset_strength(S=librosa.amplitude_to_db(S[:40]), sr=sr, hop_length=hop)
    fr = np.clip(librosa.time_to_frames(bt, sr=sr, hop_length=hop), 0, len(low) - 1)
    lb = low[fr]
    phase = int(np.argmax([lb[p::8].mean() for p in range(8)]))
    return bt, phase


# ---------------------------------------------------------------- 3. MIDI
def write_midi(notes, bt, phase, path, transpose, key, title):
    tpq = 480
    e8 = tpq // 2
    step = np.median(np.diff(bt))
    # extend the beat grid so every note is inside it
    first = min(n[0] for n in notes)
    last = max(n[1] for n in notes)
    pre = int(np.ceil(max(0.0, bt[0] - first) / step)) + 8
    post = int(np.ceil(max(0.0, last - bt[-1]) / step)) + 8
    grid = np.concatenate([bt[0] - step * np.arange(pre, 0, -1), bt, bt[-1] + step * np.arange(1, post + 1)])
    phase = (phase + pre) % 8
    # start the score at the bar line before the first note
    k_first = np.searchsorted(grid, first, side="right") - 1
    k0 = k_first - ((k_first - phase) % 8)
    pos = lambda t: np.interp(t, grid, np.arange(len(grid))) - k0  # in eighths from the first bar line

    events = []
    for s, e, p in notes:
        s -= 0.04  # the consonant starts a little before the pitch can be heard
        a = int(round(pos(s) * 2))  # 16ths
        b = int(round(pos(e) * 2))
        if b <= a:
            b = a + 1
        events.append([a, b, p + transpose])
    events.sort()
    clean = []
    for a, b, p in events:
        if clean and a < clean[-1][1]:
            if a <= clean[-1][0]:  # two notes snapped to the same 16th: keep the longer
                if b - a > clean[-1][1] - clean[-1][0]:
                    clean[-1] = [a, b, p]
                continue
            clean[-1][1] = a
        clean.append([a, b, p])
    # singing is legato: close gaps of up to an eighth between notes, so the sheet isn't full of tiny rests
    for k in range(len(clean) - 1):
        if 0 < clean[k + 1][0] - clean[k][1] <= 2:
            clean[k][1] = clean[k + 1][0]

    mid = mido.MidiFile(ticks_per_beat=tpq)
    meta = mido.MidiTrack()
    meta.append(mido.MetaMessage("track_name", name=title, time=0))
    meta.append(mido.MetaMessage("time_signature", numerator=4, denominator=4, time=0))
    if key:
        meta.append(mido.MetaMessage("key_signature", key=key, time=0))
    # tempo per eighth, following the band
    now = 0
    for k in range(k0, len(grid) - 1):
        uspq = int(round((grid[k + 1] - grid[k]) * 2 * 1e6))
        meta.append(mido.MetaMessage("set_tempo", tempo=uspq, time=(k - k0) * e8 - now))
        now = (k - k0) * e8
    mid.tracks.append(meta)

    tr = mido.MidiTrack()
    tr.append(mido.MetaMessage("track_name", name="Melody (right hand)", time=0))
    msgs = []
    s16 = tpq // 4
    # Karambit splits a one-track, one-channel MIDI between the hands at middle C. Putting the low notes on a
    # second channel makes it read the track per channel, by its name ("right hand"), so all of it stays right hand.
    for a, b, p in clean:
        ch = 1 if p < 60 else 0
        msgs.append((a * s16, 1, mido.Message("note_on", channel=ch, note=int(p), velocity=80, time=0)))
        msgs.append((b * s16, 0, mido.Message("note_off", channel=ch, note=int(p), velocity=0, time=0)))
    msgs.sort(key=lambda m: (m[0], m[1]))
    now = 0
    for tick, _, m in msgs:
        m.time = tick - now
        now = tick
        tr.append(m)
    mid.tracks.append(tr)
    mid.save(str(path))
    # where the MIDI's time 0 (its first bar line) falls in the recording, for check.py
    import json
    path.with_name("timing.json").write_text(json.dumps({"offset": float(grid[k0]), "transpose": transpose}))
    return clean


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("dir")
    ap.add_argument("--bpm-hint", type=float, default=None)
    ap.add_argument("--ask", action="store_true", help="ask for the key when the guess is unsure")
    ap.add_argument("--transpose", type=int, default=None,
                    help="semitones to shift; default: up an octave for a low (male) voice, none for a high one")
    ap.add_argument("--key", default=None)
    ap.add_argument("--name", default=None)
    a = ap.parse_args()
    d = Path(a.dir)
    global ASK
    ASK = a.ask
    notes, tune, found_key = find_notes(d, a.key)
    bt, phase = find_beats(d, a.bpm_hint)
    title = a.name or d.name
    if a.transpose is None:
        a.transpose = 12 if np.median([p for _, _, p in notes]) < 60 else 0
    clean = write_midi(notes, bt, phase, d / "melody.mid", a.transpose, a.key or found_key, title)
    if a.name:
        (d / (a.name + ".mid")).write_bytes((d / "melody.mid").read_bytes())
    ps = np.array([c[2] for c in clean])
    print(f"key {found_key} (sure by {snap_to_key.confidence:.2f}); tuning offset {tune * 100:+.0f} cents; {len(clean)} notes; range {librosa.midi_to_note(ps.min(), unicode=False)}-{librosa.midi_to_note(ps.max(), unicode=False)}"
          f" (after transposing {a.transpose:+d}); median beat {np.median(np.diff(bt)) * 2:.3f}s per quarter = {60 / (np.median(np.diff(bt)) * 2):.1f} bpm; bar phase {phase}")


if __name__ == "__main__":
    main()
