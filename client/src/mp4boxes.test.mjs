import test from 'node:test';
import assert from 'node:assert/strict';
import { cutter, framesIn, holds, shapeOf, turnedInit, videoTrack } from './mp4boxes.ts';
import { turnBetween, turnGrey } from './upright.ts';

/** A box: its length, its name, and what is in it. */
const box = (name, ...inside) => {
  const body = inside.map((x) => (typeof x === 'number' ? new Uint8Array(x).fill(7) : x));
  const size = 8 + body.reduce((n, b) => n + b.length, 0);
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, size);
  for (let i = 0; i < 4; i++) out[4 + i] = name.charCodeAt(i);
  let at = 8;
  for (const b of body) {
    out.set(b, at);
    at += b.length;
  }
  return out;
};
const glue = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const moov = box('moov', box('mvhd', 100), box('trak', 300), box('trak', 200), box('mvex', 40));
const opening = glue(box('ftyp', 28), moov);
const frag = (n) => glue(box('moof', 100 + n), box('mdat', 5000 + n * 10));
const recording = glue(opening, frag(1), frag(2), frag(3));
/** Feeds a recording in lumps of the given sizes and gathers what comes out. */
const feed = (bytes, sizes) => {
  const cut = cutter();
  const out = [];
  for (let at = 0, i = 0; at < bytes.length; i++) {
    const n = sizes[i % sizes.length];
    out.push(...cut(bytes.slice(at, at + n)));
    at += n;
  }
  return out;
};

test('holds: finds a box directly inside another, and not one that is absent', () => {
  assert.equal(holds(moov, 'mvex'), true);
  assert.equal(holds(moov, 'trak'), true);
  assert.equal(holds(moov, 'mfra'), false);
  assert.equal(holds(box('moov', box('mvhd', 100)), 'mvex'), false);
});

test('a recording is cut into its opening part and its fragments, whole', () => {
  const out = feed(recording, [recording.length]);
  assert.deepEqual(out.map((c) => c.kind), ['init', 'fragment', 'fragment', 'fragment']);
  assert.deepEqual(out[0].bytes, opening);
  assert.deepEqual(out[1].bytes, frag(1));
  assert.deepEqual(out[3].bytes, frag(3));
});

test('where the lumps fall makes no difference: a byte at a time, or split inside a box\'s own length', () => {
  for (const sizes of [[1], [3], [7, 1, 900], [5000], [opening.length - 2, 6, 4]]) {
    const out = feed(recording, sizes);
    assert.deepEqual(out.map((c) => c.kind), ['init', 'fragment', 'fragment', 'fragment'], `lumps of ${sizes}`);
    assert.deepEqual(glue(...out.map((c) => c.bytes)), recording, `lumps of ${sizes}`);
  }
});

test('the opening part is handed over as soon as it is whole, before any fragment has come', () => {
  const cut = cutter();
  assert.deepEqual(cut(opening.slice(0, 50)), []);
  const out = cut(opening.slice(50));
  assert.deepEqual(out.map((c) => c.kind), ['init']);
  assert.deepEqual(cut(frag(1).slice(0, 200)), [], 'half a fragment is nothing yet');
});

test('a fragment keeps the small boxes that come with it, and the closing index is left out', () => {
  const extra = glue(opening, box('styp', 16), frag(1), box('prft', 24), frag(2), box('mfra', 60));
  const out = feed(extra, [64]);
  assert.deepEqual(out.map((c) => c.kind), ['init', 'fragment', 'fragment']);
  assert.deepEqual(out[1].bytes, glue(box('styp', 16), frag(1)));
  assert.deepEqual(out[2].bytes, glue(box('prft', 24), frag(2)));
});

test('a recording that cannot be cut is said to be unfit, once, and then nothing', () => {
  // An ordinary MP4: the video first, its index at the end.
  const plain = glue(box('ftyp', 28), box('mdat', 9000), box('moov', box('mvhd', 100), box('trak', 300)));
  const cut = cutter();
  // It is known from the first lump, long before the video box has all arrived.
  assert.deepEqual(cut(plain.slice(0, 5000)).map((c) => c.kind), ['unfit']);
  assert.deepEqual(cut(plain.slice(5000)), []);
  assert.deepEqual(cut(frag(1)), []);
  // An index that says nothing of fragments.
  assert.deepEqual(feed(glue(box('ftyp', 28), box('moov', box('mvhd', 100), box('trak', 300)), frag(1)), [4096]).map((c) => c.kind), ['unfit']);
  // Not an MP4 at all (WebM starts this way).
  assert.deepEqual(feed(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), [16]).map((c) => c.kind), ['unfit']);
  // A box that runs to the end of the file.
  const endless = glue(box('ftyp', 28), new Uint8Array([0, 0, 0, 0, 0x6d, 0x6f, 0x6f, 0x76, 1, 2, 3]));
  assert.deepEqual(feed(endless, [200]).map((c) => c.kind), ['unfit']);
});

