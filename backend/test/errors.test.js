const { test } = require('node:test');
const assert = require('node:assert/strict');
const { HttpError, errorHandler, asyncRoute } = require('../middleware/errors');

function responseFor(error) {
  const res = {
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; }
  };
  errorHandler(error, {}, res, () => assert.fail('unexpected next'));
  return res;
}

test('known HTTP errors have one safe JSON shape', () => {
  for (const status of [400, 401, 403, 404]) {
    const res = responseFor(new HttpError(status, 'Readable error'));
    assert.equal(res.code, status);
    assert.deepEqual(res.body, { error: 'Readable error' });
  }
});

test('database and parser errors do not reveal raw data', () => {
  for (const error of [
    Object.assign(new Error('secret Mongo details'), { name: 'ValidationError' }),
    Object.assign(new Error('secret identifier'), { name: 'CastError' }),
    Object.assign(new Error('secret duplicate value'), { code: 11000 }),
    Object.assign(new Error('secret body'), { type: 'entity.parse.failed' })
  ]) {
    const res = responseFor(error);
    assert.equal(res.code, 400);
    assert.deepEqual(Object.keys(res.body), ['error']);
    assert.doesNotMatch(JSON.stringify(res.body), /secret|stack/);
  }
});

test('unexpected errors, even with a status property, hide their message', () => {
  const res = responseFor(Object.assign(new Error('password=secret'), { status: 400 }));
  assert.equal(res.code, 500);
  assert.deepEqual(res.body, { error: 'Internal server error' });
});

test('async routes forward thrown errors to Express', async () => {
  const error = new Error('test');
  let caught;
  await asyncRoute(async () => { throw error; })({}, {}, (err) => { caught = err; });
  assert.equal(caught, error);
});



