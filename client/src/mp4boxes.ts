// Cutting an MP4 recording into pieces as it is being made, without stopping the recorder.
//
// A recorder that never stops puts out one long file, a little at a time, and where one lot of
// bytes ends and the next begins means nothing. An MP4 made for this ("fragmented") is a row of
// boxes, each saying its own length:
//
//   ftyp, moov        the opening part: what the video is. Needed before anything else plays.
//   moof, mdat        a fragment: a second or two of picture and sound. Repeats to the end.
//
// A fragment can be played after any other, so the recording can be cut between fragments and
// nowhere else. What is here finds those places. It knows nothing of cameras or networks.

/** One thing found in a recording as it comes in. */
export type Cut =
  | { kind: 'init'; bytes: Uint8Array }
  | { kind: 'fragment'; bytes: Uint8Array }
  /** Not a recording that can be cut: said once, and nothing more comes after it. */
  | { kind: 'unfit'; why: string };

const join = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const nameAt = (b: Uint8Array, at: number) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);
const sizeAt = (b: Uint8Array, at: number) => b[at] * 0x1000000 + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];

/** Whether a box holds a box of this name directly inside it. */
export function holds(box: Uint8Array, name: string): boolean {
  for (let at = 8; at + 8 <= box.length; ) {
    const size = sizeAt(box, at);
    if (nameAt(box, at + 4) === name) return true;
    if (size < 8) return false;
    at += size;
  }
  return false;
}

/** The boxes directly inside a stretch of bytes: each one's name, where its contents begin, and where it ends. */
function* boxesIn(b: Uint8Array, from: number, to: number): Generator<readonly [string, number, number]> {
  let at = from;
  while (to - at >= 8) {
    const size = sizeAt(b, at);
    if (size < 8 || at + size > to) return;
    yield [nameAt(b, at + 4), at + 8, at + size] as const;
    at += size;
  }
}
/** The number of the track that holds the picture, read from a recording's opening part. 0 when it does not say. */
export function videoTrack(init: Uint8Array): number {
  for (const [top, a, z] of boxesIn(init, 0, init.length)) {
    if (top !== 'moov') continue;
    for (const [name, ta, tz] of boxesIn(init, a, z)) {
      if (name !== 'trak') continue;
      let id = 0;
      let video = false;
      for (const [inner, ia, iz] of boxesIn(init, ta, tz)) {
        // The track's number sits after two times, which are twice as long in the newer form of the box.
        if (inner === 'tkhd' && iz - ia >= 24) id = sizeAt(init, ia + (init[ia] === 1 ? 20 : 12));
        if (inner === 'mdia') for (const [m, ma, mz] of boxesIn(init, ia, iz)) if (m === 'hdlr' && mz - ma >= 12) video = nameAt(init, ma + 8) === 'vide';
      }
      if (video) return id;
    }
  }
  return 0;
}
/**
 * Which way up a recording's picture is shown, read from its opening part: how far it is turned
 * (a phone held upright records its picture on its side and says to turn it) and whether it comes
 * out taller than wide. '' when it does not say. Two recordings that differ in this are two shapes
 * of picture, however alike they are otherwise.
 */
export function shapeOf(init: Uint8Array): string {
  const id = videoTrack(init);
  for (const [top, a, z] of boxesIn(init, 0, init.length)) {
    if (top !== 'moov') continue;
    for (const [name, ta, tz] of boxesIn(init, a, z)) {
      if (name !== 'trak') continue;
      for (const [inner, ia, iz] of boxesIn(init, ta, tz)) {
        if (inner !== 'tkhd') continue;
        // After the track's number and how long it runs come sixteen bytes of other things, then nine numbers that say how it is turned, then its width and height.
        const m = ia + (init[ia] === 1 ? 52 : 40);
        if (iz - m < 44 || sizeAt(init, ia + (init[ia] === 1 ? 20 : 12)) !== id) continue;
        const [p, q] = [sizeAt(init, m) | 0, sizeAt(init, m + 4) | 0];
        const turn = p > 0 ? 0 : p < 0 ? 180 : q > 0 ? 90 : q < 0 ? 270 : 0;
        const [w, h] = [sizeAt(init, m + 36), sizeAt(init, m + 40)];
        const tall = turn % 180 ? w > h : h > w;
        return `${turn}${tall ? 'tall' : 'wide'}`;
      }
    }
  }
  return '';
}
/**
 * A copy of a recording's opening part that says its picture is to be shown turned this far
 * clockwise. For a recorder that does not say so itself: some phones record the picture as the
 * camera's sensor lies, whichever way the phone is held, and leave the turn out. Everything that
 * plays the video goes by what is written here. The opening part is handed back as it was when it
 * has no picture track to mark.
 */
