/**
 * publicLinks.js — Database queries for public (no-login) link slugs.
 */

'use strict';

const { queryOne } = require('../pool');

/**
 * Looks up an enabled public link by its slug, joined with the tenant client
 * row so callers get everything needed to bootstrap a public session in one
 * round trip.
 *
 * @param {string} slug
 * @returns {Promise<{
 *   id: string,
 *   slug: string,
 *   client_id: string,
 *   store_code: string,
 *   actor_label: string,
 *   app_user_id: string|null,
 *   enabled: boolean,
 *   client_slug: string,
 *   client_name: string,
 *   client_logo_url: string|null,
 *   client_logo_url_light: string|null,
 *   client_theme_color: string|null,
 *   client_active: boolean,
 * }|null>}
 */
async function getPublicLinkBySlug(slug) {
  return queryOne(
    `SELECT
       pl.id,
       pl.slug,
       pl.client_id,
       pl.store_code,
       pl.actor_label,
       pl.app_user_id,
       pl.enabled,
       c.slug           AS client_slug,
       c.name           AS client_name,
       c.logo_url       AS client_logo_url,
       c.logo_url_light AS client_logo_url_light,
       c.theme_color    AS client_theme_color,
       c.active         AS client_active
     FROM public_links pl
     JOIN clients c ON c.id = pl.client_id
     WHERE pl.slug = $1`,
    [slug]
  );
}

module.exports = { getPublicLinkBySlug };
