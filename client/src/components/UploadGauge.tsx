// How fast a broadcast is getting out, as a dial: a needle over three bands, low, medium and high,
// with the speed written under it. For the person broadcasting, so a weak connection is plain to see.
import { QUALITIES } from '../castQuality';

/** The speeds marked round the dial, in megabits a second, evenly spaced so the slow end has room. */
const MARKS = [0, 1, 2, 4, 8, 16];
/** Where the dial starts and how far round it goes, in degrees, measured clockwise from three o'clock. */
const FROM = 150;
const SWEEP = 240;
const CX = 100;
const CY = 96;
const R = 78;

/** How far round the dial a speed is, from 0 to 1. */
const along = (mbps: number) => {
  const v = Math.max(0, Math.min(MARKS[MARKS.length - 1], mbps));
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

// A picture is only safe to send with room to spare: twice what it needs, the same rule Auto goes by.
const need = (q: 'medium' | 'high') => ((QUALITIES[q].video + QUALITIES[q].audio) * 2) / 1_000_000;
const MEDIUM_FROM = need('medium');
const HIGH_FROM = need('high');

export type UploadBand = 'low' | 'medium' | 'high';
export const uploadBand = (bitsPerSecond: number): UploadBand => {
  const mbps = bitsPerSecond / 1_000_000;
  return mbps >= HIGH_FROM ? 'high' : mbps >= MEDIUM_FROM ? 'medium' : 'low';
};
const WORDS: Record<UploadBand, [string, string]> = {
  low: ['Low', 'Enough for a low-quality picture. Move closer to the Wi-Fi, or to a spot with better signal, for a sharper one.'],
  medium: ['Medium', 'Enough for a medium-quality picture (720p).'],
  high: ['High', 'Enough for the sharpest picture (1080p).'],
};

/** `rate` is in bits a second: the speed the last pieces of video went out at. Nothing yet is 0. */
export default function UploadGauge({ rate }: { rate: number }) {
  const mbps = rate / 1_000_000;
  const band = uploadBand(rate);
  const f = along(mbps);
  const [a, b] = [along(MEDIUM_FROM), along(HIGH_FROM)];
  const shown = mbps >= 10 ? mbps.toFixed(0) : mbps.toFixed(1);
  return (
    <div className={`up-gauge ${rate > 0 ? band : 'none'}`} role="img" aria-label={rate > 0 ? `Upload speed ${shown} megabits a second: ${WORDS[band][0].toLowerCase()}` : 'Upload speed: measuring'}>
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
        {/* The needle points straight up when unturned, so it is turned from there to where the speed is. */}
        <g className="up-needle" style={{ transform: `rotate(${FROM + SWEEP * f + 90}deg)`, transformOrigin: `${CX}px ${CY}px` }}>
          <path d={`M${CX - 3.5} ${CY}L${CX} ${CY - R + 14}L${CX + 3.5} ${CY}Z`} />
        </g>
        <circle className="up-hub" cx={CX} cy={CY} r="6.5" />
        <text className="up-speed" x={CX} y={CY + 34} textAnchor="middle">
          {rate > 0 ? shown : '–'}
        </text>
        <text className="up-unit" x={CX} y={CY + 47} textAnchor="middle">
          Mbps upload
        </text>
      </svg>
      <div className="up-words">
        <strong>
          <span className="up-dot" aria-hidden="true" />
          {rate > 0 ? `${WORDS[band][0]} bandwidth` : 'Measuring…'}
        </strong>
        <span className="muted small">{rate > 0 ? WORDS[band][1] : 'The dial moves once the first few seconds of video have gone out.'}</span>
        <span className="up-key muted small" aria-hidden="true">
          <i className="low" /> Low <i className="medium" /> Medium <i className="high" /> High
        </span>
      </div>
    </div>
  );
}
