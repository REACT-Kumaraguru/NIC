'use strict';
// NIC 2027 website, application form backend and admin portal.
// Needs Node 22.13 or later (built-in SQLite). The only package is nodemailer, for email.

const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { openDatabase, transaction } = require('./lib/db');
const { createAuth } = require('./lib/auth');
const { createMailer, fillPlaceholders } = require('./lib/mailer');
const { buildXlsx } = require('./lib/xlsx');
const { CATEGORIES, LABELS, DECK_TYPES, challengesFor, validate, matches, text, isEmail } = require('./lib/applications');

const env = process.env;
const ROOT = __dirname;
const PORT = Number(env.PORT) || 8000;
const HOST = env.HOST || '0.0.0.0';
// Set TRUST_PROXY=1 behind a reverse proxy (e.g. on Hostinger) so rate limits and secure cookies see the real visitor
const TRUST_PROXY = env.TRUST_PROXY === '1';
const DB_PATH = path.resolve(ROOT, env.DB_PATH || 'data/nic2027.db');
// Uploaded pitch decks, one file per application named after its reference
const UPLOAD_DIR = path.resolve(ROOT, env.UPLOAD_DIR || path.join(path.dirname(DB_PATH), 'uploads'));
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// Application window, in IST
const OPENS = new Date(env.APPLY_OPENS || '2026-12-04T00:00:00+05:30');
const CLOSES = new Date(env.APPLY_CLOSES || '2026-12-31T23:59:59+05:30');
if (isNaN(OPENS) || isNaN(CLOSES)) throw new Error('APPLY_OPENS or APPLY_CLOSES is not a valid date');

// Files the site serves; nothing else in the folder is reachable
const FILES = {
  '/': 'index.html',
  '/index.html': 'index.html',
  '/apply': 'apply.html',
  '/apply.html': 'apply.html',
  '/styles.css': 'styles.css',
  '/script.js': 'script.js',
  '/form.js': 'form.js',
  '/admin': 'admin.html',
  '/admin.js': 'admin.js',
  '/assets/nic-logo.png': 'assets/nic-logo.png'
};
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png'
};

const db = openDatabase(DB_PATH);
const auth = createAuth(db);
const mailer = createMailer(db, env);

