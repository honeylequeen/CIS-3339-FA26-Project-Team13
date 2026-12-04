// Offline route tests: real route handlers and helpers, controlled dependencies.
// These do not replace live MongoDB/JWT/browser integration checks.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { HttpError } = require('../middleware/errors');
const ORG_A = '111111111111111111111111';
const ORG_B = '222222222222222222222222';
const CLIENT = '333333333333333333333333';
const EVENT = '444444444444444444444444';

function load(file, replacements) {
  const filename = path.resolve(__dirname, '..', file);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  mod.require = (name) => Object.hasOwn(replacements, name) ? replacements[name] : require(Module.createRequire(filename).resolve(name));
  mod._compile(fs.readFileSync(filename, 'utf8'), filename);
  return mod.exports;
}

const mongoose = { Types: { ObjectId: class { constructor(id) { this.id = id; } toString() { return this.id; } } } };
const helpers = load('utils/organization.js', { mongoose });
const auth = load('auth/authMiddleWare.js', {
  jsonwebtoken: {
    verify(token, secret, options) {
      assert.deepEqual(options.algorithms, ['HS256']);
      if (token === 'editor') return { role: 'editor', orgId: ORG_A };
      if (token === 'viewer') return { role: 'viewer', orgId: ORG_A };
      if (token === 'legacy') return { role: 'editor' };
      throw new Error('invalid signature or expired token');
    }
  }
});

function harness(file, models) {
  const routes = [];
  const common = [];
  const router = { use: (...handlers) => common.push(...handlers) };
  for (const method of ['get', 'post', 'put', 'delete']) {
    router[method] = (url, ...handlers) => routes.push({ method, url, handlers });
  }
  load(file, {
    express: { Router: () => router },
    '../models/models': models,
    '../auth/authMiddleWare': auth,
    '../utils/organization': helpers
  });
  return async (method, url, { token = 'editor', params = {}, query = {}, body = {} } = {}) => {
    const route = routes.find((r) => r.method === method && r.url === url);
    assert.ok(route, method + ' ' + url);
    const req = { params, query, body, get: () => token ? 'Bearer ' + token : undefined };
    const res = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this; },
      json(value) { this.body = value; this.finished = true; return this; },
      send(value) { this.body = value; this.finished = true; return this; }
    };
    let error;
    const handlers = [...common, ...route.handlers];
    async function run(index) {
      if (index >= handlers.length || res.finished) return;
      let following;
      await handlers[index](req, res, (err) => {
        if (err) error = err;
        else following = run(index + 1);
      });
      await following;
    }
    await run(0);
    if (error) {
      res.statusCode = error.status || 500;
      res.body = { error: error.message };
    }
    return res;
  };
}

function checkOrg(filter, field = 'org') {
  assert.ok(filter.$and, 'query must use shared organization helper');
  assert.equal(String(filter.$and[1][field]), ORG_A);
  return filter.$and[0];
}

test('tenant filters cannot be overridden and support client arrays', () => {
  const req = { user: { orgId: ORG_A } };
  const scoped = helpers.withOrg({ org: ORG_B }, req);
  assert.equal(String(scoped.$and[1].org), ORG_A);
  assert.equal(scoped.$and[0].org, ORG_B);
  assert.equal(String(helpers.withOrg({}, req, 'orgs').$and[1].orgs), ORG_A);
  assert.throws(() => helpers.withOrg({}, {}), HttpError);
});

test('input helpers reject malformed IDs and ignore ownership/operator updates', () => {
  for (const value of [undefined, {}, 'bad', ['abc']]) assert.throws(() => helpers.objectId(value), HttpError);
  assert.equal(helpers.objectId(CLIENT), CLIENT);
  assert.deepEqual(helpers.fields({ name: 'safe', org: ORG_B, $set: { org: ORG_B } }, ['name']), { name: 'safe' });
  assert.equal(helpers.escapeRegex('a.b[0]'), 'a\\.b\\[0\\]');
});

test('missing, invalid, expired and legacy tokens are rejected', () => {
  for (const token of [null, 'broken', 'expired', 'legacy']) {
    let error;
    auth({ get: () => token && 'Bearer ' + token }, {}, (err) => { error = err; });
    assert.equal(error.status, 401);
  }
});

