(function () {
  'use strict';

  /* ===== 1. SUPABASE SETTINGS (use the same values as in login.js) ===== */
  var SUPABASE_URL = 'https://jzzxahizwbmscfuansmx.supabase.co';
  var SUPABASE_ANON_KEY = 'sb_publishable_AV9NyaU_5l7YSdBlig_QDQ_nYTTmNkS';
  var LOGIN_PAGE = 'login.html';
  var BUCKET = 'item-images';
  var MAX_IMAGE_MB = 3;

  var $ = function (s) { return document.querySelector(s); };

  if (SUPABASE_URL.indexOf('YOUR-PROJECT') !== -1 || !window.supabase) {
    $('#splash').textContent = 'Supabase is not configured. Add SUPABASE_URL and SUPABASE_ANON_KEY in dashboard.js.';
    return;
  }
  var db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

  /* ===== state ===== */
  var state = { items: [], rented: {}, role: null, editId: null, delItem: null, imageUrl: '' };

  /* ===== helpers ===== */
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var toastTimer;
  function toast(msg, isErr) {
    var t = $('#toast');
    t.textContent = msg;
    t.className = 'toast show' + (isErr ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = 'toast'; }, 3200);
  }
  function avail(it) { return it.total_qty - (state.rented[it.id] || 0); }
  function stateOf(it) {
    var a = avail(it);
    if (a <= 0) return 'out';
    if (it.low_stock_limit > 0 && a <= it.low_stock_limit) return 'low';
    return 'ok';
  }
  function nf(n) { return Number(n).toLocaleString('en-US'); }

  /* ===== 2. Login check + role ===== */
  db.auth.onAuthStateChange(function (ev) {
    if (ev === 'SIGNED_OUT') window.location.replace(LOGIN_PAGE);
  });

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
      $('#splash').hidden = true;
      $('#app').hidden = false;
      loadAll();
    });
  });

  $('#logoutBtn').addEventListener('click', function () { db.auth.signOut(); });

  /* ===== 3. Data load ===== */
  function loadAll() {
    return Promise.all([
      db.from('items').select('*').order('name', { ascending: true }),
      db.from('booking_items').select('item_id, qty, bookings!inner(status)').eq('bookings.status', 'delivered')
    ]).then(function (res) {
      if (res[0].error) { toast('Unable to load inventory. Please check your connection.', true); return; }
      state.items = res[0].data || [];

      state.rented = {};
      if (res[1].error) {
        console.warn('Could not load rented quantities:', res[1].error.message);
      } else {
        (res[1].data || []).forEach(function (r) {
          state.rented[r.item_id] = (state.rented[r.item_id] || 0) + r.qty;
        });
      }
      fillCategories();
      render();
    });
  }

  function categories() {
    var seen = {}, out = [];
    state.items.forEach(function (i) {
      var c = (i.category || '').trim();
      if (c && !seen[c.toLowerCase()]) { seen[c.toLowerCase()] = 1; out.push(c); }
    });
    return out.sort();
  }
  function fillCategories() {
    var cats = categories(), cur = $('#catFilter').value;
    $('#catFilter').innerHTML = '<option value="">All categories</option>' +
      cats.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
    $('#catFilter').value = cats.indexOf(cur) !== -1 ? cur : '';
    var defaults = ['Chairs', 'Tables', 'Tents', 'Plates', 'Jugs', 'Glasses', 'Spoons'];
    var all = cats.slice();
    defaults.forEach(function (d) {
      if (!all.some(function (c) { return c.toLowerCase() === d.toLowerCase(); })) all.push(d);
    });
    $('#catList').innerHTML = all.map(function (c) { return '<option value="' + esc(c) + '">'; }).join('');
  }

  /* ===== 4. Render ===== */
  function render() {
    var q = $('#search').value.trim().toLowerCase();
    var cat = $('#catFilter').value, st = $('#statusFilter').value;

    // tiles and alert use the full list, not the filtered one
    var total = 0, rented = 0, low = [], out = [];
    state.items.forEach(function (i) {
      total += i.total_qty;
      rented += state.rented[i.id] || 0;
      var s = stateOf(i);
      if (s === 'low') low.push(i); else if (s === 'out') out.push(i);
    });
    $('#tItems').textContent = nf(state.items.length);
    $('#tTotal').textContent = nf(total);
    $('#tRented').textContent = nf(rented);
    $('#tLow').textContent = nf(low.length + out.length);

    var box = $('#lowAlert');
    if (low.length + out.length) {
      var names = low.concat(out).slice(0, 4).map(function (i) { return esc(i.name); }).join(', ');
      var more = low.length + out.length > 4 ? ' and ' + (low.length + out.length - 4) + ' more' : '';
      box.innerHTML = '<b>Low or out of stock:</b> ' + names + more + '.';
      box.hidden = false;
    } else { box.hidden = true; }

    var list = state.items.filter(function (i) {
      if (q && i.name.toLowerCase().indexOf(q) === -1) return false;
      if (cat && (i.category || '') !== cat) return false;
      var s = stateOf(i);
      if (st === 'low' && s !== 'low') return false;
      if (st === 'out' && s !== 'out') return false;
      return true;
    });

    var canDelete = state.role === 'owner';
    $('#rows').innerHTML = list.map(function (i) {
      var a = avail(i), r = state.rented[i.id] || 0, s = stateOf(i);
      var pct = i.total_qty > 0 ? Math.max(0, Math.min(100, Math.round(a / i.total_qty * 100))) : 0;
      var label = s === 'out' ? 'Out of stock' : s === 'low' ? 'Low stock' : 'In stock';
      var img = i.image
        ? '<img class="thumb" src="' + esc(i.image) + '" alt="" loading="lazy">'
        : '<span class="thumb ph" aria-hidden="true">' + esc(i.name.charAt(0).toUpperCase()) + '</span>';
      return '<tr>' +
        '<td class="c-item"><div class="item">' + img + '<span>' + esc(i.name) + '</span></div></td>' +
        '<td class="c-cat">' + esc(i.category || '-') + '</td>' +
        '<td class="num" data-l="Total">' + nf(i.total_qty) + '</td>' +
        '<td class="num" data-l="Rented out">' + nf(r) + '</td>' +
        '<td class="num" data-l="Available"><span class="left">' + nf(a) + '</span><div class="bar-mini"><i style="width:' + pct + '%"></i></div></td>' +
        '<td class="c-state"><span class="chip ' + s + '">' + label + '</span></td>' +
        '<td class="act"><button class="mini" data-edit="' + esc(i.id) + '">Edit</button>' +
        (canDelete ? '<button class="mini del" data-del="' + esc(i.id) + '">Delete</button>' : '') + '</td>' +
        '</tr>';
    }).join('');

    var empty = $('#empty');
    if (!list.length) {
      empty.hidden = false;
      empty.textContent = state.items.length
        ? 'No items match your search.'
        : 'No items yet. Select "Add item" to create the first one.';
    } else { empty.hidden = true; }
  }

  ['input', 'change'].forEach(function (ev) {
    $('#search').addEventListener(ev, render);
    $('#catFilter').addEventListener(ev, render);
    $('#statusFilter').addEventListener(ev, render);
  });

  $('#rows').addEventListener('click', function (e) {
    var ed = e.target.closest('[data-edit]'), de = e.target.closest('[data-del]');
    if (ed) openForm(ed.getAttribute('data-edit'));
    if (de) openDelete(de.getAttribute('data-del'));
  });

  /* ===== 5. Add / Edit ===== */
  var dlg = $('#itemDialog'), form = $('#itemForm');

  function formAlert(msg) {
    var a = $('#formAlert');
    a.textContent = msg || '';
    a.hidden = !msg;
  }
  function findItem(id) { return state.items.filter(function (i) { return i.id === id; })[0]; }

  function openForm(id) {
    state.editId = id || null;
    var it = id ? findItem(id) : null;
    formAlert('');
    ['#fName', '#fCat', '#fTotal', '#fLow'].forEach(function (s) { $(s).classList.remove('bad'); });
    $('#dlgTitle').textContent = it ? 'Edit item' : 'Add item';
    $('#fName').value = it ? it.name : '';
    $('#fCat').value = it ? (it.category || '') : '';
    $('#fTotal').value = it ? it.total_qty : '';
    $('#fLow').value = it ? it.low_stock_limit : 0;
    $('#fImage').value = '';
    state.imageUrl = it ? (it.image || '') : '';
    var pv = $('#imgPreview');
    pv.hidden = !state.imageUrl;
    if (state.imageUrl) pv.src = state.imageUrl;

    var note = $('#rentedNote'), r = it ? (state.rented[it.id] || 0) : 0;
    note.hidden = !r;
    if (r) note.textContent = nf(r) + ' units are currently rented out, so the total cannot be lower than this.';

    dlg.showModal();
    $('#fName').focus();
  }

  $('#addBtn').addEventListener('click', function () { openForm(null); });
  $('#cancelBtn').addEventListener('click', function () { dlg.close(); });

  $('#fImage').addEventListener('change', function () {
    var f = this.files[0], pv = $('#imgPreview');
    if (!f) { pv.hidden = !state.imageUrl; if (state.imageUrl) pv.src = state.imageUrl; return; }
    if (f.size > MAX_IMAGE_MB * 1024 * 1024) {
      this.value = '';
      return formAlert('Image must be smaller than ' + MAX_IMAGE_MB + ' MB.');
    }
    formAlert('');
    pv.src = URL.createObjectURL(f);
    pv.hidden = false;
  });

  function uploadImage(file) {
    var ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
    var path = Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.' + ext;
    return db.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false })
      .then(function (r) {
        if (r.error) throw r.error;
        return db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
      });
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    formAlert('');
    var name = $('#fName').value.trim();
    var cat = $('#fCat').value.trim();
    var totalRaw = $('#fTotal').value, lowRaw = $('#fLow').value;
    var total = parseInt(totalRaw, 10), low = parseInt(lowRaw || '0', 10);
    var file = $('#fImage').files[0];

    ['#fName', '#fTotal', '#fLow'].forEach(function (s) { $(s).classList.remove('bad'); });
    if (!name) { $('#fName').classList.add('bad'); $('#fName').focus(); return formAlert('Enter the item name.'); }
    if (isNaN(total) || total < 0) { $('#fTotal').classList.add('bad'); $('#fTotal').focus(); return formAlert('Total quantity must be 0 or more.'); }
    if (isNaN(low) || low < 0) { $('#fLow').classList.add('bad'); $('#fLow').focus(); return formAlert('Low stock alert must be 0 or more.'); }

    var rentedNow = state.editId ? (state.rented[state.editId] || 0) : 0;
    if (total < rentedNow) {
      $('#fTotal').classList.add('bad');
      return formAlert(nf(rentedNow) + ' units are currently rented out. Total quantity cannot be lower than this.');
    }
    var dup = state.items.some(function (i) { return i.id !== state.editId && i.name.toLowerCase() === name.toLowerCase(); });
    if (dup) { $('#fName').classList.add('bad'); return formAlert('An item with this name already exists. Edit its quantity instead.'); }

    var btn = $('#saveBtn');
    btn.disabled = true; btn.textContent = 'Saving...';

    var step = file ? uploadImage(file) : Promise.resolve(state.imageUrl || null);
    step.then(function (imageUrl) {
      var payload = { name: name, category: cat || null, total_qty: total, low_stock_limit: low, image: imageUrl || null };
      return state.editId
        ? db.from('items').update(payload).eq('id', state.editId)
        : db.from('items').insert(payload);
    }).then(function (r) {
      if (r.error) throw r.error;
      var wasEdit = !!state.editId;
      dlg.close();
      toast(wasEdit ? 'Item updated.' : 'Item added.');
      return loadAll();
    }).catch(function (err) {
      var m = (err && err.message || '').toLowerCase();
      if (m.indexOf('row-level security') !== -1 || m.indexOf('permission') !== -1) formAlert('You do not have permission to do this.');
      else if (m.indexOf('bucket') !== -1) formAlert('Image upload failed. Check the "item-images" storage bucket in Supabase.');
      else if (m.indexOf('failed to fetch') !== -1) formAlert('Network error. Please try again.');
      else formAlert('Could not save. Please try again.');
    }).then(function () {
      btn.disabled = false; btn.textContent = 'Save';
    });
  });

  /* ===== 6. Delete (owner only) ===== */
  var delDlg = $('#delDialog');
  function openDelete(id) {
    if (state.role !== 'owner') return toast('Only the owner can delete items.', true);
    var it = findItem(id);
    if (!it) return;
    state.delItem = it;
    $('#delText').textContent = '"' + it.name + '" will be permanently removed from the inventory.';
    delDlg.showModal();
  }
  $('#delNo').addEventListener('click', function () { delDlg.close(); });
  $('#delYes').addEventListener('click', function () {
    var it = state.delItem, btn = this;
    if (!it) return;
    btn.disabled = true;
    db.from('items').delete().eq('id', it.id).then(function (r) {
      btn.disabled = false;
      delDlg.close();
      if (r.error) {
        var m = (r.error.message || '').toLowerCase();
        if (m.indexOf('foreign key') !== -1 || r.error.code === '23503') {
          return toast('This item is used in bookings and cannot be deleted. Set its quantity to 0 instead.', true);
        }
        return toast('Could not delete the item.', true);
      }
      toast('Item deleted.');
      loadAll();
    });
  });
})();