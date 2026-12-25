import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api } from '../api.js';

const CHIPS = ['What does Not Evaluated mean?', 'Explain IS 1893 simply', 'How do Vastu zones work?'];

export default function Mistri() {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const log = useRef(null);
  const input = useRef(null);

  useEffect(() => { log.current?.scrollTo(0, log.current.scrollHeight); }, [msgs, busy, error]);
  useEffect(() => {
    if (!open) return undefined;
    input.current?.focus();
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [open]);

  async function ask(q) {
    q = q.trim();
    if (!q || busy) return;
    const next = [...msgs, { role: 'user', content: q }];
    setMsgs(next);
    setText('');
    setError('');
    setBusy(true);
    try {
      // Tell Mistri which project and analyzer is open so it can talk about the user's own plan.
      const m = pathname.match(/^\/projects\/([0-9a-f]{12})(?:\/(structure|cost|vastu))?\/?$/);
      const { reply } = await api.ask(next.slice(-10), m ? { project_id: m[1], page: m[2] || 'home' } : {});
      setMsgs([...next, { role: 'assistant', content: reply }]);
    } catch (e) {
      setMsgs(msgs);
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (!open) return <button className="m-fab" onClick={() => setOpen(true)} aria-expanded="false">Ask Mistri</button>;
  return (
    <section className="m-panel" aria-label="Mistri, the CIVORA site assistant">
      <div className="m-top">
        <div><b>Mistri</b><small>Your CIVORA site assistant</small></div>
        <button onClick={() => setOpen(false)} aria-label="Close Mistri">&times;</button>
      </div>
      <div className="m-log" ref={log} aria-live="polite">
        <div className="msg bot">Namaste, I’m Mistri. Ask me about this analyzer or any civil engineering term.</div>
        {msgs.map((m, i) => <div key={i} className={`msg ${m.role === 'user' ? 'me' : 'bot'}`}>{m.content}</div>)}
        {busy && <div className="msg bot">Thinking…</div>}
        {error && <div className="msg err">{error}</div>}
      </div>
      {!msgs.length && (
        <div className="m-chips">{CHIPS.map((c) => <button key={c} type="button" onClick={() => ask(c)}>{c}</button>)}</div>
      )}
      <form className="m-form" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
        <input ref={input} value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder="Ask a question" aria-label="Your question" />
        <button disabled={busy}>Send</button>
      </form>
      <div className="m-note">General guidance only. Consult a licensed engineer before you build.</div>
    </section>
  );
}
