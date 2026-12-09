// The signs on the Team page's tabs: drawn for this page alone, where the plain signs of the
// other tab bars said too little. White lines with one part filled in the accent colour.
import type { ReactNode } from 'react';
import { SportMarks } from './SportIcon';

export const Sign = ({ children }: { children: ReactNode }) => (
  <svg className="toptabs-sign team-sign" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.700" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

/** Team info and roster: three players, the one in front in the team's shirt. */
export const RosterSign = () => (
  <Sign>
    {/* The two behind: a head and a shoulder each. */}
    <path d="M5.200 9.200a2.100 2.100 0 1 0 0-4.200 2.100 2.100 0 0 0 0 4.200ZM18.800 9.200a2.100 2.100 0 1 0 0-4.200 2.100 2.100 0 0 0 0 4.200ZM1.800 16.500v-2.300c0-1.500 1.100-2.600 2.700-2.900M22.200 16.500v-2.300c0-1.500-1.100-2.600-2.700-2.900" />
    <path d="M12 7.300a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z" />
    {/* The shirt: shoulders, short sleeves, and a round neck. */}
    <path className="ts-accent" d="M9.400 9.500a2.600 2.600 0 0 0 5.200 0l3.600 1.700v3.600h-2.200V21H8v-6.200H5.800v-3.600Z" />
  </Sign>
);

/** Coaches and helpers: a whistle being blown. */
export const WhistleSign = () => (
  <Sign>
    <path d="M8.300 20.500a5.300 5.300 0 1 0 0-10.600 5.300 5.300 0 0 0 0 10.600Z" />
    {/* The mouthpiece, off the top of it. */}
    <path d="M8.300 9.900h13.200v3.700h-8.200" />
    <path d="M8.300 15.200h.01" strokeWidth="2.600" />
    {/* The sound of it. */}
    <path className="ts-accent-line" d="M13.500 6.300l-.6-3M16.300 6.500l1.200-2.700M18.800 7.500l2.200-1.800" />
  </Sign>
);

/** Parents and family: two grown-ups, and a child in front of them. */
export const FamilySign = () => (
  <Sign>
    <path d="M7.300 9.300a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM16.700 9.300a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" />
    <path d="M2 19.500c.2-4.400 2.200-7 5.300-7 .9 0 1.700.2 2.400.6M22 19.500c-.2-4.400-2.200-7-5.300-7-.9 0-1.700.2-2.400.6" />
    <path d="M12 15.200a2.200 2.200 0 1 0 0-4.400 2.200 2.200 0 0 0 0 4.400Z" />
    <path className="ts-accent" d="M8 21c.3-2.600 1.800-4 4-4s3.700 1.400 4 4Z" />
  </Sign>
);

/** Opponents: a crest with the ball of the team's sport on it. */
export const OpponentsSign = ({ sport }: { sport: string | undefined }) => (
  <Sign>
    <path d="M12 2.300l8.200 2.900v6.200c0 5-3.300 8.600-8.200 10.300-4.900-1.700-8.200-5.300-8.200-10.300V5.200Z" />
    {/* The ball, small, in the middle of it. */}
    <g transform="translate(6.600 5.200) scale(0.450)" strokeWidth="2.700">
      <SportMarks sport={sport} />
    </g>
  </Sign>
);

/** Access and permissions: a padlock, its keyhole in the accent colour. */
export const AccessSign = () => (
  <Sign>
    <path d="M7.800 10.500V7.200a4.200 4.200 0 0 1 8.400 0v3.300" />
    <path d="M6 10.500h12a1.500 1.500 0 0 1 1.500 1.500v8a1.500 1.500 0 0 1-1.500 1.500H6A1.500 1.500 0 0 1 4.500 20v-8A1.500 1.500 0 0 1 6 10.500Z" />
    <path className="ts-accent" d="M12 16.200a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3ZM12 16.200v2.300" />
  </Sign>
);

/** Schedule integration: a calendar that is kept in step with another, its two arrows in the accent colour. */
export const SyncSign = () => (
  <Sign>
    <path d="M5 5.500h14A1.500 1.500 0 0 1 20.500 7v12.500A1.500 1.500 0 0 1 19 21H5a1.500 1.500 0 0 1-1.500-1.500V7A1.500 1.500 0 0 1 5 5.500ZM3.500 9.800h17M8 3.300v3.700M16 3.300v3.700" />
    <path className="ts-accent-line" d="M8.900 15.400a3.200 3.200 0 0 1 5.600-2.100M15.100 15.400a3.200 3.200 0 0 1-5.600 2.100M14.700 11.300v2.100h-2.100M9.300 19.500v-2.100h2.100" />
  </Sign>
);

// ---- The Stats page's tabs, drawn the same way.

/** Season: a chart of bars going up, the tallest in the accent colour. */
export const SeasonSign = () => (
  <Sign>
    <path d="M3 21h18" />
    <path d="M4.800 21v-6.500h3.600V21M10.200 21v-10h3.600v10" />
    <path className="ts-accent" d="M15.600 21V5.500h3.600V21Z" />
    <path className="ts-accent-line" d="M4.500 9.500l5-4 3 2 4.300-4.300" />
  </Sign>
);

/** My stats: one person, with their own small chart. */
export const MyStatsSign = () => (
  <Sign>
    <path d="M9.500 10.300a3.400 3.400 0 1 0 0-6.800 3.400 3.400 0 0 0 0 6.800ZM2.800 20.500c.4-4.300 2.900-6.700 6.700-6.700 1.100 0 2.100.2 3 .6" />
    <path className="ts-accent-line" d="M14.500 20.500v-2.800M17.800 20.500v-5.800M21.100 20.500v-9" strokeWidth="2.300" />
  </Sign>
);

/** From parents: a tray, and something coming into it. */
export const FromParentsSign = () => (
  <Sign>
    <path d="M3.500 13.500l2.300-7.200A1.500 1.500 0 0 1 7.200 5.300h1.600M20.500 13.500l-2.300-7.200a1.500 1.500 0 0 0-1.400-1h-1.600M3.500 13.500h4.700l1.300 2.500h5l1.300-2.500h4.700v5.500a1.500 1.500 0 0 1-1.500 1.500H5A1.500 1.500 0 0 1 3.500 19Z" />
    <path className="ts-accent-line" d="M12 2.500v8.300M8.800 7.800l3.200 3.200 3.200-3.200" strokeWidth="2.100" />
  </Sign>
);

/** Scoring setup: three sliders, their knobs in the accent colour. */
export const SetupSign = () => (
  <Sign>
    <path d="M3.500 6.500h8.700M17.800 6.500h2.700M3.500 12h2.700M11.800 12h8.700M3.500 17.500h10.700M19.800 17.500h.7" />
    <path className="ts-accent" d="M15 9.300a2.800 2.800 0 1 0 0-5.600 2.800 2.800 0 0 0 0 5.600ZM9 14.800a2.800 2.800 0 1 0 0-5.600 2.800 2.800 0 0 0 0 5.600ZM17 20.300a2.800 2.800 0 1 0 0-5.600 2.800 2.800 0 0 0 0 5.600Z" />
  </Sign>
);

/** Selected games: a list with a tick against it. */
export const SelectedSign = () => (
  <Sign>
    <path d="M12.500 20.500H6A1.500 1.500 0 0 1 4.500 19V5A1.500 1.500 0 0 1 6 3.500h12A1.500 1.500 0 0 1 19.500 5v6.500M8.300 8h7.400M8.300 12h4.200" />
    <path className="ts-accent-line" d="M13.300 17.600l2.700 2.700 5.200-5.600" strokeWidth="2.400" />
  </Sign>
);

/** Not scored yet: a clock, its hands in the accent colour. */
export const WaitingSign = () => (
  <Sign>
    <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z" />
    <path className="ts-accent-line" d="M12 7v5.300l3.400 2.100" strokeWidth="2.400" />
  </Sign>
);

// ---- System administration's tabs, drawn the same way.

/** People: everyone with an account, the one in front in the accent colour. */
export const AccountsSign = () => (
  <Sign>
    <path d="M16.200 9.800a3.100 3.100 0 1 0 0-6.200 3.100 3.100 0 0 0 0 6.200ZM14.800 13.300c.5-.1.900-.1 1.400-.1 3.300 0 5.400 2.200 5.800 6.300" />
    <path className="ts-accent" d="M8.300 11.300a3.300 3.300 0 1 0 0-6.600 3.300 3.300 0 0 0 0 6.600ZM2 20.500c.4-4.100 2.700-6.300 6.300-6.300s5.900 2.200 6.300 6.300Z" />
  </Sign>
);

/** Email: an envelope, its flap in the accent colour. */
export const EmailSign = () => (
  <Sign>
    <path d="M4.500 5.500h15A1.500 1.500 0 0 1 21 7v10a1.500 1.500 0 0 1-1.500 1.500h-15A1.500 1.500 0 0 1 3 17V7a1.500 1.500 0 0 1 1.500-1.500Z" />
    <path className="ts-accent-line" d="M3.800 7.300l8.200 6.200 8.200-6.200" strokeWidth="2.200" />
  </Sign>
);

/** Organizations: two buildings, the door and windows of the tall one in the accent colour. */
export const OrganizationsSign = () => (
  <Sign>
    <path d="M4.500 21V4.500A1.500 1.500 0 0 1 6 3h7.500A1.500 1.500 0 0 1 15 4.500V21M15 9.500h3.500A1.500 1.500 0 0 1 20 11v10M2.500 21h19" />
    <path className="ts-accent" d="M8.300 21v-4h3v4Z" />
    <path className="ts-accent-line" d="M8 7.200h.01M11.500 7.200h.01M8 11.300h.01M11.500 11.300h.01" strokeWidth="2.400" />
  </Sign>
);

/** Content: a folder, and a page in it in the accent colour. */
export const ContentSign = () => (
  <Sign>
    <path d="M3 7a1.500 1.500 0 0 1 1.500-1.500h4.700l2.200 2.300h8.100A1.500 1.500 0 0 1 21 9.300V18.500a1.500 1.500 0 0 1-1.500 1.500h-15A1.500 1.500 0 0 1 3 18.500Z" />
    <path className="ts-accent" d="M8.500 11.300h7v5.400h-7Z" />
  </Sign>
);

/** System: a cog, its hub in the accent colour. */
export const SystemSign = () => (
  <Sign>
    <path d="M12 18.300a6.300 6.300 0 1 0 0-12.600 6.300 6.300 0 0 0 0 12.600ZM12 2.500v3.200M12 18.300v3.200M2.500 12h3.200M18.300 12h3.200M5.300 5.300l2.300 2.300M16.400 16.400l2.300 2.300M5.300 18.700l2.300-2.300M16.400 7.600l2.300-2.300" />
    <path className="ts-accent" d="M12 14.300a2.300 2.300 0 1 0 0-4.600 2.300 2.300 0 0 0 0 4.600Z" />
  </Sign>
);

// ---- The signed-out page's list of what the app does, drawn the same way.

/** Practice plans: a clipboard, its clip in the accent colour. */
export const PracticeSign = () => (
  <Sign>
    <path d="M6.500 5h11A1.500 1.500 0 0 1 19 6.500v13a1.500 1.500 0 0 1-1.500 1.500h-11A1.500 1.500 0 0 1 5 19.500v-13A1.500 1.500 0 0 1 6.500 5ZM8.500 11.500h7M8.500 15h7M8.500 18.200h4" />
    <path className="ts-accent" d="M9.300 3h5.400v3.400H9.300Z" />
  </Sign>
);

/** Drills: a cone in the accent colour, on the floor. */
export const DrillSign = () => (
  <Sign>
    <path d="M3.500 20.500h17" />
    <path className="ts-accent" d="M12 3.500l4.800 14H7.200Z" />
  </Sign>
);

/** Playbook: an X, a run drawn from it, and an O in the accent colour. */
export const PlaybookSign = () => (
  <Sign>
    <path d="M3.500 4l4 4M7.500 4l-4 4M5.500 20.500c0-5.500 4.300-9 12.500-10.300M15.300 6.800l3.400 3.300-3.200 3.300" />
    <path className="ts-accent" d="M17.500 21a2.800 2.800 0 1 0 0-5.600 2.800 2.800 0 0 0 0 5.600Z" />
  </Sign>
);

/** Filmroom: a screen, the play button on it in the accent colour. */
export const FilmSign = () => (
  <Sign>
    <path d="M4.500 5h15A1.500 1.500 0 0 1 21 6.500v11a1.500 1.500 0 0 1-1.500 1.500h-15A1.500 1.500 0 0 1 3 17.500v-11A1.500 1.500 0 0 1 4.500 5Z" />
    <path className="ts-accent" d="M10 8.800l5.300 3.200-5.300 3.200Z" />
  </Sign>
);

/** Live games: a camera, its light on in the accent colour. */
export const LiveSign = () => (
  <Sign>
    <path d="M4.500 7.500h9A1.500 1.500 0 0 1 15 9v6a1.500 1.500 0 0 1-1.500 1.500h-9A1.500 1.500 0 0 1 3 15V9a1.500 1.500 0 0 1 1.500-1.500ZM15 11l6-3v8l-6-3" />
    <path className="ts-accent" d="M7.800 13.800a1.800 1.800 0 1 0 0-3.600 1.800 1.800 0 0 0 0 3.600Z" />
  </Sign>
);

/** Stats: three bars, the tallest in the accent colour. */
export const StatsSign = () => (
  <Sign>
    <path d="M4 20.500v-5.500h3.600v5.500ZM10.200 20.500v-9.500h3.600v9.500Z" />
    <path className="ts-accent" d="M16.400 20.500v-16H20v16Z" />
  </Sign>
);

/** Schedule: a calendar, one day on it in the accent colour. */
export const ScheduleSign = () => (
  <Sign>
    <path d="M5.500 5.500h13A1.500 1.500 0 0 1 20 7v12a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 19V7a1.500 1.500 0 0 1 1.500-1.500ZM4 10h16M8.500 3.500V7M15.500 3.500V7" />
    <path className="ts-accent" d="M12.800 13.300h3.700V17h-3.700Z" />
  </Sign>
);

/** Team chat: a speech bubble, and the answer to it in the accent colour. */
export const ChatSign = () => (
  <Sign>
    <path d="M3 4.500h12v8H8.300L5 15.300V12.500H3Z" />
    <path className="ts-accent" d="M12.500 12.500H21v6h-1.800V21l-2.900-2.500h-3.800Z" />
  </Sign>
);

/** Announcements: a megaphone, the sound of it in the accent colour. */
export const AnnounceSign = () => (
  <Sign>
    <path d="M3 10v4h3.500l7 4.500v-13L6.500 10ZM6.500 14l1 5.500h2.300" />
    <path className="ts-accent-line" d="M16.800 9.500c1.100 1.300 1.100 3.700 0 5M19.300 7c2.300 2.700 2.300 7.300 0 10" strokeWidth="2.200" />
  </Sign>
);