test('every mutation rejects viewers before executing database operations', async () => {
  const forbiddenDB = new Proxy({}, { get() { throw new Error('Viewer reached database'); } });
  for (const file of ['clients', 'events', 'services']) {
    const request = harness('routes/' + file + '.js', {
      clients: forbiddenDB, events: forbiddenDB, services: forbiddenDB
    });
    for (const [method, url] of [['post', '/'], ['put', '/update/:id'], ['delete', '/:id'],
      ...(file === 'events' ? [['put', '/register'], ['put', '/deregister']] : [])]) {
      assert.equal((await request(method, url, { token: 'viewer' })).statusCode, 403);
    }
  }
});

test('dashboard routes and all lists require authentication', async () => {
  for (const [file, urls] of [
    ['clients', ['/', '/byzip']], ['events', ['/', '/attendance']], ['services', ['/']]
  ]) {
    const request = harness('routes/' + file + '.js', {});
    for (const url of urls) assert.equal((await request('get', url, { token: null })).statusCode, 401);
  }
});

test('client list and ZIP aggregation are scoped to the authenticated organization', async () => {
  const request = harness('routes/clients.js', { clients: {
    find(filter) { checkOrg(filter, 'orgs'); return []; },
    aggregate(pipeline) { checkOrg(pipeline[0].$match, 'orgs'); return []; }
  } });
  assert.deepEqual((await request('get', '/', { token: 'viewer' })).body, []);
  assert.deepEqual((await request('get', '/byzip')).body, []);
});

test('client update ignores organization changes and scopes its write', async () => {
  let update;
  const request = harness('routes/clients.js', { clients: {
    findOneAndUpdate(filter, data, options) {
      assert.equal(checkOrg(filter, 'orgs')._id, CLIENT);
      assert.equal(options.runValidators, true);
      update = data;
      return { _id: CLIENT };
    }
  } });
  const response = await request('put', '/update/:id', {
    params: { id: CLIENT }, body: { firstName: 'Updated', orgs: [ORG_B], $set: { orgs: [ORG_B] } }
  });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(update, { $set: { firstName: 'Updated' } });
});

test('cross-organization or missing client updates return 404', async () => {
  const request = harness('routes/clients.js', { clients: {
    findOneAndUpdate(filter) { checkOrg(filter, 'orgs'); return null; }
  } });
  assert.equal((await request('put', '/update/:id', { params: { id: CLIENT } })).statusCode, 404);
});

test('attendee reads scope both the event and returned clients', async () => {
  const request = harness('routes/events.js', {
    events: { findOne(filter) { checkOrg(filter); return { attendees: [CLIENT] }; } },
    clients: { find(filter) { checkOrg(filter, 'orgs'); return []; } }
  });
  assert.equal((await request('get', '/attendees/:id', { params: { id: EVENT } })).statusCode, 200);
});

function registrationHarness({ missingEvent = false, missingClient = false } = {}) {
  const attendees = new Set();
  let writes = 0;
  const request = harness('routes/events.js', {
    clients: { findOne(filter) {
      checkOrg(filter, 'orgs');
      return missingClient ? null : { _id: CLIENT };
    } },
    events: {
      findOne(filter) { checkOrg(filter); return missingEvent ? null : { _id: EVENT }; },
      updateOne(filter, update) {
        assert.equal(checkOrg(filter)._id, EVENT);
        writes++;
        let modifiedCount;
        if (update.$addToSet) {
          const id = update.$addToSet.attendees;
          modifiedCount = attendees.has(id) ? 0 : 1;
          attendees.add(id);
        } else {
          modifiedCount = attendees.delete(update.$pull.attendees) ? 1 : 0;
        }
        return { matchedCount: 1, modifiedCount };
      }
    }
  });
  return { request, attendees, getWrites: () => writes };
}
const registrationQuery = { event: EVENT, client: CLIENT };

test('foreign or missing records return 404 without registration writes', async () => {
  for (const options of [{ missingEvent: true }, { missingClient: true }]) {
    const h = registrationHarness(options);
    for (const url of ['/register', '/deregister']) {
      assert.equal((await h.request('put', url, { query: registrationQuery })).statusCode, 404);
    }
    assert.equal(h.getWrites(), 0);
  }
});

test('invalid registration identifiers return 400 without querying MongoDB', async () => {
  const request = harness('routes/events.js', {});
  assert.equal((await request('put', '/register', { query: { event: 'bad', client: CLIENT } })).statusCode, 400);
});

test('database failures in async handlers reach the shared error path', async () => {
  const request = harness('routes/clients.js', { clients: { find() { throw new Error('db offline'); } } });
  assert.equal((await request('get', '/')).statusCode, 500);
});

