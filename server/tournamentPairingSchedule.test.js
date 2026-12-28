const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildPairingScheduleSvg,
  getThirdPlacePairing,
  getTomorrowCairoDateKey,
  getTomorrowPairings,
  isThirdPlaceReminderDue,
  parseMatchDateKey,
  renderPairingSchedulePng
} = require('./tournamentPairingSchedule');

test('selects and orders unresolved pairings scheduled for tomorrow in Cairo time', () => {
  const tournament = {
    title: 'December Open',
    startDate: '2026-12-01',
    matches: [
      { _id: 'later', round: 1, white: 'Later White', black: 'Later Black', result: 'Pending', matchTime: 'Dec 2, 1:00 PM' },
      { _id: 'earlier', round: 1, white: 'Early White', black: 'Early Black', result: 'Pending', matchTime: 'Dec 2, 10:30 AM' },
      { _id: 'next-day', round: 2, white: 'Next White', black: 'Next Black', result: 'Pending', matchTime: 'Dec 3, 10:30 AM' },
      { _id: 'finished', round: 1, white: 'Done White', black: 'Done Black', result: '1-0', matchTime: 'Dec 2, 9:00 AM' },
      { _id: 'tbd', round: 2, white: 'TBD White', black: 'TBD Black', result: 'Pending', matchTime: 'TBD' }
    ]
  };

  const schedule = getTomorrowPairings(tournament, new Date('2026-12-01T18:00:00.000Z'));

  assert.equal(schedule.dateKey, '2026-12-02');
  assert.deepEqual(schedule.matches.map((match) => [match.matchId, match.matchTime]), [
    ['earlier', '10:30 AM'],
    ['later', '1:00 PM']
  ]);
});

test('calculates tomorrow across Cairo midnight and year boundaries', () => {
  assert.equal(
    getTomorrowCairoDateKey(new Date('2026-12-31T20:00:00.000Z')),
    '2027-01-01'
  );
  assert.equal(parseMatchDateKey('Jan 1, 10:00 AM', '2026-12-31', new Date('2026-12-31T20:00:00.000Z')), '2027-01-01');
});

test('converts explicitly zoned timestamps to Cairo date and time', () => {
  const tournament = {
    title: 'Winter Open',
    startDate: '2026-12-01',
    matches: [
      { _id: 'utc-next-day', round: 1, white: 'White', black: 'Black', result: 'Pending', matchTime: '2026-12-02T22:30:00Z' }
    ]
  };

  const schedule = getTomorrowPairings(tournament, new Date('2026-12-01T18:00:00.000Z'));

  assert.equal(schedule.matches.length, 0);
  assert.equal(parseMatchDateKey('2026-12-02T22:30:00Z', '2026-12-01'), '2026-12-03');
});

test('renders a safe schedule SVG with pairing names and times', () => {
  const svg = buildPairingScheduleSvg({
    tournamentTitle: 'Open <Series>',
    dateLabel: 'Wednesday, December 2, 2026',
    matches: [{
      round: 1,
      board: 1,
      white: 'White <Player>',
      black: 'Black Player',
      matchTime: '10:30 AM'
    }]
  });

  assert.match(svg, /Open &lt;Series&gt;/);
  assert.match(svg, /White &lt;Player&gt;/);
  assert.match(svg, /10:30 AM/);
  assert.match(svg, /fill="#fff8e8" font-family="Noto Sans Arabic, sans-serif" font-size="17" font-weight="600"/);
});

test('keeps ordinary player names at natural width and fits only oversized names', () => {
  const svg = buildPairingScheduleSvg({
    tournamentTitle: 'Open Series',
    dateLabel: 'Wednesday, December 2, 2026',
    matches: [{
      round: 1,
      board: 1,
      white: 'Youssef Mohamed 202505316',
      black: 'Alexandria International Chess Championship Player',
      matchTime: '10:30 AM'
    }]
  });
  const ordinaryName = svg.match(/<text x="380"[^>]*>Youssef Mohamed 202505316<\/text>/)?.[0];
  const oversizedName = svg.match(/<text x="785"[^>]*>Alexandria International Chess Championship Player<\/text>/)?.[0];

  assert.ok(ordinaryName);
  assert.doesNotMatch(ordinaryName, /textLength/);
  assert.ok(oversizedName);
  assert.match(oversizedName, /textLength="300" lengthAdjust="spacingAndGlyphs"/);
});

test('renders knockout schedules as neutral matchups without boards or color labels', () => {
  const tournament = {
    type: 'Double Elimination',
    startDate: '2026-12-01',
    matches: [
      { _id: 'game-one', round: 1, white: 'Ziad Player', black: 'Ahmed Player', result: 'Pending', matchTime: 'Dec 2, 12:00 PM' },
      { _id: 'game-two', round: 1, white: 'Ahmed Player', black: 'Ziad Player', result: 'Pending', matchTime: 'Dec 2, 1:00 PM' }
    ]
  };
  const schedule = getTomorrowPairings(tournament, new Date('2026-12-01T18:00:00.000Z'));
  const svg = buildPairingScheduleSvg({
    tournamentTitle: tournament.title || 'Knockout',
    dateLabel: schedule.dateLabel,
    matches: schedule.matches,
    isKnockout: schedule.isKnockout
  });

  assert.equal(schedule.isKnockout, true);
  assert.equal(schedule.matches.every((match) => !('board' in match)), true);
  assert.match(svg, />MATCHUP</);
  assert.match(svg, /Ahmed Player  vs  Ziad Player/);
  assert.equal((svg.match(/Ahmed Player  vs  Ziad Player/g) || []).length, 2);
  assert.doesNotMatch(svg, /ROUND \/ BOARD|>WHITE<|>BLACK<|Board 1/);
});

