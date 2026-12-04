// The sizes a court or field can be drawn at. A play keeps one in `level`; '' is the size plays
// were always drawn at: a high school basketball court, a 90 foot diamond, high school hash marks.
// Every number here is from the rule book of the level it names, in feet.
import type { Play } from './types';

type Surface = Play['court'];
const isHoops = (court: Surface) => court === 'half' || court === 'full';
const isBall = (court: Surface) => court === 'infield' || court === 'diamond';
const isGrid = (court: Surface) => court === 'gridiron' || court === 'redzone';

// ---------------------------------------------------------------- Basketball

export interface HoopsDims {
  /** Baseline to the middle of the court. */
  half: number;
  /** The three-point arc, from the middle of the basket. */
  threeR: number;
  /** How far out from the middle of the basket the straight run in each corner is. The same as the arc where the line has no flat corner. */
  corner: number;
  laneW: number;
  /** The no-charge arc under the basket, from its middle. 0 where the level has none. */
  restricted: number;
  /** A small circle inside the center circle, as the NBA draws. 0 for none. */
  innerCircle: number;
}
const HOOPS: Record<string, HoopsDims> = {
  // NFHS: 84 by 50, a 19 ft 9 in arc all the way round, a 12 ft lane, and no arc under the basket.
  '': { half: 42, threeR: 19.75, corner: 19.75, laneW: 12, restricted: 0, innerCircle: 0 },
  // NCAA, men and women: 94 by 50, a 22 ft 1 3/4 in arc that is 21 ft 7 7/8 in in the corners, a 12 ft lane, a 4 ft arc under the basket.
  ncaa: { half: 47, threeR: 22 + 1.75 / 12, corner: 21 + 7.875 / 12, laneW: 12, restricted: 4, innerCircle: 0 },
  // NBA: 94 by 50, a 23 ft 9 in arc that is 22 ft in the corners, a 16 ft lane, a 4 ft arc under the basket.
  nba: { half: 47, threeR: 23.75, corner: 22, laneW: 16, restricted: 4, innerCircle: 2 },
};
export const hoopsOf = (level?: string): HoopsDims => HOOPS[level || ''] ?? HOOPS[''];

// ---------------------------------------------------------------- Baseball and softball

/** A diamond, in base lengths: everything on it is a share of the distance between bases. */
export interface DiamondDims {
  /** Feet between bases, which the rest is worked out against. */
  base: number;
  /** Home plate to the pitcher's plate. */
  pitch: number;
  /** The edge of the infield dirt: an arc of this radius, drawn from a point this far from home plate (the pitcher's plate, on most fields). */
  arc: number;
  arcFrom: number;
  /** A softball infield is all dirt, with no grass inside the bases. */
  skinned: boolean;
  /** The dirt of the mound, as a radius. 0 where the pitcher throws from flat ground. */
  mound: number;
  /** The pitcher's circle, as a radius. 0 in baseball. */
  circle: number;
  /** The fence, down each line and in center field. */
  fenceLine: number;
  fenceCenter: number;
}
const feet = (base: number, d: { pitch: number; arc: number; arcFrom?: number; mound: number; circle: number; fenceLine: number; fenceCenter: number; skinned?: boolean }): DiamondDims => ({
  base,
  pitch: d.pitch / base,
  arc: d.arc / base,
  arcFrom: (d.arcFrom ?? d.pitch) / base,
  skinned: !!d.skinned,
  mound: d.mound / base,
  circle: d.circle / base,
  fenceLine: d.fenceLine / base,
  fenceCenter: d.fenceCenter / base,
});
const DIAMOND_LEVELS: Record<string, DiamondDims> = {
  // High school, college and pro: 90 ft bases, 60 ft 6 in to the rubber, dirt to an arc 95 ft from it, an 18 ft mound.
  '': feet(90, { pitch: 60.5, arc: 95, mound: 9, circle: 0, fenceLine: 324, fenceCenter: 387 }),
  // Intermediate (50/70): 70 ft bases, 50 ft to the rubber, a 12 ft mound. Little League's conversion guide marks the
  // dirt arc 69 ft from where the 46 ft rubber was.
  bb70: feet(70, { pitch: 50, arc: 69, arcFrom: 46, mound: 6, circle: 0, fenceLine: 225, fenceCenter: 250 }),
  // Youth (Little League): 60 ft bases, 46 ft to the rubber, a 10 ft mound, a fence at 200 ft. Little League's layout gives
  // no radius for the dirt arc: 50 ft from the rubber is what fields are commonly built to.
  bb60: feet(60, { pitch: 46, arc: 50, mound: 5, circle: 0, fenceLine: 200, fenceCenter: 200 }),
  // Fastpitch softball: 60 ft bases, a skinned infield to an arc 60 ft from the pitcher's plate, a 16 ft pitcher's circle.
  // College fences are 200 ft down the lines and 220 ft to center. The younger ages' fences are the usual ones, not a rule read here.
  sb43: feet(60, { pitch: 43, arc: 60, mound: 0, circle: 8, fenceLine: 200, fenceCenter: 220, skinned: true }),
  sb40: feet(60, { pitch: 40, arc: 60, mound: 0, circle: 8, fenceLine: 200, fenceCenter: 200, skinned: true }),
  sb35: feet(60, { pitch: 35, arc: 60, mound: 0, circle: 8, fenceLine: 175, fenceCenter: 175, skinned: true }),
};
export const diamondOf = (level?: string): DiamondDims => DIAMOND_LEVELS[level || ''] ?? DIAMOND_LEVELS[''];

