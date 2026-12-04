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

test('repeated registration has one attendee and the exact success message', async () => {
  const { request, attendees } = registrationHarness();
  const first = await request('put', '/register', { query: registrationQuery });
  assert.equal(first.statusCode, 200);
  assert.deepEqual(first.body, { eventId: EVENT, clientId: CLIENT });
  const second = await request('put', '/register', { query: registrationQuery });
  assert.equal(second.statusCode, 200);
  assert.deepEqual(second.body, { message: 'Already registered' });
  assert.equal(attendees.size, 1);
});

test('concurrent registration requests use atomic set membership', async () => {
  const { request, attendees } = registrationHarness();
  const responses = await Promise.all(Array.from({ length: 10 }, () =>
    request('put', '/register', { query: registrationQuery })));
  assert.equal(attendees.size, 1);
  assert.equal(responses.filter((r) => r.body.message === 'Already registered').length, 9);
});

test('deregistering absent and already-removed attendees returns 200', async () => {
  const { request, attendees } = registrationHarness();
  assert.deepEqual((await request('put', '/deregister', { query: registrationQuery })).body, { message: 'Not registered' });
  await request('put', '/register', { query: registrationQuery });
  assert.equal((await request('put', '/deregister', { query: registrationQuery })).statusCode, 200);
  const again = await request('put', '/deregister', { query: registrationQuery });
  assert.equal(again.statusCode, 200);
  assert.deepEqual(again.body, { message: 'Not registered' });
  assert.equal(attendees.size, 0);
});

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

test('both endpoints reject missing sessions and viewers before database access', async () => {
  const request = harness('routes/events.js', {});
  for (const url of ['/register', '/deregister']) {
    assert.equal((await request('put', url, { token: null, query: registrationQuery })).statusCode, 401);
    assert.equal((await request('put', url, { token: 'viewer', query: registrationQuery })).statusCode, 403);
  }
});

test('successful deregistration returns the removed registration identifiers', async () => {
  const { request, attendees } = registrationHarness();
  await request('put', '/register', { query: registrationQuery });
  const response = await request('put', '/deregister', { query: registrationQuery });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, { eventId: EVENT, clientId: CLIENT });
  assert.equal(attendees.size, 0);
});

test('an event removed before the atomic write returns 404 rather than success', async () => {
  const request = harness('routes/events.js', {
    clients: { findOne(filter) { checkOrg(filter, 'orgs'); return { _id: CLIENT }; } },
    events: {
      findOne(filter) { checkOrg(filter); return { _id: EVENT }; },
      updateOne(filter) { checkOrg(filter); return { matchedCount: 0, modifiedCount: 0 }; }
    }
  });
  for (const url of ['/register', '/deregister']) {
    assert.equal((await request('put', url, { query: registrationQuery })).statusCode, 404);
  }
});

