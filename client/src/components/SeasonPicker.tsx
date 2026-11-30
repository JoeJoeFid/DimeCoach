import { useState } from 'react';

const NAMES = ['Winter', 'Spring', 'Summer', 'Fall'];
const yy = (year: number) => String(year % 100).padStart(2, '0');

/**
 * The seasons offered when one is to be named: the one just gone, the one under way, and the next
 * three. Winter runs December to February and so carries both years: "Winter 26-27".
 */
export function seasonChoices(now = new Date()): string[] {
  const month = now.getMonth();
  // Counted in quarters from a winter: winter 0, spring 1, summer 2, fall 3. December belongs to the winter that starts in it.
  const at = month === 11 ? (now.getFullYear() + 1) * 4 : now.getFullYear() * 4 + Math.floor((month + 1) / 3);
  return [-1, 0, 1, 2, 3].map((step) => {
    const n = at + step;
    const year = Math.floor(n / 4);
    const which = n - year * 4;
    return which === 0 ? `Winter ${yy(year - 1)}-${yy(year)}` : `${NAMES[which]} ${yy(year)}`;
  });
}

/** A season chosen with one press, or written out under "Custom". */
export default function SeasonPicker({ value, onChange, label = 'Season' }: { value: string; onChange: (season: string) => void; label?: string }) {
  const choices = seasonChoices();
  const [custom, setCustom] = useState(() => !!value && !choices.includes(value));
  return (
    <div className="season-pick">
      <div className="chips" role="group" aria-label={label}>
        {choices.map((s) => {
          const on = !custom && value === s;
          return (
            // Pressing the chosen one again takes it off, where a season is not needed.
            <button key={s} type="button" className={`chip toggle ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => (setCustom(false), onChange(on ? '' : s))}>
              {s}
            </button>
          );
        })}
        <button type="button" className={`chip toggle ${custom ? 'on' : ''}`} aria-pressed={custom} onClick={() => (setCustom(true), onChange(''))}>
          Custom
        </button>
      </div>
      {custom && <input className="input" autoFocus maxLength={60} aria-label={`${label}, in your own words`} placeholder="2026-27 travel" value={value} onChange={(e) => onChange(e.target.value)} />}
    </div>
  );
}
