<p align="center"><img src="img/logo.png" width="120" alt="Karambit logo"></p>

<h1 align="center">Karambit</h1>

<p align="center"><b>Learn piano and guitar from the songs you love.</b><br>
Open sheet music, a MIDI file or a Guitar Pro tab, and Karambit turns it into falling notes that wait for you to play them, with the real score scrolling along above.</p>

<p align="center">Free and open source · Windows and Mac · no account, no ads, no subscription</p>

![Karambit playing Ode to Joy: the sheet music scrolls above the falling notes and the keyboard](docs/screenshots/piano.png)

---

## Download

Get the latest version from the **[Releases page](../../releases)**:

- **Windows:** download `Karambit Setup ….exe` and run it. Windows may show a "Windows protected your PC" warning because the app isn't signed: click **More info**, then **Run anyway**.
- **Mac:** download the `.dmg`, open it and drag Karambit to Applications. The Mac app isn't signed with a paid Apple certificate, so the first time you open it macOS will refuse. Right-click Karambit in Applications, choose **Open**, then confirm. If macOS says the app is "damaged", run `xattr -cr /Applications/Karambit.app` in Terminal once.

## What it does

### Practise piano
- **Wait for me:** the song stops at every note until you play the right keys. **Play along** keeps going in time, and **Listen** just plays it for you.
- Hears you through the **microphone** (no special hardware), a **MIDI keyboard**, or your computer keys.
- Practise the **right hand, left hand or both**, slow it down, stretch the falling notes for busy parts, and **loop** a hard passage.
- A **sustain pedal** that follows the pedal marks in the file.

### Practise guitar
- A full fretboard with the notes, or the chord shapes, coming towards you. Any tuning, with a capo.
- Opens **Guitar Pro** files (`.gp`, `.gpx`, `.gp5`, `.gp4`, `.gp3`) with all their parts, plus a tab strip with bends, slides and palm mutes.
- The **band** plays along: the other instruments in a Guitar Pro file play around your part, in time with you.
- A built-in **tuner**, and a setting for slightly out-of-tune guitars.

![Guitar mode in Chords view: the chords coming up, the strumming pattern, the fretboard and the words](docs/screenshots/guitar.png)

### Your music
- Opens **MusicXML** (`.mxl`, `.musicxml`), **MIDI** (`.mid`) and **Guitar Pro** files. Drag them onto the window, and they stay in your library, in folders.
- **MIDI files get real sheet music:** Karambit writes the score from the notes, with rests, ties, triplets and key changes.
- **Transpose** any song into another key in one click. The sheet music, falling notes, guitar frets and chords all follow.
- **Lyrics** show karaoke-style. The **lyrics editor** lets you add or fix the words by clicking notes in the sheet music.
- The **score page** shows the whole piece on one page. Click anywhere to play from there.

### Learn the theory
- **This song:** its key, every chord numbered (I, IV, V, vi…), and the patterns it repeats.
- **Lessons** on scales, modes, chords, inversions, the circle of fifths, intervals and rhythm. Click anything to hear it.
- **Practice games:** note reading, ear training and a rhythm tap-along.

![The music theory page: a scale on the fretboard and the chords in its key](docs/screenshots/theory.png)

### Make videos and share
- **Video studio:** export a piano or guitar tutorial video as an MP4 (720p to 4K, up to 60 fps). It has a title intro, the sheet music or tab, falling notes, lyrics, your own colours and backgrounds, and a live preview.
- **Thumbnails and screenshots:** save the title card at 1440p for YouTube, or any frame of the video.
- **Export** sheet music as PDF, MIDI or MusicXML (with either hand left out if you like), guitar tab as PDF, Guitar Pro, MIDI or text, and lyrics as text or SRT subtitles.

![The video studio: a live preview of the video with its looks, colours and effects](docs/screenshots/video-studio.png)

### Sounds
A recorded grand piano, plus felt piano, electric piano, music box and organ. Recorded steel-string, nylon and electric guitars, plus a heavy distorted electric for metal.

## Getting started

1. Open **Your songs** and pick one of the built-in practice songs, or drag in your own file.
2. Click **Mic off** (top right) to turn listening on, and put your laptop near the instrument. If the wrong octave lights up, use **Settings → Calibrate microphone**.
3. Press **Space** and play.

**Shortcuts:** Space plays or pauses, R restarts, and the arrow keys jump back or forward. M puts down a marker and B jumps back to it. A W S E D F T G Y H U J K play notes from your computer keyboard, and Z / X change the octave.

**Where to find music:** [MuseScore](https://musescore.com) has a lot of free sheet music (download it as MusicXML or MIDI). Only have a PDF or photo of the music? Convert it to MusicXML with [Audiveris](https://github.com/Audiveris/audiveris/releases) (free), then open the `.mxl`.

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
| `tools/transcribe/` | an optional tool that turns sung vocals into a melody MIDI |

## Licences

Karambit is released under the **GNU GPL v3** (see `LICENSE`).

It's built on these, with thanks:
- **Sheet music:** [OpenSheetMusicDisplay](https://opensheetmusicdisplay.org/), BSD-3 (`lib/OSMD-LICENSE.txt`).
- **Tabs, Guitar Pro files and the band:** [alphaTab](https://www.alphatab.net/) by Daniel Kuschny and contributors, MPL-2.0 (`lib/alphaTab-LICENSE.txt`). Music font: Bravura by Steinberg, SIL OFL (`lib/font/Bravura-OFL.txt`).
- **Band instruments:** the SONiVOX General MIDI SoundFont, Apache 2.0 (`lib/soundfont/LICENSE-sonivox.txt`).
- **Grand piano:** [Salamander Grand Piano](https://tonejs.github.io/audio/salamander/) by Alexander Holm, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). If you use this sound in a video or recording, credit it as "Salamander Grand Piano by Alexander Holm (CC BY 3.0)".
- **Guitars** (`samples/guitar-*/`): from the [tonejs-instruments](https://github.com/nbrosowsky/tonejs-instruments) collection, CC BY 3.0. Steel-string: University of Iowa Electronic Music Studios. Nylon: "ClassicalGuitar-multisampled" by quartertone on Freesound (CC BY 4.0). Electric: Karoryfer Samples. See `samples/GUITAR-SOURCES.txt` for how to credit them in a video.
