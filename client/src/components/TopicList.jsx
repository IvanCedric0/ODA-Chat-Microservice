import React from 'react';
import { RefreshCw } from 'lucide-react';

const TopicList = ({
  topics,
  activeTopicId,
  isLoading,
  error,
  onSelectTopic,
  onReload,
}) => (
  <aside className="topic-list" aria-label="Liste des salons">
    <div className="topic-list-header">
      <h2>Salons</h2>
      <button
        type="button"
        className="topic-list-reload"
        onClick={onReload}
        disabled={isLoading}
        aria-label="Recharger la liste des salons"
      >
        <RefreshCw size={15} aria-hidden="true" />
        Recharger
      </button>
    </div>

    {error && (
      <p className="topic-list-error" role="alert">
        {error}
      </p>
    )}

    {isLoading ? (
      <p className="topic-list-empty" role="status">Chargement des salons...</p>
    ) : topics.length === 0 ? (
      <p className="topic-list-empty" role="status">Aucun salon disponible.</p>
    ) : (
      <ul className="topic-list-items">
        {topics.map((topic) => (
          <li key={topic.id}>
            <button
              type="button"
              className={`topic-list-item${activeTopicId === topic.id ? ' topic-list-item-active' : ''}`}
              aria-current={activeTopicId === topic.id ? 'page' : undefined}
              onClick={() => onSelectTopic(topic.id)}
            >
              <span className="topic-list-title">{topic.title}</span>
              <span className="topic-list-meta">
                {topic.serviceName}
                {topic.participants.length > 0
                  ? ` · ${topic.participants.length} participant${topic.participants.length === 1 ? '' : 's'}`
                  : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
    )}
  </aside>
);

export default TopicList;
