export const normalizeTopicSummaries = (value) => {
  if (!Array.isArray(value)) return null;

  const topics = [];
  const topicIds = new Set();
  for (const topic of value) {
    if (
      !topic
      || typeof topic !== 'object'
      || !Number.isInteger(topic.id)
      || topic.id <= 0
      || typeof topic.title !== 'string'
      || !topic.title.trim()
      || topicIds.has(topic.id)
    ) {
      return null;
    }

    topicIds.add(topic.id);
    topics.push({
      id: topic.id,
      serviceName: typeof topic.serviceName === 'string'
        ? topic.serviceName.trim()
        : '',
      title: topic.title.trim(),
      participants: Array.isArray(topic.participants)
        ? topic.participants
        : [],
      lastMessage: topic.lastMessage ?? null,
    });
  }

  return topics;
};
