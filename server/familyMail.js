// The invitation emailed to a parent, relative or friend of a team. It stands alone, with nothing
// brought in, so the sample shown to the system administrator is made from these same words.

// What a coach can open to the people around a team: the same list for everyone, not what this team has opened today.
const CAN_OPEN = ['Live game video', 'Live scores and play by play', 'The schedule for practices and games', 'Announcements from the coaches', 'Game film and highlights', 'Homework for your player'];

/**
 * The words of the invitation to a team's page. It is about getting in: making an account (or
 * signing in to the one they have), and what a coach can then turn on for them.
 */
export function familyInviteMail({ inviter, name = '', team, as, kids = [], askedBy = '', note = '', link, account = false, days = 30 }) {
  return {
    subject: `${inviter} invited you to ${team} on Dime Coach`,
    text:
      `Hi${name ? ` ${name}` : ''},\n\n` +
      `${inviter} invited you to the ${team} page on Dime Coach, as ${as}${kids.length ? ` of ${kids.join(' and ')}` : ''}.${askedBy ? ` ${askedBy} asked for you to be invited.` : ''}\n\n` +
      (note ? `${inviter} wrote:\n${note}\n\n` : '') +
      (account ? `You already have a Dime Coach account for this address, so there is nothing to set up.` : `Create your account to get in. It takes a minute: your name and a password.`) +
      `\n\nYour coach can turn things on for you, such as:\n${CAN_OPEN.map((g) => `- ${g}`).join('\n')}\n\n` +
      (account ? `Sign in to open the team's page:\n\n${link}` : `Create your account:\n\n${link}\n\nThe link works for ${days} days. If you were not expecting this, ignore this message and nothing will happen.`),
  };
}
