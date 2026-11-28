// Droits fins des administrateurs : pour chaque zone du tableau de bord, 0 = pas d'accès, 1 = voir, 2 = modifier.
// Le propriétaire a toujours tout. Pour les autres, les droits enregistrés (colonne admins.perms) l'emportent ;
// sans droits enregistrés, ceux du rôle s'appliquent (ci-dessous). Certaines actions restent réservées au
// propriétaire quels que soient les droits : gérer les administrateurs, Firebase, télécharger/importer/restaurer
// ou supprimer une sauvegarde, vider les erreurs et les événements.

export const ZONES = {
  stats: 'Statistiques, événements, conversions, consommation IA',
  users: 'Utilisateurs (comptes, crédits, export)',
  payments: 'Ventes, paiements, remboursements, codes promo',
  support: 'Avis et support',
  messages: 'Campagnes e-mail et rapports',
  tools: 'Outils et limites',
  settings: "Réglages (offres, IA, e-mails, pilotage de l'appli)",
  releases: "Versions de l'appli",
  content: 'Contenus du site et de l’appli',
  system: 'Serveur, sauvegardes, sécurité, journaux',
};

const ALL = (n) => Object.fromEntries(Object.keys(ZONES).map((z) => [z, n]));
export const ROLE_PERMS = {
  owner: ALL(2),
  admin: { ...ALL(2), releases: 1 },
  support: { stats: 1, users: 1, payments: 1, support: 2, messages: 0, tools: 1, settings: 1, releases: 0, content: 1, system: 0 },
};

/** Droits effectifs d'un administrateur (ligne de la table admins). */
export function permsOf(a) {
  if (!a) return ALL(0);
  if (a.role === 'owner') return ALL(2);
  const base = ROLE_PERMS[a.role] || ROLE_PERMS.support;
  let own = null;
  try { own = a.perms ? JSON.parse(a.perms) : null; } catch { own = null; }
  if (!own) return { ...base };
  return Object.fromEntries(Object.keys(ZONES).map((z) => [z, [0, 1, 2].includes(own[z]) ? own[z] : base[z]]));
}

/** Nettoie des droits reçus du tableau de bord ; null = revenir aux droits du rôle. */
export function cleanPerms(p) {
  if (!p || typeof p !== 'object') return null;
  return Object.fromEntries(Object.keys(ZONES).map((z) => [z, [0, 1, 2].includes(Number(p[z])) ? Number(p[z]) : 0]));
}
