import { useEffect, useState, type ComponentType } from 'react';
import type { Play } from '../types';
import { COURT, Ball, Court, VIEW_PAD, courtHeight } from './PlayDiagram';
import SportIcon from './SportIcon';
import { SPORT_CHOICES } from '../sports';
import { AnnounceSign, ChatSign, DrillSign, FamilySign, FilmSign, LiveSign, OrganizationsSign, PlaybookSign, PracticeSign, RosterSign, ScheduleSign, StatsSign } from './TeamSigns';

const TICKER = ['Dynamic warm-up', 'Shell drill', 'Ground ball triangles', 'Routes on air', 'Give and go', 'Cutoffs and relays', 'Form tackling', 'Free throws', 'Live batting practice', 'Special teams', 'Water break', 'Late-game situations'];

/** What the app does, each with a sign drawn like the ones on the app's own tabs. */
const FEATURES: [string, ComponentType][] = [
  ['Practice plans', PracticeSign],
  ['Drills', DrillSign],
  ['Playbook', PlaybookSign],
  ['Schedule', ScheduleSign],
  ['Filmroom', FilmSign],
  ['Live games', LiveSign],
  ['Stats and scoring', StatsSign],
  ['Player profiles', RosterSign],
  ['Team chat', ChatSign],
  ['Announcements', AnnounceSign],
  ['Family page', FamilySign],
  ['Organizations', OrganizationsSign],
];

