import { createPortal } from 'react-dom';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate, useNavigationType, useParams } from 'react-router-dom';
import { SIGNED_OUT_EVENT, api, listenLive, type AccountRole, type AuthStatus, type Bootstrap, type FeatureKey, type User } from './api';
import type { Sport, Tag, Team, TeamPerm } from './types';
import { sportKind } from './sports';
import { DialogHost } from './components/dialogs';
import { UploadDock } from './components/Uploads';
import { NameFields, splitName, type NameParts } from './components/bits';
import { Done, ToastHost, flushDeletes } from './components/toasts';
import { ThemeToggle } from './theme';
import Tour from './components/Tour';
import QuickStart from './components/QuickStart';
import TeamPicker from './components/TeamPicker';
import SportIcon from './components/SportIcon';
import BottomNav from './components/BottomNav';
import { LockMark, Locked } from './components/Locked';
import { MySubscription } from './components/Tiers';
import { Join, PasswordForm, Setup, SignedOut, WatchLink, Welcome } from './pages/Auth';
import SystemAdmin from './pages/SystemAdmin';
import Communities from './pages/Communities';
import Messages from './pages/Messages';
import ChatPage from './pages/ChatPage';
import { ChatTypingDots, useChatUnread } from './components/Chat';
import { InstallDialog, InstallHint, isInstalled } from './components/InstallApp';
import { setAppBadge, syncPush, useAppBadge } from './push';
import { NotifyAsk } from './components/NotifyAsk';
import { MyDot, PresenceKeeper, StatusPicker, useMyStatus } from './presence';
import Waiting from './components/Waiting';
import ScoreGame from './pages/ScoreGame';
import Stats from './pages/Stats';

import { MessageSettings } from './components/Inbox';
import CoachLibraryPage from './pages/CoachLibrary';
import CommunityPage, { ORG_NAV, ORG_SEEN_EVENT, type OrgSeen, type OrgTop } from './pages/Community';
import OrgPublic from './pages/OrgPublic';
import Terms from './pages/Terms';
import SignUpForm from './pages/SignUpForm';
import SharedPlan from './pages/SharedPlan';
import SharedItem from './pages/SharedItem';
import Dashboard from './pages/Dashboard';
import Plans from './pages/Plans';
import PlanEditor from './pages/PlanEditor';
import PrintView from './pages/PrintView';
import Library from './pages/Library';
import Tags from './pages/Tags';
import Teams from './pages/Teams';
import Feedback from './components/Feedback';
import { FamilyApp, FamilyHome, FamilyTeamPage } from './pages/Family';
import ImportPlans from './pages/ImportPlans';
import Playbook from './pages/Playbook';
import Resources from './pages/Resources';
import Filmroom from './pages/Filmroom';
import FilmEditor from './pages/FilmEditor';
import FilmReel from './pages/FilmReel';
import PlayEditor from './pages/PlayEditor';
import PlayPrint from './pages/PlayPrint';
import Help from './pages/Help';

/** Where to go once the team has been switched: set by a message that points at a plan on another team. */
const AFTER_KEY = 'practiceplan.afterSwitch';
/** Set while the team-choosing screen should come up after a reload. */
const PICK_KEY = 'practiceplan.pickTeam';

interface AppState extends Bootstrap {
  user: User;
  team: Team | null;
  sport: Sport | null;
  /** The sport the team is shown as: its name and its ball. The same as `sport` unless only those were changed. */
  sportShown: string | undefined;
  /** The sport the team's playbook comes from. The same as `sport` unless the playbook was moved by itself. */
  playSport: Sport | null;
  /** The sport the team's games are scored as, and the one its positions and game plan follow, by name. */
  scoreSport: string | undefined;
  gameSport: string | undefined;
  /** Tags of the current team's sport. */
  sportTags: Tag[];
  setTeamId: (id: number) => void;
  /** Switches to one of your own teams, or to a team shared with you. */
  openTeam: (shared: boolean, id: number) => void;
  /** Goes back to the screen where a team is chosen. The only way to change which team is being worked on. */
  pickTeam: () => void;
  /** The organization being run, with its own menu down the side, or 0 when working on a team. */
  orgMode: number;
  /** True while the welcome tour is on screen, so pages hold back their own pop-ups until it is over. */
  touring: boolean;
  /** Whether you may change this part of the team. Always true for your own teams. */
  can: (perm: TeamPerm) => boolean;
  /** How many messages you have not read yet: from the app itself, and what is new in your communities. */
  communityUnread: number;
  /** Sets that count from a fresh answer, or asks the server for it again. */
  setCommunityUnread: (count?: number) => void;
  reload: () => Promise<void>;
  /** Re-reads the signed-in user, after something about them (such as a preference) changed. */
  refreshUser: () => void;
}
const Ctx = createContext<AppState | null>(null);
export const useApp = () => useContext(Ctx)!;

export const NAV_ICONS = {
  dashboard: 'M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z',
  practices: 'M9 4h6v3H9zM9 5.5H6v15h12v-15h-3M9 12h6M9 16h4',
  homework: 'M4 6.5c2.5-1.2 5.2-1.2 8 0v13c-2.8-1.2-5.5-1.2-8 0zM12 6.5c2.8-1.2 5.5-1.2 8 0v13c-2.5-1.2-5.2-1.2-8 0',
  playbook: 'M5 4h14v16H5zM9 8.500l2 2M11 8.500l-2 2M15 15a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3ZM9.500 15.500c1.500 0 2.500-1 3-2.500',
  resources: 'M4 6.500h6l2 2.500h8v10H4zM9.500 15.500l2-2.500 2 2 1.500-1.500 2 2',
  filmroom: 'M4 5h16v14H4zM8 5v14M16 5v14M4 9.500h4M4 14.500h4M16 9.500h4M16 14.500h4',
  library: 'M12 4 3.5 8.5 12 13l8.5-4.5zM3.5 12.5 12 17l8.5-4.5M3.5 16.5 12 21l8.5-4.5',
  tags: 'M4 4h7.5l8.5 8.5-7.5 7.5L4 11.5zM8.5 8.5h.01',
  teams: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.900c1.900.700 3.100 2.400 3.500 5.100',
  system: 'M4 6h16v5H4zM4 13h16v5H4zM7 8.500h.01M7 15.500h.01M11 8.500h6M11 15.500h6',
  community: 'M4 5h11v8H9l-3 3v-3H4zM15 9h5v8h-2v3l-3-3h-4v-2',
  messages: 'M4 6h16v12H4zM4 7.500l8 6 8-6',
  chat: 'M4 5h16v11H10l-4 3.500V16H4z',
  coachLibrary: 'M5 4v16M9 4v16M13 5l5 15M5 4h4M5 20h4M3 20h18',
  stats: 'M4 20h16M7 20v-7M12 20V5M17 20v-10',
  video: 'M3.5 7h11v10h-11zM14.5 10.500l6-3v9l-6-3',
};
const icons = NAV_ICONS;
interface NavItem {
  to: string;
  label: string;
  end?: boolean;
  icon: string;
}
const HOME: NavItem = { to: '/', label: 'Dashboard', end: true, icon: icons.dashboard };
/** The sidebar, grouped by what the pages are for. */
const NAV_GROUPS: { title: string; /** For its button in the bar across the bottom of a small screen. */ icon: string; /** Pages of its own that are not in the menu: its editors. */ also?: RegExp; items: NavItem[] }[] = [
  {
    // The dated things a coach builds and sends out.
    title: 'Plan',
    icon: icons.practices,
    also: /^\/(plans|import)\b/,
    items: [
      { to: '/practices', label: 'Schedule', icon: icons.practices },
      { to: '/homework', label: 'Homework', icon: icons.homework },
    ],
  },
  {
    // Reusable material to pull from when planning.
    title: 'Library',
    icon: icons.library,
    also: /^\/plays\b/,
    items: [
      { to: '/library', label: 'Drills', icon: icons.library },
      { to: '/playbook', label: 'Playbook', icon: icons.playbook },
      { to: '/resources', label: 'Resources', icon: icons.resources },
      { to: '/filmroom', label: 'Filmroom', icon: icons.filmroom },
    ],
  },
  {
    // Occasional setup: who is on the team, and what gets tracked.
    title: 'Team',
    icon: icons.teams,
    items: [
      { to: '/teams', label: 'Team', icon: icons.teams },
      { to: '/stats', label: 'Stats', icon: icons.stats },
      { to: '/tags', label: 'Categories', icon: icons.tags },
    ],
  },
  {
    // Other coaches: talking, and trading drills, plays and plans.
    title: 'Community',
    icon: icons.community,
    items: [
      { to: '/chat', label: 'Chat', icon: icons.chat },
      { to: '/messages', label: 'Messages', icon: icons.messages },
      { to: '/communities', label: 'Communities', icon: icons.community },
      { to: '/coach-library', label: 'Coach library', icon: icons.coachLibrary },
    ],
  },
];

