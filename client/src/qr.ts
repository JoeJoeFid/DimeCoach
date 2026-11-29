// A QR code for a link, drawn here with no library: text in, a square grid of dark and light out.
//
// It writes the text as bytes (UTF-8), at error correction level M (about 15% of the code can be
// damaged and it still reads), in the smallest of versions 1 to 10 that holds it: up to 213 bytes,
// which is far more than a sign-up link needs. Nothing here touches the page.

/** For versions 1 to 10 at level M: error correction bytes in each block, and how many data bytes each block holds. */
const BLOCKS: [number, number[]][] = [
  [10, [16]],
  [16, [28]],
  [26, [44]],
  [18, [32, 32]],
  [24, [43, 43]],
  [16, [27, 27, 27, 27]],
  [18, [31, 31, 31, 31]],
  [22, [38, 38, 39, 39]],
  [22, [36, 36, 36, 37, 37]],
  [26, [43, 43, 43, 43, 44]],
];
/** Where the small alignment squares are centred, for each version. */
const ALIGN: number[][] = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

// Arithmetic in the field of 256 the error correction is worked in.
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

/** The error correction bytes for one block of data. */
function correction(data: number[], n: number): number[] {
  // The generator polynomial with n roots, highest power first, without its leading 1.
  let gen = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array(gen.length + 1).fill(0);
    for (let j = 0; j < gen.length; j++) {
      next[j] ^= gen[j];
      next[j + 1] ^= mul(gen[j], EXP[i]);
    }
    gen = next;
  }
  const rem = new Array(n).fill(0);
  for (const byte of data) {
    const factor = byte ^ rem.shift();
    rem.push(0);
    for (let i = 0; i < n; i++) rem[i] ^= mul(gen[i + 1], factor);
  }
  return rem;
}

/** The remainder that protects the format and version numbers written into the code. */
function bch(value: number, bits: number, poly: number, polyBits: number): number {
  let rem = value << (polyBits - 1);
  for (let i = bits + polyBits - 2; i >= polyBits - 1; i--) if ((rem >>> i) & 1) rem ^= poly << (i - (polyBits - 1));
  return rem;
}

/**
 * The code for a text, as rows of true (dark) and false (light), with no margin around it.
 * Throws when the text is longer than 213 bytes.
 */
