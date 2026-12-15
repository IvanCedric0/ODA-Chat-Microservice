import assert from 'node:assert/strict';
import test from 'node:test';
import { sendChatMessage, setChatSocketAuth } from './socket.js';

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

const SENDER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_SENDER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

test('confirms a send only when its matching new_message event arrives', async () => {
  const socket = createSocket();
  const resultPromise = sendChatMessage(socket, 'Bonjour', 12, SENDER_ID.toUpperCase());

  assert.deepEqual(socket.emitted, [
    { event: 'send_message', payload: { topicId: 12, content: 'Bonjour' } },
  ]);

  socket.receive('new_message', {
    topicId: 12,
    senderId: OTHER_SENDER_ID,
    content: 'Bonjour',
  });
  test('updates socket auth and connects when disconnected', () => {
    let connectCalls = 0;
    const socket = {
      connected: false,
      auth: null,
      connect() {
        connectCalls += 1;
      },
    };

    setChatSocketAuth(socket, 'new-token', 12);

    assert.deepEqual(socket.auth, { token: 'new-token', topicId: 12 });
    assert.equal(connectCalls, 1);
  });
  socket.receive('new_message', {
    topicId: 12,
    senderId: SENDER_ID,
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
    senderId: SENDER_ID,
    content: 'Bonjour',
  });

  assert.deepEqual(await resultPromise, { ok: true });
});

test('includes and matches a persisted reply target when sending', async () => {
  const socket = createSocket();
  const resultPromise = sendChatMessage(socket, 'Ma réponse', 12, SENDER_ID, 8);

  assert.deepEqual(socket.emitted, [
    {
      event: 'send_message',
      payload: { topicId: 12, content: 'Ma réponse', replyToMessageId: 8 },
    },
  ]);

  socket.receive('new_message', {
    topicId: 12,
    senderId: SENDER_ID,
    content: 'Ma réponse',
    replyTo: { id: 9 },
  });
  socket.receive('new_message', {
    topicId: 12,
    senderId: SENDER_ID,
    content: 'Ma réponse',
    replyTo: { id: 8 },
  });

  assert.deepEqual(await resultPromise, { ok: true });
});

test('rejects non-string or empty senderId without emitting', async () => {
  const socket = createSocket();

  assert.deepEqual(await sendChatMessage(socket, 'Bonjour', 12, 34), {
    ok: false,
    error: "Impossible de confirmer l'envoi du message.",
  });
  assert.deepEqual(await sendChatMessage(socket, 'Bonjour', 12, '   '), {
    ok: false,
    error: "Impossible de confirmer l'envoi du message.",
  });
  assert.deepEqual(socket.emitted, []);
});

test('waits ten seconds before failing and removes listeners after timeout', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const socket = createSocket();
  const resultPromise = sendChatMessage(socket, 'Bonjour', 12, SENDER_ID);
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