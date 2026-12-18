// Live video of a game: sending it from this device's camera, and watching it.
//
// The camera's picture is recorded a few seconds at a time, each piece a small video file of its
// own, and sent out. A viewer plays the pieces one after another, some seconds behind what is
// happening. How the pieces travel is in ../video.ts, and why it is built this way is in
// server/streams.js.
import { Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { api, type GameStream, type StreamList, type StreamPerson } from '../api';
import { measureStreams, uploadSpeed, LIVE_BACK, PICKS, QUALITIES, RUNGS, STRAIN_PIECES, TEST_BYTES, TEST_MS, strained, cannotJoin, autoStart, autoStep, autoTested, startAt, testFor, wantsTest, bringInVideo, cameraSize, joinedPlayer, openBroadcast, pieceBroadcaster, pieceFetcher, type Auto, type Broadcaster, type JoinedPlayer, type Quality } from '../video';
import { BinIcon, Modal, PlayIcon } from './bits';
import { useApp } from '../App';

// A saved video watched here can be cut into clips, as in the Filmroom. Brought in only when one is opened: it draws on the Filmroom's own parts, which draw on this file.
const ClipWatch = lazy(() => import('./ClipWatch'));
import { confirmDialog } from './dialogs';
import { confirmDeleteVideo } from './deleteVideo';
import { BroadcastArt, BroadcastHead } from './cx';
import UploadGauge from './UploadGauge';
import { UploadCards } from './Uploads';
import { startUpload, useUploads } from '../uploads';

const mb = (bytes: number) => (bytes >= 1024 * 1024 * 1024 ? `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 / 1024))} MB`);
const span = (secs: number) => {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = Math.floor(secs % 60);
  return `${h ? `${h}:` : ''}${h ? String(m).padStart(2, '0') : m}:${String(s).padStart(2, '0')}`;
};
const day = (at: string) => new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
/** The kind of video file this browser can record, best for playing everywhere first. MP4 plays on iPhones; WebM does not on older ones. */
function recordingType(): string {
  const wanted = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'];
  if (typeof MediaRecorder === 'undefined') return '';
  return wanted.find((t) => MediaRecorder.isTypeSupported(t)) ?? '';
}

/** Where a broadcast's video goes when it is over: nowhere, this device, Dime Coach, or both. */
type Keep = 'none' | 'device' | 'site' | 'both';
/** The groups of people who can be told a broadcast has begun. */
const TELL = [
  { key: 'coaches', label: 'Coaches' },
  { key: 'parents', label: 'Parents' },
  { key: 'family', label: 'Family' },
  { key: 'friends', label: 'Friends' },
];
/** What the broadcaster chose last time, on this device, so they are not asked from scratch every game. */
function lastSetup(): { keep: Keep; sound: boolean; tell: string[]; quality: Quality; auto: boolean } | null {
  try {
    const v = JSON.parse(localStorage.getItem('dime.broadcast') || 'null');
    if (!v || !['none', 'device', 'site', 'both'].includes(v.keep)) return null;
    return { keep: v.keep, sound: v.sound !== false, tell: Array.isArray(v.tell) ? TELL.map((g) => g.key).filter((k) => v.tell.includes(k)) : TELL.map((g) => g.key), quality: PICKS.includes(v.quality) ? v.quality : 'low', auto: v.auto !== false };
  } catch {
    return null;
  }
}
/** A name for the file a broadcast is saved to on this device. */
function fileName(title: string, type: string, part = 0) {
  const d = new Date();
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const safe = (title || 'Game video').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Game video';
  return `${safe} ${day}${part ? ` part ${part}` : ''}.${type.includes('mp4') ? 'mp4' : 'webm'}`;
}

/**
 * Sends this device's camera out to the team. It opens on the camera's picture with what to
 * decide before going live: whether the video is kept, where, and whether sound goes out.
 */
function Broadcast({ teamId, planId, title, when, canSave, full, onDone }: { teamId: number; planId?: number; title: string; /** When the game is, said beside its name. */ when?: string; canSave: boolean; /** Saving is off because the account's storage is full. */ full?: boolean; onDone: (note: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [media, setMedia] = useState<MediaStream | null>(null);
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [live, setLive] = useState<GameStream | null>(null);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(0);
  const [behind, setBehind] = useState(0);
  /** How many times faster than it is made the video is getting out, evened out over the last few pieces. Nothing yet is 0. */
  const [upload, setUpload] = useState(0);
  /** The upload speed measured as the broadcast began, in bits a second. Null while it is being measured, 0 when it could not be. */
  const [tested, setTested] = useState<number | null>(null);
  /** The device has been failing to make the video as fast as its camera gives it: how many pieces in a row. */
  const [strain, setStrain] = useState(0);
  const [started, setStarted] = useState(0);
  const [opening, setOpening] = useState(false);
  const [ending, setEnding] = useState(false);
  /** The picture fills the screen. */
  const [fill, setFill] = useState(false);
  /** How many people are watching, once the server has said. */
  const [watching, setWatching] = useState<number | null>(null);
  const [, setTick] = useState(0);
  // The setup. Dime Coach can only be chosen for a team that may keep video.
  const [keep, setKeep] = useState<Keep>(() => {
    const was = lastSetup()?.keep ?? (canSave ? 'site' : 'none');
    return canSave ? was : was === 'none' ? 'none' : 'device';
  });
  const [sound, setSound] = useState(() => lastSetup()?.sound ?? true);
  // Who is told it has begun: everyone, unless the broadcaster opens the list and picks groups. None is nobody.
  const [tell, setTell] = useState<string[]>(() => lastSetup()?.tell ?? TELL.map((g) => g.key));
  // How sharp the picture is. It can be changed while live, when the connection turns out better or worse than hoped.
  // Left on Auto, it starts at Low and moves with the connection: down when pieces pile up, back up when there is room to spare.
  const [auto, setAuto] = useState(() => lastSetup()?.auto ?? true);
  const [quality, setQuality] = useState<Quality>(() => {
    const was = lastSetup();
    return was && !was.auto ? was.quality : 'low';
  });
  const qualityRef = useRef(quality);
  qualityRef.current = quality;
  const autoRef = useRef<Auto | null>(null);
  /** A test of the connection is under way. */
  const testing = useRef(false);
  if (!auto) autoRef.current = null;
  else if (!autoRef.current || autoRef.current.at !== quality) autoRef.current = autoStart(quality, Date.now());
  // The video kept on this device, once the broadcast is over, waiting to be saved out of the page.
  // More than one file when the quality was changed along the way.
  const [file, setFile] = useState<{ blobs: Blob[]; seconds: number; note: string } | null>(null);
  const [savedParts, setSavedParts] = useState<number[]>([]);
  const fileSaved = !!file && file.blobs.every((_, i) => savedParts.includes(i));
  const state = useRef<{ id: number; cast: Broadcaster | null }>({ id: 0, cast: null });
  const mediaRef = useRef<MediaStream | null>(null);
  const soundRef = useRef(sound);
  soundRef.current = sound;
  const lock = useRef<{ release: () => Promise<void> } | null>(null);
  const toSite = keep === 'site' || keep === 'both';
  const toDevice = keep === 'device' || keep === 'both';

  // The camera, asked for when this opens and again when it is turned around.
  useEffect(() => {
    let gone = false;
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('This browser cannot use the camera. Try Chrome or Safari, on a page that starts with https.');
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: facing, ...cameraSize(qualityRef.current), frameRate: { ideal: 24, max: 30 } }, audio: true })
      .then((m) => {
        if (gone) return m.getTracks().forEach((t) => t.stop());
        mediaRef.current?.getTracks().forEach((t) => t.stop());
        m.getAudioTracks().forEach((t) => (t.enabled = soundRef.current));
        mediaRef.current = m;
        setMedia(m);
        if (video.current) video.current.srcObject = m;
      })
      .catch((e) => setError(e?.name === 'NotAllowedError' ? 'The camera is blocked for this site. Allow the camera and the microphone in the browser, then try again.' : `The camera could not be opened: ${e?.message || e}`));
    return () => {
      gone = true;
    };
  }, [facing]);
  // Sound off is silence from the microphone: the picture carries on, and so does the recording.
  useEffect(() => {
    mediaRef.current?.getAudioTracks().forEach((t) => (t.enabled = sound));
  }, [sound, media]);
  useEffect(() => {
    try {
      localStorage.setItem('dime.broadcast', JSON.stringify({ keep, sound, tell, quality, auto }));
    } catch {
      /* not kept for next time */
    }
  }, [keep, sound, tell, quality, auto]);
  /** Changes the quality: of the camera's picture before going live, and of the broadcast itself once it is. */
  const pickQuality = (q: Quality, byHand = true) => {
    // Choosing one by hand holds it there.
    if (byHand) setAuto(false);
    if (q === qualityRef.current) return;
    qualityRef.current = q;
    setQuality(q);
    if (state.current.cast) state.current.cast.quality(q).catch(() => {});
    else mediaRef.current?.getVideoTracks()[0]?.applyConstraints(cameraSize(q)).catch(() => {});
  };
  const letGo = () => {
    mediaRef.current?.getTracks().forEach((t) => t.stop());
    lock.current?.release().catch(() => {});
  };
  useEffect(
    () => () => {
      // Leaving the page stops the camera and the broadcast.
      const st = state.current;
      st.cast?.stop(false);
      letGo();
      if (st.id) api.endStream(st.id, false).catch(() => {});
    },
    [],
  );
  // While live, the bars that stay on the screen are away: a thumb on one would leave the page, and end the broadcast.
  useEffect(() => {
    if (!live) return;
    document.documentElement.classList.add('casting');
    return () => document.documentElement.classList.remove('casting');
  }, [live]);
  // The picture over the whole screen, with its controls on it. Where the browser has a real full screen it is used as
  // well (of the whole page, so a question asked on top can still be seen); an iPhone has none, and the page fills what it is given.
  const filled = fill && !!live;
  useEffect(() => {
    if (!filled) return;
    const root = document.documentElement;
    root.classList.add('cast-fill');
    try {
      root.requestFullscreen?.()?.catch(() => {});
    } catch {
      /* the page fills the window instead */
    }
    // Left by the browser's own way out (Escape, a swipe): the page follows.
    const left = () => !document.fullscreenElement && setFill(false);
    document.addEventListener('fullscreenchange', left);
    return () => {
      root.classList.remove('cast-fill');
      document.removeEventListener('fullscreenchange', left);
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    };
  }, [filled]);
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [live]);

  /** A small picture of what the camera sees, to show the video by afterwards. */
  const sendPicture = (id: number) => {
    const el = video.current;
    if (!el || !el.videoWidth || state.current.id !== id) return;
    const c = document.createElement('canvas');
    c.width = 480;
    c.height = Math.round((480 * el.videoHeight) / el.videoWidth);
    c.getContext('2d')?.drawImage(el, 0, 0, c.width, c.height);
    c.toBlob((b) => b && state.current.id === id && api.sendPoster(id, b), 'image/jpeg', 0.72);
  };
  const start = async () => {
    const type = recordingType();
    if (!type) return setError('This browser cannot record video, so it cannot broadcast.');
    setOpening(true);
    // On Auto the connection is tested first, and the broadcast begins at the quality it can carry: beginning there costs
    // nothing, where getting there later is a break in the video. Chosen by hand, the quality is as chosen.
    let quality = qualityRef.current;
    let speed: number | null = null;
    if (auto) {
      speed = await uploadSpeed(TEST_BYTES, TEST_MS).catch(() => 0);
      quality = startAt(speed);
      if (quality !== qualityRef.current) {
        qualityRef.current = quality;
        setQuality(quality);
        await mediaRef.current?.getVideoTracks()[0]?.applyConstraints(cameraSize(quality)).catch(() => {});
      }
    }
    // The camera starts recording now, which also shows whether this browser can make one unbroken video. It takes a couple of seconds.
    const open = await openBroadcast(() => mediaRef.current, type, quality);
    try {
      const today = new Date();
      const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      const r = await api.startStream({ team_id: teamId, plan_id: planId, title, mime: type, date, layout: open.layout, tell });
      // The server says how the pieces are to be sent. How the broadcast is getting on comes back as it goes.
      const heard = (s: { sent: number; behind: number; rate?: number; ahead?: number; stalled?: boolean; error?: string; made?: number; given?: number; watching?: number }) => {
        setSent(s.sent);
        if (s.watching !== undefined) setWatching(s.watching);
        setBehind(s.behind);
        // Each piece is weighed in with the ones before it, so the needle does not jump about. One that never got out counts as a slow one.
        if (s.ahead) setUpload((was) => (was ? was * 0.6 + s.ahead! * 0.4 : s.ahead!));
        else if (s.stalled) setUpload((was) => was * 0.5);
        if (s.rate !== undefined) setStrain((was) => (strained(s) ? was + 1 : 0));
        if (s.error) setError(s.error);
        // On Auto, the quality follows how the pieces are getting out.
        const was = autoRef.current;
        if (!was || s.error || !state.current.cast) return;
        const now = autoStep(was, s, Date.now());
        autoRef.current = now;
        if (now.at !== was.at) return pickQuality(now.at, false);
        // With room to look for something sharper, the connection is tested in the gap before the next piece is ready.
        if (s.rate === undefined || !s.ahead || testing.current || !wantsTest(now, Date.now())) return;
        testing.current = true;
        const id = state.current.id;
        uploadSpeed(TEST_BYTES, testFor(s.ahead, r.stream.segment_seconds * 1000))
          .catch(() => 0)
          .then((rate) => {
            testing.current = false;
            const at = autoRef.current;
            if (!at || !state.current.cast || state.current.id !== id) return;
            if (rate > 0) setTested(rate);
            const then = autoTested(at, rate, Date.now());
            autoRef.current = then;
            if (then.at !== at.at) pickQuality(then.at, false);
          });
      };
      // The server has the last word on the layout.
      const agreed = r.stream.layout === open.layout;
      if (!agreed) open.cancel();
      const cast = agreed ? open.begin(r.stream, r.send, heard, toDevice) : pieceBroadcaster(() => mediaRef.current, r.stream, r.send, type, heard, toDevice, quality);
      state.current = { id: r.stream.id, cast };
      if (autoRef.current) autoRef.current = autoStart(qualityRef.current, Date.now(), speed ?? 0);
      testing.current = false;
      setLive(r.stream);
      setStarted(Date.now());
      setSent(0);
      setUpload(0);
      setStrain(0);
      setWatching(null);
      // Chosen by hand, the speed of the connection is measured once, now, before the first of the video has anything to send.
      setTested(speed);
      if (speed === null) uploadSpeed().then(setTested, () => setTested(0));
      setError('');
      // Keeps the screen on, where the browser can: a phone that sleeps stops its camera.
      (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen').then((l) => (lock.current = l), () => {});
      cast.start();
      window.setTimeout(() => sendPicture(r.stream.id), 3000);
    } catch (e) {
      open.cancel();
      setError((e as Error).message);
    } finally {
      setOpening(false);
    }
  };
  const stop = async () => {
    const st = state.current;
    setEnding(true);
    // What is still waiting is given a moment to go out before the stream is closed.
    await st.cast?.stop();
    const blobs = toDevice ? (st.cast?.recording() ?? []).filter((b) => b.size > 0) : [];
    const seconds = (Date.now() - started) / 1000;
    const id = st.id;
    st.id = 0;
    letGo();
    let note = '';
    try {
      const r = await api.endStream(id, toSite && canSave);
      note = r.saved ? 'The broadcast has ended and the video was saved to Dime Coach.' : 'The broadcast has ended.';
    } catch (e) {
      note = (e as Error).message;
    }
    // A copy for this device stays on the screen until it has been saved out of the page.
    if (blobs.length > 0) {
      setLive(null);
      setEnding(false);
      setFile({ blobs, seconds, note });
    } else onDone(toDevice ? `${note} The video could not be kept on this device.` : note);
  };
  /** Hands the kept video to the device: its share sheet on a phone or tablet, a download anywhere else. */
  const saveFile = async (i: number) => {
    if (!file) return;
    const done = () => setSavedParts((was) => (was.includes(i) ? was : [...was, i]));
    const f = new File([file.blobs[i]], fileName(title, file.blobs[i].type, file.blobs.length > 1 ? i + 1 : 0), { type: file.blobs[i].type });
    const touch = window.matchMedia('(pointer: coarse)').matches;
    if (touch && navigator.canShare?.({ files: [f] })) {
      try {
        await navigator.share({ files: [f], title: title || 'Game video' });
        return done();
      } catch (e) {
        // Closing the sheet is not a failure. Anything else falls through to a download.
        if ((e as Error).name === 'AbortError') return;
      }
    }
    const url = URL.createObjectURL(f);
    const a = document.createElement('a');
    a.href = url;
    a.download = f.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    done();
  };
  const leave = async () => {
    if (file && !fileSaved && !(await confirmDialog({ title: 'Leave without saving the video?', body: 'The video is only on this page. Once you leave, it cannot be saved to this device.', confirmLabel: 'Leave', danger: true }))) return;
    onDone(file?.note ?? '');
  };

  if (file)
    return (
      <div className="gv-cast gv-done card">
        <h2>Save the video to this device</h2>
        <p className="muted">
          {file.note} The video is {span(file.seconds)} long and {mb(file.blobs.reduce((n, b) => n + b.size, 0))}. It is only on this page until you save it.
          {file.blobs.length > 1 && ` The quality was changed during the broadcast, so it is in ${file.blobs.length} parts, one for each quality: save each one.`}
        </p>
        {fileSaved && <p className="notice">Sent to this device. Check that it is there before you leave this page.</p>}
        <div className="gv-actions">
          {file.blobs.map((b, i) => (
            <button key={i} type="button" className={`btn ${savedParts.includes(i) ? '' : 'primary'}`} onClick={() => saveFile(i)}>
              {file.blobs.length === 1 ? (fileSaved ? 'Save it again' : 'Save to this device') : `${savedParts.includes(i) ? 'Save again: part' : 'Save part'} ${i + 1} (${mb(b.size)})`}
            </button>
          ))}
          <button type="button" className="btn" onClick={leave}>
            Done
          </button>
        </div>
      </div>
    );
  const kept = keep === 'both' ? 'saved to this device and to Dime Coach' : keep === 'site' ? 'saved to Dime Coach' : keep === 'device' ? 'saved to this device' : '';
  return (
    <div className="gv-cast card">
      {/* Which game this is, before anything goes out and all the while it does. */}
      <p className={`gv-cast-what ${live ? 'live' : ''}`}>
        <span className="gv-cast-dot" aria-hidden="true" />
        <span>
          <span className="gv-cast-say">{live ? 'You are broadcasting' : 'You are about to broadcast'}</span>
          <strong>{title || 'A game'}</strong>
          {when && <span className="muted small">{when}</span>}
        </span>
      </p>
      <div className={`gv-screen ${live ? 'live' : ''} ${filled ? 'fill' : ''}`}>
        <video ref={video} autoPlay muted playsInline />
        {live && (
          <span className="gv-tags">
            <span className="gv-badge">
              LIVE <b>{span((Date.now() - started) / 1000)}</b>
            </span>
            {watching !== null && (
              <span className="gv-eyes" role="status" aria-label={`${watching} ${watching === 1 ? 'person' : 'people'} watching`} title={`${watching} ${watching === 1 ? 'person' : 'people'} watching`}>
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
                {watching}
              </span>
            )}
          </span>
        )}
        {!sound && <span className="gv-muted">Sound off</span>}
        {filled && (
          <span className="gv-chip" role="status">
            {auto ? `Auto · ${QUALITIES[quality].height}p` : `${QUALITIES[quality].height}p`}
            {behind > 2 && ' · Slow connection'}
          </span>
        )}
        {live && (
          <div className="gv-over">
            <button type="button" className="gv-ob" aria-pressed={filled} aria-label={filled ? 'Leave full screen' : 'Fill the screen'} title={filled ? 'Leave full screen' : 'Fill the screen'} onClick={() => setFill(!filled)}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {filled ? <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /> : <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />}
              </svg>
            </button>
            {filled && (
              <button type="button" className="gv-ob text" aria-pressed={!sound} disabled={ending} onClick={() => setSound(!sound)}>
                {sound ? 'Mute' : 'Unmute'}
              </button>
            )}
          </div>
        )}
        {/* On the picture itself, where the eyes are. It asks first: a brush of the thumb must not end a game for everyone watching. */}
        {live && (
          <button
            type="button"
            className="gv-stop"
            disabled={ending}
            onClick={async () => (await confirmDialog({ title: 'End the broadcast?', body: 'It stops for everyone watching.', confirmLabel: 'End the broadcast', danger: true })) && stop()}
          >
            <span className="gv-stop-mark" aria-hidden="true" />
            {ending ? 'Ending…' : 'Stop'}
          </button>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      {live ? (
        <>
          <UploadGauge ahead={upload} tested={tested} />
          {/* Chosen by hand, the quality stays where it was put: the person is told, and can lower it. On Auto it is lowered for them. */}
          {!auto && strain >= STRAIN_PIECES && quality !== RUNGS[0] && (
            <p className="gv-strain" role="status">
              <strong>This device is struggling to keep up at {QUALITIES[quality].label} quality.</strong> The video will look choppy to viewers, however good the connection is. Choose a lower quality, or Auto.
            </p>
          )}
          <p className="muted small gv-note">
            {sent === 0 ? 'Starting…' : `Going out to the team, a few seconds behind.`} {behind > 2 && (auto ? (quality === RUNGS[0] ? 'The connection is slow, so viewers are further behind.' : 'The connection is slow, so the quality is being lowered.') : 'The connection is slow, so viewers are further behind. A lower quality, or Auto, may help.')} Keep this page open and the screen on.{' '}
            {kept ? `When you end, the video is ${kept}.` : 'The video is not kept when you end.'}
          </p>
          <div className="gv-actions">
            <div className="seg gv-quality" role="group" aria-label="Quality">
              <button type="button" className={auto ? 'on' : ''} aria-pressed={auto} disabled={ending} title="Moves with the connection: down when it is slow, up when there is room to spare" onClick={() => setAuto(true)}>
                {auto ? `Auto · ${QUALITIES[quality].height}p` : 'Auto'}
              </button>
              {PICKS.map((q) => (
                <button key={q} type="button" className={!auto && quality === q ? 'on' : ''} aria-pressed={!auto && quality === q} disabled={ending} title={QUALITIES[q].says} onClick={() => pickQuality(q)}>
                  {QUALITIES[q].label}
                </button>
              ))}
            </div>
            <button type="button" className="btn" aria-pressed={!sound} disabled={ending} onClick={() => setSound(!sound)}>
              {sound ? 'Mute sound' : 'Turn sound on'}
            </button>
            <button type="button" className="btn danger-solid" disabled={ending} onClick={stop}>
              {ending ? 'Ending…' : 'End the broadcast'}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="gv-setup">
            <div className="gv-opt">
              <span>When it ends</span>
              <div className="seg" role="group" aria-label="When the broadcast ends">
                <button type="button" className={keep === 'none' ? 'on' : ''} aria-pressed={keep === 'none'} onClick={() => setKeep('none')}>
                  Just stream
                </button>
                <button type="button" className={keep !== 'none' ? 'on' : ''} aria-pressed={keep !== 'none'} onClick={() => keep === 'none' && setKeep(canSave ? 'site' : 'device')}>
                  Save the video
                </button>
              </div>
            </div>
            {keep !== 'none' && (
              <div className="gv-opt">
                <span>Save it to</span>
                <div className="seg" role="group" aria-label="Where the video is saved">
                  <button type="button" className={keep === 'device' ? 'on' : ''} aria-pressed={keep === 'device'} onClick={() => setKeep('device')}>
                    This device
                  </button>
                  {canSave && (
                    <>
                      <button type="button" className={keep === 'site' ? 'on' : ''} aria-pressed={keep === 'site'} onClick={() => setKeep('site')}>
                        Dime Coach
                      </button>
                      <button type="button" className={keep === 'both' ? 'on' : ''} aria-pressed={keep === 'both'} onClick={() => setKeep('both')}>
                        Both
                      </button>
                    </>
                  )}
                </div>
                {!canSave && <span className="muted small">{full ? 'This account\u2019s storage is full, so this broadcast cannot be saved to Dime Coach. Free some space in the Filmroom or Resources first.' : 'Saving to Dime Coach is not turned on for this team.'}</span>}
              </div>
            )}
            <div className="gv-opt">
              <span>Tell people</span>
              <div className="seg" role="group" aria-label="Tell people the broadcast has begun">
                <button type="button" className={tell.length > 0 ? 'on' : ''} aria-pressed={tell.length > 0} onClick={() => tell.length === 0 && setTell(TELL.map((g) => g.key))}>
                  On
                </button>
                <button type="button" className={tell.length === 0 ? 'on' : ''} aria-pressed={tell.length === 0} onClick={() => setTell([])}>
                  Off
                </button>
              </div>
              <span className="muted small">
                {tell.length === TELL.length
                  ? 'Everyone who may watch gets a message and a notification.'
                  : tell.length === 0
                    ? 'Nobody is told. It still shows as live in the app.'
                    : `Only ${TELL.filter((g) => tell.includes(g.key)).map((g) => g.label.toLowerCase()).join(', ')}.`}
              </span>
              {/* Who is told, there to press whenever telling is on: the ones in green are told. */}
              {tell.length > 0 && (
                <div className="gv-tell" role="group" aria-label="Who is told">
                  {TELL.map((g) => {
                    const on = tell.includes(g.key);
                    return (
                      <button key={g.key} type="button" className={`chip toggle ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setTell(on ? tell.filter((k) => k !== g.key) : TELL.map((x) => x.key).filter((k) => k === g.key || tell.includes(k)))}>
                        {g.label}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="gv-opt">
              <span>Quality</span>
              <div className="seg gv-quality" role="group" aria-label="Quality">
                <button type="button" className={auto ? 'on' : ''} aria-pressed={auto} onClick={() => (pickQuality('low', false), setAuto(true))}>
                  Auto
                </button>
                {PICKS.map((q) => (
                  <button key={q} type="button" className={!auto && quality === q ? 'on' : ''} aria-pressed={!auto && quality === q} onClick={() => pickQuality(q)}>
                    {QUALITIES[q].label}
                  </button>
                ))}
              </div>
              <span className="muted small">
                {auto ? `Starts at what the connection can carry, up to 720p, then moves up or down with it.${toDevice ? ' The copy on this device comes out as one file for each change.' : ''}` : `${QUALITIES[quality].says} You can change this while you are live.`}
              </span>
            </div>
            <div className="gv-opt">
              <span>Sound</span>
              <div className="seg" role="group" aria-label="Sound">
                <button type="button" className={sound ? 'on' : ''} aria-pressed={sound} onClick={() => setSound(true)}>
                  On
                </button>
                <button type="button" className={!sound ? 'on' : ''} aria-pressed={!sound} onClick={() => setSound(false)}>
                  Off
                </button>
              </div>
              <span className="muted small">You can change this while you are live.</span>
            </div>
          </div>
          <div className="gv-actions">
            <button type="button" className="btn primary" disabled={!media || opening} onClick={start}>
              {opening ? 'Starting…' : 'Go live'}
            </button>
            <button type="button" className="btn" disabled={!media || opening} onClick={() => setFacing(facing === 'user' ? 'environment' : 'user')}>
              Turn the camera around
            </button>
            <button type="button" className="btn" onClick={() => onDone('')}>
              Cancel
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Plays a stream. For one that is live it starts near the newest piece and waits for each next
 * one; for a saved one it starts at the beginning and can be moved. A video whose pieces join up
 * is played as one unbroken video where the browser can, and piece by piece where it cannot.
 */
export function StreamPlayer({ stream, onGone }: { stream: GameStream; onGone?: () => void }) {
  // Why it is being played piece by piece, when it could have been one unbroken video: said under the player, so the cause can be found.
  const [plain, setPlain] = useState('');
  // The frame is kept here, so filling the screen holds when one way of playing gives way to the other. So does having pressed play.
  const frame = useRef<HTMLDivElement>(null);
  const [full, toggleFull] = useFullScreen(frame);
  const going = useRef(false);
  return (
    <div className="gv-player" ref={frame}>
      {stream.layout === 'joined' && !plain ? (
        <JoinedVideo stream={stream} onGone={onGone} full={full} toggleFull={toggleFull} onFail={(why, playing) => ((going.current = playing), setPlain(why || 'it could not be played as one video'))} />
      ) : (
        <PieceVideo stream={stream} onGone={onGone} why={plain} full={full} toggleFull={toggleFull} go={going.current} />
      )}
    </div>
  );
}

type Fullable = HTMLElement & { webkitRequestFullscreen?: () => void };
type FullDoc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void; webkitFullscreenEnabled?: boolean };
type Lockable = ScreenOrientation & { lock?: (how: string) => Promise<void>; unlock?: () => void };
/**
 * Filling the whole screen with a player, and coming back. Where the browser will fill the screen
 * with part of a page, that is used. An iPhone will only do it for a video by itself, in a player
 * of its own that is left whenever the video changes underneath and that shows a bar of its own.
 * So there the player is laid over the whole page instead, and stays put whatever the video does.
 */
export function useFullScreen(frame: RefObject<HTMLDivElement | null>, _video?: RefObject<HTMLVideoElement | null>): [boolean, () => void] {
  const [full, setFull] = useState(false);
  // Laid over the page, where the browser has no full screen to give.
  const [fill, setFill] = useState(false);
  useEffect(() => {
    const d = document as FullDoc;
    const changed = () => {
      const on = !!frame.current && (d.fullscreenElement ?? d.webkitFullscreenElement ?? null) === frame.current;
      setFull(on);
      // The browser gave the whole screen after all: laying it over the page as well is not needed.
      if (on) setFill(false);
      // A game is wider than it is tall: a phone that will be turned on its side for it, is. One that will not, is left as it is held.
      const o = screen.orientation as Lockable | undefined;
      try {
        if (on) o?.lock?.('landscape').catch(() => {});
        else o?.unlock?.();
      } catch {
        // Not something this browser does.
      }
    };
    document.addEventListener('fullscreenchange', changed);
    document.addEventListener('webkitfullscreenchange', changed);
    return () => {
      document.removeEventListener('fullscreenchange', changed);
      document.removeEventListener('webkitfullscreenchange', changed);
    };
  }, [frame]);
  useEffect(() => {
    const el = frame.current;
    if (!fill || !el) return;
    const root = document.documentElement;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setFill(false);
    root.classList.add('watch-fill');
    el.classList.add('fill');
    document.addEventListener('keydown', key);
    return () => {
      root.classList.remove('watch-fill');
      el.classList.remove('fill');
      document.removeEventListener('keydown', key);
    };
  }, [fill, frame]);
  const toggle = () => {
    const d = document as FullDoc;
    const el = frame.current as Fullable | null;
    if (fill) return setFill(false);
    if (d.fullscreenElement ?? d.webkitFullscreenElement) return void (d.exitFullscreen ? d.exitFullscreen() : d.webkitExitFullscreen?.());
    // Where the browser has no full screen to give, says it has none, refuses, or says nothing and does nothing
    // (an iPhone, one way or another): the player is laid over the whole page instead. The button always does something.
    const ask = el?.requestFullscreen ? () => el.requestFullscreen() : el?.webkitRequestFullscreen ? () => el.webkitRequestFullscreen!() : null;
    if (!ask || (d.fullscreenEnabled ?? d.webkitFullscreenEnabled) === false) return setFill(true);
    try {
      Promise.resolve(ask()).catch(() => setFill(true));
    } catch {
      return setFill(true);
    }
    window.setTimeout(() => !(d.fullscreenElement ?? d.webkitFullscreenElement) && setFill(true), 500);
  };
  return [full || fill, toggle];
}
/** The speeds a video can be watched at. */
const SPEEDS = [0.25, 0.5, 0.75, 1, 1.1, 1.25, 1.5, 1.75, 2, 3];
/** The speed last chosen, kept while the page is open, so it holds from one clip to the next. */
let chosenSpeed = 1;
/**
 * Play or pause, sound on or off, and slower or faster, on the picture of a video being watched.
 * The sound and the speed are the video's own settings, so they hold from one piece to the next.
 * `speed` is left off while watching live, where there is nothing ahead to watch faster.
 */
export function PlayButtons({ video, playing, onToggle, speed = true }: { video: RefObject<HTMLVideoElement | null>; playing: boolean; /** Left out where there is nothing to play or pause just now. */ onToggle?: () => void; speed?: boolean }) {
  const [muted, setMuted] = useState(false);
  useEffect(() => {
    if (video.current) video.current.muted = muted;
  }, [muted, video]);
  const [rate, setRate] = useState(chosenSpeed);
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    const r = speed ? rate : 1;
    // The default rate is what the player goes back to after each new piece, and after being held still (a rate of nought).
    el.defaultPlaybackRate = r;
    if (el.playbackRate !== 0) el.playbackRate = r;
  }, [rate, speed, video]);
  const step = (by: number) => {
    const i = SPEEDS.indexOf(rate);
    const to = by === 0 ? 1 : SPEEDS[Math.max(0, Math.min((i < 0 ? SPEEDS.indexOf(1) : i) + by, SPEEDS.length - 1))];
    chosenSpeed = to;
    setRate(to);
  };
  // The arrow keys, left and right, are slower and faster: only where the speed can be changed.
  const faster = useRef<((by: number) => void) | null>(null);
  faster.current = speed ? step : null;
  // The space bar plays and pauses, as it does everywhere video is watched: with the player in hand (anything in it pressed last),
  // or with nothing on the page in hand at all. Not while typing, and not while a question is being asked over the page.
  const toggle = useRef(onToggle);
  toggle.current = onToggle;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const arrow = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (arrow ? !faster.current : e.key !== ' ' || e.repeat || !toggle.current) return;
      const el = video.current;
      const frame = el?.closest('.gv-player');
      const on = e.target as HTMLElement | null;
      if (!el || !frame || !on) return;
      const mine = frame.contains(on);
      // With nothing in hand it goes to the first player on the page, so two never answer at once.
      const loose = (on === document.body || on === document.documentElement) && document.querySelector('.gv-player video') === el;
      if (!mine && !loose) return;
      if (on.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(on.tagName) && (on as HTMLInputElement).type !== 'range') return;
      // On the bar that moves through the video, the arrows move through it.
      if (arrow && on.tagName === 'INPUT') return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]') && !frame.closest('[role="dialog"], [role="alertdialog"]')) return;
      // A button in the player that has just been pressed would otherwise be pressed again by the space bar.
      e.preventDefault();
      if (arrow) faster.current?.(arrow);
      else toggle.current?.();
    };
    const up = (e: KeyboardEvent) => {
      // A button acts when the space bar is let go: stopped here, for one inside the player, so it is not pressed as well.
      const on = e.target as HTMLElement | null;
      if (e.key === ' ' && on?.tagName === 'BUTTON' && video.current?.closest('.gv-player')?.contains(on)) e.preventDefault();
    };
    document.addEventListener('keydown', key);
    document.addEventListener('keyup', up);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('keyup', up);
    };
  }, [video]);
  const icon = { viewBox: '0 0 24 24', width: 20, height: 20, 'aria-hidden': true } as const;
  return (
    <div className="gv-over">
      {onToggle && (
        <button type="button" className="gv-ob" aria-label={playing ? 'Pause' : 'Play'} title={playing ? 'Pause' : 'Play'} onClick={onToggle}>
          <svg {...icon} fill="currentColor">
            {playing ? <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /> : <path d="M8 5v14l11-7z" />}
          </svg>
        </button>
      )}
      <button type="button" className="gv-ob" aria-pressed={muted} aria-label={muted ? 'Turn the sound on' : 'Mute'} title={muted ? 'Turn the sound on' : 'Mute'} onClick={() => setMuted(!muted)}>
        <svg {...icon} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor" />
          {muted ? <path d="M16 9.5l5 5M21 9.5l-5 5" /> : <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" />}
        </svg>
      </button>
      {speed && (
        <span className="gv-speed" role="group" aria-label="Playback speed">
          <button type="button" aria-label="Slower" title="Slower" disabled={rate <= SPEEDS[0]} onClick={() => step(-1)}>
            −
          </button>
          <button type="button" className="gv-speed-now" aria-label={`Speed ${rate} times. Press for normal speed`} title="Back to normal speed" onClick={() => step(0)}>
            {rate}×
          </button>
          <button type="button" aria-label="Faster" title="Faster" disabled={rate >= SPEEDS[SPEEDS.length - 1]} onClick={() => step(1)}>
            +
          </button>
        </span>
      )}
    </div>
  );
}
/**
 * Who watched a video, for the team's coaches: a line of numbers, and the names for whoever asks.
 * Nothing shows for someone who may not see it. The person whose video it is, is not counted.
 */
export function ViewerStats({ streamId }: { streamId: number }) {
  const [views, setViews] = useState<{ peak: number; live: string[]; later: string[] } | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    setViews(null);
    setOpen(false);
    let gone = false;
    api.streamViews(streamId).then((v) => !gone && setViews(v), () => {});
    return () => {
      gone = true;
    };
  }, [streamId]);
  if (!views) return null;
  const none = views.live.length === 0 && views.later.length === 0;
  const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;
  return (
    <div className="gv-views">
      <p className="muted small">
        {none ? 'Nobody has been counted watching this yet.' : [views.live.length > 0 && `${people(views.live.length)} watched live${views.peak > 1 ? `, ${views.peak} at once at most` : ''}`, `${views.later.length === 0 ? 'nobody' : people(views.later.length)} since`].filter(Boolean).join(' · ')}
        {!none && (
          <button type="button" className="gv-views-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide names' : 'Who watched'}
          </button>
        )}
      </p>
      {open && (
        <dl className="gv-views-who">
          {views.live.length > 0 && (
            <>
              <dt>Live</dt>
              <dd>{views.live.join(', ')}</dd>
            </>
          )}
          {views.later.length > 0 && (
            <>
              <dt>Since</dt>
              <dd>{views.later.join(', ')}</dd>
            </>
          )}
        </dl>
      )}
    </div>
  );
}
export function FullButton({ full, onClick }: { full: boolean; onClick: () => void }) {
  return (
    <button type="button" className="gv-full" onClick={onClick} aria-label={full ? 'Leave full screen' : 'Full screen'} title={full ? 'Leave full screen' : 'Full screen'}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={full ? 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5' : 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'} />
      </svg>
    </button>
  );
}

/**
 * The slider of a bar for moving through a video, with the time it is at before it. While it is
 * being dragged it shows where it is held, and the video is only moved once the hand rests: moving
 * it at every step would fetch video nobody watches.
 *
 * A long video on a short bar is many seconds to the width of a finger, so the bar alone cannot be
 * exact. Once it is held, sliding away from it, up or down, makes the same sideways movement count
 * for less: a quarter, then a twentieth. With the keys, an arrow is a second and Shift with it a tenth.
 */
export function SeekInput({ value, max, label, say, onSeek, loaded }: { value: number; max: number; label: string; say: (seconds: number) => string; onSeek: (seconds: number) => void; /** How far the video is loaded and ready, in seconds from its start: shown fainter on the bar, past where it is. */ loaded?: number }) {
  const [held, setHeld] = useState<number | null>(null);
  const timer = useRef(0);
  const seek = useRef(onSeek);
  seek.current = onSeek;
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const change = (v: number) => {
    setHeld(v);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setHeld(null);
      seek.current(v);
    }, 150);
  };
  const shown = held ?? Math.min(value, max);
  const share = (n: number) => `${max > 0 ? Math.max(0, Math.min(100, (n / max) * 100)) : 0}%`;
  const within = (v: number) => Math.round(Math.max(0, Math.min(v, max)) * 10) / 10;
  const input = useRef<HTMLInputElement>(null);
  // Held: where the hand was last, where the bar is, and how much sideways movement counts for just now.
  const hold = useRef<{ x: number; mid: number; width: number; v: number } | null>(null);
  const [rate, setRate] = useState<number | null>(null);
  const down = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const r = e.currentTarget.getBoundingClientRect();
    if (r.width <= 0 || max <= 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    input.current?.focus({ preventScroll: true });
    const v = within(((e.clientX - r.left) / r.width) * max);
    hold.current = { x: e.clientX, mid: r.top + r.height / 2, width: r.width, v };
    setRate(1);
    change(v);
  };
  const move = (e: React.PointerEvent<HTMLSpanElement>) => {
    const h = hold.current;
    if (!h) return;
    const away = Math.abs(e.clientY - h.mid);
    const now = away < 50 ? 1 : away < 120 ? 0.25 : 0.05;
    // Kept in full, and rounded only to show: a slow drag is many movements too small to count one at a time.
    h.v = Math.max(0, Math.min(h.v + (e.clientX - h.x) * (max / h.width) * now, max));
    h.x = e.clientX;
    setRate(now);
    change(within(h.v));
  };
  const up = () => {
    hold.current = null;
    setRate(null);
  };
  const keys = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const by = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    change(within(shown + by * (e.shiftKey ? 0.1 : 1)));
  };
  return (
    <>
      <span className="muted small">{say(shown)}</span>
      <span className="gv-scrub">
        <input
          ref={input}
          type="range"
          className="gv-range"
          min={0}
          max={max}
          step={0.1}
          value={shown}
          aria-label={label}
          style={{ '--played': share(shown), '--loaded': share(Math.max(shown, held === null ? (loaded ?? 0) : 0)) } as React.CSSProperties}
          onChange={(e) => change(Number(e.target.value))}
          onKeyDown={keys}
        />
        {/* What the hand holds: laid over the bar, and taller than it, so it is easy to take hold of. */}
        <span className="gv-scrub-pad" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        {rate !== null && (
          <span className="gv-scrub-tip" aria-hidden="true">
            {rate === 1 ? 'Slide up or down for finer control' : rate === 0.25 ? 'Fine · quarter speed' : 'Very fine · 1/20 speed'}
          </span>
        )}
      </span>
    </>
  );
}

/** A number of seconds into a video as the piece it falls in and how far into that piece. */
const markAt = (seconds: number, meta: GameStream) => {
  const s = Math.max(0, Math.min(seconds, meta.segments * meta.segment_seconds - 1));
  return { n: Math.floor(s / meta.segment_seconds), off: s % meta.segment_seconds, s };
};

/**
 * The bar under a video for moving through it. A saved video runs from its start to its end. A
 * live one runs from its start to now, and keeps growing: a viewer can go back to see something
 * again, forward as far as the newest, and straight back to live.
 */
function SeekBar({ at, meta, behind, onSeek, onLive, ahead }: { at: number; meta: GameStream; behind: boolean; onSeek: (seconds: number) => void; onLive: () => void; /** Seconds loaded past where it is, when the player says. */ ahead?: number }) {
  if (meta.segments <= 1) return null;
  const live = meta.status === 'live';
  const total = meta.segments * meta.segment_seconds;
  // Where it really is: watching live that is a few seconds short of the end, with what is in hand showing fainter up to it.
  const shown = Math.min(at, total);
  return (
    <div className="gv-seek">
      <SeekInput value={shown} max={total} loaded={ahead === undefined ? undefined : shown + ahead} label={live ? 'Go back or forward through the broadcast' : 'Move through the video'} say={span} onSeek={onSeek} />
      {!live ? (
        <span className="muted small">{span(meta.segments * meta.segment_seconds)}</span>
      ) : behind ? (
        <button type="button" className="btn small" onClick={onLive}>
          Go to live
        </button>
      ) : (
        <span className="gv-atlive">Live</span>
      )}
    </div>
  );
}

/**
 * Asks how far a live broadcast has got, every two seconds, until told to stop. Only the server
 * saying the broadcast is not there any more counts as it being gone. A question that got no answer
 * (a weak connection, the server busy for a moment) is simply asked again: it is no sign the
 * broadcast has ended, and the viewer is left watching what they have.
 */
function followStream(id: number, onMeta: (s: GameStream) => void, onGone: () => void): () => void {
  let stopped = false;
  let asking = false;
  const ask = () => {
    // One question at a time: on a slow connection they would otherwise pile up, and answer out of order.
    if (asking) return;
    asking = true;
    api
      .stream(id)
      .then(
        (s) => !stopped && onMeta(s),
        (e) => {
          const status = (e as { status?: number })?.status;
          if (!stopped && (status === 404 || status === 403)) {
            stopped = true;
            window.clearInterval(t);
            onGone();
          }
        },
      )
      .finally(() => (asking = false));
  };
  const t = window.setInterval(ask, 2000);
  return () => {
    stopped = true;
    window.clearInterval(t);
  };
}

/** A video whose pieces join up, played as one. */
function JoinedVideo({ stream, onGone, onFail, full, toggleFull }: { stream: GameStream; onGone?: () => void; /** Given up on: why, and whether it was playing. */ onFail: (why: string, playing: boolean) => void; full: boolean; toggleFull: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [meta, setMeta] = useState(stream);
  // Where playing starts from: moving through the video starts it again from there. `follow` is
  // watching live, kept near the newest; going back through a live broadcast turns it off.
  const [start, setStart] = useState({ from: stream.status === 'live' ? Math.max(0, stream.segments - LIVE_BACK) : 0, off: 0, follow: stream.status === 'live' });
  const from = start.from;
  const [at, setAt] = useState(from);
  // How far in it is, in whole seconds: what the bar shows.
  const [secs, setSecs] = useState(from * stream.segment_seconds);
  const [waiting, setWaiting] = useState(false);
  // Seconds loaded past where it is.
  const [ahead, setAhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [over, setOver] = useState(false);
  const live = meta.status === 'live';
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const player = useRef<JoinedPlayer | null>(null);
  // Play was refused because nobody has pressed anything yet: the button comes back. Anything else (the video moved on while it was starting) is not a stop.
  const refused = (e: unknown) => (e as Error)?.name === 'NotAllowedError' && setPlaying(false);
  // How many times lately the player has given up and been started again, when it last did, and at which piece.
  const fails = useRef(0);
  const failedAt = useRef({ when: 0, n: -1 });
  // How far the stream has got, asked again while it is live.
  useEffect(() => {
    if (meta.status !== 'live') return;
    return followStream(stream.id, setMeta, () => (setOver(true), onGone?.()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream.id, meta.status]);
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    const made = joinedPlayer(el, metaRef.current, from, start.follow, (p) => {
      if (p.failed) {
        // One piece that will not play (the camera changed under it, say) is no reason to watch the rest piece by piece,
        // with a stop at every join. The player starts again from the piece it stopped at, which a fresh one can often play,
        // and from the one after if that piece stops it twice. Only when it keeps failing in a short while is it given up on:
        // a stumble now and then through a long game does not add up to that.
        const m = metaRef.current;
        const last = failedAt.current;
        if (Date.now() - last.when > 60_000) fails.current = 0;
        if ((fails.current += 1) > 4) return onFail(p.why || '', playingRef.current);
        const n = p.next ?? Math.max(0, m.segments - 2);
        const to = Math.max(0, Math.min(n === last.n ? n + 1 : n, m.segments - 1));
        failedAt.current = { when: Date.now(), n };
        return setStart({ from: to, off: 0, follow: start.follow });
      }
      // The broadcaster turned the device: the video carries on from there in a player of its own, the right way up.
      if (p.turned !== undefined) return setStart({ from: p.turned, off: 0, follow: start.follow });
      if (p.piece !== undefined) setAt(Math.min(p.piece, Math.max(0, metaRef.current.segments - 1)));
      if (p.at) setSecs(Math.floor((p.at.n + (p.through ?? Math.min(p.at.off / metaRef.current.segment_seconds, 0.999))) * metaRef.current.segment_seconds));
      if (p.waiting !== undefined) setWaiting(p.waiting);
      if (p.ahead !== undefined) setAhead(p.ahead);
      if (p.ended) {
        setPlaying(false);
        // A broadcast that was not saved is gone once it has played out.
        setOver(!metaRef.current.saved);
      }
    }, { offset: start.off });
    if (!made) return onFail(cannotJoin(metaRef.current), playingRef.current);
    player.current = made;
    if (playingRef.current) el.play().catch(refused);
    return () => {
      player.current = null;
      made.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);
  useEffect(() => player.current?.more(meta), [meta]);
  const toLive = () => {
    const n = Math.max(0, metaRef.current.segments - LIVE_BACK);
    setOver(false);
    setAt(n);
    setSecs(n * metaRef.current.segment_seconds);
    setStart({ from: n, off: 0, follow: true });
  };
  const seek = (seconds: number) => {
    const m = metaRef.current;
    // Dragged to the end of a live broadcast is asking for live.
    if (m.status === 'live' && seconds >= (m.segments - 2) * m.segment_seconds) return toLive();
    const to = markAt(seconds, m);
    setOver(false);
    setAt(to.n);
    setSecs(to.s);
    // Somewhere already loaded is simply moved to. Anywhere else, the video starts again from there.
    if (!start.follow && player.current?.seek(to)) return;
    setStart({ from: to.n, off: to.off, follow: false });
  };
  const play = () => {
    setPlaying(true);
    video.current?.play().catch(refused);
  };
  const pause = () => {
    setPlaying(false);
    video.current?.pause();
  };
  return (
    <>
      <div className={`gv-screen ${live ? 'live' : ''}`}>
        <video ref={video} playsInline data-n={at} data-joined="" onClick={() => !over && (playing ? pause() : play())} onPlay={() => setPlaying(true)} onPause={() => video.current && !video.current.ended && setPlaying(false)} />
        {live && !over && <span className="gv-badge">LIVE</span>}
        {!playing && !over && (
          <button type="button" className="gv-play" onClick={play} aria-label="Play">
            ▶
          </button>
        )}
        {waiting && playing && !over && <span className="gv-wait">Waiting for the next few seconds…</span>}
        {over && <span className="gv-wait">This broadcast has ended.</span>}
        {!over && <PlayButtons video={video} playing={playing} onToggle={playing ? pause : play} speed={!(live && start.follow)} />}
        <FullButton full={full} onClick={toggleFull} />
      </div>
      {!over && <SeekBar at={secs} ahead={ahead} meta={meta} behind={live && !start.follow && at < meta.segments - LIVE_BACK - 2} onSeek={seek} onLive={toLive} />}
    </>
  );
}

/** A video played piece by piece, each a small video of its own. */
function PieceVideo({ stream, onGone, why, full, toggleFull, go }: { stream: GameStream; onGone?: () => void; /** Why a video that could have been one is being played in pieces. */ why?: string; full: boolean; toggleFull: () => void; /** It was already playing, another way: it carries on. */ go?: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  // Where the piece showing begins on the player's own clock: a piece of a joined video keeps the time it had in the whole, so it does not begin at nought.
  const base = useRef(0);
  const refused = (e: unknown) => (e as Error)?.name === 'NotAllowedError' && setPlaying(false);
  const [meta, setMeta] = useState(stream);
  const [at, setAt] = useState(stream.status === 'live' ? Math.max(0, stream.segments - 2) : 0);
  // How far into the piece showing, in whole seconds, and where a piece on its way is to start from.
  const [off, setOff] = useState(0);
  const startAt = useRef(0);
  const [waiting, setWaiting] = useState(false);
  const [playing, setPlaying] = useState(!!go);
  const [over, setOver] = useState(false);
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const live = meta.status === 'live';
  // How far the stream has got, asked again while it is live.
  useEffect(() => {
    if (meta.status !== 'live') return;
    return followStream(stream.id, setMeta, () => (setOver(true), onGone?.()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream.id, meta.status]);
  // The piece to show: fetched whole, then played. The player itself never holds a connection
  // open, which a video element pointed straight at the server can do long after it is gone.
  const loaded = useRef(-1);
  const blobUrl = useRef('');
  // Where the pieces come from is the server's to say.
  const pieces = useRef(pieceFetcher(stream)).current;
  const fetchPiece = pieces.whole;
  useEffect(() => pieces.know(meta), [pieces, meta]);
  const here = useRef(true);
  const playingRef = useRef(playing);
  playingRef.current = playing;
  useEffect(() => {
    const el = video.current;
    if (!el || over) return;
    if (at >= meta.segments) {
      if (meta.status === 'live') setWaiting(true);
      else {
        setPlaying(false);
        setOver(meta.segments > 0 && !meta.saved);
      }
      return;
    }
    if (loaded.current === at) return;
    loaded.current = at;
    setWaiting(false);
    fetchPiece(at)
      .then((piece) => piece ?? Promise.reject(new Error('gone')))
      .then(
        (piece) => {
          // Moved on, or left, while it was on its way.
          if (!here.current || loaded.current !== at) return;
          if (blobUrl.current) URL.revokeObjectURL(blobUrl.current);
          blobUrl.current = URL.createObjectURL(piece);
          el.setAttribute('data-n', String(at));
          el.src = blobUrl.current;
          // Starting part-way into it: set once the player knows the piece.
          const into = startAt.current;
          startAt.current = 0;
          // Not known until it plays: the first time the player gives is where this piece begins.
          base.current = -1;
          el.addEventListener(
            'loadeddata',
            () => {
              if (el.getAttribute('data-n') !== String(at) || !into) return;
              base.current = el.currentTime;
              el.currentTime = base.current + into;
            },
            { once: true },
          );
          if (playingRef.current) el.play().catch(refused);
        },
        () => here.current && loaded.current === at && next(),
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at, meta.segments, meta.status, over]);
  useEffect(() => {
    here.current = true;
    const el = video.current;
    return () => {
      here.current = false;
      if (el) {
        el.pause();
        el.removeAttribute('src');
        el.load();
      }
      if (blobUrl.current) URL.revokeObjectURL(blobUrl.current);
    };
  }, []);
  // Watching live, kept near the newest. Going back through a live broadcast turns it off.
  const [follow, setFollow] = useState(stream.status === 'live');
  const followRef = useRef(follow);
  followRef.current = follow;
  const next = () => {
    const m = metaRef.current;
    startAt.current = 0;
    setOff(0);
    // Fallen far behind a live stream while watching it live: jump back near the front.
    setAt((n) => (m.status === 'live' && followRef.current && m.segments - n > 6 ? m.segments - 2 : n + 1));
  };
  const toLive = () => {
    setOver(false);
    setFollow(true);
    startAt.current = 0;
    setOff(0);
    setAt(Math.max(0, metaRef.current.segments - 2));
  };
  const seek = (seconds: number) => {
    const m = metaRef.current;
    if (m.status === 'live' && seconds >= (m.segments - 2) * m.segment_seconds) return toLive();
    const to = markAt(seconds, m);
    const el = video.current;
    setOver(false);
    setFollow(false);
    setOff(to.off);
    // Within the piece that is showing, it is simply moved. Another piece starts from there once it is in.
    if (el && to.n === at && el.getAttribute('data-n') === String(at)) el.currentTime = to.off;
    else startAt.current = to.off;
    setAt(to.n);
  };
  const onTime = () => {
    const el = video.current;
    if (!el || el.getAttribute('data-n') !== String(at) || startAt.current) return;
    // Where this piece begins on the player's clock, which is not nought for a piece of a joined video.
    // The player says nought as a piece loads, and only then where the piece really begins.
    if (base.current < 0) {
      if (el.currentTime === 0) return setOff(0);
      base.current = el.currentTime;
    }
    setOff(Math.max(0, Math.min(Math.floor(el.currentTime - base.current), meta.segment_seconds - 1)));
  };
  const play = () => {
    setPlaying(true);
    video.current?.play().catch(refused);
  };
  const pause = () => {
    setPlaying(false);
    video.current?.pause();
  };
  return (
    <>
      <div className={`gv-screen ${live ? 'live' : ''}`}>
        <video ref={video} playsInline onClick={() => !over && (playing ? pause() : play())} onEnded={next} onError={next} onTimeUpdate={onTime} onPlay={() => setPlaying(true)} onPause={() => video.current && !video.current.ended && setPlaying(false)} />
        {live && !over && <span className="gv-badge">LIVE</span>}
        {!playing && !over && (
          <button type="button" className="gv-play" onClick={play} aria-label="Play">
            ▶
          </button>
        )}
        {waiting && playing && <span className="gv-wait">Waiting for the next few seconds…</span>}
        {over && <span className="gv-wait">This broadcast has ended.</span>}
        {!over && <PlayButtons video={video} playing={playing} onToggle={playing ? pause : play} speed={!live} />}
        <FullButton full={full} onClick={toggleFull} />
      </div>
      {!over && <SeekBar at={at * meta.segment_seconds + off} meta={meta} behind={live && !follow && at < meta.segments - 3} onSeek={seek} onLive={toLive} />}
      {why && <p className="muted small gv-why">Playing a few seconds at a time, with a short stop between, because {why}.</p>}
    </>
  );
}

/** Who around a team may watch its live video and who may broadcast, person by person. */
export function StreamPeople({ teamId }: { teamId: number }) {
  const [people, setPeople] = useState<{ save: boolean; people: StreamPerson[] } | null>(null);
  const [error, setError] = useState('');
  const failed = (e: unknown) => setError((e as Error).message);
  useEffect(() => {
    setPeople(null);
    api.streamPeople(teamId).then(setPeople, failed);
  }, [teamId]);
  const setPerson = (p: StreamPerson, change: { watch?: boolean; broadcast?: boolean }) => api.setStreamPerson(teamId, p.id, change).then(setPeople, failed);
  return (
    <>
      <p className="muted small">
        Games can be broadcast live from a phone or tablet, from the game's own page. The team's coaches can always watch and broadcast. For its parents, family and friends, you choose person by person.{' '}
        {people && (people.save ? 'This team may save its game video.' : 'Saving game video is not turned on for this team: the administrator decides which teams may keep video.')}
      </p>
      {error && <p className="error">{error}</p>}
      {!people ? (
        <p className="muted">Loading…</p>
      ) : people.people.length === 0 ? (
        <p className="muted">Nobody is on this team's list of parents, family and friends yet.</p>
      ) : (
        <div className="table-scroll">
          <table className="table gv-people">
            <thead>
              <tr>
                <th>Person</th>
                <th>Watch live</th>
                <th>Broadcast</th>
              </tr>
            </thead>
            <tbody>
              {people.people.map((p) => (
                <tr key={p.id}>
                  <td>
                    {p.name}{' '}
                    <span className="muted small">
                      {p.kind}
                      {p.joined ? '' : ' · no account yet'}
                    </span>
                  </td>
                  <td>
                    <input type="checkbox" aria-label={`${p.name} may watch live video`} checked={p.watch} onChange={(e) => setPerson(p, { watch: e.target.checked })} />
                  </td>
                  <td>
                    <input type="checkbox" aria-label={`${p.name} may broadcast`} checked={p.broadcast} onChange={(e) => setPerson(p, { broadcast: e.target.checked })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/** A small picture from early in a video file, to show the video by. Null when this browser cannot show the file. */
function pictureOf(file: File): Promise<Blob | null> {
  return new Promise((done) => {
    const el = document.createElement('video');
    const url = URL.createObjectURL(file);
    const end = (b: Blob | null) => {
      window.clearTimeout(timer);
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
      done(b);
    };
    const timer = window.setTimeout(() => end(null), 8000);
    el.muted = true;
    el.playsInline = true;
    el.preload = 'auto';
    el.onerror = () => end(null);
    el.onloadeddata = () => (el.currentTime = Math.min(2, (el.duration || 0) / 2));
    el.onseeked = () => {
      if (!el.videoWidth) return end(null);
      const c = document.createElement('canvas');
      c.width = 480;
      c.height = Math.round((480 * el.videoHeight) / el.videoWidth);
      c.getContext('2d')?.drawImage(el, 0, 0, c.width, c.height);
      c.toBlob((b) => end(b), 'image/jpeg', 0.72);
    };
    el.src = url;
  });
}

/**
 * Brings a video file from this device in as a saved video of a game. The file is cut into
 * pieces here and sent a piece at a time. It is an upload of the site's (uploads.ts), so it
 * carries on when this page is left, for as long as the site stays open.
 */
function BringIn({ teamId, planId, title, onDone }: { teamId: number; planId?: number; title: string; onDone: (note: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const where = `bring:${teamId}:${planId ?? 0}`;
  const uploads = useUploads(where, (e) => {
    if (e.ok) onDone(e.note);
    else setError(e.error);
  });
  const bring = (file: File) => {
    setError('');
    const named = title || (planId ? '' : file.name.replace(/\.[^.]+$/, ''));
    startUpload({
      where,
      name: file.name,
      work: async (w) => {
        // The stream being filled: thrown away if the upload is cancelled or fails.
        let id = 0;
        const discard = () => {
          if (id) api.endStream(id, false).catch(() => {});
          id = 0;
        };
        w.onCancel(discard);
        const picture = pictureOf(file);
        try {
          const today = new Date();
          const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
          const stream = await bringInVideo(
            file,
            async (mime, pieceSeconds) => {
              const r = await api.startStream({ team_id: teamId, plan_id: planId, title: named, mime, date, layout: 'joined', upload: true, piece_seconds: pieceSeconds });
              id = r.stream.id;
              // Cancelled while the server was being asked.
              if (w.stopped()) discard();
              return r;
            },
            // The whole of it is taken to be as heavy, piece for piece, as what has gone so far, and before any has, as heavy as the file.
            (b) => b.of > 0 && w.report({ sent: b.bytes, of: b.sent > 0 ? (b.bytes / b.sent) * b.of : file.size, share: b.sent / b.of }),
            w.stopped,
          );
          const shot = await picture;
          if (shot) await api.sendPoster(stream.id, shot);
          const r = await api.endStream(stream.id, true, stream.seconds);
          id = 0;
          const game = stream.game ? `${stream.game.title || 'this game'}${stream.game.date ? ` (${stream.game.date})` : ''}` : '';
          return { note: r.saved ? `The video was added${game ? ` to ${game}` : ', not tied to a game'}. It is in the Filmroom too, where it can be cut into clips.` : 'The video could not be kept: saving video is not turned on for this team.' };
        } catch (e) {
          discard();
          throw e;
        }
      },
    });
  };
  return (
    <div className="gv-bring">
      <input
        ref={input}
        type="file"
        accept="video/mp4,video/quicktime,.mp4,.m4v,.mov"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) bring(f);
        }}
      />
      {uploads.length > 0 ? (
        <UploadCards jobs={uploads} />
      ) : (
        <div className="gv-actions">
          <button type="button" className="btn" onClick={() => input.current?.click()}>
            Add a video from this device
          </button>
          <span className="muted small">An MP4 or MOV file, as phones and cameras make. It is added as it is, and can be cut into clips like one recorded here.</span>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/**
 * One saved video as a card, the way Resources shows its things: a picture from the game to
 * press and play, what it is, and what can be done with it (`children`).
 */
export function GameVideoCard({ stream: s, onPlay, playLabel = 'Play', children }: { stream: GameStream; onPlay: () => void; playLabel?: string; children?: ReactNode }) {
  return (
    <div className="res-card kind-video game-video">
      <button type="button" className="res-preview" onClick={onPlay} title="Play">
        {s.has_poster ? (
          <img className="res-thumb gv-poster" src={`/api/streams/${s.id}/poster`} alt="" loading="lazy" />
        ) : (
          <span className="res-thumb site">
            <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3.5 7h11v10h-11zM14.5 10.500l6-3v9l-6-3" />
            </svg>
            Game video
          </span>
        )}
        <span className="res-play" aria-hidden="true">
          ▶
        </span>
        <span className="gv-length">{span(s.seconds)}</span>
      </button>
      <div className="res-info">
        <strong className="res-title">{s.title || 'Game video'}</strong>
        <span className="muted small">
          {day(s.started_at)} · {mb(s.bytes)} · from {s.by}
        </span>
        <div className="res-actions">
          {playLabel === 'Play' ? (
            <button type="button" className="btn small icon-btn" onClick={onPlay} aria-label={`Play ${s.title || 'Game video'}`} title="Play">
              <PlayIcon />
            </button>
          ) : (
            <button type="button" className="btn small" onClick={onPlay}>
              {playLabel}
            </button>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}

/**
 * The video of a game: what is live, going live from this device, and what was saved. With a
 * `planId` it is that game's alone. Without one it is whatever the team has live, and a broadcast
 * started here is filed under the team's game of the day.
 */
export default function GameVideo({ teamId, planId, title = '', when, cast, onCastEnd }: { teamId: number; planId?: number; title?: string; /** When the game is, for the broadcast screen. */ when?: string; /** Asked to go straight to broadcasting from this device. */ cast?: boolean; /** The broadcast asked for with `cast` is over, or was called off. */ onCastEnd?: () => void }) {
  const [list, setList] = useState<StreamList | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [casting, setCasting] = useState(false);
  const [watching, setWatching] = useState<GameStream | null>(null);
  // Clips go to the Filmroom, so they are made here by whoever has one: a coach, on a plan that includes it. Not on a follower's page, where there is no Filmroom to go to.
  const app = useApp() as ReturnType<typeof useApp> | null;
  const clips = !!app && app.user.features?.filmroom !== false;
  const remove = async (v: GameStream) => {
    if (!(await confirmDeleteVideo(v))) return;
    api.deleteStream(v.id).then(load, () => {});
  };
  const load = useCallback(
    () =>
      api.streams(teamId).then(
        (l) => {
          setList(l);
          // A video saved before its true length was kept has it worked out now, and the list is read again with it.
          measureStreams(l.saved).then((any) => void (any && api.streams(teamId).then(setList, () => {})));
        },
        (e) => setError((e as Error).message),
      ),
    [teamId],
  );
  useEffect(() => {
    load();
    // Someone going live, or stopping, shows at once.
    window.addEventListener('dime:news', load);
    const timer = window.setInterval(load, 20_000);
    return () => {
      window.removeEventListener('dime:news', load);
      window.clearInterval(timer);
    };
  }, [load]);
  // Asked to broadcast, and allowed to: straight to the camera.
  const mayCast = !!list?.can.broadcast;
  useEffect(() => {
    if (cast && mayCast) setCasting(true);
  }, [cast, mayCast]);
  if (!list) return error ? <p className="error">{error}</p> : <p className="muted">Loading…</p>;
  const { can } = list;
  const ofGame = (s: GameStream) => !planId || s.plan_id === planId;
  const live = list.live.filter(ofGame);
  const elsewhere = list.live.filter((s) => !ofGame(s));
  const saved = list.saved.filter(ofGame);
  const goLive = (
    <button type="button" className="btn primary gv-go" title="Uses this device's camera and microphone. You choose whether the video is kept before you go live." onClick={() => (setNotice(''), setCasting(true))}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8.1 15.9a5.5 5.5 0 0 1 0-7.800M15.9 8.100a5.500 5.500 0 0 1 0 7.800M5.300 18.700a9.500 9.500 0 0 1 0-13.400M18.700 5.300a9.500 9.500 0 0 1 0 13.400" />
      </svg>
      Broadcast from this device
    </button>
  );
  return (
    <div className="gv">
      {error && <p className="error">{error}</p>}
      {notice && <p className="notice">{notice}</p>}
      {casting ? (
        <Broadcast
          teamId={teamId}
          planId={planId}
          title={title}
          when={when}
          canSave={can.save}
          full={can.full}
          onDone={(note) => {
            setCasting(false);
            setNotice(note);
            load();
            onCastEnd?.();
          }}
        />
      ) : (
        <>
          {/* Going live from this device. With nothing on air the button is in the box that says so; with something on air it stands above it. */}
          {can.broadcast && live.length > 0 && <div className="gv-top">{goLive}</div>}
          {live.length === 0 ? (
            <section className="card cx-card fam-now gv-none" aria-label="Broadcast">
              <BroadcastHead />
              {/* The picture on one side, and on the other what is so and what can be done about it. */}
              <div className="gv-none-body">
                <div className="gv-none-art">
                  <BroadcastArt />
                </div>
                <div className="gv-none-text">
                  <strong>{planId ? 'This game is not live right now.' : 'Nothing is live right now.'}</strong>
                  <span className="muted">{can.watch ? 'When someone broadcasts it, the video shows here to watch.' : 'Watching live video has not been turned on for you on this team.'}</span>
                  {elsewhere.length > 0 && <span className="muted small">Another of this team's games is being broadcast now: {elsewhere.map((s) => s.title || 'a game').join(', ')}.</span>}
                  {can.broadcast && goLive}
                  {can.plan_locked && <span className="muted small">Live broadcasting is not on the plan you coach under. Ask whoever runs your organization about it.</span>}
                </div>
              </div>
            </section>
          ) : (
            live.map((s) => (
              <div key={s.id} className="card gv-live">
                <h2>
                  {s.title || 'Live now'} <span className="muted small">from {s.by}</span>
                </h2>
                <StreamPlayer stream={s} onGone={load} />
              </div>
            ))
          )}
        </>
      )}
      {can.coach && !casting && (
        <div className="card">
          <h2>Saved video{planId ? ' of this game' : ''}</h2>
          <p className="muted small">
            {can.save ? '' : can.full ? 'This account\u2019s storage is full: no more video can be saved until some space is freed.' : 'Saving video is not turned on for this team: the administrator decides which teams may keep video.'}
            {list.free_bytes !== undefined && Number.isFinite(list.free_bytes) && `${can.save ? '' : ' '}The site has ${mb(list.free_bytes)} of room left.`}
          </p>
          {saved.length === 0 ? (
            <p className="muted">No saved video yet.</p>
          ) : (
            <div className="res-grid gv-saved">
              {saved.map((s) => (
                <GameVideoCard key={s.id} stream={s} onPlay={() => setWatching(s)}>
                  <button type="button" className="btn small icon-btn danger res-remove" aria-label={`Delete ${s.title || 'Game video'}`} title="Delete" onClick={() => remove(s)}>
                    <BinIcon />
                  </button>
                </GameVideoCard>
              ))}
            </div>
          )}
          {can.save && (
            <BringIn
              teamId={teamId}
              planId={planId}
              title={title}
              onDone={(note) => {
                setNotice(note);
                load();
              }}
            />
          )}
        </div>
      )}
      {watching && (
        <Modal title={watching.title || 'Game video'} onClose={() => setWatching(null)} wide>
          {clips ? (
            <Suspense fallback={<p className="muted">Loading…</p>}>
              <ClipWatch stream={watching} teamId={teamId} filmroom />
            </Suspense>
          ) : (
            <StreamPlayer stream={watching} />
          )}
          <p className="muted small">
            {day(watching.started_at)} · {span(watching.seconds)} · from {watching.by}
          </p>
          <ViewerStats streamId={watching.id} />
        </Modal>
      )}
    </div>
  );
}
