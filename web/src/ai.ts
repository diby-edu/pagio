// Outils IA (étape 6, Premium) : discussion avec un PDF (pages citées), extraction vers Excel, traduction en gardant la
// mise en page. L'IA est appelée par le serveur Pagio (/api/ai/complete) : 1 crédit par appel.
import { api } from './api';
import { Out } from './pdf';
import { pdfjsDoc, zip } from './pdf2';

const base = (name: string) => name.replace(/\.[^.]+$/, '');

export interface AiAnswer { text: string; credits_left: number }
export const ask = (system: string, messages: { role: 'user' | 'assistant'; content: string }[], max_tokens = 1800) =>
  api<AiAnswer>('POST', '/api/ai/complete', { system, messages, max_tokens });

/** Texte du PDF page par page (« [Page 3] … »), pour que l'IA puisse citer ses sources. */
export async function pagesText(f: Blob, maxChars = 100_000): Promise<{ text: string; pages: number }> {
  const doc = await pdfjsDoc(f);
  let text = '';
  for (let p = 1; p <= doc.numPages && text.length < maxChars; p++) {
    const tc = await (await doc.getPage(p)).getTextContent();
    let line = ''; let lastY: number | null = null; let page = '';
    for (const it of tc.items) {
      if (!('str' in it)) continue;
      const y = (it.transform as number[])[5];
      if (lastY !== null && Math.abs(y - lastY) > 2) { page += line.trimEnd() + '\n'; line = ''; }
      line += it.str + (it.hasEOL ? '' : ' '); lastY = y;
    }
    page += line.trimEnd();
    text += `\n[Page ${p}]\n${page.trim()}\n`;
  }
  const pages = doc.numPages; doc.destroy();
  if (!text.replace(/\[Page \d+\]/g, '').trim()) throw new Error("Ce PDF ne contient pas de texte (document scanné) : passez-le d'abord par l'outil OCR, puis revenez ici.");
  return { text: text.slice(0, maxChars), pages };
}

/** Le premier tableau ou objet JSON trouvé dans une réponse (l'IA ajoute parfois du texte autour). */
export function parseJson<T>(s: string): T {
  const t = s.replace(/^```(?:json)?/m, '').replace(/```\s*$/m, '');
  const i = Math.min(...['[', '{'].map((c) => { const k = t.indexOf(c); return k < 0 ? Infinity : k; }));
  const j = Math.max(t.lastIndexOf(']'), t.lastIndexOf('}'));
  if (!Number.isFinite(i) || j < i) throw new Error("La réponse de l'IA n'a pas pu être lue. Réessayez.");
  return JSON.parse(t.slice(i, j + 1)) as T;
}

// ---------------------------------------------------------------- Classeur Excel (.xlsx) minimal
const xmlEsc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]!)).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
const col = (i: number) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
/** Montant écrit « 1 250 000 F », « 12,50 € » → nombre ; sinon le texte tel quel. */
const asNumber = (v: unknown): number | null => {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string') return null;
  const t = v.replace(/[\s  ]/g, '').replace(/(FCFA|CFA|XOF|F|€|EUR|\$|USD)$/i, '');
  if (!/^-?\d+([.,]\d+)?$/.test(t)) return null;
  return Number(t.replace(',', '.'));
};
export function xlsx(sheets: { name: string; rows: unknown[][] }[], fileName: string): Out {
  const enc = new TextEncoder();
  const sheetXml = (rows: unknown[][]) => {
    const widths = rows[0]?.map((_, c) => Math.min(60, Math.max(10, ...rows.map((r) => String(r[c] ?? '').length + 2)))) || [];
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
      const ref = `${col(ci)}${ri + 1}`; const n = ri > 0 ? asNumber(v) : null;
      if (v === null || v === undefined || v === '') return '';
      return n !== null ? `<c r="${ref}"><v>${n}</v></c>` : `<c r="${ref}" t="inlineStr"${ri === 0 ? ' s="1"' : ''}><is><t xml:space="preserve">${xmlEsc(String(v))}</t></is></c>`;
    }).join('')}</row>`).join('')}</sheetData></worksheet>`;
  };
  const files = [
    { name: '[Content_Types].xml', bytes: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`) },
    { name: '_rels/.rels', bytes: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`) },
    { name: 'xl/workbook.xml', bytes: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xmlEsc(s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || `Feuille${i + 1}`)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`) },
    { name: 'xl/_rels/workbook.xml.rels', bytes: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`) },
    { name: 'xl/styles.xml', bytes: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF4535C9"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/></cellXfs></styleSheet>`) },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, bytes: enc.encode(sheetXml(s.rows)) })),
  ];
  return { ...zip(files, fileName), type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
}

