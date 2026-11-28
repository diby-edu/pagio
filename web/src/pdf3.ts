// Outils en ligne de la vague 4 (dans le navigateur) : extraire les images, masquer une information (caviardage réel),
// remplacer du texte, modifier (écrire n'importe où). Les fichiers ne quittent pas l'appareil.
import { PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFDict, PDFArray, StandardFonts, rgb } from 'pdf-lib';
import { Out } from './pdf';
import { pdfjsDoc, safe, zip } from './pdf2';

const base = (name: string) => name.replace(/\.[^.]+$/, '');
const PDF = 'application/pdf';

// ---------------------------------------------------------------- Extraire les images
async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate');
  const out = new Response(new Blob([data]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}
/** Annule les filtres « PNG » appliqués ligne par ligne (Predictor ≥ 10). */
function unpredict(raw: Uint8Array, rowBytes: number, bpp: number): Uint8Array {
  const rows = Math.floor(raw.length / (rowBytes + 1));
  const out = new Uint8Array(rows * rowBytes);
  for (let r = 0; r < rows; r++) {
    const f = raw[r * (rowBytes + 1)];
    const src = r * (rowBytes + 1) + 1; const dst = r * rowBytes; const up = dst - rowBytes;
    for (let i = 0; i < rowBytes; i++) {
      const a = i >= bpp ? out[dst + i - bpp] : 0; const b = r > 0 ? out[up + i] : 0; const c = r > 0 && i >= bpp ? out[up + i - bpp] : 0;
      let v = raw[src + i];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[dst + i] = v & 255;
    }
  }
  return out;
}
const num = (d: PDFDict, k: string) => (d.lookup(PDFName.of(k)) as PDFNumber | undefined)?.asNumber?.();

/**
 * Récupère les images du PDF telles qu'elles y sont enregistrées : photos (JPEG) à l'identique, images en couleurs ou
 * en niveaux de gris recomposées en PNG. Les petites icônes (moins de 24 pixels) et les formats rares sont ignorés.
 */
export async function extractImages(f: File): Promise<{ out: Out; count: number; skipped: number }> {
  const doc = await PDFDocument.load(await f.arrayBuffer(), { ignoreEncryption: false });
  const files: { name: string; bytes: Uint8Array }[] = [];
  let skipped = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const d = obj.dict;
    if (d.lookup(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;
    const w = num(d, 'Width') || 0; const h = num(d, 'Height') || 0;
    if (w < 24 || h < 24) continue;
    const flt = d.lookup(PDFName.of('Filter'));
    const filters = flt instanceof PDFArray ? flt.asArray().map((x) => String(x)) : flt ? [String(flt)] : [];
    const n = files.length + 1;
    try {
      if (filters.length === 1 && filters[0] === '/DCTDecode') { files.push({ name: `image-${String(n).padStart(3, '0')}.jpg`, bytes: obj.contents }); continue; }
      if (!(filters.length === 0 || (filters.length === 1 && filters[0] === '/FlateDecode'))) { skipped++; continue; }
      const bpc = num(d, 'BitsPerComponent') || 8;
      let cs = d.lookup(PDFName.of('ColorSpace'));
      let comps = 0;
      if (cs instanceof PDFArray && String(cs.get(0)) === '/ICCBased') comps = num(cs.lookup(1) as unknown as PDFDict, 'N') || 0;
      else if (String(cs) === '/DeviceRGB') comps = 3; else if (String(cs) === '/DeviceGray') comps = 1;
      if (bpc !== 8 || (comps !== 1 && comps !== 3)) { skipped++; continue; }
      let px = filters.length ? await inflate(obj.contents) : obj.contents;
      const parms = d.lookup(PDFName.of('DecodeParms'));
      const pred = parms instanceof PDFDict ? num(parms, 'Predictor') || 1 : 1;
      if (pred >= 10) px = unpredict(px, w * comps, comps);
      if (px.length < w * h * comps) { skipped++; continue; }
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const ctx = c.getContext('2d')!; const img = ctx.createImageData(w, h);
      for (let i = 0, j = 0; i < w * h; i++, j += comps) {
        const k = i * 4;
        if (comps === 3) { img.data[k] = px[j]; img.data[k + 1] = px[j + 1]; img.data[k + 2] = px[j + 2]; } else { img.data[k] = img.data[k + 1] = img.data[k + 2] = px[j]; }
        img.data[k + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      const png = await new Promise<Uint8Array>((res, rej) => c.toBlob((b) => (b ? b.arrayBuffer().then((a) => res(new Uint8Array(a))) : rej(new Error('image'))), 'image/png'));
      files.push({ name: `image-${String(n).padStart(3, '0')}.png`, bytes: png });
    } catch { skipped++; }
  }
  if (!files.length) throw new Error(skipped ? "Les images de ce PDF sont dans un format qui ne peut pas être extrait ici : essayez « PDF en images »." : "Ce PDF ne contient pas d'image (ou seulement de petites icônes).");
  if (files.length === 1) {
    const one = files[0];
    return { out: { name: `${base(f.name)}_${one.name}`, bytes: one.bytes, type: one.name.endsWith('.jpg') ? 'image/jpeg' : 'image/png' }, count: 1, skipped };
  }
  return { out: zip(files, `${base(f.name)}_images.zip`), count: files.length, skipped };
}

// ---------------------------------------------------------------- Recherche de texte (positions)
interface Hit { page: number; x: number; y: number; w: number; h: number; text: string }
type Doc = Awaited<ReturnType<typeof pdfjsDoc>>;

/** Positions (repère du PDF) de chaque passage trouvé, page par page. `find` reçoit la chaîne d'un bloc de texte. */
async function findHits(doc: Doc, find: (s: string) => [number, number][]): Promise<Hit[]> {
  const hits: Hit[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    for (const it of tc.items) {
      if (!('str' in it) || !it.str) continue;
      const [a, b, , d, e, fy] = it.transform as number[];
      const h = Math.hypot(b, d) || Math.abs(a) || 10;
      const len = it.str.length;
      for (const [s, l] of find(it.str)) {
        hits.push({ page: p, x: e + (it.width * s) / len, y: fy, w: (it.width * l) / len, h, text: it.str.slice(s, s + l) });
      }
    }
  }
  return hits;
}
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function matcher(terms: string[], extra: RegExp[]): (s: string) => [number, number][] {
  const res = [...terms.filter((t) => t.trim()).map((t) => new RegExp(escapeRe(t.trim()), 'gi')), ...extra];
  return (s) => {
    const out: [number, number][] = [];
    for (const re of res) { re.lastIndex = 0; let m; while ((m = re.exec(s))) { if (!m[0]) { re.lastIndex++; continue; } out.push([m.index, m[0].length]); } }
    return out;
  };
}
export const PATTERNS = {
  email: /[\w.+-]+@[\w-]+\.[\w.-]+/g,
  phone: /(?:\+\d{1,3}[\s.-]?)?(?:\d[\s.-]?){8,12}\d/g,
  iban: /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,7}\b/g,
};

// ---------------------------------------------------------------- Masquer une information (caviardage réel)
/**
 * Les pages où une information est trouvée sont refaites en image (avec des bandes noires) : le texte masqué disparaît
 * vraiment du fichier. Les autres pages restent intactes (texte sélectionnable).
 */
export async function redact(f: File, terms: string[], opts: { email: boolean; phone: boolean; iban: boolean }, dpi = 150): Promise<{ out: Out; count: number; pages: number }> {
  const extra = [...(opts.email ? [PATTERNS.email] : []), ...(opts.phone ? [PATTERNS.phone] : []), ...(opts.iban ? [PATTERNS.iban] : [])];
  if (!terms.some((t) => t.trim()) && !extra.length) throw new Error('Indiquez au moins un mot à masquer ou cochez un type d’information.');
  const bytes = new Uint8Array(await f.arrayBuffer());
  const doc = await pdfjsDoc(new Blob([bytes]));
  const hits = await findHits(doc, matcher(terms, extra));
  if (!hits.length) throw new Error('Rien de ce que vous voulez masquer n’a été trouvé dans ce PDF (si c’est un document scanné, passez d’abord par l’OCR).');
  const src = await PDFDocument.load(bytes);
  const out = await PDFDocument.create();
  const byPage = new Map<number, Hit[]>();
  hits.forEach((h) => byPage.set(h.page, [...(byPage.get(h.page) || []), h]));
  for (let p = 1; p <= doc.numPages; p++) {
    const list = byPage.get(p);
    if (!list) { const [cp] = await out.copyPages(src, [p - 1]); out.addPage(cp); continue; }
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: dpi / 72 });
    const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const ctx = c.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas: c } as never).promise;
    ctx.fillStyle = '#000';
    for (const h of list) {
      const [x1, y1, x2, y2] = vp.convertToViewportRectangle([h.x - 1 - h.h * 0.15, h.y - h.h * 0.3, h.x + h.w + 1 + h.h * 0.15, h.y + h.h * 0.98]); // marge : polices réelles plus irrégulières
      ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    }
    const jpg = await new Promise<Uint8Array>((res, rej) => c.toBlob((b) => (b ? b.arrayBuffer().then((a) => res(new Uint8Array(a))) : rej(new Error('image'))), 'image/jpeg', 0.88));
    const v1 = page.getViewport({ scale: 1 });
    const np = out.addPage([v1.width, v1.height]);
    np.drawImage(await out.embedJpg(jpg), { x: 0, y: 0, width: v1.width, height: v1.height });
  }
  out.setProducer('Pagio'); out.setCreator('Pagio');
  return { out: { name: `${base(f.name)}_masque.pdf`, bytes: await out.save(), type: PDF }, count: hits.length, pages: byPage.size };
}

