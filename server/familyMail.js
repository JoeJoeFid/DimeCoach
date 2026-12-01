// The invitation emailed to a parent, relative or friend of a team. It stands alone, with nothing
// brought in, so the sample shown to the system administrator is made from these same words.
/**
 * The words of the invitation to a team's page. It is about getting in: making an account (or
 * signing in to the one they have) and what the page then gives them. `can` is what the team opens
 * to their kind of follower, so the message promises only what they will find.
 */
export function familyInviteMail({ inviter, name = '', team, as, kids = [], askedBy = '', note = '', can = {}, link, account = false, days = 30 }) {
  const gets = [
    can.live && can.pbp ? 'Follow games live, by video or play by play' : can.live ? 'Watch games live on video' : can.pbp ? 'Follow games live, play by play' : '',
    can.schedule ? 'See the schedule: when and where practices and games are' : '',
    can.news ? 'Get announcements from the coaches' : '',
    can.film ? 'Watch game film the coaches share' : '',
    can.homework ? 'See homework for your player' : '',
  ].filter(Boolean);
  return {
    subject: `${inviter} invited you to ${team} on Dime Coach`,
    text:
      `Hi${name ? ` ${name}` : ''},\n\n` +
      `${inviter} invited you to the ${team} page on Dime Coach, as ${as}${kids.length ? ` of ${kids.join(' and ')}` : ''}.${askedBy ? ` ${askedBy} asked for you to be invited.` : ''}\n\n` +
      (note ? `${inviter} wrote:\n${note}\n\n` : '') +
      (account ? `You already have a Dime Coach account for this address, so there is nothing to set up.` : `Create your account to get in. It takes a minute: your name and a password.`) +
      (gets.length ? `\n\nWith your account you can:\n${gets.map((g) => `- ${g}`).join('\n')}\n\n` : ` The coaches share what they choose there for the team's parents, family and friends.\n\n`) +
      (account ? `Sign in to open the team's page:\n\n${link}` : `Create your account:\n\n${link}\n\nThe link works for ${days} days. If you were not expecting this, ignore this message and nothing will happen.`),
  };
}
