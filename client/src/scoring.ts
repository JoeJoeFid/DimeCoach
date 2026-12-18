// Keeping score: the plays a scorer taps in, and every number worked out from them.
// The server keeps the same list (server/games.js) and only ever adds up the points.

/** A made shot worth 1, 2 or 3; a missed one; or one of the other things a player does. 'p1' is a point with nothing known about how it was scored. */
export type EvType = 'p1' | 'm1' | 'm2' | 'm3' | 'x1' | 'x2' | 'x3' | 'reb' | 'ast' | 'stl' | 'blk' | 'to' | 'pf';
export interface GameEvent {
  id: string;
  side: 'us' | 'them';
  /** A roster player, or one of the opponent's when they are tracked. Null when the play is the team's as a whole. */
  player: number | null;
  type: EvType;
  period: number;
  /** Seconds left in the period, when the scorer is running a clock. */
  clock: number | null;
  at: number;
  /**
   * For an assist, the id of the made shot it set up; for a rebound, the id of the missed shot it
   * came off. Null when the play was put in by itself, with its own button. Left out on plays
   * recorded before this was kept: those are matched to the shot recorded just before them.
   */
  for?: string | null;
  /** An amount that goes with a play in another sport (sportScoring.ts): yards, in football. */
  v?: number;
  /** A turnover: how the ball was lost. Left out when nobody was asked, and on every turnover from before this was kept: those are of no known type. */
  to_type?: ToType;
  /**
   * The id of the play this one came with. On a steal, the turnover that credited it: a stolen pass
   * or dribble. On a turnover, the steal that charged it to the other team. Taking the first play
   * out takes this one out with it.
   */
  of?: string;
  /** A turnover from before its type was kept: whether it was forced. No longer asked. */
  forced?: boolean;
  /** Who forced such a turnover: a player of the other side from the one that lost the ball. */
  by?: number;
  /** A foul that sent the other side to the line: how many free throws it gave them. Set when their free throws are the very next thing put in. */
  fts?: number;
  /** Where a shot was taken on the half court, as shares of its width and of its depth from the baseline. */
  x?: number;
  y?: number;
  /** How the shooter got to the spot: points across the half court, in the same shares, the last one where the shot went up. */
  path?: [number, number][];
}
/** How a turnover happened. A stolen pass or dribble is also a steal for the other side. */
export type ToType = 'pass' | 'dribble' | 'violation' | 'other';
export const TO_TYPES: [ToType, string][] = [['pass', 'Pass stolen'], ['dribble', 'Dribble stolen'], ['violation', 'Violation'], ['other', 'Other']];
export const isStolen = (t: ToType | undefined) => t === 'pass' || t === 'dribble';
/** What a team tracks while it scores a game. A stat that is off has no button on the pad and is never asked about. */
export interface ScoringConfig {
  reb: boolean;
  ast: boolean;
  stl: boolean;
  blk: boolean;
  to: boolean;
  pf: boolean;
  /** After a turnover, ask how it happened: a stolen pass or dribble, a violation, or something else. (Named for what it used to ask: whether the turnover was forced.) */
  forced: boolean;
  /** After a shot, ask where on the court it was taken. */
  place: boolean;
}
export const DEFAULT_SCORING: ScoringConfig = { reb: true, ast: true, stl: true, blk: true, to: true, pf: true, forced: false, place: false };
export interface ScoreState {
  /** "score" is just the two scores. "full" is who did what. */
  mode: 'score' | 'full';
  period: number;
  status: 'live' | 'final';
  /** The players on the floor. */
  on: number[];
  timed: boolean;
  period_secs: number;
  clock_left: number | null;
  /** This game is played in halves, not quarters. Chosen game by game, under the period button. */
  halves?: boolean;
  /** The opponent's players are tracked one by one, not only their score. */
  opp_advanced: boolean;
  opp_players: { id: number; label: string }[];
  /** The name of the file the plays were made from, when they were brought in as totals and not tapped in. */
  imported?: string;
}
export interface Scoresheet {
  id: number;
  scope: 'team' | 'personal';
  plan_id: number | null;
  team_id: number | null;
  player_id: number | null;
  player_name: string;
  title: string;
  date: string;
  state: ScoreState;
  events: GameEvent[];
  us: number;
  them: number;
  status: 'live' | 'final';
  rev: number;
  scorer_id: number | null;
  scorer: string;
  shared: boolean;
  updated_at: string;
  /** Season lists only. */
  opponent?: string;
  team?: string;
  by?: string;
}
export const newState = (mode: ScoreState['mode'] = 'score', halves = false): ScoreState => ({ mode, halves, period: 1, status: 'live', on: [], timed: false, period_secs: 480, clock_left: null, opp_advanced: false, opp_players: [] });

