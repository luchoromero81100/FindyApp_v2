/**
 * server.js — HTTP server entry point.
 * Loads env, connects to DB (optional pre-check), then starts listening.
 */

'use strict';

// Hot-path startup timing. Cloud Run requires the server to bind on $PORT
// quickly; everything that isn't strictly required for that should be lazy.
const _startupT0 = Date.now();

require('dotenv').config();

const env    = require('./config/env');
const logger = require('./utils/logger');
const app    = require('./app');

const PORT = env.PORT;

app.listen(PORT, () => {
  const ms = Date.now() - _startupT0;
  logger.info(`[SERVER] Findy running on port ${PORT} (${env.NODE_ENV}) — startup ${ms}ms`);
});
