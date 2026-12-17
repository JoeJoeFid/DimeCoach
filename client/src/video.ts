// How live video leaves this device, and how it is fetched and played.
//
// The pages that show video know nothing of where it is kept. The server says how a broadcast is
// to be sent (`send`) and how a stream is to be watched (`watch`), and what is here does it:
//
//   'server'  each piece goes to, and comes from, the site itself.
//   'links'   the site hands out short-lived links, and each piece goes straight to, and comes
//             straight from, where the video is kept.
//
// The pieces come in one of two layouts (server/streams.js says more):
//
//   'joined'    one recording that never stops, cut cleanly (mp4boxes.ts), played as one unbroken
//               video. Used whenever this browser's recorder puts out video that can be cut.
//   'separate'  each piece recorded on its own and played on its own. A moment is lost at every
//               join. What every browser can do, and what older saved video is.
//
// A broadcast is always the same few things to the page: start it, stop it, change its quality,
// and hear how it is getting on. Another way of broadcasting later would be another `Broadcaster`.
import { api, type GameStream } from './api';
import { QUALITIES, type Quality } from './castQuality';
import { spanOf, cutter, framesIn, shapeOf, turnedInit, videoTrack } from './mp4boxes';
import { LOOK, turnBetween, type Turn } from './upright';
import { Unfit, fileSource, prepareVideo } from './mp4file';

/** How a broadcast is getting on: pieces that have gone out, and pieces still waiting to. */
export interface Signal {
  sent: number;
  behind: number;
  /** Bits a second the last piece went out at. Only said when a piece has just gone. */
  rate?: number;
  /** How many times faster than it was made the last piece went out: its seconds of video against the time it took to send. */
  ahead?: number;
  /** A piece did not go in the time it was given, and was let go. */
  stalled?: boolean;
  /** How many people are watching, when the server has said. */
  watching?: number;
  /** Pictures a second the recorder has been making, and what the camera has been giving it. Only said where both can be counted. */
  made?: number;
  given?: number;
  /** Set when the broadcast cannot go on: it was ended elsewhere, or has run as long as it may. */
  error?: string;
}
export { PICKS, QUALITIES, RUNGS, STRAIN_PIECES, TEST_BYTES, TEST_MS, autoStart, autoStep, autoTested, startAt, strained, testFor, wantsTest, type Auto, type Quality } from './castQuality';
/** What to ask a camera for at a quality. A camera that cannot do it gives the nearest it can. */
export const cameraSize = (q: Quality) => ({ width: { ideal: QUALITIES[q].width }, height: { ideal: QUALITIES[q].height } });
const resize = (m: MediaStream | null, q: Quality) => m?.getVideoTracks()[0]?.applyConstraints(cameraSize(q)).catch(() => {}) ?? Promise.resolve();
const bits = (q: Quality) => ({ videoBitsPerSecond: QUALITIES[q].video, audioBitsPerSecond: QUALITIES[q].audio });

/** Which way up the device is held, in degrees. A turn of the device changes it, on a phone or tablet. */
const turnedTo = () => Number(screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 0);
/** Calls back when the device is turned. Returns what stops it. */
const onTurn = (then: () => void) => {
  window.addEventListener('orientationchange', then);
  screen.orientation?.addEventListener?.('change', then);
  return () => {
    window.removeEventListener('orientationchange', then);
    screen.orientation?.removeEventListener?.('change', then);
  };
};

/** A small square of greys of what a video is showing now, or nothing when it is showing nothing or cannot be read. */
function greyOf(v: HTMLVideoElement): Uint8Array | null {
  if (!v.videoWidth) return null;
  try {
    const c = document.createElement('canvas');
    c.width = c.height = LOOK;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (!g) return null;
    g.drawImage(v, 0, 0, LOOK, LOOK);
    const px = g.getImageData(0, 0, LOOK, LOOK).data;
    const out = new Uint8Array(LOOK * LOOK);
    for (let i = 0; i < out.length; i++) out[i] = (px[i * 4] * 2 + px[i * 4 + 1] * 5 + px[i * 4 + 2]) >> 3;
    return out;
  } catch {
    return null;
  }
}
/** The first picture of a recording, from its opening part and first fragment, as a small square of greys. Nothing when it cannot be played here in a moment. */
function firstPicture(init: Uint8Array, frag: Uint8Array, type: string): Promise<Uint8Array | null> {
  return new Promise((done) => {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
    document.body.appendChild(v);
    const url = URL.createObjectURL(new Blob([init as BlobPart, frag as BlobPart], { type }));
    let over = false;
    const end = (out: Uint8Array | null) => {
      if (over) return;
      over = true;
      window.clearTimeout(timer);
      v.pause();
      v.removeAttribute('src');
      v.load();
      v.remove();
      URL.revokeObjectURL(url);
      done(out);
    };
    const timer = window.setTimeout(() => end(null), 2500);
    const grab = () => end(greyOf(v));
    v.onerror = () => end(null);
    const framed = v as HTMLVideoElement & { requestVideoFrameCallback?: (then: () => void) => number };
    if (framed.requestVideoFrameCallback) framed.requestVideoFrameCallback(grab);
    else v.ontimeupdate = () => v.currentTime > 0 && grab();
    v.src = url;
    v.play().catch(() => {});
  });
}
/**
 * How far an iPhone or iPad's back camera records its picture turned from the way the device is held, where
 * that could not be seen by looking: its sensor lies as the device does when held on its side with the camera
 * end to the left. Nothing for any other device or camera, and nothing where the shape of the recording does
 * not bear it out (`swapped`: the recording is tall where the picture seen is wide, or the other way about).
 */
function sensorTurn(camera: MediaStream | null, swapped: boolean): Turn {
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!apple || camera?.getVideoTracks()[0]?.getSettings().facingMode !== 'environment') return 0;
  const want = ((((90 - turnedTo()) % 360) + 360) % 360) as Turn;
  return (want % 180 !== 0) === swapped ? want : 0;
}

export interface Broadcaster {
  start: () => void;
  /** Stops the camera's recording. Waits for what is still waiting to go out, unless told not to. */
  stop: (wait?: boolean) => Promise<void>;
  /** Changes how sharp the picture is, from here on, without ending the broadcast. */
  quality: (q: Quality) => Promise<void>;
  /**
   * The whole broadcast as a video file, once it has stopped, when it was asked to keep one on
   * this device. More than one file when the quality was changed along the way: a video file is
   * one size of picture from start to end, so each change begins a new one.
   */
  recording: () => Blob[];
}
/** How the server said to send a broadcast's pieces. */
export type SendHow = 'server' | 'links';
export type Layout = 'joined' | 'separate';

// ---------- Sending ----------

class Refused extends Error {}
interface Sender {
  /** Sends an opening part of a joined video: the one the pieces after it carry on from. */
  init: (part: Blob, stop?: AbortSignal) => Promise<void>;
  /** Sends piece `n`. Returns how many pieces the server now has. `stop` gives up on it part-way. */
  piece: (n: number, piece: Blob, stop?: AbortSignal) => Promise<number>;
  /** How long the last piece's own bytes took to go, in milliseconds, where that can be told apart from the asking and the counting around it. */
  took?: () => number;
  /** How many people are watching, as the server last said when it took a piece. */
  watching: () => number | undefined;
}
// Either throws `Refused` when the broadcast cannot go on, and anything else when it is worth trying again.