// ---------------------------------------------------------------- Remplacer du texte
/** Recouvre chaque passage trouvé d'un cache blanc et écrit le nouveau texte à la même place, à la même taille. */
export async function replaceText(f: File, find: string, repl: string, matchCase: boolean): Promise<{ out: Out; count: number }> {
  if (!find.trim()) throw new Error('Indiquez le texte à chercher.');
  const bytes = new Uint8Array(await f.arrayBuffer());
  const doc = await pdfjsDoc(new Blob([bytes]));
  const re = new RegExp(escapeRe(find), matchCase ? 'g' : 'gi');
  const hits = await findHits(doc, (s) => { const o: [number, number][] = []; re.lastIndex = 0; let m; while ((m = re.exec(s))) o.push([m.index, m[0].length]); return o; });
  if (!hits.length) throw new Error(`« ${find} » n’a pas été trouvé dans ce PDF (si c’est un document scanné, passez d’abord par l’OCR).`);
  const pdf = await PDFDocument.load(bytes);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = pdf.getPages();
  const text = safe(repl);
  for (const h of hits) {
    const page = pages[h.page - 1];
    const size = Math.max(4, h.h * 0.92);
    const w = Math.max(h.w, font.widthOfTextAtSize(text, size));
    page.drawRectangle({ x: h.x - 0.5, y: h.y - h.h * 0.25, width: h.w + 1, height: h.h * 1.18, color: rgb(1, 1, 1) });
    if (text) page.drawText(text, { x: h.x, y: h.y, size: w > h.w * 1.6 ? size * ((h.w * 1.6) / w) : size, font, color: rgb(0.08, 0.08, 0.12) });
  }
  return { out: { name: `${base(f.name)}_modifie.pdf`, bytes: await pdf.save(), type: PDF }, count: hits.length };
}

