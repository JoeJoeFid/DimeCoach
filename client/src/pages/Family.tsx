// A team's page for its parents, family and friends: what is coming up, what the coaches say,
// and whatever else the coach lets their kind of follower see. Nothing here changes the team.
import { LinkedText } from '../components/Mentions';
import { Done } from '../components/toasts';
import NextUpBoard from '../components/NextUpBoard';
import MonthGrid from '../components/MonthGrid';
import { SCHEDULE_ICONS, ScheduleIcon, ScheduleShell, type ScheduleViewMode } from '../components/ScheduleShell';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { SharedPlay } from '../api';
import Chat, { ChatTypingDots, useChatUnread } from '../components/Chat';
import { api, listenLive, previewPath, PREVIEW_FROM_KEY, setPreviewing, type AvailabilityMark, type AwayTime, type FamilyDay, type FamilyKind, type FamilyResource, type FamilyTeam, type FollowedTeam, type MyInvite, type TeamPost, type User } from '../api';
import { fmtClock, fmtDateShort, parseClock, todayISO } from '../util';
import { Field, Modal } from '../components/bits';
import { SharedPreview } from '../components/community';
import { BroadcastHead, BroadcastQuiet, broadcastScene, NewsIcon, PageHead, Row } from '../components/cx';
import { TeamTitle } from '../components/PageTitle';
import { AwaySide, awayOn } from '../components/Away';
import CalendarSubscribe from '../components/CalendarSubscribe';
import { DrillBrowser, HomeworkCards, PlayBrowser, ResourceBrowser } from '../components/Browsers';
import { TopTabs } from '../components/TopTabs';
import SportIcon from '../components/SportIcon';
import { PasswordForm } from './Auth';
import { FollowedTeams, NEW_TEAM_KEY } from '../components/TeamPicker';
import { NAV_ICONS, UserActions, UserMenu, OldAddress } from '../App';
import BottomNav, { BottomRow, type BottomItem } from '../components/BottomNav';
import Inbox from '../components/Inbox';
import { PostPictures } from '../components/PostPictures';
import { PostReactions } from '../components/PostReactions';
import Waiting from '../components/Waiting';
import { MyStats } from './Stats';
import { StatTable } from '../components/ScorePad';
import { SportSeason } from '../components/SportStats';
import { emptyLine, linesOf, sumLines, type StatLine } from '../scoring';
import GameVideo from '../components/GameVideo';
import LivePlays from '../components/LivePlays';
import { SharedFilms } from '../components/Film';
import { useAppBadge } from '../push';
import { useMyStatus } from '../presence';
import { partName, scoringFor, scoringOfCode } from '../sportOf';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const AS: Record<FamilyKind | 'guest', string> = { parent: 'a parent', family: 'family', friend: 'a friend of the team', guest: 'a guest, to watch video shared with you' };
const TAG: Record<FamilyKind | 'guest', string> = { parent: 'Parent', family: 'Family', friend: 'Friend', guest: 'Guest' };
const ROLE: Record<TeamPost['role'], string> = { coach: 'Coach', parent: 'Parent', family: 'Family', friend: 'Friend' };
const KIND_WORD: Record<FamilyDay['kind'], string> = { practice: 'Practice', game: 'Game', other: 'Event' };
const clock = (t: string) => (t ? fmtClock(parseClock(t)) : '');
const when = (at: string) => new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
/** "a parent of Ava and Ben", or how else this person is on the team's list. */
const asWhat = (kind: FamilyKind | 'guest', players: string[]) => `${AS[kind]}${players.length ? ` of ${players.join(' and ')}` : ''}`;

/** What the frame around a follower's pages needs: who they are, and what its buttons do. */
interface Frame {
  user: User;
  onNewTeam: () => void;
  onPassword: () => void;
  onSignOut: () => void;
  /** Something about the account changed, and it should be read again. */
  onChanged: () => void;
}

/** Everything a follower's account sees: choosing a team, the team's pages, and the way into coaching. */
export function FamilyApp({ user, onChanged }: { user: User; onChanged: () => void }) {
  const [changing, setChanging] = useState(false);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const signOut = async () => {
    await api.logout().catch(() => {});
    onChanged();
  };
  // A team of their own is for someone who coaches. An account marked as paid becomes a coach's
  // account on the spot. Anyone else is shown how to get started.
  const newTeam = async () => {
    if (!user.paid) return navigate('/portal/coach');
    try {
      await api.startCoaching();
      sessionStorage.setItem(NEW_TEAM_KEY, '1');
      navigate('/');
      onChanged();
    } catch {
      navigate('/portal/coach');
    }
  };
  const frame: Frame = { user, onNewTeam: newTeam, onPassword: () => setChanging(true), onSignOut: signOut, onChanged };
  if (changing)
    return (
      <div className="auth team-pick">
        <div className="auth-card">
          <h1>Change your password</h1>
          <PasswordForm onDone={() => {}} />
          <p className="muted small auth-foot team-pick-foot">
            <button type="button" className="link" onClick={() => setChanging(false)}>
              Back
            </button>
          </p>
        </div>
      </div>
    );
  // An address from before the page moved from /family to /portal is sent on to the new one.
  if (/^\/family(\/|$)/.test(pathname)) return <OldAddress />;
  if (pathname === '/portal/coach') return <StartCoaching user={user} onBack={() => navigate('/portal')} onSignOut={signOut} />;
  // Choosing a team comes first, as it does for a coach: after signing in, and whenever "Switch team" is pressed.
  if (!/^\/portal\/[^/]+/.test(pathname)) return <FamilyPicker name={user.name} onPick={(slug) => navigate(`/portal/${slug}`)} onNewTeam={newTeam} onPassword={() => setChanging(true)} onSignOut={signOut} />;
  return (
    <Routes>
      <Route path="/portal/:teamId" element={<FamilyTeamPage frame={frame} />} />
      <Route path="*" element={<Navigate to="/portal" replace />} />
    </Routes>
  );
}

/**
 * Where someone who follows teams finds out about coaching one. For now it says what a coach gets
 * and who turns it on. Paying for it will go here.
 */
function StartCoaching({ user, onBack, onSignOut }: { user: User; onBack: () => void; onSignOut: () => void }) {
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState('');
  const [problem, setProblem] = useState('');
  const ask = async () => {
    setAsking(true);
    setProblem('');
    try {
      const r = await api.requestCoaching();
      setSaid(r.on ? 'Coaching is already on for your account. Go back and press "+ New team".' : r.already ? 'Your request was already sent to the administrator. There is no need to ask again.' : 'Request sent to the administrator for ' + user.email + '. Once coaching is turned on, "+ New team" will start your first team.');
    } catch (e) {
      setProblem((e as Error).message);
    }
    setAsking(false);
  };
  return (
    <div className="auth team-pick start-coach">
      <div className="auth-card">
        <div className="brand auth-brand">
          <span className="brand-mark" aria-hidden="true" />
          Dime Coach
        </div>
        <h1>Get started as a coach</h1>
        <p className="muted auth-lead">Your account follows teams as a parent, family or a friend. A team of your own needs a coach's account.</p>
        <ul className="start-coach-list">
          <li>
            <strong>Plan practices and games</strong>
            <span className="muted small">Build each practice from your own drills, minute by minute.</span>
          </li>
          <li>
            <strong>Draw and animate plays</strong>
            <span className="muted small">A playbook your team can watch, step by step.</span>
          </li>
          <li>
            <strong>Keep your team in the loop</strong>
            <span className="muted small">A page for parents, family and friends, like the ones you already follow.</span>
          </li>
        </ul>
        <div className="start-coach-how">
          <strong>Coaching is not turned on for your account yet.</strong>
          {problem && <p className="error">{problem}</p>}
          {said ? (
            <p className="notice" role="status">
              {said}
            </p>
          ) : (
            <button type="button" className="btn primary" disabled={asking} onClick={ask}>
              Request invitation
            </button>
          )}
        </div>
        <p className="muted small auth-foot team-pick-foot">
          <button type="button" className="link" onClick={onBack}>
            Back to your teams
          </button>
          <button type="button" className="link" onClick={onSignOut}>
            Sign out
          </button>
        </p>
      </div>
    </div>
  );
}

/** The parts of a team's page in the menu at the side, grouped as a coach's menu is. */
// Worked out when it is drawn: the icons belong to the app's own file, which is still loading when this one is read.
const sideGroups = (): { title: string; /** For its button in the bar across the bottom of a small screen. */ icon: string; items: [Tab, string][] }[] => [
  { title: 'Plan', icon: NAV_ICONS.practices, items: [['schedule', NAV_ICONS.practices], ['homework', NAV_ICONS.homework]] },
  { title: 'Library', icon: NAV_ICONS.library, items: [['drills', NAV_ICONS.library], ['playbook', NAV_ICONS.playbook], ['resources', NAV_ICONS.resources], ['film', NAV_ICONS.filmroom]] },
  { title: 'Team', icon: NAV_ICONS.teams, items: [['roster', NAV_ICONS.teams], ['teamstats', NAV_ICONS.stats], ['stats', NAV_ICONS.stats]] },
  { title: 'Community', icon: NAV_ICONS.community, items: [['chat', NAV_ICONS.chat], ['inbox', NAV_ICONS.messages]] },
];

