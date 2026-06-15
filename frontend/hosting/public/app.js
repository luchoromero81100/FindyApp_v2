/**
 * app.js — Findy main client (Firebase Hosting / production UI).
 *
 * Replicates Find My Item UX (home → scanner → results) against the multi-tenant API.
 * Depends on: auth-gate.js, product-ui.js, dashboard.js
 *
 * Key endpoints used:
 *  - GET /api/bootstrap   — tenant stores, features, branding
 *  - GET /api/stock/:sku  — stock (single or family matrix)
 *  - GET /api/product/:code — catalog + suggestions + images
 *  - GET /api/search?q=   — name search
 */

'use strict';

/**
 * Cloud Run backend base URL — resolved automatically from where the frontend
 * itself is being served, so each environment talks to its own backend with
 * zero per-device configuration:
 *
 *   findy-7c692.web.app (live)        → findyapp      (production backend)
 *   findy-7c692--*.web.app (previews,  → findyapp-dev  (staging backend)
 *     e.g. the `dev` channel or PR channels — Firebase preview channel
 *     hostnames always contain `--`)
 *   localhost                          → same origin   (the local Express
 *     server serves both the UI and the API)
 *
 * Escape hatch for special cases (e.g. pointing one device elsewhere):
 *   localStorage.setItem('findy:apiBase', 'https://...')  + reload
 *   localStorage.removeItem('findy:apiBase')              to go back
 */
const API_BASE = (() => {
  try {
    const override = localStorage.getItem('findy:apiBase');
    if (override && /^https?:\/\//.test(override)) {
      console.warn('[APP] API_BASE override active:', override);
      return override.replace(/\/$/, '');
    }
  } catch (_) { /* storage unavailable (private mode) — use defaults */ }

  const host = location.hostname;
  if (host === 'localhost' || host === '127.0.0.1') {
    return location.origin;
  }
  if (host.includes('--')) {
    console.info('[APP] Preview channel detected — using dev backend');
    return 'https://findyapp-dev-1057885519977.southamerica-east1.run.app';
  }
  return 'https://findyapp-1057885519977.southamerica-east1.run.app';
})();

/** Bootstrap payload from /api/bootstrap */
let _config = null;
/** ZXing reader and decode controls */
let _zxingReader = null;
let _zxingControls = null;
let _cameraActive = false;
let _isStartingCamera = false;
let _currentVideoTrack = null;
let _hasZoomCapability = false;
let _maxCameraZoom = 1;
let _isZoomedIn = false;
let _hasTorchCapability = false;
let _isTorchOn = false;
/** Prevents duplicate scan handling while queryStock runs */
let _isProcessing = false;
let _lastScannedCode = null;
let _scanLockTimeout = null;
/** Top-level screen: 'home' | 'scanner' | 'dashboard' */
let _currentScreen = 'home';
/** Selected store code from local selector (sent as store/localId query param) */
let _selectedLocal = '';
/** Last /api/product response (used on stock errors) */
let _lastProductPayload = null;

/** Shorthand for product UI module */
const _pui = () => window.FindyProductUI;

/**
 * Entry point called by auth-gate.js when user is verified
 */
window.initFindyApp = async function() {
  console.log('[APP] Initializing...');
  
  try {
    // 0. Wire the theme controller to the authenticated API client.
    //    bindApiClient enables PATCH-on-toggle; hydrateFromServer pulls
    //    the user's saved preference. We don't await the hydrate so it
    //    doesn't delay first paint — the local cached theme is already
    //    applied (synchronously in <head>) and any drift is reconciled
    //    silently when the GET resolves.
    if (window.FindyTheme) {
      window.FindyTheme.bindApiClient({ apiFetch });
      // Public/no-login sessions have no /me, so skip the hydrate there.
      if (!(window.FindyPublic && window.FindyPublic.isActive)) {
        window.FindyTheme.hydrateFromServer();
      }
    }

    // 1. Fetch Bootstrap Config
    _config = await apiFetch('/api/bootstrap');
    console.log('[APP] Bootstrap received:', _config);
    
    // 2. Apply Branding
    applyBranding(_config.tenant);
    
    // 3. Populate Store Selectors
    populateStores(_config.stores || []);

    // 3b. If the seller has a default store assigned (per-membership), preselect
    //     it on both dropdowns. This is a soft hint, not a lock — the seller
    //     can still pick another store from the dropdown if they need to.
    //     Public-link sessions use a stronger `forcedStoreCode` mechanism that
    //     overrides this and hides the dropdown (see step 5 below).
    _applyUserDefaultStore(_config?.user?.defaultStoreCode);

    // 4. Initialize UI Events
    setupHomeScreen();
    setupOmnisearch();
    setupScannerScreen();
    setupHeaderNavigation();
    setupManualInput();
    setupResultActions();
    setupHamburgerMenu();
    setupSuggestionModal();
    _pui()?.setupImageModal();
    window.FindyDashboard?.setup(_config.user?.role);

    // 5. Public-mode tweaks (no-login session via /<slug>):
    //    - Auto-select and lock the forced store
    //    - Hide the hamburger menu (no dashboard, no logout to show)
    //    - Hide the store selector (only one store, already selected)
    if (window.FindyPublic && window.FindyPublic.isActive) {
      _applyPublicModeUi(_config);
    }

    document.getElementById('app').classList.remove('hidden');
    console.log('[APP] Ready!');
  } catch (err) {
    console.error('[APP] Initialization failed:', err);
    if (window.FindyPublic && window.FindyPublic.isActive) {
      _renderPublicError(err.message || 'Link no disponible');
    } else {
      alert('Error al inicializar la app. Verificá tu conexión o permisos.');
    }
  }
};

/**
 * Preselects the seller's default store on both dropdowns. The selector
 * remains visible and changeable, so this is just an initial-state hint.
 *
 * Skipped silently when:
 *  - The user has no default assigned (admin / multi-store seller).
 *  - The code doesn't match any populated option (deleted store, stale data).
 *  - We're in public-link mode (a stronger `forcedStoreCode` rule overrides
 *    the dropdown entirely, see _applyPublicModeUi).
 *
 * @param {string|null|undefined} defaultStoreCode
 */
function _applyUserDefaultStore(defaultStoreCode) {
  if (!defaultStoreCode) return;
  if (window.FindyPublic && window.FindyPublic.isActive) return;

  const code       = String(defaultStoreCode);
  const homeSel    = document.getElementById('local-select-home');
  const scannerSel = document.getElementById('local-select-scanner');

  // Verify the code actually exists in the dropdown to avoid leaving the
  // selector in an undefined state if someone re-assigned stores in the DB
  // without updating defaults.
  const exists = Array.from(homeSel?.options || []).some(o => o.value === code);
  if (!exists) {
    console.warn(`[APP] Default store "${code}" not in store list; skipping preselect.`);
    return;
  }

  _selectedLocal = code;
  if (homeSel)    homeSel.value    = code;
  if (scannerSel) scannerSel.value = code;
}

