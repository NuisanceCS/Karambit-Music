# Better note detection (optional)

Karambit's editor has **✦ Find notes** built in. It uses one general model (Spotify's Basic Pitch)
that listens to the whole mix at once. It's quick and works well when a song is sparse, but in busy
parts it misses a lot, and it can't tell a voice from an organ from a bass.

If you want more, you can install a set of free models on your own computer. They don't ship with
Karambit because together they're several gigabytes. **Song to parts** then:

1. splits the song into vocals, piano, bass, guitar and "other" (Demucs, by Meta),
2. hands each part to a model built for it:
   - vocals: CREPE, a pitch tracker made for single voices,
   - piano: Transkun, a piano transcription model (or ByteDance's older one, kept as a backup),
   - bass, guitar and other: Basic Pitch, but on each part by itself instead of the whole mix,
3. writes one MIDI file with a track per part, which opens in the editor as ghost notes you can
   draw over.

On a computer with an NVIDIA graphics card a 4-minute song takes about 4 minutes. Without one
it runs on the processor and takes a good deal longer (expect 15-30 minutes).

## What you need

| | Size | Where from |
|---|---|---|
| Python 3.10 or newer | ~30 MB | [python.org](https://www.python.org/downloads/). On Windows, tick "Add python.exe to PATH" in the installer. |
| Node.js (LTS) | ~30 MB | [nodejs.org](https://nodejs.org) |
| The Karambit source folder | ~150 MB | this GitHub repository (Code → Download ZIP), unzipped anywhere |
| Python packages | ~1 GB, or ~3.5 GB with the NVIDIA build of PyTorch | installed in step 2 |
| Piano model (Transkun) | ~51 MB | comes with its package, step 3 |
| Demucs split model | 55 MB | downloads itself the first time you run it |
| *Optional:* the older piano model | 172 MB | Zenodo, see [the backup](#backup-the-older-piano-model) |

All of it stays inside the `tools/transcribe` folder (plus Python's own cache), so deleting that
folder's `.venv` and `models` removes it again.

## Setup (once)

Open PowerShell (or Terminal on a Mac) in the Karambit folder's `tools/transcribe` folder. On
Windows: open the folder in Explorer, click the address bar, type `powershell` and press Enter.

### 1. Make a Python environment

Windows:

```powershell
python -m venv .venv
```

Mac:

```bash
python3 -m venv .venv
```

### 2. Install the packages

**Windows with an NVIDIA card** (much faster): install PyTorch's CUDA build first. Go to
[pytorch.org/get-started](https://pytorch.org/get-started/locally/), pick Stable, Windows, Pip,
Python and the newest CUDA, and run the command it shows with `.venv\Scripts\python -m pip`
in place of `pip3`. It's about 3 GB.

**Everyone else** (Windows without NVIDIA, Mac): skip that; the next line installs the normal
PyTorch.

Then, Windows:

```powershell
.venv\Scripts\python -m pip install torch torchaudio numpy scipy soundfile mido librosa demucs torchcrepe
```

Mac:

```bash
.venv/bin/python -m pip install torch torchaudio numpy scipy soundfile mido librosa demucs torchcrepe
```

### 3. Install the piano model (Transkun)

Windows:

```powershell
.venv\Scripts\python -m pip install --no-deps transkun
.venv\Scripts\python -m pip install moduleconf pretty_midi mir_eval soxr
```

Mac: the same two lines with `.venv/bin/python`.

The model comes inside the package, so there's nothing else to download. (`--no-deps` skips the
parts of Transkun that are only for training it; one of them doesn't install on Windows.)

That's it. The Demucs model downloads itself the first time you split a song.

## Using it

**Windows:** drag a song (MP3, WAV, M4A, FLAC...) onto **Song to parts.bat** in the Karambit
folder, or double-click it and pick one. You can drop several at once.

**Mac:** from the `tools/transcribe` folder:

```bash
.venv/bin/python song_to_parts.py "/path/to/song.mp3"
```

It prints each step as it goes. When it's done, the `Song parts` folder in the Karambit folder has:

- `<song> - parts.mid`: a track per part that had something in it (quiet parts are skipped),
- `<song> - vocals.wav`: the singing on its own.

Add `--more 0.8` (closer to 1 finds more notes, closer to 0 fewer) to change how much Basic Pitch
keeps for the bass, guitar and other parts. It's the same as the slider in the editor.

To run it with options on Windows, use the same line from PowerShell in `tools/transcribe`, with
`.venv\Scripts\python` instead of `.venv/bin/python`.

### In Karambit

1. **Create → Edit a MIDI file** and pick `<song> - parts.mid`. Each part comes in as a
   **Found** part (Found vocals, Found piano...) shown as ghost notes in its own colour.
2. Under the recordings, drop the original song in as **Song** and `<song> - vocals.wav` as
   **Voice**, so you can hear what you're matching.
3. The MIDI file is written at a flat 120 BPM. Use **Find the beat** so the grid lines up with the
   song; the found notes stay where they are in time.
4. Draw your notes over the ghosts. **Alt+click** a ghost to copy it into the part you're drawing.
   Right-click a Found part's chip to keep all of it as the right hand, left hand, split at middle
   C, or its own part.

Found parts are never exported or played as part of the song; only what you draw or keep is.

## What to expect

- **Vocals** come out cleanest: about one note per sung syllable. Harmonies and backing vocals
  can add stray notes.
- **Piano** is very good when there's a real piano in the song. If there isn't, this part may be
  empty or pick up bits of other keyboard sounds.
- **Bass** is usually right on pitch but busy; slides and ghost notes show up as short notes.
- **Guitar and other** are the weakest. "Other" is everything left over (synths, strings, organ),
  so it's crowded. Wobbly sounds like organ tremolo or heavy vibrato get chopped into many short
  notes. Treat these as hints for where something is happening, not as notes to keep.
- **Drums** are split off and ignored.
- It finds notes, not a finished arrangement. You'll still go through the song by hand, but you
  start with most of the notes in the right place instead of an empty grid.

## Backup: the older piano model

Before Transkun, Song to parts used ByteDance's piano transcription model. It's slower, a little
less accurate in our tests and a bigger download, but it's been reliable for years. If Transkun
won't install or gives you trouble, use this instead:

1. Install its packages:

   ```powershell
   .venv\Scripts\python -m pip install piano-transcription-inference torchlibrosa matplotlib
   ```

2. Make a folder called `models` inside `tools/transcribe`, then download
   [the piano transcription checkpoint](https://zenodo.org/record/4034264/files/CRNN_note_F1%3D0.9677_pedal_F1%3D0.9186.pth?download=1)
   (172 MB, from Zenodo) into it and rename it to `piano_transcription.pth`:

   ```
   tools/transcribe/models/piano_transcription.pth
   ```

Song to parts uses Transkun when it's installed and this one when it isn't. With both installed,
add `--piano bytedance` to use this one for a song (or `--piano transkun` for the other).

## If something goes wrong

- *"The song tools aren't installed on this computer yet"*: step 1 hasn't been done, or it was done
  in a different folder. The `.venv` folder must be inside `tools/transcribe`.
- *"Node.js isn't installed"*: install it from nodejs.org, then close and reopen the window.
- *It says it's using the CPU but you have an NVIDIA card*: the normal PyTorch got installed.
  Run the command from pytorch.org (step 2) again; it replaces it.
- *Out of memory on the graphics card*: close games or other GPU-heavy apps and try again.
- *"No piano model installed"*: do step 3, or set up [the backup](#backup-the-older-piano-model).
- *The piano step fails with Transkun*: run the song again with `--piano bytedance` after setting up
  the backup.

## Credits

These are separate projects, each under its own licence (all free to use):
Demucs (Meta, MIT), CREPE / torchcrepe (MIT), Transkun (Yujia Yan, MIT), ByteDance piano transcription (MIT, model on Zenodo), Basic Pitch (Spotify, Apache 2.0), PyTorch (BSD), TensorFlow.js (Apache 2.0).