const refusals = /ended|longest|room/;
const toServer = (id: number): Sender => {
  let watching: number | undefined;
  const post = async (piece: Blob, init: boolean, stop?: AbortSignal) => {
    try {
      const said = await api.sendSegment(id, piece, init, stop);
      if (typeof said.watching === 'number') watching = said.watching;
    } catch (e) {
      throw refusals.test((e as Error).message) ? new Refused((e as Error).message) : e;
    }
  };
  return { watching: () => watching, init: (part, stop) => post(part, true, stop), piece: (n, piece, stop) => post(piece, false, stop).then(() => n + 1) };
};
const byLinks = (id: number, type: string): Sender => {
  // Links are asked for a few at a time, ahead of the pieces they are for.
  let links = new Map<number, string>();
  const ask = async (init = false, stop?: AbortSignal) => {
    const r = await api.sendLinks(id, init, stop);
    if (r.status === 400 || r.status === 404) throw new Refused(r.error || 'This broadcast has ended.');
    if (!r.links?.length) throw new Error(r.error || 'No links');
    links = new Map(r.links.map((l) => [l.n, l.url]));
    return r;
  };
  let took = 0;
  let watching: number | undefined;
  const put = async (url: string, body: Blob, stop?: AbortSignal) => {
    const began = Date.now();
    const res = await fetch(url, { method: 'PUT', headers: { 'Content-Type': type }, body, signal: stop });
    took = Date.now() - began;
    if (res.ok) return;
    // A link that has run out, or been refused: the next try asks for fresh ones.
    links.clear();
    throw new Error(`The video store answered ${res.status}`);
  };
  const ended = (said: { status: number; error?: string }) => said.status === 404 || (said.status === 400 && refusals.test(said.error || ''));
  return {
    took: () => took,
    watching: () => watching,
    init: async (part, stop) => {
      const r = await ask(true, stop);
      if (!r.init) throw new Error('No link for the opening part');
      await put(r.init, part, stop);
      const said = await api.sentPiece(id, 'init', stop);
      if (ended(said)) throw new Refused(said.error || 'This broadcast has ended.');
      if (said.status !== 200) throw new Error(said.error || 'Not counted');
    },
    piece: async (n, piece, stop) => {
      if (!links.has(n)) {
        const r = await ask(false, stop);
        // The server counts the pieces. Where this device has lost count, it carries on from the server's.
        if (!links.has(n)) n = r.links![0].n;
      }
      await put(links.get(n)!, piece, stop);
      const said = await api.sentPiece(id, n, stop);
      if (ended(said)) throw new Refused(said.error || 'This broadcast has ended.');
      if (typeof said.watching === 'number') watching = said.watching;
      // Too large to keep: this piece is let go and the broadcast carries on.
      if (said.status === 413) return n;
      if (said.status !== 200 || typeof said.segments !== 'number') {
        links.clear();
        throw new Error(said.error || 'Not counted');
      }
      return said.segments;
    },
  };
};

/**
 * How long a piece of a broadcast is given to go out before it is given up on: as long as it would
 * take on a connection far too slow to broadcast over, and never less than a quarter of a minute.
 * Without it, one piece stuck on a connection that has gone quiet holds up every piece behind it.
 */
const patience = (bytes: number) => Math.max(15_000, Math.min(45_000, (bytes * 8) / 250));

/** What is waiting to go out, sent in the order it was made and one at a time, whatever made it. */
function outbox(stream: GameStream, how: SendHow, type: string, onSignal: (s: Signal) => void, onRefused: () => void) {
  const send = how === 'links' ? byLinks(stream.id, type.split(';')[0]) : toServer(stream.id);
  const st = { queue: [] as { init: boolean; blob: Blob }[], sending: false, sent: 0, next: 0, dead: false };
  const waiting = () => st.queue.filter((q) => !q.init).length;
  const tell = (error?: string, more: { rate?: number; ahead?: number; stalled?: boolean } = {}) => onSignal({ sent: st.sent, behind: waiting(), error, watching: send.watching(), ...more });
  const pump = async () => {
    if (st.sending) return;
    st.sending = true;
    while (st.queue.length > 0 && !st.dead) {
      const item = st.queue[0];
      const more: { rate?: number; ahead?: number; stalled?: boolean } = {};
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), patience(item.blob.size));
      const began = Date.now();
      try {
        if (item.init) await send.init(item.blob, stop.signal);
        else {
          st.next = await send.piece(st.next, item.blob, stop.signal);
          st.sent += 1;
          // The speed is of the piece's own bytes going. Asking for a link and having the piece counted take as long on any connection.
          more.rate = (item.blob.size * 8000) / Math.max(1, send.took?.() || Date.now() - began);
          more.ahead = (stream.segment_seconds * 1000) / Math.max(1, Date.now() - began);
        }
        if (st.queue[0] === item) st.queue.shift();
      } catch (e) {
        if (e instanceof Refused) {
          clearTimeout(timer);
          st.dead = true;
          st.queue = [];
          tell(e.message);
          onRefused();
          break;
        }
        if (stop.signal.aborted) {
          // It ran out of time. A piece that old is no use to someone watching live, so it is let go and the next one tried.
          // An opening part is tried again: the pieces after it cannot be played without it.
          more.stalled = true;
          if (!item.init && st.queue[0] === item) st.queue.shift();
        }
        // Anything else is the connection: try again shortly.
        else await new Promise((r) => setTimeout(r, 1500));
      } finally {
        clearTimeout(timer);
      }
      // Too far behind means the connection cannot keep up: the oldest pieces are dropped so the viewers stay near live.
      // An opening part is never dropped: the pieces after it cannot be played without it.
      while (waiting() > 8) st.queue.splice(st.queue.findIndex((q) => !q.init), 1);
      tell(undefined, more);
    }
    st.sending = false;
  };
  const add = (init: boolean, blob: Blob) => {
    if (st.dead) return;
    st.queue.push({ init, blob });
    tell();
    pump();
  };
  return {
    /** An opening part of a joined video, which goes before the pieces made after it. */
    init: (part: Blob) => add(true, part),
    push: (piece: Blob) => add(false, piece),
    /** Gives what is waiting a few seconds to go out, then lets the rest go. */
    drain: async (wait: boolean) => {
      for (let i = 0; wait && i < 20 && (st.queue.length > 0 || st.sending) && !st.dead; i++) await new Promise((r) => setTimeout(r, 300));
      st.dead = true;
      st.queue = [];
    },
  };
}

// ---------- Bringing in a video file ----------

/** How long each piece of a video is, which is the server's to say (SEGMENT_SECONDS) but has to be known before it is asked. */
const PIECE_SECONDS = 4;
/** Bringing a video in was stopped by the person doing it. */
export class Stopped extends Error {}
/** How bringing a video in is getting on. Nothing has been sent while `of` is 0: the file is still being read. */
export interface Bringing {
  sent: number;
  of: number;
  /** How many bytes the pieces sent so far came to, for the speed to be worked out from. */
  bytes: number;
}
/**
 * Brings a video file in as a game video. The file is cut here into the pieces a recorded video
 * is made of (mp4file.ts), with nothing decoded or made again, and they are sent the way a
 * broadcast's are. `begin` asks the server for the stream once it is known what kind of video it
 * is. Unlike a broadcast, no piece is ever dropped: one that will not go is tried until it does,
 * or until it is plain the connection is gone. Throws `Unfit` for a file that cannot be brought
 * in, with why, and `Stopped` when `stopped` says to give up.
 */
