require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const http = require('http');
const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');

const env = require('./config/env');
const { pool, runMigrations } = require('./config/db');
const { apiLimiter } = require('./middleware/rateLimiter');
const storage = require('./utils/storage');
const { verifyUrl } = require('./utils/signedUpload');
const { SOCKET_SCOPE } = require('./utils/jwtHelper');

// ─── Route imports ─────────────────────────────────────────────────────
const authRoutes = require('./routes/authRoutes');
const employeeRoutes = require('./routes/employeeRoutes');
const inventoryRoutes = require('./routes/inventoryRoutes');
const orderRoutes = require('./routes/orderRoutes');
const clientRoutes = require('./routes/clientRoutes');
const serviceRoutes = require('./routes/serviceRoutes');
const bundleRoutes = require('./routes/bundleRoutes');
const catalogRoutes = require('./routes/catalogRoutes');
const locationRoutes = require('./routes/locationRoutes');
const auditRoutes = require('./routes/auditRoutes');

const app = express();
const server = http.createServer(app);

// Trust proxy for rate limiting behind Railway/reverse proxy
app.set('trust proxy', 1);

server.on('error', (err) => {
  console.error('❌ Server error:', err.message);
});

// ─── CORS Configuration ───────────────────────────────────────────────
// In development: allow all origins for local dev
// In production: restrict to CORS_ORIGIN env var (comma-separated domains)
const corsOrigin =
  env.NODE_ENV !== 'production'
    ? '*'
    : env.CORS_ORIGIN
      ? env.CORS_ORIGIN.split(',').map((s) => s.trim())
      : false; // safe default: deny all external origins

const corsOptions = {
  origin: corsOrigin,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true,
};

// ─── Socket.io for real-time updates ───────────────────────────────────
const io = new Server(server, {
  cors: corsOptions,
});

// Make io accessible to controllers
app.set('io', io);

// Authenticate Socket.io connections using JWT from handshake auth
io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) {
    return next(new Error('Authentication required.'));
  }
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET);

    // Only a token minted for this purpose. Accepting a full access token here
    // too would let a page keep using one it should never have had, and would
    // leave no reason for the short-lived one to exist.
    if (decoded.scope !== SOCKET_SCOPE) {
      return next(new Error('A socket token is required.'));
    }

    socket.user = decoded; // { id, role, scope }
    next();
  } catch {
    return next(new Error('Invalid or expired token.'));
  }
});

io.on('connection', (socket) => {
  console.log(`🔌 Socket connected: ${socket.id} (user: ${socket.user?.id}, role: ${socket.user?.role})`);

  socket.on('join-merchant', (merchantId) => {
    // Only merchants can join merchant rooms, and only their own
    if (socket.user?.role === 'merchant' && socket.user.id === merchantId) {
      socket.join(`merchant-${merchantId}`);
      console.log(`Socket ${socket.id} joined merchant-${merchantId}`);
    } else {
      socket.emit('error', { message: 'Unauthorized to join this room.' });
    }
  });

  // NOTE: there is deliberately no `employee-<id>` room. The Android app has no
  // socket client, so nothing could ever join it; suspension propagates via the
  // 403 ACCOUNT_SUSPENDED that authMiddleware returns on the next request.

  socket.on('disconnect', () => {
    console.log(`🔌 Socket disconnected: ${socket.id}`);
  });
});

// ─── Middleware ─────────────────────────────────────────────────────────
app.use(helmet());
app.use(cors(corsOptions));
// Use 'combined' format in production for structured logs, 'dev' in development
app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));
// 10mb was inherited and is far past anything this API accepts as JSON:
// the largest body is an order, now capped at 200 items. Storefront
// photos arrive as multipart and are bounded separately by multer.
app.use(express.json({ limit: '256kb' }));
app.use(express.urlencoded({ extended: true }));

// Apply rate limiting to all API routes
app.use('/api/', apiLimiter);

// ─── Uploaded storefront photos ────────────────────────────────────────
// Served statically because an <img> tag cannot carry an Authorization
// header. Filenames are 32 random hex characters (see utils/storage), so a
// URL cannot be derived from a client id or business name.
//
// Unguessability alone made every URL permanent, though: one leaked link
// worked forever, for anyone. Each URL now carries an expiring signature
// checked here, before a single byte is read — so a copy taken today stops
// working tomorrow, while an <img> tag still needs no header.
//
// Read through the storage layer rather than express.static, so the same
// route serves local disk and an S3 bucket identically. Keeping the bytes
// behind this handler is also what keeps the signature meaningful: served
// straight from a bucket, the URLs would be permanent again.
// `/uploads/*`, not Express 5's `/uploads/*splat` — this is Express 4, where
// the named form would match the literal text "splat" and nothing else.
app.get('/uploads/*', async (req, res) => {
  // req.path is already URL-decoded and normalised by Express, and the
  // signature covers exactly this string — a traversal attempt changes the
  // path and therefore fails the check rather than escaping the root.
  const relativePath = req.path.replace(/^\/uploads\/+/, '');
  const { valid, reason } = verifyUrl(relativePath, req.query.e, req.query.s);

  if (!valid) {
    // 403 rather than 404: the file may well exist, and saying so costs
    // nothing when the filename was unguessable to begin with.
    return res
      .status(403)
      .json({ error: 'This image link has expired.', code: `LINK_${String(reason).toUpperCase()}` });
  }

  let file;
  try {
    file = await storage.read(relativePath);
  } catch (err) {
    console.error('Failed to read upload:', relativePath, err.message);
    return res.status(500).json({ error: 'Could not load this image.' });
  }

  if (!file) return res.status(404).json({ error: 'Image not found.' });

  // Never let a stray upload be interpreted as markup or script.
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', 'inline');
  // Relaxed because the dashboard and the API are on different origins here;
  // helmet's default would block the load.
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  // A leaked link should not become a search result.
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noimageindex');
  // The URL carries its own signature; keep it out of anyone's Referer.
  res.setHeader('Referrer-Policy', 'no-referrer');
  // Private, so a shared proxy never serves one viewer's image to another,
  // and never past the life of the link that fetched it.
  res.setHeader('Cache-Control', 'private, max-age=86400');
  if (file.length != null) res.setHeader('Content-Length', file.length);

  file.stream.on('error', (err) => {
    console.error('Upload stream failed:', relativePath, err.message);
    // Headers are already out by now; ending the response is all that is left.
    res.destroy();
  });
  file.stream.pipe(res);
});

