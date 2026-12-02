import React, { useEffect, useRef, useState } from 'react';
import { Reply, Send, X } from 'lucide-react';

const MessageInput = ({ onSendMessage, disabled, replyTarget, onCancelReply }) => {
  const [message, setMessage] = useState('');
  const [sendError, setSendError] = useState('');
  const [isSending, setIsSending] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!replyTarget) return;
    inputRef.current?.focus();
  }, [replyTarget]);

  const cancelReply = () => {
    onCancelReply();
    inputRef.current?.focus();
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
      {sendError && <p id="send-error" className="send-error" role="alert">{sendError}</p>}
    </form>
  );
};

export default MessageInput;