const q = {
  findParticipant: db.prepare('SELECT email FROM participants WHERE email = ?'),
  insertApplication: db.prepare(`
    INSERT INTO applications (ref, created_at, track, team_name, institution, city, team_size,
      lead_name, lead_email, lead_phone, category, challenge, data)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  insertParticipant: db.prepare('INSERT INTO participants (email, application_id) VALUES (?, ?)'),
  applications: db.prepare('SELECT ref, created_at, data FROM applications ORDER BY id DESC'),
  applicationByRef: db.prepare('SELECT data FROM applications WHERE ref = ?'),
  insertCampaign: db.prepare('INSERT INTO email_campaigns (created_at, admin_username, subject, body, audience) VALUES (?, ?, ?, ?, ?)'),
  insertMessage: db.prepare(`INSERT INTO email_messages (campaign_id, ref, team_name, to_addr, cc_addrs, subject, body)
    VALUES (?, ?, ?, ?, ?, ?, ?)`),
  campaigns: db.prepare(`
    SELECT c.id, c.created_at, c.admin_username, c.subject, c.audience,
      COUNT(m.id) AS total,
      COALESCE(SUM(m.status = 'sent'), 0) AS sent,
      COALESCE(SUM(m.status = 'failed'), 0) AS failed,
      COALESCE(SUM(m.status = 'pending'), 0) AS pending
    FROM email_campaigns c LEFT JOIN email_messages m ON m.campaign_id = c.id
    GROUP BY c.id ORDER BY c.id DESC LIMIT 100`),
  campaignMessages: db.prepare(`SELECT ref, team_name, to_addr, cc_addrs, status, error, sent_at
    FROM email_messages WHERE campaign_id = ? ORDER BY id`),
  retryFailed: db.prepare("UPDATE email_messages SET status = 'pending', error = NULL WHERE campaign_id = ? AND status = 'failed'")
};

// One-time setup of the site owner's "admin" account. Only a scrypt hash is kept here, never the password.
// It runs once per data folder: a marker file then stops it, so a password changed under My account is kept.
const SEED_MARKER = path.join(path.dirname(DB_PATH), '.admin-seeded');
if (!fs.existsSync(SEED_MARKER)) {
  const result = auth.seedOwner('admin', 'scrypt$f1Zhm7DUKFix0aKOM39uyw==$KwhyWNsGePqdmo+SEEU0HYegAima7Nss768L5KCZqLL0LZIfU7GrREsfwmycu7vWDmgqr0g10UXDvlh/Spjkqw==');
  fs.writeFileSync(SEED_MARKER, `admin account ${result} ${new Date().toISOString()}\n`);
  console.log(`One-time setup: ${result} the owner account "admin".`);
}

// Owner account from .env (or the host's environment settings): ADMIN_USERNAME (default "admin") and ADMIN_PASSWORD.
// Created if that username does not exist yet. With ADMIN_RESET=1 as well, its password is reset to ADMIN_PASSWORD
// on every start, so remove ADMIN_RESET once you have signed in.
if (env.ADMIN_PASSWORD) {
  const username = (env.ADMIN_USERNAME || 'admin').toLowerCase();
  const existing = auth.find(username);
  if (!existing) {
    auth.create({ username, name: 'Administrator', email: (env.ADMIN_EMAIL || '').toLowerCase(), role: 'owner', password: env.ADMIN_PASSWORD });
    console.log(`Created the owner account "${username}" from ADMIN_PASSWORD.`);
  } else if (env.ADMIN_RESET === '1') {
    auth.setPassword(existing.id, env.ADMIN_PASSWORD);
    console.log(`Reset the password of "${username}" from ADMIN_PASSWORD (ADMIN_RESET=1). Remove ADMIN_RESET now.`);
  }
} else if (!auth.hasAdmins()) {
  console.warn('No admin accounts yet. Set ADMIN_PASSWORD in .env and restart to create the first one.');
}

function allApplications() {
  return q.applications.all().map(r => Object.assign({ ref: r.ref, created_at: r.created_at }, JSON.parse(r.data)));
}

// Small in-memory rate limiter: key -> recent timestamps
const hits = { submit: new Map(), login: new Map() };
function tooMany(map, key, max, windowMs) {
  const now = Date.now();
  const recent = (map.get(key) || []).filter(t => now - t < windowMs);
  map.set(key, recent);
  return recent.length >= max;
}
function record(map, key) {
  const list = map.get(key) || [];
  list.push(Date.now());
  map.set(key, list);
}
setInterval(() => {
  const cutoff = Date.now() - 60 * 60 * 1000;
  for (const map of Object.values(hits)) {
    for (const [k, list] of map) if (!list.some(t => t > cutoff)) map.delete(k);
  }
}, 10 * 60 * 1000).unref();

function clientIp(req) {
  if (TRUST_PROXY && req.headers['x-forwarded-for']) return req.headers['x-forwarded-for'].split(',')[0].trim();
  return req.socket.remoteAddress || '';
}
function isHttps(req) {
  return Boolean(req.socket.encrypted) || (TRUST_PROXY && req.headers['x-forwarded-proto'] === 'https');
}
// Browsers send Origin on cross-site requests; refuse those for anything that changes data
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch (e) { return false; }
}

function istDate(d) {
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
}
function windowState() {
  const now = new Date();
  if (now < OPENS) return { open: false, message: `Applications open on ${istDate(OPENS)}.` };
  if (now > CLOSES) return { open: false, message: `Applications closed on ${istDate(CLOSES)}.` };
  return { open: true, message: '' };
}

// Responses
function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' https://fonts.googleapis.com",
    'font-src https://fonts.gstatic.com',
    "img-src 'self' data:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'"
  ].join('; '));
}
function sendJson(res, status, body, headers) {
  res.writeHead(status, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, headers));
  res.end(JSON.stringify(body));
}
function sendText(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}
function sendFile(req, res, name) {
  fs.readFile(path.join(ROOT, name), (err, buf) => {
    if (err) return sendText(res, 404, 'Not found');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(name)], 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : buf);
  });
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}
function readJson(req, limit) {
  if (!(req.headers['content-type'] || '').startsWith('application/json')) {
    return Promise.reject(httpError(415, 'Send the request as JSON.'));
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let over = false;
    req.on('data', chunk => {
      if (over) return;
      size += chunk.length;
      if (size > limit) {
        over = true;
        reject(httpError(413, 'The request is too large.'));
      } else chunks.push(chunk);
    });
    req.on('end', () => {
      if (over) return;
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (e) { return reject(httpError(400, 'The request could not be read.')); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return reject(httpError(400, 'The request could not be read.'));
      resolve(body);
    });
    req.on('error', reject);
  });
}

// Public: application form
async function submitApplication(req, res) {
  const state = windowState();
  if (!state.open) return sendJson(res, 403, { error: state.message });
  const ip = clientIp(req);
  if (tooMany(hits.submit, ip, 5, 10 * 60 * 1000)) {
    return sendJson(res, 429, { error: 'Too many applications from this network. Please wait a few minutes and try again.' });
  }
  // Room for a 10 MB pitch deck sent as base64 plus the rest of the form
  const body = await readJson(req, 15 * 1024 * 1024);
  const ref = 'NIC27-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  // Honeypot field: bots fill it, people never see it. Pretend it worked.
  if (body.website) {
    record(hits.submit, ip);
    return sendJson(res, 201, { ref });
  }

  const { errors, data, deck } = validate(body);
  if (Object.keys(errors).length) return sendJson(res, 422, { error: 'Please fix the highlighted fields.', errors });

  const emails = [data.lead_email].concat(data.members.map(m => m.email));
  const taken = {};
  emails.forEach((em, i) => {
    if (q.findParticipant.get(em)) taken[i === 0 ? 'lead_email' : `members.${i - 1}.email`] = 'This person is already on another team. Each person can be on only one team.';
  });
  if (Object.keys(taken).length) return sendJson(res, 409, { error: 'Someone on this team has already applied with another team.', errors: taken });

  record(hits.submit, ip);
  data.deck.file = `${ref}.${data.deck.ext}`;
  const deckPath = path.join(UPLOAD_DIR, data.deck.file);
  fs.writeFileSync(deckPath, deck);
  try {
    transaction(db, () => {
      const r = q.insertApplication.run(ref, new Date().toISOString(), data.track, data.team_name, data.institution,
        data.city, data.team_size, data.lead_name, data.lead_email, data.lead_phone, data.category, data.challenge,
        JSON.stringify(data));
      for (const em of emails) q.insertParticipant.run(em, r.lastInsertRowid);
    });
  } catch (err) {
    fs.rmSync(deckPath, { force: true });
    throw err;
  }
  console.log(`[${new Date().toISOString()}] New application ${ref}: ${data.team_name} (${data.track})`);
  return sendJson(res, 201, { ref });
}

// Admin: sign-in
async function login(req, res) {
  if (!sameOrigin(req)) return sendJson(res, 403, { error: 'Request blocked.' });
  const ip = clientIp(req);
  const body = await readJson(req, 4096);
  const username = text(body.username).toLowerCase();
  if (tooMany(hits.login, ip, 10, 15 * 60 * 1000) || tooMany(hits.login, 'user:' + username, 10, 15 * 60 * 1000)) {
    return sendJson(res, 429, { error: 'Too many failed sign-ins. Try again in 15 minutes.' });
  }
  const admin = auth.signIn(username, body.password);
  if (!admin) {
    record(hits.login, ip);
    record(hits.login, 'user:' + username);
    return sendJson(res, 401, { error: 'Wrong username or password.' });
  }
  const token = auth.startSession(admin.id);
  console.log(`[${new Date().toISOString()}] ${admin.username} signed in`);
  return sendJson(res, 200, { ok: true }, { 'Set-Cookie': auth.cookie(token, isHttps(req)) });
}

function profile(me) {
  return { id: me.id, username: me.username, name: me.name, email: me.email, role: me.role, mail: { enabled: mailer.enabled, from: mailer.from } };
}

// Admin: Excel export of the applications matching the admin page filters
function exportXlsx(res, params) {
  const filters = { q: (params.get('q') || '').trim(), category: params.get('category') || '', track: params.get('track') || '', travel: params.get('travel') || '' };
  const apps = allApplications().filter(a => matches(a, filters));
  const columns = [
    { header: 'Reference', width: 16 }, { header: 'Submitted (IST)', width: 20 }, { header: 'Track', width: 18 },
    { header: 'Team Name', width: 24 }, { header: 'Institution or organisation', width: 30 }, { header: 'City', width: 14 },
    { header: 'Team size', width: 10 }, { header: 'Lead name', width: 22 }, { header: 'Lead email', width: 28 },
    { header: 'Lead mobile', width: 16 }
  ];
  for (let i = 2; i <= 5; i++) columns.push({ header: `Member ${i} name`, width: 22 }, { header: `Member ${i} email`, width: 28 }, { header: `Member ${i} academic details`, width: 36 });
  columns.push(
    { header: 'Mentor name', width: 22 }, { header: 'Mentor email', width: 28 },
    { header: 'Track 1: lead is a', width: 18 }, { header: 'Track 1: department / course', width: 28 }, { header: 'Track 1: year of study', width: 14 },
    { header: 'Designation', width: 22 }, { header: 'Track 2: area of specialization', width: 28 }, { header: 'Can travel to Nilgiris', width: 12 },
    { header: 'Category', width: 28 }, { header: 'Challenge', width: 36 },
    { header: 'The problem', width: 60 }, { header: 'Proposed solution', width: 60 }, { header: 'Limits and risks', width: 60 },
    { header: 'Current stage', width: 18 }, { header: 'Pitch deck', width: 30 }, { header: 'Video link', width: 30 }, { header: 'Can attend 24–26 Feb', width: 12 }
  );
  const rows = apps.map(a => {
    const row = [
      a.ref,
      new Date(a.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }),
      LABELS.track[a.track], a.team_name, a.institution, a.city, a.team_size, a.lead_name, a.lead_email, a.lead_phone
    ];
    for (let i = 0; i < 4; i++) row.push(a.members[i] ? a.members[i].name : '', a.members[i] ? a.members[i].email : '', memberAcademic(a.members[i]));
    row.push(
      a.mentor_name, a.mentor_email,
      LABELS.academic_role[a.academic_role] || '', a.department || '', a.study_year || '',
      a.faculty_designation || a.designation || '', a.specialization || '', a.can_travel === undefined ? '' : a.can_travel ? 'Yes' : 'No',
      LABELS.category[a.category], LABELS.challenge[a.challenge],
      a.problem, a.solution, a.risks,
      LABELS.stage[a.stage] || '', a.deck ? a.deck.name : (a.link || ''), a.video || '', a.available === 'yes' ? 'Yes' : 'No'
    );
    return row;
  });
  const file = buildXlsx('Applications', columns, rows);
  const stamp = new Date().toISOString().slice(0, 10);
  res.writeHead(200, {
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="NIC2027-applications-${stamp}.xlsx"`,
    'Content-Length': file.length,
    'Cache-Control': 'no-store'
  });
  res.end(file);
}

