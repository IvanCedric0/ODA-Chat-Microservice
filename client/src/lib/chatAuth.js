import { normalizeParticipants } from './participantDisplay.js';

export const getTokenExpiryMs = (token) => {
  if (typeof token !== 'string') return null;

  try {
    const payloadSegment = token.split('.')[1];
    if (!payloadSegment) return null;

    const base64 = payloadSegment
      .replace(/-/g, '+')
      .replace(/_/g, '/')
      .padEnd(Math.ceil(payloadSegment.length / 4) * 4, '=');
    const payload = JSON.parse(globalThis.atob(base64));
    return Number.isFinite(payload.exp) ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
};

export const isAuthenticationSocketError = (error) => {
  if (typeof error?.message !== 'string') return false;

  const message = error.message.toLowerCase();
  return message.includes('invalid token') || message.includes('missing token');
};

export const parseAllowedParentOrigins = (value) => {
  if (!value?.trim()) return [];

  return value.split(',').map((entry) => {
    const origin = entry.trim();
    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error(`Origine hôte invalide dans VITE_CHAT_PARENT_ORIGINS : ${origin}`);
    }

    if (
      !['http:', 'https:'].includes(parsed.protocol)
      || origin.includes('*')
      || parsed.origin !== origin
      || parsed.username
      || parsed.password
    ) {
      throw new Error(`Utilisez une origine HTTP(S) exacte dans VITE_CHAT_PARENT_ORIGINS : ${origin}`);
    }

    return parsed.origin;
  });
};

export const getParentOrigin = (referrer) => {
  try {
    return new URL(referrer).origin;
  } catch {
    return '';
  }
};

const isTrustedParentMessage = (event, allowedOrigins, parentWindow) => (
  event.source === parentWindow
  && allowedOrigins.includes(event.origin)
  && event.data
  && typeof event.data === 'object'
);

export const isTrustedAuthMessage = (event, allowedOrigins, parentWindow) => (
  isTrustedParentMessage(event, allowedOrigins, parentWindow)
  && event.data.type === 'SET_AUTH_TOKEN'
  && typeof event.data.token === 'string'
  && event.data.token.trim().length > 0
);

export const getTrustedOnlineUsers = (event, allowedOrigins, parentWindow) => {
  if (
    !isTrustedParentMessage(event, allowedOrigins, parentWindow)
    || event.data.type !== 'SET_ONLINE_USERS'
    || !Array.isArray(event.data.users)
    || event.data.users.length > 200
  ) {
    return null;
  }

  const users = new Map();
  for (const user of event.data.users) {
    if (
      !user
      || typeof user.id  !== 'string' 
      || !user.id.trim()
      || typeof user.name !== 'string'
      || !user.name.trim()
      || user.name.trim().length > 100
    ) {
      return null;
    }
    const id = user.id.trim().toLowerCase()
    users.set(id, { id: id, name: user.name.trim() });
  }
  return Array.from(users.values());
};

export const getTrustedParticipants = (event, allowedOrigins, parentWindow) => {
  if (
    !isTrustedParentMessage(event, allowedOrigins, parentWindow)
    || event.data.type !== 'SET_PARTICIPANTS'
  ) {
    return null;
  }

  return normalizeParticipants(event.data.participants);
};
