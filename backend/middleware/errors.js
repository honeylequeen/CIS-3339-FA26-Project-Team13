class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const asyncRoute = (handler) => (req, res, next) =>
  Promise.resolve().then(() => handler(req, res, next)).catch(next);

function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  let status = 500;
  let message = 'Internal server error';
  if (err instanceof HttpError) {
    status = err.status;
    message = err.message;
  } else if (err.name === 'ValidationError' || err.name === 'CastError' ||
             err.name === 'StrictModeError') {
    status = 400;
    message = 'Invalid request data';
  } else if (err.code === 11000) {
    status = 400;
    message = 'A record with those values already exists';
  } else if (err.type === 'entity.parse.failed') {
    status = 400;
    message = 'Invalid JSON body';
  } else if (err.type === 'entity.too.large') {
    status = 413;
    message = 'Request body is too large';
  }
  // Never log request headers, bodies, tokens, connection strings, or raw errors.
  if (status === 500) console.error('Unhandled API error');
  return res.status(status).json({ error: message });
}

module.exports = { HttpError, asyncRoute, errorHandler };