// Track 1 member's academic details as one spreadsheet cell
const YEARS = { 1: '1st year', 2: '2nd year', 3: '3rd year', 4: '4th year', 5: '5th year or later' };
function memberAcademic(m) {
  if (!m || !m.role) return '';
  return [LABELS.academic_role[m.role], m.department, m.role === 'faculty' ? m.designation : YEARS[m.study_year]].join(', ');
}

// Admin: download a team's pitch deck
function sendDeck(res, ref) {
  const row = q.applicationByRef.get(ref);
  const deck = row && JSON.parse(row.data).deck;
  if (!deck || !Object.hasOwn(DECK_TYPES, deck.ext)) return sendJson(res, 404, { error: 'No pitch deck for this application.' });
  const team = JSON.parse(row.data).team_name.replace(/[^A-Za-z0-9 _-]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60);
  fs.readFile(path.join(UPLOAD_DIR, `${ref}.${deck.ext}`), (err, buf) => {
    if (err) return sendJson(res, 404, { error: 'The pitch deck file is missing on the server.' });
    res.writeHead(200, {
      'Content-Type': DECK_TYPES[deck.ext].mime,
      'Content-Disposition': `attachment; filename="${ref}${team ? '-' + team : ''}.${deck.ext}"`,
      'Content-Length': buf.length,
      'Cache-Control': 'no-store'
    });
    res.end(buf);
  });
}

