import { useEffect, useState } from 'react';
import { api, type ChatRoom, type CommunityNewsItem } from '../api';
import { chatTitle } from './Chat';
import { lineOf } from './Inbox';

/** What was waved away in this sitting. Something that arrives after that brings the box back. */
const SEEN_KEY = 'dime.waitingSeen';
const seenNow = (): Set<string> => {
  try {
    return new Set(JSON.parse(sessionStorage.getItem(SEEN_KEY) || '[]') as string[]);
  } catch {
    return new Set();
  }
};
/** How many inbox lines are named before the rest are counted. */
const MOST = 3;

/**
 * Why there is a number on the app's icon and in the menu: each unread message and each chat with
 * something new, named, with a press that opens that very thing. It shows nothing when nothing is
 * waiting. `count` is the number the menu shows; when it changes this reads again.
 */
export default function Waiting({ count, meId, onInbox, onChat }: { count: number; meId: number; /** Opens the inbox, on one message when its key is given. */ onInbox: (key?: string) => void; onChat: (id: number) => void }) {
  const [mail, setMail] = useState<CommunityNewsItem[]>([]);
  const [chats, setChats] = useState<ChatRoom[]>([]);
  const [seen, setSeen] = useState(seenNow);
  useEffect(() => {
    let gone = false;
    const look = () => {
      api.messages().then((n) => !gone && setMail(n.items.filter((i) => i.unread)), () => {});
      api.chats().then((l) => !gone && setChats(l.chats.filter((c) => c.unread > 0 && !c.muted)), () => {});
    };
    look();
    window.addEventListener('dime:news', look);
    return () => {
      gone = true;
      window.removeEventListener('dime:news', look);
    };
  }, [count]);

  const keys = [...mail.map((m) => m.key), ...chats.map((c) => `chat-${c.id}-${c.last?.id ?? 0}`)];
  if (keys.length === 0 || keys.every((k) => seen.has(k))) return null;
  const dismiss = () => {
    const next = new Set(keys);
    try {
      sessionStorage.setItem(SEEN_KEY, JSON.stringify([...next]));
    } catch {
      // Not remembered, then: it is only hidden until the page is opened again.
    }
    setSeen(next);
  };
  const total = mail.length + chats.reduce((n, c) => n + c.unread, 0);
  const named = mail.slice(0, MOST);
  return (
    <section className="waiting" aria-label="Waiting for you">
      <div className="waiting-head">
        <span className="nav-badge still">{total > 99 ? '99+' : total}</span>
        <strong>Waiting for you</strong>
        <button type="button" className="btn ghost waiting-close" aria-label="Hide this for now" title="Hide this for now" onClick={dismiss}>
          ✕
        </button>
      </div>
      <ul>
        {chats.map((c) => (
          <li key={`c${c.id}`}>
            <button type="button" onClick={() => onChat(c.id)}>
              <span className="waiting-where">Chat</span>
              <span className="waiting-what">
                <strong>{chatTitle(c, meId)}</strong>
                <span className="muted">
                  {' '}
                  — {c.unread} new{c.last ? `: ${c.last.body}` : ''}
                </span>
              </span>
              <span className="waiting-go" aria-hidden="true">
                →
              </span>
            </button>
          </li>
        ))}
        {named.map((m) => {
          const l = lineOf(m);
          return (
            <li key={m.key}>
              <button type="button" onClick={() => onInbox(m.key)}>
                <span className="waiting-where">Inbox</span>
                <span className="waiting-what">
                  <strong>{l.subject}</strong>
                  <span className="muted"> — {l.from}</span>
                </span>
                <span className="waiting-go" aria-hidden="true">
                  →
                </span>
              </button>
            </li>
          );
        })}
        {mail.length > MOST && (
          <li>
            <button type="button" onClick={() => onInbox()}>
              <span className="waiting-where">Inbox</span>
              <span className="waiting-what">
                and {mail.length - MOST} more unread
              </span>
              <span className="waiting-go" aria-hidden="true">
                →
              </span>
            </button>
          </li>
        )}
      </ul>
    </section>
  );
}
