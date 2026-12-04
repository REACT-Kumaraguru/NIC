(function () {
  // Application window, in IST
  var OPENS = new Date('2026-12-04T00:00:00+05:30');
  var CLOSES = new Date('2026-12-31T23:59:59+05:30');
  var NOTIFIED = new Date('2027-01-05T00:00:00+05:30');

  var now = new Date();
  var DAY = 86400000;

  // Mobile nav
  var toggle = document.querySelector('.nav-toggle');
  var links = document.getElementById('nav-links');
  toggle.addEventListener('click', function () {
    var open = toggle.getAttribute('aria-expanded') === 'true';
    toggle.setAttribute('aria-expanded', String(!open));
    links.classList.toggle('open', !open);
  });
  links.addEventListener('click', function (e) {
    if (e.target.tagName === 'A') {
      toggle.setAttribute('aria-expanded', 'false');
      links.classList.remove('open');
    }
  });

  // Application status line
  var status = document.getElementById('app-status');
  var text;
  if (now < OPENS) {
    var d = Math.ceil((OPENS - now) / DAY);
    text = 'Applications open 8 December 2026' + (d <= 30 ? ' · in ' + d + (d === 1 ? ' day' : ' days') : '');
  } else if (now <= CLOSES) {
    var left = Math.ceil((CLOSES - now) / DAY);
    text = 'Applications open · closes 31 December, 11:59 pm IST (' + left + (left === 1 ? ' day' : ' days') + ' left)';
  } else if (now < NOTIFIED) {
    text = 'Applications closed · shortlisted teams hear back by 5 January 2027';
  } else {
    text = 'NIC 2027 runs 24–26 February 2027';
  }
  status.textContent = text;
  status.hidden = false;

  // Timeline progress
  var items = document.querySelectorAll('.timeline li');
  var nextMarked = false;
  items.forEach(function (li) {
    var date = new Date(li.getAttribute('data-date') + 'T00:00:00+05:30');
    if (date <= now) li.classList.add('done');
    else if (!nextMarked) { li.classList.add('next'); nextMarked = true; }
  });

  // Challenge category filter
  var tabs = document.querySelectorAll('.tabs [role="tab"]');
  var cats = document.querySelectorAll('.category');
  tabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      var f = tab.getAttribute('data-filter');
      tabs.forEach(function (t) { t.setAttribute('aria-selected', String(t === tab)); });
      cats.forEach(function (c) { c.hidden = f !== 'all' && c.getAttribute('data-cat') !== f; });
    });
  });

  // Gentle reveal on scroll
  if ('IntersectionObserver' in window && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    var targets = document.querySelectorAll('.section h2, .card, .stat, .note, .criteria li, .submit-item, .timeline li');
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
      });
    }, { rootMargin: '0px 0px -40px 0px' });
    targets.forEach(function (t) { t.classList.add('reveal'); io.observe(t); });
  }
})();