// Admin: email
const AUDIENCES = ['lead', 'team', 'team_mentor'];

function placeholderValues(app) {
  return {
    team_name: app.team_name,
    lead_name: app.lead_name,
    ref: app.ref,
    institution: app.institution,
    city: app.city,
    track: LABELS.track[app.track],
    category: LABELS.category[app.category],
    challenge: LABELS.challenge[app.challenge]
  };
}
function recipients(app, audience) {
  const cc = [];
  if (audience !== 'lead') app.members.forEach(m => cc.push(m.email));
  if (audience === 'team_mentor' && app.mentor_email) cc.push(app.mentor_email);
  return { to: app.lead_email, cc };
}
function readMessage(body) {
  const subject = text(body.subject);
  const message = text(body.body, true);
  if (!subject || subject.length > 200) throw httpError(422, 'Enter a subject (up to 200 characters).');
  if (!message || message.length > 20000) throw httpError(422, 'Enter a message (up to 20,000 characters).');
  return { subject, message };
}

async function queueEmail(req, res, me) {
  if (!mailer.enabled) return sendJson(res, 503, { error: 'Email is not set up yet. Add the SMTP settings to .env and restart the server.' });
  const body = await readJson(req, 256 * 1024);
  const { subject, message } = readMessage(body);
  const audience = AUDIENCES.includes(body.audience) ? body.audience : 'lead';
  const refs = Array.isArray(body.refs) ? [...new Set(body.refs.filter(r => typeof r === 'string'))] : [];
  const byRef = new Map(allApplications().map(a => [a.ref, a]));
  const apps = refs.map(r => byRef.get(r)).filter(Boolean);
  if (!apps.length) return sendJson(res, 422, { error: 'Choose at least one application to email.' });

  const id = transaction(db, () => {
    const c = q.insertCampaign.run(new Date().toISOString(), me.username, subject, message, audience);
    for (const app of apps) {
      const values = placeholderValues(app);
      const { to, cc } = recipients(app, audience);
      q.insertMessage.run(c.lastInsertRowid, app.ref, app.team_name, to, JSON.stringify(cc),
        fillPlaceholders(subject, values), fillPlaceholders(message, values));
    }
    return Number(c.lastInsertRowid);
  });
  console.log(`[${new Date().toISOString()}] ${me.username} queued email "${subject}" to ${apps.length} team(s)`);
  mailer.kick();
  return sendJson(res, 202, { id, queued: apps.length });
}

