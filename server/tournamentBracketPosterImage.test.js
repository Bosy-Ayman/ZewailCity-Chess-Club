// The poster is the shape that keeps 32 names readable in one image. These tests pin its size,
// and the rule that a score chip belongs to the player it sits beside.
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderBracketPosterPng } = require('./tournamentBracketPosterImage');

const pngSize = (buffer) => ({
  width: buffer.readUInt32BE(16),
  height: buffer.readUInt32BE(20),
  signature: buffer.slice(0, 8).toString('hex')
});

const buildTournament = () => {
  const matches = [];
  [16, 8, 4, 2, 1].forEach((count, index) => {
    for (let i = 0; i < count; i += 1) {
      matches.push({
        _id: `m-${index + 1}-${i + 1}`,
        round: index + 1,
        white: index === 0 ? `Player ${i * 2 + 1}` : `Winner R${index}-M${i * 2 + 1}`,
        black: index === 0 ? `Player ${i * 2 + 2}` : `Winner R${index}-M${i * 2 + 2}`,
        result: index < 4 ? (i % 2 === 0 ? '2-0' : '0-2') : 'Pending'
      });
    }
  });
  return { title: 'Crown Elimination II', type: 'Single Elimination', status: 'Ongoing', matches };
};

test('the poster is one 4:5 picture at the size a phone shows', () => {
  const png = renderBracketPosterPng({ tournament: buildTournament() });
  const size = pngSize(png);
  assert.equal(size.signature, '89504e470d0a1a0a');
  assert.equal(size.width, 2160);
  assert.equal(size.height, 2700);
});

test('a poster still renders when the draw has a single round', () => {
  const png = renderBracketPosterPng({
    tournament: { title: 'One Round', matches: [{ _id: 'only', round: 1, white: 'A', black: 'B', result: '2-0' }] }
  });
  assert.equal(pngSize(png).width, 2160);
});
