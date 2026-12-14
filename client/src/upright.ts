// Telling which way up a recording's picture is, by looking at it.
//
// The broadcaster sees the camera's picture the right way up. What the recorder writes is not
// always that picture: some phones write it as the camera's sensor lies and do not say how far to
// turn it, so it comes out on its side or upside down for everyone watching. Here one picture of
// what the broadcaster saw is held against one picture out of the recording, turned each of the
// four ways, to find the turn that makes them the same. Nothing here touches a camera or the page.

/** The side of the small square both pictures are squeezed into before they are compared. */
export const LOOK = 24;
export type Turn = 0 | 90 | 180 | 270;

/** A square picture of greys, turned clockwise. */
export function turnGrey(g: ArrayLike<number>, n: number, turn: Turn): Float32Array {
  const out = new Float32Array(n * n);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const [sx, sy] = turn === 90 ? [y, n - 1 - x] : turn === 180 ? [n - 1 - x, n - 1 - y] : turn === 270 ? [n - 1 - y, x] : [x, y];
      out[y * n + x] = g[sy * n + sx];
    }
  return out;
}

/**
 * How far `raw` (a picture out of the recording) has to be turned clockwise to match `seen` (what
 * the broadcaster saw), both as squares of greys `n` to a side. `sure` is false when no turn stands
 * out from the rest: a picture with nothing in it, or two that are not of the same thing.
 */
export function turnBetween(raw: ArrayLike<number>, seen: ArrayLike<number>, n = LOOK): { turn: Turn; sure: boolean } {
  // How light or dark the whole picture is does not matter, only what is where in it.
  const level = (g: ArrayLike<number>) => {
    let sum = 0;
    for (let i = 0; i < n * n; i++) sum += g[i];
    const mean = sum / (n * n);
    let spread = 0;
    const out = new Float32Array(n * n);
    for (let i = 0; i < n * n; i++) {
      out[i] = g[i] - mean;
      spread += Math.abs(out[i]);
    }
    return { out, spread: spread / (n * n) };
  };
  const want = level(seen);
  const have = level(raw);
  const scores = ([0, 90, 180, 270] as Turn[]).map((turn) => {
    const t = turnGrey(have.out, n, turn);
    let off = 0;
    for (let i = 0; i < n * n; i++) off += Math.abs(t[i] - want.out[i]);
    return { turn, off: off / (n * n) };
  });
  const [best, next] = [...scores].sort((a, b) => a.off - b.off);
  // Something to see in both, the best turn a clear match, and well ahead of the next best.
  const sure = want.spread > 4 && have.spread > 4 && best.off < want.spread * 0.75 && best.off < next.off * 0.7;
  return { turn: best.turn, sure };
}
