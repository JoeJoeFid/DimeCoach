// One short tour for each part of the app that has an "i" beside its name. Each ends with where that part leads.
const B = (text, n = 0) => `main button:has-text("${text}") >> nth=${n}`;
const NAV = (text) => `.side-nav a:has-text("${text}") >> nth=0`;
const ORG = '/org/1';
const j = (t, method, url, body) => t.page.evaluate(([m, u, b]) => fetch(u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json()).catch(() => null), [method, url, body]);

export default {
  dashboard: {
    start: '/',
    async run(t) {
      await t.intro('Dashboard', 'Your team at a glance, every time you sign in.');
      await t.say('What is next comes first: your next practice or game, with its time and place.');
      await t.ring('.card:has-text("Next up") >> nth=0', 2400);
      await t.say('Open it to plan it, preview what parents see, or print it for the gym.');
      await t.ring('main a.btn.primary:has-text("Open practice")', 1700);
      await t.ring();
      await t.say('Send an announcement to coaches, parents, family or friends, right from here.');
      await t.scroll('main input[placeholder*="Headline"]');
      await t.type('main input[placeholder*="Headline"]', 'Picture day Saturday', 500);
      await t.ring(B('Send announcement'), 1600);
      await t.ring();
      await t.say('Below: how your practice time is split, and what needs your attention.');
      await t.scroll(B('Category history'));
      await t.click(B('Time by category'), 1500);
      await t.click(B('Needs attention'), 1700);
      await t.next('Where it leads', 'From glance to plan', 'One click takes you from the dashboard into the practice itself.', '/practices');
      await t.say('The full schedule is one click away: every practice, game and event.');
      await t.ring('main .ps-view >> nth=-1', 1800);
      await t.ring();
      await t.say('Open any day to build its plan, minute by minute.', 2200);
      await t.outro('Start every day here.', 'Dashboard');
    },
  },

  schedule: {
    start: '/practices',
    async run(t) {
      await t.intro('Schedule', 'Every practice, game and event for your team.');
      await t.say('Your season in order, with today marked. Each line shows the time, the place and how much is planned.', 3000);
      await t.say('See it as a list or as a month.');
      await t.click(B('Calendar'), 1700);
      await t.click(B('List'), 900);
      await t.say('Narrow it to practices, games or events.');
      await t.click(B('Practices'), 1100);
      await t.click(B('All'), 700);
      await t.say('Add a practice, a game or an event with one button.');
      await t.ring(B('Add event'), 2000);
      await t.ring();
      await t.say('Save a practice you like as a template, and start the next one from it.');
      await t.scroll('main :text("Standard Tuesday") >> nth=0');
      await t.ring('main :text("Standard Tuesday") >> nth=0', 2000);
      await t.ring();
      await t.next('Where it leads', 'Open a day and plan it', 'Each line opens into a practice you build from your drills.', null);
      await t.say('Press View on any practice to open its plan.');
      await t.click('main a.ps-view >> nth=-1', 1600);
      await t.say('Drop in drills, set the minutes, then share it or print it.', 2600);
      await t.ring('main a:has-text("Print"), main button:has-text("Print") >> nth=0', 1500);
      await t.outro('Plan the season one day at a time.', 'Schedule');
    },
  },

  homework: {
    start: '/homework',
    async run(t) {
      await t.intro('Homework', 'Work for players to do away from practice.');
      await t.say('Each sheet is built like a practice: a list of drills with notes and minutes.', 2600);
      await t.ring('main .card:has-text("Weekly homework") >> nth=0', 2000);
      await t.ring();
      await t.say('Open one to see or change what is on it.');
      await t.click('main a.btn.primary:has-text("View") >> nth=0', 2200);
      await t.say('Give it to the whole team, or to the players who need it, and set a due date.', 2800);
      await t.page.goBack();
      await t.wait(900);
      await t.say('Start a new sheet any time.');
      await t.ring(B('Add homework'), 1700);
      await t.next('Where it leads', 'Parents see it at home', 'Assigned homework shows on the team’s page for families.', '/portal/preview__parent__1?tab=homework');
      await t.say('This is the parent’s view: the homework set for their player, ready to open.', 3200);
      await t.click('main button:has-text("Weekly homework"), main .card:has-text("Weekly homework") >> nth=0', 2200);
      await t.outro('Practice does not stop at the gym door.', 'Homework');
    },
  },

  playbook: {
    start: '/playbook',
    async run(t) {
      await t.intro('Playbook', 'Draw your plays step by step, and keep them in one place.');
      await t.say('Every play you have drawn, sorted by category and by your own tags.', 2600);
      await t.click(B('Half court sets'), 1200);
      await t.click(B('All'), 600);
      await t.say('Open a play to see it move, one step at a time.');
      await t.click('main :text("Horns flex") >> nth=0', 2600);
      await t.say('Each step has its own picture and note. Press play to watch it run.', 3000);
      await t.click('main button:has-text("Watch the play") >> nth=0', 3200);
      await t.go('/playbook');
      await t.say('Start a new one from a blank court.');
      await t.ring(B('New play'), 1700);
      await t.next('Where it leads', 'Teach it in practice', 'Attach a play to a drill, and it prints with your practice plan.', '/library');
      await t.say('Open a drill, and attach a play from your playbook.');
      await t.click('main .drill-card-main:has-text("5-on-5 half court")', 1300);
      await t.scroll('.modal select >> nth=0');
      await t.ring('.modal select >> nth=0', 2400);
      await t.ring();
      await t.say('The drill always shows the play as it is now, in the plan and on paper.', 2600);
      await t.outro('Draw it once. Teach it all season.', 'Playbook');
    },
  },

  resources: {
    start: '/resources',
    async run(t) {
      await t.intro('Resources', 'Every link, picture and video in one place.');
      await t.say('Videos you found, diagrams you made, pictures from the gym: all kept here.', 2600);
      await t.say('Show just links, pictures or videos, or search by name.');
      await t.click(B('Links'), 1300);
      await t.click(B('All'), 600);
      await t.say('Add a link, or upload a picture or a video.');
      await t.click(B('Resource'), 2000);
      await t.page.keyboard.press('Escape');
      await t.wait(500);
      await t.say('Share one with another coach, or with your team’s families.');
      await t.ring('main .res-share >> nth=0', 1900);
      await t.ring();
      await t.next('Where it leads', 'Put it inside a drill', 'A resource attached to a drill travels with it into every practice.', '/library');
      await t.say('Open a drill and choose from your resources.');
      await t.click('main .drill-card-main:has-text("Shell drill")', 1300);
      await t.click('.modal button:has-text("Choose from resources")', 2400);
      await t.say('Pictures print under the drill’s notes. Links and videos open from the plan.', 2800);
      await t.outro('Save it once. Find it when you need it.', 'Resources');
    },
  },

  filmroom: {
    start: '/filmroom',
    async run(t) {
      await t.intro('Filmroom', 'Your team’s game film, and what you make from it.');
      await t.say('Three shelves: whole game videos, the clips you cut from them, and cuts that join clips together.', 3000);
      await t.click(B('Clips'), 1300);
      await t.click(B('Cuts'), 1300);
      await t.click(B('Game videos'), 900);
      await t.say('Game video arrives here by itself when you save a broadcast.', 2600);
      await t.ring('main .empty, main .card:has-text("No game video yet") >> nth=0', 2200);
      await t.ring();
      await t.say('Join your best clips into one cut to show the team.');
      await t.ring('main a:has-text("Create a new cut")', 2000);
      await t.next('Where it leads', 'It starts with a broadcast', 'Go live from a game, save it, and the film is waiting here.', '/practices');
      await t.say('Add a game to your schedule, then open it on game day.');
      await t.ring(B('Add event'), 2400);
      await t.ring();
      await t.say('From the game you can keep score and broadcast it. Saved video lands in the Filmroom.', 3400);
      await t.outro('Film the game. Teach from the clips.', 'Filmroom');
    },
  },

  team: {
    start: '/teams',
    async run(t) {
      await t.intro('Team', 'Your team’s details and the people around it.');
      await t.say('Start with the basics: the name, the season, a logo and your roster.', 2400);
      await t.ring('main .card:has-text("Roster") >> nth=0', 2200);
      await t.ring();
      await t.say('Type players in, or upload a spreadsheet.');
      await t.ring(B('Upload roster'), 1700);
      await t.ring();
      await t.say('Bring in assistant coaches and helpers, and choose what each can do.');
      await t.click(B('Coaches & helpers'), 2200);
      await t.say('Add parents, family and friends, and link each one to their player.');
      await t.click(B('Parents & family'), 2200);
      await t.say('Decide what each group can see on the team’s page.');
      await t.click(B('Access & permissions'), 2400);
      await t.next('Where it leads', 'See it as a parent does', 'Preview the team’s page before you invite anyone.', null);
      await t.say('Press Preview portal to stand in a parent’s shoes.');
      await t.click(B('Preview portal'), 2400);
      await t.say('This is exactly what a parent finds. Nothing you do here is saved.', 3000);
      await t.click('.fam-preview button:has-text("Friend")', 1800);
      await t.outro('Set the team up once. Everyone is in the loop.', 'Team');
    },
  },

  stats: {
    start: '/stats',
    async run(t) {
      await t.intro('Stats', 'Your team’s numbers, game by game.');
      await t.say('Season adds up every game you score: team totals, each player, and charts over time.', 3000);
      await t.say('My stats holds games you tracked on your own.');
      await t.click(B('My stats'), 1800);
      await t.say('From parents shows what family members tracked for their own player.');
      await t.click(B('From parents'), 1800);
      await t.say('Scoring setup chooses what you count, so the buttons match how you coach.');
      await t.click(B('Scoring setup'), 2600);
      await t.click(B('Season'), 900);
      await t.next('Where it leads', 'Stats come from scoring a game', 'Keep score on game day and these pages fill themselves in.', '/practices');
      await t.say('Add a game to your schedule.');
      await t.ring(B('Add event'), 2400);
      await t.ring();
      await t.say('Open it on game day and go to Score. Every tap becomes a stat here.', 3400);
      await t.outro('Score the game. The numbers follow.', 'Stats');
    },
  },

  categories: {
    start: '/tags',
    async run(t) {
      await t.intro('Categories', 'The skills you tag drills with, and how much time each should get.');
      await t.say('Each category has a color that follows it through drills, plans and charts.', 2600);
      await t.ring('main .swatch >> nth=0', 1500);
      await t.ring();
      await t.say('Set a target: the share of practice time you want each one to get.');
      await t.ring('main input.pct >> nth=1', 1700);
      await t.ring();
      await t.say('Add your own, such as free throws or press break.');
      await t.type('main input[placeholder*="New category"]', 'Free throws', 500);
      await t.ring(B('Add category'), 1600);
      await t.next('Where it leads', 'See where practice time goes', 'Tag drills, and the dashboard shows your time against your targets.', '/');
      await t.scroll(B('Time by category'));
      await t.say('The dashboard adds up the minutes in every category you planned.');
      await t.click(B('Time by category'), 2600);
      await t.say('Too little defense this month? You will see it here before the season does.', 2800);
      await t.outro('Coach on purpose, not by habit.', 'Categories');
    },
  },

  chat: {
    start: '/chat',
    async run(t) {
      await t.intro('Chat', 'Talk with your team and with other coaches.');
      await t.say('Every team gets a chat of its own. Yours is ready on the left.', 2400);
      await t.ring('main .chat-row >> nth=0', 1700);
      await t.ring();
      await t.say('Write a message and send it. Everyone in the chat sees it at once.');
      await t.type('main input[placeholder*="Message"], main textarea[placeholder*="Message"] >> nth=0', 'Great work tonight. Same time Thursday!', 500);
      await t.click('main .chat-send', 1800);
      await t.say('Details shows who is in the chat, and lets you add people.');
      await t.click(B('Details'), 2200);
      await t.page.keyboard.press('Escape');
      await t.say('Start a new chat with any coach, or a small group.');
      await t.click(B('New chat'), 2200);
      await t.page.keyboard.press('Escape');
      await t.next('Where it leads', 'Bring the families in', 'Choose whether parents, family and friends are in the team’s chat.', '/teams?tab=access');
      await t.say('Under Team, Access & permissions decides who can join the conversation.', 3000);
      await t.wait(1500);
      await t.outro('One place to talk. No group texts.', 'Chat');
    },
  },

  messages: {
    start: '/messages',
    async run(t) {
      await t.intro('Messages', 'Your inbox: everything sent to you, in one list.');
      await t.say('Notes from other coaches, news from your organization, and things the app tells you.', 2800);
      await t.say('Open one to read it.');
      await t.click('main .inbox-row >> nth=0', 2400);
      await t.say('Sent keeps what you wrote.');
      await t.click(B('Sent'), 1500);
      await t.click(B('Inbox'), 800);
      await t.say('Settings chooses what reaches you by email, and what stays in the app.');
      await t.click(B('Settings'), 2400);
      await t.page.keyboard.press('Escape');
      await t.say('Write to another coach, or to people on your team.');
      await t.click(B('New message'), 2400);
      await t.page.keyboard.press('Escape');
      await t.next('Where it leads', 'Tell the whole team at once', 'For news everyone should see, send an announcement from the dashboard.', '/');
      await t.scroll('main input[placeholder*="Headline"]');
      await t.say('Pick who it goes to, write it once, and it lands in every inbox.');
      await t.ring('main .card:has(input[placeholder*="Headline"]) >> nth=0', 2800);
      await t.outro('Nothing important gets missed.', 'Messages');
    },
  },

  communities: {
    start: '/communities',
    async run(t) {
      await t.intro('Communities', 'Groups of coaches who share and talk.');
      await t.say('A community is a club, a league or a group of friends who coach.', 2400);
      await t.say('Join one with the code its organizer gave you.');
      await t.ring('main input[placeholder*="code"]', 1800);
      await t.ring();
      await t.say('Or start your own and invite the coaches you know.');
      await t.ring(B('New community'), 1800);
      await t.ring();
      await t.say('Open one to see what is going on inside.');
      await t.click('main :text("Riverside Youth Sports") >> nth=0', 2400);
      await t.next('Where it leads', 'Share what works', 'Send your best drills, plays and practices to the community’s library.', '/library');
      await t.say('Every drill has a Share button.');
      await t.click('main button[aria-label^="Share"] >> nth=0', 2400);
      await t.say('Pick a community, and every coach in it can take a copy.', 2800);
      await t.outro('Better coaching, together.', 'Communities');
    },
  },

  'coach-library': {
    start: '/coach-library',
    async run(t) {
      await t.intro('Coach library', 'Drills, plays and practices picked out for every coach.');
      await t.say('A shelf of ready-made material. Anything here can be copied into your own library.', 3000);
      await t.say('Packs group things that belong together, such as a first week of practices.');
      await t.ring(B('New pack'), 1800);
      await t.ring();
      await t.say('A copy is yours: change it freely, and the original stays as it was.', 2600);
      await t.next('Where it leads', 'Copies land in your library', 'Whatever you take shows up with your own drills, ready for a practice.', '/library');
      await t.say('Copied drills sit beside the ones you made, with their notes and categories.', 2800);
      await t.click(B('Shooting'), 1500);
      await t.say('From here they drop into any practice plan.', 2200);
      await t.outro('Do not start from a blank page.', 'Coach library');
    },
  },

  // --- Running an organization ---

  'org-dashboard': {
    start: `${ORG}?tab=overview`,
    async run(t) {
      await t.intro('Organization dashboard', 'Your whole organization at a glance.');
      await t.say('The season under way, in four numbers: players placed, coaches named, practices planned, games played.', 3200);
      await t.ring('main .ov-meter >> nth=0', 1500);
      await t.ring('main .ov-meter >> nth=1', 1500);
      await t.ring();
      await t.say('Needs attention lists what to fix next, most pressing first.');
      await t.ring('main .cx-alert >> nth=0', 1500);
      await t.ring('main .cx-alert >> nth=1', 1500);
      await t.ring();
      await t.say('Quick jobs are the things directors do most, one click each.');
      await t.ring('main .cx-row >> nth=0', 1900);
      await t.ring();
      await t.next('Where it leads', 'Each alert takes you to the fix', 'Press one, and you land on the page where the work gets done.', null);
      await t.say('Players are waiting for a team. Press “Put on teams”.');
      await t.click('main .cx-alert-go:has-text("Put on teams")', 2600);
      await t.say('You are on the Players page, ready to place them.', 2600);
      await t.outro('See it. Fix it. Move on.', 'Dashboard');
    },
  },

  'org-programs': {
    start: `${ORG}?tab=seasons`,
    async run(t) {
      await t.intro('Programs', 'Seasons, sports, divisions and teams.');
      await t.say('Everything is kept in order: a season holds its sports, a sport its divisions, a division its teams.', 3200);
      await t.say('Open a season to see its sports.');
      await t.click('main .sd-name:has-text("Spring 2027")', 2200);
      await t.say('Open a sport to see its divisions.');
      await t.click('main .sd-name >> nth=0', 2200);
      await t.say('Open a division to see its teams, schedule and standings.');
      await t.click('main .sd-name >> nth=0', 2600);
      await t.say('The path at the top takes you back up a level at any time.');
      await t.ring('main .cx-crumbs, main nav[aria-label*="rumb"] >> nth=0', 2000);
      await t.ring();
      await t.click(B('Schedule'), 1700);
      await t.click(B('Standings'), 1700);
      await t.next('Where it leads', 'Teams need players', 'Once the divisions and teams exist, sign-ups fill them.', `${ORG}?tab=players`);
      await t.say('Under People, everyone who signed up is waiting to be put on a team.', 2600);
      await t.click('main button:has-text("Put on teams") >> nth=0', 2400);
      await t.outro('Build the season from the top down.', 'Programs');
    },
  },

  'org-new-program': {
    start: `${ORG}?tab=seasons`,
    async before(t) {
      await t.page.click('main button[aria-label="More ways to start"]');
      await t.wait(400);
      await t.page.click('text=Set up a whole program');
      await t.wait(900);
    },
    async run(t) {
      await t.intro('New program', 'A whole season set up in four short steps.');
      await t.say('Name the season and say when it runs.');
      await t.type('main input.input >> nth=0', 'Summer 2027', 1200);
      await t.say('Each step asks for one thing: the season, its sports, their divisions, then teams.', 3000);
      await t.ring('main .wz-steps, main ol >> nth=0', 2200);
      await t.ring();
      await t.say('Set a player limit for a division, and extra sign-ups go on its waitlist.', 2800);
      await t.say('Nothing is final. You can change every part of it later.', 2400);
      await t.next('Where it leads', 'Open it for sign-ups', 'A new program is ready for a registration form of its own.', `${ORG}?tab=registration`);
      await t.say('Under Registrations, make the form families fill in.');
      await t.click('main .btn.primary:has-text("New registration") >> nth=0', 2600);
      await t.say('Pick the season and the program, and choose what to ask.', 2600);
      await t.outro('From nothing to a season in minutes.', 'New program');
    },
  },

  'org-players': {
    start: `${ORG}?tab=players`,
    async run(t) {
      await t.intro('Players', 'Who signed up, their division, and their team.');
      await t.say('Every sign-up in the season, with the division, team, fee and how they were added.', 3000);
      await t.say('Pick a sport or a division at the top to narrow the list.');
      await t.ring('main .cx-crumb >> nth=2', 1700);
      await t.ring();
      await t.say('The notice shows who still needs a team. Press “Show them”.');
      await t.click('main .cx-alert-go:has-text("Show them")', 2200);
      await t.say('Add one player, several at once, or a whole spreadsheet.');
      await t.ring(B('Upload a spreadsheet'), 1300);
      await t.ring(B('Add player'), 1300);
      await t.ring();
      await t.say('The “…” on a line moves a player, marks a fee paid, or opens their details.');
      await t.click('main .more-btn >> nth=0', 2400);
      await t.page.keyboard.press('Escape');
      await t.next('Where it leads', 'Put them on teams', 'Deal a division’s players out evenly, then adjust by hand.', null);
      await t.click('main button:has-text("Put on teams") >> nth=0', 2200);
      await t.say('Choose a division, and place its players automatically or drag them one by one.', 3200);
      await t.outro('From sign-up to roster.', 'Players');
    },
  },

  'org-guardians': {
    start: `${ORG}?tab=guardians`,
    async run(t) {
      await t.intro('Guardians', 'Every parent and guardian, one line a household.');
      await t.say('They come from sign-ups, from spreadsheets you upload, and from what you add by hand.', 3000);
      await t.ring('main .card >> nth=0', 2000);
      await t.ring();
      await t.say('Search by a parent’s name or by a player’s.');
      await t.type('main input[placeholder*="Search guardians"]', 'Garcia', 1700);
      await t.say('Each household lists its players, so one family is one line however many children play.', 3000);
      await t.next('Where it leads', 'Reach them all at once', 'Guardians are who your messages go to.', `${ORG}?tab=compose`);
      await t.say('Under Messages, choose guardians by season, sport or division.');
      await t.click('main label:has-text("Everyone in") >> nth=0', 1800);
      await t.say('The count shows how many people it will reach before you send.', 2600);
      await t.ring('main .mg-send >> nth=0', 1800);
      await t.outro('Know your families.', 'Guardians');
    },
  },

  'org-coaches': {
    start: `${ORG}?tab=coaches`,
    async run(t) {
      await t.intro('Coaches & seats', 'Invite coaches and track what they need to finish.');
      await t.say('Your plan comes with coach seats. This is how many are used and how many are free.', 2800);
      await t.ring('main .cx-stat >> nth=0', 1900);
      await t.ring();
      await t.say('Teams still without a head coach are listed here.');
      await t.ring('main .card:has-text("still need a head coach") >> nth=0', 2200);
      await t.ring();
      await t.say('Invite coaches by email, one or many at a time.');
      await t.click('main button:has-text("Invite") >> nth=1', 2400);
      await t.say('Requirements tracks checks such as background screening, coach by coach.');
      await t.click(B('Requirements'), 2600);
      await t.next('Where it leads', 'Give each team its coach', 'Coaches are assigned to teams from the division’s page.', `${ORG}?tab=seasons`);
      await t.click('main .sd-name:has-text("Spring 2027")', 1400);
      await t.click('main .sd-name >> nth=0', 1400);
      await t.click('main .sd-name >> nth=0', 1800);
      await t.say('Open a division, and each team has a place for its head coach.', 3000);
      await t.outro('Every team, a coach.', 'Coaches & seats');
    },
  },

  'org-schedule': {
    start: `${ORG}?tab=schedule`,
    async run(t) {
      await t.intro('Schedule', 'Games across every season, division and team.');
      await t.say('One list of every game in the organization.', 2200);
      await t.say('Narrow it by season, sport, division or team.');
      await t.ring('main select >> nth=1', 1300);
      await t.ring('main select >> nth=2', 1300);
      await t.ring();
      await t.say('Add a single game by hand.');
      await t.click(B('Add game'), 2400);
      await t.page.keyboard.press('Escape');
      await t.wait(400);
      await t.say('Fields & gyms keeps your places to play, so games do not double up.');
      await t.click(B('Fields & gyms'), 2600);
      await t.click(B('Games'), 800);
      await t.next('Where it leads', 'Build a whole schedule at once', 'Each division can deal out a full round of games for its teams.', `!${ORG}?tab=seasons`);
      await t.click('main .sd-name:has-text("Spring 2027")', 1300);
      await t.click('main .sd-name >> nth=0', 1300);
      await t.click('main .sd-name >> nth=0', 1500);
      await t.say('Open a division, go to Schedule, and build its season in one step.');
      await t.click(B('Schedule'), 2800);
      await t.outro('Every game, one place.', 'Schedule');
    },
  },

  'org-messages': {
    start: `${ORG}?tab=compose`,
    async run(t) {
      await t.intro('Messages', 'Choose who, write once, and check the count before you send.');
      await t.say('Step one: who gets it. Guardians, coaches, or both.');
      await t.click(B('Both'), 1300);
      await t.click(B('Guardians'), 700);
      await t.say('Send to a whole season, or tick just the divisions you mean.');
      await t.click('main label:has-text("3rd Grade Boys") >> nth=0', 1500);
      await t.say('Step two: what it says. Start from a ready-made message, or write your own.');
      await t.click('main .chip:has-text("Season welcome")', 2200);
      await t.say('Names fill themselves in for each family.');
      await t.ring('main .chip:has-text("Player name")', 1700);
      await t.ring();
      await t.say('Step three: check the count, then send now, later, or as a test to yourself.');
      await t.ring('main .mg-send >> nth=0', 2200);
      await t.ring();
      await t.next('Where it leads', 'Families read it in the portal', 'Messages reach guardians in the app, and by email where it is set up.', '/portal/preview__parent__2');
      await t.say('This is a parent’s view of their team: your news is waiting when they sign in.', 3200);
      await t.outro('One message. The right people.', 'Messages');
    },
  },

  'org-registrations': {
    start: `${ORG}?tab=registration`,
    async run(t) {
      await t.intro('Registrations', 'The forms families fill in to sign a player up.');
      await t.say('Each program gets a form of its own, listed here with how many have signed up.', 2800);
      await t.say('Start with New registration.');
      await t.click('main .btn.primary:has-text("New registration") >> nth=0', 1600);
      await t.say('Pick the season and the program it is for.');
      await t.ring('.modal select >> nth=0', 1400);
      await t.ring('.modal select >> nth=1', 1400);
      await t.ring();
      await t.say('Choose the last day to sign up, and the questions to ask.');
      await t.scroll('.modal button:has-text("See preview")');
      await t.say('See preview shows the form exactly as a family will fill it in.');
      await t.click('.modal button:has-text("See preview")', 3000);
      await t.next('Where it leads', 'Sign-ups become players', 'Every form sent in lands on the Players page, ready for a team.', `${ORG}?tab=players`);
      await t.say('New sign-ups appear here by themselves, marked as waiting for a team.', 3000);
      await t.ring('main .cx-alert >> nth=0', 2000);
      await t.outro('Share one link. Fill your season.', 'Registrations');
    },
  },

  'org-settings': {
    start: `${ORG}?tab=settings`,
    async run(t) {
      await t.intro('Settings', 'Who can do what, and how your organization works.');
      await t.say('Roles decide who runs what: admins for everything, directors and coordinators for one part.', 3200);
      await t.ring('main .card:has-text("Roles") >> nth=0', 2200);
      await t.ring();
      await t.say('The parent portal level sets how much families can do, for every team at once.');
      await t.scroll('main .org-levels');
      await t.ring('main .org-levels', 2400);
      await t.ring();
      await t.say('Preview portal shows any team’s page as a parent sees it.');
      await t.ring('main .org-preview', 2000);
      await t.ring();
      await t.say('Other tabs: your public schedule page, usage, and a log of what was changed.');
      await t.click(B('Public schedule'), 1800);
      await t.click(B('Activity log'), 1800);
      await t.next('Where it leads', 'See how it is going', 'Usage shows whether coaches are really using what you set up.', `${ORG}?tab=usage`);
      await t.say('Active members, practices planned, and teams that may need a nudge.', 3200);
      await t.outro('Set the rules once.', 'Settings');
    },
  },

  'org-usage': {
    start: `${ORG}?tab=usage`,
    async run(t) {
      await t.intro('Usage', 'How your organization is using Dime Coach.');
      await t.say('Three numbers for the last 30 days: who is active, practices planned, things shared.', 3000);
      await t.ring('main .cx-stat >> nth=0', 1300);
      await t.ring('main .cx-stat >> nth=1', 1300);
      await t.ring('main .cx-stat >> nth=2', 1300);
      await t.ring();
      await t.say('The chart shows active members week by week.');
      await t.ring('main .card:has-text("Active members over time") >> nth=0', 2400);
      await t.ring();
      await t.say('Teams to check in with lists the quiet ones: no practice planned lately.');
      await t.ring('main .card:has-text("Teams to check in with") >> nth=0', 2400);
      await t.ring();
      await t.next('Where it leads', 'Reach out to quiet teams', 'A short note to their coaches is one click away.', `${ORG}?tab=compose`);
      await t.say('Under Messages, choose Coaches and write to the ones who need a hand.');
      await t.click(B('Coaches'), 1600);
      await t.click('main .chip:has-text("Head coaches")', 2200);
      await t.outro('Know what is working.', 'Usage');
    },
  },

  'org-discussions': {
    start: `${ORG}?tab=discussions`,
    async run(t) {
      await t.intro('Coach conversations', 'Ask a question or swap ideas with other coaches.');
      await t.say('A place for the coaches in your organization to talk to each other.', 2400);
      await t.say('Start a conversation with a question or an idea.');
      await t.click(B('Start a conversation'), 1500);
      await t.type('main textarea >> nth=0', 'We only get the gym for an hour. What do you open with?', 1400);
      await t.say('Other coaches reply underneath, and you are told when they do.', 2800);
      await t.next('Where it leads', 'Share the answer, not just the idea', 'The Library tab holds drills, plays and practices coaches have shared.', `${ORG}?tab=library`);
      await t.say('Anything shared here can be copied into a coach’s own library.', 3000);
      await t.say('Members shows everyone who is part of it.');
      await t.click(B('Members'), 2400);
      await t.outro('Good coaches talk.', 'Coach conversations');
    },
  },
};
