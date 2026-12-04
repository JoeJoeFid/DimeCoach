// The rules of the play builder that are not about drawing: what a line can attach to, and where
// everyone stands when the next step begins.
import { MARK_R, baskets, isLine, isMark, isPlayer, sampleLine, type Pt } from './components/PlayDiagram';
import type { Play, PlayFrame, PlayLine, PlayMark, PlayObject } from './types';

/** How close (in feet) the end of a line must be to a player, the ball or a basket to attach to it. */
export const SNAP = 2.4;
/** A ball drawn this close to a player is in that player's hands. */
export const HOLD = MARK_R + 2.4;

export interface Anchor {
  id: string;
  x: number;
  y: number;
}
type Court = Pick<Play, 'court' | 'flipped' | 'level'>;

const near = (a: Pt, b: Pt, d: number) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= d;
const start = (l: PlayLine) => l.points[0] as Pt;
const end = (l: PlayLine) => l.points[2] as Pt;

/** The players and the ball. */
const marksOf = (frame: PlayFrame): Anchor[] => frame.objects.filter((o): o is PlayMark => isPlayer(o) || o.type === 'ball');
/** How the far end of a line is named as something to attach to: this, then the line's own id. */
export const END = 'end:';
/** Lines that take a player somewhere: everything but a pass. */
const moves = (l: PlayLine) => l.kind !== 'pass';

/**
 * How a spot partway along a line is named as something a pass can be thrown to: this, the line's
 * id, a colon, and how far along it is as a whole number of hundredths ("on:k3f:50" is halfway).
 * The ball meets the player there, while they are still moving.
 */
export const ON = 'on:';
/** Reads such a name: which line, and what share of the way along it (0 to 1). Null for anything else. */
export function onLine(id: string | undefined): { line: string; share: number } | null {
  if (!id?.startsWith(ON)) return null;
  const cut = id.lastIndexOf(':');
  const share = Number(id.slice(cut + 1)) / 100;
  return cut > ON.length && Number.isFinite(share) ? { line: id.slice(ON.length, cut), share: Math.min(1, Math.max(0, share)) } : null;
}
/** How far along a path each of its points is, in feet. */
const runOf = (pts: Pt[]) => {
  const run = [0];
  for (let i = 1; i < pts.length; i++) run.push(run[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return run;
};
/** The spot a share of the way along a line, measured by distance. */
export function spotOn(line: PlayLine, share: number): Pt {
  const pts = sampleLine(line.points, 48);
  const run = runOf(pts);
  const want = run[run.length - 1] * Math.min(1, Math.max(0, share));
  for (let i = 1; i < pts.length; i++) {
    if (run[i] >= want) {
      const step = run[i] - run[i - 1];
      const t = step ? (want - run[i - 1]) / step : 0;
      return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
    }
  }
  return pts[pts.length - 1];
}
/**
 * The nearest spot on another player's cut, dribble or screen line that a pass could be thrown to
 * from here, when the pointer is close enough to one. Not the passer's own line.
 */
export function nearestOnLine(p: Pt, frame: PlayFrame, pass: PlayLine): Anchor | null {
  const passer = runnerOf(pass, frame.objects);
  let best: Anchor | null = null;
  let bestD = SNAP;
  for (const l of frame.objects.filter(isLine)) {
    if (!moves(l) || l.id === pass.id) continue;
    const runner = runnerOf(l, frame.objects);
    if (passer && runner?.id === passer.id) continue;
    const pts = sampleLine(l.points, 48);
    const run = runOf(pts);
    const total = run[run.length - 1];
    if (total < 1) continue;
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1];
      const dx = pts[i][0] - ax;
      const dy = pts[i][1] - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 ? Math.min(1, Math.max(0, ((p[0] - ax) * dx + (p[1] - ay) * dy) / len2)) : 0;
      const d = Math.hypot(ax + dx * t - p[0], ay + dy * t - p[1]);
      if (d < bestD) {
        // Kept to whole hundredths, and off the very start, where the player has not set off yet.
        const share = Math.min(100, Math.max(3, Math.round(((run[i - 1] + (run[i] - run[i - 1]) * t) / total) * 100)));
        const at = spotOn(l, share / 100);
        best = { id: `${ON}${l.id}:${share}`, x: at[0], y: at[1] };
        bestD = d;
      }
    }
  }
  return best;
}
/** Where something a line can attach to is, by its name. Null when it is not in this step. */
export function anchorSpot(id: string, frame: PlayFrame, play: Court): Anchor | null {
  const on = onLine(id);
  if (on) {
    const l = frame.objects.find((o) => o.id === on.line);
    if (!l || !isLine(l)) return null;
    const at = spotOn(l, on.share);
    return { id, x: at[0], y: at[1] };
  }
  return targets(frame, play).find((a) => a.id === id) ?? null;
}
/**
 * Where players arrive: the far end of each cut, dribble and screen line. A pass thrown to one
 * meets the player as they get there. `except` is the line being drawn, which cannot end on itself.
 */
