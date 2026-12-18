import type { GameEvent, ScoreState, ScoringConfig, Scoresheet } from './scoring';
import type { GameShots } from './shots';
import type { Drill, FileChoice, FileEvent, ImportDraft, InviteInfo, Item, Plan, PlanKind, PlanSummary, Play, Player, Resource, ScheduleEvent, SharedTeam, Sport, StaffMember, Tag, Team, TeamAccess, TeamInvite, TeamPerms } from './types';

/** Fired when the server says the session is gone, so the app can show the sign-in screen. */
export const SIGNED_OUT_EVENT = 'practiceplan:signed-out';

/** Whether a coach is looking at a team's page as a parent would. */
let previewing = false;
/** While a coach looks at a team's page as a parent would, nothing is sent that would change anything. */
export const setPreviewing = (on: boolean) => {
  previewing = on;
};
/** Where "Preview portal" takes someone who runs a team: the team's page as one kind of follower finds it. */
export const previewPath = (teamId: number, kind: FamilyKind = 'parent') => `/portal/preview__${kind}__${teamId}`;
/** Where "Exit preview" goes back to. */
export const PREVIEW_FROM_KEY = 'pp.previewFrom';

// How many times anything has been sent to be kept. A page that made something new, and may take it
// back if it was left untouched, checks that nothing was written since.
let writes = 0;
export const writesSoFar = () => writes;
/** Told of every change that was saved: how it was sent, and where to. The team setup checklist ticks itself from these. */
const writeHeard = new Set<(method: string, url: string) => void>();
export function onWrite(fn: (method: string, url: string) => void) {
  writeHeard.add(fn);
  return () => void writeHeard.delete(fn);
}
async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  if (previewing && method !== 'GET' && url !== '/auth/logout') throw new Error('This is a preview. Nothing you do here is saved.');
  // Saying that someone is here is not a change to anything.
  if (method !== 'GET' && !url.startsWith('/live/') && !url.startsWith('/presence')) writes++;
  const res = await fetch('/api' + url, {
    method,
    // A delete still on its way when the tab closes is allowed to finish.
    keepalive: method === 'DELETE',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/auth/')) window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
    let msg = `Request failed (${res.status})`;
    try {
      msg = (await res.json()).error || msg;
    } catch {
      /* keep the generic message */
    }
    // What the server answered goes with it, for a caller that must tell "no" from "could not be reached".
    throw Object.assign(new Error(msg), { status: res.status });
  }
  if (method !== 'GET')
    for (const fn of writeHeard) {
      try {
        fn(method, url.split('?')[0]);
      } catch {
        // A listener's trouble is not the caller's.
      }
    }
  return res.json();
}

/**
 * The line the server holds open to say "look again". It is let go when the page is put away and
 * taken up again if the page comes back, because a browser keeps a page it has left for the Back
 * button, and each one kept would hold a connection the next page needs.
 */
type LiveEvent = 'news' | 'chat' | 'typing' | 'presence';
const LIVE_EVENTS: LiveEvent[] = ['news', 'chat', 'typing', 'presence'];
// One line for the whole page, however many parts of it are listening: a browser allows a site
// only a handful of connections at once, and each line kept open is one fewer for everything else.
const liveHeard = new Set<{ event: LiveEvent; heard: (data: unknown) => void }>();
let liveLine: EventSource | null = null;
function liveOpen() {
  if (liveLine || liveHeard.size === 0) return;
  liveLine = new EventSource('/api/live');
  for (const event of LIVE_EVENTS)
    liveLine.addEventListener(event, (e) => {
      let data: unknown = {};
      try {
        data = JSON.parse((e as MessageEvent).data || '{}');
      } catch {
        /* nothing came with it */
      }
      for (const h of [...liveHeard]) if (h.event === event) h.heard(data);
    });
}
function liveClose() {
  liveLine?.close();
  liveLine = null;
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', liveClose);
  window.addEventListener('pageshow', (e) => e.persisted && liveOpen());
}
/** Hears one kind of thing the server says as it happens. Returns what stops the listening. */
export function onLive<T = unknown>(event: LiveEvent, heard: (data: T) => void): () => void {
  const h = { event, heard: heard as (data: unknown) => void };
  liveHeard.add(h);
  liveOpen();
  return () => {
    liveHeard.delete(h);
    if (liveHeard.size === 0) liveClose();
  };
}
export const listenLive = (onNews: () => void): (() => void) => onLive('news', onNews);

let keySeq = 0;
export const newKey = () => `k${Date.now().toString(36)}-${keySeq++}`;
const withKeys = (p: Plan): Plan => ({ ...p, items: (p.items || []).map((it) => ({ ...it, images: it.images || [], play_ids: it.play_ids || [], links: it.links || [], videos: it.videos || [], key: newKey() })) });

/** The time zone this browser is in, such as "America/Chicago". The team calendar's times are turned into it. */
const timeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    return '';
  }
};
export interface Bootstrap {
  sports: Sport[];
  /** Teams in the workspace being worked in. Inside a shared team, just that team. */
  teams: Team[];
  tags: Tag[];
  /** The signed-in person's own teams, wherever they are working right now. */
  own_teams: (Pick<Team, 'id' | 'name' | 'season'> & { sport: string })[];
  /** How many teams this person follows as a parent, family or a friend. */
  following: number;
  /** The organizations this person belongs to. Anyone but a plain member helps run it. */
  orgs: { id: number; name: string; role: 'creator' | 'admin' | 'member' }[];
  shared_teams: SharedTeam[];
  /** Null in your own workspace. */
  access: TeamAccess | null;
  /** On when an administrator has turned on keyboard accessibility: buttons appear for things otherwise done by dragging. */
  keyboard_access: boolean;
  /** Whether this person may bring a play in from another play designer's PDF. */
  play_import: boolean;
  /** Whether the coach library is in the menu. An administrator can put it away for everyone. */
  coach_library: boolean;
}

/** Whether the Claude Code program is installed on this computer for automatic plan import. */
export interface AiStatus {
  available: boolean;
  version: string;
}
/** An uploaded file as base64, or pasted text. */
export type ImportSource = { name: string; media_type: string; data: string } | { text: string };

export interface User {
  id: number;
  email: string;
  /** The whole name, as shown everywhere. */
  name: string;
  first_name: string;
  last_name: string;
  /** Administrator of the whole system. */
  is_admin: boolean;
  /** Plan import, granted per user by the administrator. */
  can_import: boolean;
  /** The one account that runs the whole system: other people's accounts and their upload space. */
  is_system_admin: boolean;
  /** The one account that is always a system administrator, and gave the others theirs. */
  is_system_owner?: boolean;
  /** Has Dime Coach in their own right, as set by the system administrator. It is also what lets an account that only follows teams start a team of its own. */
  paid: boolean;
  /** The last day of the period the account is paid for, as YYYY-MM-DD, or '' when it is not paid. */
  paid_until: string;
  /** The plan chosen for them, or null for none: a paid coach with none has everything. */
  plan: { id: number; name: string } | null;
  /** What they may use, from being paid and from the organizations they coach for. */
  features: Record<FeatureKey, boolean>;
  must_change_password: boolean;
  /** An account that follows teams as a parent, family or a friend, and coaches nothing. */
  follower: boolean;
  /** Personal display preferences, saved with the account. */
  prefs: { /** The team setup checklist was taken away for good. */ quick_off?: boolean; /** For each team the checklist is up for, by its id, what has been ticked. */ quick?: Record<string, string[]>; heat_color?: string; /** True once the welcome tour has been finished or skipped. */ tour_done?: boolean; /** True once the introduction to drawing plays has been seen. */ play_intro_done?: boolean; /** No email when someone names them with "@". */ mention_email_off?: boolean; /** No email when someone sends them a message. */ message_email_off?: boolean; /** Not offered as someone to write a message to. */ hide_in_to?: boolean };
}
/** An account's subscription: whether it is paid, from when until when, and everything that has happened to it, newest first. */
export interface Subscription {
  paid: boolean;
  since: string;
  until: string;
  plan: { id: number; name: string } | null;
  history: { id: number; kind: 'started' | 'renewed' | 'plan' | 'ended' | 'payment'; plan: string; starts_on: string; ends_on: string; amount_cents: number; method: string; note: string; by: string; at: string }[];
}
/** Everything a tier can include. */
export type FeatureKey = 'broadcast' | 'save_video' | 'filmroom' | 'playbook' | 'stats' | 'stat_import' | 'shot_chart';
/** A tier: what coaches on it may use. Given to an organization, or chosen as one paid coach's plan. */
export interface Tier {
  id: number;
  name: string;
  features: Record<FeatureKey, boolean>;
  /** How many organizations are on it, and how many coaches have it as their own plan. */
  orgs: number;
  coaches: number;
}
export interface TierList {
  features: { key: FeatureKey; label: string; about: string }[];
  tiers: Tier[];
}
export interface AuthStatus {
  /** True on a fresh install with no accounts yet. */
  setup_needed: boolean;
  registration_open: boolean;
  /** 'open' lets people straight in. 'verify' sends a confirmation link first. */
  registration_mode: 'closed' | 'open' | 'verify';
  /** Whether a forgotten password can be replaced through a link sent by email. */
  password_reset: boolean;
  user: User | null;
}
export interface AdminUser extends User {
  /** 'invited': asked in by the administrator, and has not chosen a password yet. 'pending': signed up, email not confirmed. */
  status: 'invited' | 'pending' | 'active' | 'disabled';
  created_at: string;
  last_login_at: string | null;
  /** When their invitation was last emailed, for someone still 'invited'. */
  invited_at: string | null;
  teams: number;
}
/** One part a person has, and where: a coach or a parent of a team, an admin of an organization. `where` is empty for the system administrator. */
export interface AccountRole {
  kind: 'system' | 'coach' | 'admin' | 'follow';
  role: string;
  where: string;
}
/** A person as the system administrator sees them, with their upload space. */
export interface SystemUser extends AdminUser {
  used_bytes: number;
  files: number;
  /** Their own cap in MB, or null when the default applies. */
  upload_cap_mb: number | null;
  /** The cap in force for them, in MB. */
  cap_mb: number;
  /** How many times they have signed in, and the seconds they have spent using the app. */
  /** Signed in and did something in the last five minutes, signed in but idle, or not signed in. */
  presence: 'active' | 'inactive' | 'out';
  /** The teams they are on as a parent, family or a friend. */
  /** Everything this person is, each with where: "Coach" of one team, "Parent" on another. */
  roles: AccountRole[];
  follows: { team: string; kind: FamilyKind }[];
  sign_ins: number;
  active_seconds: number;
  /** The last time their open page was in touch, or null if never. */
  last_seen_at: string | null;
  /** The last time they clicked, typed or saved, or null if never. */
  last_active_at: string | null;
}
/** One sign-in: when it began, when the person was last seen in it, and how it ended. */
export interface SignIn {
  id: number;
  started_at: string;
  last_seen_at: string;
  ended_at: string | null;
  active_seconds: number;
  ip: string;
  device: string;
  state: 'open' | 'signed_out' | 'expired';
}
export interface UserActivity {
  user: SystemUser;
  /** Teams they own or help with. `role` is "Owner" or their title on the team. */
  teams: { id: number; name: string; season: string; sport: string; role: string }[];
  logins: SignIn[];
  /** What they have made, changed, shared or deleted lately, newest first. */
  recent: { id: number; text: string; at: string }[];
  sign_ins: number;
  active_seconds: number;
  longest_seconds: number;
  sign_ins_30d: number;
  days_active_30d: number;
  built: { teams: number; practices: number; homework: number; drills: number; plays: number; communities: number; shared_teams: number; last_plan_edit: string | null };
}
/** What deleting an account would remove. */
export interface AccountDeletion {
  teams: number;
  plans: number;
  drills: number;
  plays: number;
  files: number;
  helpers: number;
  kept_teams: string[];
  communities_passed_on: string[];
  communities_deleted: string[];
}
export interface SystemState {
  default_cap_mb: number;
  max_cap_mb: number;
  total_bytes: number;
  /** The disk the data is on: its size, what is left, and how much is this site's own. Null when the host will not say. `own_disk` is false when the data shares the program's disk, null when that cannot be told. */
  disk: { total_bytes: number; free_bytes: number; site_bytes: number; own_disk: boolean | null } | null;
  /** What is kept in R2, as the site's own records have it: uploaded pictures and videos, and game video. `configured` is whether R2 is set up on this server. */
  r2?: { configured: boolean; uploads: { files: number; bytes: number }; video: { files: number; bytes: number } };
  users: SystemUser[];
  /** Parents, family and friends on a team's list who have not made an account yet. */
  family_waiting: { id: number; name: string; email: string; kind: FamilyKind; team: string; invited_at: string | null; created_at: string }[];
  online_now: number;
  sign_ins_7d: number;
  active_people_7d: number;
  new_accounts_30d: number;
}
export interface StorageSpace {
  used_bytes: number;
  files: number;
  /** Of what is used: uploaded pictures and videos, and saved game video. */
  upload_bytes?: number;
  video_bytes?: number;
  cap_bytes: number;
  left_bytes: number;
}
export type ShareKind = 'drill' | 'play' | 'plan';
/**
 * One line on the Messages page: an invitation, a message or a shared thing in one of the caller's
 * communities, or a "notice", which is a message from the app itself (added to a team, and so on).
 */
