// Setting up a new program in four short steps: the sport and season, its divisions, how players
// will come in, and a last look. Creating it makes the divisions and empty teams in one go.
import SeasonPicker from '../components/SeasonPicker';
import { useMemo, useState } from 'react';
import { api, type LeagueGender, type Org, type ProgramDivision } from '../api';
import { Field, InfoTip } from '../components/bits';
import { PageHead } from '../components/cx';
import { fmtDateShort } from '../util';
import { SPORT_CHOICES } from '../sports';
import type { OrgPanelProps } from './OrgPanels';

type Kind = 'grade' | 'age' | 'custom';
const GENDERS: [LeagueGender, string][] = [
  ['boys', 'Boys'],
  ['girls', 'Girls'],
  ['coed', 'Coed'],
];
const GRADES = ['Kindergarten', '1st Grade', '2nd Grade', '3rd Grade', '4th Grade', '5th Grade', '6th Grade', '7th Grade', '8th Grade', '9th Grade', '10th Grade', '11th Grade', '12th Grade'];
/** The grades most programs run, shown before the rest are asked for. */
const COMMON_GRADES = GRADES.slice(1, 9);
const AGES = ['U6', 'U8', 'U10', 'U12', 'U14', 'U16', 'U18'];
const STEPS: [string, string][] = [
  ['Sport and season', 'What you are running, and when'],
  ['Divisions', 'Pick grades and genders'],
  ['Add people', 'How players will come in'],
  ['Review', 'Create the program'],
];
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const key = (row: string, g: LeagueGender) => `${row}|${g}`;

