'use strict';
// Challenges, labels and validation for the application form. form.js mirrors the validation.

// Matching the Challenges section of index.html
const OPEN_TO_ALL = [
  { id: 'youth-migration', title: 'Youth migration and employability' },
  { id: 'local-enterprises', title: 'Support for local enterprises' }
];
const CATEGORIES = [
  { id: 'food', title: 'Food processing & farm value', challenges: [
    { id: 'organic-manure', title: 'Organic manure for hill vegetable farming' },
    { id: 'tea-prices', title: 'Better prices for Nilgiri tea' },
    { id: 'tribal-producer', title: 'Scaling a tribal producer company' }
  ] },
  { id: 'arts', title: 'Arts, crafts & heritage', challenges: [
    { id: 'alcohol-children', title: 'Alcohol use among school-going children' },
    { id: 'toda-embroidery', title: 'Fair income for Toda embroidery' },
    { id: 'invasive-livelihoods', title: 'Livelihoods from invasive plants' }
  ] },
  { id: 'tourism', title: 'Eco-tourism', challenges: [
    { id: 'hospital-access', title: 'Hospital access and accountability' },
    { id: 'trekking-benefit', title: 'Community benefit from trekking' }
  ] },
  { id: 'forest', title: 'Forestation & biodiversity', challenges: [
    { id: 'shola-restoration', title: 'Scaling shola-grassland restoration' },
    { id: 'traditional-seeds', title: 'Saving traditional crops and seeds' },
    { id: 'youth-conservation', title: 'Young people in conservation' }
  ] },
  { id: 'waste', title: 'Circular waste & clean energy', challenges: [
    { id: 'low-value-plastic', title: 'Low-value plastic and sewage' },
    { id: 'compost-farms', title: 'Compost from waste to farms' }
  ] }
];

const LABELS = {
  track: { student: 'Student & research', startup: 'Startup' },
  stage: { idea: 'Idea', prototype: 'Prototype', piloted: 'Piloted with users' },
  product_stage: { idea: 'Idea', mvp: 'Prototype or MVP', users: 'In use with customers', revenue: 'Earning revenue' },
  category: Object.fromEntries(CATEGORIES.map(c => [c.id, c.title])),
  challenge: Object.fromEntries(CATEGORIES.flatMap(c => c.challenges).concat(OPEN_TO_ALL).map(c => [c.id, c.title]))
};

function challengesFor(categoryId) {
  const cat = CATEGORIES.find(c => c.id === categoryId);
  return cat ? cat.challenges.concat(OPEN_TO_ALL) : [];
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE = /^(?:\+?91)?([6-9]\d{9})$/;

function words(s) {
  s = s.trim();
  return s ? s.split(/\s+/).length : 0;
}

function text(value, multiline) {
  if (typeof value !== 'string') return '';
  if (multiline) return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\r\n?/g, '\n').trim();
  return value.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
}

function isEmail(s) {
  return s.length <= 254 && EMAIL.test(s);
}

