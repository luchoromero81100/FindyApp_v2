/**
 * public-product.js — E-commerce-style product card for public (no-login) links.
 *
 * Replaces the seller-facing size×store table (#family-results-view) with a
 * customer-facing layout when the session is a public link (window.FindyPublic
 * .isActive):
 *
 *   ┌───────────────────────────────────────────────┐
 *   │  [ big image ]   Product name                  │
 *   │                  SKU / price                   │
 *   │                  Talles disponibles:           │
 *   │                  [38][39][40] ...  (squares)   │
 *   └───────────────────────────────────────────────┘
 *
 * Size square colour semantics (matches the design vars in styles.css):
 *   - GREEN  (--md-success): stock available in THIS store (the linked branch)
 *   - ORANGE (--md-warning): no stock here, but available in another branch
 *   - MUTED  (no stock anywhere): rendered faint / struck so the customer sees
 *     the size exists but isn't available
 *
 * The module is a no-op for authenticated sessions; app.js only calls it when
 * window.FindyPublic.isActive is true.
 *
 * Exposed as window.FindyPublicProduct.render(view, data, displaySku, productPayload).
 */

'use strict';

(function () {
  /**
   * Renders the public product card into the given view panel.
   *
   * @param {HTMLElement} view  - the #family-results-view panel
   * @param {Object} data       - legacy stock payload ({ family, detectedSize, ... })
   * @param {string} displaySku - base SKU to show
   * @param {Object|null} productPayload - /api/product response (image/name/price)
   * @param {string} forcedStoreCode - the linked branch code (Tres Cruces, etc.)
   * @param {string} forcedStoreName - human label for the linked branch
   */
  function render(view, data, displaySku, productPayload, forcedStoreCode, forcedStoreName, opts) {
    if (!view) return;

    const options = opts || {};
    const family = Array.isArray(data.family) ? data.family : [];
    const here = String(forcedStoreCode || '');
    const warehouseCodes = (options.warehouseCodes || []).map(String);

    // Collect every size across branches, preserving a stable, natural order.
    const sizes = _sortedSizes(
      [...new Set(family.flatMap(b => Object.keys(b.sizes || {})))]
    );

    // Per-size availability: { size: { here: bool, elsewhere: bool } }
    const availability = {};
    for (const size of sizes) {
      let inHere = false;
      let elsewhere = false;
      for (const branch of family) {
        const qty = parseInt(branch.sizes?.[size] || 0, 10);
        if (qty <= 0) continue;
        if (String(branch.store) === here) inHere = true;
        else elsewhere = true;
      }
      availability[size] = { here: inHere, elsewhere };
    }

    // ── Image / name / price ──────────────────────────────────────────────
    const feedInfo = productPayload?.currentFeedInfo
      || productPayload?.exact_match?.feedInfo
      || null;
    const imageUrl = productPayload?.currentImageUrl
      || productPayload?.exact_match?.imageUrl
      || feedInfo?.imagen
      || '';
    const name = productPayload?.exact_match?.name || feedInfo?.nombre || '';

    const root = _ensureRoot(view);
    root.innerHTML = '';

    // Image column
    const imageCol = document.createElement('div');
    imageCol.className = 'pub-product-image-col';
    if (imageUrl) {
      const img = document.createElement('img');
      img.className = 'pub-product-image';
      img.src = imageUrl;
      img.alt = name || displaySku;
      img.addEventListener('click', () => window.FindyProductUI?.openImageModal?.(imageUrl));
      imageCol.appendChild(img);
    } else {
      const ph = document.createElement('div');
      ph.className = 'pub-product-image pub-product-image--placeholder';
      ph.setAttribute('aria-hidden', 'true');
      imageCol.appendChild(ph);
    }

    // Info column
    const infoCol = document.createElement('div');
    infoCol.className = 'pub-product-info-col';

    if (name) {
      const nameEl = document.createElement('h2');
      nameEl.className = 'pub-product-name';
      nameEl.textContent = name;
      infoCol.appendChild(nameEl);
    }

    const skuEl = document.createElement('p');
    skuEl.className = 'pub-product-sku';
    skuEl.textContent = String(displaySku || '').replace(/-$/, '');
    infoCol.appendChild(skuEl);

    // Price (reuse Fenicio display logic if available)
    const priceMount = document.createElement('div');
    priceMount.className = 'pub-product-prices';
    infoCol.appendChild(priceMount);
    _renderPrice(priceMount, feedInfo);

    // Real product description (the feed's name-placeholder is already filtered
    // out backend-side, so this only renders genuine copy).
    const descText = (feedInfo?.descripcionCorta || '').trim();
    if (descText && !/^caracter[íi]sticas\b/i.test(descText)) {
      const descEl = document.createElement('p');
      descEl.className = 'pub-product-description';
      descEl.textContent = descText;
      infoCol.appendChild(descEl);
    }

    // Sizes
    const sizesWrap = document.createElement('div');
    sizesWrap.className = 'pub-sizes';

    const sizesLabel = document.createElement('p');
    sizesLabel.className = 'pub-sizes-label';
    sizesLabel.textContent = 'Talles disponibles';
    sizesWrap.appendChild(sizesLabel);

    const grid = document.createElement('div');
    grid.className = 'pub-sizes-grid';

    if (sizes.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'pub-sizes-empty';
      empty.textContent = 'Sin talles disponibles.';
      sizesWrap.appendChild(empty);
    } else {
      const detected = data.detectedSize != null ? String(data.detectedSize) : '';
      let detectedShown = false;

      sizes.forEach((size, i) => {
        const a = availability[size];
        const cell = document.createElement('div');
        cell.className = 'pub-size';
        // Per-chip index drives the staggered entrance (see .pub-size in styles.css).
        cell.style.setProperty('--i', i);
        cell.textContent = _displaySize(size);

        if (a.here) {
          cell.classList.add('pub-size--here');
          cell.title = `Disponible en ${forcedStoreName || 'esta tienda'}`;
        } else if (a.elsewhere) {
          cell.classList.add('pub-size--elsewhere');
          cell.title = 'Disponible en otra sucursal';
        } else {
          cell.classList.add('pub-size--none');
          cell.title = 'Sin stock';
        }

        // Blue ring on the size of the scanned tag — same info-blue
        // semantics the seller view uses for "tu talle escaneado".
        if (detected && String(size) === detected) {
          cell.classList.add('pub-size--detected');
          cell.title += ' · el talle que escaneaste';
          detectedShown = true;
        }
        grid.appendChild(cell);
      });
      sizesWrap.appendChild(grid);

      // Legend (the detected entry only when the ring is on screen)
      const legend = document.createElement('div');
      legend.className = 'pub-sizes-legend';
      legend.innerHTML =
        `<span class="pub-legend-item"><span class="pub-legend-swatch pub-legend-swatch--here"></span>` +
        `En ${_escape(forcedStoreName || 'esta tienda')}</span>` +
        `<span class="pub-legend-item"><span class="pub-legend-swatch pub-legend-swatch--elsewhere"></span>` +
        `En otra sucursal</span>` +
        (detectedShown
          ? `<span class="pub-legend-item"><span class="pub-legend-swatch pub-legend-swatch--detected"></span>` +
            `El talle que escaneaste</span>`
          : '');
      sizesWrap.appendChild(legend);
    }

    infoCol.appendChild(sizesWrap);

    root.appendChild(imageCol);
    root.appendChild(infoCol);

    // Collapsible full stock table (no quantities), rendered just below the
    // product card. Lets the customer expand a branch×size availability grid.
    const detectedSize = data.detectedSize != null ? String(data.detectedSize) : '';
    _renderFullTable(view, root, sizes, family, here, forcedStoreName, warehouseCodes, detectedSize);
  }

  /**
   * Builds the "Ver tabla de stock completa" toggle + collapsible table and
   * places it immediately after #pub-product-card in the view. The table shows
   * availability ticks only (quantities are already masked for public links).
   */
  function _renderFullTable(view, root, sizes, family, here, forcedStoreName, warehouseCodes, detectedSize) {
    const warehouseSet = new Set((warehouseCodes || []).map(String));
    const target = detectedSize ? String(detectedSize) : '';
    // Remove a previous instance (re-render on new scan).
    view.querySelector('#pub-full-table-wrap')?.remove();

    const wrap = document.createElement('div');
    wrap.id = 'pub-full-table-wrap';
    wrap.className = 'pub-full-table-wrap';

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'pub-full-table-toggle';
    toggle.setAttribute('aria-expanded', 'false');
    const _label = 'Ver tabla de stock completa';
    toggle.innerHTML = `<span class="pub-full-table-toggle-text">${_label}</span>` +
      `<span class="pub-full-table-chevron" aria-hidden="true">▾</span>`;

    const panel = document.createElement('div');
    panel.className = 'pub-full-table-panel';

    // Inner wrapper is required for the grid-rows collapse animation: the
    // panel animates grid-template-rows 0fr→1fr and the inner element must
    // have overflow:hidden so its content is clipped while collapsing.
    const panelInner = document.createElement('div');
    panelInner.className = 'pub-full-table-panel-inner';
    panel.appendChild(panelInner);

    if (sizes.length === 0 || family.length === 0) {
      panelInner.innerHTML = '<p class="pub-sizes-empty">Sin datos de stock.</p>';
    } else {
      const table = document.createElement('table');
      table.className = 'pub-full-table';

      // Header: Sucursal + one column per size.
      const thead = document.createElement('thead');
      const htr = document.createElement('tr');
      const corner = document.createElement('th');
      corner.textContent = 'Sucursal';
      corner.className = 'pub-full-table-corner';
      htr.appendChild(corner);
      sizes.forEach(size => {
        const th = document.createElement('th');
        th.textContent = _displaySize(size);
        htr.appendChild(th);
      });
      thead.appendChild(htr);
      table.appendChild(thead);

      // Body row order:
      //   0. linked branch (here)
      //   1. branches WITH stock of the target size (only if a size was scanned)
      //   2. the rest
      //   3. warehouse (Central) — always last
      const tbody = document.createElement('tbody');
      const hasTargetStock = (b) =>
        target && parseInt(b.sizes?.[target] || 0, 10) > 0;
      const rank = (b) => {
        if (warehouseSet.has(String(b.store))) return 3; // warehouse last
        if (String(b.store) === here) return 0;          // linked branch first
        if (hasTargetStock(b)) return 1;                 // has the scanned size
        return 2;                                        // the rest
      };
      const ordered = [...family].sort((a, b) => {
        const ra = rank(a);
        const rb = rank(b);
        if (ra !== rb) return ra - rb;
        return String(a.branch || a.name || '').localeCompare(String(b.branch || b.name || ''));
      });

      ordered.forEach(branch => {
        const tr = document.createElement('tr');
        const isHere = String(branch.store) === here;
        const isWarehouse = warehouseSet.has(String(branch.store));
        if (isHere) tr.className = 'pub-full-table-row--here';
        if (isWarehouse) tr.classList.add('pub-full-table-row--warehouse');

        const nameTd = document.createElement('td');
        nameTd.className = 'pub-full-table-branch';
        nameTd.textContent = branch.branch || branch.name || branch.store;
        tr.appendChild(nameTd);

        sizes.forEach(size => {
          const td = document.createElement('td');
          const has = parseInt(branch.sizes?.[size] || 0, 10) > 0;
          if (has) {
            td.className = isHere ? 'pub-cell--here' : 'pub-cell--yes';
            td.innerHTML = '<span aria-label="Disponible">✓</span>';
          } else {
            td.className = 'pub-cell--no';
            td.setAttribute('aria-label', 'Sin stock');
          }
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);

      const scroller = document.createElement('div');
      scroller.className = 'pub-full-table-scroll';
      scroller.appendChild(table);
      panelInner.appendChild(scroller);
    }

    toggle.addEventListener('click', () => {
      const open = !panel.classList.contains('is-open');
      panel.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      toggle.classList.toggle('is-open', open);
    });

    wrap.appendChild(toggle);
    wrap.appendChild(panel);

    // Place right after the product card.
    if (root.nextSibling) {
      view.insertBefore(wrap, root.nextSibling);
    } else {
      view.appendChild(wrap);
    }
  }

  // ── Helpers ────────────────────────────────────────────────────────────

  /**
   * Finds (or creates) the dedicated container for the public card inside the
   * view, hiding the seller-facing table card so only one layout shows.
   */
  function _ensureRoot(view) {
    // Hide the legacy seller card if present.
    view.querySelector('.family-card')?.classList.add('hidden');

    let root = view.querySelector('#pub-product-card');
    if (!root) {
      root = document.createElement('div');
      root.id = 'pub-product-card';
      root.className = 'pub-product-card';
      // Insert at the top of the view, before the "scan again" button.
      view.insertBefore(root, view.firstChild);
    }
    root.classList.remove('hidden');
    return root;
  }

  /** Renders price using the shared product-ui Fenicio formatter when present. */
  function _renderPrice(mount, feedInfo) {
    const pui = window.FindyProductUI;
    if (pui?.getFeedPriceDisplay && feedInfo) {
      const d = pui.getFeedPriceDisplay(feedInfo);
      if (d?.normalPrice) {
        const normal = document.createElement('span');
        normal.className = 'pub-product-price pub-product-price--normal';
        normal.textContent = d.normalPrice;
        mount.appendChild(normal);
        if (d.hasDifferentOffer && d.offerPrice) {
          // Flag the container so the normal price can render faded + struck.
          mount.classList.add('pub-product-prices--has-offer');
          const offer = document.createElement('span');
          offer.className = 'pub-product-price pub-product-price--offer';
          offer.textContent = d.offerPrice;
          mount.appendChild(offer);
        }
        return;
      }
    }
    // No price available: leave empty (customer card looks cleaner without it).
  }

  /**
   * Sorts sizes naturally. Numeric footwear sizes — including half-sizes that
   * Quanam encodes with a trailing 5 (e.g. "425" = 42.5, "305" = 30.5) — are
   * ordered by their real numeric value so 42.5 sits between 42 and 43.
   * Alphabetic sizes (S, M, L…) follow, in a known apparel order.
   */
  function _sortedSizes(sizes) {
    const ORDER = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'];
    const nums = [];
    const words = [];
    for (const s of sizes) {
      if (_isNumericSize(s)) nums.push(s);
      else words.push(s);
    }
    nums.sort((a, b) => _sizeValue(a) - _sizeValue(b));
    words.sort((a, b) => {
      const ia = ORDER.indexOf(String(a).toUpperCase());
      const ib = ORDER.indexOf(String(b).toUpperCase());
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return String(a).localeCompare(String(b));
    });
    return [...nums, ...words];
  }

  /** True for all-digit size codes (whole sizes and trailing-5 half-sizes). */
  function _isNumericSize(s) {
    return /^\d+$/.test(String(s));
  }

  /**
   * Real numeric value of a size code, decoding trailing-5 half-sizes:
   *   "42" → 42, "425" → 42.5, "30" → 30, "305" → 30.5.
   * A 3-digit code ending in 5 is treated as <first two digits>.5; any other
   * all-digit code is its plain integer value.
   */
  function _sizeValue(s) {
    const str = String(s);
    if (/^\d{3}$/.test(str) && str.endsWith('5')) {
      return Number(str.slice(0, 2)) + 0.5;
    }
    return Number(str);
  }

  /**
   * Display label for a size code. Trailing-5 half-size codes become the
   * dotted form customers expect: "425" → "42.5", "305" → "30.5". Everything
   * else is shown verbatim.
   */
  function _displaySize(s) {
    const str = String(s);
    if (/^\d{3}$/.test(str) && str.endsWith('5')) {
      return `${str.slice(0, 2)}.5`;
    }
    return str;
  }

  function _escape(str) {
    return String(str).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  window.FindyPublicProduct = { render, sortSizes: _sortedSizes, displaySize: _displaySize };
})();
