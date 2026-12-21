import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Bell,
  Building2,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleX,
  Clock3,
  LayoutDashboard,
  MessageSquareText,
  Plus,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  UsersRound,
  X,
} from 'lucide-react';
import './Backoffice.css';

const initialTopics = [
  {
    id: 1,
    title: 'Assistance compte',
    serviceName: 'support',
    participantIds: ['u-01', 'u-02', 'u-03', 'u-04'],
    participants: [
      { userId: 'u-01', displayName: 'Camille Martin' },
      { userId: 'u-02', displayName: 'Noah Bernard' },
      { userId: 'u-03', displayName: 'Lina Moreau' },
      { userId: 'u-04', displayName: 'Adam Petit' },
    ],
    activity: 'Il y a 4 min',
  },
  {
    id: 2,
    title: 'Questions générales',
    serviceName: 'campus',
    participantIds: ['u-05', 'u-06', 'u-07','u-08','u-09','u-10','u-11','u-12','u-13','u-14','u-15','u-16'],
    participants: [
      { userId: 'u-05', displayName: 'Équipe vie étudiante' },
      { userId: 'u-06', displayName: 'Émile Laurent' },
      { userId: 'u-07', displayName: 'Daimond' },
      {userId: 'u-08', displayName:'Josh'},
      {userId: 'u-09', displayName:'Nookie'},
      {userId: 'u-10', displayName:'Mobast'},

    ],
    activity: 'Il y a 29 min',
  },
  {
    id: 3,
    title: 'Inscription aux cours',
    serviceName: 'campus',
    participantIds: ['u-17', 'u-18', 'u-19'],
    participants: [
      { userId: 'u-17', displayName: 'Sofia Robert' },
      { userId: 'u-18', displayName: 'Lucas Richard' },
    ],
    activity: 'Hier, 16:42',
  },
  {
    id: 4,
    title: 'Support technique',
    serviceName: 'support',
    participantIds: ['u-20', 'u-21', 'u-22', 'u-23', 'u-24'],
    participants: [
      { userId: 'u-20', displayName: 'Équipe support' },
      { userId: 'u-21', displayName: 'Jade Durand' },
    ],
    activity: 'Hier, 14:08',
  },
];

const initialServices = [
  { id: 1, serviceName: 'support-portal', isAuthorized: true, description: 'Portail assistance' },
  { id: 2, serviceName: 'campus-app', isAuthorized: true, description: 'Application Campus' },
  { id: 3, serviceName: 'legacy-portal', isAuthorized: false, description: 'Ancien portail étudiant' },
];

const navigation = [
  { id: 'overview', label: "Vue d’ensemble", icon: LayoutDashboard },
  { id: 'topics', label: 'Salons', icon: MessageSquareText },
  { id: 'services', label: 'Services autorisés', icon: ShieldCheck },
];

const formatServiceName = (serviceName) => serviceName || '—';