export async function bringInVideo(
  file: Blob,
  begin: (mime: string, pieceSeconds: number) => Promise<{ stream: GameStream; send: SendHow; max_piece_bytes?: number }>,
  onChange: (b: Bringing) => void,
  stopped: () => boolean,
): Promise<GameStream> {
  onChange({ sent: 0, of: 0, bytes: 0 });
  const video = await prepareVideo(fileSource(file), PIECE_SECONDS);
  // A video this browser could not play would be no use to the person bringing it in.
  const w = window as unknown as { ManagedMediaSource?: typeof MediaSource; MediaSource?: typeof MediaSource };
  const Source = w.ManagedMediaSource ?? w.MediaSource;
  if (Source && !Source.isTypeSupported(sourceType(video.mime)))
    throw new Unfit(`This browser cannot play this kind of video${/hvc1|hev1/.test(video.mime) ? ' (HEVC, which newer phones record in to save room)' : ''}. Export or convert it to an ordinary MP4 (H.264) and try that. On an iPhone, Settings, Camera, Formats, "Most Compatible" records that way from then on.`);
  if (stopped()) throw new Stopped();
  const { stream, send: how, max_piece_bytes: most = 12 * 1024 * 1024 } = await begin(video.mime, video.pieceSeconds);
  const send = how === 'links' ? byLinks(stream.id, 'video/mp4') : toServer(stream.id);
  /** Tries until it works. `went` is asked, after a failure, whether it had in fact gone through and only the answer was lost. */
  const surely = async (what: () => Promise<unknown>, went?: () => Promise<boolean>) => {
    for (let tries = 0; ; tries++) {
      if (stopped()) throw new Stopped();
      try {
        await what();
        return;
      } catch (e) {
        if (e instanceof Refused) throw e;
        if (went && (await went().catch(() => false))) return;
        if (tries >= 40) throw new Error('The connection was lost for too long, so the video was not brought in. Check it and try again.');
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
  };
  await surely(() => send.init(new Blob([video.init as BlobPart], { type: 'video/mp4' })));
  // Said before the first piece goes, so the speed is timed from when sending began.
  let gone = 0;
  onChange({ sent: 0, of: video.pieces, bytes: 0 });
  for (let n = 0; n < video.pieces; n++) {
    if (stopped()) throw new Stopped();
    const bytes = await video.piece(n);
    if (bytes.length > most)
      throw new Unfit(
        `This video cannot be brought in as it is: one stretch of it that has to be sent whole is ${Math.round(bytes.length / 1024 / 1024)} MB, and the most the site takes at once is ${Math.round(most / 1024 / 1024)} MB. That is a very sharp video, or one that can only be started from every so often. Export it again at 1080p or lower, as an ordinary MP4, and try that.`,
      );
    const blob = new Blob([bytes as BlobPart], { type: 'video/mp4' });
    await surely(
      () => send.piece(n, blob),
      async () => (await api.stream(stream.id)).segments > n,
    );
    gone += bytes.length;
    onChange({ sent: n + 1, of: video.pieces, bytes: gone });
  }
  // How long it really runs: the pieces of a file are cut where it can be cut, and are not all a few seconds.
  return { ...stream, seconds: video.seconds };
}

// ---------- Broadcasting ----------

/**
 * Broadcasts a camera a few seconds at a time, each piece a small video file of its own. The
 * camera is asked for afresh for every piece, so it can be turned around between them, and a
 * change of quality takes hold with the next piece.
 */
export function pieceBroadcaster(camera: () => MediaStream | null, stream: GameStream, how: SendHow, type: string, onSignal: (s: Signal) => void, keep = false, quality: Quality = 'low'): Broadcaster {
  const st = { on: false, timer: 0, recorder: null as MediaRecorder | null, quality };
  // Separate pieces do not add up to one file, so a copy for this device is recorded beside them, without stopping.
  const copy = { recorder: null as MediaRecorder | null, parts: [] as Blob[] };
  const out = outbox(stream, how, type, onSignal, () => (st.on = false));
  /** Records one piece, and starts the next as this one ends, for as long as the broadcast is on. */
  const record = () => {
    const m = camera();
    if (!st.on || !m) return;
    const rec = new MediaRecorder(m, { mimeType: type, ...bits(st.quality) });
    st.recorder = rec;
    rec.ondataavailable = (e) => e.data.size > 0 && out.push(e.data);
    rec.start();
    st.timer = window.setTimeout(() => {
      // The next piece starts before this one stops, so as little as can be falls between them.
      record();
      if (rec.state !== 'inactive') rec.stop();
    }, stream.segment_seconds * 1000);
  };
  // A piece is one shape of picture from start to end. When the device is turned, the piece being recorded is ended once
  // the camera has had a moment to follow, and the next one begins at the new shape.
  let turning = 0;
  const offTurn = onTurn(() => {
    window.clearTimeout(turning);
    turning = window.setTimeout(() => {
      if (!st.on) return;
      const old = st.recorder;
      window.clearTimeout(st.timer);
      record();
      if (old && old.state !== 'inactive') old.stop();
    }, 700);
  });
  return {
    start: () => {
      st.on = true;
      record();
      const m = camera();
      if (keep && m) {
        copy.recorder = new MediaRecorder(m, { mimeType: type, ...bits(st.quality) });
        copy.recorder.ondataavailable = (e) => e.data.size > 0 && copy.parts.push(e.data);
        copy.recorder.start(4000);
      }
    },
    stop: async (wait = true) => {
      st.on = false;
      offTurn();
      window.clearTimeout(turning);
      window.clearTimeout(st.timer);
      if (st.recorder && st.recorder.state !== 'inactive') st.recorder.stop();
      const c = copy.recorder;
      if (c && c.state !== 'inactive') await new Promise<void>((done) => ((c.onstop = () => done()), c.stop()));
      // The last piece is given a moment to arrive.
      if (wait) await new Promise((r) => setTimeout(r, 400));
      await out.drain(wait);
    },
    quality: async (q) => {
      st.quality = q;
      await resize(camera(), q);
    },
    recording: () => (copy.parts.length ? [new Blob(copy.parts, { type: type.split(';')[0] })] : []),
  };
}

/** A broadcast that is ready to begin: which layout this browser can record, found by trying. */
export interface Opening {
  layout: Layout;
  /** Begins sending, once the server has made the stream and said how. `keep` also keeps the whole of it as one file on this device. */
  begin: (stream: GameStream, how: SendHow, onSignal: (s: Signal) => void, keep?: boolean) => Broadcaster;
  /** Lets go of the camera's recording when the broadcast is not going ahead after all. */
  cancel: () => void;
}
/** How long a recorder is given to show that what it puts out can be cut. */
const PROBE_MS = 5000;

/**
 * Starts recording the camera without stopping, and sees whether what comes out can be cut into
 * pieces that join up. When it can, that recording is the broadcast, from this moment. When it
 * cannot (another kind of file, or a browser that writes MP4 the old way), the broadcast is made
 * of separate pieces as before. Either way the page is told which, and begins it the same.
 */
export function openBroadcast(camera: () => MediaStream | null, type: string, quality: Quality = 'low'): Promise<Opening> {
  const separate: Opening = { layout: 'separate', begin: (stream, how, onSignal, keep) => pieceBroadcaster(camera, stream, how, type, onSignal, keep, quality), cancel: () => {} };
  const mp4 = type.split(';')[0];
  const st = {
    quality,
    rec: null as MediaRecorder | null,
    // Lumps are read one after another, in the order they came.
    reading: Promise.resolve() as Promise<void>,
    // The first opening part, which comes before the broadcast has begun and waits for it.
    first: null as Blob | null,
    parts: [] as Uint8Array[],
    cutAt: Date.now(),
    out: null as ReturnType<typeof outbox> | null,
    seconds: 4,
    // The size of the camera's picture when the recorder now running began, and whether that was seen or only what the camera said.
    size: '',
    seen: false,
    // What the camera itself said its picture was then, and which way up the device was held.
    said: '',
    angle: 0,
    // For telling a device that cannot keep up: the track the picture is on, the pictures the recorder has made
    // and the camera has shown since they were last counted, and when that was.
    track: 0,
    made: 0,
    shown: 0,
    countedAt: 0,
    // The last count, in pictures a second.
    pace: null as { made: number; given: number } | null,
  };
  // An eye on the camera's picture, for the size its frames really are. That is not always what was asked for, a camera
  // can take a second or more to change after it is asked, and a phone turned on its side changes it unasked. It matters
  // because a recording is one size from start to end: frames of another size arriving in it cannot be played by anyone.
  const eye = document.createElement('video');
  eye.muted = true;
  eye.playsInline = true;
  eye.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
  document.body.appendChild(eye);
  // Each picture the camera gives is counted as it reaches the eye, where the browser says when that is.
  type Framed = HTMLVideoElement & { requestVideoFrameCallback?: (then: () => void) => number };
  let counting = true;
  const seeFrame = () => {
    if (!counting) return;
    st.shown += 1;
    (eye as Framed).requestVideoFrameCallback?.(seeFrame);
  };
  (eye as Framed).requestVideoFrameCallback?.(seeFrame);
  /**
   * Works out how fast the recorder has been making pictures against how fast the camera gave them, over the
   * time since it was last asked. Where the eye was not shown any (a browser that will not say, or a page put
   * away), nothing is said, and nothing is judged.
   */
  const takePace = () => {
    const secs = (Date.now() - st.countedAt) / 1000;
    if (st.countedAt && secs >= 2) {
      // Only pictures actually seen arriving are gone by. What a camera says its speed is can be well over what it
      // gives in a dim gym, and going by that would call a device slow when it is the light that is poor.
      const given = st.shown / secs;
      st.pace = given >= 5 && st.track ? { made: st.made / secs, given } : null;
    }
    st.made = 0;
    st.shown = 0;
    st.countedAt = Date.now();
  };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /** The size of picture the camera says it is giving. */
  const saidSize = () => {
    const s = camera()?.getVideoTracks()[0]?.getSettings();
    return s?.width ? `${s.width}x${s.height}` : '';
  };
  const frameSize = () => {
    const m = camera();
    if (m && eye.srcObject !== m) {
      eye.srcObject = m;
      eye.play().catch(() => {});
    }
    if (eye.videoWidth) return `${eye.videoWidth}x${eye.videoHeight}`;
    const s = m?.getVideoTracks()[0]?.getSettings();
    return s?.width ? `${s.width}x${s.height}` : '';
  };
  /** Waits until the camera's picture has stopped changing size: a moment for it to begin, then the same size for a while. */
  const steady = async () => {
    await sleep(300);
    let last = frameSize();
    let since = Date.now();
    const until = since + 4000;
    while (Date.now() < until && Date.now() - since < 500) {
      await sleep(100);
      const now = frameSize();
      if (now !== last) {
        last = now;
        since = Date.now();
      }
    }
  };
  let watch = 0;
  const shut = () => {
    counting = false;
    window.clearInterval(watch);
    eye.srcObject = null;
    eye.remove();
  };
  // The copy for this device, when one is wanted: an opening part and the fragments after it, which together are one video file,
  // and another such run for each change of quality. It has everything, even pieces that were dropped on the way out because the connection was slow.
  let kept: Blob[][] | null = null;
  let known: (fit: boolean) => void = () => {};
  /** Hands on what has been gathered as one piece. */
  const flush = () => {
    if (!st.out || st.parts.length === 0) return;
    takePace();
    st.out.push(new Blob(st.parts as BlobPart[], { type: mp4 }));
    st.parts = [];
    st.cutAt = Date.now();
  };
  /**
   * Starts a recorder at the quality now chosen. What it puts out begins with an opening part of
   * its own, which goes out ahead of its pieces: a change of quality is a new recorder, and the
   * video carries on from its opening part.
   */
  const record = () => {
    const m = camera();
    if (!m) return false;
    let rec: MediaRecorder;
    try {
      // A fresh start for the picture every two seconds, where the browser will: a piece can only begin at one.
      rec = new MediaRecorder(m, { mimeType: type, ...bits(st.quality), videoKeyFrameIntervalDuration: 2000 } as MediaRecorderOptions);
    } catch {
      return false;
    }
    const cut = cutter();
    // What the broadcaster is shown as this recorder begins, taken as soon as the eye has a picture: the recording is held against it.
    const seen = { grey: null as Uint8Array | null, tall: false, tries: 0 };
    const look = () => {
      seen.grey = greyOf(eye);
      seen.tall = eye.videoHeight > eye.videoWidth;
      if (!seen.grey && (seen.tries += 1) < 12) window.setTimeout(look, 100);
    };
    look();
    // The opening part waits for the first fragment after it, so that a picture can be had out of the two.
    let opening: Uint8Array | null = null;
    /**
     * The opening part, saying which way up its picture goes where the recorder left that out. The first picture of
     * the recording is held against what the broadcaster was shown, and the turn that makes them match is written in.
     */
    const upright = async (init: Uint8Array, frag: Uint8Array) => {
      const shape = shapeOf(init);
      // It says it is turned already, or cannot be read: left as it is.
      if (!shape.startsWith('0')) return init;
      let turn: Turn | null = null;
      const raw = seen.grey && (await firstPicture(init, frag, mp4));
      if (raw && seen.grey) {
        const m = turnBetween(raw, seen.grey);
        if (m.sure) turn = m.turn;
      }
      if (turn === null) turn = sensorTurn(m, shape.endsWith('tall') !== seen.tall && !!seen.grey);
      return turn ? turnedInit(init, turn) : init;
    };
    rec.ondataavailable = (e) => {
      st.reading = st.reading.then(async () => {
        for (const c of cut(new Uint8Array(await e.data.arrayBuffer()))) {
          if (c.kind === 'unfit') known(false);
          else if (c.kind === 'init') {
            st.track = videoTrack(c.bytes);
            opening = c.bytes;
          } else {
            if (opening) {
              const part = new Blob([(await upright(opening, c.bytes)) as BlobPart], { type: mp4 });
              opening = null;
              if (st.out) {
                kept?.push([part]);
                st.out.init(part);
              } else st.first = part;
              known(true);
            }
            kept?.at(-1)?.push(new Blob([c.bytes as BlobPart]));
            st.made += framesIn(c.bytes, st.track);
            st.parts.push(c.bytes);
            // A piece is whole fragments, cut once enough time has gone by.
            if (Date.now() - st.cutAt >= st.seconds * 1000 - 500) flush();
          }
        }
      });
    };
    rec.start(1000);
    st.rec = rec;
    st.size = frameSize();
    st.seen = !!eye.videoWidth;
    st.said = saidSize();
    st.angle = turnedTo();
    // A new recorder is counted from its own beginning.
    st.made = 0;
    st.shown = 0;
    st.countedAt = Date.now();
    st.pace = null;
    return true;
  };
  /** Stops the recorder and waits for the last of what it had to be read. */
  const halt = async () => {
    const rec = st.rec;
    if (rec && rec.state !== 'inactive') await new Promise<void>((done) => ((rec.onstop = () => done()), rec.stop()));
    await new Promise((r) => setTimeout(r, 100));
    await st.reading;
  };
  if (!type.startsWith('video/mp4') || !record()) {
    shut();
    return Promise.resolve(separate);
  }
  return new Promise<Opening>((resolve) => {
    const timer = window.setTimeout(() => known(false), PROBE_MS);
    known = (fit) => {
      known = () => {};
      window.clearTimeout(timer);
      if (!fit) {
        halt();
        shut();
        return resolve(separate);
      }
      // Changes of quality happen one at a time, and stopping waits for one that is under way.
      let changing: Promise<void> = Promise.resolve();
      // Set while the recorder is being changed on purpose, or the broadcast is stopping: the size is not watched then.
      let hands = false;
      let restarted = 0;
      /**
       * The picture changed size under a running recorder: the camera was slow to change, or the device was turned.
       * The recorder is started again, so the new size has an opening part of its own. What the old one had not yet
       * sent is let go, since the end of it is frames nobody can play.
       */
      const watchSize = () => {
        // A phone can stop a video nobody can see. The eye is kept open, and is not the only thing trusted:
        // what the camera says, and the device being turned, each count as the picture having changed.
        if (eye.paused && eye.srcObject) eye.play().catch(() => {});
        const now = frameSize();
        if (hands || !now || st.rec?.state !== 'recording') return;
        const said = saidSize();
        const turned = turnedTo() !== st.angle || (!!said && !!st.said && said !== st.said);
        // Only what the camera said was known when it began: what is seen now is taken as its size.
        if (!st.seen && !turned) {
          st.size = now;
          st.seen = !!eye.videoWidth;
          return;
        }
        if ((now === st.size && !turned) || Date.now() - restarted < 1500) return;
        hands = true;
        restarted = Date.now();
        changing = changing
          .then(async () => {
            await halt();
            st.parts = [];
            await steady();
            record();
          })
          .finally(() => (hands = false));
      };
      resolve({
        layout: 'joined',
        cancel: () => (shut(), void halt()),
        begin: (stream, how, onSignal, keep) => {
          if (keep) kept = [[st.first!, ...st.parts.map((p) => new Blob([p as BlobPart]))]];
          st.seconds = stream.segment_seconds;
          st.cutAt = Date.now();
          // What goes back to the page says how the device is keeping up, as well as how the pieces are getting out.
          st.out = outbox(stream, how, type, (s) => onSignal({ ...s, ...(s.rate !== undefined && st.pace ? st.pace : {}) }), () => void halt());
          st.out.init(st.first!);
          watch = window.setInterval(watchSize, 250);
          // A turn of the device is looked at straight away, and again once the camera has followed it.
          const offTurn = onTurn(() => {
            watchSize();
            window.setTimeout(watchSize, 800);
          });
          return {
            // It has been recording since it was opened.
            start: () => {},
            stop: async (wait = true) => {
              hands = true;
              offTurn();
              window.clearInterval(watch);
              await changing;
              await halt();
              shut();
              // What the recorder had left goes as the last piece.
              if (wait) flush();
              await st.out!.drain(wait);
            },
            quality: (q) =>
              (changing = changing.then(async () => {
                if (q === st.quality) return;
                st.quality = q;
                hands = true;
                try {
                  // The recorder is stopped, what it had goes out as a piece, the camera is resized, and a new recorder carries on.
                  await halt();
                  flush();
                  await resize(camera(), q);
                  // The new recorder waits until pictures at the new size are really coming: one begun on the old size is ruined when they do.
                  await steady();
                  record();
                } finally {
                  hands = false;
                }
              })),
            recording: () => (kept ?? []).filter((run) => run.length > 1).map((run) => new Blob(run, { type: mp4 })),
          };
        },
      });
    };
  });
}

/**
 * Measures the upload speed of the connection, in bits a second: throwaway bytes are sent for a few
 * seconds at most, and what got out is timed from the first of it leaving to the last, which leaves
 * out the moment it takes for the server to be reached and to answer. 0 when it cannot be measured.
 */
export function uploadSpeed(bytes = 1_500_000, mostMs = 2000): Promise<number> {
  return new Promise((resolve) => {
    // Bytes that cannot be squeezed smaller on the way, or the speed would be flattered.
    const body = new Uint8Array(bytes);
    for (let at = 0; at < bytes; at += 65536) crypto.getRandomValues(body.subarray(at, Math.min(bytes, at + 65536)));
    const xhr = new XMLHttpRequest();
    const began = Date.now();
    let first: { at: number; loaded: number } | null = null;
    let last: { at: number; loaded: number } | null = null;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      if (!last) return resolve(0);
      // Between the first report and the last where there were two apart; else all of it over all of the time.
      const span = first && last.at - first.at >= 200 ? { bytes: last.loaded - first.loaded, ms: last.at - first.at } : { bytes: last.loaded, ms: last.at - began };
      resolve(span.ms > 0 && span.bytes > 0 ? (span.bytes * 8000) / span.ms : 0);
    };
    xhr.upload.onprogress = (e) => {
      last = { at: Date.now(), loaded: e.loaded };
      first ??= last;
    };
    xhr.onloadend = finish;
    const timer = window.setTimeout(() => {
      finish();
      xhr.abort();
    }, mostMs);
    xhr.open('POST', '/api/streams/speed');
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    try {
      xhr.send(body);
    } catch {
      finish();
    }
  });
}

// ---------- Watching ----------

/**
 * Works out how long saved videos really run, for those saved before that was kept, and tells the
 * site. A video that is one recording from end to end says in its last piece when that piece
 * begins, and the rest follows from how many pieces there are. Says whether any was found out, so
 * the list can be read again. One piece of each such video is fetched, once ever.
 */
export async function measureStreams(streams: GameStream[]): Promise<boolean> {
  let any = false;
  for (const s of streams) {
    if (s.measured || s.status !== 'ended' || s.layout !== 'joined' || (s.inits?.length ?? 0) > 1 || s.segments < 3) continue;
    try {
      const get = pieceFetcher(s);
      const [init, last] = await Promise.all([get.init(0), get.piece(s.segments - 1)]);
      if (!init || !last) continue;
      const at = spanOf(new Uint8Array(await init.arrayBuffer()), new Uint8Array(await last.arrayBuffer()));
      if (at.begins <= 0) continue;
      // Where the last piece ends is how long the video runs. One that does not say is taken to run as long as the others do.
      await api.streamLength(s.id, at.ends > at.begins ? at.ends : (at.begins * s.segments) / (s.segments - 1));
      any = true;
    } catch {
      // Left as it is: asked again another time.
    }
  }
  return any;
}

/** Fetches a stream's pieces to be played. Each gives null for what cannot be had, which the player steps over. */
export interface Pieces {
  piece: (n: number) => Promise<Blob | null>;
  /** Opening part `k` of a joined video. */
  init: (k: number) => Promise<Blob | null>;
  /** Which opening part piece `n` carries on from. */
  initFor: (n: number) => number;
  /** A piece as a video file that plays on its own: for a joined video, its opening part and then the piece. */
  whole: (n: number) => Promise<Blob | null>;
  /** Told the stream again as it grows, since a live one can gain opening parts. */
  know: (stream: GameStream) => void;
}
export function pieceFetcher(stream: GameStream): Pieces {
  let type = stream.mime.split(';')[0];
  let inits = stream.inits ?? [];
  let piece: Pieces['piece'];
  let init: Pieces['init'];
  if (stream.watch !== 'links') {
    const from = (what: number | string) => fetch(`/api/streams/${stream.id}/segments/${what}`).then((r) => (r.ok ? r.blob() : null));
    piece = from;
    init = (k) => from(k === 0 ? 'init' : `init${k}`);
  } else {
    // Links are asked for a few at a time, and again once they are near running out. Pieces are known by number, opening parts as "i0", "i1".
    const links = new Map<number | string, { url: string; until: number }>();
    const get = async (what: number | string, from: number) => {
      let link = links.get(what);
      if (!link || link.until < Date.now()) {
        const r = await api.watchLinks(stream.id, from);
        type = r.type || type;
        const until = Date.now() + (r.good_for - 30) * 1000;
        for (const l of r.links) links.set(l.n, { url: l.url, until });
        for (const i of r.inits ?? []) links.set(`i${i.k}`, { url: i.url, until });
        link = links.get(what);
        if (!link) return null;
      }
      const res = await fetch(link.url);
      if (!res.ok) {
        links.delete(what);
        return null;
      }
      // The kind of video is the stream's, whatever the store says it is.
      return new Blob([await res.arrayBuffer()], { type });
    };
    piece = (n) => get(n, n);
    init = (k) => get(`i${k}`, 0);
  }
  const know = (s: GameStream) => void (inits = s.inits ?? inits);
  if (stream.layout !== 'joined') return { piece, init: async () => null, initFor: () => 0, whole: piece, know };
  // An opening part never changes, so each is fetched once.
  const had = new Map<number, Promise<Blob | null>>();
  const once = (k: number) => {
    if (!had.has(k)) had.set(k, init(k).then((b) => b ?? (had.delete(k), null), () => (had.delete(k), null)));
    return had.get(k)!;
  };
  const initFor = (n: number) => inits.reduce((at, from, k) => (from <= n ? k : at), 0);
  return {
    piece,
    init: once,
    initFor,
    whole: async (n) => {
      const [a, b] = await Promise.all([once(initFor(n)), piece(n)]);
      return a && b ? new Blob([a, b], { type }) : null;
    },
    know,
  };
}

/**
 * A moment in a video: a piece of it, and how far into that piece in seconds. The pieces are a
 * few seconds each but not all the same length, so "a minute in" would not find the same moment
 * twice, and this does.
 */
export interface Mark {
  n: number;
  off: number;
}
/** What a joined video's player has to say as it plays. */
export interface Playing {
  /** The piece now showing. */
  piece?: number;
  /** Exactly where it is. */
  at?: Mark;
  /** Caught up with a live stream, and waiting for more. */
  waiting?: boolean;
  /** How many seconds past where it is are loaded and ready to play. */
  ahead?: number;
  /** A saved video has played to its end. */
  ended?: boolean;
  /**
   * The picture is another way up from this piece on (the broadcaster turned the device), and what came before has played
   * out: the page starts the video again from this piece. A player keeps the way up it began with, and would show the
   * rest on its side and squashed.
   */
  turned?: number;
  /** This browser could not play it this way after all: the page falls back to playing piece by piece. */
  failed?: boolean;
  /** Why not, in a few words, for the page to say. */
  why?: string;
  /** The piece it had got to when it failed: where a fresh player picks up. */
  next?: number;
  /** How far through the piece now showing it is, from 0 to 1. */
  through?: number;
}
/** Why this browser cannot play a joined video as one unbroken video at all, or '' when it can. */
export function cannotJoin(stream: GameStream): string {
  const w = window as unknown as { ManagedMediaSource?: typeof MediaSource; MediaSource?: typeof MediaSource };
  const Source = w.ManagedMediaSource ?? w.MediaSource;
  if (!Source) return 'this browser has no player for it';
  return Source.isTypeSupported(sourceType(stream.mime)) ? '' : `this browser does not play this kind of video (${sourceType(stream.mime)})`;
}
export interface JoinedPlayer {
  /** How far the stream has got, told again as it grows. */
  more: (stream: GameStream) => void;
  /** Moves to a moment that is already loaded, and says whether it could: if not, the video is started again from there. */
  seek: (to: Mark) => boolean;
  close: () => void;
}
/** How much is kept ready ahead of what is showing, in pieces, and how much is kept behind, in seconds. */
const AHEAD_PIECES = 5;
const KEEP_BEHIND = 30;
/** At least this many seconds are kept ready ahead, however short the pieces are. */
const AHEAD_SECONDS = 20;
/**
 * A browser's player holds what it is fed in memory, and takes only so much: somewhere over a
 * hundred megabytes, and it refuses more. An ordinary video is nowhere near that. A very sharp one
 * (4K from a phone is six megabytes a second) would be, so for one of those less is kept ahead and
 * behind, by weight: about this much each way.
 */
const AHEAD_BYTES = 48 * 1024 * 1024;
const BEHIND_BYTES = 32 * 1024 * 1024;
/** How many seconds of a video to keep ready ahead of what is showing, and how many to keep behind it. */
function inHand(stream: GameStream): { ahead: number; behind: number } {
  const runs = stream.segments * stream.segment_seconds;
  const rate = runs > 0 && stream.bytes > 0 ? stream.bytes / runs : 0;
  const ahead = Math.max(AHEAD_PIECES * stream.segment_seconds, AHEAD_SECONDS);
  if (rate <= 0) return { ahead, behind: KEEP_BEHIND };
  return { ahead: Math.min(ahead, Math.max(4, AHEAD_BYTES / rate)), behind: Math.min(KEEP_BEHIND, Math.max(3, BEHIND_BYTES / rate)) };
}
/** Whether the player refused what it was given for want of room. */
const isFull = (e: unknown) => (e as { name?: string } | null)?.name === 'QuotaExceededError';
/**
 * How many seconds a viewer watching live has in hand before the picture moves. Pieces come one
 * every few seconds and never exactly on time, so a viewer with nothing in hand stops for a moment
 * at the end of every piece. One who has run out waits once, for this much, and then plays smoothly.
 */
const CUSHION = 8;
/**
 * Watching live is watching a little behind, on purpose: smooth and sharp matter more than being
 * on the instant. A viewer starts this many pieces back from the newest, so there is video in hand
 * from the first moment, and stays under half a minute behind.
 */
export const LIVE_BACK = 5;
/**
 * What is in hand is kept topped up without stopping: with less than LOW seconds the video runs a
 * touch slow, too little to notice, until there are FULL seconds again. Every late piece and every
 * change of quality eats into what is in hand, and without this only a stop would put it back.
 */
const LOW = 10;
const FULL = 16;
const SLOW = 0.94;

/** The name a browser's player wants for this kind of video. */
function sourceType(mime: string) {
  const codecs = /codecs="?([^";]+)"?/.exec(mime)?.[1] ?? 'avc1.42E01E,mp4a.40.2';
  return `video/mp4; codecs="${codecs}"`;
}