export function useReducedMotion() {
  const [reduced, setReduced] = useState(() => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const q = matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(q.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);
  return reduced;
}

/** Someone, or the ball, following a path on the scene's shared clock, holding still outside their own window. */
interface Mover {
  label?: string;
  lead?: boolean;
  path: string;
  keyPoints: string;
  keyTimes: string;
}
interface Scene {
  sport: string;
  /** False for a scene kept only for the welcome tour, and left off the sign-in page. */
  home?: boolean;
  court: Play['court'];
  caption: string;
  /**
   * The drawn lines under the players. A run, cut or dribble ends in an arrow. A trailing "p" marks
   * a pass or throw, drawn dashed, and "s" a screen, which ends in a bar.
   */
  lines: [string, ('p' | 's')?][];
  players: Mover[];
  ball: Mover;
}
const HOLD = { keyPoints: '0;1', keyTimes: '0;1' };
export const SCENES: Scene[] = [
  {
    sport: 'Basketball',
    court: 'half',
    caption: 'A pick and roll from the top of the key, drawn on a half court',
    // 5 comes up to screen for 1, 1 dribbles off the screen, 5 rolls to the rim and gets the pass.
    lines: [['M 29 19.8 L 28.1 25', 's'], ['M 26.6 29.6 C 29 30 31.5 27 32 22.8'], ['M 27.4 25.6 L 26.2 11.2'], ['M 31.2 19.8 L 27.2 10.6', 'p']],
    players: [
      { label: '2', path: 'M 7 21 L 7 21', ...HOLD },
      { label: '3', path: 'M 45 9 L 45 9', ...HOLD },
      { label: '5', path: 'M 29 18 L 27.8 27.2 L 26 9.5', keyPoints: '0;0;0.343;0.343;1;1', keyTimes: '0;0.08;0.28;0.42;0.7;1' },
      { label: '1', lead: true, path: 'M 25 29 C 28.5 30 31.5 27 32 21', keyPoints: '0;0;1;1', keyTimes: '0;0.3;0.55;1' },
    ],
    ball: { path: 'M 26.6 27.6 C 30.1 28.6 33.1 25.6 33.6 19.6 L 27.4 8.6', keyPoints: '0;0;0.455;0.455;1;1', keyTimes: '0;0.3;0.55;0.62;0.76;1' },
  },
  {
    sport: 'Baseball',
    home: false,
    court: 'infield',
    caption: 'A double play drawn on a baseball infield',
    lines: [['M 25 42 L 18.6 22.4', 'p'], ['M 31 20 L 26.6 18.6'], ['M 19.4 20.4 L 24.4 18.8', 'p'], ['M 27 19.4 L 37 28.6', 'p'], ['M 26 42 L 36 32']],
    players: [
      { label: '3', path: 'M 38.4 29.4 L 38.4 29.4', ...HOLD },
      { label: '4', path: 'M 31 20 L 26 18.4', keyPoints: '0;0;1;1', keyTimes: '0;0.12;0.4;1' },
      { label: 'B', path: 'M 25 43 L 36 32', keyPoints: '0;0;1;1', keyTimes: '0;0.1;0.82;1' },
      { label: '6', lead: true, path: 'M 18 21 L 18 21', ...HOLD },
    ],
    ball: { path: 'M 25 41.6 L 19.4 22 L 27.2 19.6 L 37.2 28.4', keyPoints: '0;0;0.48;0.48;0.67;0.67;1;1', keyTimes: '0;0.08;0.3;0.4;0.5;0.56;0.72;1' },
  },
  {
    sport: 'Football',
    court: 'gridiron',
    caption: 'A slant pass drawn on a football field',
    lines: [['M 6 24 L 6 20 L 15.4 14.4'], ['M 44 25.4 L 44 8'], ['M 25 30.8 L 25 33'], ['M 24.4 31.2 L 16.6 15.6', 'p']],
    players: [
      { label: 'C', path: 'M 25 25.6 L 25 25.6', ...HOLD },
      { label: 'Z', path: 'M 44 27 L 44 8', keyPoints: '0;0;1;1', keyTimes: '0;0.14;0.72;1' },
      { label: 'Q', path: 'M 25 29.4 L 25 32.4', keyPoints: '0;0;1;1', keyTimes: '0;0.14;0.4;1' },
      { label: 'X', lead: true, path: 'M 6 25.6 L 6 20 L 16 14', keyPoints: '0;0;1;1', keyTimes: '0;0.14;0.72;1' },
    ],
    ball: { path: 'M 26.6 25 L 26.6 28.6 L 26.6 31.6 L 17.4 13', keyPoints: '0;0;0.13;0.24;0.24;1;1', keyTimes: '0;0.08;0.14;0.4;0.5;0.72;1' },
  },
  {
    sport: 'Volleyball',
    home: false,
    court: 'vhalf',
    caption: 'A pass, a set and an outside attack drawn on a volleyball court',
    lines: [['M 26 32.500 L 31 10.500', 'p'], ['M 31 10.500 L 12.500 8.500', 'p'], ['M 11 26 L 11 11']],
    players: [
      { label: '6', path: 'M 25 34.500 L 25 34.500', ...HOLD },
      { label: 'S', path: 'M 32.500 9 L 32.500 9', ...HOLD },
      { label: '2', path: 'M 39 20 L 39 20', ...HOLD },
      { label: '4', lead: true, path: 'M 11 26 L 11 10.500', keyPoints: '0;0;1;1', keyTimes: '0;0.4;0.66;1' },
    ],
    // Served over the net, passed to the setter, set outside, and hit back over.
    ball: { path: 'M 26 1 L 26 32.500 L 31 10.500 L 12.500 8.500 L 22 0.500', keyPoints: '0;0;0.37;0.37;0.635;0.635;0.855;0.855;1;1', keyTimes: '0;0.06;0.26;0.3;0.46;0.5;0.66;0.7;0.78;1' },
  },
];
/** What a line ends in: an arrowhead pointing the way it was going, or for a screen a bar across it. */
function lineEnd(d: string, bar: boolean) {
  const n = (d.match(/-?\d*\.?\d+/g) || []).map(Number);
  const [x0, y0, x, y] = n.slice(-4);
  const len = Math.hypot(x - x0, y - y0) || 1;
  const ux = (x - x0) / len;
  const uy = (y - y0) / len;
  const f = (v: number) => v.toFixed(2);
  if (bar) return `M ${f(x - uy * 1.5)} ${f(y + ux * 1.5)} L ${f(x + uy * 1.5)} ${f(y - ux * 1.5)}`;
  const bx = x - ux * 1.5;
  const by = y - uy * 1.5;
  return `M ${f(x + ux * 0.3)} ${f(y + uy * 0.3)} L ${f(bx - uy * 0.75)} ${f(by + ux * 0.75)} L ${f(bx + uy * 0.75)} ${f(by - ux * 0.75)} Z`;
}
const SCENE_SECONDS = 7;
/** The plays shown on the sign-in page, one after another. */

/** One short play, looping on the surface its sport is played on. */
export function HeroPlay({ scene, still }: { scene: Scene; still: boolean }) {
  const h = courtHeight(scene.court);
  const place = (m: Mover) => {
    // With motion turned off, everyone simply stands where they start.
    if (still) return { transform: `translate(${m.path.match(/M\s*([\d.]+)\s+([\d.]+)/)!.slice(1).join(' ')})` };
    return {};
  };
  const motion = (m: Mover) =>
    still ? null : <animateMotion path={m.path} dur={`${SCENE_SECONDS}s`} repeatCount="indefinite" calcMode="linear" keyPoints={m.keyPoints} keyTimes={m.keyTimes} />;
  return (
    <svg className="play-svg hero-court" viewBox={`${-VIEW_PAD} ${-VIEW_PAD} ${COURT.width + VIEW_PAD * 2} ${h + VIEW_PAD * 2}`} role="img" aria-label={scene.caption}>
      <Court court={scene.court} flipped={false} />
      <g className="hero-lines">
        {scene.lines.map(([d, kind]) => (
          <g key={d}>
            <path d={d} className={kind === 'p' ? 'pass' : undefined} />
            {kind !== 'p' && <path d={lineEnd(d, kind === 's')} className={kind === 's' ? 'bar' : 'head'} />}
          </g>
        ))}
      </g>
      {scene.players.map((p) => (
        <g key={p.label} className={`hero-player ${p.lead ? 'lead' : ''}`} {...place(p)}>
          <circle r="1.55" />
          <text textAnchor="middle" dominantBaseline="central">
            {p.label}
          </text>
          {motion(p)}
        </g>
      ))}
      <g className="hero-ball" {...place(scene.ball)}>
        <Ball court={scene.court} r={0.95} />
        {motion(scene.ball)}
      </g>
    </svg>
  );
}

/** The short film of the app at work. It plays by itself, without sound, and a press stops or starts it. */
function HeroVideo({ still }: { still: boolean }) {
  return (
    <video
      className="hero-video"
      src="/media/dime-coach.mp4"
      poster="/media/dime-coach.jpg"
      width={1280}
      height={720}
      muted
      loop
      playsInline
      autoPlay={!still}
      controls={still}
      preload={still ? 'none' : 'metadata'}
      aria-label="A short look at Dime Coach: the dashboard, drills and plays, building a practice, printing or sending it, team chat, what parents see, broadcasting a game, cutting film into highlights, and stats"
      onClick={
        still
          ? undefined
          : (e) => {
              const v = e.currentTarget;
              if (v.paused) void v.play();
              else v.pause();
            }
      }
    />
  );
}

/** The left side of every signed-out screen: what Dime Coach is, and a short film of it at work. */
export default function AuthHero() {
  const still = useReducedMotion();
  return (
    <aside className="hero">
      <div className="hero-top">
        <div className="brand hero-brand">
          <span className="brand-mark" aria-hidden="true" />
          Dime Coach
        </div>
      </div>

      <div className="hero-main hero-main-wide">
        <h2 className="hero-title">
          Your whole season, <em>one place.</em>
        </h2>
        <ul className="hero-feats" aria-label="What Dime Coach does">
          {FEATURES.map(([name, FeatureSign]) => (
            <li key={name}>
              <FeatureSign />
              {name}
            </li>
          ))}
        </ul>
        <HeroVideo still={still} />
        {/* The sports a team can be made for, as their balls. */}
        <ul className="hero-balls" aria-label="Sports you can make a team for">
          {SPORT_CHOICES.map((s) => (
            <li key={s}>
              <SportIcon sport={s} size={30} />
              {s}
            </li>
          ))}
        </ul>
        <p className="hero-dime">
          Just like a dime is a perfect pass that sets a teammate up to score, Dime Coach sets your whole team up: coaches, players and families.
        </p>
      </div>

      <div className="hero-ticker" aria-hidden="true">
        <div className={`hero-ticker-track ${still ? 'still' : ''}`}>
          {[...TICKER, ...TICKER].map((t, i) => (
            <span key={i}>{t}</span>
          ))}
        </div>
      </div>
    </aside>
  );
}
