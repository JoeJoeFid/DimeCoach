// Uploads that carry on by themselves. One is begun from a page, and is the site's from then on:
// it keeps going when the page is left, and is shown in the corner of the screen while its own
// page is not there to show it. What the page wants done when it ends is done only if the page is
// still open, so the work itself (`work`) has to do everything the server needs.
import { useEffect, useRef, useSyncExternalStore } from 'react';

export interface UploadJob {
  id: number;
  /** The page it was begun from, as that page names itself. */
  where: string;
  name: string;
  /** `reading` until the first of it has been sent. */
  state: 'reading' | 'sending' | 'done' | 'failed';
  /** How far it has got, from 0 to 1. */
  share: number;
  /** Bytes sent, and how many there are to send as near as is known. */
  sent: number;
  of: number;
  /** Bits a second, over the last several seconds. 0 while it is not known. */
  speed: number;
  /** Once it has ended away from its page: what became of it, or why it failed. */
  note: string;
}
export interface UploadWork {
  /** Says how far it has got. `share` is for when the bytes are not the measure of it. */
  report: (p: { sent: number; of: number; share?: number }) => void;
  stopped: () => boolean;
  /** Aborted when the upload is cancelled. */
  signal: AbortSignal;
  /** Something to be done when the upload is cancelled. */
  onCancel: (fn: () => void) => void;
  /** Whether the page it was begun from is open now, to take what comes of it. */
  watched: () => boolean;
}
/** How an upload ended, for the page it was begun from. */
export type UploadEnd = { ok: true; result: unknown; note: string } | { ok: false; error: string };

/** How far back the speed is worked out over: long enough to be steady, short enough to follow the connection. */
const SPEED_OVER_MS = 12000;

interface Inner {
  stopped: boolean;
  ctrl: AbortController;
  onCancel: (() => void)[];
  marks: { at: number; bytes: number }[];
  told: number;
}
let jobs: UploadJob[] = [];
/** The pages open now, by name, and what each wants told when an upload of its own ends. */
const pages = new Map<string, Set<(e: UploadEnd, job: UploadJob) => void>>();
let snap: { jobs: UploadJob[]; here: string[] } = { jobs, here: [] };
const inner = new Map<number, Inner>();
const subs = new Set<() => void>();
let nextId = 1;

const warn = (e: BeforeUnloadEvent) => e.preventDefault();
let warning = false;
const emit = () => {
  snap = { jobs, here: [...pages.keys()] };
  // Leaving the site altogether would lose what is still going.
  const active = jobs.some((j) => j.state === 'reading' || j.state === 'sending');
  if (active !== warning) {
    warning = active;
    if (active) window.addEventListener('beforeunload', warn);
    else window.removeEventListener('beforeunload', warn);
  }
  subs.forEach((f) => f());
};
const change = (id: number, patch: Partial<UploadJob>) => {
  jobs = jobs.map((j) => (j.id === id ? { ...j, ...patch } : j));
  emit();
};
const drop = (id: number) => {
  jobs = jobs.filter((j) => j.id !== id);
  inner.delete(id);
  emit();
};

/** Begins an upload. `work` does all of it, and gives what the page is to be handed and a line saying what became of it. */
export function startUpload(o: { where: string; name: string; work: (w: UploadWork) => Promise<{ result?: unknown; note?: string }> }): number {
  const id = nextId++;
  const me: Inner = { stopped: false, ctrl: new AbortController(), onCancel: [], marks: [], told: 0 };
  inner.set(id, me);
  jobs = [...jobs, { id, where: o.where, name: o.name, state: 'reading', share: 0, sent: 0, of: 0, speed: 0, note: '' }];
  emit();
  const end = (e: UploadEnd) => {
    if (me.stopped) return;
    const job = jobs.find((j) => j.id === id);
    if (!job) return;
    const told = pages.get(o.where);
    // Its page is open: the page says how it went. Else it is left in the corner to be read.
    if (told?.size) {
      drop(id);
      told.forEach((f) => f(e, job));
    } else change(id, e.ok ? { state: 'done', share: 1, speed: 0, note: e.note } : { state: 'failed', speed: 0, note: e.error });
  };
  o.work({
    report: ({ sent, of, share }) => {
      if (me.stopped || of <= 0) return;
      const now = performance.now();
      const last = sent >= of;
      // Often enough to be seen moving, and no oftener.
      if (!last && me.told && now - me.told < 250) return;
      me.told = now;
      const m = me.marks;
      m.push({ at: now, bytes: sent });
      while (m.length > 2 && m[1].at <= now - SPEED_OVER_MS) m.shift();
      const [a, b] = [m[0], m[m.length - 1]];
      const speed = b.at - a.at >= 400 ? ((b.bytes - a.bytes) * 8000) / (b.at - a.at) : 0;
      const was = jobs.find((j) => j.id === id);
      change(id, { state: 'sending', sent, of, share: Math.max(0, Math.min(1, share ?? sent / of)), speed: speed > 0 ? speed : (was?.speed ?? 0) });
    },
    stopped: () => me.stopped,
    signal: me.ctrl.signal,
    onCancel: (fn) => me.onCancel.push(fn),
    watched: () => !!pages.get(o.where)?.size,
  }).then(
    (r) => end({ ok: true, result: r.result, note: r.note ?? '' }),
    (e) => end({ ok: false, error: (e as Error).message || 'The upload failed.' }),
  );
  return id;
}

/** Stops an upload that is going, or clears away one that has ended. */
export function cancelUpload(id: number) {
  const me = inner.get(id);
  if (me && !me.stopped) {
    me.stopped = true;
    const going = jobs.some((j) => j.id === id && (j.state === 'reading' || j.state === 'sending'));
    if (going) {
      me.ctrl.abort();
      me.onCancel.forEach((f) => f());
    }
  }
  drop(id);
}

const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
const active = (j: UploadJob) => j.state === 'reading' || j.state === 'sending';

/**
 * For a page that begins uploads: those of its own that are going now, to be shown on it. While
 * the page is open they are not shown in the corner, and `onEnd` is told how each one ended.
 */
export function useUploads(where: string, onEnd: (e: UploadEnd, job: UploadJob) => void): UploadJob[] {
  const latest = useRef(onEnd);
  latest.current = onEnd;
  useEffect(() => {
    const f = (e: UploadEnd, job: UploadJob) => latest.current(e, job);
    const set = pages.get(where) ?? new Set();
    pages.set(where, set);
    set.add(f);
    emit();
    return () => {
      set.delete(f);
      if (set.size === 0 && pages.get(where) === set) pages.delete(where);
      emit();
    };
  }, [where]);
  const s = useSyncExternalStore(subscribe, () => snap);
  return s.jobs.filter((j) => j.where === where && active(j));
}

/** The uploads whose own page is not open to show them, and those that ended while it was not: for the corner of the screen. */
export function useStrayUploads(): UploadJob[] {
  const s = useSyncExternalStore(subscribe, () => snap);
  return s.jobs.filter((j) => !active(j) || !s.here.includes(j.where));
}
