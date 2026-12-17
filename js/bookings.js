(function () {
  'use strict';

  /* ===== Supabase settings (same values as login.js and dashboard.js) ===== */
  var SUPABASE_URL = 'https://jzzxahizwbmscfuansmx.supabase.co';
  var SUPABASE_ANON_KEY = 'sb_publishable_AV9NyaU_5l7YSdBlig_QDQ_nYTTmNkS';
  var LOGIN_PAGE = 'login.html';

  // Bookings in these statuses hold stock for their dates
  var ACTIVE = ['confirmed', 'delivered'];
  var LABEL = { pending: 'Pending', confirmed: 'Confirmed', delivered: 'Delivered', returned: 'Returned', cancelled: 'Cancelled' };

  var PAY_LABEL = { pending: 'Pending', advance: 'Advance', clear: 'Payment clear' };

  var $ = function (s) { return document.querySelector(s); };

  if (!window.supabase) {
    $('#splash').textContent = 'Could not load the Supabase library. Check your internet connection.';
    return;
  }
  var db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  var state = { items: [], bookings: [], role: null, editId: null, retId: null, lines: [], confirmFn: null, view: 'all' };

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
  function itemById(id) { return state.items.filter(function (i) { return i.id === id; })[0]; }
  function bookingById(id) { return state.bookings.filter(function (b) { return b.id === id; })[0]; }
  function itemName(id) { var i = itemById(id); return i ? i.name : 'Unknown item'; }
  function must(res) { if (res && res.error) throw res.error; return res; }

  var toastTimer;
  function toast(msg, isErr) {
    var t = $('#toast');
    t.textContent = msg;
    t.className = 'toast show' + (isErr ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = 'toast'; }, 3800);
  }
  function errText(err) {
    var m = (err && err.message || '').toLowerCase();
    if (/advance_amount|damage_charge|paid_full_amount/.test(m)) return 'The database is not updated yet. Run payments.sql in Supabase.';
    if (m.indexOf('row-level security') !== -1 || m.indexOf('permission') !== -1) return 'You do not have permission to do this.';
    if (m.indexOf('failed to fetch') !== -1) return 'Network error. Please try again.';
    return 'Something went wrong. Please try again.';
  }

  /* ===== Payments ===== */
  // paid_full_amount is what had been received when the owner marked "Payment clear".
  // If a damage charge is added later, the difference shows up as a balance again.
  function calcPay(total, damage, advance, paidFull) {
    var due = total + damage, got = Math.max(advance, paidFull);
    var status = got <= 0 ? 'pending' : (total > 0 && got >= due) ? 'clear' : 'advance';
    return { due: due, got: got, balance: Math.max(0, due - got), status: status };
  }
  function payOf(b) {
    return calcPay(Number(b.total_amount || 0), Number(b.damage_charge || 0),
      Number(b.advance_amount || 0), Number(b.paid_full_amount || 0));
  }
  function amountIn(sel) {
    var v = $(sel).value.trim();
    return v === '' ? 0 : Math.round(Number(v));
  }
  function badAmount(n) { return !isFinite(n) || n < 0; }

  /* ===== Availability (date based) ===== */
  // A delivered booking that is past its return date still holds the items until it is returned
  function endOf(b) {
    var t = todayStr();
    return (b.status === 'delivered' && b.date_return < t) ? t : b.date_return;
  }
  function reservedQty(itemId, out, ret, excludeId) {
    var sum = 0;
    state.bookings.forEach(function (b) {
      if (b.id === excludeId || ACTIVE.indexOf(b.status) === -1) return;
      if (b.date_out <= ret && endOf(b) >= out) {
        (b.booking_items || []).forEach(function (l) { if (l.item_id === itemId) sum += l.qty; });
      }
    });
    return sum;
  }
  function availableFor(itemId, out, ret, excludeId) {
    var it = itemById(itemId);
    return it ? it.total_qty - reservedQty(itemId, out, ret, excludeId) : 0;
  }

  /* ===== Access check ===== */
  db.auth.onAuthStateChange(function (ev) { if (ev === 'SIGNED_OUT') window.location.replace(LOGIN_PAGE); });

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
      state.role = r.data.role;
      if (state.role !== 'owner') document.body.classList.add('is-staff');
      $('#splash').hidden = true;
      $('#app').hidden = false;
      loadAll();
    });
  });

  $('#logoutBtn').addEventListener('click', function () { db.auth.signOut(); });

  /* ===== Load ===== */
  function loadAll() {
    return Promise.all([
      db.from('items').select('id, name, total_qty').order('name', { ascending: true }),
      db.from('bookings').select('*, booking_items(id, item_id, qty, returned_qty, damaged_qty)')
        .order('date_out', { ascending: false }).order('created_at', { ascending: false })
    ]).then(function (res) {
      if (res[0].error || res[1].error) { toast('Unable to load bookings. Please check your connection.', true); return; }
      state.items = res[0].data || [];
      state.bookings = res[1].data || [];
      render();
    });
  }

  /* ===== Render ===== */
  function itemsSummary(b) {
    var ls = (b.booking_items || []).map(function (l) { return itemName(l.item_id) + ' \u00d7 ' + nf(l.qty); });
    if (!ls.length) return { short: '-', full: '' };
    var short = ls.slice(0, 3).join(', ') + (ls.length > 3 ? ' +' + (ls.length - 3) + ' more' : '');
    return { short: short, full: ls.join(', ') };
  }

  function isRequest(b) { return b.status === 'pending' && b.source === 'website'; }
  function refOf(b) { return 'SD-' + String(b.id).slice(0, 8).toUpperCase(); }

  function actionButtons(b) {
    var h = '';
    function btn(act, label, cls) {
      h += '<button class="mini' + (cls ? ' ' + cls : '') + '" data-act="' + act + '" data-id="' + esc(b.id) + '">' + label + '</button>';
    }
    if (b.status === 'pending') btn('confirm', 'Confirm', 'pri');
    if (b.status === 'confirmed') btn('deliver', 'Mark delivered', 'pri');
    if (b.status === 'delivered') btn('return', 'Record return', 'pri');
    if (['pending', 'confirmed', 'delivered'].indexOf(b.status) !== -1) btn('edit', 'Edit');
    if (b.status === 'pending' || b.status === 'confirmed') btn('cancel', 'Cancel booking', 'del');
    if (state.role === 'owner' && (b.status !== 'cancelled' || payOf(b).got > 0)) btn('pay', 'Payment');
    if (state.role === 'owner' && b.status !== 'cancelled' && Number(b.total_amount) > 0 && payOf(b).balance > 0) {
      btn('clearpay', 'Mark payment clear', b.status === 'returned' ? 'pri' : '');
    }
    if (state.role === 'owner' && (b.status === 'returned' || b.status === 'cancelled')) btn('delete', 'Delete', 'del');
    return h;
  }

  function payCell(b) {
    var p = payOf(b);
    if (b.status === 'cancelled') return p.got ? '<small>Received ' + esc(money(p.got)) + '</small>' : '-';
    var note = p.status === 'clear' ? '' : !Number(b.total_amount) ? 'Bill not set' : 'Balance ' + money(p.balance);
    return '<div class="pay"><b>' + esc(money(p.due)) + '</b><span class="chip pay-' + p.status + '">' +
      PAY_LABEL[p.status] + '</span>' + (note ? '<small>' + esc(note) + '</small>' : '') + '</div>';
  }

  function render() {
    var t = todayStr(), deliver = 0, due = 0, out = 0, pend = 0;
    state.bookings.forEach(function (b) {
      if (b.status === 'confirmed' && b.date_out === t) deliver++;
      if (b.status === 'delivered') { out++; if (b.date_return <= t) due++; }
      if (b.status === 'pending') pend++;
    });
    $('#tDeliver').textContent = nf(deliver);
    $('#tDue').textContent = nf(due);
    $('#tOut').textContent = nf(out);
    $('#tPending').textContent = nf(pend);
    var reqCount = state.bookings.filter(isRequest).length;
    $('#reqBadge').textContent = nf(reqCount);
    $('#reqBadge').classList.toggle('hot', reqCount > 0);

    var q = $('#search').value.trim().toLowerCase();
    var qDigits = q.replace(/\D/g, '');
    var df = $('#dateFilter').value, st = $('#statusFilter').value, pf = $('#payFilter').value;

    var list = state.bookings.filter(function (b) {
      if (state.view === 'requests' && !isRequest(b)) return false;
      if (st && b.status !== st) return false;
      if (pf && (b.status === 'cancelled' || payOf(b).status !== pf)) return false;
      if (df && !(b.date_out <= df && b.date_return >= df)) return false;
      if (q) {
        var hay = [b.customer_name, b.event_place, b.address, b.carried_by_name, refOf(b)].join(' ').toLowerCase();
        var phoneHay = ((b.phone || '') + (b.carried_by_phone || '')).replace(/\D/g, '');
        if (hay.indexOf(q) === -1 && !(qDigits.length >= 3 && phoneHay.indexOf(qDigits) !== -1)) return false;
      }
      return true;
    });

    $('#rows').innerHTML = list.map(function (b) {
      var s = itemsSummary(b);
      var overdue = b.status === 'delivered' && b.date_return < t;
      return '<tr data-row="' + esc(b.id) + '">' +
        '<td class="c-item"><div class="cust"><button type="button" class="name">' + esc(b.customer_name) + '</button><small>' + esc(b.phone || '') +
          (b.event_place ? ' \u00b7 ' + esc(b.event_place) : '') + '</small>' +
          '<small>' + esc(refOf(b)) + (b.source === 'website' ? ' \u00b7 Website request' : '') + '</small></div></td>' +
        '<td class="c-cat"><div class="dates">' + esc(fmt(b.date_out)) + ' \u2192 ' + esc(fmt(b.date_return)) + '</div></td>' +
        '<td class="c-cat"><div class="items-sum" title="' + esc(s.full) + '">' + esc(s.short) + '</div></td>' +
        '<td class="num owner-only" data-l="Payment">' + payCell(b) + '</td>' +
        '<td class="c-state"><span class="chip ' + esc(b.status) + '">' + esc(LABEL[b.status] || b.status) + '</span>' +
          (overdue ? '<span class="chip overdue">Overdue</span>' : '') + '</td>' +
        '<td class="act">' + actionButtons(b) + '</td>' +
        '</tr>';
    }).join('');

    var empty = $('#empty');
    if (!list.length) {
      empty.hidden = false;
      empty.textContent = state.view === 'requests'
        ? 'No new website requests right now.'
        : state.bookings.length
          ? 'No bookings match your search.'
          : 'No bookings yet. Select "New booking" to record the first one.';
    } else { empty.hidden = true; }
  }

  ['input', 'change'].forEach(function (ev) {
    $('#search').addEventListener(ev, render);
    $('#dateFilter').addEventListener(ev, render);
    $('#statusFilter').addEventListener(ev, render);
    $('#payFilter').addEventListener(ev, render);
  });

  Array.prototype.forEach.call(document.querySelectorAll('.seg button'), function (btn) {
    btn.addEventListener('click', function () {
      state.view = btn.getAttribute('data-view');
      Array.prototype.forEach.call(document.querySelectorAll('.seg button'), function (x) { x.classList.toggle('on', x === btn); });
      render();
    });
  });

  $('#rows').addEventListener('click', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el) {
      var tr = e.target.closest('tr[data-row]');
      // do not open the popup while the user is selecting text to copy
      if (tr && !String(window.getSelection())) openDetails(tr.getAttribute('data-row'));
      return;
    }
    var b = bookingById(el.getAttribute('data-id'));
    if (!b) return;
    var act = el.getAttribute('data-act');
    if (act === 'edit') openForm(b.id);
    else if (act === 'confirm') confirmBooking(b);
    else if (act === 'deliver') setStatus(b.id, 'delivered', 'Marked as delivered.');
    else if (act === 'return') openReturn(b.id);
    else if (act === 'pay') openPay(b.id);
    else if (act === 'clearpay') {
      var p = payOf(b);
      askConfirm('Mark payment clear?', 'Confirm that the remaining ' + money(p.balance) + ' has been received from ' + b.customer_name + '.', 'Yes, received',
        function () {
          return db.from('bookings').update({ paid_full_amount: p.due }).eq('id', b.id).then(function (r) {
            if (r.error) { toast(errText(r.error), true); return; }
            toast('Payment clear.'); return loadAll();
          });
        });
    }
    else if (act === 'cancel') {
      askConfirm('Cancel this booking?', 'The booking for ' + b.customer_name + ' will be cancelled and its items released.', 'Cancel booking',
        function () { return setStatus(b.id, 'cancelled', 'Booking cancelled.'); });
    } else if (act === 'delete') {
      if (state.role !== 'owner') return toast('Only the owner can delete bookings.', true);
      askConfirm('Delete booking?', 'The booking for ' + b.customer_name + ' will be permanently removed.', 'Delete',
        function () {
          return db.from('bookings').delete().eq('id', b.id).then(function (r) {
            if (r.error) { toast(errText(r.error), true); return; }
            toast('Booking deleted.'); return loadAll();
          });
        });
    }
  });

  /* ===== Booking details popup ===== */
  var infoDlg = $('#infoDialog');
  function openDetails(id) {
    var b = bookingById(id);
    if (!b) return;
    infoId = id;
    receiptAlert('');
    $('#rcNote').value = '';
    $('#receiptBox').hidden = state.role !== 'owner' || b.status === 'cancelled';
    function list(rows) {
      return '<dl class="info">' + rows.map(function (r) {
        return '<div><dt>' + r[0] + '</dt><dd>' + esc(r[1] || '-') + '</dd></div>';
      }).join('') + '</dl>';
    }
    var returned = b.status === 'returned';
    var items = (b.booking_items || []).map(function (l) {
      var extra = returned ? ' (returned ' + nf(l.returned_qty) + ', damaged or lost ' + nf(l.damaged_qty) + ')' : '';
      return [esc(itemName(l.item_id)), nf(l.qty) + extra];
    });
    var h = '<h3 class="sec">Customer</h3>' + list([
        ['Name', b.customer_name], ['Phone', b.phone], ['Address', b.address], ['Event place', b.event_place]
      ]) +
      '<h3 class="sec">Booking</h3>' + list([
        ['Booking status', LABEL[b.status] || b.status],
        ['Booked from', b.source === 'website' ? 'Website request' : 'Added by owner'],
        ['Items go out', fmt(b.date_out)], ['Items come back', fmt(b.date_return)]
      ]) +
      '<h3 class="sec">Items</h3>' + (items.length ? list(items) : '<p>No items.</p>') +
      '<h3 class="sec">Pickup and delivery</h3>' + list([
        ['Taken by', [b.carried_by_name, b.carried_by_phone].filter(Boolean).join(', ')],
        ['Delivered by (our staff)', b.delivered_by_staff]
      ]);
    if (state.role === 'owner') {
      var p = payOf(b);
      h += '<h3 class="sec">Payment</h3>' + list([
        ['Payment status', PAY_LABEL[p.status]],
        ['Total bill', money(b.total_amount)], ['Damage charge', money(b.damage_charge)],
        ['Advance', money(b.advance_amount)], ['Total received', money(p.got)], ['Balance', money(p.balance)]
      ]);
    }
    h += '<h3 class="sec">Notes</h3><p class="notes">' + esc(b.notes || '-') + '</p>';
    $('#infoTitle').textContent = b.customer_name;
    $('#infoRef').textContent = refOf(b);
    $('#infoBody').innerHTML = h;
    infoDlg.showModal();
    infoDlg.scrollTop = 0;
  }
  /* ===== Receipt (print and WhatsApp) ===== */
  var SHOP = {
    name: 'Standard Event Planner',
    phone: '+92 329 3098069',
    address: 'House no 33, Block 9, Mehmoodabad, Karachi 74000, Pakistan'
  };
  var THANKS = 'Thank you for your business.';
  var infoId = null;

  function receiptAlert(msg) { var a = $('#rcAlert'); a.textContent = msg || ''; a.hidden = !msg; }

  function receiptData() {
    var b = bookingById(infoId);
    if (!b || state.role !== 'owner') return null;
    if (!(Number(b.total_amount) > 0)) {
      receiptAlert('Set the total bill first. Close this window and select "Payment".');
      return null;
    }
    receiptAlert('');
    var p = payOf(b);
    var money_rows = [['Total bill', money(b.total_amount)]];
    if (Number(b.damage_charge) > 0) money_rows.push(['Damage charge', money(b.damage_charge)]);
    money_rows.push(['Received', money(p.got)], ['Balance', money(p.balance)], ['Payment status', PAY_LABEL[p.status]]);
    return {
      b: b,
      info: [['Receipt no.', refOf(b)], ['Date', fmt(todayStr())], ['Customer', b.customer_name], ['Phone', b.phone || '-'],
        ['Event place', b.event_place || '-'], ['Items go out', fmt(b.date_out)], ['Items come back', fmt(b.date_return)]],
      items: (b.booking_items || []).map(function (l) { return [itemName(l.item_id), nf(l.qty)]; }),
      money: money_rows,
      note: $('#rcNote').value.trim()
    };
  }

  $('#rcPrint').addEventListener('click', function () {
    var d = receiptData();
    if (!d) return;
    function rows(list) {
      return list.map(function (r) { return '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td></tr>'; }).join('');
    }
    $('#receipt').innerHTML =
      '<h1>' + esc(SHOP.name) + '</h1><p>' + esc(SHOP.address) + '<br>Phone and WhatsApp: ' + esc(SHOP.phone) + '</p>' +
      '<table>' + rows(d.info) + '</table>' +
      '<h2>Items</h2><table>' + rows([['Item', 'Quantity']].concat(d.items)) + '</table>' +
      '<h2>Payment</h2><table>' + rows(d.money) + '</table>' +
      '<p class="thanks">' + esc(THANKS) + '</p>' +
      (d.note ? '<p class="rc-note">' + esc(d.note) + '</p>' : '<div class="write"><i></i><i></i><i></i></div>');
    window.print();
  });

  $('#rcPdf').addEventListener('click', function () {
    var d = receiptData();
    if (!d) return;
    if (!window.jspdf) return receiptAlert('PDF tool did not load. Check your internet connection, or use "Print receipt" and choose "Save as PDF".');
    // the built-in PDF font cannot draw Urdu script or emoji
    var all = JSON.stringify([d.info, d.items, d.note]);
    if (/[^\x00-\xFF]/.test(all)) return receiptAlert('This receipt has Urdu or special characters. Use "Print receipt" and choose "Save as PDF".');

    var pdf = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' });
    var L = 20, R = 190, y = 22;
    function space(h) { if (y + h > 282) { pdf.addPage(); y = 22; } }
    function text(t, size, bold, align) {
      pdf.setFont('helvetica', bold ? 'bold' : 'normal'); pdf.setFontSize(size);
      pdf.splitTextToSize(String(t), R - L).forEach(function (line) {
        space(size * 0.5);
        pdf.text(line, align === 'center' ? 105 : L, y, { align: align || 'left' });
        y += size * 0.5;
      });
    }
    function table(rows) {
      rows.forEach(function (r) {
        pdf.setFontSize(11);
        pdf.setFont('helvetica', 'normal');
        var left = pdf.splitTextToSize(String(r[0]), 80);
        pdf.setFont('helvetica', 'bold');
        var right = pdf.splitTextToSize(String(r[1]), 85);
        var h = Math.max(left.length, right.length) * 5 + 3;
        space(h);
        pdf.text(right, R, y, { align: 'right' });
        pdf.setFont('helvetica', 'normal');
        pdf.text(left, L, y);
        y += h;
        pdf.setDrawColor(200);
        pdf.line(L, y - 5, R, y - 5);
      });
    }
    function heading(t) { space(20); y += 4; text(t, 13, true); y += 2; }

    text(SHOP.name, 18, true);
    text(SHOP.address, 10);
    text('Phone and WhatsApp: ' + SHOP.phone, 10);
    y += 6;
    table(d.info);
    heading('Items');
    table([['Item', 'Quantity']].concat(d.items));
    heading('Payment');
    table(d.money);
    y += 8;
    text(THANKS, 12, true, 'center');
    y += 4;
    if (d.note) text(d.note, 11);
    else for (var i = 0; i < 3; i++) { space(10); y += 10; pdf.setDrawColor(150); pdf.line(L, y, R, y); }
    pdf.save('Receipt-' + refOf(d.b) + '.pdf');
  });

  // 03XXXXXXXXX -> 923XXXXXXXXX (WhatsApp needs the country code)
  function waNumber(phone) {
    var d = String(phone || '').replace(/\D/g, '').replace(/^00/, '');
    if (d.charAt(0) === '0') d = '92' + d.slice(1);
    else if (d.length === 10 && d.charAt(0) === '3') d = '92' + d;
    return d.length >= 11 ? d : '';
  }

  $('#rcWa').addEventListener('click', function () {
    var d = receiptData();
    if (!d) return;
    var to = waNumber(d.b.phone);
    if (!to) return receiptAlert('This phone number is not complete. Correct it with "Edit" first.');
    function lines(list) { return list.map(function (r) { return r[0] + ': ' + r[1]; }); }
    var text = ['*' + SHOP.name + '*', SHOP.address, SHOP.phone, '']
      .concat(lines(d.info), ['', '*Items*'], lines(d.items), ['', '*Payment*'], lines(d.money), ['', THANKS]);
    if (d.note) text.push(d.note);
    window.open('https://wa.me/' + to + '?text=' + encodeURIComponent(text.join('\n')), '_blank', 'noopener');
  });

  $('#infoClose').addEventListener('click', function () { infoDlg.close(); });
  infoDlg.addEventListener('click', function (e) { if (e.target === infoDlg) infoDlg.close(); });

  /* ===== Status changes ===== */
  function setStatus(id, status, okMsg) {
    return db.from('bookings').update({ status: status }).eq('id', id).then(function (r) {
      if (r.error) { toast(errText(r.error), true); return; }
      toast(okMsg);
      return loadAll();
    });
  }

  // A pending booking does not reserve stock, so check availability before confirming
  function confirmBooking(b) {
    var short = (b.booking_items || []).filter(function (l) {
      return l.qty > availableFor(l.item_id, b.date_out, b.date_return, b.id);
    }).map(function (l) { return itemName(l.item_id); });
    if (short.length) {
      return toast('Not enough stock on these dates for: ' + short.join(', ') + '. Edit the quantities first.', true);
    }
    setStatus(b.id, 'confirmed', 'Booking confirmed.');
  }

  /* ===== Confirm dialog ===== */
  var cfDlg = $('#confirmDialog');
  function askConfirm(title, text, label, fn) {
    $('#cfTitle').textContent = title;
    $('#cfText').textContent = text;
    $('#cfYes').textContent = label;
    state.confirmFn = fn;
    cfDlg.showModal();
  }
  $('#cfNo').addEventListener('click', function () { cfDlg.close(); });
  $('#cfYes').addEventListener('click', function () {
    var fn = state.confirmFn, btn = this;
    cfDlg.close();
    if (fn) { btn.disabled = true; Promise.resolve(fn()).then(function () { btn.disabled = false; }); }
  });

  /* ===== New / Edit booking ===== */
  var dlg = $('#bookDialog'), form = $('#bookForm');

  function formAlert(msg) { var a = $('#formAlert'); a.textContent = msg || ''; a.hidden = !msg; }
  function fail(msg, sel) {
    formAlert(msg);
    if (sel) { var el = $(sel); if (el) { el.classList.add('bad'); el.focus(); } }
    return false;
  }

  function openForm(id) {
    state.editId = id || null;
    var b = id ? bookingById(id) : null;
    formAlert('');
    Array.prototype.forEach.call(form.querySelectorAll('.bad'), function (el) { el.classList.remove('bad'); });

    $('#bkTitle').textContent = b ? 'Edit booking' : 'New booking';
    $('#fName').value = b ? b.customer_name : '';
    $('#fPhone').value = b ? (b.phone || '') : '';
    $('#fAddress').value = b ? (b.address || '') : '';
    $('#fPlace').value = b ? (b.event_place || '') : '';
    $('#fOut').value = b ? b.date_out : todayStr();
    $('#fRet').value = b ? b.date_return : '';
    $('#fCarry').value = b ? (b.carried_by_name || '') : '';
    $('#fCarryPhone').value = b ? (b.carried_by_phone || '') : '';
    $('#fStaff').value = b ? (b.delivered_by_staff || '') : '';
    $('#fAmount').value = b ? (b.total_amount || '') : '';
    $('#fNotes').value = b ? (b.notes || '') : '';
    $('#fAdvance').value = b ? (Number(b.advance_amount) || '') : '';
    $('#fStatus').value = 'confirmed';
    $('#statusRow').hidden = !!b;

    state.lines = b && b.booking_items.length
      ? b.booking_items.map(function (l) { return { item_id: l.item_id, qty: l.qty }; })
      : [{ item_id: '', qty: '' }];
    renderLines();
    updateHints();
    dlg.showModal();
    $('#fName').focus();
  }

  function renderLines() {
    var opts = '<option value="">Select item</option>' + state.items.map(function (i) {
      return '<option value="' + esc(i.id) + '">' + esc(i.name) + ' (total ' + nf(i.total_qty) + ')</option>';
    }).join('');
    $('#lines').innerHTML = state.lines.map(function (l, idx) {
      return '<div class="line" data-i="' + idx + '">' +
        '<select aria-label="Item">' + opts + '</select>' +
        '<input type="number" min="1" step="1" inputmode="numeric" placeholder="Qty" aria-label="Quantity" value="' + esc(l.qty || '') + '">' +
        '<span class="hint" aria-live="polite"></span>' +
        '<button type="button" class="mini rm" data-rm="' + idx + '" aria-label="Remove item">&times;</button>' +
        '</div>';
    }).join('');
    Array.prototype.forEach.call($('#lines').children, function (row, idx) {
      row.querySelector('select').value = state.lines[idx].item_id || '';
    });
  }

  function updateHints() {
    var out = $('#fOut').value, ret = $('#fRet').value;
    var valid = out && ret && ret >= out;
    var rows = $('#lines').children;
    state.lines.forEach(function (l, idx) {
      var h = rows[idx] && rows[idx].querySelector('.hint');
      if (!h) return;
      h.className = 'hint';
      if (!l.item_id) { h.textContent = ''; return; }
      if (!valid) { h.textContent = 'Choose both dates to see availability.'; return; }
      var a = availableFor(l.item_id, out, ret, state.editId);
      var q = parseInt(l.qty, 10) || 0;
      h.textContent = 'Available on these dates: ' + nf(a);
      if (q > a) h.className = 'hint bad';
      else if (q > 0) h.className = 'hint ok';
    });
  }

  function syncLine(row) {
    var idx = +row.getAttribute('data-i');
    state.lines[idx] = { item_id: row.querySelector('select').value, qty: row.querySelector('input').value };
    updateHints();
  }
  $('#lines').addEventListener('input', function (e) { var r = e.target.closest('.line'); if (r) syncLine(r); });
  $('#lines').addEventListener('change', function (e) { var r = e.target.closest('.line'); if (r) syncLine(r); });
  $('#lines').addEventListener('click', function (e) {
    var rm = e.target.closest('[data-rm]');
    if (!rm) return;
    state.lines.splice(+rm.getAttribute('data-rm'), 1);
    if (!state.lines.length) state.lines.push({ item_id: '', qty: '' });
    renderLines(); updateHints();
  });
  $('#addLine').addEventListener('click', function () {
    state.lines.push({ item_id: '', qty: '' });
    renderLines(); updateHints();
  });
  $('#fOut').addEventListener('change', updateHints);
  $('#fRet').addEventListener('change', updateHints);

  $('#addBtn').addEventListener('click', function () { openForm(null); });
  $('#cancelBtn').addEventListener('click', function () { dlg.close(); });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    formAlert('');
    Array.prototype.forEach.call(form.querySelectorAll('.bad'), function (el) { el.classList.remove('bad'); });

    var name = $('#fName').value.trim(), phone = $('#fPhone').value.trim();
    var out = $('#fOut').value, ret = $('#fRet').value;
    var amount = amountIn('#fAmount'), advance = amountIn('#fAdvance');

    if (!name) return fail('Enter the customer name.', '#fName');
    if (phone.replace(/\D/g, '').length < 7) return fail('Enter a valid phone number.', '#fPhone');
    if (!out) return fail('Choose the date the items go out.', '#fOut');
    if (!ret) return fail('Choose the date the items come back.', '#fRet');
    if (ret < out) return fail('The return date cannot be before the date the items go out.', '#fRet');
    if (state.role === 'owner') {
      if (badAmount(amount)) return fail('Total bill must be 0 or more.', '#fAmount');
      if (badAmount(advance)) return fail('Advance must be 0 or more.', '#fAdvance');
      var damage = state.editId ? Number(bookingById(state.editId).damage_charge || 0) : 0;
      if (amount > 0 && advance > amount + damage) return fail('Advance cannot be more than the bill.', '#fAdvance');
    }

    var lines = [], seen = {};
    for (var i = 0; i < state.lines.length; i++) {
      var l = state.lines[i];
      if (!l.item_id && !l.qty) continue;
      if (!l.item_id) return fail('Select an item for every row.');
      var q = parseInt(l.qty, 10);
      if (!(q > 0)) return fail('Enter a quantity greater than 0 for ' + itemName(l.item_id) + '.');
      if (seen[l.item_id]) return fail(itemName(l.item_id) + ' is added twice. Combine it into one row.');
      seen[l.item_id] = 1;
      lines.push({ item_id: l.item_id, qty: q });
    }
    if (!lines.length) return fail('Add at least one item.');

    var existing = state.editId ? bookingById(state.editId) : null;
    var status = existing ? existing.status : $('#fStatus').value;
    if (ACTIVE.indexOf(status) !== -1) {
      for (var k = 0; k < lines.length; k++) {
        var a = availableFor(lines[k].item_id, out, ret, state.editId);
        if (lines[k].qty > a) {
          return fail('Not enough ' + itemName(lines[k].item_id) + ' on these dates. Available: ' + nf(a) + '.');
        }
      }
    }

    var rec = {
      customer_name: name, phone: phone,
      address: $('#fAddress').value.trim() || null,
      event_place: $('#fPlace').value.trim() || null,
      date_out: out, date_return: ret,
      carried_by_name: $('#fCarry').value.trim() || null,
      carried_by_phone: $('#fCarryPhone').value.trim() || null,
      delivered_by_staff: $('#fStaff').value.trim() || null,
      notes: $('#fNotes').value.trim() || null
    };
    if (state.role === 'owner') { rec.total_amount = amount; rec.advance_amount = advance; }

    var btn = $('#saveBtn');
    btn.disabled = true; btn.textContent = 'Saving...';

    var p;
    if (!existing) {
      rec.status = status; rec.source = 'owner';
      p = db.from('bookings').insert(rec).select('id').single().then(function (r) {
        must(r);
        var id = r.data.id;
        return db.from('booking_items').insert(lines.map(function (l) {
          return { booking_id: id, item_id: l.item_id, qty: l.qty };
        })).then(function (r2) {
          if (r2.error) {
            // roll back the empty booking
            return db.from('bookings').delete().eq('id', id).then(function () { throw r2.error; });
          }
        });
      });
    } else {
      var oldIds = (existing.booking_items || []).map(function (l) { return l.id; });
      p = db.from('bookings').update(rec).eq('id', existing.id).then(function (r) {
        must(r);
        return db.from('booking_items').insert(lines.map(function (l) {
          return { booking_id: existing.id, item_id: l.item_id, qty: l.qty };
        }));
      }).then(function (r) {
        must(r);
        if (!oldIds.length) return;
        return db.from('booking_items').delete().in('id', oldIds).then(must);
      });
    }

    p.then(function () {
      var wasEdit = !!existing;
      dlg.close();
      toast(wasEdit ? 'Booking updated.' : 'Booking saved.');
      return loadAll();
    }).catch(function (err) {
      formAlert(errText(err));
    }).then(function () {
      btn.disabled = false; btn.textContent = 'Save booking';
    });
  });

  /* ===== Record return ===== */
  var retDlg = $('#retDialog');
  function retAlert(msg) { var a = $('#retAlert'); a.textContent = msg || ''; a.hidden = !msg; }

  function openReturn(id) {
    var b = bookingById(id);
    if (!b) return;
    state.retId = id;
    retAlert('');
    $('#retInfo').textContent = b.customer_name + ' \u00b7 items went out on ' + fmt(b.date_out) + ', due back ' + fmt(b.date_return) + '.';
    $('#retRows').innerHTML = (b.booking_items || []).map(function (l) {
      return '<div class="rrow" data-id="' + esc(l.id) + '" data-item="' + esc(l.item_id) + '" data-qty="' + l.qty + '">' +
        '<b>' + esc(itemName(l.item_id)) + '</b>' +
        '<span>Given: ' + nf(l.qty) + '</span>' +
        '<label>Returned OK<input type="number" min="0" max="' + l.qty + '" step="1" inputmode="numeric" value="' + l.qty + '" data-f="ok"></label>' +
        '<label>Damaged or lost<input type="number" min="0" max="' + l.qty + '" step="1" inputmode="numeric" value="0" data-f="bad"></label>' +
        '</div>';
    }).join('');
    $('#retDamage').value = Number(b.damage_charge) || '';
    retDlg.showModal();
  }
  $('#retCancel').addEventListener('click', function () { retDlg.close(); });

  // keep "returned" and "damaged" adding up to the quantity given
  $('#retRows').addEventListener('input', function (e) {
    var inp = e.target, row = inp.closest('.rrow');
    if (!row || inp.tagName !== 'INPUT') return;
    var qty = +row.getAttribute('data-qty');
    var v = Math.max(0, Math.min(qty, parseInt(inp.value, 10) || 0));
    var other = row.querySelector('[data-f="' + (inp.getAttribute('data-f') === 'ok' ? 'bad' : 'ok') + '"]');
    other.value = qty - v;
  });

  $('#retForm').addEventListener('submit', function (e) {
    e.preventDefault();
    retAlert('');
    var b = bookingById(state.retId);
    if (!b) return;
    var rows = [], dmgByItem = {};
    var nodes = $('#retRows').children;
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i], qty = +n.getAttribute('data-qty');
      var ok = parseInt(n.querySelector('[data-f="ok"]').value, 10);
      var bad = parseInt(n.querySelector('[data-f="bad"]').value, 10);
      if (isNaN(ok) || isNaN(bad) || ok < 0 || bad < 0 || ok + bad !== qty) {
        return retAlert('For each item, returned and damaged quantities must add up to the quantity given.');
      }
      rows.push({ id: n.getAttribute('data-id'), ok: ok, bad: bad });
      var itemId = n.getAttribute('data-item');
      dmgByItem[itemId] = (dmgByItem[itemId] || 0) + bad;
    }

    var done = { status: 'returned' };
    if (state.role === 'owner') {
      var charge = amountIn('#retDamage');
      if (badAmount(charge)) return retAlert('Damage charge must be 0 or more.');
      done.damage_charge = charge;
    }

    var btn = $('#retSave');
    btn.disabled = true; btn.textContent = 'Saving...';

    // Save the charge first, so a database problem stops before stock is changed
    var chain = done.damage_charge === undefined ? Promise.resolve()
      : db.from('bookings').update({ damage_charge: done.damage_charge }).eq('id', b.id).then(must);
    rows.forEach(function (r) {
      chain = chain.then(function () {
        return db.from('booking_items').update({ returned_qty: r.ok, damaged_qty: r.bad }).eq('id', r.id).then(must);
      });
    });
    Object.keys(dmgByItem).forEach(function (itemId) {
      var dmg = dmgByItem[itemId], it = itemById(itemId);
      if (!dmg || !it) return;
      chain = chain.then(function () {
        return db.from('items').update({ total_qty: Math.max(0, it.total_qty - dmg) }).eq('id', itemId).then(must);
      });
    });
    chain = chain.then(function () {
      return db.from('bookings').update(done).eq('id', b.id).then(must);
    });

    chain.then(function () {
      retDlg.close();
      toast('Return recorded.');
      return loadAll();
    }).catch(function (err) {
      retAlert(errText(err));
    }).then(function () {
      btn.disabled = false; btn.textContent = 'Save return';
    });
  });

  /* ===== Payment (owner) ===== */
  var payDlg = $('#payDialog'), payId = null, paidFull = 0;
  function payAlert(msg) { var a = $('#payAlert'); a.textContent = msg || ''; a.hidden = !msg; }
  function payNow() {
    return calcPay(amountIn('#pTotal') || 0, amountIn('#pDamage') || 0, amountIn('#pAdvance') || 0, paidFull);
  }
  function refreshPay() {
    var p = payNow();
    $('#pStatus').value = p.status;
    $('#pDue').textContent = money(p.due);
    $('#pGot').textContent = money(p.got);
    $('#pBal').textContent = money(p.balance);
  }
  function openPay(id) {
    var b = bookingById(id);
    if (!b || state.role !== 'owner') return;
    payId = id;
    paidFull = Number(b.paid_full_amount || 0);
    payAlert('');
    $('#payInfo').textContent = b.customer_name + ' \u00b7 ' + refOf(b);
    $('#pTotal').value = Number(b.total_amount) || '';
    $('#pAdvance').value = Number(b.advance_amount) || '';
    $('#pDamage').value = Number(b.damage_charge) || '';
    refreshPay();
    payDlg.showModal();
  }
  ['#pTotal', '#pAdvance', '#pDamage'].forEach(function (s) { $(s).addEventListener('input', refreshPay); });
  $('#pStatus').addEventListener('change', function () {
    var v = this.value;
    payAlert('');
    if (v === 'clear') {
      if (!(amountIn('#pTotal') > 0)) { payAlert('Enter the total bill first.'); $('#pTotal').focus(); return refreshPay(); }
      paidFull = payNow().due;
    } else {
      paidFull = 0;
      if (v === 'pending') $('#pAdvance').value = '';
    }
    refreshPay();
    if (v === 'advance' && !(amountIn('#pAdvance') > 0)) { payAlert('Enter the advance amount agreed with the customer.'); $('#pAdvance').focus(); }
  });
  $('#payCancel').addEventListener('click', function () { payDlg.close(); });
  $('#payForm').addEventListener('submit', function (e) {
    e.preventDefault();
    payAlert('');
    var total = amountIn('#pTotal'), advance = amountIn('#pAdvance'), damage = amountIn('#pDamage');
    if (badAmount(total) || badAmount(advance) || badAmount(damage)) return payAlert('Amounts must be 0 or more.');
    if (total > 0 && advance > total + damage) return payAlert('Advance cannot be more than the bill.');
    var btn = $('#paySave');
    btn.disabled = true; btn.textContent = 'Saving...';
    db.from('bookings').update({
      total_amount: total, advance_amount: advance, damage_charge: damage, paid_full_amount: paidFull
    }).eq('id', payId).then(function (r) {
      must(r);
      payDlg.close();
      toast('Payment saved.');
      return loadAll();
    }).catch(function (err) {
      payAlert(errText(err));
    }).then(function () {
      btn.disabled = false; btn.textContent = 'Save payment';
    });
  });
})();