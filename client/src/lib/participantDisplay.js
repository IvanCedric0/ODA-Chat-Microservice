const normalizeId = (userId) => (
  typeof userId === 'string' ? userId.trim().toLowerCase() : ''
);

const normalizeOptionalString = (value) => (
  typeof value === 'string' && value.trim() ? value.trim() : ''
);

export const normalizeParticipants = (participants) => {
  if (!participants || typeof participants !== 'object') return null;

  const entries = Array.isArray(participants)
    ? participants.map((participant) => (
      participant && typeof participant === 'object'
        ? [participant.userId, participant]
        : null
    ))
    : Object.entries(participants);

  const normalized = new Map();
  for (const entry of entries) {
    if (!entry) return null;

    const [userId, participant] = entry;
    const normalizedId = normalizeId(userId);
    if (
      !normalizedId
      || !participant
      || typeof participant !== 'object'
      || Array.isArray(participant)
    ) {
      return null;
    }

    normalized.set(normalizedId, {
      name: normalizeOptionalString(participant.name),
      avatarUrl: normalizeOptionalString(participant.avatarUrl),
      role: normalizeOptionalString(participant.role),
    });
  }

  return normalized;
};

export const getInitials = (name) => {
  if (typeof name !== 'string') return '?';

  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase() || '?';
};

export const resolveParticipantDisplay = ({
  userId,
  participantsMap,
  fallbackName,
}) => {
  const normalizedId = normalizeId(userId);
  const participant = participantsMap instanceof Map
    ? participantsMap.get(normalizedId)
    : participantsMap?.[normalizedId];
  const name = normalizeOptionalString(participant?.name)
    || normalizeOptionalString(fallbackName)
    || 'Participant';

  return {
    name,
    avatarUrl: normalizeOptionalString(participant?.avatarUrl),
    role: normalizeOptionalString(participant?.role),
    initials: getInitials(name),
  };
};