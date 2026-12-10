// Adding a schedule file (an .ics calendar file, or a spreadsheet saved as CSV) to a team's schedule, beside its
// linked calendar and the practices and games made here. Events that look like something already on the schedule
// are listed together, each with a choice: replace what is there, skip the file's, or keep both.
import { useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { useApp } from '../App';
import type { FileChoice, FileEvent, Team } from '../types';
import { fmtClock, fmtDateShort, parseClock } from '../util';
import { Modal } from './bits';
import { confirmDialog } from './dialogs';
import { Done } from './toasts';

const SOURCE: Record<NonNullable<FileEvent['match']>['source'], string> = {
  calendar: 'From your linked calendar',
  upload: 'From an earlier upload',
  league: 'Set by your organization',
  plan: 'Made here',
};
const CHOICES: [FileChoice, string][] = [
  ['replace', 'Replace'],
  ['skip', 'Skip'],
  ['both', 'Keep both'],
];
const clock = (t: string) => {
  if (!t) return 'No time';
  const h = Number(t.slice(0, 2));
  return `${fmtClock(parseClock(t))} ${h < 12 ? 'AM' : 'PM'}`;
};
// Replacing something with the very same thing changes nothing, so it is not offered.
const allowed = (it: FileEvent, c: FileChoice) => c === 'skip' || (c === 'replace' ? !!it.match?.can_replace && !it.match.same : !!it.match?.can_both);
/** What is chosen before the coach says anything: nothing is replaced or doubled unless it is the same upload, changed. */
const firstChoice = (it: FileEvent): FileChoice => (it.match && !it.match.same && it.match.source === 'upload' ? 'replace' : 'skip');

function Side({ label, ev, other }: { label: string; ev: { title: string; start_time: string; location: string }; other: { title: string; start_time: string; location: string } }) {
  // What differs from the other one is marked, so the eye goes straight to it.
  const mark = (differs: boolean) => (differs ? 'dup-diff' : undefined);
  return (
    <div className="dup-side">
      <span className="dup-label">{label}</span>
      <strong className={mark(ev.title.trim().toLowerCase() !== other.title.trim().toLowerCase())}>{ev.title}</strong>
      <span className={mark(ev.start_time !== other.start_time)}>{clock(ev.start_time)}</span>
      <span className={`muted ${mark(!!ev.location && !!other.location && ev.location.trim().toLowerCase() !== other.location.trim().toLowerCase()) ?? ''}`}>{ev.location || 'No place given'}</span>
    </div>
  );
}

function Review({ team, name, text, items, onClose, onDone }: { team: Team; name: string; text: string; items: FileEvent[]; onClose: () => void; onDone: (said: string) => void }) {
  const app = useApp();
  const pastCount = items.filter((i) => i.past).length;
  const [dropPast, setDropPast] = useState(pastCount > 0 && pastCount < items.length);
  const [choices, setChoices] = useState<Record<string, FileChoice>>(() => Object.fromEntries(items.filter((i) => i.match).map((i) => [i.key, firstChoice(i)])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const shown = useMemo(() => items.filter((i) => !(dropPast && i.past)), [items, dropPast]);
  // The ones that differ come first: they are the ones that need a decision.
  const repeats = [...shown.filter((i) => i.match && !i.match.same), ...shown.filter((i) => i.match?.same)];
  const fresh = shown.filter((i) => !i.match);
  const adding = fresh.length + repeats.filter((i) => choices[i.key] !== 'skip').length;
  const setAll = (c: FileChoice) => setChoices((cur) => ({ ...cur, ...Object.fromEntries(repeats.filter((i) => allowed(i, c)).map((i) => [i.key, c])) }));
  const save = async () => {
    setBusy(true);
    try {
      const sent: Record<string, FileChoice> = { ...choices };
      if (dropPast) for (const i of items) if (i.past) sent[i.key] = 'skip';
      const r = await api.importScheduleFile(team.id, text, sent);
      await app.reload();
      const parts = [r.added && `${r.added} added`, r.replaced && `${r.replaced} replaced`, r.skipped && `${r.skipped} skipped`].filter(Boolean);
      onDone(parts.length ? `${parts.join(', ')}.` : 'Nothing was added.');
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal wide title={`Add ${name} to the schedule`} onClose={onClose}>
      <p className="dup-sum">
        <strong>{shown.length}</strong> {shown.length === 1 ? 'event' : 'events'} in this file. <strong>{fresh.length}</strong> new. <strong>{repeats.length}</strong> that may already be on the schedule.
      </p>
      {pastCount > 0 && (
        <label className="check dup-past">
          <input type="checkbox" checked={dropPast} onChange={(e) => setDropPast(e.target.checked)} /> Leave out the {pastCount} that {pastCount === 1 ? 'is' : 'are'} already past
        </label>
      )}
      {repeats.length > 0 && (
        <section className="dup-list" aria-label="Events that may already be on the schedule">
          <div className="dup-head">
            <h3>May already be on the schedule</h3>
            {repeats.length > 1 && (
              <span className="dup-all">
                <span className="muted small">Set all to</span>
                {CHOICES.map(([c, label]) => (
                  <button key={c} type="button" className="btn small" onClick={() => setAll(c)}>
                    {label}
                  </button>
                ))}
              </span>
            )}
          </div>
          {repeats.map((it) => {
            const m = it.match!;
            return (
              <div key={it.key} className="dup-row">
                <div className="dup-when">
                  <strong>{fmtDateShort(it.date)}</strong>
                  <span className={`dup-tag ${m.same ? '' : 'differs'}`}>{m.same ? 'Identical' : 'Differs'}</span>
                </div>
                <Side label="In the file" ev={it} other={m} />
                <Side label={`On the schedule · ${SOURCE[m.source]}`} ev={m} other={it} />
                <div className="seg dup-pick" role="group" aria-label={`What to do with ${it.title} on ${fmtDateShort(it.date)}`}>
                  {CHOICES.filter(([c]) => allowed(it, c)).map(([c, label]) => (
                    <button key={c} type="button" className={choices[it.key] === c ? 'on' : ''} aria-pressed={choices[it.key] === c} onClick={() => setChoices((cur) => ({ ...cur, [it.key]: c }))}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
          <p className="muted small">
            Replace puts the file's version on the schedule in place of what is there. A practice or game made here keeps everything in it and takes the file's time and place. Skip leaves the schedule as it is.
          </p>
        </section>
      )}
      {fresh.length > 0 && (
        <details className="dup-new" open={repeats.length === 0}>
          <summary>
            {fresh.length} new {fresh.length === 1 ? 'event' : 'events'} to add
          </summary>
          <ul>
            {fresh.map((it) => (
              <li key={it.key}>
                <strong>{fmtDateShort(it.date)}</strong>
                <span>{clock(it.start_time)}</span>
                <span>{it.title}</span>
                <span className="muted">{it.location}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {error && <p className="error">{error}</p>}
      <div className="modal-foot">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="btn primary" onClick={save} disabled={busy || adding === 0}>
          {busy ? 'Working…' : adding === 0 ? 'Nothing to add' : `Add ${adding} to the schedule`}
        </button>
      </div>
    </Modal>
  );
}

export default function ScheduleUpload({ team }: { team: Team }) {
  const app = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [file, setFile] = useState<{ name: string; text: string; items: FileEvent[] } | null>(null);
  const count = team.file_events ?? 0;

  const pick = async (f?: File) => {
    if (!f) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (f.size > 3_000_000) throw new Error('That file is too large to read.');
      const text = await f.text();
      const { items } = await api.readScheduleFile(team.id, text);
      setFile({ name: f.name, text, items });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  const clear = async () => {
    if (!(await confirmDialog({ title: `Remove the ${count} uploaded ${count === 1 ? 'event' : 'events'}?`, body: 'They come off the schedule. Practices and games you planned for them stay. Your linked calendar and everything made here are not touched.', confirmLabel: 'Remove', danger: true }))) return;
    setBusy(true);
    try {
      await api.clearScheduleFiles(team.id);
      await app.reload();
      setError('');
      setNotice('Uploaded events removed.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card">
      <div className="card-head">
        <h2>Add a schedule file</h2>
        {count > 0 && (
          <span className="muted small">
            {count} uploaded {count === 1 ? 'event' : 'events'} on the schedule
          </span>
        )}
      </div>
      <p className="muted small">
        Got a schedule as a file, such as a tournament bracket or a gym calendar? Upload a calendar file (.ics) or a spreadsheet saved as CSV. Its events are added to the schedule beside your linked calendar and what you make here. Anything that looks
        like it is already there is shown to you first.
      </p>
      {error && <p className="error">{error}</p>}
      <Done text={notice} clear={() => setNotice('')} />
      <div className="add-row">
        <input ref={input} type="file" accept=".ics,.ical,.ifb,.csv,.tsv,.txt,text/calendar,text/csv" hidden onChange={(e) => pick(e.target.files?.[0])} />
        <button type="button" className="btn primary" disabled={busy} onClick={() => input.current?.click()}>
          {busy ? 'Working…' : 'Upload a file'}
        </button>
        {count > 0 && (
          <button type="button" className="btn" disabled={busy} onClick={clear}>
            Remove uploaded events
          </button>
        )}
      </div>
      {file && (
        <Review
          team={team}
          name={file.name}
          text={file.text}
          items={file.items}
          onClose={() => setFile(null)}
          onDone={(said) => {
            setFile(null);
            setNotice(said);
          }}
        />
      )}
    </div>
  );
}
