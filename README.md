<p align="center"><img src="img/logo.png" width="120" alt="Karambit logo"></p>

<h1 align="center">Karambit</h1>

<p align="center">Learn piano and guitar from the songs you actually want to play.<br>
Open sheet music, a MIDI file or a Guitar Pro tab and the notes fall towards the keys, with the real score scrolling along above. It waits for you to play each one.</p>

<p align="center">Free and open source, for Windows and Mac.</p>

![Karambit playing Ode to Joy, with the sheet music above the falling notes and the keyboard](docs/screenshots/piano.png)

---

## Download

Grab the latest version from the [Releases page](../../releases).

- **Windows:** download `Karambit Setup ….exe` and run it. The app isn't signed, so Windows may say "Windows protected your PC". Click **More info**, then **Run anyway**.
- **Mac:** download the `.dmg`, open it and drag Karambit to Applications. The app isn't signed with a paid Apple certificate, so macOS will refuse to open it the first time. Right-click Karambit in Applications, choose **Open** and confirm. If it says the app is "damaged", run `xattr -cr /Applications/Karambit.app` in Terminal once.

## What it does

### Practice piano
- **Wait for me** stops the song at every note until you play the right keys. **Play along** keeps going in time, and **Listen** just plays it for you.
- Plug in a MIDI keyboard, play into your microphone, or use your computer keys. You can connect a guitar too, through a mic or an audio interface.
- Practice both hands, or the right and left hand on their own. Slow it down, stretch the notes out when a part gets busy, and loop the bit you keep messing up.
- Opens MusicXML (`.mxl`, `.musicxml`, `.xml`), MIDI (`.mid`, `.midi`) and Guitar Pro files.