/**
 * Locks the UI to the forced store and removes admin/auth chrome for a
 * public no-login session.
 * @param {Object} config - bootstrap payload (with `forcedStoreCode`)
 */
function _applyPublicModeUi(config) {
  // Global styling hook: lets the stylesheet adapt shared components
  // (e.g. suggestion cards) to the customer-facing layout.
  document.body.classList.add('findy-public');

  const forcedCode = config.forcedStoreCode;
  if (forcedCode) {
    _selectedLocal = String(forcedCode);
    const homeSel    = document.getElementById('local-select-home');
    const scannerSel = document.getElementById('local-select-scanner');
    if (homeSel)    homeSel.value    = _selectedLocal;
    if (scannerSel) scannerSel.value = _selectedLocal;
  }

  // Hide the store selector wrap (single forced store; user can't change it).
  document.getElementById('local-selector-wrap-home')?.classList.add('hidden');

  // Same on the scanner screen header — the customer can't pick a store, the
  // linked branch is forced. Hide the scanner store dropdown too.
  document.getElementById('local-select-scanner')?.classList.add('hidden');

  // Hide the hamburger menu — public sessions have no dashboard or logout.
  const hamburger = document.getElementById('hamburger-menu');
  if (hamburger) hamburger.style.display = 'none';

  // Hide the suggestion entry point — only authenticated sellers/admins can
  // leave feedback; public customers must not see it.
  document.getElementById('home-suggestion-link')?.classList.add('hidden');

  // Show a standalone theme toggle in the same spot. State stays local
  // (FindyTheme persists to localStorage) — there's no server-side
  // preference for anonymous customers.
  const themeToggle = document.getElementById('public-theme-toggle');
  const themeBtn    = document.getElementById('public-theme-btn');

  if (themeToggle) themeToggle.classList.remove('hidden');

  if (themeBtn && !themeBtn._findyBound) {
    themeBtn._findyBound = true;

    const updateAria = (theme) => {
      const isDark = theme === 'dark';
      themeBtn.setAttribute('aria-checked', String(isDark));
      themeBtn.setAttribute(
        'aria-label',
        isDark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'
      );
    };

    updateAria(window.FindyTheme?.get() || 'dark');
    window.FindyTheme?.onChange(updateAria);

    themeBtn.addEventListener('click', () => {
      window.FindyTheme?.toggle();
    });
  }
}

/**
 * Renders a minimal full-screen error for public-mode bootstrap failures
 * (invalid slug, disabled link, network outage). Avoids any reference to
 * the authenticated app login form.
 * @param {string} message
 */
function _renderPublicError(message) {
  // Styles live in .public-error-screen (styles.css) and ride the MD3
  // tokens, so the screen follows the active light/dark scheme.
  document.body.innerHTML =
    '<div class="public-error-screen">' +
    '<h1>Findy</h1>' +
    '<p>' + String(message).replace(/</g, '&lt;') + '</p>' +
    '</div>';
}

// ─── API CLIENT ───────────────────────────────────────────

/**
 * Authenticated JSON fetch; exposes token via FindyAuth.
 *
 * In public-link mode (window.FindyPublic.isActive), endpoints under `/api/`
 * are rewritten to `/api/public/<slug>/...` and the Authorization header is
 * dropped. The backend builds a restricted tenantContext from the slug.
 *
 * @param {string} endpoint
 * @param {RequestInit} [opts]
 */
async function apiFetch(endpoint, opts = {}) {
  const isPublic = !!(window.FindyPublic && window.FindyPublic.isActive);
  const finalEndpoint = isPublic
    ? window.FindyPublic.rewriteEndpoint(endpoint)
    : endpoint;

  // Performs the actual request. `forceRefresh` forces a brand-new Firebase
  // token (used by the 401 retry below).
  const doFetch = async (forceRefresh) => {
    const headers = {
      ...opts.headers,
      'Content-Type': 'application/json',
    };

    if (!isPublic) {
      // Always ask the SDK for a token: it returns the cached one when still
      // valid and silently refreshes it when near expiry. This is what keeps
      // long sessions (e.g. a full shift at Arocena) from hitting "token
      // inválido" after the 1-hour expiry. We no longer reuse a stale
      // FindyAuth.token snapshot.
      const token = await window.FindyAuth.getToken(forceRefresh);
      if (token) headers['Authorization'] = `Bearer ${token}`;
    }

    return fetch(`${API_BASE}${finalEndpoint}`, { ...opts, headers });
  };

  let response = await doFetch(false);

  // If the token expired mid-session the backend answers 401. Retry ONCE with
  // a force-refreshed token before surfacing the error, so the user never has
  // to manually reload the app.
  if (response.status === 401 && !isPublic && window.FindyAuth.user) {
    response = await doFetch(true);
  }

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const msg = body.error || `HTTP ${response.status}`;
    const detail = body.detail ? ` (${body.detail})` : '';
    throw new Error(msg + detail);
  }

  return response.json();
}

// ─── BRANDING ─────────────────────────────────────────────

/**
 * Tenant branding:
 *   - Stores both logo variants on the elements that render them, so the
 *     theme toggle can swap them without re-fetching bootstrap.
 *   - Subscribes to FindyTheme.onChange so a click on the theme switch
 *     immediately updates every visible logo.
 *
 * The dark variant is always required (`logoUrl`); the light variant is
 * optional (`logoUrlLight`) and falls back to dark when missing, so a
 * tenant that only ships one file still works correctly.
 */
function applyBranding(tenant) {
  if (!tenant) return;

  // Backwards-compat: the old payload used `logo_url` (snake) before
  // we standardized on camelCase. Accept either.
  const dark  = tenant.logoUrl       || tenant.logo_url       || null;
  const light = tenant.logoUrlLight  || tenant.logo_url_light || dark;

  // Each branded image gets the URLs as data-* attributes so the live
  // theme switcher can consult them later without touching bootstrap.
  const logoIds = ['home-tenant-logo', 'scanner-tenant-logo'];
  logoIds.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    if (dark)  el.dataset.logoDark  = dark;
    if (light) el.dataset.logoLight = light;
    el.alt = tenant.name || 'Logo';
  });

  // Initial paint + subscribe so future toggles update logos in lockstep
  // with the rest of the chrome. We do this once per branding apply.
  _applyTenantLogosForTheme(window.FindyTheme?.get() || 'dark');
  if (window.FindyTheme && !applyBranding._themeSubscribed) {
    window.FindyTheme.onChange(_applyTenantLogosForTheme);
    applyBranding._themeSubscribed = true;
  }

  const sub = document.getElementById('home-tenant-subtitle');
  if (sub) sub.textContent = `Consulta stock en tiempo real en ${tenant.name}`;

  document.title = `${tenant.name} — Findy`;
}

/**
 * Picks the right logo variant for the active theme on every branded
 * <img>. Called both on bootstrap and on each FindyTheme.onChange tick.
 */
function _applyTenantLogosForTheme(theme) {
  const wantLight = theme === 'light';
  const logoIds = ['home-tenant-logo', 'scanner-tenant-logo'];
  logoIds.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const url = wantLight
      ? (el.dataset.logoLight || el.dataset.logoDark)
      : (el.dataset.logoDark  || el.dataset.logoLight);
    if (url && el.src !== url) el.src = url;
  });
}