// ---------------------------------------------------------------- Football

/** How far in from each sideline the hash marks are, as a share of the field's width (160 ft at every level). */
const HASHES: Record<string, number> = {
  // High school: the field in thirds, 53 ft 4 in from each sideline.
  '': 1 / 3,
  // College: 60 ft from each sideline, 40 ft apart.
  ncaa: 60 / 160,
  // NFL: 70 ft 9 in from each sideline, 18 ft 6 in apart.
  nfl: 70.75 / 160,
};
export const hashOf = (level?: string) => HASHES[level || ''] ?? HASHES[''];

// ---------------------------------------------------------------- Choosing one

export interface LevelChoice {
  id: string;
  label: string;
}
/** The sizes offered for a surface, the usual one first. Softball has its own, told from the team's sport. None for a surface that is one size everywhere. */
export function levelChoices(court: Surface, sportName: string | undefined): LevelChoice[] {
  if (isHoops(court))
    return [
      { id: '', label: 'High school (84 ft, 19 ft 9 in arc)' },
      { id: 'ncaa', label: 'College (94 ft, 22 ft 1¾ in arc)' },
      { id: 'nba', label: 'NBA (94 ft, 23 ft 9 in arc)' },
    ];
  if (isBall(court)) {
    const softball = [
      { id: 'sb43', label: 'Softball: high school and college (43 ft pitching)' },
      { id: 'sb40', label: 'Softball: 12U (40 ft pitching)' },
      { id: 'sb35', label: 'Softball: 10U (35 ft pitching)' },
    ];
    const baseball = [
      { id: '', label: 'Baseball: high school, college and pro (90 ft bases)' },
      { id: 'bb70', label: 'Baseball: intermediate (70 ft bases, 50 ft pitching)' },
      { id: 'bb60', label: 'Baseball: youth (60 ft bases, 46 ft pitching)' },
    ];
    return /softball/i.test(sportName || '') ? [...softball, ...baseball] : [...baseball, ...softball];
  }
  if (isGrid(court))
    return [
      { id: '', label: 'High school hash marks' },
      { id: 'ncaa', label: 'College hash marks' },
      { id: 'nfl', label: 'NFL hash marks' },
    ];
  return [];
}
/** A level that the surface has, or '' when it has no such size. Switching from a court to a field drops a court's level. */
export const levelFor = (court: Surface, level: string | undefined, sportName?: string) => (levelChoices(court, sportName).some((c) => c.id === (level || '')) ? level || '' : '');

/**
 * Where a point on a basketball court belongs when the court changes length. It keeps its
 * distance from the baseline it is nearer to, so a player in the corner stays in the corner.
 */
export function moveHoops(court: Surface, from: string | undefined, to: string | undefined, flipped: boolean): ((p: number[]) => number[]) | null {
  const a = hoopsOf(from).half;
  const b = hoopsOf(to).half;
  if (!isHoops(court) || a === b) return null;
  // Half court: the baseline is the top edge, or the bottom one when it is flipped.
  if (court === 'half') return ([x, y]) => [x, flipped ? Math.max(0, y + (b - a)) : Math.min(b, y)];
  return ([x, y]) => [x, y <= a ? Math.min(b, y) : Math.max(b, y + 2 * (b - a))];
}
