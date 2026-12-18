// Stats. For a team: its season from the games that were scored, and each of those games.
// For one person: the sheets they keep for a single player ("My stats"), which are theirs alone
// and never part of the team's numbers unless they choose to show one to the coaches.
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, type TrackTeam, type UnscoredGame } from '../api';
import { useApp } from '../App';
import PageTitle from '../components/PageTitle';
import { TopTabs } from '../components/TopTabs';
import { FromParentsSign, MyStatsSign, SeasonSign, SelectedSign, SetupSign, WaitingSign } from '../components/TeamSigns';
import { confirmDialog } from '../components/dialogs';
import ScorePad, { LineText, StatTable } from '../components/ScorePad';
import StatCharts from '../components/StatCharts';
import AssistDuos from '../components/AssistDuos';
import ShotCharts from '../components/ShotCharts';
import WhatWins from '../components/WhatWins';
import { MoreMenu } from '../components/bits';
import { emptyLine, linesOf, sumLines, type Scoresheet, type ScoringConfig, type StatLine } from '../scoring';
import { fmtDateShort, todayISO } from '../util';
import { SyncNote, useSheet } from './ScoreGame';
import SportPad from '../components/SportPad';
import { SportSeason, SportStatTable } from '../components/SportStats';
import { scoringFor } from '../sportOf';
import { lineText, sumTallies, tallyOf, type SportDef, type SportEvent, type Tally } from '../sportScoring';

const playsOf = (s: Scoresheet) => s.events as unknown as SportEvent[];