export function qrCode(text: string): boolean[][] {
  const bytes = Array.from(new TextEncoder().encode(text));
  let version = 0;
  for (let v = 1; v <= 10; v++) {
    const room = BLOCKS[v - 1][1].reduce((a, b) => a + b, 0);
    // Four bits say "bytes", then the count (8 bits, or 16 from version 10), then the bytes.
    if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= room * 8) {
      version = v;
      break;
    }
  }
  if (!version) throw new Error('That is too long to fit in a QR code here.');
  const [ecLen, sizes] = BLOCKS[version - 1];
  const room = sizes.reduce((a, b) => a + b, 0);

  // The data, as bits, padded out to fill the room there is.
  const bits: number[] = [];
  const put = (value: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  put(0b0100, 4);
  put(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, room * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  for (let pad = 0xec; data.length < room; pad ^= 0xec ^ 0x11) data.push(pad);

  // Split into blocks, each with its correction bytes, then dealt out a byte from each in turn.
  const blocks: number[][] = [];
  const corrections: number[][] = [];
  let at = 0;
  for (const size of sizes) {
    const block = data.slice(at, at + size);
    at += size;
    blocks.push(block);
    corrections.push(correction(block, ecLen));
  }
  const stream: number[] = [];
  for (let i = 0; i < Math.max(...sizes); i++) for (const b of blocks) if (i < b.length) stream.push(b[i]);
  for (let i = 0; i < ecLen; i++) for (const c of corrections) stream.push(c[i]);

  // The grid, and which of its squares are fixed patterns the data must go around.
  const n = version * 4 + 17;
  const dark: boolean[][] = Array.from({ length: n }, () => new Array(n).fill(false));
  const fixed: boolean[][] = Array.from({ length: n }, () => new Array(n).fill(false));
  const set = (r: number, c: number, on: boolean) => {
    dark[r][c] = on;
    fixed[r][c] = true;
  };
  // The three big corner squares, each with a light border.
  for (const [r0, c0] of [[3, 3], [3, n - 4], [n - 4, 3]])
    for (let dr = -4; dr <= 4; dr++)
      for (let dc = -4; dc <= 4; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || r >= n || c < 0 || c >= n) continue;
        const ring = Math.max(Math.abs(dr), Math.abs(dc));
        set(r, c, ring !== 2 && ring !== 4);
      }
  // The small squares, except where a corner square already is.
  const centres = ALIGN[version - 1];
  for (const r0 of centres)
    for (const c0 of centres) {
      if ((r0 === 6 && c0 === 6) || (r0 === 6 && c0 === n - 7) || (r0 === n - 7 && c0 === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) set(r0 + dr, c0 + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
    }
  // The dotted lines between the corner squares.
  for (let i = 8; i < n - 8; i++) {
    if (!fixed[6][i]) set(6, i, i % 2 === 0);
    if (!fixed[i][6]) set(i, 6, i % 2 === 0);
  }
  // Room for the format number, the one square that is always dark, and (from version 7) the version number.
  for (let i = 0; i < 9; i++) {
    if (!fixed[8][i]) set(8, i, false);
    if (!fixed[i][8]) set(i, 8, false);
  }
  for (let i = 0; i < 8; i++) {
    set(8, n - 1 - i, false);
    set(n - 1 - i, 8, false);
  }
  set(n - 8, 8, true);
  if (version >= 7) {
    const v = (version << 12) | bch(version, 6, 0x1f25, 13);
    for (let i = 0; i < 18; i++) {
      const on = ((v >>> i) & 1) === 1;
      set(n - 11 + (i % 3), Math.floor(i / 3), on);
      set(Math.floor(i / 3), n - 11 + (i % 3), on);
    }
  }

  // The data goes in two-square-wide columns, from the bottom right, up then down, skipping the dotted column.
  const all: number[] = [];
  for (const byte of stream) for (let i = 7; i >= 0; i--) all.push((byte >>> i) & 1);
  let k = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const up = ((right + 1) & 2) === 0;
    for (let step = 0; step < n; step++) {
      const r = up ? n - 1 - step : step;
      for (const c of [right, right - 1]) {
        if (fixed[r][c]) continue;
        dark[r][c] = (all[k++] ?? 0) === 1;
      }
    }
  }

  // Eight ways of flipping the data squares so the picture has no large blobs or false patterns. The best is kept.
  const MASKS: ((r: number, c: number) => boolean)[] = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];
  const withMask = (m: number) => {
    const g = dark.map((row) => [...row]);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (!fixed[r][c] && MASKS[m](r, c)) g[r][c] = !g[r][c];
    // Level M is 00, then the mask's number: fifteen bits with their protection, written twice.
    const info = ((m << 10) | bch(m, 5, 0x537, 11)) ^ 0x5412;
    const bit = (i: number) => ((info >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) g[i][8] = bit(i);
    g[7][8] = bit(6);
    g[8][8] = bit(7);
    g[8][7] = bit(8);
    for (let i = 9; i < 15; i++) g[8][14 - i] = bit(i);
    for (let i = 0; i < 8; i++) g[8][n - 1 - i] = bit(i);
    for (let i = 8; i < 15; i++) g[n - 15 + i][8] = bit(i);
    return g;
  };
  const penalty = (g: boolean[][]) => {
    let p = 0;
    const line = (get: (i: number) => boolean) => {
      let run = 1;
      for (let i = 1; i <= n; i++) {
        if (i < n && get(i) === get(i - 1)) run++;
        else {
          if (run >= 5) p += run - 2;
          run = 1;
        }
      }
      // A corner square's 1:1:3:1:1 stripe with light beside it, turning up where there is no corner.
      for (let i = 0; i + 10 < n; i++) {
        const s = Array.from({ length: 11 }, (_, j) => (get(i + j) ? '1' : '0')).join('');
        if (s === '10111010000' || s === '00001011101') p += 40;
      }
    };
    for (let r = 0; r < n; r++) line((i) => g[r][i]);
    for (let c = 0; c < n; c++) line((i) => g[i][c]);
    for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) if (g[r][c] === g[r][c + 1] && g[r][c] === g[r + 1][c] && g[r][c] === g[r + 1][c + 1]) p += 3;
    const share = (g.flat().filter(Boolean).length * 100) / (n * n);
    return p + Math.floor(Math.abs(share - 50) / 5) * 10;
  };
  let best = withMask(0);
  let least = penalty(best);
  for (let m = 1; m < 8; m++) {
    const g = withMask(m);
    const p = penalty(g);
    if (p < least) {
      best = g;
      least = p;
    }
  }
  return best;
}

/** The code as an SVG picture, dark on white with the quiet margin a reader needs. `size` is its width and height in pixels. */
export function qrSvg(text: string, size = 512): string {
  const grid = qrCode(text);
  const n = grid.length + 8;
  let path = '';
  grid.forEach((row, r) => row.forEach((on, c) => on && (path += `M${c + 4} ${r + 4}h1v1h-1z`)));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${size}" height="${size}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}
