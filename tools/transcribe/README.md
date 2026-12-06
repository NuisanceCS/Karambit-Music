# Song tools

## Song to parts

Splits a song into vocals, piano, bass, guitar and the rest, and finds each part's notes with a
model made for it (CREPE for the voice, Transkun for the piano, with ByteDance's piano model as a
backup, Basic Pitch for the others).
Writes `Song parts/<song> - parts.mid` with a "Found: ..." track per part, which the editor opens
as ghost notes. Setup and use are in [docs/better-note-detection.md](../../docs/better-note-detection.md).

```powershell
.venv\Scripts\python song_to_parts.py "C:\path\to\song.mp3"   (optional: --more 0.8, --piano bytedance)
```

- `song_to_parts.py`: the whole run (Demucs htdemucs_6s split, then each part's model)
- `basic_pitch.mjs`: runs Basic Pitch in Node on one part, using the copy in `lib/basic-pitch`

# Song → melody MIDI

Turns the singing in a recording into a right-hand melody MIDI file to import into Karambit
(Library → Import songs). Runs locally on CPU; a 3–4 minute song takes about 7 minutes in all.

## The easy way

Drag a song onto **Song to melody.bat** in the piano app folder (or double-click it and pick one).
It runs every step below and puts two files in the `Melodies` folder there:
`<song> - melody.mid` to import into Karambit, and `<song> - melody check.wav`, the singing with
the melody played on top, to hear how close it is. It works out the tempo, key and octave itself,
and asks for the key only when the singing leaves it unclear. A song that has been run before skips
the slow steps.

## One-time setup

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install torch torchaudio numpy scipy soundfile mido demucs torchcrepe
```

The Demucs model (~320 MB) downloads from Hugging Face on first use, into `~/.cache/huggingface`.
`.venv/`, `models/` and `out/` are kept out of git.

## Each song by hand (run from this folder)

```powershell
.venv\Scripts\python separate.py "C:\path\to\song.mp3"
.venv\Scripts\python pitch.py "out\song"
.venv\Scripts\python notes.py "out\song" --name "Song - melody"   (optional: --key Bb --bpm-hint 62)
```

1. **separate.py**: splits the song into `vocals.wav` and `accompaniment.wav` (Demucs htdemucs_ft), ~3 min.
2. **pitch.py**: tracks the pitch of the vocals every 10 ms (CREPE, full model) into `pitch.npz`, ~3 min.
3. **notes.py**: turns the pitch track into notes and writes `melody.mid` (plus `<name>.mid`):
   - notes: periodicity + loudness gate, heavy median smoothing, about one note per syllable
     (sung words glide, so a syllable only splits where the singer clearly steps to a new note
     and holds it while still singing out); each note's pitch comes from its loud, clearly
     pitched part; big slides count as the note they reach (or leave); short scoops are folded
     into their note; octave slips fixed; pitches between two semitones snapped to the key
   - beat: librosa beat tracking on the accompaniment; bar lines where the low end hits hardest
   - notes snapped to 16ths of that beat; the tempo map follows the band, so it plays at the
     song's own pace; small gaps closed (legato); a low (male) voice is written an octave up,
     the usual way to play it on piano

4. **check.py**: `.venv\Scripts\python check.py "out\song" "Song"` writes `Song check.wav`,
   the separated vocals (a little left) with the melody played on top at the sung pitch (a little
   right). If the notes are right, the tones follow the voice.

Options worth setting:
- `--key`: the song's key (e.g. `Bb`, `Gm`). Left out, it's guessed from the steady sung notes
  (`--ask` asks when the guess is close). A wrong key makes in-between pitches snap the wrong way.
- `--bpm-hint`: the song's tempo, so the beat tracker picks quarter notes rather than eighths or
  halves. Left out, the song is written at 60-120 quarter notes a minute.
- `--transpose`: semitones to shift (default: +12 for a low voice, 0 for a high one).

## Limits

- Sung rhythm is looser than the beat, so verses come out busy (16ths, ties); choruses with held
  notes come out cleanest.
- Backing vocals or harmonies in the vocal stem can add stray notes.
- Assumes 4/4.
