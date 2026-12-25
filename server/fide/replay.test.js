// The replay harness, checked on the club's own King Quest IV (45 players, 5 rounds,
// fetched from the public API). The harness is what will judge the Dutch engine, so it has
// to be trustworthy on its own: fed the pairings that were actually published, it must
// report a perfect match; fed a deliberately wrong engine, it must report every difference
// with a reason.

const test = require('node:test');
const assert = require('node:assert/strict');

const fixture = require('./__fixtures__/king-quest-iv.json');
const { replayTournament, scoresBefore } = require('./replay');

const publishedFor = (round) => fixture.matches
  .filter((match) => Number(match.round) === round)
  .map((match) => ({ white: match.white, black: match.black }));

test('the club fixture is the real tournament', () => {
  assert.equal(fixture.rounds, 5);
  assert.equal(fixture.players.length, 45);
  assert.equal(fixture.matches.length, 129);
});

test('fed the published pairings, the harness reports a perfect match', () => {
  const report = replayTournament(fixture, ({ round }) => publishedFor(round));
  assert.equal(report.summary.rounds, 4, 'rounds 2 to 5 can be replayed');
  assert.equal(report.summary.disagreements, 0);
  assert.equal(report.summary.rate, 1);
});

test('fed a different engine, the harness names every disagreement', () => {
  // Pair the field straight down the TPN order, which ignores scores entirely.
  const report = replayTournament(fixture, ({ players }) => {
    const list = players.slice().sort((a, b) => (a.tpn || 0) - (b.tpn || 0));
    const pairs = [];
    for (let i = 0; i + 1 < list.length; i += 2) {
      pairs.push({ white: list[i].name, black: list[i + 1].name });
    }
    if (list.length % 2 === 1) pairs.push({ white: list[list.length - 1].name, black: 'BYE' });
    return pairs;
  });
  assert.ok(report.summary.rate < 0.5, 'a rating-order engine cannot reproduce a Swiss');
  assert.ok(report.summary.disagreements > 0);
  const kinds = new Set(report.rounds.flatMap((round) => round.disagreements.map((entry) => entry.kind)));
  assert.ok(kinds.has('different opponent'));
  report.rounds.forEach((round) => {
    round.disagreements.forEach((entry) => {
      assert.ok(entry.reason && entry.reason.length > 0, 'every disagreement carries a reason');
    });
  });
});

test('the scores carried into a round are the ones the pairings were made on', () => {
  const before2 = scoresBefore(fixture.matches, 2);
  const report = replayTournament(fixture, ({ round }) => publishedFor(round));
  // The published bye in round 1 is worth a full point going into round 2.
  const byeWinner = fixture.matches.find((match) => Number(match.round) === 1 && String(match.black).toUpperCase() === 'BYE');
  assert.equal(before2.get(String(byeWinner.white).trim().toLowerCase()), 1);
  // Rounds 1 and 2 name players who are no longer on the roster; they are reported apart,
  // not counted as disagreements.
  assert.ok(report.rounds.some((entry) => entry.outsideRoster.length > 0));
  assert.equal(report.summary.disagreements, 0);
});
