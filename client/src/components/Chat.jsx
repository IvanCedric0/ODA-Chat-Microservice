import React, { useCallback, useState, useEffect, useLayoutEffect, useRef } from 'react';
import { ArrowDown, LogOut, Moon, Sun, UsersRound } from 'lucide-react';
import MessageList from './MessageList';
import MessageInput from './MessageInput';
import TopicList from './TopicList';
import UserList from './UserList';
import { createHistoryQuery, getOldestMessageId } from '../lib/historyPagination';
import {
  createChatSocket,
  sendChatMessage,
  setChatSocketAuth,
} from '../lib/socket';
import { mapMessageDTO } from '../lib/messageMapper';
import {
  getParentOrigin,
  getTokenExpiryMs,
  getTrustedOnlineUsers,
  getTrustedParticipants,
  isAuthenticationSocketError,
  isTrustedAuthMessage,
  parseAllowedParentOrigins,
} from '../lib/chatAuth';
import { resolveParticipantDisplay } from '../lib/participantDisplay';
import { normalizeTopicSummaries } from '../lib/topicList';
import './Chat.css';

const sortMessagesByTimestamp = (messages) => (
  [...messages].sort((a, b) => {
    const timestampDifference = Date.parse(a.timestamp) - Date.parse(b.timestamp);
    if (Number.isFinite(timestampDifference) && timestampDifference !== 0) {
      return timestampDifference;
    }

    if (typeof a.id === 'number' && typeof b.id === 'number') {
      return a.id - b.id;
    }

    return 0;
  })
);

const allowedParentOrigins = parseAllowedParentOrigins(
  import.meta.env.VITE_CHAT_PARENT_ORIGINS || '',
);
const apiBasePath = (import.meta.env.VITE_API_BASE_PATH || '').replace(/\/+$/, '')
const authRefreshTimeoutMs = 5000;
const authRefreshError = 'Le renouvellement du token a échoué. Réessayez.';

const decodePayload = (jwt) => {
  try {
    const payload = jwt.split('.')[1];
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(window.atob(base64));
  } catch {
    return {};
  }
};