// ---------------------------------------------------------------- Extraction vers Excel
export const KINDS: Record<string, { fr: string; en: string; columns: string[]; perRow: 'document' | 'ligne'; hint: string }> = {
  facture: { fr: 'Factures et reçus', en: 'Invoices and receipts', perRow: 'document', columns: ['Fournisseur', 'Numéro', 'Date', 'Client', 'Montant HT', 'TVA', 'Montant TTC', 'Devise', 'Échéance'],
    hint: 'Une ligne par facture ou reçu. Montants en nombres, sans espaces ni devise ; dates au format JJ/MM/AAAA.' },
  releve: { fr: 'Relevés bancaires', en: 'Bank statements', perRow: 'ligne', columns: ['Date', 'Libellé', 'Débit', 'Crédit', 'Solde'],
    hint: 'Une ligne par opération, dans l’ordre du relevé. Débit et crédit en nombres positifs ; dates JJ/MM/AAAA.' },
  cv: { fr: 'CV', en: 'CVs / résumés', perRow: 'document', columns: ['Nom', 'E-mail', 'Téléphone', 'Ville', 'Poste visé ou actuel', "Années d'expérience", 'Diplôme le plus élevé', 'Compétences clés', 'Langues'],
    hint: 'Une ligne par CV. Années d’expérience en nombre ; compétences séparées par des virgules.' },
  autre: { fr: 'Autre (je choisis les colonnes)', en: 'Other (I choose the columns)', perRow: 'ligne', columns: [], hint: 'Une ligne par élément trouvé.' },
};
/** Un appel IA par document ; toutes les lignes dans une seule feuille (avec le nom du fichier en première colonne). */
export async function extractToExcel(files: File[], kind: string, customCols: string[], onStep: (label: string) => void): Promise<{ out: Out; rows: number; credits: number | null }> {
  const k = KINDS[kind] || KINDS.facture;
  const columns = kind === 'autre' ? customCols.filter(Boolean) : k.columns;
  if (!columns.length) throw new Error('Indiquez les colonnes voulues, séparées par des virgules.');
  const rows: unknown[][] = [['Fichier', ...columns]];
  let credits: number | null = null;
  for (let i = 0; i < files.length; i++) {
    onStep(`Lecture par l’IA : ${files[i].name} (${i + 1} sur ${files.length})`);
    const { text } = await pagesText(files[i], 60_000);
    const system = `Tu extrais des données de documents pour un tableau Excel. Réponds UNIQUEMENT par un tableau JSON d'objets dont les clés sont exactement : ${JSON.stringify(columns)}. ${k.hint} Valeur absente : chaîne vide. N'invente rien.`;
    const a = await ask(system, [{ role: 'user', content: `Document « ${files[i].name} » :\n${text}` }], 6000);
    credits = a.credits_left;
    const data = parseJson<Record<string, unknown>[] | Record<string, unknown>>(a.text);
    for (const r of Array.isArray(data) ? data : [data]) rows.push([files[i].name, ...columns.map((c) => r?.[c] ?? '')]);
  }
  const name = files.length === 1 ? `${base(files[0].name)}_extraction.xlsx` : 'extraction_pagio.xlsx';
  return { out: xlsx([{ name: k.fr.split(' ')[0], rows }], name), rows: rows.length - 1, credits };
}

