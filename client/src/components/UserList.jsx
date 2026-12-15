import React from 'react';
import { resolveParticipantDisplay } from '../lib/participantDisplay';

const UserList = ({ users, presenceAvailable, participantsMap }) => (
  <section className="user-list" aria-labelledby="online-users-heading">
    <div className="user-list-heading">
      <h3 id="online-users-heading">Membres</h3>
      {presenceAvailable && (
        <span className="presence-count" aria-live="polite">{users.length} en ligne</span>
      )}
    </div>
    {!presenceAvailable ? (
      <p className="presence-message">L’application hôte ne fournit pas la présence.</p>
    ) : users.length === 0 ? (
      <p className="presence-message">Aucun participant en ligne.</p>
    ) : (
      <ul className="users">
        {users.map((user) => {
          const display = resolveParticipantDisplay({
            userId: user.id,
            participantsMap,
            fallbackName: user.name,
          });
          return (
            <li key={user.id} className="user-item">
              <span className="user-avatar" aria-hidden="true">
                {display.avatarUrl
                  ? <img className="user-avatar-image" src={display.avatarUrl} alt="" />
                  : display.initials}
              </span>
              <span className="user-name">{display.name}</span>
            </li>
          );
        })}
      </ul>
    )}
  </section>
);

export default UserList;