/** Where someone running an organization can be without leaving it: the organization, and the pages that are their own. */
const ORG_PAGES = /^\/(org\/\d+|account|help|system|messages|chat)(\/|$)/;
const ORG_ICONS: Record<OrgTop, string> = {
  'org-home': icons.dashboard,
  programs: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 3M16 6h3a3 3 0 0 1-3 3M12 13v4M8.500 20h7',
  people: icons.teams,
  schedule: 'M5 6h14v14H5zM5 10h14M9 4v4M15 4v4',
  'org-messages': 'M4 10v4h3l8 4V6l-8 4zM18 9.500a3.500 3.500 0 0 1 0 5',
  registration: icons.practices,
  community: icons.community,
  settings: 'M12 15.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7ZM12 3v2.500M12 18.500V21M3 12h2.500M18.500 12H21M5.600 5.600l1.800 1.800M16.600 16.600l1.800 1.800M5.600 18.400l1.800-1.800M16.600 7.400l1.800-1.800',
};
/** The menu of an organization, for those who run it and for its plain members: each line is what it says, the section it opens, and the sections it stands for. */
interface OrgLine {
  key: string;
  label: string;
  icon: string;
  tab: string;
  tabs: string[];
  group: 'Run' | 'Talk' | 'Set up' | 'Community';
}
const ORG_GROUP: Record<OrgTop, OrgLine['group']> = { 'org-home': 'Run', programs: 'Run', people: 'Run', schedule: 'Run', registration: 'Run', 'org-messages': 'Talk', community: 'Talk', settings: 'Set up' };
const ORG_LINES: OrgLine[] = ORG_NAV.map(([id, label, under]) => ({ key: id, label, icon: ORG_ICONS[id], tab: under[0][0], tabs: under.map(([t]) => t), group: ORG_GROUP[id] }));
const ORG_MEMBER_LINES: OrgLine[] = [
  { key: 'home', label: 'Home', icon: icons.dashboard, tab: 'home', tabs: ['home', 'settings'], group: 'Community' },
  { key: 'announcements', label: 'Announcements', icon: ORG_ICONS['org-messages'], tab: 'announcements', tabs: ['announcements'], group: 'Community' },
  { key: 'library', label: 'Library', icon: icons.library, tab: 'library', tabs: ['library'], group: 'Community' },
  { key: 'discussions', label: 'Discussions', icon: icons.chat, tab: 'discussions', tabs: ['discussions'], group: 'Community' },
  { key: 'members', label: 'Members', icon: icons.teams, tab: 'members', tabs: ['members'], group: 'Community' },
];

/** The pages a plan may not include, by where they are. */
const LOCKABLE: Record<string, FeatureKey> = { '/playbook': 'playbook', '/filmroom': 'filmroom', '/stats': 'stats' };

