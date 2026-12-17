import { useEffect } from 'react';
import { api, type ChatRoom, type CommunityNewsItem } from '../api';
import { chatTitle } from './Chat';
import { lineOf } from './Inbox';
import { showNews } from './toasts';

/** What has already been said in this sitting. Only something that arrives after that is said again. */
const SEEN_KEY = 'dime.waitingSeen';
const seenNow = (): Set<string> => {
  try {
    return new Set(JSON.parse(sessionStorage.getItem(SEEN_KEY) || '[]') as string[]);
  } catch {
    return new Set();
  }
};
/** Said this page load, for when the browser will not remember it. */
const said = new Set<string>();

/**
 * Why there is a number on the app's icon and in the menu: what is unread is named once, in the
 * lower right corner, with a button that opens it, and then goes by itself. It draws nothing on the
 * page. `count` is the number the menu shows; when it changes this reads again, and names only what
 * it has not named before.
 */
export default function Waiting({ count, meId, onInbox, onChat }: { count: number; meId: number; /** Opens the inbox, on one message when its key is given. */ onInbox: (key?: string) => void; onChat: (id: number) => void }) {
  useEffect(() => {
    let gone = false;
    const look = () => {
      Promise.all([
        api.messages().then((n) => n.items.filter((i) => i.unread), (): CommunityNewsItem[] => []),
        api.chats().then((l) => (l.quiet ? [] : l.chats).filter((c) => c.unread > 0 && !c.muted), (): ChatRoom[] => []),
      ]).then(([mail, chats]) => {
        if (gone) return;
        const seen = seenNow();
        const isNew = (k: string) => !seen.has(k) && !said.has(k);
        const chatKey = (c: ChatRoom) => `chat-${c.id}-${c.last?.id ?? 0}`;
        // A message that arrives in the community being looked at shows up there, so it is counted as said.
        const here = window.location.pathname;
        const newMail = mail.filter((m) => isNew(m.key) && !(m.community_id && here === `/communities/${m.community_id}`));
        const newChats = chats.filter((c) => isNew(chatKey(c)));
        for (const k of [...mail.map((m) => m.key), ...chats.map(chatKey)]) said.add(k);
        try {
          sessionStorage.setItem(SEEN_KEY, JSON.stringify([...said]));
        } catch {
          // Not remembered past this page, then.
        }
        const n = newMail.length + newChats.length;
        if (n === 0) return;
        const firstChat = newChats[0];
        const firstMail = newMail[0];
        const first = firstChat ? `${chatTitle(firstChat, meId)}: ${firstChat.unread} new in chat` : `${lineOf(firstMail).subject} — ${lineOf(firstMail).from}`;
        const text = n === 1 ? first : `${n} waiting for you: ${first}, and ${n - 1} more`;
        const open = () => (n === 1 && firstChat ? onChat(firstChat.id) : n === 1 ? onInbox(firstMail.key) : newMail.length ? onInbox() : onChat(firstChat.id));
        showNews(text, open, 10);
      });
    };
    look();
    window.addEventListener('dime:news', look);
    return () => {
      gone = true;
      window.removeEventListener('dime:news', look);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count]);
  return null;
}
