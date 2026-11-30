// How a broadcast's connection is keeping up, as a dial: a needle over three bands, low, medium
// and high. For the person broadcasting, so a weak connection is plain to see.
//
// The needle is how many times faster the video is getting out than it is being made: each few
// seconds of video, against how long it took to send. That is true at any quality. A speed worked
// out from the same pieces is not: they are small, and the moment every send takes to be answered
// makes a fast connection look slow. The speed in megabits is measured once, as the broadcast begins.

/** The marks round the dial, in times faster than needed, evenly spaced so the slow end has room. */
const MARKS = [0, 1, 2, 4, 8, 16];
/** Where the dial starts and how far round it goes, in degrees, measured clockwise from three o'clock. */
const FROM = 150;
const SWEEP = 240;
const CX = 100;
const CY = 96;
const R = 78;

/** How far round the dial a number is, from 0 to 1. */
const along = (n: number) => {
  const v = Math.max(0, Math.min(MARKS[MARKS.length - 1], n));
  const i = Math.max(0, MARKS.findIndex((m, k) => v <= m && k > 0) - 1);
  const [lo, hi] = [MARKS[i], MARKS[i + 1] ?? MARKS[i]];
  return (i + (hi > lo ? (v - lo) / (hi - lo) : 0)) / (MARKS.length - 1);
};
const point = (f: number, r = R) => {
  const a = ((FROM + SWEEP * f) * Math.PI) / 180;
  return [CX + r * Math.cos(a), CY + r * Math.sin(a)] as const;
};
const arc = (from: number, to: number) => {
  const [x1, y1] = point(from);
  const [x2, y2] = point(to);
  return `M${x1.toFixed(2)} ${y1.toFixed(2)}A${R} ${R} 0 ${(to - from) * SWEEP > 180 ? 1 : 0} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
};

/** Under twice as fast as needed leaves little for a bad moment. Four times and over is plenty. */
const MEDIUM_FROM = 2;
const HIGH_FROM = 4;
export type UploadBand = 'low' | 'medium' | 'high';
export const uploadBand = (ahead: number): UploadBand => (ahead >= HIGH_FROM ? 'high' : ahead >= MEDIUM_FROM ? 'medium' : 'low');
const WORDS: Record<UploadBand, [string, string]> = {
  low: ['Low', 'The connection is only just keeping up. Viewers may fall behind or see pauses. Move closer to the Wi-Fi, find better signal, or choose a lower quality.'],
  medium: ['Medium', 'The connection is keeping up, with some room to spare.'],
  high: ['High', 'The connection has plenty to spare.'],
};
const megabits = (bits: number) => {
  const m = bits / 1_000_000;
  return m >= 10 ? m.toFixed(0) : m.toFixed(1);
};

export default function UploadGauge({
  ahead,
  tested,
}: {
  /** How many times faster than needed the last pieces of video went out. Nothing yet is 0. */
  ahead: number;
  /** The upload speed measured as the broadcast began, in bits a second. Null while it is being measured, 0 when it could not be. */
  tested: number | null;
}) {
  const band = uploadBand(ahead);
  const f = along(ahead);
  const [a, b] = [along(MEDIUM_FROM), along(HIGH_FROM)];
  const shown = ahead >= 10 ? ahead.toFixed(0) : ahead.toFixed(1);
  return (
    <div className={`up-gauge ${ahead > 0 ? band : 'none'}`} role="img" aria-label={ahead > 0 ? `Connection: ${WORDS[band][0].toLowerCase()}. Video is going out ${shown} times faster than it is made.${tested ? ` Upload speed ${megabits(tested)} megabits a second.` : ''}` : 'Connection: measuring'}>
      <svg viewBox="0 0 200 150" width="200" height="150" aria-hidden="true">
        <path className="up-band low" d={arc(0, a)} />
        <path className="up-band medium" d={arc(a, b)} />
        <path className="up-band high" d={arc(b, 1)} />
        {MARKS.map((m, i) => {
          const at = i / (MARKS.length - 1);
          const [x1, y1] = point(at, R - 9);
          const [x2, y2] = point(at, R - 15);
          const [tx, ty] = point(at, R - 26);
          return (
            <g key={m}>
              <line className="up-tick" x1={x1} y1={y1} x2={x2} y2={y2} />
              <text className="up-mark" x={tx} y={ty + 3.5} textAnchor="middle">
                {m}
                {i === MARKS.length - 1 ? '+' : ''}
              </text>
            </g>
          );
        })}
        {/* The needle points straight up when unturned, so it is turned from there to where the number is. */}
        <g className="up-needle" style={{ transform: `rotate(${FROM + SWEEP * f + 90}deg)`, transformOrigin: `${CX}px ${CY}px` }}>
          <path d={`M${CX - 3.5} ${CY}L${CX} ${CY - R + 14}L${CX + 3.5} ${CY}Z`} />
        </g>
        <circle className="up-hub" cx={CX} cy={CY} r="6.5" />
        <text className="up-speed" x={CX} y={CY + 34} textAnchor="middle">
          {ahead > 0 ? `${shown}×` : '–'}
        </text>
        <text className="up-unit" x={CX} y={CY + 47} textAnchor="middle">
          faster than needed
        </text>
      </svg>
      <div className="up-words">
        <strong>
          <span className="up-dot" aria-hidden="true" />
          {ahead > 0 ? `${WORDS[band][0]} bandwidth` : 'Measuring…'}
        </strong>
        <span className="muted small">{ahead > 0 ? WORDS[band][1] : 'The dial moves once the first few seconds of video have gone out.'}</span>
        <span className="up-tested small">
          {tested === null ? (
            <span className="muted">Measuring your upload speed…</span>
          ) : tested > 0 ? (
            <>
              Upload speed <b>{megabits(tested)} Mbps</b> <span className="muted">· measured when you went live</span>
            </>
          ) : (
            <span className="muted">Your upload speed could not be measured.</span>
          )}
        </span>
        <span className="up-key muted small" aria-hidden="true">
          <i className="low" /> Low <i className="medium" /> Medium <i className="high" /> High
        </span>
      </div>
    </div>
  );
}