/** Decides which world the visitor is in: first-run setup, signed out, or the app. */
export default function App() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [error, setError] = useState('');
  // Set by signing in, and cleared once a team is picked: coming back to an open session skips the question.
  const [justSignedIn, setJustSignedIn] = useState(false);
  const { pathname, search } = useLocation();
  // A page opened from another starts at its top, not as far down as the last one was left. Going back keeps the place the browser remembers.
  const arrivedBy = useNavigationType();
  useEffect(() => {
    if (arrivedBy !== 'POP') window.scrollTo(0, 0);
  }, [pathname, arrivedBy]);

  // A device that already allows notifications is put on the list of whoever is signed in on it.
  const signedInAs = auth?.user?.id;
  useEffect(() => {
    if (signedInAs) syncPush();
  }, [signedInAs]);
  const refresh = useCallback(async () => {
    try {
      const now = await api.authStatus();
      // Signed out: whatever was waiting is no longer this device's to count.
      if (!now.user) setAppBadge(0);
      setAuth(now);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    refresh();
    // Any request that comes back "not signed in" (an expired session, say) lands here.
    window.addEventListener(SIGNED_OUT_EVENT, refresh);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, refresh);
  }, [refresh]);

  if (error && !auth)
    return (
      <div className="page">
        <div className="empty">
          <h2>Dime Coach could not reach its server</h2>
          <p>{error}</p>
          <button className="btn primary" onClick={refresh}>
            Try again
          </button>
        </div>
      </div>
    );
  if (!auth) return <div className="page muted">Loading…</div>;

  let view;
  // The Terms of Service and the Privacy Policy are for anyone to read, signed in or not.
  if (/^\/terms\/?$/.test(pathname)) view = <Terms />;
  else if (/^\/privacy\/?$/.test(pathname)) view = <Terms which="privacy" />;
  // An organization's public schedule is for anyone, signed in or not.
  else if (/^\/o\/[^/]+\/?$/.test(pathname))
    view = (
      <Routes>
        <Route path="/o/:slug" element={<OrgPublic />} />
      </Routes>
    );
  // So is a season's sign-up form, for parents.
  else if (/^\/signup\/[^/]+\/?$/.test(pathname))
    view = (
      <Routes>
        <Route path="/signup/:code" element={<SignUpForm />} />
      </Routes>
    );
  // So is a practice a coach sent by link. "Sign in" there shows the sign-in page, and comes back here.
  else if (/^\/shared\/(i\/)?[^/]+\/?$/.test(pathname) && (auth.user || !search.includes('signin=1')))
    view = (
      <Routes>
        <Route path="/shared/i/:token" element={<SharedItem user={auth.user} />} />
        <Route path="/shared/:token" element={<SharedPlan user={auth.user} />} />
      </Routes>
    );
  // And a link to a video from a team's Filmroom: it is opened signed in or not, and signs the person in on the way.
  else if (/^\/watch\/[^/]+\/?$/.test(pathname) && !auth.setup_needed)
    view = (
      <Routes>
        <Route path="/watch/:token" element={<WatchLink signedInAs={auth.user} onSignedIn={refresh} onSignOut={() => api.logout().catch(() => {}).then(refresh)} />} />
      </Routes>
    );
  else if (auth.setup_needed) view = <Setup onDone={refresh} />;
  else if (!auth.user)
    view = (
      <SignedOut
        registrationOpen={auth.registration_open}
        confirmEmail={auth.registration_mode === 'verify'}
        canReset={auth.password_reset}
        onSignedIn={() => {
          setJustSignedIn(true);
          refresh();
        }}
      />
    );
  // An invitation link opened on a browser where someone is already signed in.
  else if (pathname === '/join' || pathname === '/welcome') {
    const Page = pathname === '/join' ? Join : Welcome;
    view = (
      <Page
        signedInAs={auth.user}
        onSignedIn={() => {
          setJustSignedIn(true);
          refresh();
        }}
        onSignOut={() => api.logout().catch(() => {}).then(refresh)}
      />
    );
  }
  else if (auth.user.must_change_password) view = <PasswordForm forced onDone={refresh} />;
  // Someone who follows teams as a parent, family or a friend has the teams' pages and nothing else.
  else if (auth.user.follower) view = <FamilyApp user={auth.user} onChanged={refresh} />;
  else view = <SignedIn key={auth.user.id} user={auth.user} onChanged={refresh} choosingTeam={justSignedIn} onTeamChosen={() => setJustSignedIn(false)} />;
  return (
    <>
      {view}
      {auth.user && !auth.user.must_change_password && <PresenceKeeper key={auth.user.id} />}
      {auth.user && !auth.user.must_change_password && <InstallHint />}
      {auth.user && !auth.user.must_change_password && <NotifyAsk />}
      <UploadDock />
      <DialogHost />
      <ToastHost />
    </>
  );
}

/**
 * A team's page for its parents, family and friends used to be at /family, and is now at /portal.
 * An address from before the move, in an old message, email or bookmark, is sent on to the new one.
 */
export function OldAddress() {
  const location = useLocation();
  return <Navigate to={{ pathname: location.pathname.replace(/^\/family/, '/portal'), search: location.search }} replace />;
}

