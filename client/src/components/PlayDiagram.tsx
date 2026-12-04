// Drawing a play: the court, and the shapes, lines and marks on it. Everything is in feet, so the
// same drawing scales to a thumbnail, the editor or a printed sheet.
import { createContext, useContext, type CSSProperties, type ReactNode, type Ref } from 'react';
import type { Play, PlayFrame, PlayLine, PlayMark, PlayObject, PlayShape } from '../types';
import { diamondOf, hashOf, hoopsOf } from '../levels';
import { DIAMONDS, GRIDIRONS, METER, VOLLEY_COURTS, VOLLEY_LEFT, YARD, isDiamond, isGridiron, isVolley } from '../sports';

export type Pt = [number, number];

/** High school dimensions, in feet. A play drawn for college or the NBA takes what differs from levels.ts. */
export const COURT = { width: 50, half: 42, basketY: 5.25, threeR: 19.75, laneW: 12, ftY: 19, ftR: 6, centerR: 6 };
export const courtHeight = (court: Play['court'], level?: string) =>
  isDiamond(court) ? DIAMONDS[court].height : isGridiron(court) ? GRIDIRONS[court].height : isVolley(court) ? VOLLEY_COURTS[court].height : court === 'full' ? hoopsOf(level).half * 2 : hoopsOf(level).half;
const PAD = 1.2;
export const VIEW_PAD = PAD;
/** Room past each baseline, in feet, so a player can stand out of bounds for a throw-in. */
export const OUT = 4.5;
/** The part of the drawing that is shown: the court, a sliver at each side, and the room past each baseline. */
export const viewBoxFor = (h: number) => `${-PAD} ${-OUT} ${COURT.width + PAD * 2} ${h + OUT * 2}`;
/** A basketball court is seen sideways, baskets left and right, unless the play asks to be seen up and down. */
export const isSideways = (play: Pick<Play, 'court' | 'upright'>) => (play.court === 'half' || play.court === 'full') && !play.upright;
/** The part of the drawing that is shown for a play, whichever way its court is turned. */
export const viewBoxOf = (play: Pick<Play, 'court' | 'upright' | 'level'>) => {
  const h = courtHeight(play.court, play.level);
  return isSideways(play) ? `${-OUT} ${-PAD} ${h + OUT * 2} ${COURT.width + PAD * 2}` : viewBoxFor(h);
};
const Sideways = createContext(false);
/** How big the players, cones, balls and arrowheads of a play are drawn, where 1 is the usual size. */
const Scale = createContext(1);
export const cleanScale = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(1.6, Math.max(0.6, v)) : 1);
/**
 * Everything drawn for a play goes inside this. A court seen sideways is the same drawing turned a
 * quarter turn, so nothing about where things are changes. Letters and numbers are turned back by
 * whatever draws them, so they still read left to right.
 */
export function Surface({ play, children, gRef }: { play: Pick<Play, 'court' | 'upright' | 'scale'>; children: ReactNode; /** For turning a place on the screen into a place on the court. */ gRef?: Ref<SVGGElement> }) {
  const sideways = isSideways(play);
  return (
    <Sideways.Provider value={sideways}>
      <Scale.Provider value={cleanScale(play.scale)}>
        <g ref={gRef} transform={sideways ? `translate(0 ${COURT.width}) rotate(-90)` : undefined}>
          {children}
        </g>
      </Scale.Provider>
    </Sideways.Provider>
  );
}
/** Turns lettering at a spot back upright on a court that is seen sideways. */
export const useUpright = () => {
  const sideways = useContext(Sideways);
  return (x: number, y: number) => (sideways ? `rotate(90 ${x} ${y})` : undefined);
};
/** The class that colors the court for a play's chosen look. */
export const courtClass = (theme?: string) => (theme === 'wood' ? 'court-wood' : theme === 'dark' ? 'court-dark' : '');
export const MARK_R = 1.5;

export const isLine = (o: PlayObject): o is PlayLine => o.type === 'line';
export const isShape = (o: PlayObject): o is PlayShape => o.type === 'shape';
export const isMark = (o: PlayObject): o is PlayMark => o.type !== 'line' && o.type !== 'shape';
export const isPlayer = (o: PlayObject): o is PlayMark & { type: 'o' | 'x' } => o.type === 'o' || o.type === 'x';

