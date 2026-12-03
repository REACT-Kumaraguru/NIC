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
  var startupBox = document.getElementById('startup-fields');
  var success = document.getElementById('form-success');
  var MAX_MEMBERS = 4;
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
      ['name', 'email'].forEach(function (part) {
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
    membersBox.appendChild(row);
    renumberMembers();
    if (focus) row.querySelector('input').focus();
  }

  addMemberBtn.addEventListener('click', function () {
    if (memberRows().length < MAX_MEMBERS) addMember(true);
  });
  addMember(false);

  // Startup-only fields
  function syncTrack() {
    startupBox.hidden = f.track.value !== 'startup';
  }
  for (var t = 0; t < f.track.length; t++) f.track[t].addEventListener('change', syncTrack);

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
  function val(name) {
    return String(f[name].value || '').trim();
  }

  function collect() {
    var members = [];
    var rows = memberRows();
    for (var i = 0; i < rows.length; i++) {
      members.push({
        name: rows[i].querySelector('[data-member="name"]').value.trim(),
        email: rows[i].querySelector('[data-member="email"]').value.trim()
      });
    }
    var d = {
      track: val('track'), team_name: val('team_name'), institution: val('institution'), city: val('city'),
      lead_name: val('lead_name'), lead_email: val('lead_email'), lead_phone: val('lead_phone'),
      members: members, mentor_name: val('mentor_name'), mentor_email: val('mentor_email'),
      category: val('category'), challenge: val('challenge'),
      problem: f.problem.value, solution: f.solution.value, risks: f.risks.value,
      stage: val('stage'), link: val('link'), available: val('available'),
      consent: f.consent.checked, website: f.website.value
    };
    if (d.track === 'startup') {
      d.startup_year = val('startup_year');
      d.dpiit = val('dpiit');
      d.product_stage = val('product_stage');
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
    len('institution', 2, 150, 'Enter your institution or company.');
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

    if (d.track === 'startup') {
      var year = Number(d.startup_year);
      var thisYear = new Date().getFullYear();
      if (!d.startup_year) e.startup_year = 'Enter the year of registration.';
      else if (year % 1 !== 0 || year < 1990 || year > thisYear) e.startup_year = 'Enter a year between 1990 and ' + thisYear + '.';
      if (!/^[A-Za-z0-9/ -]*$/.test(d.dpiit)) e.dpiit = 'Use letters, numbers, spaces, - or / only.';
      if (!d.product_stage) e.product_stage = 'Choose your product stage.';
    }

    if (!d.category) e.category = 'Choose a category.';
    else if (!d.challenge) e.challenge = 'Choose a challenge.';
    essay('problem', 50, 300, 'Describe the problem.');
    essay('solution', 80, 400, 'Describe your proposed solution.');
    essay('risks', 1, 150, 'Describe the limits and risks.');
    if (!d.stage) e.stage = 'Choose your current stage.';
    if (d.link && !/^https?:\/\/\S+\.\S+/i.test(d.link)) e.link = 'Enter a full link starting with https://';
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

    fetch('/api/applications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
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
      .catch(function () {
        setStatus('Could not reach the server. Check your connection and try again.', 'error');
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