function SignedIn({ user, onChanged, choosingTeam, onTeamChosen }: { user: User; onChanged: () => void; choosingTeam: boolean; onTeamChosen: () => void }) {
  const teamKey = `practiceplan.teamId.${user.id}`;
  const [data, setData] = useState<Bootstrap | null>(null);
  const [error, setError] = useState('');
  const [teamId, setTeamIdState] = useState<number>(() => Number(localStorage.getItem(teamKey)) || 0);
  const location = useLocation();
  const navigate = useNavigate();
  // Someone new gets the tour once. Finishing or skipping it is remembered with their account.
  const [touring, setTouring] = useState(!user.prefs.tour_done);
  // Whether the "which team?" screen is up. It is the first thing after signing in, and the way
  // to change teams later. The flag in the browser carries the choice across the reload that
  // leaving someone else's shared team needs.
  const [picking, setPicking] = useState(() => choosingTeam || sessionStorage.getItem(PICK_KEY) === '1');
  const donePicking = () => {
    sessionStorage.removeItem(PICK_KEY);
    setPicking(false);
    onTeamChosen();
  };
  // Whether the side menu is folded down to its icons. Everywhere but the play designer it is the
  // person's own choice, remembered on this computer. Opening the play designer folds it; leaving puts it back. A practice or game leaves it as it is.
  const navKey = `practiceplan.navFolded.${user.id}`;
  const inEditor = /^\/plays\/\d+$/.test(location.pathname);
  const [navFolded, setNavFolded] = useState(() => inEditor || localStorage.getItem(navKey) === '1');
  useEffect(() => {
    setNavFolded(inEditor || localStorage.getItem(navKey) === '1');
  }, [inEditor, navKey]);
  const foldNav = (folded: boolean) => {
    setNavFolded(folded);
    if (!inEditor) localStorage.setItem(navKey, folded ? '1' : '0');
  };
  const endTour = useCallback(() => {
    setTouring(false);
    if (!user.prefs.tour_done)
      api
        .savePrefs({ tour_done: true })
        .then(onChanged)
        .catch(() => {});
  }, [user.prefs.tour_done, onChanged]);

  // Unread messages light up Messages in the menu. The server says the moment there is something new;
  // checking when the page changes and once a minute covers a dropped connection.
  const [communityUnread, setUnread] = useState(0);
  const chatUnread = useChatUnread();
  // Whether a game is being broadcast for the team that is open, for the red dot beside Dashboard in the menu.
  const liveTeam = data ? ((data.access ? data.teams[0] : data.teams.find((t) => t.id === teamId))?.id ?? 0) : 0;
  const [liveNow, setLiveNow] = useState(false);
  useEffect(() => {
    setLiveNow(false);
    if (!liveTeam) return;
    let gone = false;
    const look = () => api.streams(liveTeam).then((l) => !gone && setLiveNow(l.can.watch && l.live.length > 0), () => {});
    look();
    // Someone going live, or stopping, shows at once.
    window.addEventListener('dime:news', look);
    const timer = window.setInterval(look, 30_000);
    return () => {
      gone = true;
      window.removeEventListener('dime:news', look);
      window.clearInterval(timer);
    };
  }, [liveTeam]);
  // The same count goes on the app's icon, where it has one. Chats are left out of it while they are not to be disturbed.
  const myStatus = useMyStatus();
  const quiet = myStatus === 'dnd';
  useAppBadge(communityUnread + (quiet || !myStatus ? 0 : chatUnread));
  const setCommunityUnread = useCallback(
    (count?: number) => {
      if (count !== undefined) return setUnread(count);
      api
        .communityNews()
        .then((n) => {
          setUnread(n.unread);
        })
        .catch(() => {});
    },
    [navigate],
  );
  useEffect(() => {
    setCommunityUnread();
    const timer = window.setInterval(() => setCommunityUnread(), 60_000);
    return () => window.clearInterval(timer);
  }, [setCommunityUnread, location.pathname]);
  useEffect(() => {
    return listenLive(() => {
      setCommunityUnread();
      // Pages that list messages read themselves again.
      window.dispatchEvent(new Event('dime:news'));
    });
  }, [setCommunityUnread, user.id]);
  // Clicking or typing counts as being active. The server is told at most once a minute,
  // and not at all while the page just sits open.
  useEffect(() => {
    let told = 0;
    const did = () => {
      if (Date.now() - told < 60_000) return;
      told = Date.now();
      api.stillHere().catch(() => {});
    };
    window.addEventListener('pointerdown', did, { passive: true });
    window.addEventListener('keydown', did, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', did);
      window.removeEventListener('keydown', did);
    };
  }, [user.id]);

  const reload = useCallback(async () => {
    try {
      setData(await api.bootstrap());
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    reload();
  }, [reload]);

  const setTeamId = useCallback(
    (id: number) => {
      localStorage.setItem(teamKey, String(id));
      setTeamIdState(id);
    },
    [teamKey],
  );

  const openTeam = useCallback(
    async (shared: boolean, id: number) => {
      if (!shared && !data?.access) return setTeamId(id);
      try {
        await api.setWorkspace(shared ? id : null);
        if (!shared && id) localStorage.setItem(teamKey, String(id));
        // A different workspace has different drills, plays and plans: start clean.
        window.location.assign('/');
      } catch (e) {
        setError((e as Error).message);
        reload();
      }
    },
    [data, setTeamId, teamKey, reload],
  );

  // The organization being run, if one is: chosen where teams are, or by opening its address. It is kept across a reload.
  const orgKey = `practiceplan.orgId.${user.id}`;
  const [orgStored, setOrgStored] = useState<number>(() => Number(localStorage.getItem(orgKey)) || 0);
  const setOrg = useCallback(
    (id: number) => {
      if (id) localStorage.setItem(orgKey, String(id));
      else localStorage.removeItem(orgKey);
      setOrgStored(id);
    },
    [orgKey],
  );
  const orgAsked = Number(location.pathname.match(/^\/org\/(\d+)/)?.[1]) || 0;
  const theOrg = data?.orgs.find((o) => o.id === (orgAsked || orgStored)) ?? null;
  // On a page that belongs to a team, the organization has been left.
  const orgPage = ORG_PAGES.test(location.pathname);
  const inOrg = !!theOrg && orgPage && !picking;
  const orgLeft = !!theOrg && !orgPage && !!data && (data.access ? data.teams.length > 0 : data.teams.some((t) => t.id === teamId));
  useEffect(() => {
    if (theOrg && orgAsked && orgAsked !== orgStored) setOrg(orgAsked);
    else if (orgLeft) setOrg(0);
  }, [theOrg, orgAsked, orgStored, orgLeft, setOrg]);
  // What the organization's page says is waiting, for the marks in its menu.
  const [orgSeen, setOrgSeen] = useState<OrgSeen | null>(null);
  useEffect(() => {
    const told = (e: Event) => setOrgSeen((e as CustomEvent<OrgSeen>).detail);
    window.addEventListener(ORG_SEEN_EVENT, told);
    return () => window.removeEventListener(ORG_SEEN_EVENT, told);
  }, []);

  const pickTeam = useCallback(() => setPicking(true), []);
  // The choosing screen always runs from your own workspace: step out of a shared team first.
  const leaving = picking && !!data?.access;
  useEffect(() => {
    if (!leaving) return;
    sessionStorage.setItem(PICK_KEY, '1');
    api
      .setWorkspace(null)
      .then(() => window.location.assign('/'))
      .catch((e) => setError((e as Error).message));
  }, [leaving]);

  const state = useMemo<AppState | null>(() => {
    if (!data) return null;
    // Inside a shared team that team is the only one. Otherwise it is the one that was chosen: never a silent fallback.
    const team = data.access ? data.teams[0] || null : data.teams.find((t) => t.id === teamId) || null;
    const sport = data.sports.find((s) => s.id === team?.sport_id) || null;
    return {
      ...data,
      user,
      team,
      sport,
      sportShown: team?.sport_label || sport?.name,
      playSport: (team?.play_sport_id && data.sports.find((s) => s.id === team.play_sport_id)) || sport,
      scoreSport: team?.score_sport || sport?.name,
      gameSport: team?.game_sport || sport?.name,
      sportTags: data.tags.filter((t) => t.sport_id === team?.sport_id),
      setTeamId,
      openTeam,
      pickTeam,
      orgMode: inOrg ? theOrg!.id : 0,
      touring,
      can: (perm) => !data.access || data.access.perms[perm],
      communityUnread,
      setCommunityUnread,
      reload,
      refreshUser: onChanged,
    };
  }, [data, user, teamId, setTeamId, openTeam, pickTeam, inOrg, theOrg, touring, reload, onChanged, communityUnread, setCommunityUnread]);
  // After switching teams to follow a message, carry on to what it pointed at.
  const teamNow = state?.team?.id;
  useEffect(() => {
    const after = teamNow ? sessionStorage.getItem(AFTER_KEY) : null;
    if (!after) return;
    sessionStorage.removeItem(AFTER_KEY);
    navigate(after, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamNow]);

  if (error && !state)
    return (
      <div className="page">
        <div className="empty">
          <h2>Could not load your workspace</h2>
          <p>{error}</p>
          <button className="btn primary" onClick={reload}>
            Try again
          </button>
        </div>
      </div>
    );
  if (!state) return <div className="page muted">Loading…</div>;

  const printing = /\/(plans|plays)\/\d+\/print/.test(location.pathname);
  // The practice and play editors want the room, so the menu folds itself away there.

  const needsTeam = !state.team;
  const signOut = async () => {
    // Anything deleted in the last few seconds goes through before the session ends.
    flushDeletes();
    await api.logout().catch(() => {});
    onChanged();
  };

  if (leaving) return <div className="page muted">Loading…</div>;
  // Choosing a team comes first: after signing in, when asked for from the menu, and whenever no team is chosen.
  // Someone with no team of their own who is on a team they follow stays there.
  // So does someone looking at their team's page as a parent would, whatever team they have open.
  const following = /^\/portal\/preview__/.test(location.pathname) || (!state.team && !picking && /^\/portal\/[^/]+/.test(location.pathname));
  if (following) return <FamilyApp user={user} onChanged={onChanged} />;
  // Someone running an organization with no team of their own open stays in it, wherever a link took them.
  if (theOrg && !picking && !orgPage && !state.team && !printing) return <Navigate to={`/org/${theOrg.id}`} replace />;
  if (!printing && (picking || (!state.team && !inOrg))) {
    const pick = (shared: boolean, id: number) => {
      setOrg(0);
      if (shared) {
        sessionStorage.removeItem(PICK_KEY);
        return openTeam(true, id);
      }
      setTeamId(id);
      donePicking();
      navigate('/');
    };
    // Where a waiting message opens from here: in the team or organization that was open, or else the first team there is.
    const canOpen = !!state.team || (!!theOrg && orgPage) || (data?.own_teams.length ?? 0) > 0;
    const openFrom = (to: string) => {
      if (!state.team && !(theOrg && orgPage) && data?.own_teams[0]) setTeamId(data.own_teams[0].id);
      donePicking();
      navigate(to);
    };
    return (
      <Ctx.Provider value={state}>
        <TeamPicker
          top={canOpen && !leaving ? <Waiting count={communityUnread + chatUnread} meId={user.id} onInbox={(key) => openFrom(key ? `/messages?open=${encodeURIComponent(key)}` : '/messages')} onChat={(id) => openFrom(`/chat/${id}`)} /> : undefined}
          name={user.name}
          current={picking && !(theOrg && orgPage) ? state.team?.id : undefined}
          onPick={pick}
          onOrg={(id) => {
            setOrg(id);
            donePicking();
            navigate(`/org/${id}`);
          }}
          onFollow={(slug) => {
            setOrg(0);
            donePicking();
            navigate(`/portal/${slug}`);
          }}
          onCreated={(t) => {
            setOrg(0);
            setTeamId(t.id);
            donePicking();
            navigate('/teams');
          }}
          onBack={picking && (state.team || (theOrg && orgPage)) ? donePicking : undefined}
          backTo={theOrg && orgPage ? theOrg.name : undefined}
          onSignOut={signOut}
        />
      </Ctx.Provider>
    );
  }

  /** Whether the coach's plan includes something. An account from before plans has everything. */
  const has = (f: FeatureKey) => user.features?.[f] !== false;
  const routes = (
    <Routes>
      <Route path="/teams" element={<Teams />} />
      <Route path="/account" element={<Account onChanged={onChanged} />} />
      <Route path="/family/*" element={<OldAddress />} />
      <Route path="/portal" element={<FamilyHome name={user.name} />} />
      <Route path="/portal/:teamId" element={<FamilyTeamPage />} />
      <Route path="/help" element={<Help />} />
      {/* The old Administration page was folded into System admin. An old link to it lands there. */}
      {user.is_system_admin && <Route path="/admin" element={<Navigate to="/system" replace />} />}
      {user.is_system_admin && <Route path="/system" element={<SystemAdmin />} />}
      {needsTeam ? (
        <Route path="*" element={<Navigate to="/teams" replace />} />
      ) : (
        <>
          <Route path="/" element={<Dashboard />} />
          <Route path="/practices" element={<Plans kind="practice" />} />
          <Route path="/homework" element={<Plans kind="homework" />} />
          <Route path="/plans/:id" element={<PlanEditor />} />
          <Route path="/plans/:id/score" element={<ScoreGame />} />
          <Route path="/stats" element={has('stats') ? <Stats /> : <Locked feature="stats" />} />

          <Route path="/go/plan/:teamId/:planId" element={<GoToPlan />} />
          <Route path="/go/board/:teamId" element={<GoToBoard />} />
          <Route path="/go/asks/:teamId" element={<GoToAsks />} />
          <Route path="/plans/:id/print" element={<PrintView />} />
          {user.can_import && <Route path="/import" element={<ImportPlans />} />}
          <Route path="/library" element={<Library />} />
          <Route path="/playbook" element={has('playbook') ? <Playbook /> : <Locked feature="playbook" />} />
          <Route path="/resources" element={<Resources />} />
          <Route path="/filmroom" element={has('filmroom') ? <Filmroom /> : <Locked feature="filmroom" />} />
          <Route path="/filmroom/video/:id" element={has('filmroom') ? <FilmEditor /> : <Locked feature="filmroom" />} />
          <Route path="/filmroom/new" element={has('filmroom') ? <FilmReel /> : <Locked feature="filmroom" />} />
          <Route path="/filmroom/reel/:id" element={has('filmroom') ? <FilmReel /> : <Locked feature="filmroom" />} />
          <Route path="/plays/:id" element={has('playbook') ? <PlayEditor /> : <Locked feature="playbook" />} />
          <Route path="/plays/:id/print" element={has('playbook') ? <PlayPrint /> : <Locked feature="playbook" />} />
          <Route path="/tags" element={<Tags />} />
          <Route path="/messages" element={<Messages />} />
          <Route path="/chat" element={<ChatPage />} />
          <Route path="/chat/:id" element={<ChatPage />} />
          {data?.coach_library !== false && <Route path="/coach-library" element={<CoachLibraryPage />} />}
          <Route path="/communities" element={<Communities />} />
          <Route path="/communities/:id" element={<CommunityPage />} />
          <Route path="/org/:id" element={<CommunityPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </>
      )}
    </Routes>
  );
  // Why there is a number on the icon and in the menu, named once in the lower right corner. Not where the
  // messages themselves are.
  const waiting = /^\/(messages|chat)\b/.test(location.pathname) ? null : (
    <Waiting count={communityUnread + chatUnread} meId={user.id} onInbox={(key) => navigate(key ? `/messages?open=${encodeURIComponent(key)}` : '/messages')} onChat={(id) => navigate(`/chat/${id}`)} />
  );
  /** What an administrator has put away for everyone is not in the menu. */
  const inMenu = (n: NavItem) => n.to !== '/coach-library' || data?.coach_library !== false;
  const navLink = (n: NavItem) => (
    <NavLink key={n.to} to={n.to} end={n.end} title={navFolded ? n.label : undefined}>
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={n.icon} />
      </svg>
      {n.label}
      {n.to === '/' && liveNow && <span className="nav-live" role="img" aria-label="Live now" title="A game is being broadcast now" />}
      {LOCKABLE[n.to] && !has(LOCKABLE[n.to]) && <LockMark />}
      {n.to === '/messages' && communityUnread > 0 && (
        <span className="nav-badge" title={`${communityUnread} unread message${communityUnread === 1 ? '' : 's'}`}>
          {communityUnread > 9 ? '9+' : communityUnread}
          <span className="sr-only"> new</span>
        </span>
      )}
      {n.to === '/chat' && <ChatTypingDots />}
      {n.to === '/chat' && chatUnread > 0 && (
        <span className={`nav-badge ${quiet ? 'steady' : ''}`} title={`${chatUnread} unread in your chats`}>
          {chatUnread > 9 ? '9+' : chatUnread}
          <span className="sr-only"> new</span>
        </span>
      )}
    </NavLink>
  );

  if (inOrg && !printing) {
    const org = theOrg!;
    const runs = org.role !== 'member';
    const home = `/org/${org.id}`;
    const onOrgPage = location.pathname === home;
    const tabNow = new URLSearchParams(location.search).get('tab') || (runs ? 'overview' : 'home');
    const seen = orgSeen?.id === org.id ? orgSeen : null;
    const lines = (runs ? ORG_LINES : ORG_MEMBER_LINES.filter((l) => l.key !== 'members' || seen?.seesMembers)).map((l) => ({
      ...l,
      active: onOrgPage && l.tabs.includes(tabNow),
      badge: l.key === 'people' ? (seen?.waiting ?? 0) : l.key === 'community' || l.key === 'library' ? (seen?.pending ?? 0) : 0,
      // What the number counts, said when it is pointed at. These are things left to do, not news, so they do not pulse.
      hint: l.key === 'people' ? 'waiting for a team' : 'shared and waiting for approval',
      steady: true,
      // Each press is told apart, so a section pressed again opens fresh.
      go: () => navigate(`${home}?tab=${l.tab}`, { state: { fresh: Date.now() } }),
    }));
    const mine = [
      { key: '/messages', label: 'Inbox', icon: icons.messages, active: location.pathname === '/messages', badge: communityUnread, hint: 'unread', steady: false, go: () => navigate('/messages') },
      { key: '/chat', label: 'Chat', icon: icons.chat, active: location.pathname.startsWith('/chat'), badge: chatUnread, hint: 'unread in your chats', steady: quiet, go: () => navigate('/chat') },
    ];
    const line = (l: (typeof mine)[number]) => (
      <a
        key={l.key}
        href={l.key.startsWith('/') ? l.key : home}
        className={l.active ? 'active' : ''}
        aria-current={l.active ? 'page' : undefined}
        title={navFolded ? l.label : undefined}
        onClick={(e) => {
          e.preventDefault();
          l.go();
        }}
      >
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={l.icon} />
        </svg>
        {l.label}
        {l.key === '/chat' && <ChatTypingDots />}
        {l.badge > 0 && (
          <span className={`nav-badge ${l.steady ? 'steady' : ''}`} title={`${l.badge} ${l.hint}`}>
            {l.badge > 9 ? '9+' : l.badge}
            <span className="sr-only"> {l.hint}</span>
          </span>
        )}
      </a>
    );
    const groups = [...new Set(lines.slice(1).map((l) => l.group))].map((title) => ({ title, items: lines.slice(1).filter((l) => l.group === title) }));
    const whereTo = (
      <>
        <strong>{org.name}</strong>
        <span className="org-now-tag">{runs ? 'Managing organization' : 'Organization'}</span>
      </>
    );
    return (
      <Ctx.Provider value={state}>
        <div className={`shell org-shell ${navFolded ? 'nav-folded' : ''}`}>
          <aside className="sidebar">
            <div className="side-top">
              <NavLink to={home} className="brand">
                <span className="brand-mark" aria-hidden="true" />
                Dime Coach
              </NavLink>
              <button type="button" className={`nav-fold ${navFolded ? 'open-it' : ''}`} onClick={() => foldNav(!navFolded)} aria-expanded={!navFolded} aria-label={navFolded ? 'Show the menu' : 'Hide the menu'} title={navFolded ? 'Show the menu' : 'Hide the menu'}>
                {navFolded ? '»' : '«'}
              </button>
            </div>
            {/* What is being run. It is an organization, and not one of its teams. */}
            <div className="team-now org-now">
              {whereTo}
              <button type="button" className="btn small" onClick={pickTeam}>
                Switch
              </button>
            </div>
            <nav className="side-nav" aria-label={org.name}>
              {line(lines[0])}
              {groups.map((g) => (
                <div className="nav-group" key={g.title} role="group" aria-label={g.title}>
                  <span className="side-label">{g.title}</span>
                  {g.items.map(line)}
                </div>
              ))}
              <div className="nav-group" role="group" aria-label="Yours">
                <span className="side-label">Yours</span>
                {mine.map(line)}
              </div>
            </nav>
            <div className="side-foot">
              <UserMenu user={user} onSignOut={signOut} />
            </div>
          </aside>
          <BottomNav
            where={location.pathname + location.search}
            home={{ key: lines[0].key, label: lines[0].label, icon: lines[0].icon, active: lines[0].active, go: lines[0].go }}
            groups={[...groups, { title: 'Yours', items: mine }].map((g) => ({
              title: g.title,
              icon: g.items[0].icon,
              items: g.items.map((l) => ({ key: l.key, label: l.label, icon: l.icon, active: l.active, go: l.go, badge: l.badge })),
            }))}
            profileActive={/^\/(account|help|system)\b/.test(location.pathname)}
            profile={(close, install) => (
              <>
                <div className="bn-team">
                  <div className="org-now">{whereTo}</div>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => {
                      close();
                      pickTeam();
                    }}
                  >
                    Switch
                  </button>
                </div>
                <div className="user-pop">
                  <UserActions user={user} onSignOut={signOut} onDone={close} onInstall={install} />
                </div>
              </>
            )}
          />
          <main className="main">
            <Feedback />
            {waiting}
            <Routes>
              <Route path="/org/:id" element={<CommunityPage />} />
              <Route path="/account" element={<Account onChanged={onChanged} />} />
              <Route path="/help" element={<Help />} />
              {user.is_system_admin && <Route path="/system" element={<SystemAdmin />} />}
              <Route path="/messages" element={<Messages />} />
              <Route path="/chat" element={<ChatPage />} />
              <Route path="/chat/:id" element={<ChatPage />} />
              <Route path="*" element={<Navigate to={home} replace />} />
            </Routes>
          </main>
        </div>
      </Ctx.Provider>
    );
  }

  return (
    <Ctx.Provider value={state}>
      {printing ? (
        routes
      ) : (
        <div className={`shell ${navFolded ? 'nav-folded' : ''}`}>
          <aside className="sidebar">
            <div className="side-top">
              <NavLink to="/" className="brand">
                <span className="brand-mark" aria-hidden="true" />
                Dime Coach
              </NavLink>
              <button type="button" className={`nav-fold ${navFolded ? 'open-it' : ''}`} onClick={() => foldNav(!navFolded)} aria-expanded={!navFolded} aria-label={navFolded ? 'Show the menu' : 'Hide the menu'} title={navFolded ? 'Show the menu' : 'Hide the menu'}>
                {navFolded ? '»' : '«'}
              </button>
            </div>
            {/* The team being worked on. Changing it means going back to the choosing screen. */}
            <div className="team-now">
              {/* The ball of the team's sport says which sport it is, in place of the word. */}
              <strong className="team-now-name" title={state.sportShown}>
                <SportIcon sport={state.sportShown} size={20} colored />
                <span>{state.team!.name}</span>
              </strong>
              {/* What this person is to the team, as an organization's menu says it is being run, and the season beside it. */}
              <span className="team-now-line">
                <span className="org-now-tag">{state.access?.system ? 'System admin' : state.access?.title || 'Coach'}</span>
                {state.team!.season && <span className="muted small">{state.team!.season}</span>}
              </span>
              <button
                type="button"
                className="btn small"
                onClick={pickTeam}
              >
                Switch team
              </button>
            </div>
            <nav className="side-nav" aria-label="Main">
              {navLink(HOME)}
              {NAV_GROUPS.map((g) => (
                <div className="nav-group" key={g.title} role="group" aria-label={g.title}>
                  <span className="side-label">{g.title}</span>
                  {g.items.filter(inMenu).map(navLink)}
                </div>
              ))}
            </nav>
            <div className="side-foot">
              <UserMenu
                user={user}
                onTour={() => setTouring(true)}
                onSignOut={signOut}
              />
            </div>
          </aside>
          {/* The same menu for a tablet or phone: a bar across the bottom. The stylesheet shows one or the other. */}
          <BottomNav
            where={location.pathname + location.search}
            hidden={/^\/(plans\/\d+\/score|filmroom\/(video|new|reel))\b/.test(location.pathname)}
            home={{ key: HOME.to, label: HOME.label, icon: HOME.icon, active: location.pathname === '/', go: () => navigate('/') }}
            groups={NAV_GROUPS.map((g) => ({
              title: g.title,
              icon: g.icon,
              active: g.also?.test(location.pathname),
              items: g.items.filter(inMenu).map((n) => ({
                key: n.to,
                label: n.label,
                icon: n.icon,
                active: location.pathname === n.to || location.pathname.startsWith(`${n.to}/`),
                go: () => navigate(n.to),
                badge: n.to === '/messages' ? communityUnread : n.to === '/chat' ? chatUnread : 0,
              })),
            }))}
            profileActive={/^\/(account|help|system|portal)\b/.test(location.pathname)}
            profile={(close, install) => (
              <>
                <div className="bn-team">
                  <div>
                    <strong className="team-now-name" title={state.sportShown}>
                      <SportIcon sport={state.sportShown} size={20} colored />
                      <span>{state.team!.name}</span>
                    </strong>
                    {state.team!.season && <span className="muted small">{state.team!.season}</span>}
                  </div>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => {
                      close();
                      pickTeam();
                    }}
                  >
                    Switch team
                  </button>
                </div>
                <div className="user-pop">
                  <UserActions user={user} onTour={() => setTouring(true)} onSignOut={signOut} onDone={close} onInstall={install} />
                </div>
              </>
            )}
          />
          {/* The sport of the team being worked on: page titles show its ball beside them. */}
          <main className="main" data-sport={state.team ? (sportKind(state.sportShown) ?? 'other') : undefined}>
            <Feedback />
            {state.access && <SharedBar />}
            {waiting}
            {routes}
          </main>
          {touring && <Tour onClose={endTour} />}
          {!state.orgMode && <QuickStart />}
        </div>
      )}
    </Ctx.Provider>
  );
}

/**
 * Opens a plan from a message. When it belongs to a team other than the one being worked on, that
 * team is opened first: the page it lands on then carries on to the plan.
 */
function GoToPlan() {
  const { teamId, planId } = useParams();
  // "?post=12" rides along, so a mention lands on the message itself.
  return <GoToTeam team={Number(teamId)} to={`/plans/${planId}${window.location.search}`} />;
}
/** The same for a team's message board, which sits with its parents and family. */
function GoToBoard() {
  const { teamId } = useParams();
  // The board is gone: an old link to something written on it opens the team's chat, where people talk now.
  return <GoToTeam team={Number(teamId)} to="/chat" />;
}
/** An invitation waiting for a coach's yes: the team's dashboard, where it is asked at the top. */
function GoToAsks() {
  const { teamId } = useParams();
  return <GoToTeam team={Number(teamId)} to="/" />;
}
function GoToTeam({ team, to }: { team: number; to: string }) {
  const app = useApp();
  const navigate = useNavigate();
  useEffect(() => {
    const shared = app.shared_teams.some((t) => t.id === team);
    if (app.team?.id === team) navigate(to, { replace: true });
    // A team that is no longer theirs to open: back to the messages.
    else if (!shared && !app.own_teams.some((t) => t.id === team)) navigate('/messages', { replace: true });
    else {
      sessionStorage.setItem(AFTER_KEY, to);
      app.openTeam(shared, team);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <div className="page muted">Opening…</div>;
}

const MENU_ICONS = {
  account: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4.5 20c.8-3.6 3.8-5.5 7.5-5.5s6.700 1.900 7.500 5.500',
  tour: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.700.400-1 .900-1 1.700M12 16.500h.01',
  signOut: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9',
  help: 'M5 4.500h9.500a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3ZM5 17a3 3 0 0 1 3-3h9.500M9 8.500h5',
  app: 'M8 3.500h8a1.500 1.500 0 0 1 1.500 1.500v14a1.500 1.500 0 0 1-1.500 1.500H8A1.500 1.500 0 0 1 6.500 19V5A1.500 1.500 0 0 1 8 3.500ZM12 8v6M9.500 11.500l2.500 2.500 2.500-2.500',
};
/** What someone can do about their own account: the lines of the list, wherever it is shown. */
export function UserActions({
  user,
  onTour,
  onSignOut,
  onPassword,
  onAccount,
  onDone,
  onInstall,
}: {
  user: User;
  /** Left out where there is no tour to take. */
  onTour?: () => void;
  onSignOut: () => void;
  /** For an account that only follows teams: it has a password to change, and no account page or help of a coach's. */
  onPassword?: () => void;
  /** For such an account on a team's page: opens its account there, with its details and its password, in place of the password alone. */
  onAccount?: () => void;
  /** One of them was chosen: whatever holds the list shuts. */
  onDone: () => void;
  /** Opens the steps for getting the app. Whatever holds the list draws them, since the list itself is gone by then. */
  onInstall: () => void;
}) {
  const navigate = useNavigate();
  const item = (label: string, icon: string, run: () => void) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        onDone();
        run();
      }}
    >
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={icon} />
      </svg>
      {label}
    </button>
  );
  return (
    <>
      <span className="user-pop-email">{user.email}</span>
      <StatusPicker />
      {onPassword ? item(onAccount ? 'Account' : 'Change password', MENU_ICONS.account, onAccount ?? onPassword) : item('Account', MENU_ICONS.account, () => navigate('/account'))}
      {!onPassword && user.is_system_admin && item('System admin', icons.system, () => navigate('/system'))}
      {!onPassword && item('Help', MENU_ICONS.help, () => navigate('/help'))}
      {onTour && item('Take the tour', MENU_ICONS.tour, onTour)}
      {!isInstalled() && item('Get the app', MENU_ICONS.app, onInstall)}
      <div className="user-pop-row">
        <span>Appearance</span>
        <ThemeToggle />
      </div>
      <div className="user-pop-end">{item('Sign out', MENU_ICONS.signOut, onSignOut)}</div>
    </>
  );
}

/**
 * The person signed in, at the foot of the menu. Pressing it opens a list above it with their
 * account, the tour, the color theme and signing out.
 */
export function UserMenu({
  user,
  onTour,
  onSignOut,
  onPassword,
  onAccount,
}: {
  user: User;
  onTour?: () => void;
  onSignOut: () => void;
  onPassword?: () => void;
  onAccount?: () => void;
}) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [installing, setInstalling] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (e.type === 'keydown' ? (e as KeyboardEvent).key === 'Escape' : !root.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', away);
    return () => {
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', away);
    };
  }, [open]);
  return (
    <div className="user-menu" ref={root}>
      {/* Drawn at the top of the page, not in here, so the menu's own edges never cut the dialog off. */}
      {installing && createPortal(<InstallDialog onClose={() => setInstalling(false)} />, document.body)}
      {open && (
        <div className="user-pop" role="menu" aria-label="Your account">
          <UserActions user={user} onTour={onTour} onSignOut={onSignOut} onPassword={onPassword} onAccount={onAccount} onDone={() => setOpen(false)} onInstall={() => setInstalling(true)} />
        </div>
      )}
      <button type="button" className="user-chip" aria-haspopup="menu" aria-expanded={open} title={user.name} onClick={() => setOpen(!open)}>
        <span className="st-face">
          <span className="user-avatar" aria-hidden="true">
            {(user.name.trim()[0] || '?').toUpperCase()}
          </span>
          <MyDot id={user.id} />
        </span>
        <span className="user-chip-name">{user.name}</span>
        <svg className="user-chip-caret" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 9.500l6 6 6-6" />
        </svg>
      </button>
    </div>
  );
}