export const arrivals = (frame: PlayFrame, except?: string): Anchor[] =>
  frame.objects
    .filter(isLine)
    // A line that already ends on a player or the basket has nothing of its own to offer there.
    .filter((l) => moves(l) && l.id !== except && !l.to)
    .map((l) => ({ id: END + l.id, x: end(l)[0], y: end(l)[1] }));
/**
 * Things a line can start from: players, the ball, and where another player's line ends. A line
 * started from the end of a cut is that same player's next movement: cut, then screen.
 */
export const sources = (frame: PlayFrame, forLine?: string): Anchor[] => [...marksOf(frame), ...arrivals(frame, forLine)];
/** Things a line can end at: players, the ball, the baskets, and where another player's line ends. */
export const targets = (frame: PlayFrame, play: Court, forLine?: string): Anchor[] => [...marksOf(frame), ...baskets(play), ...arrivals(frame, forLine)];

/** The player who runs a line: the one it starts from, or failing that the one standing at its start. */
export function runnerOf(line: PlayLine, objects: PlayObject[], depth = 0): PlayMark | undefined {
  // A line started from where another line ends is run by whoever ran that one.
  if (line.from?.startsWith(END)) {
    const before = objects.find((o) => o.id === line.from!.slice(END.length));
    return before && isLine(before) && depth < 8 ? runnerOf(before, objects, depth + 1) : undefined;
  }
  const players = objects.filter(isPlayer);
  return (line.from ? players.find((p) => p.id === line.from) : undefined) ?? players.find((p) => near([p.x, p.y], start(line), SNAP));
}
/**
 * The player a line is aimed at. Usually that is the player it is attached to. A line attached
 * to where another line ends, or to a spot along it, is aimed at whoever runs that line.
 */
export function playerAt(to: string | undefined, objects: PlayObject[]): PlayMark | undefined {
  if (!to) return undefined;
  const on = onLine(to);
  if (!on && !to.startsWith(END)) return objects.filter(isPlayer).find((p) => p.id === to);
  const line = objects.find((o) => o.id === (on ? on.line : to.slice(END.length)));
  return line && isLine(line) ? runnerOf(line, objects) : undefined;
}
/**
 * Keeps every line that is attached to the far end of another line ending exactly there, after
 * anything has moved. A line whose target line is gone is let go.
 */
export function syncEnds(objects: PlayObject[]): PlayObject[] {
  let out = objects;
  // Twice, so that a line attached to a line that is itself attached settles too.
  for (let pass = 0; pass < 2; pass++) {
    const lines = new Map(out.filter(isLine).map((l) => [l.id, l]));
    out = out.map((o) => {
      if (!isLine(o)) return o;
      let line = o;
      if (line.to?.startsWith(END)) {
        const target = lines.get(line.to.slice(END.length));
        if (!target || !moves(target) || target.id === line.id) line = { ...line, to: undefined };
        else if (!near(end(line), end(target), 0.001)) line = withEnd(line, 2, end(target));
      }
      const on = onLine(line.to);
      if (on) {
        // A pass thrown to a spot along another line keeps to that spot when the line is reshaped.
        const target = lines.get(on.line);
        if (!target || !moves(target) || target.id === line.id) line = { ...line, to: undefined };
        else {
          const at = spotOn(target, on.share);
          if (!near(end(line), at, 0.001)) line = withEnd(line, 2, at);
        }
      }
      if (line.from?.startsWith(END)) {
        const before = lines.get(line.from.slice(END.length));
        if (!before || !moves(before) || before.id === line.id) line = { ...line, from: undefined };
        else {
          if (!near(start(line), end(before), 0.001)) line = withEnd(line, 0, end(before));
          // It cannot begin until the line before it is finished, so it comes later in the order of movement.
          if ((line.order ?? 1) <= (before.order ?? 1)) line = { ...line, order: (before.order ?? 1) + 1 };
        }
      }
      return line;
    });
  }
  return out;
}

