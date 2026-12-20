// The bracket picture has to say exactly what the page says. These tests cover the two places
// where it could quietly say something else: the result column, and the name in a slot.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildRounds,
  displayName,
  fitName,
  readResult,
  ownScore,
  renderKnockoutBracketPng,
  textWidth
} = require('./tournamentBracketImage');

test('reads a stored score and names its winner', () => {
  assert.deepEqual(readResult('2-0'), { label: '2-0', winner: 'white', decided: true });
  assert.deepEqual(readResult('0-2'), { label: '0-2', winner: 'black', decided: true });
  assert.deepEqual(readResult('0.5-1.5'), { label: '0.5-1.5', winner: 'black', decided: true });
});

test('prints one score per player: that player\'s own', () => {
  assert.equal(ownScore(readResult('2-0'), 'white'), '2');
  assert.equal(ownScore(readResult('2-0'), 'black'), '0');
  assert.equal(ownScore(readResult('0.5-1.5'), 'white'), '0.5');
  assert.equal(ownScore(readResult('0.5-1.5'), 'black'), '1.5');
  // an armageddon-decided draw keeps the asterisk on the winner's single number
  assert.equal(ownScore(readResult('1-1 (Armageddon: Black Wins)'), 'black'), '1*');
  assert.equal(ownScore(readResult('1-1 (Armageddon: Black Wins)'), 'white'), '1');
  assert.equal(ownScore(readResult('Pending'), 'white'), '');
});

test('treats an empty or pending result as undecided', () => {
  for (const value of ['Pending', 'pending', 'TBD', '', null, undefined]) {
    const result = readResult(value);
    assert.equal(result.decided, false, `${value} should not be decided`);
    assert.equal(result.winner, null);
  }
});

test('keeps the recorded score and marks an armageddon tie-break', () => {
  const white = readResult('1-1 (Armageddon: White Wins)');
  assert.equal(white.label, '1-1*');
  assert.equal(white.winner, 'white');
  assert.equal(white.decided, true);
  assert.equal(white.armageddon, true);

  const black = readResult('1-1 (Armageddon: Black Wins)');
  assert.equal(black.winner, 'black');
});

test('shortens the stored winner placeholder for display', () => {
  assert.equal(displayName('Winner of R3-M1'), 'Winner R3-M1');
  assert.equal(displayName('Winner of R4-M2'), 'Winner R4-M2');
  assert.equal(displayName('Ahmed Gamal'), 'Ahmed Gamal');
});

test('groups matches into rounds in order', () => {
  const matches = [
    { round: 2, white: 'A', black: 'B' },
    { round: 1, white: 'C', black: 'D' },
    { round: 2, white: 'E', black: 'F' },
    { round: 1, white: 'G', black: 'H' }
  ];
  const rounds = buildRounds(matches);
  assert.deepEqual(rounds.map((round) => round.round), [1, 2]);
  assert.deepEqual(rounds.map((round) => round.matches.length), [2, 2]);
});

test('a full name shrinks before it is shortened, and never overflows', () => {
  const maxWidth = 140;
  const sizes = [17, 16, 15, 14, 13];

  const whole = fitName('Ahmed Gamal', maxWidth, sizes);
  assert.equal(whole.text, 'Ahmed Gamal');

  const shortened = fitName('Kamel Ahmed Mohamed', maxWidth, sizes);
  assert.ok(shortened.text.length <= 'Kamel Ahmed Mohamed'.length);
  assert.ok(textWidth(shortened.text, shortened.size, 700) <= maxWidth, 'fitted name must fit');

  const narrowed = fitName('Mahmoud wael mohmed doghmish', maxWidth, sizes);
  assert.ok(textWidth(narrowed.text, narrowed.size, 500) <= maxWidth, 'fitted name must fit');
  assert.match(narrowed.text, /^Mahmoud \S/);
});

test('renders a 1080x1350 PNG of the whole bracket', () => {
  const tournament = {
    title: 'Crown Elimination II',
    type: 'Single Elimination',
    status: 'Ongoing',
    matches: [
      { _id: 'm1', round: 1, white: 'Ahmed Gamal', black: 'Dr Ahmed El Deeb', result: '2-0' },
      { _id: 'm2', round: 1, white: 'Kamel Ahmed Mohamed', black: 'Ziad abd al nasser', result: '0-2' },
      { _id: 'm3', round: 2, white: 'Ahmed Gamal', black: 'Ziad abd al nasser', result: '1-1 (Armageddon: White Wins)' },
      { _id: 'm4', round: 3, white: 'Winner of R2-M1', black: 'Winner of R2-M2', result: 'Pending' }
    ]
  };

  const png = renderKnockoutBracketPng({ tournament, photos: new Map(), placeholder: '' });
  assert.ok(Buffer.isBuffer(png) && png.length > 1000, 'expected a PNG buffer');
  assert.equal(png.slice(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 1080);
  assert.equal(png.readUInt32BE(20), 1350);
});
