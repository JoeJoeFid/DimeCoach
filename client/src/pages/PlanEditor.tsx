import { OpponentNames } from './TeamOpponents';
import SportIcon from '../components/SportIcon';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEventHandler, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, closestCenter, useDraggable, useSensor, useSensors, type DragEndEvent, type DragMoveEvent, type Modifier } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { api, writesSoFar, newKey } from '../api';
import { useApp } from '../App';
import type { Drill, ImportDraft, Item, Plan, Play, Player, ScheduleEvent, Tag, Team } from '../types';
import { buildSchedule, clashWords, overlapsOf } from '../schedule';
import { blankItem, clean, fmtClock, fmtDateShort, parseClock, fmtDuration, hasTerms, htmlLines, htmlPreview, htmlText, isBlankHtml, isPlainHtml, linesHtml, searchSnippet, searchTerms, planMinutes, roomyScreen, schedule, slotGroups, slotLabel, type Slot } from '../util';
import ItemBody from '../components/ItemBody';
import RichText from '../components/RichText';
import { StarIcon } from '../components/Browsers';
import { Field, Modal, MoreMenu, SaveState, TagChip, type MenuItem, ShareIcon } from '../components/bits';
import { CommunityPicker, ShareDialog } from '../components/community';
import { confirmDialog, promptDialog } from '../components/dialogs';
import { deleteLater, showUndo, Done } from '../components/toasts';
import CategoryRows from '../components/CategoryRows';
import PlanDiscussion, { PlanCollaborators } from '../components/PlanDiscussion';
import Hit from '../components/Hit';
import GamePlanner from '../components/GamePlanner';
import { audienceWords } from '../components/Announcements';
import type { Audience } from '../api';
import GameVideo from '../components/GameVideo';
import { ScoreGameView } from './ScoreGame';
import { SubTabs } from '../components/cx';
import { gameHasContent } from '../game';
import { DraftReview, SourcePicker, defaultChoices, resolveDraft, useAiStatus, type DraftChoices } from '../components/planImport';

type SaveState = 'saved' | 'dirty' | 'saving' | 'error';
/**
 * Keeps the tile being dragged in centred on the pointer. The place it will land is judged by
 * the pointer, so the tile and its landing place stay together wherever the tile was picked up.
 */
const centreOnPointer: Modifier = ({ activatorEvent, activeNodeRect, overlayNodeRect, transform }) => {
  if (!activatorEvent || !activeNodeRect || !overlayNodeRect) return transform;
  const at = activatorEvent as PointerEvent;
  return {
    ...transform,
    x: transform.x + (at.clientX - activeNodeRect.left) - overlayNodeRect.width / 2,
    y: transform.y + (at.clientY - activeNodeRect.top) - overlayNodeRect.height / 2,
  };
};
const COMPACT_KEY = 'practiceplan.planCompact';

// Things dragged in from the side list are not in the plan yet. Their ids say what to make:
// "new:custom", "new:break", or "new:drill:<id>".
const NEW = 'new:';
const isNew = (id: string | number) => String(id).startsWith(NEW);

