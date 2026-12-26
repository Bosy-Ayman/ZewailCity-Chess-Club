// Web Push endpoints: the public key the browser needs, subscribing and unsubscribing a device,
// and a test push a member can send to their own devices.
//
// The private key never leaves the server. If the Vercel environment carries VAPID_PUBLIC_KEY
// and VAPID_PRIVATE_KEY they are used; otherwise a pair is generated once and kept in the
// database, so the feature works on the free tier with nothing for the club to paste anywhere.

const {
  buildMessagePush, buildNotificationPush, sendToSubscriptions, configureVapid, keysFromEnv, generateKeys,
  loadWebPush, ensureWebPush, webpushLoadCode, endpointHost
} = require('../pushNotifications');

function registerPushRoutes(app, deps) {
  const { User, PushSubscription, PushKey, getVerifiedRequestUser } = deps;

  let cachedKeys = null;

  const loadKeys = async () => {
    if (!loadWebPush() && !(await ensureWebPush())) {
      const error = new Error('push-unavailable');
      error.statusCode = 503;
      throw error;
    }
    if (cachedKeys) return cachedKeys;
    const fromEnv = keysFromEnv();
    if (fromEnv) {
      cachedKeys = fromEnv;
      configureVapid(cachedKeys);
      return cachedKeys;
    }
    let record = await PushKey.findOne({ name: 'vapid' }).lean();
    if (!record) {
      const generated = generateKeys();
      try {
        await PushKey.create({ name: 'vapid', publicKey: generated.publicKey, privateKey: generated.privateKey });
      } catch (error) {
        // Another instance may have written it first; read that one.
        record = await PushKey.findOne({ name: 'vapid' }).lean();
      }
      record = record || { publicKey: generated.publicKey, privateKey: generated.privateKey };
    }
    cachedKeys = { publicKey: record.publicKey, privateKey: record.privateKey };
    configureVapid(cachedKeys);
    return cachedKeys;
  };

  const requireMember = async (req, res) => {
    const user = await getVerifiedRequestUser(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in to turn on notifications.' });
      return null;
    }
    return user;
  };

  // The browser needs the public key to subscribe. Public on purpose: it is not a secret.
  app.get('/api/push/public-key', async (req, res) => {
    try {
      const keys = await loadKeys();
      res.json({ publicKey: keys.publicKey });
    } catch (error) {
      // Push is an extra. If it cannot run here, say so plainly and leave the rest of the site
      // alone: nothing else depends on it.
      console.warn('Push unavailable:', error.message);
      // A short category, never the message: which stage stopped push from starting here.
      const reason = error.code === 'push-unavailable' ? (webpushLoadCode() || 'module') : String(error.name || 'error');
      res.status(503).json({ error: 'Notifications are not available right now.', available: false, reason });
    }
  });

  app.post('/api/push/subscribe', async (req, res) => {
    try {
      const user = await requireMember(req, res);
      if (!user) return;
      const endpoint = String(req.body?.subscription?.endpoint || '').trim();
      const p256dh = String(req.body?.subscription?.keys?.p256dh || '').trim();
      const auth = String(req.body?.subscription?.keys?.auth || '').trim();
      if (!endpoint || !p256dh || !auth) return res.status(400).json({ error: 'That subscription is incomplete.' });

      // The key the device subscribed with is kept beside it: a push signed with a different
      // key is refused by the push service, and that is invisible without this.
      const currentKey = (await loadKeys()).publicKey;
      await PushSubscription.updateOne(
        { endpoint },
        {
          $set: {
            email: String(user.email || '').toLowerCase(),
            endpoint,
            keys: { p256dh, auth },
            vapidPublicKey: currentKey,
            userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
            updatedAt: new Date()
          },
          $setOnInsert: { createdAt: new Date() }
        },
        { upsert: true }
      );
      res.json({ subscribed: true });
    } catch (error) {
      console.error('Push subscribe error:', error);
      res.status(500).json({ error: 'Could not turn on notifications.' });
    }
  });

  app.post('/api/push/unsubscribe', async (req, res) => {
    try {
      const user = await requireMember(req, res);
      if (!user) return;
      const endpoint = String(req.body?.endpoint || '').trim();
      if (!endpoint) return res.status(400).json({ error: 'A subscription endpoint is required.' });
      await PushSubscription.deleteOne({ endpoint, email: String(user.email || '').toLowerCase() });
      res.json({ subscribed: false });
    } catch (error) {
      console.error('Push unsubscribe error:', error);
      res.status(500).json({ error: 'Could not turn off notifications.' });
    }
  });

  // What the server holds for this member, in words a member can read back. No endpoint and
  // no key material leaves the server, only the push service's host name.
  app.get('/api/push/status', async (req, res) => {
    try {
      const user = await requireMember(req, res);
      if (!user) return;
      const email = String(user.email || '').toLowerCase();
      const subscriptions = await PushSubscription.find({ email }).lean();
      let currentKey = '';
      let keySource = 'database';
      try {
        const keys = await loadKeys();
        currentKey = keys.publicKey;
        keySource = keysFromEnv() ? 'environment' : 'database';
      } catch (error) {
        keySource = 'unavailable';
      }
      res.json({
        devices: subscriptions.length,
        subscriptions: subscriptions.map((row) => ({
          host: endpointHost(row.endpoint),
          createdAt: row.createdAt || null,
          // The device that subscribed, as it described itself at the time. Enough to tell a
          // phone from a laptop without storing anything more about the member.
          userAgent: String(row.userAgent || '').slice(0, 160),
          lastSeenAt: row.updatedAt || row.createdAt || null,
          // Older rows predate the field: null means "not recorded", not "wrong".
          keyMatches: row.vapidPublicKey && currentKey ? row.vapidPublicKey === currentKey : null
        })),
        keySource,
        available: Boolean(currentKey)
      });
    } catch (error) {
      console.error('Push status error:', error.message);
      res.status(500).json({ error: 'Could not read the notification status.' });
    }
  });

  // A member sending themselves a push, so the feature can be checked without waiting for a
  // message from someone else.
  app.post('/api/push/test', async (req, res) => {
    try {
      const user = await requireMember(req, res);
      if (!user) return;
      await loadKeys();
      const subscriptions = await PushSubscription.find({ email: String(user.email || '').toLowerCase() }).lean();
      if (!subscriptions.length) {
        return res.status(400).json({
          subscribed: 0,
          error: 'No device is subscribed for this account yet.',
          keySource: keysFromEnv() ? 'environment' : 'database'
        });
      }
      const payload = buildMessagePush({
        fromName: 'ZC Chess Club',
        body: 'Notifications are on. This is what a new message will look like.',
        url: '/messages'
      });
      const result = await sendToSubscriptions({ subscriptions, payload });
      if (result.gone.length) await PushSubscription.deleteMany({ endpoint: { $in: result.gone } });
      res.json({
        subscribed: subscriptions.length,
        sent: result.sent,
        failed: result.failed,
        pruned: result.gone.length,
        // The push service's own answer per device, so "nothing arrived" can be traced.
        outcomes: result.outcomes || [],
        keySource: keysFromEnv() ? 'environment' : 'database'
      });
    } catch (error) {
      console.error('Push test error:', error);
      res.status(500).json({ error: 'Could not send that test notification.' });
    }
  });

  // Used by the message route when a message arrives.
  const pushToMember = async ({ email, payload }) => {
    try {
      await loadKeys();
      const subscriptions = await PushSubscription.find({ email: String(email || '').toLowerCase() }).lean();
      if (!subscriptions.length) return { sent: 0, failed: 0, gone: [] };
      const result = await sendToSubscriptions({ subscriptions, payload });
      if (result.gone.length) await PushSubscription.deleteMany({ endpoint: { $in: result.gone } });
      return result;
    } catch (error) {
      console.warn('Push send error:', error.message);
      return { sent: 0, failed: 0, gone: [] };
    }
  };

  return { pushToMember, buildMessagePush, buildNotificationPush };
}

module.exports = { registerPushRoutes };
