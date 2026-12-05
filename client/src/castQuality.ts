// How sharp a broadcast's picture is, and the rule that moves it down when the connection cannot
// keep up and back up when it plainly can. Nothing here touches the camera or the network, so it
// can be tried on its own (castQuality.test.mjs).

/**
 * How sharp the picture is. Sharper needs a better connection, and makes a bigger video. The
 * sizes are ones cameras take pictures at: a recording comes out at the camera's own size, so a
 * size in between (540p, say) would be recorded at the next one up whatever was asked for.
 */
export type Quality = 'lowest' | 'low' | 'sd' | 'medium' | 'high';
export const QUALITIES: Record<Quality, { label: string; says: string; width: number; height: number; video: number; audio: number }> = {
  lowest: { label: 'Lowest', says: '360p, lighter still. For a poor connection.', width: 640, height: 360, video: 350_000, audio: 32_000 },
  low: { label: 'Low', says: '360p. For a weak connection.', width: 640, height: 360, video: 700_000, audio: 48_000 },
  // Between Low and Medium, which are a long way apart. A camera with no wide picture this size gives the nearest it has.
  sd: { label: '480p', says: '480p. Between Low and Medium.', width: 854, height: 480, video: 1_100_000, audio: 64_000 },
  medium: { label: 'Medium', says: '720p. A good balance.', width: 1280, height: 720, video: 1_800_000, audio: 64_000 },
  high: { label: 'High', says: '1080p. Needs a strong connection.', width: 1920, height: 1080, video: 4_000_000, audio: 64_000 },
};
/** From the lightest to the sharpest: every step Auto can take. */
export const RUNGS: Quality[] = ['lowest', 'low', 'sd', 'medium', 'high'];
/**
 * As sharp as Auto goes by itself: 720p. A good connection says nothing about whether the device
 * can make 1080p video as fast as the camera gives it, and many cannot: the video stutters though
 * every piece gets out. High is still there to be chosen by hand.
 */
export const AUTO_TOP: Quality = 'medium';
/** The ones offered to choose by hand. Lowest is left to Auto. */
export const PICKS: Quality[] = ['low', 'sd', 'medium', 'high'];
/** What a quality sends each second, in bits. */
export const bitsOf = (q: Quality) => QUALITIES[q].video + QUALITIES[q].audio;

/** What the sender says after each piece: how many are waiting, how fast the last one went, and whether one stalled. */
export interface Heard {
  behind: number;
  /** Bits a second the last piece went out at. Only said when a piece has just gone. */
  rate?: number;
  /** How many times faster than it was made the last piece went out. Only said when a piece has just gone. */
  ahead?: number;
  /** A piece did not go in the time it was given. */
  stalled?: boolean;
  /** Pictures a second the recorder put into the last piece, and what the camera was giving it. Only said where both can be counted. */
  made?: number;
  given?: number;
}
/** A recorder making fewer than this share of the camera's pictures is leaving some out: the device cannot keep up. */
const KEEPING_UP = 0.75;
/** Slower than this from the camera is a dark room or a poor camera, and no sign of anything. */
const CAMERA_LEAST = 12;
/** Whether what was just said shows the device failing to keep up with its own camera. */
export const strained = (said: Heard) => said.made !== undefined && said.given !== undefined && said.given >= CAMERA_LEAST && said.made < said.given * KEEPING_UP;
/** How many pieces in a row must show it before anything is done: one slow piece can be anything. */
export const STRAIN_PIECES = 2;
/** What the rule remembers between one piece and the next. */
export interface Auto {
  at: Quality;
  /** When the quality last changed, and when it last went up. */
  changed: number;
  rose: number;
  /** How fast the pieces since the last change went. */
  rates: number[];
  /** Qualities that proved too much, and until when each is left alone. */
  barred: Partial<Record<Quality, number>>;
  /** How long the next one that proves too much is left alone. */
  hold: number;
  /** How many pieces in a row the device has failed to keep up with its camera. */
  slow?: number;
  /** How many pieces in a row went out in under half their length, with nothing waiting: when there is a gap to test the connection in. */
  quick?: number;
  /** How many pieces in a row took most of their length to go out. */
  lag?: number;
  /** How fast the last piece went, whatever has changed since. When pieces are piling up, this is what the connection carries. */
  seen?: number;
  /** The last tests of the connection, oldest first, when each was made, and how long to wait before the next. */
  tests?: { at: number; rate: number }[];
  tested?: number;
  wait?: number;
}

