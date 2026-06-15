/**
 * feedback.routes.js — POST /api/feedback
 *
 * Records a free-text suggestion submitted by an authenticated seller/admin
 * from the home-screen "¿Tenés una sugerencia?" form.
 *
 * The tenant (empresa) and role are derived server-side from req.tenantContext
 * (never trusted from the client). Only the author name and the message come
 * from the request body.
 *
 * Mounted on the protected router, so any authenticated tenant member (seller
 * or admin) can submit — no extra permission required.
 */

'use strict';

const router = require('express').Router();
const { insertSuggestion } = require('../db/queries/userSuggestions');
const logger = require('../utils/logger');

const NAME_MAX = 80;
const MESSAGE_MAX = 2000;

router.post('/', async (req, res) => {
  const ctx = req.tenantContext;
  if (!ctx || !ctx.client || !ctx.user) {
    return res.status(401).json({ error: 'No autenticado' });
  }

  const authorName = String(req.body?.name ?? '').trim();
  const message    = String(req.body?.message ?? '').trim();

  if (!authorName) {
    return res.status(400).json({ error: 'El nombre es requerido' });
  }
  if (authorName.length > NAME_MAX) {
    return res.status(400).json({ error: `El nombre no puede superar ${NAME_MAX} caracteres` });
  }
  if (!message) {
    return res.status(400).json({ error: 'La sugerencia no puede estar vacía' });
  }
  if (message.length > MESSAGE_MAX) {
    return res.status(400).json({ error: `La sugerencia no puede superar ${MESSAGE_MAX} caracteres` });
  }

  try {
    const row = await insertSuggestion({
      clientId:   ctx.client.id,
      appUserId:  ctx.user.id,
      role:       ctx.user.role,
      authorName,
      message,
    });
    return res.status(201).json({ ok: true, id: row?.id ?? null });
  } catch (err) {
    logger.error('[FEEDBACK] Error saving suggestion:', err.message);
    return res.status(500).json({ error: 'No se pudo guardar la sugerencia' });
  }
});

module.exports = router;
