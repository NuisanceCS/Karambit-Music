"""Song -> melody MIDI, all steps in one go (what "Song to melody.bat" runs).

Usage: python song_to_melody.py [song files...]   (no files: a window opens to pick them)
For each song: separates the vocals, tracks the pitch, writes the melody, and makes a listening check.
Results go to the "Melodies" folder in the piano app folder:
  <song> - melody.mid          import into Karambit (Library > Import songs)
  <song> - melody check.wav    the singing with the melody played on top, to hear if it's right
"""
import re
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP = HERE.parent.parent
OUT = HERE / "out"
RESULTS = APP / "Melodies"
AUDIO = {".mp3", ".wav", ".m4a", ".flac", ".ogg", ".aac", ".wma", ".aiff", ".aif"}


def nice_name(stem):
    """'Artist - Song [Official Audio] (Lyrics)' -> 'Artist - Song'"""
    name = re.sub(r"\s*[\[(][^\])]*(official|audio|video|lyric|visuali[sz]er|hd|hq|4k|remaster)[^\])]*[\])]", "", stem, flags=re.I)
    return re.sub(r"\s+", " ", name).strip(" -_") or stem


def step(label, args):
    print(f"  {label}...", flush=True)
    t = time.time()
    r = subprocess.run([sys.executable, *map(str, args)], cwd=HERE)
    if r.returncode:
        raise RuntimeError(f"{label} failed (see the messages above)")
    print(f"  {label}: done in {time.time() - t:.0f} s", flush=True)


def pick_files():
    import tkinter as tk
    from tkinter import filedialog
    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    files = filedialog.askopenfilenames(title="Pick a song to turn its singing into a melody",
                                        filetypes=[("Audio", " ".join("*" + e for e in sorted(AUDIO))), ("All files", "*.*")])
    root.destroy()
    return [Path(f) for f in files]


def main():
    songs = [Path(a) for a in sys.argv[1:]] or pick_files()
    if not songs:
        print("No song picked.")
        return
    RESULTS.mkdir(exist_ok=True)
    made = []
    for song in songs:
        if not song.is_file() or song.suffix.lower() not in AUDIO:
            print(f"\nSkipping {song.name}: not an audio file ({', '.join(sorted(AUDIO))}).")
            continue
        name = nice_name(song.stem)
        work = OUT / song.stem
        print(f"\n{name}")
        print("  (this takes about 7 minutes for a 3-4 minute song)")
        try:
            if not (work / "vocals.wav").exists():
                step("Separating the singing from the music", ["separate.py", song, OUT])
            else:
                print("  Singing already separated (from an earlier run)")
            if not (work / "pitch.npz").exists():
                step("Following the pitch of the singing", ["pitch.py", work])
            else:
                print("  Pitch already tracked (from an earlier run)")
            step("Writing the melody", ["notes.py", work, "--ask", "--name", name + " - melody"])
            step("Making the listening check", ["check.py", work, name + " - melody"])
        except RuntimeError as e:
            print(f"  {e}")
            continue
        mid = RESULTS / f"{name} - melody.mid"
        wav = RESULTS / f"{name} - melody check.wav"
        mid.write_bytes((work / "melody.mid").read_bytes())
        wav.write_bytes((work / f"{name} - melody check.wav").read_bytes())
        made.append(mid)
        print(f"  Saved: {mid.name} and {wav.name}")
    if made:
        print(f"\nDone. Your melodies are in {RESULTS}")
        print("Import the .mid file into Karambit (Library > Import songs). Listen to the check .wav to hear how close it is.")
        subprocess.run(["explorer", str(RESULTS)])


if __name__ == "__main__":
    main()
