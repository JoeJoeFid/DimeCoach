// A saved game video being watched anywhere outside the Filmroom, with the same Start clip and
// End clip on it. A clip made here is saved to the Filmroom exactly as one made there is: it shows
// under its video, to be edited, shared, or put into a cut.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type FilmMark, type GameStream } from '../api';
import { PlayerTags } from '../pages/Filmroom';
import { Field } from './bits';
import { FilmPlayer, canClip, clock, markSeconds, type FilmHandle } from './Film';
import { StreamPlayer } from './GameVideo';

export default function ClipWatch({ stream, teamId, filmroom }: { stream: GameStream; teamId: number; /** Whether the Filmroom can be gone to from here, to carry on with the clips. */ filmroom: boolean }) {
  const player = useRef<FilmHandle>(null);
  // A clip being made: where it starts, then where it ends, then its title and notes.
  const [from, setFrom] = useState<{ mark: FilmMark; time: number; moves: number } | null>(null);
  const [draft, setDraft] = useState<{ start: FilmMark; end: FilmMark; seconds: number } | null>(null);
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [tagged, setTagged] = useState<number[]>([]);
  // How many clips this video has, so the next one can be numbered. Not known until the Filmroom has been read.
  const [count, setCount] = useState<number | null>(null);
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The video is filling the screen: what a clip is called is then asked over the picture, not under it.
  const [full, setFull] = useState(false);
  const cuttable = canClip(stream);
  useEffect(() => {
    if (!cuttable) return;
    let gone = false;
    api.film(teamId).then((f) => !gone && setCount(f.clips.filter((c) => c.stream_id === stream.id).length), () => {});
    return () => {
      gone = true;
    };
  }, [teamId, stream.id, cuttable]);
  if (!cuttable) return <StreamPlayer stream={stream} />;

  const startClip = () => {
    const p = player.current;
    if (p) setFrom({ mark: p.mark(), time: p.time(), moves: p.moves() });
    setError('');
    setSaved('');
  };
  const endClip = () => {
    const p = player.current;
    if (!p || !from) return;
    const end = p.mark();
    if (end.n < from.mark.n || (end.n === from.mark.n && end.off <= from.mark.off + 0.2)) return setError('The clip has to end after it starts. Play on a little, then press End clip.');
    p.pause();
    // Played straight through from start to end, the player's own clock says how long. Moved in between, the marks say about how long.
    const seconds = p.moves() === from.moves ? p.time() - from.time : markSeconds(end, stream) - markSeconds(from.mark, stream);
    setDraft({ start: from.mark, end, seconds: Math.max(0.2, seconds) });
    setTitle(`Clip ${(count ?? 0) + 1}`);
    setNotes('');
    setTagged([]);
    setError('');
  };
  const saveClip = async () => {
    if (!draft || busy) return;
    setBusy(true);
    try {
      const next = await api.addClip({ stream_id: stream.id, title, notes, start: draft.start, end: draft.end, seconds: draft.seconds, player_ids: tagged });
      setCount(next.clips.filter((c) => c.stream_id === stream.id).length);
      setSaved(title.trim());
      // The video carries on from where the clip ended, ready for the next one.
      const end = draft.end;
      setDraft(null);
      setFrom(null);
      setError('');
      player.current?.play(end);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  /** The title and notes of the clip just marked, to save it. `over`: laid over the picture. */
  const clipForm = (over: boolean) =>
    draft && (
      <form
        className={`card film-form ${over ? 'film-pop-card' : ''}`}
        onSubmit={(e) => {
          e.preventDefault();
          saveClip();
        }}
      >
        <h2>
          New clip{' '}
          <span className="muted small">
            {clock(markSeconds(draft.start, stream))} to {clock(markSeconds(draft.end, stream))} · {clock(draft.seconds)} long
          </span>
        </h2>
        <Field label="Title">
          <input className="input" value={title} maxLength={120} autoFocus onFocus={(e) => e.target.select()} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Notes">
          <textarea className="input" rows={3} value={notes} maxLength={2000} placeholder="What to look for. These can be shown over the clip in a cut." onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <PlayerTags teamId={teamId} value={tagged} onChange={setTagged} />
        {error && <p className="error">{error}</p>}
        <div className="gv-actions">
          <button type="submit" className="btn primary" disabled={!title.trim() || busy}>
            Save clip to the Filmroom
          </button>
          <button type="button" className="btn" onClick={() => player.current?.play(draft.start, draft.end)}>
            Play it
          </button>
          <button type="button" className="btn" onClick={() => (setDraft(null), setFrom(null), setError(''))}>
            Discard
          </button>
        </div>
      </form>
    );
  return (
    <div className="clip-watch">
      {/* While a clip is being made the video is outlined and says so, until the clip is ended or given up. */}
      <div className={`film-stage ${from && !draft ? 'clipping' : ''}`}>
        <FilmPlayer
          ref={player}
          stream={stream}
          autoPlay
          onFull={setFull}
          overlay={
            <>
              {draft && full && <div className="film-pop">{clipForm(true)}</div>}
              {from && !draft && (
                <>
                  <span className="film-clip-edge" aria-hidden="true" />
                  <span className="film-clipping" role="status">
                    <span className="film-clipping-dot" aria-hidden="true" />
                    Clipping · from {clock(markSeconds(from.mark, stream))}
                  </span>
                </>
              )}
              {!draft && (
                <span className="film-full-cut">
                  {error && <span className="film-full-note">{error}</span>}
                  {from ? (
                    <>
                      <button type="button" className="gv-ob text film-full-go" onClick={endClip}>
                        End clip
                      </button>
                      <button type="button" className="gv-ob text" onClick={() => setFrom(null)}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button type="button" className="gv-ob text film-full-go" onClick={startClip}>
                      Start clip
                    </button>
                  )}
                </span>
              )}
            </>
          }
        />
      </div>
      {draft ? (
        // With the video filling the screen it is asked over the picture, and here otherwise.
        !full && clipForm(false)
      ) : (
        <div className="gv-actions film-cut">
          <button type="button" className="btn" onClick={() => player.current?.nudge(-5)} aria-label="Back 5 seconds">
            −5s
          </button>
          <button type="button" className="btn" onClick={() => player.current?.nudge(5)} aria-label="Forward 5 seconds">
            +5s
          </button>
          {from ? (
            <>
              <button type="button" className="btn primary" onClick={endClip}>
                End clip
              </button>
              <button type="button" className="btn" onClick={() => setFrom(null)}>
                Cancel
              </button>
              <span className="muted small">Clip started at {clock(markSeconds(from.mark, stream))}. Press End clip where it should stop.</span>
            </>
          ) : (
            <>
              <button type="button" className="btn primary" onClick={startClip}>
                Start clip
              </button>
              <span className="muted small">Press where a clip should begin, while playing or paused.</span>
            </>
          )}
        </div>
      )}
      {!draft && error && <p className="error">{error}</p>}
      {(saved || !!count) && (
        <p className="muted small" role="status">
          {saved ? `"${saved}" is saved to the Filmroom. ` : ''}
          {count ? `This video has ${count} clip${count === 1 ? '' : 's'}. ` : ''}
          {filmroom && <Link to={`/filmroom/video/${stream.id}`}>Open it in the Filmroom</Link>}
          {filmroom ? ' to edit them, share them, or put them into a cut.' : ''}
        </p>
      )}
    </div>
  );
}
