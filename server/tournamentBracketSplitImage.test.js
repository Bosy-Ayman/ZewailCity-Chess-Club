// The symmetric layout is a second view of the same stored bracket. These tests pin the two
// things that could go wrong silently: the size of each file, and the fact that each half is its
// own picture rather than a slice of the other.
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderSplitBracketPng, renderHalfBracketPng } = require('./tournamentBracketSplitImage');

const pngSize = (buffer) => ({
  width: buffer.readUInt32BE(16),
  height: buffer.readUInt32BE(20),
  signature: buffer.slice(0, 8).toString('hex')
});

const buildTournament = () => {
  const matches = [];
  const rounds = [16, 8, 4, 2, 1];
  rounds.forEach((count, index) => {
    for (let i = 0; i < count; i += 1) {
      const decided = index < 4;
      matches.push({
        _id: `m-${index + 1}-${i + 1}`,
        round: index + 1,
        white: index === 0 ? `Player ${i * 2 + 1}` : `Winner R${index}-M${i * 2 + 1}`,
        black: index === 0 ? `Player ${i * 2 + 2}` : `Winner R${index}-M${i * 2 + 2}`,
        result: decided ? (i % 2 === 0 ? '2-0' : '0-2') : 'Pending'
      });
    }
  });
  return { title: 'Crown Elimination II', type: 'Single Elimination', status: 'Ongoing', matches };
};

test('the whole draw renders as one 16:9 picture', () => {
  const png = renderSplitBracketPng({ tournament: buildTournament() });
  const size = pngSize(png);
  assert.equal(size.signature, '89504e470d0a1a0a');
  assert.equal(size.width, 3600);
  assert.equal(size.height, 2025);
});

test('each half renders at the size it is posted at', () => {
  for (const side of ['left', 'right']) {
    const png = renderHalfBracketPng({ tournament: buildTournament(), side });
    const size = pngSize(png);
    assert.equal(size.width, 2000, `${side} half width`);
    assert.equal(size.height, 2500, `${side} half height`);
  }
});

test('the two halves are different pictures, not the same one twice', () => {
  const tournament = buildTournament();
  const left = renderHalfBracketPng({ tournament, side: 'left' });
  const right = renderHalfBracketPng({ tournament, side: 'right' });
  assert.notEqual(left.toString('base64').slice(0, 4000), right.toString('base64').slice(0, 4000));
});

test('a half still renders when the draw has a single round', () => {
  const png = renderHalfBracketPng({
    tournament: {
      title: 'One Round',
      matches: [{ _id: 'only', round: 1, white: 'A', black: 'B', result: '2-0' }]
    },
    side: 'left'
  });
  assert.equal(pngSize(png).width, 2000);
});
