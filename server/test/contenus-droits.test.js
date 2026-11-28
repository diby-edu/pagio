// Contenus modifiables (textes du site et de l'appli) et droits fins des administrateurs par zone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../src/db.js';
import { hashPassword } from '../src/security.js';
import { createApp } from '../src/app.js';
import { contentPaths } from '../src/content.js';

async function setup(siteDir = null) {
  const db = openDb(':memory:');
  for (const [email, role] of [['owner@test.fr', 'owner'], ['admin@test.fr', 'admin'], ['support@test.fr', 'support']]) {
    db.prepare('INSERT INTO admins (email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)').run(email, role, hashPassword('motdepasse-admin'), role, Date.now());
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pagio-contenus-'));
  const app = createApp({ db, secret: 's', dataDir: dir, contentDirs: { ...contentPaths({}), siteDir } });
  const http = app.listen(0); await new Promise((r) => http.once('listening', r));
  const base = `http://127.0.0.1:${http.address().port}`;
  const call = async (token, method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const login = async (email) => (await call(null, 'POST', '/api/admin/login', { email, password: 'motdepasse-admin' })).body.token;
  return { db, call, login, close: () => http.close() };
}

test('droits fins : rôle par défaut, droits personnalisés, propriétaire seul pour les administrateurs', async () => {
  const { call, login, close, db } = await setup();
  try {
    const owner = await login('owner@test.fr'); const support = await login('support@test.fr');
    // Support : voit les utilisateurs, ne crée pas de compte, ne voit pas les campagnes.
    assert.equal((await call(support, 'GET', '/api/admin/users')).status, 200);
    assert.equal((await call(support, 'POST', '/api/admin/users', { email: 'x@test.fr', password: 'motdepasse12' })).status, 403);
    assert.equal((await call(support, 'GET', '/api/admin/campaigns')).status, 403);
    assert.equal((await call(support, 'GET', '/api/admin/admins')).status, 403);
    const me = await call(support, 'GET', '/api/admin/me');
    assert.equal(me.body.admin?.perms?.users ?? me.body.perms?.users, 1);

    // Le propriétaire donne au support le droit de modifier les utilisateurs et retire les statistiques.
    const list = await call(owner, 'GET', '/api/admin/admins');
    assert.ok(list.body.zones.users && list.body.role_perms.support);
    const sup = list.body.admins.find((a) => a.email === 'support@test.fr');
    assert.equal(sup.custom, false);
    assert.equal((await call(owner, 'PATCH', `/api/admin/admins/${sup.id}`, { perms: { ...sup.perms, users: 2, stats: 0 } })).status, 200);
    assert.equal((await call(support, 'POST', '/api/admin/users', { email: 'x@test.fr', password: 'motdepasse12' })).status, 200);
    assert.equal((await call(support, 'GET', '/api/admin/stats')).status, 403);
    // Retour aux droits du rôle.
    await call(owner, 'PATCH', `/api/admin/admins/${sup.id}`, { perms: null });
    assert.equal((await call(support, 'GET', '/api/admin/stats')).status, 200);
    assert.equal(db.prepare('SELECT perms FROM admins WHERE id = ?').get(sup.id).perms, null);
    // Un administrateur ordinaire ne peut pas changer les droits.
    const admin = await login('admin@test.fr');
    assert.equal((await call(admin, 'PATCH', `/api/admin/admins/${sup.id}`, { perms: { users: 2 } })).status, 403);
    // Versions de l'appli : un administrateur voit, ne publie pas, sauf si on le lui permet.
    assert.equal((await call(admin, 'GET', '/api/admin/releases')).status, 200);
  } finally { close(); }
});

test("contenus : textes d'origine, modifications enregistrées sans doublon, publication du site, écrans de l'appli", async () => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), 'pagio-site-'));
  fs.cpSync(path.resolve('deploy', 'site'), site, { recursive: true });
  const { call, login, close } = await setup(site);
  try {
    const owner = await login('owner@test.fr'); const support = await login('support@test.fr');
    const g = await call(support, 'GET', '/api/admin/content');
    assert.equal(g.status, 200);
    const d = g.body.defaults;
    assert.equal(typeof d.accueil.fr.h1a, 'string');
    assert.ok(d.outils.find((o) => o.id === 'merge').fr.faq.length > 0);
    assert.equal(d.intro.fr.length, 4);
    // Le support voit mais ne publie pas.
    assert.equal((await call(support, 'PUT', '/api/admin/content', { content: {} })).status, 403);

    const content = {
      accueil: { fr: { h1a: 'Vos PDF, simplement.', h1b: d.accueil.fr.h1b, inconnu: 'x' }, en: {} },
      outils: { merge: { fr: { nom: 'Assembler des PDF', court: d.outils.find((o) => o.id === 'merge').fr.court, faq: [['Question test ?', 'Réponse test.']] } } },
      intro: { fr: [{ t: 'Bienvenue sur Pagio', d: '' }], en: [] },
    };
    const p = await call(owner, 'PUT', '/api/admin/content', { content });
    assert.equal(p.status, 200, JSON.stringify(p.body));
    // Seules les vraies différences sont gardées.
    assert.deepEqual(p.body.content.accueil.fr, { h1a: 'Vos PDF, simplement.' });
    assert.deepEqual(Object.keys(p.body.content.outils.merge.fr).sort(), ['faq', 'nom']);
    assert.equal(p.body.meta.changes, 4);
    assert.ok(p.body.site);
    // Le site est régénéré : accueil (texte de la page et dictionnaire) et page de l'outil.
    const home = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
    assert.match(home, /data-i18n="h1a">Vos PDF, simplement\.</);
    assert.match(fs.readFileSync(path.join(site, 'fusionner-pdf', 'index.html'), 'utf8'), /<h1>Assembler des PDF<\/h1>[\s\S]*Question test \?/);
    // Public : lu par le générateur et par l'application.
    assert.equal((await call(null, 'GET', '/api/app/content')).body.content.accueil.fr.h1a, 'Vos PDF, simplement.');
    const cfg = (await call(null, 'GET', '/api/app/config')).body;
    assert.equal(cfg.intro.fr[0].t, 'Bienvenue sur Pagio');
    assert.equal(cfg.intro.fr[1].t, '');

    // Tout remettre à l'origine défait les modifications sur le site.
    const r = await call(owner, 'PUT', '/api/admin/content', { content: { accueil: { fr: { h1a: d.accueil.fr.h1a } } } });
    assert.equal(r.body.meta.changes, 0);
    assert.match(fs.readFileSync(path.join(site, 'index.html'), 'utf8'), new RegExp(`data-i18n="h1a">${d.accueil.fr.h1a.replace('.', '\\.')}<`));
  } finally { close(); fs.rmSync(site, { recursive: true, force: true }); }
});
