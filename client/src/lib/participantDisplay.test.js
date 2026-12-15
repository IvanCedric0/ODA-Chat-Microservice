import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getInitials,
  normalizeParticipants,
  resolveParticipantDisplay,
} from './participantDisplay.js';

test('normalizes array and record participant payloads', () => {
  const arrayParticipants = normalizeParticipants([
    {
      userId: ' User-1 ',
      name: ' Alice Martin ',
      avatarUrl: 'https://example.com/alice.png',
      role: 'ADMIN',
    },
  ]);
  const recordParticipants = normalizeParticipants({
    'USER-2': {
      name: 'Bob Dupont',
      avatarUrl: '',
      role: 'MEMBER',
    },
  });

  assert.deepEqual(arrayParticipants.get('user-1'), {
    name: 'Alice Martin',
    avatarUrl: 'https://example.com/alice.png',
    role: 'ADMIN',
  });
  assert.deepEqual(recordParticipants.get('user-2'), {
    name: 'Bob Dupont',
    avatarUrl: '',
    role: 'MEMBER',
  });
});

test('prioritizes host participant data and uses a safe fallback', () => {
  const participantsMap = normalizeParticipants({
    'user-1': {
      name: 'Alice Martin',
      avatarUrl: 'https://example.com/alice.png',
      role: 'ADMIN',
    },
  });

  assert.deepEqual(resolveParticipantDisplay({
    userId: 'USER-1',
    participantsMap,
    fallbackName: 'Ancien nom',
  }), {
    name: 'Alice Martin',
    avatarUrl: 'https://example.com/alice.png',
    role: 'ADMIN',
    initials: 'AM',
  });

  assert.deepEqual(resolveParticipantDisplay({
    userId: 'unknown-user-id',
    participantsMap,
  }), {
    name: 'Participant',
    avatarUrl: '',
    role: '',
    initials: 'P',
  });
});

test('generates one or two initials', () => {
  assert.equal(getInitials('Alice Martin'), 'AM');
  assert.equal(getInitials('Alice'), 'A');
  assert.equal(getInitials(''), '?');
});
