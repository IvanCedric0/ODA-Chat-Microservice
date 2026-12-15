import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getTokenExpiryMs,
  isAuthenticationSocketError,
} from './chatAuth.js';

const createToken = (payload) => (
  `header.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`
);

test('gets a token expiration timestamp from a Base64URL payload', () => {
  assert.equal(getTokenExpiryMs(createToken({ exp: 2_000_000_000 })), 2_000_000_000_000);
});

test('returns null for malformed tokens or payloads without exp', () => {
  assert.equal(getTokenExpiryMs('not-a-jwt'), null);
  assert.equal(getTokenExpiryMs(createToken({ sub: 'user-1' })), null);
  assert.equal(getTokenExpiryMs(null), null);
});

test('detects invalid and missing token Socket.io errors', () => {
  assert.equal(isAuthenticationSocketError({ message: 'Invalid token' }), true);
  assert.equal(isAuthenticationSocketError({ message: 'Missing token' }), true);
  assert.equal(isAuthenticationSocketError({ message: 'Connection refused' }), false);
});