// ─── STORE SELECTORS ──────────────────────────────────────

/** Fills home/scanner store dropdowns and keeps them in sync. */
function populateStores(stores) {
  const selects = [
    document.getElementById('local-select-home'),
    document.getElementById('local-select-scanner')
  ];

  selects.forEach(sel => {
    if (!sel) return;
    // Keep the first option
    while (sel.options.length > 1) sel.remove(1);
    stores.forEach(s => {
      const opt = document.createElement('option');
      opt.value = s.id || s.code || s.name;
      opt.textContent = s.name;
      sel.appendChild(opt);
    });
  });

  // Sync both selectors
  document.getElementById('local-select-home')?.addEventListener('change', function() {
    _selectedLocal = this.value;
    const scannerSel = document.getElementById('local-select-scanner');
    if (scannerSel) scannerSel.value = this.value;
  });

  document.getElementById('local-select-scanner')?.addEventListener('change', function() {
    _selectedLocal = this.value;
    const homeSel = document.getElementById('local-select-home');
    if (homeSel) homeSel.value = this.value;
  });
}

// ─── SCREEN NAVIGATION ───────────────────────────────────

/** Switches between full-screen sections (#home-screen, #scanner-screen, etc.). */
function showScreen(name) {
  document.querySelectorAll('#app .screen').forEach(s => s.classList.remove('active'));
  const target = document.getElementById(`${name}-screen`);
  if (target) target.classList.add('active');
  _currentScreen = name;

  // Show hamburger menu only on home screen (and never in public mode).
  const hamburgerMenu = document.getElementById('hamburger-menu');
  if (hamburgerMenu) {
    const isPublic = !!(window.FindyPublic && window.FindyPublic.isActive);
    hamburgerMenu.style.display = (name === 'home' && !isPublic) ? '' : 'none';
  }
  // Public-mode theme toggle mirrors hamburger visibility but is only
  // present in public sessions.
  const publicThemeToggle = document.getElementById('public-theme-toggle');
  if (publicThemeToggle) {
    const isPublic = !!(window.FindyPublic && window.FindyPublic.isActive);
    if (isPublic && name === 'home') {
      publicThemeToggle.classList.remove('hidden');
    } else {
      publicThemeToggle.classList.add('hidden');
    }
  }
  // Close dropdown if open
  const hDropdown = document.getElementById('hamburger-dropdown');
  const hOverlay = document.getElementById('hamburger-overlay');
  const hBtn = document.getElementById('hamburger-btn');
  if (hDropdown) hDropdown.classList.add('hidden');
  if (hOverlay) hOverlay.classList.add('hidden');
  if (hBtn) hBtn.setAttribute('aria-expanded', 'false');
}

window.showScreen = showScreen;
window.apiFetch = apiFetch;

/** Resets scanner state and returns to home + scanner-view panel. */
function goHome() {
  stopScanner();
  showScreen('home');
  showView('scanner-view');
  const manualInput = document.getElementById('manual-sku-input');
  if (manualInput) manualInput.value = '';
  document.getElementById('manual-form')?.classList.add('hidden');
  const omnisearchInput = document.getElementById('omnisearch-input');
  if (omnisearchInput) omnisearchInput.value = '';
  const searchResults = document.getElementById('product-search-results');
  if (searchResults) {
    searchResults.innerHTML = '';
    searchResults.classList.add('hidden');
  }
  _lastProductPayload = null;
  _isProcessing = false;
  _lastScannedCode = null;
  clearTimeout(_scanLockTimeout);
  _scanLockTimeout = null;
}

/** Logo/header click returns to home. */
function setupHeaderNavigation() {
  const headerLeft = document.querySelector('.header-left');
  if (!headerLeft) return;
  headerLeft.style.cursor = 'pointer';
  headerLeft.setAttribute('role', 'button');
  headerLeft.setAttribute('tabindex', '0');
  headerLeft.setAttribute('aria-label', 'Volver al inicio');
  headerLeft.addEventListener('click', goHome);
  headerLeft.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      goHome();
    }
  });
}

/** Shows one view-panel inside the scanner screen (scanner, loading, results, etc.). */
function showView(viewId) {
  const screen = document.getElementById('scanner-screen');
  if (!screen) return;
  screen.querySelectorAll('.view-panel').forEach(v => v.classList.add('hidden'));
  const target = document.getElementById(viewId);
  if (target) target.classList.remove('hidden');
}

// ─── HOME SCREEN ─────────────────────────────────────────

/** Hamburger menu toggle (home screen top-left). */
function setupHamburgerMenu() {
  const btn = document.getElementById('hamburger-btn');
  const dropdown = document.getElementById('hamburger-dropdown');
  if (!btn || !dropdown) return;

  // Create overlay element for closing on outside tap
  let overlay = document.getElementById('hamburger-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'hamburger-overlay';
    overlay.className = 'hamburger-overlay hidden';
    document.body.appendChild(overlay);
  }

  function openMenu() {
    dropdown.classList.remove('hidden');
    overlay.classList.remove('hidden');
    btn.setAttribute('aria-expanded', 'true');
  }

  function closeMenu() {
    dropdown.classList.add('hidden');
    overlay.classList.add('hidden');
    btn.setAttribute('aria-expanded', 'false');
  }

  btn.addEventListener('click', () => {
    const isOpen = !dropdown.classList.contains('hidden');
    if (isOpen) closeMenu(); else openMenu();
  });

  overlay.addEventListener('click', closeMenu);

  // Close menu on logout click (before page reloads)
  document.getElementById('menu-logout-btn')?.addEventListener('click', closeMenu);

  // Theme cycle (auto → light → dark → auto). The button stays open
  // after a click so the user can preview the change before dismissing.
  setupThemeButton();
}

/**
 * Wires the suggestion modal opened from the home-screen "¿Tenés una
 * sugerencia?" link. The empresa (tenant) and role are resolved server-side
 * from the session — the user only provides their name and the message.
 *
 * On submit, POSTs to /api/feedback. The name field is intentionally not
 * prefilled (displayName often falls back to the account email).
 */
