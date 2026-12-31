'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { knockoutPodium, podiumCards } = require('./knockoutPodium');

// The shape of the club's Crown Elimination II record: a single-elimination bracket, no podium
// saved on the document, and the third-place game recorded on the tournament as "0-2".
const KNOCKOUT = {
  _id: '6b0854a446592074b20d2b11',
  title: 'Crown Elimination II',
  type: 'Single Elimination',
  status: 'Completed',
  winner: 'Farah Ahmed',
  thirdPlaceResult: '0-2',
  podium: [],
  playersList: [
    { name: 'Nour-Eldin Mohamed Abdelrazek' },
    { name: 'Mohamed Sherkawy' },
    { name: 'Mohamed Emam' },
    { name: 'Abdelrahman Mohamed' },
    { name: 'Ahmed Gamal' },
    { name: 'Farah Ahmed' },
    { name: 'Youssef Mohamed' },
    { name: 'Amr Mohamed Elhamsa' }
  ],
  matches: [
    { round: 1, white: 'Ahmed Gamal', black: 'Youssef Mohamed', result: '2-0' },
    { round: 1, white: 'Amr Mohamed Elhamsa', black: 'Mohamed Emam', result: '0-2' },
    { round: 1, white: 'Abdelrahman Mohamed', black: 'Nour-Eldin Mohamed Abdelrazek', result: '1-1 (Armageddon: White Wins)' },
    { round: 1, white: 'Farah Ahmed', black: 'Mohamed Sherkawy', result: '1-1 (Armageddon: White Wins)' },
    { round: 2, white: 'Ahmed Gamal', black: 'Mohamed Emam', result: '2-0' },
    { round: 2, white: 'Abdelrahman Mohamed', black: 'Farah Ahmed', result: '1-1 (Armageddon: Black Wins)' },
    { round: 3, white: 'Ahmed Gamal', black: 'Farah Ahmed', result: '1-3' }
  ]
};

test('the podium comes from the bracket, not from the saved podium array', () => {
  const podium = knockoutPodium(KNOCKOUT);
  assert.deepStrictEqual(podium, {
    winner: 'Farah Ahmed',
    runnerUp: 'Ahmed Gamal',
    third: 'Abdelrahman Mohamed'
  });
});

test('without a third-place result the beaten semi-finalists are tied and nobody is third', () => {
  const podium = knockoutPodium({ ...KNOCKOUT, thirdPlaceResult: '' });
  assert.strictEqual(podium.third, null);
  assert.strictEqual(podium.winner, 'Farah Ahmed');
  assert.strictEqual(podium.runnerUp, 'Ahmed Gamal');
});

test('the cards match the ones crowning writes, down to the stableIds', () => {
  const cards = podiumCards(KNOCKOUT, knockoutPodium(KNOCKOUT));
  assert.strictEqual(cards.length, 3);
  assert.deepStrictEqual(
    cards.map((card) => ({ stableId: card.stableId, name: card.name, place: card.place, role: card.role })),
    [
      { stableId: 'winner-tournament-6b0854a446592074b20d2b11', name: 'Farah Ahmed', place: 1, role: 'Single Elimination Champion' },
      { stableId: 'winner-tournament-6b0854a446592074b20d2b11-silver', name: 'Ahmed Gamal', place: 2, role: 'Runner-up' },
      { stableId: 'winner-tournament-6b0854a446592074b20d2b11-bronze', name: 'Abdelrahman Mohamed', place: 3, role: '3rd Place' }
    ]
  );
  assert.strictEqual(cards[2].desc, '🥉 Crown Elimination II 3rd Place');
  assert.strictEqual(cards[2].trophies, '1x 🥉');
  assert.strictEqual(cards[2].eventLabel, 'Crown Elimination II 3rd Place');
});

test('a pending bracket names no places', () => {
  const pending = {
    ...KNOCKOUT,
    matches: [...KNOCKOUT.matches.slice(0, 6), { round: 3, white: 'Ahmed Gamal', black: 'Farah Ahmed', result: 'Pending' }]
  };
  const podium = knockoutPodium(pending);
  assert.strictEqual(podium.runnerUp, null);
  assert.strictEqual(podium.third, null);
  // The stored winner is still the club's own record of who won.
  assert.strictEqual(podium.winner, 'Farah Ahmed');
});
