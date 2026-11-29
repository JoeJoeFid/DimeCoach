// A division game on a coach's own schedule: its score, and submitting one to the people who run
// the division. Also the dialog those people settle a disputed score in.
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { api, type OrgGame } from '../api';
import type { ScheduleEvent } from '../types';
import { Field, Modal } from './bits';

type League = NonNullable<ScheduleEvent['league']>;

/** Beside a division game on the schedule: the score as it stands, and the way to submit one. */
export function LeagueScore({ league, teamId, onDone }: { league: League; teamId: number; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const final = league.status === 'final' && league.home_score !== null && league.away_score !== null;
  const us = league.at_home ? league.home_score : league.away_score;
  const them = league.at_home ? league.away_score : league.home_score;
  return (
    <>
      {final && (
        <span className="tl-result" title={league.score_state === 'official' ? 'The score as the division has it' : 'The score as reported'}>
          {us}–{them}
        </span>
      )}
      {league.score_state === 'disputed' && (
        <span className="kind warn" title="The two teams reported different scores. The people who run the division will settle it.">
          Scores disagree
        </span>
      )}
      {league.can_report && (
        <button type="button" className="btn small" onClick={() => setOpen(true)}>
          {league.mine ? 'Change score' : 'Submit score'}
        </button>
      )}
      {open && createPortal(<ReportModal league={league} teamId={teamId} onClose={() => setOpen(false)} onDone={onDone} />, document.body)}
    </>
  );
}

function ReportModal({ league, teamId, onClose, onDone }: { league: League; teamId: number; onClose: () => void; onDone: () => void }) {
  const [home, setHome] = useState(league.mine ? String(league.mine.home) : '');
  const [away, setAway] = useState(league.mine ? String(league.mine.away) : '');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`Score: ${league.away} at ${league.home}`} onClose={onClose}>
      <form
        className="fields stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await api.orgReportScore(league.community_id, league.id, { home: Number(home), away: Number(away), team_id: teamId });
            onDone();
            onClose();
          } catch (err) {
            setProblem((err as Error).message);
          }
          setBusy(false);
        }}
      >
        {problem && <p className="error">{problem}</p>}
        <div className="ls-pair">
          <Field label={league.home}>
            <input className="input" type="number" inputMode="numeric" min={0} max={999} required autoFocus value={home} onChange={(e) => setHome(e.target.value)} />
          </Field>
          <Field label={league.away}>
            <input className="input" type="number" inputMode="numeric" min={0} max={999} required value={away} onChange={(e) => setAway(e.target.value)} />
          </Field>
        </div>
        <p className="muted small">
          {league.mine?.source === 'pad'
            ? 'The final from your scoring pad is what was sent for this game, and it stands over a score typed here.'
            : 'This goes to the people who run the division. If the other coach reports a different score, they settle it. Scoring the game on the scoring pad sends its final for you.'}
        </p>
        <div className="modal-actions">
          <button className="btn primary" disabled={busy || league.mine?.source === 'pad'}>
            Submit score
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** For whoever runs the division: the two scores that were reported, and settling on one, or on another. */
export function SettleModal({ game, save, onClose }: { game: OrgGame; save: (home: number, away: number) => Promise<boolean>; onClose: () => void }) {
  const [home, setHome] = useState('');
  const [away, setAway] = useState('');
  return (
    <Modal title={`Settle the score: ${game.away} at ${game.home}`} onClose={onClose}>
      <p className="muted small">The two teams reported different scores, so the game has none yet. Choose the right one, or type it. Your score is final: coaches cannot change it.</p>
      <ul className="ls-reports">
        {game.reports.map((r) => (
          <li key={r.team_id}>
            <span>
              <strong>
                {game.home} {r.home}, {game.away} {r.away}
              </strong>
              <span className="muted small">
                From {r.team}
                {r.by ? `, ${r.by}` : ''}
                {r.source === 'pad' ? ' · scored on the scoring pad' : ' · typed in'}
              </span>
            </span>
            <button type="button" className="btn small" onClick={async () => (await save(r.home, r.away)) && onClose()}>
              Use this score
            </button>
          </li>
        ))}
      </ul>
      <form
        className="fields stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await save(Number(home), Number(away))) onClose();
        }}
      >
        <div className="ls-pair">
          <Field label={`${game.home}, or another score`}>
            <input className="input" type="number" inputMode="numeric" min={0} max={999} required value={home} onChange={(e) => setHome(e.target.value)} />
          </Field>
          <Field label={game.away}>
            <input className="input" type="number" inputMode="numeric" min={0} max={999} required value={away} onChange={(e) => setAway(e.target.value)} />
          </Field>
        </div>
        <div className="modal-actions">
          <button className="btn primary">Set this score</button>
        </div>
      </form>
    </Modal>
  );
}
