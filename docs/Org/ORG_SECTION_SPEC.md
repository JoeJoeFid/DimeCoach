# DimeCoach Organization Section: Build Spec

This document is the handoff for building the organization section of DimeCoach. It targets people who run youth sports programs. The `mockups/` folder beside this file holds the ten screen mockups as HTML source. Treat them as the visual and content reference, not as code to copy. They depend on a design tool runtime and will not render on their own.

## Who this is for

- A director running a single sport club (for example basketball with A, B, C teams across age groups).
- A director or small group running several sports with divisions, age groups, and genders.

They need to manage leagues, rosters, and coaches, and to message different groups easily. The experience must be very intuitive despite the amount there is to manage.

## Decisions already made

1. Build for in-house leagues first. The director forms teams, schedules games between them, and tracks standings.
2. Club and travel teams are a fast follow, so the data model must support them from the start (team level such as A, B, C, external opponents, tournaments).
3. No payments in this version. Fee status is tracked by hand as paid, unpaid, or waived.
4. Rosters come in three ways: spreadsheet upload, adding a player by hand, and a registration form the director creates.
5. Parent access is variable per organization and uses the existing parent portal concept.
6. Both account models are supported. An organization can pay for coach seats, and an independent coach can link an existing account. The organization's tier can unlock features such as streaming.
7. Out of scope for now: text messaging, payments, and any decision about how much child data to collect.

## Core model: one tree drives everything

Organization > Program > Division > Team

- Program: a sport plus a season (Winter 2027 Basketball).
- Division: grade or age, gender, and optional level (5th Grade Boys).
- Team: belongs to one division. Has a name, color, and optional level.
- People (players, guardians, coaches, coordinators) attach to a node in the tree with a role.

Every screen filters by a node in this tree. The same tree is the audience picker for messages and the scope for roles. Shallow organizations can ignore levels they do not need.

### Suggested entities

- Organization: name, plan tier, seat count, portal access level.
- Program: organization, sport, season name, start and end dates, status (setting up, active, archived).
- Division: program, name, grouping type (grade, age, custom), gender, level, capacity, standings on or off.
- Team: division, name, color, level.
- Player: organization, first name, last name, division, team (nullable), source (registration, upload, manual), fee status, rating (optional), request flags.
- Guardian: name, email, phone, linked to one or more players.
- Membership: user, role, tree node (organization, program, division, or team), account type (organization seat or linked own account), status (invited, active).
- Venue and time slot: name, day, start, end.
- Game: division, home team, away team or external opponent name, venue, start time, status, scores.
- Registration form: program, open and close dates, question toggles, custom questions, share slug.
- Registration submission: form, player, guardian, answers, waitlist flag.
- Message: sender, audience definition (tree nodes plus role filter), subject, body, channels, scheduled time, delivery and open counts.
- Shared item: division or program, practice plan or play reference, per coach usage.

## Navigation

1. Home
2. Programs (includes the setup wizard and team formation)
3. People (tabs: Players, Guardians, Coaches)
4. Schedule
5. Messages
6. Registration
7. Settings

A scope switcher at the top (All, a program, a division) filters every page.

## Screens (see mockups folder)

| File | Screen | Purpose |
| --- | --- | --- |
| Main.dc.html | Home | "Needs your attention" list with one action per item, key counts, coaching activity, this week. |
| Setup.dc.html | Setup wizard | Four steps: sport and season, divisions (grade by gender grid with team counts), add people, review. Generates divisions and empty teams. |
| Programs.dc.html | Programs | Tree on the left, selected division detail on the right with teams, coach, player count, record, practice plan status, and items shared with that division's coaches. |
| Teams.dc.html | Team formation | Unassigned pool beside team columns. Shows rating, request flags, live count and average rating per team, and an auto balance action. Drag and drop plus click to place. |
| People.dc.html | People, Players tab | Directory with search, filters, upload result banner with duplicate review, and bulk actions (move to team, message guardians, change division). |
| Coaches.dc.html | People, Coaches tab | Seat usage, locked feature upsell, coach table with account type and invite status, teams missing a head coach, invite form. |
| Registration.dc.html | Registration | Share link and QR code, question toggles, signups by division against capacity with waitlist, manual fee status summary. |
| Schedule.dc.html | Schedule | Games by day with status, conflict banner, standings with an on or off switch per division, venues and time slots, schedule generator entry point. |
| Messages.dc.html | Message composer | Step 1 audience from the tree plus role (guardians, coaches, both) and saved groups. Step 2 templates, subject, body, merge fields. Step 3 recipient count, channels, send, schedule, test. Recent messages with open counts. |
| Settings.dc.html | Settings | Parent portal level (messages only, view, interactive), scoped roles table, plan tiers. |

## Key behaviors

- Home lists only things that need action. Each item links straight to the screen that fixes it.
- All three roster intake paths place players in an unassigned pool for their division.
- Spreadsheet upload has column mapping and duplicate detection with a review step.
- Auto balance assigns the remaining pool to teams, evening out player count first and total rating second.
- The schedule generator creates a round robin from teams, dates, and venue time slots. Manual editing follows. Version one does not need constraint solving.
- The schedule warns about a game with no venue, a double booked venue, and a coach whose teams play at the same time.
- Cancelling or moving a game opens a prefilled message to both teams.
- Standings can be turned off per division.
- The composer always shows the recipient count before sending. Sending is disabled at zero.
- Coaches can message only their own teams.
- Messaging channels in this version are email and the parent portal.
- Registration sends signups to a waitlist once a division reaches capacity.

## Roles (scoped to a tree node)

| Role | Reach | Can do |
| --- | --- | --- |
| Owner | Whole organization | Everything, including billing and deleting programs |
| Admin | Whole organization | Everything except billing |
| Program director | One sport and season | Divisions, teams, schedule, registration, messages |
| Division coordinator | One division | Rosters, coach assignments, schedule, messages |
| Head coach | Their teams | Roster view, scores, team messages, all coaching tools |
| Assistant or team manager | Their teams | Roster view, scores, team messages |

## Accounts and tiers

- Organization seat: the organization pays, and the coach inherits the organization's tier features.
- Linked own account: the coach keeps a personal subscription and does not use a seat.
- A coach with both gets the larger of the two feature sets.
- Locked features are shown with an upgrade prompt instead of being hidden.
- Tier names in the mockups (Starter, Club, League) and their contents are placeholders. Prices are not set.

## Differentiator to protect

The coaching tools already exist in DimeCoach (practice plans, playbook, stats, Filmroom). The organization section should let a director push practice plans and plays to every coach in a division, see which teams have a plan this week, and view stats across teams. This is the reason to choose DimeCoach over a registration platform.

## Phasing

1. Phase 1, in-house league: tree and setup wizard, people directory, three intake paths, team formation, coach invites and seats, email messaging, schedule generator, standings, settings.
2. Phase 2, club teams: team levels, tryout evaluations, external opponents, tournaments.
3. Phase 3: payments through Stripe, text messaging, deeper portal features.

## Notes on the mockups

- The visual style (dark navy sidebar, orange accent) was chosen without seeing the current DimeCoach interface. Match the existing app's design system where they differ.
- All names, counts, and the organization "Riverside Youth Sports" are sample data.
- The three parent portal levels are an assumption about the existing portal and should be reconciled with how it works today.