/**
 * The frame around a follower's team: the same menu down the side that a coach has, with only
 * the parts of the team's page the coaches have opened to them.
 */
/** What a preview adds to the frame: who the page is being seen as, and the ways to change that and to leave. */
interface Preview {
  kind: FamilyKind;
  pick: (k: FamilyKind) => void;
  exit: () => void;
}
const PREVIEW_AS: [FamilyKind, string][] = [
  ['parent', 'Parent'],
  ['family', 'Family'],
  ['friend', 'Friend'],
];
/** A part of the page that is each person's own, and so has nothing to show in a preview. */
/** The sign for broadcasting: a dot with waves going out from it. */
const CastIcon = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8.100 15.900a5.500 5.500 0 0 1 0-7.800M15.900 8.100a5.500 5.500 0 0 1 0 7.800M5.300 18.700a9.500 9.500 0 0 1 0-13.400M18.700 5.300a9.500 9.500 0 0 1 0 13.400" />
  </svg>
);

function NotInPreview({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      <p>{children}</p>
    </div>
  );
}

function FamilyFrame({ frame, team, as, tabs, tab, go, onAccount, preview, live, children }: { frame: Frame; /** Something is going out live for this team now: the dashboard is marked in the menu. */ live?: boolean; /** Set while a coach looks at the page as a follower would. */ preview?: Preview; team?: FamilyTeam['team']; /** What the person is to the team, for the top of the menu. */ as?: FamilyKind | 'guest'; tabs: [Tab, string, number?][]; tab: Tab; go: (t: Tab, extra?: Record<string, string>) => void; /** Opens the person's account, once the team is known. */ onAccount?: () => void; children: ReactNode }) {
  const navigate = useNavigate();
  // Unread messages light up Messages in the menu, as they do for a coach.
  const ownChatUnread = useChatUnread();
  const [ownUnread, setUnread] = useState(0);
  // A preview's made-up parent has no messages: the coach's own counts are not theirs.
  const chatUnread = preview ? 0 : ownChatUnread;
  const unread = preview ? 0 : ownUnread;
  // The same count goes on the app's icon, where it has one.
  const myStatus = useMyStatus();
  const quiet = myStatus === 'dnd';
  useAppBadge(ownUnread + (quiet || !myStatus ? 0 : ownChatUnread));
  useEffect(() => {
    const look = () => api.messages().then((n) => setUnread(n.unread), () => {});
    look();
    const timer = window.setInterval(look, 60_000);
    const told = (e: Event) => setUnread((e as CustomEvent<number>).detail);
    window.addEventListener('dime:unread', told);
    const stop = listenLive(() => {
      look();
      window.dispatchEvent(new Event('dime:news'));
    });
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('dime:unread', told);
      stop();
    };
  }, []);
  // The band that says this is a preview stays at the top as the page moves under it. What else
  // sticks to the top, such as the schedule's heading, is told how tall the band is and sits below it.
  const previewBar = useRef<HTMLDivElement>(null);
  const previewing = !!preview;
  useLayoutEffect(() => {
    const el = previewBar.current;
    const root = document.documentElement;
    if (!el) return;
    const measure = () => root.style.setProperty('--preview-h', `${el.offsetHeight}px`);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => {
      seen.disconnect();
      root.style.removeProperty('--preview-h');
    };
  }, [previewing]);
  const has = (t: Tab) => tabs.find(([id]) => id === t);
  const item = (t: Tab, icon: string) => {
    const found = has(t);
    if (!found) return null;
    return (
      <a
        key={t}
        href={t === 'home' ? '?' : `?tab=${t}`}
        className={tab === t ? 'active' : ''}
        aria-current={tab === t ? 'page' : undefined}
        onClick={(e) => {
          e.preventDefault();
          go(t);
        }}
      >
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={icon} />
        </svg>
        {found[1]}
        {t === 'home' && live && <span className="nav-live" role="img" aria-label="Live now" title="Something is live now" />}
        {t === 'inbox' && unread > 0 && (
          <span className="nav-badge" title={`${unread} unread message${unread === 1 ? '' : 's'}`}>
            {unread > 9 ? '9+' : unread}
          </span>
        )}
        {t === 'chat' && !preview && <ChatTypingDots />}
        {t === 'chat' && chatUnread > 0 && (
          <span className={`nav-badge ${quiet ? 'steady' : ''}`} title={`${chatUnread} unread in your chats`}>
            {chatUnread > 9 ? '9+' : chatUnread}
          </span>
        )}
      </a>
    );
  };
  return (
    <div className={`shell fam-frame ${preview ? 'previewing' : ''}`}>
      <aside className="sidebar">
        <div className="side-top">
          <Link to="/portal" className="brand">
            <span className="brand-mark" aria-hidden="true" />
            Dime Coach
          </Link>
        </div>
        <div className="team-now">
          <strong>{team?.name ?? 'Your teams'}</strong>
          {as && <span className="org-now-tag">{TAG[as]}</span>}
          {team && <span className="muted small">{[team.sport_label || team.sport, team.season].filter(Boolean).join(' · ')}</span>}
          {!preview && (
            <button type="button" className="btn small" onClick={() => navigate('/portal')}>
              Switch team
            </button>
          )}
        </div>
        <nav className="side-nav" aria-label="Main">
          {item('home', NAV_ICONS.dashboard)}
          {sideGroups().map((g) => {
            const links = g.items.map(([t, icon]) => item(t, icon)).filter(Boolean);
            return links.length ? (
              <div className="nav-group" key={g.title} role="group" aria-label={g.title}>
                <span className="side-label">{g.title}</span>
                {links}
              </div>
            ) : null;
          })}
        </nav>
        {preview ? (
          <div className="side-foot fam-foot">
            <button type="button" className="btn small" onClick={preview.exit}>
              Exit preview
            </button>
          </div>
        ) : (
          <div className="side-foot fam-foot">
            <button type="button" className="btn small" onClick={frame.onNewTeam}>
              + New team
            </button>
            <UserMenu user={frame.user} onPassword={frame.onPassword} onAccount={onAccount} onSignOut={frame.onSignOut} />
          </div>
        )}
      </aside>
      {/* The same menu for a tablet or phone, drawn by what draws a coach's. */}
      <BottomNav
        where={tab}
        home={{ key: 'home', label: 'Dashboard', icon: NAV_ICONS.dashboard, active: tab === 'home' && !!has('home'), go: () => (has('home') ? go('home') : navigate('/portal')) }}
        groups={sideGroups().map((g) => ({
          title: g.title,
          icon: g.icon,
          items: g.items.flatMap(([t, icon]): BottomItem[] => {
            const found = has(t);
            return found ? [{ key: t, label: found[1], icon, active: tab === t, go: () => go(t), badge: t === 'inbox' ? unread : t === 'chat' ? chatUnread : 0 }] : [];
          }),
        }))}
        profile={(close, install) => preview ? (
          <BottomRow
            icon="M15 6l-6 6 6 6"
            label="Exit preview"
            onClick={() => {
              close();
              preview.exit();
            }}
          />
        ) : (
          <>
            <div className="bn-team">
              <div>
                <strong>{team?.name ?? 'Your teams'}</strong>
                {team && <span className="muted small">{[team.sport_label || team.sport, team.season].filter(Boolean).join(' · ')}</span>}
              </div>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  close();
                  navigate('/portal');
                }}
              >
                Switch team
              </button>
            </div>
            <BottomRow
              icon="M12 5v14M5 12h14"
              label="New team"
              onClick={() => {
                close();
                frame.onNewTeam();
              }}
            />
            <div className="user-pop">
              <UserActions user={frame.user} onPassword={frame.onPassword} onAccount={onAccount} onSignOut={frame.onSignOut} onDone={close} onInstall={install} />
            </div>
          </>
        )}
      />
      <main className="main">
        {preview && (
          <div className="fam-preview" role="status" ref={previewBar}>
            <p>
              <strong>Preview</strong>
              {team ? `This is what ${preview.kind === 'parent' ? 'a parent' : preview.kind === 'family' ? 'family' : 'a friend'} of ${team.name} sees.` : 'This is what the team’s followers see.'} Nothing you do here is saved.
            </p>
            <div className="seg" role="group" aria-label="See the page as">
              {PREVIEW_AS.map(([k, word]) => (
                <button key={k} type="button" className={preview.kind === k ? 'on' : ''} aria-pressed={preview.kind === k} onClick={() => preview.pick(k)}>
                  {word}
                </button>
              ))}
            </div>
            <button type="button" className="btn small" onClick={preview.exit}>
              Exit preview
            </button>
          </div>
        )}
        {/* Why there is a number on the icon and in the menu, named. Not where the messages themselves are. */}
        {!preview && tab !== 'inbox' && tab !== 'chat' && has('inbox') && (
          <Waiting count={unread + chatUnread} meId={frame.user.id} onInbox={(key) => go('inbox', key ? { open: key } : {})} onChat={(id) => (has('chat') ? go('chat', { chat: String(id) }) : go('inbox'))} />
        )}
        {children}
      </main>
    </div>
  );
}