/**
 * Plays a joined video from piece `from` on, as one unbroken video: the pieces are fed to the
 * browser's player one after another and it plays across the joins as if there were none. A
 * missing piece closes up, and where the broadcaster changed the quality the new opening part is
 * fed in first and the picture carries on at its new size. Gives null when this browser has no
 * such player (older iPhones), and the page plays piece by piece. With `follow`, a viewer who
 * falls far behind a live stream is brought back near the front; without it they are left where
 * they chose to be, having gone back. `offset` starts that many seconds into the first piece, and
 * `end` stops at a mark, which is how a clip is played.
 */
export function joinedPlayer(el: HTMLVideoElement, stream: GameStream, from: number, follow: boolean, onChange: (p: Playing) => void, opts: { offset?: number; end?: Mark } = {}): JoinedPlayer | null {
  const w = window as unknown as { ManagedMediaSource?: typeof MediaSource; MediaSource?: typeof MediaSource };
  const Source = w.ManagedMediaSource ?? w.MediaSource;
  const mime = sourceType(stream.mime);
  if (!Source || !Source.isTypeSupported(mime)) return null;
  const get = pieceFetcher(stream);
  const seconds = stream.segment_seconds;
  const hand = inHand(stream);
  // `opening` is the opening part the player was last given: the next piece may need another.
  const st = { next: from, segments: stream.segments, live: stream.status === 'live', busy: false, closed: false, sb: null as SourceBuffer | null, opening: -1, sought: !opts.offset, done: false, hold: follow && stream.status === 'live', shape: '', turnAt: -1, turnSaid: false };
  // Held still, not paused: the person pressed play and it stays pressed.
  // The speed the person chose is the element's default rate (see PlayButtons), so "on it goes" is at that speed.
  el.playbackRate = st.hold ? 0 : el.defaultPlaybackRate;
  if (st.hold) onChange({ waiting: true });
  // Where each piece begins on the player's own clock, noted as it is fed in: what turns the clock into a mark.
  const starts = new Map<number, number>();
  /** No piece past the end of a clip is fetched. */
  const upto = () => (opts.end ? Math.min(st.segments, opts.end.n + 1) : st.segments);
  const where = (): Mark => {
    let n = from;
    for (const [piece, at] of starts) if (at <= el.currentTime + 0.001 && piece >= n) n = piece;
    return { n, off: Math.max(0, el.currentTime - (starts.get(n) ?? 0)) };
  };
  /**
   * How far through piece `n` it is, from 0 to 1. A piece is counted as a few seconds whatever it
   * really runs, and they are not all one length: a bar that added the seconds played to the
   * pieces before would jump at the end of a short one and go back at the end of a long one.
   */
  const through = (at: Mark) => {
    const begins = starts.get(at.n) ?? 0;
    const next = starts.get(at.n + 1);
    const runs = next !== undefined && next > begins ? next - begins : Math.max(seconds, at.off + 0.5);
    return Math.max(0, Math.min(at.off / runs, 0.999));
  };
  const ms = new Source();
  const url = URL.createObjectURL(ms);
  // An iPhone's player asks for this before it will take video fed to it.
  if (w.ManagedMediaSource) (el as HTMLVideoElement & { disableRemotePlayback: boolean }).disableRemotePlayback = true;
  el.src = url;
  const fail = (why: string) => !st.closed && onChange({ failed: true, why, next: st.next });
  /** Resolves when the player has taken what it was just given. */
  const settled = (sb: SourceBuffer) =>
    new Promise<void>((ok, no) => {
      const done = () => (off(), ok());
      const bad = () => (off(), no(new Error('The player would not take the video')));
      const off = () => (sb.removeEventListener('updateend', done), sb.removeEventListener('error', bad));
      sb.addEventListener('updateend', done);
      sb.addEventListener('error', bad);
    });
  const give = async (sb: SourceBuffer, part: Blob) => {
    const taken = settled(sb);
    sb.appendBuffer(await part.arrayBuffer());
    await taken;
  };
  const ahead = (sb: SourceBuffer) => (sb.buffered.length ? sb.buffered.end(sb.buffered.length - 1) - el.currentTime : 0);
  /**
   * Steps over a hole in the video when playing has reached one and there is more past it, and
   * says whether it did. A hole is left where one recording ends and another begins (the
   * broadcaster changed the quality): the sound and the picture of a recording do not end at quite
   * the same moment, and the next one begins after the later of the two. Left alone, the picture
   * stops at it.
   */
  const hop = () => {
    const sb = st.sb;
    if (!sb || el.paused || st.closed) return false;
    try {
      const t = el.currentTime;
      for (let i = 0; i < sb.buffered.length; i++) {
        const from = sb.buffered.start(i);
        const to = sb.buffered.end(i);
        // In the middle of what is loaded: no hole here.
        if (from <= t && t < to - 0.25) return false;
        if (from > t) {
          el.currentTime = from + 0.01;
          return true;
        }
      }
    } catch {
      // The player has let go of its video.
    }
    return false;
  };
  /** How much is loaded past where it is, said whenever it may have changed, for the bar to show. */
  let saidAhead = -1;
  const sayAhead = () => {
    const sb = st.sb;
    let n = 0;
    try {
      n = sb ? Math.max(0, Math.round(ahead(sb))) : 0;
    } catch {
      // The player has let go of its video.
    }
    if (n !== saidAhead) onChange({ ahead: (saidAhead = n) });
  };
  /** Feeds the player what it has room for, and lets go of what is long past. */
  const fill = async () => {
    const sb = st.sb;
    if (st.closed || st.busy || !sb) return;
    // The picture is another way up from the next piece on: nothing more is fed in, and once what there is has played the page is told.
    if (st.turnAt >= 0) {
      let left = 0;
      try {
        left = ahead(sb);
      } catch {
        // The player has let go of its video.
      }
      if (!st.turnSaid && (left < 0.3 || el.ended)) {
        st.turnSaid = true;
        onChange({ turned: st.turnAt });
      }
      return;
    }
    st.busy = true;
    try {
      if (sb.buffered.length && sb.buffered.start(0) < el.currentTime - 2 * hand.behind) {
        const gone = settled(sb);
        sb.remove(0, el.currentTime - hand.behind);
        await gone;
      }
      if (el.readyState < 3) hop();
      // Fallen far behind a live stream: step over to near the front.
      if (follow && st.live && st.segments - st.next > LIVE_BACK + 4) st.next = st.segments - LIVE_BACK;
      while (!st.closed && st.next < upto() && ahead(sb) < hand.ahead) {
        let opening: Blob | null = null;
        let part: Blob | null;
        const k = get.initFor(st.next);
        try {
          if (k !== st.opening) opening = await get.init(k);
          part = await get.piece(st.next);
        } catch {
          // The connection: tried again on the next turn.
          return;
        }
        if (st.closed) return;
        if (k !== st.opening) {
          // Without its opening part a piece cannot be played. Tried again on the next turn.
          if (!opening) return;
          const shape = shapeOf(new Uint8Array(await opening.arrayBuffer()));
          if (st.closed) return;
          if (shape && st.shape && shape !== st.shape) {
            st.turnAt = st.next;
            return;
          }
          // What follows is another recording, with times of its own. It is set down exactly where the last one ended, or a sliver of nothing is left between them and the video stops at it.
          sb.abort();
          sb.timestampOffset = sb.buffered.length ? sb.buffered.end(sb.buffered.length - 1) : 0;
          await give(sb, opening);
          st.opening = k;
        }
        if (part) {
          starts.set(st.next, sb.buffered.length ? sb.buffered.end(sb.buffered.length - 1) : 0);
          try {
            await give(sb, part);
          } catch (e) {
            // The player has no room for it. What has been played is let go of, and the piece is given again on the next turn.
            if (!isFull(e) || !sb.buffered.length || sb.buffered.start(0) >= el.currentTime - 1) throw e;
            const gone = settled(sb);
            sb.remove(0, el.currentTime - 1);
            await gone;
            return;
          }
          // Starting part-way into the first piece.
          if (!st.sought) {
            st.sought = true;
            el.currentTime = (starts.get(from) ?? 0) + (opts.offset ?? 0);
          }
        }
        st.next += 1;
      }
      // Enough in hand, or no more coming: on it goes.
      if (st.hold && (ahead(sb) >= CUSHION || !st.live)) {
        st.hold = false;
        el.playbackRate = el.defaultPlaybackRate;
        onChange({ waiting: false });
      }
      // Watching live with little in hand: a touch slow until it is topped up. Not for someone who went back to see something again.
      if (!st.hold) {
        const have = ahead(sb);
        if (!st.live || !follow || have >= FULL) el.playbackRate = el.defaultPlaybackRate;
        else if (have < LOW) el.playbackRate = SLOW * el.defaultPlaybackRate;
      }
      // A video that is over is told so, and plays out what it has.
      if ((!st.live || opts.end) && st.next >= upto() && ms.readyState === 'open' && !sb.updating) ms.endOfStream();
    } catch (e) {
      fail(el.error ? `the picture could not be shown (${el.error.message || `error ${el.error.code}`})` : `the player would not take the video (${(e as Error)?.message || e})`);
    } finally {
      st.busy = false;
      if (!st.closed) sayAhead();
    }
  };
  const opened = window.setTimeout(() => !st.sb && fail('the player did not open in time'), 6000);
  ms.addEventListener(
    'sourceopen',
    async () => {
      try {
        const sb = ms.addSourceBuffer(mime);
        // Each piece follows the last, whatever times are written inside it: a piece that never arrived leaves no hole.
        sb.mode = 'sequence';
        const k = get.initFor(from);
        const opening = await get.init(k);
        if (st.closed) return;
        if (!opening) return void fail('the opening part of the video could not be fetched');
        st.shape = shapeOf(new Uint8Array(await opening.arrayBuffer()));
        await give(sb, opening);
        st.opening = k;
        st.sb = sb;
        fill();
      } catch (e) {
        fail(`the player could not be set up (${(e as Error)?.message || e})`);
      }
    },
    { once: true },
  );
  const timer = window.setInterval(fill, 500);
  const onTime = () => {
    const at = where();
    onChange({ piece: from + Math.floor(el.currentTime / seconds), at, through: through(at) });
    sayAhead();
    // Coming up to a hole is stepped over before the picture has to stop at it.
    hop();
    // The end of a clip: stopped there, and said once.
    if (opts.end && !st.done && (at.n > opts.end.n || (at.n === opts.end.n && at.off >= opts.end.off))) {
      st.done = true;
      el.pause();
      onChange({ ended: true });
    }
  };
  const onWaiting = () => {
    // Stopped at a hole with more past it is not running out: it is stepped over and carries on.
    if (hop()) return;
    const dry = st.live && st.next >= st.segments;
    // Run out while watching live: it waits until there is some in hand again, not just for the next piece.
    if (dry && follow && !st.hold) {
      st.hold = true;
      el.playbackRate = 0;
    }
    onChange({ waiting: dry || st.hold });
  };
  const onPlaying = () => !st.hold && onChange({ waiting: false });
  const onEnded = () => {
    if (st.done) return;
    st.done = true;
    onChange({ ended: true });
  };
  el.addEventListener('timeupdate', onTime);
  el.addEventListener('waiting', onWaiting);
  el.addEventListener('playing', onPlaying);
  el.addEventListener('ended', onEnded);
  // The picture itself could not be shown: said at once, with what the browser says about it.
  const onError = () => el.error && fail(`the picture could not be shown (${el.error.message || `error ${el.error.code}`})`);
  el.addEventListener('error', onError);
  return {
    more: (s) => {
      st.segments = s.segments;
      st.live = s.status === 'live';
      get.know(s);
      fill();
    },
    seek: (to) => {
      const sb = st.sb;
      const begins = starts.get(to.n);
      if (!sb || begins === undefined || st.closed || st.done || el.ended) return false;
      const t = begins + to.off;
      try {
        for (let i = 0; i < sb.buffered.length; i++) {
          if (sb.buffered.start(i) <= t && t < sb.buffered.end(i) - 0.1) {
            el.currentTime = t;
            fill();
            return true;
          }
        }
      } catch {
        // The player has let go of its video: started again instead.
      }
      return false;
    },
    close: () => {
      el.playbackRate = el.defaultPlaybackRate;
      st.closed = true;
      window.clearTimeout(opened);
      window.clearInterval(timer);
      el.removeEventListener('timeupdate', onTime);
      el.removeEventListener('waiting', onWaiting);
      el.removeEventListener('playing', onPlaying);
      el.removeEventListener('ended', onEnded);
      el.pause();
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
    },
  };
}

