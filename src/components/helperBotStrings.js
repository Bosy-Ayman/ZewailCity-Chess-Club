// Every word the helper bot says, in one place. Switching the bot to Arabic later is an edit to
// this file and nothing else.
const HELPER_BOT_STRINGS = {
  launcher: 'Ask the club',
  launcherAria: 'Open the club helper',
  title: 'Club helper',
  subtitle: 'Answers from the club’s own pages. Nothing guessed.',
  close: 'Close',
  dismiss: 'Hide for now',
  loading: 'Checking the club’s data…',
  questions: {
    roles: 'What roles are open?',
    tomorrow: 'What matches are tomorrow?',
    register: 'How do I register for a tournament?',
    chesscom: 'How do I link my Chess.com account?'
  },
  rolesEmpty: 'No roles are listed right now. The Club Roles page has the current list.',
  rolesNoDescription: '',
  tomorrowEmpty: 'No matches are scheduled for tomorrow.',
  tomorrowFailed: 'The schedule could not be read just now, so there is nothing to show. Try again in a moment.',
  tomorrowHeading: 'Tomorrow, {date} (Cairo time)',
  registerAnswer: 'Open Tournaments, pick the event you want, and press Register. You need to be signed in, and your place is held once the page confirms it.',
  registerLink: 'Go to Tournaments',
  chesscomAnswer: 'Open your profile, find the Chess.com card, type your username and save. Your ratings then sync on their own.',
  chesscomLink: 'Go to your profile',
  fallback: 'That one is best answered by the committee. Send them a message and they will get back to you.',
  fallbackLink: 'Contact the committee',
  more: 'Something else'
};

export default HELPER_BOT_STRINGS;
