/**
 * auth-gate.js — Firebase authentication gate (Firebase Hosting build).
 *
 * - Initializes Firebase client SDK
 * - Shows login until user signs in
 * - Exposes window.FindyAuth for Bearer tokens in app.js
 * - Calls window.initFindyApp() after successful login
 */

'use strict';

// --- CONFIGURATION ---
// You must replace these with your actual Firebase Web Config from the console!
const firebaseConfig = {
  apiKey: "AIzaSyCrUTSHzN5fpXt-6ungWdsnKzcwI6B4AgI",
  authDomain: "findy-7c692.firebaseapp.com",
  projectId: "findy-7c692",
  storageBucket: "findy-7c692.firebasestorage.app",
  messagingSenderId: "797944252300",
  appId: "1:797944252300:web:f20b374ba89bb8dcd578a9",
  measurementId: "G-ESV6RCZQPG"
};

// Initialize Firebase
firebase.initializeApp(firebaseConfig);

const auth = firebase.auth();

// Elements
const authGate  = document.getElementById('auth-gate');

/**
 * Hides the boot splash once auth state is resolved (logged in, logged out,
 * or public mode). Fades out, then removes the node so it never traps taps.
 */
function _hideBootSplash() {
  const splash = document.getElementById('boot-splash');
  if (!splash) return;
  splash.classList.add('boot-splash--hidden');
  setTimeout(() => splash.remove(), 300);
}

// Safety net: never let the splash trap the screen if auth never resolves
// (Firebase script blocked, network stall, etc.). Force-hide after 8s.
setTimeout(_hideBootSplash, 8000);
const loginForm = document.getElementById('login-form');
const loginError = document.getElementById('login-error');
const btnLogin  = document.getElementById('btn-login');

/** Shared auth state for apiFetch in app.js */
window.FindyAuth = {
  token: null,
  user: null,

  /**
   * Returns a valid Firebase ID token for the Authorization header.
   *
   * By default we let the SDK return its cached token and only refresh when
   * it's close to expiry (getIdToken() without args). This is cheap and keeps
   * the token fresh automatically, which fixes the "token inválido after ~1h"
   * problem without a network round-trip on every call.
   *
   * Pass forceRefresh=true (used by the 401 retry path) to force a brand-new
   * token from the server.
   *
   * @param {boolean} [forceRefresh=false]
   */
  async getToken(forceRefresh = false) {
    if (!auth.currentUser) return null;
    return await auth.currentUser.getIdToken(forceRefresh);
  },

  /** Signs out and reloads to show login screen */
  logout() {
    auth.signOut().then(() => location.reload());
  },

  /**
   * Changes the current user's password.
   *
   * Firebase requires the user to have authenticated *recently* before
   * sensitive operations like password changes. We re-authenticate first
   * with the supplied current password to satisfy that — and to prove the
   * caller actually knows the current password (the equivalent of the
   * "current password" field on a typical change-password form).
   *
   * Throws an Error tagged with `.code` mirroring Firebase Auth error codes
   * so the UI can render a friendly message:
   *   - 'auth/wrong-password'  → la actual no coincide
   *   - 'auth/weak-password'   → la nueva no cumple la política (>=6)
   *   - 'auth/requires-recent-login' → reauth falló por otro motivo
   *   - 'auth/no-user'         → no hay sesión activa
   *
   * @param {string} currentPassword
   * @param {string} newPassword
   * @returns {Promise<void>}
   */
  async changePassword(currentPassword, newPassword) {
    const user = auth.currentUser;
    if (!user || !user.email) {
      const err = new Error('No active user session');
      err.code = 'auth/no-user';
      throw err;
    }

    // Reauth first. This both bumps the user's recent-login timestamp
    // (so updatePassword won't 'requires-recent-login' it) and validates
    // the supplied current password.
    const credential = firebase.auth.EmailAuthProvider.credential(
      user.email,
      currentPassword
    );
    await user.reauthenticateWithCredential(credential);
    await user.updatePassword(newPassword);
  },

  /**
   * Sends a password reset email via Firebase Auth.
   * Firebase deliberately returns success even if the email is not
   * registered to prevent user enumeration. The UI should always render
   * a generic confirmation; only system-level errors (rate limiting,
   * malformed email, etc.) bubble up here.
   *
   * @param {string} email
   * @returns {Promise<void>}
   */
  async sendPasswordResetEmail(email) {
    return auth.sendPasswordResetEmail(String(email || '').trim());
  }
};

