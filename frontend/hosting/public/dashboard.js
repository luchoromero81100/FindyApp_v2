/**
 * dashboard.js — Admin usage analytics panel (Firebase Hosting build).
 *
 * Visible only when bootstrap returns user.role === 'admin'.
 * Sellers, managers, and public-link visitors must not see the entry point.
 * The backend enforces the same rule via requireRole('admin') on /api/dashboard/stats.
 * Fetches GET /api/dashboard/stats and renders totals, per-store breakdown,
 * top scanned sizes, top SKUs, and most active users.
 */

'use strict';

window.FindyDashboard = (function() {

  // Mirror of the backend retention window (database/supabase/06-retention-policy.sql).
  // We use this for the date-range guards (min picker date, max range width).
  const RETENTION_MONTHS = 7;
  const RETENTION_DAYS   = RETENTION_MONTHS * 31; // 217 days, matches the cron policy

  /** @param {string} id */
  function el(id) { return document.getElementById(id); }

  /** Formats a Date as YYYY-MM-DD (local time). */
  function ymd(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  /**
   * Renders a list of dashboard rows into a <ul> with a "Ver más" toggle.
   * Shows the first `previewCount` rows by default; the rest sit hidden
   * behind a button at the bottom of the list. Click reveals them and
   * the button label flips to "Ver menos".
   *
   * @param {HTMLUListElement|null} ul
   * @param {Array} rows
   * @param {function(Object, number): string} mapRow - Returns inner HTML per row
   * @param {number} [previewCount=5] - How many to show before the toggle
   */
  function renderList(ul, rows, mapRow, previewCount = 5) {
    if (!ul) return;
    ul.innerHTML = '';

    if (!rows?.length) {
      ul.innerHTML = '<li class="dashboard-list-empty">Sin datos en este período</li>';
      return;
    }

    rows.forEach((row, i) => {
      const li = document.createElement('li');
      li.className = 'dashboard-list-item';
      // Items past the preview window start hidden until the user clicks
      // "Ver más". CSS controls visibility via the .is-overflow class so
      // we can swap it back via JS without re-rendering.
      if (i >= previewCount) {
        li.classList.add('dashboard-list-item--overflow', 'hidden');
      }
      li.innerHTML = mapRow(row, i);
      ul.appendChild(li);
    });

    // Only attach the toggle when there's actually something to hide.
    if (rows.length > previewCount) {
      const toggleLi = document.createElement('li');
      toggleLi.className = 'dashboard-list-toggle';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'dashboard-list-toggle-btn';
      btn.textContent = `Ver más (${rows.length - previewCount})`;
      btn.setAttribute('aria-expanded', 'false');

      btn.addEventListener('click', () => {
        const expanded = btn.getAttribute('aria-expanded') === 'true';
        const nextState = !expanded;
        btn.setAttribute('aria-expanded', String(nextState));

        ul.querySelectorAll('.dashboard-list-item--overflow').forEach((item) => {
          item.classList.toggle('hidden', !nextState);
        });

        btn.textContent = nextState
          ? 'Ver menos'
          : `Ver más (${rows.length - previewCount})`;
      });

      toggleLi.appendChild(btn);
      ul.appendChild(toggleLi);
    }
  }

  /** Populates dashboard DOM from API stats payload. */
  function renderStats(data) {
    const totals = data.totals || {};
    const total  = totals.total_events    ?? 0;
    const scans  = totals.stock_lookups   ?? 0;
    const search = totals.product_searches ?? 0;

    el('dash-total').textContent    = String(total);
    el('dash-scans').textContent    = String(scans);
    el('dash-searches').textContent = String(search);

    // The KPI cards for Escaneos/Búsquedas already say what they are via
    // their own subtitles. We keep the period summary only on the "Usos
    // totales" card to avoid repeating the same range three times.
    el('dash-total-sub').textContent = _periodSummary(data);

    renderList(el('dash-by-store'), data.byStore, (r) =>
      `<span class="dashboard-list-label">${escapeHtml(r.store_name || r.store_code)}</span>` +
      `<span class="dashboard-list-value">${r.count}</span>`
    );

    renderList(el('dash-top-sizes'), data.topSizes, (r) =>
      `<span class="dashboard-list-label">Talle ${escapeHtml(r.size)}</span>` +
      `<span class="dashboard-list-value">${r.count}</span>`
    );

    renderList(el('dash-top-users'), data.topUsers, (r, i) =>
      `<span class="dashboard-list-rank">#${i + 1}</span>` +
      `<span class="dashboard-list-label">${escapeHtml(r.display_name || r.email)}</span>` +
      `<span class="dashboard-list-value">${r.count}</span>`
    );

    // Top SKUs are aggregated at the BASE level by the backend (size/color
    // stripped, EAN scans mapped to intRef). The list shows the canonical
    // base SKU even when the original scan was a sized variant or an EAN.
    renderList(el('dash-top-skus'), data.topSkus, (r, i) =>
      `<span class="dashboard-list-rank">#${i + 1}</span>` +
      `<span class="dashboard-list-label dashboard-list-label--mono">${escapeHtml(r.sku)}</span>` +
      `<span class="dashboard-list-value">${r.count}</span>`
    );
  }

  /**
   * Builds the line under the big "Usos totales" number. Adapts to whether
   * the backend echoed back ISO bounds (range mode) or just `periodDays`
   * (legacy mode).
   */
  function _periodSummary(data) {
    const days = data.periodDays || 30;

    if (data.periodFrom && data.periodTo) {
      const from = new Date(data.periodFrom);
      const to   = new Date(data.periodTo);
      const fmt  = (d) => d.toLocaleDateString('es-UY', { day: '2-digit', month: '2-digit', year: 'numeric' });
      const sameDay = ymd(from) === ymd(to);
      return sameDay ? `el ${fmt(from)}` : `${fmt(from)} – ${fmt(to)}`;
    }
    return `${days} días`;
  }

  /** Escapes HTML to prevent XSS in dashboard labels. */
  function escapeHtml(s) {
    return String(s ?? '').replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
    );
  }

  /**
   * Calls the backend with a parameter object. Caller decides whether to
   * pass `days` (legacy) or `from`/`to` (range mode).
   *
   * @param {Object} params
   * @param {number} [params.days]
   * @param {string} [params.from] - YYYY-MM-DD
   * @param {string} [params.to]   - YYYY-MM-DD
   */
  async function load(params) {
    const loading = el('dashboard-loading');
    const panels  = el('dashboard-panels');
    const errEl   = el('dashboard-error');

    loading?.classList.remove('hidden');
    panels?.classList.add('hidden');
    errEl?.classList.add('hidden');

    const qs = new URLSearchParams();
    if (params?.days) qs.set('days', String(params.days));
    if (params?.from) qs.set('from', params.from);
    if (params?.to)   qs.set('to',   params.to);

    try {
      const data = await window.apiFetch(`/api/dashboard/stats?${qs.toString()}`);
      renderStats(data);
      panels?.classList.remove('hidden');
    } catch (err) {
      if (errEl) {
        errEl.textContent = err.message || 'No se pudieron cargar las estadísticas';
        errEl.classList.remove('hidden');
      }
    } finally {
      loading?.classList.add('hidden');
    }
  }

  /**
   * Returns from/to YYYY-MM-DD strings for a preset name.
   *
   *   'today'      → today only (single-day range)
   *   'yesterday'  → yesterday only
   *   '7' / '30'   → last N days through today
   *
   * Unknown presets fall back to last 30 days.
   */
  function rangeFromPreset(preset) {
    const today = new Date();
    if (preset === 'today') {
      return { from: ymd(today), to: ymd(today) };
    }
    if (preset === 'yesterday') {
      const y = new Date(today);
      y.setDate(y.getDate() - 1);
      return { from: ymd(y), to: ymd(y) };
    }
    const days = Math.max(1, Number(preset) || 30);
    const from = new Date(today);
    from.setDate(from.getDate() - (days - 1));
    return { from: ymd(from), to: ymd(today) };
  }

  /** Initial bounds for the date pickers: 7 months ago → today. */
  function _setupCustomRangeDefaults() {
    const today = new Date();
    const earliest = new Date(today);
    earliest.setDate(earliest.getDate() - RETENTION_DAYS);

    const fromInput = el('dashboard-from');
    const toInput   = el('dashboard-to');

    if (fromInput) {
      fromInput.min = ymd(earliest);
      fromInput.max = ymd(today);
      if (!fromInput.value) {
        const defaultFrom = new Date(today);
        defaultFrom.setDate(defaultFrom.getDate() - 30);
        fromInput.value = ymd(defaultFrom);
      }
    }
    if (toInput) {
      toInput.min = ymd(earliest);
      toInput.max = ymd(today);
      if (!toInput.value) toInput.value = ymd(today);
    }
  }

  /**
   * Validates the custom range. Returns either { ok: true, params } or
   * { ok: false, message } with a user-facing reason.
   */
  function _validateCustomRange(fromStr, toStr) {
    if (!fromStr || !toStr) {
      return { ok: false, message: 'Elegí ambas fechas.' };
    }
    const from = new Date(fromStr);
    const to   = new Date(toStr);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      return { ok: false, message: 'Las fechas no son válidas.' };
    }
    if (from > to) {
      return { ok: false, message: '"Desde" no puede ser posterior a "Hasta".' };
    }

    const today = new Date();
    today.setHours(23, 59, 59, 999);
    if (to > today) {
      return { ok: false, message: 'No podés elegir una fecha futura.' };
    }

    const earliest = new Date();
    earliest.setHours(0, 0, 0, 0);
    earliest.setDate(earliest.getDate() - RETENTION_DAYS);
    if (from < earliest) {
      return { ok: false, message: `Solo guardamos los últimos ${RETENTION_MONTHS} meses.` };
    }

    const spanDays = Math.floor((to - from) / (24 * 60 * 60 * 1000));
    if (spanDays > RETENTION_DAYS) {
      return { ok: false, message: `El rango no puede superar los ${RETENTION_MONTHS} meses.` };
    }

    return { ok: true, params: { from: fromStr, to: toStr } };
  }

  /** Wires dashboard button, back navigation, preset buttons and custom range. */
  function setup(role) {
    const btn = el('menu-dashboard-btn');
    if (!btn) return;

    // Dashboard is admin-only. Sellers and managers don't see the entry,
    // and public-link visitors never see the hamburger menu at all.
    const isPublic = !!(window.FindyPublic && window.FindyPublic.isActive);
    if (role === 'admin' && !isPublic) {
      btn.classList.remove('hidden');
    } else {
      btn.classList.add('hidden');
    }

    btn.addEventListener('click', () => {
      // Close hamburger menu before navigating
      const dropdown = document.getElementById('hamburger-dropdown');
      const overlay  = document.getElementById('hamburger-overlay');
      if (dropdown) dropdown.classList.add('hidden');
      if (overlay)  overlay.classList.add('hidden');
      document.getElementById('hamburger-btn')?.setAttribute('aria-expanded', 'false');

      if (window.showScreen) window.showScreen('dashboard');
      _setupCustomRangeDefaults();

      // Default initial load: whichever preset is currently marked active.
      const active = document.querySelector('.dashboard-preset-btn--active');
      const preset = active?.dataset.preset || '30';
      const range  = rangeFromPreset(preset);
      _writeRange(range);
      load(range);
    });

    el('dashboard-back-btn')?.addEventListener('click', () => {
      if (window.showScreen) window.showScreen('home');
    });

    const rangeHint = el('dashboard-range-hint');

    function showHint(message) {
      if (!rangeHint) return;
      if (!message) {
        rangeHint.classList.add('hidden');
        rangeHint.textContent = '';
        return;
      }
      rangeHint.textContent = message;
      rangeHint.classList.remove('hidden');
    }

    // Preset buttons: write the corresponding range into the date inputs,
    // mark the clicked button active, fire load(). Manual edits to the
    // inputs (or pressing Aplicar) will deactivate all presets.
    document.querySelectorAll('.dashboard-preset-btn').forEach((preBtn) => {
      preBtn.addEventListener('click', () => {
        const preset = preBtn.dataset.preset;
        const range  = rangeFromPreset(preset);
        _writeRange(range);
        _markActivePreset(preBtn);
        showHint('');
        load(range);
      });
    });

    // Manual edits: clear the active preset (so the highlight doesn't
    // lie about what the user is actually viewing).
    [el('dashboard-from'), el('dashboard-to')].forEach((input) => {
      input?.addEventListener('change', () => _markActivePreset(null));
    });

    el('dashboard-apply-range')?.addEventListener('click', () => {
      const fromStr = el('dashboard-from')?.value;
      const toStr   = el('dashboard-to')?.value;
      const result  = _validateCustomRange(fromStr, toStr);

      if (!result.ok) {
        showHint(result.message);
        return;
      }
      showHint('');
      // If the manual range happens to match a preset, keep that preset
      // marked active so the highlight stays consistent.
      _maybeReactivateMatchingPreset(result.params);
      load(result.params);
    });
  }

  /** Writes a {from, to} range into the two date inputs. */
  function _writeRange(range) {
    const fromInput = el('dashboard-from');
    const toInput   = el('dashboard-to');
    if (fromInput) fromInput.value = range.from;
    if (toInput)   toInput.value   = range.to;
  }

  /** Marks a single preset button active (or none if `btn` is null). */
  function _markActivePreset(btn) {
    document.querySelectorAll('.dashboard-preset-btn').forEach((b) => {
      b.classList.toggle('dashboard-preset-btn--active', b === btn);
    });
  }

  /** Activates the preset whose computed range matches the current inputs. */
  function _maybeReactivateMatchingPreset({ from, to }) {
    const presets = document.querySelectorAll('.dashboard-preset-btn');
    for (const b of presets) {
      const r = rangeFromPreset(b.dataset.preset);
      if (r.from === from && r.to === to) {
        _markActivePreset(b);
        return;
      }
    }
    _markActivePreset(null);
  }

  return { setup, load };
})();