// ---------- Several clips as one video ----------

/** One part of a video put together from clips: a saved game video, and for a clip where in it to start and stop. */
export interface ReelPart {
  stream: GameStream;
  start?: Mark;
  end?: Mark;
}
/** What the player of such a video has to say as it plays. */
export interface ReelPlaying {
  /** The part now playing, said when it changes. */
  part?: number;
  /** Exactly where it is, in the game video that part is from. */
  at?: Mark;
  /**
   * How many seconds into the part it is, by the player's own clock, which is the only true
   * measure: the pieces of a video are not all one length, so a mark cannot be turned into seconds.
   */
  into?: number;
  /** How long the part runs by that clock, once it is known. Not known for a part that was entered part-way. */
  len?: number;
  /** A part has ended and the next, this one, is being held back: the page shows its pause and then calls `resume`. */
  hold?: number;
  /** Waiting for video to arrive. */
  waiting?: boolean;
  /** The last part has played out. */
  ended?: boolean;
  /** This browser could not play it this way: the page plays the parts one at a time instead. */
  failed?: boolean;
}
export interface ReelHandle {
  /** Moves to a part: its start, or `mark` in it. With `play`, it is set playing once it is there. */
  /** `into` is how many seconds into the part `mark` is, as near as the caller knows: progress is counted on from it. */
  go: (part: number, mark?: Mark, play?: boolean, into?: number) => void;
  /** Carries on to the part that was being held back. */
  resume: () => void;
  close: () => void;
}