// ─── PUBLIC-MODE SHORT-CIRCUIT ──────────────────────────────────────────────
// When window.FindyPublic.isActive is set by public-mode.js, skip Firebase
// authentication entirely. The app still calls window.FindyAuth.getToken(),
// but apiFetch (in app.js) will detect public mode and rewrite the URL +
// drop the Authorization header before sending.
if (window.FindyPublic && window.FindyPublic.isActive) {
  console.log('[AUTH] Public mode active — skipping Firebase login.');

  // Hide the login screen permanently in this session.
  authGate.classList.add('hidden');
  document.body.classList.remove('loading');
  _hideBootSplash();

  // Override FindyAuth so any accidental call returns gracefully without
  // touching Firebase.
  window.FindyAuth.getToken = async () => null;
  window.FindyAuth.logout   = () => location.reload();

  // Defer initFindyApp() until app.js has finished loading and registered it.
  function _bootPublic() {
    if (typeof window.initFindyApp === 'function') {
      window.initFindyApp();
    } else {
      setTimeout(_bootPublic, 25);
    }
  }
  _bootPublic();
} else {
  // Standard authenticated flow.
  _attachAuthListeners();
}

function _attachAuthListeners() {
// --- AUTH OBSERVER ---
auth.onAuthStateChanged(async (user) => {
  if (user) {
    console.log('[AUTH] User logged in:', user.email);
    window.FindyAuth.user = user;
    window.FindyAuth.token = await user.getIdToken();
    
    // Hide login, show app
    authGate.classList.add('hidden');
    document.body.classList.remove('loading');
    _hideBootSplash();
    
    // Initialize main app logic
    if (window.initFindyApp) {
      window.initFindyApp();
    }
  } else {
    console.log('[AUTH] No user session found');
    authGate.classList.remove('hidden');
    document.body.classList.remove('loading');
    document.getElementById('app').classList.add('hidden');
    _hideBootSplash();
  }
});

// --- LOGIN HANDLER ---
loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  
  const email = document.getElementById('email').value;
  const password = document.getElementById('password').value;
  
  // UI Loading state
  btnLogin.disabled = true;
  btnLogin.querySelector('span').classList.add('hidden');
  btnLogin.querySelector('.spinner').classList.remove('hidden');
  loginError.classList.add('hidden');

  try {
    await auth.signInWithEmailAndPassword(email, password);
  } catch (err) {
    console.error('[AUTH] Login failed:', err);
    loginError.textContent = _getFriendlyError(err.code);
    loginError.classList.remove('hidden');
    
    // Reset UI
    btnLogin.disabled = false;
    btnLogin.querySelector('span').classList.remove('hidden');
    btnLogin.querySelector('.spinner').classList.add('hidden');
  }
});
} // end _attachAuthListeners

/** Maps Firebase error codes to Spanish UI strings */
function _getFriendlyError(code) {
  switch (code) {
    case 'auth/user-not-found': return 'Usuario no encontrado.';
    case 'auth/wrong-password': return 'Contraseña incorrecta.';
    case 'auth/invalid-email':  return 'Email inválido.';
    default: return 'Error al iniciar sesión. Reintentá.';
  }
}

// Global Logout Bind (hamburger menu) — no-op safe in public mode (the
// hamburger menu is hidden there, but the listener is harmless either way).
document.getElementById('menu-logout-btn')?.addEventListener('click', () => {
  window.FindyAuth.logout();
});

