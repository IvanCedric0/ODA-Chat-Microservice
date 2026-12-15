import assert from 'node:assert/strict';
import test from 'node:test';
import { insertEmojiAtCursor } from './messageInput.js';

test('inserts an emoji at the current cursor position', () => {
  assert.deepEqual(insertEmojiAtCursor({
    message: 'Bonjour !',
    emoji: '😀',
    selectionStart: 8,
    selectionEnd: 8,
  }), {
    message: 'Bonjour 😀!',
    cursorPosition: 10,
  });
});

test('replaces a selection and respects the maximum length', () => {
  assert.deepEqual(insertEmojiAtCursor({
    message: 'Salut',
    emoji: '❤️',
    selectionStart: 1,
    selectionEnd: 4,
    maxLength: 3,
  }), {
    message: 'S❤️',
    cursorPosition: 3,
  });
});