![Liszt's La Campanella in Karambit, with the chord names beside the falling notes](docs/screenshots/la-campanella.webp)

### Practice guitar
- The whole fretboard, with the notes or the chord shapes coming at you. Any tuning, with or without a capo.
- Opens Guitar Pro files (`.gp`, `.gpx`, `.gp5`, `.gp4`, `.gp3`) with all their parts, and chord sheets (`.txt`, ChordPro). The tab scrolls along the top with bends, slides and palm mutes.
- The band plays the rest of a Guitar Pro file around your part and keeps in time with you. Turn it on or off, set its volume, or mute single instruments.
- A built-in tuner, and a setting for guitars that are slightly out of tune.

![Guitar mode in the chords view, with the chords coming up, the strumming pattern, the fretboard and the words](docs/screenshots/guitar.png)

### Your music
- Drag files onto the window and they stay in your library. You can sort them into folders.
- MIDI files get proper sheet music. Karambit writes the score from the notes, rests, ties, triplets and key changes included.
- Play piano pieces on guitar and guitar pieces on piano. A piano piece gets its own tab, and a guitar part gets sheet music for both hands.
- Move any song into another key with one click. The sheet music, falling notes, frets and chords all change with it.
- Lyrics show up karaoke-style, and you can add or fix the words yourself by clicking notes in the sheet music.
- The score page shows the whole piece on one page. Click anywhere on it to play from there.

### Learn some theory
- See the key of the song you have open, every chord in it numbered (I, IV, V, vi…), and the progressions it repeats.
- Lessons on scales, modes, chords, inversions, the circle of fifths, intervals and rhythm. Click anything to hear it.
- Practice note reading, train your ear, or tap along to rhythms.

![The music theory page, with a scale on the fretboard and the chords in its key](docs/screenshots/theory.png)

### Make videos
- Turn any song into a piano or guitar tutorial video (MP4, 720p up to 4K, up to 60 fps), with a title intro, the sheet music or tab, the falling notes and the lyrics. Pick your own colours and background and watch the preview change as you go.
- Save a 1440p thumbnail of the title card for YouTube, or a screenshot of any frame.
- Export sheet music as PDF, MIDI or MusicXML (leave out either hand if you want), tab as PDF, Guitar Pro, MIDI or text, and lyrics as text or SRT subtitles.

![The video studio, with a live preview of the video and its colour and effect settings](docs/screenshots/video-studio.png)

### Sounds
A recorded grand piano, plus felt piano, electric piano, music box and organ. Recorded steel-string, nylon and electric guitars, and a distorted electric for heavier stuff.

## Getting started

1. Open **Library** and pick one of the built-in songs, or drag in your own file.
2. Click **Mic off** (top right) to start listening, and put your laptop near your instrument. If the wrong octave lights up, go to **Settings → Calibrate microphone**.
3. Press Space and play.

Shortcuts: Space plays or pauses, R restarts, and the arrow keys jump back or forward. M drops a marker and B jumps back to it. A W S E D F T G Y H U J K play notes from your computer keyboard, and Z / X change the octave.

Looking for music? [MuseScore](https://musescore.com) has loads of free sheet music you can download as MusicXML or MIDI. If you only have a PDF or a photo, convert it to MusicXML with [Audiveris](https://github.com/Audiveris/audiveris/releases) (free) and open the `.mxl`.

## For developers

Karambit is plain JavaScript (no framework or build step) running in Electron.

- `npm install` once, then `npm start` to run the app.
- `npm run dist:win` builds the Windows installer into `dist/`.
- Mac builds have to be made on a Mac. The workflow in `.github/workflows/build.yml` builds both on GitHub's machines. Run it from the Actions tab, or push a tag like `v0.3.0` to attach the builds to a Release.
- Browser version: `node serve.js`, then open http://localhost:5173. The microphone needs `localhost` or an `https://` address.

| File | What it does |
| --- | --- |
| `js/app.js` | timing, wait mode, scoring, loops and controls |
| `js/parsers.js` | reads MIDI, MusicXML and `.mxl` (repeats, endings, ties) |
| `js/guitarpro.js` | reads Guitar Pro files through alphaTab |
| `js/midi2xml.js` | writes sheet music for MIDI files |
| `js/transpose.js` | moves songs into other keys |
| `js/input.js` | microphone pitch detection, Web MIDI and computer keys |
| `js/renderer.js`, `js/guitar-view.js` | draw the falling notes, keyboard and fretboard |
| `js/sheet.js`, `js/score-view.js` | the sheet music strip and the score page |
| `js/synth.js`, `js/band.js` | instrument sounds and the band player |
| `js/video.js`, `js/video-studio.js`, `js/mp4.js` | the video studio and MP4 export (WebCodecs) |
| `js/export.js` | PDF, MIDI, MusicXML, Guitar Pro and lyrics export |
| `js/lyrics-editor.js` | the lyrics editor |
| `js/theory*.js` | the music theory pages |
| `tools/transcribe/` | optional tools you install yourself: **Song to parts** splits a song and finds each instrument's notes with a model made for it (see `docs/better-note-detection.md`), and **Song to melody** turns sung vocals into a melody MIDI |

## Licences

Karambit is released under the **GNU GPL v3** (see `LICENSE`).

It's built on these, with thanks:
- **Sheet music:** [OpenSheetMusicDisplay](https://opensheetmusicdisplay.org/), BSD-3 (`lib/OSMD-LICENSE.txt`).
- **Tabs, Guitar Pro files and the band:** [alphaTab](https://www.alphatab.net/) by Daniel Kuschny and contributors, MPL-2.0 (`lib/alphaTab-LICENSE.txt`). Music font: Bravura by Steinberg, SIL OFL (`lib/font/Bravura-OFL.txt`).
- **Band instruments:** the SONiVOX General MIDI SoundFont, Apache 2.0 (`lib/soundfont/LICENSE-sonivox.txt`).
- **Grand piano:** [Salamander Grand Piano](https://tonejs.github.io/audio/salamander/) by Alexander Holm, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). If you use this sound in a video or recording, credit it as "Salamander Grand Piano by Alexander Holm (CC BY 3.0)".
- **Guitars** (`samples/guitar-*/`): from the [tonejs-instruments](https://github.com/nbrosowsky/tonejs-instruments) collection, CC BY 3.0. Steel-string: University of Iowa Electronic Music Studios. Nylon: "ClassicalGuitar-multisampled" by quartertone on Freesound (CC BY 4.0). Electric: Karoryfer Samples. See `samples/GUITAR-SOURCES.txt` for how to credit them in a video.
- **Skill progression pieces** (`songs/`): editions from the [Mutopia Project](https://www.mutopiaproject.org), public domain, except Chopin's Nocturne Op. 9 No. 2, typeset by Renato Biolcati Rinaldi, [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). See `songs/SOURCES.txt`.
