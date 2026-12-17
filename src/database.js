/**
 * DirectDelivery + DirectUnlock — Database Module
 * JSON file database (data/database.json)
 * Safe load/save with atomic write + auto-backup
 *
 * PRD Collections:
 *   products, users, channels, publishers, shortLinks,
 *   unlockSessions, tasks, transactions, withdrawals,
 *   adEvents, adNetworks, unlockChannels
 */

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'database.json');
const BACKUP_FILE = path.join(DATA_DIR, 'database.backup.json');

// Default empty database structure (PRD collections)
const DEFAULT_DB = {
  products: [],
  users: [],
  channels: [],
  publishers: [],
  shortLinks: [],
  unlockSessions: [],
  tasks: [],
  transactions: [],
  withdrawals: [],
  adEvents: [],
  adNetworks: [],
  unlockChannels: [],
  showcaseChannels: [],
  settings: {
    publisherSharePercent: 0,   // Configurable — owner sets later
    platformSharePercent: 0,
    minWithdrawal: 0,
    currency: 'INR'
  },
  meta: {
    createdAt: null,
    updatedAt: null,
    version: 1
  }
};

let db = null;

// ---- Ensure data directory exists ----
function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

// ---- Load database from file ----
function load() {
  ensureDataDir();

  if (!fs.existsSync(DB_FILE)) {
    // First run — create default
    db = JSON.parse(JSON.stringify(DEFAULT_DB));
    db.meta.createdAt = new Date().toISOString();
    db.meta.updatedAt = db.meta.createdAt;
    save();
    return db;
  }

  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);

    // Merge with defaults — ensures new collections/keys exist
    db = { ...DEFAULT_DB, ...parsed };
    db.settings = { ...DEFAULT_DB.settings, ...(parsed.settings || {}) };
    db.meta = { ...DEFAULT_DB.meta, ...(parsed.meta || {}) };

    // Ensure every collection is an array
    for (const key of Object.keys(DEFAULT_DB)) {
      if (Array.isArray(DEFAULT_DB[key]) && !Array.isArray(db[key])) {
        db[key] = [];
      }
    }

    return db;
  } catch (err) {
    console.error('[DB] Load failed:', err.message);
    // Try backup
    if (fs.existsSync(BACKUP_FILE)) {
      console.warn('[DB] Loading from backup...');
      const backupRaw = fs.readFileSync(BACKUP_FILE, 'utf8');
      db = JSON.parse(backupRaw);
      return db;
    }
    throw err;
  }
}

// ---- Save database to file (atomic) ----
function save() {
  if (!db) return;
  ensureDataDir();

  db.meta.updatedAt = new Date().toISOString();

  // Backup existing before overwrite
  if (fs.existsSync(DB_FILE)) {
    try {
      fs.copyFileSync(DB_FILE, BACKUP_FILE);
    } catch (e) {
      console.warn('[DB] Backup failed:', e.message);
    }
  }

  const tmpFile = DB_FILE + '.tmp';
  const json = JSON.stringify(db, null, 2);
  fs.writeFileSync(tmpFile, json, 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

// ---- Get full DB (lazy-load) ----
function getDB() {
  if (!db) load();
  return db;
}

// ---- Collection helpers ----
function getCollection(name) {
  const d = getDB();
  if (!Array.isArray(d[name])) d[name] = [];
  return d[name];
}

function insert(collection, item) {
  const col = getCollection(collection);
  col.push(item);
  save();
  return item;
}

function find(collection, predicate) {
  return getCollection(collection).filter(predicate);
}

function findOne(collection, predicate) {
  return getCollection(collection).find(predicate);
}

function update(collection, predicate, updates) {
  const col = getCollection(collection);
  let changed = false;
  for (const item of col) {
    if (predicate(item)) {
      Object.assign(item, updates);
      changed = true;
    }
  }
  if (changed) save();
  return changed;
}

function remove(collection, predicate) {
  const d = getDB();
  const col = d[collection] || [];
  const before = col.length;
  d[collection] = col.filter((item) => !predicate(item));
  const removed = before - d[collection].length;
  if (removed > 0) save();
  return removed;
}

// ---- Initialize on require ----
load();

module.exports = {
  getDB,
  save,
  load,
  getCollection,
  insert,
  find,
  findOne,
  update,
  remove,
  DEFAULT_DB,
  DB_FILE
};
