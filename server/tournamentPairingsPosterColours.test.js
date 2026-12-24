// The pairings poster downloads in gold by default and in the club's violet on request. Gold is
// what the noon email sends, so the default must stay gold whatever the last render asked for.

const test = require('node:test');
const assert = require('node:assert');
const { buildPairingsPosterSvg } = require('./tournamentPairingsPoster');

const args = {
  tournamentTitle: 'Club Night Swiss',
  dateLabel: 'Thursday 25 December',
  matches: [{ round: 1, board: 1, white: 'Omar Hafez', black: 'Ahmed Gamal', matchTime: '5:00 PM' }],
  photos: new Map(),
  placeholder: '',
  width: 1080
};

test('the poster is gold when no colour is asked for', () => {
  const { svg } = buildPairingsPosterSvg(args);
  assert.ok(svg.includes('#f3c144'), 'gold accent');
  assert.ok(!svg.includes('#7c3aed'), 'no violet accent');
});

test('the poster is violet when violet is asked for, and carries no gold accent', () => {
  const { svg } = buildPairingsPosterSvg({ ...args, colours: 'violet' });
  assert.ok(svg.includes('#7c3aed'), 'violet accent');
  assert.ok(!svg.includes('#f3c144'), 'no gold accent');
  assert.ok(svg.includes('196,181,253'), 'the rules beside VS take the violet');
  // The warm light behind the title comes from the shared poster background, which the bracket
  // poster uses too; it stays warm in both colours on purpose.
  assert.ok(svg.includes('243,193,68'), 'the shared backdrop glow is untouched');
});

test('a violet render leaves the next render gold', () => {
  buildPairingsPosterSvg({ ...args, colours: 'violet' });
  const { svg } = buildPairingsPosterSvg(args);
  assert.ok(svg.includes('#f3c144'));
  assert.ok(!svg.includes('#7c3aed'));
});
