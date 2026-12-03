import assert from 'node:assert/strict';
import test from 'node:test';
import { mapMessageDTO } from './messageMapper.js';

test('maps MessageDTO author and timestamp for history and live messages', () => {
  const senderId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const message = {
    id: 17,
    topicId: 1,
    senderId,
    content: 'Bonjour',
    isDeleted: false,
    createdAt: '2026-11-25T12:00:00.000Z',
    replyTo: {
      id: 9,
      senderId: 31,
      content: 'Message cité',
      isDeleted: false,
    },
  };

  assert.deepEqual(mapMessageDTO(message), {
    id: 17,
    text: 'Bonjour',
    userId: senderId,
    timestamp: '2026-11-25T12:00:00.000Z',
    isDeleted: false,
    replyTo: {
      id: 9,
      userId: 31,
      text: 'Message cité',
      isDeleted: false,
    },
  });
});

test('preserves the deleted state for messages with hidden content', () => {
  const message = {
    id: 18,
    topicId: 1,
    senderId: 35,
    content: '',
    isDeleted: true,
    createdAt: '2026-11-25T12:05:00.000Z',
    replyTo: null,
  };

  assert.deepEqual(mapMessageDTO(message), {
    id: 18,
    text: '',
    userId: 35,
    timestamp: '2026-11-25T12:05:00.000Z',
    isDeleted: true,
    replyTo: null,
  });
});