test('login signs a tenant-aware token and hides which credential failed', async () => {
  const cases = [
    { user: null, match: false },
    { user: { _id: CLIENT, username: 'admin', org: ORG_A, role: 'editor', password: 'hash' }, match: false },
    { user: { _id: CLIENT, username: 'admin', org: ORG_A, role: 'editor', password: 'hash' }, match: true }
  ];
  for (const scenario of cases) {
    let login;
    let claims;
    load('routes/users.js', {
      express: { Router: () => ({ post(url, handler) { login = handler; } }) },
            bcryptjs: { compare: async () => scenario.match }, // users.js now uses bcryptjs
      jsonwebtoken: { sign(payload, secret, options) {
        claims = payload;
        assert.equal(options.algorithm, 'HS256');
        assert.equal(options.expiresIn, '1d');
        return 'signed-token';
      } },
      '../models/models': { users: { findOne(query) {
        assert.equal(query.username, 'admin');
        assert.ok(Object.hasOwn(query, 'org'));
        return scenario.user;
      } } }
    });
    let error;
    let result;
    await login({ body: { username: 'admin', password: 'admin' } },
      { json(value) { result = value; } }, (err) => { error = err; });
    if (scenario.match) {
      assert.deepEqual(result, { token: 'signed-token' });
      assert.equal(claims.orgId, ORG_A);
      assert.equal(claims.role, 'editor');
      assert.equal(claims.name, 'admin');
    } else {
      assert.equal(error.status, 401);
      assert.equal(error.message, 'Invalid username or password');
    }
  }
});

test('event creation cannot inject attendees or foreign service references', async () => {
  let created;
  const models = {
    services: { countDocuments(filter) { checkOrg(filter); return 0; } },
    events: { create(data) { created = data; return data; } }
  };
  const request = harness('routes/events.js', models);
  const denied = await request('post', '/', {
    body: { name: 'Event', date: '2026-12-01', services: [CLIENT], org: ORG_B }
  });
  assert.equal(denied.statusCode, 404);
  assert.equal(created, undefined);
  const allowed = await request('post', '/', {
    body: { name: 'Event', date: '2026-12-01', org: ORG_B, attendees: [CLIENT] }
  });
  assert.equal(allowed.statusCode, 200);
  assert.equal(created.org, ORG_A);
  assert.deepEqual(created.attendees, []);
});

test('service update scopes ownership and checks for missing records', async () => {
  const request = harness('routes/services.js', {
    services: { findOneAndUpdate(filter, update) {
      checkOrg(filter);
      assert.deepEqual(update, { $set: { name: 'Changed' } });
      return null;
    } }
  });
  assert.equal((await request('put', '/update/:id', {
    params: { id: CLIENT }, body: { name: 'Changed', org: ORG_B }
  })).statusCode, 404);
});

test('health is public and CORS rejects an unexpected browser origin', () => {
  let health;
  let corsOptions;
  let connected = 1;
  const app = { use() {}, get(url, handler) {
    assert.equal(url, '/health');
    health = handler;
  } };
  const result = load('app.js', {
    express: Object.assign(() => app, { json: () => () => {} }),
    mongoose: { connection: { get readyState() { return connected; } } },
    morgan: () => () => {},
    cors: (options) => { corsOptions = options; return () => {}; },
    dotenv: { config() {} },
    './routes/clients': {}, './routes/events': {}, './routes/org': {},
    './routes/services': {}, './routes/users': {}
  });
  assert.equal(result.app, app);
  let body;
  health({}, { json(value) { body = value; } });
  assert.deepEqual(body, { status: 'ok', db: 'connected' });
  connected = 0;
  health({}, { json(value) { body = value; } });
  assert.deepEqual(body, { status: 'ok', db: 'disconnected' });
  let error;
  corsOptions.origin('https://untrusted.example', (err) => { error = err; });
  assert.equal(error.status, 403);
  corsOptions.origin(undefined, (err, allowed) => {
    assert.equal(err, null);
    assert.equal(allowed, true);
  });
  const previous = process.env.CORS_ORIGIN;
  try {
    process.env.CORS_ORIGIN = 'http://localhost:5173';
    corsOptions.origin(process.env.CORS_ORIGIN, (err, allowed) => {
      assert.equal(err, null);
      assert.equal(allowed, true);
    });
  } finally {
    if (previous === undefined) delete process.env.CORS_ORIGIN;
    else process.env.CORS_ORIGIN = previous;
  }
});