function setupSuggestionModal() {
  const link    = document.getElementById('home-suggestion-link');
  const modal   = document.getElementById('suggestion-modal');
  const form    = document.getElementById('suggestion-form');
  if (!link || !modal || !form) return;

  const closeBtn  = document.getElementById('sg-close-btn');
  const cancelBtn = document.getElementById('sg-cancel-btn');
  const nameInput = document.getElementById('sg-name');
  const msgInput  = document.getElementById('sg-message');
  const errorEl   = document.getElementById('sg-error');
  const successEl = document.getElementById('sg-success');
  const submitBtn = document.getElementById('sg-submit-btn');
  const spinner   = document.getElementById('sg-spinner');
  const submitLbl = submitBtn?.querySelector('.sg-submit-label');

  function openModal(e) {
    e?.preventDefault();
    errorEl?.classList.add('hidden');
    successEl?.classList.add('hidden');
    // No prefill: displayName often falls back to the account email,
    // which hid the placeholder. The user types their name.
    modal.classList.remove('hidden');
    nameInput?.focus();
  }

  function closeModal() {
    modal.classList.add('hidden');
  }

  function setLoading(loading) {
    if (submitBtn) submitBtn.disabled = loading;
    spinner?.classList.toggle('hidden', !loading);
    submitLbl?.classList.toggle('hidden', loading);
  }

  link.addEventListener('click', openModal);
  closeBtn?.addEventListener('click', closeModal);
  cancelBtn?.addEventListener('click', closeModal);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorEl?.classList.add('hidden');
    successEl?.classList.add('hidden');

    const name    = nameInput?.value.trim() || '';
    const message = msgInput?.value.trim() || '';

    if (!name) {
      if (errorEl) { errorEl.textContent = 'Ingresá tu nombre.'; errorEl.classList.remove('hidden'); }
      return;
    }
    if (!message) {
      if (errorEl) { errorEl.textContent = 'Escribí tu sugerencia.'; errorEl.classList.remove('hidden'); }
      return;
    }

    setLoading(true);
    try {
      await apiFetch('/api/feedback', {
        method: 'POST',
        body: JSON.stringify({ name, message }),
      });
      successEl?.classList.remove('hidden');
      if (msgInput) msgInput.value = '';
      // Auto-close shortly after the success confirmation.
      setTimeout(closeModal, 1400);
    } catch (err) {
      console.warn('[FEEDBACK]', err);
      if (errorEl) {
        errorEl.textContent = err.message || 'No se pudo enviar la sugerencia.';
        errorEl.classList.remove('hidden');
      }
    } finally {
      setLoading(false);
    }
  });
}

/**
 * Wires the theme switch in the hamburger dropdown.
 * Behaviour:
 *   - Click → toggles light <-> dark and persists locally + on server.
 *   - Reflects current state via aria-checked (drives CSS visuals).
 *   - Updates the visible label so screen readers and keyboard users
 *     get a clear hint of what the toggle will do next.
 *
 * theme.js owns the source of truth (data-theme attribute and the
 * server PATCH); this function is purely the UI binding layer.
 */
function setupThemeButton() {
  const btn = document.getElementById('menu-theme-btn');
  const label = btn?.querySelector('.theme-label');
  if (!btn || !window.FindyTheme) return;

  function syncState(theme) {
    const isDark = theme === 'dark';
    btn.setAttribute('aria-checked', isDark ? 'true' : 'false');
    btn.setAttribute('aria-label', isDark ? 'Activar tema claro' : 'Activar tema oscuro');
    if (label) label.textContent = isDark ? 'Tema oscuro' : 'Tema claro';
  }

  btn.addEventListener('click', () => {
    window.FindyTheme.toggle();
  });

  window.FindyTheme.onChange(syncState);
  syncState(window.FindyTheme.get());
}

/** Scan CTA and omnisearch form (SKU vs name routing). */
function setupHomeScreen() {
  // Scan button → go to scanner screen
  document.getElementById('home-scan-btn')?.addEventListener('click', () => {
    if (!_validateLocal()) return;
    showScreen('scanner');
    startScanner();
  });
  
  // Omnisearch form (Enter / Buscar)
  document.getElementById('omnisearch-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = document.getElementById('omnisearch-input')?.value.trim().toUpperCase();
    if (!q) return;
    if (!_validateLocal()) return;

    const productSearchResults = document.getElementById('product-search-results');
    if (productSearchResults) productSearchResults.classList.add('hidden');

    // 5+ chars sin espacios → tratar como SKU/código
    if (q.length >= 5 && !/\s/.test(q)) {
      showScreen('scanner');
      showView('loading-view');
      document.getElementById('loading-text').textContent = 'Buscando…';
      try {
        await queryStock(q);
      } catch (err) {
        showError(err.message);
      }
      return;
    }

    // Texto corto o con espacios → búsqueda por nombre
    if (q.length >= 2) {
      try {
        const data = await apiFetch(`/api/search?q=${encodeURIComponent(q)}&limit=25${_storeParam()}`);
        const items = data.items || [];
        if (items.length === 1) {
          showScreen('scanner');
          showView('loading-view');
          await queryStock(items[0].sku || items[0].intRef);
          return;
        }
        renderProductSearchResults(items);
      } catch (err) {
        showError(err.message);
      }
    }
  });
}

// ─── OMNISEARCH (live name search) ───────────────────────

/** Debounced GET /api/search while typing on home screen. */
function setupOmnisearch() {
  const input = document.getElementById('omnisearch-input');
  const results = document.getElementById('product-search-results');
  if (!input) return;

  // Live uppercase: every keystroke is uppercased before the query runs and
  // the input shows the upper-case form so the user always sees what we'll
  // send to the API. preserves caret position.
  input.addEventListener('input', () => {
    const upper = input.value.toUpperCase();
    if (input.value !== upper) {
      const start = input.selectionStart;
      const end   = input.selectionEnd;
      input.value = upper;
      try { input.setSelectionRange(start, end); } catch (_) { /* unsupported on some types */ }
    }
  });

  let debounce = null;
  input.addEventListener('input', () => {
    clearTimeout(debounce);
    const query = input.value.trim();

    // Below the minimum threshold: clear the dropdown and skip the network
    // call. We start searching at 6+ characters so short fragments don't
    // fan out to the catalog.
    if (query.length < 6) {
      if (results) {
        results.innerHTML = '';
        results.classList.add('hidden');
      }
      return;
    }

    // Live suggestions for BOTH name and SKU-prefix matches.
    // The backend /api/search merges:
    //   - name substring matches
    //   - SKU matches that START WITH the query (e.g. "0D3HY" → 0D3HY28)
    // so typing a partial SKU shows matching codes under the input.
    debounce = setTimeout(async () => {
      try {
        const data = await apiFetch(`/api/search?q=${encodeURIComponent(query)}&limit=25${_storeParam()}`);
        renderProductSearchResults(data.items || []);
      } catch (err) {
        if (results) {
          results.innerHTML = '<p class="product-search-empty">No se pudo realizar la búsqueda.</p>';
          results.classList.remove('hidden');
        }
        console.warn('[SEARCH]', err);
      }
    }, 350);
  });
}

