(function () {
  'use strict';

  /* ===== Settings ===== */
  var SUPABASE_URL = 'https://jzzxahizwbmscfuansmx.supabase.co';
  var SUPABASE_ANON_KEY = 'sb_publishable_AV9NyaU_5l7YSdBlig_QDQ_nYTTmNkS';
  var WA_NUMBER = '923293098069';
  var BUSINESS = 'Standard Event Planner';

  var $ = function (s) { return document.querySelector(s); };
  var form = $('#orderForm');
  if (!form) return;

  // Public visitors never use or store a login session
  var db = window.supabase
    ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
      })
    : null;

  var state = { items: [], qty: {}, seq: 0, timer: null, busy: false };
  var shownAt = Date.now(); // used to ignore instant (bot-like) submits

  /* ===== helpers ===== */
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function todayStr() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function nf(n) { return Number(n || 0).toLocaleString('en-US'); }
  function fmt(s) {
    if (!s) return 'not decided';
    var p = s.split('-');
    return new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function showAlert(msg) {
    var a = $('#oAlert');
    a.textContent = msg || '';
    a.hidden = !msg;
    if (msg) a.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  /* ===== dates ===== */
  var out = $('#oOut'), ret = $('#oRet');
  out.min = ret.min = todayStr();

  function datesValid() { return out.value && ret.value && ret.value >= out.value && out.value >= todayStr(); }

  out.addEventListener('change', function () {
    ret.min = out.value || todayStr();
    if (!ret.value || ret.value < out.value) ret.value = out.value;
    scheduleFetch();
  });
  ret.addEventListener('change', scheduleFetch);

  /* ===== items ===== */
  function setNote(msg) { $('#oItems').innerHTML = '<p class="o-note">' + esc(msg) + '</p>'; $('#oSummary').hidden = true; }

  function scheduleFetch() {
    clearTimeout(state.timer);
    state.timer = setTimeout(fetchItems, 250);
  }

  function fetchItems() {
    if (!db) return setNote('The item list is unavailable right now. Please describe what you need in Details.');
    if (!datesValid()) { state.items = []; return setNote('Choose your dates to see the items available.'); }
    var seq = ++state.seq;
    setNote('Checking availability...');
    db.rpc('get_available_items', { p_out: out.value, p_ret: ret.value }).then(function (r) {
      if (seq !== state.seq) return; // a newer request replaced this one
      if (r.error) return setNote('The item list is unavailable right now. Please describe what you need in Details, or message us on WhatsApp.');
      state.items = r.data || [];
      state.items.forEach(function (it) {
        var q = state.qty[it.id] || 0;
        if (q > it.available) state.qty[it.id] = it.available;
      });
      renderItems();
    }, function () {
      if (seq === state.seq) setNote('The item list is unavailable right now. Please describe what you need in Details, or message us on WhatsApp.');
    });
  }

  function renderItems() {
    if (!state.items.length) return setNote('No items are listed online yet. Tell us what you need in Details.');
    var html = '', lastCat = null;
    state.items.forEach(function (it) {
      var cat = it.category || 'Other';
      if (cat !== lastCat) { html += '<div class="o-cat">' + esc(cat) + '</div>'; lastCat = cat; }
      var off = it.available < 1, q = state.qty[it.id] || 0;
      html += '<div class="o-row' + (off ? ' off' : '') + '" data-id="' + esc(it.id) + '">' +
        '<div class="o-info">' +
          (it.image ? '<img src="' + esc(it.image) + '" alt="" loading="lazy">' : '') +
          '<div><b>' + esc(it.name) + '</b><small>' + (off ? 'Not available on these dates' : nf(it.available) + ' available') + '</small></div>' +
        '</div>' +
        '<div class="o-step">' +
          '<button type="button" data-d="-1" aria-label="Decrease ' + esc(it.name) + '"' + (off ? ' disabled' : '') + '>&minus;</button>' +
          '<input type="number" min="0" max="' + it.available + '" step="1" inputmode="numeric" value="' + q + '" aria-label="Quantity of ' + esc(it.name) + '"' + (off ? ' disabled' : '') + '>' +
          '<button type="button" data-d="1" aria-label="Increase ' + esc(it.name) + '"' + (off ? ' disabled' : '') + '>+</button>' +
        '</div></div>';
    });
    $('#oItems').innerHTML = html;
    updateSummary();
  }

  function itemById(id) { return state.items.filter(function (i) { return i.id === id; })[0]; }
  function setQty(id, q, rewrite) {
    var it = itemById(id);
    if (!it) return;
    q = Math.max(0, Math.min(it.available, q || 0));
    state.qty[id] = q;
    if (rewrite) {
      var row = $('#oItems').querySelector('.o-row[data-id="' + id + '"] input');
      if (row) row.value = q;
    }
    updateSummary();
  }

  $('#oItems').addEventListener('click', function (e) {
    var b = e.target.closest('[data-d]');
    if (!b) return;
    var id = b.closest('.o-row').getAttribute('data-id');
    setQty(id, (state.qty[id] || 0) + (+b.getAttribute('data-d')), true);
  });
  $('#oItems').addEventListener('input', function (e) {
    var inp = e.target;
    if (inp.tagName !== 'INPUT') return;
    var id = inp.closest('.o-row').getAttribute('data-id');
    var q = parseInt(inp.value, 10);
    setQty(id, isNaN(q) ? 0 : q, false);
  });
  $('#oItems').addEventListener('change', function (e) {
    var inp = e.target;
    if (inp.tagName !== 'INPUT') return;
    var id = inp.closest('.o-row').getAttribute('data-id');
    inp.value = state.qty[id] || 0; // show the corrected value
  });

  function selected() {
    return state.items.filter(function (i) { return (state.qty[i.id] || 0) > 0; })
      .map(function (i) { return { id: i.id, name: i.name, qty: state.qty[i.id] }; });
  }
  function updateSummary() {
    var s = selected(), el = $('#oSummary');
    if (!s.length) { el.hidden = true; return; }
    el.textContent = 'Selected: ' + s.map(function (x) { return x.name + ' \u00d7 ' + nf(x.qty); }).join(', ');
    el.hidden = false;
  }

  /* ===== WhatsApp message ===== */
  function waLink(ref) {
    var s = selected();
    var lines = ['Hello ' + BUSINESS + ',', ''];
    if (ref) lines.push('Booking reference: ' + ref);
    lines.push('Name: ' + $('#oName').value.trim());
    lines.push('Phone: ' + $('#oPhone').value.trim());
    lines.push('Event: ' + $('#oType').value);
    lines.push('Date: ' + fmt(out.value) + (ret.value && ret.value !== out.value ? ' to ' + fmt(ret.value) : ''));
    if (s.length) lines.push('Items: ' + s.map(function (x) { return x.name + ' x ' + x.qty; }).join(', '));
    if ($('#oAddress').value.trim()) lines.push('Address: ' + $('#oAddress').value.trim());
    if ($('#oPlace').value.trim()) lines.push('Venue: ' + $('#oPlace').value.trim());
    if ($('#oMsg').value.trim()) lines.push('Details: ' + $('#oMsg').value.trim());
    return 'https://wa.me/' + WA_NUMBER + '?text=' + encodeURIComponent(lines.join('\n'));
  }

  /* ===== validation ===== */
  function check() {
    var name = $('#oName').value.trim(), digits = $('#oPhone').value.replace(/\D/g, '');
    if (name.length < 2) { $('#oName').focus(); return 'Please enter your name.'; }
    if (digits.length < 7 || digits.length > 15) { $('#oPhone').focus(); return 'Please enter a valid phone number.'; }
    if (!out.value) { out.focus(); return 'Please choose the event or pickup date.'; }
    if (out.value < todayStr()) { out.focus(); return 'The date cannot be in the past.'; }
    if (!ret.value) { ret.focus(); return 'Please choose the return date.'; }
    if (ret.value < out.value) { ret.focus(); return 'The return date cannot be before the pickup date.'; }
    return '';
  }

  /* ===== Send booking request ===== */
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    showAlert('');
    if (Date.now() - shownAt < 2000) return showAlert('Please check your details and press the button again.');
    var problem = check();
    if (problem) return showAlert(problem);
    if (!db) return showAlert('Online requests are unavailable right now. Please use the WhatsApp button.');
    if (state.busy) return;

    var items = selected().map(function (x) { return { item_id: x.id, qty: x.qty }; });
    var btn = $('#oSubmit');
    state.busy = true; btn.disabled = true; btn.textContent = 'Sending...';

    db.rpc('create_website_booking', {
      p_name: $('#oName').value.trim(),
      p_phone: $('#oPhone').value.trim(),
      p_address: $('#oAddress').value.trim(),
      p_event_place: $('#oPlace').value.trim(),
      p_event_type: $('#oType').value,
      p_out: out.value,
      p_ret: ret.value,
      p_notes: $('#oMsg').value.trim(),
      p_items: items
    }).then(function (r) {
      if (r.error) {
        // Messages written by our database checks (code P0001) are safe to show
        showAlert(r.error.code === 'P0001' ? r.error.message
          : 'We could not save your request online. Please send it on WhatsApp instead.');
        if (r.error.code === 'P0001' && /available|stock/i.test(r.error.message)) fetchItems();
        return;
      }
      showDone('SD-' + String(r.data).slice(0, 8).toUpperCase());
    }, function () {
      showAlert('Network error. Please check your connection or send it on WhatsApp.');
    }).then(function () {
      state.busy = false; btn.disabled = false; btn.textContent = 'Send booking request';
    });
  });

  function showDone(ref) {
    $('#oRef').textContent = ref;
    $('#oDoneWa').href = waLink(ref);
    form.hidden = true;
    $('#oDone').hidden = false;
    $('#oDone').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  /* ===== WhatsApp only (nothing saved) ===== */
  $('#oWa').addEventListener('click', function () {
    showAlert('');
    var name = $('#oName').value.trim();
    if (name.length < 2) { $('#oName').focus(); return showAlert('Please enter your name.'); }
    window.open(waLink(''), '_blank', 'noopener');
  });

  /* ===== New request ===== */
  $('#oAgain').addEventListener('click', function () {
    form.reset();
    state.qty = {}; state.items = [];
    out.min = ret.min = todayStr();
    setNote('Choose your dates to see the items available.');
    $('#oDone').hidden = true;
    form.hidden = false;
    shownAt = Date.now();
  });
})();