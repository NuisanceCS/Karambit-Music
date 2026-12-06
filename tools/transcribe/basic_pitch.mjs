// Basic Pitch (Spotify, Apache-2.0) on one part of a song, run by Node with the copy Karambit ships
// (lib/basic-pitch): the same detector as the editor's Find notes, with the same tidying.
//
// Usage: node basic_pitch.mjs <audio.f32> <out.json> [more 0-1]
// <audio.f32>: raw 32-bit floats, one channel, 22050 Hz (song_to_parts.py writes it).
// <out.json>: [{p, a, b, amp}] — the pitch, start and end in seconds, how strongly it sounds.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const HERE = dirname(fileURLToPath(import.meta.url));
const LIB = join(HERE, '..', '..', 'lib', 'basic-pitch');
const require = createRequire(import.meta.url);
const tf = require(join(LIB, 'tf.min.js'));
globalThis.window = globalThis;
globalThis.tf = tf;
vm.runInThisContext(readFileSync(join(LIB, 'basic-pitch.js'), 'utf8'));
const L = globalThis.BasicPitchLib;

const [, , inPath, outPath, moreArg] = process.argv;
const more = moreArg == null ? 0.5 : +moreArg;
const raw = readFileSync(inPath);
const audio = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);

await tf.setBackend('cpu');
const json = JSON.parse(readFileSync(join(LIB, 'model.json'), 'utf8'));
const w = readFileSync(join(LIB, 'group1-shard1of1.bin'));
const model = tf.loadGraphModel(tf.io.fromMemory({
  modelTopology: json.modelTopology, weightSpecs: json.weightsManifest[0].weights,
  weightData: w.buffer.slice(w.byteOffset, w.byteOffset + w.byteLength), format: json.format,
  generatedBy: json.generatedBy, convertedBy: json.convertedBy, signature: json.signature, userDefinedMetadata: json.userDefinedMetadata,
}));
await model;
const bp = new L.BasicPitch(model);
const F = [], O = [];
let shown = -1;
await bp.evaluateModel(audio, (f, o) => { F.push(...f); O.push(...o); }, (p) => {
  const pc = Math.floor(p * 10);
  if (pc !== shown) { shown = pc; process.stdout.write(`${pc * 10}% `); }
});
process.stdout.write('\n');

// (as the editor does it: the slider's middle, then only the clearest overtones taken out)
const onset = 0.6 - 0.35 * more, frame = 0.4 - 0.22 * more;
const ns = L.noteFramesToTime(L.outputToNotesPoly(F, O, onset, frame, 5))
  .map((n) => ({ p: n.pitchMidi, a: n.startTimeSeconds, b: n.startTimeSeconds + n.durationSeconds, amp: n.amplitude }))
  .filter((n) => n.p >= 21 && n.p <= 108)
  .sort((x, y) => x.a - y.a);
const ghost = 0.85 - 0.45 * more;
const maxLen = ns.reduce((m, x) => Math.max(m, x.b - x.a), 0);
const near = (n) => {
  const out = [];
  for (const m of ns) { if (m.a > n.b) break; if (m.a >= n.a - maxLen && m.b > n.a) out.push(m); }
  return out;
};
const over = (n, m) => m.a <= n.a + 0.03 && m.b >= n.a + 0.7 * (n.b - n.a) && n.amp <= m.amp * ghost;
const kept = ns.filter((n) => !near(n).some((m) => m !== n && [12, 19, 24].includes(n.p - m.p) && over(n, m)));
writeFileSync(outPath, JSON.stringify(kept));
console.log(`${kept.length} notes`);
