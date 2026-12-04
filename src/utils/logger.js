import crypto from 'crypto';

const LOG_LEVEL = process.env.LOG_LEVEL || (process.env.NODE_ENV === 'production' ? 'info' : 'debug');

const LEVELS = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const currentLevelWeight = LEVELS[LOG_LEVEL.toLowerCase()] || 20;

function formatLog({
  level = 'info',
  module = 'ProjectHub',
  reqId = '-',
  user = '-',
  role = '-',
  action = '-',
  entity = '-',
  outcome = 'ok',
  ms = '-',
  msg = '',
}) {
  const time = new Date().toISOString();
  return `[${module}] ${level.toUpperCase()} ${time} reqId=${reqId} user=${user} role=${role} action=${action} entity=${entity} outcome=${outcome} ms=${ms} msg=${msg}`;
}

export const logger = {
  debug: (meta, msg) => {
    if (currentLevelWeight <= LEVELS.debug) {
      console.log(formatLog({ level: 'debug', ...meta, msg: msg || meta.msg }));
    }
  },
  info: (meta, msg) => {
    if (currentLevelWeight <= LEVELS.info) {
      console.log(formatLog({ level: 'info', ...meta, msg: msg || meta.msg }));
    }
  },
  warn: (meta, msg) => {
    if (currentLevelWeight <= LEVELS.warn) {
      console.warn(formatLog({ level: 'warn', ...meta, msg: msg || meta.msg }));
    }
  },
  error: (meta, msg, err) => {
    if (currentLevelWeight <= LEVELS.error) {
      console.error(formatLog({ level: 'error', ...meta, msg: msg || meta.msg }));
      if (err && err.stack) {
        console.error(err.stack);
      }
    }
  },
};

/**
 * Request ID & Context Extraction Middleware
 */
export const requestIdMiddleware = (req, res, next) => {
  const reqId = req.headers['x-request-id'] || crypto.randomUUID();
  req.reqId = reqId;
  req.id = reqId;
  res.setHeader('X-Request-ID', reqId);
  req._startTime = Date.now();
  next();
};

export default logger;
