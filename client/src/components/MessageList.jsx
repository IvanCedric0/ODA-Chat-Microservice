import React from 'react';
import { Bell, ChevronDown, Reply, Trash2 } from 'lucide-react';
import { resolveParticipantDisplay } from '../lib/participantDisplay';
import { splitMessageLinks } from '../lib/messageLinks';

const MessageText = ({ text }) => (
  <>
    {splitMessageLinks(text).map((segment, index) => (
      segment.type === 'link'
        ? (
          <a
            key={`${segment.href}-${index}`}
            href={segment.href}
            target="_blank"
            rel="noopener noreferrer"
          >
            {segment.text}
          </a>
        )
        : segment.text
    ))}
  </>
);

const MessageList = ({
  messages,
  currentUser,
  users,
  participantsMap,
  onDeleteMessage,
  onReplyMessage,
  onJumpToMessage,
  pendingDeleteIds,
  listRef,
  onScroll,
  hasMoreHistory,
  isLoadingOlder,
  historyError,
  onLoadOlder,
}) => {
  const userNames = new Map(users.map((user) => [user.id, user.name]));

  //display time
  const formatTime = (timestamp) => {
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString([], { 
      hour: '2-digit', 
      minute: '2-digit' 
    });
  };

  return (
    <div
      className="message-list"
      ref={listRef}
      onScroll={onScroll}
      role="region"
      aria-label="Messages du salon"
      tabIndex={0}
    >
      {hasMoreHistory && (
        <div className="history-controls">
          <button type="button" onClick={onLoadOlder} disabled={isLoadingOlder}>
            {isLoadingOlder ? 'Chargement...' : 'Charger les messages précédents'}
          </button>
        </div>
      )}
      {historyError && (
        <div className="history-error" role="alert">
          <span>{historyError}</span>
          <button type="button" onClick={onLoadOlder} disabled={isLoadingOlder}>
            Réessayer
          </button>
        </div>
      )}
      {messages.length === 0 && (
        <p className="history-empty" role="status">Aucun message pour le moment.</p>
      )}
      <div role="log" aria-live="polite" aria-relevant="additions removals" aria-atomic="false">
        {messages.map((message, index) => {
          const date = new Date(message.timestamp);
          const isDeleting = pendingDeleteIds.includes(message.id);
          const previousMessage = messages[index - 1];
          const isOwnMessage = message.userId === currentUser;
          const isGrouped = !message.isSystem
            && previousMessage
            && !previousMessage.isSystem
            && previousMessage.userId === message.userId;
          const showDateDivider = !previousMessage
            || new Date(previousMessage.timestamp).toDateString() !== date.toDateString();
          const display = resolveParticipantDisplay({
            userId: message.userId,
            participantsMap,
            fallbackName: message.senderName || userNames.get(message.userId),
          });
          const replyDisplay = message.replyTo
            ? resolveParticipantDisplay({
              userId: message.replyTo.userId,
              participantsMap,
              fallbackName: userNames.get(message.replyTo.userId),
            })
            : null;
          const userName = display.name;
          const repliedUserName = replyDisplay?.name || '';

          return (
            <React.Fragment key={message.id}>
              {showDateDivider && (
                <div className="message-day">
                  {date.toDateString() === new Date().toDateString()
                    ? 'Aujourd’hui'
                    : date.toLocaleDateString()}
                </div>
              )}
              {message.isSystem ? (
                <div className="system-message">
                  <Bell className="system-message-icon" size={14} aria-hidden="true" />
                  <span>{message.text}</span>
                </div>
              ) : (
                <div
                  className={`message-row${isOwnMessage ? ' message-row-own' : ''}${isGrouped ? ' message-row-grouped' : ''}`}
                  data-message-id={message.id}
                >
                  {!isOwnMessage && (
                    <span className={`message-avatar${isGrouped ? ' message-avatar-hidden' : ''}`} aria-hidden="true">
                      {display.avatarUrl
                        ? <img className="message-avatar-image" src={display.avatarUrl} alt="" />
                        : display.initials}
                    </span>
                  )}
                  <div className="message-stack">
                    {!isOwnMessage && !isGrouped && (
                      <span className="message-user">{userName}</span>
                    )}
                    <div className="message-content-row">
                      <div className={`message ${isOwnMessage ? 'own-message' : 'other-message'}${message.isDeleted ? ' message-deleted' : ''}${!message.isDeleted && isOwnMessage ? ' message-has-actions' : ''}`}>
                        {!message.isDeleted && message.replyTo && (
                          <button
                            type="button"
                            className="message-reply-reference"
                            aria-label={`Aller au message de ${repliedUserName}`}
                            onClick={() => onJumpToMessage(message.replyTo.id)}
                          >
                            <span className="message-reply-author">
                              Réponse à {repliedUserName}
                            </span>
                            <span className="message-reply-text">
                              {message.replyTo.isDeleted ? 'Message supprimé' : message.replyTo.text}
                            </span>
                          </button>
                        )}
                        <div className="message-text">
                          {message.isDeleted
                            ? 'Message supprimé'
                            : <MessageText text={message.text} />}
                        </div>
                        {!message.isDeleted && isOwnMessage && (
                          <details className="message-actions">
                            <summary className="message-actions-toggle" aria-label="Actions du message">
                              <ChevronDown size={14} strokeWidth={2.25} aria-hidden="true" />
                            </summary>
                            <div className="message-actions-menu">
                              <button
                                type="button"
                                className="message-action-button"
                                onClick={() => onDeleteMessage(message.id)}
                                disabled={isDeleting}
                                aria-label={isDeleting ? 'Suppression en cours' : 'Supprimer ce message'}
                              >
                                <Trash2 size={14} aria-hidden="true" />
                                {isDeleting ? 'Suppression...' : 'Supprimer'}
                              </button>
                            </div>
                          </details>
                        )}
                      </div>
                      {!isOwnMessage && !message.isDeleted && (
                        <button
                          type="button"
                          className="message-reply-action"
                          aria-label={`Répondre à ${userName}`}
                          title={`Répondre à ${userName}`}
                          onClick={() => onReplyMessage({
                            id: message.id,
                            userName,
                            text: message.text,
                          })}
                        >
                          <Reply size={16} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                    <time className="message-time" dateTime={Number.isNaN(date.getTime()) ? undefined : date.toISOString()}>
                      {formatTime(message.timestamp)}
                    </time>
                  </div>
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};

export default MessageList;