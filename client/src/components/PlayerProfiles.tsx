// The roster, with a profile for each player beside it.
//
// The list down the left is the roster: name, number, position, grade and the latest word on
// each player. Pressing a player opens their profile: the coaches' notes over the season, how they
// are rated in the team's skills and how that has moved, and the videos they are tagged in.
// Nothing here is in "sessions". A note or a set of ratings is added whenever it makes sense.
// All of it is for coaches. A tagged video reaches a player's family only when it is switched on.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api, type Checkin, type CheckinDraft, type FilmClip, type PlayerProfile, type ProfileSummary, type SkillLevel, type SkillScale, type TaggedVideo, type TeamSkill } from '../api';
import type { Player, Team } from '../types';
import { clean, fmtDateShort, todayISO } from '../util';
import { Field, Modal, MoreMenu } from './bits';
import { confirmDialog } from './dialogs';
import { ResourcePicker } from './ResourcePicker';
import RichText from './RichText';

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

export default function RosterProfiles({ team, players, canEdit, canSee, onSave, onAdd, onDelete, below }: { /** What goes under the roster: bringing one in from a file. */ below?: ReactNode; team: Team; players: Player[]; /** May change the roster, and so the profiles. */ canEdit: boolean; /** May see what coaches write about players. */ canSee: boolean; onSave: (p: Player) => void; /** Adds a player by name. */ onAdd: (name: string) => void; onDelete: (p: Player) => void }) {
  const [summary, setSummary] = useState<ProfileSummary | null>(null);
  const [error, setError] = useState('');
  const [newName, setNewName] = useState('');
  const sorted = useMemo(() => [...players].sort(byNumber), [players]);
  // On a wide screen the first player is open from the start. On a narrow one the list comes first.
  const [openId, setOpenId] = useState<number | null>(() => (wide() ? (sorted[0]?.id ?? null) : null));
  const open = sorted.find((p) => p.id === openId) ?? null;
  const [settings, setSettings] = useState(false);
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
          {canSee && canEdit && summary && (
            <div className="pp-side-bar">
              <button type="button" className="btn small" title="What the team's players are rated on, and the scale" onClick={() => setSettings(true)}>
                Skills and scale
              </button>
            </div>
          )}
        <ProfilePanel
          team={team}
          player={open}
          summary={summary}
          canEdit={canEdit}
          canSee={canSee}
          onClose={() => setOpenId(null)}
          onChanged={loadSummary}
        />
        </div>
      )}
      {editing && <EditPlayer player={editing} canSee={canSee} onClose={() => setEditing(null)} save={(p) => (onSave(p), setEditing(null))} />}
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

function ProfilePanel({ team, player, summary, canEdit, canSee, onClose, onChanged }: { team: Team; player: Player; summary: ProfileSummary | null; canEdit: boolean; canSee: boolean; onClose: () => void; onChanged: () => void }) {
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
  const [progress, setProgress] = useState<number | null>(null);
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
  }, [team.id, player.id, canSee]);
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
  const upload = async (f?: File) => {
    if (fileInput.current) fileInput.current.value = '';
    if (!f) return;
    if (f.size > MAX_VIDEO_MB * 1024 * 1024) return setError(`That video is ${Math.round(f.size / 1024 / 1024)} MB. Use one under ${MAX_VIDEO_MB} MB.`);
    setProgress(0);
    try {
      const { id } = await api.uploadVideo(f, setProgress);
      // It is kept with the team's resources, and tagged from there.
      await api.addResource({ kind: 'video', title: `${player.name}: ${f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim()}`, file_id: id, team_id: team.id });
      await act(() => api.tagVideo(team.id, player.id, { kind: 'resource', ref: `file:${id}` }));
    } catch (e) {
      setError((e as Error).message);
    }
    setProgress(null);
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
                  {progress !== null ? (
                    <span className="muted small">Uploading {Math.round(progress * 100)}%</span>
                  ) : (
                    <button type="button" className="btn small" onClick={() => setTagging('pick')}>
                      + Tag a video
                    </button>
                  )}
                </span>
              )}
            </h4>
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
  const top = levels(scale);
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
          <div className="pp-rate">
            {skills.map((s) => (
              <div key={s.id} className="pp-rate-row">
                <span className="pp-rate-name">
                  {s.name}
                  {previous[s.id] && (
                    <span className="muted small">
                      Last: {levelText(scale, previous[s.id]!)} · {fmtDateShort(previous[s.id]!.date)}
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
                      // Pressing the chosen level again takes the rating away.
                      onClick={() => setRatings((r) => (r[s.id] === l ? Object.fromEntries(Object.entries(r).filter(([k]) => k !== String(s.id))) : { ...r, [s.id]: l }))}
                    >
                      {scale.kind === 'words' ? scale.words[l - 1] : l}
                    </button>
                  ))}
                </span>
              </div>
            ))}
          </div>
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
