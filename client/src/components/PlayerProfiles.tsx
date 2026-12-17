// The roster, with a profile for each player beside it.
//
// The list down the left is the roster: name, number, position, grade and the latest word on
// each player. Pressing a player opens their profile: the coaches' notes over the season, how they
// are rated in the team's skills and how that has moved, and the videos they are tagged in.
// Nothing here is in "sessions". A note or a set of ratings is added whenever it makes sense.
// All of it is for coaches. A tagged video reaches a player's family only when it is switched on.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { api, type Checkin, type CheckinDraft, type FilmClip, type Milestone, type MilestoneSaved, type PlayerProfile, type ProfileSummary, type SkillLevel, type SkillScale, type TaggedVideo, type TeamSkill } from '../api';
import type { Player, Team } from '../types';
import { clean, fmtDateShort, todayISO } from '../util';
import { Field, Modal, MoreMenu } from './bits';
import { confirmDialog } from './dialogs';
import { ResourcePicker } from './ResourcePicker';
import RichText from './RichText';
import { UploadCards } from './Uploads';
import { startUpload, useUploads } from '../uploads';

const MAX_VIDEO_MB = 250;
const levels = (s: SkillScale) => (s.kind === 'words' ? s.words.length : s.top);
/** A level as it is read: "4 / 5", or the word for it. One given on an older scale keeps its numbers. */
const levelText = (scale: SkillScale, r: SkillLevel) => (scale.kind === 'words' && r.top === scale.words.length ? scale.words[r.level - 1] : `${r.level} / ${r.top}`);
const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
const byNumber = (a: Player, b: Player) => {
  const x = a.number.trim();
  const y = b.number.trim();
  const names = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  if (!x || !y) return x || y ? (x ? -1 : 1) : names;
  return x.localeCompare(y, undefined, { numeric: true }) || names;
};
const wide = () => typeof window !== 'undefined' && window.matchMedia('(min-width: 1100px)').matches;