function Backoffice() {
  const [activePage, setActivePage] = useState('overview');
  const [topics, setTopics] = useState(initialTopics);
  const [services, setServices] = useState(initialServices);
  const [tenant, setTenant] = useState('Campus Nord');
  const [isTenantMenuOpen, setIsTenantMenuOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [serviceFilter, setServiceFilter] = useState('all');
  const [selectedTopicId, setSelectedTopicId] = useState(null);
  const [modal, setModal] = useState(null);

  const selectedTopic = topics.find((topic) => topic.id === selectedTopicId);
  const activeNavigation = navigation.find((item) => item.id === activePage);
  const filteredTopics = useMemo(() => {
    const normalizedSearch = search.trim().toLocaleLowerCase('fr');
    return topics.filter((topic) => {
      const matchesSearch = topic.title.toLocaleLowerCase('fr').includes(normalizedSearch);
      const matchesService = serviceFilter === 'all' || topic.serviceName === serviceFilter;
      return matchesSearch && matchesService;
    });
  }, [search, serviceFilter, topics]);

  const openPage = (page) => {
    setActivePage(page);
    setSelectedTopicId(null);
    setSearch('');
    setServiceFilter('all');
  };

  const toggleService = (service) => {
    if (service.isAuthorized && !window.confirm(`Révoquer l’accès de « ${service.serviceName} » ?`)) {
      return;
    }

    setServices((currentServices) => currentServices.map((item) => (
      item.id === service.id ? { ...item, isAuthorized: !item.isAuthorized } : item
    )));
  };

  const addTopic = (title, serviceName) => {
    const newTopic = {
      id: Date.now(),
      title,
      serviceName,
      participantIds: [],
      participants: [],
      activity: 'Aucune activité',
    };
    setTopics((currentTopics) => [newTopic, ...currentTopics]);
    setModal(null);
    setActivePage('topics');
    setSelectedTopicId(null);
  };

  const addService = (serviceName, description) => {
    setServices((currentServices) => [
      ...currentServices,
      {
        id: Date.now(),
        serviceName,
        description,
        isAuthorized: false,
      },
    ]);
    setModal(null);
  };

  const removeParticipant = (participant) => {
    if (!selectedTopic || !window.confirm(`Retirer ${participant.displayName} de ce salon ?`)) {
      return;
    }
    setTopics((currentTopics) => currentTopics.map((topic) => (
      topic.id === selectedTopic.id
        ? {
            ...topic,
            participantIds: topic.participantIds.filter((userId) => userId !== participant.userId),
            participants: topic.participants.filter((item) => item.userId !== participant.userId),
          }
        : topic
    )));
  };

  const pageTitle = selectedTopic ? selectedTopic.title : activeNavigation?.label;
  const authorizedCount = services.filter((service) => service.isAuthorized).length;
  const activeServices = [...new Set(topics.map((topic) => topic.serviceName))].length;

  return (
    <div className="backoffice">
      <aside className="backoffice-sidebar">
        <a className="backoffice-brand" href="?view=backoffice" aria-label="Chat, accueil du backoffice">
          <span className="brand-mark"><MessageSquareText size={19} strokeWidth={2.2} /></span>
          <span className="brand-copy">
            <strong>chat<span>.</span></strong>
            <small>ESPACE ADMIN</small>
          </span>
        </a>

        <div className="sidebar-tenant">
          <span className="sidebar-label">ESPACE DE TRAVAIL</span>
          <button
            type="button"
            className="sidebar-tenant-button"
            onClick={() => setIsTenantMenuOpen((isOpen) => !isOpen)}
            aria-expanded={isTenantMenuOpen}
          >
            <span className="tenant-icon"><Building2 size={17} /></span>
            <span className="tenant-copy"><strong>{tenant}</strong><small>Établissement</small></span>
            <ChevronDown size={16} className={isTenantMenuOpen ? 'is-rotated' : ''} />
          </button>
          {isTenantMenuOpen && (
            <div className="tenant-menu">
              {['Campus Nord', 'Campus Sud'].map((tenantName) => (
                <button
                  type="button"
                  key={tenantName}
                  onClick={() => {
                    setTenant(tenantName);
                    setIsTenantMenuOpen(false);
                  }}
                >
                  {tenantName}
                  {tenantName === tenant && <Check size={15} />}
                </button>
              ))}
            </div>
          )}
        </div>

        <nav className="backoffice-nav" aria-label="Navigation principale">
          <span className="sidebar-label">GESTION</span>
          {navigation.map(({ id, label, icon: Icon }) => (
            <button
              type="button"
              key={id}
              className={`nav-item${activePage === id ? ' is-active' : ''}`}
              onClick={() => openPage(id)}
              aria-current={activePage === id ? 'page' : undefined}
            >
              <Icon size={18} strokeWidth={1.9} />
              <span>{label}</span>
              {id === 'topics' && <span className="nav-count">{topics.length}</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="admin-avatar">JK</div>
          <div className="admin-copy"><strong>Josue Kossonou</strong><small>Administrateur</small></div>
          <button type="button" className="icon-button sidebar-more" aria-label="Options du compte">
            <ChevronDown size={16} />
          </button>
        </div>
      </aside>

      <main className="backoffice-main">
        <header className="backoffice-topbar">
          <div className="breadcrumbs">
            <span>Backoffice</span><ChevronRight size={14} />
            <strong>{pageTitle}</strong>
          </div>
          <div className="topbar-actions">
            <span className="demo-indicator"><i /> Données de démonstration</span>
            <button type="button" className="icon-button notification-button" aria-label="Notifications">
              <Bell size={18} /><i />
            </button>
            <div className="topbar-divider" />
            <div className="topbar-user">
              <div className="admin-avatar small">JK</div>
              <span>Josue Kossonou</span>
              <ChevronDown size={15} />
            </div>
          </div>
        </header>

        <div className="backoffice-content">
          {selectedTopic ? (
            <TopicDetail
              topic={selectedTopic}
              onBack={() => setSelectedTopicId(null)}
              onRemoveParticipant={removeParticipant}
            />
          ) : activePage === 'services' ? (
            <ServicesPage
              services={services}
              tenant={tenant}
              onAdd={() => setModal('service')}
              onToggle={toggleService}
            />
          ) : activePage === 'topics' ? (
            <TopicsPage
              topics={filteredTopics}
              serviceNames={[...new Set(topics.map((topic) => topic.serviceName))]}
              search={search}
              serviceFilter={serviceFilter}
              onSearch={setSearch}
              onServiceFilter={setServiceFilter}
              onOpenTopic={setSelectedTopicId}
              onCreate={() => setModal('topic')}
            />
          ) : (
            <Overview
              topics={topics}
              services={services}
              authorizedCount={authorizedCount}
              activeServices={activeServices}
              onOpenTopics={() => openPage('topics')}
              onOpenServices={() => openPage('services')}
              onOpenTopic={setSelectedTopicId}
              onCreate={() => setModal('topic')}
            />
          )}
        </div>
      </main>

      {modal && (
        <ActionModal
          type={modal}
          serviceNames={[...new Set(topics.map((topic) => topic.serviceName))]}
          onClose={() => setModal(null)}
          onAddTopic={addTopic}
          onAddService={addService}
        />
      )}
    </div>
  );
}

function PageHeading({ eyebrow, title, description, action }) {
  return (
    <div className="page-heading">
      <div>
        <div className="page-eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action}
    </div>
  );
}

function PrimaryButton({ children, onClick, icon: Icon = Plus }) {
  return (
    <button type="button" className="primary-button" onClick={onClick}>
      <Icon size={17} strokeWidth={2.1} />{children}
    </button>
  );
}

function Overview({
  topics,
  services,
  authorizedCount,
  activeServices,
  onOpenTopics,
  onOpenServices,
  onOpenTopic,
  onCreate,
}) {
  return (
    <>
      <PageHeading
        eyebrow="CAMPUS NORD · APERÇU"
        title="Vue d’ensemble"
        description="Retrouvez en un coup d’œil l’activité de votre espace de chat."
        action={<PrimaryButton onClick={onCreate}>Nouveau salon</PrimaryButton>}
      />

      <div className="stat-grid">
        <StatCard
          label="Salons actifs"
          value={topics.length}
          note="dans cet établissement"
          icon={MessageSquareText}
          tone="violet"
          trend="+2 ce mois"
          trendIcon={ArrowUpRight}
        />
        <StatCard
          label="Services autorisés"
          value={`${authorizedCount} / ${services.length}`}
          note="intégrations actives"
          icon={ShieldCheck}
          tone="green"
          trend="Tout est à jour"
          trendIcon={CircleCheck}
        />
        <StatCard
          label="Participants"
          value={new Set(topics.flatMap((topic) => topic.participantIds)).size}
          note="sur l’ensemble des salons"
          icon={UsersRound}
          tone="blue"
          trend="Sur 4 salons"
          trendIcon={ArrowUpRight}
        />
        <StatCard
          label="Services utilisés"
          value={activeServices}
          note="sur les salons actifs"
          icon={Activity}
          tone="amber"
          trend="Activité récente"
          trendIcon={Clock3}
        />
      </div>

      <section className="panel recent-panel">
        <div className="panel-heading">
          <div>
            <h2>Salons récents</h2>
            <p>Les dernières conversations de votre établissement</p>
          </div>
          <button type="button" className="text-button" onClick={onOpenTopics}>
            Tous les salons <ArrowRight size={16} />
          </button>
        </div>
        <TopicTable topics={topics.slice(0, 4)} onOpenTopic={onOpenTopic} />
      </section>

      <section className="panel access-panel">
        <div className="panel-heading">
          <div className="panel-icon-heading">
            <span className="panel-icon soft-violet"><ShieldCheck size={19} /></span>
            <div><h2>Accès des services</h2><p>Contrôlez les intégrations autorisées</p></div>
          </div>
          <button type="button" className="text-button" onClick={onOpenServices}>
            Gérer les accès <ArrowRight size={16} />
          </button>
        </div>
        <div className="service-summary-list">
          {services.slice(0, 3).map((service) => (
            <div className="service-summary-row" key={service.id}>
              <span className={`service-logo ${service.serviceName.startsWith('campus') ? 'campus' : ''}`}>
                {service.serviceName.slice(0, 1).toUpperCase()}
              </span>
              <div className="service-summary-copy">
                <strong>{service.serviceName}</strong><small>{service.description}</small>
              </div>
              <AccessBadge isAuthorized={service.isAuthorized} />
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

function StatCard({ label, value, note, icon: Icon, tone, trend, trendIcon: TrendIcon }) {
  return (
    <article className="stat-card">
      <div className="stat-card-top">
        <span className={`stat-icon ${tone}`}><Icon size={19} strokeWidth={1.9} /></span>
        <button type="button" className="stat-menu" aria-label={`Options : ${label}`}>···</button>
      </div>
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
      <div className="stat-footer">
        <span>{note}</span><span className={`stat-trend ${tone}`}><TrendIcon size={13} />{trend}</span>
      </div>
    </article>
  );
}

function TopicsPage({
  topics,
  serviceNames,
  search,
  serviceFilter,
  onSearch,
  onServiceFilter,
  onOpenTopic,
  onCreate,
}) {
  return (
    <>
      <PageHeading
        eyebrow="GESTION DES CONVERSATIONS"
        title="Salons"
        description="Consultez et gérez les salons de discussion de votre établissement."
        action={<PrimaryButton onClick={onCreate}>Nouveau salon</PrimaryButton>}
      />
      <section className="panel topics-panel">
        <div className="topics-toolbar">
          <label className="search-field">
            <Search size={17} />
            <input
              type="search"
              value={search}
              onChange={(event) => onSearch(event.target.value)}
              placeholder="Rechercher un salon…"
              aria-label="Rechercher un salon"
            />
          </label>
          <label className="filter-field">
            <SlidersHorizontal size={16} />
            <select
              value={serviceFilter}
              onChange={(event) => onServiceFilter(event.target.value)}
              aria-label="Filtrer par service"
            >
              <option value="all">Tous les services</option>
              {serviceNames.map((serviceName) => (
                <option key={serviceName} value={serviceName}>{serviceName}</option>
              ))}
            </select>
            <ChevronDown size={15} />
          </label>
          <span className="result-count">{topics.length} salon{topics.length === 1 ? '' : 's'}</span>
        </div>
        <TopicTable topics={topics} onOpenTopic={onOpenTopic} />
        {topics.length === 0 && (
          <div className="empty-state">
            <span><Search size={20} /></span>
            <strong>Aucun salon trouvé</strong>
            <p>Essayez un autre terme ou modifiez le filtre de service.</p>
          </div>
        )}
      </section>
      <p className="demo-footnote">Les salons affichés sont des exemples. La connexion à l’API sera ajoutée lorsque les endpoints d’administration seront disponibles.</p>
    </>
  );
}

function TopicTable({ topics, onOpenTopic }) {
  return (
    <div className="table-scroll">
      <table className="data-table">
        <thead>
          <tr><th>Salon</th><th>Service</th><th>Participants</th><th>Dernière activité</th><th aria-label="Actions" /></tr>
        </thead>
        <tbody>
          {topics.map((topic) => (
            <tr key={topic.id} onClick={() => onOpenTopic(topic.id)} tabIndex={0} onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onOpenTopic(topic.id);
              }
            }}>
              <td><span className="topic-cell"><span className="topic-avatar"><MessageSquareText size={16} /></span><strong>{topic.title}</strong></span></td>
              <td><span className="service-tag">{formatServiceName(topic.serviceName)}</span></td>
              <td><span className="participant-count"><UsersRound size={15} />{topic.participantIds.length}</span></td>
              <td className="activity-cell"><span className="activity-dot" />{topic.activity}</td>
              <td><button type="button" className="row-action" aria-label={`Voir ${topic.title}`} onClick={(event) => {
                event.stopPropagation();
                onOpenTopic(topic.id);
              }}><ChevronRight size={17} /></button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ServicesPage({ services, tenant, onAdd, onToggle }) {
  return (
    <>
      <PageHeading
        eyebrow="SÉCURITÉ & INTÉGRATIONS"
        title="Services autorisés"
        description="Choisissez les intégrations qui peuvent accéder au chat."
        action={<PrimaryButton onClick={onAdd}>Enregistrer un service</PrimaryButton>}
      />
      <div className="security-notice">
        <span><ShieldCheck size={19} /></span>
        <div><strong>Accès refusé par défaut</strong><p>Seuls les services explicitement autorisés peuvent accéder aux salons.</p></div>
      </div>
      <section className="panel services-panel">
        <div className="panel-heading services-heading">
          <div><h2>Intégrations</h2><p>{services.length} service{services.length === 1 ? '' : 's'} configuré{services.length === 1 ? '' : 's'} pour {tenant}</p></div>
          <span className="tenant-pill"><Building2 size={14} />{tenant}</span>
        </div>
        <div className="table-scroll">
          <table className="data-table services-table">
            <thead><tr><th>SERVICE / INTÉGRATION</th><th>ÉTABLISSEMENT</th><th>ACCÈS</th><th className="align-right">ACTION</th></tr></thead>
            <tbody>
              {services.map((service) => (
                <tr key={service.id}>
                  <td>
                    <span className={`service-identity-icon ${service.serviceName.startsWith('campus') ? 'campus' : ''}`}>
                      {service.serviceName.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="service-identity"><strong>{service.serviceName}</strong><small>{service.description}</small></span>
                  </td>
                  <td><span className="table-tenant"><Building2 size={15} />{tenant}</span></td>
                  <td><AccessBadge isAuthorized={service.isAuthorized} /></td>
                  <td className="align-right">
                    <button
                      type="button"
                      className={`access-action${service.isAuthorized ? ' revoke' : ' authorize'}`}
                      onClick={() => onToggle(service)}
                    >
                      {service.isAuthorized ? 'Révoquer' : 'Autoriser'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {services.length === 0 && <div className="empty-state"><strong>Aucun service enregistré</strong><p>Ajoutez un service pour commencer.</p></div>}
      </section>
      <p className="demo-footnote">Cette maquette ne modifie aucun accès réel. Les changements seront appliqués par l’API d’administration à implémenter.</p>
    </>
  );
}

function AccessBadge({ isAuthorized }) {
  return isAuthorized
    ? <span className="access-badge authorized"><CircleCheck size={15} />Autorisé</span>
    : <span className="access-badge denied"><CircleX size={15} />Refusé</span>;
}

function TopicDetail({ topic, onBack, onRemoveParticipant }) {
  return (
    <>
      <button type="button" className="back-link" onClick={onBack}><ChevronLeft size={17} />Retour aux salons</button>
      <PageHeading
        eyebrow={`SALON #${topic.id}`}
        title={topic.title}
        description={`Service associé : ${formatServiceName(topic.serviceName)}`}
        action={<span className="detail-demo-pill"><i />Détail de démonstration</span>}
      />
      <div className="detail-grid">
        <section className="panel participants-panel">
          <div className="panel-heading">
            <div><h2>Participants <span className="heading-count">{topic.participantIds.length}</span></h2><p>Membres de ce salon</p></div>
            <button type="button" className="secondary-button" disabled title="Disponible lorsque l’API d’administration sera connectée">
              <Plus size={16} /> Ajouter
            </button>
          </div>
          {topic.participants.length > 0 ? (
            <div className="participant-list">
              {topic.participants.map((participant, index) => (
                <div className="participant-row" key={participant.userId}>
                  <div className={`participant-avatar avatar-${index % 4}`}>{participant.displayName.split(' ').map((part) => part[0]).slice(0, 2).join('')}</div>
                  <div className="participant-name"><strong>{participant.displayName}</strong><small>Participant</small></div>
                  <button
                    type="button"
                    className="remove-participant"
                    onClick={() => onRemoveParticipant(participant)}
                    aria-label={`Retirer ${participant.displayName}`}
                    title="Retirer ce participant (démo locale)"
                  ><X size={16} /></button>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-state compact"><strong>Aucun participant</strong><p>Les membres s’afficheront ici.</p></div>
          )}
        </section>
        <section className="panel conversation-panel">
          <div className="panel-heading"><div><h2>Conversation</h2><p>Historique des messages</p></div><span className="lock-label"><ShieldCheck size={15} />Permission requise</span></div>
          <div className="history-placeholder">
            <span><MessageSquareText size={22} /></span>
            <strong>Historique non disponible</strong>
            <p>L’historique s’affichera ici lorsque l’API d’administration et les permissions correspondantes seront en place.</p>
          </div>
        </section>
      </div>
    </>
  );
}

function ActionModal({ type, serviceNames, onClose, onAddTopic, onAddService }) {
  const isTopic = type === 'topic';
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [serviceName, setServiceName] = useState('');
  const handleSubmit = (event) => {
    event.preventDefault();
    const normalizedName = name.trim();
    if (!normalizedName) return;
    if (isTopic) {
      onAddTopic(normalizedName, serviceName);
    } else {
      onAddService(normalizedName, description.trim() || 'Nouvelle intégration');
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="action-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div className="modal-heading">
          <span className="modal-icon">{isTopic ? <MessageSquareText size={19} /> : <ShieldCheck size={19} />}</span>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Fermer"><X size={19} /></button>
        </div>
        <h2 id="modal-title">{isTopic ? 'Créer un salon' : 'Enregistrer un service'}</h2>
        <p className="modal-description">
          {isTopic
            ? 'Ajoutez un salon à votre espace de travail. Cette action est uniquement locale pour le moment.'
            : 'Ajoutez une intégration. Son accès restera refusé jusqu’à autorisation explicite.'}
        </p>
        <form onSubmit={handleSubmit}>
          <label className="form-label">
            {isTopic ? 'Nom du salon' : 'Nom du service'}
            <input
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={isTopic ? 'Ex. Assistance compte' : 'Ex. support-portal'}
              required
            />
          </label>
          {isTopic ? (
            <label className="form-label">
              Service associé
              <select value={serviceName} onChange={(event) => setServiceName(event.target.value)} required>
                <option value="" disabled>Choisir un service</option>
                {serviceNames.map((option) => <option value={option} key={option}>{option}</option>)}
              </select>
            </label>
          ) : (
            <label className="form-label">
              Description <span className="optional-label">Facultatif</span>
              <input value={description} onChange={(event) => setDescription(event.target.value)} placeholder="À quoi sert cette intégration ?" />
            </label>
          )}
          <div className="modal-demo-note"><ShieldCheck size={15} />{isTopic ? 'Aucun salon réel ne sera créé.' : 'Le service sera ajouté avec un accès refusé.'}</div>
          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={onClose}>Annuler</button>
            <button type="submit" className="primary-button">{isTopic ? 'Créer le salon' : 'Enregistrer'}</button>
          </div>
        </form>
      </section>
    </div>
  );
}

export default Backoffice;