/** Where the baskets are. A line can attach to one, just as it can to a player. */
export function baskets(play: Pick<Play, 'court' | 'flipped' | 'level'>): { id: string; x: number; y: number }[] {
  const { width: W, basketY } = COURT;
  const H = hoopsOf(play.level).half;
  if (play.court !== 'half' && play.court !== 'full') return [];
  if (play.court === 'full') return [{ id: 'basket', x: W / 2, y: basketY }, { id: 'basket2', x: W / 2, y: H * 2 - basketY }];
  return [{ id: 'basket', x: W / 2, y: play.flipped ? H - basketY : basketY }];
}

/** One end of the floor with the baseline along the top edge. */
function HalfCourt({ level }: { level?: string }) {
  const { width: W, basketY: by, ftY, ftR, centerR } = COURT;
  const { half: H, threeR: r, corner, laneW, restricted, innerCircle } = hoopsOf(level);
  const cx = W / 2;
  // Where the straight run in each corner meets the arc, measured from the baseline.
  const meet = by + Math.sqrt(Math.max(0, r * r - corner * corner));
  const lx = cx - laneW / 2;
  return (
    <g className="court-lines">
      <rect x={0} y={0} width={W} height={H} />
      {/* lane and free throw circle */}
      <rect x={lx} y={0} width={laneW} height={ftY} />
      <path d={`M ${cx - ftR} ${ftY} A ${ftR} ${ftR} 0 0 0 ${cx + ftR} ${ftY}`} />
      <path d={`M ${cx - ftR} ${ftY} A ${ftR} ${ftR} 0 0 1 ${cx + ftR} ${ftY}`} strokeDasharray="1 1" />
      {/* along each side of the lane: the block, then three hash marks, where players line up for a free throw */}
      {[lx, lx + laneW].map((x, side) => {
        const out = side === 0 ? -1 : 1;
        return (
          <g key={side}>
            <rect className="court-block" x={out < 0 ? x - 0.7 : x} y={7} width={0.7} height={1} />
            {[11, 14, 17].map((y) => (
              <line key={y} x1={x} y1={y} x2={x + out * 0.7} y2={y} />
            ))}
          </g>
        );
      })}
      {/* three point line: short straight runs, then the arc */}
      <path d={`M ${cx - corner} 0 L ${cx - corner} ${meet} A ${r} ${r} 0 0 0 ${cx + corner} ${meet} L ${cx + corner} 0`} />
      {/* the no-charge arc under the basket, where the level has one: from the backboard round the front of the rim */}
      {restricted > 0 && <path d={`M ${cx - restricted} 4 L ${cx - restricted} ${by} A ${restricted} ${restricted} 0 0 0 ${cx + restricted} ${by} L ${cx + restricted} 4`} />}
      {/* backboard and rim */}
      <line x1={cx - 3} y1={4} x2={cx + 3} y2={4} className="court-board" />
      <circle cx={cx} cy={by} r={0.75} />
      {/* half of the center circle */}
      <path d={`M ${cx - centerR} ${H} A ${centerR} ${centerR} 0 0 1 ${cx + centerR} ${H}`} />
      {innerCircle > 0 && <path d={`M ${cx - innerCircle} ${H} A ${innerCircle} ${innerCircle} 0 0 1 ${cx + innerCircle} ${H}`} />}
    </g>
  );
}

