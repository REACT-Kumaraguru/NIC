(function () {
  // Admin portal. Data is always rendered with textContent, never as HTML.
  var $ = function (id) { return document.getElementById(id); };

  var TRACKS = { student: 'Track 1 – Student & research track', startup: 'Track 2 – Industry' };
  var STAGES = { idea: 'Idea', prototype: 'Prototype', piloted: 'Piloted with users' };
  var PRODUCT = { idea: 'Idea', mvp: 'Prototype or MVP', users: 'In use with customers', revenue: 'Earning revenue' };
  var ACADEMIC = { ug: 'UG student', pg: 'PG student', phd: 'PhD scholar', faculty: 'Professor / faculty' };
  var YEARS = { 1: '1st year', 2: '2nd year', 3: '3rd year', 4: '4th year', 5: '5th year or later' };
  var AUDIENCES = { lead: 'Lead only', team: 'Lead + team', team_mentor: 'Lead + team + mentor' };
  // Matches lib/auth.js: who can add, remove and reset whom
  var ROLE_LABEL = { owner: 'Administrator', admin: 'Admin', user: 'User' };
  var MANAGES = { owner: ['owner', 'admin', 'user'], admin: ['user'], user: [] };

  function canManage(role) {
    return MANAGES[me.role].indexOf(role) !== -1;
  }

  function whoText() {
    return me.name + ' · ' + ROLE_LABEL[me.role];
  }

  var me = null;
  var apps = [];
  var categories = {};
  var challenges = {};
  var selected = {};
  var openRef = null;
  var openCampaign = null;
  var pollTimer = null;

  // Helpers
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function button(cls, text, onClick) {
    var b = el('button', cls, text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  function when(iso, long) {
    if (!iso) return 'Never';
    var opts = long
      ? { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }
      : { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' };
    return new Date(iso).toLocaleString('en-IN', opts);
  }

  function plural(n, one, many) {
    return n + ' ' + (n === 1 ? one : many);
  }

  // All API calls. A 401 means the session ended, so show the sign-in screen.
  function api(method, url, body) {
    var opts = { method: method, headers: {}, cache: 'no-store' };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(url, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (r.status === 401 && url !== '/api/admin/login') {
          showLogin('Your session has ended. Please sign in again.');
          throw new Error('signed out');
        }
        return { status: r.status, ok: r.ok, data: data };
      });
    });
  }

  function setStatus(node, message, kind) {
    node.textContent = message || '';
    node.className = node.className.replace(/\s*\b(error|success)\b/g, '') + (kind ? ' ' + kind : '');
  }

  function fieldErrors(form, errors) {
    var olds = form.querySelectorAll('[data-error-for]');
    for (var i = 0; i < olds.length; i++) olds[i].textContent = '';
    var fields = form.querySelectorAll('[data-field]');
    var first = null;
    for (var j = 0; j < fields.length; j++) {
      var key = fields[j].getAttribute('data-field');
      if (errors && errors[key]) {
        fields[j].setAttribute('aria-invalid', 'true');
        var e = form.querySelector('[data-error-for="' + key + '"]');
        if (e) e.textContent = errors[key];
        if (!first) first = fields[j];
      } else {
        fields[j].removeAttribute('aria-invalid');
      }
    }
    if (first) first.focus();
  }

  // Sign in / out
  function showLogin(note) {
    me = null;
    stopPolling();
    $('boot-msg').hidden = true;
    $('portal').hidden = true;
    $('admin-bar').hidden = true;
    $('login-view').hidden = false;
    $('login-note').textContent = note || 'Sign in to see applications, email teams and manage admins.';
    $('l-password').value = '';
    $('l-username').focus();
  }

  $('login-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var msg = $('login-msg');
    var btn = this.querySelector('button[type="submit"]');
    var username = $('l-username').value.trim();
    var password = $('l-password').value;
    if (!username || !password) return setStatus(msg, 'Enter your username and password.', 'error');
    btn.disabled = true;
    setStatus(msg, '');
    api('POST', '/api/admin/login', { username: username, password: password })
      .then(function (res) {
        if (!res.ok) {
          setStatus(msg, res.data.error || 'Could not sign in.', 'error');
          $('l-password').select();
          return;
        }
        $('l-password').value = '';
        return start();
      })
      .catch(function () { setStatus(msg, 'Could not reach the server.', 'error'); })
      .then(function () { btn.disabled = false; });
  });

  $('logout').addEventListener('click', function () {
    api('POST', '/api/admin/logout', {}).then(function () { showLogin('You have signed out.'); }, function () {});
  });

  function start() {
    return api('GET', '/api/admin/me').then(function (res) {
      me = res.data;
      $('boot-msg').hidden = true;
      $('login-view').hidden = true;
      $('portal').hidden = false;
      $('admin-bar').hidden = false;
      $('who').textContent = whoText();
      var roleSelect = $('a-role');
      roleSelect.innerHTML = '';
      MANAGES[me.role].slice().reverse().forEach(function (r) { roleSelect.appendChild(new Option(ROLE_LABEL[r], r)); });
      $('add-admin').hidden = !MANAGES[me.role].length;
      $('add-title').textContent = me.role === 'owner' ? 'Add a user, admin or administrator' : 'Add a user';
      $('mail-off').hidden = me.mail.enabled;
      showTab('applications');
      return loadApplications();
    });
  }

  // Tabs
  var TABS = ['applications', 'email', 'admins', 'account'];

  function showTab(name) {
    TABS.forEach(function (t) {
      var tab = $('tab-' + t);
      var on = t === name;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      $('panel-' + t).hidden = !on;
    });
    if (name !== 'email') stopPolling();
    if (name === 'email') { renderRecipients(); loadCampaigns(); }
    if (name === 'admins') loadAdmins();
    if (name === 'account') renderAccount();
  }

  TABS.forEach(function (t, i) {
    var tab = $('tab-' + t);
    tab.addEventListener('click', function () { showTab(t); });
    tab.addEventListener('keydown', function (e) {
      var step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      var next = TABS[(i + step + TABS.length) % TABS.length];
      showTab(next);
      $('tab-' + next).focus();
    });
  });

  // Applications
  function loadApplications() {
    setStatus($('msg'), 'Loading…');
    return Promise.all([
      fetch('/api/form-config').then(function (r) { return r.json(); }),
      api('GET', '/api/admin/applications')
    ]).then(function (res) {
      if (!Object.keys(categories).length) {
        res[0].categories.forEach(function (c) {
          categories[c.id] = c.title;
          $('filter-category').appendChild(new Option(c.title, c.id));
          c.challenges.forEach(function (ch) { challenges[ch.id] = ch.title; });
        });
      }
      apps = res[1].data.applications || [];
      var known = {};
      apps.forEach(function (a) { known[a.ref] = true; });
      Object.keys(selected).forEach(function (ref) { if (!known[ref]) delete selected[ref]; });
      renderStats();
      renderApplications();
    }).catch(function (err) {
      if (err.message !== 'signed out') setStatus($('msg'), 'Could not load applications. Try Refresh.', 'error');
    });
  }

  function stat(n, label) {
    var box = el('div', 'admin-stat');
    box.appendChild(el('b', null, String(n)));
    box.appendChild(el('span', null, label));
    return box;
  }

  function count(fn) {
    return apps.filter(fn).length;
  }

  function renderStats() {
    var s = $('stats');
    s.innerHTML = '';
    // Row 1: totals by track. Row 2: one box per category.
    var totals = el('div', 'stats-row stats-totals');
    totals.appendChild(stat(apps.length, 'Applications'));
    totals.appendChild(stat(count(function (a) { return a.track === 'student'; }), TRACKS.student));
    totals.appendChild(stat(count(function (a) { return a.track === 'startup'; }), TRACKS.startup));
    totals.appendChild(stat(count(function (a) { return a.can_travel === true; }), 'Can travel to Nilgiris'));
    var cats = el('div', 'stats-row stats-categories');
    Object.keys(categories).forEach(function (id) {
      cats.appendChild(stat(count(function (a) { return a.category === id; }), categories[id]));
    });
    s.appendChild(totals);
    s.appendChild(cats);
  }

  function filters() {
    return { q: $('q').value.trim(), category: $('filter-category').value, track: $('filter-track').value, travel: $('filter-travel').value };
  }

  function haystack(a) {
    return [a.ref, a.team_name, a.institution, a.city, a.lead_name, a.lead_email, a.lead_phone, a.mentor_name, a.mentor_email,
      a.department, a.faculty_designation, a.designation, a.specialization]
      .concat(a.members.map(function (m) { return [m.name, m.email, m.department, m.designation].join(' '); }))
      .join(' ').toLowerCase();
  }

  function shownApps() {
    var f = filters();
    var term = f.q.toLowerCase();
    return apps.filter(function (a) {
      if (f.category && a.category !== f.category) return false;
      if (f.track && a.track !== f.track) return false;
      if (f.travel && (a.can_travel === true ? 'yes' : 'no') !== f.travel) return false;
      return !term || haystack(a).indexOf(term) !== -1;
    });
  }

  function fileSize(bytes) {
    return bytes < 1024 * 1024 ? Math.max(1, Math.round(bytes / 1024)) + ' KB' : (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }

  function link(href, text, external) {
    var a = el('a', null, text);
    a.href = href;
    if (external) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
    return a;
  }

  function list(title, pairs) {
    var box = el('div');
    box.appendChild(el('h3', null, title));
    var dl = el('dl');
    pairs.forEach(function (p) {
      if (p[1] == null || p[1] === '') return;
      dl.appendChild(el('dt', null, p[0]));
      var dd = el('dd');
      if (typeof p[1] === 'string') dd.textContent = p[1];
      else dd.appendChild(p[1]);
      dl.appendChild(dd);
    });
    box.appendChild(dl);
    return box;
  }

  function detail(a) {
    var wrap = el('div');
    var grid = el('div', 'detail-grid');
    var team = [['Track', TRACKS[a.track]], ['Institution', a.institution], ['City', a.city], ['Team size', String(a.team_size)]];
    if (a.track === 'student' && a.academic_role) {
      team.push(['Lead is a', ACADEMIC[a.academic_role]], ['Department', a.department]);
      if (a.academic_role === 'faculty') team.push(['Designation', a.faculty_designation]);
      else team.push(['Year of study', YEARS[a.study_year]]);
    }
    if (a.track === 'startup' && a.designation) team.push(['Designation', a.designation], ['Specialization', a.specialization]);
    if (a.track === 'startup' && a.startup_year) {
      team.push(['Registered', String(a.startup_year)], ['DPIIT no.', a.dpiit || '—'], ['Product', PRODUCT[a.product_stage]]);
    }
    if (a.can_travel !== undefined) team.push(['Can travel to Nilgiris', a.can_travel ? 'Yes' : 'No']);
    grid.appendChild(list('Team', team));

    var people = [['Lead', a.lead_name], ['Email', link('mailto:' + a.lead_email, a.lead_email)], ['Mobile', link('tel:' + a.lead_phone, a.lead_phone)]];
    a.members.forEach(function (m, i) {
      var academic = m.role ? ' · ' + [ACADEMIC[m.role], m.department, m.role === 'faculty' ? m.designation : YEARS[m.study_year]].join(', ') : '';
      people.push(['Member ' + (i + 2), m.name + ' · ' + m.email + academic]);
    });
    if (a.mentor_name) people.push(['Mentor', a.mentor_name + ' · ' + a.mentor_email]);
    grid.appendChild(list('People', people));

    grid.appendChild(list('Challenge & stage', [
      ['Category', categories[a.category] || a.category],
      ['Challenge', challenges[a.challenge] || a.challenge],
      ['Stage', STAGES[a.stage]],
      ['Pitch deck', a.deck ? link('/api/admin/applications/' + encodeURIComponent(a.ref) + '/deck', a.deck.name + ' (' + fileSize(a.deck.size) + ')') : a.link ? link(a.link, a.link, true) : null],
      ['Video', a.video ? link(a.video, a.video, true) : null],
      ['Can attend', a.available === 'yes' ? 'Yes, 24–26 Feb' : 'No'],
      ['Submitted', when(a.created_at, true) + ' IST']
    ]));

    [['The problem', a.problem], ['Proposed solution', a.solution], ['Limits and risks', a.risks]].forEach(function (p) {
      var box = el('div', 'detail-text');
      box.appendChild(el('h3', null, p[0]));
      box.appendChild(el('p', null, p[1]));
      grid.appendChild(box);
    });
    wrap.appendChild(grid);

    var actions = el('div', 'detail-actions');
    actions.appendChild(button('btn btn-primary btn-sm', 'Email this team', function () {
      selected = {};
      selected[a.ref] = true;
      renderApplications();
      showTab('email');
    }));
    wrap.appendChild(actions);
    return wrap;
  }

  function renderApplications() {
    var shown = shownApps();
    var rows = $('rows');
    rows.innerHTML = '';

    shown.forEach(function (a) {
      var tr = el('tr');
      if (selected[a.ref]) tr.className = 'selected';

      var checkCell = el('td', 'check-col');
      var box = el('input');
      box.type = 'checkbox';
      box.checked = !!selected[a.ref];
      box.setAttribute('aria-label', 'Select ' + a.team_name);
      box.addEventListener('change', function () {
        if (box.checked) selected[a.ref] = true;
        else delete selected[a.ref];
        tr.className = box.checked ? 'selected' : '';
        renderSelection(shown);
      });
      checkCell.appendChild(box);
      tr.appendChild(checkCell);

      var refCell = el('td');
      var refBtn = button('ref-btn', a.ref, function () {
        openRef = openRef === a.ref ? null : a.ref;
        renderApplications();
        var again = rows.querySelector('[data-ref="' + a.ref + '"]');
        if (again) again.focus();
      });
      refBtn.setAttribute('data-ref', a.ref);
      refBtn.setAttribute('aria-expanded', String(openRef === a.ref));
      refCell.appendChild(refBtn);
      tr.appendChild(refCell);

      tr.appendChild(el('td', null, when(a.created_at)));
      var teamCell = el('td', null, a.team_name);
      teamCell.appendChild(el('span', 'muted', a.institution + ', ' + a.city));
      tr.appendChild(teamCell);
      tr.appendChild(el('td', null, TRACKS[a.track]));
      var chCell = el('td', null, challenges[a.challenge] || a.challenge);
      chCell.appendChild(el('span', 'muted', categories[a.category] || a.category));
      tr.appendChild(chCell);
      var leadCell = el('td', null, a.lead_name);
      leadCell.appendChild(el('span', 'muted', a.lead_email));
      tr.appendChild(leadCell);
      tr.appendChild(el('td', null, String(a.team_size)));
      var deckCell = el('td');
      if (a.deck) deckCell.appendChild(link('/api/admin/applications/' + encodeURIComponent(a.ref) + '/deck', 'Download ' + a.deck.ext.toUpperCase()));
      else if (a.link) deckCell.appendChild(link(a.link, 'Open link', true));
      else deckCell.textContent = '—';
      tr.appendChild(deckCell);
      tr.appendChild(el('td', null, a.can_travel === undefined ? '—' : a.can_travel ? 'Yes' : 'No'));
      rows.appendChild(tr);

      if (openRef === a.ref) {
        tr.className += ' open';
        var dtr = el('tr', 'detail');
        var td = el('td');
        td.colSpan = 10;
        td.appendChild(detail(a));
        dtr.appendChild(td);
        rows.appendChild(dtr);
      }
    });

    var msg = $('msg');
    if (!apps.length) setStatus(msg, 'No applications yet.');
    else if (!shown.length) setStatus(msg, 'No applications match your search.');
    else if (shown.length === apps.length) setStatus(msg, 'Showing all ' + plural(apps.length, 'application', 'applications') + '. Select a reference to see the full application.');
    else setStatus(msg, 'Showing ' + shown.length + ' of ' + plural(apps.length, 'application', 'applications') + '.');

    var f = filters();
    var params = [];
    Object.keys(f).forEach(function (k) { if (f[k]) params.push(k + '=' + encodeURIComponent(f[k])); });
    var dl = $('download');
    dl.href = '/api/admin/export.xlsx' + (params.length ? '?' + params.join('&') : '');
    dl.textContent = 'Download Excel (' + shown.length + ')';
    dl.setAttribute('aria-disabled', String(!shown.length));

    renderSelection(shown);
  }

  function selectedRefs() {
    return Object.keys(selected);
  }

  function renderSelection(shown) {
    var n = selectedRefs().length;
    $('selection-bar').hidden = n === 0;
    $('sel-count').textContent = plural(n, 'team', 'teams') + ' selected';
    $('sel-badge').hidden = n === 0;
    $('sel-badge').textContent = String(n);
    var all = $('select-all');
    var shownSelected = shown.filter(function (a) { return selected[a.ref]; }).length;
    all.checked = shown.length > 0 && shownSelected === shown.length;
    all.indeterminate = shownSelected > 0 && shownSelected < shown.length;
  }

  $('select-all').addEventListener('change', function () {
    var on = this.checked;
    shownApps().forEach(function (a) {
      if (on) selected[a.ref] = true;
      else delete selected[a.ref];
    });
    renderApplications();
  });
  $('clear-selection').addEventListener('click', function () {
    selected = {};
    renderApplications();
  });
  $('email-selected').addEventListener('click', function () { showTab('email'); });
  $('refresh').addEventListener('click', loadApplications);
  $('q').addEventListener('input', renderApplications);
  $('filter-category').addEventListener('change', renderApplications);
  $('filter-track').addEventListener('change', renderApplications);
  $('filter-travel').addEventListener('change', renderApplications);

  // Email
  function renderRecipients() {
    var box = $('recipients');
    box.innerHTML = '';
    var refs = selectedRefs();
    var byRef = {};
    apps.forEach(function (a) { byRef[a.ref] = a; });
    var chosen = refs.map(function (r) { return byRef[r]; }).filter(Boolean);

    if (!chosen.length) {
      box.appendChild(el('p', 'hint', 'No teams selected. Tick teams on the Applications tab, or open an application and choose “Email this team”.'));
    } else {
      box.appendChild(el('p', 'recipient-count', plural(chosen.length, 'team', 'teams') + ' selected'));
      var ul = el('ul', 'recipient-list');
      chosen.slice(0, 12).forEach(function (a) {
        ul.appendChild(el('li', null, a.team_name + ' — ' + a.lead_name + ' <' + a.lead_email + '>'));
      });
      if (chosen.length > 12) ul.appendChild(el('li', 'muted', 'and ' + (chosen.length - 12) + ' more'));
      box.appendChild(ul);
    }
    var canSend = chosen.length > 0 && me.mail.enabled;
    $('send').disabled = !canSend;
    $('send').textContent = chosen.length ? 'Send to ' + plural(chosen.length, 'team', 'teams') : 'Send';
    $('send-test').disabled = !me.mail.enabled;
  }

  function composeBody() {
    return {
      refs: selectedRefs(),
      audience: $('c-audience').value,
      subject: $('c-subject').value.trim(),
      body: $('c-body').value
    };
  }

  function checkCompose(body) {
    if (!body.subject) { $('c-subject').focus(); return 'Enter a subject.'; }
    if (!body.body.trim()) { $('c-body').focus(); return 'Write a message.'; }
    return '';
  }

  $('compose').addEventListener('submit', function (e) {
    e.preventDefault();
    var msg = $('compose-msg');
    var body = composeBody();
    var problem = checkCompose(body);
    if (problem) return setStatus(msg, problem, 'error');
    if (!body.refs.length) return setStatus(msg, 'Select at least one team first.', 'error');
    if (!window.confirm('Send “' + body.subject + '” to ' + plural(body.refs.length, 'team', 'teams') + '?')) return;
    $('send').disabled = true;
    setStatus(msg, 'Queuing…');
    api('POST', '/api/admin/email', body).then(function (res) {
      if (!res.ok) return setStatus(msg, res.data.error || 'Could not send.', 'error');
      setStatus(msg, 'Queued ' + plural(res.data.queued, 'email', 'emails') + '. They are sending in the background; progress is shown below.', 'success');
      $('c-subject').value = '';
      $('c-body').value = '';
      selected = {};
      renderApplications();
      renderRecipients();
      openCampaign = res.data.id;
      loadCampaigns();
    }).catch(function () {
      setStatus(msg, 'Could not reach the server.', 'error');
    }).then(function () { renderRecipients(); });
  });

  $('send-test').addEventListener('click', function () {
    var msg = $('compose-msg');
    var body = composeBody();
    var problem = checkCompose(body);
    if (problem) return setStatus(msg, problem, 'error');
    var btn = this;
    btn.disabled = true;
    setStatus(msg, 'Sending a test…');
    api('POST', '/api/admin/email/test', body).then(function (res) {
      if (!res.ok) return setStatus(msg, res.data.error || 'The test could not be sent.', 'error');
      setStatus(msg, 'Test sent to ' + res.data.sentTo + '. Placeholders were filled from ' + (body.refs.length ? 'the first selected team.' : 'example details.'), 'success');
    }).catch(function () {
      setStatus(msg, 'Could not reach the server.', 'error');
    }).then(function () { btn.disabled = !me.mail.enabled; });
  });

  function stopPolling() {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = null;
  }

  function loadCampaigns() {
    stopPolling();
    return api('GET', '/api/admin/email').then(function (res) {
      var campaigns = res.data.campaigns || [];
      renderCampaigns(campaigns);
      var busy = campaigns.some(function (c) { return c.pending > 0; });
      if (busy && !$('panel-email').hidden) pollTimer = setTimeout(loadCampaigns, 3000);
    }).catch(function (err) {
      if (err.message !== 'signed out') setStatus($('campaign-msg'), 'Could not load sent emails.', 'error');
    });
  }

  function progress(c) {
    var parts = [c.sent + ' of ' + c.total + ' sent'];
    if (c.failed) parts.push(c.failed + ' failed');
    if (c.pending) parts.push(c.pending + ' sending…');
    return parts.join(' · ');
  }

  function renderCampaigns(campaigns) {
    var rows = $('campaign-rows');
    rows.innerHTML = '';
    setStatus($('campaign-msg'), campaigns.length ? '' : 'Nothing sent yet.');
    campaigns.forEach(function (c) {
      var tr = el('tr');
      tr.appendChild(el('td', null, when(c.created_at)));
      var subj = el('td');
      var b = button('ref-btn', c.subject, function () {
        openCampaign = openCampaign === c.id ? null : c.id;
        renderCampaigns(campaigns);
      });
      b.setAttribute('aria-expanded', String(openCampaign === c.id));
      subj.appendChild(b);
      tr.appendChild(subj);
      tr.appendChild(el('td', null, c.admin_username));
      tr.appendChild(el('td', null, plural(c.total, 'team', 'teams') + ' · ' + AUDIENCES[c.audience]));
      tr.appendChild(el('td', c.failed ? 'progress bad' : c.pending ? 'progress' : 'progress good', progress(c)));
      rows.appendChild(tr);

      if (openCampaign === c.id) {
        tr.className = 'open';
        var dtr = el('tr', 'detail');
        var td = el('td');
        td.colSpan = 5;
        td.appendChild(el('p', 'muted', 'Loading…'));
        dtr.appendChild(td);
        rows.appendChild(dtr);
        loadCampaignDetail(c, td);
      }
    });
  }

  function loadCampaignDetail(c, td) {
    api('GET', '/api/admin/email/' + c.id).then(function (res) {
      td.innerHTML = '';
      var table = el('table', 'mini-table');
      var head = el('tr');
      ['Team', 'To', 'CC', 'Status'].forEach(function (h) { head.appendChild(el('th', null, h)); });
      table.appendChild(head);
      res.data.messages.forEach(function (m) {
        var tr = el('tr');
        tr.appendChild(el('td', null, m.team_name + ' (' + m.ref + ')'));
        tr.appendChild(el('td', null, m.to_addr));
        tr.appendChild(el('td', null, m.cc_addrs.join(', ') || '—'));
        var status = m.status === 'sent' ? 'Sent ' + when(m.sent_at) : m.status === 'failed' ? 'Failed: ' + m.error : 'Waiting to send';
        tr.appendChild(el('td', 'status-' + m.status, status));
        table.appendChild(tr);
      });
      td.appendChild(table);
      if (c.failed && !c.pending) {
        td.appendChild(button('btn btn-line btn-sm retry-btn', 'Retry ' + plural(c.failed, 'failed email', 'failed emails'), function () {
          api('POST', '/api/admin/email/' + c.id + '/retry', {}).then(loadCampaigns);
        }));
      }
    }).catch(function () {});
  }

  // Admins
  function loadAdmins() {
    setStatus($('admins-msg'), '');
    return api('GET', '/api/admin/admins').then(function (res) {
      renderAdmins(res.data.admins || []);
    }).catch(function (err) {
      if (err.message !== 'signed out') setStatus($('admins-msg'), 'Could not load admins.', 'error');
    });
  }

  function renderAdmins(admins) {
    var rows = $('admin-rows');
    rows.innerHTML = '';
    admins.forEach(function (a) {
      var tr = el('tr');
      var userCell = el('td', null, a.username);
      if (a.id === me.id) userCell.appendChild(el('span', 'muted', 'You'));
      tr.appendChild(userCell);
      tr.appendChild(el('td', null, a.name));
      tr.appendChild(el('td', null, a.email));
      tr.appendChild(el('td', null, ROLE_LABEL[a.role]));
      tr.appendChild(el('td', null, when(a.last_login_at)));
      var actions = el('td', 'row-actions');
      if (canManage(a.role) && a.id !== me.id) {
        actions.appendChild(button('link-btn', 'Reset password', function () {
          if (!window.confirm('Reset the password for ' + a.username + '? They will be signed out and need the new password.')) return;
          api('POST', '/api/admin/admins/' + a.id + '/reset-password', {}).then(function (res) {
            if (!res.ok) return setStatus($('admins-msg'), res.data.error, 'error');
            showPassword('New password for ' + a.name + ' (' + a.username + '):', res.data.username, res.data.password);
          });
        }));
        actions.appendChild(button('link-btn danger', 'Remove', function () {
          if (!window.confirm('Remove ' + a.name + ' (' + a.username + ')? They will lose access immediately.')) return;
          api('DELETE', '/api/admin/admins/' + a.id).then(function (res) {
            if (!res.ok) return setStatus($('admins-msg'), res.data.error, 'error');
            setStatus($('admins-msg'), a.username + ' was removed.', 'success');
            loadAdmins();
          });
        }));
      }
      tr.appendChild(actions);
      rows.appendChild(tr);
    });
  }

  function showPassword(intro, username, password) {
    $('np-intro').textContent = intro;
    $('np-text').value = 'Username: ' + username + '   Password: ' + password;
    $('new-password').hidden = false;
    $('np-text').focus();
    $('np-text').select();
  }

  $('np-copy').addEventListener('click', function () {
    var input = $('np-text');
    var btn = this;
    function copied() {
      btn.textContent = 'Copied';
      setTimeout(function () { btn.textContent = 'Copy'; }, 2000);
    }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(input.value).then(copied, function () {});
    } else {
      input.select();
      try { if (document.execCommand('copy')) copied(); } catch (e) { /* select is enough */ }
    }
  });

  $('add-admin').addEventListener('submit', function (e) {
    e.preventDefault();
    var form = this;
    var msg = $('add-msg');
    var body = {
      username: $('a-username').value.trim().toLowerCase(),
      name: $('a-name').value.trim(),
      email: $('a-email').value.trim(),
      role: $('a-role').value
    };
    var btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    setStatus(msg, '');
    api('POST', '/api/admin/admins', body).then(function (res) {
      if (!res.ok) {
        fieldErrors(form, res.data.errors);
        return setStatus(msg, res.data.error || 'Could not add the admin.', 'error');
      }
      fieldErrors(form, {});
      form.reset();
      showPassword(body.name + ' can now sign in at ' + location.origin + '/admin with:', res.data.username, res.data.password);
      loadAdmins();
    }).catch(function () {
      setStatus(msg, 'Could not reach the server.', 'error');
    }).then(function () { btn.disabled = false; });
  });

  // My account
  function renderAccount() {
    $('my-details').textContent = 'You sign in as “' + me.username + '”. Your role: ' + ROLE_LABEL[me.role] + '.';
    $('m-name').value = me.name;
    $('m-email').value = me.email;
  }

  $('profile-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var form = this;
    var msg = $('profile-msg');
    var btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    api('POST', '/api/admin/profile', { name: $('m-name').value.trim(), email: $('m-email').value.trim() }).then(function (res) {
      if (!res.ok) {
        fieldErrors(form, res.data.errors);
        return setStatus(msg, res.data.error || 'Could not save.', 'error');
      }
      fieldErrors(form, {});
      me = res.data;
      $('who').textContent = whoText();
      setStatus(msg, 'Saved.', 'success');
    }).catch(function () {
      setStatus(msg, 'Could not reach the server.', 'error');
    }).then(function () { btn.disabled = false; });
  });

  $('password-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var form = this;
    var msg = $('password-msg');
    var current = $('p-current').value;
    var next = $('p-next').value;
    var errors = {};
    if (!current) errors.current = 'Enter your current password.';
    if (next.length < 10) errors.next = 'Use at least 10 characters.';
    if (next !== $('p-confirm').value) errors.confirm = 'The new passwords do not match.';
    if (Object.keys(errors).length) {
      fieldErrors(form, errors);
      return setStatus(msg, 'Please fix the highlighted fields.', 'error');
    }
    var btn = form.querySelector('button[type="submit"]');
    btn.disabled = true;
    api('POST', '/api/admin/password', { current: current, next: next }).then(function (res) {
      if (!res.ok) {
        fieldErrors(form, res.data.errors);
        return setStatus(msg, res.data.error || 'Could not change the password.', 'error');
      }
      fieldErrors(form, {});
      form.reset();
      setStatus(msg, 'Password changed. Other devices signed in to your account have been signed out.', 'success');
    }).catch(function () {
      setStatus(msg, 'Could not reach the server.', 'error');
    }).then(function () { btn.disabled = false; });
  });

  // Boot
  fetch('/api/admin/me', { cache: 'no-store' }).then(function (r) {
    if (r.status === 401) return showLogin();
    return start();
  }).catch(function () {
    $('boot-msg').textContent = 'Could not reach the server. Refresh the page to try again.';
  });
})();
