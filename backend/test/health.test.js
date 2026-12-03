const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

test('public health endpoint reports connected and disconnected states without starting server', () => {
  let health;
  let state = 1;
  let connected = false;
  const app = {
    use() {},
    get(url, handler) { assert.equal(url, '/health'); health = handler; },
    listen() { assert.fail('Import must not start a server'); }
  };
  const filename = path.resolve(__dirname, '../app.js');
  const mod = new Module(filename, module);
  mod.filename = filename;
  const mocks = {
    express: Object.assign(() => app, { json: () => () => {} }),
    mongoose: { connection: { get readyState() { return state; } }, connect() { connected = true; } },
    morgan: () => () => {},
    cors: () => () => {},
    dotenv: { config() {} }
  };
  mod.require = (name) => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name.startsWith('./routes/')) return {};
    return Module.createRequire(filename)(name);
  };
  mod._compile(fs.readFileSync(filename, 'utf8'), filename);
  assert.equal(connected, false);
  let result;
  health({}, { json(value) { result = value; } });
  assert.deepEqual(result, { status: 'ok', db: 'connected' });
  state = 0;
  health({}, { json(value) { result = value; } });
  assert.deepEqual(result, { status: 'ok', db: 'disconnected' });
});

