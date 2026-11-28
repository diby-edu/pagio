// Réglages des outils de la vague 1 qui demandent plus qu'un champ : miniatures (Organiser), signature à dessiner,
// champs de formulaire, propriétés du document.
import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import * as p2 from '../pdf2';

/** Organiser : miniatures dans l'ordre choisi ; déplacer, pivoter, retirer. */
export function OrganizeEditor({ file, plan, setPlan }: { file: File; plan: p2.PagePlan[]; setPlan: (p: p2.PagePlan[]) => void }) {
  const [thumbs, setThumbs] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    p2.thumbnails(file).then((list) => { if (!live) return; setThumbs(list); setPlan(list.map((_, i) => ({ index: i, rotate: 0 }))); }).catch((e) => setError(e.message));
    return () => { live = false; };
  }, [file]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <p className="notice error">{error}</p>;
  if (!thumbs) return <p className="muted">{t('working')}</p>;
  const move = (i: number, d: number) => { const j = i + d; if (j < 0 || j >= plan.length) return; const n = [...plan]; [n[i], n[j]] = [n[j], n[i]]; setPlan(n); };
  return (
    <div className="thumbs wide">
      {plan.map((p, i) => (
        <figure key={`${p.index}-${i}`} className="thumb">
          <img src={thumbs[p.index]} alt={`${t('page')} ${p.index + 1}`} style={{ transform: `rotate(${p.rotate}deg)` }} />
          <figcaption>{i + 1} <span className="muted">({t('page')} {p.index + 1})</span></figcaption>
          <div className="thumb-actions">
            <button className="icon" aria-label={t('up')} onClick={() => move(i, -1)}>←</button>
            <button className="icon" aria-label={t('angle')} onClick={() => setPlan(plan.map((q, j) => (j === i ? { ...q, rotate: (q.rotate + 90) % 360 } : q)))}>↻</button>
            <button className="icon" aria-label={t('remove')} onClick={() => setPlan(plan.filter((_, j) => j !== i))}>✕</button>
            <button className="icon" aria-label={t('down')} onClick={() => move(i, 1)}>→</button>
          </div>
        </figure>
      ))}
    </div>
  );
}