test('renders a PNG with the bundled font for Latin and Arabic names', () => {
  const png = renderPairingSchedulePng({
    tournamentTitle: 'Open Series',
    dateLabel: 'Wednesday, December 2, 2026',
    matches: [{
      round: 1,
      board: 1,
      white: 'White Player',
      black: 'محمد علي',
      matchTime: '10:30 AM'
    }]
  });

  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
});

test('draws both players faces, and the placeholder when a member has none', () => {
  const photos = new Map([['Ziad Player', 'data:image/png;base64,AAAA']]);
  const svg = buildPairingScheduleSvg({
    tournamentTitle: 'Crown Elimination II',
    dateLabel: 'Monday, December 21, 2026',
    matches: [{ round: 3, white: 'Ziad Player', black: 'Ahmed Player', matchTime: '7:30 PM' }],
    isKnockout: true,
    photos,
    placeholder: 'data:image/png;base64,PLACEHOLDER'
  });

  // Two faces per row: one real, one the site's placeholder.
  assert.match(svg, /<image href="data:image\/png;base64,AAAA"/);
  assert.match(svg, /<image href="data:image\/png;base64,PLACEHOLDER"/);
  assert.match(svg, /clipPath id="av-w-0"/);
  assert.match(svg, /clipPath id="av-b-0"/);
  // The neutral matchup and the time are still printed.
  assert.match(svg, /Ahmed Player  vs  Ziad Player/);
  assert.match(svg, /7:30 PM/);
});

// The 15-minute reminder worker walks match documents, so the third-place game needs its own
// way in. These are the guards that decide whether that reminder is allowed to go out.

const thirdPlaceTournament = (overrides = {}) => ({
  title: 'Knockout Test Cup',
  type: 'Single Elimination',
  status: 'Ongoing',
  startDate: '2026-12-27',
  thirdPlaceMatchTime: 'Dec 29, 7:30 PM',
  matches: [
    { _id: 'm1', round: 1, white: 'Mohamed Emam', black: 'Youssef Nassar', result: '2-0', matchTime: 'Dec 27, 6:00 PM' },
    { _id: 'm2', round: 1, white: 'Titan MS', black: 'Abdelrahman Mohamed', result: '0-2', matchTime: '' },
    { _id: 'm3', round: 2, white: 'Mohamed Emam', black: 'Abdelrahman Mohamed', result: 'Pending', matchTime: 'Dec 29, 6:00 PM' }
  ],
  ...overrides
});

test('rebuilds the third-place pairing from the beaten semi-finalists', () => {
  const pairing = getThirdPlacePairing(thirdPlaceTournament());
  assert.deepEqual([pairing.white, pairing.black, pairing.matchTime], ['Youssef Nassar', 'Titan MS', 'Dec 29, 7:30 PM']);
  // No time set, or a Swiss event, means there is nothing to rebuild.
  assert.equal(getThirdPlacePairing(thirdPlaceTournament({ thirdPlaceMatchTime: '' })), null);
});

test('allows the third-place reminder inside the same window a match reminder uses', () => {
  const tournament = thirdPlaceTournament();
  const startsAt = new Date('2026-12-29T19:30:00+02:00');
  assert.equal(isThirdPlaceReminderDue(tournament, startsAt, new Date('2026-12-29T19:20:00+02:00')), true);
  assert.equal(isThirdPlaceReminderDue(tournament, startsAt, new Date('2026-12-29T19:12:01+02:00')), true);
  // Too early, already started, or no parsable time at all.
  assert.equal(isThirdPlaceReminderDue(tournament, startsAt, new Date('2026-12-29T19:05:00+02:00')), false);
  assert.equal(isThirdPlaceReminderDue(tournament, startsAt, new Date('2026-12-29T19:31:00+02:00')), false);
  assert.equal(isThirdPlaceReminderDue(tournament, null, new Date('2026-12-29T19:20:00+02:00')), false);
});

test('sends one third-place reminder, and only for a knockout that still has a game to play', () => {
  const startsAt = new Date('2026-12-29T19:30:00+02:00');
  const now = new Date('2026-12-29T19:20:00+02:00');
  assert.equal(isThirdPlaceReminderDue(thirdPlaceTournament({ thirdPlaceReminderSent15Min: true }), startsAt, now), false);
  assert.equal(isThirdPlaceReminderDue(thirdPlaceTournament({ type: 'Swiss' }), startsAt, now), false);
  assert.equal(isThirdPlaceReminderDue(thirdPlaceTournament({ type: 'Double Elimination' }), startsAt, now), true);
  assert.equal(
    isThirdPlaceReminderDue(thirdPlaceTournament({ podium: [{ name: 'Mohamed Emam' }, { name: 'Abdelrahman Mohamed' }, { name: 'Youssef Nassar' }] }), startsAt, now),
    false
  );
});
