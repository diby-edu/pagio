// Contenus modifiables depuis le tableau de bord (page « Contenus ») : textes de la page d'accueil du site, fiches des
// outils (nom, phrase courte, présentation, questions fréquentes) et écrans de présentation de l'application.
// Seules les différences avec les textes d'origine sont enregistrées (réglage « content ») : remettre le texte
// d'origine annule la modification. Le site est régénéré par server/deploy/site-src/generer.mjs.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ici = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(ici, '..', '..');

/** Écrans de présentation de l'application (mêmes textes que android/app/src/main/res/values*). */
export const INTRO_DEFAULTS = {
  fr: [
    { t: 'Tous vos PDF, dans votre poche', d: 'Fusionner, compresser, convertir, signer, protéger… 40 outils, la plupart sans connexion.' },
    { t: 'Scannez en une seconde', d: 'Photographiez un document : Pagio trouve les bords, redresse la page et la rend nette comme un vrai scanner.' },
    { t: 'Vos fichiers restent chez vous', d: 'Les outils travaillent sur votre téléphone. Vos documents ne sont envoyés que si vous utilisez une fonction en ligne, puis effacés aussitôt.' },
    { t: "L'assistant IA et Premium", d: 'Résumez un long document, posez-lui des questions. Gratuit pour commencer ; Premium enlève les limites.' },
  ],
  en: [
    { t: 'All your PDFs, in your pocket', d: 'Merge, compress, convert, sign, protect… 40 tools, most of them offline.' },
    { t: 'Scan in a second', d: 'Take a photo of a document: Pagio finds the edges, straightens the page and makes it sharp, like a real scanner.' },
    { t: 'Your files stay with you', d: 'The tools work on your phone. Your documents are only sent if you use an online feature, then deleted right away.' },
    { t: 'AI assistant and Premium', d: 'Summarize a long document, ask it questions. Free to start; Premium removes the limits.' },
  ],
};

/** Emplacements : variables d'environnement dans le conteneur, dossiers du dépôt sinon (tests, ordinateur). */
export function contentPaths(env = process.env) {
  return {
    generator: path.join(env.SITE_SRC_DIR || path.join(REPO, 'server', 'deploy', 'site-src'), 'generer.mjs'),
    webSrc: env.WEB_SRC_DIR || path.join(REPO, 'web', 'src'),
    siteDir: env.SITE_DIR || null,
  };
}

function runGenerator(paths, args, extraEnv) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, PAGIO_WEB_SRC: paths.webSrc, ...extraEnv };
    if (paths.siteDir) { env.PAGIO_SITE = paths.siteDir; env.PAGIO_MANIFEST = path.join(paths.siteDir, 'app', '.vite', 'manifest.json'); }
    execFile(process.execPath, [paths.generator, ...args], { env, timeout: 90_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim().split('\n').slice(-3).join(' ')));
      else resolve(stdout);
    });
  });
}

let cache = null;
/** Textes d'origine : { accueil: {fr, en}, outils: [...], familles, intro }. Gardés en mémoire tant que l'accueil ne change pas. */
export async function contentDefaults(paths) {
  const accueil = path.join(paths.siteDir || path.join(REPO, 'server', 'deploy', 'site'), 'index.html');
  const stamp = `${fs.statSync(accueil).mtimeMs}|${fs.statSync(paths.generator).mtimeMs}`;
  if (cache?.stamp !== stamp) cache = { stamp, value: { ...JSON.parse(await runGenerator(paths, ['--defauts'], { PAGIO_SANS_CONTENUS: '1' })), intro: INTRO_DEFAULTS } };
  return cache.value;
}

const txt = (v, max) => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim().slice(0, max) : '');

/** Ne garde que les textes connus et différents de l'origine ; limite les longueurs. */
export function cleanContent(input, defaults) {
  const out = { accueil: { fr: {}, en: {} }, outils: {}, intro: { fr: [], en: [] } };
  for (const l of ['fr', 'en']) {
    for (const [k, v] of Object.entries(input?.accueil?.[l] || {})) {
      const d = defaults.accueil[l][k]; const t = txt(v, 1500);
      if (typeof d === 'string' && t && t !== d) out.accueil[l][k] = t;
    }
    const intro = Array.isArray(input?.intro?.[l]) ? input.intro[l] : [];
    out.intro[l] = INTRO_DEFAULTS[l].map((d, i) => {
      const t = txt(intro[i]?.t, 80); const dd = txt(intro[i]?.d, 300);
      return { t: t && t !== d.t ? t : '', d: dd && dd !== d.d ? dd : '' };
    });
    if (out.intro[l].every((x) => !x.t && !x.d)) out.intro[l] = [];
  }
  for (const o of defaults.outils) {
    for (const l of ['fr', 'en']) {
      const m = input?.outils?.[o.id]?.[l];
      if (!m) continue;
      const r = {};
      for (const [c, max] of [['nom', 60], ['court', 200], ['intro', 600]]) { const t = txt(m[c], max); if (t && t !== o[l][c]) r[c] = t; }
      if (Array.isArray(m.faq)) {
        const faq = m.faq.slice(0, 12).map((x) => [txt(x?.[0], 200), txt(x?.[1], 1200)]).filter(([qq, a]) => qq && a);
        if (faq.length && JSON.stringify(faq) !== JSON.stringify(o[l].faq)) r.faq = faq;
      }
      if (Object.keys(r).length) (out.outils[o.id] ||= {})[l] = r;
    }
  }
  return out;
}

/** Nombre de textes modifiés (affiché dans le tableau de bord). */
export function countChanges(c) {
  if (!c) return 0;
  let n = 0;
  for (const l of ['fr', 'en']) {
    n += Object.keys(c.accueil?.[l] || {}).length;
    n += (c.intro?.[l] || []).reduce((a, x) => a + (x.t ? 1 : 0) + (x.d ? 1 : 0), 0);
    for (const o of Object.values(c.outils || {})) n += Object.keys(o[l] || {}).length;
  }
  return n;
}

/** Régénère le site avec les textes enregistrés. Renvoie la dernière ligne du générateur. */
export async function publishSite(paths, content, dataDir) {
  if (!paths.siteDir) throw new Error("Le dossier du site n'est pas relié à ce serveur (SITE_DIR)");
  const file = path.join(dataDir, 'contenus.json');
  fs.writeFileSync(file, JSON.stringify(content));
  const out = await runGenerator(paths, [], { PAGIO_CONTENUS: file, PAGIO_LISTE: path.join(dataDir, 'pages-generees.json') });
  return out.trim().split('\n').pop();
}