/**
 * Plays clips and whole game videos one after another as a single video: one player, fed the
 * pieces of each part in turn, so nothing is loaded afresh between them and the screen never
 * blanks. A piece is fed whole, so what lies before a clip's start and after its end is in the
 * player too, and is stepped over: when a part reaches its end the player moves straight to the
 * start of the next. `hold` is asked at each such moment whether to stop there first, for a pause
 * between parts. Gives null when this browser has no such player.
 */
export function reelPlayer(el: HTMLVideoElement, parts: ReelPart[], from: number, hold: () => boolean, onChange: (p: ReelPlaying) => void): ReelHandle | null {
  const w = window as unknown as { ManagedMediaSource?: typeof MediaSource; MediaSource?: typeof MediaSource };
  const Source = w.ManagedMediaSource ?? w.MediaSource;
  const types = parts.map((p) => sourceType(p.stream.mime));
  if (!Source || parts.length === 0 || types.some((t) => !Source.isTypeSupported(t))) return null;
  const gets = parts.map((p) => pieceFetcher(p.stream));
  // How much of each part is kept ready, which is less for a very sharp video.
  const hands = parts.map((p) => inHand(p.stream));
  const first = (i: number) => parts[i].start?.n ?? 0;
  const last = (i: number) => Math.min(parts[i].end?.n ?? Infinity, parts[i].stream.segments - 1);
  /** Each piece now in the player: which part it is of, and where it lies on the player's own clock. */
  const fed: { part: number; n: number; t0: number; t1: number }[] = [];
  const st = {
    cur: from,
    // What is fed next, and whether that begins a part, which is told its opening part again.
    feedPart: from,
    feedN: first(from),
    fresh: true,
    // Somewhere to move to as soon as it has been fed.
    want: { part: from, n: first(from), off: parts[from].start?.off ?? 0, into: 0, whole: true } as { part: number; n: number; off: number; into: number; whole: boolean } | null,
    // Where the part now playing was come into: the player's time then, how far into the part that was, and whether it was the part's start.
    origin: null as { t: number; into: number; whole: boolean } | null,
    // Everything in the player is to be thrown out first: it was moved to somewhere not loaded.
    clear: false,
    // Counts the times it was moved that way, so feeding that was under way knows to stop.
    turn: 0,
    type: types[from],
    sb: null as SourceBuffer | null,
    busy: false,
    closed: false,
    holding: -1,
    done: false,
    // Whether the person wants it playing, whatever the player was told to do meanwhile.
    playing: false,
    ours: false,
  };
  const ms = new Source();
  const url = URL.createObjectURL(ms);
  if (w.ManagedMediaSource) (el as HTMLVideoElement & { disableRemotePlayback: boolean }).disableRemotePlayback = true;
  el.src = url;
  const fail = () => !st.closed && onChange({ failed: true });
  const settled = (sb: SourceBuffer) =>
    new Promise<void>((ok, no) => {
      const done = () => (off(), ok());
      const bad = () => (off(), no(new Error('The player would not take the video')));
      const off = () => (sb.removeEventListener('updateend', done), sb.removeEventListener('error', bad));
      sb.addEventListener('updateend', done);
      sb.addEventListener('error', bad);
    });
  const give = async (sb: SourceBuffer, part: Blob) => {
    const taken = settled(sb);
    sb.appendBuffer(await part.arrayBuffer());
    await taken;
  };
  const end = (sb: SourceBuffer) => (sb.buffered.length ? sb.buffered.end(sb.buffered.length - 1) : 0);
  const loaded = (t: number) => {
    const sb = st.sb;
    if (!sb) return false;
    for (let i = 0; i < sb.buffered.length; i++) if (sb.buffered.start(i) <= t + 0.01 && t < sb.buffered.end(i) - 0.05) return true;
    return false;
  };
  /** Stops the player without that counting as the person stopping it. */
  const stop = () => {
    if (el.paused) return;
    st.ours = true;
    el.pause();
  };
  const play = () => st.playing && el.play().catch(() => {});
  /** Where a part ends on the player's clock, once its last piece has been fed. */
  const endOf = (i: number) => {
    const f = fed.find((x) => x.part === i && x.n === last(i));
    if (!f) return undefined;
    const to = parts[i].end;
    // A clip stops at its mark. A whole video runs out, a little short of the very end, where a player can stall.
    return to && to.n === f.n ? Math.min(f.t0 + to.off, f.t1 - 0.05) : f.t1 - 0.15;
  };
  /** Feeds the player what it has room for, in the order the parts play. */
  const fill = async () => {
    const sb = st.sb;
    if (st.closed || st.busy || !sb) return;
    st.busy = true;
    const turn = st.turn;
    try {
      if (st.clear) {
        st.clear = false;
        if (ms.readyState === 'open') sb.abort();
        if (sb.buffered.length) {
          const gone = settled(sb);
          sb.remove(0, Infinity);
          await gone;
        }
      } else if (!st.want && sb.buffered.length && sb.buffered.start(0) < el.currentTime - 2 * hands[Math.min(st.cur, hands.length - 1)].behind) {
        const to = el.currentTime - hands[Math.min(st.cur, hands.length - 1)].behind;
        const gone = settled(sb);
        sb.remove(0, to);
        await gone;
        for (let i = fed.length - 1; i >= 0; i--) if (fed[i].t0 < to) fed.splice(i, 1);
      }
      while (!st.closed && turn === st.turn && st.feedPart < parts.length && (st.want || end(sb) - el.currentTime < hands[st.feedPart].ahead)) {
        const [i, n] = [st.feedPart, st.feedN];
        let opening: Blob | null = null;
        let piece: Blob | null;
        try {
          if (st.fresh) opening = await gets[i].init(gets[i].initFor(n));
          piece = await gets[i].piece(n);
        } catch {
          // The connection: tried again on the next turn.
          return;
        }
        if (st.closed || turn !== st.turn) return;
        if (st.fresh || gets[i].initFor(n) !== gets[i].initFor(Math.max(first(i), n - 1))) {
          opening = opening ?? (await gets[i].init(gets[i].initFor(n)).catch(() => null));
          if (!opening || st.closed || turn !== st.turn) return;
          // A new part is set down exactly where the last one ended, whatever times are written inside it, and may be another kind of video.
          if (ms.readyState === 'open') sb.abort();
          if (types[i] !== st.type) {
            sb.changeType(types[i]);
            st.type = types[i];
          }
          sb.timestampOffset = end(sb);
          await give(sb, opening);
          st.fresh = false;
        }
        if (piece) {
          const t0 = end(sb);
          try {
            await give(sb, piece);
          } catch (e) {
            // The player has no room for it. What has been played is let go of, and the piece is given again on the next turn.
            if (!isFull(e) || st.want || !sb.buffered.length || sb.buffered.start(0) >= el.currentTime - 1) throw e;
            const to = el.currentTime - 1;
            const gone = settled(sb);
            sb.remove(0, to);
            await gone;
            for (let k = fed.length - 1; k >= 0; k--) if (fed[k].t1 <= to) fed.splice(k, 1);
            return;
          }
          if (st.closed || turn !== st.turn) return;
          fed.push({ part: i, n, t0, t1: end(sb) });
        }
        const want = st.want;
        if (want && want.part === i && want.n === n) {
          // Where it was waiting to go. A piece that could not be had leaves it at the start of the next.
          if (piece) {
            el.currentTime = fed[fed.length - 1].t0 + want.off;
            st.origin = { t: fed[fed.length - 1].t0 + want.off, into: want.into, whole: want.whole };
            st.want = null;
            onChange({ waiting: false });
            play();
          } else if (n < last(i)) st.want = { part: i, n: n + 1, off: 0, into: want.into, whole: false };
          else if (i + 1 < parts.length) st.want = { part: i + 1, n: first(i + 1), off: parts[i + 1].start?.off ?? 0, into: 0, whole: true };
          else st.want = null;
        }
        if (n >= last(i)) {
          st.feedPart = i + 1;
          st.feedN = i + 1 < parts.length ? first(i + 1) : 0;
          st.fresh = true;
        } else st.feedN = n + 1;
      }
    } catch {
      fail();
    } finally {
      st.busy = false;
    }
  };
  /** Moves to somewhere in a part: at once when it is loaded, and by loading from there when it is not. */
  const move = (part: number, mark?: Mark, into = 0) => {
    st.cur = part;
    st.holding = -1;
    st.done = false;
    const n = Math.max(first(part), Math.min(mark?.n ?? first(part), last(part)));
    const off = mark ? mark.off : (parts[part].start?.off ?? 0);
    onChange({ part });
    const f = fed.find((x) => x.part === part && x.n === n);
    if (f && loaded(f.t0 + off)) {
      st.want = null;
      el.currentTime = f.t0 + off;
      st.origin = { t: f.t0 + off, into: mark ? into : 0, whole: !mark };
      play();
    } else {
      st.turn += 1;
      st.clear = true;
      fed.length = 0;
      st.feedPart = part;
      st.feedN = n;
      st.fresh = true;
      st.want = { part, n, off, into: mark ? into : 0, whole: !mark };
      st.origin = null;
      onChange({ waiting: true });
    }
    fill();
  };
  /** A part has played out: on to the next, by way of a pause when one is wanted, or the end. */
  const onward = () => {
    const next = st.cur + 1;
    if (next >= parts.length) {
      st.done = true;
      st.playing = false;
      stop();
      return onChange({ ended: true });
    }
    if (hold()) {
      st.holding = next;
      stop();
      return onChange({ hold: next });
    }
    move(next);
  };
  const tick = () => {
    if (st.closed || st.holding >= 0 || st.done || st.want || !st.sb) return;
    const t = el.currentTime;
    const here = fed.find((x) => t >= x.t0 - 0.001 && t < x.t1);
    const to = endOf(st.cur);
    const o = st.origin;
    if (here && here.part === st.cur) onChange({ at: { n: here.n, off: Math.max(0, t - here.t0) }, ...(o ? { into: o.into + Math.max(0, t - o.t), ...(o.whole && to !== undefined ? { len: to - o.t } : {}) } : {}) });
    // Past the end of the part, or already in a later one because its end could not be had.
    if ((to !== undefined && t >= to) || (here && here.part > st.cur)) onward();
  };
  const opened = window.setTimeout(() => !st.sb && fail(), 6000);
  ms.addEventListener(
    'sourceopen',
    () => {
      try {
        const sb = ms.addSourceBuffer(st.type);
        // Each piece follows the last, whatever times are written inside it.
        sb.mode = 'sequence';
        st.sb = sb;
        fill();
      } catch {
        fail();
      }
    },
    { once: true },
  );
  const feeding = window.setInterval(fill, 400);
  // A part ends between two of the player's own reports of the time, so it is watched more closely than that.
  const watching = window.setInterval(tick, 40);
  const onPlay = () => (st.playing = true);
  const onPause = () => {
    if (!st.ours) st.playing = false;
    st.ours = false;
  };
  // Run dry on the last part, with nothing more to come: that is its end.
  const onWaiting = () => {
    if (st.cur === parts.length - 1 && st.feedPart >= parts.length && !st.want && st.holding < 0 && !st.done && endOf(st.cur) !== undefined && el.currentTime >= endOf(st.cur)! - 0.5) onward();
  };
  el.addEventListener('play', onPlay);
  el.addEventListener('pause', onPause);
  el.addEventListener('waiting', onWaiting);
  return {
    go: (part, mark, andPlay, into) => {
      if (part < 0 || part >= parts.length) return;
      if (andPlay) st.playing = true;
      move(part, mark, into);
    },
    resume: () => {
      if (st.holding < 0) return;
      st.playing = true;
      move(st.holding);
    },
    close: () => {
      st.closed = true;
      window.clearTimeout(opened);
      window.clearInterval(feeding);
      window.clearInterval(watching);
      el.removeEventListener('play', onPlay);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('waiting', onWaiting);
      el.pause();
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
    },
  };
}