// ---------------------------------------------------------------- Traduction (Word, PowerPoint, PDF)
async function unzipAll(buf: Uint8Array): Promise<{ name: string; data: Uint8Array }[]> {
  const { unzipEntries } = await import('./pdf3');
  return unzipEntries(buf);
}
/** Traduit une liste de textes par paquets (un appel IA par paquet), en gardant l'ordre. */
async function translateList(texts: string[], target: string, onStep: (label: string) => void): Promise<{ out: string[]; credits: number | null }> {
  const out: string[] = new Array(texts.length).fill('');
  const batches: number[][] = []; let cur: number[] = []; let size = 0;
  texts.forEach((t, i) => { if (!t.trim()) { out[i] = t; return; } if (size + t.length > 5000 && cur.length) { batches.push(cur); cur = []; size = 0; } cur.push(i); size += t.length; });
  if (cur.length) batches.push(cur);
  let credits: number | null = null;
  for (let b = 0; b < batches.length; b++) {
    onStep(`Traduction : partie ${b + 1} sur ${batches.length}`);
    const items = batches[b].map((i) => texts[i]);
    const system = `Tu es un traducteur professionnel. Traduis chaque élément du tableau JSON en ${target}, fidèlement, en gardant le ton, les nombres, les noms propres et la ponctuation. Réponds UNIQUEMENT par un tableau JSON de même longueur (${items.length} éléments), dans le même ordre.`;
    const a = await ask(system, [{ role: 'user', content: JSON.stringify(items) }], 8000);
    credits = a.credits_left;
    const tr = parseJson<string[]>(a.text);
    if (!Array.isArray(tr) || tr.length !== items.length) throw new Error("La traduction n'a pas pu être alignée sur le document. Réessayez.");
    batches[b].forEach((i, j) => { out[i] = String(tr[j] ?? texts[i]); });
  }
  return { out, credits };
}
const LANG_CODES: Record<string, string> = { anglais: 'en', english: 'en', français: 'fr', french: 'fr', espagnol: 'es', spanish: 'es', portugais: 'pt', portuguese: 'pt', allemand: 'de', german: 'de', arabe: 'ar', arabic: 'ar', chinois: 'zh', chinese: 'zh' };
/** Word (.docx) ou PowerPoint (.pptx) : chaque paragraphe est traduit sur place ; styles, images et tableaux restent. */
export async function translateOffice(f: File | Blob, name: string, target: string, onStep: (label: string) => void): Promise<{ out: Out; credits: number | null; paragraphs: number }> {
  const isPpt = /\.pptx$/i.test(name);
  const entries = await unzipAll(new Uint8Array(await f.arrayBuffer()));
  const ns = isPpt ? 'http://schemas.openxmlformats.org/drawingml/2006/main' : 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const partRe = isPpt ? /^ppt\/(slides\/slide\d+|notesSlides\/notesSlide\d+)\.xml$/ : /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/;
  const parts: { e: { name: string; data: Uint8Array }; dom: Document; decl: string }[] = [];
  const paras: { nodes: Element[] }[] = [];
  for (const e of entries) {
    if (!partRe.test(e.name)) continue;
    const xml = new TextDecoder().decode(e.data);
    const dom = new DOMParser().parseFromString(xml, 'application/xml');
    parts.push({ e, dom, decl: xml.match(/^<\?xml[^>]*\?>/)?.[0] || '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' });
    for (const p of Array.from(dom.getElementsByTagNameNS(ns, 'p'))) {
      const nodes = Array.from(p.getElementsByTagNameNS(ns, 't'));
      if (nodes.some((n) => (n.textContent || '').trim())) paras.push({ nodes });
    }
  }
  if (!paras.length) throw new Error('Aucun texte à traduire dans ce document.');
  const { out, credits } = await translateList(paras.map((p) => p.nodes.map((n) => n.textContent || '').join('')), target, onStep);
  // Le texte traduit va dans le premier morceau du paragraphe (sa mise en forme), les autres morceaux sont vidés.
  paras.forEach((p, i) => { p.nodes.forEach((n, j) => { n.textContent = j === 0 ? out[i] : ''; }); if (!isPpt) p.nodes[0].setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve'); });
  for (const p of parts) p.e.data = new TextEncoder().encode(p.decl + '\r\n' + new XMLSerializer().serializeToString(p.dom).replace(/^<\?xml[^>]*\?>\s*/, ''));
  const ext = isPpt ? 'pptx' : 'docx';
  const z = zip(entries.map((x) => ({ name: x.name, bytes: x.data })), `${base(name)}_${LANG_CODES[target.toLowerCase()] || target.toLowerCase().slice(0, 2)}.${ext}`);
  return { out: { ...z, type: isPpt ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }, credits, paragraphs: paras.length };
}