// ─── CHANGE PASSWORD MODAL ──────────────────────────────────────────────────
// Self-service password rotation. Only authenticated sessions reach this
// (the hamburger that opens the modal is hidden in public mode).
//
// UX choices:
//   * We close the hamburger when the modal opens, otherwise the open
//     dropdown sits awkwardly behind the dialog.
//   * Confirm-password mismatch is checked client-side before hitting
//     Firebase to save a roundtrip on the typical typo case.
//   * On success we show a brief confirmation and close after ~1.2s.
//     We don't sign the user out — Firebase keeps the existing session
//     valid after updatePassword.
(function bindChangePasswordModal() {
  const trigger = document.getElementById('menu-change-password-btn');
  const modal   = document.getElementById('change-password-modal');
  if (!trigger || !modal) return;

  const form        = document.getElementById('change-password-form');
  const fldCurrent  = document.getElementById('cp-current');
  const fldNew      = document.getElementById('cp-new');
  const fldConfirm  = document.getElementById('cp-confirm');
  const errBox      = document.getElementById('cp-error');
  const okBox       = document.getElementById('cp-success');
  const submitBtn   = document.getElementById('cp-submit-btn');
  const submitLabel = submitBtn?.querySelector('.cp-submit-label');
  const spinner     = document.getElementById('cp-spinner');
  const closeBtn    = document.getElementById('cp-close-btn');
  const cancelBtn   = document.getElementById('cp-cancel-btn');

  function open() {
    // Close the hamburger so it doesn't stay visually open behind the modal.
    document.getElementById('hamburger-dropdown')?.classList.add('hidden');
    document.getElementById('hamburger-overlay')?.classList.add('hidden');
    document.getElementById('hamburger-btn')?.setAttribute('aria-expanded', 'false');

    resetForm();
    modal.classList.remove('hidden');
    // Defer focus so the modal opens visually before grabbing it.
    setTimeout(() => fldCurrent?.focus(), 50);
  }

  function close() {
    modal.classList.add('hidden');
    resetForm();
  }

  function resetForm() {
    form?.reset();
    errBox?.classList.add('hidden');
    okBox?.classList.add('hidden');
    setLoading(false);
  }

  function setLoading(on) {
    if (!submitBtn) return;
    submitBtn.disabled = on;
    submitLabel?.classList.toggle('hidden', on);
    spinner?.classList.toggle('hidden', !on);
  }

  function showError(message) {
    okBox?.classList.add('hidden');
    if (!errBox) return;
    errBox.textContent = message;
    errBox.classList.remove('hidden');
  }

  function showSuccess() {
    errBox?.classList.add('hidden');
    okBox?.classList.remove('hidden');
  }

  function friendlyError(code, fallback) {
    switch (code) {
      case 'auth/wrong-password':
      case 'auth/invalid-credential':
        return 'La contraseña actual es incorrecta.';
      case 'auth/weak-password':
        return 'La nueva contraseña es demasiado débil. Usá al menos 6 caracteres.';
      case 'auth/requires-recent-login':
        return 'Por seguridad necesitás volver a iniciar sesión antes de cambiar la contraseña.';
      case 'auth/too-many-requests':
        return 'Demasiados intentos. Esperá unos minutos antes de reintentar.';
      case 'auth/network-request-failed':
        return 'Error de red. Revisá tu conexión y reintentá.';
      case 'auth/no-user':
        return 'Sesión expirada. Iniciá sesión de nuevo.';
      default:
        return fallback || 'No se pudo cambiar la contraseña. Reintentá.';
    }
  }

  trigger.addEventListener('click', open);
  closeBtn?.addEventListener('click', close);
  cancelBtn?.addEventListener('click', close);

  // Click outside the dialog content closes it (only on the overlay itself,
  // not on bubbled events from inputs).
  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });

  // Escape key closes.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) close();
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox?.classList.add('hidden');
    okBox?.classList.add('hidden');

    const current = fldCurrent?.value || '';
    const next    = fldNew?.value     || '';
    const confirm = fldConfirm?.value || '';

    if (next.length < 6) {
      showError('La nueva contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (next !== confirm) {
      showError('La confirmación no coincide con la nueva contraseña.');
      return;
    }
    if (current === next) {
      showError('La nueva contraseña no puede ser igual a la actual.');
      return;
    }

    setLoading(true);
    try {
      await window.FindyAuth.changePassword(current, next);
      showSuccess();
      // Close shortly after so the user sees the confirmation.
      setTimeout(close, 1200);
    } catch (err) {
      console.error('[AUTH] changePassword failed:', err);
      showError(friendlyError(err?.code, err?.message));
      setLoading(false);
    }
  });
})();