export default function RosterProfiles({ team, players, canEdit, canSee, onSave, onAdd, onDelete, below, headSlot }: { /** Where in the box's heading the main button goes. */ headSlot?: HTMLElement | null; /** What goes under the roster: bringing one in from a file. */ below?: ReactNode; team: Team; players: Player[]; /** May change the roster, and so the profiles. */ canEdit: boolean; /** May see what coaches write about players. */ canSee: boolean; onSave: (p: Player) => void; /** Adds a player by name. */ onAdd: (name: string) => void; onDelete: (p: Player) => void }) {
  const [summary, setSummary] = useState<ProfileSummary | null>(null);
  const [error, setError] = useState('');
  const [newName, setNewName] = useState('');
  const sorted = useMemo(() => [...players].sort(byNumber), [players]);
  // On a wide screen the first player is open from the start. On a narrow one the list comes first.
  const [openId, setOpenId] = useState<number | null>(() => (wide() ? (sorted[0]?.id ?? null) : null));
  const open = sorted.find((p) => p.id === openId) ?? null;
  const [settings, setSettings] = useState(false);
  /** The milestone reports window: shut, on its list, or straight into a new report. */
  const [milestones, setMilestones] = useState<'' | 'list' | 'new'>('');
  // Counted up when a milestone report changed what is written about players, so the open profile is read again.
  const [rev, setRev] = useState(0);
  // The player whose own line of the roster is being changed.
  const [editing, setEditing] = useState<Player | null>(null);
  const loadSummary = useCallback(() => {
    if (canSee) api.profiles(team.id).then(setSummary, (e) => setError((e as Error).message));
  }, [team.id, canSee]);
  useEffect(loadSummary, [loadSummary]);

  const shown = sorted;
  const lastOf = (p: Player) => summary?.players.find((x) => x.player_id === p.id)?.last ?? null;

  return (
    <div className={`pp ${open ? 'has-open' : ''}`}>
      <div className="pp-list">
        {canEdit && (
          <form
            className="add-row pp-add"
            onSubmit={(e) => {
              e.preventDefault();
              if (!newName.trim()) return;
              onAdd(newName.trim());
              setNewName('');
            }}
          >
            <input className="input grow" placeholder="Player name" aria-label="Name of a new player" value={newName} onChange={(e) => setNewName(e.target.value)} />
            <button className="btn primary" type="submit" disabled={!newName.trim()}>
              + Add player
            </button>
          </form>
        )}
        {canSee && canEdit && summary && players.length > 0 && (
          <div className="pp-tools">
            <button type="button" className="btn small" title="The milestone reports written so far" onClick={() => setMilestones('list')}>
              Past milestone reports
            </button>
          </div>
        )}
        {canSee && canEdit && summary && players.length > 0 && headSlot &&
          createPortal(
            <>
              <button type="button" className="btn primary" title="Notes and ratings for several players in one sitting, kept together under a name" onClick={() => setMilestones('new')}>
                + New milestone report
              </button>
              <button type="button" className="btn icon-btn" aria-label="Skills and scale" title="Skills and scale: what the team's players are rated on" onClick={() => setSettings(true)}>
                <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1M15 9.200a2.200 2.200 0 1 0 0-4.400 2.200 2.200 0 0 0 0 4.400ZM9 14.200a2.200 2.200 0 1 0 0-4.400 2.200 2.200 0 0 0 0 4.400ZM17 19.200a2.200 2.200 0 1 0 0-4.400 2.200 2.200 0 0 0 0 4.400Z" />
                </svg>
              </button>
            </>,
            headSlot,
          )}
        {error && <p className="error">{error}</p>}
        {players.length === 0 ? (
          <p className="muted">No players yet. Add them here or upload a roster file.</p>
        ) : (
          <table className="table pp-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>#</th>
                <th>Pos.</th>
                <th>Grade</th>
                {canSee && <th className="pp-last">Last note</th>}
                {canEdit && <th />}
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => {
                const last = lastOf(p);
                return (
                  <tr key={p.id} className={p.id === openId ? 'on' : ''} aria-selected={p.id === openId} onClick={() => setOpenId(p.id)}>
                    <td>
                      <button type="button" className="pp-name" onClick={() => setOpenId(p.id)}>
                        <span className="pp-av" aria-hidden="true">
                          {initials(p.name)}
                        </span>
                        {p.name}
                      </button>
                    </td>
                    <td>{p.number}</td>
                    <td>{p.position}</td>
                    <td>{p.grade}</td>
                    {canSee && (
                      <td className="pp-last">
                        {last ? (
                          <>
                            <span className="pp-last-text">{last.note}</span>
                            <span className="muted small">{fmtDateShort(last.date)}</span>
                          </>
                        ) : (
                          <span className="muted small">None yet</span>
                        )}
                      </td>
                    )}
                    {canEdit && (
                      // Pressing the menu is not choosing the player.
                      <td className="pp-row-more" onClick={(e) => e.stopPropagation()}>
                        <MoreMenu
                          label={`More for ${p.name}`}
                          items={[
                            { label: 'Edit details', onSelect: () => setEditing(p) },
                            { label: 'Remove from roster', danger: true, onSelect: () => onDelete(p) },
                          ]}
                        />
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {below && <div className="pp-below">{below}</div>}
      </div>
      {open && (
        <div className="pp-side">
        <ProfilePanel
          team={team}
          player={open}
          summary={summary}
          canEdit={canEdit}
          canSee={canSee}
          rev={rev}
          onClose={() => setOpenId(null)}
          onChanged={loadSummary}
        />
        </div>
      )}
      {editing && <EditPlayer player={editing} canSee={canSee} onClose={() => setEditing(null)} save={(p) => (onSave(p), setEditing(null))} />}
      {milestones && summary && (
        <MilestoneReports
          team={team}
          players={sorted}
          summary={summary}
          startNew={milestones === 'new'}
          onClose={() => setMilestones('')}
          onChanged={() => {
            loadSummary();
            setRev((n) => n + 1);
          }}
        />
      )}
      {settings && summary && (
        <SkillSettings
          summary={summary}
          onClose={() => setSettings(false)}
          save={async (b) => {
            setSummary(await api.saveProfileSettings(team.id, b));
            setSettings(false);
          }}
        />
      )}
    </div>
  );
}

const escapeHtml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** A note for the editor: as it was written, or a plain one's lines as paragraphs. */
const noteHtml = (c: Pick<Checkin, 'note' | 'note_html'>) => c.note_html || c.note.split('\n').map((l) => `<p>${escapeHtml(l)}</p>`).join('');
/** A whole note, with its formatting when it has any. */
function NoteBody({ c }: { c: Checkin }) {
  return c.note_html ? <div className="pp-note-rich" dangerouslySetInnerHTML={clean(c.note_html)} /> : <p className="pp-note-full">{c.note}</p>;
}

/** How many notes the profile lists before "View all". */
const NOTE_LINES = 8;

function ProfilePanel({ team, player, summary, canEdit, canSee, rev, onClose, onChanged }: { /** Counted up when what is written about players changed somewhere else. */ rev?: number; team: Team; player: Player; summary: ProfileSummary | null; canEdit: boolean; canSee: boolean; onClose: () => void; onChanged: () => void }) {
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  const [error, setError] = useState('');
  // The check-in being written: a new one, or one being changed.
  const [writing, setWriting] = useState<Checkin | 'note' | 'ratings' | null>(null);
  // Everything written, or every time they were rated, laid out in full to read through and tidy up.
  const [showing, setShowing] = useState<'' | 'notes' | 'ratings'>('');
  // The one note being read in full. The list shows only a line of each.
  const [readingId, setReadingId] = useState<number | null>(null);
  const [tagging, setTagging] = useState<'' | 'pick' | 'resource' | 'clip'>('');
  const [playing, setPlaying] = useState<TaggedVideo | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Another player: what was open for the last one is shut. Their profile stays on the screen, dimmed,
    // until this one's has come, so the page does not jump about.
    setError('');
    setWriting(null);
    setTagging('');
    setPlaying(null);
    setShowing('');
    setReadingId(null);
    let alive = true;
    if (canSee) api.profile(team.id, player.id).then((p) => alive && setProfile(p), (e) => alive && setError((e as Error).message));
    return () => {
      alive = false;
    };
  }, [team.id, player.id, canSee, rev]);
  const stale = !!profile && profile.player_id !== player.id;
  const act = async (work: () => Promise<PlayerProfile>) => {
    try {
      setProfile(await work());
      setError('');
      onChanged();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };
  // A video being uploaded for this player carries on if the profile is left, and is tagged all the same.
  const uploadsFrom = `profile:${team.id}:${player.id}`;
  const uploads = useUploads(uploadsFrom, (e) => {
    if (e.ok) void act(() => api.profile(team.id, player.id));
    else setError(e.error);
  });
  const upload = (f?: File) => {
    if (fileInput.current) fileInput.current.value = '';
    if (!f) return;
    if (f.size > MAX_VIDEO_MB * 1024 * 1024) return setError(`That video is ${Math.round(f.size / 1024 / 1024)} MB. Use one under ${MAX_VIDEO_MB} MB.`);
    setError('');
    const [teamId, playerId, name] = [team.id, player.id, player.name];
    startUpload({
      where: uploadsFrom,
      name: f.name,
      work: async (w) => {
        const { id } = await api.uploadVideo(f, (sent, of) => w.report({ sent, of }), w.signal);
        // It is kept with the team's resources, and tagged from there.
        await api.addResource({ kind: 'video', title: `${name}: ${f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim()}`, file_id: id, team_id: teamId });
        await api.tagVideo(teamId, playerId, { kind: 'resource', ref: `file:${id}` });
        return { note: `The video was added to ${name}'s tagged videos.` };
      },
    });
  };

  const scale = summary?.scale;
  const skills = summary?.skills ?? [];
  const checkins = profile?.checkins ?? [];
  // Each skill's levels over time, oldest first, as shares of the scale they were given on.
  const history = (s: TeamSkill) =>
    checkins
      .filter((c) => c.ratings[s.id])
      .map((c) => ({ date: c.date, level: c.ratings[s.id], top: c.top }))
      .reverse();
  const notes = checkins.filter((c) => c.note || c.subject);
  const reading = notes.find((c) => c.id === readingId) || null;
  const rated = checkins.filter((c) => Object.keys(c.ratings).length > 0);
  // How far the player has come: the average of their skills now against the first time each was rated.
  const moved = skills.map(history).filter((h) => h.length > 1);
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const start = moved.length ? mean(moved.map((h) => h[0].level / h[0].top)) : 0;
  const gain = start > 0 ? Math.round(((mean(moved.map((h) => h[h.length - 1].level / h[h.length - 1].top)) - start) / start) * 100) : null;
  const since = moved.length ? moved.map((h) => h[0].date).sort()[0] : '';
  const chips = [player.number.trim() && `#${player.number.trim()}`, player.position.trim(), player.grade.trim() && `Grade ${player.grade.trim()}`].filter(Boolean) as string[];

  return (
    <section className="pp-panel" aria-label={`Profile of ${player.name}`}>
      <header className="pp-head">
        <button type="button" className="btn small pp-back" onClick={onClose}>
          ← Roster
        </button>
        <span className="pp-av big" aria-hidden="true">
          {initials(player.name)}
        </span>
        <div className="pp-who">
          <h3>{player.name}</h3>
          <span className="chips">
            {chips.map((c) => (
              <span key={c} className="chip">
                {c}
              </span>
            ))}
          </span>
        </div>
      </header>
      {error && <p className="error">{error}</p>}
      {canSee && player.notes.trim() && <p className="pp-standing">{player.notes}</p>}
      {!canSee ? (
        <p className="muted small">Notes, ratings and videos of players are hidden for you on this team.</p>
      ) : !profile || !scale ? (
        <p className="muted small">Loading…</p>
      ) : (
        <div className={`pp-grid ${stale ? 'stale' : ''}`} aria-busy={stale}>
          <div className="pp-card pp-notes">
            <h4>
              Coach notes {notes.length > 0 && <span className="muted">({notes.length})</span>}
              {canEdit && (
                <span className="pp-card-act">
                  <button type="button" className="btn small" onClick={() => setWriting('note')}>
                    + Note
                  </button>
                </span>
              )}
            </h4>
            {notes.length > 0 && (
              <ul className="pp-note-lines">
                {/* A line of each: pressing one opens the whole note. */}
                {notes.slice(0, NOTE_LINES).map((c) => (
                  <li key={c.id}>
                    <button type="button" className="pp-note-line" onClick={() => setReadingId(c.id)} title="Read the whole note">
                      <strong>{fmtDateShort(c.date)}</strong>
                      {/* Its subject where it was given one, else how it starts. */}
                      <span className={c.subject ? 'subject' : ''}>{c.subject || c.note.replace(/\s+/g, ' ').trim()}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {notes.length > NOTE_LINES && (
              <button type="button" className="btn small pp-all" onClick={() => setShowing('notes')}>
                View all {notes.length} {notes.length === 1 ? 'note' : 'notes'}
              </button>
            )}
          </div>

          <div className="pp-card pp-skills">
            <h4>
              Skills
              {canEdit && (
                <span className="pp-card-act">
                  <button type="button" className="btn small" onClick={() => setWriting('ratings')}>
                    + Ratings
                  </button>
                </span>
              )}
            </h4>
            <table className="pp-skill-table">
              <tbody>
                {skills.map((s) => {
                  const h = history(s);
                  const now = h[h.length - 1];
                  return (
                    <tr key={s.id}>
                      <th scope="row">{s.name}</th>
                      <td className="pp-bar-cell">
                        <span className="pp-bar" role="img" aria-label={now ? `${s.name}: ${levelText(scale, now)}` : `${s.name}: not rated`}>
                          {now && <span style={{ width: `${(now.level / now.top) * 100}%` }} />}
                        </span>
                      </td>
                      <td className="pp-level">{now ? levelText(scale, now) : <span className="muted">—</span>}</td>
                      <td className="pp-spark-cell">{h.length > 1 && <Spark points={h} scale={scale} name={s.name} />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {rated.length > 0 && (
              <button type="button" className="btn small pp-all" onClick={() => setShowing('ratings')}>
                View all {rated.length} {rated.length === 1 ? 'rating' : 'ratings'}
              </button>
            )}
          </div>

          {rated.length > 0 && (
            <div className="pp-card pp-radar">
              <h4>Skill profile</h4>
              <div className="pp-profile">
                {skills.length >= 3 && (
                  <div className="pp-profile-radar">
                    <Radar
                      skills={skills}
                      scale={scale}
                      name={player.name}
                      mine={Object.fromEntries(skills.map((s) => [s.id, history(s).pop()]).filter(([, v]) => v))}
                      average={summary!.average}
                    />
                  </div>
                )}
                <dl className="pp-stats">
                  <div>
                    <dt>Times rated</dt>
                    <dd>{rated.length}</dd>
                  </div>
                  <div>
                    <dt>Last update</dt>
                    <dd>{fmtDateShort(checkins[0].date)}</dd>
                  </div>
                  <div>
                    <dt>Overall progress</dt>
                    <dd>
                      {gain === null ? (
                        <span className="muted">—</span>
                      ) : (
                        <>
                          <span className={gain > 0 ? 'pp-up' : ''}>
                            {gain > 0 ? '+' : ''}
                            {gain}%
                          </span>
                          <small className="muted"> since {fmtDateShort(since)}</small>
                        </>
                      )}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          )}

          <div className="pp-card pp-videos">
            <h4>
              Tagged videos {profile.videos.length > 0 && <span className="muted">({profile.videos.length})</span>}
              {canEdit && (
                <span className="pp-card-act">
                  <input ref={fileInput} type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" hidden onChange={(e) => upload(e.target.files?.[0])} />
                  <button type="button" className="btn small" onClick={() => setTagging('pick')}>
                    + Tag a video
                  </button>
                </span>
              )}
            </h4>
            <UploadCards jobs={uploads} />
            {profile.videos.length === 0 ? (
              <p className="muted small">No videos yet. Tag {player.name} in a video from Resources or the Filmroom, or upload one, and it is kept here. A family sees one only if you switch it on for them.</p>
            ) : (
              <ul className="pp-video-list">
                {profile.videos.map((v) => (
                  <li key={v.id}>
                    {v.kind === 'clip' ? (
                      <Link className="pp-video-open" to="/filmroom" title="Open the Filmroom">
                        <PlayMark />
                        <span>
                          <strong>{v.title}</strong>
                          <span className="muted small">Filmroom clip · {fmtDateShort(v.created_at.slice(0, 10))}</span>
                        </span>
                      </Link>
                    ) : v.resource === 'link' ? (
                      <a className="pp-video-open" href={v.url} target="_blank" rel="noopener noreferrer" title="Open in a new tab">
                        <PlayMark />
                        <span>
                          <strong>{v.title}</strong>
                          <span className="muted small">Link · {fmtDateShort(v.created_at.slice(0, 10))}</span>
                        </span>
                      </a>
                    ) : (
                      <button type="button" className="pp-video-open" onClick={() => setPlaying(v)} title="Play">
                        <PlayMark />
                        <span>
                          <strong>{v.title}</strong>
                          <span className="muted small">Video · {fmtDateShort(v.created_at.slice(0, 10))}</span>
                        </span>
                      </button>
                    )}
                    {canEdit && v.kind === 'resource' && (
                      <label className="check pp-share" title={`Lets the parents and family linked to ${player.name} see this video on the team's page. Nobody else's family sees it.`}>
                        <input type="checkbox" checked={v.shared} onChange={(e) => act(() => api.shareTaggedVideo(team.id, player.id, v.id, e.target.checked))} />
                        <span>Family can see</span>
                      </label>
                    )}
                    {!canEdit && v.shared && <span className="muted small">Family can see</span>}
                    {canEdit && (
                      <button type="button" className="link small danger" aria-label={`Take ${player.name} off ${v.title}`} onClick={() => act(() => api.untagVideo(team.id, player.id, v.id))}>
                        Untag
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {writing && scale && (
        <CheckinForm
          player={player}
          scale={scale}
          skills={skills}
          was={typeof writing === 'string' ? null : writing}
          ratingsFirst={writing === 'ratings'}
          // Where the player stood in each skill before this, to rate against.
          previous={Object.fromEntries(
            skills
              .map((s) => {
                const before = checkins.find((c) => c.ratings[s.id] && (typeof writing === 'string' || c.id !== writing.id));
                return [s.id, before && { level: before.ratings[s.id], top: before.top, date: before.date }] as const;
              })
              .filter(([, v]) => v),
          )}
          onClose={() => setWriting(null)}
          save={async (b) => {
            if (await act(() => (typeof writing === 'string' ? api.addCheckin(team.id, player.id, b) : api.saveCheckin(team.id, player.id, writing.id, b)))) setWriting(null);
          }}
          remove={
            typeof writing === 'string'
              ? undefined
              : async () => {
                  if (!(await confirmDialog({ title: 'Delete this note?', body: 'The note and any ratings given with it are deleted.', confirmLabel: 'Delete', danger: true }))) return;
                  if (await act(() => api.deleteCheckin(team.id, player.id, writing.id))) setWriting(null);
                }
          }
        />
      )}
      {reading && (
        <Modal title={reading.subject || `Note of ${fmtDateShort(reading.date)}`} onClose={() => setReadingId(null)} wide>
          <p className="muted small pp-note-by">{[reading.subject && fmtDateShort(reading.date), reading.by].filter(Boolean).join(' · ')}</p>
          <NoteBody c={reading} />
          <div className="modal-actions">
            {canEdit && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setReadingId(null);
                  setWriting(reading);
                }}
              >
                Edit
              </button>
            )}
            <button type="button" className="btn primary" onClick={() => setReadingId(null)}>
              Done
            </button>
          </div>
        </Modal>
      )}
      {showing && scale && (
        <Modal title={showing === 'notes' ? `Coach notes for ${player.name}` : `Ratings of ${player.name}`} onClose={() => setShowing('')} wide>
          {(showing === 'notes' ? notes : rated).length === 0 ? (
            <p className="muted">{showing === 'notes' ? 'No notes are left.' : 'No ratings are left.'}</p>
          ) : (
            <ul className="pp-note-list pp-history">
              {(showing === 'notes' ? notes : rated).map((c) => (
                <li key={c.id}>
                  <span className="pp-note-when">
                    <strong>{fmtDateShort(c.date)}</strong>
                    {c.by && <span className="muted small"> · {c.by}</span>}
                    {c.milestone && <span className="chip pp-ms-chip">{c.milestone}</span>}
                    {canEdit && (
                      <span className="pp-history-acts">
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => {
                            setShowing('');
                            setWriting(c);
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="btn small danger"
                          onClick={async () => {
                            const isNote = showing === 'notes';
                            // A note and ratings written together are one entry. Taking one away leaves the other.
                            const other = isNote ? Object.keys(c.ratings).length > 0 : !!(c.note || c.subject);
                            const ok = await confirmDialog({
                              title: isNote ? `Delete the note of ${fmtDateShort(c.date)}?` : `Delete the ratings of ${fmtDateShort(c.date)}?`,
                              body: other ? (isNote ? 'The ratings given with it are kept.' : 'The note written with them is kept.') : 'This cannot be undone.',
                              confirmLabel: 'Delete',
                              danger: true,
                            });
                            if (!ok) return;
                            act(() => (other ? api.saveCheckin(team.id, player.id, c.id, { date: c.date, subject: isNote ? '' : c.subject, note: isNote ? '' : c.note, note_html: isNote ? '' : c.note_html, ratings: isNote ? c.ratings : {} }) : api.deleteCheckin(team.id, player.id, c.id)));
                          }}
                        >
                          Delete
                        </button>
                      </span>
                    )}
                  </span>
                  {showing === 'notes' ? (
                    <>
                      {c.subject && <strong className="pp-note-subject">{c.subject}</strong>}
                      <NoteBody c={c} />
                    </>
                  ) : (
                    <span className="chips pp-history-levels">
                      {skills
                        .filter((sk) => c.ratings[sk.id])
                        .map((sk) => (
                          <span key={sk.id} className="chip">
                            {sk.name}: <strong>{levelText(scale, { level: c.ratings[sk.id], top: c.top })}</strong>
                          </span>
                        ))}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="modal-actions">
            <button type="button" className="btn primary" onClick={() => setShowing('')}>
              Done
            </button>
          </div>
        </Modal>
      )}
      {tagging === 'pick' && (
        <Modal title={`Tag ${player.name} in a video`} onClose={() => setTagging('')}>
          <p className="muted small res-add-lead">Where is the video?</p>
          <div className="res-add-kinds">
            <button type="button" className="res-add-kind" autoFocus onClick={() => setTagging('resource')}>
              <strong>Resources</strong>
              <span className="muted small">A video or a link already saved there</span>
            </button>
            <button type="button" className="res-add-kind" onClick={() => setTagging('clip')}>
              <strong>Filmroom</strong>
              <span className="muted small">A clip cut from saved game video</span>
            </button>
            <button type="button" className="res-add-kind" onClick={() => (setTagging(''), fileInput.current?.click())}>
              <strong>Upload</strong>
              <span className="muted small">A video from this device: MP4, MOV or WebM</span>
            </button>
          </div>
        </Modal>
      )}
      {tagging === 'resource' && (
        <ResourcePicker
          exclude={profile?.videos.filter((v) => v.kind === 'resource').map((v) => v.ref)}
          onClose={() => setTagging('')}
          onPick={(r) => {
            setTagging('');
            if (r.kind === 'image') return setError('That is a picture. Choose a video or a link.');
            act(() => api.tagVideo(team.id, player.id, { kind: 'resource', ref: r.key }));
          }}
        />
      )}
      {tagging === 'clip' && (
        <ClipPicker
          teamId={team.id}
          exclude={profile?.videos.filter((v) => v.kind === 'clip').map((v) => v.ref) ?? []}
          onClose={() => setTagging('')}
          onPick={(c) => {
            setTagging('');
            act(() => api.tagVideo(team.id, player.id, { kind: 'clip', ref: String(c.id) }));
          }}
        />
      )}
      {playing && (
        <Modal title={playing.title} onClose={() => setPlaying(null)} wide>
          <video className="res-full" src={`/api/videos/${playing.file_id}`} controls autoPlay />
        </Modal>
      )}
    </section>
  );
}

const PlayMark = () => (
  <span className="pp-play" aria-hidden="true">
    <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
      <path d="M8 5.500v13l11-6.500Z" />
    </svg>
  </span>
);

/** One skill over time: a small line, oldest on the left. Each point says its day and its level when pointed at. */
function Spark({ points, scale, name }: { points: { date: string; level: number; top: number }[]; scale: SkillScale; name: string }) {
  const W = 112;
  const H = 28;
  const x = (i: number) => 4 + (i * (W - 8)) / (points.length - 1);
  const y = (p: { level: number; top: number }) => H - 4 - ((p.level - 1) / Math.max(1, p.top - 1)) * (H - 8);
  const first = points[0];
  const last = points[points.length - 1];
  const moved = last.level / last.top - first.level / first.top;
  return (
    <span className="pp-spark">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`${name} from ${fmtDateShort(first.date)} to ${fmtDateShort(last.date)}: ${levelText(scale, first)} to ${levelText(scale, last)}`}>
        <polyline points={points.map((p, i) => `${x(i)},${y(p)}`).join(' ')} fill="none" stroke="var(--ink)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {points.map((p, i) => (
          <g key={i}>
            <circle cx={x(i)} cy={y(p)} r={i === points.length - 1 ? 3.5 : 2.5} fill="var(--ink)" stroke="var(--surface)" strokeWidth="1.500" />
            {/* A wider target than the dot, so it is easy to point at. */}
            <circle cx={x(i)} cy={y(p)} r="9" fill="transparent">
              <title>{`${fmtDateShort(p.date)}: ${levelText(scale, p)}`}</title>
            </circle>
          </g>
        ))}
      </svg>
      <span className={`pp-moved small ${moved > 0 ? 'up' : ''}`} title={`Since ${fmtDateShort(first.date)}`}>
        {moved > 0 ? '▲' : moved < 0 ? '▼' : '–'}
      </span>
    </span>
  );
}

/** The player's latest level in every skill as one shape, over the team's average as a broken line. */
function Radar({ skills, scale, name, mine, average }: { skills: TeamSkill[]; scale: SkillScale; name: string; mine: Record<string, SkillLevel>; average: Record<string, number> }) {
  const R = 78;
  const C = 130;
  const n = skills.length;
  const at = (i: number, share: number) => {
    const a = (Math.PI * 2 * i) / n - Math.PI / 2;
    return [C + Math.cos(a) * R * share, C + Math.sin(a) * R * share] as const;
  };
  const shape = (share: (s: TeamSkill) => number) => skills.map((s, i) => at(i, share(s)).join(',')).join(' ');
  const share = (s: TeamSkill) => (mine[s.id] ? mine[s.id].level / mine[s.id].top : 0);
  const hasAverage = skills.some((s) => average[s.id] !== undefined);
  return (
    <>
      <svg className="pp-radar-svg" viewBox="0 0 260 260" role="img" aria-label={`${name} in each skill, against the team's average`}>
        {[0.25, 0.5, 0.75, 1].map((ring) => (
          <polygon key={ring} points={shape(() => ring)} fill="none" stroke="var(--line)" strokeWidth="1" />
        ))}
        {skills.map((s, i) => {
          const [x, y] = at(i, 1);
          const [lx, ly] = at(i, 1.2);
          return (
            <g key={s.id}>
              <line x1={C} y1={C} x2={x} y2={y} stroke="var(--line)" strokeWidth="1" />
              <text x={lx} y={ly} textAnchor={Math.abs(lx - C) < 8 ? 'middle' : lx > C ? 'start' : 'end'} dominantBaseline="middle" className="pp-radar-label">
                {s.name}
              </text>
            </g>
          );
        })}
        {hasAverage && <polygon points={shape((s) => average[s.id] ?? 0)} fill="none" stroke="var(--muted)" strokeWidth="2" strokeDasharray="4 4" />}
        <polygon points={shape(share)} fill="var(--accent)" fillOpacity="0.35" stroke="var(--ink)" strokeWidth="2" strokeLinejoin="round" />
        {skills.map((s, i) => {
          if (!mine[s.id]) return null;
          const [x, y] = at(i, share(s));
          return (
            <g key={s.id}>
              <circle cx={x} cy={y} r="4" fill="var(--ink)" stroke="var(--surface)" strokeWidth="2" />
              <circle cx={x} cy={y} r="12" fill="transparent">
                <title>{`${s.name}: ${levelText(scale, mine[s.id])}${average[s.id] !== undefined ? ` · team average ${Math.round(average[s.id] * 100)}% of the scale` : ''}`}</title>
              </circle>
            </g>
          );
        })}
      </svg>
      <p className="pp-legend small">
        <span>
          <i className="pp-key mine" aria-hidden="true" />
          {name}
        </span>
        {hasAverage && (
          <span>
            <i className="pp-key avg" aria-hidden="true" />
            Team average
          </span>
        )}
      </p>
    </>
  );
}

/** The team's skills, each with its levels to press. Pressing the chosen level again takes the rating away. */
function RateRows({ scale, skills, ratings, onChange, previous }: { scale: SkillScale; skills: TeamSkill[]; ratings: Record<string, number>; onChange: (r: Record<string, number>) => void; /** The level each skill was last given, and when if that is known. */ previous: Record<string, (SkillLevel & { date?: string }) | undefined> }) {
  const top = levels(scale);
  return (
    <div className="pp-rate">
      {skills.map((s) => (
        <div key={s.id} className="pp-rate-row">
          <span className="pp-rate-name">
            {s.name}
            {previous[s.id] && (
              <span className="muted small">
                Last: {levelText(scale, previous[s.id]!)}
                {previous[s.id]!.date && ` · ${fmtDateShort(previous[s.id]!.date!)}`}
              </span>
            )}
          </span>
          <span className="seg pp-rate-seg" role="group" aria-label={s.name}>
            {Array.from({ length: top }, (_, i) => i + 1).map((l) => (
              <button
                key={l}
                type="button"
                // The level they were last given is marked, where it was given on this scale.
                className={`${ratings[s.id] === l ? 'on' : ''} ${previous[s.id]?.top === top && previous[s.id]?.level === l ? 'was' : ''}`}
                title={previous[s.id]?.top === top && previous[s.id]?.level === l ? 'Their last rating' : undefined}
                aria-pressed={ratings[s.id] === l}
                onClick={() => onChange(ratings[s.id] === l ? Object.fromEntries(Object.entries(ratings).filter(([k]) => k !== String(s.id))) : { ...ratings, [s.id]: l })}
              >
                {scale.kind === 'words' ? scale.words[l - 1] : l}
              </button>
            ))}
          </span>
        </div>
      ))}
    </div>
  );
}

/** Writing a check-in: a note, ratings, or both, for a day. */
function CheckinForm({ player, scale, skills, was, ratingsFirst, previous, onClose, save, remove }: { player: Player; scale: SkillScale; skills: TeamSkill[]; was: Checkin | null; /** The level each skill was last given, and when. */ previous: Record<string, (SkillLevel & { date: string }) | undefined>; /** Opened to rate: the skills come ahead of the note. */ ratingsFirst?: boolean; onClose: () => void; save: (b: CheckinDraft) => Promise<void>; remove?: () => void }) {
  const [date, setDate] = useState(was?.date ?? todayISO());
  const [subject, setSubject] = useState(was?.subject ?? '');
  // Written with bold, italics and lists. A note from before that opens as its plain lines.
  const [html, setHtml] = useState(was ? noteHtml(was) : '');
  const note = html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ');
  // Ratings given on a scale with a different number of levels cannot be carried onto this one.
  const [ratings, setRatings] = useState<Record<string, number>>(was && was.top === levels(scale) ? was.ratings : {});
  const [busy, setBusy] = useState(false);
  // With a note the ratings are out of the way until they are asked for, unless the note already has some.
  const [rating, setRating] = useState(!!ratingsFirst || Object.keys(ratings).length > 0);
  return (
    <Modal title={was ? `Change the note for ${player.name}` : ratingsFirst ? `Rate ${player.name}` : `Note for ${player.name}`} onClose={onClose} wide>
      <form
        className={`fields stack ${ratingsFirst ? 'pp-ratings-first' : ''}`}
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          await save({ date, subject: subject.trim(), note: note.trim(), note_html: note.trim() ? html : '', ratings });
          setBusy(false);
        }}
      >
        <Field label="Date">
          <input className="input" type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Subject (optional)">
          <input className="input" maxLength={120} placeholder="What this note is about" value={subject} onChange={(e) => setSubject(e.target.value)} />
        </Field>
        <div className={`field pp-note-write ${ratingsFirst ? 'short' : ''}`}>
          <span className="field-label">{ratingsFirst ? 'Note (optional)' : 'Note'}</span>
          <RichText ariaLabel="Note" value={html} onChange={setHtml} />
        </div>
        {!rating && (
          <button type="button" className="btn small pp-rate-open" onClick={() => setRating(true)}>
            + Add ratings
          </button>
        )}
        {rating && (
        <div className="field pp-rate-field">
          <span className="field-label">{ratingsFirst ? 'Skills (rate any or all)' : 'Skills (rate any, all or none)'}</span>
          <RateRows scale={scale} skills={skills} ratings={ratings} onChange={setRatings} previous={previous} />
        </div>
        )}
        <div className="modal-actions">
          {remove && (
            <button type="button" className="btn danger pp-del" onClick={remove}>
              Delete
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || (!note.trim() && !subject.trim() && Object.keys(ratings).length === 0)}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** The team's skills, and the scale they are rated on. */
function SkillSettings({ summary, onClose, save }: { summary: ProfileSummary; onClose: () => void; save: (b: { scale: SkillScale; skills: { id?: number; name: string }[] }) => Promise<void> }) {
  const [kind, setKind] = useState(summary.scale.kind);
  const [top, setTop] = useState(summary.scale.kind === 'number' ? summary.scale.top : 5);
  const [words, setWords] = useState<string[]>(summary.scale.kind === 'words' ? summary.scale.words : ['Needs work', 'Getting there', 'Strong']);
  const [skills, setSkills] = useState<{ id?: number; name: string }[]>(summary.skills);
  const [error, setError] = useState('');
  const cleanWords = words.map((w) => w.trim()).filter(Boolean);
  const cleanSkills = skills.filter((s) => s.name.trim());
  const ok = cleanSkills.length > 0 && (kind === 'number' || cleanWords.length >= 2);
  return (
    <Modal title="Skills and scale" onClose={onClose}>
      {error && <p className="error">{error}</p>}
      <div className="fields stack pp-set">
      <div className="field">
        <span className="field-label">Players are rated with</span>
        <span className="seg" role="group" aria-label="Kind of scale">
          <button type="button" className={kind === 'number' ? 'on' : ''} aria-pressed={kind === 'number'} onClick={() => setKind('number')}>
            Numbers
          </button>
          <button type="button" className={kind === 'words' ? 'on' : ''} aria-pressed={kind === 'words'} onClick={() => setKind('words')}>
            Words
          </button>
        </span>
      </div>
      {kind === 'number' ? (
        <Field label="From 1 up to">
          <select className="input" value={top} onChange={(e) => setTop(Number(e.target.value))}>
            {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </Field>
      ) : (
        <div className="field">
          <span className="field-label">The levels, from the lowest to the highest</span>
          <div className="pp-set-list">
            {words.map((w, i) => (
              <span key={i} className="pp-set-row">
                <input className="input" aria-label={`Level ${i + 1}`} maxLength={30} value={w} placeholder={i === 0 ? 'Lowest' : i === words.length - 1 ? 'Highest' : ''} onChange={(e) => setWords(words.map((x, j) => (j === i ? e.target.value : x)))} />
                {words.length > 2 && (
                  <button type="button" className="btn ghost" aria-label={`Remove level ${i + 1}`} onClick={() => setWords(words.filter((_, j) => j !== i))}>
                    ✕
                  </button>
                )}
              </span>
            ))}
            {words.length < 10 && (
              <button type="button" className="btn small pp-set-add" onClick={() => setWords([...words, ''])}>
                + Add a level
              </button>
            )}
          </div>
        </div>
      )}
      <div className="field">
        <span className="field-label">Skills</span>
        <div className="pp-set-list">
          {skills.map((s, i) => (
            <span key={s.id ?? `new${i}`} className="pp-set-row">
              <input className="input" aria-label={`Skill ${i + 1}`} maxLength={40} value={s.name} onChange={(e) => setSkills(skills.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <button type="button" className="btn ghost" aria-label={`Remove ${s.name || 'this skill'}`} onClick={() => setSkills(skills.filter((_, j) => j !== i))}>
                ✕
              </button>
            </span>
          ))}
          {skills.length < 12 && (
            <button type="button" className="btn small pp-set-add" onClick={() => setSkills([...skills, { name: '' }])}>
              + Add a skill
            </button>
          )}
        </div>
      </div>
      </div>
      <p className="muted small pp-set-note">These are for the whole team. Ratings already given stay as they were given: after a change of scale they show with their old numbers, and a removed skill is no longer shown.</p>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={!ok}
          onClick={() => save({ scale: kind === 'number' ? { kind, top } : { kind, words: cleanWords }, skills: cleanSkills.map((s) => ({ id: s.id, name: s.name.trim() })) }).catch((e) => setError((e as Error).message))}
        >
          Save
        </button>
      </div>
    </Modal>
  );
}

/** A player's own line on the roster: what used to be typed into the table. */
function EditPlayer({ player, canSee, onClose, save }: { player: Player; canSee: boolean; onClose: () => void; save: (p: Player) => void }) {
  const [d, setD] = useState(player);
  const box = (key: 'name' | 'number' | 'position' | 'grade', label: string) => (
    <Field label={label}>
      <input className="input" value={d[key]} onChange={(e) => setD({ ...d, [key]: e.target.value })} />
    </Field>
  );
  return (
    <Modal title={`Edit ${player.name}`} onClose={onClose}>
      <form
        className="fields stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (d.name.trim()) save({ ...d, name: d.name.trim() });
        }}
      >
        {box('name', 'Name')}
        {box('number', 'Number')}
        {box('position', 'Position')}
        {box('grade', 'Grade')}
        {canSee && (
          <Field label="Standing note (coach only)">
            <textarea className="input" rows={2} value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} />
          </Field>
        )}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!d.name.trim()}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Choosing one of the team's Filmroom clips. */
function ClipPicker({ teamId, exclude, onClose, onPick }: { teamId: number; exclude: string[]; onClose: () => void; onPick: (c: FilmClip) => void }) {
  const [clips, setClips] = useState<FilmClip[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.film(teamId).then((f) => setClips(f.clips), (e) => setError((e as Error).message));
  }, [teamId]);
  const left = (clips ?? []).filter((c) => !exclude.includes(String(c.id)));
  return (
    <Modal title="Choose a Filmroom clip" onClose={onClose}>
      {error ? (
        <p className="muted">{error}</p>
      ) : clips === null ? (
        <p className="muted small">Loading…</p>
      ) : left.length === 0 ? (
        <p className="muted">{clips.length ? 'Every clip is tagged already.' : 'This team has no clips yet. Clips are cut from saved game video in the Filmroom.'}</p>
      ) : (
        <ul className="share-people">
          {left.map((c) => (
            <li key={c.id}>
              <button type="button" className="pp-video-open" onClick={() => onPick(c)}>
                <PlayMark />
                <span>
                  <strong>{c.title || 'Clip'}</strong>
                  <span className="muted small">
                    {Math.round(c.seconds)} seconds · {fmtDateShort(c.created_at.slice(0, 10))}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

/**
 * Milestone reports: notes and ratings for the players a coach picks, written in one sitting and kept
 * together under a name ("Post-tournament"). The window lists the reports, sets one up, goes through
 * its players one at a time, and shows a finished one whole. Each player's part is saved as it is
 * written, so stopping part of the way through loses nothing.
 */
function MilestoneReports({ team, players, summary, startNew, onClose, onChanged }: { /** Opened to write a new one: the list is skipped. */ startNew?: boolean; team: Team; players: Player[]; summary: ProfileSummary; onClose: () => void; /** Something written about a player changed. */ onChanged: () => void }) {
  const [list, setList] = useState<Milestone[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  /** What the window is showing: the list, a report being set up (0 for a new one), one being gone through, or one being read. */
  const [at, setAt] = useState<{ view: 'list' } | { view: 'setup'; id: number } | { view: 'rate'; id: number; step: number } | { view: 'read'; id: number }>(startNew ? { view: 'setup', id: 0 } : { view: 'list' });
  useEffect(() => {
    api.milestones(team.id).then(setList, (e) => setError((e as Error).message));
  }, [team.id]);
  const { scale, skills } = summary;
  const nameOf = (id: number) => players.find((p) => p.id === id)?.name ?? 'A player';
  const current = at.view === 'list' ? undefined : list?.find((m) => m.id === at.id);
  const done = (m: Milestone) => m.player_ids.filter((id) => m.entries[id]).length;
  /** Does the work, keeps what comes back, and says whether it went through. */
  const act = async (work: () => Promise<MilestoneSaved>, touched = true) => {
    setBusy(true);
    try {
      const saved = await work();
      setList(saved.milestones);
      setError('');
      if (touched) onChanged();
      setBusy(false);
      return saved;
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
      return null;
    }
  };
  const remove = async (m: Milestone) => {
    const n = Object.keys(m.entries).length;
    const ok = await confirmDialog({
      title: `Delete the milestone report "${m.name}"?`,
      body: n ? `The notes and ratings written in it for ${n} player${n === 1 ? '' : 's'} are deleted with it, and come off their profiles. This cannot be undone.` : 'Nothing was written in it yet.',
      confirmLabel: 'Delete',
      danger: true,
    });
    if (ok && (await act(() => api.deleteMilestone(team.id, m.id)))) setAt({ view: 'list' });
  };
  /** Where going through a report starts: the first player with nothing written yet, or the first of all. */
  const firstOpen = (m: Milestone) => Math.max(0, m.player_ids.findIndex((id) => !m.entries[id]));

  const title = at.view === 'list' ? 'Milestone reports' : at.view === 'setup' ? (at.id ? 'Milestone details' : 'New milestone report') : (current?.name ?? 'Milestone report');
  return (
    <Modal title={title} onClose={onClose} wide>
      {error && <p className="error small">{error}</p>}
      {at.view === 'list' && (
        <div className="pp-ms">
          <p className="muted small pp-ms-lead">A milestone report is notes and ratings for the players you pick, written in one sitting and kept together under a name, such as after a tournament. Each player's part also shows on their profile.</p>
          {list === null && !error && <p className="muted small">Loading…</p>}
          {list?.length === 0 && <p className="muted">No milestone reports yet.</p>}
          {!!list?.length && (
            <ul className="pp-ms-list">
              {list.map((m) => (
                <li key={m.id}>
                  <button type="button" className="pp-ms-open" onClick={() => setAt({ view: 'read', id: m.id })}>
                    <strong>{m.name}</strong>
                    <span className="muted small">
                      {fmtDateShort(m.date)} · {done(m)} of {m.player_ids.length} player{m.player_ids.length === 1 ? '' : 's'} done
                    </span>
                  </button>
                  {done(m) < m.player_ids.length && (
                    <button type="button" className="btn small" onClick={() => setAt({ view: 'rate', id: m.id, step: firstOpen(m) })}>
                      Continue
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="modal-actions">
            <button type="button" className="btn" onClick={onClose}>
              Close
            </button>
            <button type="button" className="btn primary" onClick={() => setAt({ view: 'setup', id: 0 })}>
              + New milestone report
            </button>
          </div>
        </div>
      )}
      {at.view === 'setup' && (at.id === 0 || current) && (
        <MilestoneSetup
          key={at.id}
          was={current}
          players={players}
          busy={busy}
          onCancel={() => setAt(at.id ? { view: 'read', id: at.id } : { view: 'list' })}
          save={async (b) => {
            const saved = await act(() => (at.id ? api.saveMilestone(team.id, at.id, b) : api.addMilestone(team.id, b)), !!at.id);
            const m = saved?.milestones.find((x) => x.id === saved.id);
            if (m) setAt(at.id ? { view: 'read', id: m.id } : { view: 'rate', id: m.id, step: 0 });
          }}
        />
      )}
      {at.view === 'rate' && current && current.player_ids[at.step] !== undefined && (
        <MilestoneStep
          key={`${current.id}:${at.step}`}
          milestone={current}
          step={at.step}
          name={nameOf(current.player_ids[at.step])}
          scale={scale}
          skills={skills}
          latest={summary.players.find((x) => x.player_id === current.player_ids[at.step])?.latest ?? {}}
          busy={busy}
          onBack={() => setAt(at.step > 0 ? { ...at, step: at.step - 1 } : { view: 'read', id: current.id })}
          onStop={() => setAt({ view: 'read', id: current.id })}
          next={async (b) => {
            const playerId = current.player_ids[at.step];
            // Skipping a player who has nothing written leaves nothing to save.
            if (b && !(await act(() => api.saveMilestonePlayer(team.id, current.id, playerId, b)))) return;
            setAt(at.step + 1 < current.player_ids.length ? { ...at, step: at.step + 1 } : { view: 'read', id: current.id });
          }}
        />
      )}
      {at.view === 'read' && current && (
        <div className="pp-ms">
          <p className="pp-ms-meta muted small">
            {fmtDateShort(current.date)}
            {current.by && ` · ${current.by}`} · {done(current)} of {current.player_ids.length} player{current.player_ids.length === 1 ? '' : 's'} done
          </p>
          {current.note && <p className="pp-ms-note">{current.note}</p>}
          <ul className="pp-note-list pp-history pp-ms-players">
            {current.player_ids.map((id, i) => {
              const c = current.entries[id];
              return (
                <li key={id}>
                  <span className="pp-note-when">
                    <strong>{nameOf(id)}</strong>
                    {!c && <span className="muted small"> · Not done yet</span>}
                    <span className="pp-history-acts">
                      <button type="button" className="btn small" onClick={() => setAt({ view: 'rate', id: current.id, step: i })}>
                        {c ? 'Edit' : 'Do now'}
                      </button>
                    </span>
                  </span>
                  {c && Object.keys(c.ratings).length > 0 && (
                    <span className="chips pp-history-levels">
                      {skills
                        .filter((sk) => c.ratings[sk.id])
                        .map((sk) => (
                          <span key={sk.id} className="chip">
                            {sk.name}: <strong>{levelText(scale, { level: c.ratings[sk.id], top: c.top })}</strong>
                          </span>
                        ))}
                    </span>
                  )}
                  {c && c.note && <NoteBody c={c} />}
                </li>
              );
            })}
          </ul>
          <div className="modal-actions">
            <button type="button" className="btn danger pp-del" disabled={busy} onClick={() => remove(current)}>
              Delete
            </button>
            <button type="button" className="btn" onClick={() => setAt({ view: 'setup', id: current.id })}>
              Edit details
            </button>
            <button type="button" className="btn" onClick={() => setAt({ view: 'list' })}>
              All reports
            </button>
            {done(current) < current.player_ids.length ? (
              <button type="button" className="btn primary" onClick={() => setAt({ view: 'rate', id: current.id, step: firstOpen(current) })}>
                Continue
              </button>
            ) : (
              <button type="button" className="btn primary" onClick={onClose}>
                Done
              </button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

/** Setting a milestone report up: its name, its day, a note on the whole of it, and the players it is for. */
function MilestoneSetup({ was, players, busy, onCancel, save }: { was?: Milestone; players: Player[]; busy: boolean; onCancel: () => void; save: (b: { name: string; note: string; date: string; player_ids: number[] }) => void }) {
  const [name, setName] = useState(was?.name ?? '');
  const [date, setDate] = useState(was?.date ?? todayISO());
  const [note, setNote] = useState(was?.note ?? '');
  const [picked, setPicked] = useState<number[]>(was?.player_ids ?? players.map((p) => p.id));
  // A player with something written already stays in the report.
  const locked = (id: number) => !!was?.entries[id];
  const all = picked.length === players.length;
  return (
    <form
      className="fields stack pp-ms"
      onSubmit={(e) => {
        e.preventDefault();
        // Kept in the roster's order, which is the order they are gone through in.
        save({ name: name.trim(), note: note.trim(), date, player_ids: players.filter((p) => picked.includes(p.id)).map((p) => p.id) });
      }}
    >
      <Field label="Name">
        <input className="input" maxLength={120} required autoFocus={!was} placeholder="e.g., Post-tournament" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Date">
        <input className="input" type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field label="Notes on the milestone (optional)">
        <textarea className="input" rows={3} maxLength={4000} placeholder="What this report is about, for the team as a whole" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div className="field">
        <span className="field-label pp-ms-pick-head">
          Players ({picked.length} of {players.length})
          <button type="button" className="link small" onClick={() => setPicked(all ? players.filter((p) => locked(p.id)).map((p) => p.id) : players.map((p) => p.id))}>
            {all ? 'Clear' : 'Select all'}
          </button>
        </span>
        <div className="pp-ms-pick" role="group" aria-label="Players in this report">
          {players.map((p) => {
            const on = picked.includes(p.id);
            return (
              <button key={p.id} type="button" className={`chip toggle ${on ? 'on' : ''}`} aria-pressed={on} disabled={locked(p.id)} title={locked(p.id) ? 'Already has a note or ratings in this report' : undefined} onClick={() => setPicked(on ? picked.filter((id) => id !== p.id) : [...picked, p.id])}>
                {p.number.trim() && <span className="muted">#{p.number.trim()} </span>}
                {p.name}
              </button>
            );
          })}
        </div>
      </div>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button className="btn primary" disabled={busy || !name.trim() || picked.length === 0}>
          {was ? 'Save' : `Start with ${nameOrCount(players, picked)}`}
        </button>
      </div>
    </form>
  );
}
const nameOrCount = (players: Player[], picked: number[]) => (picked.length === 1 ? (players.find((p) => p.id === picked[0])?.name ?? '1 player') : `${picked.length} players`);

/** One player's turn in a milestone report: a note if there is one to write, and their ratings. */
function MilestoneStep({ milestone, step, name, scale, skills, latest, busy, onBack, onStop, next }: { milestone: Milestone; step: number; name: string; scale: SkillScale; skills: TeamSkill[]; /** The level each skill was last given. */ latest: Record<string, SkillLevel>; busy: boolean; onBack: () => void; /** Leaves the players for later. */ onStop: () => void; /** Saves what was written and goes on. With nothing, goes on without saving. */ next: (b: { note: string; note_html: string; ratings: Record<string, number> } | null) => void }) {
  const playerId = milestone.player_ids[step];
  const was = milestone.entries[playerId];
  const [html, setHtml] = useState(was ? noteHtml(was) : '');
  const note = html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').trim();
  // Ratings given on a scale with a different number of levels cannot be carried onto this one.
  const [ratings, setRatings] = useState<Record<string, number>>(was && was.top === levels(scale) ? was.ratings : {});
  const total = milestone.player_ids.length;
  const last = step + 1 === total;
  const empty = !note && Object.keys(ratings).length === 0;
  // Their own entry in this report is not "the last time".
  const previous = was ? {} : latest;
  return (
    <form
      className="fields stack pp-ms"
      onSubmit={(e) => {
        e.preventDefault();
        // Emptied out, a part that was written before is taken away. Never written, there is nothing to send.
        next(empty && !was ? null : { note, note_html: note ? html : '', ratings });
      }}
    >
      <div className="pp-ms-step">
        <span className="pp-av" aria-hidden="true">
          {initials(name)}
        </span>
        <span className="pp-ms-step-who">
          <strong>{name}</strong>
          <span className="muted small">
            Player {step + 1} of {total}
          </span>
        </span>
        <span className="pp-ms-bar" role="img" aria-label={`Player ${step + 1} of ${total}`}>
          <i style={{ width: `${((step + 1) / total) * 100}%` }} />
        </span>
      </div>
      <div className="field pp-rate-field">
        <span className="field-label">Skills (rate any, all or none)</span>
        <RateRows scale={scale} skills={skills} ratings={ratings} onChange={setRatings} previous={previous} />
      </div>
      <div className="field pp-note-write short">
        <span className="field-label">Note (optional)</span>
        <RichText ariaLabel={`Note for ${name}`} value={html} onChange={setHtml} />
      </div>
      <div className="modal-actions">
        <button type="button" className="btn pp-del" onClick={onStop}>
          Finish later
        </button>
        <button type="button" className="btn" disabled={busy} onClick={onBack}>
          Back
        </button>
        <button className="btn primary" disabled={busy}>
          {empty && !was ? (last ? 'Skip and finish' : 'Skip') : last ? 'Save and finish' : 'Save and next'}
        </button>
      </div>
    </form>
  );
}