export const POINTS: Partial<Record<EvType, number>> = { p1: 1, m1: 1, m2: 2, m3: 3 };
/** How a play reads in the list: "made a 3". */
export const EV_WORDS: Record<EvType, string> = {
  p1: 'point', m1: 'made a free throw', m2: 'made a 2', m3: 'made a 3', x1: 'missed a free throw', x2: 'missed a 2', x3: 'missed a 3',
  reb: 'rebound', ast: 'assist', stl: 'steal', blk: 'block', to: 'turnover', pf: 'foul',
};
export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
export const scoreOf = (events: GameEvent[]) => ({
  us: events.reduce((n, e) => n + (e.side === 'us' ? POINTS[e.type] ?? 0 : 0), 0),
  them: events.reduce((n, e) => n + (e.side === 'them' ? POINTS[e.type] ?? 0 : 0), 0),
});
/** "4:05" from seconds. */
export const clockText = (secs: number) => `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`;
/** "Q2", or "OT" after the fourth. For a game of halves: "H1", "H2", then "OT". */
export const periodName = (p: number, halves = false) => {
  const last = halves ? 2 : 4;
  return p <= last ? `${halves ? 'H' : 'Q'}${p}` : p === last + 1 ? 'OT' : `OT${p - last}`;
};

/** One player's (or one side's) numbers. */
export interface StatLine {
  pts: number;
  fgm: number;
  fga: number;
  tpm: number;
  tpa: number;
  ftm: number;
  fta: number;
  /** Every rebound: the two kinds below added together. */
  reb: number;
  /** Offensive: off one of the team's own missed shots. */
  oreb: number;
  /** Defensive: put in with the rebound button by itself. */
  dreb: number;
  ast: number;
  stl: number;
  blk: number;
  to: number;
  /** Turnovers by how they happened. Every turnover is in exactly one of these five; the last is those of no known type. */
  to_pass: number;
  to_drib: number;
  to_viol: number;
  to_other: number;
  to_unk: number;
  /** Turnovers by the other side that this player, or this side, forced: only on games from when that was asked. */
  fto: number;
  pf: number;
}
export const emptyLine = (): StatLine => ({ pts: 0, fgm: 0, fga: 0, tpm: 0, tpa: 0, ftm: 0, fta: 0, reb: 0, oreb: 0, dreb: 0, ast: 0, stl: 0, blk: 0, to: 0, to_pass: 0, to_drib: 0, to_viol: 0, to_other: 0, to_unk: 0, fto: 0, pf: 0 });
const TO_KEY = { pass: 'to_pass', dribble: 'to_drib', violation: 'to_viol', other: 'to_other' } as const;
/** The kinds of turnover as a table's columns and a line of words name them. */
export const TO_PARTS: [keyof StatLine, string, string][] = [['to_pass', 'TO Pass', 'pass stolen'], ['to_drib', 'TO Drib', 'dribble stolen'], ['to_viol', 'TO Viol', 'violation'], ['to_other', 'TO Other', 'other'], ['to_unk', 'TO Unk', 'type unknown']];
/** Whether any turnover in a line has a known type: without one there is nothing to break down. */
export const hasToTypes = (l: StatLine) => l.to_pass + l.to_drib + l.to_viol + l.to_other > 0;
/** A line's turnovers by type, as "2 pass stolen, 1 violation". Empty when none has a known type. */
export const toBreakdown = (l: StatLine) => (hasToTypes(l) ? TO_PARTS.filter(([k]) => l[k] > 0).map(([k, , words]) => `${l[k]} ${words}`).join(', ') : '');
export function addTo(line: StatLine, e: GameEvent) {
  line.pts += POINTS[e.type] ?? 0;
  if (e.type === 'm2' || e.type === 'm3') line.fgm++;
  if (e.type === 'm2' || e.type === 'm3' || e.type === 'x2' || e.type === 'x3') line.fga++;
  if (e.type === 'm3') line.tpm++;
  if (e.type === 'm3' || e.type === 'x3') line.tpa++;
  if (e.type === 'm1') line.ftm++;
  if (e.type === 'm1' || e.type === 'x1') line.fta++;
  if (e.type === 'reb' || e.type === 'ast' || e.type === 'stl' || e.type === 'blk' || e.type === 'to' || e.type === 'pf') line[e.type]++;
  if (e.type === 'to') line[(e.to_type && TO_KEY[e.to_type]) || 'to_unk']++;
}
/** Plays brought in from a file as totals are in no order, so nothing is read from which came before which. */
const fromFile = (e: GameEvent) => e.id.startsWith('imp');
/**
 * Finds the shot behind a play: the made shot an assist set up, or the team's own miss a rebound
 * came off. Null when there is none. A play from before the link was kept is matched to the shot
 * recorded just before it, which is how the pad has always asked.
 */
