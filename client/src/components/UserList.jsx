import React from 'react';

const UserList = ({ users, presenceAvailable }) => (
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
        {users.map((user) => (
          <li key={user.id} className="user-item">
            <span className="user-avatar" aria-hidden="true">
              {user.name
                .split(/\s+/)
                .slice(0, 2)
                .map((part) => part[0])
                .join('')
                .toUpperCase() || '?'}
            </span>
            <span className="user-name">{user.name}</span>
          </li>
        ))}
      </ul>
    )}
  </section>
);

export default UserList;