export interface CommunityNewsItem {
  key: string;
  kind: 'invite' | 'post' | 'share' | 'notice' | 'direct' | 'sent';
  /** Notices only: its id, its headline, and where clicking it goes ('' for nowhere). A message from a person has an id and a subject too. */
  id?: number;
  title?: string;
  link?: string;
  /** A message from a person ('direct'), or one of the caller's own ('sent'): who wrote it, all of its words, and the names it went to. */
  by_id?: number;
  body?: string;
  to?: string[];
  /** The same people with their ids, for answering all of them. */
  to_people?: { id: number; name: string }[];
  /** An announcement from a team's coaches, marked as team news in the list. */
  team_news?: boolean;
  /** The pictures sent with that announcement, and the post they are fetched by. */
  post_id?: number;
  images?: number[];
  /** A team announcement: the emoji put on it. */
  reactions?: PostReaction[];
  /** A community's post or share: its number, so a link can open the very thing. */
  ref_id?: number;
  share_kind?: ShareKind;
  community_id: number;
  community: string;
  /** When it happened, as the database writes it: "2026-11-12 19:04:11", in UTC. */
  at: string;
  by: string;
  /** The message itself, or the name of what was shared. */
  text: string;
  unread: boolean;
}
/** Uploaded files, counted by where they are kept. */
export interface UploadStorage {
  /** Whether R2 is set up on this server. */
  r2: boolean;
  disk: { files: number; bytes: number };
  both: { files: number; bytes: number };
  bucket: { files: number; bytes: number };
}
/** Someone a message can be written to: a name and how they are known in the group, never an address. */
export interface ToPerson {
  id: number;
  name: string;
  role: string;
}
/** The people of one team, community or organization the caller can write to. Teams come first. */
export interface ToGroup {
  key: string;
  tier: 'team' | 'community';
  label: string;
  sub: string;
  people: ToPerson[];
}
/** One line of a chat: something a person said, or a note of what happened in it. */
export interface ChatLine {
  id: number;
  chat_id: number;
  user_id: number | null;
  by: string;
  kind: 'text' | 'note';
  body: string;
  at: string;
  /** The emoji people put on it, each with who did. */
  reactions: { emoji: string; users: { id: number; name: string }[] }[];
}
/** A chat as the list shows it. A team has one of its own; the rest are started by people. */
export interface ChatRoom {
  id: number;
  kind: 'team' | 'group';
  team_id: number | null;
  /** A team's name, or the name a group was given. '' for a group known by who is in it. */
  name: string;
  /** A team's chat: whether its parents, family and friends are in it. */
  families: boolean;
  members: ToPerson[];
  /** Whether the caller may take out other people's lines and change who is in it. */
  can_run: boolean;
  muted: boolean;
  last: ChatLine | null;
  unread: number;
}
/** How a person chose to show to others. 'dnd' also turns their chat notifications off. */
export type MyStatus = 'online' | 'away' | 'dnd' | 'invisible';
/** How a person shows to others. Someone invisible shows as offline. */
export type ShownStatus = 'online' | 'away' | 'dnd' | 'offline';
export interface ChatList {
  /** The person asked not to be disturbed: nothing about chats is announced to them. */
  quiet: boolean;
  chats: ChatRoom[];
  unread: number;
}
export interface CommunityNews {
  unread: number;
  items: CommunityNewsItem[];
}
export interface Community {
  id: number;
  name: string;
  description: string;
  /** What members may share, each turned on separately by the community's admins. */
  share_drills: boolean;
  share_plays: boolean;
  share_plans: boolean;
  require_approval: boolean;
  /** Whether ordinary members may see who else is in it. Those who run it always can. */
  show_members: boolean;
  /** The caller's place in it. */
  role: 'creator' | 'admin' | 'member';
  status: 'active' | 'invited';
  /** A small picture, as a data URL, or empty. */
  image: string;
  /** What the caller may do here beyond taking part. The creator may do all of it. */
  can: CommunityPowers;
  members: number;
  created_by_name: string;
  /** A plain community of coaches is a "group". An "organization" also runs leagues, teams and schedules. */
  plan: 'group' | 'organization';
  /** Null for a group. */
  org: OrgSummary | null;
}
/** Where an organization stands on its plan, and how it presents itself. */
export interface OrgSummary {
  /** Whether Programs shows how far each season, sport and division has got, by its games played. */
  season_progress: boolean;
  /** How much families can do across all its teams, or '' where it has not said. */
  portal_level: '' | 'messages' | 'view' | 'interactive';
  /** The tier it is on, or null for none, which holds nothing back. And everything a tier can include, with whether this organization's coaches have it. */
  tier: { id: number; name: string } | null;
  features: { key: FeatureKey; label: string; on: boolean }[];
  /** How many coaches and assistants it may have, and how many of those places are taken. */
  seats: number;
  seats_used: number;
  /** The last day of the plan as YYYY-MM-DD, or '' when it has no end. */
  expires: string;
  /** The plan has ended: everything can be read, nothing on the organization's side can be changed. */
  lapsed: boolean;
  brand_color: string;
  public_on: boolean;
  public_slug: string;
  /** 'sport' keeps each coach to the drills, plays and practices of the sports they coach. 'all' shows everything to everyone. */
  library_scope: 'all' | 'sport';
}
export interface OrgCoach {
  user_id: number;
  name: string;
  title: string;
  head: boolean;
}
export interface OrgTeam {
  id: number;
  name: string;
  league_id: number | null;
  sport: string;
  players: number;
  /** Its color as '#rrggbb', or '' for none. And its level (A, B, Rec) where the organization has them. */
  color: string;
  level: string;
  /** Its coach has a practice planned for this week, Monday to Sunday. */
  plan_week: boolean;
  coaches: OrgCoach[];
  /** The caller coaches it. */
  mine: boolean;
  can_open: boolean;
}
export interface OrgCheck {
  requirement_id: number;
  done_on: string;
  expires_on: string;
  note: string;
  state: 'ok' | 'due' | 'expired' | 'missing';
}
export interface OrgPerson {
  id: number;
  name: string;
  email?: string;
  role: 'creator' | 'admin' | 'member';
  /** Holds a coach seat. */
  coach: boolean;
  /** Coaches on an account of their own, which uses none of the organization's seats. */
  own: boolean;
  last_active_at?: string | null;
  teams: { id: number; name: string; title: string }[];
  compliance: OrgCheck[];
}
export interface OrgInvite {
  id: number;
  email: string;
  name: string;
  coach: boolean;
  team: string;
  title: string;
  invited_by: string;
  invited_at: string;
  expired: boolean;
}
export interface OrgLeague {
  id: number;
  season_id: number;
  name: string;
  sport: string;
  age_group: string;
  /** Who it is for, or '' where nobody has said. */
  gender: LeagueGender;
  /** How its players are grouped, where it was set up that way. */
  group_kind: '' | 'grade' | 'age' | 'custom';
  /** A level within the grade or age: A, B, Rec. '' for none. */
  level: string;
  /** How many players it has room for. 0 for no limit. */
  capacity: number;
  /** Whether standings are kept for it. */
  standings: boolean;
  /** Its teams have been published to coaches. Until then, who is on which team is a draft. */
  published: boolean;
  /** Whether the coaches of its teams may submit scores. */
  coach_scores: boolean;
}
/** A division to be made with a new program. */
export interface ProgramDivision {
  name: string;
  gender: LeagueGender;
  age_group: string;
  level: string;
  /** How many empty teams to make in it. */
  teams: number;
  capacity: number;
}
export type LeagueGender = '' | 'boys' | 'girls' | 'coed';
export const GENDER_WORD: Record<LeagueGender, string> = { '': '', boys: 'Boys', girls: 'Girls', coed: 'Co-ed' };
/** Everything about an organization the caller may see. People, invitations and requirements are empty for those who do not manage them. */
/** A sport a season plays. Its divisions go inside it. */
export interface OrgSport {
  id: number;
  season_id: number;
  name: string;
  /** A sport in a season is a program. When it runs, as YYYY-MM-DD or '', and where it stands. */
  starts_on: string;
  ends_on: string;
  status: 'setup' | 'active' | 'archived';
  /** Its sign-up form. `on` is the switch; `open` is whether a family opening the link today can sign up. `closes_on` is the last day, or ''. */
  registration: { on: boolean; open: boolean; code: string; closes_on: string; form: RegistrationForm; /** Whether one has been set up, so it is listed under Registration. */ made: boolean; /** Players with a place, and players waiting for one. */ signups: number; waitlist: number };
}
export type FormQuestionState = 'off' | 'optional' | 'required';
/** What a program's sign-up form asks: the questions there are to turn on, each in a state, and up to eight of the organization's own. */
export interface RegistrationForm {
  questions: Record<string, FormQuestionState>;
  waiver_text: string;
  custom: { id: string; label: string; kind: 'text' | 'yesno' | 'choice'; choices: string[]; required: boolean }[];
}
export interface Org {
  plan: 'organization';
  org: OrgSummary;
  can: CommunityPowers;
  seasons: { id: number; name: string; archived: boolean }[];
  sports: OrgSport[];
  leagues: OrgLeague[];
  teams: OrgTeam[];
  /** The questions a sign-up form can ask, with the states each can be in; and the uniform sizes offered. */
  form_questions: { key: string; label: string; about: string; states: FormQuestionState[] }[];
  uniform_sizes: string[];
  /** The colors empty teams are named after, in the order they are handed out. */
  team_colors: { name: string; color: string }[];
  venues: { id: number; name: string; address: string; /** When it is the organization's to use: a day of the week (0 is Sunday), from a time to a time. */ slots: { id: number; day: number; start_time: string; end_time: string }[] }[];
  requirements: { id: number; name: string }[];
  people: OrgPerson[];
  invites: OrgInvite[];
  /** Who looks after one program or one division, for those who run the organization; and the roles there are to give. */
  roles: { id: number; user_id: number; name: string; role: string; label: string; scope: 'program' | 'division'; scope_id: number; place: string }[];
  role_kinds: { key: string; label: string; scope: 'program' | 'division' }[];
  /** The parts of the tree this person looks after without being an admin. */
  my_roles: { role: string; scope: 'program' | 'division'; scope_id: number }[];
  /** Players signed up for a season still running who are not on a team yet. */
  waiting: number;
}
/** A player on a season's list, on a team or waiting for one. */
export interface OrgSignup {
  id: number;
  league_id: number | null;
  name: string;
  grade: string;
  team_id: number | null;
  /** How they got on their team: put there by a manager, or dealt out automatically. */
  placed: '' | 'manual' | 'auto';
  /** Whether a parent sent the form, a manager typed them in, or they came in a spreadsheet. */
  source: 'form' | 'admin' | 'upload';
  /** What the family owes, kept by hand. */
  fee: 'unpaid' | 'paid' | 'waived';
  /** 1 to 5, for balancing teams, or null for none. */
  rating: number | null;
  /** What was asked for: a teammate, a coach, a team. */
  requests: string;
  /** Signed up after their division was full: waiting for a manager to make room. */
  waitlist: boolean;
  /** What the family answered that has no field of its own. Empty for those who may not see contact details. */
  answers: { school?: string; uniform_size?: string; volunteer?: boolean; waiver_at?: string; custom?: { id: string; label: string; answer: string }[] };
  created_at: string;
  parent_name: string;
  parent_email: string;
  parent_phone: string;
  /** A second parent or guardian, where one was given. */
  parent2_name: string;
  parent2_email: string;
  parent2_phone: string;
  notes: string;
}
/** What dealing a division's waiting players out would do, team by team. */
export interface SeedPlan {
  teams: { id: number; name: string; before: number; kept: number; after: number; /** The average rating of its players afterwards. */ rating: number }[];
  pool: number;
  placed: number;
  waiting: number;
  teams_short: number;
}
export interface OrgSignups {
  season: { id: number; name: string; open: boolean; code: string };
  /** Whether the caller may see parents' contact details and notes. */
  contacts: boolean;
  /** For each team, how many players its coach added to the roster themselves. */
  others: Record<number, number>;
  signups: OrgSignup[];
  org: Org;
  plan?: SeedPlan;
  /** After an upload: what was added, and the rows held back. */
  imported?: ImportResult;
  /** After publishing a division's teams, or asking its families in. */
  published?: { now: boolean; players: number; teams: number; invites: number; /** Whether this site can send email at all. */ mail: boolean };
}
/** Who a message is for: a place in the tree, who there, and optionally a group within that. */
export interface MessageAudience {
  roles: 'guardians' | 'coaches' | 'both';
  season_id: number;
  sport_ids: number[];
  league_ids: number[];
  team_ids: number[];
  /** Players picked by hand. */
  signup_ids: number[];
  group: '' | 'unpaid' | 'head_coaches' | 'volunteers';
}
export interface OrgMessage {
  id: number;
  subject: string;
  body: string;
  by: string;
  /** Who it is for, in words. */
  to: string;
  status: 'scheduled' | 'sent';
  send_at: string;
  sent_at: string;
  recipients: number;
  emailed: number;
  /** How many have it in the app, and how many of those have read it. */
  in_app: number;
  read: number;
}
export interface OrgMessageList {
  /** Whether this site can send email. */
  mail: boolean;
  fields: { key: string; label: string }[];
  templates: { key: string; label: string; subject: string; body: string }[];
  messages: OrgMessage[];
  sent?: { id: number; count: number; scheduled: string };
  test?: { emailed: boolean };
}
/** A row of a spreadsheet as it is sent to be added. */
export type ImportRowSent = { name: string; grade: string; division: string; parent_name: string; parent_email: string; parent_phone: string; parent2_name: string; parent2_email: string; parent2_phone: string; rating: string; fee: string; requests: string; notes: string };
export interface ImportResult {
  added: number;
  /** Rows with no name, addresses that were not email addresses, and divisions named that the season does not have. */
  blank: number;
  bad_emails: number;
  unmatched: string[];
  /** Rows not added because each looks like a player already there, with who it looks like. */
  duplicates: { row: ImportRowSent; match: { name: string; division: string; parent_email: string; in_file: boolean } }[];
}
/** A household: someone named as a parent or guardian, with their players. */
export interface OrgGuardian {
  key: string;
  name: string;
  email: string;
  phone: string;
  players: { id: number; name: string; league_id: number | null; team_id: number | null; fee: OrgSignup['fee'] }[];
  /** Whether they have their team's page: an account, an invitation waiting, or neither. */
  portal: 'joined' | 'invited' | 'none';
}
export type SignupDraft = { name: string; grade: string; parent_name: string; parent_email: string; parent_phone: string; parent2_name: string; parent2_email: string; parent2_phone: string; notes: string; league_id: number | null; fee: OrgSignup['fee']; rating: number | null; requests: string };
export type SeedOptions = { ideal: number; extras: 'spread' | 'wait'; redo: boolean };
/** A season's sign-up form, as anyone with its link sees it. */
export interface PublicSignup {
  org: string;
  image: string;
  color: string;
  season: string;
  open: boolean;
  divisions: { id: number; name: string; sport: string; age_group: string; gender: LeagueGender; /** It has no room left: a sign-up goes on its waitlist. */ full: boolean }[];
  form: RegistrationForm;
  sizes: string[];
}
/** What a family sends from the form. */
export interface PublicSignupSent {
  name: string; grade: string; league_id: number; parent_name: string; parent_email: string; parent_phone: string; parent2_name: string; parent2_email: string; parent2_phone: string;
  notes: string; requests: string; school: string; uniform_size: string; volunteer: boolean; waiver: boolean; custom: Record<string, string | boolean>; website: string;
}
export interface OrgGame {
  id: number;
  league_id: number;
  date: string;
  start_time: string;
  duration_min: number;
  home_team_id: number;
  away_team_id: number;
  home: string;
  away: string;
  venue_id: number | null;
  venue: string;
  status: 'scheduled' | 'final' | 'postponed' | 'cancelled';
  home_score: number | null;
  away_score: number | null;
  notes: string;
  /** Double bookings of a team or a venue, in words. */
  warnings: string[];
  /** What needs fixing about it. */
  flags: ('no_venue' | 'double' | 'coach' | 'disputed')[];
  /** The coaches who have another team playing at the same time. */
  torn: string[];
  /** Where its score came from: a coach's report, two reports that disagree, or the division itself. */
  score_state: '' | 'reported' | 'disputed' | 'official';
  /** What each team reported, while the score rests on that. */
  reports: { team_id: number; team: string; home: number; away: number; source: 'typed' | 'pad'; by: string; at: string }[];
}
export interface OrgStanding {
  team_id: number;
  team: string;
  played: number;
  won: number;
  lost: number;
  tied: number;
  points_for: number;
  points_against: number;
}
/** How an organization is using Dime Coach, in totals. */
export interface OrgUsage {
  members: number;
  active_week: number;
  active_before: number;
  weeks: { start: string; active: number }[];
  practices: number;
  practices_before: number;
  shared: { drill: number; play: number; plan: number };
  discussions: number;
  replies: number;
  top: { id: number; kind: ShareKind; title: string; by: string; copies: number }[];
  quiet: { id: number; name: string; league: string; days: number | null }[];
}
export interface OrgGames {
  games: OrgGame[];
  /** By league id. */
  standings: Record<number, OrgStanding[]>;
}
/** Who an announcement goes to. */
export interface OrgAudience {
  kind: 'all' | 'coaches' | 'head' | 'admins' | 'leagues' | 'teams' | 'sport' | 'age' | 'people';
  ids?: number[];
  value?: string;
}
export interface OrgAnnouncement {
  id: number;
  title: string;
  body: string;
  by: string;
  at: string;
  audience: string;
  pinned: boolean;
  emailed: boolean;
  to_me: boolean;
  unread: boolean;
  can_manage: boolean;
  /** Only for the sender and those who can announce. */
  sent_to?: number;
  seen_by?: number;
}
/** A community as the system administrator sees it, with the plan it is on. */
export interface CommunityPlanRow {
  id: number;
  name: string;
  creator: string;
  creator_email: string;
  members: number;
  teams: number;
  plan: 'group' | 'organization';
  /** The tier an organization is on, or null for none. */
  tier: { id: number; name: string } | null;
  seats: number;
  seats_used: number;
  expires: string;
  lapsed: boolean;
}
/** What an organization publishes for anyone to see. */
export interface PublicOrg {
  name: string;
  description: string;
  image: string;
  color: string;
  seasons: {
    id: number;
    name: string;
    leagues: (Omit<OrgLeague, 'season_id'> & { teams: { id: number; name: string }[]; games: Omit<OrgGame, 'warnings' | 'notes'>[]; standings: OrgStanding[] })[];
  }[];
}
/** The jobs a community's creator can hand to an admin, each on its own. The last three only matter in an organization. */
export type CommunityPower = 'moderate' | 'approve' | 'settings' | 'people' | 'announce' | 'leagues' | 'rosters';
export type CommunityPowers = Record<CommunityPower, boolean>;
export interface CommunityPerson {
  id: number;
  name: string;
  /** Only sent to community admins. */
  email?: string;
  role: 'creator' | 'admin' | 'member';
  status: 'active' | 'invited';
  perms: CommunityPowers;
}
export interface CommunityDetail extends Community {
  join_code?: string;
  people: CommunityPerson[];
  pending_shares: number;
}
export interface CommunityPost {
  id: number;
  body: string;
  created_at: string;
  by: string;
  by_id: number;
  mine: boolean;
  can_delete: boolean;
  /** Set on a reply to a message. */
  parent_id?: number | null;
  /** Set on a reply to something shared. */
  share_id?: number | null;
  /** The replies to it, oldest first. Replies carry their own in the same way. */
  replies?: CommunityPost[];
  /** Something the writer shared along with it. */
  attach_share_id?: number | null;
  /** When the writer last changed it, if they ever did. */
  edited_at?: string | null;
}
export interface CommunityShare {
  id: number;
  community_id: number;
  community_name: string;
  kind: ShareKind;
  status: 'pending' | 'approved';
  title: string;
  summary: string;
  by: string;
  by_id: number;
  mine: boolean;
  item_id?: number;
  /** In an organization: the division whose coaches it was shared with in particular, or 0. */
  league_id?: number;
  shared_at: string;
  /** What to draw on its card: a play's first step, or the first lines of a practice. */
  art?: { play?: Pick<Play, 'court' | 'flipped' | 'upright' | 'level'> & { frame: Play['frames'][number] }; lines?: { kind: 'item' | 'break'; title: string; duration_min: number }[]; text?: string };
  tags: { name: string; color: string }[];
  /** The sport it belongs to, by name. */
  sport: string;
  /** How many times other coaches took a copy. */
  copies: number;
}
type SharedLink = { url: string; label: string };
type SharedTag = { name: string; color: string };
export interface SharedPlay extends Pick<Play, 'id' | 'name' | 'category' | 'labels' | 'court' | 'flipped' | 'upright' | 'notes' | 'frames'> {
  links: SharedLink[];
}
export interface SharedDrill {
  name: string;
  duration_min: number;
  notes_html: string;
  groups: { name: string; notes_html: string }[];
  links: SharedLink[];
  tags: SharedTag[];
  plays: SharedPlay[];
}
export interface SharedPlan {
  title: string;
  kind: PlanKind;
  is_game: boolean;
  start_time: string;
  intro_html: string;
  items: { kind: 'item' | 'break'; title: string; duration_min: number; notes_html: string; reps: string; links: SharedLink[]; tags: SharedTag[]; plays: SharedPlay[] }[];
}
export interface CommunityShareDetail extends CommunityShare {
  content: SharedDrill | SharedPlay | SharedPlan;
}
/** A message in the discussion on one practice. Replies carry their own replies in the same way. */
export interface PlanPost {
  id: number;
  body: string;
  created_at: string;
  by: string;
  by_id: number;
  mine: boolean;
  can_delete: boolean;
  parent_id: number | null;
  /** When the writer last changed it, if they ever did. */
  edited_at: string | null;
  replies: PlanPost[];
}
/** Someone who works on a plan's team. Everyone listed can read it and join its discussion. */
export interface PlanCollaborator {
  id: number;
  name: string;
  /** "Owner", or the title they were given on the team. */
  role: string;
  owner: boolean;
  /** Whether they may change the plan, or only read and discuss it. */
  can_edit: boolean;
  you: boolean;
}
/** Something published in the coach library, for every coach to take a copy of. */
export interface LibraryItem {
  id: number;
  kind: ShareKind;
  sport: string;
  title: string;
  summary: string;
  description: string;
  tags: SharedTag[];
  /** The packs it is in. */
  packs: number[];
  published_at: string;
  /** Only sent to the system administrator. */
  adds?: number;
  source_item_id?: number;
}
export interface LibraryPack {
  id: number;
  name: string;
  description: string;
  sport: string;
  item_ids: number[];
}
export interface CoachLibrary {
  can_manage: boolean;
  items: LibraryItem[];
  packs: LibraryPack[];
}
type PackFields = { name: string; description: string; sport: string; item_ids: number[] };
/** For one of the caller's own things: a community of theirs, and whether it is shared there. */
export interface MyShareState {
  community_id: number;
  name: string;
  allowed: boolean;
  share_id: number | null;
  status: 'pending' | 'approved' | null;
}
/** Sending one practice to other coaches: who can be picked, who it went to, and the link for anyone. */
export interface PlanSendState {
  /** Whether this site can send email. Without it, only people picked from the list can be sent to. */
  mail: boolean;
  people: { id: number; name: string; where: string }[];
  sent: { id: number; to: string; created_at: string }[];
  link: { id: number; url: string } | null;
  result?: { mailed: number; messaged: number; failed: string[]; total: number };
}
/** A practice opened from a link. */
/** The kinds of thing that are shared the same way: to coaches and the team, to communities, or by link. */
export type ShareItemKind = 'drill' | 'play' | 'resource';
/** One place a thing has been shared. */
export interface SharedWithRow {
  key: string;
  type: 'team' | 'coach' | 'email' | 'community' | 'link';
  label: string;
  detail: string;
}
export interface ItemShareState {
  /** Whether this site can send email. */
  mail: boolean;
  people: { id: number; name: string; where: string }[];
  sent: { id: number; to: string; created_at: string }[];
  /** The link anyone can open, for a drill or a play. */
  link: { id: number; url: string } | null;
  /** The caller's team, and whether this is on its page for parents, family and friends. `words` names who sees that part. */
  team: { id: number; name: string; shared: boolean; sees: Record<FamilyKind, boolean>; words: string; joined: Record<FamilyKind, number> } | null;
  with: SharedWithRow[];
  result?: { mailed: number; messaged: number; failed: string[]; total: number };
}
/** A drill or a play someone sent by link. */
export interface SharedItemPage {
  kind: 'drill' | 'play';
  title: string;
  by: string;
  sport: string;
  note: string;
  content: SharedDrill | SharedPlay;
}
export interface SharedPlanPage {
  title: string;
  noun: string;
  by: string;
  team: string;
  sport: string;
  date: string;
  note: string;
  content: SharedPlan;
}
/** Someone who follows a team without coaching it: a parent, a relative, or a friend of the team. */
export interface TeamContact {
  id: number;
  name: string;
  email: string;
  /** A guest is someone a video was shared with: on the list so they can have an account, and shown nothing else of the team. */
  kind: FamilyKind | 'guest';
  /** The players they belong to. Empty for a friend of the whole team, or someone not linked yet. */
  player_ids: number[];
  invited_at: string | null;
  /** They have an account, and so can open the team's page. */
  joined: boolean;
}
export type FamilyKind = 'parent' | 'family' | 'friend';
export type FamilySection = 'schedule' | 'games' | 'practices' | 'live' | 'broadcast' | 'pbp' | 'news' | 'homework' | 'playbook' | 'drills' | 'resources' | 'film' | 'roster' | 'availability' | 'contact' | 'team_stats' | 'own_stats';
/** Something written on a team's page: an announcement from a coach, or a message on the board. */
/** An emoji on an announcement: whether the reader put it there, and the names of the others who did. */
export interface PostReaction {
  emoji: string;
  mine: boolean;
  names: string[];
}
export interface TeamPost {
  id: number;
  kind: 'news' | 'board';
  title: string;
  body: string;
  author: string;
  role: 'coach' | FamilyKind;
  at: string;
  mine: boolean;
  /** An announcement: the groups it went out to. Empty for one from before that was asked. */
  audience?: Audience[];
  /** The pictures sent with it, as file ids. */
  images?: number[];
  /** Its words were changed after it went out. */
  edited?: boolean;
  /** An announcement not sent yet: kept as a draft, or set to go out by itself at `send_at`. Empty for one that has gone out. */
  status?: '' | 'draft' | 'scheduled';
  send_at?: string;
  /** The emoji people put on an announcement. */
  reactions?: PostReaction[];
}
/** A group an announcement can go out to. */
export type Audience = 'coach' | FamilyKind;
/** What a team's page shows its followers, as its coaches set it. */
export interface FamilySettings {
  access: Record<FamilyKind, Record<FamilySection, boolean>>;
  /** The plays, drills and resources picked out for the followers. */
  plays: number[];
  drills: number[];
  resources: string[];
  all_plays: { id: number; name: string; category: string }[];
  all_drills: { id: number; name: string }[];
  all_resources: { key: string; kind: 'link' | 'image' | 'video'; title: string; url: string }[];
  /** How many of each kind have an account. */
  joined: Record<FamilyKind, number>;
  news: TeamPost[];
  board: TeamPost[];
  /** The names that can be written with "@" on the board. */
  board_people: string[];
}
export interface FollowedTeam {
  id: number;
  /** How the team is named in the address of its page: its name and a few random letters. */
  slug: string;
  name: string;
  sport: string;
  /** The sport it is shown as: its name and ball. */
  sport_label?: string;
  season: string;
  kind: FamilyKind | 'guest';
  /** The players this person belongs to. */
  players: string[];
}
/** Whether a player can make something on the schedule, as a guardian said. `key` is the schedule's name for the thing. */
export interface AvailabilityMark {
  player_id: number;
  key: string;
  status: 'in' | 'out';
  note: string;
}
/** Days a player is away, whatever is on the schedule then. `mine` where the reader can take it back. */
export interface AwayTime {
  id: number;
  player_id: number;
  player: string;
  from: string;
  to: string;
  note: string;
  by: string;
  mine: boolean;
}
export interface FamilyDay {
  key: string;
  /** The calendar event a practice was written for, where there was one: what was said about the event still counts. */
  alt?: string;
  kind: 'practice' | 'game' | 'other';
  title: string;
  date: string;
  start_time: string;
  end_time: string;
  location: string;
  /** What the coaches wrote for parents about a game: when to arrive ("17:00"), what to wear and bring, and their notes. */
  info?: { arrive: string; uniform: string; bring: string; notes: string } | null;
  /** What a practice covers, when the coach shares that: its parts and how long each runs. */
  summary: { minutes: number; items: { title: string; minutes: number; rest: boolean }[] } | null;
  /** A game that is being scored, or was: the score, how far along it is, and each period's points. */
  score?: { us: number; them: number; status: 'live' | 'final'; period: number; halves?: boolean; /** The letters its plays begin with, for a sport that is not basketball: it says what a part of the game is called. */ sport?: string; periods: { us: number; them: number }[] } | null;
}
/** Live video of a game, or one that was saved. It is made of `segments` pieces, each `segment_seconds` long. */
export interface GameStream {
  id: number;
  team_id: number;
  plan_id: number | null;
  title: string;
  /** Where it is kept. The app goes by `watch`, and by `send` when broadcasting, never by this. */
  transport: string;
  /** How its pieces are fetched to be played: from the site, or by links the site hands out. */
  watch: 'server' | 'links';
  /** Whether its pieces carry on from one another and play as one video, or are each a video of their own. */
  layout: 'joined' | 'separate';
  /** For a joined video, the piece each of its opening parts applies from: one at the start, and one for each change of quality. */
  inits: number[];
  /** Whether there is a picture to show it by, at /api/streams/:id/poster. */
  has_poster: boolean;
  mime: string;
  status: 'live' | 'ended';
  saved: boolean;
  segments: number;
  segment_seconds: number;
  seconds: number;
  /** Whether how long it runs has been taken from the video itself, not counted from its pieces. */
  measured?: boolean;
  bytes: number;
  started_at: string;
  ended_at: string | null;
  by: string;
  /** The game it is video of. */
  game: { id: number; title: string; date: string } | null;
}
/** What else is deleted or changed when a game video is deleted. */
export interface VideoFallout {
  clips: { id: number; title: string }[];
  /** Cuts that use the video or its clips. `emptied`: nothing is left in it afterwards. */
  cuts: { id: number; title: string; emptied: boolean }[];
  /** Players tagged in its clips. */
  players: string[];
  /** People the video or its clips were shared with. */
  people: number;
  /** How many of them are on the team's page for followers. */
  team_page: number;
  /** Share links to them that still work. */
  links: number;
}
export interface StreamList {
  can: { watch: boolean; broadcast: boolean; save: boolean; coach: boolean; /** The account's storage is full: a broadcast can go out, and cannot be kept. */ full?: boolean; /** Their plan as a coach does not include broadcasting. */ plan_locked?: boolean };
  live: GameStream[];
  saved: GameStream[];
  free_bytes?: number;
}
export type FolderKind = 'drill' | 'play' | 'resource' | 'film';
/** The folders of one list, and which folder each filed thing is in. */
export interface FolderList {
  folders: { id: number; name: string }[];
  items: Record<string, number>;
}
/** A moment in a video: a piece of it, and how far into that piece in seconds. */
export interface FilmMark {
  n: number;
  off: number;
}
/** A clip cut from a saved game video: two marks on it, with a title and notes. */
export interface FilmClip {
  id: number;
  stream_id: number;
  title: string;
  notes: string;
  start: FilmMark;
  end: FilmMark;
  seconds: number;
  /** The players it is tagged to: it shows on each one's page. */
  player_ids?: number[];
  created_at: string;
  by: string;
}
/** One thing in a video put together in the Filmroom: a clip, or a whole game video. */
export interface FilmItem {
  clip_id: number | null;
  stream_id: number | null;
  /** Whether the clip's title and notes show over the picture while it plays. */
  show_notes: boolean;
}
/** A video put together in the Filmroom from clips and game videos, in an order. */
export interface FilmReel {
  id: number;
  title: string;
  notes: string;
  created_at: string;
  updated_at: string;
  by: string;
  items: FilmItem[];
  /** How long a screen is held between one part and the next, in seconds. None when 0. */
  pause_seconds: number;
  /** Whether that screen shows the title and notes of the part coming next. */
  pause_notes: boolean;
}
/** One thing in the Filmroom shown to one person: a whole game video, a clip, or a video put together. */
export interface FilmShare {
  id: number;
  kind: 'video' | 'clip' | 'reel';
  ref_id: number;
  contact_id: number;
  name: string;
  /** On the team's list only because video was shared with them. */
  guest: boolean;
  /** They have an account, and so can watch. */
  joined: boolean;
  created_at: string;
  watched_at: string | null;
}
/** A link to something in the Filmroom that can be passed around. Whoever opens it signs in or makes an account, and joins the team as a guest. */
export interface FilmLink {
  id: number;
  kind: FilmShare['kind'];
  ref_id: number;
  created_at: string;
  expires_at: string;
  /** How many people have come in by it. */
  opened: number;
}
/** Everything in a team's Filmroom. */
export interface Film {
  videos: GameStream[];
  clips: FilmClip[];
  reels: FilmReel[];
  shares: FilmShare[];
  /** What is on the team's page, for every kind of follower the Filmroom is open to. */
  team_shares: { kind: FilmShare['kind']; ref_id: number }[];
}
/** The people on a team's list a video can be shared with. `hidden` when the person asking is kept from seeing that list. */
export interface FilmPeople {
  hidden: boolean;
  /** Whether this site can send email, and so tell someone with no account. */
  mail: boolean;
  people: { id: number; name: string; email: string; kind: TeamContact['kind']; joined: boolean }[];
}
/** Something from a team's Filmroom that was shared with the person looking, ready to play. */
export interface SharedFilm {
  id: number;
  kind: FilmShare['kind'];
  title: string;
  notes: string;
  pause_seconds: number;
  pause_notes: boolean;
  /** What it plays, in order: a game video, and for a clip where in it to start and stop. */
  parts: { stream: GameStream; start?: FilmMark; end?: FilmMark; title: string; notes: string; seconds: number; show: boolean }[];
  by: string;
  at: string;
  watched: boolean;
}
/** One of a team's parents, family or friends, and what they may do with its live video. */
export interface StreamPerson {
  id: number;
  name: string;
  kind: string;
  joined: boolean;
  watch: boolean;
  broadcast: boolean;
}
export interface StreamTeam {
  id: number;
  name: string;
  owner: string;
  save: boolean;
  /** May bring a game's stats in from a file. */
  stats: boolean;
  /** Sees the shot volume and efficiency chart. */
  shots: boolean;
  /** For each of the three: where it comes from when the tier of the team's organization turns it on, whatever the team's own switch says. Empty otherwise. */
  from: { save: string; stats: string; shots: string };
  videos: number;
  bytes: number;
}
/** One line of a stats file: a player as the file names them, their totals, and the roster player it looks like (0 for none). */
export interface StatsRow {
  number: string;
  first: string;
  last: string;
  unassigned: boolean;
  stats: { pts: number; fgm: number; fga: number; tpm: number; tpa: number; ftm: number; fta: number; reb: number; ast: number; stl: number; blk: number; to: number; pf: number };
  file_pts: number;
  player_id: number;
}
export interface StatsFile {
  rows: StatsRow[];
  /** How many games the file's totals cover. It should be one. */
  games: number;
  roster: { id: number; name: string; number: string }[];
  /** How many plays the game already has, which the import replaces. */
  existing: number;
}
/** A team someone can keep single-player stats for, with the players they may pick: all of them for a coach, their own for a parent. */
export interface TrackTeam {
  id: number;
  name: string;
  /** The team's sport, by name: it decides which scoring pad a sheet kept for one of its players gets. */
  sport?: string;
  coach: boolean;
  players: { id: number; name: string; number: string }[];
}
/** A link, picture or video a coach shared with the team's followers. `thumb` says a small preview picture is kept for a link. */
export interface FamilyResource {
  key: string;
  kind: 'link' | 'image' | 'video';
  title: string;
  url: string;
  file_id: number | null;
  thumb: boolean;
  /** The categories the coach filed it under. */
  tags: { name: string; color: string }[];
}
/** A team as one of its followers sees it. A part they may not see comes back empty. */
export interface FamilyTeam {
  /** Present when a coach is looking at the page as this kind of follower would: nothing in it is theirs, and nothing is saved. */
  preview?: FamilyKind;
  team: { id: number; slug: string; name: string; sport: string; /** The sport it is shown as: its name and ball. */ sport_label?: string; season: string; /** Its logo as a picture, or ''. */ logo: string; organization: string; coaches: { name: string; title: string }[] };
  /** Its finished games, for the record of wins and losses. Empty where games are not told to this person. */
  record: RecordGame[];
  me: { kind: FamilyKind | 'guest'; players: string[]; /** Their own line on the team's list, where they may change it. */ contact?: { name: string; email: string; phone: string } | null };
  /** Their own players, and what they have said about whether each can come. Null where that is not open to them. */
  availability: { players: { id: number; name: string }[]; marks: AvailabilityMark[]; /** The days their own players are away. */ away: AwayTime[] } | null;
  /** How many videos from the Filmroom have been shared with this person. */
  film: number;
  video: { watch: boolean; broadcast: boolean; live: boolean };
  /** A game being scored right now, when games are open to this person. */
  live_game: LiveGame | null;
  can: Record<FamilySection, boolean>;
  schedule: FamilyDay[];
  news: TeamPost[];
  /** The invitations this person asked for that a coach has not answered yet. */
  invites: MyInvite[];
  /** Their own players, who someone they invite can be tied to. */
  my_players: { id: number; name: string }[];
  board: TeamPost[];
  board_people: string[];
  homework: { id: number; title: string; date: string; /** The day it is due, or '' for none. */ due?: string; for: string[]; content: SharedPlan }[];
  plays: SharedPlay[];
  drills: (SharedDrill & { id: number })[];
  resources: FamilyResource[];
  /** Videos their own players are tagged in, that a coach has let the family see. */
  player_videos?: { id: number; player: string; title: string; kind: 'link' | 'video'; url: string; file_id: number | null }[];
  roster: { name: string; number: string }[];
}
/** An invitation asked for from a team's page, waiting for a coach. `as` reads "a parent of Sam". */
export interface MyInvite {
  id: number;
  name: string;
  email: string;
  as: string;
  at: string;
}
/** The same, as a coach is asked it: `by` is who wants them invited. */
export interface InviteAsk extends MyInvite {
  by: string;
}
/** A team the caller's team plays: named on a game, or added by hand. `id` is null until something is written about it. */
export interface Opponent {
  id: number | null;
  name: string;
  /** Where they are from: a town, school or club. */
  home: string;
  notes: string;
  players: { number: string; name: string }[];
  /** How many of the team's games name them, and the date of the latest. */
  games: number;
  last: string;
}
export interface TeamContacts {
  /** Whether this site can send email, and so invitations. */
  mail: boolean;
  /** The team's coaches, who can be linked to a player of their own. */
  coaches: { name: string; email: string }[];
  contacts: TeamContact[];
  warning?: string;
}
type ContactFields = Pick<TeamContact, 'name' | 'email' | 'kind' | 'player_ids'>;
/** The Terms of Service: their words, once they are switched on (or, for a system administrator, as a draft). */
export interface TermsDoc {
  on: boolean;
  updated?: string;
  version?: string;
  text?: string;
  blanks?: string[];
  /** With the terms: whether there is a Privacy Policy to read beside them. */
  privacy?: boolean;
}
export interface AdminSettings {
  registration_mode: 'closed' | 'open' | 'verify';
  keyboard_access: boolean;
  /** Bringing a play in from a PDF: on for everyone, or only for the system administrator. */
  play_import: boolean;
  /** Whether the coach library is shown to everyone. */
  coach_library: boolean;
  /** Whether people making an account are asked to agree to the Terms of Service. */
  terms_on: boolean;
  /** Whether the file of terms is there at all, and what in it is still blank. They cannot be switched on with blanks. */
  terms_found: boolean;
  terms_blanks: string[];
  privacy_found: boolean;
  registration_enabled: boolean;
  registration_open: boolean;
  mailer: { configured: boolean; transport: string };
  unsent_emails: number;
}

