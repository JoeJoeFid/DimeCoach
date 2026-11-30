// Coaches talking about one practice: the team's owner and everyone the team is shared with.
// Messages can be replied to, and replies replied to. A new one shows up in each coach's Messages.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type PlanCollaborator, type PlanPost } from '../api';
import { useApp } from '../App';
import { confirmDialog } from './dialogs';
import { EditBox, EditedMark, MentionArea, MentionText, useFocusPost } from './Mentions';

const stamp = (at: string) => new Date(at.includes('T') ? at : `${at.replace(' ', 'T')}Z`).getTime();
function ago(at: string) {
  const secs = Math.max(0, (Date.now() - stamp(at)) / 1000);
  if (secs < 90) return 'just now';
  if (secs < 3600) return `${Math.round(secs / 60)} min ago`;
  if (secs < 86400) return `${Math.round(secs / 3600)} h ago`;
  const days = Math.round(secs / 86400);
  if (days < 14) return `${days} day${days === 1 ? '' : 's'} ago`;
  return new Date(stamp(at)).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
function Avatar({ name }: { name: string }) {
  let n = 0;
  for (const ch of name) n = (n * 31 + ch.charCodeAt(0)) % 360;
  return (
    <span className="cm-avatar" style={{ '--hue': n } as React.CSSProperties} aria-hidden="true">
      {(name.trim()[0] || '?').toUpperCase()}
    </span>
  );
}
const count = (list: PlanPost[]): number => list.reduce((n, p) => n + 1 + count(p.replies), 0);
/** Replies step in under what they answer this many times. Deeper ones line up, so words keep their room in a narrow column. */
const MAX_INDENT = 2;

/** A box to write in. Ctrl+Enter sends. */
function Write({ placeholder, autoFocus, people, onSend, onCancel }: { placeholder: string; autoFocus?: boolean; /** Who can be named with "@". */ people: string[]; onSend: (text: string) => Promise<boolean>; onCancel?: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    if (await onSend(text.trim())) setText('');
    setBusy(false);
  };
  return (
    <div className="pd-write">
      <MentionArea
        people={people}
        className="input"
        rows={2}
        maxLength={4000}
        autoFocus={autoFocus}
        aria-label={placeholder}
        placeholder={placeholder}
        value={text}
        onChange={setText}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send();
          if (e.key === 'Escape' && onCancel) onCancel();
        }}
      />
      <span className="pd-write-actions">
        {onCancel && (
          <button type="button" className="btn small" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button type="button" className="btn small primary" disabled={!text.trim() || busy} onClick={send}>
          {onCancel ? 'Reply' : 'Post'}
        </button>
      </span>
    </div>
  );
}

function Node({
  p,
  depth,
  names,
  me,
  onReply,
  onEdit,
  onDelete,
}: {
  p: PlanPost;
  depth: number;
  /** Everyone on the plan, and the reader's own name. */
  names: string[];
  me: string;
  onReply: (parent: number, text: string) => Promise<boolean>;
  onEdit: (p: PlanPost, text: string) => Promise<boolean>;
  onDelete: (p: PlanPost) => void;
}) {
  const [writing, setWriting] = useState(false);
  const [editing, setEditing] = useState(false);
  return (
    <li className="cm-reply pd-post" data-post={p.id}>
      <Avatar name={p.by} />
      <div className="cm-reply-main">
        <div className="cm-post-head">
          <strong>{p.mine ? 'You' : p.by}</strong>
          <span className="muted small">
            {ago(p.created_at)}
            <EditedMark at={p.edited_at} />
          </span>
        </div>
        {editing ? (
          <EditBox
            initial={p.body}
            people={names.filter((n) => n !== me)}
            onCancel={() => setEditing(false)}
            onSave={async (text) => {
              const ok = await onEdit(p, text);
              if (ok) setEditing(false);
              return ok;
            }}
          />
        ) : (
          <p className="message-body">
            <MentionText text={p.body} people={names} me={me} />
          </p>
        )}
        <div className="cm-thread-bar">
          <button type="button" className="cm-reply-btn" onClick={() => setWriting(!writing)} aria-expanded={writing}>
            Reply
          </button>
          {p.mine && !editing && (
            <button type="button" className="pd-icon" aria-label="Edit your message" title="Edit" onClick={() => setEditing(true)}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.800" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 20l1-4.500L16.500 4l3.500 3.500L8.500 19zM14.500 6l3.500 3.500" />
              </svg>
            </button>
          )}
          {p.can_delete && (
            <button type="button" className="pd-icon danger" aria-label={`Delete ${p.mine ? 'your message' : `the message from ${p.by}`}`} title="Delete" onClick={() => onDelete(p)}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.800" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4.500 7h15M9.500 7V4.500h5V7M6.500 7l1 12.500h9l1-12.500M10 11v5M14 11v5" />
              </svg>
            </button>
          )}
        </div>
        {writing && (
          <Write
            placeholder="Write a reply…"
            autoFocus
            people={names.filter((n) => n !== me)}
            onCancel={() => setWriting(false)}
            onSend={async (text) => {
              const ok = await onReply(p.id, text);
              if (ok) setWriting(false);
              return ok;
            }}
          />
        )}
        {p.replies.length > 0 && (
          <ul className={`cm-replies ${depth >= MAX_INDENT ? 'level' : ''}`}>
            {p.replies.map((r) => (
              <Node key={r.id} p={r} depth={depth + 1} names={names} me={me} onReply={onReply} onEdit={onEdit} onDelete={onDelete} />
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}

/** Who can work on this plan with you: the team's owner and the people the team is shared with. */
export function PlanCollaborators({ planId }: { planId: number }) {
  const app = useApp();
  const [people, setPeople] = useState<PlanCollaborator[] | null>(null);
  useEffect(() => {
    setPeople(null);
    api.planCollaborators(planId).then(setPeople, () => setPeople([]));
  }, [planId]);
  // The owner, or a helper who manages the team, decides who is on it.
  const manages = !app.access || app.can('manage');
  return (
    <section className="plan-collab" aria-label="Collaborators">
      <div className="plan-collab-head">
        <h2>
          Collaborators {people && people.length > 0 && <span className="muted">({people.length})</span>}
        </h2>
        {manages && (
          <Link className="link small" to="/teams?tab=people">
            {people && people.length > 1 ? 'Manage' : 'Add a coach'}
          </Link>
        )}
      </div>
      {people === null ? (
        <p className="muted small">Loading…</p>
      ) : (
        <ul>
          {people.map((p) => (
            <li key={p.id}>
              <Avatar name={p.name} />
              <span className="plan-collab-name">
                <strong>{p.you ? 'You' : p.name}</strong>
                <span className="muted small">{p.role}</span>
              </span>
              <span className={`plan-collab-can ${p.can_edit ? 'edit' : ''}`} title={p.can_edit ? 'Can change this plan and take part in the discussion' : 'Can read this plan and take part in the discussion'}>
                {p.can_edit ? 'Can edit' : 'Can comment'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function PlanDiscussion({ planId, what }: { planId: number; /** "practice" or "homework sheet". */ what: string }) {
  const me = useApp().user.name;
  const [posts, setPosts] = useState<PlanPost[] | null>(null);
  const [error, setError] = useState('');
  useFocusPost(posts !== null);
  // Everyone on the plan, so they can be named with "@".
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    api.planCollaborators(planId).then((list) => setNames(list.map((p) => p.name)), () => {});
  }, [planId]);
  const load = useCallback(() => api.planPosts(planId).then(setPosts, (e) => setError((e as Error).message)), [planId]);
  useEffect(() => {
    setPosts(null);
    load();
    // Another coach writing shows up at once.
    window.addEventListener('dime:news', load);
    return () => window.removeEventListener('dime:news', load);
  }, [load]);
  const send = async (text: string, parent?: number) => {
    try {
      setPosts(await api.postToPlan(planId, text, parent));
      setError('');
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };
  const edit = async (p: PlanPost, text: string) => {
    try {
      setPosts(await api.editPlanPost(planId, p.id, text));
      setError('');
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };
  const remove = async (p: PlanPost) => {
    const n = count(p.replies);
    if (!(await confirmDialog({ title: 'Delete this message?', body: n ? `It is removed for everyone, along with the ${n === 1 ? 'reply' : `${n} replies`} to it.` : 'It is removed for everyone.', confirmLabel: 'Delete', danger: true }))) return;
    api.deletePlanPost(planId, p.id).then(setPosts, (e) => setError((e as Error).message));
  };
  const total = count(posts || []);
  return (
    <section className="plan-discussion" aria-label="Discussion">
      <h2>
        Discussion {total > 0 && <span className="muted">({total})</span>}
      </h2>
      {error && <p className="error">{error}</p>}
      <Write placeholder={`Write about this ${what}. Type @ to mention a coach.`} people={names.filter((n) => n !== me)} onSend={(text) => send(text)} />
      {posts === null ? (
        !error && <p className="muted small">Loading…</p>
      ) : posts.length === 0 ? (
        <p className="muted small pd-none">Nothing yet. Start the conversation.</p>
      ) : (
        <ul className="pd-list">
          {posts.map((p) => (
            <Node key={p.id} p={p} depth={1} names={names} me={me} onReply={(parent, text) => send(text, parent)} onEdit={edit} onDelete={remove} />
          ))}
        </ul>
      )}
    </section>
  );
}