// ---------------------------------------------------------------- Modifier : écrire n'importe où
export interface TextMark { id: number; page: number; x: number; y: number; text: string; size: number; color: string }
/** `x`, `y` : position en fraction de la page (0 = gauche / haut) ; `size` en points. */
export async function addTexts(f: File, marks: TextMark[]): Promise<Out> {
  const list = marks.filter((m) => m.text.trim());
  if (!list.length) throw new Error('Touchez la page à l’endroit voulu et écrivez votre texte.');
  const pdf = await PDFDocument.load(await f.arrayBuffer());
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = pdf.getPages();
  for (const m of list) {
    const page = pages[m.page - 1]; if (!page) continue;
    const { width, height } = page.getSize();
    const hex = m.color.replace('#', ''); const col = rgb(parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255);
    m.text.split('\n').forEach((line, i) => page.drawText(safe(line), { x: m.x * width, y: height - m.y * height - m.size * (i + 0.85), size: m.size, font, color: col }));
  }
  return { name: `${base(f.name)}_modifie.pdf`, bytes: await pdf.save(), type: PDF };
}

// ---------------------------------------------------------------- Masquer dans un document Word (.docx)
/** Lit les fichiers d'une archive ZIP (un .docx en est une). */
export async function unzipEntries(buf: Uint8Array): Promise<{ name: string; data: Uint8Array }[]> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Ce fichier Word est illisible (archive abîmée).');
  const count = dv.getUint16(eocd + 10, true); let p = dv.getUint32(eocd + 16, true);
  const out: { name: string; data: Uint8Array }[] = [];
  for (let k = 0; k < count; k++) {
    const method = dv.getUint16(p + 10, true); const csize = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true); const xl = dv.getUint16(p + 30, true); const cl = dv.getUint16(p + 32, true); const local = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nl));
    const lnl = dv.getUint16(local + 26, true); const lxl = dv.getUint16(local + 28, true);
    const raw = buf.subarray(local + 30 + lnl + lxl, local + 30 + lnl + lxl + csize);
    const data = method === 0 ? raw : new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    out.push({ name, data });
    p += 46 + nl + xl + cl;
  }
  return out;
}
const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
/**
 * Remplace réellement, dans le texte du document (corps, en-têtes, pieds de page, notes, commentaires), chaque
 * caractère à cacher par un bloc noir (█) : l'information n'est plus dans le fichier, le reste reste modifiable.
 */
