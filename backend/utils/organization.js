const mongoose = require('mongoose');
const { HttpError } = require('../middleware/errors');

function withOrg(filter, req, field = 'org') {
  if (!req.user || !/^[a-f0-9]{24}$/i.test(req.user.orgId || '')) {
    throw new HttpError(401, 'Authentication required');
  }
  // Cast explicitly: Mongoose does not cast values inside aggregation pipelines.
  const orgId = new mongoose.Types.ObjectId(req.user.orgId);
  // $and prevents a supplied filter from overriding the tenant constraint.
  return { $and: [filter, { [field]: orgId }] };
}

function objectId(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{24}$/i.test(value)) {
    throw new HttpError(400, 'Invalid record ID');
  }
  return value;
}

function fields(body, names) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Expected a JSON object');
  }
  const result = {};
  for (const name of names) {
    if (Object.prototype.hasOwnProperty.call(body, name)) result[name] = body[name];
  }
  return result;
}

const escapeRegex = (value) => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

module.exports = { withOrg, objectId, fields, escapeRegex };