/** Renders omnisearch hits; click triggers queryStock. */
function renderProductSearchResults(items) {
  const container = document.getElementById('product-search-results');
  if (!container) return;

  container.innerHTML = '';
  container.classList.remove('hidden');

  if (!items || items.length === 0) {
    container.innerHTML = '<p class="product-search-empty">No se encontraron productos.</p>';
    return;
  }

  items.forEach(item => {
    const sku = String(item.sku || item.intRef || '').trim();
    if (!sku) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'suggestion-pill product-search-hit';

    if (item.imageUrl) {
      const imgWrap = document.createElement('div');
      imgWrap.className = 'suggestion-image-wrap';
      const img = document.createElement('img');
      img.src = item.imageUrl;
      img.className = 'suggestion-image';
      img.alt = item.name || sku;
      imgWrap.appendChild(img);
      btn.appendChild(imgWrap);
    }

    const label = document.createElement('span');
    label.className = 'suggestion-name';
    label.textContent = item.name || sku;
    btn.appendChild(label);

    const meta = document.createElement('span');
    meta.className = 'suggestion-sku';
    meta.textContent = sku;
    btn.appendChild(meta);

    btn.addEventListener('click', async () => {
      if (!_validateLocal()) return;
      container.classList.add('hidden');
      const omnisearchInput = document.getElementById('omnisearch-input');
      if (omnisearchInput) omnisearchInput.value = '';
      showScreen('scanner');
      showView('loading-view');
      document.getElementById('loading-text').textContent = 'Consultando stock…';
      try {
        await queryStock(sku);
      } catch (err) {
        showError(err.message);
      }
    });

    container.appendChild(btn);
  });
}

/**
 * Short labels for branch names in the seller stock table. Keys are
 * normalized (lowercase, no accents) so matching is tolerant of casing and
 * tildes. Falls back to the full name when there's no mapping.
 */
const STORE_ABBREVIATIONS = {
  'arocena':             'ARO',
  '21 de setiembre':     '21S',
  '21 de septiembre':    '21S',
  'montevideo shopping': 'MSC',
  'punta carretas':      'PCS',
  'portones':            'PRT',
  'nuevocentro':         'NCS',
  'tres cruces':         'XXX',
  'la barra':            'LBR',
  'calle 20':            'C20',
  'punta shopping':      'PTS',
  'central':             'CTRL',
  'deposito':            'CTRL',
};

/** Normalizes a store name for abbreviation lookup (lowercase, no accents). */
function _normalizeStoreName(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // strip diacritics
    .replace(/\s+/g, ' ');
}

/** Returns the abbreviated branch label, or the original name if unmapped. */
function _abbreviateStore(name) {
  const key = _normalizeStoreName(name);
  return STORE_ABBREVIATIONS[key] || name;
}

/**
 * Returns sizes sorted by real numeric value, decoding trailing-5 half-size
 * codes (e.g. "425" = 42.5) so they slot between whole sizes. Delegates to the
 * shared FindyPublicProduct.sortSizes when available; otherwise falls back to a
 * local copy so the seller/admin table still sorts correctly if that module
 * didn't load.
 */
function _sortSizesLabelled(sizes) {
  if (window.FindyPublicProduct?.sortSizes) {
    return window.FindyPublicProduct.sortSizes(sizes);
  }
  const val = (s) => {
    const str = String(s);
    if (/^\d{3}$/.test(str) && str.endsWith('5')) return Number(str.slice(0, 2)) + 0.5;
    return Number(str);
  };
  const nums = [], words = [];
  for (const s of sizes) (/^\d+$/.test(String(s)) ? nums : words).push(s);
  nums.sort((a, b) => val(a) - val(b));
  words.sort((a, b) => String(a).localeCompare(String(b)));
  return [...nums, ...words];
}

/**
 * Returns the human-readable store name for a given code from the bootstrap
 * payload (works for both authenticated `{ store_code, store_name }` and public
 * `{ code, name }` store shapes). Returns '' when not found.
 */
function _storeNameForCode(code) {
  const target = String(code || '');
  if (!target) return '';
  const stores = _config?.stores || [];
  const match = stores.find(s => String(s.code ?? s.store_code) === target);
  return match ? String(match.name ?? match.store_name ?? '') : '';
}

/**
 * Returns the `&store=<code>` query suffix for the currently selected store,
 * or '' when none is selected. Reads the home selector directly (and syncs
 * `_selectedLocal`) so live-typed searches attribute to the right store even
 * when the user hasn't gone through `_validateLocal` yet. In public-link mode
 * the backend ignores this and forces the linked store anyway.
 */
function _storeParam() {
  const sel = document.getElementById('local-select-home');
  const code = (sel && sel.value) ? sel.value : _selectedLocal;
  if (sel && sel.value) _selectedLocal = sel.value;
  return code ? `&store=${encodeURIComponent(code)}` : '';
}

/** Requires store selection before scan/search; updates _selectedLocal. */
function _validateLocal() {
  const sel = document.getElementById('local-select-home');
  const alert = document.getElementById('local-select-home-alert');
  
  if (!sel.value) {
    sel.classList.add('local-select--error');
    sel.setAttribute('aria-invalid', 'true');
    if (alert) {
      alert.textContent = 'Selecciona tu tienda para continuar';
      alert.classList.remove('hidden');
    }
    return false;
  }
  
  sel.classList.remove('local-select--error');
  sel.setAttribute('aria-invalid', 'false');
  if (alert) alert.classList.add('hidden');
  _selectedLocal = sel.value;
  return true;
}

// ─── SCANNER ─────────────────────────────────────────────

/** Manual SKU toggle, torch, and zoom buttons. */
function setupScannerScreen() {
  // Toggle manual input
  document.getElementById('toggle-manual-btn')?.addEventListener('click', () => {
    const form = document.getElementById('manual-form');
    form?.classList.toggle('hidden');
    if (!form?.classList.contains('hidden')) {
      document.getElementById('manual-sku-input')?.focus();
    }
  });
  
  // Torch toggle
  document.getElementById('torch-toggle-btn')?.addEventListener('click', toggleTorch);
  
  // Zoom toggle
  document.getElementById('zoom-toggle-btn')?.addEventListener('click', toggleZoom);
}

/** Applies focus, zoom, and torch constraints to the active video track. */
async function updateCameraSettings() {
  if (!_currentVideoTrack) return;
  try {
    const capabilities = _currentVideoTrack.getCapabilities?.() || {};
    const settings = {};

    if (capabilities.focusMode?.includes('continuous')) {
      settings.focusMode = 'continuous';
    }
    if (_hasZoomCapability) {
      settings.zoom = _isZoomedIn ? Math.min(2.5, _maxCameraZoom) : 1.0;
    }
    if (_hasTorchCapability) {
      settings.torch = _isTorchOn;
    }
    if (Object.keys(settings).length > 0) {
      await _currentVideoTrack.applyConstraints({ advanced: [settings] });
    }
  } catch (err) {
    console.warn('[SCAN] Camera settings apply failed:', err);
  }
}

/** Barcode callback: debounces repeats, shows detected SKU, then queryStock. */
function onScanSuccess(decodedText) {
  if (_isProcessing) return;

  const code = String(decodedText || '').trim();
  if (!code || code.length <= 4 || code.length > 20) return;

  if (code === _lastScannedCode && _scanLockTimeout) return;

  _lastScannedCode = code;
  clearTimeout(_scanLockTimeout);
  _scanLockTimeout = setTimeout(() => {
    _scanLockTimeout = null;
  }, 5000);

  _isProcessing = true;

  const cleanSku = (code.endsWith('-') ? code.slice(0, -1) : code).toUpperCase();
  document.getElementById('detected-sku-label').textContent = cleanSku;
  showView('detected-view');

  setTimeout(() => queryStock(code), 800);
}

