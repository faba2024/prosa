import { DatabaseSync } from 'node:sqlite';
import { randomBytes, createCipheriv, createDecipheriv, createHash, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const DATA_DIR = resolve(process.env.DATA_DIR || 'data');
export const UPLOADS = join(DATA_DIR, 'uploads');
mkdirSync(UPLOADS, { recursive: true });

const db = new DatabaseSync(join(DATA_DIR, 'prosa.db'));
db.exec(`
PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS orgs (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'teste', created_at INTEGER NOT NULL,
  hours TEXT, away_message TEXT, ask_rating INTEGER NOT NULL DEFAULT 1,
  api_key_hash TEXT UNIQUE, hook_url TEXT, hook_secret TEXT);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, pass TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','agent')), active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sectors (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name TEXT NOT NULL, auto_assign INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sector_users (
  sector_id INTEGER NOT NULL REFERENCES sectors(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY (sector_id, user_id));
CREATE TABLE IF NOT EXISTS bots (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, steps TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS channels (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name TEXT NOT NULL, type TEXT NOT NULL CHECK (type IN ('teste','whatsapp')),
  phone_number_id TEXT, token_enc TEXT, secret_enc TEXT, verify_token TEXT, hook_key TEXT UNIQUE,
  bot_id INTEGER REFERENCES bots(id) ON DELETE SET NULL, last_event_at INTEGER);
CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT, notes TEXT, opt_out INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, UNIQUE (org_id, phone));
CREATE TABLE IF NOT EXISTS tags (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name TEXT NOT NULL, color TEXT NOT NULL, UNIQUE (org_id, name));
CREATE TABLE IF NOT EXISTS contact_tags (
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE, PRIMARY KEY (contact_id, tag_id));
CREATE TABLE IF NOT EXISTS chats (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  sector_id INTEGER REFERENCES sectors(id) ON DELETE SET NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('bot','waiting','open','closed')),
  unread INTEGER NOT NULL DEFAULT 0, last_text TEXT NOT NULL DEFAULT '', last_at INTEGER NOT NULL,
  last_in_at INTEGER, bot_state TEXT, UNIQUE (contact_id, channel_id));
CREATE INDEX IF NOT EXISTS chats_list ON chats (org_id, status, last_at DESC);
CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, sector_id INTEGER REFERENCES sectors(id) ON DELETE SET NULL,
  opened_at INTEGER NOT NULL, first_reply_at INTEGER, closed_at INTEGER, rating INTEGER, rating_asked INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS tickets_org ON tickets (org_id, opened_at);
CREATE INDEX IF NOT EXISTS tickets_chat ON tickets (chat_id, id DESC);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('in','out','note','system')),
  author TEXT, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, body TEXT NOT NULL DEFAULT '',
  media_type TEXT, media_name TEXT, media_file TEXT, media_ref TEXT,
  status TEXT, error TEXT, external_id TEXT, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS messages_chat ON messages (chat_id, id);
CREATE INDEX IF NOT EXISTS messages_org ON messages (org_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS messages_ext ON messages (org_id, external_id) WHERE external_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS quick_replies (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  shortcut TEXT NOT NULL, body TEXT NOT NULL, UNIQUE (org_id, shortcut));
CREATE TABLE IF NOT EXISTS scheduled (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, body TEXT NOT NULL, send_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', error TEXT);
CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  name TEXT NOT NULL, body TEXT NOT NULL, template TEXT, language TEXT, start_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','paused','done')), created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS campaign_items (
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending', message_id INTEGER REFERENCES messages(id) ON DELETE SET NULL, error TEXT,
  PRIMARY KEY (campaign_id, contact_id));
CREATE TABLE IF NOT EXISTS stages (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, name TEXT NOT NULL, position INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS deals (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  stage_id INTEGER NOT NULL REFERENCES stages(id), title TEXT NOT NULL, cents INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
`);

const cache = new Map();
const st = (sql) => { let s = cache.get(sql); if (!s) cache.set(sql, (s = db.prepare(sql))); return s; };
export const get = (sql, ...a) => st(sql).get(...a);
export const all = (sql, ...a) => st(sql).all(...a);
export const run = (sql, ...a) => st(sql).run(...a);
export const insert = (table, row) => {
  const k = Object.keys(row);
  return Number(run(`INSERT INTO ${table} (${k}) VALUES (${k.map(() => '?')})`, ...k.map((x) => row[x] ?? null)).lastInsertRowid);
};
export const update = (table, id, row) => {
  const k = Object.keys(row);
  if (k.length) run(`UPDATE ${table} SET ${k.map((x) => `${x} = ?`)} WHERE id = ?`, ...k.map((x) => row[x] ?? null), id);
};
// fn precisa ser síncrona: a conexão é única e um await no meio misturaria transações.
export const tx = (fn) => {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
};

// ---- segredos ----
const keyFile = join(DATA_DIR, 'secret.key');
if (!process.env.APP_SECRET && !existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString('hex'), { mode: 0o600 });
const key = createHash('sha256').update(process.env.APP_SECRET || readFileSync(keyFile, 'utf8')).digest();
export const encrypt = (text) => {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
};
export const decrypt = (b64) => {
  const b = Buffer.from(b64, 'base64'), d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
};
export const sha = (s) => createHash('sha256').update(s).digest('hex');
export const token = (n = 24) => randomBytes(n).toString('base64url');
export const hashPass = (p) => { const s = randomBytes(16); return `${s.toString('hex')}:${scryptSync(p, s, 64).toString('hex')}`; };
export const checkPass = (p, stored) => {
  const [s, h] = stored.split(':');
  return timingSafeEqual(scryptSync(p, Buffer.from(s, 'hex'), 64), Buffer.from(h, 'hex'));
};
export const now = () => Date.now();