export async function redactDocx(f: File, terms: string[], opts: { email: boolean; phone: boolean; iban: boolean }): Promise<{ out: Out; count: number }> {
  const extra = [...(opts.email ? [PATTERNS.email] : []), ...(opts.phone ? [PATTERNS.phone] : []), ...(opts.iban ? [PATTERNS.iban] : [])];
  if (!terms.some((t) => t.trim()) && !extra.length) throw new Error('Indiquez au moins un mot à masquer ou cochez un type d’information.');
  if (/\.doc$/i.test(f.name)) throw new Error('Ancien format Word (.doc) : enregistrez-le en .docx, ou convertissez-le d’abord en PDF.');
  const find = matcher(terms, extra);
  const entries = await unzipEntries(new Uint8Array(await f.arrayBuffer()));
  let count = 0;
  for (const e of entries) {
    if (!/^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/.test(e.name)) continue;
    const xml = new TextDecoder().decode(e.data);
    const dom = new DOMParser().parseFromString(xml, 'application/xml');
    if (dom.getElementsByTagName('parsererror').length) continue;
    let touched = false;
    for (const para of Array.from(dom.getElementsByTagNameNS(W_NS, 'p'))) {
      // Le texte d'un paragraphe peut être coupé en plusieurs morceaux (mise en forme) : on cherche dans l'ensemble.
      const nodes = Array.from(para.getElementsByTagNameNS(W_NS, 't'));
      const whole = nodes.map((n) => n.textContent || '').join('');
      const hits = find(whole);
      if (!hits.length) continue;
      const hide = new Array(whole.length).fill(false);
      for (const [s, l] of hits) { for (let i = s; i < s + l; i++) hide[i] = true; count++; }
      let pos = 0;
      for (const n of nodes) {
        const tx = n.textContent || '';
        n.textContent = [...tx].map((ch, i) => (hide[pos + i] && ch !== ' ' ? '█' : ch)).join('');
        pos += tx.length;
      }
      touched = true;
    }
    if (touched) {
      const decl = xml.match(/^<\?xml[^>]*\?>/)?.[0] || '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
      e.data = new TextEncoder().encode(decl + '\r\n' + new XMLSerializer().serializeToString(dom).replace(/^<\?xml[^>]*\?>\s*/, ''));
    }
  }
  if (!count) throw new Error('Rien de ce que vous voulez masquer n’a été trouvé dans ce document.');
  const z = zip(entries.map((x) => ({ name: x.name, bytes: x.data })), `${base(f.name)}_masque.docx`);
  return { out: { ...z, type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }, count };
}

// ---------------------------------------------------------------- Étape 5 : dossier de candidature
/** Photo (JPG, PNG, WEBP, HEIC lisible par le navigateur) → JPEG redimensionné (2000 px au plus), sens corrigé. */
async function photoJpeg(f: File): Promise<Uint8Array> {
  const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' }).catch(() => { throw new Error(`Image illisible : ${f.name}`); });
  const s = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  const ctx = c.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
  return new Uint8Array(await (await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('image'))), 'image/jpeg', 0.88))).arrayBuffer());
}

