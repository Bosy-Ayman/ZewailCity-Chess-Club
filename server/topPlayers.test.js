const test = require('node:test');
const assert = require('node:assert/strict');
const { buildClubTopPlayers, TOP_PLAYER_BOARDS } = require('./topPlayers');

test('buildClubTopPlayers returns 6 separate top-3 boards and excludes private/disconnected/zero-rated members', () => {
  const users = [
    {
      _id: 'u1',
      name: 'Alice (202400111)',
      email: 'alice@zewailcity.edu.eg',
      phone: '01000000000',
      profileImage: 'https://example.com/alice.png',
      chessComProfileLinked: true,
      chessComUsername: 'alice_cc',
      chessComRapidRating: 1850,
      chessComBlitzRating: 1790,
      chessComBulletRating: 0,
      chessComLastSyncedAt: '2026-12-01T10:00:00.000Z',
      lichessUserId: 'alice_li',
      lichessRapidRating: 1920,
      lichessBlitzRating: 0,
      lichessBulletRating: 1650,
      lichessLastSyncedAt: '2026-12-02T12:00:00.000Z',
    },
    {
      _id: 'u2',
      name: 'Bob',
      email: 'bob@zewailcity.edu.eg',
      chessComProfileLinked: true,
      chessComUsername: 'bob_cc',
      chessComRapidRating: 2100,
      chessComBlitzRating: 2050,
      chessComBulletRating: 1990,
      ratingHistory: [{ source: 'chesscom_auto_sync', recordedAt: '2026-11-30T08:00:00.000Z' }],
    },
    {
      _id: 'u3',
      name: 'Charlie',
      email: 'charlie@zewailcity.edu.eg',
      chessComProfileLinked: true,
      chessComUsername: 'charlie_cc',
      chessComRapidRating: 1600,
    },
    {
      _id: 'u4',
      name: 'Dana',
      email: 'dana@zewailcity.edu.eg',
      chessComProfileLinked: true,
      chessComUsername: 'dana_cc',
      chessComRapidRating: 1500,
    },
    {
      _id: 'u-private',
      name: 'Hidden Member',
      email: 'hidden@zewailcity.edu.eg',
      isPublicProfile: false,
      chessComProfileLinked: true,
      chessComUsername: 'hidden_cc',
      chessComRapidRating: 2900,
    },
    {
      _id: 'u-disconnected',
      name: 'Disconnected Member',
      email: 'disc@zewailcity.edu.eg',
      chessComProfileLinked: false,
      chessComRapidRating: 2800,
    },
    {
      _id: 'u-system',
      name: 'ZC Chess Club',
      email: 'chesszc@zewailcity.edu.eg',
      chessComProfileLinked: true,
      chessComUsername: 'zc_club',
      chessComRapidRating: 3000,
    },
  ];

  const boards = buildClubTopPlayers(users, { limit: 3 });
  assert.equal(Object.keys(boards).length, TOP_PLAYER_BOARDS.length);

  assert.equal(boards.chessComRapid.length, 3);
  assert.deepEqual(
    boards.chessComRapid.map((p) => [p.rank, p.name, p.rating]),
    [
      [1, 'Bob', 2100],
      [2, 'Alice', 1850],
      [3, 'Charlie', 1600],
    ]
  );

  // Privacy: no email, phone, or lichessUserId leaked
  for (const entry of boards.chessComRapid) {
    assert.equal(entry.email, undefined);
    assert.equal(entry.phone, undefined);
    assert.equal(entry.lichessUserId, undefined);
  }

  // Fallback sync date from ratingHistory for Bob
  assert.equal(boards.chessComRapid[0].lastSyncedAt, '2026-11-30T08:00:00.000Z');

  // Lichess Blitz has 0 rated players
  assert.equal(boards.lichessBlitz.length, 0);

  // Lichess Rapid has Alice at rank 1
  assert.equal(boards.lichessRapid.length, 1);
  assert.equal(boards.lichessRapid[0].rank, 1);
  assert.equal(boards.lichessRapid[0].name, 'Alice');
});
