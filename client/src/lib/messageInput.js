export const insertEmojiAtCursor = ({
  message,
  emoji,
  selectionStart,
  selectionEnd,
  maxLength = 500,
}) => {
  const start = Math.max(0, Math.min(selectionStart ?? message.length, message.length));
  const end = Math.max(start, Math.min(selectionEnd ?? start, message.length));
  const nextMessage = `${message.slice(0, start)}${emoji}${message.slice(end)}`;
  const truncatedMessage = nextMessage.slice(0, maxLength);

  return {
    message: truncatedMessage,
    cursorPosition: Math.min(start + emoji.length, truncatedMessage.length),
  };
};
