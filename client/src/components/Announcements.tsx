// A team's announcements, for its coaches: the window one is written or changed in, and the feed they are read in.
// An announcement goes out now, is kept as a draft, or is set to go out later by itself.
import { useState, type FormEvent, type ReactNode } from 'react';
import { api, type Audience, type FamilySettings, type PostReaction, type TeamPost } from '../api';
import { Modal } from './bits';
import { confirmDialog } from './dialogs';
import { LinkedText } from './Mentions';
import { PictureDrop, PostPictures, uploadPictures } from './PostPictures';
import { PostReactions, reactionCount } from './PostReactions';

const HEADLINE_MAX = 120;
const MESSAGE_MAX = 4000;

/** Who an announcement goes out to unless the coach says otherwise. */
export const DEFAULT_AUDIENCE: Audience[] = ['coach', 'parent'];
const AUDIENCE_WORDS: [Audience, string][] = [
  ['coach', 'Coaches'],
  ['parent', 'Parents'],
  ['family', 'Family'],
  ['friend', 'Friends'],
];
export const audienceWords = (to: Audience[]) =>
  AUDIENCE_WORDS.filter(([id]) => to.includes(id))
    .map(([, word]) => word.toLowerCase())
    .join(', ');
/** The groups an announcement goes out to, each one pressed in or out. */
export function AudiencePick({ value, onChange }: { value: Audience[]; onChange: (to: Audience[]) => void }) {
  return (
    <div className="aud-pick" role="group" aria-label="Who it goes out to">
      {AUDIENCE_WORDS.map(([id, word]) => {
        const on = value.includes(id);
        return (
          <button key={id} type="button" className={`chip toggle ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => onChange(on ? value.filter((v) => v !== id) : [...value, id])}>
            {word}
          </button>
        );
      })}
    </div>
  );
}

/** Asks before an announcement is taken down. One that went out is taken out of everyone's Messages too. */
export const confirmRemove = (p: TeamPost) =>
  p.status
    ? confirmDialog({ title: p.status === 'draft' ? 'Delete this draft?' : 'Delete this scheduled announcement?', body: `${p.title ? `"${p.title}" is` : 'It is'} deleted. It was never sent to anyone.`, confirmLabel: 'Delete', danger: true })
    : confirmDialog({ title: 'Remove this announcement?', body: `${p.title ? `"${p.title}" is` : 'It is'} taken off the team's page and out of the Messages of everyone it was sent to. An email that already went out cannot be taken back.`, confirmLabel: 'Remove', danger: true });

const Icon = ({ d, size = 18 }: { d: string; size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
const ICON = {
  write: 'M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M17.500 3.500a2.100 2.100 0 0 1 3 3L12 15l-4 1 1-4 8.500-8.500Z',
  send: 'M4 12 20 4l-6 16-3-7-7-1Z',
  draft: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Zm0 0v5h5M9 13h6M9 17h4',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-14v5l3 2',
  pencil: 'M4.500 19.500l.9-4L16.200 4.700a1.800 1.800 0 0 1 2.600 0l.5.5a1.800 1.800 0 0 1 0 2.600L8.500 18.600ZM14.500 6.500l3 3',
  trash: 'M4.500 7h15M9.500 7V4.800h5V7M6.500 7l.8 12a1.500 1.500 0 0 0 1.500 1.400h6.400a1.500 1.500 0 0 0 1.500-1.400l.8-12M10 11v5.500M14 11v5.500',
  picture: 'M5 4.500h14A1.500 1.500 0 0 1 20.500 6v12a1.500 1.500 0 0 1-1.500 1.500H5A1.500 1.500 0 0 1 3.500 18V6A1.500 1.500 0 0 1 5 4.500ZM3.500 16l4.500-4.500 4 4 3-3 5.500 5.500M15.500 9h.01',
};

const two = (n: number) => String(n).padStart(2, '0');
/** A moment as the date-and-time box wants it, in the reader's own time. */
const boxTime = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
/** Tomorrow morning at nine: where "send later" starts. */
const tomorrowMorning = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return boxTime(d);
};
const moment = (at: string) => new Date(at.includes('T') ? at : `${at.replace(' ', 'T')}Z`);
const fullWhen = (at: string) => {
  const d = moment(at);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};

/**
 * The window an announcement is written in, or changed in. A new one, a draft or a scheduled one
 * can be sent now, kept as a draft, or given a time to go out. One that has already gone out has
 * its words and pictures changed, and everyone it went to can be told again.
 */
export function AnnouncementModal({ teamId, post, onClose, onSaved }: { teamId: number; post?: TeamPost; onClose: () => void; onSaved: (data: FamilySettings, did: string) => void }) {
  const sent = !!post && !post.status;
  const [title, setTitle] = useState(post?.title ?? '');
  const [body, setBody] = useState(post?.body ?? '');
  const [to, setTo] = useState<Audience[]>(post ? (post.audience ?? []) : DEFAULT_AUDIENCE);
  const [kept, setKept] = useState<number[]>(post?.images ?? []);
  const [files, setFiles] = useState<File[]>([]);
  const [later, setLater] = useState(post?.status === 'scheduled');
  const [when, setWhen] = useState(post?.status === 'scheduled' && post.send_at ? boxTime(new Date(post.send_at)) : tomorrowMorning());
  const [notify, setNotify] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const at = later ? new Date(when) : null;
  const timeOk = !later || (!!at && !Number.isNaN(at.getTime()) && at.getTime() > Date.now());
  const same = sent && title.trim() === post!.title && body.trim() === post!.body && files.length === 0 && kept.length === (post!.images ?? []).length;
  const canSend = !!body.trim() && (sent ? !same || notify : to.length > 0 && timeOk);
  const canDraft = !!(body.trim() || title.trim());

  const save = async (how: 'send' | 'draft') => {
    if (busy || (how === 'send' ? !canSend : !canDraft)) return;
    setBusy(how);
    setError('');
    try {
      const images = [...kept, ...(await uploadPictures(files))];
      const words = { title: title.trim(), body: body.trim(), images };
      const status = how === 'draft' ? 'draft' : later ? 'scheduled' : undefined;
      const send_at = status === 'scheduled' ? at!.toISOString() : undefined;
      const data = sent
        ? await api.editTeamFamilyPost(teamId, post!.id, { ...words, notify })
        : post
          ? await api.editTeamFamilyPost(teamId, post.id, { ...words, to, status: status ?? 'sent', send_at })
          : await api.teamFamilyPost(teamId, { kind: 'news', ...words, to, status, send_at });
      onSaved(data, sent ? (notify ? 'Saved, and everyone was notified again.' : 'Saved.') : how === 'draft' ? 'Draft saved.' : later ? `Scheduled for ${fullWhen(send_at!)}.` : 'Sent.');
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy('');
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save('send');
  };

  return (
    <Modal
      title={
        <span className="an-modal-title">
          <Icon d={ICON.write} size={22} />
          {sent ? 'Edit announcement' : post ? (post.status === 'draft' ? 'Edit draft' : 'Edit scheduled announcement') : 'New announcement'}
        </span>
      }
      label={sent || post ? 'Edit announcement' : 'New announcement'}
      onClose={onClose}
    >
      <form className="an-form" onSubmit={submit}>
        <label className="an-field">
          <span className="an-label">Headline</span>
          <span className="an-counted">
            <input className="input" maxLength={HEADLINE_MAX} placeholder="e.g., Tournament schedule update" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={!post} />
            <small className="muted">
              {title.length} / {HEADLINE_MAX}
            </small>
          </span>
        </label>
        <label className="an-field">
          <span className="an-label">
            Message <i aria-hidden="true">*</i>
          </span>
          <textarea className="input" rows={5} maxLength={MESSAGE_MAX} required placeholder="Write your announcement to the team, parents, and other selected groups…" value={body} onChange={(e) => setBody(e.target.value)} />
          <small className="muted an-count">
            {body.length.toLocaleString()} / {MESSAGE_MAX.toLocaleString()}
          </small>
        </label>
        <div className="an-field">
          <span className="an-label">
            Audience {!sent && <i aria-hidden="true">*</i>}
          </span>
          {sent ? <p className="muted small an-fixed">Sent to {post!.audience?.length ? audienceWords(post!.audience) : 'everyone on the team'}. Who it went to cannot be changed now.</p> : <AudiencePick value={to} onChange={setTo} />}
        </div>
        <div className="an-field">
          <span className="an-label">Attachments</span>
          <PictureDrop files={files} onChange={setFiles} kept={kept} onKept={setKept} postId={post?.id} disabled={!!busy} />
        </div>
        {sent ? (
          <div className="an-field">
            <span className="an-label">Notification</span>
            <label className="an-switch">
              <input type="checkbox" role="switch" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
              <span className="an-switch-track" aria-hidden="true" />
              <span>
                <strong>Notify everyone again</strong>
                <small className="muted">Sends the notification again and marks it unread for them.</small>
              </span>
            </label>
          </div>
        ) : (
          <div className="an-field">
            <span className="an-label">Schedule</span>
            <label className="an-switch">
              <input type="checkbox" role="switch" checked={later} onChange={(e) => setLater(e.target.checked)} />
              <span className="an-switch-track" aria-hidden="true" />
              <span>
                <strong>Schedule for later</strong>
                <small className="muted">Send at a specific date and time.</small>
              </span>
            </label>
            {later && (
              <div className="an-when">
                <input className="input" type="datetime-local" aria-label="When it is sent" value={when} min={boxTime(new Date())} onChange={(e) => setWhen(e.target.value)} />
                {!timeOk && <span className="error small">Choose a time that is still to come.</span>}
              </div>
            )}
          </div>
        )}
        {error && <p className="error small">{error}</p>}
        <div className="an-actions">
          {sent ? (
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
          ) : (
            <button type="button" className="btn" disabled={!!busy || !canDraft} onClick={() => save('draft')}>
              <Icon d={ICON.draft} />
              {busy === 'draft' ? 'Saving…' : 'Save draft'}
            </button>
          )}
          <button className="btn primary" disabled={!!busy || !canSend}>
            <Icon d={sent ? ICON.write : later ? ICON.clock : ICON.send} />
            {busy === 'send' ? 'Working…' : sent ? (notify ? (same ? 'Notify again' : 'Save and notify') : 'Save changes') : later ? 'Schedule announcement' : 'Send announcement'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';
/** How long ago something went out, in a few words: "2h ago", "Tue", "Dec 4". */
function ago(at: string) {
  const d = moment(at);
  if (Number.isNaN(d.getTime())) return '';
  const mins = Math.round((Date.now() - d.getTime()) / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  if (mins < 24 * 60) return `${Math.round(mins / 60)}h ago`;
  if (mins < 6 * 24 * 60) return d.toLocaleDateString(undefined, { weekday: 'short' });
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** One announcement in full, with its pictures, who it went to and the emoji on it. */
function AnnouncementView({ post: p, reactions, onReact, onEdit, onRemove, onClose }: { post: TeamPost; reactions: PostReaction[] | undefined; onReact: (now: PostReaction[]) => void; onEdit: () => void; onRemove: () => void; onClose: () => void }) {
  return (
    <Modal title={p.title || 'Announcement'} onClose={onClose}>
      <div className="an-view">
        <header>
          <span className="an-avatar" aria-hidden="true">
            {initials(p.author)}
          </span>
          <span className="an-who">
            <strong>{p.author}</strong>
            <small className="muted">
              {fullWhen(p.at)}
              {p.edited && ' · edited'}
            </small>
          </span>
        </header>
        {p.body && (
          <p className="an-body">
            <LinkedText text={p.body} />
          </p>
        )}
        <PostPictures postId={p.id} images={p.images} />
        <PostReactions postId={p.id} reactions={reactions} onChange={onReact} />
        <footer>
          {!!p.audience?.length && (
            <span className="an-sent">
              <span className="an-to">Sent to</span>
              {AUDIENCE_WORDS.filter(([id]) => p.audience!.includes(id)).map(([id, word]) => (
                <span key={id} className="an-chip">
                  {word}
                </span>
              ))}
            </span>
          )}
          <span className="an-view-acts">
            <button type="button" className="btn small" onClick={onEdit}>
              <Icon d={ICON.pencil} size={16} />
              Edit
            </button>
            <button type="button" className="btn small danger" onClick={onRemove}>
              <Icon d={ICON.trash} size={16} />
              Remove
            </button>
          </span>
        </footer>
      </div>
    </Modal>
  );
}

/**
 * A team's announcements as a feed, newest first, with what is still to go out on top. Each shows
 * as a short preview: pressing it opens the whole announcement (or, for one not sent yet, the window
 * it is written in). The button for writing one sits beside whatever heads the feed (`children`).
 * `limit` shows only so many.
 */
export function AnnouncementFeed({ teamId, posts, onData, limit, children, more }: { teamId: number; posts: TeamPost[] | null; onData: (data: FamilySettings) => void; limit?: number; /** What heads the feed, beside the button. */ children?: ReactNode; /** Shown under a feed cut short by `limit`. */ more?: ReactNode }) {
  const [writing, setWriting] = useState(false);
  const [editing, setEditing] = useState<TeamPost | null>(null);
  const [viewing, setViewing] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [did, setDid] = useState('');
  /** The emoji on each one as they stand after a press here, until the feed is next loaded. */
  const [reacted, setReacted] = useState<Record<number, PostReaction[]>>({});
  const reactionsOf = (p: TeamPost) => reacted[p.id] ?? p.reactions ?? [];
  // What has not gone out yet comes first: the scheduled ones by when they go, then the drafts.
  const rank = (p: TeamPost) => (p.status === 'scheduled' ? 0 : p.status === 'draft' ? 1 : 2);
  const sorted = [...(posts ?? [])].sort((a, b) => rank(a) - rank(b) || (a.status === 'scheduled' ? (a.send_at ?? '').localeCompare(b.send_at ?? '') : 0));
  const shown = limit ? sorted.slice(0, limit) : sorted;
  const seen = sorted.find((p) => p.id === viewing);
  const saved = (data: FamilySettings, what: string) => {
    onData(data);
    setDid(what);
    window.setTimeout(() => setDid(''), 5000);
  };
  const remove = async (p: TeamPost) => {
    if (!(await confirmRemove(p))) return;
    setBusy(true);
    try {
      onData(await api.deleteTeamFamilyPost(teamId, p.id));
      setViewing(0);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  /** A sent one opens to be read. One not sent yet opens to be written. */
  const openPost = (p: TeamPost) => (p.status ? setEditing(p) : setViewing(p.id));
  return (
    <div className="an-feed">
      <div className="an-bar card-head">
        <div className="an-bar-head">{children}</div>
        {did && (
          <span className="muted small" role="status">
            {did}
          </span>
        )}
        <button type="button" className="btn primary an-new" onClick={() => setWriting(true)}>
          <Icon d={ICON.write} />
          New announcement
        </button>
      </div>
      {error && <p className="error small">{error}</p>}
      {posts === null && !error && <p className="muted small">Loading…</p>}
      {posts?.length === 0 && (
        <div className="an-empty">
          <strong>Nothing announced yet</strong>
          <span className="muted small">An announcement is a message to the team. It lands in each person's Messages and shows on the team's page.</span>
        </div>
      )}
      <div className="an-list">
        {shown.map((p) => {
          const marks = reactionsOf(p);
          const pictures = p.images?.length ?? 0;
          return (
            <article
              key={p.id}
              className={`an-post ${p.status || 'sent'}`}
              data-post={p.id}
              role="button"
              tabIndex={0}
              aria-label={`${p.title || 'Announcement'} from ${p.author}. ${p.status ? 'Open to edit' : 'Open to read'}`}
              onClick={() => openPost(p)}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
                e.preventDefault();
                openPost(p);
              }}
            >
              <header>
                <span className="an-avatar" aria-hidden="true">
                  {initials(p.author)}
                </span>
                <span className="an-who">
                  <strong>{p.author}</strong>
                  <small className="muted" title={p.status ? undefined : fullWhen(p.at)}>
                    {p.status === 'scheduled' ? `Sends ${fullWhen(p.send_at ?? '')}` : p.status === 'draft' ? 'Not sent' : `${ago(p.at)}${p.edited ? ' · edited' : ''}`}
                  </small>
                </span>
                {p.status === 'scheduled' && (
                  <span className="an-pill sched">
                    <Icon d={ICON.clock} size={14} />
                    Scheduled
                  </span>
                )}
                {p.status === 'draft' && (
                  <span className="an-pill draft">
                    <Icon d={ICON.draft} size={14} />
                    Draft
                  </span>
                )}
                {(pictures > 0 || marks.length > 0) && (
                  <span className="an-marks">
                    {pictures > 0 && (
                      <span className="an-mark" title={`${pictures} picture${pictures === 1 ? '' : 's'}`}>
                        <Icon d={ICON.picture} size={15} />
                        {pictures}
                      </span>
                    )}
                    {marks.slice(0, 3).map((r) => (
                      <span key={r.emoji} className="an-mark">
                        <span aria-hidden="true">{r.emoji}</span>
                        {reactionCount(r)}
                      </span>
                    ))}
                  </span>
                )}
                <span className="an-acts" onClick={(e) => e.stopPropagation()}>
                  <button type="button" className="an-act" disabled={busy} aria-label="Edit" title="Edit" onClick={() => setEditing(p)}>
                    <Icon d={ICON.pencil} size={17} />
                  </button>
                  <button type="button" className="an-act danger" disabled={busy} aria-label={p.status ? 'Delete' : 'Remove'} title={p.status ? 'Delete' : 'Remove'} onClick={() => remove(p)}>
                    <Icon d={ICON.trash} size={17} />
                  </button>
                </span>
              </header>
              {p.title && <h3>{p.title}</h3>}
              {p.body && <p className={`an-body clamp ${p.title ? '' : 'alone'}`}>{p.body}</p>}
            </article>
          );
        })}
      </div>
      {limit && sorted.length > limit ? more : null}
      {writing && <AnnouncementModal teamId={teamId} onClose={() => setWriting(false)} onSaved={saved} />}
      {editing && <AnnouncementModal teamId={teamId} post={editing} onClose={() => setEditing(null)} onSaved={saved} />}
      {seen && !editing && (
        <AnnouncementView
          post={seen}
          reactions={reactionsOf(seen)}
          onReact={(now) => setReacted((was) => ({ ...was, [seen.id]: now }))}
          onEdit={() => {
            setViewing(0);
            setEditing(seen);
          }}
          onRemove={() => remove(seen)}
          onClose={() => setViewing(0)}
        />
      )}
    </div>
  );
}
