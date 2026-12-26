// The rating source a tournament publishes, and the standings that follow from it.
// C.07 Article 10 only allows the rating tie-breaks when the regulations say where a
// rating comes from and what happens to a player who has none, so both halves of that
// sentence are tested here.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  standingsFor, ratingSettingOf, ratingsFor, describeRatingSource,
} = require('./tournamentStandings');

const tournament = (ratingSource) => ({
  type: 'Swiss',
  rounds: 2,
  ratingSource,
  playersList: [{ name: 'Rated', rating: 1500 }, { name: 'Unrated', rating: 0 }],
  matches: [{ round: 1, white: 'Rated', black: 'Unrated', result: '1-0' }],
  tieBreakOrder: ['ARO', 'BH'],
});

const profiles = {
  Rated: { name: 'Rated', fideRating: 2100, chessComRapidRating: 1900, chessComBlitzRating: 1800, chessComBulletRating: 1700, rating: 1500 },
  Unrated: { name: 'Unrated', fideRating: 0, chessComRapidRating: 0, chessComBlitzRating: 0, chessComBulletRating: 0, rating: 0 },
};

test('the default source is Chess.com Blitz with a fixed fallback', () => {
  const setting = ratingSettingOf({});
  assert.equal(setting.source, 'chesscom');
  assert.equal(setting.timeControl, 'blitz');
  assert.equal(setting.fallback, 0, 'no fallback stored yet: the rating tie-breaks stay out until one is set');
  assert.equal(ratingSettingOf({ ratingSource: { fallback: 1400 } }).fallback, 1400);
});

test('each source reads its own field from the member profile', () => {
  assert.equal(ratingsFor([{ name: 'Rated' }], profiles, { source: 'fide', timeControl: 'blitz' }).get('rated'), 2100);
  assert.equal(ratingsFor([{ name: 'Rated' }], profiles, { source: 'club', timeControl: 'blitz' }).get('rated'), 1500);
  assert.equal(ratingsFor([{ name: 'Rated' }], profiles, { source: 'chesscom', timeControl: 'rapid' }).get('rated'), 1900);
  assert.equal(ratingsFor([{ name: 'Rated' }], profiles, { source: 'chesscom', timeControl: 'blitz' }).get('rated'), 1800);
  assert.equal(ratingsFor([{ name: 'Rated' }], profiles, { source: 'chesscom', timeControl: 'bullet' }).get('rated'), 1700);
  // A fixed number is not read from the profile at all: everyone falls back to it.
  assert.equal(ratingsFor([{ name: 'Rated' }], profiles, { source: 'fixed', timeControl: 'blitz' }).size, 0);
});

test('a player with nothing in the chosen source falls back to the fixed number', () => {
  const standings = standingsFor(tournament({ source: 'chesscom', timeControl: 'blitz', fallback: 1400 }), { profiles });
  // Rated's only opponent is the unrated player, who counts as the fallback.
  const rated = standings.rows.find((row) => row.name === 'Rated');
  assert.equal(rated.tiebreaks.ARO, 1400);
  assert.deepEqual(standings.order, ['ARO', 'BH'], 'with a fallback published the rating tie-break is usable');
  assert.equal(standings.ratingSource.label, 'Chess.com Blitz rating');
  assert.equal(standings.ratingSource.fallback, 1400);
});

test('without a fallback the rating tie-break is refused rather than guessed', () => {
  const standings = standingsFor(tournament({ source: 'chesscom', timeControl: 'blitz', fallback: 0 }), { profiles });
  assert.deepEqual(standings.order, ['BH']);
  assert.equal(standings.warnings.length, 1);
});

test('the chosen source decides the numbers the tie-break uses', () => {
  const byFide = standingsFor(tournament({ source: 'fide', timeControl: 'blitz', fallback: 1400 }), { profiles });
  // The unrated player has no FIDE rating either, so the fallback is used for them; the
  // rated player's own FIDE rating is what their opponents would see.
  assert.equal(byFide.ratingSource.label, 'FIDE rating from the member profile');
  const ratedRow = byFide.rows.find((row) => row.name === 'Rated');
  assert.equal(ratedRow.tiebreaks.ARO, 1400);

  const byClub = standingsFor(tournament({ source: 'club', timeControl: 'blitz', fallback: 1400 }), { profiles });
  assert.equal(byClub.ratingSource.label, 'the club rating');
});

test('a fixed source puts everyone on the same number', () => {
  const standings = standingsFor(tournament({ source: 'fixed', timeControl: 'blitz', fallback: 1600 }), { profiles });
  const rated = standings.rows.find((row) => row.name === 'Rated');
  assert.equal(rated.tiebreaks.ARO, 1600);
  assert.equal(describeRatingSource({ source: 'fixed', timeControl: 'blitz' }), 'the fixed number');
});

test('a knockout or a team event has no individual standings block', () => {
  assert.equal(standingsFor({ type: 'Single Elimination', playersList: [{ name: 'A' }] }), null);
  assert.equal(standingsFor({ type: 'Team Swiss', teamsMode: true, playersList: [{ name: 'A' }] }), null);
});
