import assert from 'node:assert/strict';
import test from 'node:test';
import {
  normalizeMessageLink,
  splitMessageLinks,
} from './messageLinks.js';

test('normalizes HTTP, HTTPS and www links', () => {
  assert.equal(normalizeMessageLink('https://example.com'), 'https://example.com/');
  assert.equal(normalizeMessageLink('www.example.com'), 'https://www.example.com/');
  assert.equal(normalizeMessageLink('javascript:alert(1)'), null);
});

test('splits text around links and preserves trailing punctuation', () => {
  assert.deepEqual(splitMessageLinks(
    'Voir https://example.com/docs?q=chat puis www.example.org.',
  ), [
    { type: 'text', text: 'Voir ' },
    {
      type: 'link',
      text: 'https://example.com/docs?q=chat',
      href: 'https://example.com/docs?q=chat',
    },
    { type: 'text', text: ' puis ' },
    {
      type: 'link',
      text: 'www.example.org',
      href: 'https://www.example.org/',
    },
    { type: 'text', text: '.' },
  ]);
});

test('does not link unsafe protocols', () => {
  assert.deepEqual(splitMessageLinks('javascript:alert(1)'), [
    { type: 'text', text: 'javascript:alert(1)' },
  ]);
});