/** Starts ZXing rear-camera decode into #reader. */
async function startScanner() {
  showView('scanner-view');

  const cameraContainer = document.getElementById('camera-container');
  const permissionView = document.getElementById('permission-view');
  const scanOverlay = document.getElementById('scan-overlay');

  cameraContainer?.classList.remove('hidden');
  permissionView?.classList.add('hidden');
  scanOverlay?.classList.remove('hidden');
  _isProcessing = false;

  if (_isStartingCamera || (_zxingControls && _cameraActive)) return;

  _isStartingCamera = true;

  try {
    if (!_zxingReader) {
      _zxingReader = new ZXingBrowser.BrowserMultiFormatReader();
    }

    const videoElement = document.createElement('video');
    videoElement.style.width = '100%';
    videoElement.style.height = '100%';
    videoElement.style.objectFit = 'cover';
    videoElement.setAttribute('autoplay', 'true');
    videoElement.setAttribute('playsinline', 'true');
    videoElement.setAttribute('muted', 'true');

    const readerContainer = document.getElementById('reader');
    if (!readerContainer) return;
    readerContainer.innerHTML = '';
    readerContainer.appendChild(videoElement);

    const constraints = {
      video: {
        facingMode: 'environment',
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
    };

    _zxingControls = await _zxingReader.decodeFromConstraints(
      constraints,
      videoElement,
      (result) => {
        if (result?.getText()) onScanSuccess(result.getText());
      }
    );

    _cameraActive = true;

    const zoomBtn = document.getElementById('zoom-toggle-btn');
    const torchBtn = document.getElementById('torch-toggle-btn');

    try {
      if (videoElement.srcObject) {
        _currentVideoTrack = videoElement.srcObject.getVideoTracks()[0];
        const capabilities = _currentVideoTrack.getCapabilities?.() || {};

        if (capabilities.zoom) {
          _hasZoomCapability = true;
          _maxCameraZoom = capabilities.zoom.max || 2;
          _isZoomedIn = true;
          zoomBtn?.classList.remove('hidden');
          zoomBtn?.classList.add('zoom-active');
          document.getElementById('zoom-icon-in').style.display = 'none';
          document.getElementById('zoom-icon-out').style.display = 'block';
        } else {
          _hasZoomCapability = false;
          zoomBtn?.classList.add('hidden');
        }

        if (capabilities.torch) {
          _hasTorchCapability = true;
          _isTorchOn = false;
          torchBtn?.classList.remove('hidden');
          torchBtn?.classList.remove('torch-active');
          document.getElementById('torch-icon-off').style.display = 'block';
          document.getElementById('torch-icon-on').style.display = 'none';
        } else {
          _hasTorchCapability = false;
          torchBtn?.classList.add('hidden');
        }

        await updateCameraSettings();
      }
    } catch (focusErr) {
      console.warn('[SCAN] Could not apply camera optimizations:', focusErr);
    }
  } catch (err) {
    console.error('[SCAN] Camera error:', err);
    cameraContainer?.classList.add('hidden');
    permissionView?.classList.remove('hidden');
    _cameraActive = false;
  } finally {
    _isStartingCamera = false;
  }
}

/** Stops decode session and clears #reader. */
async function stopScanner() {
  if (_zxingControls && _cameraActive) {
    try {
      _zxingControls.stop();
    } catch (e) {
      console.warn('[SCAN] Stop scanner error:', e);
    }
    _zxingControls = null;
    _cameraActive = false;
    _currentVideoTrack = null;
    document.getElementById('zoom-toggle-btn')?.classList.add('hidden');
    const torchBtn = document.getElementById('torch-toggle-btn');
    if (torchBtn) {
      torchBtn.classList.add('hidden');
      _isTorchOn = false;
    }
  }
  const readerContainer = document.getElementById('reader');
  if (readerContainer) readerContainer.innerHTML = '';
}

/** Toggles device flashlight when supported. */
function toggleTorch() {
  if (!_hasTorchCapability) return;
  _isTorchOn = !_isTorchOn;
  const btnEl = document.getElementById('torch-toggle-btn');
  if (_isTorchOn) {
    btnEl?.classList.add('torch-active');
    document.getElementById('torch-icon-off').style.display = 'none';
    document.getElementById('torch-icon-on').style.display = 'block';
  } else {
    btnEl?.classList.remove('torch-active');
    document.getElementById('torch-icon-off').style.display = 'block';
    document.getElementById('torch-icon-on').style.display = 'none';
  }
  updateCameraSettings();
}

/** Toggles camera zoom between 1x and max capability. */
function toggleZoom() {
  if (!_hasZoomCapability) return;
  _isZoomedIn = !_isZoomedIn;
  const btnEl = document.getElementById('zoom-toggle-btn');
  if (_isZoomedIn) {
    btnEl?.classList.add('zoom-active');
    document.getElementById('zoom-icon-in').style.display = 'none';
    document.getElementById('zoom-icon-out').style.display = 'block';
  } else {
    btnEl?.classList.remove('zoom-active');
    document.getElementById('zoom-icon-in').style.display = 'block';
    document.getElementById('zoom-icon-out').style.display = 'none';
  }
  updateCameraSettings();
}

// ─── MANUAL INPUT ─────────────────────────────────────────

/** Manual SKU form submit and retry-camera button. */
function setupManualInput() {
  // Live uppercase: SKUs are always shown and processed in upper case.
  const manualInput = document.getElementById('manual-sku-input');
  if (manualInput) {
    manualInput.addEventListener('input', () => {
      const upper = manualInput.value.toUpperCase();
      if (manualInput.value !== upper) {
        const start = manualInput.selectionStart;
        const end   = manualInput.selectionEnd;
        manualInput.value = upper;
        try { manualInput.setSelectionRange(start, end); } catch (_) { /* unsupported */ }
      }
    });
  }

  document.getElementById('manual-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const sku = document.getElementById('manual-sku-input')?.value.trim().toUpperCase();
    if (!sku) return;
    
    stopScanner();
    showView('loading-view');
    document.getElementById('loading-text').textContent = 'Consultando stock…';
    
    try {
      await queryStock(sku);
    } catch (err) {
      showError(err.message);
    }
  });
  
  // Retry camera
  document.getElementById('retry-camera-btn')?.addEventListener('click', () => {
    startScanner();
  });
}

// ─── QUERY STOCK (+ product metadata) ─────────────────────

/**
 * Core lookup: stock API + product API, EAN→intRef remap, then render or not-found.
 * @param {string} sku - Scanned or typed code
 */
