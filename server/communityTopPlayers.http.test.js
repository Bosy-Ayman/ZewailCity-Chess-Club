'use strict';

// The Club Top Players section shows three per board; the full list asks for more. Both come
// from the same ranking, and the count beside "See all" must equal the rows that list opens.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const express = require('express');

const { registerCommunityReads } = require('./routes/communityReads');

const users = Array.from({ length: 9 }, (_, index) => ({
  _id: `id-${index}`,
  name: `Member ${index}`,
  email: `member${index}@club.test`,
  chessComProfileLinked: true,
  chessComUsername: `member${index}`,
  chessComRapidRating: 2000 - index * 10,
  chessComBlitzRating: 1900 - index * 10,
  chessComBulletRating: 1800 - index * 10,
  chessComLastSyncedAt: new Date('2026-12-24T10:00:00Z')
}));

const build = async () => {
  const app = express();
  const cache = new Map();
  registerCommunityReads(app, {
    User: {
      find: () => ({
        select: () => ({ lean: async () => users })
      }),
      countDocuments: async () => users.length
    },
    CommunityPost: { find: () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) }) },
    getCached: (key) => cache.get(key) || null,
    setCached: (key, value) => { cache.set(key, value); },
    getVerifiedRequestUser: async () => null
  });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
};

const get = async (base, path) => {
  const res = await fetch(base + path);
  return { status: res.status, body: await res.json() };
};

test('the section keeps three rows while the count reports everyone', async () => {
  const { server, base } = await build();
  try {
    const { status, body } = await get(base, '/api/community/top-players');
    assert.equal(status, 200);
    assert.equal(body.boards.chessComRapid.length, 3);
    assert.equal(body.boards.chessComRapid[0].rating, 2000);
    assert.equal(body.counts.chessComRapid, 9);
    assert.equal(body.counts.lichessRapid, 0);
  } finally {
    server.close();
  }
});

test('the full list asks for more and gets every ranked member', async () => {
  const { server, base } = await build();
  try {
    const { status, body } = await get(base, '/api/community/top-players?limit=500');
    assert.equal(status, 200);
    assert.equal(body.boards.chessComRapid.length, 9);
    assert.deepEqual(body.boards.chessComRapid.map((row) => row.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    // Rating order holds across the whole list, not just the first three.
    assert.equal(body.boards.chessComRapid[8].rating, 1920);
  } finally {
    server.close();
  }
});

test('a cached ranking still honours the limit each caller asks for', async () => {
  const { server, base } = await build();
  try {
    const full = await get(base, '/api/community/top-players?limit=500');
    assert.equal(full.body.boards.chessComBlitz.length, 9);
    const short = await get(base, '/api/community/top-players');
    assert.equal(short.body.boards.chessComBlitz.length, 3);
    assert.equal(short.body.counts.chessComBlitz, 9);
  } finally {
    server.close();
  }
});