// ─── FORGOT PASSWORD MODAL ──────────────────────────────────────────────────
// Available only on the auth gate (login screen). Sends a Firebase password
// reset email to the address typed by the user.
//
// Security notes:
//   * Firebase deliberately doesn't reveal whether an email is registered
//     (anti-enumeration). We mirror that by always showing the same generic
//     confirmation regardless of outcome.
//   * 'auth/too-many-requests' is the one error worth surfacing — it means
//     the same email/IP has been hammering reset requests and is temporarily
//     locked out.
(function bindForgotPasswordModal() {
  const trigger = document.getElementById('forgot-password-link');
  const modal   = document.getElementById('forgot-password-modal');
  if (!trigger || !modal) return;

  const form        = document.getElementById('forgot-password-form');
  const fldEmail    = document.getElementById('fp-email');
  const errBox      = document.getElementById('fp-error');
  const okBox       = document.getElementById('fp-success');
  const submitBtn   = document.getElementById('fp-submit-btn');
  const submitLabel = submitBtn?.querySelector('.fp-submit-label');
  const spinner     = document.getElementById('fp-spinner');
  const closeBtn    = document.getElementById('fp-close-btn');
  const cancelBtn   = document.getElementById('fp-cancel-btn');
  const loginEmail  = document.getElementById('email');

  function open() {
    resetForm();
    // Pre-fill with whatever the user already typed in the login form,
    // so they don't have to re-type if they came from a failed login.
    if (loginEmail?.value) fldEmail.value = loginEmail.value;
    modal.classList.remove('hidden');
    setTimeout(() => fldEmail?.focus(), 50);
  }

  function close() {
    modal.classList.add('hidden');
    resetForm();
  }

  function resetForm() {
    form?.reset();
    errBox?.classList.add('hidden');
    okBox?.classList.add('hidden');
    setLoading(false);
  }

  function setLoading(on) {
    if (!submitBtn) return;
    submitBtn.disabled = on;
    submitLabel?.classList.toggle('hidden', on);
    spinner?.classList.toggle('hidden', !on);
  }

  function showError(message) {
    okBox?.classList.add('hidden');
    if (!errBox) return;
    errBox.textContent = message;
    errBox.classList.remove('hidden');
  }

  function showSuccess() {
    errBox?.classList.add('hidden');
    okBox?.classList.remove('hidden');
  }

  function friendlyError(code) {
    switch (code) {
      case 'auth/invalid-email':
        return 'El email no parece válido. Revisalo y reintentá.';
      case 'auth/too-many-requests':
        return 'Demasiados intentos. Esperá unos minutos antes de reintentar.';
      case 'auth/network-request-failed':
        return 'Error de red. Revisá tu conexión y reintentá.';
      default:
        return 'No se pudo enviar el mail. Reintentá en unos minutos.';
    }
  }

  trigger.addEventListener('click', open);
  closeBtn?.addEventListener('click', close);
  cancelBtn?.addEventListener('click', close);

  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('hidden')) close();
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox?.classList.add('hidden');
    okBox?.classList.add('hidden');

    const email = (fldEmail?.value || '').trim();
    if (!email) return;

    setLoading(true);
    try {
      await window.FindyAuth.sendPasswordResetEmail(email);
      // Always show the same generic confirmation (anti-enumeration).
      showSuccess();
      // Don't auto-close — the user wants to read the message and check
      // their inbox. They can dismiss with the X / Cancel.
      setLoading(false);
    } catch (err) {
      console.error('[AUTH] sendPasswordResetEmail failed:', err);
      // Only "real" errors get surfaced (rate limit, network, malformed).
      // Unknown-email is silently treated as success per anti-enumeration.
      if (err?.code === 'auth/user-not-found') {
        showSuccess();
      } else {
        showError(friendlyError(err?.code));
      }
      setLoading(false);
    }
  });
})();
