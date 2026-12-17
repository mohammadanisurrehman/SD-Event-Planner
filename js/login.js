(function () {
  'use strict';

  /* ===== 1. SUPABASE SETTINGS (paste your project values here) =====
     Supabase Dashboard > Project Settings > API
     - Project URL
     - anon public key (this key is public; security comes from RLS policies) */
  var SUPABASE_URL = 'https://jzzxahizwbmscfuansmx.supabase.co';
  var SUPABASE_ANON_KEY = 'sb_publishable_AV9NyaU_5l7YSdBlig_QDQ_nYTTmNkS';

  // Page opened after a successful sign in (inventory dashboard)
  var DASHBOARD_PAGE = 'dashboard.html';
  // Page opened from the password reset email
  var LOGIN_PAGE_URL = window.location.origin + window.location.pathname;

  var $ = function (s) { return document.querySelector(s); };

  var loginForm = $('#loginForm'), resetForm = $('#resetForm');
  var emailEl = $('#email'), passEl = $('#password'), resetEmailEl = $('#resetEmail');
  var loginBtn = $('#loginBtn'), resetBtn = $('#resetBtn');
  var alertBox = $('#alert'), card = $('.card');
  var title = $('#formTitle'), hint = $('#formHint');

  var configured = SUPABASE_URL.indexOf('YOUR-PROJECT') === -1 && SUPABASE_ANON_KEY.indexOf('YOUR-ANON') === -1;
  var db = null;

  // Read the link type before Supabase clears it from the address bar
  var recovering = window.location.hash.indexOf('type=recovery') !== -1;
  var linkFailed = window.location.hash.indexOf('error_code=') !== -1;

  if (configured && window.supabase) {
    db = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
  }

  /* ===== helpers ===== */
  function showAlert(msg, type) {
    alertBox.textContent = msg;
    alertBox.className = 'alert ' + (type || 'error');
    alertBox.hidden = false;
    if (type !== 'success') {
      card.classList.remove('shake');
      void card.offsetWidth; // restart the animation
      card.classList.add('shake');
    }
  }
  function clearAlert() { alertBox.hidden = true; alertBox.textContent = ''; }
  function setBusy(btn, busy, textBusy, textIdle) {
    btn.disabled = busy;
    btn.textContent = busy ? textBusy : textIdle;
  }
  function validEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v); }
  function friendlyError(err) {
    var m = (err && err.message || '').toLowerCase();
    if (m.indexOf('invalid login') !== -1) return 'Incorrect email or password. Please try again.';
    if (m.indexOf('email not confirmed') !== -1) return 'This email address has not been confirmed yet.';
    if (m.indexOf('rate limit') !== -1 || m.indexOf('too many') !== -1) return 'Too many attempts. Please wait a moment and try again.';
    if (m.indexOf('failed to fetch') !== -1 || m.indexOf('network') !== -1) return 'Network error. Please check your connection and try again.';
    return 'Unable to sign in. Please try again.';
  }

  /* ===== 2. If already signed in, go straight to the dashboard ===== */
  var newForm = $('#newPwForm');
  function showNewPassword() {
    recovering = true;
    loginForm.hidden = true;
    resetForm.hidden = true;
    newForm.hidden = false;
    title.textContent = 'Set a new password';
    hint.textContent = 'Choose a password with at least 8 characters.';
  }

  if (db) {
    db.auth.onAuthStateChange(function (ev) { if (ev === 'PASSWORD_RECOVERY') showNewPassword(); });
    db.auth.getSession().then(function (res) {
      var session = res.data && res.data.session;
      if (linkFailed) return showAlert('This reset link has expired or was already used. Select "Forgot password?" to get a new one.');
      if (recovering) {
        if (session) return showNewPassword();
        return showAlert('This reset link is not valid. Please request a new one.');
      }
      if (session) window.location.replace(DASHBOARD_PAGE);
    });
    newForm.addEventListener('submit', function (e) {
      e.preventDefault();
      clearAlert();
      var a = $('#newPw').value, b = $('#newPw2').value, btn = $('#newPwBtn');
      if (a.length < 8) return showAlert('Password must be at least 8 characters.');
      if (a !== b) return showAlert('The two passwords do not match.');
      setBusy(btn, true, 'Saving...', 'Save new password');
      db.auth.updateUser({ password: a }).then(function (res) {
        if (res.error) throw res.error;
        showAlert('Password changed. Opening dashboard...', 'success');
        setTimeout(function () { window.location.replace(DASHBOARD_PAGE); }, 1500);
      }).catch(function (err) {
        setBusy(btn, false, '', 'Save new password');
        var m = (err && err.message || '').toLowerCase();
        showAlert(m.indexOf('different') !== -1 ? 'Choose a password different from the old one.' : 'Could not change the password. Please request a new link.');
      });
    });
  } else {
    showAlert('Supabase is not configured. Add SUPABASE_URL and SUPABASE_ANON_KEY in login.js.', 'error');
  }

  /* ===== 3. Show / hide password ===== */
  $('#togglePw').addEventListener('click', function () {
    var show = passEl.type === 'password';
    passEl.type = show ? 'text' : 'password';
    this.textContent = show ? 'Hide' : 'Show';
    this.setAttribute('aria-pressed', show);
    this.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });

  /* ===== 4. Sign in ===== */
  loginForm.addEventListener('submit', function (e) {
    e.preventDefault();
    clearAlert();
    emailEl.classList.remove('bad'); passEl.classList.remove('bad');

    var email = emailEl.value.trim(), password = passEl.value;

    if (!validEmail(email)) { emailEl.classList.add('bad'); emailEl.focus(); return showAlert('Enter a valid email address.'); }
    if (password.length < 6) { passEl.classList.add('bad'); passEl.focus(); return showAlert('Password must be at least 6 characters.'); }
    if (!db) return showAlert('Supabase is not connected. Check the settings in login.js.');

    setBusy(loginBtn, true, 'Signing in...', 'Sign in');
    db.auth.signInWithPassword({ email: email, password: password })
      .then(function (res) {
        if (res.error) throw res.error;
        loginBtn.textContent = 'Opening dashboard...';
        window.location.replace(DASHBOARD_PAGE);
      })
      .catch(function (err) {
        setBusy(loginBtn, false, '', 'Sign in');
        passEl.value = '';
        passEl.focus();
        showAlert(friendlyError(err));
      });
  });

  /* ===== 5. Forgot password ===== */
  function showReset(on) {
    clearAlert();
    loginForm.hidden = on;
    resetForm.hidden = !on;
    title.textContent = on ? 'Reset password' : 'Owner sign in';
    hint.textContent = on
      ? 'Enter the owner email. We will send a password reset link.'
      : 'Use the email and password created for the owner account.';
    if (on) { resetEmailEl.value = emailEl.value; resetEmailEl.focus(); } else { emailEl.focus(); }
  }
  $('#forgotBtn').addEventListener('click', function () { showReset(true); });
  $('#backBtn').addEventListener('click', function () { showReset(false); });

  resetForm.addEventListener('submit', function (e) {
    e.preventDefault();
    clearAlert();
    var email = resetEmailEl.value.trim();
    if (!validEmail(email)) { resetEmailEl.focus(); return showAlert('Enter a valid email address.'); }
    if (!db) return showAlert('Supabase is not connected. Check the settings in login.js.');

    setBusy(resetBtn, true, 'Sending...', 'Send reset link');
    db.auth.resetPasswordForEmail(email, { redirectTo: LOGIN_PAGE_URL })
      .then(function (res) {
        setBusy(resetBtn, false, '', 'Send reset link');
        if (res.error) throw res.error;
        // Same message whether or not the email exists
        showAlert('If this email belongs to the owner account, a reset link has been sent. Please check your inbox.', 'success');
      })
      .catch(function (err) {
        setBusy(resetBtn, false, '', 'Send reset link');
        showAlert(friendlyError(err));
      });
  });
})();