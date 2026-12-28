import assert from 'node:assert/strict';
import test from 'node:test';

import { bodyMessage, logReason, REASON_CHARS, statusWords } from './logReason.logic.ts';

test('a failed model call says its status and the provider’s own words', () => {
  // What "providers: API error" carries (crates/caelza-providers/src/lib.rs, api_error_from_parts).
  assert.equal(
    logReason({ model_provider: 'anthropic.default', status: 529, body: '{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}' }),
    'HTTP 529 (the service is overloaded): Overloaded',
  );
  assert.equal(logReason({ status: 401, body: '{"error":{"message":"invalid x-api-key"}}' }), 'HTTP 401 (the key was refused): invalid x-api-key');
  assert.equal(logReason({ status: 402, body: 'Your credit balance is too low' }), 'HTTP 402 (out of credit): Your credit balance is too low');
  assert.equal(logReason({ status: 429, body: '' }), 'HTTP 429 (too many requests, or the quota is used up)');
  assert.equal(logReason({ status: 418, body: 'teapot' }), 'HTTP 418: teapot');
});

test('a retry line says the error the Runtime wrote, with its hint once', () => {
  assert.equal(
    logReason({ model: 'm', error: 'error sending request for url (https://api.example/v1)', error_kind: 'network', hint: 'check the connection' }),
    'error sending request for url (https://api.example/v1) (check the connection)',
  );
  assert.equal(logReason({ error: 'check the connection and try again', hint: 'check the connection' }), 'check the connection and try again');
  assert.equal(logReason({ error: '  spread\n over   lines ' }), 'spread over lines');
});

test('a row without a reason gets no line', () => {
  assert.equal(logReason(null), null);
  assert.equal(logReason(undefined), null);
  assert.equal(logReason({}), null);
  assert.equal(logReason({ model: 'claude', model_provider: 'anthropic.default' }), null);
  assert.equal(logReason({ error: null, hint: 'x' }), null);
  assert.equal(logReason({ status: '529' }), null, 'a status that is not a number is not read as one');
});

test('a long answer is cut; the whole of it stays under the attributes', () => {
  const r = logReason({ status: 500, body: 'x'.repeat(2000) })!;
  assert.equal(r.length, REASON_CHARS);
  assert.ok(r.endsWith('…'));
});

test('the provider’s JSON is read for its message, anything else is shown as it is', () => {
  assert.equal(bodyMessage('{"error":"model not found"}'), 'model not found');
  assert.equal(bodyMessage('{"message":"bad request"}'), 'bad request');
  assert.equal(bodyMessage('{"error":{"code":1}}'), '{"error":{"code":1}}');
  assert.equal(bodyMessage('{not json'), '{not json');
  assert.equal(bodyMessage('  plain   text '), 'plain text');
});

test('a status in plain words', () => {
  assert.equal(statusWords(403), 'the key was refused');
  assert.equal(statusWords(503), 'the service had a problem');
  assert.equal(statusWords(200), '');
  assert.equal(statusWords(400), '');
});