async function testEmail(req, res, me) {
  if (!mailer.enabled) return sendJson(res, 503, { error: 'Email is not set up yet. Add the SMTP settings to .env and restart the server.' });
  if (!me.email) return sendJson(res, 422, { error: 'Your admin account has no email address to send the test to.' });
  const body = await readJson(req, 256 * 1024);
  const { subject, message } = readMessage(body);
  const ref = Array.isArray(body.refs) ? body.refs[0] : null;
  const app = ref && allApplications().find(a => a.ref === ref);
  const values = app ? placeholderValues(app) : {
    team_name: 'Example Team', lead_name: 'Example Lead', ref: 'NIC27-EXAMPLE', institution: 'Example College',
    city: 'Ooty', track: 'Student & research', category: 'Eco-tourism', challenge: 'Community benefit from trekking'
  };
  try {
    await mailer.send({ to: me.email, subject: '[Test] ' + fillPlaceholders(subject, values), body: fillPlaceholders(message, values) });
  } catch (err) {
    return sendJson(res, 502, { error: 'The mail server refused the test email: ' + err.message });
  }
  return sendJson(res, 200, { sentTo: me.email });
}

// Admin: accounts
async function addAdmin(req, res, me) {
  const body = await readJson(req, 4096);
  const username = text(body.username).toLowerCase();
  const name = text(body.name);
  const email = text(body.email).toLowerCase();
  const role = auth.ROLES.includes(body.role) ? body.role : 'user';
  if (!auth.canManage(me.role, role)) return sendJson(res, 403, { error: 'Your role cannot add that kind of account.' });
  const errors = {};
  if (!auth.USERNAME.test(username)) errors.username = 'Use 3–32 lowercase letters, numbers, dots, dashes or underscores.';
  if (name.length < 2 || name.length > 80) errors.name = 'Enter a name (2–80 characters).';
  if (!isEmail(email)) errors.email = 'Enter a valid email address.';
  if (Object.keys(errors).length) return sendJson(res, 422, { error: 'Please fix the highlighted fields.', errors });
  if (auth.list().some(a => a.username === username)) {
    return sendJson(res, 409, { error: 'That username is taken.', errors: { username: 'That username is taken.' } });
  }
  const password = auth.generatePassword();
  const id = auth.create({ username, name, email, role, password, createdBy: me.username });
  console.log(`[${new Date().toISOString()}] ${me.username} added ${role} "${username}"`);
  return sendJson(res, 201, { id, username, password });
}

