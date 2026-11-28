// Discussion avec un PDF : questions à la suite, réponses de l'IA avec les pages citées ([p. 3]) ; un clic sur une
// citation ouvre la page en grand. Le texte du document est lu dans le navigateur puis envoyé à chaque question.
import { useEffect, useRef, useState } from 'react';
import { ask, pagesText } from '../ai';
import { lang } from '../i18n';

type Msg = { role: 'user' | 'assistant'; content: string };
const L = lang === 'en';
const SUGGEST = L
  ? ['Summarise this document', 'What are the key dates and deadlines?', 'What amounts and prices are mentioned?', 'What are my obligations?']
  : ['Résume ce document', 'Quelles sont les dates et échéances importantes ?', 'Quels montants et prix sont indiqués ?', 'Quelles sont mes obligations ?'];

/** Découpe une réponse en texte et citations « [p. 3] », « [p. 3-4] », « [pages 2, 5] » cliquables. */
function withCitations(text: string, open: (p: number) => void, pages: number) {
  const parts: (string | JSX.Element)[] = [];
  const re = /\[(?:p\.?|pages?)\s*([\d\s,–-]+)\]/gi;
  let last = 0; let m; let k = 0;
  while ((m = re.exec(text))) {
    parts.push(text.slice(last, m.index));
    const nums = [...m[1].matchAll(/\d+/g)].map((x) => Number(x[0])).filter((n) => n >= 1 && n <= pages);
    nums.forEach((n) => parts.push(<button key={k++} type="button" className="pgw-cite" title={L ? `Open page ${n}` : `Ouvrir la page ${n}`} onClick={() => open(n)}>p. {n}</button>));
    last = m.index + m[0].length;
  }
  parts.push(text.slice(last));
  return parts;
}

export default function PdfChat({ file, disabled, onOpenPage, onCredits }: { file: File; disabled: string | null; onOpenPage: (p: number) => void; onCredits: (n: number) => void }) {
  const [doc, setDoc] = useState<{ text: string; pages: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { setDoc(null); setMsgs([]); setError(null); pagesText(file).then(setDoc).catch((e) => setError(e.message)); }, [file]);
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [msgs, busy]);

  const send = async (question: string) => {
    const text = question.trim();
    if (!text || !doc || busy || disabled) return;
    const next: Msg[] = [...msgs, { role: 'user', content: text }];
    setMsgs(next); setQ(''); setBusy(true); setError(null);
    const system = L
      ? "You are Pagio's document assistant. Answer in English, clearly and concisely, using ONLY the document provided. End EVERY sentence that gives information with its page in square brackets, like [p. 3] (several pages: [p. 2, 5]). If the answer is not in the document, say so plainly."
      : "Tu es l'assistant de documents de Pagio. Réponds en français, clairement et brièvement, en t'appuyant UNIQUEMENT sur le document fourni. Termine CHAQUE phrase qui donne une information par sa page entre crochets, par exemple [p. 3] (plusieurs pages : [p. 2, 5]). Si la réponse n'est pas dans le document, dis-le simplement.";
    try {
      const a = await ask(system, [
        { role: 'user', content: `${L ? 'Here is the document' : 'Voici le document'} « ${file.name} » :\n${doc.text}` },
        { role: 'assistant', content: L ? 'I have read the document. Ask your question.' : 'J’ai lu le document. Posez votre question.' },
        ...next.slice(-12),
      ], 1800);
      setMsgs([...next, { role: 'assistant', content: a.text }]);
      onCredits(a.credits_left);
    } catch (e) {
      setMsgs(msgs); setQ(text); setError((e as Error).message);
    } finally { setBusy(false); }
  };

  const save = () => {
    const txt = msgs.map((m) => `${m.role === 'user' ? (L ? 'You' : 'Vous') : 'Pagio'} : ${m.content}`).join('\n\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/plain;charset=utf-8' }));
    a.download = `${file.name.replace(/\.[^.]+$/, '')}_discussion.txt`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <div className="pgw-chat">
      <div className="pgw-chat-head">
        <b>{L ? 'Ask your document' : 'Posez vos questions au document'}</b>
        <span>{doc ? (L ? `${doc.pages} page(s) read · 1 AI credit per answer` : `${doc.pages} page(s) lue(s) · 1 crédit IA par réponse`) : error ? '' : (L ? 'Reading the document…' : 'Lecture du document…')}</span>
      </div>
      <div className="pgw-chat-list">
        {msgs.length === 0 && doc && <div className="pgw-chat-empty">
          <p>{L ? 'Try one of these questions:' : 'Essayez par exemple :'}</p>
          <div>{SUGGEST.map((s) => <button key={s} type="button" className="pgw-chip" disabled={!!disabled} onClick={() => send(s)}>{s}</button>)}</div>
        </div>}
        {msgs.map((m, i) => (
          <div key={i} className={`pgw-msg ${m.role}`}>
            {m.role === 'assistant' ? withCitations(m.content, onOpenPage, doc?.pages || 0) : m.content}
          </div>
        ))}
        {busy && <div className="pgw-msg assistant pgw-typing"><span /><span /><span /></div>}
        <div ref={end} />
      </div>
      {error && <p className="pgw-notice err" role="alert">{error}</p>}
      <form className="pgw-chat-form" onSubmit={(e) => { e.preventDefault(); send(q); }}>
        <textarea rows={2} value={q} disabled={!doc || !!disabled} placeholder={disabled || (L ? 'Your question about the document…' : 'Votre question sur le document…')}
          onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(q); } }} />
        <button type="submit" className="pgw-go" disabled={!doc || busy || !q.trim() || !!disabled}>{L ? 'Ask' : 'Envoyer'}</button>
      </form>
      {msgs.length > 1 && <p style={{ margin: '8px 0 0', textAlign: 'right' }}><button type="button" className="pgw-ghost" onClick={save}>{L ? 'Save the conversation' : 'Enregistrer la discussion'}</button></p>}
    </div>
  );
}
