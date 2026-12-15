import './hostPreview.css';

const form = document.querySelector('#host-form');
const topicIdInput = document.querySelector('#topic-id');
const tokenInput = document.querySelector('#auth-token');
const usersInput = document.querySelector('#online-users');
const frameWrap = document.querySelector('#chat-frame-wrap');
const frame = document.querySelector('#chat-frame');
const status = document.querySelector('#host-status');
const updateAuthButton = document.querySelector('#update-auth');
const updatePresenceButton = document.querySelector('#update-presence');
const presenceChannel = typeof BroadcastChannel === 'function'
  ? new BroadcastChannel('oda-chat-host-presence')
  : null;

let authToken = '';
let onlineUsers = [];
let widgetReady = false;
let currentTopicId = null;

const setStatus = (message) => {
  status.textContent = message;
};

const normalizeId = (id) => (typeof id === 'string' ? id.trim().toLowerCase() : '');

const readOnlineUsers = () => {
  const users = JSON.parse(usersInput.value);
  if (!Array.isArray(users)) {
    throw new Error('La présence doit être un tableau JSON.');
  }
  return users.map((user) => (
    user && typeof user === 'object' && typeof user.id === 'string'
      ? { ...user, id: normalizeId(user.id) }
      : user
  ));
};

const applyPresenceUpdate = (topicId, user, isJoining, broadcast) => {
  const userId = normalizeId(user?.id);
  if (topicId !== currentTopicId || !userId) return;

  const existingUser = onlineUsers.find((onlineUser) => onlineUser.id === userId);
  onlineUsers = onlineUsers.filter((onlineUser) => onlineUser.id !== userId);
  if (isJoining) {
    onlineUsers.push({
      id: userId,
      name: user.name?.trim() || existingUser?.name || `Utilisateur ${userId}`,
    });
  }

  usersInput.value = JSON.stringify(onlineUsers);
  if (widgetReady && frame.contentWindow) {
    frame.contentWindow.postMessage(
      { type: 'SET_ONLINE_USERS', users: onlineUsers },
      window.location.origin,
    );
  }
  if (broadcast) {
    presenceChannel?.postMessage({
      type: isJoining ? 'CHAT_PARTICIPANT_JOINED' : 'CHAT_PARTICIPANT_LEFT',
      topicId,
      user: {
        id: userId,
        name: user.name?.trim() || existingUser?.name || `Utilisateur ${userId}`,
      },
    });
  }
};

const sendWidgetData = () => {
  if (!widgetReady || !frame.contentWindow) return;

  const targetOrigin = window.location.origin;
  frame.contentWindow.postMessage({ type: 'SET_AUTH_TOKEN', token: authToken }, targetOrigin);
  frame.contentWindow.postMessage({ type: 'SET_ONLINE_USERS', users: onlineUsers }, targetOrigin);
  frame.contentWindow.postMessage({
    type: 'SET_PARTICIPANTS',
    participants: onlineUsers.map(({ id, name, avatarUrl, role }) => ({
      userId: id,
      name,
      avatarUrl,
      role,
    })),
  }, targetOrigin);
  updateAuthButton.disabled = false;
  updatePresenceButton.disabled = false;
  setStatus('Le widget a reçu le token et la liste de présence.');
};

window.addEventListener('message', (event) => {
  if (event.source !== frame.contentWindow || event.origin !== window.location.origin) return;

  if (event.data?.type === 'CHAT_READY') {
    widgetReady = true;
    sendWidgetData();
  } else if (event.data?.type === 'CHAT_TOKEN_EXPIRING') {
    setStatus('Le widget annonce l’expiration prochaine du token. Entrez un nouveau JWT puis cliquez sur Mettre à jour le token.');
  } else if (event.data?.type === 'CHAT_AUTH_REQUIRED') {
    setStatus('Le widget demande un nouveau JWT. Entrez-le puis cliquez sur Mettre à jour le token.');
  } else if (event.data?.type === 'CHAT_JOIN' || event.data?.type === 'CHAT_LEAVE') {
    const { topicId, userId } = event.data;
    if (
      !Number.isInteger(topicId)
      || topicId <= 0
      || typeof userId !== 'string' 
      || !userId.trim()
    ) {
      return;
    }

    const normalizedUserId = normalizeId(userId);
    const user = onlineUsers.find((onlineUser) => onlineUser.id === normalizedUserId)
      || { id: normalizedUserId, name: `Utilisateur ${normalizedUserId}` };
    const isJoining = event.data.type === 'CHAT_JOIN';
    applyPresenceUpdate(topicId, user, isJoining, true);
    if (!isJoining) setStatus('Vous avez quitté le salon.');
  }
});

presenceChannel?.addEventListener('message', ({ data }) => {
  if (
    !data
    || !['CHAT_PARTICIPANT_JOINED', 'CHAT_PARTICIPANT_LEFT'].includes(data.type)
    || !Number.isInteger(data.topicId)
    || data.topicId <= 0
    || !data.user
    || typeof data.user.id !== 'string' 
    || !data.user.id.trim() 
    || typeof data.user.name !== 'string'
  ) {
    return;
  }

  applyPresenceUpdate(
    data.topicId,
    data.user,
    data.type === 'CHAT_PARTICIPANT_JOINED',
    false,
  );
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const topicId = Number(topicIdInput.value);
  const token = tokenInput.value.trim();

  if (!Number.isInteger(topicId) || topicId <= 0 || !token) {
    setStatus('Entrez un ID de salon valide et un JWT.');
    return;
  }

  try {
    onlineUsers = readOnlineUsers();
  } catch (error) {
    setStatus(error.message);
    return;
  }

  currentTopicId = topicId;
  authToken = token;
  widgetReady = false;
  updateAuthButton.disabled = true;
  updatePresenceButton.disabled = true;
  frameWrap.hidden = false;
  frame.src = `${window.location.origin}${import.meta.env.BASE_URL}?topicId=${encodeURIComponent(topicId)}`;
  setStatus('Chargement du widget...');
});

updateAuthButton.addEventListener('click', () => {
  const token = tokenInput.value.trim();
  if (!token) {
    setStatus('Entrez un nouveau JWT.');
    return;
  }

  authToken = token;
  if (widgetReady && frame.contentWindow) {
    frame.contentWindow.postMessage(
      { type: 'SET_AUTH_TOKEN', token: authToken },
      window.location.origin,
    );
    setStatus('Nouveau token envoyé au widget.');
  }
});

updatePresenceButton.addEventListener('click', () => {
  try {
    onlineUsers = readOnlineUsers();
    if (widgetReady && frame.contentWindow) {
      frame.contentWindow.postMessage(
        { type: 'SET_ONLINE_USERS', users: onlineUsers },
        window.location.origin,
      );
      frame.contentWindow.postMessage({
        type: 'SET_PARTICIPANTS',
        participants: onlineUsers.map(({ id, name, avatarUrl, role }) => ({
          userId: id,
          name,
          avatarUrl,
          role,
        })),
      }, window.location.origin);
      setStatus('Liste de présence envoyée au widget.');
    }
  } catch (error) {
    setStatus(error.message);
  }
});