async function adminApi(req, res, p, params) {
  const method = req.method;
  if (p === '/api/admin/login') {
    if (method !== 'POST') return sendJson(res, 405, { error: 'Use POST.' });
    return login(req, res);
  }

  const me = auth.current(req);
  if (!me) return sendJson(res, 401, { error: 'Your session has ended. Please sign in again.' });
  if (method !== 'GET' && method !== 'HEAD' && !sameOrigin(req)) return sendJson(res, 403, { error: 'Request blocked.' });
  // Plain HTML forms cannot send JSON, so this shuts out cross-site form posts too
  if (method === 'POST' && !(req.headers['content-type'] || '').startsWith('application/json')) {
    return sendJson(res, 415, { error: 'Send the request as JSON.' });
  }
  const cannotManage = () => sendJson(res, 403, { error: 'Your role cannot manage that account.' });
  let m;

  if (p === '/api/admin/logout' && method === 'POST') {
    auth.endSession(me.token);
    return sendJson(res, 200, { ok: true }, { 'Set-Cookie': auth.cookie('', isHttps(req)) });
  }
  if (p === '/api/admin/me' && method === 'GET') return sendJson(res, 200, profile(me));
  if (p === '/api/admin/applications' && method === 'GET') return sendJson(res, 200, { applications: allApplications() });
  if (p === '/api/admin/export.xlsx' && method === 'GET') return exportXlsx(res, params);
  if ((m = /^\/api\/admin\/applications\/(NIC27-[0-9A-F]{8})\/deck$/.exec(p)) && method === 'GET') return sendDeck(res, m[1]);

  if (p === '/api/admin/profile' && method === 'POST') {
    const body = await readJson(req, 4096);
    const name = text(body.name);
    const email = text(body.email).toLowerCase();
    const errors = {};
    if (name.length < 2 || name.length > 80) errors.name = 'Enter a name (2–80 characters).';
    if (!isEmail(email)) errors.email = 'Enter a valid email address.';
    if (Object.keys(errors).length) return sendJson(res, 422, { error: 'Please fix the highlighted fields.', errors });
    auth.setProfile(me.id, name, email);
    return sendJson(res, 200, profile(Object.assign({}, me, { name, email })));
  }
  if (p === '/api/admin/password' && method === 'POST') {
    const body = await readJson(req, 4096);
    const next = typeof body.next === 'string' ? body.next : '';
    if (!auth.checkPassword(me.id, String(body.current || ''))) {
      return sendJson(res, 422, { error: 'Your current password is wrong.', errors: { current: 'Wrong password.' } });
    }
    if (next.length < auth.MIN_PASSWORD || next.length > 200) {
      return sendJson(res, 422, { error: `Use at least ${auth.MIN_PASSWORD} characters.`, errors: { next: `Use at least ${auth.MIN_PASSWORD} characters.` } });
    }
    auth.setPassword(me.id, next, me.token);
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/api/admin/admins') {
    if (method === 'GET') return sendJson(res, 200, { admins: auth.list() });
    if (method === 'POST') return addAdmin(req, res, me);
  }
  if ((m = /^\/api\/admin\/admins\/(\d+)$/.exec(p)) && method === 'DELETE') {
    const target = auth.get(Number(m[1]));
    if (!target) return sendJson(res, 404, { error: 'That account no longer exists.' });
    if (target.id === me.id) return sendJson(res, 422, { error: 'You cannot remove your own account.' });
    if (!auth.canManage(me.role, target.role)) return cannotManage();
    if (target.role === 'owner' && auth.ownerCount() <= 1) return sendJson(res, 422, { error: 'There must always be at least one Administrator.' });
    auth.remove(target.id);
    console.log(`[${new Date().toISOString()}] ${me.username} removed admin "${target.username}"`);
    return sendJson(res, 200, { ok: true });
  }
  if ((m = /^\/api\/admin\/admins\/(\d+)\/reset-password$/.exec(p)) && method === 'POST') {
    const target = auth.get(Number(m[1]));
    if (!target) return sendJson(res, 404, { error: 'That account no longer exists.' });
    if (target.id === me.id) return sendJson(res, 422, { error: 'Change your own password under My account.' });
    if (!auth.canManage(me.role, target.role)) return cannotManage();
    const password = auth.generatePassword();
    auth.setPassword(target.id, password);
    console.log(`[${new Date().toISOString()}] ${me.username} reset the password of "${target.username}"`);
    return sendJson(res, 200, { username: target.username, password });
  }

  if (p === '/api/admin/email') {
    if (method === 'GET') return sendJson(res, 200, { enabled: mailer.enabled, from: mailer.from, campaigns: q.campaigns.all() });
    if (method === 'POST') return queueEmail(req, res, me);
  }
  if (p === '/api/admin/email/test' && method === 'POST') return testEmail(req, res, me);
  if ((m = /^\/api\/admin\/email\/(\d+)$/.exec(p)) && method === 'GET') {
    const messages = q.campaignMessages.all(Number(m[1])).map(r => Object.assign(r, { cc_addrs: JSON.parse(r.cc_addrs) }));
    return sendJson(res, 200, { messages });
  }
  if ((m = /^\/api\/admin\/email\/(\d+)\/retry$/.exec(p)) && method === 'POST') {
    if (!mailer.enabled) return sendJson(res, 503, { error: 'Email is not set up.' });
    const r = q.retryFailed.run(Number(m[1]));
    mailer.kick();
    return sendJson(res, 200, { retrying: Number(r.changes) });
  }

  return sendJson(res, 404, { error: 'Not found.' });
}

