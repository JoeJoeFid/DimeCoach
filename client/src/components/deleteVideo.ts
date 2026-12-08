// Asking before a game video is deleted. Wherever that is done, everything that goes with the
// video is listed first: its clips, the cuts they are in, tags on players' pages, and who it was shared with.
import { api, type GameStream, type VideoFallout } from '../api';
import { confirmDialog } from './dialogs';

const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
/** A few names in quotes, and how many more there are. */
const named = (titles: string[], quote = true) => {
  const shown = titles.slice(0, 4).map((t) => (quote ? `"${t}"` : t));
  return shown.join(', ') + (titles.length > shown.length ? `, and ${titles.length - shown.length} more` : '');
};
const size = (bytes: number) => (bytes >= 1024 * 1024 * 1024 ? `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 / 1024))} MB`);
const length = (secs: number) => `${Math.floor(Math.max(0, secs) / 60)}:${String(Math.floor(Math.max(0, secs) % 60)).padStart(2, '0')}`;
const day = (at: string) => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const gameOf = (v: GameStream) => {
  if (!v.game) return 'It is not tied to a game.';
  const [y, m, d] = v.game.date.split('-').map(Number);
  const on = y && m && d ? new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) : '';
  return `Game: ${v.game.title || v.title || 'Untitled game'}${on ? `, ${on}` : ''}.`;
};

/** Everything that goes with a video, one line each. */
export function falloutPoints(f: VideoFallout): string[] {
  const clips = f.clips.length;
  const emptied = f.cuts.filter((c) => c.emptied);
  const what = clips ? 'the video or its clips' : 'the video';
  return [
    clips ? `${n(clips, 'clip', 'clips')} cut from it ${clips === 1 ? 'is' : 'are'} deleted: ${named(f.clips.map((c) => c.title))}.` : '',
    f.cuts.length ? `${n(f.cuts.length, 'cut loses', 'cuts lose')} the parts that came from it: ${named(f.cuts.map((c) => c.title))}.` : '',
    emptied.length ? `${n(emptied.length, 'cut is', 'cuts are')} left with nothing in ${emptied.length === 1 ? 'it' : 'them'}: ${named(emptied.map((c) => c.title))}.` : '',
    f.players.length ? `Its clips come off the pages of ${n(f.players.length, 'tagged player', 'tagged players')}: ${named(f.players, false)}.` : '',
    f.people ? `${n(f.people, 'person', 'people')} who had ${what} shared with them can no longer watch.` : '',
    f.team_page ? `What was put on the team's page from it, for parents and followers, is taken off.` : '',
    f.links ? `${n(f.links, 'share link stops', 'share links stop')} working.` : '',
  ].filter(Boolean);
}

/** Asks whether to delete a game video, saying all that goes with it. True only when they agree to all of it. */
export async function confirmDeleteVideo(v: GameStream): Promise<boolean> {
  const title = v.title || 'Game video';
  const body = `${gameOf(v)} The whole video (${length(v.seconds)}, ${size(v.bytes)}, recorded ${day(v.started_at)}) is deleted for good. This cannot be undone.${v.game ? ' The game itself, its plan and its score are not touched.' : ''}`;
  let fallout: VideoFallout;
  try {
    fallout = await api.videoFallout(v.id);
  } catch {
    // What goes with it could not be looked up, so the worst is assumed and said.
    return confirmDialog({
      title: `Delete the video "${title}"?`,
      body,
      pointsTitle: 'Also deleted with it',
      points: ['Every clip cut from this video.', 'Those clips, and the video, wherever they are used in a cut.', 'Tags on players\u2019 pages that point to those clips.', 'Anything of it that was shared: the people it was shared with can no longer watch.'],
      ack: 'I understand, and want all of this deleted.',
      confirmLabel: 'Delete video',
      danger: true,
    });
  }
  const points = falloutPoints(fallout);
  if (points.length === 0) return confirmDialog({ title: `Delete the video "${title}"?`, body: `${body} No clips were cut from it, and it is not used in a cut or shared with anyone.`, confirmLabel: 'Delete video', danger: true });
  const clips = fallout.clips.length;
  return confirmDialog({
    title: `Delete the video "${title}"?`,
    body,
    pointsTitle: 'This also happens',
    points,
    ack: 'I understand, and want all of this to happen.',
    confirmLabel: clips ? `Delete video and ${n(clips, 'clip', 'clips')}` : 'Delete video',
    danger: true,
  });
}
