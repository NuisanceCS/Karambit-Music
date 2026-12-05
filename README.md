# Karambit

A piano practice app for Windows and Mac (also runs in a browser). Open sheet music and the notes fall toward an on-screen keyboard, with the real score scrolling along above. In **Wait for me** mode the song pauses until you play the right keys. It listens through the microphone, a MIDI keyboard, or your computer keys.

## Use it

- Open the **Library** and pick a practice song, or import a **MusicXML** (`.mxl`, `.musicxml`) or **MIDI** (`.mid`) file. You can also drag files onto the window. Imported songs stay in the library.
- Click **Mic off** (top right) to turn listening on, and put the laptop near the piano. If the wrong octave lights up, use **Settings → Calibrate microphone**.
- The top bar shows the song's current tempo, key and time signature, the progress bar has a timer, and **Marker** (M) / **Back** (B) let you return to a tricky spot.
- Songs with lyrics (most MusicXML from MuseScore, some MIDI files) show them karaoke-style in a bar under the keyboard.
- The **Edit lyrics** button (bottom left) lets you add, change or remove the words of an imported song by clicking notes in the sheet music (or rests, for words sung over silence: the rests are split to fit them), and give words their own colours. Edits are saved with the song and show in the sheet, the lyrics bar and exported videos.
- The **♫ button** (top left) opens a music theory page. Click anything on it to hear it.
  - **This song**: the open song's key, every chord it uses numbered in that key (I, IV, V, vi…), and the chord patterns it repeats. The numbers also show beside the chord names on the falling notes (Settings to turn off).
  - **Learn**: scales & keys, modes and other scales (pentatonic, blues…), all chords, inversions and left-hand patterns, the circle of fifths, intervals, rhythm, and a searchable glossary of markings and symbols.
  - **Practice**: note reading (play the note shown, through the mic, a MIDI keyboard or the computer keys), ear training (intervals and chords), and a rhythm tap-along that scores your timing.
- **Folders** in the library keep songs together (New folder, then a song's **Move** button, or drag songs onto a folder). Folders and the songs in them are always in A–Z order.
- MIDI files have no score of their own, so Karambit writes one from the notes (rests, ties, triplets, key changes, rolled chords and tremolos). MIDI exported from notation software comes out cleanest.
- The camera button opens the video page: a live preview, looks and effects for the falling notes, and credits. It exports the song as an MP4 video (720p to 4K, 24 to 60 fps) with a 2-second title intro, the sheet music (or the tab, for guitar songs) at the size you choose, the falling notes and the lyrics. It's saved to your Downloads folder.
- **Settings → Sound** picks the piano sound: a recorded grand piano (the default), a modelled piano, soft felt piano, electric piano, music box, organ, or the original simple sound.
- Guitar songs have recorded steel-string, nylon-string and clean electric guitars, and a heavy distorted electric for metal.
- Only have a PDF or photo of the music? Convert it to MusicXML with [Audiveris](https://github.com/Audiveris/audiveris/releases) (free), then open the `.mxl`.

Shortcuts: Space plays or pauses, R restarts, the arrow keys jump back or forward. A W S E D F T G Y H U J K play notes from your computer keyboard, and Z / X change the octave.

## Desktop app (Windows and Mac)

Karambit runs as a desktop app built with Electron.

- `npm install` once, then `npm start` opens the app for testing
- `npm run dist:win` builds a Windows installer into `dist/`
- Mac builds have to be made on a Mac. The GitHub workflow in `.github/workflows/build.yml` does this on GitHub's machines: run it from the Actions tab, or push a tag like `v0.1.0` to attach the builds to a Release.

The Mac app isn't signed with a paid Apple developer certificate, so the first time you open it, macOS will refuse. Right-click Karambit in Applications, choose **Open**, then confirm. If macOS says the app is "damaged", run `xattr -cr /Applications/Karambit.app` in Terminal once.

## Browser version

`node serve.js`, then open http://localhost:5173. The microphone needs `localhost` or an `https://` address. It won't work on a plain `http://` address on your home network.

## Files

- `js/parsers.js` reads MIDI, MusicXML and `.mxl`, including repeats, endings and ties
- `js/midi2xml.js` writes sheet music (MusicXML) for MIDI files from their notes
- `js/lyrics-editor.js` is the lyrics editor
- `js/input.js` handles the microphone note detection, Web MIDI and computer keys
- `js/app.js` runs the timing, wait mode, scoring, loops and controls
- `js/renderer.js` draws the falling notes and keyboard
- `js/sheet.js` draws the sheet-music strip using [OpenSheetMusicDisplay](https://opensheetmusicdisplay.org/) (BSD-3, in `lib/`)
- `js/synth.js` makes the instrument sounds
- `js/video.js` and `js/mp4.js` make the MP4 video export (WebCodecs H.264 + AAC)
- `js/demo.js` holds the built-in public-domain practice songs
- `samples/salamander/` holds the recorded grand piano

## Licences

Karambit is released under the GNU GPL v3 (see `LICENSE`).

- Recorded grand piano: [Salamander Grand Piano](https://tonejs.github.io/audio/salamander/) by Alexander Holm, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). If you use this sound in a video or recording, credit it as "Salamander Grand Piano by Alexander Holm (CC BY 3.0)".
- Recorded guitars (`samples/guitar-*/`): from the [tonejs-instruments](https://github.com/nbrosowsky/tonejs-instruments) sample collection (CC BY 3.0). Steel-string: University of Iowa Electronic Music Studios. Nylon: "ClassicalGuitar-multisampled" by quartertone on Freesound (CC BY 4.0). Electric: Karoryfer Samples. See `samples/GUITAR-SOURCES.txt` for how to credit them in a video.
- Sheet music display: OpenSheetMusicDisplay, BSD-3 (`lib/OSMD-LICENSE.txt`).