async function handle(req, res) {
  setSecurityHeaders(res);
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  if (p === '/api/form-config') {
    return sendJson(res, 200, Object.assign(windowState(), {
      opensAt: OPENS.toISOString(),
      closesAt: CLOSES.toISOString(),
      categories: CATEGORIES.map(c => ({ id: c.id, title: c.title, challenges: challengesFor(c.id) }))
    }));
  }
  if (p === '/api/applications') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'Use POST.' });
    return submitApplication(req, res);
  }
  if (p.startsWith('/api/admin/')) return adminApi(req, res, p, url.searchParams);
  if (Object.hasOwn(FILES, p) && (req.method === 'GET' || req.method === 'HEAD')) return sendFile(req, res, FILES[p]);
  sendText(res, 404, 'Not found');
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(err => {
    if (err.status) return sendJson(res, err.status, { error: err.message });
    console.error(err);
    if (!res.headersSent) sendJson(res, 500, { error: 'Something went wrong on our side. Please try again.' });
    else res.end();
  });
});

server.listen(PORT, HOST, () => {
  console.log('NIC 2027 server running');
  console.log(`  This PC:  http://localhost:${PORT}`);
  if (HOST === '0.0.0.0') {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const a of list || []) if (a.family === 'IPv4' && !a.internal) console.log(`  Network:  http://${a.address}:${PORT}`);
    }
  }
  console.log(`  Admin:    /admin (${auth.list().length} account(s))`);
  console.log(`  Email:    ${mailer.enabled ? 'sending as ' + mailer.from : 'not set up (add SMTP settings to .env)'}`);
  console.log(`  Database: ${DB_PATH}`);
  console.log(`  Uploads:  ${UPLOAD_DIR}`);
  const state = windowState();
  console.log(`  Applications: ${state.open ? 'open' : state.message}`);
  mailer.kick(); // resume any emails queued before a restart
});

function shutdown() {
  server.close(() => { db.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