/** Signature dessinée au doigt ou à la souris ; renvoie une image PNG transparente. */
export function SignPad({ onChange }: { onChange: (png: Uint8Array | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [empty, setEmpty] = useState(true);
  const pos = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return [(e.clientX - r.left) * (ref.current!.width / r.width), (e.clientY - r.top) * (ref.current!.height / r.height)]; };
  const export_ = () => ref.current!.toBlob((b) => b?.arrayBuffer().then((a) => onChange(new Uint8Array(a))), 'image/png');
  const clear = () => { const c = ref.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); setEmpty(true); onChange(null); };
  return (
    <div className="wide">
      <canvas ref={ref} width={600} height={220} className="signpad" aria-label={t('sign_here')}
        onPointerDown={(e) => { drawing.current = true; ref.current!.setPointerCapture(e.pointerId); const ctx = ref.current!.getContext('2d')!; const [x, y] = pos(e); ctx.beginPath(); ctx.moveTo(x, y); }}
        onPointerMove={(e) => { if (!drawing.current) return; const ctx = ref.current!.getContext('2d')!; ctx.lineWidth = 3.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#14152b'; const [x, y] = pos(e); ctx.lineTo(x, y); ctx.stroke(); setEmpty(false); }}
        onPointerUp={() => { drawing.current = false; export_(); }} />
      <div className="row"><span className="muted small">{t('sign_here')}</span>{!empty && <button className="btn" onClick={clear}>{t('clear')}</button>}</div>
    </div>
  );
}

/** Remplir un formulaire : un champ par zone du PDF. */
export function FormFields({ file, values, setValues }: { file: File; values: Record<string, string>; setValues: (v: Record<string, string>) => void }) {
  const [fields, setFields] = useState<p2.Field[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    p2.readFields(file).then((list) => { setFields(list); setValues(Object.fromEntries(list.map((f) => [f.name, f.value]))); }).catch((e) => setError(e.message));
  }, [file]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <p className="notice error">{error}</p>;
  if (!fields) return <p className="muted">{t('working')}</p>;
  if (fields.length === 0) return <p className="notice warn wide">{t('no_fields')}</p>;
  return (
    <div className="form-fields wide">
      {fields.map((f) => (
        <label key={f.name}>{f.name}
          {f.type === 'text' && <input value={values[f.name] ?? ''} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />}
          {f.type === 'check' && <input type="checkbox" checked={!!values[f.name]} onChange={(e) => setValues({ ...values, [f.name]: e.target.checked ? 'oui' : '' })} />}
          {(f.type === 'choice' || f.type === 'radio') && <select value={values[f.name] ?? ''} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}><option value="">—</option>{f.options.map((o) => <option key={o}>{o}</option>)}</select>}
        </label>
      ))}
    </div>
  );
}

/** Propriétés : lecture puis modification du titre, de l'auteur, du sujet et des mots-clés. */
export function MetaEditor({ file, meta, setMeta }: { file: File; meta: p2.Meta | null; setMeta: (m: p2.Meta) => void }) {
  const [error, setError] = useState('');
  useEffect(() => { p2.readMeta(file).then(setMeta).catch((e) => setError(e.message)); }, [file]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <p className="notice error">{error}</p>;
  if (!meta) return <p className="muted">{t('working')}</p>;
  const set = (k: keyof p2.Meta, v: string) => setMeta({ ...meta, [k]: v });
  return (
    <>
      {(['title', 'author', 'subject', 'keywords'] as const).map((k) => <label key={k}>{t(`m_${k}` as Parameters<typeof t>[0])}<input value={meta[k] as string} onChange={(e) => set(k, e.target.value)} /></label>)}
      <p className="muted small wide">{t('m_info', meta.pages, meta.creator || '—', meta.producer || '—', meta.created || '—')}</p>
    </>
  );
}

/** Modifier : la page s'affiche ; toucher un endroit vide y ajoute un texte, qu'on peut écrire, déplacer, régler, supprimer. */
export function TextEditor({ file, marks, setMarks }: { file: File; marks: import('../pdf3').TextMark[]; setMarks: (m: import('../pdf3').TextMark[]) => void }) {
  const [doc, setDoc] = useState<Awaited<ReturnType<typeof import('../preview').openPdf>> | null>(null);
  const [page, setPage] = useState(1);
  const [img, setImg] = useState<string | null>(null);
  const [pageH, setPageH] = useState(842);
  const [sel, setSel] = useState<number | null>(null);
  const [error, setError] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; dx: number; dy: number } | null>(null);
  const en = document.documentElement.lang === 'en';
  useEffect(() => { let d: typeof doc = null; import('../preview').then((p) => p.openPdf(file)).then((x) => { d = x; setDoc(x); }).catch((e) => setError(e.message)); return () => { d?.destroy(); }; }, [file]);
  useEffect(() => { if (!doc) return; setImg(null); doc.getPage(page).then((pg) => setPageH(pg.getViewport({ scale: 1 }).height)); import('../preview').then((p) => p.renderPage(doc, page, Math.min(720, (box.current?.clientWidth || 600)))).then(setImg).catch((e) => setError(e.message)); }, [doc, page]);
  if (error) return <p className="notice error wide">{error}</p>;
  const cur = marks.find((m) => m.id === sel) || null;
  const upd = (id: number, p: Partial<import('../pdf3').TextMark>) => setMarks(marks.map((m) => (m.id === id ? { ...m, ...p } : m)));
  const rel = (e: React.PointerEvent) => { const r = box.current!.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
  return (
    <div className="wide pgw-editor">
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <span className="muted small">{en ? 'Tap the page where you want to write.' : 'Touchez la page à l’endroit où écrire.'}</span>
        {doc && doc.numPages > 1 && <span className="row" style={{ gap: 6 }}>
          <button type="button" className="btn" disabled={page <= 1} onClick={() => { setPage(page - 1); setSel(null); }}>‹</button>
          <span className="small">{page} / {doc.numPages}</span>
          <button type="button" className="btn" disabled={page >= doc.numPages} onClick={() => { setPage(page + 1); setSel(null); }}>›</button>
        </span>}
      </div>
      {cur && <div className="row pgw-edit-tools" style={{ flexWrap: 'wrap', marginTop: 8 }}>
        <label className="check">{en ? 'Size' : 'Taille'}<select value={cur.size} onChange={(e) => upd(cur.id, { size: Number(e.target.value) })}>{[8, 10, 12, 14, 18, 24, 32].map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        <label className="check">{en ? 'Colour' : 'Couleur'}<input type="color" value={cur.color} onChange={(e) => upd(cur.id, { color: e.target.value })} style={{ minHeight: 34, width: 48, padding: 2 }} /></label>
        <button type="button" className="btn" onClick={() => { setMarks(marks.filter((m) => m.id !== cur.id)); setSel(null); }}>{en ? 'Delete this text' : 'Supprimer ce texte'}</button>
      </div>}
      <div ref={box} className="pgw-editpage" style={{ position: 'relative', marginTop: 10, touchAction: drag.current ? 'none' : 'auto' }}
        onPointerDown={(e) => {
          if (e.target !== e.currentTarget && !(e.target as HTMLElement).classList.contains('pgw-editimg')) return;
          const [x, y] = rel(e); const id = Date.now();
          setMarks([...marks, { id, page, x, y, text: '', size: 14, color: '#14152b' }]); setSel(id);
        }}
        onPointerMove={(e) => { if (!drag.current) return; const [x, y] = rel(e); upd(drag.current.id, { x: Math.min(0.98, Math.max(0, x - drag.current.dx)), y: Math.min(0.98, Math.max(0, y - drag.current.dy)) }); }}
        onPointerUp={() => { drag.current = null; }}>
        {img ? <img className="pgw-editimg" src={img} alt="" style={{ width: '100%', display: 'block', borderRadius: 8, boxShadow: '0 6px 24px -12px rgba(0,0,0,.4)' }} /> : <p className="muted">{t('working')}</p>}
        {img && box.current && marks.filter((m) => m.page === page).map((m) => {
          const scale = box.current!.clientHeight / pageH; // points du PDF → pixels à l'écran
          return (
            <div key={m.id} style={{ position: 'absolute', left: `${m.x * 100}%`, top: `${m.y * 100}%`, display: 'flex', alignItems: 'flex-start', gap: 2 }}>
              <span title={en ? 'Move' : 'Déplacer'} style={{ cursor: 'move', background: '#7a5cf0', color: '#fff', borderRadius: 4, fontSize: 11, padding: '0 4px', touchAction: 'none', userSelect: 'none' }}
                onPointerDown={(e) => { e.stopPropagation(); (e.target as HTMLElement).setPointerCapture(e.pointerId); const [x, y] = rel(e); drag.current = { id: m.id, dx: x - m.x, dy: y - m.y }; setSel(m.id); }}
                onPointerMove={(e) => { if (!drag.current) return; const [x, y] = rel(e); upd(m.id, { x: Math.min(0.98, Math.max(0, x - drag.current.dx)), y: Math.min(0.98, Math.max(0, y - drag.current.dy)) }); }}
                onPointerUp={() => { drag.current = null; }}>⠿</span>
              <textarea autoFocus={sel === m.id && !m.text} rows={Math.max(1, m.text.split('\n').length)} value={m.text} placeholder={en ? 'Your text' : 'Votre texte'}
                onFocus={() => setSel(m.id)} onChange={(e) => upd(m.id, { text: e.target.value })}
                style={{ font: `${Math.max(9, m.size * scale)}px Helvetica, Arial, sans-serif`, color: m.color, background: sel === m.id ? 'rgba(122,92,240,.08)' : 'transparent',
                  border: sel === m.id ? '1px dashed #7a5cf0' : '1px dashed transparent', padding: '0 2px', minWidth: 60, resize: 'none', overflow: 'hidden', lineHeight: 1.15, outline: 'none' }} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
