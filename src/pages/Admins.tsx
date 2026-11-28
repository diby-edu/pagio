import { useEffect, useState } from 'react';
import { Admin, Role, api, fmtDate } from '../api';
import { Alert, Badge, Card, Field, Toggle, useFlash } from '../ui';

interface Row { id: number; email: string; name: string; role: Role; active: number; created_at: number; last_login: number | null; totp_enabled: number; perms: Record<string, number>; custom: boolean }
type Perms = Record<string, number>;
const LEVELS = ['Aucun accès', 'Voir', 'Voir et modifier'];
const ROLE_LABEL: Record<Role, string> = { owner: 'Propriétaire (tous les droits)', admin: 'Administrateur', support: 'Support (surtout lecture)' };

export default function Admins({ admin }: { admin: Admin }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, show] = useFlash();
  const [email, setEmail] = useState(''); const [name, setName] = useState(''); const [password, setPassword] = useState(''); const [role, setRole] = useState<Role>('support');
  // Nouveau mot de passe d'un collègue : saisi dans un champ masqué (une fenêtre prompt() l'affichait en clair).
  const [resetFor, setResetFor] = useState<number | null>(null); const [resetPw, setResetPw] = useState('');
  const [zones, setZones] = useState<Record<string, string>>({});
  const [rolePerms, setRolePerms] = useState<Record<string, Perms>>({});
  // Droits en cours de modification (une personne à la fois).
  const [edit, setEdit] = useState<{ id: number; perms: Perms } | null>(null);
  const load = () => api<{ admins: Row[]; zones: Record<string, string>; role_perms: Record<string, Perms> }>('GET', '/api/admin/admins')
    .then((r) => { setRows(r.admins); setZones(r.zones); setRolePerms(r.role_perms); }).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);
  const patch = async (id: number, body: object, msg: string) => { try { await api('PATCH', `/api/admin/admins/${id}`, body); show(msg); load(); } catch (e) { show((e as Error).message, 'error'); } };
  if (error) return <Alert>{error}</Alert>;

  return (
    <div className="stack">
      {flash}
      <Card title="Équipe d'administration">
        {!rows ? <div className="muted">Chargement…</div> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Administrateur</th><th>Rôle</th><th>Actif</th><th>Double authentification</th><th>Dernière connexion</th><th /></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} className={r.active ? '' : 'dim'}>
                <td><strong>{r.name || '—'}</strong>{r.id === admin.id && <Badge tone="indigo">vous</Badge>}<br /><span className="muted small">{r.email}</span></td>
                <td><select value={r.role} disabled={r.id === admin.id} onChange={(e) => patch(r.id, { role: e.target.value }, 'Rôle modifié (droits remis à ceux du rôle)')}>
                  {(Object.keys(ROLE_LABEL) as Role[]).map((k) => <option key={k} value={k}>{ROLE_LABEL[k]}</option>)}</select>
                  {r.role !== 'owner' && <div style={{ marginTop: 6 }}>{r.custom && <Badge tone="indigo">droits personnalisés</Badge>}{' '}
                    <button className="btn small ghost" onClick={() => setEdit({ id: r.id, perms: { ...r.perms } })}>Droits…</button></div>}</td>
                <td><Toggle checked={!!r.active} disabled={r.id === admin.id} onChange={(v) => patch(r.id, { active: v }, v ? 'Accès réactivé' : 'Accès désactivé')} /></td>
                <td>{r.totp_enabled ? <Badge tone="teal">active</Badge> : <Badge tone="coral">inactive</Badge>}</td>
                <td>{fmtDate(r.last_login)}</td>
                <td><div className="row gap wrap">
                  {resetFor === r.id ? (<>
                    <input type="password" autoComplete="new-password" aria-label={`Nouveau mot de passe pour ${r.email}`} placeholder="Nouveau (10+)" autoFocus
                      value={resetPw} onChange={(e) => setResetPw(e.target.value)} />
                    <button className="btn small primary" disabled={resetPw.length < 10}
                      onClick={() => { patch(r.id, { password: resetPw }, 'Mot de passe réinitialisé, sessions de cette personne fermées'); setResetFor(null); setResetPw(''); }}>Valider</button>
                    <button className="btn small ghost" onClick={() => { setResetFor(null); setResetPw(''); }}>Annuler</button>
                  </>) : (
                    <button className="btn small" onClick={() => { setResetFor(r.id); setResetPw(''); }}>Mot de passe…</button>
                  )}
                  {!!r.totp_enabled && r.id !== admin.id && <button className="btn small danger" onClick={() => { if (confirm(`Retirer la double authentification de ${r.email} ? À faire uniquement si cette personne a perdu son téléphone ; elle devra la réactiver.`)) patch(r.id, { reset_2fa: true }, 'Double authentification retirée'); }}>Retirer la 2FA</button>}
                </div></td>
              </tr>))}
            </tbody>
          </table></div>
        )}
      </Card>
      {edit && rows && (() => {
        const r = rows.find((x) => x.id === edit.id)!;
        const base = rolePerms[r.role] || {};
        return (
          <Card title={`Droits de ${r.name || r.email}`} actions={<button className="btn small ghost" onClick={() => setEdit(null)}>Fermer</button>}>
            <p className="muted small" style={{ marginTop: 0 }}>Choisissez, zone par zone, ce que cette personne peut faire. Les menus auxquels elle n'a pas accès
              disparaissent de son tableau de bord et de l'appli Pagio Admin. Gérer les administrateurs, Firebase et restaurer une sauvegarde restent réservés au propriétaire.</p>
            <div className="table-wrap"><table className="table">
              <thead><tr><th>Zone</th><th>Accès</th><th className="muted">Par défaut ({r.role})</th></tr></thead>
              <tbody>{Object.entries(zones).map(([z, label]) => (
                <tr key={z}><td>{label}</td>
                  <td><select aria-label={`Accès : ${label}`} value={edit.perms[z] ?? 0} onChange={(e) => setEdit({ ...edit, perms: { ...edit.perms, [z]: Number(e.target.value) } })}>
                    {LEVELS.map((l, i) => <option key={i} value={i}>{l}</option>)}</select></td>
                  <td className="muted small">{LEVELS[base[z] ?? 0]}</td></tr>))}
              </tbody>
            </table></div>
            <div className="row gap wrap" style={{ marginTop: 12 }}>
              <button className="btn primary" onClick={() => { patch(r.id, { perms: edit.perms }, 'Droits enregistrés : appliqués tout de suite (son menu se met à jour au prochain chargement de la page)'); setEdit(null); }}>Enregistrer</button>
              <button className="btn" onClick={() => { patch(r.id, { perms: null }, 'Droits du rôle rétablis'); setEdit(null); }}>Revenir aux droits du rôle</button>
            </div>
          </Card>
        );
      })()}
      <Card title="Ajouter un administrateur">
        <div className="grid2">
          <Field label="E-mail"><input value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field label="Nom"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Mot de passe initial" hint="10 caractères minimum."><input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <Field label="Rôle"><select value={role} onChange={(e) => setRole(e.target.value as Role)}>{(Object.keys(ROLE_LABEL) as Role[]).map((k) => <option key={k} value={k}>{ROLE_LABEL[k]}</option>)}</select></Field>
        </div>
        <button className="btn primary" onClick={async () => {
          try { await api('POST', '/api/admin/admins', { email, name, password, role }); setEmail(''); setName(''); setPassword(''); show('Administrateur ajouté'); load(); }
          catch (e) { show((e as Error).message, 'error'); }
        }}>Ajouter</button>
      </Card>
    </div>
  );
}
