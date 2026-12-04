import { logger } from '../utils/logger.js';

export const errorHandler = (err, req, res, next) => {
  const duration = req._startTime ? Date.now() - req._startTime : '-';
  const isProd = process.env.NODE_ENV === 'production';

  let statusCode = err.statusCode || err.status || (res.statusCode !== 200 ? res.statusCode : 500);
  let message = err.message || 'Internal Server Error';

  // Handle Multer upload errors
  if (err.name === 'MulterError') {
    statusCode = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
  }

  // Handle Mongoose validation & cast errors
  if (err.name === 'ValidationError') {
    statusCode = 400;
    message = Object.values(err.errors)
      .map((val) => val.message)
      .join(', ');
  } else if (err.name === 'CastError') {
    statusCode = 400;
    message = `Invalid value for ${err.path || 'parameter'}.`;
  }

  // Handle Mongoose duplicate key
  if (err.code === 11000) {
    statusCode = 400;
    const field = Object.keys(err.keyValue || {})[0] || 'field';
    message = `Duplicate value entered for ${field}. Please use another value.`;
  }

  // Handle JWT errors
  if (err.name === 'JsonWebTokenError') {
    statusCode = 401;
    message = 'Invalid token. Authorization denied.';
  } else if (err.name === 'TokenExpiredError') {
    statusCode = 401;
    message = 'Token expired. Please log in again.';
  }

  const meta = {
    reqId: req.reqId || '-',
    user: req.user?._id || '-',
    role: req.user?.role || '-',
    action: `${req.method} ${req.path}`,
    outcome: statusCode >= 500 ? 'error' : 'client_error',
    status: statusCode,
    ms: duration,
  };

  if (statusCode >= 500) {
    logger.error(meta, `Server Error: ${err.message}`, err);
  } else {
    logger.warn(meta, `${statusCode} ${message}`);
  }

  const payload = {
    success: false,
    message: isProd && statusCode >= 500 ? 'Internal Server Error' : message,
    reqId: req.reqId,
  };

  if (!isProd) {
    payload.stack = err.stack;
  }

  res.status(statusCode).json(payload);
};
