// The emoji people put on a team's announcement: the ones there already, each pressed to add yours
// or take it off, and a button that opens a few to pick from. It works the way it does in chat.
import { useEffect, useState } from 'react';
import { api, type PostReaction } from '../api';
import { EmojiPanel, QUICK_EMOJI, rememberEmoji } from './Emoji';

const who = (r: PostReaction) => [...(r.mine ? ['You'] : []), ...r.names].join(', ');
export const reactionCount = (r: PostReaction) => r.names.length + (r.mine ? 1 : 0);

export function PostReactions({ postId, reactions, onChange }: { postId: number; reactions: PostReaction[] | undefined; /** Told what is on it now, each time it changes. */ onChange?: (now: PostReaction[]) => void }) {
  const [list, setList] = useState<PostReaction[]>(reactions ?? []);
  const [picking, setPicking] = useState(false);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => setList(reactions ?? []), [postId, reactions]);
  const react = async (emoji: string) => {
    setPicking(false);
    setMore(false);
    try {
      const now = (await api.reactToNews(postId, emoji)).reactions;
      if (now.some((r) => r.emoji === emoji && r.mine)) rememberEmoji(emoji);
      setList(now);
      onChange?.(now);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="post-react">
      <span className="chat-reactions post-reactions">
        {list.map((r) => (
          <button key={r.emoji} type="button" className={`chat-reaction ${r.mine ? 'on' : ''}`} aria-pressed={r.mine} title={who(r)} aria-label={`${r.emoji} from ${who(r)}. ${r.mine ? 'Take yours off' : 'Add yours'}`} onClick={() => react(r.emoji)}>
            <span aria-hidden="true">{r.emoji}</span>
            {reactionCount(r) > 1 && <span className="chat-reaction-n">{reactionCount(r)}</span>}
          </button>
        ))}
        <button type="button" className="chat-reaction post-react-add" aria-expanded={picking || more} aria-label="Add an emoji" title="Add an emoji" onClick={() => (more ? setMore(false) : setPicking(!picking))}>
          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M20 11.500a8.500 8.500 0 1 1-7.500-8.400M8.500 14c.8 1.300 2 2 3.500 2s2.700-.7 3.500-2M9 9.500h.01M15 9.500h.01M19 2.500v5M16.500 5h5" />
          </svg>
          {list.length === 0 && <span className="post-react-word">React</span>}
        </button>
      </span>
      {picking && !more && (
        <span className="chat-react-row" role="group" aria-label="Add an emoji to this">
          {QUICK_EMOJI.map((e) => (
            <button key={e} type="button" className={list.some((r) => r.emoji === e && r.mine) ? 'on' : ''} onClick={() => react(e)}>
              {e}
            </button>
          ))}
          <button type="button" className="chat-react-more" aria-label="More emoji" title="More emoji" onClick={() => setMore(true)}>
            +
          </button>
        </span>
      )}
      {more && (
        <div className="post-emoji">
          <EmojiPanel title="Add an emoji to this announcement" onPick={react} onClose={() => setMore(false)} />
        </div>
      )}
      {error && <span className="error small">{error}</span>}
    </div>
  );
}
