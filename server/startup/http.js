// The HTTP stack, in the order server.js used to register it inline: CORS, JSON body
// parsing with the Resend raw-body hook, urlencoded bodies, the /api rate limiter split by
// method, the security headers, and the database guard every route sits behind.
//
// The order is the contract. The raw-body hook has to be inside express.json before any
// webhook route parses; the limiter has to be registered before the routes; connectDB has
// to mount before anything that touches a model. So the whole stack is applied in one call
// at the one line where the first of those app.use calls used to be.
//
// Nothing here owns state. The connection promise is shared with the startup connection
// block in server.js through the dbState object passed in, and the two helpers defined
// later in server.js arrive as thunks, so this module can load before them.
const mongoose = require('mongoose');

// A MongoDB failure, said in one line without the connection string. The driver's message
// names the cause (bad auth, a missing role, an unresolvable host, a refused IP) and is the
// difference between a five minute fix and an afternoon of guessing.
const describeMongoFailure = (err) => {
  const message = String((err && (err.message || err.reason)) || err || 'unknown error');
  const code = err && (err.code || err.cause && err.cause.code);
  return `${code ? code + ': ' : ''}${message}`.replace(/\s+/g, ' ').slice(0, 300);
};

const getMongoUri = () => {
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI must be configured.');
  return process.env.MONGO_URI;
};

const getMongoOptions = () => ({
  serverSelectionTimeoutMS: 10000,
  connectTimeoutMS: 15000,
  socketTimeoutMS: 30000,
  tls: true,
  maxPoolSize: process.env.VERCEL ? 2 : 25, // Auto-scales to 25 connections in standalone node server (supports 100+ concurrent users effortlessly)
  minPoolSize: 0,
  maxIdleTimeMS: 15000
});

// Set by applyHttpStack. Both are per-process singletons, exactly as they were when this
// code lived inline in server.js.
let dbState = null;
let ensureEmailDeliveryIndexes = null;

const connectDB = async (req, res, next) => {
  // Bypass database connection check for the diagnostics endpoint itself
  if (req.path.includes('db-test') || req.url.includes('db-test')) {
    return next();
  }
  // Test harness escape hatch: lets route-level tests (auth, validation) run
  // without a database. Never set outside the test suites.
  if (process.env.ZC_SKIP_DB === '1') {
    return next();
  }

  const state = mongoose.connection.readyState;

  // 1 = connected
  if (state === 1) {
    try {
      await ensureEmailDeliveryIndexes();
      return next();
    } catch (err) {
      console.error('Email delivery indexes could not be initialized:', err.message);
      return res.status(503).json({ error: 'Email delivery storage is unavailable' });
    }
  }

  try {
    if (!dbState.promise || state === 0 || state === 3) {
      console.log('Establishing MongoDB Atlas connection (serverless)...');
      const uri = getMongoUri();
      dbState.promise = mongoose.connect(uri, getMongoOptions());
    }
    await dbState.promise;
    await ensureEmailDeliveryIndexes();
    next();
  } catch (err) {
    // The driver's own reason is the only thing that makes this diagnosable: "bad auth",
    // "not authorized on <db>", "querySrv ENOTFOUND", a timeout. It never contains the
    // connection string, so keep it in the log and keep it out of the public response.
    console.error('Database connection failed in middleware:', describeMongoFailure(err));
    dbState.promise = null;
    res.status(500).json({ error: 'Database connection failed (middleware connect)' });
  }
};

function applyHttpStack(app, deps) {
  const {
    express, cors, getAppBaseUrl, publicApiRateLimit, publicMutationRateLimit,
    dbState: connectionState, ensureEmailDeliveryIndexes: ensureIndexes
  } = deps;

  dbState = connectionState;
  ensureEmailDeliveryIndexes = ensureIndexes;

  app.use(cors({
    origin: (origin, callback) => {
      const configuredOrigins = String(process.env.CORS_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean);
      const allowedOrigins = new Set([...configuredOrigins, getAppBaseUrl(), 'http://localhost:3000', 'http://127.0.0.1:3000']);
      if (!origin || allowedOrigins.has(origin)) return callback(null, true);
      return callback(new Error('Origin is not allowed by CORS.'));
    },
    credentials: true
  }));
  app.use(express.json({
    limit: '15mb',
    verify: (req, res, buffer) => {
      if (req.originalUrl.startsWith('/api/email/webhooks/resend')) req.rawBody = Buffer.from(buffer);
    }
  }));
  app.use(express.urlencoded({ limit: '15mb', extended: true }));
  app.use('/api', (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return publicApiRateLimit(req, res, next);
    return publicMutationRateLimit(req, res, next);
  });
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Cross-Origin-Resource-Policy': 'same-site',
      'Content-Security-Policy-Report-Only': "default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; upgrade-insecure-requests"
    });
    if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
      res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  app.use(connectDB);
}

module.exports = { applyHttpStack, connectDB, describeMongoFailure, getMongoUri, getMongoOptions };