/** After a change the pieces already waiting are the old size, so nothing is judged for a moment. */
const SETTLE_MS = 8_000;
/** How long the connection must have been keeping up before a sharper picture is tried. */
const STEADY_MS = 20_000;
/** How many pieces in a row must have gone fast enough, and how much faster than the sharper picture needs. */
const STEADY_PIECES = 4;
const HEADROOM = 2;
/** A step up that is undone within this long was a mistake, and is not tried again for a while. */
const REGRET_MS = 60_000;
const HOLD_MS = 2 * 60_000;
const HOLD_MOST_MS = 16 * 60_000;

/** A piece that went out this many times faster than it was made leaves half its length free: room to test the connection without getting in the way of the video. */
const QUICK = 2;
/** A piece that went out less than this many times faster than it was made took most of its length: the connection is nearly full. */
const LAGGING = 4 / 3;
const LAG_PIECES = 2;
/** What a full connection must carry over a quality's own bits for that quality to hold. */
const ROOM = 1.5;
/** How long between tests of the connection, at most how long when they keep finding no room, and how old a test may be and still count. */
const TEST_EVERY = 2 * 60_000;
const TEST_EVERY_MOST = 8 * 60_000;
const TEST_STALE = 6 * 60_000;
/** How many tests in a row must find the room before a sharper picture is tried. */
const TESTS_NEEDED = 2;
/** What a test sends at most, and how long it is given. */
export const TEST_BYTES = 1_500_000;
export const TEST_MS = 2000;

/** The sharpest quality, no sharper than `top`, that a connection of this speed carries with this much to spare. -1 when none. */
const carries = (rate: number, spare: number, top = RUNGS.length - 1) => {
  for (let j = top; j >= 0; j--) if (rate >= spare * bitsOf(RUNGS[j])) return j;
  return -1;
};
/**
 * The quality to begin at, from a test of the connection made before anything is sent: the sharpest
 * Auto goes to that the connection has twice the room for. A broadcast can begin there without the
 * break a change costs later. A connection too slow to be sure of Low begins at the lightest, and
 * one that could not be measured begins at Low.
 */
export function startAt(rate: number): Quality {
  if (!(rate > 0)) return 'low';
  const j = carries(rate, HEADROOM, RUNGS.indexOf(AUTO_TOP));
  return j >= RUNGS.indexOf('low') ? RUNGS[j] : rate >= ROOM * bitsOf('low') ? 'low' : 'lowest';
}

/** `test` is the speed found as the broadcast began, which counts as the first of the tests. */
export const autoStart = (at: Quality, now: number, test = 0): Auto => ({
  at, changed: now, rose: 0, rates: [], barred: {}, hold: HOLD_MS, tests: test > 0 ? [{ at: now, rate: test }] : [], tested: test > 0 ? now : undefined, wait: TEST_EVERY,
});
/** Whether anything sharper may be tried now. */
const roomAbove = (a: Auto, now: number) => RUNGS.slice(RUNGS.indexOf(a.at) + 1, RUNGS.indexOf(AUTO_TOP) + 1).some((q) => (a.barred[q] ?? 0) <= now);
/**
 * Whether to test the connection now. Only below the sharpest Auto goes to, and only when the last
 * pieces each went out in under half their length with nothing waiting: then there is a gap before
 * the next piece for the test to fit in, and it takes nothing from the video. Pieces slower than
 * that say there is no room to go up, so nothing is spent finding out.
 */
export const wantsTest = (a: Auto, now: number) =>
  roomAbove(a, now) && now - a.changed >= STEADY_MS && (a.quick ?? 0) >= STEADY_PIECES && now - (a.tested ?? -Infinity) >= (a.wait ?? TEST_EVERY);
/** How long a test may run after a piece that went out `ahead` times faster than it was made, so it is over before the next piece is ready. */
export const testFor = (ahead: number, pieceMs: number) => Math.round(Math.max(800, Math.min(TEST_MS, pieceMs - pieceMs / Math.max(1, ahead) - 400)));
/**
 * The quality to carry on at after a test of the connection (0 when it could not be measured). Up
 * only when two tests in a row, minutes apart, both found twice the room the sharper picture
 * needs: in one go to the sharpest they both allow. One good test may be a good moment. Tests
 * that find no room are made less often, since each one is data sent for nothing.
 */
