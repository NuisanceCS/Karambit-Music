// Song library: imported files are kept inside the app (IndexedDB), so they show up in a list
// next to the built-in practice songs and open with one click.
(function () {
  const P = (window.PIANO = window.PIANO || {});
  const DB_NAME = 'keyfall'; // the app's old name; kept (like the keyfall.* settings) so saved songs carry over
  const STORE = 'songs';
  let dbp = null;

  function db() {
    if (!dbp) {
      dbp = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbp;
  }

  async function tx(mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(STORE, mode);
      const store = t.objectStore(STORE);
      const result = fn(store);
      t.oncomplete = () => resolve(result && 'result' in result ? result.result : result);
      t.onerror = () => reject(t.error);
    });
  }

  // Change one saved song in a single step (read and written in the same transaction), so two saves at once
  // (the words, the key, when it was last played) can't write over each other with an old copy
  async function update(id, change) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(STORE, 'readwrite');
      const store = t.objectStore(STORE);
      const g = store.get(id);
      g.onsuccess = () => { if (g.result) { change(g.result); store.put(g.result); } };
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  }

  // Works out what a file is from its first bytes and returns a song, or throws.
  // opts.lyricEdits: lyrics edited in Karambit, used in place of the file's
  // opts.name: the file's name. Plain text that isn't MusicXML is read as a chord sheet.
  // opts.track: which part of a Guitar Pro file
  async function parseBuffer(buf, opts = {}) {
    const magic = String.fromCharCode(...new Uint8Array(buf.slice(0, 4)));
    if (P.GuitarPro && P.GuitarPro.isGuitarPro(opts.name, new Uint8Array(buf.slice(0, 32)))) {
      return { kind: 'gp', song: P.GuitarPro.read(buf, opts.track, { lyricEdits: opts.lyricEdits || null }) };
    }
    if (magic === 'MThd') return { kind: 'midi', song: P.parseMidi(buf, opts) };
    if (magic.startsWith('PK')) return { kind: 'xml', song: await P.parseMxl(buf, opts) };
    const text = P.decodeText(new Uint8Array(buf));
    if (!/^\s*(<\?xml|<!DOCTYPE|<score-partwise|<score-timewise)/i.test(text.slice(0, 600)) && P.Guitar) {
      return { kind: 'chords', song: P.Guitar.parseChordSheet(text, opts.name || '') };
    }
    return { kind: 'xml', song: P.parseMusicXML(text, opts) };
  }
  const instrumentOf = (song) => (song.guitar || song.chordOnly ? 'guitar' : 'piano');

  // Did the library open? Now and then the saved library fails to open when the app starts and an empty one
  // stands in for it (the songs are still on disk; starting the app again opens them). The desktop app keeps a
  // note of how many songs there were, outside this storage: an empty library where there were songs is that.
  const desk = window.karambitDesktop;
  let lost = null, marked = -1;
  function checkLoaded(count) {
    if (!desk || !desk.libCheck || lost) return;
    if (count === 0) {
      const { mark, diskBytes } = desk.libCheck();
      if (mark ? mark.count > 0 : diskBytes > 300000) { lost = { expected: mark ? mark.count : null }; return; }
    }
    note(count);
  }
  function note(count) {
    if (!desk || !desk.libMark || lost || count === marked) return;
    marked = count;
    desk.libMark(count);
  }
  const countNow = () => tx('readonly', (s) => s.count());

  P.Library = {
    parseBuffer,

    async list() {
      let all;
      try { all = await tx('readonly', (s) => s.getAll()); } catch (e) {
        // (the saved library couldn't be opened at all, e.g. while another copy of Karambit has it open)
        if (!lost) { const c = desk && desk.libCheck ? desk.libCheck() : null; lost = { expected: c && c.mark ? c.mark.count : null }; }
        throw e;
      }
      // One-time update: songs imported before v0.2 were named from inside the file (often just
      // "Piano"); name them after the file instead.
      for (const e of all) {
        if (e.fileTitle) continue;
        e.title = e.fileName.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || e.title;
        e.fileTitle = true;
        await update(e.id, (x) => { x.title = e.title; x.fileTitle = true; });
      }
      checkLoaded(all.length);
      return all.map(({ data, ...meta }) => meta).sort((a, b) => (b.lastPlayed || b.added) - (a.lastPlayed || a.added));
    },
    // The library didn't open this time: { expected: how many songs it had (or null) }, else null
    get lost() { return lost; },
    reopen() { if (desk && desk.relaunch) desk.relaunch(); else location.reload(); },

    // Checks the file is readable, then stores it. Returns the new entry (with the parsed song).
    // opts.track / opts.part: one part of a Guitar Pro file (its index and name, added to the title)
    // opts.custom: a song made or opened in the note editor, listed under Create
    async add(file, opts = {}) {
      const buf = opts.buf || (await file.arrayBuffer());
      const { kind, song } = await parseBuffer(buf, { name: file.name, track: opts.track });
      const base = file.name.replace(/\.[^.]+$/, '');
      const entry = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
        title: (base.replace(/[_]+/g, ' ').trim() || song.title || 'Untitled') + (opts.part ? ' (' + opts.part + ')' : ''), // the file name; rename any time
        fileTitle: true,
        fileName: file.name,
        kind,
        instrument: instrumentOf(song), // which library it shows in: piano or guitar
        noteCount: song.notes.length || (song.chordList || []).length,
        added: Date.now(),
        lastPlayed: 0,
        data: buf,
      };
      if (opts.track != null) entry.gpTrack = opts.track;
      if (opts.custom) entry.custom = true; // (made in the note editor: listed under Create)
      await tx('readwrite', (s) => s.put(entry));
      note(await countNow());
      return { entry, song };
    },

    async open(id) {
      const entry = await tx('readonly', (s) => s.get(id));
      if (!entry) throw new Error('That song is no longer in your library.');
      let song;
      try {
        ({ song } = await parseBuffer(entry.data, { lyricEdits: entry.lyricEdits || null, name: entry.fileName, track: entry.gpTrack }));
      } catch (e) {
        if (!entry.lyricEdits) throw e;
        console.warn('Edited lyrics could not be applied; using the file as it is.', e);
        ({ song } = await parseBuffer(entry.data, { name: entry.fileName, track: entry.gpTrack }));
      }
      entry.lastPlayed = Date.now();
      await update(id, (e) => { e.lastPlayed = entry.lastPlayed; });
      song.keySetting = entry.transpose || null; // (the key it was moved to in Karambit)
      return { entry, song };
    },

    // Save lyrics edited in Karambit with the song (null puts the file's lyrics back)
    async saveLyrics(id, items) {
      const edits = items ? items.map((it) => ({
        mi: it.mi, q: it.q, g: it.g, part: it.part, staff: it.staff, verse: it.verse || 1,
        text: it.text, joinNext: !!it.joinNext, color: it.color || null, brk: !!it.brk,
      })) : null;
      await update(id, (entry) => { if (edits) entry.lyricEdits = edits; else delete entry.lyricEdits; });
    },
    // Save the key a song was moved to ({ semis, fifths }; null: the key it was written in)
    async saveKey(id, setting) {
      await update(id, (entry) => { if (setting) entry.transpose = { semis: setting.semis, fifths: setting.fifths, minor: setting.minor == null ? null : !!setting.minor }; else delete entry.transpose; });
    },

    // The song parsed from its file alone, ignoring edits
    async fileSong(id) {
      const entry = await tx('readonly', (s) => s.get(id));
      if (!entry) throw new Error('That song is no longer in your library.');
      return (await parseBuffer(entry.data, { name: entry.fileName, track: entry.gpTrack })).song;
    },

    // Which part of a Guitar Pro file the song plays
    async setTrack(id, track) {
      await update(id, (entry) => { entry.gpTrack = track; });
    },

    // Replace a MIDI song's notes with ones written in the note editor. The file as it was imported is kept
    // (once), so the edits can be undone; lyrics edited in Karambit go, as the new file carries the words.
    async saveNotes(id, buf, title) {
      await update(id, (entry) => {
        if (!entry.original) entry.original = { data: entry.data, fileName: entry.fileName, kind: entry.kind, lyricEdits: entry.lyricEdits || null, gpTrack: entry.gpTrack };
        entry.data = buf;
        entry.kind = 'midi';
        if (!/\.midi?$/i.test(entry.fileName)) entry.fileName = entry.fileName.replace(/\.[^.]+$/, '') + '.mid';
        if (title) entry.title = title;
        delete entry.lyricEdits;
        delete entry.gpTrack;
      });
    },
    // Back to the file as it was imported, before any note edits
    async restoreOriginal(id) {
      await update(id, (entry) => {
        const o = entry.original;
        if (!o) return;
        entry.data = o.data; entry.fileName = o.fileName; entry.kind = o.kind;
        if (o.lyricEdits) entry.lyricEdits = o.lyricEdits;
        if (o.gpTrack != null) entry.gpTrack = o.gpTrack;
        delete entry.original;
      });
    },

    async rename(id, title) {
      await update(id, (entry) => { entry.title = title; });
    },

    // Put a song in a folder (by name), or take it out of its folder (null)
    async setFolder(id, folder) {
      await update(id, (entry) => { if (folder) entry.folder = folder; else delete entry.folder; });
    },

    // Show a song in the piano or the guitar library
    async setInstrument(id, instrument) {
      await update(id, (entry) => { entry.instrument = instrument; });
    },

    async remove(id) {
      await tx('readwrite', (s) => s.delete(id));
      note(await countNow()); // (so emptying the library on purpose isn't taken for one that didn't open)
      // (and what the note editor keeps with it: the recordings, the found notes)
      try {
        const r = indexedDB.open('karambit-reference', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('audio', { keyPath: 'id' });
        r.onsuccess = () => { const d = r.result; const t = d.transaction('audio', 'readwrite'); t.objectStore('audio').delete(IDBKeyRange.bound(id, id + '|\uffff')); t.oncomplete = t.onerror = () => d.close(); };
      } catch (e) { /* nothing kept */ }
    },
  };
})();