export function shotFinder(events: GameEvent[]) {
  const byId = new Map(events.map((e) => [e.id, e]));
  return (i: number): GameEvent | null => {
    const e = events[i];
    if (e.type !== 'ast' && e.type !== 'reb') return null;
    if (e.for !== undefined) return e.for === null ? null : (byId.get(e.for) ?? null);
    const prev = events[i - 1];
    if (!prev || fromFile(e) || prev.side !== 'us') return null;
    if (e.type === 'ast') return e.side === 'us' && (prev.type === 'm2' || prev.type === 'm3') ? prev : null;
    return prev.type === 'x2' || prev.type === 'x3' ? prev : null;
  };
}
/** Whether a rebound by the team was offensive: it came off one of the team's own missed shots. */
const offensive = (e: GameEvent, shot: GameEvent | null) => e.side === 'us' && (e.for !== undefined ? e.for !== null : shot !== null);
/** The numbers for one side, and within it for each player who did anything. */
export function linesOf(events: GameEvent[], side: 'us' | 'them') {
  const total = emptyLine();
  const players = new Map<number, StatLine>();
  const shot = shotFinder(events);
  events.forEach((e, i) => {
    // A turnover the other side was forced into is this side's doing, and the doing of whoever forced it.
    if (e.side !== side && e.type === 'to' && e.forced) {
      total.fto++;
      if (e.by !== undefined) {
        if (!players.has(e.by)) players.set(e.by, emptyLine());
        players.get(e.by)!.fto++;
      }
    }
    if (e.side !== side) return;
    const kind = e.type === 'reb' ? (offensive(e, shot(i)) ? 'oreb' : 'dreb') : null;
    if (e.player !== null && !players.has(e.player)) players.set(e.player, emptyLine());
    for (const line of e.player === null ? [total] : [total, players.get(e.player)!]) {
      addTo(line, e);
      if (kind) line[kind]++;
    }
  });
  return { total, players };
}
/** Who set up whom: one entry for each assist by a player of the team whose scorer is known. */
export function assistPairs(events: GameEvent[]) {
  const shot = shotFinder(events);
  const pairs: { from: number; to: number }[] = [];
  /** Assists by the team with no scorer to pair them with. */
  let loose = 0;
  events.forEach((e, i) => {
    if (e.type !== 'ast' || e.side !== 'us') return;
    const s = shot(i);
    if (e.player !== null && s && s.player !== null && s.player !== e.player) pairs.push({ from: e.player, to: s.player });
    else loose++;
  });
  return { pairs, loose };
}
/** How each play reads in the list, by its id: a rebound says which kind, and an assist carries who scored. */
export function playWords(events: GameEvent[]) {
  const shot = shotFinder(events);
  const out = new Map<string, { words: string; scorer: number | null }>();
  events.forEach((e, i) => {
    const s = shot(i);
    const words = e.type === 'reb' && e.side === 'us' ? `${offensive(e, s) ? 'offensive' : 'defensive'} rebound` : e.type === 'to' && e.to_type && e.to_type !== 'other' ? `turnover, ${TO_TYPES.find(([t]) => t === e.to_type)?.[1].toLowerCase()}` : e.type === 'to' && e.forced ? 'forced turnover' : e.type === 'pf' && e.fts ? 'shooting foul' : EV_WORDS[e.type];
    out.set(e.id, { words, scorer: e.type === 'ast' && s ? s.player : null });
  });
  return out;
}
export const sumLines = (lines: StatLine[]) => {
  const out = emptyLine();
  for (const l of lines) for (const k of Object.keys(out) as (keyof StatLine)[]) out[k] += l[k];
  return out;
};
/** The points each side scored in each period. */
export function byPeriod(events: GameEvent[], upTo: number) {
  const out = Array.from({ length: Math.max(upTo, 1) }, () => ({ us: 0, them: 0 }));
  for (const e of events) {
    const p = POINTS[e.type];
    if (!p) continue;
    while (out.length < e.period) out.push({ us: 0, them: 0 });
    out[e.period - 1][e.side] += p;
  }
  return out;
}

// ---------- Turnovers and the steals that go with them ----------

/** Whether a play already goes with another: it came with one, or one came with it. */
const paired = (events: GameEvent[], e: GameEvent) => e.of !== undefined || events.some((x) => x.of === e.id);
/**
 * Takes plays out, and with each whatever came with it: the steal a turnover credited, the
 * turnover a steal charged. A play that came with another can be taken out by itself.
 */