export function nearestAnchor(p: Pt, list: Anchor[], exclude?: string): Anchor | null {
  let best: Anchor | null = null;
  let bestD = SNAP;
  for (const a of list) {
    if (a.id === exclude) continue;
    const d = Math.hypot(a.x - p[0], a.y - p[1]);
    // Of two things at the same spot the earlier in the list wins: a player before the end of a line.
    if (d < bestD || (!best && d <= bestD)) {
      best = a;
      bestD = d;
    }
  }
  return best;
}

/** Moves one end of a line, keeping its bend the same relative to the line. */
export function withEnd(line: PlayLine, index: 0 | 2, p: Pt): PlayLine {
  const pts = line.points.map((q) => [...q]) as Pt[];
  const other = pts[index === 0 ? 2 : 0];
  const oldMid: Pt = [(pts[0][0] + pts[2][0]) / 2, (pts[0][1] + pts[2][1]) / 2];
  const bend: Pt = [pts[1][0] - oldMid[0], pts[1][1] - oldMid[1]];
  pts[index] = p;
  pts[1] = [(p[0] + other[0]) / 2 + bend[0], (p[1] + other[1]) / 2 + bend[1]];
  return { ...line, points: pts };
}

/** After something moved, drags along the ends of every line attached to it. */
export function followAnchor(objects: PlayObject[], id: string, p: Pt): PlayObject[] {
  return objects.map((o) => {
    if (!isLine(o)) return o;
    let line = o;
    if (line.from === id) line = withEnd(line, 0, p);
    if (line.to === id) line = withEnd(line, 2, p);
    return line;
  });
}

/** Plain words for what a line end is attached to, for the selection panel. */
export function describeAnchor(id: string | undefined, frame: PlayFrame): string {
  if (!id) return 'a free spot';
  if (id.startsWith('basket')) return 'the basket';
  if (id.startsWith(END)) {
    const runner = playerAt(id, frame.objects);
    return runner ? `where player ${runner.label || '?'} ends up` : 'where another line ends';
  }
  if (id.startsWith(ON)) {
    const runner = playerAt(id, frame.objects);
    return runner ? `player ${runner.label || '?'} on the move` : 'a spot along another line';
  }
  const m = frame.objects.find((o) => o.id === id);
  if (!m || !isMark(m)) return 'a free spot';
  return m.type === 'ball' ? 'the ball' : `player ${m.label || '?'}`;
}

/**
 * The path a player actually runs along a line. A line that ends on another player or the basket
 * is run only up to just short of it, so the runner stops beside the player or under the rim.
 */
export function travelPath(l: PlayLine): Pt[] {
  const pts = sampleLine(l.points, 32);
  if (!l.to) return pts;
  const total = pts.slice(1).reduce((acc, p, i) => acc + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
  let left = total - Math.min(l.to.startsWith('basket') ? 2.2 : MARK_R * 2 + 0.3, total * 0.6);
  const out: Pt[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const step = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (step >= left) {
      const t = step ? left / step : 0;
      out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]);
      break;
    }
    out.push(pts[i]);
    left -= step;
  }
  return out;
}

/**
 * Starts the next step from where this one ends, so each step only has to show new movement.
 *
 * - A player with a cut, dribble or screen line attached stands where that line ends. If the line
 *   ends on another player or the basket, they stop just short of it.
 * - The player with the ball is the circled one. The ball goes to whoever it was passed to,
 *   following a chain of passes, and otherwise stays with its holder wherever they moved. A pass
 *   to the basket or to open floor leaves a loose ball there. A ball drawn beside a player (the
 *   older way of showing possession) becomes that player's circle.
 * - Cones and shapes stay put. Lines and text labels belong to the step they were drawn in.
 *
 * Lines drawn before attachment existed have no `from` or `to`. For those, a line counts as
 * belonging to whatever its end sits on.
 */