const Chat = () => {
  const HISTORY_PAGE_SIZE = 50;
  const initialParams = new URLSearchParams(window.location.search);
  const initialTopicId = Number(initialParams.get('topicId'));
  const isInboxMode = !initialParams.has('topicId');
  const serviceName = initialParams.get('serviceName')?.trim() || '';
  const tokenInUrl = initialParams.has('token');
  const hasValidTopic = Number.isInteger(initialTopicId) && initialTopicId > 0;
  const parentOrigin = window.parent === window ? '' : getParentOrigin(document.referrer);
  const isAllowedParentOrigin = allowedParentOrigins.includes(parentOrigin);
  const [authToken, setAuthToken] = useState(null);
  const authTokenRef = useRef(null);
  const authPayload = authToken ? decodePayload(authToken) : {};
  const rawUserId = authPayload.sub ?? authPayload.userId
  const authUserId = typeof rawUserId === 'string' && rawUserId.trim() ? rawUserId.trim().toLowerCase() : '';

  const [topicInfo, setTopicInfo] = useState(null);
  const [topics, setTopics] = useState([]);
  const [topicsLoading, setTopicsLoading] = useState(false);
  const [topicsError, setTopicsError] = useState('');
  const [activeTopicId, setActiveTopicId] = useState(
    hasValidTopic ? initialTopicId : null,
  );
  const [isMembersOpen, setIsMembersOpen] = useState(false);
  const [isNightMode, setIsNightMode] = useState(false);
  const [messages, setMessages] = useState([]);
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [participantsMap, setParticipantsMap] = useState(new Map());
  const [hasPresenceData, setHasPresenceData] = useState(false);
  const [connectionState, setConnectionState] = useState('connecting');
  const [connectionError, setConnectionError] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [pendingDeleteIds, setPendingDeleteIds] = useState([]);
  const [deleteConfirmationId, setDeleteConfirmationId] = useState(null);
  const [replyTarget, setReplyTarget] = useState(null);
  const [showScrollToLatest, setShowScrollToLatest] = useState(false);
  const [jumpTargetRequest, setJumpTargetRequest] = useState(0);
  const [hasLeft, setHasLeft] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [error, setError] = useState('');
  const [authError, setAuthError] = useState(
    tokenInUrl
      ? 'Le token fourni dans l’URL a été ignoré. Le chat attend le token sécurisé de l’application hôte.'
      : '',
  );
  const [isAuthRefreshPending, setIsAuthRefreshPending] = useState(false);

  const messageListRef = useRef(null);
  const deleteConfirmationCancelRef = useRef(null);
  const deleteConfirmationConfirmRef = useRef(null);
  const deleteConfirmationReturnFocusRef = useRef(null);
  const membersPanelRef = useRef(null);
  const socketRef = useRef(null);
  const isJoiningRoomRef = useRef(false);
  const hostOriginRef = useRef(null);
  const retryHistoryRef = useRef(null);
  const pendingDeleteTimeoutsRef = useRef(new Map());
  const jumpTargetMessageIdRef = useRef(null);
  const isLeavingRef = useRef(false);
  const historyCursorRef = useRef(null);
  const loadOlderRef = useRef(null);
  const isLoadingOlderRef = useRef(false);
  const isNearBottomRef = useRef(true);
  const scrollRestoreRef = useRef(null);
  const previousPresenceRef = useRef(null);
  const systemMessageSequenceRef = useRef(0);
  const activeTopicIdRef = useRef(activeTopicId);
  const selectTopicRef = useRef(null);
  const authRefreshInFlightRef = useRef(false);
  const authRefreshAttemptedRef = useRef(false);
  const authWaitTimeoutRef = useRef(null);
  const proactiveRefreshTimeoutRef = useRef(null);
  const isDeleteConfirmationOpen = deleteConfirmationId !== null;

  const createSystemMessage = useCallback((text) => {
    const timestamp = new Date().toISOString();
    systemMessageSequenceRef.current += 1;
    return {
      id: `system-${systemMessageSequenceRef.current}`,
      topicId: activeTopicIdRef.current,
      senderId: null,
      content: text,
      isDeleted: false,
      createdAt: timestamp,
      text,
      userId: null,
      timestamp,
      isSystem: true,
    };
  }, []);

  const postHostMessage = useCallback((type) => {
    if (
      window.parent === window
      || !hostOriginRef.current
    ) {
      return false;
    }

    window.parent.postMessage({ type }, hostOriginRef.current);
    return true;
  }, []);

  const failAuthRefresh = useCallback(() => {
    if (authWaitTimeoutRef.current !== null) {
      window.clearTimeout(authWaitTimeoutRef.current);
      authWaitTimeoutRef.current = null;
    }
    authRefreshInFlightRef.current = false;
    setIsAuthRefreshPending(false);
    setAuthError(authRefreshError);
    setTopicsError(authRefreshError);
    setError(authRefreshError);
    setConnectionError(authRefreshError);
    setConnectionState('disconnected');
  }, []);

  const requestAuthRefresh = useCallback((type) => {
    if (
      authRefreshInFlightRef.current
      || authRefreshAttemptedRef.current
    ) {
      return;
    }

    authRefreshAttemptedRef.current = true;
    authRefreshInFlightRef.current = true;
    if (!postHostMessage(type)) {
      failAuthRefresh();
      return;
    }

    setIsAuthRefreshPending(true);
    authWaitTimeoutRef.current = window.setTimeout(
      failAuthRefresh,
      authRefreshTimeoutMs,
    );
  }, [failAuthRefresh, postHostMessage]);

  const scheduleProactiveRefresh = useCallback((token) => {
    if (proactiveRefreshTimeoutRef.current !== null) {
      window.clearTimeout(proactiveRefreshTimeoutRef.current);
      proactiveRefreshTimeoutRef.current = null;
    }

    const expiryMs = getTokenExpiryMs(token);
    if (expiryMs === null) return;

    const delayMs = Math.max(1000, expiryMs - Date.now() - 60_000);
    proactiveRefreshTimeoutRef.current = window.setTimeout(() => {
      requestAuthRefresh('CHAT_TOKEN_EXPIRING');
    }, delayMs);
  }, [requestAuthRefresh]);

  const selectTopic = useCallback((topicId) => {
    if (activeTopicIdRef.current === topicId) return;

    activeTopicIdRef.current = topicId;
    setActiveTopicId(topicId);
    setTopicInfo(null);
    setMessages([]);
    setOnlineUsers([]);
    setHasPresenceData(false);
    setReplyTarget(null);
    setPendingDeleteIds([]);
    setDeleteConfirmationId(null);
    setConnectionState('connecting');
    setConnectionError('');
    setDeleteError('');
    setHistoryError('');
    setError('');
    setHasMoreHistory(false);
    setIsLoading(Boolean(topicId));
    historyCursorRef.current = null;
    isLoadingOlderRef.current = false;
    isJoiningRoomRef.current = false;
    previousPresenceRef.current = null;
    pendingDeleteTimeoutsRef.current.forEach((timer) => window.clearTimeout(timer));
    pendingDeleteTimeoutsRef.current.clear();
  }, [setDeleteConfirmationId, setReplyTarget]);

  useEffect(() => {
    selectTopicRef.current = selectTopic;
  }, [selectTopic]);

  const loadTopics = useCallback(async () => {
    if (!authToken) return;

    setTopicsLoading(true);
    setTopicsError('');
    try {
      const response = await fetch(`${apiBasePath}/api/v1/topics`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!response.ok) {
        if (response.status === 401) {
          requestAuthRefresh('CHAT_AUTH_REQUIRED');
          setTopicsError('Authentification requise. En attente d’un nouveau token...');
          return;
        }
        throw new Error(`Impossible de charger les salons (${response.status}).`);
      }

      const topicsPayload = await response.json();
      const normalizedTopics = normalizeTopicSummaries(topicsPayload);
      if (normalizedTopics === null) {
        throw new Error('La liste des salons reçue est invalide.');
      }

      const filteredTopics = serviceName
        ? normalizedTopics.filter((topic) => topic.serviceName === serviceName)
        : normalizedTopics;
      setTopics(filteredTopics);

      const currentTopicId = activeTopicIdRef.current;
      const currentTopicExists = filteredTopics.some(
        (topic) => topic.id === currentTopicId,
      );
      if (!currentTopicExists) {
        selectTopicRef.current?.(filteredTopics[0]?.id ?? null);
      }
      if (filteredTopics.length === 0) {
        setIsLoading(false);
      }
    } catch (loadError) {
      setTopicsError(loadError.message || 'Impossible de charger les salons.');
      setIsLoading(false);
    } finally {
      setTopicsLoading(false);
    }
  }, [authToken, requestAuthRefresh, serviceName]);

  const handleSelectTopic = useCallback((topicId) => {
    selectTopic(topicId);
    loadTopics();
  }, [loadTopics, selectTopic]);

  useEffect(() => {
    if (isDeleteConfirmationOpen) {
      deleteConfirmationCancelRef.current?.focus();
      return;
    }

    const returnFocusTarget = deleteConfirmationReturnFocusRef.current;
    if (!returnFocusTarget) return;

    deleteConfirmationReturnFocusRef.current = null;
    if (returnFocusTarget.isConnected && !returnFocusTarget.matches(':disabled')) {
      returnFocusTarget.focus();
    } else {
      messageListRef.current?.focus();
    }
  }, [isDeleteConfirmationOpen]);

  useEffect(() => {
    if (!isMembersOpen) return undefined;

    const closeMembersPanel = (event) => {
      if (event.type === 'keydown' && event.key === 'Escape') {
        setIsMembersOpen(false);
      } else if (
        event.type === 'pointerdown'
        && !membersPanelRef.current?.contains(event.target)
      ) {
        setIsMembersOpen(false);
      }
    };

    document.addEventListener('keydown', closeMembersPanel);
    document.addEventListener('pointerdown', closeMembersPanel);
    return () => {
      document.removeEventListener('keydown', closeMembersPanel);
      document.removeEventListener('pointerdown', closeMembersPanel);
    };
  }, [isMembersOpen]);

  const notifyHostPresence = useCallback((type) => {
    if (
      window.parent !== window
      && hostOriginRef.current
      && Boolean(authUserId)
    ) {
      window.parent.postMessage(
        { type, topicId: activeTopicIdRef.current, userId: authUserId },
        hostOriginRef.current,
      );
    }
  }, [authUserId]);

  useLayoutEffect(() => {
    const list = messageListRef.current;
    if (!list) return;

    if (scrollRestoreRef.current) {
      const { scrollHeight, scrollTop } = scrollRestoreRef.current;
      list.scrollTop = scrollTop + list.scrollHeight - scrollHeight;
      scrollRestoreRef.current = null;
    } else if (isNearBottomRef.current) {
      list.scrollTop = list.scrollHeight;
    }
  }, [messages]);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has('token')) {
      url.searchParams.delete('token');
      window.history.replaceState(
        window.history.state,
        '',
        `${url.pathname}${url.search}${url.hash}`,
      );
    }

    if (
      (!hasValidTopic && !isInboxMode)
      || window.parent === window
      || allowedParentOrigins.length === 0
    ) {
      return undefined;
    }

    const handleHostMessage = (event) => {
      if (isTrustedAuthMessage(event, allowedParentOrigins, window.parent)) {
        hostOriginRef.current = event.origin;
        const token = event.data.token.trim();
        if (token === authTokenRef.current) {
          if (authRefreshInFlightRef.current) {
            failAuthRefresh();
          }
          return;
        }

        if (authWaitTimeoutRef.current !== null) {
          window.clearTimeout(authWaitTimeoutRef.current);
          authWaitTimeoutRef.current = null;
        }
        authRefreshInFlightRef.current = false;
        authRefreshAttemptedRef.current = false;
        setIsAuthRefreshPending(false);
        authTokenRef.current = token;
        setAuthToken(token);
        setAuthError('');
        setTopicsError('');
        setIsLoading(true);
        setError('');
        setConnectionState('connecting');
        setConnectionError('');
        setChatSocketAuth(
          socketRef.current,
          token,
          activeTopicIdRef.current,
        );
        scheduleProactiveRefresh(token);
        return;
      }

      const topicInfoMessage = event.data;
      if (
        event.source === window.parent
        && allowedParentOrigins.includes(event.origin)
        && topicInfoMessage?.type === 'SET_TOPIC_INFO'
        && topicInfoMessage.topicId === activeTopicIdRef.current
        && typeof topicInfoMessage.title === 'string'
        && topicInfoMessage.title.trim().length > 0
        && topicInfoMessage.title.trim().length <= 255
      ) {
        hostOriginRef.current = event.origin;
        setTopicInfo({
          title: topicInfoMessage.title.trim(),
        });
        return;
      }

      const users = getTrustedOnlineUsers(event, allowedParentOrigins, window.parent);
      if (users !== null) {
        hostOriginRef.current = event.origin;
        const previousUsers = previousPresenceRef.current;
        if (previousUsers !== null) {
          const previousById = new Map(previousUsers.map((user) => [user.id, user]));
          const currentById = new Map(users.map((user) => [user.id, user]));
          const systemMessages = [];

          users.forEach((user) => {
            if (!previousById.has(user.id)) {
              systemMessages.push(createSystemMessage(`${user.name} a rejoint le salon.`));
            }
          });
          previousUsers.forEach((user) => {
            if (!currentById.has(user.id)) {
              systemMessages.push(createSystemMessage(`${user.name} a quitté le salon.`));
            }
          });

          if (systemMessages.length > 0) {
            setMessages((previous) => sortMessagesByTimestamp([...previous, ...systemMessages]));
          }
        }
        previousPresenceRef.current = users;
        setOnlineUsers(users);
        setHasPresenceData(true);
        return;
      }

      const participants = getTrustedParticipants(event, allowedParentOrigins, window.parent);
      if (participants !== null) {
        hostOriginRef.current = event.origin;
        setParticipantsMap(participants);
      }
    };

    window.addEventListener('message', handleHostMessage);
    window.parent.postMessage({ type: 'CHAT_READY' }, parentOrigin || '*');

    return () => {
      window.removeEventListener('message', handleHostMessage);
      if (authWaitTimeoutRef.current !== null) {
        window.clearTimeout(authWaitTimeoutRef.current);
        authWaitTimeoutRef.current = null;
      }
      if (proactiveRefreshTimeoutRef.current !== null) {
        window.clearTimeout(proactiveRefreshTimeoutRef.current);
        proactiveRefreshTimeoutRef.current = null;
      }
      authRefreshInFlightRef.current = false;
    };
  }, [
    createSystemMessage,
    failAuthRefresh,
    hasValidTopic,
    isInboxMode,
    parentOrigin,
    scheduleProactiveRefresh,
  ]);

  useEffect(() => {
    if (!isInboxMode || !authToken) return;
    const loadTopicsTimer = window.setTimeout(() => {
      loadTopics();
    }, 0);
    return () => window.clearTimeout(loadTopicsTimer);
  }, [authToken, isInboxMode, loadTopics]);

  useEffect(() => {
    if (!activeTopicId || !authToken) return undefined;

    const topicId = activeTopicId;
    const token = authToken;

    let isMounted = true;
    const pendingDeleteTimeouts = pendingDeleteTimeoutsRef.current;

    isLeavingRef.current = false;

    const loadHistoryPage = async (beforeId, prepend = false) => {
      if (prepend && (isLoadingOlderRef.current || !historyCursorRef.current)) return;
      if (prepend) {
        isLoadingOlderRef.current = true;
        setIsLoadingOlder(true);
        setHistoryError('');
      }

      try {
        const query = createHistoryQuery(HISTORY_PAGE_SIZE, beforeId);
        const response = await fetch(`${apiBasePath}/api/v1/topics/${topicId}/messages?${query}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) {
          if (response.status === 401) {
            requestAuthRefresh('CHAT_AUTH_REQUIRED');
            setError('Authentification requise. En attente d’un nouveau token...');
            return;
          }
          throw new Error(`Impossible de charger l’historique (${response.status}).`);
        }
        const history = await response.json();
        if (!isMounted) return;

        const page = history.map(mapMessageDTO);
        const oldestMessageId = getOldestMessageId(page);
        if (oldestMessageId !== null) historyCursorRef.current = oldestMessageId;
        setHasMoreHistory(page.length === HISTORY_PAGE_SIZE);
        if (prepend && messageListRef.current) {
          scrollRestoreRef.current = {
            scrollHeight: messageListRef.current.scrollHeight,
            scrollTop: messageListRef.current.scrollTop,
          };
        }
        setMessages((previous) => {
          const unique = new Map(previous.map((message) => [message.id, message]));
          page.forEach((message) => unique.set(message.id, message));
          return sortMessagesByTimestamp(Array.from(unique.values()));
        });
      } catch (loadError) {
        if (isMounted) {
          if (prepend) setHistoryError(loadError.message);
          else setError(loadError.message);
        }
      } finally {
        if (prepend) {
          isLoadingOlderRef.current = false;
          if (isMounted) setIsLoadingOlder(false);
        } else if (isMounted) {
          setIsLoading(false);
        }
      }
    };

    loadOlderRef.current = () => loadHistoryPage(historyCursorRef.current, true);
    retryHistoryRef.current = () => {
      if (authWaitTimeoutRef.current !== null) {
        window.clearTimeout(authWaitTimeoutRef.current);
        authWaitTimeoutRef.current = null;
      }
      authRefreshAttemptedRef.current = false;
      authRefreshInFlightRef.current = false;
      setAuthError('');
      setIsLoading(true);
      setError('');
      return loadHistoryPage(null);
    };
    loadHistoryPage(null);

    const socket = createChatSocket(token, topicId);
    socketRef.current = socket;

    socket.on('connect', () => {
      if (!isMounted) return;
      setConnectionState('connecting');
      setConnectionError('');
      isJoiningRoomRef.current = true;
      socket.emit('join_topic', { topicId });
    });
    socket.on('room_joined', ({ topicId: joinedTopicId, history }) => {
      if (
        !isMounted
        || !socket.connected
        || joinedTopicId !== topicId
        || activeTopicIdRef.current !== topicId
      ) return;

      isJoiningRoomRef.current = false;
      const joinedMessages = history.map(mapMessageDTO);
      setMessages((previous) => {
        const unique = new Map(previous.map((message) => [message.id, message]));
        joinedMessages.forEach((message) => unique.set(message.id, message));
        return sortMessagesByTimestamp(Array.from(unique.values()));
      });
      setConnectionState('connected');
      setConnectionError('');
      notifyHostPresence('CHAT_JOIN');
    });
    socket.on('error_event', ({code , message }) => {
      if (!isMounted ) return;
      const isRevokedOrRemoved = [
        'SESSION_REVOKED',
        'USER_DISABLED',
        'USER_MEMBERSHIP_CHANGED',
        'REMOVED_FROM_TOPIC',
      ].includes(code)

      if(!isRevokedOrRemoved && !isJoiningRoomRef.current) return

      isJoiningRoomRef.current = false;
      setConnectionError(message || 'Impossible de rejoindre le salon.');
      setConnectionState('disconnected');
    });
    socket.on('disconnect', (reason) => {
      if (!isMounted) return;
      isJoiningRoomRef.current = false;
      if (isLeavingRef.current) {
        setConnectionState('disconnected');
      } else {
        setConnectionState(reason === 'io server disconnect' ? 'disconnected' : 'reconnecting');
      }
    });
    socket.on('connect_error', (socketError) => {
      if (isMounted) {
        isJoiningRoomRef.current = false;
        setConnectionState('reconnecting');
        if (isAuthenticationSocketError(socketError)) {
          requestAuthRefresh('CHAT_AUTH_REQUIRED');
          setConnectionError('Authentification requise. En attente d’un nouveau token...');
        } else {
          setConnectionError(socketError.message || 'Connexion au chat impossible.');
        }
      }
    });
    const onReconnectAttempt = () => {
      if (isMounted) setConnectionState('reconnecting');
    };
    const onReconnectFailed = () => {
      if (isMounted) {
        isJoiningRoomRef.current = false;
        setConnectionState('disconnected');
        setConnectionError('Reconnexion impossible. Réessayez manuellement.');
      }
    };
    socket.io.on('reconnect_attempt', onReconnectAttempt);
    socket.io.on('reconnect_failed', onReconnectFailed);
    socket.on('new_message', (message) => {
      if (
        !isMounted
        || message.topicId !== topicId
        || activeTopicIdRef.current !== topicId
      ) return;
      setMessages((previous) => {
        if (previous.some((item) => item.id === message.id)) return previous;
        return sortMessagesByTimestamp([...previous, mapMessageDTO(message)]);
          });
    });
    socket.on('message_deleted', ({ topicId: deletedTopicId, messageId }) => {
      if (
        deletedTopicId !== topicId
        || activeTopicIdRef.current !== topicId
      ) return;
      if (isMounted) {
        const timer = pendingDeleteTimeoutsRef.current.get(messageId);
        if (timer !== undefined) window.clearTimeout(timer);
        pendingDeleteTimeoutsRef.current.delete(messageId);
        setPendingDeleteIds((previous) => previous.filter((id) => id !== messageId));
        setReplyTarget((previous) => previous?.id === messageId ? null : previous);
        setMessages((previous) => previous
          .map((message) => {
            if (message.id === messageId) {
              return { ...message, text: '', isDeleted: true };
            }
            if (message.replyTo?.id === messageId) {
              return { ...message, replyTo: { ...message.replyTo, text: '', isDeleted: true } };
            }
            return message;
          }));
        setDeleteError('');
      }
    });

    socket.connect();

    return () => {
      isMounted = false;
      isJoiningRoomRef.current = false;
      loadOlderRef.current = null;
      retryHistoryRef.current = null;
      pendingDeleteTimeouts.forEach((timer) => window.clearTimeout(timer));
      pendingDeleteTimeouts.clear();
      socket.io.off('reconnect_attempt', onReconnectAttempt);
      socket.io.off('reconnect_failed', onReconnectFailed);
      socket.off();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [
    authToken,
    activeTopicId,
    notifyHostPresence,
    requestAuthRefresh,
  ]);

  useEffect(() => {
    const jumpTargetMessageId = jumpTargetMessageIdRef.current;
    if (jumpTargetMessageId === null || isLoading) return;

    const target = messageListRef.current?.querySelector(
      `[data-message-id="${jumpTargetMessageId}"]`,
    );
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      jumpTargetMessageIdRef.current = null;
      return;
    }

    if (historyError) {
      jumpTargetMessageIdRef.current = null;
      return;
    }
    if (isLoadingOlder) return;
    if (!hasMoreHistory) {
      jumpTargetMessageIdRef.current = null;
      return;
    }

    loadOlderRef.current?.();
  }, [
    jumpTargetRequest,
    messages,
    isLoading,
    hasMoreHistory,
    isLoadingOlder,
    historyError,
  ]);

  const handleMessageListScroll = (event) => {
    const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
    const isNearBottom = scrollHeight - scrollTop - clientHeight < 80;
    isNearBottomRef.current = isNearBottom;
    setShowScrollToLatest(!isNearBottom);
    if (scrollTop < 80 && hasMoreHistory && !isLoadingOlderRef.current) {
      loadOlderRef.current?.();
    }
  };

  const handleScrollToLatest = () => {
    const list = messageListRef.current;
    if (!list) return;

    isNearBottomRef.current = true;
    setShowScrollToLatest(false);
    list.scrollTo({ top: list.scrollHeight, behavior: 'smooth' });
  };

  const handleLoadOlder = () => {
    loadOlderRef.current?.();
  };

  const handleSendMessage = (messageText, replyToMessageId) => {
    if (!messageText.trim()) return { ok: false, error: 'Le message est vide.' };
    return sendChatMessage(
      socketRef.current,
      messageText.trim(),
      activeTopicId,
      authUserId,
      replyToMessageId,
    );
  };

  const handleDeleteMessage = (messageId) => {
    const socket = socketRef.current;
    if (!socket?.connected) {
      setDeleteError('Impossible de supprimer le message : vous êtes déconnecté.');
      return;
    }
    if (pendingDeleteTimeoutsRef.current.has(messageId)) return;
    deleteConfirmationReturnFocusRef.current = document.activeElement;
    setDeleteConfirmationId(messageId);
  };

  const handleReplyMessage = (message) => {
    setReplyTarget(message);
  };

  const handleJumpToMessage = (messageId) => {
    jumpTargetMessageIdRef.current = messageId;
    setJumpTargetRequest((request) => request + 1);
  };

  const handleDeleteConfirmationKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setDeleteConfirmationId(null);
      return;
    }

    if (event.key !== 'Tab') return;

    const firstButton = deleteConfirmationCancelRef.current;
    const lastButton = deleteConfirmationConfirmRef.current;
    if (event.shiftKey && document.activeElement === firstButton) {
      event.preventDefault();
      lastButton?.focus();
    } else if (!event.shiftKey && document.activeElement === lastButton) {
      event.preventDefault();
      firstButton?.focus();
    }
  };

  const confirmDeleteMessage = () => {
    const messageId = deleteConfirmationId;
    if (messageId === null) return;
    const socket = socketRef.current;
    if (!socket?.connected) {
      setDeleteConfirmationId(null);
      setDeleteError('Impossible de supprimer le message : vous êtes déconnecté.');
      return;
    }

    setDeleteConfirmationId(null);
    setDeleteError('');
    setPendingDeleteIds((previous) => [...previous, messageId]);
    const timer = window.setTimeout(() => {
      pendingDeleteTimeoutsRef.current.delete(messageId);
      setPendingDeleteIds((previous) => previous.filter((id) => id !== messageId));
      setDeleteError('La suppression n’a pas été confirmée. Vérifiez la connexion et réessayez.');
    }, 8000);
    pendingDeleteTimeoutsRef.current.set(messageId, timer);
    socket.emit('delete_message', { topicId: activeTopicId, messageId });
  };

  const handleLeave = () => {
    isLeavingRef.current = true;
    socketRef.current?.disconnect();
    pendingDeleteTimeoutsRef.current.forEach((timer) => window.clearTimeout(timer));
    pendingDeleteTimeoutsRef.current.clear();
    setPendingDeleteIds([]);
    setConnectionState('disconnected');
    setHasLeft(true);
    notifyHostPresence('CHAT_LEAVE');
  };

  const handleReconnect = () => {
    const socket = socketRef.current;
    if (!socket || connectionState === 'reconnecting') return;
    setConnectionError('');
    setConnectionState('connecting');
    isJoiningRoomRef.current = true;
    if (socket.connected) {
      socket.emit('join_topic', { topicId: activeTopicId });
    } else {
      socket.connect();
    }
  };

  const isConnected = connectionState === 'connected';

  const authUserName = typeof authPayload.name === 'string' && authPayload.name.trim()
  ? authPayload.name.trim()
  : '';
  
  const onlineCurrentUser = onlineUsers.find((user) => user.id === authUserId);
  const currentUserDisplay = resolveParticipantDisplay({
    userId: authUserId,
    participantsMap,
    fallbackName: onlineCurrentUser?.name || authUserName,
  });
  const currentUser = authUserId
    ? { id: authUserId, name: currentUserDisplay.name }
    : null;
  const activeTopic = topics.find((topic) => topic.id === activeTopicId);
 
  const connectionLabel = {
    connecting: 'Connexion...',
    connected: 'Connecté',
    reconnecting: 'Reconnexion...',
    disconnected: 'Déconnecté',
  }[connectionState];
  const visibleOnlineUsers = onlineUsers.slice(0, 3);
  const additionalOnlineUsers = Math.max(0, onlineUsers.length - visibleOnlineUsers.length);

  if (hasLeft) {
    return (
      <div className="login-container">
        <div className="login-form">
          <h2>Chat quitté</h2>
          <p>Vous avez quitté ce salon. Vous pouvez fermer cette fenêtre.</p>
        </div>
      </div>
    );
  }

  const hasInvalidTopic = !isInboxMode && !hasValidTopic;
  if (hasInvalidTopic || !authToken) {
    const heading = hasInvalidTopic
      ? 'Salon invalide'
      : allowedParentOrigins.length === 0
        ? 'Configuration requise'
        : !parentOrigin
          ? 'Ouvrez le widget depuis l’application hôte'
          : !isAllowedParentOrigin
            ? 'Origine hôte non autorisée'
        : 'En attente de l’application hôte';
    const message = hasInvalidTopic
      ? 'Un topicId valide est requis dans l’URL.'
      : allowedParentOrigins.length === 0
        ? 'Configurez VITE_CHAT_PARENT_ORIGINS avec les origines exactes autorisées à intégrer le chat.'
        : !parentOrigin
          ? 'Ouvrez cette page dans une iframe intégrée par l’application hôte.'
          : !isAllowedParentOrigin
            ? `L’origine ${parentOrigin} n’est pas autorisée dans VITE_CHAT_PARENT_ORIGINS.`
          : authError || 'L’application hôte doit transmettre le JWT via postMessage.';

    return (
      <div className="login-container">
        <div className="login-form">
          <h2>{heading}</h2>
          <p>{message}</p>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="login-container">
        <div className="login-form">
          <h2>Chargement du chat...</h2>
        </div>
      </div>
    );
  }

  if (error && !messages.length && !isAuthRefreshPending) {
    return (
      <div className="login-container">
        <div className="login-form">
          <h2>Chat indisponible</h2>
          <p>{error}</p>
          <button type="button" onClick={() => retryHistoryRef.current?.()}>
            Réessayer
          </button>
        </div>
      </div>
    );
  }

  return (

    <div className={`chat-container${isNightMode ? ' chat-night-mode' : ''}`}>
      <div className="chat-content" inert={isDeleteConfirmationOpen}>
        <div className="chat-header">
          <div className="chat-title-group">
            <span className="chat-brand-icon" aria-hidden="true">
              <UsersRound size={20} strokeWidth={2.2} />
            </span>
            <div className="chat-topic-heading">
              <h2>
                {topicInfo?.title
                  || activeTopic?.title
                  || (activeTopicId ? `Salon #${activeTopicId}` : 'Sélectionnez un salon')}
              </h2>
              <p>
                {hasPresenceData
                  ? `${onlineUsers.length} participant${onlineUsers.length === 1 ? '' : 's'} en ligne`
                  : activeTopicId
                    ? `Salon #${activeTopicId}`
                    : 'Aucun salon sélectionné'}
              </p>
            </div>
          </div>
          <div className="chat-header-actions">
            <div className="members-control" ref={membersPanelRef}>
              <button
                type="button"
                className="members-toggle"
                aria-label={`Afficher les participants en ligne (${onlineUsers.length})`}
                aria-expanded={isMembersOpen}
                aria-controls="members-popover"
                onClick={() => setIsMembersOpen((isOpen) => !isOpen)}
              >
                <span className="members-avatars" aria-hidden="true">
                  {visibleOnlineUsers.map((user) => {
                    const display = resolveParticipantDisplay({
                      userId: user.id,
                      participantsMap,
                      fallbackName: user.name,
                    });
                    return (
                      <span className="member-avatar" key={user.id}>
                        {display.avatarUrl
                          ? <img src={display.avatarUrl} alt="" />
                          : display.initials}
                      </span>
                    );
                  })}
                </span>
                {additionalOnlineUsers > 0 && (
                  <span className="members-count">+{additionalOnlineUsers}</span>
                )}
              </button>
              <div
                className="members-popover"
                id="members-popover"
                hidden={!isMembersOpen}
              >
                <UserList
                  users={onlineUsers}
                  presenceAvailable={hasPresenceData}
                  participantsMap={participantsMap}
                />
              </div>
            </div>
            <button
              type="button"
              className="night-mode-toggle"
              role="switch"
              aria-checked={isNightMode}
              aria-label={isNightMode ? 'Désactiver le mode nuit' : 'Activer le mode nuit'}
              title={isNightMode ? 'Désactiver le mode nuit' : 'Activer le mode nuit'}
              onClick={() => setIsNightMode((enabled) => !enabled)}
            >
              {isNightMode
                ? <Sun size={18} strokeWidth={2} aria-hidden="true" />
                : <Moon size={18} strokeWidth={2} aria-hidden="true" />}
            </button>
            <div className="connection-status">
              <span
                className={`status status-${connectionState}`}
                role="status"
                aria-live="polite"
              >
                {connectionLabel}
              </span>
              {connectionState === 'disconnected' && (
                <button type="button" onClick={handleReconnect} className="retry-button">
                  Réessayer
                </button>
              )}
              <button
                type="button"
                onClick={handleLeave}
                className="leave-button"
                aria-label="Quitter le salon"
                title="Quitter le salon"
              >
                <LogOut size={14} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        {connectionError && <p className="chat-notice" role="alert">{connectionError}</p>}
        {error && (
          <p className="chat-notice" role={isAuthRefreshPending ? 'status' : 'alert'}>
            {error}
            {!isAuthRefreshPending && (
              <button type="button" onClick={() => retryHistoryRef.current?.()}>
                Réessayer l’historique
              </button>
            )}
          </p>
        )}
        {deleteError && <p className="chat-notice" role="alert">{deleteError}</p>}

        <div className={`chat-body${isInboxMode ? ' chat-body-inbox' : ''}`}>
          {isInboxMode && (
            <TopicList
              topics={topics}
              activeTopicId={activeTopicId}
              isLoading={topicsLoading}
              error={topicsError}
              onSelectTopic={handleSelectTopic}
              onReload={loadTopics}
            />
          )}
          {activeTopicId ? (
            <div className="messages-section">
            <MessageList
              messages={messages}
              currentUser={currentUser?.id}
              users={onlineUsers}
              participantsMap={participantsMap}
              onDeleteMessage={handleDeleteMessage}
              onReplyMessage={handleReplyMessage}
              onJumpToMessage={handleJumpToMessage}
              pendingDeleteIds={pendingDeleteIds}
              listRef={messageListRef}
              onScroll={handleMessageListScroll}
              hasMoreHistory={hasMoreHistory}
              isLoadingOlder={isLoadingOlder}
              historyError={historyError}
              onLoadOlder={handleLoadOlder}
            />
            {showScrollToLatest && (
              <button
                type="button"
                className="scroll-to-latest"
                onClick={handleScrollToLatest}
                aria-label="Descendre au dernier message"
                title="Descendre au dernier message"
              >
                <ArrowDown size={19} strokeWidth={2.4} aria-hidden="true" />
              </button>
            )}
            </div>
          ) : (
            <div className="inbox-empty-pane" role="status">
              Aucun salon disponible. Utilisez Recharger pour réessayer.
            </div>
          )}
        </div>

        {activeTopicId && (
          <MessageInput
            onSendMessage={handleSendMessage}
            disabled={!isConnected}
            replyTarget={replyTarget}
            onCancelReply={() => setReplyTarget(null)}
          />
        )}
      </div>

      {isDeleteConfirmationOpen && (
        <div className="delete-confirmation-overlay" role="presentation">
          <div
            className="delete-confirmation-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-confirmation-title"
            aria-describedby="delete-confirmation-description"
            onKeyDown={handleDeleteConfirmationKeyDown}
          >
            <h3 id="delete-confirmation-title">Supprimer le message ?</h3>
            <p id="delete-confirmation-description">
              Cette action est irréversible.
            </p>
            <div className="delete-confirmation-actions">
              <button
                type="button"
                className="delete-confirmation-cancel"
                ref={deleteConfirmationCancelRef}
                onClick={() => setDeleteConfirmationId(null)}
              >
                Annuler
              </button>
              <button
                type="button"
                className="delete-confirmation-confirm"
                ref={deleteConfirmationConfirmRef}
                onClick={confirmDeleteMessage}
              >
                Supprimer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Chat;