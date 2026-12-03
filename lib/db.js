'use strict';
// SQLite database: applications, admins, sign-in sessions and the email log.

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function openDatabase(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS applications (
      id INTEGER PRIMARY KEY,
      ref TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      track TEXT NOT NULL,
      team_name TEXT NOT NULL,
      institution TEXT NOT NULL,
      city TEXT NOT NULL,
      team_size INTEGER NOT NULL,
      lead_name TEXT NOT NULL,
      lead_email TEXT NOT NULL,
      lead_phone TEXT NOT NULL,
      category TEXT NOT NULL,
      challenge TEXT NOT NULL,
      data TEXT NOT NULL
    );
    -- One row per team member, so a person can be on only one team
    CREATE TABLE IF NOT EXISTS participants (
      email TEXT PRIMARY KEY,
      application_id INTEGER NOT NULL REFERENCES applications(id)
    );

    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'user')),
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      created_by TEXT,
      last_login_at TEXT
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_campaigns (
      id INTEGER PRIMARY KEY,
      created_at TEXT NOT NULL,
      admin_username TEXT NOT NULL,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      audience TEXT NOT NULL
    );
    -- One message per team, with placeholders already filled in
    CREATE TABLE IF NOT EXISTS email_messages (
      id INTEGER PRIMARY KEY,
      campaign_id INTEGER NOT NULL REFERENCES email_campaigns(id),
      ref TEXT NOT NULL,
      team_name TEXT NOT NULL,
      to_addr TEXT NOT NULL,
      cc_addrs TEXT NOT NULL,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
      error TEXT,
      sent_at TEXT
    );
    CREATE INDEX IF NOT EXISTS email_messages_pending ON email_messages(status) WHERE status = 'pending';
  `);
  allowUserRole(db);
  return db;
}

// Databases created before the "user" role only allow owner/admin; rebuild the table to allow it, keeping every row
function allowUserRole(db) {
  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'admins'").get();
  if (sql.includes("'user'")) return;
  db.exec('PRAGMA foreign_keys = OFF');
  transaction(db, () => {
    db.exec(`
      CREATE TABLE admins_new (
        id INTEGER PRIMARY KEY,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'user')),
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        created_by TEXT,
        last_login_at TEXT
      );
      INSERT INTO admins_new SELECT id, username, name, email, role, password_hash, created_at, created_by, last_login_at FROM admins;
      DROP TABLE admins;
      ALTER TABLE admins_new RENAME TO admins;
    `);
  });
  db.exec('PRAGMA foreign_keys = ON');
}

// Run fn inside a transaction
function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { openDatabase, transaction };