export function carryForward(frame: PlayFrame, play: Court): PlayFrame {
  const lines = frame.objects.filter(isLine);
  const marks = frame.objects.filter(isMark);
  const players = marks.filter(isPlayer);
  const REACH = MARK_R + 1.4;

  const startsAt = (l: PlayLine, m: PlayMark) => (l.from ? l.from === m.id : near(start(l), [m.x, m.y], REACH));

  /** Where the traveller on this line ends up. */
  const landing = (l: PlayLine): Pt => {
    const path = travelPath(l);
    return path[path.length - 1];
  };

  const movedTo = new Map<string, Pt>();
  for (const p of players) {
    let at: Pt = [p.x, p.y];
    const used = new Set<string>();
    const first = lines.find((l) => l.kind !== 'pass' && startsAt(l, p));
    if (first) {
      used.add(first.id);
      at = landing(first);
      // A second, unattached line drawn on from where the first one ended continues the movement.
      let last = first;
      for (let hop = 0; hop < 5; hop++) {
        // The next line of the same player: one started from the end of the last, or drawn on from where it ended.
        const next = lines.find((l) => !used.has(l.id) && l.kind !== 'pass' && (l.from ? l.from === END + last.id : near(start(l), at, REACH)));
        if (!next) break;
        used.add(next.id);
        at = landing(next);
        last = next;
      }
    }
    movedTo.set(p.id, at);
  }

  const hoops = baskets(play);
  /** Follows the passes drawn from whoever has the ball. Ends with a player holding it, or a spot on the floor. */
  const chase = (holder: PlayMark | undefined, at: Pt, ballId?: string): { carrier?: PlayMark; spot: Pt | null } => {
    let carrier = holder;
    const used = new Set<string>();
    for (let hop = 0; hop < 6; hop++) {
      const from: Pt = carrier ? [carrier.x, carrier.y] : at;
      const pass = lines.find(
        (l) =>
          l.kind === 'pass' &&
          !used.has(l.id) &&
          (l.from ? l.from === carrier?.id || (hop === 0 && l.from === ballId) || (l.from.startsWith(END) && !!carrier && playerAt(l.from, frame.objects)?.id === carrier.id) : near(start(l), from, REACH) || (hop === 0 && near(start(l), at, REACH))),
      );
      if (!pass) break;
      used.add(pass.id);
      const hoop = pass.to ? hoops.find((h) => h.id === pass.to) : undefined;
      if (hoop) return { spot: [hoop.x, hoop.y] };
      const receiver = pass.to ? players.find((p) => p.id === playerAt(pass.to, frame.objects)?.id) : players.find((p) => near([p.x, p.y], end(pass), REACH));
      if (!receiver) return { spot: end(pass) };
      carrier = receiver;
    }
    return { carrier, spot: null };
  };

  /** Players who have the ball when the next step starts. */
  const holders = new Set<string>();
  /** Balls nobody is holding: shot at the basket, or passed to open floor. */
  const loose: Pt[] = [];
  for (const p of players.filter((q) => q.hasBall)) {
    const r = chase(p, [p.x, p.y]);
    if (r.carrier) holders.add(r.carrier.id);
    else if (r.spot) loose.push(r.spot);
  }
  /** Where each drawn ball goes. Null means a player ends up holding it, so the circle replaces it. */
  const ballSpot = new Map<string, Pt | null>();
  for (const o of marks) {
    if (o.type !== 'ball') continue;
    const at: Pt = [o.x, o.y];
    const holder = players
      .filter((p) => near([p.x, p.y], at, HOLD))
      .sort((p, q) => Math.hypot(p.x - o.x, p.y - o.y) - Math.hypot(q.x - o.x, q.y - o.y))[0] as PlayMark | undefined;
    const r = chase(holder, at, o.id);
    if (r.carrier) {
      holders.add(r.carrier.id);
      ballSpot.set(o.id, null);
    } else if (r.spot) {
      ballSpot.set(o.id, r.spot);
    } else {
      // A loose ball with a dribble drawn from it rolls there. Otherwise it stays put.
      const roll = lines.find((l) => l.kind === 'dribble' && (l.from ? l.from === o.id : near(start(l), at, REACH)));
      ballSpot.set(o.id, roll ? landing(roll) : at);
    }
  }

  const objects: PlayObject[] = [];
  for (const o of frame.objects) {
    if (isLine(o)) continue;
    if (!isMark(o)) {
      objects.push({ ...o, points: o.points.map((q) => [...q]) });
      continue;
    }
    if (o.type === 'text') continue;
    if (o.type === 'ball') {
      const spot = ballSpot.get(o.id);
      if (spot) objects.push({ ...o, x: spot[0], y: spot[1] });
      continue;
    }
    if (isPlayer(o)) {
      // Marks keep their identity from step to step, so a player keeps their label and color.
      const { hasBall: _had, ...rest } = o;
      const to = movedTo.get(o.id)!;
      objects.push({ ...rest, x: to[0], y: to[1], ...(holders.has(o.id) ? { hasBall: true } : {}) });
      continue;
    }
    objects.push({ ...o });
  }
  loose.forEach((spot, i) => objects.push({ id: `ball-${Date.now().toString(36)}-${i}`, type: 'ball', x: spot[0], y: spot[1], label: '' }));
  return { note: '', objects };
}