export function turnedInit(init: Uint8Array, turn: 0 | 90 | 180 | 270): Uint8Array {
  const id = videoTrack(init);
  for (const [top, a, z] of boxesIn(init, 0, init.length)) {
    if (top !== 'moov') continue;
    for (const [name, ta, tz] of boxesIn(init, a, z)) {
      if (name !== 'trak') continue;
      for (const [inner, ia, iz] of boxesIn(init, ta, tz)) {
        if (inner !== 'tkhd') continue;
        const m = ia + (init[ia] === 1 ? 52 : 40);
        if (iz - m < 44 || sizeAt(init, ia + (init[ia] === 1 ? 20 : 12)) !== id) continue;
        const out = init.slice();
        const put = (at: number, v: number) => new DataView(out.buffer).setInt32(m + at, v);
        const ONE = 0x10000;
        // The four numbers that turn it, then how far it is moved so that it is still in view once turned: by its own width or height.
        const [p, q, r, s] = turn === 90 ? [0, ONE, -ONE, 0] : turn === 180 ? [-ONE, 0, 0, -ONE] : turn === 270 ? [0, -ONE, ONE, 0] : [ONE, 0, 0, ONE];
        const [w, h] = [sizeAt(init, m + 36) | 0, sizeAt(init, m + 40) | 0];
        const [x, y] = turn === 90 ? [h, 0] : turn === 180 ? [w, h] : turn === 270 ? [0, w] : [0, 0];
        put(0, p), put(4, q), put(8, 0), put(12, r), put(16, s), put(20, 0), put(24, x), put(28, y), put(32, 0x40000000);
        return out;
      }
    }
  }
  return init;
}
/**
 * When a piece of a recording begins and ends, in seconds from the recording's start, read from the
 * piece and the recording's opening part. `ends` is -1 when the piece does not say how long each of
 * its pictures lasts, and both are when it does not say when it begins.
 */
export function spanOf(init: Uint8Array, fragment: Uint8Array): { begins: number; ends: number } {
  const id = videoTrack(init);
  let ticks = 0;
  for (const [top, a, z] of boxesIn(init, 0, init.length)) {
    if (top !== 'moov') continue;
    for (const [name, ta, tz] of boxesIn(init, a, z)) {
      if (name !== 'trak') continue;
      let mine = false;
      let scale = 0;
      for (const [inner, ia, iz] of boxesIn(init, ta, tz)) {
        if (inner === 'tkhd' && iz - ia >= 24) mine = sizeAt(init, ia + (init[ia] === 1 ? 20 : 12)) === id;
        // How many ticks of this track's clock make a second, after two times that are twice as long in the newer form of the box.
        if (inner === 'mdia') for (const [m, ma, mz] of boxesIn(init, ia, iz)) if (m === 'mdhd' && mz - ma >= 24) scale = sizeAt(init, ma + (init[ma] === 1 ? 20 : 12));
      }
      if (mine) ticks = scale;
    }
  }
  const none = { begins: -1, ends: -1 };
  if (!id || !ticks) return none;
  for (const [top, a, z] of boxesIn(fragment, 0, fragment.length)) {
    if (top !== 'moof') continue;
    for (const [name, ta, tz] of boxesIn(fragment, a, z)) {
      if (name !== 'traf') continue;
      let track = 0;
      let when = -1;
      let lasts = 0;
      let told = true;
      for (const [inner, ia, iz] of boxesIn(fragment, ta, tz)) {
        if (inner === 'tfhd' && iz - ia >= 8) track = sizeAt(fragment, ia + 4);
        if (inner === 'tfdt' && iz - ia >= 8) when = fragment[ia] === 1 && iz - ia >= 12 ? sizeAt(fragment, ia + 4) * 0x100000000 + sizeAt(fragment, ia + 8) : sizeAt(fragment, ia + 4);
        if (inner === 'trun' && iz - ia >= 8) {
          // What is told for every picture is said by the flags: how long it lasts comes first when it is told at all.
          const flags = sizeAt(fragment, ia) & 0xffffff;
          if (!(flags & 0x100)) told = false;
          const each = 4 * [0x100, 0x200, 0x400, 0x800].filter((f) => flags & f).length;
          let at = ia + 8 + (flags & 1 ? 4 : 0) + (flags & 4 ? 4 : 0);
          for (let k = sizeAt(fragment, ia + 4); told && k > 0 && at + 4 <= iz; k--, at += each) lasts += sizeAt(fragment, at);
        }
      }
      if (track === id && when >= 0) return { begins: when / ticks, ends: told && lasts > 0 ? (when + lasts) / ticks : -1 };
    }
  }
  return none;
}
/**
 * How many pictures one fragment of a recording holds, on the track given. A recorder that cannot
 * keep up leaves pictures out, so this falling short of what the camera gives is how a device
 * that is struggling shows.
 */