export function autoTested(a: Auto, rate: number, now: number): Auto {
  const i = RUNGS.indexOf(a.at);
  const tests = rate > 0 ? [...(a.tests ?? []).filter((t) => now - t.at <= TEST_STALE), { at: now, rate }].slice(-TESTS_NEEDED) : [];
  const room = (r: number) => {
    for (let j = RUNGS.indexOf(AUTO_TOP); j > i; j--) if (r >= HEADROOM * bitsOf(RUNGS[j]) && (a.barred[RUNGS[j]] ?? 0) <= now) return j;
    return -1;
  };
  const next: Auto = { ...a, tests, tested: now, wait: room(rate) > i ? TEST_EVERY : Math.min((a.wait ?? TEST_EVERY) * 2, TEST_EVERY_MOST) };
  if (tests.length < TESTS_NEEDED) return next;
  const up = room(Math.min(...tests.map((t) => t.rate)));
  return up > i ? { ...next, at: RUNGS[up], changed: now, rose: now, rates: [], quick: 0, lag: 0, tests: [], wait: TEST_EVERY } : next;
}

/**
 * The quality to carry on at, given what the sender just said. Down when pieces are piling up, when
 * they are taking most of their length to go, or when one stalled: straight to the quality the
 * connection is seen to carry, since pieces that are piling up go out as fast as it allows, and to
 * the lightest when far behind. Up when the pieces themselves have been going out twice fast
 * enough for a sharper picture (tests of the connection are the other way up: autoTested). Every
 * change is a break in the video, so each is made in one go. A step up that has to be undone is
 * left alone for longer each time.
 */
export function autoStep(a: Auto, said: Heard, now: number): Auto {
  const i = RUNGS.indexOf(a.at);
  const gone = said.rate !== undefined;
  const rates = gone ? [...a.rates, said.rate!].slice(-STEADY_PIECES) : a.rates;
  const seen = said.rate ?? a.seen;
  const settled = now - a.changed >= SETTLE_MS;
  const fresh = { rates: [] as number[], quick: 0, lag: 0, tests: [] as { at: number; rate: number }[], wait: TEST_EVERY, seen };
  // The device itself cannot make the video fast enough: a lighter picture, and this one left alone for a good
  // while, since the device will be no faster in a minute. It is its own reason, whatever the connection is doing.
  // Counted only when a piece has just gone, which is when there is anything to count.
  const slow = !gone ? (a.slow ?? 0) : settled && strained(said) ? (a.slow ?? 0) + 1 : 0;
  if (slow >= STRAIN_PIECES && i > 0) return { ...a, ...fresh, at: RUNGS[i - 1], changed: now, slow: 0, barred: { ...a.barred, [a.at]: now + HOLD_MOST_MS } };
  const clear = said.behind <= 1 && !said.stalled;
  const quick = !clear ? 0 : !gone ? (a.quick ?? 0) : (said.ahead ?? 0) >= QUICK ? (a.quick ?? 0) + 1 : 0;
  const lag = !gone ? (a.lag ?? 0) : settled && said.ahead !== undefined && said.ahead < LAGGING ? (a.lag ?? 0) + 1 : 0;
  a = { ...a, slow, quick, lag, seen };
  // What the connection is seen to carry, with something to spare. Not known is one step.
  const fits = seen !== undefined ? Math.max(0, carries(seen, ROOM)) : i - 1;
  const down =
    said.behind >= 6 ? 0
    : said.stalled ? i - 1
    : said.behind >= 3 ? Math.min(i - 1, fits)
    // Slow pieces on a connection that carries this quality with room to spare are something else: the last of a bigger size, or a slow answer.
    : lag >= LAG_PIECES && seen !== undefined ? Math.min(i, fits)
    : i;
  if (down < i && i > 0 && (settled || said.stalled)) {
    const next: Auto = { ...a, ...fresh, at: RUNGS[Math.max(0, down)], changed: now };
    // It had only just gone up: that was too much for this connection.
    if (a.rose && now - a.rose < REGRET_MS) {
      next.barred = { ...a.barred, [a.at]: now + a.hold };
      next.hold = Math.min(a.hold * 2, HOLD_MOST_MS);
    }
    return next;
  }
  if (clear && now - a.changed >= STEADY_MS && rates.length >= STEADY_PIECES) {
    const slowest = Math.min(...rates);
    for (let j = RUNGS.indexOf(AUTO_TOP); j > i; j--) {
      const up = RUNGS[j];
      if (slowest >= HEADROOM * bitsOf(up) && (a.barred[up] ?? 0) <= now) return { ...a, ...fresh, at: up, changed: now, rose: now };
    }
  }
  // Anything waiting means the pieces are not going as they are made: the count of good ones starts again.
  return { ...a, rates: clear ? rates : [] };
}
