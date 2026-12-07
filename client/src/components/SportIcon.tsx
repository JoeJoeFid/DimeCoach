import { sportKind } from '../sports';

/** The ball for each sport, drawn as lines. A sport without its own picture gets a pennant. */
// The same drawings are used beside page titles: see the page-title rules in styles.css.
const PATHS = {
  basketball: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'M12 3v18M3 12h18', 'M5.600 5.600c3.400 3.500 3.400 9.300 0 12.800M18.400 5.600c-3.400 3.500-3.400 9.300 0 12.800'],
  baseball: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z'],
  football: ['M3.500 20.500C3 14 5 9 8.500 6 12 3 17 3 20.500 3.500 21 10 19 15 15.500 18 12 21 7 21 3.500 20.500Z', 'M9.500 14.500l5-5M10.800 11.200l2 2M12.800 9.200l2 2'],
  // Three bands that each sweep from the middle out to the edge, the way a volleyball's panels do.
  volleyball: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'M11.190 7.590a14.900 14.900 0 0 1 9.810 3.600M12 12a11.340 11.340 0 0 1-7.830 4.500M16.320 13.440a14.900 14.900 0 0 1-8.100 6.750', 'M19.830 16.500a11.520 11.520 0 0 0-7.830-4.500 11.970 11.970 0 0 1 0-9M6.870 4.620a14.900 14.900 0 0 0 1.710 10.350'],
  // A soccer ball: the seams that run out from the patch in the middle. The patches themselves are PATCHES.
  soccer: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z', 'M12.000 8.900L12.000 5.100M14.948 11.042L18.562 9.868M13.822 14.508L16.056 17.582M10.178 14.508L7.944 17.582M9.052 11.042L5.438 9.868'],
  other: ['M6 3v18', 'M6 4.500h12l-3 3.500 3 3.500H6'],
};
/** A soccer ball's dark patches: the one in the middle, and the five that show at its edge. */
const PATCHES =
  'M12.000 8.900L14.948 11.042L13.822 14.508L10.178 14.508L9.052 11.042ZM9.823 3.267L11.399 5.126L12.601 5.126L14.177 3.267A9 9 0 0 0 9.823 3.267ZM19.632 7.231L18.351 9.304L18.723 10.448L20.978 11.372A9 9 0 0 0 19.632 7.231ZM18.894 17.785L16.527 17.207L15.554 17.914L15.371 20.345A9 9 0 0 0 18.894 17.785ZM8.629 20.345L8.446 17.914L7.473 17.207L5.106 17.785A9 9 0 0 0 8.629 20.345ZM3.022 11.372L5.277 10.448L5.649 9.304L4.368 7.231A9 9 0 0 0 3.022 11.372Z';
/** A baseball's two rows of stitches. */
const STITCHES = 'M6.300 5.100c2.700 4 2.700 9.800 0 13.800M17.700 5.100c-2.700 4-2.700 9.800 0 13.800';

type Kind = keyof typeof PATHS;
/** Soccer has no playbook of its own yet, so it is known here by its name alone. */
const kindOf = (sport: string | undefined): Kind => (/soccer|futsal/i.test(sport || '') ? 'soccer' : (sportKind(sport) ?? 'other'));

/** Each ball in its own colors: what it is filled with, the line round it, and its seams, laces or panels. */
const COLORS: Record<Kind | 'softball', { fill: string; edge: string; lines: string }> = {
  basketball: { fill: '#e8792b', edge: '#7a3a10', lines: '#2a1608' },
  baseball: { fill: '#f6f3ea', edge: '#b9b4a6', lines: '#d0312d' },
  softball: { fill: '#dfe94a', edge: '#a3ac2a', lines: '#d0312d' },
  football: { fill: '#8a4b2a', edge: '#4f2912', lines: '#f6f3ea' },
  volleyball: { fill: '#f7d54a', edge: '#1f4fa8', lines: '#1f4fa8' },
  soccer: { fill: '#fbfbf7', edge: '#16181a', lines: '#16181a' },
  other: { fill: '#d2f24b', edge: '#8fa82a', lines: '#8fa82a' },
};

/** The ball's lines alone, on a 24 by 24 square, for drawing inside another picture. */
export function SportMarks({ sport }: { sport: string | undefined }) {
  const kind = kindOf(sport);
  return (
    <>
      {PATHS[kind].map((d) => (
        <path key={d} d={d} />
      ))}
      {kind === 'baseball' && <path d={STITCHES} strokeDasharray="0.900 1.900" />}
      {kind === 'soccer' && <path d={PATCHES} fill="currentColor" strokeWidth="0.400" />}
    </>
  );
}

export default function SportIcon({ sport, size = 28, colored = false }: { sport: string | undefined; size?: number; /** Drawn in the ball's own colors, not as plain lines in the color of the words around it. */ colored?: boolean }) {
  const kind = kindOf(sport);
  if (colored) {
    const col = COLORS[kind === 'baseball' && /softball/i.test(sport || '') ? 'softball' : kind];
    const [shape, ...marks] = PATHS[kind];
    return (
      <svg className="sport-icon colored" viewBox="0 0 24 24" width={size} height={size} fill="none" strokeWidth="1.500" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {/* A pennant is a pole and a flag: the flag is what is filled. */}
        {kind === 'other' ? (
          <>
            <path d={PATHS.other[0]} stroke={col.edge} />
            <path d={PATHS.other[1]} fill={col.fill} stroke={col.edge} />
          </>
        ) : (
          <>
            <path d={shape} fill={col.fill} stroke={col.edge} />
            {marks.map((d) => (
              <path key={d} d={d} stroke={col.lines} />
            ))}
            {kind === 'baseball' && <path d={STITCHES} stroke={col.lines} strokeDasharray="0.900 1.900" />}
            {kind === 'soccer' && <path d={PATCHES} fill={col.lines} stroke={col.lines} strokeWidth="0.400" />}
          </>
        )}
      </svg>
    );
  }
  return (
    <svg className="sport-icon" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.500" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[kind].map((d) => (
        <path key={d} d={d} />
      ))}
      {kind === 'baseball' && <path d={STITCHES} strokeDasharray="0.900 1.900" />}
      {kind === 'soccer' && <path d={PATCHES} fill="currentColor" strokeWidth="0.400" />}
    </svg>
  );
}
