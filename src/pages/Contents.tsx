// Contenus du site et de l'application, modifiables sans toucher au code : textes de la page d'accueil, fiches des
// outils (nom, phrase courte, présentation, questions fréquentes) et écrans de présentation de l'application.
// « Publier » enregistre et régénère le site aussitôt ; l'application prend les nouveaux écrans à son prochain démarrage.
import { useEffect, useMemo, useState } from 'react';
import { api, fmtDate } from '../api';
import { Alert, Badge, Card, Field, useFlash } from '../ui';

type Lang = 'fr' | 'en';
type Faq = [string, string][];
interface Fiche { nom: string; court: string; intro: string; faq: Faq }
interface ToolDefault { id: string; famille: string; fr: Fiche; en: Fiche }
interface Slide { t: string; d: string }
interface Defaults { accueil: Record<Lang, Record<string, string>>; outils: ToolDefault[]; familles: { id: string; fr: string; en: string }[]; intro: Record<Lang, Slide[]> }
interface Content { accueil?: Partial<Record<Lang, Record<string, string>>>; outils?: Record<string, Partial<Record<Lang, Partial<Fiche>>>>; intro?: Partial<Record<Lang, Slide[]>> }
interface Meta { at: number; by: string; changes: number; published: boolean }

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x ?? {}));

// Textes de l'accueil classés par partie de la page (d'après le début de leur nom).
const PARTS: [string, RegExp][] = [
  ['Haut de page et menu', /^(nav_|pill|h1|lead|apk|cta|t[123]$|chip|phone|toast)/],
  ['Comment ça marche', /^(k_how|h_how|s[123])/],
  ['Outils', /^(k_tools|h_tools|p_tools)/],
  ['Confidentialité', /^(k_priv|h_priv|p_priv|c[123])/],
  ['Chiffres', /^st\d/],
  ['Assistant IA', /^(k_ai|h_ai|p_ai|ai_)/],
  ['Tarifs', /^(k_price|h_price|p_price|pr_|pf|pp|save|per)/],
  ['Bas de page', /^(h_final|p_final|foot|f_)/],
];
const partOf = (k: string) => PARTS.find(([, re]) => re.test(k))?.[0] || 'Paiement et bandeau des cookies';