/** Which permission each part of the app needs before anything on it can be changed. */
const PAGE_PERMS: [RegExp, TeamPerm, string][] = [
  [/^\/(practices|homework|plans|import)\b/, 'plans', 'practices and homework'],
  [/^\/(library|tags)\b/, 'drills', 'drills and categories'],
  [/^\/(playbook|plays)\b/, 'plays', 'the playbook'],
  [/^\/resources\b/, 'resources', 'resources'],
];

/** Shown across the top while working in a team someone else owns. */
function SharedBar() {
  const app = useApp();
  const { pathname } = useLocation();
  const access = app.access!;
  const page = PAGE_PERMS.find(([re]) => re.test(pathname));
  const viewOnly = page && !app.can(page[1]);
  return (
    <div className={`shared-bar ${access.system ? 'system' : viewOnly ? 'view-only' : ''}`} role="status">
      <span>
        {access.system ? (
          <>
            You are looking at <strong>{app.team?.name}</strong>, {access.owner_name}'s team, as the system administrator
          </>
        ) : access.org ? (
          <>
            <strong>{app.team?.name}</strong> is a team of {access.org.name}
            {access.title ? ` · you are here as ${access.title.toLowerCase()}` : ''}
            {access.org.lapsed && (
              <>
                {' '}
                · <strong>Read only:</strong> the organization's plan has ended.
              </>
            )}
          </>
        ) : (
          <>
            <strong>{app.team?.name}</strong> is shared with you by {access.owner_name}
            {access.title ? ` · ${access.title}` : ''}
          </>
        )}
        {viewOnly && (
          <>
            {' '}
            · <strong>View only:</strong> you can look at {page[2]} here, but changes will not be saved.
          </>
        )}
      </span>
      <button className="btn small" onClick={app.pickTeam}>
        Switch team
      </button>
    </div>
  );
}

