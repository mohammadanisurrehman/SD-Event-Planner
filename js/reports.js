(function () {
  'use strict';

  /* ===== Supabase settings (same values as bookings.js) ===== */
  var SUPABASE_URL = 'https://jzzxahizwbmscfuansmx.supabase.co';
  var SUPABASE_ANON_KEY = 'sb_publishable_AV9NyaU_5l7YSdBlig_QDQ_nYTTmNkS';
  var LOGIN_PAGE = 'login.html';

  var $ = function (s) { return document.querySelector(s); };

  if (!window.supabase) {
    $('#splash').textContent = 'Could not load the Supabase library. Check your internet connection.';
    return;
  }
  var db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  var state = { items: {}, bookings: [] };

  /* ===== helpers ===== */
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function nf(n) { return Number(n || 0).toLocaleString('en-US'); }
  function money(n) { return 'Rs ' + nf(n); }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function todayStr() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function fmt(s) {
    if (!s) return '-';
    var p = s.split('-');
    return new Date(+p[0], +p[1] - 1, +p[2]).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  // Same payment rule as bookings.js
  function payOf(b) {
    var total = Number(b.total_amount || 0), due = total + Number(b.damage_charge || 0);
    var got = Math.max(Number(b.advance_amount || 0), Number(b.paid_full_amount || 0));
    return { total: total, due: due, got: got, balance: Math.max(0, due - got) };
  }
  function isBooked(b) { return ['confirmed', 'delivered', 'returned'].indexOf(b.status) !== -1; }

  /* ===== Access check (owner only) ===== */
  db.auth.onAuthStateChange(function (ev) { if (ev === 'SIGNED_OUT') window.location.replace(LOGIN_PAGE); });
  $('#logoutBtn').addEventListener('click', function () { db.auth.signOut(); });

  db.auth.getSession().then(function (res) {
    var session = res.data && res.data.session;
    if (!session) return window.location.replace(LOGIN_PAGE);
    $('#who').textContent = session.user.email;

    return db.from('users').select('role').eq('id', session.user.id).maybeSingle().then(function (r) {
      if (r.error || !r.data) {
        $('#splash').textContent = 'This account does not have access to the panel. Please contact the owner.';
        setTimeout(function () { db.auth.signOut(); }, 2500);
        return;
      }
      if (r.data.role !== 'owner') return window.location.replace('bookings.html');
      return loadAll();
    });
  });

  /* ===== Load (Supabase returns at most 1000 rows per request) ===== */
  function fetchBookings(from, found) {
    return db.from('bookings').select('*, booking_items(item_id, qty)')
      .order('date_out', { ascending: true }).order('id', { ascending: true })
      .range(from, from + 999).then(function (r) {
        if (r.error) throw r.error;
        var all = found.concat(r.data || []);
        return (r.data || []).length === 1000 ? fetchBookings(from + 1000, all) : all;
      });
  }

  function loadAll() {
    return Promise.all([db.from('items').select('id, name'), fetchBookings(0, [])]).then(function (res) {
      if (res[0].error) throw res[0].error;
      (res[0].data || []).forEach(function (i) { state.items[i.id] = i.name; });
      state.bookings = res[1];
      $('#splash').hidden = true;
      $('#app').hidden = false;
      $('#todayText').textContent = 'Today is ' + fmt(todayStr()) + '.';
      $('#month').value = todayStr().slice(0, 7);
      renderToday();
      renderMonth();
      renderDues();
    }).catch(function () {
      $('#splash').textContent = 'Unable to load reports. Please check your connection and refresh.';
    });
  }

  /* ===== Details popup ===== */
  var dlg = $('#infoDialog');
  // 03XXXXXXXXX -> 923XXXXXXXXX (WhatsApp needs the country code)
  function waNumber(phone) {
    var d = String(phone || '').replace(/\D/g, '').replace(/^00/, '');
    if (d.charAt(0) === '0') d = '92' + d.slice(1);
    else if (d.length === 10 && d.charAt(0) === '3') d = '92' + d;
    return d.length >= 11 ? d : '';
  }
  function list(rows) {
    return '<dl class="info">' + rows.map(function (r) {
      return '<div' + (r[2] ? ' class="' + r[2] + '"' : '') + '><dt>' + esc(r[0]) + '</dt><dd>' + esc(r[1] || '-') + '</dd></div>';
    }).join('') + '</dl>';
  }
  function openDetails(id) {
    var b = state.bookings.filter(function (x) { return x.id === id; })[0];
    if (!b) return;
    var p = payOf(b);
    var tel = String(b.phone || '').replace(/[^\d+]/g, ''), wa = waNumber(b.phone);
    var status = { pending: 'Pending', confirmed: 'Confirmed', delivered: 'Delivered', returned: 'Returned', cancelled: 'Cancelled' };

    $('#infoTitle').textContent = b.customer_name;
    $('#infoRef').textContent = 'SD-' + String(b.id).slice(0, 8).toUpperCase() + ' \u00b7 ' + (b.phone || 'No phone number');
    $('#infoBody').innerHTML =
      '<div class="contact">' +
        (tel ? '<a class="btn" href="tel:' + esc(tel) + '">Call</a>' : '') +
        (wa ? '<a class="btn-ghost" target="_blank" rel="noopener" href="https://wa.me/' + wa + '">WhatsApp</a>' : '') +
      '</div>' +
      '<h3>Payment</h3>' + (p.total ? '' : '<p class="hintline">The total bill is not set yet.</p>') + list([
        ['Total bill', money(p.total)], ['Damage charge', money(b.damage_charge)],
        ['Advance given', money(b.advance_amount)], ['Total received', money(p.got)],
        ['Balance to collect', money(p.balance), p.balance > 0 ? 'due' : '']
      ]) +
      '<h3>Items</h3>' + list((b.booking_items || []).map(function (l) {
        return [state.items[l.item_id] || 'Unknown item', nf(l.qty)];
      })) +
      '<h3>Booking</h3>' + list([
        ['Status', status[b.status] || b.status], ['Items go out', fmt(b.date_out)], ['Items come back', fmt(b.date_return)],
        ['Event place', b.event_place], ['Address', b.address],
        ['Taken by', [b.carried_by_name, b.carried_by_phone].filter(Boolean).join(', ')],
        ['Delivered by (our staff)', b.delivered_by_staff], ['Notes', b.notes]
      ]);
    dlg.showModal();
    dlg.scrollTop = 0;
  }
  function rowId(e) { var r = e.target.closest('.rrow[data-id]'); return r && r.getAttribute('data-id'); }
  $('#app').addEventListener('click', function (e) { var id = rowId(e); if (id) openDetails(id); });
  $('#app').addEventListener('keydown', function (e) {
    var id = rowId(e);
    if (id && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openDetails(id); }
  });
  $('#infoClose').addEventListener('click', function () { dlg.close(); });
  dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });

  /* ===== 1. Today: going out and coming back ===== */
  function movement(box, list, emptyText, dateText) {
    if (!list.length) { $(box).innerHTML = '<div class="empty">' + emptyText + '</div>'; return; }
    var totals = {};
    var rows = list.map(function (b) {
      var items = (b.booking_items || []).map(function (l) {
        var name = state.items[l.item_id] || 'Unknown item';
        totals[name] = (totals[name] || 0) + l.qty;
        return name + ' \u00d7 ' + nf(l.qty);
      }).join(', ');
      var d = dateText(b);
      return '<div class="rrow" role="button" tabindex="0" data-id="' + esc(b.id) + '"><div><b>' + esc(b.customer_name) + '</b><small>' + esc(b.phone || '') +
        (b.event_place ? ' \u00b7 ' + esc(b.event_place) : '') + '</small></div><div>' + esc(items || '-') +
        '</div><div class="end' + (d.late ? ' late' : '') + '">' + esc(d.text) + '</div></div>';
    }).join('');
    var sum = Object.keys(totals).map(function (n) { return n + ' \u00d7 ' + nf(totals[n]); }).join(', ');
    $(box).innerHTML = '<div class="sumline">Total: ' + esc(sum || '-') + '</div>' + rows;
  }

  function renderToday() {
    var t = todayStr();
    // includes confirmed bookings whose delivery date has passed, so none is forgotten
    movement('#goOut',
      state.bookings.filter(function (b) { return b.status === 'confirmed' && b.date_out <= t; }),
      'Nothing to deliver today.',
      function (b) { return b.date_out < t ? { text: 'Late: was due ' + fmt(b.date_out), late: true } : { text: 'Today' }; });
    movement('#comeBack',
      state.bookings.filter(function (b) { return b.status === 'delivered' && b.date_return <= t; }),
      'Nothing is due back today.',
      function (b) { return b.date_return < t ? { text: 'Overdue since ' + fmt(b.date_return), late: true } : { text: 'Today' }; });
  }

  /* ===== 2 and 3. Month: bookings and money ===== */
  function renderMonth() {
    var m = $('#month').value;
    if (!m) return;
    var count = 0, bill = 0, got = 0, bal = 0, unset = 0;
    state.bookings.forEach(function (b) {
      if (!isBooked(b) || String(b.date_out).slice(0, 7) !== m) return;
      var p = payOf(b);
      count++; bill += p.due; got += p.got; bal += p.balance;
      if (!p.total) unset++;
    });
    $('#mCount').textContent = nf(count);
    $('#mBill').textContent = money(bill);
    $('#mGot').textContent = money(got);
    $('#mBal').textContent = money(bal);
    $('#mNote').textContent = unset ? nf(unset) + ' booking(s) in this month have no total bill yet, so the amounts above are incomplete.' : '';
  }
  $('#month').addEventListener('change', renderMonth);

  /* ===== 4. Who still has to pay (all months) ===== */
  function renderDues() {
    var list = state.bookings.filter(function (b) { return isBooked(b) && payOf(b).balance > 0; })
      .sort(function (a, b) { return payOf(b).balance - payOf(a).balance; });
    var unset = state.bookings.filter(function (b) { return isBooked(b) && !payOf(b).total; }).length;
    $('#dueNote').textContent = unset ? nf(unset) + ' booking(s) have no total bill yet. Open Bookings and select "Payment" to set it.' : '';
    if (!list.length) { $('#dues').innerHTML = '<div class="empty">No pending payments.</div>'; return; }
    var total = 0;
    var rows = list.map(function (b) {
      var p = payOf(b);
      total += p.balance;
      return '<div class="rrow" role="button" tabindex="0" data-id="' + esc(b.id) + '"><div><b>' + esc(b.customer_name) + '</b><small>' + esc(b.phone || '') + '</small></div>' +
        '<div>Items out ' + esc(fmt(b.date_out)) + '<small>Bill ' + esc(money(p.due)) + ' \u00b7 Received ' + esc(money(p.got)) + '</small></div>' +
        '<div class="end late">' + esc(money(p.balance)) + '</div></div>';
    }).join('');
    $('#dues').innerHTML = '<div class="sumline">Total to collect: ' + esc(money(total)) + '</div>' + rows;
  }
})();