/** A baseball or softball field seen from above, home plate at the bottom, at the size of its level. */
function BaseballField({ court, level }: { court: 'infield' | 'diamond'; level?: string }) {
  const W = COURT.width;
  const { home, base: d, height: h, fence } = DIAMONDS[court];
  const dims = diamondOf(level);
  const [hx, hy] = home;
  const k = d / Math.SQRT2;
  // The pitcher's plate, and the arc from it where the infield dirt ends.
  const m = dims.pitch * d;
  const R = dims.arc * d;
  // Where the arc is drawn from, which on a few fields is not quite the pitcher's plate.
  const c = dims.arcFrom * d;
  /** How far across (and up) the dirt arc meets each foul line. */
  const s = (c + Math.sqrt(2 * R * R - c * c)) / 2;
  /** How far across (and up) each foul line runs: to the fence, or off the edge of the view. */
  const pole = fence ? (dims.fenceLine * d) / Math.SQRT2 : Math.min(hx, hy);
  const sag = dims.fenceCenter * d - pole;
  const fenceR = (pole * pole + sag * sag) / (2 * sag);
  const q = k - 0.2 * d;
  const bases: Pt[] = [[hx + k, hy - k], [hx, hy - 2 * k], [hx - k, hy - k], [hx, hy]];
  return (
    <g>
      <rect className="court-floor" x={0} y={0} width={W} height={h} />
      <path className="field-dirt" d={`M ${hx} ${hy} L ${hx - s} ${hy - s} A ${R} ${R} 0 0 1 ${hx + s} ${hy - s} Z`} />
      <circle className="field-dirt" cx={hx} cy={hy} r={0.16 * d} />
      {/* Grass inside the bases, and the dirt of the mound on it. A softball infield is dirt all the way across. */}
      {!dims.skinned && <path className="court-floor" d={`M ${hx} ${hy - k - q} L ${hx + q} ${hy - k} L ${hx} ${hy - k + q} L ${hx - q} ${hy - k} Z`} />}
      {dims.mound > 0 && <circle className="field-dirt" cx={hx} cy={hy - m} r={dims.mound * d} />}
      <g className="court-lines">
        <rect x={0} y={0} width={W} height={h} />
        <path d={`M ${hx - pole} ${hy - pole} L ${hx} ${hy} L ${hx + pole} ${hy - pole}`} />
        <path d={`M ${hx + k} ${hy - k} L ${hx} ${hy - 2 * k} L ${hx - k} ${hy - k}`} />
        <path d={`M ${hx - s} ${hy - s} A ${R} ${R} 0 0 1 ${hx + s} ${hy - s}`} />
        {fence && <path d={`M ${hx - pole} ${hy - pole} A ${fenceR} ${fenceR} 0 0 1 ${hx + pole} ${hy - pole}`} />}
        {dims.circle > 0 && <circle cx={hx} cy={hy - m} r={dims.circle * d} />}
        <line x1={hx - 0.04 * d} y1={hy - m} x2={hx + 0.04 * d} y2={hy - m} className="court-board" />
      </g>
      {bases.map(([x, y], i) => (
        <rect key={i} className="field-base" x={x - 0.035 * d} y={y - 0.035 * d} width={0.07 * d} height={0.07 * d} transform={`rotate(45 ${x} ${y})`} />
      ))}
    </g>
  );
}

/** A stretch of football field, offense at the bottom driving up. */
function FootballField({ court, level }: { court: 'gridiron' | 'redzone'; level?: string }) {
  const W = COURT.width;
  const { los, goal, height: h } = GRIDIRONS[court];
  const anchor = goal ?? los;
  const from = goal ?? 0;
  const every = (step: number) => {
    const out: number[] = [];
    for (let y = anchor - Math.floor((anchor - from) / step) * step; y < h - 0.01; y += step) out.push(y);
    return out;
  };
  // Hash marks at each yard: along both sidelines, and in from each by as much as the level sets them.
  const hash = hashOf(level) * W;
  const ticks = every(YARD)
    .map((y) => [0, W - 0.9, hash - 0.45, W - hash - 0.45].map((x) => `M ${x.toFixed(2)} ${y.toFixed(2)} h 0.9`).join(' '))
    .join(' ');
  return (
    <g>
      <rect className="court-floor" x={0} y={0} width={W} height={h} />
      {goal !== null && <rect className="field-zone" x={0} y={0} width={W} height={goal} />}
      <g className="court-lines">
        <rect x={0} y={0} width={W} height={h} />
        <path d={ticks} />
        {every(5 * YARD).map((y) => (
          <line key={y} x1={0} y1={y} x2={W} y2={y} className={y === goal ? 'court-board' : undefined} />
        ))}
      </g>
      <line className="field-los" x1={0} y1={los} x2={W} y2={los} />
    </g>
  );
}

/** A volleyball court seen from above: our side below the net, with the attack line 3 m back from it. */
function VolleyballCourt({ court }: { court: 'vfull' | 'vhalf' }) {
  const W = COURT.width;
  const { net, end, far, height: h } = VOLLEY_COURTS[court];
  const left = VOLLEY_LEFT;
  const right = W - VOLLEY_LEFT;
  const top = far ?? net;
  const attack = 3 * METER;
  return (
    <g>
      <rect className="court-floor" x={0} y={0} width={W} height={h} />
      {/* The playing area, tinted so the free space around it reads as out of bounds. */}
      <rect className="field-zone" x={left} y={top} width={right - left} height={end - top} />
      <g className="court-lines">
        <rect x={left} y={top} width={right - left} height={end - top} />
        <line x1={left} y1={net + attack} x2={right} y2={net + attack} />
        {far !== null && <line x1={left} y1={net - attack} x2={right} y2={net - attack} />}
      </g>
      {/* The net runs a little past each sideline, to the posts. */}
      <line className="court-net" x1={left - 2} y1={net} x2={right + 2} y2={net} />
    </g>
  );
}