async function queryStock(sku) {
  showView('loading-view');
  document.getElementById('loading-text').textContent = 'Consultando stock…';

  // Normalize to upper-case so the displayed SKU and every downstream lookup
  // are consistent regardless of how the code arrived (scanner, manual typing,
  // suggestion click, size-form change). Catalog adapters already use ilike,
  // but the result-header still echoes whatever string we pass in here.
  const normalizedSku = String(sku || '').trim().toUpperCase();
  const cleanSku = normalizedSku.endsWith('-') ? normalizedSku.slice(0, -1) : normalizedSku;
  const skuForProduct = _pui()?.stripSizeClient(cleanSku) || cleanSku;
  const localParam = _selectedLocal ? `&localId=${encodeURIComponent(_selectedLocal)}` : '';

  try {
    let stockData = await apiFetch(`/api/stock/${encodeURIComponent(normalizedSku)}?store=${_selectedLocal}`);

    let productPayload = null;
    let suggestions = [];
    let colorSuggestions = [];

    // Track the SKU used for rendering (may be remapped if the user scanned an
    // EAN that resolves to a different intRef in the catalog).
    let displaySku = normalizedSku;

    try {
      productPayload = await apiFetch(
        `/api/product/${encodeURIComponent(skuForProduct)}?originalSku=${encodeURIComponent(cleanSku)}${localParam}`
      );
      _lastProductPayload = productPayload;
      suggestions = productPayload.suggested_matches || [];
      colorSuggestions = productPayload.suggested_by_color || [];

      // EAN escaneado → intRef en catálogo: re-consultar stock (FindMyItem_v1)
      const mappedIntRef = productPayload?.exact_match?.intRef
        ? String(productPayload.exact_match.intRef).trim().toUpperCase()
        : null;
      if (
        mappedIntRef &&
        mappedIntRef !== cleanSku
      ) {
        console.log('[STOCK] EAN/SKU mapeado:', cleanSku, '→', mappedIntRef);
        stockData = await apiFetch(
          `/api/stock/${encodeURIComponent(mappedIntRef)}?store=${_selectedLocal}`
        );
        displaySku = mappedIntRef;
      }
    } catch (productErr) {
      console.warn('[PRODUCT] API failed (imagen/precio/sugerencias):', productErr.message);
    }

    const onSelectSuggestion = (nextSku) => queryStock(nextSku);

    if (!stockData || (!stockData.stock && !stockData.family)) {
      showNotFound(displaySku, productPayload, suggestions, colorSuggestions);
      return;
    }

    const detectedSize = stockData.detectedSize || '';

    if (stockData.family && stockData.family.length > 0) {
      const familyHasStock = stockData.family.some(b =>
        Object.values(b.sizes || {}).some(q => parseInt(q, 10) > 0)
      );
      if (!familyHasStock) {
        showNotFound(displaySku, productPayload, suggestions, colorSuggestions);
        return;
      }
      renderFamilyResults(stockData, displaySku, productPayload, suggestions, colorSuggestions);
    } else if (stockData.stock?.length > 0) {
      const singleHasStock = stockData.stock.some(b =>
        parseInt(b.quantity ?? b.stock ?? 0, 10) > 0
      );
      if (!singleHasStock) {
        showNotFound(displaySku, productPayload, suggestions, colorSuggestions);
        return;
      }
      renderSingleResults(stockData, displaySku, productPayload, suggestions, colorSuggestions);
    } else {
      showNotFound(displaySku, productPayload, suggestions, colorSuggestions);
    }
  } catch (err) {
    console.error('[STOCK] Query failed:', err);
    if (err.message.includes('404') || err.message.includes('not found')) {
      showNotFound(normalizedSku, _lastProductPayload, [], []);
    } else {
      showError(err.message);
    }
  }
}

// ─── RENDER SINGLE RESULTS ───────────────────────────────

/** Renders a stock cell. Public links get a tick or blank instead of qty. */
function _renderStockCell(qty, masked) {
  if (masked) {
    return qty > 0
      ? '<span class="stock-tick" aria-label="Disponible">✓</span>'
      : '<span class="stock-blank" aria-hidden="true"></span>';
  }
  return String(qty);
}

/** Per-branch quantity table for a single SKU. */
function renderSingleResults(data, sku, productPayload, suggestions = [], colorSuggestions = []) {
  const displaySku = String(
    productPayload?.exact_match?.sku || productPayload?.exact_match?.intRef || sku
  ).toUpperCase();
  document.getElementById('result-sku').textContent = displaySku;
  
  const tbody = document.getElementById('stock-tbody');
  tbody.innerHTML = '';
  
  const branches = data.stock || [];
  const masked = !!data.maskedQuantities;
  
  branches.forEach(b => {
    const tr = document.createElement('tr');
    const qty = parseInt(b.quantity || b.stock || 0);

    if (qty > 0) tr.classList.add('row-has-stock');

    // Branch name goes via textContent (never innerHTML): it comes from tenant
    // config / the external stock feed, so interpolating it raw would be a DOM
    // XSS sink. The quantity cell's markup is fully app-controlled (qty is an
    // int), so innerHTML there is safe.
    const nameTd = document.createElement('td');
    nameTd.textContent = b.branch || b.name || b.store;

    const qtyTd = document.createElement('td');
    qtyTd.className = qty > 0 ? 'stock-positive' : 'stock-zero';
    qtyTd.innerHTML = _renderStockCell(qty, masked);

    tr.appendChild(nameTd);
    tr.appendChild(qtyTd);
    tbody.appendChild(tr);
  });

  const view = document.getElementById('results-view');
  _pui()?.applyProductHeader(view, displaySku, productPayload);
  _pui()?.renderSuggestions(suggestions, view, 'scan-again-btn', displaySku, data.detectedSize, (s) => queryStock(s));
  _pui()?.renderColorSuggestions(colorSuggestions, view, 'scan-again-btn', displaySku, data.detectedSize, (s) => queryStock(s));
  showView('results-view');
}

// ─── RENDER FAMILY RESULTS ───────────────────────────────