export default function Contents({ canEdit }: { canEdit: boolean }) {
  const [defaults, setDefaults] = useState<Defaults | null>(null);
  const [saved, setSaved] = useState<Content>({});
  const [draft, setDraft] = useState<Content>({});
  const [meta, setMeta] = useState<Meta | null>(null);
  const [site, setSite] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'accueil' | 'outils' | 'intro'>('accueil');
  const [lang, setLang] = useState<Lang>('fr');
  const [q, setQ] = useState('');
  const [tool, setTool] = useState('merge');
  const [busy, setBusy] = useState(false);
  const [flash, show] = useFlash();

  useEffect(() => {
    api<{ content: Content; defaults: Defaults; meta: Meta | null; site: boolean }>('GET', '/api/admin/content')
      .then((r) => { setDefaults(r.defaults); setSaved(r.content); setDraft(clone(r.content)); setMeta(r.meta); setSite(r.site); })
      .catch((e) => setError(e.message));
  }, []);
  const dirty = useMemo(() => JSON.stringify(normalize(draft)) !== JSON.stringify(normalize(saved)), [draft, saved]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  if (error) return <Alert>{error}</Alert>;
  if (!defaults) return <div className="muted">Chargement des textes…</div>;

  // ---------------------------------------------------------------- Accueil
  const homeVal = (k: string) => draft.accueil?.[lang]?.[k] ?? defaults.accueil[lang][k];
  const setHome = (k: string, v: string) => setDraft((d) => {
    const n = clone(d); n.accueil ||= {}; const m = (n.accueil[lang] ||= {});
    if (v === defaults.accueil[lang][k]) delete m[k]; else m[k] = v;
    return n;
  });
  const homeKeys = Object.keys(defaults.accueil[lang]).filter((k) => {
    if (!q.trim()) return true;
    const s = q.toLowerCase();
    return homeVal(k).toLowerCase().includes(s) || defaults.accueil[lang][k].toLowerCase().includes(s);
  });
  const groups = PARTS.map(([p]) => p).concat('Paiement et bandeau des cookies').map((p) => [p, homeKeys.filter((k) => partOf(k) === p)] as const).filter(([, ks]) => ks.length);

  // ---------------------------------------------------------------- Outils
  const td = defaults.outils.find((o) => o.id === tool)!;
  const toolVal = <K extends keyof Fiche>(c: K): Fiche[K] => (draft.outils?.[tool]?.[lang]?.[c] as Fiche[K]) ?? td[lang][c];
  const setTool_ = <K extends keyof Fiche>(c: K, v: Fiche[K]) => setDraft((d) => {
    const n = clone(d); n.outils ||= {}; const o = (n.outils[tool] ||= {}); const m = (o[lang] ||= {});
    if (JSON.stringify(v) === JSON.stringify(td[lang][c])) delete m[c]; else m[c] = v;
    if (!Object.keys(m).length) delete o[lang];
    if (!Object.keys(o).length) delete n.outils[tool];
    return n;
  });
  const toolChanged = (id: string) => !!draft.outils?.[id] && Object.keys(draft.outils[id]).length > 0;

  // ---------------------------------------------------------------- Écrans de l'appli
  const slideVal = (i: number, c: keyof Slide) => draft.intro?.[lang]?.[i]?.[c] || defaults.intro[lang][i][c];
  const setSlide = (i: number, c: keyof Slide, v: string) => setDraft((d) => {
    const n = clone(d); n.intro ||= {};
    const arr = (n.intro[lang] && n.intro[lang]!.length ? n.intro[lang]! : defaults.intro[lang].map(() => ({ t: '', d: '' })));
    arr[i] = { ...arr[i], [c]: v === defaults.intro[lang][i][c] ? '' : v };
    n.intro[lang] = arr.every((x) => !x.t && !x.d) ? [] : arr;
    return n;
  });

  const publish = async () => {
    setBusy(true);
    try {
      const r = await api<{ content: Content; meta: Meta; site: string | null }>('PUT', '/api/admin/content', { content: draft });
      setSaved(r.content); setDraft(clone(r.content)); setMeta(r.meta);
      show(r.site ? `Publié : site régénéré (${r.meta.changes} texte(s) modifié(s)). L'appli prendra les écrans à son prochain démarrage.` : 'Enregistré (site non relié à ce serveur).');
    } catch (e) { show((e as Error).message, 'error'); } finally { setBusy(false); }
  };
  const changed = (a: string, b: string) => a !== b;
  const Reset = ({ on, onClick }: { on: boolean; onClick: () => void }) => (on && canEdit
    ? <button type="button" className="btn small ghost" title="Remettre le texte d'origine" onClick={onClick}>↺ Texte d'origine</button> : null);
  const input = (value: string, onChange: (v: string) => void, long: boolean, label: string) => (long
    ? <textarea aria-label={label} rows={Math.min(6, Math.max(2, Math.ceil(value.length / 90)))} value={value} disabled={!canEdit} onChange={(e) => onChange(e.target.value)} style={{ width: '100%' }} />
    : <input aria-label={label} value={value} disabled={!canEdit} onChange={(e) => onChange(e.target.value)} style={{ width: '100%' }} />);

  return (
    <div className="stack" style={{ paddingBottom: 70 }}>
      {flash}
      <Card>
        <p style={{ margin: 0 }}>Modifiez ici les textes du <b>site pagio.site</b> et des <b>écrans de présentation de l'application</b>, en français et en anglais.
          Rien n'est visible tant que vous n'avez pas cliqué sur <b>Publier</b> ; le site est alors mis à jour en quelques secondes.
          Un texte remis à l'origine annule la modification. Les prix, eux, se règlent dans « Offres et tarifs ».</p>
        <p className="muted small" style={{ marginBottom: 0 }}>{meta ? `Dernière publication : ${fmtDate(meta.at)} par ${meta.by} · ${meta.changes} texte(s) modifié(s) au total.` : 'Aucune modification publiée pour l\'instant : tous les textes sont ceux d\'origine.'}
          {!site && ' Attention : le dossier du site n\'est pas relié à ce serveur, la publication n\'enregistrera que les textes.'}</p>
      </Card>

      <div className="row gap wrap">
        {([['accueil', "Page d'accueil du site"], ['outils', 'Pages des outils'], ['intro', "Écrans de présentation de l'appli"]] as const).map(([k, l]) =>
          <button key={k} type="button" className={`chip ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
        <span style={{ flex: 1 }} />
        {(['fr', 'en'] as const).map((l) => <button key={l} type="button" className={`chip ${lang === l ? 'on' : ''}`} onClick={() => setLang(l)}>{l === 'fr' ? 'Français' : 'Anglais'}</button>)}
      </div>

      {tab === 'accueil' && <>
        <input type="search" placeholder="Chercher un texte de la page d'accueil…" value={q} onChange={(e) => setQ(e.target.value)} />
        {groups.map(([part, keys]) => (
          <Card key={part} title={part}>
            <div className="stack">{keys.map((k) => {
              const v = homeVal(k); const d = defaults.accueil[lang][k];
              return (
                <div key={k}>
                  <div className="row gap wrap" style={{ alignItems: 'center', marginBottom: 4 }}>
                    {changed(v, d) && <Badge tone="indigo">modifié</Badge>}<Reset on={changed(v, d)} onClick={() => setHome(k, d)} />
                  </div>
                  {input(v, (x) => setHome(k, x), d.length > 70 || d.includes('\n'), `Texte ${k}`)}
                  {changed(v, d) && <p className="muted small" style={{ margin: '4px 0 0' }}>Origine : {d}</p>}
                </div>);
            })}</div>
          </Card>))}
        {!groups.length && <p className="muted">Aucun texte ne correspond à « {q} ».</p>}
      </>}

      {tab === 'outils' && <>
        <Field label="Outil">
          <select value={tool} onChange={(e) => setTool(e.target.value)}>
            {defaults.familles.map((f) => <optgroup key={f.id} label={f.fr}>{defaults.outils.filter((o) => o.famille === f.id).map((o) =>
              <option key={o.id} value={o.id}>{o.fr.nom}{toolChanged(o.id) ? ' (modifié)' : ''}</option>)}</optgroup>)}
          </select>
        </Field>
        <Card title={`${td[lang].nom} — ${lang === 'fr' ? 'page en français' : 'page en anglais'}`}>
          <div className="stack">
            {([['nom', 'Nom de l\'outil (titre de la page et catalogue)', false], ['court', 'Phrase courte (liste des outils)', false], ['intro', 'Présentation (sous le titre, et résumé pour Google)', true]] as const).map(([c, label, long]) => {
              const v = toolVal(c) as string; const d = td[lang][c];
              return (
                <Field key={c} label={label}>
                  <div>{input(v, (x) => setTool_(c, x), long, label)}
                    <div className="row gap wrap" style={{ marginTop: 4 }}>{changed(v, d) && <Badge tone="indigo">modifié</Badge>}<Reset on={changed(v, d)} onClick={() => setTool_(c, d)} /></div></div>
                </Field>);
            })}
            <div>
              <div className="row gap wrap" style={{ alignItems: 'center' }}><b>Questions fréquentes</b>
                {JSON.stringify(toolVal('faq')) !== JSON.stringify(td[lang].faq) && <><Badge tone="indigo">modifié</Badge><Reset on onClick={() => setTool_('faq', td[lang].faq)} /></>}</div>
              <p className="muted small">Deux questions s'ajoutent toujours automatiquement : « est-ce gratuit ? » et « mes documents sont-ils en sécurité ? ».</p>
              <div className="stack">{toolVal('faq').map(([qq, r], i) => (
                <div key={i} className="card" style={{ padding: 10 }}>
                  {input(qq, (x) => setTool_('faq', toolVal('faq').map((f, j) => (j === i ? [x, f[1]] : f)) as Faq), false, `Question ${i + 1}`)}
                  <div style={{ height: 6 }} />
                  {input(r, (x) => setTool_('faq', toolVal('faq').map((f, j) => (j === i ? [f[0], x] : f)) as Faq), true, `Réponse ${i + 1}`)}
                  {canEdit && <button type="button" className="btn small danger" style={{ marginTop: 6 }} onClick={() => setTool_('faq', toolVal('faq').filter((_, j) => j !== i))}>Retirer cette question</button>}
                </div>))}
              </div>
              {canEdit && toolVal('faq').length < 12 && <button type="button" className="btn small" style={{ marginTop: 8 }} onClick={() => setTool_('faq', [...toolVal('faq'), ['', '']])}>+ Ajouter une question</button>}
            </div>
          </div>
        </Card>
      </>}

      {tab === 'intro' && <>
        <p className="muted small" style={{ margin: 0 }}>Ces 4 écrans s'affichent au tout premier lancement de l'application. Les nouveaux textes arrivent sur les téléphones
          au démarrage suivant de l'appli (connexion internet nécessaire), sans nouvelle version à publier.</p>
        {defaults.intro[lang].map((d, i) => (
          <Card key={i} title={`Écran ${i + 1}`}>
            <div className="stack">
              {(['t', 'd'] as const).map((c) => {
                const v = slideVal(i, c);
                return (
                  <Field key={c} label={c === 't' ? 'Titre (80 caractères au plus)' : 'Texte (300 caractères au plus)'}>
                    <div>{input(v, (x) => setSlide(i, c, x), c === 'd', `Écran ${i + 1} ${c === 't' ? 'titre' : 'texte'}`)}
                      <div className="row gap wrap" style={{ marginTop: 4 }}>{changed(v, d[c]) && <Badge tone="indigo">modifié</Badge>}<Reset on={changed(v, d[c])} onClick={() => setSlide(i, c, d[c])} /></div></div>
                  </Field>);
              })}
            </div>
          </Card>))}
      </>}

      {canEdit && (
        <div style={{ position: 'sticky', bottom: 0, zIndex: 5, background: 'var(--card, #fff)', borderTop: '1px solid var(--line)', padding: '10px 0', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className={dirty ? '' : 'muted'} style={{ flex: 1 }}>{dirty ? 'Modifications non publiées' : 'Tout est publié'}</span>
          <button type="button" className="btn" disabled={!dirty || busy} onClick={() => setDraft(clone(saved))}>Annuler mes changements</button>
          <button type="button" className="btn primary" disabled={!dirty || busy} onClick={publish}>{busy ? 'Publication…' : 'Publier'}</button>
        </div>)}
    </div>
  );
}

/** Pour comparer brouillon et version publiée sans tenir compte des objets vides. */
function normalize(c: Content) {
  const out: Content = {};
  for (const l of ['fr', 'en'] as const) {
    const a = c.accueil?.[l]; if (a && Object.keys(a).length) (out.accueil ||= {})[l] = a;
    const i = c.intro?.[l]; if (i && i.some((x) => x.t || x.d)) (out.intro ||= {})[l] = i;
  }
  for (const [id, o] of Object.entries(c.outils || {})) for (const l of ['fr', 'en'] as const) if (o[l] && Object.keys(o[l]!).length) ((out.outils ||= {})[id] ||= {})[l] = o[l];
  return out;
}