export default function PlanEditor() {
  const { id } = useParams();
  const planId = Number(id);
  const navigate = useNavigate();
  const app = useApp();

  const [plan, setPlan] = useState<Plan | null>(null);
  // Whether this person may broadcast this team's games: a game then has a Broadcast tab.
  const [mayBroadcast, setMayBroadcast] = useState(false);
  const castTeam = plan?.is_game && !plan.is_template ? plan.team_id : 0;
  useEffect(() => {
    setMayBroadcast(false);
    if (!castTeam) return;
    let gone = false;
    api.streams(castTeam).then((l) => !gone && setMayBroadcast(l.can.broadcast), () => {});
    return () => {
      gone = true;
    };
  }, [castTeam]);
  const [players, setPlayers] = useState<Player[]>([]);
  // On a phone the details are one line until asked for, so the schedule comes first.
  const [headOpen, setHeadOpen] = useState(false);
  // The plan's notes, opened in the bigger editor.
  const [bigNotes, setBigNotes] = useState(false);
  // Whether the box of earlier practices is open.
  const [lookingBack, setLookingBack] = useState(false);
  const [glancing, setGlancing] = useState(false);
  const [drills, setDrills] = useState<Drill[]>([]);
  const [plays, setPlays] = useState<Play[]>([]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pickAt, setPickAt] = useState<number | null>(null);
  const [focusKey, setFocusKey] = useState('');
  /** Whether the "start from a previous practice" picker is open. */
  const [starting, setStarting] = useState(false);
  const [sharing, setSharing] = useState(false);
  /** Where a drill taken from a community library will be inserted. */
  const [communityAt, setCommunityAt] = useState<number | null>(null);
  /** What is being dragged in from the side list, and the place in the plan it would land. */
  const [incoming, setIncoming] = useState('');
  const [dropAt, setDropAt] = useState<number | null>(null);
  /** True while the place it would land is beside an item already there, sharing its time. */
  const [dropBeside, setDropBeside] = useState(false);
  const column = useRef<HTMLDivElement>(null);
  // The pointer's place on the screen while something is being dragged in from the side list.
  const pointer = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (!incoming) return;
    const follow = (e: PointerEvent) => {
      pointer.current = { x: e.clientX, y: e.clientY };
    };
    window.addEventListener('pointermove', follow, true);
    return () => {
      window.removeEventListener('pointermove', follow, true);
      pointer.current = null;
    };
  }, [incoming]);
  // Compact rows show only the time, title and minutes, to see more of the practice at once. That is
  // how it starts; choosing Detailed is remembered on this computer.
  const [compact, setCompact] = useState(() => localStorage.getItem(COMPACT_KEY) !== '0');
  const chooseCompact = (on: boolean) => {
    setCompact(on);
    localStorage.setItem(COMPACT_KEY, on ? '1' : '0');
  };
  const [searchParams, setSearchParams] = useSearchParams();
  const [importing, setImporting] = useState(searchParams.has('import') && app.user.can_import);

  // --- Autosave ---------------------------------------------------------
  const latest = useRef<Plan | null>(null);
  // A game's details as they stood when it was opened, and telling the team about them.
  const opened = useRef<{ id: number; details: string } | null>(null);
  const [telling, setTelling] = useState(false);
  const [told, setTold] = useState('');
  const [gameNotice, setGameNotice] = useState<{ title: string; body: string; to: Audience[] } | null>(null);
  const version = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  // A practice or game just started from "Add" is not kept until something about it is changed:
  // left as it was, it is taken away again. `untouched` is true for as long as that could happen.
  const location = useLocation();
  const arrived = useRef(location);
  arrived.current = location;
  const untouched = useRef(false);
  const writesAtStart = useRef(0);
  const [unsaved, setUnsaved] = useState(false);
  // Set by the first change, so the "All changes saved" that follows is noticed, once.
  const [firstSave, setFirstSave] = useState(false);
  /** Something has been done to it: from here on it is kept like any other. */
  const touch = useCallback(() => {
    if (!untouched.current) return;
    untouched.current = false;
    setUnsaved(false);
    setFirstSave(true);
    // The mark that it was new comes off the address, so opening this page again later never takes it away.
    navigate(arrived.current.pathname + arrived.current.search, { replace: true, state: null });
  }, [navigate]);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    const p = latest.current;
    if (!p) return;
    const v = version.current;
    setSaveState('saving');
    try {
      await api.savePlan(p);
      if (version.current === v) setSaveState('saved');
    } catch (e) {
      setSaveState('error');
      setError(`Could not save: ${(e as Error).message}`);
    }
  }, []);

  const update = useCallback(
    (patch: Partial<Plan>) => {
      if (!latest.current) return;
      touch();
      const next = { ...latest.current, ...patch };
      latest.current = next;
      version.current++;
      setPlan(next);
      setSaveState('dirty');
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, 700);
    },
    [flush, touch],
  );
  useEffect(() => {
    if (!firstSave || saveState !== 'saved') return;
    const t = window.setTimeout(() => setFirstSave(false), 1600);
    return () => window.clearTimeout(t);
  }, [firstSave, saveState]);

  useEffect(() => {
    let alive = true;
    const dirtyAtStart = version.current;
    const isFresh = !!(arrived.current.state as { fresh?: boolean } | null)?.fresh;
    untouched.current = false;
    setUnsaved(false);
    /** Takes a new one that was left exactly as it started away again. Anything written since it opened, here or by another part of the page, keeps it. */
    const dropIfUntouched = () => {
      if (!untouched.current || writesSoFar() !== writesAtStart.current) return;
      untouched.current = false;
      api.deletePlan(planId).catch(() => {});
    };
    // Closing the tab leaves it too.
    window.addEventListener('pagehide', dropIfUntouched);
    setPlan(null);
    (async () => {
      try {
        const p = await api.plan(planId);
        const [pl, dr, py] = await Promise.all([api.players(p.team_id), api.drills(), api.plays()]);
        if (!alive) return;
        latest.current = p;
        setPlan(p);
        setPlayers(pl);
        setDrills(dr);
        setPlays(py);
        if (p.items.length <= 1) setOpen(new Set(p.items.map((i) => i.key)));
        if (isFresh && !p.is_template && p.items.length === 0) {
          untouched.current = true;
          writesAtStart.current = writesSoFar();
          setUnsaved(true);
        }
      } catch (e) {
        // A new one that was never changed is gone after the page is loaded again: back to the schedule.
        if (alive && isFresh) navigate('/practices', { replace: true });
        else if (alive) setError((e as Error).message);
      }
    })();
    return () => {
      alive = false;
      window.removeEventListener('pagehide', dropIfUntouched);
      dropIfUntouched();
      // Save anything still pending when leaving the page.
      window.clearTimeout(timer.current);
      if (latest.current && version.current !== dirtyAtStart) api.savePlan(latest.current).catch(() => {});
      latest.current = null;
    };
  }, [planId]);

  // --- Derived ----------------------------------------------------------
  const team = app.teams.find((t) => t.id === plan?.team_id);
  const tags = useMemo(() => app.tags.filter((t) => t.sport_id === team?.sport_id), [app.tags, team]);
  const tagIds = useMemo(() => new Set(tags.map((t) => t.id)), [tags]);
  const slots = useMemo(() => (plan ? schedule(plan.start_time, plan.items) : []), [plan]);
  const groups = useMemo(() => (plan ? slotGroups(plan.items) : []), [plan]);
  /** Whether items show clock times. Homework has none, and neither does an all-day plan. */
  const timed = plan?.kind !== 'homework' && !!plan?.start_time;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  if (error && !plan)
    return (
      <div className="page">
        <p className="error">{error}</p>
        <Link to="/practices">Back to practices</Link>
      </div>
    );
  if (!plan) return <div className="page muted">Loading…</div>;

  const isHomework = plan.kind === 'homework';
  // A game has its own screen. A template or a homework sheet never does.
  const gameMode = plan.is_game && !plan.is_template && !isHomework;
  // Practice or game: it stands to the right of the title, and says what it is by itself.
  const kindSwitch = !isHomework && (
    <div className="seg plan-kind" role="group" aria-label="Practice or game">
      <button type="button" className={plan.is_game ? '' : 'on'} aria-pressed={!plan.is_game} onClick={() => update({ is_game: false })}>
        Practice
      </button>
      <button type="button" className={plan.is_game ? 'on' : ''} aria-pressed={plan.is_game} onClick={() => update({ is_game: true })}>
        Game
      </button>
    </div>
  );
  // Which part of a game is showing. It is in the address, so a link can open the score or the video.
  const askedView = searchParams.get('view');
  const gameView: 'plan' | 'score' | 'video' | 'broadcast' = gameMode && (askedView === 'score' || askedView === 'video' || askedView === 'broadcast') ? askedView : 'plan';
  const listPath = isHomework ? '/homework' : '/practices';
  const mins = planMinutes(plan, tagIds);
  const total = mins.work + mins.breaks;

  // --- Item operations --------------------------------------------------
  const setItems = (items: Item[]) => update({ items });
  const patchItem = (key: string, patch: Partial<Item>) =>
    setItems((latest.current ?? plan).items.map((it) => (it.key === key ? { ...it, ...patch } : it)));
  const insertAt = (index: number, item: Item, expand = true) => {
    const items = [...plan.items];
    items.splice(index, 0, item);
    setItems(items);
    if (expand && item.kind === 'item') setOpen((o) => new Set(o).add(item.key));
  };
  const toggle = (key: string) =>
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  const removeItem = async (it: Item) => {
    // An item someone has filled in is worth a second look. Empty items and breaks go straight away.
    const hasContent =
      it.kind === 'item' &&
      (it.title.trim() !== '' || !isBlankHtml(it.notes_html) || !isBlankHtml(it.coach_notes_html) || it.groups.length > 0 || it.images.length > 0 || it.videos.length > 0 || it.links.length > 0 || it.player_notes.length > 0);
    if (hasContent) {
      const ok = await confirmDialog({
        title: `Remove "${it.title.trim() || 'Untitled item'}" from this ${isHomework ? 'homework sheet' : 'practice'}?`,
        body: 'Its notes, pictures, groups and player notes go with it.',
        confirmLabel: 'Remove item',
        danger: true,
      });
      if (!ok) return;
    }
    const items = (latest.current ?? plan).items;
    const at = items.findIndex((x) => x.key === it.key);
    // If it led a shared time slot, the next one takes over the slot and does not join whatever is above.
    setItems(items.filter((x) => x.key !== it.key).map((x, i) => (i === at && !it.beside && x.beside ? { ...x, beside: false } : x)));
    // Only an item with something in it is worth a way back.
    if (hasContent)
      showUndo({
        message: `Removed "${it.title.trim() || 'Untitled item'}".`,
        // Back where it was, as it was, among whatever the plan holds by then.
        onUndo: () => {
          // Only while this same plan is still the one open.
          const now = latest.current?.id === plan.id ? latest.current.items : null;
          if (!now || now.some((x) => x.key === it.key)) return;
          const next = [...now];
          next.splice(Math.min(at, next.length), 0, it);
          setItems(next);
        },
        onExpire: () => {},
      });
  };
  /** Puts an item in the time slot of the one above it, or gives it back a slot of its own. */
  const setBeside = (key: string, beside: boolean) => patchItem(key, { beside });
  /**
   * The place in the plan a dragged-in thing would take. Anywhere over the plan's column counts,
   * not just over an item: it lands after every item whose middle is above the pointer, so the
   * gaps between items and all the space under the last one are good places to let go.
   */
  const landing = (e: DragMoveEvent | DragEndEvent) => {
    const el = column.current;
    if (!el) return null;
    // Where the pointer really is on the screen. Working it out from how far the drag has moved
    // goes wrong as soon as the page scrolls under it, which put the landing place below the tile being held.
    const start = e.activatorEvent as PointerEvent;
    const { x, y } = pointer.current ?? { x: start.clientX + e.delta.x, y: start.clientY + e.delta.y };
    const box = el.getBoundingClientRect();
    if (x < box.left || x > box.right) return null;
    // The "Drop here" space pushes the rows after it down. Judge by where they would be without
    // it, or the space would chase the pointer and never settle.
    const space = el.querySelector(':scope > .drop-slot:not(.idle)')?.getBoundingClientRect();
    const pushed = space ? space.height + 12 : 0;
    // Over a "same time" area at the right of a slot: it joins that slot.
    for (const zone of el.querySelectorAll<HTMLElement>('.beside-zone')) {
      const r = zone.getBoundingClientRect();
      const down = space && r.top > space.top ? pushed : 0;
      if (x >= r.left && x <= r.right && y >= r.top - down && y <= r.bottom - down) return { at: Number(zone.dataset.end), beside: true };
    }
    let at = 0;
    for (const group of el.querySelectorAll<HTMLElement>(':scope > .slot-group')) {
      // Judged against the item itself, not the gap with the add buttons under it.
      const r = (group.querySelector('.slot-box') ?? group).getBoundingClientRect();
      const top = space && r.top > space.top ? r.top - pushed : r.top;
      if (y > top + r.height / 2) at = Number(group.dataset.end);
    }
    return { at, beside: false };
  };
  /** Adds what a side-list id stands for. With no place given it goes at the end. */
  const addNew = (id: string, index = (latest.current ?? plan).items.length, beside = false) => {
    const what = id.slice(NEW.length);
    if (what === 'custom') return addCustom(index, beside);
    if (what === 'break') return insertAt(index, blankItem(newKey(), 'break'));
    const drill = drills.find((d) => d.id === Number(what.split(':')[1]));
    if (drill) addDrill(drill, index, beside);
  };
  const onDragEnd = (e: DragEndEvent) => {
    if (isNew(e.active.id)) {
      const spot = landing(e);
      setIncoming('');
      setDropAt(null);
      setDropBeside(false);
      if (spot) addNew(String(e.active.id), spot.at, spot.beside);
      return;
    }
    if (!e.over) return;
    const from = plan.items.findIndex((i) => i.key === e.active.id);
    const to = plan.items.findIndex((i) => i.key === e.over!.id);
    if (from < 0 || to < 0) return;
    const moved = plan.items[from];
    const paired = !!moved.beside || !!plan.items[from + 1]?.beside;
    // Let go more or less where it started: nothing to do, unless it was pulled out of a shared box.
    if (from === to && !(paired && Math.hypot(e.delta.x, e.delta.y) > 30)) return;
    // An item moved by its handle gets a time slot of its own where it lands. If it led a shared
    // slot, the item that was beside it takes that slot over.
    const rest = plan.items.map((it, i) => (i === from + 1 && !moved.beside ? { ...it, beside: false } : it)).filter((_, i) => i !== from);
    // It lands before or after the whole slot it was dropped on, never in the middle of a shared one.
    const target = slotGroups(rest).find((g) => g.includes(Math.min(to > from ? to - 1 : to, rest.length - 1)))!;
    const at = to > from ? target[target.length - 1] + 1 : to === from ? Math.min(from, rest.length) : target[0];
    rest.splice(at, 0, { ...moved, beside: false });
    setItems(rest);
  };
  const addDrill = (d: Drill, index: number, beside = false) => {
    insertAt(
      index,
      {
        ...blankItem(newKey()),
        title: d.name,
        duration_min: d.duration_min,
        notes_html: d.notes_html,
        coach_notes_html: d.coach_notes_html,
        callout: d.callout,
        groups: d.groups.map((g) => ({ ...g, members: [] })),
        images: (d.images || []).map((im) => ({ ...im })),
        play_ids: [...(d.play_ids || [])],
        links: (d.links || []).map((l) => ({ ...l })),
        videos: (d.videos || []).map((v) => ({ ...v })),
        tag_ids: [...d.tag_ids],
        drill_id: d.id,
        beside,
      },
      false,
    );
    setPickAt(null);
  };
  const saveToLibrary = async (it: Item) => {
    if (!team) return;
    try {
      const d = await api.createDrill({
        sport_id: team.sport_id,
        name: it.title || 'Untitled drill',
        duration_min: it.duration_min,
        notes_html: it.notes_html,
        coach_notes_html: it.coach_notes_html,
        callout: it.callout,
        groups: it.groups,
        images: it.images,
        play_ids: it.play_ids,
        links: it.links,
        videos: it.videos,
        tag_ids: it.tag_ids,
      });
      setDrills((ds) => [...ds, d]);
      patchItem(it.key, { drill_id: d.id });
      setNotice(`Saved "${d.name}" to the drill library.`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  // --- Plan operations --------------------------------------------------
  const saveAsTemplate = async () => {
    const name = await promptDialog({ title: 'Name this template', initial: plan.title || 'Practice template', confirmLabel: 'Save template' });
    if (!name) return;
    try {
      await flush();
      await api.createPlan({ team_id: plan.team_id, from_plan_id: plan.id, is_template: true, title: name });
      setNotice(`Saved template "${name}". Find it on the ${isHomework ? 'Homework' : 'Schedule'} page.`);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const duplicate = async () => {
    try {
      await flush();
      const copy = await api.createPlan({ team_id: plan.team_id, from_plan_id: plan.id, date: plan.date });
      navigate(`/plans/${copy.id}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const remove = async () => {
    const what = plan.is_template ? 'template' : isHomework ? 'homework sheet' : plan.is_game ? 'game' : 'practice';
    // Something that came from the team calendar comes off the schedule along with its plan: left there, it would only show again as not planned yet.
    const scheduled = !plan.is_template && !isHomework;
    const body = scheduled && team?.calendar_url ? `The plan is deleted.${plan.event_uid ? ' If it is for something on your team calendar, that comes off the schedule here too. You can put it back from the Schedule page.' : ''} After the few seconds given to undo it, the plan cannot be brought back.` : 'This cannot be undone.';
    if (!(await confirmDialog({ title: `Delete this ${what}?`, body, confirmLabel: 'Delete', danger: true }))) return;
    // Saved as it stands, so undoing the delete brings back exactly what was here.
    await flush();
    latest.current = null;
    deleteLater({ key: `plan:${plan.id}`, message: `Deleted the ${what}${plan.title ? ` "${plan.title}"` : ''}.`, run: () => api.deletePlan(plan.id, scheduled) });
    navigate(listPath);
  };
  const openPrint = async () => {
    await flush();
    navigate(`/plans/${plan.id}/print`);
  };

  const addCustom = (index: number, beside = false) => {
    const item = { ...blankItem(newKey()), beside };
    insertAt(index, item);
    setFocusKey(item.key);
  };
  const libraryDrills = drills.filter((d) => d.sport_id === team?.sport_id);
  /**
   * The gap between items. "+ Drill" opens the drill library straight away. Writing one from scratch,
   * or taking one from a community, is offered at the top of it.
   */
  // Less-used actions live behind the "..." button, so the header stays quiet.
  const moreItems: MenuItem[] = [
    ...(!isHomework && app.user.can_import ? [{ label: 'Import plan', onSelect: () => setImporting(true) }] : []),
    { label: 'Duplicate', onSelect: duplicate },
    ...(!plan.is_template ? [{ label: 'Save as template', onSelect: saveAsTemplate }] : []),
    { label: 'Delete', onSelect: remove, danger: true },
  ];
  const sheet = isHomework ? 'homework sheet' : 'practice';
  // The coaches' own notes for the day. On a practice they sit at the top; on a game, down with the game plan.
  // Notes written in the bigger editor keep their styling, and are shown as written: pressing them opens the editor again.
  const styled = !isBlankHtml(plan.notes_html || '');
  const styledNotes = (
    <button type="button" className="input notes-styled" onClick={() => setBigNotes(true)} title="Open these notes in the editor" aria-label="Notes. Open them in the editor">
      <span className="rich sheet-notes" dangerouslySetInnerHTML={clean(plan.notes_html || '')} />
    </button>
  );
  const coachNotes = (
    <>
      {plan.event_notes && (
        <div className="event-notes">
          <span className="field-label">From the calendar</span>
          <p>{plan.event_notes}</p>
        </div>
      )}
      {gameMode ? (
        // On a game the box they sit in is already headed "Coach notes".
        styled ? (
          styledNotes
        ) : (
          <textarea className="input" rows={6} aria-label="Coach notes" placeholder="Jot down anything for this game: the focus, who is out, what to remember" value={plan.notes} onChange={(e) => update({ notes: e.target.value })} />
        )
      ) : styled ? (
        <div className="field">
          <span className="field-label">Notes</span>
          {styledNotes}
        </div>
      ) : (
        <Field label="Notes">
          <textarea className="input" rows={3} placeholder="Jot down anything for this day: the focus, who is out, what to bring" value={plan.notes} onChange={(e) => update({ notes: e.target.value })} />
        </Field>
      )}
      <div className="notes-foot">
        <button type="button" className="btn small notes-expand" onClick={() => setBigNotes(true)} title="Write these notes in a bigger editor, with bold, lists and more room">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" />
          </svg>
          Expand
        </button>
      </div>
      {bigNotes && (
        <Modal wide title={gameMode ? 'Coach notes' : 'Notes'} onClose={() => setBigNotes(false)}>
          <div className="notes-big">
            {/* What is written is kept as it is typed. Notes with no styling in them go back to being plain ones. */}
            <RichText ariaLabel="Notes" value={styled ? plan.notes_html || '' : linesHtml(plan.notes)} onChange={(html) => update({ notes: htmlLines(html), notes_html: isPlainHtml(html) ? '' : html })} />
          </div>
          <div className="modal-actions">
            <button type="button" className="btn primary" onClick={() => setBigNotes(false)}>
              Done
            </button>
          </div>
        </Modal>
      )}
    </>
  );
  // What the team is told about a game. The button to tell them is ready when this differs from what they were last told,
  // or, for a game they were never told about, from how it stood when it was opened.
  const details = JSON.stringify([plan.title, plan.date, plan.start_time, plan.location, plan.game?.opponent ?? '', plan.game?.side ?? '', plan.game?.arrive ?? '', plan.game?.uniform ?? '', plan.game?.bring ?? '', plan.game?.parent_notes ?? '']);
  if (opened.current?.id !== plan.id) opened.current = { id: plan.id, details };
  const toTell = details !== (plan.game?.notified ?? opened.current.details);
  // Pressing the button shows the message first. Nothing goes out until it is confirmed there.
  const notifyTeam = async () => {
    setTelling(true);
    setTold('');
    try {
      // What is on the screen is saved first, so the message says what the coach sees.
      await flush();
      setGameNotice(await api.previewGameNotice(plan.id));
    } catch (e) {
      setError(`Could not prepare the message: ${(e as Error).message}`);
    }
    setTelling(false);
  };
  const sendNotice = async () => {
    setTelling(true);
    try {
      await flush();
      await api.notifyGame(plan.id);
      update({ game: { ...latest.current?.game, notified: details } });
      setTold('The team was told.');
      setGameNotice(null);
    } catch (e) {
      setError(`Could not notify the team: ${(e as Error).message}`);
      setGameNotice(null);
    }
    setTelling(false);
  };
  /** Fills this (empty) plan with a copy of another plan's items. The other plan is not changed. */
  const startFrom = (source: Plan) => {
    setItems(source.items.map((it) => ({ ...structuredClone(it), key: newKey() })));
    setStarting(false);
    setNotice(
      `Started from ${source.is_template ? `the template "${source.title}"` : `the ${sheet} on ${fmtDateShort(source.date)}`}. Change anything you like: the original is untouched.`,
    );
  };

  /** The space that opens up where a dragged-in thing will land. */
  const dropSlot = <div className="drop-slot">Drop here</div>;
  const inserter = (index: number) =>
    (
      <div className="inserter">
        <button type="button" className="ins-drill" onClick={() => setPickAt(index)}>
          <span className="ins-plus" aria-hidden="true">
            +
          </span>
          Drill
        </button>
        {!isHomework && (
          <button type="button" className="ins-break" onClick={() => insertAt(index, blankItem(newKey(), 'break'))}>
            <span className="ins-plus" aria-hidden="true">
              +
            </span>
            Break
          </button>
        )}
      </div>
    );

  return (
    <div className="page editor plan-editor">
      {/* Across the top: the way back, what this is with its sport's ball, whether it is saved, and at the far end the two things done with a finished plan. */}
      <div className="plan-topbar">
        <Link className="plan-back" to={listPath}>
          ← {isHomework ? 'Homework' : 'Schedule'}
        </Link>
        <h1 className="plan-name">
          <SportIcon sport={app.sportShown} size={26} colored />
          <span>{plan.title.trim() || (plan.is_template ? 'Template' : isHomework ? 'Homework' : gameMode ? 'Game' : 'Practice')}</span>
        </h1>
        <SaveState state={unsaved ? 'new' : saveState} pulse={firstSave} />
        {/* Sharing and printing are of the plan. A game's score and video have neither. */}
        {!plan.is_template && gameView === 'plan' && (
          <div className="plan-topbar-actions">
            <PlanCollaborators planId={plan.id} />
            <button type="button" className="btn" title="Share: send it to coaches, put it in a community, or make a link" onClick={() => setSharing(true)}>
              <ShareIcon size={16} />
              Share
            </button>
            <button type="button" className="btn primary" onClick={openPrint}>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.900" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M7 8.500V4h10v4.500M7 17H5v-7.500h14V17h-2M7 14h10v6H7Z" />
              </svg>
              Print / View
            </button>
          </div>
        )}
      </div>

      {plan.is_template && <p className="banner">This is a template. Use it from the list page to start a new plan.</p>}
      {error && <p className="error">{error}</p>}
      {!plan.is_template && !isHomework && <ClashNote plan={plan} />}
      <Done text={notice} clear={() => setNotice('')} />

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={(e) => {
          if (!isNew(e.active.id)) return;
          const at = e.activatorEvent as PointerEvent;
          pointer.current = { x: at.clientX, y: at.clientY };
          setIncoming(String(e.active.id));
        }}
        onDragMove={(e) => {
          if (!isNew(e.active.id) || !incoming) return;
          const spot = landing(e);
          setDropAt(spot ? spot.at : null);
          setDropBeside(!!spot?.beside);
        }}
        onDragCancel={() => {
          setIncoming('');
          setDropAt(null);
          setDropBeside(false);
        }}
        onDragEnd={onDragEnd}
      >
        {/* A game has three parts: what is planned, keeping score, and its video. */}
        {gameMode && (
          <SubTabs<'plan' | 'score' | 'video' | 'broadcast'>
            boxed
            label="Parts of the game"
            value={gameView}
            onChange={(v) => setSearchParams(v === 'plan' ? {} : { view: v }, { replace: true })}
            tabs={[
              ['plan', 'Plan'],
              ['score', 'Score'],
              ['video', 'Video'],
              // Straight to this device's camera, for someone who may broadcast the team's games.
              ...(mayBroadcast ? [['broadcast', 'Broadcast'] as ['broadcast', string]] : []),
            ]}
          />
        )}
        {gameMode && gameView === 'score' && <ScoreGameView planId={plan.id} />}
        {/* Watching and broadcasting are one thing on the page, so a broadcast under way is not lost by looking at the other tab. */}
        {gameMode && (gameView === 'video' || gameView === 'broadcast') && (
          <GameVideo teamId={plan.team_id} planId={plan.id} title={plan.title || (plan.game?.opponent ? `vs. ${plan.game.opponent}` : 'Game')} cast={gameView === 'broadcast'} onCastEnd={() => setSearchParams({ view: 'video' }, { replace: true })} />
        )}
        <div hidden={gameView !== 'plan'} className={`plan-top ${plan.is_template ? 'alone' : ''}`}>
        <div className={`card plan-head ${headOpen ? 'open' : ''} ${gameMode ? 'game' : ''}`}>
          <button type="button" className="head-brief" onClick={() => setHeadOpen(!headOpen)} aria-expanded={headOpen}>
            <span className="head-brief-text">
              <strong>{plan.title || 'Untitled'}</strong>
              <span className="muted">
                {[!plan.is_template && fmtDateShort(plan.date), !isHomework && (plan.start_time ? fmtClock(parseClock(plan.start_time)) : 'All day'), !isHomework && plan.location].filter(Boolean).join(' · ')}
              </span>
            </span>
            <span className="head-brief-action">{headOpen ? 'Done' : 'Edit details'}</span>
          </button>
          {/* Left: what and when and where, one row each. Right: the coach's notes for the day. */}
          <div className="plan-head-grid">
            <div className="plan-head-left">
              {gameMode ? (
                /* A game: every input the same size, with the times side by side. */
                <div className="game-head">
                  <div className="gh-row">
                    <Field label="Title" grow>
                      <input className="input" value={plan.title} onChange={(e) => update({ title: e.target.value })} />
                    </Field>
                    {kindSwitch}
                    {/* The team's opponents so far are offered as the name is typed. */}
                    <OpponentNames teamId={plan.team_id} />
                    <Field label="Opponent" grow>
                      <input className="input" list="opponent-names" value={plan.game?.opponent ?? ''} placeholder="Who you are playing" onChange={(e) => update({ game: { ...plan.game, opponent: e.target.value } })} />
                    </Field>
                    <div className="field">
                      <span className="field-label">Where</span>
                      <div className="seg" role="group" aria-label="Home or away">
                        {(['home', 'away', 'neutral'] as const).map((side) => (
                          <button key={side} type="button" className={plan.game?.side === side ? 'on' : ''} aria-pressed={plan.game?.side === side} onClick={() => update({ game: { ...plan.game, side: plan.game?.side === side ? '' : side } })}>
                            {side[0].toUpperCase() + side.slice(1)}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="gh-row">
                    <Field label="Date">
                      <input className="input" type="date" value={plan.date} onChange={(e) => update({ date: e.target.value })} />
                    </Field>
                    <StartTime key={plan.id} value={plan.start_time} onChange={(start_time) => update({ start_time })} />
                    <Field label="Arrive by">
                      <input className="input" type="time" value={plan.game?.arrive ?? ''} onChange={(e) => update({ game: { ...plan.game, arrive: e.target.value } })} />
                    </Field>
                    <Field label="Location" grow>
                      <input className="input" value={plan.location} onChange={(e) => update({ location: e.target.value })} />
                    </Field>
                  </div>
                  <div className="gh-row">
                    <Field label="Uniform" grow>
                      <input className="input" value={plan.game?.uniform ?? ''} placeholder="Such as white jerseys" onChange={(e) => update({ game: { ...plan.game, uniform: e.target.value } })} />
                    </Field>
                    <Field label="Bring" grow>
                      <input className="input" value={plan.game?.bring ?? ''} placeholder="Water, both jerseys…" onChange={(e) => update({ game: { ...plan.game, bring: e.target.value } })} />
                    </Field>
                  </div>
                  {/* Sends the game as it now stands to the team. Ready whenever something here has changed since they were last told. */}
                  <div className="gh-notify">
                    <button type="button" className="btn primary" disabled={!toTell || telling} onClick={notifyTeam}>
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M4.5 10v4h3l7 4V6l-7 4ZM17.5 9.5a3.5 3.5 0 0 1 0 5" />
                      </svg>
                      Notify team
                    </button>
                    <span className="muted small" role="status">
                      {told || (toTell ? 'These details have changed since the team was last told.' : 'Change anything here, and you can tell the team.')}
                    </span>
                  </div>
                </div>
              ) : (
                <>
              <div className="plan-title-row">
                <Field label={plan.is_template ? 'Template name' : 'Title'} grow>
                  <input className="input" value={plan.title} onChange={(e) => update({ title: e.target.value })} />
                </Field>
                {kindSwitch}
              </div>
              <div className="fields plan-when">
                {!plan.is_template && (
                  <Field label={isHomework ? 'Date assigned' : 'Date'}>
                    <input className="input" type="date" value={plan.date} onChange={(e) => update({ date: e.target.value })} />
                  </Field>
                )}
                {isHomework && !plan.is_template && (
                  <Field label="Due">
                    <input className="input" type="date" min={plan.date || undefined} value={plan.due_date || ''} onChange={(e) => update({ due_date: e.target.value })} />
                  </Field>
                )}
                {!isHomework && (
                  <StartTime key={plan.id} value={plan.start_time} onChange={(start_time) => update({ start_time })} />
                )}
              </div>
              {!isHomework && (
                <Field label="Location">
                  <input className="input" value={plan.location} onChange={(e) => update({ location: e.target.value })} />
                </Field>
              )}
                </>
              )}
              {/* Earlier ones are for building this one: what was done, and where the time went. */}
              {!gameMode && (
                <button type="button" className="btn small plan-previous-btn" onClick={() => setLookingBack(true)}>
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.900" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M4 12a8 8 0 1 0 2.600-5.900M4 5v4.500h4.500M12 8v4.500l3 1.800" />
                  </svg>
                  See previous {isHomework ? 'homework' : 'practices'}
                </button>
              )}
              {isHomework && !plan.is_template && (
                <div className="assigned">
                  <span className="field-label">For</span>
                  <div className="chips">
                    <button
                      type="button"
                      className={`chip toggle ${plan.assigned.length === 0 ? 'on' : ''}`}
                      aria-pressed={plan.assigned.length === 0}
                      onClick={() => update({ assigned: [] })}
                    >
                      Whole team
                    </button>
                    {players
                      .filter((p) => p.active)
                      .map((p) => {
                        const on = plan.assigned.includes(p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            className={`chip toggle ${on ? 'on' : ''}`}
                            aria-pressed={on}
                            onClick={() => update({ assigned: on ? plan.assigned.filter((x) => x !== p.id) : [...plan.assigned, p.id] })}
                          >
                            {p.name}
                          </button>
                        );
                      })}
                  </div>
                </div>
              )}
            </div>
            {gameMode ? (
              /* A game: what the coaches want parents to know. The coaches' own notes are down with the game plan. */
              <div className="plan-notes">
                <Field label="Parent notes">
                  <textarea
                    className="input"
                    rows={3}
                    maxLength={4000}
                    placeholder="What parents should know about this game: parking, snacks, who to call"
                    value={plan.game?.parent_notes ?? ''}
                    onChange={(e) => update({ game: { ...plan.game, parent_notes: e.target.value } })}
                  />
                </Field>
                <span className="muted small">Parents see these with the game on the team's page.</span>
              </div>
            ) : (
              <div className="plan-notes">{coachNotes}</div>
            )}
          </div>
        </div>
          {/* Coaches talk about the plan here, beside its details. A template is not a day anyone is planning, so it has none. */}
          {!plan.is_template && (
            <div className="plan-top-side">
              <PlanDiscussion planId={plan.id} what={gameMode ? 'game' : isHomework ? 'homework sheet' : 'practice'} />
            </div>
          )}
        </div>

        {gameNotice && (
          <Modal title="Notify the team" onClose={() => setGameNotice(null)}>
            <p className="muted small">This message goes to {audienceWords(gameNotice.to)}. It lands in their Messages and shows on the team's page.</p>
            <div className="notice-preview">
              <strong>{gameNotice.title}</strong>
              <p>{gameNotice.body}</p>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setGameNotice(null)}>
                Cancel
              </button>
              <button type="button" className="btn primary" disabled={telling} onClick={sendNotice}>
                Send to the team
              </button>
            </div>
          </Modal>
        )}
        <div hidden={gameView !== 'plan'} className={`plan-layout ${gameMode ? 'game' : ''}`}>
          {gameMode ? (
            <GamePlanner
              plan={plan}
              players={players}
              plays={plays.filter((p) => p.sport_id === (team?.play_sport_id || team?.sport_id))}
              drills={libraryDrills}
              onChange={(game) => update({ game })}
              onPractice={() => update({ is_game: false })}
              notes={coachNotes}
              actions={
                <>
                  <MoreMenu items={moreItems} />
                </>
              }
            />
          ) : (
            <>
          <Palette drills={libraryDrills} items={plan.items} tags={tags} withBreak={!isHomework} sheet={sheet} onAdd={addNew} />
          <div className={`plan-column ${compact ? 'compact' : ''} ${app.keyboard_access ? '' : 'drag-only'}`} ref={column}>
            <div className="plan-column-head">
              <h2 className="plan-column-title">{isHomework ? plan.title.trim() || 'Homework' : `${plan.title.trim() || 'Practice'} schedule`}</h2>
              <div className="seg" role="group" aria-label="How much each item shows">
                <button type="button" className={compact ? '' : 'on'} aria-pressed={!compact} onClick={() => chooseCompact(false)}>
                  Detailed
                </button>
                <button type="button" className={compact ? 'on' : ''} aria-pressed={compact} onClick={() => chooseCompact(true)}>
                  Compact
                </button>
              </div>
              <div className="plan-column-actions">
                <button type="button" className="btn icon-btn glance-btn" aria-label="At a glance" title="At a glance: where the time goes" onClick={() => setGlancing(true)}>
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.800" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M4 20h16M7 20v-6M12 20V5M17 20v-9" />
                  </svg>
                </button>
                <MoreMenu items={moreItems} />
              </div>
            </div>
            {/* The game side is still there after switching back to a practice. */}
            {!plan.is_game && !plan.is_template && !isHomework && gameHasContent(plan.game) && (
              <p className="banner gp-kept">
                This plan also has a game plan{plan.game?.opponent ? ` (${plan.game.side === 'away' ? 'at' : 'vs.'} ${plan.game.opponent})` : ''}. It is kept as it was.{' '}
                <button type="button" className="link" onClick={() => update({ is_game: true })}>
                  Switch to game
                </button>
              </p>
            )}
            {plan.items.length === 0 ? (
              <div className={`empty ${incoming && dropAt !== null ? 'drop-here' : ''}`}>
                <h2>Nothing scheduled yet</h2>
                <div className="empty-starts">
                  <button className="btn primary start-from" onClick={() => setStarting(true)}>
                    Start from a previous {sheet}
                  </button>
                  {/* The same import the "..." holds, for an account it is turned on for: a plan written somewhere else, read into items by AI. */}
                  {!isHomework && app.user.can_import && (
                    <button className="btn start-from" onClick={() => setImporting(true)} title="Upload a plan you already have, as a document or a photo, and AI turns it into items">
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.900" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M12 3l1.800 4.700L18.500 9.500l-4.700 1.800L12 16l-1.800-4.700L5.500 9.500l4.700-1.800ZM18.500 15l.900 2.100 2.100.900-2.100.900-.900 2.100-.900-2.100-2.100-.900 2.100-.900Z" />
                      </svg>
                      Import a plan with AI
                    </button>
                  )}
                </div>
                {inserter(0)}
              </div>
            ) : (
              <SortableContext items={plan.items.map((i) => i.key)} strategy={verticalListSortingStrategy}>
                {groups.map((group) => {
                  const first = group[0];
                  const end = group[group.length - 1] + 1;
                  const shared = group.length > 1;
                  return (
                    <Fragment key={plan.items[first].key}>
                      {incoming && !dropBeside && dropAt === first && dropSlot}
                      <div className={`slot-group ${shared ? 'paired' : ''}`} data-end={end}>
                        {/* The outline around drills that share a time. The buttons for adding the next item stay below it. */}
                        <div className="slot-box">
                          {/* One time for everything in the box, on the same line as the drills. */}
                          {shared && timed && <span className="time slot-time">{slotLabel(slots[first])}</span>}
                          <div className="slot-row">
                            {group.map((i) => {
                              const it = plan.items[i];
                              return (
                                <SortableRow
                                  key={it.key}
                                  still={incoming !== ''}
                                  item={it}
                                  slot={slots[i]}
                                  shared={shared}
                                  canJoin={i > 0 && it.kind !== 'break' && plan.items[i - 1].kind !== 'break'}
                                  isHomework={isHomework}
                                  timed={timed}
                                  isOpen={open.has(it.key)}
                                  autoFocusTitle={it.key === focusKey}
                                  tags={tags}
                                  players={players}
                                  plays={plays.filter((p) => p.sport_id === (team?.play_sport_id || team?.sport_id))}
                                  onToggle={() => toggle(it.key)}
                                  onPatch={(patch) => patchItem(it.key, patch)}
                                  onDelete={() => removeItem(it)}
                                  onDuplicate={() => insertAt(end, { ...structuredClone(it), key: newKey(), beside: false }, false)}
                                  onSaveToLibrary={() => saveToLibrary(it)}
                                  onBeside={(beside) => setBeside(it.key, beside)}
                                />
                              );
                            })}
                            {/* While a drill is being dragged in: let go here to run it at the same time as this one. */}
                            {incoming && incoming !== `${NEW}break` && plan.items[first].kind !== 'break' && (
                              <div className={`beside-zone ${dropBeside && dropAt === end ? 'on' : ''}`} data-end={end}>
                                Drop here to run it at the same time
                              </div>
                            )}
                          </div>
                        </div>
                        {inserter(end)}
                      </div>
                    </Fragment>
                  );
                })}
                {/* Under the last item: always there while dragging, so the end of the plan is an easy target. */}
                {incoming && (dropAt === plan.items.length && !dropBeside ? dropSlot : <div className="drop-slot idle">or drop here to add it at the end</div>)}
              </SortableContext>
            )}

          </div>
            </>
          )}
        </div>
        <DragOverlay dropAnimation={null} modifiers={[centreOnPointer]}>{incoming && <div className="palette-tile lifted">{paletteLabel(incoming, drills)}</div>}</DragOverlay>
      </DndContext>

      {lookingBack && <PreviousBrowser current={plan} tags={tags} onClose={() => setLookingBack(false)} />}
      {glancing && (
        <Modal title="At a glance" onClose={() => setGlancing(false)}>
          <Glance mins={mins} tags={tags} total={total} ends={timed && slots.length > 0 ? fmtClock(slots[slots.length - 1].end) : ''} />
        </Modal>
      )}
      {importing && team && (
        <ImportModal
          team={team}
          tags={tags}
          players={players}
          drills={drills}
          hasItems={plan.items.length > 0}
          onClose={() => {
            setImporting(false);
            if (searchParams.has('import')) setSearchParams({}, { replace: true });
          }}
          onApply={(items, mode, roster, library) => {
            setDrills(library);
            setItems(mode === 'replace' ? items : [...(latest.current ?? plan).items, ...items]);
            setPlayers(roster);
            setImporting(false);
            if (searchParams.has('import')) setSearchParams({}, { replace: true });
            setNotice(`Imported ${items.filter((i) => i.kind === 'item').length} items. Review them below.`);
          }}
        />
      )}

      {sharing && <ShareDialog kind="plan" itemId={plan.id} title={plan.title || 'Practice'} onClose={() => setSharing(false)} />}
      {communityAt !== null && (
        <CommunityPicker
          kind="drill"
          onClose={() => setCommunityAt(null)}
          onAdded={async (drillId) => {
            // The drill is now in this coach's own library: reload it, then drop it in like any other drill.
            const at = communityAt;
            setCommunityAt(null);
            try {
              const library = await api.drills();
              setDrills(library);
              const d = library.find((x) => x.id === drillId);
              if (d) addDrill(d, at);
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        />
      )}
      {starting && <PreviousPlanPicker current={plan} tags={tags} onPick={startFrom} onClose={() => setStarting(false)} />}

      {pickAt !== null && (
        <DrillPicker
          drills={libraryDrills}
          tags={tags}
          onPick={(d) => addDrill(d, pickAt)}
          onCustom={() => {
            const at = pickAt;
            setPickAt(null);
            if (at !== null) addCustom(at);
          }}
          onCommunity={() => {
            setCommunityAt(pickAt);
            setPickAt(null);
          }}
          onClose={() => setPickAt(null)}
        />
      )}
    </div>
  );
}

type Minutes = ReturnType<typeof planMinutes>;
/** True when a practice has time under at least one category, so there are bars to show. */
const hasCategories = (mins: { byTag: Map<number, number> }) => [...mins.byTag.keys()].some((k) => k !== 0);
/**
 * The practices before this one, to go through one at a time: a list of them down the left, and
 * beside it what the chosen one held, when, and where its time went. Arrows step through them.
 */
function PreviousBrowser({ current, tags, onClose }: { current: Plan; tags: Tag[]; onClose: () => void }) {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [at, setAt] = useState(0);
  const noun = current.kind === 'homework' ? 'homework' : 'practices';
  useEffect(() => {
    let alive = true;
    api
      .plansFull(current.team_id, current.kind)
      .then((all) => alive && setPlans(all))
      .catch(() => alive && setPlans([]));
    return () => {
      alive = false;
    };
  }, [current.team_id, current.kind]);
  // Earlier than this plan's own date, or than today when it has none. Newest first.
  const before = current.date || new Date().toLocaleDateString('en-CA');
  const earlier = (plans || []).filter((p) => p.id !== current.id && !p.is_template && p.items.length > 0 && p.date && p.date <= before).sort((a, b) => (a.date < b.date ? 1 : -1));
  const tagIds = new Set(tags.map((t) => t.id));
  const shown = earlier[Math.min(at, earlier.length - 1)];
  return (
    <Modal title={`Previous ${noun}`} onClose={onClose} wide>
      {plans === null ? (
        <p className="muted">Loading…</p>
      ) : earlier.length === 0 ? (
        <p className="muted">Nothing earlier than this one yet.</p>
      ) : (
        <div className="prev-browse">
          <ul className="previous-list prev-browse-list" aria-label={`Previous ${noun}`}>
            {earlier.map((p, i) => {
              const mins = planMinutes(p, tagIds);
              return (
                <li key={p.id}>
                  <button type="button" className={shown.id === p.id ? 'on' : ''} aria-pressed={shown.id === p.id} onClick={() => setAt(i)}>
                    <strong>{fmtDateShort(p.date)}</strong>
                    <span className="muted small">{[p.is_game ? 'Game' : p.title, fmtDuration(mins.work + mins.breaks)].filter(Boolean).join(' · ')}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="prev-browse-main">
            <div className="prev-browse-nav">
              <button type="button" className="tl-arrow" aria-label="A later one" disabled={at <= 0} onClick={() => setAt(at - 1)}>
                ‹
              </button>
              <span className="muted small">
                {Math.min(at, earlier.length - 1) + 1} of {earlier.length}
              </span>
              <button type="button" className="tl-arrow" aria-label="An earlier one" disabled={at >= earlier.length - 1} onClick={() => setAt(at + 1)}>
                ›
              </button>
              <Link className="btn small" to={`/plans/${shown.id}`} onClick={onClose}>
                Open it
              </Link>
            </div>
            <div className="prev-browse-summary">
              <PlanSummary plan={shown} tags={tags} wide />
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

/**
 * Says so when this runs at the same time as something else on the team's schedule. It only points it
 * out: a day can hold any number of things, and two at once may be just what the coach wants.
 */
function ClashNote({ plan }: { plan: Plan }) {
  const [others, setOthers] = useState<{ plans: Plan[]; events: ScheduleEvent[] } | null>(null);
  useEffect(() => {
    let alive = true;
    Promise.all([api.plansFull(plan.team_id, 'practice'), api.events(plan.team_id, '2000-01-01')]).then(
      ([plans, events]) => alive && setOthers({ plans, events }),
      // Not knowing is no reason to get in the way of the plan.
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [plan.id, plan.team_id, plan.date]);
  const words = useMemo(() => {
    if (!others) return '';
    const entries = buildSchedule([plan, ...others.plans.filter((p) => p.id !== plan.id)], others.events);
    const key = `p${plan.id}`;
    const clash = overlapsOf(entries).get(key);
    return clash ? clashWords(entries.find((e) => e.key === key)!, clash) : '';
  }, [others, plan]);
  if (!words) return null;
  return (
    <p className="banner warn" role="status">
      {words} on {fmtDateShort(plan.date)}. Both stay on the schedule.
    </p>
  );
}

/** When a practice or game starts. "All day" blanks the time, which is kept as no start time at all. */
function StartTime({ value, onChange }: { value: string; onChange: (time: string) => void }) {
  // The time it had, so unticking "All day" brings it back.
  const before = useRef(value || '17:30');
  if (value) before.current = value;
  return (
    <div className="field start-time">
      <span className="field-label">Start time</span>
      <div className="start-time-row">
        <input className="input" type="time" aria-label="Start time" value={value} disabled={!value} onChange={(e) => onChange(e.target.value || '17:30')} />
        <label className="check">
          <input type="checkbox" checked={!value} onChange={(e) => onChange(e.target.checked ? '' : before.current)} />
          All day
        </label>
      </div>
    </div>
  );
}

/** The practice at a glance: how long it runs, and how many minutes go to each category. */
function Glance({ mins, tags, total, ends }: { mins: Minutes; tags: Tag[]; total: number; ends: string }) {
  const any = tags.some((t) => (mins.byTag.get(t.id) || 0) > 0);
  return (
    <div className="plan-glance in-modal">
      <p className="glance-total">
        <strong>{fmtDuration(total)}</strong>
        {ends && <span className="muted"> · ends {ends}</span>}
      </p>
      <CategoryRows mins={mins} tags={tags} empty="Add drills that have categories, and this shows where the time goes." />
      {any && <p className="muted small">A drill with two categories counts toward both.</p>}
    </div>
  );
}

/** The name shown on a tile in the side list, and on the copy that follows the pointer. */
function paletteLabel(id: string, drills: Drill[]) {
  const what = id.slice(NEW.length);
  if (what === 'custom') return 'Custom item';
  if (what === 'break') return 'Break';
  return drills.find((d) => d.id === Number(what.split(':')[1]))?.name ?? 'Drill';
}

/**
 * Whether an item on the plan still says what the drill it came from says. The words are compared and not
 * their styling, since the editor tidies the markup of notes that nobody changed. Who is in each group,
 * the reps and the notes for players belong to the plan, so they are no change to the drill. Nor is how long
 * it runs: a drill is given more or less time from one practice to the next.
 */
function sameAsDrill(it: Item, d: Drill) {
  const words = (html: string) => htmlText(html).replace(/\s+/g, ' ').trim();
  const list = (a: unknown[], b: unknown[]) => JSON.stringify(a) === JSON.stringify(b);
  return (
    it.title.trim() === d.name.trim() &&
    words(it.notes_html) === words(d.notes_html) &&
    words(it.coach_notes_html) === words(d.coach_notes_html) &&
    (it.callout || '').trim() === (d.callout || '').trim() &&
    list(it.groups.map((g) => [g.name.trim(), words(g.notes_html)]), d.groups.map((g) => [g.name.trim(), words(g.notes_html)])) &&
    list(it.images.map((i) => [i.id, i.caption]), (d.images || []).map((i) => [i.id, i.caption])) &&
    list([...it.play_ids].sort(), [...(d.play_ids || [])].sort()) &&
    list(it.links.map((l) => [l.url, l.label]), (d.links || []).map((l) => [l.url, l.label])) &&
    list(it.videos.map((v) => [v.id, v.caption]), (d.videos || []).map((v) => [v.id, v.caption])) &&
    list([...it.tag_ids].sort(), [...d.tag_ids].sort())
  );
}

/** One thing in the side list. Drag it onto the plan, or click it to add it at the end. */
function PaletteTile({ id, kind, onAdd, children }: { id: string; kind: string; onAdd: (id: string) => void; children: ReactNode }) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id });
  // Only the pointer starts a drag here, so Enter and Space still press the button.
  return (
    <button type="button" ref={setNodeRef} className={`palette-tile ${kind} ${isDragging ? 'dragging-out' : ''}`} onPointerDown={listeners?.onPointerDown as PointerEventHandler | undefined} onClick={() => onAdd(id)}>
      {children}
    </button>
  );
}

/** The list down the left side: a custom item, a break, and every drill in the library for this sport. */
function Palette({ drills, items, tags, withBreak, sheet, onAdd }: { drills: Drill[]; items: Item[]; tags: Tag[]; withBreak: boolean; sheet: string; onAdd: (id: string) => void }) {
  /** How each drill stands on this plan: on it as it is in the library, or on it and changed here. A drill on it twice is changed only when every one is. */
  const use = (d: Drill): '' | 'used' | 'altered' => {
    const mine = items.filter((it) => it.drill_id === d.id);
    return mine.length === 0 ? '' : mine.some((it) => sameAsDrill(it, d)) ? 'used' : 'altered';
  };
  const [q, setQ] = useState('');
  const [tagId, setTagId] = useState(0);
  const terms = searchTerms(q);
  const shown = drills
    .filter((d) => hasTerms(`${d.name} ${htmlText(d.notes_html)}`, terms) && (tagId === 0 || d.tag_ids.includes(tagId)))
    // The person's favorites first, then the rest, each by name.
    .sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite) || a.name.localeCompare(b.name));
  // Only offer categories that some drill actually has.
  const usedTags = tags.filter((t) => drills.some((d) => d.tag_ids.includes(t.id)));
  return (
    <aside className="plan-palette" aria-label={`Add to this ${sheet}`}>
      <h2>Add to this {sheet}</h2>
      <div className="palette-blocks">
        <PaletteTile id={`${NEW}custom`} kind="block custom" onAdd={onAdd}>
          <span className="palette-grip" aria-hidden="true">
            ⠿
          </span>
          Custom item
        </PaletteTile>
        {withBreak && (
          <PaletteTile id={`${NEW}break`} kind="block break" onAdd={onAdd}>
            <span className="palette-grip" aria-hidden="true">
              ⠿
            </span>
            Break
          </PaletteTile>
        )}
      </div>
      <h3 className="side-label">
        Drills <span className="chip-num">{drills.length}</span>
      </h3>
      {drills.length === 0 ? (
        <p className="muted small">
          No drills yet. Use "Save to drill library" on an item, or add them on the Drills page.
        </p>
      ) : (
        <>
          <input className="input search-input" type="search" aria-label="Search drills by name or notes" placeholder="Search drills" value={q} onChange={(e) => setQ(e.target.value)} />
          {usedTags.length > 0 && (
            <select className="input" aria-label="Filter drills by category" value={tagId} onChange={(e) => setTagId(Number(e.target.value))}>
              <option value={0}>All categories</option>
              {usedTags.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
          <div className="palette-list">
            {shown.length === 0 && <p className="muted small">No drills match.</p>}
            {shown.map((d) => [d, use(d)] as const).map(([d, on]) => (
              <PaletteTile key={d.id} id={`${NEW}drill:${d.id}`} kind={`drill ${on}`} onAdd={onAdd}>
                <span className="palette-grip" aria-hidden="true">
                  ⠿
                </span>
                <span className="palette-name" title={d.favorite ? 'A favorite of yours' : undefined}>
                  {d.favorite && <StarIcon on size={12} />}
                  <Hit text={d.name} terms={terms} />
                </span>
                <span className="palette-meta">
                  {tags
                    .filter((t) => d.tag_ids.includes(t.id))
                    .map((t) => (
                      <span key={t.id} className="dot" style={{ background: t.color }} title={t.name} />
                    ))}
                  {d.duration_min} min
                  {on && (
                    <span className="palette-used" title={on === 'used' ? `On this ${sheet}` : `On this ${sheet}, and changed from the drill in your library`}>
                      <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                        {on === 'used' ? <path d="M3 8.5l3.2 3.2L13 5" /> : <path d="M2.5 13.5l.6-3L10.6 3l2.4 2.4-7.5 7.5-3 .6zM9.2 4.4l2.4 2.4" />}
                      </svg>
                      {on === 'used' ? 'In plan' : 'Changed'}
                    </span>
                  )}
                </span>
                {/* Found in the notes: the words around it, so it is plain why this drill is listed. */}
                {terms.length > 0 && searchSnippet(htmlText(d.notes_html), terms, 12) && (
                  <span className="palette-hit">
                    <Hit text={searchSnippet(htmlText(d.notes_html), terms, 12)} terms={terms} />
                  </span>
                )}
              </PaletteTile>
            ))}
          </div>
        </>
      )}
      <Link className="btn small palette-manage" to="/library">
        Add or edit drills
      </Link>
    </aside>
  );
}

function SortableRow(props: {
  item: Item;
  slot: Slot;
  isHomework: boolean;
  isOpen: boolean;
  /** True for a custom item that was just added, so typing goes straight into its title. */
  autoFocusTitle: boolean;
  /** True while something is being dragged in: the rows stay put and only the line shows where it lands. */
  still: boolean;
  /** False for homework and for an all-day plan: with no start time there are no clock times to show. */
  timed: boolean;
  /** True when it shares its time slot with another item. The slot's time is shown once, above them. */
  shared: boolean;
  /** Whether it could run at the same time as the item above it. */
  canJoin: boolean;
  onBeside: (beside: boolean) => void;
  tags: Tag[];
  players: Player[];
  plays: Play[];
  onToggle: () => void;
  onPatch: (patch: Partial<Item>) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onSaveToLibrary: () => void;
}) {
  const { item, slot, isHomework, isOpen, tags, players, onPatch } = props;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.key });
  const isBreak = item.kind === 'break';
  const card = useRef<HTMLDivElement>(null);
  /** Closes the details and brings the item's header back into view, since the bottom button may be far below it. */
  const collapse = () => {
    props.onToggle();
    requestAnimationFrame(() => card.current?.scrollIntoView({ block: 'nearest' }));
  };
  const itemTags = tags.filter((t) => item.tag_ids.includes(t.id));
  const preview = htmlPreview(item.notes_html);
  const resourceCount = item.images.length + item.videos.length + item.links.length;
  const extras = [
    item.groups.length > 0 && `${item.groups.length} group${item.groups.length === 1 ? '' : 's'}`,
    item.play_ids.length > 0 && `${item.play_ids.length} play${item.play_ids.length === 1 ? '' : 's'}`,
    resourceCount > 0 && `${resourceCount} resource${resourceCount === 1 ? '' : 's'}`,
    !isBlankHtml(item.coach_notes_html) && 'coach notes',
    item.player_notes.length > 0 && `${item.player_notes.length} player note${item.player_notes.length === 1 ? '' : 's'}`,
  ].filter(Boolean);

  return (
    <div ref={setNodeRef} style={props.still ? undefined : { transform: CSS.Translate.toString(transform), transition }} className={`sheet-row ${isDragging ? 'dragging' : ''}`}>
      <div
        ref={card}
        className={`card item ${isBreak ? 'break' : ''} ${isOpen ? 'open' : ''}`}
        onKeyDown={(e) => {
          // Escape collapses an open item, unless a dialog or picker inside it is handling the key.
          if (e.key === 'Escape' && isOpen && !(e.target as HTMLElement).closest('.modal')) {
            e.stopPropagation();
            collapse();
          }
        }}
      >
        <div className="item-head">
          <button type="button" className="handle" aria-label="Drag to reorder" {...attributes} {...listeners}>
            ⠿
          </button>
          {props.timed && !props.shared && <span className="time">{slotLabel(slot)}</span>}
          <input
            className="input title"
            aria-label="Item title"
            autoFocus={props.autoFocusTitle}
            placeholder={isBreak ? 'Break' : 'Item title, such as Ball-handling warm-up'}
            value={item.title}
            onChange={(e) => onPatch({ title: e.target.value })}
          />
          {isHomework && (
            <input
              className="input reps"
              aria-label="Reps or amount"
              placeholder="Reps, such as 3 x 20"
              value={item.reps}
              onChange={(e) => onPatch({ reps: e.target.value })}
            />
          )}
          <label className="dur">
            <input
              className="input"
              type="number"
              min={0}
              step={5}
              aria-label="Minutes"
              placeholder="0"
              // No minutes shows as an empty box: a 0 written in it could not be deleted, and what was typed landed after it.
              value={item.duration_min || ''}
              onChange={(e) => onPatch({ duration_min: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
            />
            min
          </label>
          {!isBreak && (
            <button type="button" className={`btn small ${isOpen ? 'primary' : ''}`} aria-expanded={isOpen} onClick={props.onToggle}>
              {isOpen ? '▲ Collapse' : 'Details'}
            </button>
          )}
          <button type="button" className="btn ghost" aria-label="Delete item" onClick={props.onDelete}>
            ✕
          </button>
        </div>

        {!isBreak && !isOpen && (itemTags.length > 0 || preview || extras.length > 0) && (
          <button type="button" className="item-preview" onClick={props.onToggle}>
            {itemTags.length > 0 && (
              <span className="chips">
                {itemTags.map((t) => (
                  <TagChip key={t.id} tag={t} />
                ))}
              </span>
            )}
            {preview && <span className="preview-text">{preview}</span>}
            {extras.length > 0 && <span className="muted small">{extras.join(' · ')}</span>}
          </button>
        )}
        {!isBreak && !isOpen && itemTags.length === 0 && (
          <p className="untagged">No category yet. This time will not count toward your dashboard.</p>
        )}

        {!isBreak && isOpen && (
          <>
            <ItemBody tiles value={item} onChange={onPatch} tags={tags} players={players} plays={props.plays} />
            <div className="item-foot">
              <button type="button" className="btn small collapse-btn" onClick={collapse}>
                ▲ Collapse
              </button>
              <span className="spacer" />
              {(props.canJoin || item.beside) && (
                <button type="button" className="btn small" onClick={() => props.onBeside(!item.beside)} title={item.beside ? 'It gets a time slot of its own again' : 'Both run at once and share one start and end time'}>
                  {item.beside ? 'Give it its own time' : 'Run at the same time as the item above'}
                </button>
              )}
              <button type="button" className="btn small" onClick={props.onDuplicate}>
                Duplicate item
              </button>
              <button type="button" className="btn small" onClick={props.onSaveToLibrary}>
                Save to drill library
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Fills the practice being edited from an old plan: pick a source, review Claude's draft, then add it. */
function ImportModal(props: {
  team: Team;
  tags: Tag[];
  players: Player[];
  drills: Drill[];
  hasItems: boolean;
  onClose: () => void;
  onApply: (items: Item[], mode: 'append' | 'replace', roster: Player[], drills: Drill[]) => void;
}) {
  const app = useApp();
  const status = useAiStatus();
  const [phase, setPhase] = useState<'pick' | 'analyzing' | 'review' | 'applying'>('pick');
  const [name, setName] = useState('');
  const [draft, setDraft] = useState<ImportDraft | null>(null);
  const [choices, setChoices] = useState<DraftChoices | null>(null);
  const [error, setError] = useState('');

  const review = (n: string, d: ImportDraft) => {
    setName(n);
    setDraft(d);
    setChoices(defaultChoices(d));
    setPhase('review');
  };
  const apply = async (mode: 'append' | 'replace') => {
    setPhase('applying');
    try {
      const { items, roster, drills } = await resolveDraft(draft!, props.team, choices!);
      await app.reload();
      props.onApply(items, mode, roster, drills);
    } catch (e) {
      setError(`Could not import: ${(e as Error).message}`);
      setPhase('review');
    }
  };

  return (
    <Modal title="Import a plan into this practice" onClose={props.onClose} wide>
      {error && <p className="error">{error}</p>}
      {phase === 'pick' && (
        <>
          <p className="muted">
            Upload the plan you ran. Claude turns it into items with times, notes, groups and categories. This practice keeps its own date, start
            time and location.
          </p>
          <SourcePicker
            teamId={props.team.id}
            status={status}
            onDraft={review}
            onSource={async (n, source) => {
              setName(n);
              setError('');
              setPhase('analyzing');
              try {
                review(n, await api.importPlan(props.team.id, source));
              } catch (e) {
                setError((e as Error).message);
                setPhase('pick');
              }
            }}
          />
        </>
      )}
      {phase === 'analyzing' && (
        <p className="muted" role="status">
          Claude is reading {name}. This usually takes under a minute…
        </p>
      )}
      {(phase === 'review' || phase === 'applying') && draft && choices && (
        <DraftReview draft={draft} choices={choices} tags={props.tags} players={props.players} drills={props.drills} sportId={props.team.sport_id} onDraft={setDraft} onChoices={setChoices}>
          <div className="modal-foot">
            <button className="btn" onClick={() => setPhase('pick')} disabled={phase === 'applying'}>
              Back
            </button>
            {props.hasItems && (
              <button className="btn danger" onClick={() => apply('replace')} disabled={phase === 'applying'}>
                Replace current items
              </button>
            )}
            <button className="btn primary" onClick={() => apply('append')} disabled={phase === 'applying'}>
              {phase === 'applying' ? 'Importing…' : props.hasItems ? 'Add to the end' : 'Add to this practice'}
            </button>
          </div>
        </DraftReview>
      )}
    </Modal>
  );
}

/** Choose an earlier practice (or a template) to copy the items from. */
function PreviousPlanPicker({ current, tags, onPick, onClose }: { current: Plan; tags: Tag[]; onPick: (p: Plan) => void; onClose: () => void }) {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const noun = current.kind === 'homework' ? 'homework sheet' : 'practice';
  const viewNoun = current.kind === 'homework' ? 'sheet' : 'practice';
  // With a pointer and room for it, a summary pops up beside the row the pointer is over.
  // On a phone or a narrow window each row has a "View" button that opens the summary under it.
  const [peek, setPeek] = useState<{ plan: Plan; left: number; top: number; width: number } | null>(null);
  const [open, setOpen] = useState(0);
  const peekRef = useRef<HTMLDivElement>(null);
  const showPeek = (plan: Plan) => (ev: { currentTarget: HTMLElement }) => {
    if (!window.matchMedia('(hover: hover) and (min-width: 761px)').matches) return;
    const row = ev.currentTarget.getBoundingClientRect();
    const box = ev.currentTarget.closest('.modal')?.getBoundingClientRect() ?? row;
    // Beside the box when there is room, otherwise over the right-hand end of the list.
    const width = hasCategories(planMinutes(plan, new Set(tags.map((t) => t.id)))) ? PREV_PEEK_WIDE : PREV_PEEK_WIDTH;
    const left = box.right + 10 + width <= window.innerWidth - 8 ? box.right + 10 : box.left - 10 - width >= 8 ? box.left - 10 - width : Math.max(8, row.right - width - 8);
    setPeek({ plan, left, top: row.top, width });
  };
  // Once it is drawn its height is known: keep the whole of it on the screen.
  useLayoutEffect(() => {
    const el = peekRef.current;
    if (!el || !peek) return;
    const top = Math.max(8, Math.min(peek.top, window.innerHeight - el.offsetHeight - 8));
    el.style.top = `${top}px`;
  }, [peek]);
  useEffect(() => {
    (async () => {
      try {
        const [dated, templates] = await Promise.all([api.plansFull(current.team_id, current.kind), api.plans(current.team_id, current.kind, true)]);
        // Templates come without their items, so fetch each one in full.
        const fullTemplates = await Promise.all(templates.map((t) => api.plan(t.id)));
        setPlans([...fullTemplates, ...dated].filter((p) => p.id !== current.id && p.items.length > 0));
      } catch (e) {
        setError((e as Error).message);
      }
    })();
  }, [current.id, current.team_id, current.kind]);
  const tagIds = new Set(tags.map((t) => t.id));
  const text = q.trim().toLowerCase();
  const shown = (plans || []).filter(
    (p) => !text || `${p.title} ${p.location} ${fmtDateShort(p.date)} ${p.items.map((i) => i.title).join(' ')}`.toLowerCase().includes(text),
  );
  return (
    <Modal title={`Start from a previous ${noun}`} onClose={onClose} wide>
      {error && <p className="error">{error}</p>}
      <div className="picker-filters">
        <input className="input grow" autoFocus={roomyScreen()} placeholder="Search by date, title or an item in it" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {plans === null ? (
        <p className="muted">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="muted">{plans.length === 0 ? `There is no earlier ${noun} to start from yet.` : 'Nothing matches.'}</p>
      ) : (
        <ul className="picker prev-picker">
          {shown.map((p) => {
            const mins = planMinutes(p, tagIds);
            const count = p.items.filter((i) => i.kind === 'item').length;
            return (
              <li key={p.id} className={open === p.id ? 'open' : ''}>
                <div className="prev-row">
                  <button
                    type="button"
                    className="prev-pick"
                    onClick={() => onPick(p)}
                    onMouseEnter={showPeek(p)}
                    onMouseLeave={() => setPeek(null)}
                    onFocus={showPeek(p)}
                    onBlur={() => setPeek(null)}
                  >
                    <span className="picker-name">{p.is_template ? 'Template' : fmtDateShort(p.date)}</span>
                    <span className="prev-title">
                      {p.title || (p.is_template ? 'Untitled' : noun === 'practice' ? 'Practice' : 'Homework')}
                      {p.is_game && <span className="kind game">Game</span>}
                    </span>
                    <span className="prev-meta muted small">{[fmtDuration(mins.work + mins.breaks), `${count} ${count === 1 ? 'item' : 'items'}`].join(' · ')}</span>
                  </button>
                  <button type="button" className="btn small prev-view" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? 0 : p.id)}>
                    {open === p.id ? 'Hide' : `View ${viewNoun}`}
                  </button>
                </div>
                {open === p.id && (
                  <div className="prev-inline">
                    <PlanSummary plan={p} tags={tags} />
                    <button type="button" className="btn primary small" onClick={() => onPick(p)}>
                      Start from this {viewNoun}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {peek && (
        <div className="cal-peek prev-peek" role="tooltip" ref={peekRef} style={{ left: peek.left, top: peek.top, width: peek.width }}>
          <PlanSummary plan={peek.plan} tags={tags} wide={peek.width > PREV_PEEK_WIDTH} />
        </div>
      )}
    </Modal>
  );
}

const PREV_PEEK_WIDTH = 330;
const PREV_PEEK_WIDE = 600;
/** How many items a practice's summary lists before saying how many more there are. */
const SUMMARY_ITEMS = 16;

/** What is in a practice at a glance: when and where it was, its items, and where the time went. */
function PlanSummary({ plan, tags, wide = false }: { plan: Plan; tags: Tag[]; wide?: boolean }) {
  const slots = schedule(plan.start_time, plan.items);
  const mins = planMinutes(plan, new Set(tags.map((t) => t.id)));
  const start = plan.start_time ? fmtClock(parseClock(plan.start_time)) : '';
  const end = start && slots.length > 0 ? fmtClock(slots[slots.length - 1].end) : '';
  const rows = wide ? SUMMARY_ITEMS : 12;
  return (
    <>
      <strong className="cal-peek-title">{plan.title || (plan.is_template ? 'Template' : 'Practice')}</strong>
      <p className="cal-peek-when">
        {[plan.is_template ? 'Template' : fmtDateShort(plan.date), start && (end ? `${start} to ${end}` : start), fmtDuration(mins.work + mins.breaks)].filter(Boolean).join(' · ')}
      </p>
      {plan.location && <p className="cal-peek-where">{plan.location}</p>}
      <div className={`cal-peek-cols ${wide ? 'two' : ''}`}>
      <div>
      <ol className={`cal-peek-items ${start ? '' : 'untimed'}`}>
        {plan.items.slice(0, rows).map((it, i) => (
          <li key={i} className={it.kind === 'break' ? 'break' : ''}>
            {start && <time>{fmtClock(slots[i].start)}</time>}
            <span>{it.title || (it.kind === 'break' ? 'Break' : 'Untitled')}</span>
            <small>{it.duration_min} min</small>
          </li>
        ))}
      </ol>
      {plan.items.length > rows && <p className="cal-peek-more">and {plan.items.length - rows} more</p>}
      </div>
      {hasCategories(mins) && (
        <div className="cal-peek-cats">
          <CategoryRows mins={mins} tags={tags} empty="" />
        </div>
      )}
      </div>
    </>
  );
}

function DrillPicker({
  drills,
  tags,
  onPick,
  onCustom,
  onCommunity,
  onClose,
}: {
  drills: Drill[];
  tags: Tag[];
  onPick: (d: Drill) => void;
  onCustom: () => void;
  onCommunity: () => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const [tagId, setTagId] = useState(0);
  // On a phone each drill is one short line. "Details" opens the rest of it under the line.
  const [open, setOpen] = useState(0);
  const terms = searchTerms(q);
  const shown = drills.filter((d) => hasTerms(`${d.name} ${htmlText(d.notes_html)}`, terms) && (tagId === 0 || d.tag_ids.includes(tagId)));
  // Only offer categories that some drill actually has.
  const usedTags = tags.filter((t) => drills.some((d) => d.tag_ids.includes(t.id)));
  return (
    <Modal title="Add an item" onClose={onClose} wide>
      {/* Not from the library: written from scratch, or taken from a community. Then the library itself. */}
      <div className="dp-other">
        <button type="button" className="btn dp-custom" onClick={onCustom}>
          + Custom item
        </button>
        <button type="button" className="btn" onClick={onCommunity}>
          From a community
        </button>
      </div>
      <p className="dp-or" aria-hidden="true">
        <span>or choose a drill</span>
      </p>
      <div className="picker-filters">
        <input className="input grow" autoFocus={roomyScreen()} placeholder="Search drills by name or notes" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {usedTags.length > 0 && (
        <div className="chips category-filter dp-cats" role="group" aria-label="Filter by category">
          <button type="button" className={`chip toggle ${tagId === 0 ? 'on' : ''}`} aria-pressed={tagId === 0} onClick={() => setTagId(0)}>
            All <span className="chip-num">{drills.length}</span>
          </button>
          {usedTags.map((t) => (
            <button key={t.id} type="button" className={`chip toggle ${tagId === t.id ? 'on' : ''}`} aria-pressed={tagId === t.id} onClick={() => setTagId(tagId === t.id ? 0 : t.id)}>
              <span className="dot" style={{ background: t.color }} />
              {t.name} <span className="chip-num">{drills.filter((d) => d.tag_ids.includes(t.id)).length}</span>
            </button>
          ))}
        </div>
      )}
      {shown.length === 0 ? (
        <p className="muted">
          {drills.length === 0 ? 'Your drill library is empty. Add a custom item above, then use "Save to drill library" on it to reuse it.' : 'No drills match.'}
        </p>
      ) : (
        <ul className="picker drill-picker">
          {shown.map((d) => {
            const resources = (d.images || []).length + (d.videos || []).length + (d.links || []).length;
            const preview = (terms.length > 0 && searchSnippet(htmlText(d.notes_html), terms)) || htmlPreview(d.notes_html);
            const mine = tags.filter((t) => d.tag_ids.includes(t.id));
            const extras = [resources > 0 && `${resources} resource${resources === 1 ? '' : 's'}`, (d.play_ids || []).length > 0 && `${d.play_ids.length} play${d.play_ids.length === 1 ? '' : 's'}`].filter(Boolean);
            return (
              <li key={d.id} className={open === d.id ? 'open' : ''}>
                <div className="dp-row">
                  <button type="button" className="dp-pick" onClick={() => onPick(d)}>
                    <span className="picker-top">
                      <span className="picker-name">
                        <Hit text={d.name} terms={terms} />
                      </span>
                      <span className="muted small dp-meta">{[`${d.duration_min} min`, ...extras].join(' · ')}</span>
                      <span className="chips dp-chips">
                        {mine.map((t) => (
                          <TagChip key={t.id} tag={t} />
                        ))}
                      </span>
                      {/* On a phone: the minutes, and a dot for each category. */}
                      <span className="dp-brief muted small">
                        {d.duration_min} min
                        {mine.map((t) => (
                          <span key={t.id} className="dot" style={{ background: t.color }} title={t.name} />
                        ))}
                      </span>
                    </span>
                    {preview && (
                      <span className="picker-notes muted small">
                        <Hit text={preview} terms={terms} />
                      </span>
                    )}
                  </button>
                  <button type="button" className="btn small dp-view" aria-expanded={open === d.id} onClick={() => setOpen(open === d.id ? 0 : d.id)}>
                    {open === d.id ? 'Hide' : 'Details'}
                  </button>
                </div>
                {open === d.id && (
                  <div className="dp-inline">
                    {mine.length > 0 && (
                      <span className="chips">
                        {mine.map((t) => (
                          <TagChip key={t.id} tag={t} />
                        ))}
                      </span>
                    )}
                    <p className="muted small">{[`${d.duration_min} min`, ...extras].join(' · ')}</p>
                    {isBlankHtml(d.notes_html) ? <p className="muted small">No notes on this drill.</p> : <div className="rich dp-notes" dangerouslySetInnerHTML={clean(d.notes_html)} />}
                    <button type="button" className="btn primary small" onClick={() => onPick(d)}>
                      Add this drill
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}
