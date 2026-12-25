// Colour allocation, checked against the articles that define it. Each case builds a
// colour record by hand and asserts the rule that decides the pair, so a failure names the
// article rather than a colour.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  WHITE, BLACK, NONE, MILD, STRONG, ABSOLUTE,
  colourHistory, allocateColours, isTopscorer,
} = require('./colours');

// A player with the given colours, one per round.
const player = (name, colours, { tpn = 1, score = 0 } = {}) => ({
  name,
  tpn,
  score,
  rounds: colours.map((colour, index) => ({ round: index + 1, colour, type: 'game', opponent: 'x', points: 0.5 })),
});

test('colour difference and preference follow Article 1.6 and 1.7', () => {
  const even = colourHistory(player('A', [WHITE, BLACK]));
  assert.equal(even.difference, 0);
  assert.equal(even.preference, WHITE, 'level and last was Black, so White next (1.7.3)');
  assert.equal(even.strength, MILD);

  const plusOne = colourHistory(player('A', [WHITE, WHITE, BLACK]));
  assert.equal(plusOne.difference, 1);
  assert.equal(plusOne.preference, BLACK);
  assert.equal(plusOne.strength, STRONG, '+1 is a strong preference (1.7.2)');

  const minusOne = colourHistory(player('A', [BLACK, BLACK, WHITE]));
  assert.equal(minusOne.preference, WHITE);
  assert.equal(minusOne.strength, STRONG);

  const sameTwice = colourHistory(player('A', [BLACK, WHITE, WHITE]));
  assert.equal(sameTwice.preference, BLACK);
  assert.equal(sameTwice.strength, ABSOLUTE, 'the same colour twice in a row is absolute (1.7.1)');

  const wide = colourHistory(player('A', [WHITE, WHITE, WHITE]));
  assert.equal(wide.difference, 3);
  assert.equal(wide.preference, BLACK);
  assert.equal(wide.strength, ABSOLUTE);

  const none = colourHistory(player('A', []));
  assert.equal(none.preference, null);
  assert.equal(none.strength, NONE, 'a player with no games has no preference (1.7.4)');
});

test('both preferences are granted when they do not conflict (Article 5.2.1)', () => {
  const white = player('W', [BLACK, BLACK, WHITE], { tpn: 2 }); // wants Black? no: -1 -> White
  const wantsBlack = player('B', [WHITE, WHITE, BLACK], { tpn: 1 });
  const result = allocateColours(wantsBlack, white);
  // wantsBlack's difference is +1 so they want Black; white's is -1 so they want White.
  assert.equal(result.white.name, 'W');
  assert.equal(result.black.name, 'B');
  assert.equal(result.rule, '5.2.1');
});

test('the stronger preference wins when both want the same colour (Article 5.2.2)', () => {
  const absolute = player('A', [WHITE, WHITE], { tpn: 5 }); // two Whites: absolute for Black
  const strong = player('B', [WHITE, WHITE, BLACK], { tpn: 1 }); // +1: strong for Black
  // Both want Black, so 5.2.1 cannot grant both; the absolute preference takes it.
  const result = allocateColours(strong, absolute);
  assert.equal(result.black.name, 'A');
  assert.equal(result.white.name, 'B');
  assert.equal(result.rule, '5.2.2');
});

test('two absolute preferences: the wider difference takes it (Article 5.2.2)', () => {
  const wide = player('Wide', [BLACK, BLACK, BLACK], { tpn: 8 }); // -3, absolute for White
  const narrower = player('Narrower', [BLACK, BLACK], { tpn: 2 }); // -2, absolute for White
  // Both want White and both are absolute: the wider difference decides.
  const result = allocateColours(narrower, wide);
  assert.equal(result.white.name, 'Wide');
  assert.equal(result.rule, '5.2.2');
});

test('alternation looks at the most recent round the two had opposite colours (Article 5.2.3)', () => {
  const first = {
    name: 'First', tpn: 1, score: 1,
    rounds: [
      { round: 1, colour: WHITE, type: 'game', opponent: 'Second', points: 1 },
      { round: 2, colour: BLACK, type: 'game', opponent: 'Other', points: 1 },
      { round: 3, colour: WHITE, type: 'game', opponent: 'Third', points: 1 },
      { round: 4, colour: BLACK, type: 'game', opponent: 'Fourth', points: 1 },
    ],
  };
  const second = {
    name: 'Second', tpn: 2, score: 1,
    rounds: [
      { round: 1, colour: BLACK, type: 'game', opponent: 'First', points: 0 },
      { round: 2, colour: WHITE, type: 'game', opponent: 'Someone', points: 1 },
      { round: 3, colour: BLACK, type: 'game', opponent: 'Another', points: 1 },
      { round: 4, colour: WHITE, type: 'game', opponent: 'YetAnother', points: 1 },
    ],
  };
  // They met once, in round 1: First had White then, so the colours alternate and First
  // gets Black this time.
  const { alternationColour } = require('./colours');
  assert.equal(alternationColour(first, second), BLACK);
  assert.equal(alternationColour(second, first), WHITE);
});

test('the higher ranked player’s preference decides when there is no alternation (Article 5.2.4)', () => {
  const higher = player('Higher', [BLACK, WHITE], { tpn: 1, score: 2 }); // mild, wants Black
  const lower = player('Lower', [BLACK, WHITE], { tpn: 2, score: 1 }); // mild, wants Black too
  // Both want Black at the same strength, they never met, so 5.2.1 to 5.2.3 cannot decide
  // and the higher ranked player's preference is granted.
  const result = allocateColours(higher, lower);
  assert.equal(result.black.name, 'Higher');
  assert.equal(result.rule, '5.2.4');
});

test('an odd pairing number takes the initial colour in the first round (Article 5.2.5)', () => {
  const odd = player('Odd', [], { tpn: 1 });
  const even = player('Even', [], { tpn: 2 });
  const result = allocateColours(odd, even, { initialColour: WHITE });
  assert.equal(result.white.name, 'Odd');
  assert.equal(result.rule, '5.2.5');

  const withBlack = allocateColours(odd, even, { initialColour: BLACK });
  assert.equal(withBlack.black.name, 'Odd', 'the initial colour drawn for TPN 1 was Black');
});

test('a topscorer is a player above half the maximum score (Article 1.8)', () => {
  assert.equal(isTopscorer({ score: 3.5 }, 5), true);
  assert.equal(isTopscorer({ score: 2.5 }, 5), false, 'exactly half is not a topscorer');
  assert.equal(isTopscorer({ score: 4 }, 7), true);
});
