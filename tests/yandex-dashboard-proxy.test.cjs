const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

const source = readFileSync(__dirname + '/../yc-dashboard-api-proxy/index.js', 'utf8');

function proxy(fetch) {
  const logs = [];
  const context = {
    module: { exports: {} },
    process: { env: {} },
    console: { error: (line) => logs.push(JSON.parse(line)) },
    AbortSignal, Buffer, fetch,
  };
  vm.runInNewContext(source, context);
  return { logs, handler: context.module.exports.handler };
}

test('logs TLS cause without sending credentials or signed paths to the log', async () => {
  const cause = Object.assign(new Error('unexpected eof while reading at https://worker.test/feed/img/signed-photo'), {
    code: 'ERR_SSL_UNEXPECTED_EOF_WHILE_READING',
  });
  const { handler, logs } = proxy(async () => { throw new TypeError('fetch failed', { cause }); });
  const response = await handler({
    httpMethod: 'GET',
    headers: { 'x-dashboard-password': 'private-dashboard-value' },
    queryStringParameters: { p: '/feed/test-feed/img/1234567890abcdef1234/signed-photo.png' },
  }, { requestId: 'invocation-1' });

  assert.equal(response.statusCode, 502);
  assert.deepEqual(JSON.parse(response.body), { error: 'upstream_failed', message: 'fetch failed' });
  assert.equal(logs[0].requestId, 'invocation-1');
  assert.equal(logs[0].route, 'feed_image');
  assert.equal(logs[0].stage, 'fetch');
  assert.equal(logs[0].cause.code, 'ERR_SSL_UNEXPECTED_EOF_WHILE_READING');
  assert.equal(logs[0].cause.message, 'unexpected eof while reading at [URL]');
  assert.doesNotMatch(JSON.stringify(logs), /private-dashboard-value|signed-photo/);
});

test('records nested socket failures and distinguishes response body failures', async () => {
  const cause = new AggregateError([
    Object.assign(new Error('connection timed out'), { code: 'ETIMEDOUT' }),
    Object.assign(new Error('network unreachable'), { code: 'ENETUNREACH' }),
  ]);
  const { handler, logs } = proxy(async () => ({
    status: 200,
    arrayBuffer: async () => { throw new TypeError('terminated', { cause }); },
  }));
  const response = await handler({ queryStringParameters: { p: '/api/dashboard/mbids/state?limit=100' } });

  assert.equal(response.statusCode, 502);
  assert.equal(logs[0].route, 'dashboard');
  assert.equal(logs[0].stage, 'response_body');
  assert.equal(logs[0].upstreamStatus, 200);
  assert.deepEqual(logs[0].attempts.map((error) => error.code), ['ETIMEDOUT', 'ENETUNREACH']);
});

test('forwards a normal upstream HTTP response without logging a network error', async () => {
  const { handler, logs } = proxy(async () => new Response('{"error":"unauthorized"}', {
    status: 401, headers: { 'Content-Type': 'application/json' },
  }));
  const response = await handler({ queryStringParameters: { p: '/api/dashboard/mbids/state?limit=100' } });
  assert.equal(response.statusCode, 401);
  assert.equal(response.body, '{"error":"unauthorized"}');
  assert.equal(logs.length, 0);
});
