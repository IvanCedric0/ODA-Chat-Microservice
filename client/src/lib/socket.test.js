import assert from 'node:assert/strict';
import test from 'node:test';
import { sendChatMessage } from './socket.js';

const createSocket = () => {
  const listeners = new Map();
  const emitted = [];
  return {
    connected: true,
    emitted,
    on(event, listener) {
      listeners.set(event, listener);
    },
    off(event, listener) {
      if (listeners.get(event) === listener) listeners.delete(event);
    },
    listenerCount(event) {
      return listeners.has(event) ? 1 : 0;
    },
    emit(event, payload) {
      emitted.push({ event, payload });
    },
    receive(event, payload) {
      listeners.get(event)?.(payload);
    },
  };
};

test('confirms a send only when its matching new_message event arrives', async () => {
  const socket = createSocket();
  const resultPromise = sendChatMessage(socket, 'Bonjour', 12, 34);

  assert.deepEqual(socket.emitted, [
    { event: 'send_message', payload: { topicId: 12, content: 'Bonjour' } },
  ]);

  socket.receive('new_message', {
    topicId: 12,
    senderId: 99,
    content: 'Bonjour',
  });
  socket.receive('new_message', {
    topicId: 12,
    senderId: 34,
    content: 'Autre message',
  });

  let settled = false;
  resultPromise.then(() => {
    settled = true;
  });
  await Promise.resolve();
  assert.equal(settled, false);

  socket.receive('new_message', {
    topicId: 12,
    senderId: 34,
    content: 'Bonjour',
  });

  assert.deepEqual(await resultPromise, { ok: true });
});

test('includes and matches a persisted reply target when sending', async () => {
  const socket = createSocket();
  const resultPromise = sendChatMessage(socket, 'Ma réponse', 12, 34, 8);

  assert.deepEqual(socket.emitted, [
    {
      event: 'send_message',
      payload: { topicId: 12, content: 'Ma réponse', replyToMessageId: 8 },
    },
  ]);

  socket.receive('new_message', {
    topicId: 12,
    senderId: 34,
    content: 'Ma réponse',
    replyTo: { id: 9 },
  });
  socket.receive('new_message', {
    topicId: 12,
    senderId: 34,
    content: 'Ma réponse',
    replyTo: { id: 8 },
  });

  assert.deepEqual(await resultPromise, { ok: true });
});

test('waits ten seconds before failing and removes listeners after timeout', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const socket = createSocket();
  const resultPromise = sendChatMessage(socket, 'Bonjour', 12, 34);
  let settled = false;
  resultPromise.then(() => {
    settled = true;
  });

  t.mock.timers.tick(9999);
  await Promise.resolve();
  assert.equal(settled, false);

  t.mock.timers.tick(1);
  assert.deepEqual(await resultPromise, {
    ok: false,
    error: 'Le serveur ne confirme pas l’envoi. Réessayez.',
  });
  assert.equal(socket.listenerCount('new_message'), 0);
  assert.equal(socket.listenerCount('error_event'), 0);
});