/** Size × store matrix when API returns family mode. */
function renderFamilyResults(data, scannedSku, productPayload, suggestions = [], colorSuggestions = []) {
  const displaySku = String(
    productPayload?.exact_match?.baseSku || productPayload?.exact_match?.sku || scannedSku
  ).toUpperCase();
  // Name goes prominent; the SKU sits below it in a muted tone.
  const productName = productPayload?.exact_match?.name
    || productPayload?.currentFeedInfo?.nombre
    || productPayload?.exact_match?.feedInfo?.nombre
    || '';
  const nameEl = document.getElementById('family-result-name');
  if (nameEl) {
    nameEl.textContent = productName;
    nameEl.classList.toggle('hidden', !productName);
  }
  document.getElementById('family-result-sku').textContent = displaySku.replace(/-$/, '');
  
  const family = data.family;
  const rawSizes = [...new Set(family.flatMap(b => Object.keys(b.sizes || {})))];
  // Sort sizes by real numeric value (half-sizes like 425 = 42.5 slot between
  // 42 and 43) and show the dotted label ("425" → "42.5"). Shared with the
  // public product card so sellers/admins and customers see identical order.
  const sizes = _sortSizesLabelled(rawSizes);
  const sizeLabel = (s) => (window.FindyPublicProduct?.displaySize
    ? window.FindyPublicProduct.displaySize(s)
    : String(s));

  // Detect scanned size
  const scannedSize = data.detectedSize || '';
  
  // Populate header
  const thead = document.getElementById('family-thead-row');
  thead.innerHTML = '<th>Sucursal</th>';
  sizes.forEach(size => {
    const th = document.createElement('th');
    th.textContent = sizeLabel(size);
    th.className = 'size-col';
    if (size === scannedSize) th.classList.add('size-col--detected');
    thead.appendChild(th);
  });
  
  // Populate body
  const tbody = document.getElementById('family-stock-tbody');
  tbody.innerHTML = '';
  
  const masked = !!data.maskedQuantities;

  // Row order:
  //   0. selected store ("here")        — where you're standing
  //   1. stores WITH stock of the target size (only when a size was scanned)
  //   2. everything else
  //   3. warehouse (Central/180)        — always last
  // sort() is stable so ties keep their original order.
  const here = String(_selectedLocal || '');
  const warehouseSet = new Set((_config?.warehouseCodes || []).map(String));
  const hasTargetStock = (b) =>
    scannedSize && parseInt(b.sizes?.[scannedSize] || 0, 10) > 0;
  const _rank = (b) => {
    if (warehouseSet.has(String(b.store))) return 3;     // warehouse last
    if (here && String(b.store) === here) return 0;      // selected store first
    if (hasTargetStock(b)) return 1;                     // has the scanned size
    return 2;                                            // the rest
  };
  const orderedFamily = [...family].sort((a, b) => _rank(a) - _rank(b));

  orderedFamily.forEach(branch => {
    const tr = document.createElement('tr');
    let hasStock = false;
    let hasDetected = false;
    
    const nameTd = document.createElement('td');
    nameTd.className = 'branch-name-cell';
    const fullName = branch.branch || branch.name || '';
    nameTd.textContent = _abbreviateStore(fullName);
    nameTd.title = fullName;
    tr.appendChild(nameTd);

    const isHere = here && String(branch.store) === here;
    if (isHere) tr.classList.add('branch-row--current');
    
    sizes.forEach(size => {
      const qty = parseInt(branch.sizes?.[size] || 0);
      
      const td = document.createElement('td');
      td.className = 'size-col';
      if (masked) {
        td.innerHTML = qty > 0
          ? '<span class="stock-tick" aria-label="Disponible">✓</span>'
          : '';
      } else {
        td.textContent = qty;
      }
      
      if (qty > 0) {
        td.classList.add('stock-positive');
        hasStock = true;
      } else {
        td.classList.add('stock-zero');
      }
      
      if (size === scannedSize) {
        td.classList.add('size-col--detected');
        if (qty > 0) {
          td.classList.add('stock-detected');
          hasDetected = true;
        }
      }
      
      tr.appendChild(td);
    });
    
    if (hasStock) tr.classList.add('row-has-stock');
    if (hasDetected) tr.classList.add('row-has-detected-size');
    tbody.appendChild(tr);
  });
  
  // Info badge
  const info = document.getElementById('family-badge-info');
  if (info) info.textContent = `${sizes.length} talles · ${family.length} sucursales`;
  
  // Populate size select for filter
  const sizeSelect = document.getElementById('family-size-select');
  if (sizeSelect) {
    while (sizeSelect.options.length > 1) sizeSelect.remove(1);
    sizes.forEach(s => {
      const opt = document.createElement('option');
      opt.value = s;
      opt.textContent = sizeLabel(s);
      sizeSelect.appendChild(opt);
    });
    if (scannedSize && sizes.includes(scannedSize)) {
      sizeSelect.value = scannedSize;
    } else {
      sizeSelect.value = '';
    }
  }
  
  const view = document.getElementById('family-results-view');

  // Public (no-login) sessions get an e-commerce-style product card instead of
  // the seller size×store table: big image, name, and size squares coloured by
  // availability (green = this branch, orange = another branch).
  if (window.FindyPublic && window.FindyPublic.isActive && window.FindyPublicProduct) {
    const forcedCode = String(_config?.forcedStoreCode || _selectedLocal || '');
    const forcedName = _storeNameForCode(forcedCode) || (_config?.tenant?.name) || 'esta tienda';
    window.FindyPublicProduct.render(view, data, displaySku, productPayload, forcedCode, forcedName, {
      warehouseCodes: _config?.warehouseCodes || [],
    });
    _pui()?.renderSuggestions(suggestions, view, 'scan-again-family-btn', displaySku, data.detectedSize, (s) => queryStock(s));
    _pui()?.renderColorSuggestions(colorSuggestions, view, 'scan-again-family-btn', displaySku, data.detectedSize, (s) => queryStock(s));
    showView('family-results-view');
    return;
  }

  _pui()?.applyProductHeader(view, displaySku, productPayload);
  _pui()?.renderSuggestions(suggestions, view, 'scan-again-family-btn', displaySku, data.detectedSize, (s) => queryStock(s));
  _pui()?.renderColorSuggestions(colorSuggestions, view, 'scan-again-family-btn', displaySku, data.detectedSize, (s) => queryStock(s));
  showView('family-results-view');
}

// ─── ERROR / NOT FOUND ───────────────────────────────────

/** Zero-stock or unknown SKU panel with optional suggestions. */
function showNotFound(sku, productPayload = null, suggestions = [], colorSuggestions = []) {
  const displaySku = String(sku || '').toUpperCase();
  document.getElementById('notfound-sku').textContent = displaySku;

  const view = document.getElementById('notfound-view');
  if (productPayload) _pui()?.applyProductHeader(view, displaySku, productPayload);
  _pui()?.renderSuggestions(suggestions, view, 'scan-again-notfound-btn', displaySku, null, (s) => queryStock(s));
  _pui()?.renderColorSuggestions(colorSuggestions, view, 'scan-again-notfound-btn', displaySku, null, (s) => queryStock(s));
  showView('notfound-view');
}

/** Generic API/network error panel. */
function showError(msg) {
  document.getElementById('error-message').textContent = msg || 'Error de conexión';
  showView('error-view');
}

// ─── RESULT ACTIONS (scan again, retry) ──────────────────

/** Scan-again buttons, size-select forms → queryStock with base-size suffix. */
function setupResultActions() {
  // All "scan again" buttons
  ['scan-again-btn', 'scan-again-family-btn', 'scan-again-notfound-btn'].forEach(id => {
    document.getElementById(id)?.addEventListener('click', goHome);
  });
  
  // Retry
  document.getElementById('retry-btn')?.addEventListener('click', goHome);

  // Size forms
  document.getElementById('family-size-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const sel = document.getElementById('family-size-select');
    if (!sel || !sel.value) return;
    const currentText = document.getElementById('family-result-sku').textContent.trim();
    const baseSku = _pui()?.stripSizeClient(currentText) || currentText;
    queryStock(`${baseSku}-${sel.value}`);
  });

  document.getElementById('single-size-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const sel = document.getElementById('single-size-select');
    if (!sel || !sel.value) return;
    const currentText = document.getElementById('result-sku').textContent.trim();
    const baseSku = _pui()?.stripSizeClient(currentText) || currentText;
    queryStock(`${baseSku}-${sel.value}`);
  });
}
