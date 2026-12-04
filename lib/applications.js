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
  track: { student: 'Track 1 – Student & research track', startup: 'Track 2 – Industry' },
  stage: { idea: 'Idea', prototype: 'Prototype', piloted: 'Piloted with users' },
  product_stage: { idea: 'Idea', mvp: 'Prototype or MVP', users: 'In use with customers', revenue: 'Earning revenue' },
  academic_role: { ug: 'UG student', pg: 'PG student', phd: 'PhD scholar', faculty: 'Professor / faculty' },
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

// Pitch deck upload: the form sends { name, data } with the file as base64
const DECK_MAX = 10 * 1024 * 1024;
const DECK_TYPES = {
  pdf: { mime: 'application/pdf', magic: [0x25, 0x50, 0x44, 0x46] },
  ppt: { mime: 'application/vnd.ms-powerpoint', magic: [0xD0, 0xCF, 0x11, 0xE0] },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', magic: [0x50, 0x4B, 0x03, 0x04] }
};
function readDeck(value) {
  if (!value || typeof value !== 'object' || typeof value.data !== 'string' || !value.data) return { error: 'Upload your pitch deck.' };
  const name = text(value.name).slice(-150) || 'pitch-deck';
  const ext = (/\.([a-z]+)$/i.exec(name) || [])[1];
  const type = ext && Object.hasOwn(DECK_TYPES, ext.toLowerCase()) ? DECK_TYPES[ext.toLowerCase()] : null;
  if (!type) return { error: 'Upload a PDF or PowerPoint file (.pdf, .ppt or .pptx).' };
  if (value.data.length > Math.ceil(DECK_MAX / 3) * 4 + 4) return { error: 'Keep the pitch deck to 10 MB or less.' };
  const buffer = Buffer.from(value.data, 'base64');
  if (!buffer.length) return { error: 'This file is empty. Choose another one.' };
  if (buffer.length > DECK_MAX) return { error: 'Keep the pitch deck to 10 MB or less.' };
  if (!type.magic.every((b, i) => buffer[i] === b)) return { error: 'This file does not look like a real PDF or PowerPoint file.' };
  return { name, ext: ext.toLowerCase(), mime: type.mime, buffer };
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
  str('institution', 2, 150, 'Enter your institution or organisation.');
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
    const member = { name, email: email(`members.${i}.email`, m.email, true) };
    // Track 1: academic details for every member, as for the lead
    if (d.track === 'student') {
      const p = `members.${i}.`;
      member.role = Object.hasOwn(LABELS.academic_role, m.role) ? m.role : '';
      if (!member.role) errors[p + 'role'] = 'Choose one.';
      member.department = text(m.department);
      if (!member.department) errors[p + 'department'] = 'Enter the department or course.';
      else if (member.department.length < 2 || member.department.length > 120) errors[p + 'department'] = 'Must be 2 to 120 characters.';
      if (member.role === 'faculty') {
        member.designation = text(m.designation);
        if (member.designation.length < 2 || member.designation.length > 80) errors[p + 'designation'] = 'Enter the designation.';
      } else if (member.role) {
        const year = Number(m.study_year);
        member.study_year = Number.isInteger(year) && year >= 1 && year <= 5 ? year : null;
        if (!member.study_year) errors[p + 'study_year'] = 'Choose the year of study.';
      }
    }
    return member;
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

  if (d.track === 'student') {
    d.academic_role = Object.hasOwn(LABELS.academic_role, body.academic_role) ? body.academic_role : '';
    if (!d.academic_role) errors.academic_role = 'Choose one.';
    str('department', 2, 120, 'Enter the department or course.');
    if (d.academic_role === 'faculty') str('faculty_designation', 2, 80, 'Enter the designation.');
    else if (d.academic_role) {
      const year = Number(body.study_year);
      d.study_year = Number.isInteger(year) && year >= 1 && year <= 5 ? year : null;
      if (!d.study_year) errors.study_year = 'Choose the year of study.';
    }
  }
  if (d.track === 'startup') {
    str('designation', 2, 80, 'Enter your designation.');
    str('specialization', 2, 120, 'Enter your area of specialization.');
  }
  d.can_travel = body.can_travel === true;

  d.category = CATEGORIES.some(c => c.id === body.category) ? body.category : '';
  if (!d.category) errors.category = 'Choose a category.';
  d.challenge = challengesFor(d.category).some(c => c.id === body.challenge) ? body.challenge : '';
  if (!d.challenge && !errors.category) errors.challenge = 'Choose a challenge.';

  essay('problem', 50, 300, 'Describe the problem.');
  essay('solution', 80, 400, 'Describe your proposed solution.');
  essay('risks', 1, 150, 'Describe the limits and risks.');

  // Track 2 (industry) is not asked for a current stage
  d.stage = d.track !== 'startup' && Object.hasOwn(LABELS.stage, body.stage) ? body.stage : '';
  if (d.track !== 'startup' && !d.stage) errors.stage = 'Choose your current stage.';
  function url(key, missing) {
    d[key] = text(body[key]);
    if (!d[key]) { if (missing) errors[key] = missing; return; }
    let ok = false;
    try { ok = /^https?:$/.test(new URL(d[key]).protocol); } catch (e) { /* invalid */ }
    if (!ok || d[key].length > 500) errors[key] = 'Enter a full link starting with https://';
  }
  url('link');
  url('video');
  const deck = readDeck(body.deck_file);
  if (deck.error) errors.deck = deck.error;
  else d.deck = { name: deck.name, ext: deck.ext, mime: deck.mime, size: deck.buffer.length };
  d.available = body.available === 'yes' || body.available === 'no' ? body.available : '';
  if (!d.available) errors.available = 'Tell us whether your team can attend.';
  d.consent = body.consent === true;
  if (!d.consent) errors.consent = 'You need to confirm this to apply.';

  return { errors, data: d, deck: deck.buffer || null };
}

// Same search as the admin page: matches team, people, places and reference
function matches(app, { q, category, track, travel }) {
  if (category && app.category !== category) return false;
  if (track && app.track !== track) return false;
  if (travel && (app.can_travel === true ? 'yes' : 'no') !== travel) return false;
  if (!q) return true;
  const hay = [app.ref, app.team_name, app.institution, app.city, app.lead_name, app.lead_email, app.lead_phone,
    app.mentor_name, app.mentor_email, app.department, app.faculty_designation, app.designation, app.specialization]
    .concat(app.members.map(m => [m.name, m.email, m.department, m.designation].join(' '))).join(' ').toLowerCase();
  return hay.includes(q.toLowerCase());
}

module.exports = { CATEGORIES, OPEN_TO_ALL, LABELS, DECK_TYPES, challengesFor, validate, matches, text, isEmail, words };
