/**
 * DirectDelivery + DirectUnlock — Main Server
 * Phase 3: Main Admin Bot integrated
 */

require('dotenv').config();

const express = require('express');
const session = require('express-session');
const path = require('path');
const db = require('./src/database');

// Prevent process crash from stray async errors (Render safety)
process.on('unhandledRejection', (reason) => {
  console.error('[UNHANDLED_REJECTION]', reason && reason.stack ? reason.stack : reason);
});
process.on('uncaughtException', (err) => {
  console.error('[UNCAUGHT_EXCEPTION]', err && err.stack ? err.stack : err);
});

const managerBot = require('./src/managerBot');
const linkBot = require('./src/linkBot');
const directUnlockBot = require('./src/directUnlockBot');
const fileBot = require('./src/fileBot');

const app = express();
const PORT = process.env.PORT || 3000;

// ---- Trust proxy (Render) ----
app.set('trust proxy', 1);

// ---- Body parsers ----
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// ---- Session ----
app.use(session({
  name: 'dd.sid',
  secret: process.env.SESSION_SECRET || 'dev-only-insecure-secret-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 7 * 24 * 60 * 60 * 1000
  }
}));

// ---- Request logger ----
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    console.log(`[HTTP] ${req.method} ${req.originalUrl} → ${res.statusCode} (${Date.now() - start}ms)`);
  });
  next();
});

// ---- Static ----
app.use(express.static(path.join(__dirname, 'public')));

// ---- Routes ----
app.get('/', (req, res) => {
  res.json({
    success: true,
    service: 'DirectDelivery',
    version: '1.0.0',
    phase: 'Phase 3 — Admin Bot',
    timestamp: new Date().toISOString()
  });
});

app.get('/api/health', (req, res) => {
  const d = db.getDB();
  res.json({
    success: true,
    status: 'ok',
    uptime: process.uptime(),
    bots: {
      manager: managerBot.isEnabled()
    },
    collections: {
      products: d.products.length,
      publishers: d.publishers.length,
      shortLinks: d.shortLinks.length,
      unlockSessions: d.unlockSessions.length
    }
  });
});


// ---- Miniapp product API ----
app.get('/api/miniapp/products/:id', (req, res) => {
  const p = db.findOne('products', x => x.id === req.params.id);
  if (!p) return res.status(404).json({ success: false, error: 'Product not found' });
  res.json({ success: true, product: { id: p.id, name: p.name, description: p.description, fileType: p.fileType } });
});

app.get('/miniapp', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'miniapp.html'));
});

// ---- 404 ----

// ---- Mini App: session state ----
app.get('/api/miniapp/session/:id', (req, res) => {
  const s = db.findOne('unlockSessions', x => x.id === req.params.id);
  if (!s) return res.status(404).json({ success: false, error: 'Session not found' });
  res.json({
    success: true,
    session: {
      id: s.id,
      productId: s.productId,
      adsCompleted: s.adsCompleted || 0,
      adsTotal: s.adsTotal || 5,
      status: s.status || 'pending'
    }
  });
});

// ---- Mini App: ad complete ----
app.post('/api/miniapp/ads/complete', (req, res) => {
  try {
    const { sessionId } = req.body || {};
    if (!sessionId) return res.status(400).json({ success: false, error: 'Missing sessionId' });
    const s = db.findOne('unlockSessions', x => x.id === sessionId);
    if (!s) return res.status(404).json({ success: false, error: 'Session not found' });
    if (s.status === 'completed') return res.json({ success: true, adsCompleted: s.adsCompleted, adsTotal: s.adsTotal });

    s.adsCompleted = Math.min((s.adsCompleted || 0) + 1, s.adsTotal || 5);
    db.save();
    res.json({ success: true, adsCompleted: s.adsCompleted, adsTotal: s.adsTotal });
  } catch (err) {
    console.error('[ads/complete] error:', err.message);
    res.status(500).json({ success: false, error: 'Server error' });
  }
});

// ---- Mini App: finalize unlock ----
app.post('/api/miniapp/finalize', (req, res) => {
  try {
    const { sessionId } = req.body || {};
    if (!sessionId) return res.status(400).json({ success: false, error: 'Missing sessionId' });
    const s = db.findOne('unlockSessions', x => x.id === sessionId);
    if (!s) return res.status(404).json({ success: false, error: 'Session not found' });
    if ((s.adsCompleted || 0) < (s.adsTotal || 5)) {
      return res.status(400).json({ success: false, error: 'Complete all 5 ads first' });
    }
    s.status = 'completed';
    s.completedAt = new Date().toISOString();
    db.save();
    const fileBot = process.env.FILE_BOT_USERNAME || 'DirectDeliveryFileBot';
    res.json({ success: true, fileBotUrl: 'https://t.me/' + fileBot + '?start=' + encodeURIComponent(s.productId) });
  } catch (err) {
    console.error('[finalize] error:', err.message);
    res.status(500).json({ success: false, error: 'Server error' });
  }
});

app.use((req, res) => {
  res.status(404).json({ success: false, error: 'Not found', path: req.originalUrl });
});

// ---- Error handler ----
app.use((err, req, res, next) => {
  console.error('[ERROR]', err.stack || err.message);
  if (res.headersSent) return next(err);
  res.status(err.status || 500).json({
    success: false,
    error: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message
  });
});

// ---- Start ----
app.listen(PORT, () => {
  console.log('=================================================');
  console.log('  DirectDelivery server started');
  console.log('  URL:  http://localhost:' + PORT);
  console.log('  Env:  ' + (process.env.NODE_ENV || 'development'));
  console.log('=================================================');

  // Start bots (graceful if tokens missing)
  managerBot.start();
  linkBot.start();
  directUnlockBot.start();
  fileBot.start();
});

// ---- Graceful shutdown ----
process.on('SIGINT', () => {
  console.log('\n[SHUTDOWN] Stopping bots + saving database...');
  try { managerBot.stop(); linkBot.stop(); directUnlockBot.stop(); fileBot.stop(); } catch (e) {}
  try { db.save(); } catch (e) {}
  process.exit(0);
});
