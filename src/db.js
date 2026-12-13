import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Every table carries coach_id so more coaches can be added later without reshaping data.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS coaches (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  email TEXT,
  forward_phone TEXT,
  business_number TEXT UNIQUE,
  timezone TEXT NOT NULL DEFAULT 'America/New_York',
  outbound_pin TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY,
  coach_id INTEGER NOT NULL REFERENCES coaches(id),
  code INTEGER NOT NULL,
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  stripe_customer_id TEXT,
  stripe_payment_method_id TEXT,
  card_brand TEXT,
  card_last4 TEXT,
  portal_token TEXT NOT NULL UNIQUE,
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (coach_id, phone),
  UNIQUE (coach_id, code)
);

CREATE TABLE IF NOT EXISTS rates (
  id INTEGER PRIMARY KEY,
  coach_id INTEGER NOT NULL REFERENCES coaches(id),
  kind TEXT NOT NULL CHECK (kind IN ('phone','in_person')),
  cents_per_block INTEGER NOT NULL,
  block_minutes INTEGER NOT NULL,
  effective_from TEXT NOT NULL, -- YYYY-MM-DD in the coach's time zone
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (coach_id, kind, effective_from)
);

CREATE TABLE IF NOT EXISTS charges (
  id INTEGER PRIMARY KEY,
  coach_id INTEGER NOT NULL REFERENCES coaches(id),
  client_id INTEGER NOT NULL REFERENCES clients(id),
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','processing','paid','failed','no_card','void','paid_outside')),
  stripe_payment_intent_id TEXT,
  failure_message TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  paid_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS calls (
  id INTEGER PRIMARY KEY,
  coach_id INTEGER NOT NULL REFERENCES coaches(id),
  client_id INTEGER REFERENCES clients(id),
  call_sid TEXT NOT NULL UNIQUE,
  direction TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
  client_phone TEXT,
  status TEXT NOT NULL,
  accepted_at TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  billable_minutes INTEGER NOT NULL DEFAULT 0,
  waived INTEGER NOT NULL DEFAULT 0,
  charge_id INTEGER REFERENCES charges(id),
  voicemail_url TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS calls_unbilled ON calls (coach_id, charge_id, client_id);

CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY,
  coach_id INTEGER NOT NULL REFERENCES coaches(id),
  client_id INTEGER NOT NULL REFERENCES clients(id),
  kind TEXT NOT NULL CHECK (kind IN ('in_person','zoom')),
  occurred_at TEXT NOT NULL,
  minutes INTEGER NOT NULL,
  note TEXT,
  waived INTEGER NOT NULL DEFAULT 0,
  charge_id INTEGER REFERENCES charges(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS charge_items (
  id INTEGER PRIMARY KEY,
  charge_id INTEGER NOT NULL REFERENCES charges(id),
  source TEXT NOT NULL CHECK (source IN ('call','session')),
  source_id INTEGER NOT NULL,
  occurred_at TEXT NOT NULL,
  description TEXT NOT NULL,
  minutes INTEGER NOT NULL,
  amount_cents INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  coach_id INTEGER NOT NULL REFERENCES coaches(id),
  to_phone TEXT NOT NULL,
  kind TEXT NOT NULL, -- 'signup_link' (automatic after a new caller's call) or 'manual'
  body TEXT NOT NULL,
  status TEXT NOT NULL, -- sent | failed
  twilio_sid TEXT,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS messages_phone ON messages (coach_id, to_phone);

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY,
  coach_id INTEGER NOT NULL REFERENCES coaches(id),
  client_id INTEGER NOT NULL REFERENCES clients(id),
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('phone','zoom','in_person')),
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','cancelled')),
  booked_by TEXT NOT NULL DEFAULT 'client',
  google_event_id TEXT,
  google_error TEXT,
  session_id INTEGER REFERENCES sessions(id),
  cancelled_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS bookings_one_per_slot ON bookings (coach_id, starts_at) WHERE status = 'booked';

-- The coach opening an extra slot or closing a normal one.
CREATE TABLE IF NOT EXISTS slot_overrides (
  coach_id INTEGER NOT NULL REFERENCES coaches(id),
  starts_at TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('open','closed')),
  PRIMARY KEY (coach_id, starts_at)
);

CREATE TABLE IF NOT EXISTS coach_settings (
  coach_id INTEGER PRIMARY KEY REFERENCES coaches(id),
  json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS google_accounts (
  coach_id INTEGER PRIMARY KEY REFERENCES coaches(id),
  email TEXT,
  refresh_token_enc TEXT NOT NULL,
  access_token TEXT,
  access_expires_at INTEGER,
  calendar_id TEXT NOT NULL DEFAULT 'primary',
  connected_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS billing_runs (
  id INTEGER PRIMARY KEY,
  coach_id INTEGER NOT NULL REFERENCES coaches(id),
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  ran_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  summary TEXT,
  UNIQUE (coach_id, period_start)
);
`;

// Starting rates. Editable later on the dashboard's Rates page.
export const DEFAULT_RATES = [
  { kind: 'phone', cents_per_block: 15000, block_minutes: 45, effective_from: '2000-01-01' },
  { kind: 'in_person', cents_per_block: 18000, block_minutes: 45, effective_from: '2000-01-01' },
  { kind: 'phone', cents_per_block: 18000, block_minutes: 45, effective_from: '2027-01-01' },
  { kind: 'in_person', cents_per_block: 20000, block_minutes: 45, effective_from: '2027-01-01' },
];

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  return db;
}

export function nowIso() {
  return new Date().toISOString();
}

export function newToken() {
  return crypto.randomBytes(24).toString('base64url');
}

// Creates or refreshes the single coach from settings. Returns the coach row.
export function ensureCoach(db, c) {
  const existing = db.prepare('SELECT * FROM coaches WHERE slug = ?').get(c.slug);
  if (existing) {
    db.prepare(`UPDATE coaches SET name=?, email=?, forward_phone=?, business_number=?, timezone=?, outbound_pin=? WHERE id=?`)
      .run(c.name, c.email || null, c.forwardPhone || null, c.businessNumber || null, c.timezone, c.outboundPin || null, existing.id);
  } else {
    db.prepare(`INSERT INTO coaches (slug, name, email, forward_phone, business_number, timezone, outbound_pin) VALUES (?,?,?,?,?,?,?)`)
      .run(c.slug, c.name, c.email || null, c.forwardPhone || null, c.businessNumber || null, c.timezone, c.outboundPin || null);
  }
  const coach = db.prepare('SELECT * FROM coaches WHERE slug = ?').get(c.slug);
  const hasRates = db.prepare('SELECT COUNT(*) n FROM rates WHERE coach_id = ?').get(coach.id).n;
  if (!hasRates) {
    const ins = db.prepare('INSERT INTO rates (coach_id, kind, cents_per_block, block_minutes, effective_from) VALUES (?,?,?,?,?)');
    for (const r of DEFAULT_RATES) ins.run(coach.id, r.kind, r.cents_per_block, r.block_minutes, r.effective_from);
  }
  return coach;
}

// ---------- clients ----------

export function nextClientCode(db, coachId) {
  const row = db.prepare('SELECT MAX(code) m FROM clients WHERE coach_id = ?').get(coachId);
  return Math.max(100, row.m || 100) + 1; // short codes 101, 102, ... for dialing out from a flip phone
}

export function findClientByPhone(db, coachId, phone) {
  if (!phone) return null;
  return db.prepare('SELECT * FROM clients WHERE coach_id = ? AND phone = ?').get(coachId, phone) || null;
}

export function getClient(db, id) {
  return db.prepare('SELECT * FROM clients WHERE id = ?').get(id) || null;
}

// Insert or update a client matched by phone (then email). Links earlier unbilled calls from that phone.
export function upsertClient(db, coachId, { name, email, phone, notes }) {
  let client = findClientByPhone(db, coachId, phone);
  if (!client && email) {
    client = db.prepare('SELECT * FROM clients WHERE coach_id = ? AND lower(email) = lower(?)').get(coachId, email) || null;
  }
  if (client) {
    db.prepare('UPDATE clients SET name=?, email=?, phone=?, notes=COALESCE(?, notes), active=1 WHERE id=?')
      .run(name, email || null, phone || null, notes ?? null, client.id);
  } else {
    const info = db.prepare('INSERT INTO clients (coach_id, code, name, email, phone, portal_token, notes) VALUES (?,?,?,?,?,?,?)')
      .run(coachId, nextClientCode(db, coachId), name, email || null, phone || null, newToken(), notes || null);
    client = { id: info.lastInsertRowid };
  }
  if (phone) linkUnknownCalls(db, coachId, client.id, phone);
  return getClient(db, client.id);
}

export function linkUnknownCalls(db, coachId, clientId, phone) {
  return db.prepare('UPDATE calls SET client_id = ? WHERE coach_id = ? AND client_id IS NULL AND client_phone = ? AND charge_id IS NULL')
    .run(clientId, coachId, phone).changes;
}