test('the pictures in a fragment are counted on the track that holds the picture', () => {
  const u32 = (n) => new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
  const chars = (s) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));
  // A track: its number in tkhd (after the flags and two times), and what kind it is in hdlr (after the flags and a blank).
  const trak = (id, kind) => box('trak', box('tkhd', glue(u32(0), u32(0), u32(0), u32(id), new Uint8Array(60))), box('mdia', box('mdhd', 24), box('hdlr', glue(u32(0), u32(0), chars(kind), new Uint8Array(12)))));
  const init = glue(box('ftyp', 20), box('moov', box('mvhd', 100), trak(1, 'soun'), trak(2, 'vide'), box('mvex', 40)));
  assert.equal(videoTrack(init), 2);
  const traf = (id, samples) => box('traf', box('tfhd', glue(u32(0x020000), u32(id))), box('tfdt', 12), box('trun', glue(u32(0), u32(samples), new Uint8Array(samples * 4))));
  const fragment = glue(box('moof', box('mfhd', 8), traf(1, 47), traf(2, 24)), box('mdat', 900));
  assert.equal(framesIn(fragment, 2), 24, 'the picture, not the sound, though the sound comes in more pieces');
  assert.equal(framesIn(fragment, 1), 47);
  assert.equal(framesIn(glue(fragment, fragment), 2), 48, 'several fragments add up');
  assert.equal(framesIn(box('mdat', 50), 2), 0);
});

test('which way up a recording is shown is read from its opening part', () => {
  const n32 = (n) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, n);
    return b;
  };
  const name = (s) => Uint8Array.from(s, (ch) => ch.charCodeAt(0));
  const ONE = 0x10000;
  // tkhd: flags, two times, the number, a blank, how long, sixteen bytes of other things, nine numbers for the turn, width, height.
  const tkhd = (id, [a, b, c, d], w, h) =>
    box('tkhd', glue(n32(0), n32(0), n32(0), n32(id), n32(0), n32(0), new Uint8Array(16), n32(a * ONE), n32(b * ONE), n32(0), n32(c * ONE), n32(d * ONE), n32(0), n32(0), n32(0), n32(0x40000000), n32(w * ONE), n32(h * ONE)));
  const trak = (head, kind) => box('trak', head, box('mdia', box('mdhd', 24), box('hdlr', glue(n32(0), n32(0), name(kind), new Uint8Array(12)))));
  const sound = trak(tkhd(1, [1, 0, 0, 1], 0, 0), 'soun');
  const init = (turn, w, h) => glue(box('ftyp', 20), box('moov', box('mvhd', 100), sound, trak(tkhd(2, turn, w, h), 'vide')));
  assert.equal(shapeOf(init([1, 0, 0, 1], 640, 360)), '0wide');
  assert.equal(shapeOf(init([0, 1, -1, 0], 640, 360)), '90tall', 'a phone held upright: recorded on its side, and turned');
  assert.equal(shapeOf(init([1, 0, 0, 1], 360, 640)), '0tall', 'or recorded upright');
  assert.equal(shapeOf(init([-1, 0, 0, -1], 640, 360)), '180wide');
  assert.equal(shapeOf(init([0, -1, 1, 0], 640, 360)), '270tall');
  assert.equal(shapeOf(init([1, 0, 0, 1], 1280, 720)), shapeOf(init([1, 0, 0, 1], 640, 360)), 'a change of quality is the same shape');
  assert.equal(shapeOf(box('ftyp', 20)), '');
  // Writing a turn into an opening part that has none, and reading it back.
  const flat = init([1, 0, 0, 1], 640, 360);
  assert.equal(shapeOf(turnedInit(flat, 180)), '180wide');
  assert.equal(shapeOf(turnedInit(flat, 90)), '90tall');
  assert.equal(shapeOf(turnedInit(flat, 270)), '270tall');
  assert.equal(shapeOf(turnedInit(turnedInit(flat, 180), 0)), '0wide');
  assert.equal(turnedInit(flat, 180).length, flat.length);
  assert.equal(shapeOf(flat), '0wide', 'the one handed in is not changed');
  assert.equal(videoTrack(turnedInit(flat, 90)), 2);
});

test('which way up a recording is, found by holding it against what was seen', () => {
  const n = 24;
  // A picture with a top and a side to it: light above, a dark block low on the left.
  const seen = Float32Array.from({ length: n * n }, (_, i) => {
    const [x, y] = [i % n, Math.floor(i / n)];
    return 200 - y * 5 - (x < 8 && y > 14 ? 90 : 0) + ((x * 7 + y * 3) % 5);
  });
  for (const turn of [0, 90, 180, 270]) {
    // The recording is what was seen, turned back the other way.
    const raw = turnGrey(seen, n, (360 - turn) % 360);
    assert.deepEqual(turnBetween(raw, seen, n), { turn, sure: true });
  }
  assert.equal(turnBetween(new Float32Array(n * n).fill(90), seen, n).sure, false, 'a blank picture says nothing');
  const other = Float32Array.from({ length: n * n }, (_, i) => ((i * 37) % 101) * 2);
  assert.equal(turnBetween(other, seen, n).sure, false, 'nor does a picture of something else');
});
