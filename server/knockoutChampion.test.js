// Crowning a knockout: the same rule for the organizer typing the last result and for a
// Chess.com game arriving on its own. These cases pin the whole run - three rounds, every round
// resolved automatically - because that is the promise the page makes to the players.

const test = require('node:test');
const assert = require('node:assert');
const { buildBracket } = require('./onlineKnockout');
const { advanceWinnerToNextRound } = require('./knockoutAdvance');
const {
  decideKnockoutChampion, crownKnockoutChampion, championAnnouncement, championHistoryRecords
} = require('./knockoutChampion');

const entrants = Array.from({ length: 8 }, (_, index) => ({
  name: `Player ${index + 1}`,
  memberId: `m${index + 1}`,
  email: `p${index + 1}@example.com`,
  chessComUsername: `p${index + 1}`,
  ratingAtEntry: 2000 - index
}));

const makeTournament = () => {
  const { matches, rounds } = buildBracket(entrants);
  // A stored bracket's matches carry ids; the advancement locates a round's matches by them.
  for (const match of matches) match._id = match.matchCode;
  return {
    _id: '507f1f77bcf86cd799439099',
    title: 'Online Knockout Test',
    type: 'Online Knockout',
    status: 'Ongoing',
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    entrants,
    matches,
    rounds,
    playersList: entrants.map((entry) => entry.name),
    podium: []
  };
};

// What the automatic check does to one pairing: a game came back, so the result is written and
// the winner moves up. Returns the pairings it filled, like the route does.
const resolveRound = (tournament, round) => {
  const filled = [];
  const pending = tournament.matches.filter((match) => (Number(match.round) || 1) === round
    && String(match.result || '').toLowerCase() === 'pending'
    && match.whiteMemberId && match.blackMemberId);
  for (const match of pending) {
    match.result = '1-0';
    match.resultSource = 'auto';
    const advancement = advanceWinnerToNextRound({ tournament, match, isBye: false });
    if (advancement.targetMatch && advancement.pairingChanged) filled.push(advancement.targetMatch);
  }
  return filled;
};

test('a three-round bracket resolves itself round by round and ends with a champion', () => {
  const tournament = makeTournament();
  assert.strictEqual(tournament.rounds, 3);

  resolveRound(tournament, 1);
  assert.strictEqual(decideKnockoutChampion(tournament).decided, false, 'round two is still to play');

  resolveRound(tournament, 2);
  assert.strictEqual(decideKnockoutChampion(tournament).decided, false, 'the final is still to play');

  resolveRound(tournament, 3);
  const crowning = crownKnockoutChampion(tournament);
  assert.strictEqual(crowning.crowned, true);
  assert.strictEqual(crowning.winner, 'Player 1');
  assert.strictEqual(crowning.runnerUp, 'Player 2');
  assert.strictEqual(tournament.winner, 'Player 1');
  assert.strictEqual(tournament.status, 'Completed');
});

test('every later round knows which member is in the slot, not just the name', () => {
  const tournament = makeTournament();
  resolveRound(tournament, 1);
  const roundTwo = tournament.matches.filter((match) => Number(match.round) === 2);
  // Seeding puts seed 1 against seed 8 first, so with the higher seed winning every first-round
  // pairing the second round is 1 v 4 and 2 v 3.
  assert.deepStrictEqual(roundTwo.map((match) => match.whiteMemberId), ['m1', 'm2']);
  assert.deepStrictEqual(roundTwo.map((match) => match.blackMemberId), ['m4', 'm3']);
  // Without the ids the Chess.com lookup has nothing to ask about, which is why only round one
  // could ever resolve itself before.
  assert.ok(roundTwo.every((match) => match.whiteMemberId && match.blackMemberId));
});

test('a pairing that is reset to a placeholder carries no member with it', () => {
  const tournament = makeTournament();
  const first = tournament.matches.find((match) => match.matchCode === 'R1-M1');
  first.result = '1-0';
  const target = tournament.matches.find((match) => match.matchCode === 'R2-M1');
  target.white = 'Winner of R1-M1';
  target.whiteMemberId = '';
  const advancement = advanceWinnerToNextRound({ tournament, match: first, isBye: false });
  assert.strictEqual(advancement.targetMatch.whiteMemberId, 'm1', 'a decided game fills the slot with its member');
});

