const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildMessagePush, buildNotificationPush, toPushPayload, sendToSubscriptions, isGoneStatus
} = require('./pushNotifications');

test('a message push carries the sender, one short line, and the conversation to open', () => {
  const payload = buildMessagePush({ fromName: 'abdelwhab hamdi', body: 'x'.repeat(400), url: '/messages?with=abdelwhab@x.edu' });
  assert.match(payload.title, /abdelwhab hamdi/);
  assert.equal(payload.body.length, 160);
  assert.equal(payload.url, '/messages?with=abdelwhab@x.edu');
  assert.equal(payload.tag, 'zc-message');
  assert.equal(buildMessagePush({}).url, '/messages');
});

test('a notification push opens the notifications page', () => {
  const payload = buildNotificationPush({ title: 'New follower', body: 'Omar started following you' });
  assert.equal(payload.url, '/notifications');
  assert.equal(payload.tag, 'zc-notification');
});

test('the payload handed to the service worker is the four fields it reads', () => {
  const json = JSON.parse(toPushPayload(buildMessagePush({ fromName: 'A', body: 'hello' })));
  assert.deepEqual(Object.keys(json).sort(), ['body', 'tag', 'title', 'url']);
});

test('a subscription the push service dropped is pruned, a temporary failure is kept', async () => {
  assert.equal(isGoneStatus(404), true);
  assert.equal(isGoneStatus(410), true);
  assert.equal(isGoneStatus(500), false);

  const subscriptions = [
    { endpoint: 'https://push.example/ok', keys: { p256dh: 'a', auth: 'b' } },
    { endpoint: 'https://push.example/gone', keys: { p256dh: 'a', auth: 'b' } },
    { endpoint: 'https://push.example/flaky', keys: { p256dh: 'a', auth: 'b' } }
  ];
  const sent = [];
  const send = async (subscription) => {
    sent.push(subscription.endpoint);
    if (subscription.endpoint.endsWith('/gone')) {
      const error = new Error('gone');
      error.statusCode = 410;
      throw error;
    }
    if (subscription.endpoint.endsWith('/flaky')) {
      const error = new Error('server error');
      error.statusCode = 500;
      throw error;
    }
    return { statusCode: 201 };
  };

  const result = await sendToSubscriptions({ subscriptions, payload: buildMessagePush({ body: 'hi' }), send });
  assert.equal(result.sent, 1);
  assert.equal(result.failed, 2);
  assert.deepEqual(result.gone, ['https://push.example/gone']);
  assert.equal(sent.length, 3);
});

test('no subscriptions means nothing is sent and nothing fails', async () => {
  const result = await sendToSubscriptions({ subscriptions: [], payload: buildMessagePush({ body: 'hi' }), send: async () => {} });
  // outcomes is the per-device report the test button shows, so it is part of the shape now.
  assert.deepEqual(result, { sent: 0, failed: 0, gone: [], outcomes: [] });
});
