import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeTopicSummaries } from './topicList.js';

test('normalizes topic summaries and preserves valid participant lists', () => {
  const topics = normalizeTopicSummaries([
    {
      id: 12,
      serviceName: ' support ',
      title: ' Aide compte ',
      participants: [{ userId: 'user-1', displayName: 'Alice' }],
      lastMessage: null,
    },
  ]);

  assert.deepEqual(topics, [
    {
      id: 12,
      serviceName: 'support',
      title: 'Aide compte',
      participants: [{ userId: 'user-1', displayName: 'Alice' }],
      lastMessage: null,
    },
  ]);
});

test('rejects malformed or duplicate topic summaries', () => {
  assert.equal(normalizeTopicSummaries({}), null);
  assert.equal(normalizeTopicSummaries([
    { id: 1, serviceName: 'support', title: 'Premier' },
    { id: 1, serviceName: 'support', title: 'Doublon' },
  ]), null);
});
