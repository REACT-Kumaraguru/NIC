'use strict';
// Admin accounts and sign-in sessions. Passwords are stored as scrypt hashes, sessions as SHA-256 of the cookie token.

const crypto = require('node:crypto');

const SESSION_HOURS = 12;
const COOKIE = 'nic_admin';
const USERNAME = /^[a-z0-9._-]{3,32}$/;
const MIN_PASSWORD = 10;

// Roles: "owner" (shown as Administrator) manages everyone, "admin" manages users, "user" manages nobody.
// Everyone can view applications, email teams and export.
const ROLES = ['owner', 'admin', 'user'];
const MANAGES = { owner: ['owner', 'admin', 'user'], admin: ['user'], user: [] };

function canManage(actorRole, targetRole) {
  return (MANAGES[actorRole] || []).includes(targetRole);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function verifyPassword(password, stored) {
  const [scheme, salt, hash] = String(stored).split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = crypto.scryptSync(password, Buffer.from(salt, 'base64'), expected.length);
  return crypto.timingSafeEqual(actual, expected);
}

// Used when the username does not exist, so a failed sign-in takes the same time either way
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString('hex'));

function generatePassword() {
  return crypto.randomBytes(12).toString('base64url');
}

function sha256(s) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function createAuth(db) {
  const q = {
    count: db.prepare('SELECT COUNT(*) AS n FROM admins'),
    owners: db.prepare("SELECT COUNT(*) AS n FROM admins WHERE role = 'owner'"),
    byUsername: db.prepare('SELECT * FROM admins WHERE username = ?'),
    byId: db.prepare('SELECT * FROM admins WHERE id = ?'),
    list: db.prepare(`SELECT id, username, name, email, role, created_at, created_by, last_login_at FROM admins
      ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, username`),
    insert: db.prepare('INSERT INTO admins (username, name, email, role, password_hash, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    remove: db.prepare('DELETE FROM admins WHERE id = ?'),
    setPassword: db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?'),
    setOwnerHash: db.prepare("UPDATE admins SET password_hash = ?, role = 'owner' WHERE id = ?"),
    setProfile: db.prepare('UPDATE admins SET name = ?, email = ? WHERE id = ?'),
    touchLogin: db.prepare('UPDATE admins SET last_login_at = ? WHERE id = ?'),
    newSession: db.prepare('INSERT INTO sessions (token_hash, admin_id, expires_at) VALUES (?, ?, ?)'),
    session: db.prepare(`SELECT a.id, a.username, a.name, a.email, a.role FROM sessions s
      JOIN admins a ON a.id = s.admin_id WHERE s.token_hash = ? AND s.expires_at > ?`),
    endSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    endAllFor: db.prepare('DELETE FROM sessions WHERE admin_id = ?'),
    endOthersFor: db.prepare('DELETE FROM sessions WHERE admin_id = ? AND token_hash != ?'),
    purge: db.prepare('DELETE FROM sessions WHERE expires_at <= ?')
  };

  setInterval(() => q.purge.run(Date.now()), 60 * 60 * 1000).unref();

  return {
    COOKIE,
    MIN_PASSWORD,
    USERNAME,
    ROLES,
    canManage,
    generatePassword,

    hasAdmins: () => q.count.get().n > 0,
    ownerCount: () => q.owners.get().n,
    list: () => q.list.all(),
    get: id => q.byId.get(id),
    find: username => q.byUsername.get(String(username || '').trim().toLowerCase()),

    create({ username, name, email, role, password, createdBy }) {
      const r = q.insert.run(username, name, email, role, hashPassword(password), new Date().toISOString(), createdBy || null);
      return Number(r.lastInsertRowid);
    },
    // Create the account as an owner with an already-hashed password, or reset an existing one to it
    seedOwner(username, passwordHash) {
      const a = q.byUsername.get(username);
      if (a) {
        q.setOwnerHash.run(passwordHash, a.id);
        q.endAllFor.run(a.id);
        return 'reset';
      }
      q.insert.run(username, 'Administrator', '', 'owner', passwordHash, new Date().toISOString(), null);
      return 'created';
    },
    remove(id) {
      q.endAllFor.run(id);
      q.remove.run(id);
    },
    setPassword(id, password, keepToken) {
      q.setPassword.run(hashPassword(password), id);
      if (keepToken) q.endOthersFor.run(id, sha256(keepToken));
      else q.endAllFor.run(id);
    },
    setProfile(id, name, email) {
      q.setProfile.run(name, email, id);
    },
    checkPassword(id, password) {
      const a = q.byId.get(id);
      return !!a && verifyPassword(password, a.password_hash);
    },

    // Returns the admin row on success, null otherwise
    signIn(username, password) {
      const a = q.byUsername.get(String(username || '').trim().toLowerCase());
      const ok = verifyPassword(String(password || ''), a ? a.password_hash : DUMMY_HASH);
      if (!a || !ok) return null;
      q.touchLogin.run(new Date().toISOString(), a.id);
      return a;
    },
    startSession(adminId) {
      const token = crypto.randomBytes(32).toString('base64url');
      q.newSession.run(sha256(token), adminId, Date.now() + SESSION_HOURS * 3600 * 1000);
      return token;
    },
    // The signed-in admin for this request, or null
    current(req) {
      const token = parseCookies(req.headers.cookie)[COOKIE];
      if (!token) return null;
      const a = q.session.get(sha256(token), Date.now());
      return a ? Object.assign({ token }, a) : null;
    },
    endSession(token) {
      q.endSession.run(sha256(token));
    },
    cookie(token, secure) {
      const parts = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${token ? SESSION_HOURS * 3600 : 0}`];
      if (secure) parts.push('Secure');
      return parts.join('; ');
    }
  };
}

module.exports = { createAuth };
