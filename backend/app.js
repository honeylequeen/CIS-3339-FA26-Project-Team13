const express = require('express');
const mongoose = require('mongoose');
const morgan = require('morgan');
const cors = require('cors');
require('dotenv').config();
const { HttpError, errorHandler } = require('./middleware/errors');

const app = express();
// Existing CORS configuration is preserved; restricting it belongs to S1.
app.use(cors({ origin: '*' }));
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
  mongoose.set('strictQuery', false);
  await mongoose.connect(process.env.MONGO_URL);
  return app.listen(process.env.PORT || 3000, () => {
    console.log('API server started');
  });
}

// Tests can import the app without opening a database connection or port.
if (require.main === module) {
  start().catch(() => {
    console.error('Unable to start API; check database configuration');
    process.exitCode = 1;
  });
}
module.exports = { app, start };