/** The ground around the court, behind everything: where a player stands out of bounds. */
export const Apron = ({ h }: { h: number }) => <rect className="court-apron" x={-PAD} y={-OUT} width={COURT.width + PAD * 2} height={h + OUT * 2} />;

/** How wide one floorboard is drawn, in feet. Wider than a real board, so the boards can be made out at any size. */
const BOARD = 0.9;
/** Numbers that look random but are the same every time, so the floor does not change between drawings. */
function scatter(seed: number) {
  let t = seed;
  return () => {
    t = (t + 0x6d2b79f5) | 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
/** The browns a board can be tinted with. They are close to one another, so no board stands out as light or dark. */
const BROWNS = ['#8a5a26', '#7d4f1f', '#96632b', '#a06a2e', '#85561f', '#916029'];
const TILE_H = 23;
const STRIPS = 31;
/**
 * The boards of the pattern. Each strip across the floor is cut into two to four boards at
 * scattered places, and each board is tinted a little with one of the browns, by a scattered
 * amount. The last board of a strip runs round the end of the pattern to its start, so nothing
 * lines up where the pattern repeats.
 */
const BOARDS = (() => {
  const next = scatter(20261117);
  return Array.from({ length: STRIPS }, () => {
    const cuts = 2 + Math.floor(next() * 3);
    const joints = Array.from({ length: cuts }, () => 0.5 + next() * (TILE_H - 1)).sort((x, y) => x - y);
    // How strongly each board is tinted: a narrow range, so the floor varies without going patchy.
    const pieces = joints.map(() => ({ color: BROWNS[Math.floor(next() * BROWNS.length)], strength: 0.02 + next() * 0.075 }));
    return { joints, pieces };
  });
})();
/**
 * A wood floor, faintly: boards running the length of the court, each a slightly different brown,
 * with seams between them that can barely be made out. It lies over the court and under
 * everything drawn on it, and only shows on a court colored as wood.
 */
export function Grain({ h }: { h: number }) {
  return (
    <g className="court-grain" aria-hidden="true">
      <defs>
        <pattern id="court-boards" patternUnits="userSpaceOnUse" x={0} y={0} width={BOARD * STRIPS} height={TILE_H}>
          {BOARDS.map(({ joints, pieces }, i) => {
            const x = i * BOARD;
            const last = pieces[pieces.length - 1];
            return (
              <g key={i}>
                {/* from the last joint, round the end of the pattern, to the first */}
                <rect x={x} y={0} width={BOARD} height={joints[0]} fill={last.color} fillOpacity={last.strength} />
                <rect x={x} y={joints[joints.length - 1]} width={BOARD} height={TILE_H - joints[joints.length - 1]} fill={last.color} fillOpacity={last.strength} />
                {joints.slice(0, -1).map((j, n) => (
                  <rect key={n} x={x} y={j} width={BOARD} height={joints[n + 1] - j} fill={pieces[n].color} fillOpacity={pieces[n].strength} />
                ))}
                <line x1={x} y1={0} x2={x} y2={TILE_H} className="court-board-seam" />
                {joints.map((j, n) => (
                  <line key={n} x1={x} y1={j} x2={x + BOARD} y2={j} className="court-board-seam" />
                ))}
              </g>
            );
          })}
        </pattern>
      </defs>
      <rect x={-PAD} y={-OUT} width={COURT.width + PAD * 2} height={h + OUT * 2} fill="url(#court-boards)" />
    </g>
  );
}

export function Court({ court, flipped, level }: { court: Play['court']; flipped: boolean; /** The size it is drawn at. Left out, the usual one. */ level?: string }) {
  const W = COURT.width;
  const H = hoopsOf(level).half;
  const h = courtHeight(court, level);
  if (isDiamond(court)) return <BaseballField court={court} level={level} />;
  if (isGridiron(court)) return <FootballField court={court} level={level} />;
  if (isVolley(court)) return <VolleyballCourt court={court} />;
  return (
    <g>
      <rect className="court-floor" x={0} y={0} width={W} height={h} />
      {court === 'full' ? (
        <>
          <HalfCourt level={level} />
          <g transform={`rotate(180 ${W / 2} ${H})`}>
            <HalfCourt level={level} />
          </g>
        </>
      ) : (
        <g transform={flipped ? `rotate(180 ${W / 2} ${H / 2})` : undefined}>
          <HalfCourt level={level} />
        </g>
      )}
    </g>
  );
}

// --- Line geometry ----------------------------------------------------------
/** A line is start, a point it bends through, and end. This is the curve through all three. */
export function sampleLine(points: number[][], n = 36): Pt[] {
  const [s, m, e] = points;
  // Control point of the quadratic curve that passes through m at its midpoint.
  const c: Pt = [2 * m[0] - (s[0] + e[0]) / 2, 2 * m[1] - (s[1] + e[1]) / 2];
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = (1 - t) * (1 - t);
    const b = 2 * (1 - t) * t;
    const d = t * t;
    out.push([a * s[0] + b * c[0] + d * e[0], a * s[1] + b * c[1] + d * e[1]]);
  }
  return out;
}
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const toPath = (pts: Pt[]) => pts.map((p, i) => `${i ? 'L' : 'M'} ${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join(' ');
const lengthOf = (pts: Pt[]) => pts.slice(1).reduce((acc, p, i) => acc + dist(pts[i], p), 0);

/** The stretch of a path between `from` and `to` feet along it. */
function slice(pts: Pt[], from: number, to: number): Pt[] {
  const out: Pt[] = [];
  let run = 0;
  for (let i = 1; i < pts.length; i++) {
    const seg = dist(pts[i - 1], pts[i]);
    const at = (d: number): Pt => {
      const t = seg ? (d - run) / seg : 0;
      return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
    };
    if (out.length === 0 && run + seg >= from) out.push(at(from));
    if (out.length > 0) {
      if (run + seg >= to) {
        out.push(at(to));
        return out;
      }
      out.push(pts[i]);
    }
    run += seg;
  }
  return out.length > 1 ? out : pts;
}

/** How far a line stops short of whatever it is attached to, so it meets the edge of a player and not the middle. */
export function lineTrims(line: PlayLine, objects: PlayObject[], k = 1) {
  const gap = (id: string | undefined, atEnd: boolean) => {
    if (!id) return 0;
    if (id.startsWith('basket')) return atEnd ? 1.1 : 0;
    const m = objects.find((o) => o.id === id);
    if (!m || !isMark(m)) return 0;
    if (m.type === 'ball') return 0.95 * k;
    return MARK_R * k + (atEnd ? 0.3 : 0.1);
  };
  return { start: gap(line.from, false), end: gap(line.to, true) };
}

const HEAD_LENGTH = 1.5;
/** The drawn shape of a line: its body, and the arrowhead or screen bar at the end. */
function lineShape(line: PlayLine, trims = { start: 0, end: 0 }, size = 1) {
  const HEAD = HEAD_LENGTH * size;
  let pts = sampleLine(line.points);
  const full = lengthOf(pts);
  // Only trim when the line is long enough to still be a line afterwards.
  if (trims.start + trims.end > 0 && full > trims.start + trims.end + 1) pts = slice(pts, trims.start, full - trims.end);
  const end = pts[pts.length - 1];
  // Direction of travel at the very end.
  let k = pts.length - 2;
  while (k > 0 && dist(pts[k], end) < 0.4) k--;
  const len = dist(pts[k], end) || 1;
  const ux = (end[0] - pts[k][0]) / len;
  const uy = (end[1] - pts[k][1]) / len;
  const px = -uy;
  const py = ux;

  if (line.kind === 'screen') {
    const bar = `M ${end[0] + px * 1.3 * size} ${end[1] + py * 1.3 * size} L ${end[0] - px * 1.3 * size} ${end[1] - py * 1.3 * size}`;
    return { body: toPath(pts), bar, head: '' };
  }

  // Stop the body where the arrowhead begins so the stroke does not poke through its tip.
  const keep = Math.max(0, lengthOf(pts) - HEAD * 0.8);
  const body = slice(pts, 0, keep);

  let bodyPath = toPath(body);
  if (line.kind === 'dribble') {
    // A dribble is drawn as a wave along the path. It flattens out at both ends.
    const wave: Pt[] = [];
    let d = 0;
    for (let i = 0; i < body.length; i++) {
      if (i > 0) d += dist(body[i - 1], body[i]);
      const a = body[Math.max(0, i - 1)];
      const b = body[Math.min(body.length - 1, i + 1)];
      const l = dist(a, b) || 1;
      const nx = -(b[1] - a[1]) / l;
      const ny = (b[0] - a[0]) / l;
      const fade = Math.min(1, d / 1.2, (keep - d) / 1.2);
      const off = Math.sin((d / 2.2) * Math.PI * 2) * 0.55 * Math.max(0, fade);
      wave.push([body[i][0] + nx * off, body[i][1] + ny * off]);
    }
    bodyPath = toPath(wave);
  }
  const bx = end[0] - ux * HEAD;
  const byy = end[1] - uy * HEAD;
  const head = `M ${end[0]} ${end[1]} L ${bx + px * 0.65 * size} ${byy + py * 0.65 * size} L ${bx - px * 0.65 * size} ${byy - py * 0.65 * size} Z`;
  return { body: bodyPath, bar: '', head };
}

// --- Shapes, lines and marks ---------------------------------------------------
export function LineShape({ line, objects, selected, hit }: { line: PlayLine; objects?: PlayObject[]; selected?: boolean; hit?: ReactNode }) {
  const k = useContext(Scale);
  const s = lineShape(line, objects ? lineTrims(line, objects, k) : undefined, k);
  // A line drawn from a player who has a color of their own is drawn in that color, so it is plain whose it is.
  // A line started from the end of another line belongs to whoever that one belongs to.
  let from = line.from;
  for (let hop = 0; hop < 8 && from?.startsWith('end:'); hop++) {
    const before = objects?.find((o) => o.id === from!.slice(4));
    from = before && isLine(before) ? before.from : undefined;
  }
  const owner = from ? objects?.find((o) => o.id === from) : undefined;
  const color = owner && isPlayer(owner) ? owner.color : undefined;
  return (
    <g className={`play-line ${line.kind} ${selected ? 'selected' : ''} ${color ? 'owned' : ''}`} style={{ ...(color ? { '--line-color': color } : null), ...(k !== 1 ? { '--line-scale': k } : null) } as CSSProperties}>
      {hit}
      <path d={s.body} className="line-body" />
      {s.bar && <path d={s.bar} className="line-body bar" />}
      {s.head && <path d={s.head} className="line-head" />}
    </g>
  );
}

/** The four corners of the box an oval sits in, in order. An oval is stored as two opposite corners. */
export const ovalCorners = (points: number[][]): Pt[] => {
  const [[x1, y1], [x2, y2]] = points;
  return [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
};

export function ShapeView({ shape, selected }: { shape: PlayShape; selected?: boolean }) {
  const style = { fill: shape.color, stroke: shape.color, fillOpacity: shape.opacity };
  const cls = `play-shape ${selected ? 'selected' : ''}`;
  if (shape.shape === 'ellipse') {
    const [[x1, y1], [x2, y2]] = shape.points;
    return <ellipse className={cls} cx={(x1 + x2) / 2} cy={(y1 + y2) / 2} rx={Math.abs(x2 - x1) / 2} ry={Math.abs(y2 - y1) / 2} style={style} />;
  }
  return <polygon className={cls} points={shape.points.map((p) => p.join(',')).join(' ')} style={style} />;
}

/** The standard letter height of a label, in feet on the court. */
export const TEXT_SIZE = 1.7;
export const TEXT_FONTS: Record<NonNullable<PlayMark['font']>, string> = {
  serif: "Georgia, 'Times New Roman', serif",
  mono: "var(--mono), ui-monospace, Consolas, monospace",
  hand: "'Segoe Print', 'Bradley Hand', 'Comic Sans MS', 'Marker Felt', cursive",
};
/** Only what was changed from the standard look, so an untouched label follows the stylesheet. */
function textStyle(mark: PlayMark): CSSProperties | undefined {
  const style: CSSProperties = {};
  if (mark.color) style.fill = mark.color;
  if (mark.size) style.fontSize = `${mark.size}px`;
  if (mark.font) style.fontFamily = TEXT_FONTS[mark.font];
  if (mark.bold === false) style.fontWeight = 400;
  if (mark.italic) style.fontStyle = 'italic';
  return Object.keys(style).length ? style : undefined;
}

let measurer: CanvasRenderingContext2D | null | undefined;
/** How wide some words are when lettered the way a label is, in feet on the court. */
function textWidth(text: string, mark: PlayMark, size: number) {
  if (measurer === undefined) measurer = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  // With nothing to measure with, a fair guess for this weight of lettering.
  if (!measurer) return text.length * size * 0.56;
  const root = getComputedStyle(document.documentElement);
  const family = (mark.font ? TEXT_FONTS[mark.font] : 'var(--sans)').replace(/var\((--[a-z-]+)\)/g, (_m, name) => root.getPropertyValue(name).trim() || 'sans-serif');
  measurer.font = `${mark.italic ? 'italic ' : ''}${mark.bold === false ? 400 : 600} 100px ${family}`;
  return (measurer.measureText(text).width / 100) * size;
}
/**
 * A label laid out in its box: the lines its words break into, and the box's size. A label with
 * no width of its own is as wide as its longest line. A word longer than the box keeps its line.
 * Line breaks typed into the label are kept.
 */
export function textBox(mark: PlayMark) {
  const size = mark.size ?? TEXT_SIZE;
  const text = mark.label || 'Text';
  const lineHeight = size * 1.22;
  const lines: string[] = [];
  // Each line the writer broke off is laid out by itself: kept whole with no width set, wrapped to the box otherwise.
  for (const para of text.split('\n')) {
    if (!mark.w) lines.push(para);
    else {
      let line = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const longer = line ? `${line} ${word}` : word;
        if (line && textWidth(longer, mark, size) > mark.w) {
          lines.push(line);
          line = word;
        } else line = longer;
      }
      lines.push(line);
    }
  }
  const width = mark.w ?? Math.max(size, ...lines.map((l) => textWidth(l, mark, size)));
  return { lines, width, height: lines.length * lineHeight, lineHeight };
}

/**
 * The ball of the sport the surface belongs to, drawn around 0,0: a basketball on a court, a
 * baseball on a diamond, a football on a gridiron, a volleyball on a volleyball court.
 * The colours are set here and not in the stylesheet, so they are the same wherever it is drawn.
 */
export function Ball({ court, r = 0.8 }: { court?: Play['court']; r?: number }) {
  const ink = '#16130f';
  const seam = { fill: 'none', stroke: ink, strokeWidth: r * 0.13, strokeLinecap: 'round' } as const;
  const edge = { stroke: ink, strokeWidth: r * 0.16 };
  if (court && isGridiron(court)) {
    const w = r * 1.45;
    const t = r * 0.95;
    return (
      <g transform="rotate(-35)">
        <path d={`M ${-w} 0 Q 0 ${-t * 1.5} ${w} 0 Q 0 ${t * 1.5} ${-w} 0 Z`} style={{ fill: '#8a4b2a', ...edge }} />
        <path d={`M ${-r * 0.5} 0 H ${r * 0.5} M ${-r * 0.3} ${-r * 0.22} V ${r * 0.22} M 0 ${-r * 0.22} V ${r * 0.22} M ${r * 0.3} ${-r * 0.22} V ${r * 0.22}`} style={{ ...seam, stroke: '#fff' }} />
      </g>
    );
  }
  if (court && isDiamond(court))
    return (
      <g>
        <circle r={r} style={{ fill: '#fff', ...edge }} />
        <path d={`M ${-r * 0.5} ${-r * 0.78} Q ${-r * 0.05} 0 ${-r * 0.5} ${r * 0.78} M ${r * 0.5} ${-r * 0.78} Q ${r * 0.05} 0 ${r * 0.5} ${r * 0.78}`} style={{ ...seam, stroke: '#d0312d' }} />
      </g>
    );
  if (court && isVolley(court))
    return (
      <g>
        <circle r={r} style={{ fill: '#fff8d6', ...edge }} />
        <path
          d={`M 0 0 Q ${r * 0.1} ${-r * 0.7} ${-r * 0.5} ${-r * 0.86} M 0 0 Q ${r * 0.65} ${r * 0.25} ${r * 0.98} ${-r * 0.1} M 0 0 Q ${-r * 0.7} ${r * 0.3} ${-r * 0.45} ${r * 0.88}`}
          style={{ ...seam, stroke: '#2b5fb3' }}
        />
      </g>
    );
  return (
    <g>
      <circle r={r} style={{ fill: '#eb6834', ...edge }} />
      <path d={`M ${-r} 0 H ${r} M 0 ${-r} V ${r} M ${-r * 0.7} ${-r * 0.7} Q ${-r * 0.15} 0 ${-r * 0.7} ${r * 0.7} M ${r * 0.7} ${-r * 0.7} Q ${r * 0.15} 0 ${r * 0.7} ${r * 0.7}`} style={seam} />
    </g>
  );
}

export function MarkShape({ mark, selected, court }: { mark: PlayMark; selected?: boolean; /** The surface, which says what kind of ball this sport plays with. */ court?: Play['court'] }) {
  const cls = `play-mark ${mark.type} ${mark.hasBall ? 'has-ball' : ''} ${selected ? 'selected' : ''}`;
  const turn = useUpright()(mark.x, mark.y);
  const k = useContext(Scale);
  if (mark.type === 'ball')
    return (
      <g className={cls} transform={`translate(${mark.x} ${mark.y})${turn ? ' rotate(90)' : ''}${k !== 1 ? ` scale(${k})` : ''}`}>
        <Ball court={court} />
      </g>
    );
  if (mark.type === 'cone')
    return (
      // A training cone seen from the side: a flat foot, a tapering body with a rounded top, and a white band round it.
      <g className={cls} transform={`${turn ?? ''} translate(${mark.x} ${mark.y})${k !== 1 ? ` scale(${k})` : ''}`}>
        <rect className="cone-foot" x={-1.08} y={0.6} width={2.16} height={0.34} rx={0.13} />
        <path className="cone-body" d="M -0.74 0.6 L -0.17 -0.98 Q 0 -1.14 0.17 -0.98 L 0.74 0.6 Z" />
        <path className="cone-band" d="M -0.43 -0.27 L 0.43 -0.27 L 0.55 0.07 L -0.55 0.07 Z" />
      </g>
    );
  if (mark.type === 'text') {
    const box = textBox(mark);
    return (
      <g className={cls} transform={turn}>
        {/* The label's box: what is grabbed to move it, and outlined while it is selected. */}
        <rect className="text-box" x={mark.x - box.width / 2 - 0.5} y={mark.y - box.height / 2 - 0.25} width={box.width + 1} height={box.height + 0.5} rx={0.4} />
        <text x={mark.x} y={mark.y - box.height / 2 + box.lineHeight / 2} textAnchor="middle" dominantBaseline="central" style={textStyle(mark)}>
          {box.lines.map((line, i) => (
            <tspan key={i} x={mark.x} y={mark.y - box.height / 2 + box.lineHeight / 2 + i * box.lineHeight}>
              {line}
            </tspan>
          ))}
        </text>
      </g>
    );
  }
  // A player's own color, if one was chosen, replaces the default ink.
  const style = mark.color ? ({ '--mark-color': mark.color } as CSSProperties) : undefined;
  return (
    <g className={cls} style={style} transform={k !== 1 ? `translate(${mark.x} ${mark.y}) scale(${k}) translate(${-mark.x} ${-mark.y})` : undefined}>
      {/* Only the player with the ball is circled. Everyone else is a bare label, with an invisible disc so it is easy to grab. */}
      <circle cx={mark.x} cy={mark.y} r={MARK_R} className={mark.hasBall ? 'ring' : 'grab'} />
      <text x={mark.x} y={mark.y} textAnchor="middle" dominantBaseline="central" transform={turn}>
        {mark.label}
      </text>
    </g>
  );
}

/** A finished, non-interactive drawing of one step. Shapes sit under the lines, and marks on top. */
export function PlayDiagram({ play, frame, className = '' }: { play: Pick<Play, 'court' | 'flipped' | 'upright' | 'theme' | 'scale' | 'level'>; frame: PlayFrame; className?: string }) {
  const h = courtHeight(play.court, play.level);
  return (
    <svg className={`play-svg ${courtClass(play.theme)} ${className}`} viewBox={viewBoxOf(play)} role="img" aria-label={frame.note || 'Play diagram'}>
      <Surface play={play}>
        <Apron h={h} />
        <Court court={play.court} flipped={play.flipped} level={play.level} />
        {play.theme === 'wood' && <Grain h={h} />}
        {frame.objects.filter(isShape).map((o) => (
          <ShapeView key={o.id} shape={o} />
        ))}
        {frame.objects.filter(isLine).map((o) => (
          <LineShape key={o.id} line={o} objects={frame.objects} />
        ))}
        {frame.objects.filter(isMark).map((o) => (
          <MarkShape key={o.id} mark={o} court={play.court} />
        ))}
      </Surface>
    </svg>
  );
}

/** Every step of a play side by side, each with its number and note. Used on printed sheets and previews. */
export function PlaySteps({ play, columns, only }: { play: Play; columns?: number; /** Step numbers to show, counting from 1. Left out, every step is shown. */ only?: Set<number> }) {
  const shown = play.frames.map((f, i) => ({ f, i })).filter(({ i }) => !only || only.has(i + 1));
  // A full court seen sideways is wide, so fewer fit across.
  const cols = columns ?? Math.min(play.frames.length, play.court === 'full' ? (isSideways(play) ? 2 : 4) : 3);
  return (
    <div className="play-steps" style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.max(1, cols)}, minmax(0, 1fr))`, gap: '10px' }}>
      {shown.map(({ f, i }) => (
        <figure key={i} className="play-step" style={{ margin: 0 }}>
          <PlayDiagram play={play} frame={f} />
          {(play.frames.length > 1 || f.note) && (
            <figcaption style={{ fontSize: '0.82em', marginTop: 3 }}>
              {play.frames.length > 1 && <strong>{i + 1}. </strong>}
              {f.note}
            </figcaption>
          )}
        </figure>
      ))}
    </div>
  );
}
