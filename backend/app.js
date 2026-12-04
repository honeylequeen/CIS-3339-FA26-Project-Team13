const express = require('express');
const mongoose = require('mongoose');
const morgan = require('morgan');
const cors = require('cors');
require('dotenv').config();
const { HttpError, errorHandler } = require('./middleware/errors');

const app = express();
app.use(cors({
  origin(origin, callback) {
    // CLI clients send no Origin. Browser requests must match the configured UI.
    if (!origin || origin === process.env.CORS_ORIGIN) return callback(null, true);
    return callback(new HttpError(403, 'Origin not allowed'));
  }
}));
app.use(express.json());
app.use(morgan('dev'));

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    db: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected'
  });
});

app.use('/clients', require('./routes/clients'));
app.use('/events', require('./routes/events'));
app.use('/org', require('./routes/org'));
app.use('/services', require('./routes/services'));
app.use('/users', require('./routes/users'));
app.use((req, res, next) => next(new HttpError(404, 'Route not found')));
app.use(errorHandler);

async function start() {
  for (const key of ['MONGO_URL', 'ORG_ID', 'JWT_SECRET', 'CORS_ORIGIN']) {
    if (!process.env[key]) throw new Error('Missing configuration');
  }
  if (!/^[a-f0-9]{24}$/i.test(process.env.ORG_ID)) throw new Error('Invalid organization');
  const origin = new URL(process.env.CORS_ORIGIN);
  if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== process.env.CORS_ORIGIN) {
    throw new Error('CORS_ORIGIN must be one exact origin without a trailing slash');
  }
  mongoose.set('strictQuery', false);
  await mongoose.connect(process.env.MONGO_URL);
  return app.listen(process.env.PORT || 3000, () => {
    console.log('API server started');
  });
}

// Importing the application in tests never opens a database connection or port.
if (require.main === module) {
  start().catch(() => {
    console.error('Unable to start API; check database configuration');
    process.exitCode = 1;
  });
}

module.exports = { app, start };

