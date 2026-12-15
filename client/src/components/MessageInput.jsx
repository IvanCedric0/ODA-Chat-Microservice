import React, { useEffect, useRef, useState } from 'react';
import { Reply, Send, Smile, X } from 'lucide-react';
import { insertEmojiAtCursor } from '../lib/messageInput';

const EMOJIS = [
  '😀', '😂', '😍', '🥰', '😎', '🤔', '😮', '😢', '😡', '🥳',
  '👍', '👎', '👏', '🙏', '💪', '🔥', '❤️', '💯', '🎉', '✨',
  '✅', '❌', '⭐', '🌈', '💡', '🎁', '🍕', '☕', '🚀', '👋',
];

const MessageInput = ({ onSendMessage, disabled, replyTarget, onCancelReply }) => {
  const [message, setMessage] = useState('');
  const [sendError, setSendError] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isEmojiPickerOpen, setIsEmojiPickerOpen] = useState(false);
  const inputRef = useRef(null);
  const emojiPickerRef = useRef(null);

  useEffect(() => {
    if (!replyTarget) return;
    inputRef.current?.focus();
  }, [replyTarget]);

  useEffect(() => {
    if (!isEmojiPickerOpen) return undefined;

    const closePicker = (event) => {
      if (
        event.type === 'keydown'
        && event.key === 'Escape'
      ) {
        setIsEmojiPickerOpen(false);
      } else if (
        event.type === 'pointerdown'
        && !emojiPickerRef.current?.contains(event.target)
      ) {
        setIsEmojiPickerOpen(false);
      }
    };

    document.addEventListener('keydown', closePicker);
    document.addEventListener('pointerdown', closePicker);
    return () => {
      document.removeEventListener('keydown', closePicker);
      document.removeEventListener('pointerdown', closePicker);
    };
  }, [isEmojiPickerOpen]);

  const cancelReply = () => {
    onCancelReply();
    inputRef.current?.focus();
  };

  const insertEmoji = (emoji) => {
    const input = inputRef.current;
    const selectionStart = input?.selectionStart ?? message.length;
    const selectionEnd = input?.selectionEnd ?? message.length;
    const result = insertEmojiAtCursor({
      message,
      emoji,
      selectionStart,
      selectionEnd,
    });

    setMessage(result.message);
    setIsEmojiPickerOpen(false);
    setSendError('');

    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(result.cursorPosition, result.cursorPosition);
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!message.trim() || isSending) return;

    setIsSending(true);
    setSendError('');
    try {
      const result = await onSendMessage(message, replyTarget?.id);
      if (result?.ok) {
        setMessage('');
        if (replyTarget) onCancelReply();
      } else {
        setSendError(result?.error || "L'envoi du message a échoué.");
      }
    } catch {
      setSendError("L'envoi du message a échoué. Vérifiez votre connexion et réessayez.");
    } finally {
      setIsSending(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="message-input-form" aria-busy={isSending}>
      <div className="message-input-row">
        {replyTarget && (
          <div className="reply-preview" aria-label={`Réponse au message de ${replyTarget.userName}`}>
            <Reply className="reply-preview-icon" size={16} aria-hidden="true" />
            <div className="reply-preview-content">
              <span className="reply-preview-label">Réponse à {replyTarget.userName}</span>
              <p className="reply-preview-text">{replyTarget.text}</p>
            </div>
            <button
              type="button"
              className="reply-preview-cancel"
              onClick={cancelReply}
              disabled={isSending}
              aria-label="Annuler la réponse"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )}
        <div className={`input-container${message ? ' input-container-has-message' : ''}`}>
          <button
            type="button"
            className="emoji-toggle"
            onClick={() => setIsEmojiPickerOpen((isOpen) => !isOpen)}
            disabled={disabled || isSending}
            aria-label="Ajouter un emoji"
            aria-expanded={isEmojiPickerOpen}
            aria-controls="emoji-picker"
          >
            <Smile size={20} strokeWidth={2.2} aria-hidden="true" />
          </button>
          <input
            ref={inputRef}
            type="text"
            value={message}
            onChange={(e) => {
              setMessage(e.target.value);
              if (sendError) setSendError('');
            }}
            placeholder={disabled ? "Connexion..." : "Saisissez votre message..."}
            disabled={disabled || isSending}
            maxLength={500}
            aria-label="Votre message"
            aria-describedby={sendError ? 'send-error' : undefined}
            enterKeyHint="send"
          />
          <button 
            type="submit" 
            disabled={disabled || isSending || !message.trim()}
            className="send-button"
            aria-label={isSending ? 'Envoi du message' : 'Envoyer le message'}
          >
            <Send size={20} strokeWidth={2.5} aria-hidden="true" />
          </button>
        </div>
      </div>
      {isEmojiPickerOpen && (
        <div
          id="emoji-picker"
          ref={emojiPickerRef}
          className="emoji-picker"
          role="dialog"
          aria-label="Choisir un emoji"
        >
          {EMOJIS.map((emoji) => (
            <button
              type="button"
              key={emoji}
              onClick={() => insertEmoji(emoji)}
              aria-label={`Ajouter ${emoji}`}
            >
              {emoji}
            </button>
          ))}
        </div>
      )}
      {sendError && <p id="send-error" className="send-error" role="alert">{sendError}</p>}
    </form>
  );
};

export default MessageInput;