/** Rendu de toutes les pages en images JPEG (résolution, qualité) : le moyen sûr d'atteindre une taille donnée. */
async function rasterize(bytes: Uint8Array, dpi: number, quality: number, onPage?: (i: number, n: number) => void): Promise<Uint8Array> {
  const doc = await pdfjsDoc(new Blob([bytes]));
  const out = await PDFDocument.create();
  for (let p = 1; p <= doc.numPages; p++) {
    onPage?.(p, doc.numPages);
    const page = await doc.getPage(p);
    const v1 = page.getViewport({ scale: 1 }); const vp = page.getViewport({ scale: dpi / 72 });
    const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const ctx = c.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas: c } as never).promise;
    const jpg = new Uint8Array(await (await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('image'))), 'image/jpeg', quality))).arrayBuffer());
    const np = out.addPage([v1.width, v1.height]);
    np.drawImage(await out.embedJpg(jpg), { x: 0, y: 0, width: v1.width, height: v1.height });
  }
  doc.destroy();
  out.setProducer('Pagio'); out.setCreator('Pagio');
  return out.save();
}

/**
 * Un seul PDF à partir des pièces (PDF et photos, dans l'ordre), sous la taille maximale demandée (0 = sans limite).
 * Si l'assemblage dépasse, les pages sont allégées par paliers (résolution et qualité) jusqu'à passer sous la limite.
 */
export async function applicationFile(files: File[], maxBytes: number, title: string, onStep?: (label: string) => void): Promise<{ out: Out; reduced: boolean; level: number }> {
  const doc = await PDFDocument.create();
  for (const f of files) {
    if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') {
      const src = await PDFDocument.load(await f.arrayBuffer()).catch(() => { throw new Error(`« ${f.name} » est protégé ou abîmé : déverrouillez-le ou réparez-le d’abord.`); });
      for (const p of await doc.copyPages(src, src.getPageIndices())) doc.addPage(p);
    } else {
      const img = await doc.embedJpg(await photoJpeg(f));
      // Page A4 dans le sens de la photo, avec une petite marge.
      const [w, h] = img.width > img.height ? [842, 595] : [595, 842];
      const s = Math.min((w - 40) / img.width, (h - 40) / img.height);
      doc.addPage([w, h]).drawImage(img, { x: (w - img.width * s) / 2, y: (h - img.height * s) / 2, width: img.width * s, height: img.height * s });
    }
  }
  if (title.trim()) doc.setTitle(title.trim());
  doc.setProducer('Pagio'); doc.setCreator('Pagio');
  let bytes = await doc.save({ useObjectStreams: true });
  const name = `${title.trim() ? title.trim().replace(/[\/:*?"<>|]+/g, '').replace(/\s+/g, '_') : 'Dossier_candidature'}.pdf`;
  if (!maxBytes || bytes.length <= maxBytes) return { out: { name, bytes, type: PDF }, reduced: false, level: 0 };
  // Paliers : du plus net au plus léger.
  const levels: [number, number][] = [[150, 0.75], [120, 0.66], [100, 0.58], [85, 0.5], [72, 0.42], [60, 0.35]];
  let best = bytes;
  for (let i = 0; i < levels.length; i++) {
    const [dpi, q] = levels[i];
    const small = await rasterize(bytes, dpi, q, (p, n) => onStep?.(`Allègement (palier ${i + 1}) : page ${p} sur ${n}`));
    if (small.length < best.length) best = small;
    if (small.length <= maxBytes) return { out: { name, bytes: small, type: PDF }, reduced: true, level: i + 1 };
  }
  const mo = (n: number) => (n < 1048576 ? `${Math.round(n / 1024)} Ko` : `${(n / 1048576).toFixed(1)} Mo`);
  throw new Error(`Impossible de descendre sous ${mo(maxBytes)} : le plus léger obtenu fait ${mo(best.length)}. Retirez des pages ou choisissez une taille plus grande.`);
}

// ---------------------------------------------------------------- Étape 5 : modèles de documents
export interface Champ { k: string; label: string; type?: 'text' | 'textarea' | 'date'; requis?: boolean; placeholder?: string }
export interface Modele {
  slug: string; nom: string; premium: boolean; disposition: 'lettre' | 'attestation'; titre?: string; court: string; intro: string; mots: string[];
  champs: Champ[]; destinataire?: string[]; objet?: string; corps: string[]; signatures?: string[];
}
const frDate = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : v);
/**
 * Remplace {{cle}} par la saisie. Une ligne « A|B » : la dernière variante dont tous les champs sont remplis.
 * Renvoie null si un champ de la ligne est vide (la ligne disparaît), sauf `keepEmpty` (texte avec « … »).
 */
