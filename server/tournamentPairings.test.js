const test = require('node:test');
const assert = require('node:assert/strict');
const { getEntrantEligibilityRound, getNewlyCreatedPairings, getPairingIdentity } = require('./tournamentPairings');

test('regenerating a round filters existing opponents and leaves only the new player pairing', () => {
  const existing = [
    { _id: 'old-1', round: 1, white: 'A Player', black: 'B Player' },
    { _id: 'old-2', round: 1, white: 'C Player', black: 'D Player' }
  ];
  const regenerated = [
    { _id: 'new-1', round: 1, white: 'B Player 202499999', black: 'A Player (202400001)' },
    { _id: 'new-2', round: 1, white: 'D Player', black: 'C Player' },
    { _id: 'new-3', round: 1, white: 'E Player', black: 'F Player' }
  ];

  assert.deepEqual(getNewlyCreatedPairings(existing, regenerated).map(match => match._id), ['new-3']);
  assert.equal(getPairingIdentity(existing[0]), getPairingIdentity(regenerated[0]));
});

test('late Swiss entrants are eligible for the next round; knockout rosters lock after the bracket starts', () => {
  const matches = [{ round: 1 }, { round: 1 }, { round: 2 }];
  assert.equal(getEntrantEligibilityRound({ status: 'Ongoing', type: 'Swiss', matches }), 3);
  assert.equal(getEntrantEligibilityRound({ status: 'Ongoing', type: 'Knockout', matches }), null);
  assert.equal(getEntrantEligibilityRound({ status: 'Upcoming', type: 'Swiss', matches }), 1);
});
