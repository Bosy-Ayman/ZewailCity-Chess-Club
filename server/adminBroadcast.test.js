'use strict';

// The broadcast used to send every email inside the request, one member at a time, which
// outlived the browser's patience and left the send running without anyone watching. These
// tests hold the new shape: the request raises the in-app notices, hands the email to the
// queue, skips deactivated accounts and anyone who unsubscribed, writes its log, and answers.
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const express = require('express');

const { registerAdminBroadcastRoutes, preferenceBlocksBroadcast } = require('./routes/adminBroadcast');

const MEMBERS = [
  { name: 'Active Member', email: 'active@club.test', profileImage: '' },
  { name: 'Gone Member', email: 'gone@club.test', profileImage: '', deactivatedAt: new Date('2026-12-01') },
  { name: 'Unsubscribed Member', email: 'unsub@club.test', profileImage: '' }
];

const buildServer = async (overrides = {}) => {
  const calls = { queued: [], logged: [], notified: [] };
  const app = express();
  app.use(express.json());
  registerAdminBroadcastRoutes(app, {
    Notification: { insertMany: async (docs) => { calls.notified.push(...docs); return docs; } },
    BroadcastLog: { create: async (doc) => { calls.logged.push(doc); return doc; }, find: () => ({ sort: () => ({ limit: async () => [] }) }) },
    User: {
      find: (filter) => ({
        lean: async () => MEMBERS.filter((m) => (filter && filter.deactivatedAt === null ? !m.deactivatedAt : true))
      }),
      findOne: (query) => ({ lean: async () => MEMBERS.find((m) => m.email === query.email) || null })
    },
    Tournament: { findById: async () => null },
    requireCapability: () => (req, res, next) => next(),
    getAppBaseUrl: () => 'https://club.test',
    generateClubEmailHtml: ({ title }) => `<p>${title}</p>`,
    queueEmail: async (payload) => { calls.queued.push(payload); return { success: true, queued: true }; },
    EmailPreference: {
      find: () => ({
        lean: async () => [{ email: 'unsub@club.test', notificationsEnabled: true, emailScope: 'none' }]
      })
    },
    ...overrides
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { server, base, calls };
};

const post = async (base, body) => {
  const response = await fetch(`${base}/api/admin/broadcast-notification`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  return { status: response.status, body: await response.json() };
};

test('a broadcast queues the emails instead of sending them in the request', async () => {
  const { server, base, calls } = await buildServer();
  try {
    const startedAt = Date.now();
    const { status, body } = await post(base, { title: 'Link your account', message: 'Please link it.', recipientType: 'all' });
    const elapsed = Date.now() - startedAt;

    assert.equal(status, 200);
    assert.equal(body.success, true);
    // Two live members get the bell; the deactivated one gets nothing at all.
    assert.equal(calls.notified.length, 2);
    assert.deepEqual(calls.notified.map((n) => n.recipientEmail).sort(), ['active@club.test', 'unsub@club.test']);
    // The unsubscribed member is skipped for email but still sees the bell.
    assert.equal(calls.queued.length, 1);
    assert.equal(calls.queued[0].to, 'active@club.test');
    assert.equal(calls.queued[0].emailType, 'broadcast');
    assert.equal(calls.queued[0].respectPreferences, true);
    assert.equal(body.inAppCount, 2);
    assert.equal(body.emailQueuedCount, 1);
    assert.equal(body.emailSkippedCount, 1);
    // The log is written as part of the same request, so history is never empty.
    assert.equal(calls.logged.length, 1);
    assert.equal(calls.logged[0].emailCount, 1);
    assert.equal(calls.logged[0].inAppCount, 2);
    assert.ok(elapsed < 2000, `the request should answer at once, took ${elapsed}ms`);
  } finally {
    server.close();
  }
});

test('the route never sends email itself: no direct delivery is wired to it', async () => {
  const { server, base, calls } = await buildServer();
  try {
    await post(base, { title: 'Bell only', message: 'No email here.', recipientType: 'all', sendEmailNotification: false });
    assert.equal(calls.queued.length, 0);
    assert.equal(calls.notified.length, 2);
  } finally {
    server.close();
  }
});

test('preferenceBlocksBroadcast honours unsubscribe, hard bounces and match-only members', () => {
  assert.equal(preferenceBlocksBroadcast(undefined), false);
  assert.equal(preferenceBlocksBroadcast({ emailScope: 'all' }), false);
  assert.equal(preferenceBlocksBroadcast({ emailScope: 'none' }), true);
  assert.equal(preferenceBlocksBroadcast({ emailScope: 'matches' }), true);
  assert.equal(preferenceBlocksBroadcast({ notificationsEnabled: false }), true);
  assert.equal(preferenceBlocksBroadcast({ invalidAt: new Date() }), true);
});