function fill(line: string, v: Record<string, string>, keepEmpty = false): string | null {
  const parts = line.split('|');
  const ok = (p: string) => [...p.matchAll(/\{\{(\w+)\}\}/g)].every((m) => (v[m[1]] || '').trim());
  const pick = [...parts].reverse().find(ok) ?? (keepEmpty ? parts[0] : null);
  if (pick === null) return null;
  return pick.replace(/\{\{(\w+)\}\}/g, (_, k) => (v[k] || '').trim() || '…');
}
/** Lettre ou attestation mise en page sur A4 (marges 2 cm, Helvetica), prête à imprimer et signer. */
export async function renderModele(m: Modele, values: Record<string, string>): Promise<Out> {
  const miss = m.champs.filter((c) => c.requis && !(values[c.k] || '').trim());
  if (miss.length) throw new Error(`À remplir : ${miss.map((c) => c.label).join(', ')}.`);
  const v: Record<string, string> = {};
  for (const c of m.champs) v[c.k] = c.type === 'date' ? frDate(values[c.k] || '') : (values[c.k] || '');
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica); const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 595.28, H = 841.89, L = 57, R = W - 57, maxW = R - L, ink = rgb(0.08, 0.08, 0.12);
  let page = pdf.addPage([W, H]); let y = H - 60;
  const need = (h: number) => { if (y - h < 60) { page = pdf.addPage([W, H]); y = H - 60; } };
  const wrap = (text: string, f = font, size = 11.5, width = maxW) => {
    const lines: string[] = [];
    for (const para of safe(text).split('\n')) {
      let cur = '';
      for (const word of para.split(/\s+/)) { const t = cur ? `${cur} ${word}` : word; if (f.widthOfTextAtSize(t, size) > width && cur) { lines.push(cur); cur = word; } else cur = t; }
      lines.push(cur);
    }
    return lines;
  };
  const write = (text: string, opts: { f?: typeof font; size?: number; align?: 'left' | 'right' | 'center'; gap?: number } = {}) => {
    const f = opts.f || font; const size = opts.size || 11.5;
    for (const ln of wrap(text, f, size)) {
      need(size * 1.5);
      const w = f.widthOfTextAtSize(ln, size);
      const x = opts.align === 'right' ? R - w : opts.align === 'center' ? (W - w) / 2 : L;
      page.drawText(ln, { x, y, size, font: f, color: ink }); y -= size * 1.45;
    }
    y -= opts.gap ?? 0;
  };
  const lieuDate = fill('{{ville}}, le {{date}}', v, true)!;
  if (m.disposition === 'lettre') {
    // Expéditeur (en haut à gauche), destinataire (à droite), lieu et date, objet.
    for (const k of ['nom', 'adresse', 'contact']) if ((v[k] || '').trim()) write(v[k], { f: k === 'nom' ? bold : font });
    y -= 18;
    for (const d of m.destinataire || []) { const t = fill(d, v); if (t) write(t, { align: 'right', f: d === m.destinataire![0] ? bold : font }); }
    y -= 14; write(lieuDate, { align: 'right', gap: 22 });
    if (m.objet) { const o = fill(m.objet, v, true)!; write(`Objet : ${o}`, { f: bold, gap: 18 }); }
  } else {
    y -= 30; write(m.titre || m.nom.toUpperCase(), { f: bold, size: 17, align: 'center', gap: 34 });
  }
  for (const c of m.corps) { const t = fill(c, v, true); if (t) write(t, { gap: 9 }); }
  y -= 10;
  if (m.disposition === 'attestation') write(`Fait à ${lieuDate}`, { align: 'right', gap: 30 });
  const sigs = (m.signatures || [v.nom || '']).map((s) => fill(s, v, true)!).filter(Boolean);
  // Signature : le nom (ou la mention) puis un espace blanc pour signer à la main.
  need(110);
  if (sigs.length === 1) write(sigs[0], { align: 'right', f: bold });
  else {
    const colW = maxW / sigs.length;
    let lowest = y;
    sigs.forEach((s, i) => { const lines = wrap(s, bold, 10, colW - 16); lines.forEach((ln, j) => page.drawText(ln, { x: L + i * colW, y: y - j * 13, size: 10, font: bold, color: ink })); lowest = Math.min(lowest, y - lines.length * 13); });
    y = lowest;
  }
  y -= 70;
  pdf.setTitle(m.nom); pdf.setProducer('Pagio'); pdf.setCreator('Pagio');
  return { name: `${m.nom.replace(/[’']/g, '').replace(/\s+/g, '_')}.pdf`, bytes: await pdf.save(), type: PDF };
}