export function without(events: GameEvent[], ids: string[]) {
  const gone = new Set(ids);
  return events.filter((e) => !gone.has(e.id) && !(e.of !== undefined && gone.has(e.of)));
}
/** Undo: the last play goes, and the play it came with goes too, so one press takes back one press. */
export function undoLast(events: GameEvent[]) {
  const last = events[events.length - 1];
  if (!last) return events;
  return without(events, last.of !== undefined ? [last.id, last.of] : [last.id]);
}
/**
 * Says how a turnover happened. A stolen pass or dribble credits a steal to the other side, as a
 * play of its own right after the turnover and tied to it; any other kind takes back the steal the
 * turnover had credited. `steal` is the id of the steal that goes with the turnover when it has no
 * player yet, so whoever asks can go on to ask who. A steal the scorer already put in next to the
 * turnover is the same play: no second one is made.
 */
export function typeTurnover(events: GameEvent[], id: string, to_type: ToType, stealId: string): { events: GameEvent[]; steal: string | null } {
  const i = events.findIndex((e) => e.id === id);
  const t = events[i];
  if (!t || t.type !== 'to') return { events, steal: null };
  const typed = events.map((e) => (e.id === id ? { ...e, to_type } : e));
  if (!isStolen(to_type)) return { events: typed.filter((e) => !(e.type === 'stl' && e.of === id)), steal: null };
  const theirs = (e: GameEvent | undefined) => !!e && e.type === 'stl' && e.side !== t.side;
  const has = typed.find((e) => theirs(e) && (e.of === id || e.id === t.of));
  if (has) return { events: typed, steal: has.player === null ? has.id : null };
  if ([typed[i - 1], typed[i + 1]].some((e) => theirs(e) && !paired(typed, e!))) return { events: typed, steal: null };
  const steal: GameEvent = { id: stealId, side: t.side === 'us' ? 'them' : 'us', player: null, type: 'stl', period: t.period, clock: t.clock, at: t.at, of: id };
  return { events: [...typed.slice(0, i + 1), steal, ...typed.slice(i + 1)], steal: stealId };
}
/**
 * The turnover a steal hands the other team, for the team as a whole, to go in just before the
 * steal at `index`. Null when it is already there: the play before is their turnover, not yet tied
 * to a steal, and not one that could not have been a steal (a violation, or "other").
 */
export function turnoverFor(events: GameEvent[], index: number, steal: Pick<GameEvent, 'id' | 'side' | 'period' | 'clock' | 'at'>, turnoverId: string): GameEvent | null {
  const prev = events[index - 1];
  if (prev && prev.type === 'to' && prev.side !== steal.side && !paired(events, prev) && (prev.to_type === undefined || isStolen(prev.to_type))) return null;
  return { id: turnoverId, side: steal.side === 'us' ? 'them' : 'us', player: null, type: 'to', period: steal.period, clock: steal.clock, at: steal.at, of: steal.id };
}

// ---------- The count so far, beside each play ----------

const COUNT_WORDS: Partial<Record<EvType, [keyof StatLine, string, string]>> = { reb: ['reb', 'rebound', 'rebounds'], ast: ['ast', 'assist', 'assists'], stl: ['stl', 'steal', 'steals'], blk: ['blk', 'block', 'blocks'], to: ['to', 'turnover', 'turnovers'] };
/**
 * What each play brought its player to, by the play's id: "3 PF" on a third foul, "12 pts" on a
 * made shot, "2/5 FG" on a miss. It is the count as it stood at that play, not the count now. A
 * play given to no player carries the count of its whole side.
 */
export function runningCounts(events: GameEvent[]) {
  const lines = new Map<string, StatLine>();
  const lineOf = (key: string) => lines.get(key) ?? lines.set(key, emptyLine()).get(key)!;
  const out = new Map<string, string>();
  for (const e of events) {
    const team = lineOf(e.side);
    addTo(team, e);
    if (e.player !== null) addTo(lineOf(`${e.side}:${e.player}`), e);
    const l = e.player === null ? team : lineOf(`${e.side}:${e.player}`);
    const count = COUNT_WORDS[e.type];
    const said =
      e.type === 'pf' ? `${l.pf} PF`
      : count ? `${l[count[0]]} ${l[count[0]] === 1 ? count[1] : count[2]}`
      : e.type === 'm1' ? `${l.pts} pts, ${l.ftm}/${l.fta} FT`
      : e.type === 'x1' ? `${l.ftm}/${l.fta} FT`
      : e.type === 'x2' || e.type === 'x3' ? `${l.fgm}/${l.fga} FG${e.type === 'x3' ? `, ${l.tpm}/${l.tpa} 3PT` : ''}`
      : POINTS[e.type] ? `${l.pts} pts`
      : '';
    if (said) out.set(e.id, said);
  }
  return out;
}