// ─── Health check ──────────────────────────────────────────────────────
app.get('/api/health', async (req, res) => {
  let dbStatus = 'unknown';
  try {
    await pool.query('SELECT 1');
    dbStatus = 'connected';
  } catch (err) {
    dbStatus = 'disconnected';
  }

  const status = dbStatus === 'connected' ? 'ok' : 'degraded';

  res.status(dbStatus === 'connected' ? 200 : 503).json({
    status,
    database: dbStatus,
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    environment: env.NODE_ENV,
  });
});

// ─── Routes ────────────────────────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/employees', employeeRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/clients', clientRoutes);
app.use('/api/services', serviceRoutes);
app.use('/api/bundles', bundleRoutes);
// One read of everything sellable, for the salesman app's order screen.
app.use('/api/catalog', catalogRoutes);
app.use('/api/locations', locationRoutes);
// What the merchant did, and when.
app.use('/api/audit', auditRoutes);

// ─── 404 handler ───────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: `Route ${req.method} ${req.url} not found.` });
});

// ─── Global error handler ──────────────────────────────────────────────
app.use((err, req, res, _next) => {
  // body-parser rejects a malformed or oversized body before any route runs,
  // and tags the error with the status it wants. Those are the client's
  // mistake, not ours: answering 500 both misreports the cause and buries a
  // real crash under a stream of self-inflicted "unhandled error" logs.
  const status = err.status || err.statusCode;
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body is too large.' });
  }
  if (status === 400 && err.type) {
    return res.status(400).json({ error: 'Malformed request body.' });
  }

  console.error('🔥 Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error.' });
});

// ─── Start server ──────────────────────────────────────────────────────
const PORT = env.PORT;

/**
 * Retry database initialisation with exponential backoff.
 * This gives PostgreSQL time to finish starting up in Docker.
 */
async function waitForDatabase(retries = 10, delayMs = 2000) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await runMigrations();
      console.log('📊 Database tables ready');
      return;
    } catch (err) {
      if (attempt < retries) {
        console.warn(`⏳ Database not ready (attempt ${attempt}/${retries}): ${err.message}`);
        console.warn(`   Retrying in ${delayMs / 1000}s...`);
        await new Promise((r) => setTimeout(r, delayMs));
        delayMs *= 1.5; // exponential backoff
      } else {
        throw err;
      }
    }
  }
}

async function start() {
  try {
    // Auto-create tables on startup (with retries for Docker startup race)
    await waitForDatabase();

    server.listen(PORT, () => {
      console.log(`
╔══════════════════════════════════════════════╗
║   🚀 Salesman Tracker Backend Server        ║
║   Running on http://localhost:${PORT}          ║
║   Environment: ${env.NODE_ENV.padEnd(15)}         ║
║   CORS: ${corsOrigin === '*' ? 'All origins (dev)' : Array.isArray(corsOrigin) ? corsOrigin.join(', ') : 'Same-origin only (prod)'}
╚══════════════════════════════════════════════╝
      `);
    });
  } catch (err) {
    console.error('❌ Failed to start server:', err.message);
    process.exit(1);
  }
}

// Only listen when run as a program. Requiring this module from a test used to
// bind a real port, which is why the suites had to pick magic port numbers.
if (require.main === module) {
  start();
}

// ─── Graceful shutdown ─────────────────────────────────────────────────
process.on('SIGTERM', async () => {
  console.log('\n🛑 SIGTERM received — shutting down gracefully...');
  server.close(async () => {
    console.log('📡 HTTP server closed');
    await pool.end();
    console.log('🗄️  Database pool closed');
    process.exit(0);
  });
  // Force exit after 10s if graceful shutdown hangs
  setTimeout(() => {
    console.error('⚠️  Forced shutdown after timeout');
    process.exit(1);
  }, 10000);
});

process.on('SIGINT', async () => {
  console.log('\n🛑 SIGINT received — shutting down gracefully...');
  server.close(async () => {
    console.log('📡 HTTP server closed');
    await pool.end();
    console.log('🗄️  Database pool closed');
    process.exit(0);
  });
  setTimeout(() => {
    console.error('⚠️  Forced shutdown after timeout');
    process.exit(1);
  }, 10000);
});

module.exports = { app, server, io };