export function framesIn(fragment: Uint8Array, track: number): number {
  let mine = 0;
  for (const [top, a, z] of boxesIn(fragment, 0, fragment.length)) {
    if (top !== 'moof') continue;
    for (const [name, ta, tz] of boxesIn(fragment, a, z)) {
      if (name !== 'traf') continue;
      let id = 0;
      let count = 0;
      for (const [inner, ia, iz] of boxesIn(fragment, ta, tz)) {
        if (inner === 'tfhd' && iz - ia >= 8) id = sizeAt(fragment, ia + 4);
        if (inner === 'trun' && iz - ia >= 8) count += sizeAt(fragment, ia + 4);
      }
      if (id === track) mine += count;
    }
  }
  return mine;
}

/**
 * Takes a recording in whatever lumps it arrives and gives back what each lump completed: the
 * opening part once, then each whole fragment.
 */
export function cutter(): (chunk: Uint8Array) => Cut[] {
  let held: Uint8Array = new Uint8Array(0);
  /** Whole boxes not yet handed on: the opening part until it is complete, then the fragment being gathered. */
  let pending: Uint8Array[] = [];
  let opened = false;
  let unfit = false;
  return (chunk) => {
    if (unfit) return [];
    const out: Cut[] = [];
    const stop = (why: string): Cut[] => {
      unfit = true;
      return [...out, { kind: 'unfit', why }];
    };
    held = held.length ? join([held, chunk]) : chunk;
    let at = 0;
    while (held.length - at >= 8) {
      const size = sizeAt(held, at);
      const name = nameAt(held, at + 4);
      // A box that runs "to the end of the file", or one too long to count this way, is not something a recorder still running puts out.
      if (size < 8) return stop(`a ${name} box of no fixed length`);
      // What a box is shows before all of it has come, which matters: the video of a recording that cannot be cut is one box that never ends.
      if (!opened && pending.length === 0 && name !== 'ftyp') return stop('does not start as an MP4');
      if (!opened && (name === 'moof' || name === 'mdat')) return stop('video before its opening part');
      if (held.length - at < size) break;
      const box = held.subarray(at, at + size);
      at += size;
      if (!opened) {
        pending.push(box);
        if (name === 'moov') {
          // Only a recording laid out in fragments says so here. One that is not keeps its index for the very end.
          if (!holds(box, 'mvex')) return stop('not laid out in fragments');
          out.push({ kind: 'init', bytes: join(pending) });
          pending = [];
          opened = true;
        }
        continue;
      }
      // The index some recorders add when they stop is no part of any fragment.
      if (name === 'mfra') continue;
      pending.push(box);
      if (name === 'mdat') {
        out.push({ kind: 'fragment', bytes: join(pending) });
        pending = [];
      }
    }
    held = held.slice(at);
    return out;
  };
}
