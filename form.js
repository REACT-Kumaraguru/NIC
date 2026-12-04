(function () {
  // Application form. Validation mirrors server.js, which has the final say.
  var form = document.getElementById('apply-form');
  if (!form) return;

  var f = form.elements;
  var notice = document.getElementById('form-notice');
  var statusEl = document.getElementById('form-status');
  var submitBtn = form.querySelector('button[type="submit"]');
  var membersBox = document.getElementById('members');
  var memberTpl = document.getElementById('member-row');
  var addMemberBtn = document.getElementById('add-member');
  var sizeEl = document.getElementById('team-size');
  var studentBox = document.getElementById('details-student');
  var startupBox = document.getElementById('details-startup');
  var studyYearField = document.getElementById('study-year-field');
  var facultyField = document.getElementById('faculty-designation-field');
  var stageField = document.getElementById('stage-field');
  var success = document.getElementById('form-success');
  var MAX_MEMBERS = 4;
  var DECK_MAX = 10 * 1024 * 1024;
  var DECK_TYPES = /\.(pdf|pptx?)$/i;
  var EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  var PHONE = /^(?:\+?91)?[6-9]\d{9}$/;
  var categories = [];
  var busy = false;

  function words(s) {
    s = s.trim();
    return s ? s.split(/\s+/).length : 0;
  }

  // Team members (the lead is member 1)
  function memberRows() {
    return membersBox.querySelectorAll('.member');
  }

  function renumberMembers() {
    var rows = memberRows();
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      row.querySelector('.member-title').textContent = 'Member ' + (i + 2);
      ['name', 'email', 'role', 'department', 'study_year', 'designation'].forEach(function (part) {
        var input = row.querySelector('[data-member="' + part + '"]');
        var field = input.parentNode;
        var key = 'members.' + i + '.' + part;
        input.id = 'f-m' + i + '-' + part;
        input.setAttribute('data-field', key);
        input.setAttribute('aria-describedby', 'e-m' + i + '-' + part);
        field.querySelector('label').htmlFor = input.id;
        var err = field.querySelector('.error');
        err.id = 'e-m' + i + '-' + part;
        err.setAttribute('data-error-for', key);
      });
      row.querySelector('.member-remove').hidden = rows.length === 1;
      row.querySelector('.member-remove').setAttribute('aria-label', 'Remove member ' + (i + 2));
    }
    addMemberBtn.disabled = rows.length >= MAX_MEMBERS;
    var size = rows.length + 1;
    sizeEl.textContent = 'Team size: ' + size + (size === 1 ? ' person' : ' people');
  }

  function addMember(focus) {
    var row = memberTpl.content.firstElementChild.cloneNode(true);
    row.querySelector('.member-remove').addEventListener('click', function () {
      var next = row.nextElementSibling || row.previousElementSibling;
      membersBox.removeChild(row);
      renumberMembers();
      if (next) next.querySelector('input').focus();
    });
    // Academic role decides whether the member is asked for a year of study or a designation
    var role = row.querySelector('[data-member="role"]');
    role.addEventListener('change', function () {
      var faculty = role.value === 'faculty';
      row.querySelector('.member-year').hidden = faculty;
      row.querySelector('.member-designation').hidden = !faculty;
    });
    membersBox.appendChild(row);
    renumberMembers();
    if (focus) row.querySelector('input').focus();
  }

  addMemberBtn.addEventListener('click', function () {
    if (memberRows().length < MAX_MEMBERS) addMember(true);
  });
  addMember(false);

  // Startup-only fields
  // Track-specific details: academic details for Track 1, professional details for Track 2
  function syncTrack() {
    studentBox.hidden = f.track.value !== 'student';
    startupBox.hidden = f.track.value !== 'startup';
    stageField.hidden = f.track.value === 'startup'; // Track 2 is not asked for a current stage
    membersBox.classList.toggle('academic', f.track.value === 'student');
    var faculty = f.academic_role.value === 'faculty';
    studyYearField.hidden = faculty;
    facultyField.hidden = !faculty;
  }
  for (var t = 0; t < f.track.length; t++) f.track[t].addEventListener('change', syncTrack);
  for (var r = 0; r < f.academic_role.length; r++) f.academic_role[r].addEventListener('change', syncTrack);

  // Category -> challenge
  function fillChallenges() {
    var sel = f.challenge;
    var cat = null;
    for (var i = 0; i < categories.length; i++) if (categories[i].id === f.category.value) cat = categories[i];
    sel.innerHTML = '';
    if (!cat) {
      sel.appendChild(new Option('Choose a category first', ''));
      sel.disabled = true;
      return;
    }
    sel.appendChild(new Option('Choose a challenge…', ''));
    var own = document.createElement('optgroup');
    own.label = cat.title;
    var shared = document.createElement('optgroup');
    shared.label = 'Open under every category';
    cat.challenges.forEach(function (c) {
      var group = c.id === 'youth-migration' || c.id === 'local-enterprises' ? shared : own;
      group.appendChild(new Option(c.title, c.id));
    });
    sel.appendChild(own);
    sel.appendChild(shared);
    sel.disabled = false;
  }
  f.category.addEventListener('change', fillChallenges);

  // Word counters
  var essays = form.querySelectorAll('textarea[data-max-words]');
  function updateCounter(ta) {
    var n = words(ta.value);
    var min = Number(ta.getAttribute('data-min-words'));
    var max = Number(ta.getAttribute('data-max-words'));
    var el = form.querySelector('[data-count-for="' + ta.name + '"]');
    el.textContent = n + (n === 1 ? ' word' : ' words') + ' · ' + (min > 1 ? min + '–' : 'up to ') + max;
    el.className = 'counter' + (n > max ? ' bad' : n >= min && n > 0 ? ' good' : '');
  }
  for (var k = 0; k < essays.length; k++) {
    updateCounter(essays[k]);
    essays[k].addEventListener('input', function (e) { updateCounter(e.target); });
  }

  // Collect and check
  function d_stage() {
    return val('track') === 'startup' ? '' : val('stage');
  }

  function val(name) {
    return String(f[name].value || '').trim();
  }

  function collect() {
    var members = [];
    var rows = memberRows();
    for (var i = 0; i < rows.length; i++) {
      var m = {
        name: rows[i].querySelector('[data-member="name"]').value.trim(),
        email: rows[i].querySelector('[data-member="email"]').value.trim()
      };
      if (val('track') === 'student') {
        m.role = rows[i].querySelector('[data-member="role"]').value;
        m.department = rows[i].querySelector('[data-member="department"]').value.trim();
        if (m.role === 'faculty') m.designation = rows[i].querySelector('[data-member="designation"]').value.trim();
        else m.study_year = rows[i].querySelector('[data-member="study_year"]').value;
      }
      members.push(m);
    }
    var d = {
      track: val('track'), team_name: val('team_name'), institution: val('institution'), city: val('city'),
      lead_name: val('lead_name'), lead_email: val('lead_email'), lead_phone: val('lead_phone'),
      members: members, mentor_name: val('mentor_name'), mentor_email: val('mentor_email'),
      category: val('category'), challenge: val('challenge'),
      problem: f.problem.value, solution: f.solution.value, risks: f.risks.value,
      stage: d_stage(), video: val('video'), available: val('available'),
      can_travel: f.can_travel.checked, consent: f.consent.checked, website: f.website.value
    };
    if (d.track === 'student') {
      d.academic_role = val('academic_role');
      d.department = val('department');
      if (d.academic_role === 'faculty') d.faculty_designation = val('faculty_designation');
      else d.study_year = val('study_year');
    }
    if (d.track === 'startup') {
      d.designation = val('designation');
      d.specialization = val('specialization');
    }
    return d;
  }

  function check(d) {
    var e = {};
    function len(key, min, max, missing) {
      var s = d[key];
      if (!s) { if (min > 0) e[key] = missing; }
      else if (s.length < min) e[key] = 'Must be at least ' + min + ' characters.';
      else if (s.length > max) e[key] = 'Must be at most ' + max + ' characters.';
    }
    function mail(key, s, required) {
      if (!s) { if (required) e[key] = 'Enter an email address.'; }
      else if (!EMAIL.test(s)) e[key] = 'Enter a valid email address.';
    }
    function essay(key, min, max, missing) {
      var n = words(d[key]);
      if (!n) e[key] = missing;
      else if (n < min) e[key] = 'Write at least ' + min + ' words (you have ' + n + ').';
      else if (n > max) e[key] = 'Keep it to ' + max + ' words (you have ' + n + ').';
    }

    if (!d.track) e.track = 'Choose a track.';
    len('team_name', 2, 80, 'Enter your team name.');
    len('institution', 2, 150, 'Enter your institution or organisation.');
    len('city', 2, 80, 'Enter your city.');
    len('lead_name', 2, 80, 'Enter the lead’s name.');
    mail('lead_email', d.lead_email, true);
    if (!d.lead_phone) e.lead_phone = 'Enter a mobile number.';
    else if (!PHONE.test(d.lead_phone.replace(/[\s()-]/g, ''))) e.lead_phone = 'Enter a 10-digit Indian mobile number.';

    var seen = {};
    seen[d.lead_email.toLowerCase()] = true;
    d.members.forEach(function (m, i) {
      if (!m.name) e['members.' + i + '.name'] = 'Enter a name.';
      else if (m.name.length < 2) e['members.' + i + '.name'] = 'Must be at least 2 characters.';
      mail('members.' + i + '.email', m.email, true);
      if (d.track === 'student') {
        var p = 'members.' + i + '.';
        if (!m.role) e[p + 'role'] = 'Choose one.';
        if (!m.department) e[p + 'department'] = 'Enter the department or course.';
        else if (m.department.length < 2) e[p + 'department'] = 'Must be at least 2 characters.';
        if (m.role === 'faculty' && (!m.designation || m.designation.length < 2)) e[p + 'designation'] = 'Enter the designation.';
        if (m.role && m.role !== 'faculty' && !m.study_year) e[p + 'study_year'] = 'Choose the year of study.';
      }
      var em = m.email.toLowerCase();
      if (em && !e['members.' + i + '.email']) {
        if (seen[em]) e['members.' + i + '.email'] = 'Each person needs a different email.';
        seen[em] = true;
      }
    });

    mail('mentor_email', d.mentor_email, false);
    if (d.mentor_email && !d.mentor_name) e.mentor_name = 'Enter the mentor’s name, or clear the mentor email.';
    else if (d.mentor_name && d.mentor_name.length < 2) e.mentor_name = 'Must be at least 2 characters.';
    if (d.mentor_name && !d.mentor_email) e.mentor_email = 'Enter the mentor’s email.';

    if (d.track === 'student') {
      if (!d.academic_role) e.academic_role = 'Choose one.';
      len('department', 2, 120, 'Enter the department or course.');
      if (d.academic_role === 'faculty') len('faculty_designation', 2, 80, 'Enter the designation.');
      else if (d.academic_role && !d.study_year) e.study_year = 'Choose the year of study.';
    }
    if (d.track === 'startup') {
      len('designation', 2, 80, 'Enter your designation.');
      len('specialization', 2, 120, 'Enter your area of specialization.');
    }

    if (!d.category) e.category = 'Choose a category.';
    else if (!d.challenge) e.challenge = 'Choose a challenge.';
    essay('problem', 50, 300, 'Describe the problem.');
    essay('solution', 80, 400, 'Describe your proposed solution.');
    essay('risks', 1, 150, 'Describe the limits and risks.');
    if (d.track !== 'startup' && !d.stage) e.stage = 'Choose your current stage.';
    var deck = f.deck.files[0];
    if (!deck) e.deck = 'Upload your pitch deck.';
    else if (!DECK_TYPES.test(deck.name)) e.deck = 'Upload a PDF or PowerPoint file (.pdf, .ppt or .pptx).';
    else if (deck.size > DECK_MAX) e.deck = 'The file is ' + mb(deck.size) + '. Keep it to 10 MB or less.';
    else if (!deck.size) e.deck = 'This file is empty. Choose another one.';
    if (d.video && !/^https?:\/\/\S+\.\S+/i.test(d.video)) e.video = 'Enter a full link starting with https://';
    if (!d.available) e.available = 'Tell us whether your team can attend.';
    if (!d.consent) e.consent = 'You need to confirm this to apply.';
    return e;
  }

  function showErrors(errors) {
    var olds = form.querySelectorAll('[data-error-for]');
    for (var i = 0; i < olds.length; i++) olds[i].textContent = '';
    var fields = form.querySelectorAll('[data-field]');
    var first = null;
    for (var j = 0; j < fields.length; j++) {
      var key = fields[j].getAttribute('data-field');
      if (errors[key]) {
        fields[j].setAttribute('aria-invalid', 'true');
        if (!first) first = fields[j];
      } else {
        fields[j].removeAttribute('aria-invalid');
      }
    }
    Object.keys(errors).forEach(function (key) {
      var el = form.querySelector('[data-error-for="' + key + '"]');
      if (el) el.textContent = errors[key];
    });
    if (first) first.focus();
    else if (errors.members) addMemberBtn.focus();
  }

  function setStatus(msg, kind) {
    statusEl.textContent = msg;
    statusEl.className = 'form-status' + (kind ? ' ' + kind : '');
  }

  // Pitch deck picker: show the chosen file, and highlight while a file is dragged over
  function mb(bytes) {
    return bytes < 1024 * 1024 ? Math.max(1, Math.round(bytes / 1024)) + ' KB' : (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }
  var deckDrop = document.getElementById('deck-drop');
  function showDeck() {
    var file = f.deck.files[0];
    deckDrop.classList.toggle('has-file', Boolean(file));
    document.getElementById('deck-name').textContent = file ? file.name : 'Choose a file';
    document.getElementById('deck-meta').textContent = file ? mb(file.size) + ' · click to change' : 'or drag and drop it here';
  }
  f.deck.addEventListener('change', showDeck);
  ['dragenter', 'dragover'].forEach(function (t) { f.deck.addEventListener(t, function () { deckDrop.classList.add('drag'); }); });
  ['dragleave', 'drop'].forEach(function (t) { f.deck.addEventListener(t, function () { deckDrop.classList.remove('drag'); }); });

  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result).split(',')[1] || ''); };
      reader.onerror = function () { reject(reader.error); };
      reader.readAsDataURL(file);
    });
  }

  // Clear a field's error as soon as it is edited
  form.addEventListener('input', clearOne);
  form.addEventListener('change', clearOne);
  function clearOne(e) {
    var key = e.target.getAttribute && e.target.getAttribute('data-field');
    if (!key || !e.target.hasAttribute('aria-invalid')) return;
    var same = form.querySelectorAll('[data-field="' + key + '"]');
    for (var i = 0; i < same.length; i++) same[i].removeAttribute('aria-invalid');
    var err = form.querySelector('[data-error-for="' + key + '"]');
    if (err) err.textContent = '';
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (busy) return;
    var data = collect();
    var errors = check(data);
    if (Object.keys(errors).length) {
      showErrors(errors);
      setStatus('Please fix the highlighted fields.', 'error');
      return;
    }
    showErrors({});
    busy = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Submitting…';
    setStatus('');

    var deck = f.deck.files[0];
    readFile(deck)
      .then(function (base64) {
        data.deck_file = { name: deck.name, data: base64 };
        submitBtn.textContent = 'Uploading…';
        return fetch('/api/applications', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data)
        });
      }, function () {
        throw { readError: true };
      })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (body) {
          return { status: r.status, body: body };
        });
      })
      .then(function (res) {
        if (res.status === 201) return done(res.body.ref, data.lead_email);
        if (res.body.errors) showErrors(res.body.errors);
        setStatus(res.body.error || 'Something went wrong. Please try again.', 'error');
      })
      .catch(function (err) {
        if (err && err.readError) setStatus('Could not read your pitch deck file. Choose it again and retry.', 'error');
        else setStatus('Could not reach the server. Check your connection and try again.', 'error');
      })
      .then(function () {
        busy = false;
        submitBtn.disabled = false;
        submitBtn.textContent = 'Submit application';
      });
  });

  function done(ref, email) {
    document.getElementById('success-ref').textContent = ref;
    document.getElementById('success-email').textContent = email;
    form.hidden = true;
    success.hidden = false;
    success.querySelector('h3').focus();
  }

  function closed(message) {
    notice.textContent = message;
    notice.hidden = false;
    submitBtn.disabled = true;
  }

  // Categories and the application window come from the server
  fetch('/api/form-config')
    .then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    })
    .then(function (config) {
      categories = config.categories;
      categories.forEach(function (c, i) {
        f.category.appendChild(new Option((i + 1) + '. ' + c.title, c.id));
      });
      if (!config.open) closed(config.message + ' You can read the form now and apply once it opens.');
    })
    .catch(function () {
      closed('The application form could not load. Please refresh the page or try again later.');
    });
})();