export const api = {
  authStatus: () => req<AuthStatus>('GET', '/auth/status'),
  setup: (b: { name: string; first_name?: string; last_name?: string; email: string; password: string; setup_token?: string }) => req<{ user: User }>('POST', '/auth/setup', b),
  /** Everything the person signed in is, each with where. */
  myRoles: () => req<AccountRole[]>('GET', '/auth/roles'),
  login: (email: string, password: string) => req<{ user: User }>('POST', '/auth/login', { email, password }),
  /** Signs out. First this device is taken off the list for the person's notifications, so the next person to use it does not get them. */
  logout: async () => {
    await (await import('./push')).forgetPush();
    return req('POST', '/auth/logout', {});
  },
  /** The key this site's notifications are signed with, and whether the device with this address is getting them. */
  pushKey: (endpoint = '') => req<{ key: string; on: boolean; devices: number }>('GET', `/push/key${endpoint ? `?endpoint=${encodeURIComponent(endpoint)}` : ''}`),
  pushSubscribe: (sub: { endpoint: string; keys: { p256dh: string; auth: string } }) => req<{ ok: true }>('POST', '/push/subscribe', sub),
  pushUnsubscribe: (endpoint: string) => req<{ ok: true }>('POST', '/push/unsubscribe', { endpoint }),
  pushTest: () => req<{ ok: true; devices: number }>('POST', '/push/test', {}),
  /** A question for the administrators from someone still making their account. */
  askAdmin: (b: { email: string; name?: string; message: string }) => req<{ ok: true }>('POST', '/auth/ask', b),
  register: (b: { name: string; first_name?: string; last_name?: string; email: string; password: string; understood?: boolean; terms?: boolean; privacy?: boolean }) => req<{ ok: true; user?: User }>('POST', '/auth/register', b),
  confirm: (token: string) => req('POST', '/auth/confirm', { token }),
  forgotPassword: (email: string) => req<{ ok: true; minutes: number }>('POST', '/auth/forgot', { email }),
  resetCheck: (token: string) => req<{ ok: true; email: string }>('GET', `/auth/reset?token=${encodeURIComponent(token)}`),
  resetPassword: (token: string, password: string) => req<{ user: User }>('POST', '/auth/reset', { token, password }),
  welcomeInfo: (token: string) => req<{ name: string; first_name?: string; last_name?: string; email: string }>('GET', `/auth/welcome?token=${encodeURIComponent(token)}`),
  acceptWelcome: (b: { token: string; name: string; first_name?: string; last_name?: string; password: string; understood?: boolean; terms?: boolean; privacy?: boolean }) => req<{ ok: true; user: User }>('POST', '/auth/welcome', b),
  inviteInfo: (token: string) => req<InviteInfo>('GET', `/auth/invite?token=${encodeURIComponent(token)}`),
  acceptTeamInvite: (b: { token: string; name?: string; first_name?: string; last_name?: string; password?: string; understood?: boolean; terms?: boolean; privacy?: boolean }) => req<{ ok: true; existing?: boolean; user?: User }>('POST', '/auth/invite/accept', b),
  savePrefs: (prefs: { heat_color?: string | null; tour_done?: boolean; play_intro_done?: boolean; mention_email_off?: boolean; message_email_off?: boolean; hide_in_to?: boolean; quick_off?: boolean; quick?: Record<string, string[] | null> }) => req<{ user: User }>('PUT', '/auth/prefs', prefs),
  setName: (name: string, parts?: { first: string; last: string }) => req<{ user: User }>('PUT', '/auth/profile', { name, first_name: parts?.first, last_name: parts?.last }),
  changePassword: (current: string, next: string) => req<{ user: User }>('POST', '/auth/password', { current, next }),

  adminUsers: () => req<AdminUser[]>('GET', '/admin/users'),
  adminCreateUser: (b: { name: string; first_name?: string; last_name?: string; email: string; password: string; can_import: boolean }) => req<AdminUser>('POST', '/admin/users', b),
  adminInvite: (b: { name: string; first_name?: string; last_name?: string; email: string; can_import: boolean; note: string }) => req<AdminUser>('POST', '/admin/invites', b),
  adminResendInvite: (id: number) => req<{ ok: true }>('POST', `/admin/invites/${id}/resend`, {}),
  adminUpdateUser: (id: number, b: { can_import?: boolean; paid?: boolean; plan_id?: number | null; status?: 'active' | 'disabled'; password?: string }) =>
    req<AdminUser>('PUT', `/admin/users/${id}`, b),
  adminSettings: () => req<AdminSettings>('GET', '/admin/settings'),
  terms: () => req<TermsDoc>('GET', '/auth/terms'),
  adminTerms: () => req<TermsDoc>('GET', '/admin/terms'),
  privacy: () => req<TermsDoc>('GET', '/auth/privacy'),
  adminPrivacy: () => req<TermsDoc>('GET', '/admin/privacy'),
  system: () => req<SystemState>('GET', '/system'),
  systemPresence: () => req<Record<string, 'active' | 'inactive' | 'out'>>('GET', '/system/presence'),
  /** Says this person has just clicked or typed, so they count as active. */
  stillHere: () => req<{ ok: boolean }>('POST', '/live/active'),
  systemDeletion: (id: number) => req<AccountDeletion>('GET', `/system/users/${id}/deletion`),
  systemDeleteUser: (id: number, confirmEmail: string) => req<SystemState>('DELETE', `/system/users/${id}`, { confirm_email: confirmEmail }),
  systemUserActivity: (id: number) => req<UserActivity>('GET', `/system/users/${id}/activity`),
  /** Where uploaded pictures and videos are kept: on this server's disk, in R2, or both while being moved. */
  uploadStorage: () => req<UploadStorage>('GET', '/system/uploads'),
  /** Copies a few of the files still only on disk into R2. Asked again until none are left. */
  copyUploads: () => req<UploadStorage & { moved: number; failed: number }>('POST', '/system/uploads/copy', {}),
  /** Takes the disk copy away from every file that is also in R2. */
  clearDiskUploads: () => req<UploadStorage & { cleared: number; kept: number }>('POST', '/system/uploads/clear-disk', {}),
  systemSetDefaults: (b: { default_cap_mb: number }) => req<SystemState>('PUT', '/system/settings', b),
  systemUpdateUser: (id: number, b: { upload_cap_mb?: number | null; is_admin?: boolean; system_admin?: boolean; password?: string; must_change?: boolean }) => req<SystemState>('PUT', `/system/users/${id}`, b),
  storage: () => req<StorageSpace>('GET', '/storage'),
  /** First visit only: fills an empty site from a backup file made by another copy of Dime Coach. */
  restore: async (file: File, setupToken: string) => {
    const res = await fetch('/api/auth/restore', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Setup-Token': setupToken }, body: file });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
    return body as { ok: true; accounts: number };
  },
  communities: () => req<Community[]>('GET', '/communities'),
  communityNews: () => req<CommunityNews>('GET', '/communities/news'),
  score: (planId: number) => req<{ sheet: Scoresheet | null; can_import: boolean }>('GET', `/plans/${planId}/score`),
  /** Reads a stats file and says which of the team's players each line looks like. Nothing is saved. */
  readStats: (planId: number, csv: string) => req<StatsFile>('POST', `/plans/${planId}/score/import/read`, { csv }),
  /** Makes the game's stats from the file. `map` says, for each line by its place, a player's id, 'team' or 'skip'. */
  importStats: (planId: number, b: { csv: string; file: string; map: Record<number, number | 'team' | 'skip'>; them: number }) => req<{ sheet: Scoresheet }>('POST', `/plans/${planId}/score/import`, b),
  /** Saves a game's scoresheet. A 409 means someone else has taken over keeping score; no connection throws. */
  saveScore: async (planId: number, b: { state: ScoreState; events: GameEvent[]; rev: number; take: boolean }): Promise<{ status: number; sheet?: Scoresheet; error?: string }> => {
    const res = await fetch(`/api/plans/${planId}/score`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, sheet: body.sheet, error: body.error };
  },
  teamRecord: (teamId: number) => req<{ games: RecordGame[] }>('GET', `/teams/${teamId}/record`),
  teamScores: (teamId: number) => req<{ games: Scoresheet[]; shared: Scoresheet[]; unscored: UnscoredGame[]; scoring: ScoringConfig; shot_efficiency: boolean }>('GET', `/teams/${teamId}/scores`),
  /** What the team tracks while scoring a game. */
  teamScoring: (teamId: number) => req<{ scoring: ScoringConfig }>('GET', `/teams/${teamId}/scoring`),
  saveTeamScoring: (teamId: number, scoring: Partial<ScoringConfig>) => req<{ scoring: ScoringConfig }>('PUT', `/teams/${teamId}/scoring`, { scoring }),
  /** Each game's field goal attempts by player. Refused unless the chart is turned on for the team. */
  shotEfficiency: (teamId: number) => req<{ games: ({ plan_id: number } & GameShots)[] }>('GET', `/teams/${teamId}/shot-efficiency`),
  film: (teamId: number) => req<Film>('GET', `/film?team_id=${teamId}`),
  // Folders for drills, plays, resources and film. `scope` is a sport's id, a team's id, or 0 for resources.
  folders: (kind: FolderKind, scope: number) => req<FolderList>('GET', `/folders?kind=${kind}&scope=${scope}`),
  addFolder: (kind: FolderKind, scope: number, name: string) => req<FolderList & { made: number }>('POST', '/folders', { kind, scope, name }),
  renameFolder: (id: number, name: string) => req<FolderList>('PUT', `/folders/${id}`, { name }),
  deleteFolder: (id: number) => req<FolderList>('DELETE', `/folders/${id}`),
  placeInFolder: (kind: FolderKind, scope: number, ref: string, folder_id: number) => req<FolderList>('PUT', '/folders/place', { kind, scope, ref, folder_id }),
  filmPeople: (teamId: number) => req<FilmPeople>('GET', `/film/people?team_id=${teamId}`),
  /** Shares one thing with people on the team's list (`contact_ids`) and with new people by email, who join it as guests. */
  shareFilm: (b: { team_id: number; kind: FilmShare['kind']; ref_id: number; contact_ids: number[]; people: { name: string; email: string }[]; note: string }) => req<Film & { warning: string }>('POST', '/film/shares', b),
  unshareFilm: (id: number) => req<Film>('DELETE', `/film/shares/${id}`),
  /** Puts one thing from the Filmroom on the team's page, or takes it off. */
  shareFilmWithTeam: (b: { team_id: number; kind: FilmShare['kind']; ref_id: number; shared: boolean }) => req<Film>('PUT', '/film/team-share', b),
  /** Links to video that can be passed around. The system administrator's alone. */
  filmLinks: (teamId: number) => req<FilmLink[]>('GET', `/film/links?team_id=${teamId}`),
  /** Makes a link. Its address comes back this once. */
  makeFilmLink: (b: { team_id: number; kind: FilmShare['kind']; ref_id: number }) => req<{ id: number; url: string; days: number; links: FilmLink[] }>('POST', '/film/links', b),
  dropFilmLink: (teamId: number, id: number) => req<FilmLink[]>('DELETE', `/film/links/${id}?team_id=${teamId}`),
  /** What a link to a video is to. Open to someone not signed in. */
  filmLinkInfo: (token: string) => req<{ team: string; title: string; kind: FilmShare['kind']; by: string }>('GET', `/auth/film-link?token=${encodeURIComponent(token)}`),
  /** Comes in by a link: as whoever is signed in, or by making an account with a name, an address and a password. */
  openFilmLink: (b: { token: string; name?: string; email?: string; password?: string; terms?: boolean; privacy?: boolean }) => req<{ ok: true; team_id: number; coach: boolean; share: number }>('POST', '/auth/film-link', b),
  /** What has been shared with the person signed in, from one team. */
  sharedFilm: (teamId: number) => req<SharedFilm[]>('GET', `/family/film?team_id=${teamId}`),
  watchedShare: (id: number) => req<{ ok: true }>('POST', `/family/film/${id}/watched`),
  addClip: (b: { stream_id: number; title: string; notes: string; start: FilmMark; end: FilmMark; seconds: number; player_ids?: number[] }) => req<Film>('POST', '/film/clips', b),
  saveClip: (id: number, b: { title: string; notes: string; player_ids?: number[] }) => req<Film>('PUT', `/film/clips/${id}`, b),
  deleteClip: (id: number) => req<Film>('DELETE', `/film/clips/${id}`),
  addReel: (b: { team_id: number; title: string; notes: string; items: FilmItem[]; pause_seconds?: number; pause_notes?: boolean }) => req<Film & { id: number }>('POST', '/film/reels', b),
  saveReel: (id: number, b: { title: string; notes: string; items: FilmItem[]; pause_seconds?: number; pause_notes?: boolean }) => req<Film & { id: number }>('PUT', `/film/reels/${id}`, b),
  deleteReel: (id: number) => req<Film>('DELETE', `/film/reels/${id}`),
  streams: (teamId: number) => req<StreamList>('GET', `/streams?team_id=${teamId}`),
  stream: (id: number) => req<GameStream>('GET', `/streams/${id}`),
  savedStreams: () => req<GameStream[]>('GET', '/streams/saved'),
  /** Who watched a video, for its team's coaches: the most at once while live, and the names of who watched live and who watched afterwards. */
  streamViews: (id: number) => req<{ peak: number; live: string[]; later: string[] }>('GET', `/streams/${id}/views`),
  /** `send` is how the server wants this broadcast's pieces sent: to itself, or by links it hands out. */
  startStream: (b: { team_id: number; plan_id?: number; title: string; mime: string; date: string; layout?: 'joined' | 'separate'; /** The groups to tell it has begun: any of coaches, parents, family, friends. Everyone when left out. */ tell?: string[]; /** A video file being brought in, not a camera: nobody is told, and it is a saved video once it is all there. */ upload?: boolean; /** For such a file, how long its pieces were cut to be, in seconds. */ piece_seconds?: number }) =>
    req<{ stream: GameStream; can_save: boolean; send: 'server' | 'links'; /** The biggest one piece may be. */ max_piece_bytes?: number }>('POST', '/streams', b),
  /** Links to send the next few pieces straight to where the video is kept. Never throws for an answer the server gave: the caller decides what each means. */
  sendLinks: async (id: number, init = false, signal?: AbortSignal): Promise<{ status: number; error?: string; links?: { n: number; url: string }[]; init?: string }> => {
    const res = await fetch(`/api/streams/${id}/links`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ init }), signal });
    return { ...(await res.json().catch(() => ({}))), status: res.status };
  },
  /** Tells the server piece `n` is where the video is kept. */
  sentPiece: async (id: number, n: number | 'init', signal?: AbortSignal): Promise<{ status: number; error?: string; segments?: number; /** How many people are watching now. */ watching?: number }> => {
    const res = await fetch(`/api/streams/${id}/pieces`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ n }), signal });
    return { ...(await res.json().catch(() => ({}))), status: res.status };
  },
  /** Links to fetch the pieces from `from` on, for as long as `good_for` seconds. */
  watchLinks: (id: number, from: number) => req<{ links: { n: number; url: string }[]; inits?: { k: number; from: number; url: string }[]; type: string; good_for: number }>('GET', `/streams/${id}/links?from=${from}`),
  /** Sends one piece of video as it is, not as JSON. `init` marks the opening part of a joined video. */
  sendSegment: async (id: number, piece: Blob, init = false, signal?: AbortSignal) => {
    const res = await fetch(`/api/streams/${id}/segments${init ? '?init=1' : ''}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: piece, signal });
    const said = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(said.error || `Request failed (${res.status})`);
    return said as { segments?: number; watching?: number };
  },
  /** A small picture from the camera, to show the video by afterwards. */
  sendPoster: (id: number, picture: Blob) => fetch(`/api/streams/${id}/poster`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: picture }).then(() => {}, () => {}),
  /** `seconds`: how long a video brought in from a file really runs. */
  endStream: (id: number, keep: boolean, seconds?: number) => req<{ ok: true; saved: boolean }>('POST', `/streams/${id}/end`, { keep, seconds }),
  /** Says how long a saved video really runs, for one saved before that was kept. */
  streamLength: (id: number, seconds: number) => req<GameStream>('POST', `/streams/${id}/length`, { seconds }),
  deleteStream: (id: number) => req<{ ok: true }>('DELETE', `/streams/${id}`),
  /** Everything that goes with a game video when it is deleted. */
  videoFallout: (id: number) => req<VideoFallout>('GET', `/film/fallout?stream_id=${id}`),
  streamPeople: (teamId: number) => req<{ save: boolean; people: StreamPerson[] }>('GET', `/streams/teams/${teamId}/people`),
  setStreamPerson: (teamId: number, contactId: number, b: { watch?: boolean; broadcast?: boolean }) => req<{ save: boolean; people: StreamPerson[] }>('PUT', `/streams/teams/${teamId}/people/${contactId}`, b),
  adminStreamTeams: () => req<StreamTeam[]>('GET', '/streams/admin/teams'),
  adminSetStreamTeam: (teamId: number, b: { save?: boolean; stats?: boolean; shots?: boolean }) => req<StreamTeam[]>('PUT', `/streams/admin/teams/${teamId}`, b),
  tracks: () => req<{ teams: TrackTeam[]; sheets: Scoresheet[] }>('GET', '/tracks'),
  addTrack: (b: { team_id?: number; player_id?: number; player_name: string; title: string; date: string }) => req<{ id: number; teams: TrackTeam[]; sheets: Scoresheet[] }>('POST', '/tracks', b),
  saveTrack: (id: number, b: { state: ScoreState; events: GameEvent[] }) => req<{ sheet: Scoresheet }>('PUT', `/tracks/${id}`, b),
  shareTrack: (id: number, on: boolean) => req<{ teams: TrackTeam[]; sheets: Scoresheet[] }>('POST', `/tracks/${id}/share`, { on }),
  deleteTrack: (id: number) => req<{ teams: TrackTeam[]; sheets: Scoresheet[] }>('DELETE', `/tracks/${id}`),
  messages: () => req<CommunityNews>('GET', '/messages'),
  messagePeople: () => req<ToGroup[]>('GET', '/messages/people'),
  presence: () => req<{ mine: MyStatus; people: Record<number, ShownStatus> }>('GET', '/presence'),
  setPresence: (status: MyStatus) => req<{ mine: MyStatus; shown: ShownStatus }>('PUT', '/presence', { status }),
  presenceHere: () => req<{ ok: true }>('POST', '/presence/here'),
  chats: () => req<ChatList>('GET', '/chat'),
  chatPeople: () => req<ToGroup[]>('GET', '/chat/people'),
  chatStart: (to: number[], name = '') => req<ChatList & { id: number }>('POST', '/chat', { to, name }),
  chatMessages: (id: number, before = 0) => req<{ chat: ChatRoom; messages: ChatLine[]; more: boolean }>('GET', `/chat/${id}/messages${before ? `?before=${before}` : ''}`),
  chatSay: (id: number, body: string) => req<ChatLine>('POST', `/chat/${id}/messages`, { body }),
  chatUnsay: (id: number, lineId: number) => req<{ ok: true }>('DELETE', `/chat/${id}/messages/${lineId}`),
  /** Puts an emoji on a line, or takes the caller's own off again. */
  chatReact: (id: number, lineId: number, emoji: string) => req<ChatLine>('POST', `/chat/${id}/messages/${lineId}/react`, { emoji }),
  chatTyping: (id: number) => req<{ ok: true }>('POST', `/chat/${id}/typing`, {}),
  /** The chat is open in front of the person: it is marked read, and they are not notified about it for a little while. */
  chatRead: (id: number) => req<{ unread: number }>('POST', `/chat/${id}/read`, {}),
  chatAway: () => req<{ ok: true }>('POST', '/chat/away', {}),
  chatUpdate: (id: number, b: { muted?: boolean; name?: string; families?: boolean }) => req<ChatRoom>('PUT', `/chat/${id}`, b),
  chatAdd: (id: number, add: number[]) => req<ChatRoom>('POST', `/chat/${id}/members`, { add }),
  chatLeave: (id: number) => req<ChatList>('POST', `/chat/${id}/leave`, {}),
  /** Deletes a chat from this person's own list, with what was said in it. Everyone else keeps it. */
  chatDelete: (id: number) => req<ChatList>('DELETE', `/chat/${id}`),
  messagesSent: () => req<CommunityNewsItem[]>('GET', '/messages/sent'),
  sendFeedback: (b: { kind: string; body: string; page: string }) => req<{ ok: true }>('POST', '/messages/feedback', b),
  sendMessage: (b: { to: number[]; subject: string; body: string; reply_to?: number; /** Also email the people it goes to. */ email?: boolean }) => req<{ ok: true; sent: CommunityNewsItem[] }>('POST', '/messages/send', b),
  readDirect: (id: number) => req<CommunityNews>('POST', `/messages/direct/${id}/read`, {}),
  deleteMessages: (keys: string[]) => req<{ news: CommunityNews; sent: CommunityNewsItem[] }>('POST', '/messages/delete', { keys }),
  /** Marks one message from the app, or with no id everything, as read. */
  markMessagesRead: (id?: number) => req<CommunityNews>('POST', id ? `/messages/${id}/read` : '/messages/read', {}),
  /** Marks one community post or share as read, by its key in the inbox. */
  readNewsKey: (key: string) => req<CommunityNews>('POST', '/messages/read-key', { key }),
  /** Marks one community, or with no id all of them, as read up to now. */
  markCommunitySeen: (id?: number) => req<CommunityNews>('POST', id ? `/communities/${id}/seen` : '/communities/seen', {}),
  createCommunity: (b: { name: string; description: string }) => req<CommunityDetail>('POST', '/communities', b),
  joinCommunity: (code: string) => req<Community>('POST', '/communities/join', { code }),
  community: (id: number) => req<CommunityDetail>('GET', `/communities/${id}`),
  updateCommunity: (id: number, b: Partial<Pick<Community, 'name' | 'description' | 'share_drills' | 'share_plays' | 'share_plans' | 'require_approval' | 'show_members' | 'image'>>) =>
    req<CommunityDetail>('PUT', `/communities/${id}`, b),
  /** `confirm` is the community's name, typed out. */
  deleteCommunity: (id: number, confirm: string) => req<{ ok: true }>('DELETE', `/communities/${id}`, { confirm }),
  setMemberPowers: (id: number, userId: number, perms: Partial<CommunityPowers>) => req<CommunityDetail>('PUT', `/communities/${id}/members/${userId}`, { perms }),
  newJoinCode: (id: number) => req<CommunityDetail>('POST', `/communities/${id}/code`, {}),
  inviteToCommunity: (id: number, email: string) => req<CommunityDetail>('POST', `/communities/${id}/invite`, { email }),
  acceptInvite: (id: number) => req<{ ok: true }>('POST', `/communities/${id}/accept`, {}),
  setMemberRole: (id: number, userId: number, role: 'admin' | 'member') => req<CommunityDetail>('PUT', `/communities/${id}/members/${userId}`, { role }),
  /** Removes someone, declines an invitation, or leaves, depending on who asks about whom. */
  removeMember: (id: number, userId: number) => req<{ ok: true }>('DELETE', `/communities/${id}/members/${userId}`),
  communityPosts: (id: number) => req<CommunityPost[]>('GET', `/communities/${id}/posts`),
  postToCommunity: (id: number, body: string, to?: { parent_id?: number; share_id?: number; attach_share_id?: number }) =>
    req<CommunityPost[]>('POST', `/communities/${id}/posts`, { body, ...to }),
  editPost: (id: number, postId: number, body: string) => req<CommunityPost[]>('PUT', `/communities/${id}/posts/${postId}`, { body }),
  deletePost: (id: number, postId: number) => req<CommunityPost[]>('DELETE', `/communities/${id}/posts/${postId}`),
  communityShares: (id: number) => req<CommunityShare[]>('GET', `/communities/${id}/shares`),
  share: (id: number, kind: ShareKind, itemId: number, leagueId?: number) => req<CommunityShare[]>('POST', `/communities/${id}/shares`, { kind, item_id: itemId, league_id: leagueId }),
  unshare: (shareId: number) => req<CommunityShare[]>('DELETE', `/community-shares/${shareId}`),
  approveShare: (shareId: number) => req<CommunityShare[]>('POST', `/community-shares/${shareId}/approve`, {}),
  planSends: (planId: number) => req<PlanSendState>('GET', `/plans/${planId}/sends`),
  sendPlan: (planId: number, b: { user_ids: number[]; emails: string[]; note: string }) => req<PlanSendState>('POST', `/plans/${planId}/sends`, b),
  planSendLink: (planId: number) => req<PlanSendState>('POST', `/plans/${planId}/sends/link`, {}),
  removePlanSend: (planId: number, sendId: number) => req<PlanSendState>('DELETE', `/plans/${planId}/sends/${sendId}`),
  itemShares: (kind: ShareItemKind, ref: string, teamId: number) => req<ItemShareState>('GET', `/shares/${kind}?ref=${encodeURIComponent(ref)}&team_id=${teamId}`),
  shareWithTeam: (kind: ShareItemKind, ref: string, teamId: number, shared: boolean) => req<ItemShareState>('PUT', `/shares/${kind}/team`, { ref, team_id: teamId, shared }),
  sendItem: (kind: ShareItemKind, ref: string, b: { team_id: number; user_ids: number[]; emails: string[]; note: string }) => req<ItemShareState>('POST', `/shares/${kind}/send`, { ref, ...b }),
  itemShareLink: (kind: ShareItemKind, ref: string, teamId: number) => req<ItemShareState>('POST', `/shares/${kind}/link`, { ref, team_id: teamId }),
  itemSharePosted: (kind: ShareItemKind, ref: string, communityId: number, teamId: number) => req<ItemShareState>('POST', `/shares/${kind}/posted`, { ref, community_id: communityId, team_id: teamId }),
  removeItemSend: (kind: ShareItemKind, ref: string, sendId: number, teamId: number) => req<ItemShareState>('DELETE', `/shares/${kind}/sends/${sendId}?ref=${encodeURIComponent(ref)}&team_id=${teamId}`),
  /** For each shared thing of a kind, the names of where it went, by its number or key. */
  shareSummary: (kind: ShareItemKind) => req<Record<string, string[]>>('GET', `/shares/${kind}/summary`),
  sharedItem: (token: string) => req<SharedItemPage>('GET', `/public/items/${encodeURIComponent(token)}`),
  copySharedItem: (token: string, b: { team_id: number }) => req<{ kind: 'drill' | 'play'; id: number }>('POST', `/item-links/${encodeURIComponent(token)}/copy`, b),
  sharedPlan: (token: string) => req<SharedPlanPage>('GET', `/public/plans/${encodeURIComponent(token)}`),
  copySharedPlan: (token: string, b: { team_id: number; date: string }) => req<{ id: number }>('POST', `/plan-links/${encodeURIComponent(token)}/copy`, b),
  myShares: (kind: ShareKind, itemId: number) => req<MyShareState[]>('GET', `/community-shares/mine?kind=${kind}&item_id=${itemId}`),
  planCollaborators: (planId: number) => req<PlanCollaborator[]>('GET', `/plans/${planId}/collaborators`),
  planPosts: (planId: number) => req<PlanPost[]>('GET', `/plans/${planId}/posts`),
  postToPlan: (planId: number, body: string, parentId?: number) => req<PlanPost[]>('POST', `/plans/${planId}/posts`, { body, parent_id: parentId }),
  editPlanPost: (planId: number, postId: number, body: string) => req<PlanPost[]>('PUT', `/plans/${planId}/posts/${postId}`, { body }),
  deletePlanPost: (planId: number, postId: number) => req<PlanPost[]>('DELETE', `/plans/${planId}/posts/${postId}`),
  coachLibrary: () => req<CoachLibrary>('GET', '/coach-library'),
  coachLibraryItem: (id: number) => req<LibraryItem & { content: SharedDrill | SharedPlay | SharedPlan }>('GET', `/coach-library/items/${id}`),
  copyLibraryItem: (id: number, b: { sport_id?: number; team_id?: number; date?: string }) => req<{ kind: ShareKind; id: number }>('POST', `/coach-library/items/${id}/copy`, b),
  copyLibraryPack: (id: number, b: { sport_id?: number }) => req<{ drills: number; plays: number; plans_left: number }>('POST', `/coach-library/packs/${id}/copy`, b),
  /** System administrator only, from here to deleteLibraryPack. */
  libraryState: (kind: ShareKind, itemId: number) => req<{ id: number | null; published_at: string | null }>('GET', `/coach-library/state?kind=${kind}&item_id=${itemId}`),
  publishToLibrary: (kind: ShareKind, itemId: number) => req<CoachLibrary & { id: number }>('POST', '/coach-library/items', { kind, item_id: itemId }),
  describeLibraryItem: (id: number, description: string) => req<CoachLibrary>('PUT', `/coach-library/items/${id}`, { description }),
  unpublishLibraryItem: (id: number) => req<CoachLibrary>('DELETE', `/coach-library/items/${id}`),
  createLibraryPack: (b: PackFields) => req<CoachLibrary>('POST', '/coach-library/packs', b),
  updateLibraryPack: (id: number, b: Partial<PackFields>) => req<CoachLibrary>('PUT', `/coach-library/packs/${id}`, b),
  deleteLibraryPack: (id: number) => req<CoachLibrary>('DELETE', `/coach-library/packs/${id}`),
  communityLibrary: (kind: ShareKind, community: 'all' | number) => req<CommunityShare[]>('GET', `/community-library?kind=${kind}&community=${community}`),
  communityShare: (shareId: number) => req<CommunityShareDetail>('GET', `/community-library/${shareId}`),
  copyShare: (shareId: number, b: { sport_id?: number; team_id?: number; date?: string }) => req<{ kind: ShareKind; id: number }>('POST', `/community-library/${shareId}/copy`, b),

  // --- Organizations: a community that runs leagues, teams and schedules ---
  org: (id: number) => req<Org>('GET', `/communities/${id}/org`),
  orgAddPerson: (id: number, b: { email: string; name: string; coach: boolean; team_id?: number; title?: string }) =>
    req<Org & { result: { added?: boolean; invited?: boolean; name: string } }>('POST', `/communities/${id}/org/people`, b),
  orgAddPeople: (id: number, lines: string, coach: boolean) => req<Org & { results: { line: string; ok: boolean; error: string; invited: boolean }[] }>('POST', `/communities/${id}/org/people/bulk`, { lines, coach }),
  orgSetCoach: (id: number, userId: number, coach: boolean) => req<Org>('PUT', `/communities/${id}/org/people/${userId}`, { coach }),
  orgResendInvite: (id: number, inviteId: number) => req<Org>('POST', `/communities/${id}/org/invites/${inviteId}/resend`, {}),
  orgCancelInvite: (id: number, inviteId: number) => req<Org>('DELETE', `/communities/${id}/org/invites/${inviteId}`),
  orgAddRequirement: (id: number, name: string) => req<Org>('POST', `/communities/${id}/org/requirements`, { name }),
  orgRemoveRequirement: (id: number, reqId: number) => req<Org>('DELETE', `/communities/${id}/org/requirements/${reqId}`),
  orgSetCheck: (id: number, userId: number, reqId: number, b: { done_on: string; expires_on: string; note: string }) => req<Org>('PUT', `/communities/${id}/org/compliance/${userId}/${reqId}`, b),
  orgSetProgress: (id: number, on: boolean) => req<Org>('PUT', `/communities/${id}/org/progress`, { on }),
  orgSetPortal: (id: number, level: 'messages' | 'view' | 'interactive') => req<Org>('PUT', `/communities/${id}/org/portal`, { level }),
  orgGiveRole: (id: number, b: { user_id: number; role: string; scope_id: number }) => req<Org>('POST', `/communities/${id}/org/roles`, b),
  orgTakeRole: (id: number, roleId: number) => req<Org>('DELETE', `/communities/${id}/org/roles/${roleId}`),
  orgAddSeason: (id: number, name: string) => req<Org>('POST', `/communities/${id}/org/seasons`, { name }),
  orgUpdateSeason: (id: number, seasonId: number, b: { name?: string; archived?: boolean }) => req<Org>('PUT', `/communities/${id}/org/seasons/${seasonId}`, b),
  orgDeleteSeason: (id: number, seasonId: number) => req<Org>('DELETE', `/communities/${id}/org/seasons/${seasonId}`),
  orgRollover: (id: number, seasonId: number, b: { name: string; keep_coaches: boolean; archive: boolean }) => req<Org>('POST', `/communities/${id}/org/seasons/${seasonId}/rollover`, b),
  orgAddSport: (id: number, seasonId: number, name: string) => req<Org>('POST', `/communities/${id}/org/seasons/${seasonId}/sports`, { name }),
  orgDeleteSport: (id: number, sportId: number) => req<Org>('DELETE', `/communities/${id}/org/sports/${sportId}`),
  orgAddLeague: (id: number, b: { season_id: number; name: string; sport: string; age_group: string; gender: LeagueGender }) => req<Org>('POST', `/communities/${id}/org/leagues`, b),
  orgUpdateLeague: (id: number, leagueId: number, b: { name: string; age_group?: string; gender?: LeagueGender; level?: string; capacity?: number; standings?: boolean; coach_scores?: boolean }) => req<Org>('PUT', `/communities/${id}/org/leagues/${leagueId}`, b),
  orgSignups: (id: number, seasonId: number) => req<OrgSignups>('GET', `/communities/${id}/org/signups?season_id=${seasonId}`),
  orgOpenSignups: (id: number, seasonId: number, open: boolean) => req<OrgSignups>('PUT', `/communities/${id}/org/seasons/${seasonId}/signups`, { open }),
  orgAddSignup: (id: number, seasonId: number, b: Partial<SignupDraft> & { names?: string }) => req<OrgSignups>('POST', `/communities/${id}/org/signups`, { season_id: seasonId, ...b }),
  orgSetRegistration: (id: number, sportId: number, b: { open?: boolean; closes_on?: string; form?: RegistrationForm; /** False takes the registration off the list. */ made?: boolean }) => req<Org>('PUT', `/communities/${id}/org/sports/${sportId}/registration`, b),
  orgUpdateSignup: (id: number, signupId: number, b: Partial<SignupDraft> & { waitlist?: boolean }) => req<OrgSignups>('PUT', `/communities/${id}/org/signups/${signupId}`, b),
  orgDeleteSignup: (id: number, signupId: number) => req<OrgSignups>('DELETE', `/communities/${id}/org/signups/${signupId}`),
  setAvailability: (teamId: number, b: { player_id: number; key: string; status: 'in' | 'out' | ''; note?: string }) => req<{ marks: AvailabilityMark[] }>('PUT', `/family/teams/${teamId}/availability`, b),
  setMyContact: (teamId: number, b: { name: string; phone: string }) => req<{ contact: { name: string; email: string; phone: string } }>('PUT', `/family/teams/${teamId}/contact`, b),
  teamAvailability: (teamId: number) => req<{ players: number; marks: (AvailabilityMark & { player: string; by: string; at: string })[]; /** Every player's days away. */ away: AwayTime[]; /** The coach's own children on the team. */ kids: { id: number; name: string }[] }>('GET', `/teams/${teamId}/availability`),
  /** Days away, written down by a guardian (`family`) or by a coach for their own child. */
  addAway: (teamId: number, family: boolean, b: { player_id: number; from: string; to: string; note: string }) => req<{ away: AwayTime[] }>('POST', `${family ? '/family' : ''}/teams/${teamId}/away`, b),
  removeAway: (teamId: number, family: boolean, awayId: number) => req<{ away: AwayTime[] }>('DELETE', `${family ? '/family' : ''}/teams/${teamId}/away/${awayId}`),
  orgMessages: (id: number) => req<OrgMessageList>('GET', `/communities/${id}/org/messages`),
  orgMessageAudience: (id: number, b: { audience: MessageAudience; email: boolean; portal: boolean }) =>
    req<{ count: number; guardians: number; coaches: number; no_email: number; unreached: number; text: string; mail: boolean; sample: { name: string } | null }>('POST', `/communities/${id}/org/messages/audience`, b),
  orgSendMessage: (id: number, b: { subject: string; body: string; audience: MessageAudience; email: boolean; portal: boolean; test?: boolean; send_at?: string }) => req<OrgMessageList>('POST', `/communities/${id}/org/messages`, b),
  orgCancelMessage: (id: number, messageId: number) => req<OrgMessageList>('DELETE', `/communities/${id}/org/messages/${messageId}`),
  orgImportSignups: (id: number, b: { season_id: number; league_id: number | null; rows: ImportRowSent[]; force?: boolean }) => req<OrgSignups>('POST', `/communities/${id}/org/signups/import`, b),
  orgBulkSignups: (id: number, b: { ids: number[]; fee?: OrgSignup['fee']; league_id?: number | null }) => req<OrgSignups>('POST', `/communities/${id}/org/signups/bulk`, b),
  orgGuardians: (id: number, seasonId: number) => req<{ guardians: OrgGuardian[] }>('GET', `/communities/${id}/org/guardians?season_id=${seasonId}`),
  orgPublish: (id: number, leagueId: number, invite: boolean) => req<OrgSignups>('POST', `/communities/${id}/org/leagues/${leagueId}/publish`, { invite }),
  orgPlaceSignups: (id: number, ids: number[], teamId: number) => req<OrgSignups>('POST', `/communities/${id}/org/signups/place`, { ids, team_id: teamId }),
  orgSeedPreview: (id: number, leagueId: number, b: SeedOptions) => req<{ plan: SeedPlan }>('POST', `/communities/${id}/org/leagues/${leagueId}/seed`, b),
  orgSeed: (id: number, leagueId: number, b: SeedOptions) => req<OrgSignups>('POST', `/communities/${id}/org/leagues/${leagueId}/seed`, { ...b, apply: true }),
  orgUnseed: (id: number, leagueId: number) => req<OrgSignups>('POST', `/communities/${id}/org/leagues/${leagueId}/unseed`),
  publicSignup: (code: string) => req<PublicSignup>('GET', `/public/signup/${encodeURIComponent(code)}`),
  sendPublicSignup: (code: string, b: PublicSignupSent) => req<{ ok: true; waitlist: boolean }>('POST', `/public/signup/${encodeURIComponent(code)}`, b),
  orgDeleteLeague: (id: number, leagueId: number) => req<Org>('DELETE', `/communities/${id}/org/leagues/${leagueId}`),
  orgAddVenue: (id: number, b: { name: string; address: string }) => req<Org>('POST', `/communities/${id}/org/venues`, b),
  orgAddSlot: (id: number, venueId: number, b: { day: number; start_time: string; end_time: string }) => req<Org>('POST', `/communities/${id}/org/venues/${venueId}/slots`, b),
  orgDeleteSlot: (id: number, venueId: number, slotId: number) => req<Org>('DELETE', `/communities/${id}/org/venues/${venueId}/slots/${slotId}`),
  orgReportScore: (id: number, gameId: number, b: { home: number; away: number; team_id: number }) => req<{ ok: true; state: string }>('POST', `/communities/${id}/org/games/${gameId}/report`, b),
  orgUpdateVenue: (id: number, venueId: number, b: { name: string; address: string }) => req<Org>('PUT', `/communities/${id}/org/venues/${venueId}`, b),
  orgDeleteVenue: (id: number, venueId: number) => req<Org>('DELETE', `/communities/${id}/org/venues/${venueId}`),
  /** `name` may hold several names, one to a line. */
  orgAddTeams: (id: number, leagueId: number, name: string) => req<Org>('POST', `/communities/${id}/org/teams`, { league_id: leagueId, name }),
  orgColorTeam: (id: number, teamId: number, name: string, color: string) => req<Org>('PUT', `/communities/${id}/org/teams/${teamId}`, { name, color }),
  orgAddProgram: (id: number, b: { sport: string; season_id?: number; season_name?: string; starts_on?: string; ends_on?: string; group_kind: string; divisions: ProgramDivision[] }) =>
    req<Org & { made: { season_id: number; sport_id: number; divisions: number; teams: number } }>('POST', `/communities/${id}/org/programs`, b),
  orgUpdateProgram: (id: number, sportId: number, b: { starts_on?: string; ends_on?: string; status?: 'setup' | 'active' | 'archived' }) => req<Org>('PUT', `/communities/${id}/org/sports/${sportId}`, b),
  orgRenameTeam: (id: number, teamId: number, name: string) => req<Org>('PUT', `/communities/${id}/org/teams/${teamId}`, { name }),
  /** `confirm` is the team's name, typed out. */
  orgDeleteTeam: (id: number, teamId: number, confirm: string) => req<Org>('DELETE', `/communities/${id}/org/teams/${teamId}`, { confirm }),
  orgAssignCoach: (id: number, teamId: number, userId: number, title: string) => req<Org>('POST', `/communities/${id}/org/teams/${teamId}/coaches`, { user_id: userId, title }),
  orgUnassignCoach: (id: number, teamId: number, userId: number) => req<Org>('DELETE', `/communities/${id}/org/teams/${teamId}/coaches/${userId}`),
  orgUsage: (id: number) => req<OrgUsage>('GET', `/communities/${id}/org/usage`),
  orgGames: (id: number) => req<OrgGames>('GET', `/communities/${id}/org/games`),
  orgAddGame: (id: number, b: Partial<OrgGame>) => req<OrgGames>('POST', `/communities/${id}/org/games`, b),
  orgUpdateGame: (id: number, gameId: number, b: Partial<OrgGame>) => req<OrgGames>('PUT', `/communities/${id}/org/games/${gameId}`, b),
  orgDeleteGame: (id: number, gameId: number) => req<OrgGames>('DELETE', `/communities/${id}/org/games/${gameId}`),
  orgBuildSchedule: (id: number, leagueId: number, b: { start_date: string; every_days: number; times: string[]; venue_ids: number[]; duration_min: number; rounds: number; replace: boolean; use_slots?: boolean }) =>
    req<OrgGames>('POST', `/communities/${id}/org/leagues/${leagueId}/generate`, b),
  orgAnnouncements: (id: number) => req<OrgAnnouncement[]>('GET', `/communities/${id}/org/announcements`),
  orgAnnouncementsRead: (id: number) => req<OrgAnnouncement[]>('POST', `/communities/${id}/org/announcements/read`, {}),
  orgAudience: (id: number, audience: OrgAudience) => req<{ count: number; text: string }>('POST', `/communities/${id}/org/announcements/audience`, { audience }),
  orgAnnounce: (id: number, b: { title: string; body: string; audience: OrgAudience; pinned: boolean; email: boolean }) => req<OrgAnnouncement[]>('POST', `/communities/${id}/org/announcements`, b),
  orgPinAnnouncement: (id: number, announcementId: number, pinned: boolean) => req<OrgAnnouncement[]>('PUT', `/communities/${id}/org/announcements/${announcementId}`, { pinned }),
  orgDeleteAnnouncement: (id: number, announcementId: number) => req<OrgAnnouncement[]>('DELETE', `/communities/${id}/org/announcements/${announcementId}`),
  orgAudit: (id: number) => req<{ id: number; by: string; text: string; at: string }[]>('GET', `/communities/${id}/org/audit`),
  orgSetLibrary: (id: number, scope: 'all' | 'sport') => req<Org>('PUT', `/communities/${id}/org/library`, { scope }),
  orgSetPublic: (id: number, b: { public_slug?: string; public_on?: boolean; brand_color?: string }) => req<Org>('PUT', `/communities/${id}/org/public`, b),
  publicOrg: (slug: string) => req<PublicOrg>('GET', `/public/orgs/${encodeURIComponent(slug)}`),
  /** For the system administrator: every community and the plan it is on. */
  communityPlans: () => req<CommunityPlanRow[]>('GET', '/system/communities'),
  /** Fills an organization with made-up programs, divisions, teams, players and games, in a new season. */
  sampleOrg: (id: number, b: { season_name: string; sports: string[]; divisions: number; teams: number; players: number; guardians: boolean; place: boolean; games: boolean; registration: boolean }) =>
    req<{ rows: CommunityPlanRow[]; made: { divisions: number; teams: number; players: number; games: number } }>('POST', `/system/communities/${id}/sample`, b),
  setCommunityPlan: (id: number, b: { plan?: 'group' | 'organization'; seats?: number; expires?: string; tier_id?: number | null }) => req<CommunityPlanRow[]>('PUT', `/system/communities/${id}`, b),
  mySubscription: () => req<Subscription>('GET', '/auth/subscription'),
  userSubscription: (userId: number) => req<Subscription>('GET', `/system/users/${userId}/subscription`),
  setUserSubscription: (userId: number, b: { paid?: boolean; paid_until?: string; plan_id?: number | null; amount_cents?: number; note?: string }) => req<Subscription>('PUT', `/system/users/${userId}/subscription`, b),
  tiers: () => req<TierList>('GET', '/system/tiers'),
  addTier: (b: { name: string; features: Partial<Record<FeatureKey, boolean>> }) => req<TierList>('POST', '/system/tiers', b),
  updateTier: (id: number, b: { name?: string; features?: Partial<Record<FeatureKey, boolean>> }) => req<TierList>('PUT', `/system/tiers/${id}`, b),
  deleteTier: (id: number) => req<TierList>('DELETE', `/system/tiers/${id}`),
  adminSetSettings: (b: { registration_mode?: AdminSettings['registration_mode']; keyboard_access?: boolean; play_import?: boolean; coach_library?: boolean; terms_on?: boolean }) => req<AdminSettings>('PUT', '/admin/settings', b),
  mailRules: () => req<MailRules>('GET', '/admin/mail-rules'),
  addMailRule: (d: MailRuleDraft) => req<MailRules>('POST', '/admin/mail-rules', d),
  updateMailRule: (id: number, d: MailRuleDraft | { enabled: boolean }) => req<MailRules>('PUT', `/admin/mail-rules/${id}`, d),
  deleteMailRule: (id: number) => req<MailRules>('DELETE', `/admin/mail-rules/${id}`),
  previewMailRule: (d: MailRuleDraft) => req<MailRulePreview>('POST', '/admin/mail-rules/preview', d),
  testMailRule: (id: number) => req<{ ok: true; to: string }>('POST', `/admin/mail-rules/${id}/test`, {}),
  runMailRules: () => req<MailRules & { sent: number }>('POST', '/admin/mail-rules/run', {}),
  /** The words of one email that was sent. */
  emailBody: (id: number) => req<{ id: number; body: string }>('GET', `/admin/email-log/${id}`),
  emailLog: (o: { q: string; days: number; day?: string }) =>
    req<{ days: EmailDay[]; messages?: EmailLogMessage[]; more?: boolean }>(
      'GET',
      `/admin/email-log?days=${o.days}&tz=${new Date().getTimezoneOffset()}&q=${encodeURIComponent(o.q)}${o.day ? `&day=${o.day}` : ''}`,
    ),
  emailSamples: () => req<{ id: string; label: string }[]>('GET', '/admin/email-samples'),
  emailSample: (id: string) => req<{ subject: string; text: string; html: string }>('GET', `/admin/email-samples/${id}`),
  sendEmailSample: (id: string) => req<{ ok: true; to: string }>('POST', `/admin/email-samples/${id}/send`, {}),
  adminTestEmail: () => req<{ ok: true; to: string }>('POST', '/admin/test-email'),

  aiStatus: () => req<AiStatus>('GET', '/ai/status'),
  aiPrompt: (team_id: number) => req<{ prompt: string }>('GET', `/ai/prompt?team_id=${team_id}`),
  parseDraft: (reply: string) => req<ImportDraft>('POST', '/ai/parse-draft', { reply }),
  importPlan: (team_id: number, source: ImportSource) => req<ImportDraft>('POST', '/ai/import-plan', { team_id, source }),

  bootstrap: () => req<Bootstrap>('GET', '/bootstrap'),

  /** Opens a team shared with you, or goes back to your own teams with null. */
  setWorkspace: (teamId: number | null) => req<{ ok: true }>('POST', '/workspace', { team_id: teamId }),
  leaveSharedTeam: (teamId: number) => req<{ ok: true }>('DELETE', `/shared-teams/${teamId}`),
  staff: (teamId: number) => req<StaffMember[]>('GET', `/teams/${teamId}/staff`),
  addStaff: (teamId: number, b: { email: string; title: string; perms?: Partial<TeamPerms> }) => req<StaffMember[]>('POST', `/teams/${teamId}/staff`, b),
  updateStaff: (teamId: number, userId: number, b: { title?: string; perms?: Partial<TeamPerms> }) => req<StaffMember[]>('PUT', `/teams/${teamId}/staff/${userId}`, b),
  removeStaff: (teamId: number, userId: number) => req<StaffMember[]>('DELETE', `/teams/${teamId}/staff/${userId}`),
  invites: (teamId: number) => req<TeamInvite[]>('GET', `/teams/${teamId}/invites`),
  resendInvite: (teamId: number, id: number) => req<TeamInvite[]>('POST', `/teams/${teamId}/invites/${id}/resend`, {}),
  cancelInvite: (teamId: number, id: number) => req<TeamInvite[]>('DELETE', `/teams/${teamId}/invites/${id}`),

  createSport: (name: string) => req<Sport>('POST', '/sports', { name }),

  createTeam: (t: Partial<Team>) => req<Team>('POST', '/teams', t),
  updateTeam: (t: Team) => req<Team>('PUT', `/teams/${t.id}`, t),
  /** The system administrator's: moves the named parts of a team to another sport, and leaves the rest. */
  setTeamSport: (teamId: number, name: string, parts: SportPart[]) => req<Team>('PUT', `/teams/${teamId}/sport`, { name, parts }),
  /** Sets the team's logo from a small picture's data address, or clears it with ''. */
  setTeamLogo: (teamId: number, logo: string) => req<Team>('PUT', `/teams/${teamId}/logo`, { logo }),
  setTeamPositions: (teamId: number, positions: string[]) => req<Team>('PUT', `/teams/${teamId}/positions`, { positions }),
  setPositionPrefs: (teamId: number, prefs: Record<string, string[]>) => req<Team>('PUT', `/teams/${teamId}/positions`, { prefs }),
  deleteTeam: (id: number) => req('DELETE', `/teams/${id}`),
  /** What deleting a team would take with it, counted. */
  teamDeletion: (id: number) => req<TeamDeletion>('GET', `/teams/${id}/deletion`),
  /** The system administrator's: teams that were deleted and can still be brought back. */
  deletedTeams: () => req<DeletedTeam[]>('GET', '/system/deleted-teams'),
  restoreTeam: (id: number) => req<DeletedTeam[]>('POST', `/system/deleted-teams/${id}/restore`),

  setCalendar: (teamId: number, url: string) => req<{ count: number; team: Team }>('PUT', `/teams/${teamId}/calendar`, { url, tz: timeZone() }),
  syncCalendar: (teamId: number) => req<{ count: number; team: Team }>('POST', `/teams/${teamId}/calendar/sync`, { tz: timeZone() }),
  setEventKind: (teamId: number, eventId: number, kind: ScheduleEvent['kind']) => req<ScheduleEvent>('PUT', `/teams/${teamId}/events/${eventId}`, { kind }),
  /** Takes a calendar event off the schedule here. It stays on the calendar it came from. */
  deleteEvent: (teamId: number, eventId: number) => req<{ ok: boolean }>('DELETE', `/teams/${teamId}/events/${eventId}`),
  /** The team calendar's events that were taken off the schedule here, and putting them back on it. */
  hiddenEvents: (teamId: number) => req<ScheduleEvent[]>('GET', `/teams/${teamId}/events/hidden`),
  restoreEvents: (teamId: number, ids: number[]) => req<{ restored: number }>('POST', `/teams/${teamId}/events/restore`, { ids }),
  followEvent: (teamId: number, eventId: number) => req<{ ok: boolean }>('POST', `/teams/${teamId}/events/${eventId}/follow`, {}),
  readScheduleFile: (teamId: number, text: string) => req<{ items: FileEvent[] }>('POST', `/teams/${teamId}/calendar/file/read`, { text, tz: timeZone() }),
  importScheduleFile: (teamId: number, text: string, choices: Record<string, FileChoice>) =>
    req<{ added: number; replaced: number; skipped: number; team: Team }>('POST', `/teams/${teamId}/calendar/file/import`, { text, choices, tz: timeZone() }),
  clearScheduleFiles: (teamId: number) => req<{ team: Team }>('DELETE', `/teams/${teamId}/calendar/file`),
  events: (teamId: number, from: string) => req<ScheduleEvent[]>('GET', `/teams/${teamId}/events?from=${from}`),

  players: (teamId: number) => req<Player[]>('GET', `/teams/${teamId}/players`),
  opponents: (teamId: number) => req<Opponent[]>('GET', `/teams/${teamId}/opponents`),
  /** Saves one opponent. `was` is the name it had in the list, or '' for a new one. */
  saveOpponent: (teamId: number, o: Pick<Opponent, 'name' | 'home' | 'notes' | 'players'> & { was: string }) => req<Opponent[]>('PUT', `/teams/${teamId}/opponents`, o),
  deleteOpponent: (teamId: number, id: number) => req<Opponent[]>('DELETE', `/teams/${teamId}/opponents/${id}`),
  inviteAsks: (teamId: number) => req<{ asks: InviteAsk[] }>('GET', `/teams/${teamId}/invite-asks`),
  answerInviteAsk: (teamId: number, askId: number, approve: boolean) => req<{ asks: InviteAsk[]; said: string }>('POST', `/teams/${teamId}/invite-asks/${askId}`, { approve }),
  askInvite: (team: number | string, b: { name: string; email: string; kind: FamilyKind; player_ids: number[] }) => req<{ invites: MyInvite[] }>('POST', `/family/teams/${team}/invites`, b),
  cancelAskedInvite: (team: number | string, askId: number) => req<{ invites: MyInvite[] }>('DELETE', `/family/teams/${team}/invites/${askId}`),
  teamContacts: (teamId: number) => req<TeamContacts>('GET', `/teams/${teamId}/contacts`),
  teamFamily: (teamId: number) => req<FamilySettings>('GET', `/teams/${teamId}/family`),
  saveTeamFamily: (teamId: number, b: { access?: Partial<Record<FamilyKind, Partial<Record<FamilySection, boolean>>>>; plays?: number[]; drills?: number[]; resources?: string[] }) => req<FamilySettings>('PUT', `/teams/${teamId}/family`, b),
  teamFamilyPost: (teamId: number, b: { kind: 'news' | 'board'; title: string; body: string; /** An announcement: the groups it goes out to. */ to?: Audience[]; /** Pictures sent with it: uploaded files, by id. */ images?: number[]; /** Kept as a draft, or sent later at `send_at`. Left out, it goes out now. */ status?: 'draft' | 'scheduled'; send_at?: string }) => req<FamilySettings>('POST', `/teams/${teamId}/family/posts`, b),
  /** Changes an announcement. One that has gone out: its headline, words and pictures, and with `notify` everyone it went to is told again. One not sent yet: anything, and `status` says whether it is kept, scheduled or sent now. */
  editTeamFamilyPost: (teamId: number, postId: number, b: { title: string; body: string; images?: number[]; notify?: boolean; to?: Audience[]; status?: 'draft' | 'scheduled' | 'sent'; send_at?: string }) => req<FamilySettings>('PUT', `/teams/${teamId}/family/posts/${postId}`, b),
  /** Puts an emoji on an announcement, or takes the caller's own off again. */
  reactToNews: (postId: number, emoji: string) => req<{ reactions: PostReaction[] }>('POST', `/family/news/${postId}/react`, { emoji }),
  deleteTeamFamilyPost: (teamId: number, postId: number) => req<FamilySettings>('DELETE', `/teams/${teamId}/family/posts/${postId}`),
  /** Turns an account that only follows teams into one that can coach too. Refused unless it is marked as paid. */
  /** Asks the system administrators to turn coaching on for this account. `already` when they were asked in the last day. */
  requestCoaching: () => req<{ ok: true; already?: boolean; on?: boolean }>('POST', '/family/request-coaching', {}),
  startCoaching: () => req<{ ok: true }>('POST', '/family/start-coaching', {}),
  followedTeams: () => req<FollowedTeam[]>('GET', '/family/teams'),
  familyTeam: (teamId: string) => req<FamilyTeam>('GET', `/family/teams/${teamId}`),
  /** The game being scored right now, play by play. */
  /** The team's scored games, where its coaches have opened its stats to this person. */
  familyStats: (teamId: string) => req<{ games: Scoresheet[]; scoring: ScoringConfig; players: { id: number; name: string; number: string }[] }>('GET', `/family/teams/${teamId}/stats`),
  familyLive: (teamId: string) => req<LiveFeed>('GET', `/family/teams/${teamId}/live`),
  familyPost: (teamId: string, body: string) => req<TeamPost[]>('POST', `/family/teams/${teamId}/board`, { body }),
  familyDeletePost: (teamId: string, postId: number) => req<TeamPost[]>('DELETE', `/family/teams/${teamId}/board/${postId}`),
  addTeamContact: (teamId: number, b: ContactFields & { invite: boolean; note: string }) => req<TeamContacts>('POST', `/teams/${teamId}/contacts`, b),
  updateTeamContact: (teamId: number, id: number, b: ContactFields) => req<TeamContacts>('PUT', `/teams/${teamId}/contacts/${id}`, b),
  removeTeamContact: (teamId: number, id: number) => req<TeamContacts>('DELETE', `/teams/${teamId}/contacts/${id}`),
  inviteTeamContact: (teamId: number, id: number, note: string) => req<TeamContacts>('POST', `/teams/${teamId}/contacts/${id}/invite`, { note }),
  createPlayer: (teamId: number, p: Partial<Player>) => req<Player>('POST', `/teams/${teamId}/players`, p),
  updatePlayer: (p: Player) => req<Player>('PUT', `/players/${p.id}`, p),
  deletePlayer: (id: number) => req('DELETE', `/players/${id}`),
  importPlayers: (teamId: number, players: Partial<Player>[], replace: boolean) =>
    req<{ imported: number }>('POST', `/teams/${teamId}/players/import`, { players, replace }),

  createTag: (t: Partial<Tag>) => req<Tag>('POST', '/tags', t),
  updateTag: (t: Tag) => req<Tag>('PUT', `/tags/${t.id}`, t),
  deleteTag: (id: number) => req('DELETE', `/tags/${id}`),

  uploadImage: (b: { data: string; width: number; height: number }) => req<{ id: number }>('POST', '/images', b),
  /** Sends a video file as it is, reporting how many of its bytes have gone. Given up when `signal` is aborted. */
  uploadVideo: (file: File, onProgress: (sent: number, of: number) => void, signal?: AbortSignal) =>
    new Promise<{ id: number }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/videos');
      xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded, e.total);
      xhr.onabort = () => reject(new Error('The upload was cancelled.'));
      if (signal?.aborted) return reject(new Error('The upload was cancelled.'));
      signal?.addEventListener('abort', () => xhr.abort(), { once: true });
      xhr.onerror = () => reject(new Error('The upload was interrupted. Check your connection and try again.'));
      xhr.onload = () => {
        let data: { id?: number; error?: string } = {};
        try {
          data = JSON.parse(xhr.responseText);
        } catch {
          /* not JSON */
        }
        if (xhr.status === 401) window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
        if (xhr.status >= 200 && xhr.status < 300 && data.id) resolve({ id: data.id });
        else reject(new Error(data.error || `The upload failed (${xhr.status}).`));
      };
      xhr.send(file);
    }),

  resources: () => req<Resource[]>('GET', '/resources'),
  /** Files a resource under teams: the whole set for it. None is every team in the account. */
  setResourceTeams: (key: string, team_ids: number[]) => req<Resource[]>('PUT', '/resources/teams', { key, team_ids }),
  addResource: (b: { kind: Resource['kind']; title: string; url?: string; file_id?: number; /** The team it is filed under. */ team_id?: number }) => req<Resource[]>('POST', '/resources', b),
  renameResource: (id: number, title: string) => req<Resource[]>('PUT', `/resources/${id}`, { title }),
  // Player profiles: check-ins, skills and tagged videos. For the coaches.
  profiles: (teamId: number) => req<ProfileSummary>('GET', `/teams/${teamId}/profiles`),
  saveProfileSettings: (teamId: number, b: { scale: SkillScale; skills: { id?: number; name: string }[] }) => req<ProfileSummary>('PUT', `/teams/${teamId}/profiles/settings`, b),
  profile: (teamId: number, playerId: number) => req<PlayerProfile>('GET', `/teams/${teamId}/profiles/${playerId}`),
  addCheckin: (teamId: number, playerId: number, b: CheckinDraft) => req<PlayerProfile>('POST', `/teams/${teamId}/profiles/${playerId}/checkins`, b),
  saveCheckin: (teamId: number, playerId: number, id: number, b: CheckinDraft) => req<PlayerProfile>('PUT', `/teams/${teamId}/profiles/${playerId}/checkins/${id}`, b),
  deleteCheckin: (teamId: number, playerId: number, id: number) => req<PlayerProfile>('DELETE', `/teams/${teamId}/profiles/${playerId}/checkins/${id}`),
  milestones: (teamId: number) => req<Milestone[]>('GET', `/teams/${teamId}/milestones`),
  addMilestone: (teamId: number, b: MilestoneDraft) => req<MilestoneSaved>('POST', `/teams/${teamId}/milestones`, b),
  saveMilestone: (teamId: number, id: number, b: MilestoneDraft) => req<MilestoneSaved>('PUT', `/teams/${teamId}/milestones/${id}`, b),
  /** One player's part of a milestone report. With no note and no ratings, their part is taken out. */
  saveMilestonePlayer: (teamId: number, id: number, playerId: number, b: { note: string; note_html?: string; ratings: Record<string, number> }) => req<MilestoneSaved>('PUT', `/teams/${teamId}/milestones/${id}/players/${playerId}`, b),
  deleteMilestone: (teamId: number, id: number) => req<MilestoneSaved>('DELETE', `/teams/${teamId}/milestones/${id}`),
  tagVideo: (teamId: number, playerId: number, b: { kind: 'resource' | 'clip'; ref: string }) => req<PlayerProfile>('POST', `/teams/${teamId}/profiles/${playerId}/videos`, b),
  shareTaggedVideo: (teamId: number, playerId: number, id: number, shared: boolean) => req<PlayerProfile>('PUT', `/teams/${teamId}/profiles/${playerId}/videos/${id}`, { shared }),
  untagVideo: (teamId: number, playerId: number, id: number) => req<PlayerProfile>('DELETE', `/teams/${teamId}/profiles/${playerId}/videos/${id}`),
  /** Names a resource by its key: one that is only attached to a drill can be named this way too. */
  nameResource: (key: string, title: string) => req<Resource[]>('PUT', '/resources/name', { key, title }),
  importResources: (items: { title: string; url: string; tag_ids: number[] }[], team_id?: number) => req<{ added: number; updated: number; resources: Resource[] }>('POST', '/resources/import', { team_id, items }),
  resourcePeople: () => req<ResourcePeople>('GET', '/resources/people'),
  sendResource: (key: string, b: { user_ids: number[]; emails: string[]; note: string }) =>
    req<{ mailed: number; messaged: number; failed: string[]; total: number }>('POST', '/resources/send', { key, ...b }),
  tagResource: (key: string, tag_ids: number[]) => req<Resource[]>('PUT', '/resources/tags', { key, tag_ids }),
  /** Puts categories on several resources at once, or takes them off, leaving their others alone. */
  tagResources: (keys: string[], b: { add?: number[]; remove?: number[] }) => req<Resource[]>('PUT', '/resources/tags/many', { keys, ...b }),
  deleteResource: (id: number) => req<Resource[]>('DELETE', `/resources/${id}`),

  plays: () => req<Play[]>('GET', '/plays'),
  play: (id: number) => req<Play>('GET', `/plays/${id}`),
  createPlay: (b: { sport_id: number; name?: string; category?: string; from_play_id?: number }) => req<Play>('POST', '/plays', b),
  updatePlay: (p: Play) => req<Play>('PUT', `/plays/${p.id}`, p),
  /** Reads a play printed as a PDF by another play designer into a new play. `file` is the PDF as base64. */
  importPlayPdf: (b: { sport_id: number; file: string; name: string }) => req<{ play: Play; steps: number; left_out: number; unknown: number }>('POST', '/plays/import-pdf', b),
  deletePlay: (id: number) => req('DELETE', `/plays/${id}`),

  drills: () => req<Drill[]>('GET', '/drills'),
  createDrill: (d: Partial<Drill>) => req<Drill>('POST', '/drills', d),
  updateDrill: (d: Drill) => req<Drill>('PUT', `/drills/${d.id}`, d),
  deleteDrill: (id: number) => req('DELETE', `/drills/${id}`),
  favoriteDrill: (id: number, on: boolean) => req('PUT', `/drills/${id}/favorite`, { on }),

  /** A person's own link to a team's schedule, for their calendar app. A coach names the team by number, anyone else by its page. */
  calendarLink: (team: number | string, coach: boolean) =>
    req<{ url: string; preview?: boolean }>('GET', `${coach ? '/teams' : '/family/teams'}/${team}/calendar-link?tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || '')}`),
  resetCalendarLink: (team: number | string, coach: boolean) => req<{ url: string }>('POST', `${coach ? '/teams' : '/family/teams'}/${team}/calendar-link/reset`),
  plans: (teamId: number, kind: PlanKind, templates = false) =>
    req<PlanSummary[]>('GET', `/plans?team_id=${teamId}&kind=${kind}&templates=${templates ? 1 : 0}`),
  plansFull: async (teamId: number, kind: PlanKind) =>
    (await req<Plan[]>('GET', `/plans?team_id=${teamId}&kind=${kind}&full=1`)).map(withKeys),
  plan: async (id: number) => withKeys(await req<Plan>('GET', `/plans/${id}`)),
  createPlan: (p: {
    team_id: number;
    kind?: PlanKind;
    title?: string;
    date?: string;
    start_time?: string;
    location?: string;
    is_template?: boolean;
    is_game?: boolean;
    from_plan_id?: number;
    /** The calendar event it is for: the two stay together however the plan is edited. */
    event_id?: number;
  }) => req<Plan>('POST', '/plans', p),
  notifyGame: (planId: number) => req<{ ok: true }>('POST', `/plans/${planId}/notify`, {}),
  /** The message telling the team about a game, as it would go out, and the groups it would go to. Nothing is sent. */
  previewGameNotice: (planId: number) => req<{ title: string; body: string; to: Audience[] }>('POST', `/plans/${planId}/notify`, { preview: true }),
  /** Whether a plan's notes go on its printed sheet. */
  printNotes: (id: number, on: boolean) => req<{ ok: true }>('PUT', `/plans/${id}/print-notes`, { on }),
  savePlan: (p: Plan) =>
    req<Plan>('PUT', `/plans/${p.id}`, { ...p, items: p.items.map(({ key: _key, ...rest }: Item) => rest) }),
  /** With `event`, the calendar event the plan was made for comes off the schedule with it. */
  /** Parts a plan from the calendar event it was made for, so both show on the schedule. */
  separatePlan: (id: number) => req<{ ok: boolean }>('PUT', `/plans/${id}/separate`, {}),
  deletePlan: (id: number, event = false) => req('DELETE', `/plans/${id}${event ? '?event=1' : ''}`),
};

/** One day of outgoing email, for the system administrator. */
export interface EmailDay {
  day: string;
  count: number;
  unsent: number;
}
export interface EmailLogMessage {
  id: number;
  to_email: string;
  to_name: string;
  /** Who was signed in when it went out; empty when nobody was. */
  from_name: string;
  subject: string;
  at: string;
  sent: boolean;
}

/** An email that sends itself: who it is for, and what it says. */
export interface MailRuleDraft {
  id?: number;
  name: string;
  /** The state it watches for: one of MailRules.triggers. */
  trigger: string;
  days: number;
  subject: string;
  body: string;
}
export interface MailRule extends Required<MailRuleDraft> {
  enabled: boolean;
  /** How many times it has gone out, and when it last did. */
  sent: number;
  last_sent_at: string | null;
  /** How many people fit it now and have not had it. */
  waiting: number;
}
export interface MailRules {
  rules: MailRule[];
  triggers: { id: string; label: string; days: number; subject: string; body: string }[];
  every_minutes: number;
  can_send: boolean;
}
export interface MailRulePreview {
  subject: string;
  html: string;
  waiting: number;
  people: { name: string; email: string; days: number }[];
}

/** Who a resource can be shared with, and whether this site can send email. */
export interface ResourcePeople {
  mail: boolean;
  people: { id: number; name: string; where: string }[];
}

/** One finished game, as its score only. */
export interface RecordGame {
  plan_id: number;
  date: string;
  opponent: string;
  title: string;
  us: number;
  them: number;
}

/** A game on the schedule with no scoresheet yet. */
export interface UnscoredGame {
  plan_id: number;
  title: string;
  date: string;
  /** "17:30", or empty when the game has no time. */
  start_time: string;
  /** The calendar event it was made for, when it came from the team calendar. */
  event_uid?: string;
  opponent: string;
}

/** A game being scored, as a follower is told of it. */
export interface LiveGame {
  plan_id: number;
  opponent: string;
  /** Whether the team is at home. */
  home: boolean;
  us: number;
  them: number;
  period: number;
  halves: boolean;
}
/** One play of a game being followed, with the score after it. */
export interface LivePlay {
  id: string;
  side: 'us' | 'them';
  type: string;
  /** Who did it, as far as this person may be told. Empty when the play was not given to a player. */
  who: string;
  period: number;
  us: number;
  them: number;
  /** The side it put points on the board for, when it did: an error in some sports scores for the other one. */
  scored?: 'us' | 'them';
  /** An amount that goes with the play: yards, in football. */
  v?: number;
  /** A rebound: whether it was offensive. */
  off?: boolean;
  /** An assist: the id of the shot it set up. */
  shot?: string;
  /** A turnover: how the ball was lost, when that was asked. */
  to_type?: 'pass' | 'dribble' | 'violation' | 'other';
  /** A turnover from before its type was kept: whether it was forced, and by whom. */
  forced?: boolean;
  by?: string;
  fts?: number;
  x?: number;
  y?: number;
  path?: [number, number][];
}
export interface LiveFeed {
  game: LiveGame | null;
  plays: LivePlay[];
}

/** What a team rates its players on: numbers from 1 up to a top, or named levels from the lowest up. */
export type SkillScale = { kind: 'number'; top: number } | { kind: 'words'; words: string[] };
export interface TeamSkill {
  id: number;
  name: string;
}
/** A level given in a skill, with how many levels the scale had when it was given. */
export interface SkillLevel {
  level: number;
  top: number;
}
/** The team's skills and scale, and the latest about each player, for the roster. */
export interface ProfileSummary {
  scale: SkillScale;
  skills: TeamSkill[];
  players: { player_id: number; last: { date: string; note: string } | null; latest: Record<string, SkillLevel> }[];
  /** The team's average in each skill, as a share of the scale from 0 to 1. */
  average: Record<string, number>;
}
/** The parts of a team that follow its sport, each of which can be moved to another sport by itself. */
export type SportPart = 'name' | 'library' | 'playbook' | 'scoring' | 'game';
/** What goes when a team is deleted. */
export interface TeamDeletion {
  name: string;
  /** How many days it can still be brought back for. */
  keep_days: number;
  players: number;
  practices: number;
  games: number;
  homework: number;
  templates: number;
  notes: number;
  videos: number;
  followers: number;
  helpers: number;
  /** Uploaded pictures and videos that are this team's alone. */
  files: number;
  file_bytes: number;
}
/** A team that was deleted and has not been removed for good yet. */
export interface DeletedTeam {
  id: number;
  name: string;
  season: string;
  sport: string;
  deleted_at: string;
  deleted_by: string;
  owner: string;
  organization: string;
  players: number;
  days_left: number;
}
/** A note as it is sent to be saved. */
export interface CheckinDraft {
  date: string;
  subject?: string;
  note: string;
  note_html?: string;
  ratings: Record<string, number>;
}
/** A dated note about a player, with or without ratings. */
export interface Checkin {
  id: number;
  date: string;
  /** A few words on what it is about. '' when it was given none. */
  subject: string;
  /** The note's words, plain. */
  note: string;
  /** The note as it was written, with its bold, italics and lists. '' for a note written plain. */
  note_html: string;
  ratings: Record<string, number>;
  top: number;
  by: string;
  /** The milestone report it was written in, and that report's name. 0 and '' for one written by itself. */
  milestone_id?: number;
  milestone?: string;
}
/** A milestone report: a named set of notes and ratings written together for the players a coach picked. */
export interface Milestone {
  id: number;
  name: string;
  /** The coach's note on the milestone as a whole. */
  note: string;
  date: string;
  by: string;
  /** The players it is for, in the order they are gone through. */
  player_ids: number[];
  /** What has been written for each player so far, by player id. */
  entries: Record<string, Checkin>;
}
export interface MilestoneSaved {
  id: number;
  milestones: Milestone[];
}
export interface MilestoneDraft {
  name: string;
  note: string;
  date: string;
  player_ids: number[];
}
/** A video a player is tagged in: something from Resources, or a clip from the Filmroom. */
export interface TaggedVideo {
  id: number;
  kind: 'resource' | 'clip';
  ref: string;
  title: string;
  /** For one from Resources: a link or an uploaded video, and where it is. */
  resource?: 'link' | 'video';
  url?: string;
  file_id?: number | null;
  seconds?: number;
  /** Whether this player's family can see it. */
  shared: boolean;
  created_at: string;
}
export interface PlayerProfile {
  player_id: number;
  checkins: Checkin[];
  videos: TaggedVideo[];
}
