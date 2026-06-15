/**
 * theme.js — Findy theme controller (light / dark, server-persisted).
 *
 * Two-stage hydration:
 *   1) On boot, this script runs synchronously in <head> and applies the
 *      cached preference from localStorage so the first paint is correct
 *      (no FOUC). For brand-new devices it falls back to the OS scheme.
 *   2) Once the user is authenticated and the bootstrap completes, the
 *      app calls FindyTheme.hydrateFromServer() which reconciles with the
 *      authoritative value stored against the user account. From that
 *      point on, any toggle is mirrored to the backend via PATCH
 *      /me/preferences (debounced) and to localStorage immediately.
 *
 * Public API:
 *   FindyTheme.get()           → 'light' | 'dark'
 *   FindyTheme.set(theme)      → applies + persists locally + queues server
 *   FindyTheme.toggle()        → flips light <-> dark
 *   FindyTheme.onChange(fn)    → fn(theme) on any change
 *   FindyTheme.hydrateFromServer()
 *                              → reconciles local with server (one-shot)
 *   FindyTheme.bindApiClient({ apiFetch, endpoint? })
 *                              → wires the persistence layer; called by
 *                                app.js after auth is ready
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'findy-theme';
  var VALID = { light: 1, dark: 1 };

  // Theme-color meta colors must match --md-surface in each scheme
  // (see styles.css). Kept here so the status bar updates instantly.
  var META_COLOR = {
    light: '#F0EEE6',
    dark:  '#141413'
  };

  var listeners = [];
  var apiClient = null;          // { apiFetch, endpoint } once bound
  var saveDebounceId = null;
  var pendingSaveTheme = null;
  var SAVE_DEBOUNCE_MS = 350;
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function readStored() {
    try {
      var v = localStorage.getItem(STORAGE_KEY);
      return VALID[v] ? v : null;
    } catch (e) {
      return null;
    }
  }

  /**
   * Initial theme = stored choice → falls back to OS preference → 'dark'.
   * No "auto" mode anymore: once a user picks light/dark they keep it.
   */
  function initialTheme() {
    var stored = readStored();
    if (stored) return stored;
    return media && media.matches ? 'dark' : 'dark';
    // Default 'dark' matches the previously deployed UI so existing
    // sessions don't shift on the first load after this rolls out.
  }

  function apply(theme) {
    var resolved = VALID[theme] ? theme : 'dark';
    var root = document.documentElement;
    root.setAttribute('data-theme', resolved);
    // data-theme-pref retained for icon-swap CSS (only 'light' / 'dark' now).
    root.dataset.themePref = resolved;

    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', META_COLOR[resolved]);

    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](resolved); } catch (_) {}
    }
  }

  function persistLocal(theme) {
    try { localStorage.setItem(STORAGE_KEY, theme); } catch (e) {}
  }

  /**
   * Schedules a debounced PATCH /me/preferences. We coalesce rapid
   * toggles into a single network call so a user spamming the switch
   * doesn't generate a cascade of writes.
   */
  function queueServerSave(theme) {
    pendingSaveTheme = theme;
    if (!apiClient) return;  // No client yet — local save is enough.

    if (saveDebounceId) clearTimeout(saveDebounceId);
    saveDebounceId = setTimeout(flushServerSave, SAVE_DEBOUNCE_MS);
  }

  function flushServerSave() {
    saveDebounceId = null;
    var theme = pendingSaveTheme;
    pendingSaveTheme = null;
    if (!theme || !apiClient) return;

    apiClient.apiFetch(apiClient.endpoint, {
      method: 'PATCH',
      body: JSON.stringify({ theme: theme }),
    }).catch(function (err) {
      // Non-fatal: the local copy already reflects the change. We log
      // it so it shows up if devs are watching, then move on.
      // The next successful PATCH (or hydrateFromServer reconcile) will
      // bring backend back in sync.
      if (window.console && console.warn) {
        console.warn('[Theme] Could not persist preference to server:', err.message);
      }
    });
  }

  function set(theme) {
    if (!VALID[theme]) theme = 'dark';
    apply(theme);
    persistLocal(theme);
    queueServerSave(theme);
  }

  function get() {
    var root = document.documentElement;
    var attr = root.getAttribute('data-theme');
    return VALID[attr] ? attr : 'dark';
  }

  function toggle() {
    var next = get() === 'dark' ? 'light' : 'dark';
    set(next);
    return next;
  }

  function onChange(handler) {
    if (typeof handler === 'function') listeners.push(handler);
  }

  /**
   * Wires the persistence layer once the authenticated apiFetch is ready.
   * Safe to call multiple times — the latest binding wins.
   */
  function bindApiClient(opts) {
    if (!opts || typeof opts.apiFetch !== 'function') return;
    apiClient = {
      apiFetch: opts.apiFetch,
      endpoint: opts.endpoint || '/me/preferences',
    };
    // If a user toggled before auth was ready, flush that change now.
    if (pendingSaveTheme) flushServerSave();
  }

  /**
   * Reconciles local state with the user's stored preference.
   * The first authenticated load is when the cross-device value lands.
   */
  function hydrateFromServer() {
    if (!apiClient) return Promise.resolve(get());
    return apiClient.apiFetch(apiClient.endpoint, { method: 'GET' })
      .then(function (data) {
        var serverTheme = data && VALID[data.theme] ? data.theme : null;
        if (serverTheme && serverTheme !== get()) {
          // Server is the source of truth on hydration. Apply silently
          // (no PATCH back — we're aligning with what's already there).
          apply(serverTheme);
          persistLocal(serverTheme);
        }
        return get();
      })
      .catch(function (err) {
        if (window.console && console.warn) {
          console.warn('[Theme] Hydration from server failed:', err.message);
        }
        return get();
      });
  }

  // OS scheme changes only matter if the user has *no* stored preference
  // yet (i.e. they've never toggled). Once they pick something, we
  // respect their choice forever.
  if (media) {
    var mqListener = function () {
      if (!readStored()) apply(initialTheme());
    };
    if (media.addEventListener) media.addEventListener('change', mqListener);
    else if (media.addListener) media.addListener(mqListener);
  }

  // Run immediately so the document gets data-theme before <body> paints.
  apply(initialTheme());

  window.FindyTheme = {
    get: get,
    set: set,
    toggle: toggle,
    onChange: onChange,
    bindApiClient: bindApiClient,
    hydrateFromServer: hydrateFromServer,
  };
})();