function validate(body) {
  const errors = {};
  const d = {};

  function str(key, min, max, missing) {
    const s = text(body[key]);
    d[key] = s;
    if (!s) { if (min > 0) errors[key] = missing; }
    else if (s.length < min) errors[key] = `Must be at least ${min} characters.`;
    else if (s.length > max) errors[key] = `Must be at most ${max} characters.`;
  }
  function email(key, value, required) {
    const s = text(value).toLowerCase();
    if (!s) { if (required) errors[key] = 'Enter an email address.'; }
    else if (!isEmail(s)) errors[key] = 'Enter a valid email address.';
    return s;
  }
  function essay(key, min, max, missing) {
    const s = text(body[key], true);
    d[key] = s;
    const n = words(s);
    if (!n) errors[key] = missing;
    else if (n < min) errors[key] = `Write at least ${min} words (you have ${n}).`;
    else if (n > max || s.length > max * 15) errors[key] = `Keep it to ${max} words (you have ${n}).`;
  }

  d.track = body.track === 'student' || body.track === 'startup' ? body.track : '';
  if (!d.track) errors.track = 'Choose a track.';
  str('team_name', 2, 80, 'Enter your team name.');
  str('institution', 2, 150, 'Enter your institution or company.');
  str('city', 2, 80, 'Enter your city.');

  str('lead_name', 2, 80, 'Enter the lead’s name.');
  d.lead_email = email('lead_email', body.lead_email, true);
  const phone = text(body.lead_phone).replace(/[\s()-]/g, '');
  const pm = PHONE.exec(phone);
  d.lead_phone = pm ? '+91' + pm[1] : phone;
  if (!phone) errors.lead_phone = 'Enter a mobile number.';
  else if (!pm) errors.lead_phone = 'Enter a 10-digit Indian mobile number.';

  const members = Array.isArray(body.members) ? body.members : [];
  if (members.length < 1 || members.length > 4) errors.members = 'Teams have 2 to 5 people: add 1 to 4 members besides the lead.';
  d.members = members.slice(0, 4).map((m, i) => {
    m = m && typeof m === 'object' ? m : {};
    const name = text(m.name);
    if (!name) errors[`members.${i}.name`] = 'Enter a name.';
    else if (name.length < 2 || name.length > 80) errors[`members.${i}.name`] = 'Must be 2 to 80 characters.';
    return { name, email: email(`members.${i}.email`, m.email, true) };
  });
  d.team_size = d.members.length + 1;
  const seen = new Set([d.lead_email]);
  d.members.forEach((m, i) => {
    if (!m.email || errors[`members.${i}.email`]) return;
    if (seen.has(m.email)) errors[`members.${i}.email`] = 'Each person needs a different email.';
    seen.add(m.email);
  });

  str('mentor_name', 0, 80);
  d.mentor_email = email('mentor_email', body.mentor_email, false);
  if (d.mentor_email && !d.mentor_name) errors.mentor_name = 'Enter the mentor’s name, or clear the mentor email.';
  if (d.mentor_name && !d.mentor_email && !errors.mentor_name) errors.mentor_email = 'Enter the mentor’s email.';
  if (d.mentor_name && d.mentor_name.length < 2) errors.mentor_name = 'Must be at least 2 characters.';

  if (d.track === 'startup') {
    const year = Number(body.startup_year);
    const thisYear = new Date().getFullYear();
    d.startup_year = Number.isInteger(year) ? year : null;
    if (!body.startup_year) errors.startup_year = 'Enter the year of registration.';
    else if (!Number.isInteger(year) || year < 1990 || year > thisYear) errors.startup_year = `Enter a year between 1990 and ${thisYear}.`;
    d.dpiit = text(body.dpiit);
    if (d.dpiit.length > 40 || !/^[A-Za-z0-9/ -]*$/.test(d.dpiit)) errors.dpiit = 'Use letters, numbers, spaces, - or / only (up to 40).';
    d.product_stage = Object.hasOwn(LABELS.product_stage, body.product_stage) ? body.product_stage : '';
    if (!d.product_stage) errors.product_stage = 'Choose your product stage.';
  }

  d.category = CATEGORIES.some(c => c.id === body.category) ? body.category : '';
  if (!d.category) errors.category = 'Choose a category.';
  d.challenge = challengesFor(d.category).some(c => c.id === body.challenge) ? body.challenge : '';
  if (!d.challenge && !errors.category) errors.challenge = 'Choose a challenge.';

  essay('problem', 50, 300, 'Describe the problem.');
  essay('solution', 80, 400, 'Describe your proposed solution.');
  essay('risks', 1, 150, 'Describe the limits and risks.');

  d.stage = Object.hasOwn(LABELS.stage, body.stage) ? body.stage : '';
  if (!d.stage) errors.stage = 'Choose your current stage.';
  d.link = text(body.link);
  if (d.link) {
    let ok = false;
    try { ok = /^https?:$/.test(new URL(d.link).protocol); } catch (e) { /* invalid */ }
    if (!ok || d.link.length > 500) errors.link = 'Enter a full link starting with https://';
  }
  d.available = body.available === 'yes' || body.available === 'no' ? body.available : '';
  if (!d.available) errors.available = 'Tell us whether your team can attend.';
  d.consent = body.consent === true;
  if (!d.consent) errors.consent = 'You need to confirm this to apply.';

  return { errors, data: d };
}

// Same search as the admin page: matches team, people, places and reference
function matches(app, { q, category, track }) {
  if (category && app.category !== category) return false;
  if (track && app.track !== track) return false;
  if (!q) return true;
  const hay = [app.ref, app.team_name, app.institution, app.city, app.lead_name, app.lead_email, app.lead_phone,
    app.mentor_name, app.mentor_email].concat(app.members.map(m => m.name + ' ' + m.email)).join(' ').toLowerCase();
  return hay.includes(q.toLowerCase());
}

module.exports = { CATEGORIES, OPEN_TO_ALL, LABELS, challengesFor, validate, matches, text, isEmail, words };
