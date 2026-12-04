const express = require('express');
// bcryptjs is the same bcrypt hashing in plain JavaScript. The native 'bcrypt'
// package needs C++ build tools and failed to install on Windows with Node 22.
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { users } = require('../models/models');
const { HttpError, asyncRoute } = require('../middleware/errors');
const router = express.Router();

router.post('/login', asyncRoute(async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' ||
      !username || !password || password.length > 1024) {
    throw new HttpError(400, 'Username and password are required');
  }
  const user = await users.findOne({ username, org: process.env.ORG_ID });
  if (!user || !(await bcrypt.compare(password, user.password))) {
    throw new HttpError(401, 'Invalid username or password');
  }
  if (!user.org || !['viewer', 'editor'].includes(user.role)) {
    throw new HttpError(401, 'Invalid username or password');
  }
  const token = jwt.sign({
    sub: String(user._id),
    name: user.username,
    role: user.role,
    orgId: String(user.org)
  }, process.env.JWT_SECRET, { algorithm: 'HS256', expiresIn: '1d' });
  res.json({ token });
}));

module.exports = router;

