const jwt = require('jsonwebtoken');
const { HttpError } = require('../middleware/errors');

function requireAuth(req, res, next) {
  const match = /^Bearer ([^\s]+)$/i.exec(req.get('Authorization') || '');
  if (!match) return next(new HttpError(401, 'Authentication required'));
  try {
    const user = jwt.verify(match[1], process.env.JWT_SECRET, { algorithms: ['HS256'] });
    // Old tokens without an organization are intentionally rejected: log in again.
    if (typeof user !== 'object' || !/^[a-f0-9]{24}$/i.test(user.orgId || '') ||
        !['viewer', 'editor'].includes(user.role)) {
      return next(new HttpError(401, 'Invalid or expired session'));
    }
    req.user = user;
    return next();
  } catch {
    return next(new HttpError(401, 'Invalid or expired session'));
  }
}

function requireRole(role) {
  return (req, res, next) => {
    if (!req.user) return next(new HttpError(401, 'Authentication required'));
    if (req.user.role !== role) return next(new HttpError(403, 'Editor access required'));
    return next();
  };
}

// Keep the default export compatible with existing imports.
module.exports = requireAuth;
module.exports.requireAuth = requireAuth;
module.exports.requireRole = requireRole;