export function ProgramWizard({ c, org, act, seasonId: firstSeason = 0, onClose, onDone }: Pick<OrgPanelProps, 'c' | 'org' | 'act'> & { /** The season it was opened from, chosen to begin with. */ seasonId?: number; onClose: () => void; /** The program was made: where it is. */ onDone: (made: { season_id: number; sport_id: number }) => void }) {
  const open = org.seasons.filter((s) => !s.archived);
  const maxTeams = org.team_colors.length;
  const [step, setStep] = useState(0);
  const [sport, setSport] = useState(SPORT_CHOICES[0]);
  const [other, setOther] = useState('');
  const [seasonId, setSeasonId] = useState(() => (org.seasons.some((x) => x.id === firstSeason && !x.archived) ? firstSeason : 0));
  const [seasonName, setSeasonName] = useState('');
  const [starts, setStarts] = useState('');
  const [ends, setEnds] = useState('');
  const [kind, setKind] = useState<Kind>('grade');
  const [allGrades, setAllGrades] = useState(false);
  /** Grade and age grids: how many teams each ticked box makes. A box that is not here is not ticked. */
  const [cells, setCells] = useState<Record<string, number>>({});
  const [custom, setCustom] = useState<{ name: string; gender: LeagueGender; teams: number }[]>([{ name: '', gender: '', teams: 4 }]);
  const [levels, setLevels] = useState('');
  const [capacity, setCapacity] = useState('');
  const [signups, setSignups] = useState(false);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  const sportName = (sport === 'Other' ? other : sport).trim();
  const season = open.find((s) => s.id === seasonId) ?? null;
  const seasonLabel = season ? season.name : seasonName.trim();
  const rows = kind === 'grade' ? (allGrades ? GRADES : COMMON_GRADES) : AGES;
  const levelList = levels.split(',').map((l) => l.trim().slice(0, 20)).filter(Boolean).slice(0, 6);
  const cap = Math.max(0, Math.round(Number(capacity)) || 0);

  /** Every division this would make, in the order of the grid. */
  const divisions: ProgramDivision[] = useMemo(() => {
    const base: { name: string; gender: LeagueGender; age_group: string; teams: number }[] =
      kind === 'custom'
        ? custom.filter((d) => d.name.trim()).map((d) => ({ name: d.name.trim(), gender: d.gender, age_group: '', teams: d.teams }))
        : rows.flatMap((row) => GENDERS.filter(([g]) => cells[key(row, g)] !== undefined).map(([g, word]) => ({ name: `${row} ${word}`, gender: g, age_group: row, teams: cells[key(row, g)] })));
    const withLevels = levelList.length ? base.flatMap((d) => levelList.map((level) => ({ ...d, name: `${d.name} ${level}`, level }))) : base.map((d) => ({ ...d, level: '' }));
    return withLevels.map((d) => ({ ...d, capacity: cap }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, custom, cells, levels, cap, allGrades]);
  const teams = divisions.reduce((n, d) => n + d.teams, 0);

  const toggle = (row: string, g: LeagueGender) =>
    setCells((was) => {
      const next = { ...was };
      if (next[key(row, g)] === undefined) next[key(row, g)] = 4;
      else delete next[key(row, g)];
      return next;
    });
  const count = (v: string) => Math.max(0, Math.min(maxTeams, Math.round(Number(v)) || 0));

  /** What is still missing on a step, or '' when it can be left. */
  const missing = (at: number) => {
    if (at === 0) {
      if (!sportName) return 'Choose the sport.';
      if (!seasonLabel) return 'Choose the season, or write your own under "Custom".';
      if (season && org.sports.some((s) => s.season_id === season.id && s.name.toLowerCase() === sportName.toLowerCase())) return `${season.name} already has ${sportName}. Open it under Programs to add divisions.`;
      if (starts && ends && ends < starts) return 'The last day comes before the first.';
    }
    if (at === 1) {
      if (!divisions.length) return kind === 'custom' ? 'Name at least one division.' : 'Tick at least one box to create a division.';
      const names = divisions.map((d) => d.name.toLowerCase());
      if (new Set(names).size !== names.length) return 'Two divisions have the same name. Give each its own.';
    }
    return '';
  };
  const go = (to: number) => {
    const p = to > step ? missing(step) : '';
    setProblem(p);
    if (!p) setStep(to);
  };
  const create = async () => {
    setBusy(true);
    let made: { season_id: number; sport_id: number } | null = null;
    const ok = await act(async () => {
      const r = await api.orgAddProgram(c.id, { sport: sportName, season_id: season?.id, season_name: season ? undefined : seasonLabel, starts_on: starts, ends_on: ends, group_kind: kind, divisions });
      made = r.made;
      return r;
    }, `${seasonLabel} ${sportName} is set up: ${plural(divisions.length, 'division')} and ${plural(teams, 'empty team')}.`);
    if (ok && made && signups) await act(() => api.orgSetRegistration(c.id, (made as { sport_id: number }).sport_id, { open: true }));
    setBusy(false);
    if (ok && made) onDone(made);
  };

  const summary = (
    <aside className="card wz-side" aria-label="What this creates">
      <h2>What this creates</h2>
      <div className="wz-counts">
        <div>
          <strong>{divisions.length}</strong>
          <span className="muted small">{divisions.length === 1 ? 'division' : 'divisions'}</span>
        </div>
        <div>
          <strong>{teams}</strong>
          <span className="muted small">empty {teams === 1 ? 'team' : 'teams'}</span>
        </div>
      </div>
      {divisions.length > 0 && (
        <ul className="wz-list">
          {divisions.slice(0, 14).map((d) => (
            <li key={d.name}>
              {d.name}, {plural(d.teams, 'team')}
            </li>
          ))}
          {divisions.length > 14 && <li className="muted">and {divisions.length - 14} more</li>}
        </ul>
      )}
      <p className="muted small">Teams get color names to start with, and can be renamed. Coaches and players are added after.</p>
    </aside>
  );

  return (
    <div className="wz">
      <button type="button" className="back-link cx-back" onClick={onClose}>
        ← Back to programs
      </button>
      <PageHead eyebrow="Programs" title="New program" tour="org-new-program" about="Four short steps. You can change anything later." />
      <ol className="wz-steps">
        {STEPS.map(([title, about], i) => (
          <li key={title} className={i === step ? 'on' : i < step ? 'done' : ''} aria-current={i === step ? 'step' : undefined}>
            <button type="button" disabled={i > step} onClick={() => go(i)}>
              <strong>
                {i + 1}. {title}
              </strong>
              <span>{i === 0 && step > 0 ? `${sportName}, ${seasonLabel}` : i === 1 && step > 1 ? `${plural(divisions.length, 'division')}, ${plural(teams, 'team')}` : about}</span>
            </button>
          </li>
        ))}
      </ol>
      {problem && <p className="error">{problem}</p>}

      {step === 0 && (
        <section className="card wz-card">
          <h2>What are you running?</h2>
          <div className="fields wz-fields">
            <Field label="Sport">
              <select className="input" value={sport} onChange={(e) => setSport(e.target.value)}>
                {SPORT_CHOICES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
                <option>Other</option>
              </select>
            </Field>
            {sport === 'Other' && (
              <Field label="Which sport">
                <input className="input" maxLength={40} value={other} onChange={(e) => setOther(e.target.value)} />
              </Field>
            )}
            {open.length > 0 && (
              <Field label="Season">
                <select className="input" value={seasonId} onChange={(e) => setSeasonId(Number(e.target.value))}>
                  <option value={0}>A new season</option>
                  {open.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {!season && (
              <div className="field">
                <span className="field-label">Name of the season</span>
                <SeasonPicker value={seasonName} onChange={setSeasonName} label="Name of the season" />
              </div>
            )}
            <Field label="First day (optional)">
              <input className="input" type="date" value={starts} onChange={(e) => setStarts(e.target.value)} />
            </Field>
            <Field label="Last day (optional)">
              <input className="input" type="date" value={ends} onChange={(e) => setEnds(e.target.value)} />
            </Field>
          </div>
          <p className="muted small">The sport decides which drills and categories its teams start with.</p>
        </section>
      )}

      {step === 1 && (
        <div className="wz-two">
          <section className="card wz-card">
            <h2>Which divisions will you run?</h2>
            <p className="muted small">{kind === 'custom' ? 'Name each division and say how many teams you expect in it.' : 'Tick a box to create a division. Set how many teams you expect in each one.'}</p>
            <div className="wz-kind">
              <span className="muted small">Group players by</span>
              <div className="seg" role="group" aria-label="How players are grouped">
                {(['grade', 'age', 'custom'] as Kind[]).map((k) => (
                  <button key={k} type="button" className={kind === k ? 'on' : ''} aria-pressed={kind === k} onClick={() => setKind(k)}>
                    {k === 'grade' ? 'Grade' : k === 'age' ? 'Age' : 'Custom'}
                  </button>
                ))}
              </div>
            </div>
            {kind !== 'custom' && (
              <div className="table-scroll">
                <table className="table wz-grid">
                  <thead>
                    <tr>
                      <th>{kind === 'grade' ? 'Grade' : 'Age'}</th>
                      {GENDERS.map(([g, word]) => (
                        <th key={g}>{word}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row}>
                        <td>
                          <strong>{row}</strong>
                        </td>
                        {GENDERS.map(([g, word]) => {
                          const n = cells[key(row, g)];
                          return (
                            <td key={g}>
                              <span className="wz-cell">
                                <input type="checkbox" checked={n !== undefined} onChange={() => toggle(row, g)} aria-label={`${row} ${word}`} />
                                {n !== undefined && (
                                  <>
                                    <input className="input" type="number" min={0} max={maxTeams} value={n} onChange={(e) => setCells({ ...cells, [key(row, g)]: count(e.target.value) })} aria-label={`${row} ${word} team count`} />
                                    <span className="muted small">teams</span>
                                  </>
                                )}
                              </span>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {kind === 'grade' && (
              <button type="button" className="link small" onClick={() => setAllGrades(!allGrades)}>
                {allGrades ? 'Show fewer grades' : 'Show kindergarten and high school'}
              </button>
            )}
            {kind === 'custom' && (
              <div className="wz-custom">
                {custom.map((d, i) => (
                  <div key={i} className="wz-custom-row">
                    <input className="input" maxLength={60} placeholder='Such as "Boys 12 and under"' value={d.name} onChange={(e) => setCustom(custom.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)))} aria-label={`Division ${i + 1} name`} />
                    <select className="input" value={d.gender} onChange={(e) => setCustom(custom.map((x, k) => (k === i ? { ...x, gender: e.target.value as LeagueGender } : x)))} aria-label={`Division ${i + 1}: who it is for`}>
                      <option value="">Anyone</option>
                      {GENDERS.map(([g, word]) => (
                        <option key={g} value={g}>
                          {word}
                        </option>
                      ))}
                    </select>
                    <input className="input wz-n" type="number" min={0} max={maxTeams} value={d.teams} onChange={(e) => setCustom(custom.map((x, k) => (k === i ? { ...x, teams: count(e.target.value) } : x)))} aria-label={`Division ${i + 1} team count`} />
                    <span className="muted small">teams</span>
                    {custom.length > 1 && (
                      <button type="button" className="link small" onClick={() => setCustom(custom.filter((_, k) => k !== i))}>
                        Remove
                      </button>
                    )}
                  </div>
                ))}
                <button type="button" className="btn small" onClick={() => setCustom([...custom, { name: '', gender: '', teams: 4 }])}>
                  + Add a division
                </button>
              </div>
            )}
            <div className="fields wz-fields wz-more">
              <Field label="Levels (optional), such as A, B, C or Rec">
                <input className="input" maxLength={80} placeholder="Leave empty for one level" value={levels} onChange={(e) => setLevels(e.target.value)} />
              </Field>
              <Field
                label={
                  <>
                    Player limit per division (optional){' '}
                    <InfoTip about="About the player limit">The most players each division takes. Once a division is full, anyone else who signs up for it goes on its waitlist. Leave it empty for no limit. You can change it for each division later.</InfoTip>
                  </>
                }
              >
                <input className="input" type="number" min={0} max={5000} placeholder="No limit" value={capacity} onChange={(e) => setCapacity(e.target.value)} />
              </Field>
            </div>
            {levelList.length > 0 && <p className="muted small">Each ticked division is made once for every level: {levelList.join(', ')}.</p>}
          </section>
          {summary}
        </div>
      )}

      {step === 2 && (
        <section className="card wz-card">
          <h2>How will players come in?</h2>
          <p className="muted small">Either way, players land in their division waiting for a team, and you put them on teams when you are ready.</p>
          <label className="check wz-choice">
            <input type="checkbox" checked={signups} onChange={(e) => setSignups(e.target.checked)} />
            <span>
              <strong>Open the sign-up form for {seasonLabel} {sportName}</strong>
              <span className="muted small">Families fill in a form from a link you share. You can open or close it at any time under Registration.</span>
            </span>
          </label>
          <div className="wz-choice plain">
            <span>
              <strong>Add players yourself</strong>
              <span className="muted small">Upload a spreadsheet, paste a list of names, or add them one at a time, under People once the program exists.</span>
            </span>
          </div>
          <div className="wz-choice plain">
            <span>
              <strong>Coaches</strong>
              <span className="muted small">
                Invite them under People, then assign each to a team. {org.org.seats - org.org.seats_used} of {org.org.seats} coach seats are free.
              </span>
            </span>
          </div>
        </section>
      )}

      {step === 3 && (
        <div className="wz-two">
          <section className="card wz-card">
            <h2>
              {seasonLabel} {sportName}
            </h2>
            <dl className="wz-review">
              <div>
                <dt>Season</dt>
                <dd>{season ? season.name : `${seasonLabel} (new)`}</dd>
              </div>
              <div>
                <dt>Dates</dt>
                <dd>{starts || ends ? `${starts ? fmtDateShort(starts) : 'No first day'} to ${ends ? fmtDateShort(ends) : 'no last day'}` : 'Not set'}</dd>
              </div>
              <div>
                <dt>Player limit per division</dt>
                <dd>{cap || 'No limit'}</dd>
              </div>
              <div>
                <dt>Sign-up form</dt>
                <dd>{signups ? 'Opens when the program is created' : 'Closed until you open it under Registration'}</dd>
              </div>
            </dl>
            <p className="muted small">The program starts as "setting up". Nothing is sent to anyone when you create it.</p>
          </section>
          {summary}
        </div>
      )}

      <div className="wz-foot">
        <button type="button" className="btn" onClick={() => (step === 0 ? onClose() : go(step - 1))}>
          {step === 0 ? 'Cancel' : 'Back'}
        </button>
        {step < 3 ? (
          <button type="button" className="btn primary" onClick={() => go(step + 1)}>
            {step === 0 ? 'Continue to divisions' : step === 1 ? 'Continue to people' : 'Review'}
          </button>
        ) : (
          <button type="button" className="btn primary" disabled={busy} onClick={create}>
            {busy ? 'Creating…' : 'Create the program'}
          </button>
        )}
      </div>
    </div>
  );
}

/** What a program's state is called. */
export const PROGRAM_STATE: Record<Org['sports'][number]['status'], string> = { setup: 'Setting up', active: 'Active', archived: 'Archived' };
