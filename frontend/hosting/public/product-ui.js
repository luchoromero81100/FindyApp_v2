/**
 * product-ui.js — Product presentation helpers (Firebase Hosting build).
 *
 * Parity with Find My Item v1:
 *  - SKU size stripping (client-side)
 *  - Fenicio feed price display (normal / offer)
 *  - Product header (image, price badge, short description)
 *  - Prefix and color suggestion pills with stock badges
 *  - Full-screen image modal
 *
 * Exposed as window.FindyProductUI (IIFE).
 */

'use strict';

window.FindyProductUI = (function() {
  const ALPHA_SIZES = ['XXS', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL', 'SM', 'LXL'];

  /**
   * Strips a known size suffix from SKU (mirrors backend sku.js for UI consistency).
   * @param {string} sku
   * @returns {string} Base SKU without size
   */
  function stripSizeClient(sku) {
    if (!sku) return sku;
    if (/^\d{12,14}$/.test(sku)) return sku;
    if (sku.endsWith('-U')) return sku.slice(0, -2);
    if (sku.endsWith('-OS')) return sku.slice(0, -3);
    const lastH = sku.lastIndexOf('-');
    if (lastH !== -1) {
      const suffix = sku.substring(lastH + 1);
      if (isKnownSize(suffix)) return sku.substring(0, lastH);
    }
    const upper = sku.toUpperCase();
    const compact = upper.match(/^(\d{6,}[A-Z]{1,5})(\d{1,3})$/);
    if (compact && isKnownSize(compact[2])) return sku.slice(0, -compact[2].length);
    const sorted = [...ALPHA_SIZES].sort((a, b) => b.length - a.length);
    for (const s of sorted) {
      if (upper.endsWith(s) && sku.length - s.length >= 4) return sku.slice(0, -s.length);
    }
    return sku;
  }

  /** @param {string} v */
  function isKnownSize(v) {
    if (!v) return false;
    const u = String(v).toUpperCase();
    if (ALPHA_SIZES.includes(u) || u === 'U' || u === 'OS') return true;
    if (/^\d+$/.test(u)) return true;
    return false;
  }

  /** Formats a numeric price for UY locale display. */
  function formatFeedPrice(value) {
    if (value === null || value === undefined) return null;
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    return `$${n.toLocaleString('es-UY')}`;
  }

  /**
   * Builds display strings for normal vs promotional price from Fenicio feedInfo.
   * @param {Object|null} feedInfo
   */
  function getFeedPriceDisplay(feedInfo) {
    if (!feedInfo) return null;
    const baseRaw = Number(feedInfo.precioBase);
    const finalRaw = Number(feedInfo.precioFinal);
    const hasBase = Number.isFinite(baseRaw);
    const hasFinal = Number.isFinite(finalRaw);
    return {
      normalPrice: formatFeedPrice(hasBase ? baseRaw : (hasFinal ? finalRaw : null)),
      offerPrice: formatFeedPrice(hasFinal ? finalRaw : null),
      hasDifferentOffer: hasBase && hasFinal && finalRaw !== baseRaw,
      offerLowerThanNormal: hasBase && hasFinal && finalRaw < baseRaw,
    };
  }

  /** Normalizes feedInfo from API product item (feedInfo or nested price object). */
  function feedInfoFromItem(item) {
    if (!item) return null;
    if (item.feedInfo) return item.feedInfo;
    const p = item.price;
    if (p && (p.base != null || p.final != null)) {
      return {
        precioBase: p.base,
        precioFinal: p.final,
        estaEnSale: p.onSale,
        nombrePromo: p.promoLabel,
      };
    }
    return null;
  }

  /** Appends price spans to a suggestion pill text wrapper. */
  function appendSuggestionPrices(textWrap, feedInfo) {
    if (feedInfo) {
      const priceDisplay = getFeedPriceDisplay(feedInfo);
      const normalEl = document.createElement('span');
      normalEl.className = `suggestion-price suggestion-price--normal${priceDisplay?.hasDifferentOffer && priceDisplay.offerPrice ? ' suggestion-price--normal-with-offer' : ''}`;
      normalEl.textContent = `${priceDisplay?.normalPrice || 'No disponible'}`;
      textWrap.appendChild(normalEl);
      if (priceDisplay?.hasDifferentOffer && priceDisplay.offerPrice) {
        const offerEl = document.createElement('span');
        offerEl.className = `suggestion-price suggestion-price--offer${priceDisplay.offerLowerThanNormal ? ' suggestion-price--offer-lower' : ''}`;
        offerEl.textContent = `${priceDisplay.offerPrice}`;
        textWrap.appendChild(offerEl);
      }
    } else {
      const noPrice = document.createElement('span');
      noPrice.className = 'suggestion-price suggestion-price--normal suggestion-price--muted';
      noPrice.textContent = 'No disponible';
      textWrap.appendChild(noPrice);
    }
  }

  /** Updates price stack inside the main result SKU badge. */
  function updateCurrentPriceInBadge(container, feedInfo) {
    if (!container) return;
    container.querySelectorAll('.result-sku-price-stack, .result-sku-price').forEach(el => el.remove());
    const priceDisplay = getFeedPriceDisplay(feedInfo);
    const stack = document.createElement('div');
    stack.className = 'result-sku-price-stack';
    const normal = document.createElement('span');
    normal.className = `result-sku-price result-sku-price--normal${priceDisplay?.hasDifferentOffer && priceDisplay.offerPrice ? ' result-sku-price--normal-with-offer' : ''}`;
    normal.textContent = `${priceDisplay?.normalPrice || 'No disponible'}`;
    stack.appendChild(normal);
    if (priceDisplay?.hasDifferentOffer && priceDisplay.offerPrice) {
      const offer = document.createElement('span');
      offer.className = `result-sku-price result-sku-price--offer${priceDisplay.offerLowerThanNormal ? ' result-sku-price--offer-lower' : ''}`;
      offer.textContent = `${priceDisplay.offerPrice}`;
      stack.appendChild(offer);
    }
    const mount = container.querySelector('.result-sku-badge-prices') || container;
    mount.appendChild(stack);
  }

  /** Inserts short product description below the SKU badge when available. */
  function updateMainShortDescription(parentView, feedInfo, productName) {
    if (!parentView) return;
    const card = parentView.querySelector('.result-card');
    if (!card) return;
    const existing = card.querySelector('.result-short-description');
    if (existing) existing.remove();

    // Only the real description goes here. We deliberately do NOT fall back to
    // the product name: the name is shown in the SKU badge area, and the feed's
    // placeholder (name echoed into the description) is already filtered out
    // backend-side. So an empty/placeholder description renders nothing.
    const desc = (feedInfo?.descripcionCorta || '').trim();
    if (!desc || /^caracter[ií]sticas\b/i.test(desc)) return;

    const p = document.createElement('p');
    p.className = 'result-short-description';
    p.textContent = desc;
    const badge = card.querySelector('.result-sku-badge');
    if (badge) badge.insertAdjacentElement('afterend', p);
    else card.prepend(p);
  }

  /**
   * Sets product image, prices, and description on a result view panel.
   * @param {HTMLElement} viewEl
   * @param {string} sku
   * @param {Object} productPayload - /api/product response
   */
  function applyProductHeader(viewEl, sku, productPayload) {
    if (!viewEl || !productPayload) return;
    const feedInfo = productPayload.currentFeedInfo || productPayload.exact_match?.feedInfo || null;
    const imageUrl = productPayload.currentImageUrl || productPayload.exact_match?.imageUrl || feedInfo?.imagen;
    const name = productPayload.exact_match?.name || feedInfo?.nombre || null;

    viewEl.querySelectorAll('.result-sku-img').forEach(img => {
      if (imageUrl) {
        img.src = imageUrl;
        img.classList.remove('hidden');
        img.onclick = () => openImageModal(imageUrl);
      } else {
        img.src = '';
        img.classList.add('hidden');
      }
    });

    const badge = viewEl.querySelector('.result-sku-badge');
    if (badge) {
      updateCurrentPriceInBadge(badge, feedInfo);
      updateMainShortDescription(viewEl, feedInfo, name);
    }
  }

  /** Opens full-screen product image modal. */
  function openImageModal(url) {
    const modal = document.getElementById('image-modal');
    const img = document.getElementById('modal-img');
    if (!modal || !img) return;
    img.src = url;
    modal.classList.remove('hidden');
  }

  /** Binds close handlers on #image-modal. */
  function setupImageModal() {
    document.getElementById('modal-close')?.addEventListener('click', () => {
      document.getElementById('image-modal')?.classList.add('hidden');
    });
    document.getElementById('image-modal')?.addEventListener('click', (e) => {
      if (e.target.id === 'image-modal') e.currentTarget.classList.add('hidden');
    });
  }

  /**
   * Renders prefix-based sibling SKU suggestions (size family pills).
   * @param {Array} suggestions
   * @param {HTMLElement} parentView
   * @param {string} beforeBtnId - Insert suggestions before this button id
   * @param {string} currentSku
   * @param {string|null} detectedSize
   * @param {function(string, Array): void} onSelect
   */
  function renderSuggestions(suggestions, parentView, beforeBtnId, currentSku, detectedSize, onSelect) {
    parentView.querySelectorAll('.suggestions-card:not(.color-suggestions-card)')?.forEach(el => el.remove());
    const template = document.getElementById('suggestions-template');
    if (!template) return;

    const clone = template.content.cloneNode(true);
    const btn = document.getElementById(beforeBtnId);
    if (btn) parentView.insertBefore(clone, btn);
    else parentView.appendChild(clone);

    const card = parentView.querySelector('.suggestions-card:not(.color-suggestions-card)');
    const list = card?.querySelector('.suggestions-list');
    if (!list) return;

    const curr = String(currentSku || '').toLowerCase();
    let items = (suggestions || []).filter(s => {
      const ref = String(s.intRef || s.sku || '').toLowerCase();
      return ref && !(curr === ref || curr.startsWith(ref + '-'));
    });

    if (items.length === 0) {
      list.innerHTML = '<p class="product-search-empty">Sin sugerencias adicionales.</p>';
      return;
    }

    items.forEach(item => {
      const skuLabel = item.intRef || item.sku;
      if (!skuLabel) return;
      const btnEl = document.createElement('button');
      btnEl.type = 'button';
      btnEl.className = 'suggestion-pill';

      if (item.imageUrl) {
        const imgWrap = document.createElement('div');
        imgWrap.className = 'suggestion-image-wrap';
        const img = document.createElement('img');
        img.src = item.imageUrl;
        img.className = 'suggestion-image';
        img.alt = item.name || skuLabel;
        imgWrap.appendChild(img);
        btnEl.appendChild(imgWrap);
      }

      const textWrap = document.createElement('div');
      textWrap.className = 'suggestion-text-wrap';
      const parts = [item.name, item.color].filter(Boolean);
      if (parts.length) {
        const nameSpan = document.createElement('span');
        nameSpan.className = 'suggestion-name';
        nameSpan.textContent = parts.join(' | ');
        textWrap.appendChild(nameSpan);
      }
      const skuSpan = document.createElement('span');
      skuSpan.className = 'suggestion-sku';
      skuSpan.textContent = skuLabel;
      textWrap.appendChild(skuSpan);

      appendSuggestionPrices(textWrap, feedInfoFromItem(item));

      if (detectedSize) {
        const badge = document.createElement('span');
        badge.className = 'suggestion-size-badge';
        const sizeLabel = window.FindyPublicProduct?.displaySize
          ? window.FindyPublicProduct.displaySize(detectedSize)
          : detectedSize;
        if (item.hasLocalStock) {
          badge.textContent = `${sizeLabel} disponible`;
          btnEl.classList.add('has-size-stock');
          btnEl.style.order = -2;
        } else {
          badge.textContent = `${sizeLabel} en otro local`;
          badge.classList.add('suggestion-size-badge--warn');
          btnEl.classList.add('no-local-stock');
          btnEl.style.order = -1;
        }
        textWrap.appendChild(badge);
      }

      btnEl.appendChild(textWrap);
      btnEl.addEventListener('click', () => {
        let q = skuLabel;
        if (detectedSize && !q.endsWith('-')) q += '-' + detectedSize;
        onSelect(q, item.children);
      });
      list.appendChild(btnEl);
    });
  }

  /**
   * Renders same-category alternate color suggestions.
   * Same parameters as renderSuggestions.
   */
  function renderColorSuggestions(colorSuggestions, parentView, beforeBtnId, currentSku, detectedSize, onSelect) {
    parentView.querySelectorAll('.color-suggestions-card')?.forEach(el => el.remove());
    if (!colorSuggestions?.length) return;

    const curr = String(currentSku || '').toLowerCase();
    const items = colorSuggestions.filter(s => {
      const ref = String(s.intRef || s.sku || '').toLowerCase();
      return ref && !(curr === ref || curr.startsWith(ref + '-'));
    });
    if (!items.length) return;

    const template = document.getElementById('color-suggestions-template');
    if (!template) return;
    const clone = template.content.cloneNode(true);
    const btn = document.getElementById(beforeBtnId);
    if (btn) parentView.insertBefore(clone, btn);
    else parentView.appendChild(clone);

    const list = parentView.querySelector('.color-suggestions-card .suggestions-list');
    items.forEach(item => {
      const skuLabel = item.intRef || item.sku;
      if (!skuLabel) return;
      const btnEl = document.createElement('button');
      btnEl.type = 'button';
      btnEl.className = 'suggestion-pill color-pill';
      if (item.imageUrl) {
        const imgWrap = document.createElement('div');
        imgWrap.className = 'suggestion-image-wrap';
        const img = document.createElement('img');
        img.src = item.imageUrl;
        img.className = 'suggestion-image';
        img.alt = item.name || skuLabel;
        imgWrap.appendChild(img);
        btnEl.appendChild(imgWrap);
      }
      const textWrap = document.createElement('div');
      textWrap.className = 'suggestion-text-wrap';
      if (item.name || item.color) {
        const nameSpan = document.createElement('span');
        nameSpan.className = 'suggestion-name';
        nameSpan.textContent = [item.name, item.color].filter(Boolean).join(' | ');
        textWrap.appendChild(nameSpan);
      }
      const skuSpan = document.createElement('span');
      skuSpan.className = 'suggestion-sku';
      skuSpan.textContent = skuLabel;
      textWrap.appendChild(skuSpan);

      appendSuggestionPrices(textWrap, feedInfoFromItem(item));

      if (detectedSize) {
        const badge = document.createElement('span');
        badge.className = 'suggestion-size-badge';
        const sizeLabel = window.FindyPublicProduct?.displaySize
          ? window.FindyPublicProduct.displaySize(detectedSize)
          : detectedSize;
        if (item.hasLocalStock) {
          badge.textContent = `${sizeLabel} disponible`;
          btnEl.classList.add('has-size-stock');
          btnEl.style.order = -2;
        } else {
          badge.textContent = `${sizeLabel} en otro local`;
          badge.classList.add('suggestion-size-badge--warn');
          btnEl.classList.add('no-local-stock');
          btnEl.style.order = -1;
        }
        textWrap.appendChild(badge);
      }

      btnEl.appendChild(textWrap);
      btnEl.addEventListener('click', () => {
        let q = skuLabel;
        if (detectedSize && !q.endsWith('-')) q += '-' + detectedSize;
        onSelect(q, item.children);
      });
      list?.appendChild(btnEl);
    });
  }

  return {
    stripSizeClient,
    applyProductHeader,
    renderSuggestions,
    renderColorSuggestions,
    setupImageModal,
    openImageModal,
    getFeedPriceDisplay,
  };
})();
