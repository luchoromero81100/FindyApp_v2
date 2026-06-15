/**
 * logger.js — Structured logger compatible with Cloud Logging.
 * Emits JSON to stdout when NODE_ENV=production (Cloud Run picks it up).
 * Emits human-readable lines in development.
 */

'use strict';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const LOG_LEVEL = String(process.env.LOG_LEVEL || 'info').toLowerCase();
const currentLevel = LEVELS[LOG_LEVEL] ?? LEVELS.info;
const isProduction = process.env.NODE_ENV === 'production';

/** Returns true if the given log level meets the configured LOG_LEVEL threshold. */
function canLog(level) {
  return (LEVELS[level] ?? LEVELS.info) >= currentLevel;
}

/**
 * Core logger: JSON in production (Cloud Logging), prefixed lines in development.
 * @param {'debug'|'info'|'warn'|'error'} level
 * @param {...*} args
 */
function log(level, ...args) {
  if (!canLog(level)) return;

  if (isProduction) {
    // Structured JSON for Cloud Logging
    const severity = level.toUpperCase();
    const message = args.map(a => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ');
    const entry = { severity, message, timestamp: new Date().toISOString() };
    console.log(JSON.stringify(entry));
  } else {
    const prefix = `[${level.toUpperCase()}]`;
    if (level === 'error') console.error(prefix, ...args);
    else if (level === 'warn') console.warn(prefix, ...args);
    else console.log(prefix, ...args);
  }
}

module.exports = {
  debug: (...args) => log('debug', ...args),
  info:  (...args) => log('info',  ...args),
  warn:  (...args) => log('warn',  ...args),
  error: (...args) => log('error', ...args),
};