/** One sheet being kept: the buttons, the line so far, and sharing it with the coaches. */
function Tracker({ sheet, def, onBack, onList }: { sheet: Scoresheet; /** The sport's own pad, for a player of a team that is not a basketball team. */ def: SportDef | null; onBack: () => void; onList: (list: { teams: TrackTeam[]; sheets: Scoresheet[] }) => void }) {
  const [shared, setShared] = useState(sheet.shared);
  const [error, setError] = useState('');
  const kept = useSheet(
    `dime.score.track.${sheet.id}`,
    () => Promise.resolve(sheet),
    async (state, events) => ({ status: 200, sheet: (await api.saveTrack(sheet.id, { state, events })).sheet }),
    () => sheet.state,
  );
  const share = async (on: boolean) => {
    try {
      onList(await api.shareTrack(sheet.id, on));
      setShared(on);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (!kept.doc) return <p className="muted">Loading…</p>;
  return (
    <div className="track">
      <div className="score-head">
        <button type="button" className="link small" onClick={onBack}>
          ← All sheets
        </button>
        <span className="sp-grow" />
        <SyncNote sync={kept.sync} />
      </div>
      <div className="track-head">
        <h2>{sheet.player_name}</h2>
        <span className="muted">{[sheet.title, fmtDateShort(sheet.date), sheet.team].filter(Boolean).join(' · ')}</span>
      </div>
      {def ? (
        <SportPad def={def} state={kept.doc.state} events={kept.doc.events} onChange={kept.change} usName={sheet.player_name} themName="" players={[]} solo={sheet.player_name} />
      ) : (
        <ScorePad state={kept.doc.state} events={kept.doc.events} onChange={kept.change} usName={sheet.player_name} themName="" players={[]} solo={sheet.player_name} />
      )}
      {sheet.team_id && (
        <div className="card track-share">
          <label className="check setting">
            <input type="checkbox" checked={shared} onChange={(e) => share(e.target.checked)} />
            <span>
              <strong>Share this sheet with the coaches of {sheet.team || 'the team'}</strong>
              <span className="muted small">They can see it beside the team's stats. It stays yours, it is never added into the team's numbers, and you can stop sharing at any time.</span>
            </span>
          </label>
          {error && <p className="error">{error}</p>}
        </div>
      )}
    </div>
  );
}

/** The sheets one person keeps for single players, and starting a new one. */
export function MyStats() {
  const [data, setData] = useState<{ teams: TrackTeam[]; sheets: Scoresheet[] } | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [teamId, setTeamId] = useState(0);
  const [playerId, setPlayerId] = useState(0);
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(todayISO());
  const failed = (e: unknown) => setError((e as Error).message);
  const load = () => api.tracks().then(setData, failed);
  useEffect(() => {
    load();
  }, []);
  if (!data) return error ? <p className="error">{error}</p> : <p className="muted">Loading…</p>;
  // A sheet is kept in the sport of the team its player is on. One for nobody's team is basketball's.
  const defOf = (s: Scoresheet) => scoringFor(data.teams.find((t) => t.id === s.team_id)?.sport);
  const current = data.sheets.find((s) => s.id === open);
  if (current) return <Tracker key={current.id} sheet={current} def={defOf(current)} onBack={() => (setOpen(null), load())} onList={setData} />;

  const team = data.teams.find((t) => t.id === teamId);
  const start = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const r = await api.addTrack({ team_id: teamId || undefined, player_id: playerId || undefined, player_name: name, title, date });
      setData(r);
      setAdding(false);
      setName('');
      setTitle('');
      setPlayerId(0);
      setOpen(r.id);
    } catch (err) {
      failed(err);
    }
  };
  const remove = async (s: Scoresheet) => {
    if (!(await confirmDialog({ title: 'Delete this sheet?', body: `${s.player_name}, ${fmtDateShort(s.date)}. Its stats are gone for good.`, confirmLabel: 'Delete', danger: true }))) return;
    api.deleteTrack(s.id).then(setData, failed);
  };
  // Everything kept for the same player, added up.
  const byPlayer = new Map<string, { name: string; lines: StatLine[] }>();
  // The same for each other sport, kept apart: its numbers are not basketball's.
  const bySport = new Map<SportDef, Map<string, { name: string; tallies: Tally[] }>>();
  for (const s of data.sheets) {
    const key = s.player_id ? `p${s.player_id}` : `n${s.player_name.toLowerCase()}`;
    const def = defOf(s);
    if (def) {
      if (!bySport.has(def)) bySport.set(def, new Map());
      const of = bySport.get(def)!;
      if (!of.has(key)) of.set(key, { name: s.player_name, tallies: [] });
      of.get(key)!.tallies.push(tallyOf(playsOf(s), 'us').total);
      continue;
    }
    if (!byPlayer.has(key)) byPlayer.set(key, { name: s.player_name, lines: [] });
    byPlayer.get(key)!.lines.push(linesOf(s.events, 'us').total);
  }
  return (
    <div className="my-stats">
      <div className="inbox-bar">
        <p className="muted my-stats-about">Stats you keep for one player. They are yours: they are not part of any team's stats unless you share a sheet with its coaches.</p>
        <span className="inbox-space" />
        <button type="button" className="btn primary" onClick={() => setAdding(!adding)}>
          {adding ? 'Close' : '+ Track a player'}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {adding && (
        <form className="card fields track-new" onSubmit={start}>
          {data.teams.length > 0 && (
            <label className="field">
              <span className="field-label">Team</span>
              <select className="input" value={teamId} onChange={(e) => (setTeamId(Number(e.target.value)), setPlayerId(0))}>
                <option value={0}>No team</option>
                {data.teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {team && team.players.length > 0 && (
            <label className="field">
              <span className="field-label">Player</span>
              <select className="input" value={playerId} onChange={(e) => setPlayerId(Number(e.target.value))}>
                <option value={0}>Someone else…</option>
                {team.players.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.number ? `#${p.number} ` : ''}
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!playerId && (
            <label className="field grow">
              <span className="field-label">Player's name</span>
              <input className="input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
          )}
          <label className="field grow">
            <span className="field-label">Game</span>
            <input className="input" maxLength={120} placeholder="vs. Tigers" value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Date</span>
            <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <button className="btn primary" disabled={!playerId && !name.trim()}>
            Start
          </button>
        </form>
      )}
      {data.sheets.length === 0 ? (
        <div className="empty">
          <h2>No sheets yet</h2>
          <p>Press "Track a player" at a game to keep one player's numbers, play by play, in their team's sport.</p>
        </div>
      ) : (
        <>
          {byPlayer.size > 0 && (
            <div className="card">
              <h2>Totals</h2>
              <StatTable oneReb rows={[...byPlayer.entries()].map(([key, p]) => ({ key, name: p.name, line: sumLines(p.lines), extra: p.lines.length }))} extra="Games" />
            </div>
          )}
          {[...bySport.entries()].map(([def, of]) => (
            <div className="card" key={def.kind}>
              <h2>Totals{byPlayer.size > 0 || bySport.size > 1 ? ` · ${def.kind}` : ''}</h2>
              <SportStatTable def={def} rows={[...of.entries()].map(([key, p]) => ({ key, name: p.name, tally: sumTallies(p.tallies), extra: p.tallies.length }))} extra="Games" />
            </div>
          ))}
          <div className="card">
            <h2>Sheets</h2>
            <ul className="track-list">
              {data.sheets.map((s) => (
                <li key={s.id}>
                  <button type="button" className="track-row" onClick={() => setOpen(s.id)}>
                    <strong>{s.player_name}</strong>
                    <span className="muted small">
                      {[s.title, fmtDateShort(s.date), s.team].filter(Boolean).join(' · ')}
                      {s.shared && ' · shared with the coaches'}
                    </span>
                    {defOf(s) ? <span className="sp-line">{lineText(defOf(s)!, tallyOf(playsOf(s), 'us').total)}</span> : <LineText line={linesOf(s.events, 'us').total} />}
                  </button>
                  <button type="button" className="link small" onClick={() => remove(s)}>
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}

/** A game that is over and has no score. */
type Missing = { plan_id: number; title: string; date: string; opponent: string; start_time?: string; event_uid?: string };
/**
 * Whether two games on the schedule are one game written down twice: the same day, and the same
 * calendar event, the same start, or the same name where one of them is not from the calendar.
 * Two games against one opponent on one day, at different times, are two games.
 */
const sameGame = (a: Missing, b: Missing) => {
  if (a.plan_id === b.plan_id || a.date !== b.date) return false;
  if (a.event_uid && a.event_uid === b.event_uid) return true;
  const name = (g: Missing) => (g.opponent || g.title || '').trim().toLowerCase();
  if (a.start_time && a.start_time === b.start_time) return true;
  return name(a) !== '' && name(a) === name(b) && (!a.event_uid || !b.event_uid) && (!a.start_time || !b.start_time || a.start_time === b.start_time);
};
const gameName = (g: { opponent?: string; title: string }) => (g.opponent ? `vs. ${g.opponent}` : g.title || 'Game');

/** What a game's "..." opens: the game itself, keeping its score, and its video. */
function GameMenu({ planId, name }: { planId: number; name: string }) {
  const navigate = useNavigate();
  return (
    <MoreMenu
      label={`More for ${name}`}
      items={[
        { label: 'Game details', onSelect: () => navigate(`/plans/${planId}`) },
        { label: 'Score game', onSelect: () => navigate(`/plans/${planId}?view=score`) },
        { label: 'Game video', onSelect: () => navigate(`/plans/${planId}?view=video`) },
      ]}
    />
  );
}

/** The games that are over with no score, each one a way straight into scoring it. */
function NotScored({ games, cheer }: { games: Missing[]; cheer?: boolean }) {
  // With every game scored there is nothing to list. Beside the games, that is said out loud; on its own, nothing is shown.
  if (games.length === 0)
    return cheer ? (
      <div className="card st-missing st-alldone st-box" role="status">
        <span className="st-cheer" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M7 4h10v5a5 5 0 0 1-10 0V4z" />
            <path d="M7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3" />
            <path d="M12 14v4M8.5 20h7" />
          </svg>
        </span>
        <strong>All games scored</strong>
        <span className="muted small">Every game played so far has its score.</span>
      </div>
    ) : null;
  return (
    <div className="card st-missing st-box">
      <div className="st-box-head">
        <span className="st-box-icon wait" aria-hidden="true">
          <WaitingSign />
        </span>
        <span className="st-box-title">
          <strong>
            Not scored yet <span className="st-miss-count">{games.length}</span>
          </strong>
          <span className="muted small">Press one to score it.</span>
        </span>
      </div>
      <div className="st-games">
        {games.map((g) => (
          <span key={g.plan_id} className="st-game">
            <Link className="chip st-miss" to={`/plans/${g.plan_id}?view=score`}>
              <span className="st-miss-what">
                <small>{fmtDateShort(g.date)}</small>
                <b>{gameName(g)}</b>
              </span>
              <span className="st-miss-go">Score it →</span>
            </Link>
            <GameMenu planId={g.plan_id} name={gameName(g)} />
          </span>
        ))}
      </div>
    </div>
  );
}

/** What the team tracks while scoring a game: a switch for each stat and each extra question. Only someone who manages the team changes it. */
function ScoringSetup({ teamId, config, canEdit, onSaved }: { teamId: number; config: ScoringConfig; canEdit: boolean; onSaved: (c: ScoringConfig) => void }) {
  const [error, setError] = useState('');
  const set = (key: keyof ScoringConfig, on: boolean) => {
    onSaved({ ...config, [key]: on });
    api.saveTeamScoring(teamId, { [key]: on }).then((r) => (onSaved(r.scoring), setError('')), (e) => (onSaved(config), setError((e as Error).message)));
  };
  const row = (key: keyof ScoringConfig, title: string, about: string) => (
    <label className="check setting" key={key}>
      <input type="checkbox" checked={config[key]} disabled={!canEdit} onChange={(e) => set(key, e.target.checked)} />
      <span>
        <strong>{title}</strong>
        <span className="muted small">{about}</span>
      </span>
    </label>
  );
  return (
    <>
      {error && <p className="error">{error}</p>}
      {!canEdit && <p className="muted small">Only a coach who manages this team can change these.</p>}
      <div className="card st-setup">
        <h2>Stats to track</h2>
        <p className="muted small">Each one that is on has a button on the scoring pad. Made and missed shots and free throws are always tracked.</p>
        {row('reb', 'Rebounds', 'The REB button, and "who rebounded?" after a missed shot.')}
        {row('ast', 'Assists', 'The AST button, and "who assisted?" after a made shot.')}
        {row('stl', 'Steals', 'The STL button.')}
        {row('blk', 'Blocks', 'The BLK button.')}
        {row('to', 'Turnovers', 'The TO button.')}
        {row('pf', 'Fouls', 'The Foul button.')}
      </div>
      <div className="card st-setup">
        <h2>Extra questions</h2>
        <p className="muted small">Each of these adds one more tap while scoring, so they are off until you want them.</p>
        {row('forced', 'Turnover details', 'After a turnover, ask how the ball was lost: pass stolen, dribble stolen, violation, or other. A stolen pass or dribble also gives the other team a steal. Needs Turnovers on.')}
        {row('place', 'Shot placement', 'After a 2 or a 3, made or missed, ask where on the court it was taken. It can be skipped each time.')}
      </div>
    </>
  );
}

type View = 'season' | 'mine' | 'shared' | 'setup';
/** A coach's Stats page. */
export default function Stats() {
  const app = useApp();
  const team = app.team;
  const [view, setView] = useState<View>('season');
  const [data, setData] = useState<{ games: Scoresheet[]; shared: Scoresheet[]; unscored: UnscoredGame[]; scoring: ScoringConfig; shot_efficiency: boolean } | null>(null);
  const [players, setPlayers] = useState<{ id: number; name: string; number: string }[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!team) return;
    setData(null);
    api.teamScores(team.id).then(setData, (e) => setError((e as Error).message));
    api.players(team.id).then(setPlayers, () => {});
  }, [team?.id]);
  // The games left out of the season's numbers and charts. Everything is in until it is taken out.
  const [out, setOut] = useState<Set<number>>(new Set());
  const [show, setShow] = useState<'table' | 'charts' | 'duos' | 'shooting' | 'wins'>('table');
  const [average, setAverage] = useState(false);
  // Baseball, football and volleyball have numbers of their own. Basketball, and a sport with none, keep basketball's.
  const def = scoringFor(app.scoreSport);
  // A sheet that was opened and never used counts as a game not scored.
  const unused = (g: Scoresheet) => g.status !== 'final' && g.events.length === 0 && g.us === 0 && g.them === 0;
  const scored = (data?.games ?? []).filter((g) => !unused(g));
  // Games that are over with no score: over is two hours after the start, or the end of the day for a game with no time.
  const everyMissing: Missing[] = [
    ...(data?.unscored ?? []).filter((g) => Date.now() > (g.start_time ? new Date(`${g.date}T${g.start_time}`).getTime() + 2 * 3600000 : new Date(`${g.date}T23:59:59`).getTime())),
    ...(data?.games ?? []).filter((g) => unused(g) && g.plan_id !== null && g.date <= todayISO()).map((g) => ({ plan_id: g.plan_id as number, title: g.title, date: g.date, opponent: g.opponent || '', start_time: (g as Missing).start_time, event_uid: (g as Missing).event_uid })),
  ].sort((x, y) => y.date.localeCompare(x.date) || y.plan_id - x.plan_id);
  // A game that was written down twice is asked for once: not at all when its other copy has a score, and
  // otherwise as the copy from the team calendar, or the older of the two.
  const scoredGames: Missing[] = scored.filter((g) => g.plan_id !== null).map((g) => ({ plan_id: g.plan_id as number, title: g.title, date: g.date, opponent: g.opponent || '', start_time: (g as Missing).start_time, event_uid: (g as Missing).event_uid }));
  const better = (a: Missing, b: Missing) => (!!a.event_uid !== !!b.event_uid ? !!a.event_uid : a.plan_id < b.plan_id);
  const missing = everyMissing.filter((m) => !scoredGames.some((s) => sameGame(m, s)) && !everyMissing.some((o) => sameGame(m, o) && better(o, m)));
  const picked = scored.filter((g) => !out.has(g.id));
  // The season: every picked game added up for each player, with how many games they have a stat in.
  const season = new Map<number, { games: number; line: StatLine }>();
  const teamLines: StatLine[] = [];
  for (const g of picked) {
    const l = linesOf(g.events, 'us');
    teamLines.push(l.total);
    for (const [id, line] of l.players) {
      const had = season.get(id) ?? { games: 0, line: emptyLine() };
      season.set(id, { games: had.games + 1, line: sumLines([had.line, line]) });
    }
  }
  const nameOf = (id: number) => {
    const p = players.find((x) => x.id === id);
    return p ? `${p.number ? `#${p.number} ` : ''}${p.name}` : 'Former player';
  };
  /** The games to count, each one pressed in or out. */
  const picker = data && (
    <div className="card st-pick st-box">
      <div className="st-pick-head st-box-head">
        <span className="st-box-icon" aria-hidden="true">
          <SelectedSign />
        </span>
        <span className="st-box-title">
          <strong>Selected games</strong>
          <span className="muted small">
            {picked.length} of {scored.length} selected. Press a game to count it or leave it out.
          </span>
        </span>
        <span className="st-pick-all">
          <button type="button" className="link small" disabled={out.size === 0} onClick={() => setOut(new Set())}>
            All
          </button>
          <button type="button" className="link small" disabled={picked.length === 0} onClick={() => setOut(new Set(scored.map((g) => g.id)))}>
            None
          </button>
        </span>
      </div>
      <div className="st-games" role="group" aria-label="Games to count">
        {[...scored]
          .sort((x, y) => x.date.localeCompare(y.date) || x.id - y.id)
          .map((g) => {
            const on = !out.has(g.id);
            return (
              <span key={g.id} className="st-game">
              <button
                type="button"
                className={`chip toggle ${on ? 'on' : ''}`}
                aria-pressed={on}
                onClick={() => {
                  const next = new Set(out);
                  if (on) next.add(g.id);
                  else next.delete(g.id);
                  setOut(next);
                }}
              >
                {fmtDateShort(g.date)} · {g.opponent ? `vs. ${g.opponent}` : g.title || 'Game'}{' '}
                <span className="chip-num">
                  {g.us}–{g.them}
                </span>
              </button>
              {g.plan_id !== null && <GameMenu planId={g.plan_id} name={g.opponent ? `vs. ${g.opponent}` : g.title || 'Game'} />}
              </span>
            );
          })}
      </div>
    </div>
  );
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <PageTitle
            about={{
              tour: 'stats',
              lead: 'The team’s numbers.',
              points: ['Season totals and averages from the games you score.', 'The sheets kept for single players, by you or by their parents.', 'Scoring setup decides what is counted when a game is scored.'],
            }}
          >
            Stats
          </PageTitle>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      <TopTabs<View>
        fold
        signs={{ season: <SeasonSign />, mine: <MyStatsSign />, shared: <FromParentsSign />, setup: <SetupSign /> }}
        label="Stats"
        value={view}
        onChange={setView}
        tabs={[
          ['season', 'Season'],
          ['mine', 'My stats'],
          ['shared', 'From parents', data?.shared.length],
          ['setup', 'Scoring setup'],
        ]}
      />
      {view === 'mine' ? (
        <MyStats />
      ) : !data ? (
        <p className="muted">Loading…</p>
      ) : view === 'setup' && def ? (
        <div className="card st-setup">
          <h2>Stats to track</h2>
          <p className="muted">
            The scoring pad for {def.kind === 'baseball' ? 'baseball and softball' : def.kind} has a button for every stat it keeps, and nothing has to be turned on. Tap only the ones you want: a stat nobody taps is left out of the tables.
          </p>
        </div>
      ) : view === 'setup' ? (
        <ScoringSetup teamId={team?.id ?? 0} config={data.scoring} canEdit={app.can('manage')} onSaved={(scoring) => setData((d) => (d ? { ...d, scoring } : d))} />
      ) : view === 'season' ? (
        scored.length === 0 ? (
          <>
            <div className="empty">
              <h2>No games scored yet</h2>
              <p>Open a game on the Schedule and go to its Score tab. Its stats add up here.</p>
            </div>
            <NotScored games={missing} />
          </>
        ) : def ? (
          <>
            <div className="st-top">
              {picker}
              <NotScored games={missing} cheer />
            </div>
            <SportSeason def={def} games={picked} nameOf={nameOf} />
          </>
        ) : (
          <>
            <div className="st-top">
              {picker}
              <NotScored games={missing} cheer />
            </div>
            <div className={`st-show st-tabs ${show === 'shooting' ? 'tiered' : ''}`}>
              <div className="st-tabs-row" role="group" aria-label="What to look at">
                {(
                  [
                    ['table', 'Summary'],
                    ['charts', 'Game by game'],
                    ['duos', 'Assist duos'],
                    ['shooting', 'Shooting'],
                    ['wins', 'What wins'],
                  ] as const
                ).map(([id, label]) => (
                  <button key={id} type="button" className={show === id ? 'on' : ''} aria-pressed={show === id} onClick={() => setShow(id)}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {show === 'shooting' ? (
              <ShotCharts games={scored} picked={picked} nameOf={nameOf} teamName={team?.name ?? 'Team'} teamId={team?.id ?? 0} flag={data.shot_efficiency} />
            ) : picked.length === 0 ? (
              <p className="muted">Choose at least one game above.</p>
            ) : show === 'table' ? (
              <div className="card">
                <div className="st-sum-head">
                  <h2>
                    Summary <span className="muted small">{picked.length} {picked.length === 1 ? 'game' : 'games'} · press a heading to sort</span>
                  </h2>
                  <div className="seg" role="group" aria-label="Totals or averages">
                    <button type="button" className={!average ? 'on' : ''} aria-pressed={!average} onClick={() => setAverage(false)}>
                      Totals
                    </button>
                    <button type="button" className={average ? 'on' : ''} aria-pressed={average} onClick={() => setAverage(true)}>
                      Averages
                    </button>
                  </div>
                </div>
                {season.size === 0 && <p className="muted small">These games have a score and nothing per player.</p>}
                <StatTable sortable average={average} rows={[...season.entries()].map(([id, s]) => ({ key: id, name: nameOf(id), line: s.line, extra: s.games })).sort((a, b) => b.line.pts - a.line.pts)} total={{ name: 'Team', line: sumLines(teamLines), games: picked.length }} extra="Games" />
              </div>
            ) : show === 'duos' ? (
              <div className="card">
                <h2>
                  Who sets up whom <span className="muted small">{picked.length} {picked.length === 1 ? 'game' : 'games'} · assists between each pair of players</span>
                </h2>
                <AssistDuos games={picked} nameOf={nameOf} />
              </div>
            ) : show === 'wins' ? (
              <div className="card">
                <h2>
                  What wins <span className="muted small">which stats move with the result, over the games chosen above</span>
                </h2>
                <WhatWins games={picked} />
              </div>
            ) : (
              <div className="card">
                <StatCharts games={picked} nameOf={nameOf} teamName={team?.name ?? 'Team'} />
              </div>
            )}
          </>
        )
      ) : data.shared.length === 0 ? (

        <p className="muted">Nothing shared yet. When a parent keeps stats for their own player and shares the sheet, it shows here. It is never added into the team's numbers.</p>
      ) : (
        <div className="card">
          <h2>Shared by parents and coaches</h2>
          <p className="muted small">Kept by one person for one player. These stand beside the team's stats and are not added into them.</p>
          {def ? (
            <SportStatTable def={def} first="Player and game" rows={data.shared.map((s) => ({ key: s.id, name: `${s.player_name} · ${[s.title, fmtDateShort(s.date)].filter(Boolean).join(', ')} · by ${s.by}`, tally: tallyOf(playsOf(s), 'us').total }))} />
          ) : (
            <StatTable oneReb first="Player and game" rows={data.shared.map((s) => ({ key: s.id, name: `${s.player_name} · ${[s.title, fmtDateShort(s.date)].filter(Boolean).join(', ')} · by ${s.by}`, line: linesOf(s.events, 'us').total }))} />
          )}
        </div>
      )}
    </div>
  );
}
