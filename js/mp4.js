// A small MP4 writer for one H.264 video track and one AAC (or Opus) audio track, fed by WebCodecs.
// Samples are kept in memory, then written as: ftyp, mdat (all samples), moov (the index).
(function () {
  const P = (window.PIANO = window.PIANO || {});

  // ---- byte helpers
  const u8 = (n) => [n & 255];
  const u16 = (n) => [(n >> 8) & 255, n & 255];
  const u24 = (n) => [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const u64 = (n) => [...u32(Math.floor(n / 2 ** 32)), ...u32(n >>> 0)];
  const i32 = (n) => u32(n < 0 ? n + 2 ** 32 : n);
  const str = (s) => [...s].map((c) => c.charCodeAt(0));
  const fixed16 = (n) => u32(Math.round(n * 65536));
  const MATRIX = [...u32(0x00010000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x00010000), ...u32(0), ...u32(0), ...u32(0), ...u32(0x40000000)];

  function flat(parts) {
    let len = 0;
    for (const p of parts) len += p.length;
    const out = new Uint8Array(len);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
  // box(type, ...children) where children are byte arrays or Uint8Arrays
  function box(type, ...kids) {
    const body = flat(kids.map((k) => (k instanceof Uint8Array ? k : Uint8Array.from(k))));
    return flat([Uint8Array.from([...u32(body.length + 8), ...str(type)]), body]);
  }
  const full = (type, version, flags, ...kids) => box(type, [version, ...u24(flags)], ...kids);

  // MPEG-4 descriptor with its size in the 4-byte "expandable" form
  function desc(tag, body) {
    const n = body.length;
    return [tag, 0x80 | ((n >> 21) & 127), 0x80 | ((n >> 14) & 127), 0x80 | ((n >> 7) & 127), n & 127, ...body];
  }

  class Mp4Writer {
    // video: { width, height, fps }, audio: { sampleRate, channels, codec: 'aac' | 'opus' } (audio optional)
    constructor(video, audio) {
      this.video = { ...video, timescale: 90000, samples: [], description: null };
      this.audio = audio ? { ...audio, timescale: audio.sampleRate, samples: [], description: null } : null;
    }
    addVideo(chunk, meta) {
      if (meta && meta.decoderConfig && meta.decoderConfig.description) this.video.description = new Uint8Array(meta.decoderConfig.description);
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      this.video.samples.push({ data, pts: chunk.timestamp, key: chunk.type === 'key' });
    }
    addAudio(chunk, meta) {
      if (meta && meta.decoderConfig && meta.decoderConfig.description) this.audio.description = new Uint8Array(meta.decoderConfig.description);
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      this.audio.samples.push({ data, pts: chunk.timestamp, dur: chunk.duration });
    }

    // ---- sample tables
    videoTables(offsets) {
      const v = this.video, n = v.samples.length;
      const frameDur = Math.round(v.timescale / v.fps);
      // Decode times are evenly spaced; presentation times come from the encoder (they differ only with B-frames)
      const toTs = (us) => Math.round((us * v.timescale) / 1e6);
      const offs = v.samples.map((s, i) => toTs(s.pts) - i * frameDur);
      const shift = offs.reduce((m, o) => Math.max(m, -o), 0);
      const needCtts = offs.some((o) => o + shift !== 0);
      const stts = full('stts', 0, 0, u32(1), u32(n), u32(frameDur));
      const keys = v.samples.map((s, i) => (s.key ? i + 1 : 0)).filter(Boolean);
      const stss = full('stss', 0, 0, u32(keys.length), keys.flatMap(u32));
      const ctts = needCtts ? full('ctts', 0, 0, u32(n), offs.flatMap((o) => [...u32(1), ...u32(o + shift)])) : null;
      return { stts, stss, ctts, shift, duration: n * frameDur, tables: this.common(v.samples, offsets) };
    }
    audioTables(offsets) {
      const a = this.audio;
      const durs = a.samples.map((s, i) => {
        if (s.dur) return Math.round((s.dur * a.timescale) / 1e6);
        const next = a.samples[i + 1];
        return next ? Math.round(((next.pts - s.pts) * a.timescale) / 1e6) : 1024;
      });
      // run-length encode the durations
      const runs = [];
      for (const d of durs) {
        if (runs.length && runs[runs.length - 1][1] === d) runs[runs.length - 1][0]++;
        else runs.push([1, d]);
      }
      const stts = full('stts', 0, 0, u32(runs.length), runs.flatMap(([c, d]) => [...u32(c), ...u32(d)]));
      return { stts, duration: durs.reduce((x, y) => x + y, 0), tables: this.common(a.samples, offsets) };
    }
    common(samples, offsets) {
      const n = samples.length;
      const stsc = full('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1)); // one sample per chunk
      const stsz = full('stsz', 0, 0, u32(0), u32(n), samples.flatMap((s) => u32(s.data.length)));
      const big = offsets.length && offsets[offsets.length - 1] > 0xffffffff;
      const stco = big ? full('co64', 0, 0, u32(n), offsets.flatMap(u64)) : full('stco', 0, 0, u32(n), offsets.flatMap(u32));
      return [stsc, stsz, stco];
    }

    videoTrak(t, movieDur) {
      const v = this.video;
      const avc1 = box('avc1',
        [0, 0, 0, 0, 0, 0], u16(1), // reserved, data reference index
        new Array(16).fill(0), u16(v.width), u16(v.height), fixed16(72), fixed16(72), u32(0), u16(1),
        new Array(32).fill(0), u16(0x18), u16(0xffff),
        box('avcC', v.description));
      const stbl = box('stbl', full('stsd', 0, 0, u32(1), avc1), t.stts, t.stss, ...(t.ctts ? [t.ctts] : []), ...t.tables);
      const edts = t.shift ? box('edts', full('elst', 0, 0, u32(1), u32(movieDur), u32(t.shift), u16(1), u16(0))) : null;
      return box('trak',
        full('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(movieDur), u32(0), u32(0), u16(0), u16(0), u16(0), u16(0), MATRIX, fixed16(v.width), fixed16(v.height)),
        ...(edts ? [edts] : []),
        box('mdia',
          full('mdhd', 0, 0, u32(0), u32(0), u32(v.timescale), u32(t.duration), u16(0x55c4), u16(0)),
          full('hdlr', 0, 0, u32(0), str('vide'), u32(0), u32(0), u32(0), str('VideoHandler'), [0]),
          box('minf',
            full('vmhd', 0, 1, u16(0), u16(0), u16(0), u16(0)),
            box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
            stbl)));
    }
    audioTrak(t, movieDur) {
      const a = this.audio;
      let entry;
      if (a.codec === 'opus') {
        const pre = a.description && a.description.length >= 12 ? a.description[10] | (a.description[11] << 8) : 312;
        entry = box('Opus', [0, 0, 0, 0, 0, 0], u16(1), u32(0), u32(0), u16(a.channels), u16(16), u16(0), u16(0), u32(a.sampleRate * 65536),
          box('dOps', [0], u8(a.channels), u16(pre), u32(a.sampleRate), u16(0), [0]));
      } else {
        let asc = a.description;
        if (!asc || !asc.length) {
          const idx = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000].indexOf(a.sampleRate);
          const v = (2 << 11) | (Math.max(0, idx) << 7) | (a.channels << 3);
          asc = Uint8Array.from(u16(v));
        }
        const dcd = desc(0x04, [0x40, 0x15, ...u24(0), ...u32(0), ...u32(0), ...desc(0x05, [...asc])]);
        const esd = desc(0x03, [...u16(2), 0, ...dcd, ...desc(0x06, [2])]);
        entry = box('mp4a', [0, 0, 0, 0, 0, 0], u16(1), u32(0), u32(0), u16(a.channels), u16(16), u16(0), u16(0), u32(a.sampleRate * 65536 >>> 0),
          full('esds', 0, 0, esd));
      }
      const stbl = box('stbl', full('stsd', 0, 0, u32(1), entry), t.stts, ...t.tables);
      return box('trak',
        full('tkhd', 0, 3, u32(0), u32(0), u32(2), u32(0), u32(movieDur), u32(0), u32(0), u16(0), u16(1), u16(0x0100), u16(0), MATRIX, u32(0), u32(0)),
        box('mdia',
          full('mdhd', 0, 0, u32(0), u32(0), u32(a.timescale), u32(t.duration), u16(0x55c4), u16(0)),
          full('hdlr', 0, 0, u32(0), str('soun'), u32(0), u32(0), u32(0), str('SoundHandler'), [0]),
          box('minf',
            full('smhd', 0, 0, u16(0), u16(0)),
            box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
            stbl)));
    }

    // Build the file. Returns a Blob (the sample data is not copied again).
    finish() {
      const v = this.video, a = this.audio;
      if (!v.samples.length) throw new Error('No video frames were made.');
      if (!v.description) throw new Error('The video encoder gave no H.264 settings (avcC).');
      const ftyp = box('ftyp', str('isom'), u32(512), str('isom'), str('iso2'), str('avc1'), str('mp41'));
      // mdat with a 64-bit size so files over 4 GB still work
      let dataLen = 0;
      for (const s of v.samples) dataLen += s.data.length;
      if (a) for (const s of a.samples) dataLen += s.data.length;
      const mdatHead = Uint8Array.from([...u32(1), ...str('mdat'), ...u64(dataLen + 16)]);
      let pos = ftyp.length + mdatHead.length;
      const vOff = v.samples.map((s) => { const o = pos; pos += s.data.length; return o; });
      const aOff = a ? a.samples.map((s) => { const o = pos; pos += s.data.length; return o; }) : [];
      const vt = this.videoTables(vOff);
      const at = a && a.samples.length ? this.audioTables(aOff) : null;
      const movieDur = Math.round(Math.max(vt.duration / v.timescale, at ? at.duration / a.timescale : 0) * 1000);
      const moov = box('moov',
        full('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(movieDur), fixed16(1), u16(0x0100), u16(0), u32(0), u32(0), MATRIX, new Array(24).fill(0), u32(at ? 3 : 2)),
        this.videoTrak(vt, movieDur),
        ...(at ? [this.audioTrak(at, movieDur)] : []));
      const parts = [ftyp, mdatHead, ...v.samples.map((s) => s.data), ...(a ? a.samples.map((s) => s.data) : []), moov];
      return new Blob(parts, { type: 'video/mp4' });
    }
  }

  P.Mp4Writer = Mp4Writer;
})();