function Account({ onChanged }: { onChanged: () => void }) {
  const { user, team } = useApp();
  const navigate = useNavigate();
  const quickShown = !!team && !user.prefs.quick_off && user.prefs.quick?.[String(team.id)] !== undefined;
  const showQuick = () =>
    team &&
    api
      .savePrefs({ quick_off: false, quick: { [String(team.id)]: user.prefs.quick?.[String(team.id)] ?? [] } })
      .then(() => (onChanged(), navigate('/', { state: { quick: 'open' } })))
      .catch(() => {});
  const [name, setName] = useState(user.name);
  const [parts, setParts] = useState<NameParts | undefined>(undefined);
  const [state, setState] = useState<{ busy?: boolean; error?: string; saved?: boolean }>({});
  // Everything this person is: a coach of one team can be a parent on another.
  const [roles, setRoles] = useState<AccountRole[] | null>(null);
  useEffect(() => {
    api.myRoles().then(setRoles, () => setRoles([]));
  }, [user.id]);
  useEffect(() => setName(user.name), [user.name]);
  const saveName = async (e: React.FormEvent) => {
    e.preventDefault();
    setState({ busy: true });
    try {
      await api.setName(name, parts);
      setState({ saved: true });
      onChanged();
    } catch (err) {
      setState({ error: (err as Error).message });
    }
  };
  return (
    <div className="page editor">
      <div className="page-head">
        <div>
          <h1>Your account</h1>
          <p className="muted">
            {user.name} · {user.email}
          </p>
        </div>
      </div>
      <div className="account-grid">
        <div className="account-col">
          <div className="card account-card">
            <h2>What this account is</h2>
            {!roles ? (
              <p className="muted small">Loading…</p>
            ) : roles.length === 0 ? (
              <p className="muted small">A coach's account, with no team yet.</p>
            ) : (
              <ul className="account-roles">
                {roles.map((r, i) => (
                  <li key={i}>
                    <strong>{r.role}</strong>
                    {r.where && <span>{r.where}</span>}
                  </li>
                ))}
              </ul>
            )}
            <p className="muted small">Each team you coach, and each team you are on as a parent, family, a friend or a guest.</p>
          </div>
          <div className="card account-card">
            <h2>Your name</h2>
            <form className="fields stack" onSubmit={saveName}>
              <NameFields
                name={name}
                parts={{ first: user.first_name || splitName(user.name).first, last: user.first_name || user.last_name ? user.last_name : splitName(user.name).last }}
                onChange={(n, p) => {
                  setName(n);
                  setParts(p);
                  setState({});
                }}
              />
              <p className="muted small">This is the name other coaches see on your posts, shared teams and messages.</p>
              {state.error && <p className="error">{state.error}</p>}
              <Done text={state.saved ? 'Name saved.' : ''} clear={() => setState({})} />
              <button className="btn primary" type="submit" disabled={state.busy || !name.trim() || name.trim() === user.name}>
                {state.busy ? 'Saving…' : 'Save name'}
              </button>
            </form>
          </div>
          <div className="card account-card">
            <h2>Change password</h2>
            <PasswordForm onDone={onChanged} />
          </div>
        </div>
        <div className="account-col">
          {!user.follower && (
            <div className="card account-card">
              <h2>Subscription</h2>
              <MySubscription />
            </div>
          )}
          <div className="card account-card">
            <h2>Messages</h2>
            <MessageSettings user={user} onChanged={onChanged} />
          </div>
          {team && !user.follower && (
            <div className="card account-card">
              <h2>Team setup checklist</h2>
              <p className="muted small">{quickShown ? `The checklist is showing for ${team.name}, on the right edge of each page.` : `The step-by-step checklist for getting a team ready. It is not showing for ${team.name}.`}</p>
              <button type="button" className="btn" onClick={showQuick}>
                {quickShown ? 'Open the checklist' : 'Show the checklist again'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