test('the champion alert names the winner and the runner-up', () => {
  const tournament = makeTournament();
  resolveRound(tournament, 1);
  resolveRound(tournament, 2);
  resolveRound(tournament, 3);
  const crowning = crownKnockoutChampion(tournament);
  const announcement = championAnnouncement(tournament, crowning);
  assert.strictEqual(announcement.tournamentTitle, 'Online Knockout Test');
  assert.strictEqual(announcement.tournamentType, 'Knockout Championship');
  assert.strictEqual(announcement.winnerName, 'Player 1');
  assert.strictEqual(announcement.runnerUpName, 'Player 2');
  assert.strictEqual(announcement.link, '/tournamentdetails?id=507f1f77bcf86cd799439099');
});

test('the Hall of Fame gets the champion, and the runner-up and third place when known', () => {
  const tournament = makeTournament();
  tournament.podium = [{ place: 3, name: 'Player 3' }];
  resolveRound(tournament, 1);
  resolveRound(tournament, 2);
  resolveRound(tournament, 3);
  const crowning = crownKnockoutChampion(tournament);
  const records = championHistoryRecords(tournament, crowning);
  assert.deepStrictEqual(records.map((record) => record.championName), ['Player 1', 'Player 2', 'Player 3']);
  assert.deepStrictEqual(records.map((record) => record.stableId), [
    'winner-tournament-507f1f77bcf86cd799439099',
    'winner-tournament-507f1f77bcf86cd799439099-silver',
    'winner-tournament-507f1f77bcf86cd799439099-bronze'
  ]);
  assert.strictEqual(records[0].eventLabel, 'Online Knockout Test');
  assert.strictEqual(records[0].category, 'open');
});

test('a bracket with a pairing still to play is not decided', () => {
  const tournament = makeTournament();
  resolveRound(tournament, 1);
  assert.strictEqual(crownKnockoutChampion(tournament).crowned, false);
  assert.strictEqual(tournament.status, 'Ongoing');
  assert.strictEqual(tournament.winner, undefined);
});

test('a placeholder in the final never becomes a champion', () => {
  const tournament = makeTournament();
  for (const match of tournament.matches) {
    match.result = '1-0';
  }
  const final = tournament.matches.find((match) => Number(match.round) === 3);
  final.white = 'Winner of R2-M1';
  final.black = 'Winner of R2-M2';
  assert.strictEqual(decideKnockoutChampion(tournament).decided, false);
});

test('crowning the same winner twice announces it once', () => {
  const tournament = makeTournament();
  resolveRound(tournament, 1);
  resolveRound(tournament, 2);
  resolveRound(tournament, 3);
  const first = crownKnockoutChampion(tournament);
  assert.strictEqual(first.announce, true);
  const second = crownKnockoutChampion(tournament);
  assert.strictEqual(second.crowned, true);
  assert.strictEqual(second.announce, false, 'a second save must not send a second champion alert');
});

test('double elimination: the losers side winning the grand final waits for the reset', () => {
  const tournament = makeTournament();
  tournament.type = 'Double Elimination';
  for (const match of tournament.matches) match.result = '1-0';
  tournament.matches.push(
    { round: 4, matchCode: 'GF', bracket: 'grand_finals', white: 'Player 1', black: 'Player 2', result: '0-1' },
    { round: 5, matchCode: 'GF-R', bracket: 'grand_finals_reset', white: 'Player 1', black: 'Player 2', result: 'Pending' }
  );
  assert.strictEqual(decideKnockoutChampion(tournament).decided, false, 'the reset has to be played');
  tournament.matches.find((match) => match.bracket === 'grand_finals_reset').result = '1-0';
  const crowning = crownKnockoutChampion(tournament);
  assert.strictEqual(crowning.winner, 'Player 1');
  assert.strictEqual(crowning.doubleElim, true);
  assert.strictEqual(championAnnouncement(tournament, crowning).tournamentType, 'Double Elimination Knockout');
});