/** Choosing which team to open, for someone who only follows teams. It looks and works as a coach's does. */
function FamilyPicker({ name, onPick, onNewTeam, onPassword, onSignOut }: { name: string; onPick: (slug: string) => void; onNewTeam: () => void; onPassword: () => void; onSignOut: () => void }) {
  const [count, setCount] = useState<number | null>(null);
  const first = name.trim().split(/\s+/)[0];
  return (
    <div className="auth team-pick">
      <div className="auth-card">
        <div className="brand auth-brand">
          <span className="brand-mark" aria-hidden="true" />
          Dime Coach
        </div>
        <h1>{count === 0 ? `Hello${first ? `, ${first}` : ''}` : `Which team${first ? `, ${first}` : ''}?`}</h1>
        {count === 0 && <p className="muted auth-lead">You are not following a team right now. A coach adds you to their team's parents, family and friends, and the team then shows here.</p>}
        <FollowedTeams onPick={onPick} onCount={setCount} />
        <button type="button" className="btn team-pick-new" onClick={onNewTeam}>
          + New team
        </button>
        <p className="muted small auth-foot team-pick-foot">
          <button type="button" className="link" onClick={onPassword}>
            Change password
          </button>
          <button type="button" className="link" onClick={onSignOut}>
            Sign out
          </button>
        </p>
      </div>
    </div>
  );
}

/** The teams a person follows, inside a coach's app. With only one, it opens. */
export function FamilyHome({ name }: { name: string }) {
  const [teams, setTeams] = useState<FollowedTeam[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.followedTeams().then(setTeams, (e) => setError((e as Error).message));
  }, []);
  if (error) return <p className="error">{error}</p>;
  if (!teams) return <p className="muted">Loading…</p>;
  if (teams.length === 1) return <Navigate to={`/portal/${teams[0].slug}`} replace />;
  return (
    <div className="page cx fam">
      <PageHead eyebrow="Your teams" title={`Hello, ${name.split(' ')[0]}`} sub={teams.length ? 'Choose a team to see its schedule and what its coaches have shared.' : undefined} />
      {teams.length === 0 ? (
        <div className="card">
          <p className="muted">You are not following a team right now. A coach adds you to their team's parents, family and friends, and the team then shows here.</p>
        </div>
      ) : (
        <section className="card cx-card">
          <ul className="cx-rows">
            {teams.map((t) => (
              <li key={t.id}>
                <Link className="cx-row fam-team-row" to={`/portal/${t.slug}`}>
                  <SportIcon sport={t.sport_label || t.sport} size={26} />
                  <span className="cx-row-text">
                    <strong>{t.name}</strong>
                    <span className="muted small">{[t.sport_label || t.sport, t.season, `You are ${asWhat(t.kind, t.players)}`].filter(Boolean).join(' · ')}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** The little picture at the head of each box on the dashboard: a calendar, a broadcast, a megaphone, a book. Each on a tile of its own color. */
function BoxIcon({ kind }: { kind: 'schedule' | 'live' | 'news' | 'homework' }) {
  const art = {
    schedule: 'M5 6h14v14H5ZM5 10h14M9 3.500V7M15 3.500V7M8.500 14.500l2.300 2.300 4.700-4.700',
    live: 'M12 13.500a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3ZM8.500 15.500a5 5 0 0 1 0-7M15.500 8.500a5 5 0 0 1 0 7M5.800 18.200a9 9 0 0 1 0-12.400M18.200 5.800a9 9 0 0 1 0 12.400',
    news: 'M4 10v4h3l7 4V6l-7 4H4ZM17.500 9.500a3.500 3.500 0 0 1 0 5M8 14.500l1 4.500h2.500',
    homework: 'M5 5.500A1.500 1.500 0 0 1 6.500 4H19v13H6.500A1.500 1.500 0 0 0 5 18.500v-13ZM5 18.500A1.500 1.500 0 0 0 6.500 20H19M9 8.500h6M9 12h4',
  }[kind];
  return (
    <span className={`fam-ico ${kind}`} aria-hidden="true">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d={art} />
      </svg>
    </span>
  );
}

type Tab = 'home' | 'schedule' | 'chat' | 'inbox' | 'stats' | 'teamstats' | 'video' | 'homework' | 'playbook' | 'drills' | 'resources' | 'film' | 'roster';

/** One team, as a follower sees it. */
export function FamilyTeamPage({ frame }: { /** Present for an account that only follows teams: the page then wears the menu at the side. */ frame?: Frame } = {}) {
  const { teamId: id = '' } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<FamilyTeam | null>(null);
  /** Whether the visitor is changing their own name and phone number. */
  const [details, setDetails] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [error, setError] = useState('');
  const [others, setOthers] = useState(0);
  const [params, setParams] = useSearchParams();
  const load = useCallback(() => api.familyTeam(id).then(setData, (e) => setError((e as Error).message)), [id]);
  // An address written the old way, or with the team's old name, is put right once the team is known.
  const slug = data?.team.slug;
  useEffect(() => {
    if (slug && slug !== id) navigate({ pathname: `/portal/${slug}`, search: window.location.search }, { replace: true });
  }, [slug, id, navigate]);
  // A coach looking at the page as a follower would: who as, and for which team, is in the address.
  const asked0 = /^preview__(parent|family|friend)__(\d+)$/.exec(id);
  const previewKind = asked0 ? (asked0[1] as FamilyKind) : undefined;
  const previewTeam = asked0 ? Number(asked0[2]) : 0;
  // While they look, nothing that would change the team or their own account is sent.
  useLayoutEffect(() => {
    setPreviewing(!!previewKind);
    return () => setPreviewing(false);
  }, [previewKind]);
  const preview: Preview | undefined = previewKind && {
    kind: previewKind,
    pick: (k) => navigate({ pathname: previewPath(previewTeam, k), search: window.location.search }, { replace: true }),
    exit: () => {
      let from = '/';
      try {
        from = sessionStorage.getItem(PREVIEW_FROM_KEY) || '/';
        sessionStorage.removeItem(PREVIEW_FROM_KEY);
      } catch {
        // Without it, the way out is the front page.
      }
      navigate(from);
    },
  };
  useEffect(() => {
    setData(null);
    setError('');
    load();
    if (!previewKind) api.followedTeams().then((t) => setOthers(t.length - 1), () => {});
    // A score that moves while the page is open shows without loading it again.
    window.addEventListener('dime:news', load);
    return () => window.removeEventListener('dime:news', load);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);
  const framed = (inner: ReactNode, team?: FamilyTeam['team'], tabs: [Tab, string, number?][] = [], tab: Tab = 'home', go: (t: Tab, extra?: Record<string, string>) => void = () => {}) =>
    frame ? (
      <FamilyFrame frame={frame} preview={preview} live={!!data && (!!data.video.live || !!data.live_game)} team={team} as={team ? data?.me.kind : undefined} tabs={tabs} tab={tab} go={go} onAccount={team && !preview ? () => setDetails(true) : undefined}>
        {inner}
      </FamilyFrame>
    ) : (
      <>{inner}</>
    );
  if (error)
    return framed(
      <div className="page cx fam">
        <div className="card">
          <h2>This team's page is not open to you</h2>
          <p className="muted">{error}</p>
          {preview ? (
            <button type="button" className="btn" onClick={preview.exit}>
              Exit preview
            </button>
          ) : (
            <Link className="btn" to="/portal">
              Your teams
            </Link>
          )}
        </div>
      </div>,
    );
  if (!data) return framed(<p className="page muted">Loading…</p>);
  const { team, can } = data;
  const hasVideo = data.video.watch || data.video.broadcast;
  const hasPlays = can.schedule && can.games && can.pbp;
  // Videos their own players are tagged in, shown with the resources and filed under the player's name.
  const playerVideos: FamilyResource[] = (data.player_videos ?? []).map((v) => ({ key: `pv:${v.id}`, kind: v.kind, title: v.title, url: v.url, file_id: v.file_id, thumb: false, tags: [{ name: `Videos of ${v.player}`, color: '#4a8fe0' }] }));
  const tabs: [Tab, string, number?][] = [
    ['home', 'Dashboard'],
    ...(can.schedule ? [['schedule', 'Schedule'] as [Tab, string]] : []),
    // Chat is the person's own, like their inbox: the team's chat and any they started with other people.
    ...(frame ? [['chat', 'Chat'] as [Tab, string]] : []),
    // The coaches' announcements are in the person's own Messages, marked as team news. People talk in the chat.
    // Their own inbox, which is not about this team alone. A coach who also follows the team has theirs in the coach's menu.
    ...(frame ? [['inbox', 'Messages'] as [Tab, string]] : []),
    // The team's numbers, where the coaches have opened them; and keeping their own, where that is open.
    ...(can.team_stats ? [['teamstats', 'Team stats'] as [Tab, string]] : []),
    ...(frame && can.own_stats ? [['stats', can.team_stats ? 'My stats' : 'Stats'] as [Tab, string]] : []),
    // A part shut to their kind is not in the menu at all, unless something in it was given to them by name.
    ...(can.homework || data.homework.length > 0 ? [['homework', 'Homework', data.homework.length] as [Tab, string, number]] : []),
    // Live game: its video for those allowed to watch or broadcast, and its play by play for those told about games.
    ...(hasVideo || hasPlays ? [['video', 'Live game'] as [Tab, string]] : []),
    ...(can.playbook ? [['playbook', 'Playbook', data.plays.length] as [Tab, string, number]] : []),
    ...(can.drills ? [['drills', 'Drills', data.drills.length] as [Tab, string, number]] : []),
    // With the resources go the videos their own players are tagged in, where a coach has let the family see them.
    ...(can.resources || playerVideos.length > 0 ? [['resources', 'Resources', data.resources.length + playerVideos.length] as [Tab, string, number]] : []),
    // Video from the Filmroom that a coach shared with this person. All a guest is here for.
    ...(can.film || data.film > 0 || data.me.kind === 'guest' ? [['film', 'Filmroom', data.film] as [Tab, string, number]] : []),
    ...(can.roster ? [['roster', 'Team'] as [Tab, string]] : []),
  ];
  // An old link to the message board, which is gone, opens the chat, where people talk now.
  const asked = (params.get('tab') === 'messages' ? 'chat' : params.get('tab')) as Tab | null;
  const tab: Tab = tabs.some(([t]) => t === asked) ? asked! : data.me.kind === 'guest' ? 'film' : 'home';
  const go = (t: Tab, extra: Record<string, string> = {}) => setParams(t === 'home' ? {} : { tab: t, ...extra }, { replace: true });
  const openChat = (chatId: number) => go('chat', chatId ? { chat: String(chatId) } : {});
  const today = todayISO();
  const liveNow = !!data.video.live || !!data.live_game;
  // For someone who may broadcast: today's game, there to start from wherever the page talks about broadcasting.
  const mayCast = !!data.video.broadcast && !preview;
  const gameToday = mayCast ? data.schedule.find((d) => castable(d, today) && d.date === today) : undefined;
  const castGame = (day: FamilyDay) => go('video', { mode: 'video', cast: day.key });
  // The game being broadcast, when it was started from a game: the video is filed under it, and the broadcast screen names it.
  const castDay = mayCast ? data.schedule.find((d) => d.key === params.get('cast')) : undefined;
  // Drawn in two places: in its usual one, and above the schedule, where a tablet or phone shows it while something is live.
  const liveCard = (hasVideo || hasPlays) && (
            <section className={`card cx-card fam-now ${data.video.live || data.live_game ? 'on' : ''}`} aria-label="Broadcast">
              <BroadcastHead />
              {!data.video.live && !data.live_game ? (
                <BroadcastQuiet title="Nothing is live right now." court={broadcastScene(team.sport_label || team.sport)}>
                  <span className="muted small">A game's video or play by play shows here the moment it starts.</span>
                  {/* Someone who may send a game's video starts from here. */}
                  {data.video.broadcast &&
                    (gameToday ? (
                      <button type="button" className="btn cast-btn" onClick={() => castGame(gameToday)}>
                        <CastIcon />
                        Broadcast {gameToday.title}
                      </button>
                    ) : (
                      <button type="button" className="btn small" onClick={() => go('video', { mode: 'video' })}>
                        Broadcast a game
                      </button>
                    ))}
                </BroadcastQuiet>
              ) : (
                <ul className="fam-now-list">
                  {data.live_game && (
                    <li>
                      <button type="button" className="fam-now-row" onClick={() => go('video', { mode: 'plays' })}>
                        <span className="gv-badge">LIVE</span>
                        <span className="fam-now-text">
                          <strong>
                            {team.name} {data.live_game.us} · {data.live_game.opponent} {data.live_game.them}
                          </strong>
                          <span className="muted small">Play by play · {partName(scoringFor(team.sport), data.live_game.period, data.live_game.halves)}</span>
                        </span>
                        <span className="fam-now-go">Follow</span>
                      </button>
                    </li>
                  )}
                  {data.video.live && (
                    <li>
                      <button type="button" className="fam-now-row" onClick={() => go('video', { mode: 'video' })}>
                        <span className="gv-badge">LIVE</span>
                        <span className="fam-now-text">
                          <strong>Game video</strong>
                          <span className="muted small">A game is being broadcast now</span>
                        </span>
                        <span className="fam-now-go">Watch</span>
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </section>
            );

  return framed(
    <CastGame.Provider value={mayCast ? castGame : null}>
    <div className="page cx fam">
      {/* The heading a coach's pages have: the logo, the sport's ball, the team's name, its season and its record. */}
      <div className="page-head fam-head">
        <div>
          <TeamTitle team={team} sport={team.sport_label || team.sport} games={data.record} />
          <p className="muted">
            {team.organization ? `${team.organization} · ` : ''}You are here as {asWhat(data.me.kind, data.me.players)}.
          </p>
        </div>
        <div className="fam-head-acts">
          {data.me.kind !== 'guest' && (
            <button type="button" className="btn" onClick={() => setInviting(true)}>
              Invite others{data.invites.length > 0 && <span className="cm-count">{data.invites.length}</span>}
            </button>
          )}
          {data.me.contact && !frame && (
            <button type="button" className="btn" onClick={() => setDetails(true)}>
              Your details
            </button>
          )}
          {others > 0 && !frame && (
            <Link className="btn" to="/portal">
              Switch team
            </Link>
          )}
        </div>
      </div>
      {/* In the frame, the parts of the page are in the menu at the side. */}
      {tabs.length > 1 && !frame && (
        <TopTabs nav tabs={tabs} value={tab} onChange={go} label={`Parts of ${team.name}`} />
      )}

      {tab === 'home' && (
        <>
        {/* The board a coach has at the top of their dashboard: what is next, large, and the schedule as a list beside it. Here a line opens to be read. */}
        {liveNow && <div className="fam-home fam-live-top">{liveCard}</div>}
        {can.schedule && (
          <section className="card fam-board" aria-label="What is next, and the schedule">
            {data.schedule.length === 0 ? <p className="muted">Nothing on the schedule yet.</p> : <HomeBoard days={data.schedule} today={today} sport={team.sport_label || team.sport} onFull={() => go('schedule')} />}
          </section>
        )}
        <div className="fam-home">
          {/* What is going on this minute: video going out, or a game being scored. First on the right, above the coaches. */}
          {liveCard}
          {can.news && (
            <section className="card cx-card">
              <div className="cx-card-head">
                <h2 className="fam-h">
                  <NewsIcon />
                  Coach announcements
                </h2>
                {data.news.length > 1 && (
                  <button type="button" className="link cx-card-action" onClick={() => (frame ? go('inbox') : navigate('/messages'))}>
                    All {data.news.length} announcements
                  </button>
                )}
              </div>
              {data.news.length === 0 ? (
                <p className="muted">No announcements yet.</p>
              ) : (
                // The newest one, set apart in a card of its own with the lime down its side.
                <div className="fam-latest">
                  <Post post={data.news[0]} />
                </div>
              )}
            </section>
          )}
          {data.homework.length > 0 && (
            <section className="card cx-card">
              <div className="cx-card-head">
                <h2 className="fam-h">
                  <BoxIcon kind="homework" />
                  Homework
                </h2>
                <button type="button" className="link cx-card-action" onClick={() => go('homework')}>
                  Open
                </button>
              </div>
              <ul className="cx-rows">
                {data.homework.slice(0, 3).map((h) => (
                  <Row key={h.id} title={h.title} sub={[h.for.length ? `For ${h.for.join(' and ')}` : 'For the whole team', h.due ? `Due ${fmtDateShort(h.due)}` : h.date && fmtDateShort(h.date)].filter(Boolean).join(' · ')} onClick={() => go('homework')} />
                ))}
              </ul>
            </section>
          )}
          {tabs.length === 1 && (
            <section className="card cx-card">
              <p className="muted">The coaches have not opened any other part of the team's page to you. Ask them if you were expecting to see more here.</p>
            </section>
          )}
        </div>
        </>
      )}

      {tab === 'schedule' && <Schedule preview={!!preview} days={data.schedule} today={today} teamId={team.id} availability={data.availability} onMarks={(marks) => setData((d) => (d && d.availability ? { ...d, availability: { ...d.availability, marks } } : d))} onAway={(away) => setData((d) => (d && d.availability ? { ...d, availability: { ...d.availability, away } } : d))} />}
      {inviting && <InviteOthers slug={id} teamName={team.name} players={data.my_players} waiting={data.invites} onClose={() => setInviting(false)} onChanged={(invites) => setData((d) => (d ? { ...d, invites } : d))} />}
      {details && (frame || data.me.contact) && <MyDetails teamId={team.id} email={frame?.user.email} password={!!frame} contact={data.me.contact} onClose={() => setDetails(false)} onSaved={(contact) => setData((d) => (d ? { ...d, me: { ...d.me, contact } } : d))} />}
      {tab === 'film' && (preview ? <NotInPreview title="Filmroom">Video you share with someone from the Filmroom shows here. Each person sees only what was shared with them, so the preview has none.</NotInPreview> : <SharedFilms teamId={team.id} openId={Number(params.get('share')) || undefined} />)}
      {tab === 'chat' && frame && (preview ? <NotInPreview title="Chat">Each person’s own chats show here: the team’s chat, where it is open to them, and any they start with other people.</NotInPreview> : <Chat me={frame.user} openId={Number(params.get('chat')) || 0} onOpen={openChat} />)}
      {tab === 'teamstats' && <FamilyTeamStats teamId={id} sport={team.sport} />}
      {tab === 'stats' && frame && (preview ? <NotInPreview title="Stats">Each person’s own stats show here: the games they have scored themselves.</NotInPreview> : <MyStats />)}
      {tab === 'video' &&
        (() => {
          // Two ways to follow a game. Whichever this person has; play by play first when a game is being scored and no video is out.
          const asked = params.get('mode');
          const mode = hasVideo && hasPlays ? (asked === 'plays' || asked === 'video' ? asked : data.live_game && !data.video.live ? 'plays' : 'video') : hasPlays ? 'plays' : 'video';
          return (
            <>
              {hasVideo && hasPlays && (
                <div className="seg lp-modes" role="group" aria-label="How to follow the game">
                  <button type="button" className={mode === 'video' ? 'on' : ''} aria-pressed={mode === 'video'} onClick={() => go('video', { mode: 'video' })}>
                    Video {data.video.live && <span className="lp-dot" aria-label="live" />}
                  </button>
                  <button type="button" className={mode === 'plays' ? 'on' : ''} aria-pressed={mode === 'plays'} onClick={() => go('video', { mode: 'plays' })}>
                    Play by play {data.live_game && <span className="lp-dot" aria-label="live" />}
                  </button>
                </div>
              )}
              {mode === 'plays' ? <LivePlays teamId={id} teamName={team.name} /> : preview ? <NotInPreview title="Game video">{data.video.broadcast ? 'A game’s video plays here while it is being broadcast, and this person can broadcast one themselves.' : 'A game’s video plays here while it is being broadcast.'} It is left out of the preview.</NotInPreview> : (
                <GameVideo
                  teamId={team.id}
                  planId={castDay?.key.startsWith('p') ? Number(castDay.key.slice(1)) : undefined}
                  title={(castDay ?? gameToday)?.title}
                  when={castDay ?? gameToday ? whenOf((castDay ?? gameToday)!, today) : undefined}
                  cast={!!castDay}
                  onCastEnd={() => go('video', { mode: 'video' })}
                />
              )}
            </>
          );
        })()}
      {tab === 'inbox' && frame && preview && <NotInPreview title="Messages">Each person’s own inbox shows here: what the coaches and the app have sent them. Announcements from the coaches are marked “Team news”.</NotInPreview>}
      {tab === 'inbox' && frame && !preview && (
        <Inbox
          user={frame.user}
          onUserChanged={frame.onChanged}
          openKey={params.get('open') || undefined}
          onUnread={(n) => window.dispatchEvent(new CustomEvent('dime:unread', { detail: n }))}
        />
      )}

      {tab === 'homework' && <FamilyHomework sheets={data.homework} today={today} />}

      {tab === 'playbook' && <FamilyPlaybook plays={data.plays} />}

      {tab === 'drills' && <FamilyDrills drills={data.drills} />}

      {tab === 'resources' && <FamilyResources slug={id} resources={[...playerVideos, ...data.resources]} />}

      {tab === 'roster' && (
        <div className="fam-home">
          <section className="card cx-card">
            <h2>
              Players <span className="muted">({data.roster.length})</span>
            </h2>
            {data.roster.length === 0 ? (
              <p className="muted">No players on the roster yet.</p>
            ) : (
              <ul className="cx-rows">
                {data.roster.map((p, i) => (
                  <Row key={i} lead={<span className="fam-num">{p.number || '–'}</span>} title={p.name} />
                ))}
              </ul>
            )}
          </section>
          <section className="card cx-card">
            <h2>Coaches</h2>
            <ul className="cx-rows">
              {team.coaches.map((c, i) => (
                <Row key={i} title={c.name} sub={c.title} />
              ))}
            </ul>
          </section>
        </div>
      )}
    </div>
    </CastGame.Provider>,
    team,
    tabs,
    tab,
    (t) => go(t),
  );
}

/** The team's numbers for the people around it: each game's score, and every player's totals over the games scored. */
function FamilyTeamStats({ teamId, sport }: { teamId: string; sport: string }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.familyStats>> | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setData(null);
    api.familyStats(teamId).then(setData, (e) => setError((e as Error).message));
  }, [teamId]);
  if (error) return <p className="error">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;
  if (data.games.length === 0)
    return (
      <div className="empty">
        <h2>No games scored yet</h2>
        <p>The team’s stats show here once the coaches score a game.</p>
      </div>
    );
  const nameOf = (id: number) => {
    const p = data.players.find((x) => x.id === id);
    return p ? (p.number && !p.name.startsWith('#') ? `#${p.number} ${p.name}` : p.name) : 'Former player';
  };
  const def = scoringFor(sport);
  const season = new Map<number, { games: number; line: StatLine }>();
  const teamLines: StatLine[] = [];
  if (!def)
    for (const g of data.games) {
      const l = linesOf(g.events, 'us');
      teamLines.push(l.total);
      for (const [pid, line] of l.players) {
        const had = season.get(pid) ?? { games: 0, line: emptyLine() };
        season.set(pid, { games: had.games + 1, line: sumLines([had.line, line]) });
      }
    }
  return (
    <div className="fam-stats">
      <section className="card cx-card">
        <h2>
          Games <span className="muted">({data.games.length})</span>
        </h2>
        <ul className="cx-rows">
          {data.games.map((g) => (
            <Row key={g.id} title={g.opponent ? `vs ${g.opponent}` : g.title || 'Game'} sub={[fmtDateShort(g.date), g.status === 'final' ? 'Final' : 'In progress'].filter(Boolean).join(' · ')} lead={<span className="fam-num">{g.us}–{g.them}</span>} />
          ))}
        </ul>
      </section>
      {def ? (
        <SportSeason def={def} games={data.games} nameOf={nameOf} />
      ) : (
        <section className="card cx-card">
          <h2>Season totals</h2>
          {season.size === 0 ? (
            <p className="muted small">These games have a score and nothing per player.</p>
          ) : (
            <StatTable sortable rows={[...season.entries()].map(([pid, s]) => ({ key: pid, name: nameOf(pid), line: s.line, extra: s.games })).sort((a, b) => b.line.pts - a.line.pts)} total={{ name: 'Team', line: sumLines(teamLines), games: data.games.length }} extra="Games" />
          )}
        </section>
      )}
    </div>
  );
}

/** Homework as the cards a coach sees it on. A card opens the sheet to read. */
function FamilyHomework({ sheets, today }: { sheets: FamilyTeam['homework']; today: string }) {
  const [open, setOpen] = useState<FamilyTeam['homework'][number] | null>(null);
  if (sheets.length === 0)
    return (
      <div className="empty">
        <h2>No homework yet</h2>
        <p>No homework has been set.</p>
      </div>
    );
  return (
    <>
      <HomeworkCards
        sheets={sheets.map((h) => ({ src: h, id: h.id, title: h.title, date: h.date, due: h.due || '', who: h.for.length ? h.for.join(' and ') : 'Whole team', items: h.content.items.filter((it) => it.kind === 'item').map((it) => it.title.trim() || 'Untitled') }))}
        today={today}
        onOpen={(h) => setOpen(h.src)}
      />
      {open && (
        <Modal title={open.title} onClose={() => setOpen(null)} wide>
          <p className="muted small">{[open.for.length ? `For ${open.for.join(' and ')}` : 'For the whole team', open.date && fmtDateShort(open.date), open.due && `Due ${fmtDateShort(open.due)}`].filter(Boolean).join(' · ')}</p>
          <SharedPreview detail={{ kind: 'plan', content: open.content }} />
        </Modal>
      )}
    </>
  );
}

/** The plays the coaches shared, in the list a coach's own playbook is in. A card opens the play to read and watch. */
function FamilyPlaybook({ plays }: { plays: SharedPlay[] }) {
  const [open, setOpen] = useState<SharedPlay | null>(null);
  return (
    <>
      <PlayBrowser
        plays={plays}
        compactKey="practiceplan.familyPlaybookCompact"
        onOpen={setOpen}
        empty={
          <div className="empty">
            <h2>No plays yet</h2>
            <p>The coaches have not shared any plays yet.</p>
          </div>
        }
      />
      {open && (
        <Modal title={open.name} onClose={() => setOpen(null)} wide>
          <SharedPreview detail={{ kind: 'play', content: open }} />
        </Modal>
      )}
    </>
  );
}

/** The drills the coaches shared, in the list a coach's own drills are in. A card opens the drill to read. */
function FamilyDrills({ drills }: { drills: FamilyTeam['drills'] }) {
  const [open, setOpen] = useState<FamilyTeam['drills'][number] | null>(null);
  return (
    <>
      <DrillBrowser
        drills={drills.map((d) => ({ src: d, id: d.id, name: d.name, duration_min: d.duration_min, notes_html: d.notes_html, tags: d.tags, meta: [d.links.length > 0 && `${d.links.length} link${d.links.length === 1 ? '' : 's'}`, d.plays.length > 0 && `${d.plays.length} play${d.plays.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ') }))}
        compactKey="practiceplan.familyDrillsCompact"
        onOpen={(x) => setOpen(x.src)}
        empty={
          <div className="empty">
            <h2>No drills yet</h2>
            <p>The coaches have not shared any drills yet.</p>
          </div>
        }
      />
      {open && (
        <Modal title={open.name} onClose={() => setOpen(null)} wide>
          {open.duration_min > 0 && <p className="muted small">{open.duration_min} minutes</p>}
          <SharedPreview detail={{ kind: 'drill', content: open }} />
        </Modal>
      )}
    </>
  );
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};
/** What the coaches shared, in the list a coach's own resources are in. Nothing here can be changed. */
function FamilyResources({ slug, resources }: { slug: string; resources: FamilyResource[] }) {
  const [viewing, setViewing] = useState<FamilyResource | null>(null);
  const fileOf = (r: FamilyResource) => `/api/family/teams/${slug}/files/${r.file_id}`;
  const thumb = (r: FamilyResource) =>
    r.kind === 'image' ? (
      <img className="res-thumb" src={fileOf(r)} alt="" loading="lazy" />
    ) : r.kind === 'video' ? (
      <video className="res-thumb" src={fileOf(r)} preload="metadata" muted />
    ) : r.thumb ? (
      <img className="res-thumb link-shot" src={`/api/family/teams/${slug}/thumb?url=${encodeURIComponent(r.url)}`} alt="" loading="lazy" />
    ) : (
      <span className="res-thumb site">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1" />
        </svg>
        {hostOf(r.url)}
      </span>
    );
  return (
    <>
      <ResourceBrowser
        resources={resources.map((r) => ({ src: r, key: r.key, kind: r.kind, title: r.title, url: r.url, tags: r.tags, text: `${r.title} ${r.url}`.toLowerCase(), sub: r.kind === 'link' ? hostOf(r.url) : undefined }))}
        compactKey="practiceplan.familyResourcesCompact"
        thumb={(x) => thumb(x.src)}
        onView={(x) => setViewing(x.src)}
        empty={
          <div className="empty">
            <h2>No resources yet</h2>
            <p>The coaches have not shared any links, pictures or videos yet.</p>
          </div>
        }
      />
      {viewing && (
        <Modal title={viewing.title} onClose={() => setViewing(null)} wide>
          {viewing.kind === 'image' ? <img className="res-full" src={fileOf(viewing)} alt={viewing.title} /> : <video className="res-full" src={fileOf(viewing)} controls autoPlay />}
        </Modal>
      )}
    </>
  );
}

const timesOf = (d: FamilyDay) => [clock(d.start_time), clock(d.end_time)].filter(Boolean).join(' – ');

/** What a practice covers, part by part. `most` cuts a long one short. */
function Parts({ day, most }: { day: FamilyDay; most?: number }) {
  if (!day.summary) return null;
  const items = most ? day.summary.items.slice(0, most) : day.summary.items;
  return (
    <>
      <ol className="cal-peek-items fam-parts">
        {items.map((it, i) => (
          <li key={i} className={it.rest ? 'rest' : ''}>
            <span>{it.title}</span>
            <small>{it.minutes} min</small>
          </li>
        ))}
      </ol>
      {items.length < day.summary.items.length && <p className="cal-peek-more">and {day.summary.items.length - items.length} more</p>}
    </>
  );
}

const PEEK_WIDTH = 300;
/** A small card beside a practice or game while the pointer is on it, as coaches have on their calendar. */
function DayPeek({ day, at }: { day: FamilyDay; at: { left: number; right: number; top: number } }) {
  const width = Math.min(PEEK_WIDTH, window.innerWidth - 16);
  // Beside it on the right when there is room, else on the left, else under it.
  const left = at.right + 8 + width <= window.innerWidth - 8 ? at.right + 8 : at.left - 8 - width >= 8 ? at.left - 8 - width : Math.max(8, Math.min(at.left, window.innerWidth - width - 8));
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(at.top);
  useLayoutEffect(() => {
    const height = box.current?.offsetHeight ?? 0;
    setTop(Math.max(8, Math.min(at.top, window.innerHeight - height - 8)));
  }, [at.top, day.key]);
  return (
    <div className="cal-peek fam-peek" role="tooltip" ref={box} style={{ left, top, width }}>
      <div className="cal-peek-top">
        <span className={`kind ${day.kind === 'other' ? '' : day.kind}`}>{KIND_WORD[day.kind]}</span>
      </div>
      <strong className="cal-peek-title">{day.title}</strong>
      <p className="cal-peek-when">{[fmtDateShort(day.date), timesOf(day)].filter(Boolean).join(' · ')}</p>
      {day.location && <p className="cal-peek-where">{day.location}</p>}
      <Parts day={day} most={8} />
      <p className="cal-peek-more">Click to open it.</p>
    </div>
  );
}

/** A practice or game opened: everything the coach lets this person see about it. */
/** "Final 42–38", or "Live · Q2 · 20–18" while a game is being scored. '' for anything without a score. */
const scoreText = (d: FamilyDay) => (d.score ? `${d.score.status === 'final' ? 'Final' : `Live · ${partName(scoringOfCode(d.score.sport), d.score.period, d.score.halves)}`} · ${d.score.us}–${d.score.them}` : '');
/**
 * Broadcasting a game from its box of details, for someone the coaches have let broadcast. Nothing for
 * anyone else. A game with a plan can be started any day from today on. One that is only on the
 * calendar is filed by its date, so it can only be started on its own day.
 */
const CastGame = createContext<((day: FamilyDay) => void) | null>(null);
const castable = (day: FamilyDay, today: string) => day.kind === 'game' && !(day.score?.status === 'final') && (day.key.startsWith('p') ? day.date >= today : day.date === today);
/** When a game is, in a few words. */
const whenOf = (day: FamilyDay, today: string) => [day.date === today ? 'Today' : fmtDateShort(day.date), day.start_time && fmtClock(parseClock(day.start_time)), day.location].filter(Boolean).join(' · ');

function DayDetails({ day, onClose }: { day: FamilyDay; onClose: () => void }) {
  const castGame = useContext(CastGame);
  return (
    <Modal title={day.title} onClose={onClose}>
      <div className="fam-details">
        {castGame && castable(day, todayISO()) && (
          <button type="button" className="btn cast-btn fam-cast" onClick={() => (onClose(), castGame(day))}>
            <CastIcon />
            Broadcast this game
          </button>
        )}
        <p className="fam-details-kind">
          <span className={`kind ${day.kind === 'other' ? '' : day.kind}`}>{KIND_WORD[day.kind]}</span>
          <strong>{new Date(`${day.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</strong>
        </p>
        <dl>
          {timesOf(day) && (
            <>
              <dt>Time</dt>
              <dd>{timesOf(day)}</dd>
            </>
          )}
          {day.location && (
            <>
              <dt>Place</dt>
              <dd>{day.location}</dd>
            </>
          )}
          {day.score && (
            <>
              <dt>Score</dt>
              <dd className="fam-score">{scoreText(day)}</dd>
            </>
          )}
          {day.summary && (
            <>
              <dt>Planned</dt>
              <dd>{day.summary.minutes} minutes</dd>
            </>
          )}
          {day.info?.arrive && (
            <>
              <dt>Arrive by</dt>
              <dd>{clock(day.info.arrive)}</dd>
            </>
          )}
          {day.info?.uniform && (
            <>
              <dt>Uniform</dt>
              <dd>{day.info.uniform}</dd>
            </>
          )}
          {day.info?.bring && (
            <>
              <dt>Bring</dt>
              <dd>{day.info.bring}</dd>
            </>
          )}
        </dl>
        {day.info?.notes && (
          <>
            <h3>From the coaches</h3>
            <p className="fam-game-notes">{day.info.notes}</p>
          </>
        )}
        {day.summary ? (
          <>
            <h3>What it covers</h3>
            <Parts day={day} />
          </>
        ) : (
          !timesOf(day) && !day.location && !day.info && <p className="muted small">The coaches have not shared more about this {KIND_WORD[day.kind].toLowerCase()}.</p>
        )}
      </div>
      <div className="modal-actions">
        <button type="button" className="btn primary" onClick={onClose}>
          Done
        </button>
      </div>
    </Modal>
  );
}

/**
 * What it takes to show a day's card while the pointer is on it, and to open it on a click.
 * Returns what to put on whatever stands for the day, and the card and box to draw.
 */
function useDayPeek() {
  const [peek, setPeek] = useState<{ day: FamilyDay; left: number; right: number; top: number } | null>(null);
  const [open, setOpen] = useState<FamilyDay | null>(null);
  const hide = () => setPeek(null);
  const on = (day: FamilyDay) => {
    const show = (e: { currentTarget: Element }) => {
      const r = e.currentTarget.getBoundingClientRect();
      setPeek({ day, left: r.left, right: r.right, top: r.top });
    };
    return {
      onMouseEnter: show,
      onMouseLeave: hide,
      onFocus: show,
      onBlur: hide,
      onClick: () => {
        hide();
        setOpen(day);
      },
    };
  };
  const drawn = (
    <>
      {peek && !open && <DayPeek day={peek.day} at={peek} />}
      {open && <DayDetails day={open} onClose={() => setOpen(null)} />}
    </>
  );
  return { on, drawn };
}

/** The top of the page: what is next and the schedule beside it, as on a coach's dashboard, with each thing opened to be read. */
function HomeBoard({ days, today, sport, onFull }: { days: FamilyDay[]; today: string; sport: string; onFull: () => void }) {
  const { on, drawn } = useDayPeek();
  const castGame = useContext(CastGame);
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date) || (a.start_time || '').localeCompare(b.start_time || ''));
  return (
    <>
      <NextUpBoard
        entries={sorted.map((d) => ({ key: d.key, date: d.date, kind: d.kind, title: d.title, time: timesOf(d) || (d.kind === 'game' && !d.location ? '' : 'All day'), location: d.location, src: d }))}
        today={today}
        sport={sport}
        // A game that is being scored, or was, says how it stands. Nothing else has a state a parent needs.
        state={(e) => (e.src.score ? <span className={`fam-score-pill ${e.src.score.status}`}>{scoreText(e.src)}</span> : null)}
        note={(e) => e.src.summary && <div className="muted small">{plural(e.src.summary.items.length, 'part')}</div>}
        actions={(e) => (
          <>
            <button type="button" className="btn primary" onClick={on(e.src).onClick}>
              View details
            </button>
            {/* For someone who may broadcast: straight to this game's broadcast. */}
            {castGame && castable(e.src, today) && (
              <button type="button" className="btn cast-btn" onClick={() => castGame(e.src)}>
                <CastIcon />
                Broadcast
              </button>
            )}
          </>
        )}
        way={(e) => ({ onClick: on(e.src).onClick, title: 'See the details' })}
        fullSchedule={{ onClick: onFull }}
      />
      {drawn}
    </>
  );
}

const SCHEDULE_VIEW_KEY = 'pp.familyScheduleView';
/**
 * The team's schedule as its parents, family and friends see it: on the backbone a coach's schedule
 * is on, with the same box of view and filters down the left and the same lines, month by month.
 * Nothing here can be changed: a line opens to be read.
 */
/**
 * Asking for someone to be invited to the team. Anyone on the team's page can: they say who, their
 * email address and what they are to the team. A coach approves it before anything is sent.
 */
function InviteOthers({ slug, teamName, players, waiting, onClose, onChanged }: { slug: string; teamName: string; /** The asker's own players. */ players: { id: number; name: string }[]; waiting: MyInvite[]; onClose: () => void; onChanged: (invites: MyInvite[]) => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [kind, setKind] = useState<FamilyKind>('parent');
  // Someone invited by a parent is most often here for the same player.
  const [forPlayers, setForPlayers] = useState<number[]>(players.length === 1 ? [players[0].id] : []);
  const [problem, setProblem] = useState('');
  const [sent, setSent] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<{ invites: MyInvite[] }>, done: string) => {
    setBusy(true);
    setProblem('');
    try {
      onChanged((await work()).invites);
      setSent(done);
      setBusy(false);
      return true;
    } catch (e) {
      setSent('');
      setProblem((e as Error).message);
      setBusy(false);
      return false;
    }
  };
  return (
    <Modal title={`Invite someone to ${teamName}`} onClose={onClose}>
      <p className="muted small">Say who they are. A coach of {teamName} is asked to approve it, and then they are emailed an invitation.</p>
      <form
        className="fields stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => api.askInvite(slug, { name, email, kind, player_ids: kind === 'friend' ? [] : forPlayers }), `Sent to the coaches. ${name.trim()} is invited once one of them approves.`)) {
            setName('');
            setEmail('');
          }
        }}
      >
        {problem && <p className="error">{problem}</p>}
        {sent && (
          <p className="notice" role="status">
            {sent}
          </p>
        )}
        <Field label="Their name">
          <input className="input" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Their email address">
          <input className="input" type="email" required maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="They are">
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value as FamilyKind)}>
            <option value="parent">A parent or guardian</option>
            <option value="family">Family</option>
            <option value="friend">A friend of the team</option>
          </select>
        </Field>
        {kind !== 'friend' && players.length > 0 && (
          <div className="field">
            <span className="field-label">Of which player</span>
                  <div className="chips" role="group" aria-label="The players they are connected to">
                    {players.map((pl) => {
                      const on = forPlayers.includes(pl.id);
                      return (
                        <button key={pl.id} type="button" className={`chip toggle ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setForPlayers(on ? forPlayers.filter((x) => x !== pl.id) : [...forPlayers, pl.id])}>
                          {pl.name}
                        </button>
                      );
                    })}
                  </div>
          </div>
        )}
        <div className="modal-actions">
          <button className="btn primary" disabled={busy || !name.trim() || !email.trim()}>
            Ask the coaches
          </button>
        </div>
      </form>
      {waiting.length > 0 && (
        <>
          <h3 className="sub-h">Waiting for a coach</h3>
          <ul className="cx-rows asked">
            {waiting.map((w) => (
              <li key={w.id}>
                <span>
                  <strong>{w.name}</strong> <span className="muted small">as {w.as}</span>
                </span>
                <button type="button" className="link small" disabled={busy} onClick={() => run(() => api.cancelAskedInvite(slug, w.id), `The invitation for ${w.name} was taken back.`)}>
                  Take back
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
}

/**
 * A follower's account, opened from the menu under their name: their own name and phone number on
 * the team's list, where they are on it, and their password. Their email address is how they sign in.
 */
function MyDetails({ teamId, contact, email, password, onClose, onSaved }: { teamId: number; contact: { name: string; email: string; phone: string } | null | undefined; /** Shown where they are not on the team's list. */ email?: string; /** Whether the password is changed here too. */ password: boolean; onClose: () => void; onSaved: (c: { name: string; email: string; phone: string }) => void }) {
  const [name, setName] = useState(contact?.name ?? '');
  const [phone, setPhone] = useState(contact?.phone ?? '');
  const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState(false);
  return (
    <Modal title={password ? 'Your account' : 'Your details'} onClose={onClose}>
      {contact ? (
        <form
          className="fields stack"
          onSubmit={async (e) => {
            e.preventDefault();
            setProblem('');
            try {
              onSaved((await api.setMyContact(teamId, { name, phone })).contact);
              // With the password below, the dialog stays open and says so. Alone, it is done.
              if (password) setSaved(true);
              else onClose();
            } catch (err) {
              setProblem((err as Error).message);
            }
          }}
        >
          {password && <h3 className="sub-h">Your details</h3>}
          {problem && <p className="error">{problem}</p>}
          <Field label="Your name">
            <input className="input" required maxLength={120} autoComplete="name" value={name} onChange={(e) => { setName(e.target.value); setSaved(false); }} />
          </Field>
          <Field label="Phone number (optional)">
            <input className="input" type="tel" maxLength={40} autoComplete="tel" value={phone} onChange={(e) => { setPhone(e.target.value); setSaved(false); }} />
          </Field>
          <p className="muted small">The coaches see these. Your email address, {contact.email}, is how you sign in.</p>
          <Done text={saved ? 'Details saved.' : ''} clear={() => setSaved(false)} />
          <div className="modal-actions">
            <button className="btn primary">{password ? 'Save details' : 'Save'}</button>
          </div>
        </form>
      ) : (
        email && <p className="muted">You sign in as {email}.</p>
      )}
      {password && (
        <>
          <h3 className="sub-h">Change password</h3>
          <PasswordForm onDone={() => {}} />
        </>
      )}
    </Modal>
  );
}

function Schedule({ days, today, teamId, availability, onMarks, onAway, preview }: { /** A coach trying the page out: what they press shows, and is not kept. */ preview?: boolean; days: FamilyDay[]; today: string; teamId: number; availability: FamilyTeam['availability']; onMarks: (m: AvailabilityMark[]) => void; onAway: (a: AwayTime[]) => void }) {
  /** What was said about a player for a day, under the day's own name or that of the event it was written for. */
  const markOf = (d: FamilyDay, playerId: number) => availability?.marks.find((m) => m.player_id === playerId && (m.key === d.key || (!!d.alt && m.key === d.alt)));
  const say = async (d: FamilyDay, playerId: number, status: 'in' | 'out') => {
    const now = markOf(d, playerId);
    if (preview) {
      const key = now?.key ?? d.key;
      const rest = (availability?.marks ?? []).filter((m) => !(m.player_id === playerId && m.key === key));
      return onMarks(now?.status === status ? rest : [...rest, { ...now, player_id: playerId, key, status } as AvailabilityMark]);
    }
    try {
      // Pressing the one already chosen takes it back.
      onMarks((await api.setAvailability(teamId, { player_id: playerId, key: now?.key ?? d.key, status: now?.status === status ? '' : status })).marks);
    } catch {
      /* The page shows what was kept the next time it loads. */
    }
  };
  const [view, setView] = useState<ScheduleViewMode>(() => {
    try {
      return localStorage.getItem(SCHEDULE_VIEW_KEY) === 'calendar' ? 'calendar' : 'list';
    } catch {
      return 'list';
    }
  });
  const chooseView = (v: ScheduleViewMode) => {
    setView(v);
    try {
      localStorage.setItem(SCHEDULE_VIEW_KEY, v);
    } catch {
      // Not being able to remember the choice is no reason to refuse it.
    }
  };
  const { on, drawn } = useDayPeek();
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date) || (a.start_time || '').localeCompare(b.start_time || ''));
  const nextKey = sorted.find((d) => d.date >= today)?.key;
  const lastKey = sorted[sorted.length - 1]?.key;
  // The list opens with what is next in the middle of the screen, as a coach's does: the past above it, the rest of
  // the season below. With nothing still to come it opens at the last thing on it. Pressing Schedule again while
  // here brings it back to the middle.
  const nextRow = useRef<HTMLLIElement>(null);
  const lastRow = useRef<HTMLLIElement>(null);
  const snapped = useRef('');
  const visit = useLocation().key;
  useEffect(() => {
    const where = `${teamId}:${view}:${visit}`;
    if (view !== 'list' || sorted.length === 0 || snapped.current === where) return;
    snapped.current = where;
    // Two frames on, so the rows and the heading that sticks above them have been laid out.
    requestAnimationFrame(() => requestAnimationFrame(() => (nextRow.current ?? lastRow.current)?.scrollIntoView({ block: 'center' })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, teamId, visit, sorted.length]);
  const row = (d: FamilyDay) => {
    const day = new Date(`${d.date}T12:00:00`);
    const isNext = d.key === nextKey;
    const pill = d.kind === 'game' ? { cls: 'game', icon: SCHEDULE_ICONS.trophy, text: 'Game' } : d.kind === 'other' ? { cls: 'event', icon: SCHEDULE_ICONS.flag, text: 'Event' } : { cls: 'planned', icon: SCHEDULE_ICONS.check, text: 'Practice' };
    const final = d.score?.status === 'final' ? d.score : null;
    const { onClick } = on(d);
    return (
      <li key={d.key} ref={isNext ? nextRow : d.key === lastKey ? lastRow : undefined} className={`plan-row ps-row ${d.date < today ? 'done' : ''} ${isNext ? 'next' : ''}`} aria-current={isNext ? 'true' : undefined}>
        <span className="ps-date">
          <span className="ps-dow">{day.toLocaleDateString(undefined, { weekday: 'short' })}</span>
          <strong>{day.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</strong>
          {isNext && <span className="tl-flag">{d.date === today ? 'Today' : 'Next up'}</span>}
        </span>
        <span className="ps-main">
          <button type="button" className="ps-title plan-main fam-row-title" onClick={onClick}>
            {d.title}
          </button>
          <span className="ps-meta">
            {timesOf(d) && (
              <span>
                <ScheduleIcon d={SCHEDULE_ICONS.clock} />
                {timesOf(d)}
              </span>
            )}
            {d.summary && <span className="ps-dot">{d.summary.minutes} min</span>}
            {d.location && (
              <span className="ps-place">
                <ScheduleIcon d={SCHEDULE_ICONS.pin} />
                {d.location.split('\n')[0]}
              </span>
            )}
            {d.summary && (
              <span className="ps-dot">
                {d.summary.items.length} part{d.summary.items.length === 1 ? '' : 's'}
              </span>
            )}
          </span>
          {availability && availability.players.length > 0 && d.date >= today && (
            <span className="fam-avail" role="group" aria-label="Who can come">
              {availability.players.map((p) => {
                // Nothing said about this one, on a day the player is away, is "out".
                const m = markOf(d, p.id) ?? (awayOn(availability.away, p.id, d.date) ? { status: 'out' as const } : undefined);
                return (
                  <span key={p.id} className="fam-avail-one">
                    {availability.players.length > 1 && <span className="muted small">{p.name.split(' ')[0]}</span>}
                    <span className="seg">
                      <button type="button" className={m?.status === 'in' ? 'on in' : ''} aria-pressed={m?.status === 'in'} onClick={() => say(d, p.id, 'in')} title={`${p.name} can come`}>
                        In
                      </button>
                      <button type="button" className={m?.status === 'out' ? 'on out' : ''} aria-pressed={m?.status === 'out'} onClick={() => say(d, p.id, 'out')} title={`${p.name} cannot come`}>
                        Out
                      </button>
                    </span>
                  </span>
                );
              })}
            </span>
          )}
        </span>
        <span className="ps-pills">
          {/* A game scored to the end: won or lost, and the score. One still being scored says so. */}
          {final && (
            <span className={`tl-result ${final.us > final.them ? 'w' : final.us < final.them ? 'l' : ''}`} role="img" aria-label={`${final.us > final.them ? 'Won' : final.us < final.them ? 'Lost' : 'Tied'} ${final.us} to ${final.them}`}>
              <b>{final.us > final.them ? 'W' : final.us < final.them ? 'L' : 'T'}</b> {final.us}–{final.them}
            </span>
          )}
          {d.score?.status === 'live' && <span className="fam-score-pill live">{scoreText(d)}</span>}
          <span className={`ps-pill ${pill.cls}`}>
            <ScheduleIcon d={pill.icon} />
            {pill.text}
          </span>
        </span>
        <span className="ps-actions">
          <button type="button" className="btn primary ps-view" onClick={onClick}>
            View
          </button>
        </span>
      </li>
    );
  };
  return (
    <>
      <ScheduleShell
        entries={sorted}
        view={view}
        onView={chooseView}
        row={row}
        calendar={(list) => <FamilyCalendar days={list} today={today} />}
        side={
          <>
            {availability && availability.players.length > 0 && <AwaySide teamId={teamId} family players={availability.players} away={availability.away} onChange={onAway} />}
            <CalendarSubscribe team={preview ? `preview__parent__${teamId}` : teamId} />
          </>
        }
        empty={
          <div className="empty">
            <h2>Nothing on the schedule yet</h2>
            <p>Games and practices show here once the coaches add them.</p>
          </div>
        }
      />
      {drawn}
    </>
  );
}

/** The team's month on the grid a coach's calendar is on. A day's chip opens it to be read, and nothing can be added. */
function FamilyCalendar({ days, today }: { days: FamilyDay[]; today: string }) {
  const { on, drawn } = useDayPeek();
  const nextKey = days.find((d) => d.date >= today)?.key ?? null;
  return (
    <MonthGrid
      entries={days}
      today={today}
      nextKey={nextKey}
      chip={(d) => {
        const done = d.date < today;
        return (
          <button key={d.key} type="button" className={`cal-chip ${d.kind} ${done ? 'done' : ''} ${d.key === nextKey ? 'next' : ''}`} aria-label={`${d.key === nextKey ? 'Next up: ' : ''}${d.title}, ${fmtDateShort(d.date)}${d.start_time ? `, ${clock(d.start_time)}` : ''}. Open it.`} {...on(d)}>
            {done && (
              <span className="cal-check" aria-hidden="true">
                ✓
              </span>
            )}
            {d.start_time && <span className="cal-time">{clock(d.start_time)}</span>}
            <span className="cal-name">{d.title}</span>
          </button>
        );
      }}
    >
      {drawn}
    </MonthGrid>
  );
}

function Post({ post }: { post: TeamPost }) {
  return (
    <article className={`fam-post ${post.role === 'coach' ? 'coach' : ''}`} data-post={post.id}>
      <header>
        <strong>{post.author}</strong>
        <span className="kind">{ROLE[post.role]}</span>
        <span className="muted small">
          {when(post.at)}
          {post.edited && ' · edited'}
        </span>
      </header>
      {post.title && <h3>{post.title}</h3>}
      <p>
        <LinkedText text={post.body} />
      </p>
      <PostPictures postId={post.id} images={post.images} />
      {post.kind === 'news' && <PostReactions postId={post.id} reactions={post.reactions} />}
    </article>
  );
}

