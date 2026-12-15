export const mapMessageDTO = (message) => ({
  id: message.id,
  text: message.content,
  userId: message.senderId,
  timestamp: message.createdAt,
  isDeleted: message.isDeleted,
  replyTo: message.replyTo
    ? {
      id: message.replyTo.id,
      userId: message.replyTo.senderId,
      text: message.replyTo.content,
      isDeleted: message.replyTo.isDeleted,
    }
    : null,
  ...(typeof message.senderName === 'string' ? { senderName: message.senderName } : {}),
});
